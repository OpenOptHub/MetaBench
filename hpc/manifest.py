"""Discover benchmark cases and build or read a v1 manifest."""
import hashlib
import itertools
import json
import math
from pathlib import Path
import random
import re

from execution import clean, create_function
from identity import ROOTS, attach_identities, verify_runtime
from runtime import VERSIONS, bounds, environment, fingerprint, functions, optimizers, qualified, resolve, selected

import numpy as np

SCHEMA = "optibench-v1"
DEFAULT_SUITES = r"^cec(2005|2013|2014|2015|2017|2019|2020|2021|2022)$"
PROTOCOLS = Path(__file__).with_name("protocols.json")
TARGETS = (1.0, 1e-1, 1e-2, 1e-3, 1e-4, 1e-5, 1e-6, 1e-7, 1e-8, 1e-9, 1e-10)


def write_json(path, x):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(clean(x), separators=(",", ":"), allow_nan=False), encoding="utf-8")
    tmp.replace(path)


def code_hash():
    root = Path(__file__).resolve().parent
    sources = (
        "benchmark.py", "verify_export.py", "manifest.py", "runner.py",
        "publishing.py", "runtime.py", "execution.py",
        "identity.py", "store.py", "protocols.json",
    )
    return fingerprint({name: hashlib.sha256((root / name).read_bytes()).hexdigest() for name in sources})


def func_num(cls, suite):
    return int(re.fullmatch(r"F(\d+)" + suite[3:7] + r"(?:LSGO|GNBG)?", cls.__name__, re.I).group(1))


def get_budget(p, n, d):
    if "fixed_fe" in p: return p["fixed_fe"]
    if "fe_per_dim" in p: return p["fe_per_dim"] * d
    if "fe_by_dim" in p: return p["fe_by_dim"][str(d)]
    for interval, fe in p["fe_by_function"].items():
        lo, hi = map(int, interval.split("-"))
        if lo <= n <= hi: return fe
    raise ValueError("No budget defined")


def checkpoints(p, d, b):
    # 40 log and 20 evenly spaced progression points plus the competition-specific ones.
    points = {1, b, *[round(x) for x in np.geomspace(1, b, 40)], *[round(b * x / 20) for x in range(1, 21)]}
    points.update(p.get("checkpoints", []))
    points.update(round(b * x) for x in p.get("fractions", []))
    if p.get("geometric_cec"):
        points.update(math.floor(d ** (k / 5 - 3) * b + 1e-9) for k in range(16))
    return sorted(x for x in points if 1 <= x <= b)


def manifest(a):
    policies = json.loads(PROTOCOLS.read_text())
    pops = sorted(set(map(int, a.pop_sizes.split(","))))
    if not pops or min(pops) < 5: raise ValueError("invalid population size")
    model_names = [x for x in optimizers() if selected(x, a.algorithms)]
    if not model_names: raise ValueError("No optimizer matched")
    # Keep unsupported combos in the catalog. No silent approximate population size.
    models = []
    for name in model_names:
        for pop in pops:
            model = dict(algorithm_id=name, algorithm_name=name.split(".")[-1], pop_size=pop, epoch_cap=a.epoch_cap,
                         parameter_overrides={})
            try:
                obj = resolve(name)(epoch=a.epoch_cap, pop_size=pop)
                model.update(status="supported", initial_pop_size=int(obj.pop_size),
                             parameters=clean(obj.get_parameters()))
                if obj.pop_size != pop: model.update(status="unsupported",
                                                     reason="constructor changed requested population")
            except Exception as e:
                model.update(status="unsupported", reason=f"{type(e).__name__}: {e}")
            models.append(model)
    cases = []
    unsupported = []
    for suite, cls in functions():
        if not selected(suite, a.suites) or not selected(qualified(cls), a.functions): continue
        if suite not in policies: raise ValueError(
            f"No protocol registered for {suite} update protocols.json explicitly")
        p = policies[suite]
        n = func_num(cls, suite)
        instances = range(1, p.get("instances", 1) + 1) if "instances" in p else [None]
        if a.niching_instance_limit and suite == "cec2026": instances = range(1, a.niching_instance_limit + 1)
        if p["dimensions"] == "native":
            try:
                dims = [int(create_function(cls, None, 1 if "instances" in p else None, 0).ndim)]
            except Exception as e:
                unsupported.append(dict(suite=suite, function_id=qualified(cls), reason=str(e)))
                continue
        else:
            dims = p["dimensions"]
        for d in dims:
            if d in p.get("exclude_dimensions", {}).get(str(n), []): continue
            if a.dimensions and d not in a.dimensions: continue
            for inst in instances:
                budget = get_budget(p, n, d)
                if suite == "cec2019": budget = a.cec2019_fe
                original_budget = budget
                if a.pilot_fe: budget = min(budget, a.pilot_fe)
                repeats = a.repeats or p["repeats"]
                case_id = f"{suite}/d{d:04d}/f{n:02d}" + (f"/i{inst:02d}" if inst is not None else "")
                meta = dict(case_id=case_id, suite=suite, function_id=qualified(cls), function_number=n,
                            competition_function_number=n + 1 if suite == "cec2017" and n >= 2 else n, dimension=d,
                            instance=inst, max_fe=budget, reference_max_fe=original_budget, repeats=repeats,
                            reference_repeats=p["repeats"], budget_kind=p.get("budget_kind", "competition"),
                            stop_error=p.get("stop_error"), metric_scope=(
                        "niching-best-only" if suite == "cec2026" else "dynamic-best-only" if suite == "cec2026_gnbg" and n == 24 else "noisy-best-only" if suite == "cec2026_gnbg" and n == 23 else "single-objective"),
                            checkpoints=checkpoints(p, d, budget))
                try:
                    random.seed(0)
                    np.random.seed(0)
                    f = create_function(cls, d, inst, 0)
                    if f.ndim != d: raise ValueError(f"returned dimension {f.ndim}")
                    lb, ub = bounds(f)
                    obj = float(f.evaluate((lb + ub) * 0.5))
                    if not math.isfinite(obj): raise ValueError("nonfinite midpoint")
                    optimum = None if f.f_global is None else float(f.f_global)
                    if optimum is not None and not math.isfinite(optimum): raise ValueError("invalid optimum")
                    support = getattr(f, "support_path", None)
                    if support:
                        support = Path(support).resolve()
                        if not support.is_relative_to(ROOTS["opfunu"]) or not support.is_dir():
                            raise ValueError("Support data directory is external to package or not available")
                        support = support.relative_to(ROOTS["opfunu"]).as_posix()
                    meta["support_data_dir"] = support
                    meta.update(function_name=str(f.name), optimum=optimum, lb=lb.tolist(), ub=ub.tolist(),
                                bounds_sha256=fingerprint([lb.tolist(), ub.tolist()]),
                                bounds_are_constraints=bool(getattr(f, "bounds_are_constraints", True)),
                                randomized_term=bool(getattr(f, "randomized_term", False)),
                                properties={k: clean(getattr(f, k, None)) for k in
                                            ("unimodal", "separable", "continuous", "differentiable", "convex",
                                             "shifted", "rotated", "scalable", "modality")},
                                formula=clean(getattr(f, "latex_formula", None)),
                                known_global_solution=clean(getattr(f, "x_global", None)))
                    cases.append(meta)
                except Exception as e:
                    unsupported.append({**meta, "reason": f"{type(e).__name__}: {e}"})
    if not cases: raise ValueError("No evaluable cases")
    profile = "pilot" if a.pilot_fe or a.niching_instance_limit else "competition-inspired"
    config = dict(schema=SCHEMA, versions=VERSIONS, code_sha256=code_hash(), environment=environment(), profile=profile,
                  suite_filter=a.suites, seed=a.seed, epoch_cap=a.epoch_cap, pop_sizes=pops, algorithms=model_names,
                  models=models, cases=cases, unsupported_cases=unsupported, protocols=policies, targets=list(TARGETS),
                  timeout=a.timeout, save_solutions=not a.no_solutions,
                  stop_policy="reference-early-stop-where-specified otherwise exact FE cap",
                  ranking_policy="project mean/median fitness complete eligible repetitions only not official CEC scores")
    config["environment"].pop("host", None)
    attach_identities(config, a.identity_policy, a.run_tag)
    config["manifest_id"] = fingerprint(config)
    return config


def load_manifest(path, verify_code=True):
    cfg = json.loads(path.read_text())
    if cfg.get("schema") != SCHEMA: raise ValueError("Incompatible manifest schema. Generate a new v1 manifest.")
    if cfg["manifest_id"] != fingerprint({k: v for k, v in cfg.items() if k != "manifest_id"}):
        raise ValueError("manifest hash mismatch")
    if verify_code: verify_runtime(cfg)
    return cfg


def group_id(case, pop): return f"{case['case_id']}/p{pop:04d}"


def groups(cfg): return itertools.product(cfg["cases"], cfg["pop_sizes"])
