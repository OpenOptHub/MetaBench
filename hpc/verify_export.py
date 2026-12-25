#!/usr/bin/env python3
"""Check v1 website links and optionally inspect the canonical CSV archive."""
import argparse
import csv
import gzip
import hashlib
import json
from collections import Counter
from pathlib import Path


def read(p): return json.loads(p.read_text(encoding="utf-8"))


def digest(x):
    return hashlib.sha256(json.dumps(x, sort_keys=True, allow_nan=False, separators=(",", ":")).encode()).hexdigest()


def verify(root, deep=False, checksums=False):
    root = root.resolve()
    idx = read(root / "index.json")

    def file(rel):
        path = (root / rel).resolve()
        assert path.is_relative_to(root) and path.is_file(), rel
        return path

    cfg = read(file(idx["manifest_file"]))
    boards = read(file(idx["leaderboards_file"]))
    coverage = idx["coverage"]
    prov = read(file(idx["provenance_file"]))
    assert digest({k: v for k, v in cfg.items() if k != "manifest_id"}) == cfg["manifest_id"]
    for records in cfg["implementation_registry"].values():
        assert all(digest(v) == k for k, v in records.items())
    model_map = {(m["algorithm_id"], m["pop_size"]): m for m in cfg["models"]}
    case_map = {c["case_id"]: c for c in cfg["cases"]}
    assert idx["manifest_id"] == cfg["manifest_id"] == coverage["manifest_id"] == boards["manifest_id"]
    assert idx["schema"] == cfg["schema"] == "optibench-v1"
    counts = Counter()
    groups = set()
    csv.field_size_limit(2 ** 30)
    for g in idx["groups"]:
        assert g["group_id"] not in groups
        groups.add(g["group_id"])
        counts.update(g["status_counts"])
        if not g["files"]:
            assert g["observed_runs"] == 0 and g["ranked_algorithms"] == 0
            continue
        assert set(g["files"]) == {"summary", "convergence", "runs_csv"}
        summary = read(file(g["files"]["summary"]))
        raw = file(g["files"]["runs_csv"])
        curve = read(file(g["files"]["convergence"]))
        assert curve["metadata"] == summary["metadata"]
        assert summary["metadata"]["release_id"] == idx["release_id"]
        assert curve["x_axis"] == "function_evaluations"
        assert curve["checkpoints"] == case_map[g["case_id"]]["checkpoints"]
        assert summary["metadata"]["group_id"] == g["group_id"]
        assert sum(r["observed_runs"] for r in summary["rows"]) == g["observed_runs"]
        assert sum(r["rank_eligible"] for r in summary["rows"]) == g["ranked_algorithms"]
        for r in summary["rows"]:
            if r["rank_eligible"]:
                assert r["successful_runs"] == r["expected_runs"] and r["rank_mean"] is not None
            if r["constructor_status"] == "unsupported":
                assert r["availability"] == "unsupported" and r["observed_runs"] == 0 and r["rank_mean"] is None
            assert "convergence" not in r
        assert {r["algorithm_id"] for r in summary["rows"]} == {r["algorithm_id"] for r in curve["rows"]}
        for r in curve["rows"]:
            if r["convergence"]:
                for metric in r["convergence"].values():
                    if metric is not None:
                        assert all(len(v) == len(curve["checkpoints"]) for v in metric.values())
        if deep:
            observed = Counter()
            seen = set()
            reused = 0
            with gzip.open(raw, "rt", newline="", encoding="utf-8") as stream:
                reader = csv.DictReader(stream)
                assert reader.fieldnames == idx["raw_csv_columns"]
                for r in reader:
                    assert r["task_id"] not in seen
                    seen.add(r["task_id"])
                    assert r["release_manifest_id"] == idx["manifest_id"]
                    assert r["release_id"] == (idx["release_id"] or "")
                    origin = prov["manifests"][r["manifest_id"]]
                    runtime = prov["runtimes"][r["runtime_id"]]
                    assert origin["versions"] == runtime["versions"] == {"mealpy": r["executed_mealpy_version"],
                                                                         "opfunu": r["executed_opfunu_version"]}
                    is_reused = r["manifest_id"] != r["release_manifest_id"]
                    assert r["reused_from_previous_manifest"] == str(is_reused)
                    reused += is_reused
                    model = model_map[(r["algorithm_id"], g["pop_size"])]
                    case = case_map[g["case_id"]]
                    assert r["algorithm_impl_id"] == model["algorithm_impl_id"] and r["model_config_id"] == model[
                        "model_config_id"]
                    assert r["function_impl_id"] == case["function_impl_id"] and r["protocol_id"] == case["protocol_id"]
                    assert 1 <= int(r["repeat"]) <= case["repeats"]
                    group_key = digest([case["function_impl_id"], case["protocol_id"], g["pop_size"]])
                    assert r["task_id"] == digest([group_key, model["model_config_id"], int(r["repeat"])])
                    assert r["case_id"] == g["case_id"] and int(r["pop_size"]) == g["pop_size"]
                    assert 0 <= int(r["actual_fe"]) <= g["max_fe"]
                    assert isinstance(json.loads(r["convergence_json"]), dict)
                    assert isinstance(json.loads(r["target_hits_json"]), dict)
                    sol = json.loads(r["best_solution_json"])
                    assert sol is None or len(sol) == g["dimension"]
                    assert isinstance(json.loads(r["extra_json"]), dict)
                    if r["status"] == "ok":
                        assert r["termination_reason"] in ("max_fe", "target_reached") and r["best_fitness"]
                        if r["termination_reason"] == "max_fe": assert int(r["actual_fe"]) == g["max_fe"]
                    observed[r["status"]] += 1
            assert observed == Counter(g["status_counts"]) and reused == g["reused_runs"]
    for board in idx["leaderboards"]:
        body = boards["boards"][board["leaderboard_id"]]
        assert body["metadata"]["n_algorithms"] == len(body["rows"])
        assert all(r["n_cases"] == body["metadata"]["n_cases"] for r in body["rows"])
    assert sum(counts.values()) == coverage["observed_runs"]
    assert counts == Counter(coverage["status_counts"])
    assert sum(g["reused_runs"] for g in idx["groups"]) == coverage["reused_runs"]
    if checksums:
        sums = root / "SHA256SUMS"
        with sums.open("w", encoding="utf8") as out:
            for path in sorted(root.rglob("*")):
                if not path.is_file() or path == sums: continue
                h = hashlib.sha256()
                with path.open("rb") as f:
                    while block := f.read(1024 * 1024): h.update(block)
                out.write(h.hexdigest() + "  " + path.relative_to(root).as_posix() + "\n")
    print(
        f"Verified {len(groups)} groups, {len(idx['leaderboards'])} leaderboards, {sum(counts.values()):,} observed runs")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("root", type=Path)
    p.add_argument("--deep", action="store_true")
    p.add_argument("--checksums", action="store_true")
    a = p.parse_args()
    verify(a.root, a.deep, a.checksums)


if __name__ == "__main__": main()
