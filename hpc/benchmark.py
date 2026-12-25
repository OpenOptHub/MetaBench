#!/usr/bin/env python3
"""CEC-inspired, versioned MEALPY x OPFUNU HPC benchmark v1."""
import argparse
import os
import warnings
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_RESULTS = PROJECT_ROOT / "results-v1"
DEFAULT_PUBLIC_ROOT = PROJECT_ROOT / "public-data"


def main():
    warnings.filterwarnings("ignore", category=FutureWarning)

    from manifest import DEFAULT_SUITES, load_manifest, manifest, write_json
    from publishing import export, publish
    from runner import allocated_cpus, run
    from store import plan

    p = argparse.ArgumentParser(description=__doc__)
    sub = p.add_subparsers(dest="cmd", required=True)
    m = sub.add_parser("manifest")
    m.add_argument("--manifest", type=Path, required=True)
    m.add_argument("--pop-sizes", default="30,50,60,100")
    m.add_argument("--suites", default=DEFAULT_SUITES,
                   help="Regex defaults to nine standard single-objective CEC suites")
    m.add_argument("--algorithms", default=".")
    m.add_argument("--functions", default=".")
    m.add_argument("--dimensions", type=int, nargs="+")
    m.add_argument("--repeats", type=int, default=50,
                   help="Trials per configuration (default: 50). Use 0 for each suite's reference count.")
    m.add_argument("--pilot-fe", type=int, default=0)
    m.add_argument("--niching-instance-limit", type=int, default=0)
    m.add_argument("--cec2019-fe", type=int, default=1000000)
    m.add_argument("--epoch-cap", type=int, default=100000)
    m.add_argument("--seed", type=int, default=20261225)
    m.add_argument("--timeout", type=float, default=0)
    m.add_argument("--no-solutions", action="store_true")
    m.add_argument("--identity-policy", choices=("modules", "strict"), default="modules")
    m.add_argument("--run-tag", default="")
    r = sub.add_parser("run")
    r.add_argument("--manifest", type=Path, required=True)
    r.add_argument("--output", type=Path, default=DEFAULT_RESULTS,
                   help="Private SQLite directory (default: results-v1 next to hpc/)")
    r.add_argument("--workers", type=int,
                   default=int(os.getenv("SLURM_CPUS_PER_TASK", min(128, len(allocated_cpus())))))
    r.add_argument("--only-suites", default=".")
    r.add_argument("--shard", type=int, default=0)
    r.add_argument("--shards", type=int, default=1)
    r.add_argument("--retry-errors", action="store_true")
    e = sub.add_parser("export")
    e.add_argument("--manifest", type=Path, required=True)
    e.add_argument("--output", type=Path, default=DEFAULT_RESULTS,
                   help="Private SQLite directory (default: results-v1 next to hpc/)")
    e.add_argument("--export-dir", type=Path, required=True)
    e.add_argument("--only-suites", default=".")
    q = sub.add_parser("plan")
    q.add_argument("--manifest", type=Path, required=True)
    q.add_argument("--output", type=Path, default=DEFAULT_RESULTS,
                   help="Private SQLite directory (default: results-v1 next to hpc/)")
    q.add_argument("--only-suites", default=".")
    q.add_argument("--retry-errors", action="store_true")
    x = sub.add_parser("publish")
    x.add_argument("--manifest", type=Path, required=True)
    x.add_argument("--output", type=Path, default=DEFAULT_RESULTS,
                   help="Private SQLite directory (default: results-v1 next to hpc/)")
    x.add_argument("--public-root", type=Path, default=DEFAULT_PUBLIC_ROOT,
                   help="Public release directory (default: public-data next to hpc/)")
    x.add_argument("--release-id", required=True)
    x.add_argument("--only-suites", default=".")
    x.add_argument("--deep", action="store_true")
    a = p.parse_args()
    if a.cmd == "manifest":
        if a.manifest.exists(): raise FileExistsError(a.manifest)
        if not 1 <= a.epoch_cap <= 100000 or a.repeats < 0 or a.pilot_fe < 0 or not 0 <= a.niching_instance_limit <= 15 or a.cec2019_fe <= 0 or a.seed < 0 or a.timeout < 0: p.error(
            "invalid protocol settings")
        cfg = manifest(a)
        write_json(a.manifest, cfg)
        supported = sum(m["status"] == "supported" for m in cfg["models"])
        repeats = sum(c["repeats"] for c in cfg["cases"])
        maxfe = sum(c["repeats"] * c["max_fe"] for c in cfg["cases"]) * supported
        print(
            f"Algorithms={len(cfg['algorithms'])} supported population configurations={supported} cases={len(cfg['cases'])} unsupported cases={len(cfg['unsupported_cases'])} scheduled runs={repeats * supported:,} maximum FEs={maxfe:,}")
    elif a.cmd == "run":
        if a.workers < 1 or a.shards < 1: p.error("workers/shards must be positive")
        run(a)
    elif a.cmd == "plan":
        plan(a, load_manifest(a.manifest, verify_code=False))
    elif a.cmd == "publish":
        publish(a)
    else:
        export(a)


if __name__ == "__main__":
    main()
