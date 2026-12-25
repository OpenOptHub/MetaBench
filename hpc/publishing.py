"""Build public dataset exports and publish immutable releases."""
import csv
import gzip
import json
import re
import statistics
from collections import Counter, defaultdict
from contextlib import ExitStack
from pathlib import Path

import numpy as np
from scipy.stats import rankdata

from execution import clean
from identity import shard_for
from manifest import SCHEMA, group_id, groups, load_manifest, write_json
from runtime import jsonstr, selected
from store import model_rows, previous, read_stores, registry


def stats(values):
    if len(values) == 0: return None
    x = np.asarray(values, dtype=float)
    q = np.quantile(x, [0, .25, .5, .75, 1])
    return clean(dict(best=q[0], q1=q[1], median=q[2], q3=q[3], worst=q[4], mean=x.mean(),
                      std=x.std(ddof=1) if len(x) > 1 else None, variance=x.var(ddof=1) if len(x) > 1 else None,
                      iqr=q[3] - q[1], count=len(x)))


# Canonical raw file: one row per run; structured values encoded as JSON cells.
RAW_SCALARS = ("task_id", "case_id", "manifest_id", "suite", "function_id", "dimension", "instance",
               "max_fe", "algorithm_id", "algorithm_impl_id", "model_config_id", "function_impl_id", "protocol_id",
               "release_manifest_id", "release_id", "executed_mealpy_version", "executed_opfunu_version", "runtime_id",
               "reused_from_previous_manifest", "pop_size", "repeat", "seed", "status", "termination_reason",
               "actual_fe", "best_fe", "best_fitness", "signed_error", "absolute_error", "reported_error",
               "negative_error", "wall_seconds", "cpu_seconds", "initial_pop_size", "final_pop_size",
               "worker_cpu", "worker_pid", "cec2019_matching_digits", "carried_forward_after_fe", "error", "traceback")
RAW_STRUCTURED = ("convergence", "target_hits", "best_solution")
RAW_COLUMNS = (*RAW_SCALARS, *(k + "_json" for k in RAW_STRUCTURED), "extra_json")


def raw_csv_row(r):
    row = {k: r.get(k) for k in RAW_SCALARS}
    for k in RAW_STRUCTURED: row[k + "_json"] = jsonstr(r.get(k))
    row["extra_json"] = jsonstr({k: v for k, v in r.items() if k not in RAW_SCALARS and k not in RAW_STRUCTURED})
    return row


# Convergence is stored as compact column arrays; all points share this FE axis.
CURVE_FIELDS = ("count", "best", "q1", "median", "q3", "worst", "mean", "std", "variance", "iqr")


def ranks(rows, metric, field):
    eligible = [r for r in rows if r["rank_eligible"]]
    for r in rows: r[field] = None
    if eligible:
        rr = rankdata([r["fitness"][metric] for r in eligible], method="average")
        for r, v in zip(eligible, rr): r[field] = float(v)


def export_group(out, case, pop, models, con, cfg, release_id=None):
    gid = group_id(case, pop)
    path = out / gid
    summaries = []
    curves_rows = []
    coverage = Counter()
    provenance = Counter()
    reused_count = 0
    # Do not create two empty files for cases that haven't been run at all.
    prev = previous(con, case, pop)
    eligible_models = {m["model_config_id"] for m in models if m["status"] == "supported"}
    has_data = any(mid in eligible_models for mid, rep in prev)
    with ExitStack() as stack:
        w = None
        if has_data:
            path.mkdir(parents=True, exist_ok=True)
            raw = stack.enter_context(gzip.open(path / "runs.csv.gz", "wt", newline="", encoding="utf8"))
            w = csv.DictWriter(raw, fieldnames=RAW_COLUMNS)
            w.writeheader()
        for m in models:
            alg = m["algorithm_id"]
            rows = model_rows(con, case, m) if has_data else []
            reuse = sum(r["manifest_id"] != cfg["manifest_id"] for r in rows)
            reused_count += reuse
            for r in rows:
                provenance[(r["executed_mealpy_version"], r["executed_opfunu_version"])] += 1
                w.writerow(raw_csv_row({**r, "release_manifest_id": cfg["manifest_id"], "release_id": release_id,
                                        "reused_from_previous_manifest": r["manifest_id"] != cfg["manifest_id"]}))
            counts = Counter(r["status"] for r in rows)
            coverage.update(counts)
            good = [r for r in rows if r["status"] == "ok"]
            n = case["repeats"]
            complete = len(good) == n and len(rows) == n and len({r["repeat"] for r in good}) == n
            eligible = complete and case["metric_scope"] == "single-objective" and not any(
                r["negative_error"] for r in good)
            summary = dict(group_id=gid, case_id=case["case_id"], suite=case["suite"], function_id=case["function_id"],
                           dimension=case["dimension"], instance=case["instance"], max_fe=case["max_fe"],
                           algorithm_id=alg, algorithm_name=m["algorithm_name"], pop_size=pop,
                           algorithm_impl_id=m["algorithm_impl_id"], model_config_id=m["model_config_id"],
                           function_impl_id=case["function_impl_id"], protocol_id=case["protocol_id"],
                           reused_runs=reuse,
                           expected_runs=n, observed_runs=len(rows), successful_runs=len(good),
                           status_counts=dict(counts),
                           constructor_status=m["status"], constructor_reason=m.get("reason"),
                           complete=complete, rank_eligible=eligible,
                           missing_runs=n - len(rows) if m["status"] == "supported" else 0)
            for key in ("fitness", "signed_error", "absolute_error", "reported_error", "wall_seconds", "cpu_seconds",
                        "actual_fe"):
                col = "best_fitness" if key == "fitness" else key
                summary[key] = stats([r[col] for r in good if r.get(col) is not None])
            target_rows = []
            for t in cfg["targets"]:
                hits = [r["target_hits"].get(str(t)) for r in good]
                successes = [v for v in hits if v is not None]
                target_rows.append(dict(target=t, successes=len(successes),
                                        success_rate=len(successes) / len(good) if good and case[
                                            "optimum"] is not None else None,
                                        fe_to_target=stats(successes), ert=(sum(successes) + sum(
                        r["actual_fe"] for r, h in zip(good, hits) if h is None)) / len(
                        successes) if successes else None))
            summary["availability"] = ("unsupported" if m[
                                                            "status"] != "supported" else "not_started" if not rows else "complete" if complete else "incomplete")
            summary["targets"] = target_rows
            if case["suite"] == "cec2019":
                summary["matching_digits"] = stats([r["cec2019_matching_digits"] for r in good])
                summary["best_25_digit_score"] = statistics.mean(r["cec2019_matching_digits"] for r in
                                                                 sorted(good, key=lambda r: r["best_fitness"])[
                                                                     :25]) if complete and n == 50 else None
            if not summary["fitness"] or summary["fitness"]["mean"] is None:
                summary["rank_eligible"] = False
            summaries.append(summary)
            # Save the aggregate curve alongside final statistics, without a
            # second file or repeatedly storing the same FE coordinate.
            if good:
                curves = {"fitness": {k: [] for k in CURVE_FIELDS},
                          "signed_error": {k: [] for k in CURVE_FIELDS} if case["optimum"] is not None else None}
                for cp in case["checkpoints"]:
                    vals = [r["convergence"][str(cp)] for r in good if str(cp) in r["convergence"]]
                    for metric, v in (("fitness", vals), ("signed_error", [x - case["optimum"] for x in vals] if case[
                                                                                                                     "optimum"] is not None else [])):
                        if curves[metric] is None: continue
                        tmp = stats(v) or {}
                        for k in CURVE_FIELDS: curves[metric][k].append(tmp.get(k))
                curves_rows.append(
                    dict(algorithm_id=alg, algorithm_impl_id=m["algorithm_impl_id"], successful_runs=len(good),
                         convergence=curves))
            else:
                curves_rows.append(dict(algorithm_id=alg, algorithm_impl_id=m["algorithm_impl_id"], successful_runs=0,
                                        convergence=None))
    ranks(summaries, "mean", "rank_mean");
    ranks(summaries, "median", "rank_median")
    summaries.sort(key=lambda r: (r["rank_mean"] is None, r["rank_mean"] or 0, r["algorithm_id"]))
    expected = sum(case["repeats"] for m in models if m["status"] == "supported")
    observed = sum(coverage.values())
    meta = dict(group_id=gid, case_id=case["case_id"], suite=case["suite"], function_id=case["function_id"],
                function_name=case["function_name"], function_number=case["function_number"],
                competition_function_number=case["competition_function_number"],
                dimension=case["dimension"], instance=case["instance"], pop_size=pop, max_fe=case["max_fe"],
                reference_max_fe=case["reference_max_fe"], repeats=case["repeats"],
                reference_repeats=case["reference_repeats"],
                metric_scope=case["metric_scope"], budget_kind=case["budget_kind"], optimum=case["optimum"],
                expected_runs=expected, observed_runs=observed,
                unsupported_algorithm_configurations=sum(m["status"] != "supported" for m in models),
                status_counts=dict(coverage), ranked_algorithms=sum(r["rank_eligible"] for r in summaries),
                function_impl_id=case["function_impl_id"], protocol_id=case["protocol_id"], reused_runs=reused_count,
                executed_versions=[dict(mealpy=k[0], opfunu=k[1], runs=v) for k, v in sorted(provenance.items())],
                provisional=observed != expected or coverage.get("ok", 0) != expected, manifest_id=cfg["manifest_id"],
                release_id=release_id)
    meta["publication_status"] = "complete" if not meta["provisional"] else ("partial" if has_data else "not_started")
    links = {}
    if has_data:
        write_json(path / "summary.json", dict(metadata=meta, rows=summaries))
        write_json(path / "convergence.json",
                   dict(metadata=meta, x_axis="function_evaluations", checkpoints=case["checkpoints"],
                        rows=curves_rows))
        links = {"summary": gid + "/summary.json", "convergence": gid + "/convergence.json",
                 "runs_csv": gid + "/runs.csv.gz"}
    return {**meta, "files": links}, summaries


def export(a):
    cfg = load_manifest(a.manifest, verify_code=False)
    if not any(selected(c["suite"], a.only_suites) for c in cfg["cases"]): raise ValueError(
        "No matching suites in manifest")
    if a.export_dir.exists() and any(a.export_dir.iterdir()):
        raise FileExistsError("Export to a new/empty directory; atomic release snapshot")
    a.export_dir.mkdir(parents=True, exist_ok=True)
    with read_stores(a.output) as (dbs, shards):
        if not dbs: raise ValueError("No databases found")
        release_id = getattr(a, "release_id", None)
        bypop = defaultdict(list)
        for m in cfg["models"]: bypop[m["pop_size"]].append(m)
        index = []
        suite_blocks = defaultdict(list)
        for ix, (case, pop) in enumerate(groups(cfg)):
            if not selected(case["suite"], a.only_suites): continue
            meta, rows = export_group(a.export_dir, case, pop, bypop[pop], dbs.get(shard_for(case, pop, shards)), cfg,
                                      release_id)
            index.append(meta)
            if case["metric_scope"] == "single-objective":
                block = (case["suite"], case["dimension"], pop)
                suite_blocks[block].append(
                    (meta["group_id"], {r["algorithm_id"]: r["fitness"]["mean"] for r in rows if r["rank_eligible"]}))
            if ix % 50 == 0: print(f"Exported {ix + 1} groups", flush=True)
        leaderboards = []
        leaderboard_rows = {}
        for (suite, d, pop), blocks in sorted(suite_blocks.items()):
            # Strict fixed common cohort: rank only algorithms complete on every case.
            cohort = set.intersection(*(set(data) for _, data in blocks))
            names = sorted(cohort)
            scores = defaultdict(list)
            for _, data in blocks:
                if names:
                    for alg, rank in zip(names, rankdata([data[n] for n in names], method="average")): scores[
                        alg].append(float(rank))
            avg = {n: statistics.mean(scores[n]) for n in names}
            ranking = rankdata(list(avg.values()), method="average") if names else []
            rows = [dict(algorithm_id=n, average_rank=avg[n], rank=float(r), n_cases=len(blocks)) for n, r in
                    zip(names, ranking)]
            rows.sort(key=lambda r: (r["rank"], r["algorithm_id"]))
            board_id = f"{suite}/d{d:04d}/p{pop:04d}"
            meta = dict(suite=suite, dimension=d, pop_size=pop, release_id=release_id, n_cases=len(blocks),
                        n_algorithms=len(names),
                        case_groups=[g for g, _ in blocks],
                        excluded_metrics=["niching-best-only", "dynamic-best-only", "noisy-best-only"],
                        rank_method="mean of per-case ranks in complete common cohort; ties averaged",
                        official_competition_rank=False,
                        provisional=len(names) < len([m for m in bypop[pop] if m["status"] == "supported"]))
            leaderboard_rows[board_id] = dict(metadata=meta, rows=rows);
            leaderboards.append({**meta, "leaderboard_id": board_id})
        totals = Counter()
        for item in index: totals.update(item["status_counts"])
        coverage = dict(expected_runs=sum(i["expected_runs"] for i in index), observed_runs=sum(totals.values()),
                        status_counts=dict(totals), groups=len(index), manifest_id=cfg["manifest_id"],
                        reused_runs=sum(i["reused_runs"] for i in index))
        write_json(a.export_dir / "manifest.json", cfg)
        write_json(a.export_dir / "provenance.json", registry(dbs))
        write_json(a.export_dir / "leaderboards.json",
                   dict(schema=SCHEMA, manifest_id=cfg["manifest_id"], release_id=release_id, boards=leaderboard_rows))
        write_json(a.export_dir / "index.json",
                   dict(schema=SCHEMA, manifest_id=cfg["manifest_id"], release_id=release_id, versions=cfg["versions"],
                        profile=cfg["profile"], provenance_file="provenance.json", suite_filter=a.only_suites,
                        pop_sizes=cfg["pop_sizes"], groups=index,
                        coverage=coverage, leaderboards=leaderboards, manifest_file="manifest.json",
                        leaderboards_file="leaderboards.json",
                        raw_csv_columns=list(RAW_COLUMNS),
                        structured_csv_columns={k + "_json": k for k in RAW_STRUCTURED}))
    print(f"Exported {len(index)} groups / {len(leaderboards)} leaderboards")


def publish(a):
    """Stage inside public root, verify, then atomically register a new release."""
    import tempfile, shutil, fcntl
    from datetime import datetime, timezone
    import verify_export
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,99}", a.release_id):
        raise ValueError("Invalid release ID")
    root = a.public_root
    root.mkdir(parents=True, exist_ok=True)
    (root / "releases").mkdir(exist_ok=True)
    dest = root / "releases" / a.release_id
    with (root / ".publish.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        catalog_path = root / "releases.json"
        catalog = json.loads(catalog_path.read_text()) if catalog_path.exists() else {"schema": SCHEMA, "latest": None,
                                                                                      "releases": []}
        if catalog["schema"] != SCHEMA: raise ValueError("Incompatible release catalog")
        if dest.exists() or any(r["release_id"] == a.release_id for r in catalog["releases"]):
            raise FileExistsError("Release ID already exists. Use a new ID; previous release is immutable.")
        stage = Path(tempfile.mkdtemp(prefix=".staging-", dir=root / "releases"))
        try:
            a.export_dir = stage
            export(a)
            verify_export.verify(stage, deep=a.deep, checksums=True)
            index = json.loads((stage / "index.json").read_text())
            entry = dict(release_id=a.release_id, published_utc=datetime.now(timezone.utc).isoformat(),
                         index=f"releases/{a.release_id}/index.json", manifest_id=index["manifest_id"],
                         versions=index["versions"],
                         profile=index["profile"], coverage=index["coverage"], suite_filter=index["suite_filter"],
                         checksums=f"releases/{a.release_id}/SHA256SUMS")
            stage.rename(dest)
            catalog["releases"].append(entry)
            catalog["latest"] = a.release_id
            write_json(catalog_path, catalog)
        finally:
            if stage.exists(): shutil.rmtree(stage)
    print(f"Published {dest}; catalog={catalog_path}")
