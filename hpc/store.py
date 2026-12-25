"""Append-only successful trials, stable sharding, runtime and manifest registries."""
import fcntl
import json
import re
import sqlite3
import zlib
from collections import Counter, defaultdict
from contextlib import ExitStack, contextmanager

from identity import group_signature, shard_for, task_id
from runtime import jsonstr, selected

STORE_SCHEMA = "optibench-v1-store-1"


def pack(x): return zlib.compress(jsonstr(x).encode(), 3)


def unpack(b): return json.loads(zlib.decompress(b))


def check_layout(output, shards=None):
    files = {}
    for path in sorted(output.glob("runs-*-of-*.sqlite")):
        m = re.fullmatch(r"runs-(\d+)-of-(\d+)\.sqlite", path.name)
        if not m: raise ValueError(f"Unknown store filename: {path}")
        i, n = map(int, m.groups())
        if not 0 <= i < n or (shards is not None and shards != n): raise ValueError("Mixed or invalid shard layouts")
        shards = n
        files[i] = path
    return files, shards


def check_schema(con):
    try:
        actual = con.execute("SELECT value FROM meta WHERE key='schema'").fetchone()
    except sqlite3.Error:
        actual = None
    if actual != (STORE_SCHEMA,): raise ValueError("Incompatible SQLite schema. Choose a fresh results directory.")


@contextmanager
def locked_db(path, write=False, shards=None):
    # Shared advisory lock for export/plan, exclusive for runner. Stop writers
    # before export. SQLite uses rollback journal for shared HPC filesystems.
    with open(str(path) + ".lock", "a") as lock:
        fcntl.flock(lock, (fcntl.LOCK_EX if write else fcntl.LOCK_SH) | fcntl.LOCK_NB)
        exists = path.exists()
        if write:
            con = sqlite3.connect(path)
        else:
            con = sqlite3.connect(f"file:{path.resolve()}?mode=ro", uri=True)
        try:
            if write and not exists:
                con.executescript("""
                                  CREATE TABLE meta
                                  (
                                      key   TEXT PRIMARY KEY,
                                      value TEXT
                                  );
                                  CREATE TABLE runs
                                  (
                                      group_signature TEXT,
                                      model_config_id TEXT,
                                      rep             INTEGER,
                                      task_id         TEXT NOT NULL UNIQUE,
                                      status          TEXT NOT NULL,
                                      payload         BLOB NOT NULL,
                                      PRIMARY KEY (group_signature, model_config_id, rep)
                                  ) WITHOUT ROWID;
                                  CREATE TABLE attempts
                                  (
                                      id      INTEGER PRIMARY KEY,
                                      task_id TEXT,
                                      status  TEXT,
                                      payload BLOB
                                  );
                                  CREATE TABLE manifests
                                  (
                                      id      TEXT PRIMARY KEY,
                                      payload BLOB NOT NULL
                                  ) WITHOUT ROWID;
                                  CREATE TABLE runtimes
                                  (
                                      id      TEXT PRIMARY KEY,
                                      payload BLOB NOT NULL
                                  ) WITHOUT ROWID;
                                  """)
                con.executemany("INSERT INTO meta VALUES (?,?)", [("schema", STORE_SCHEMA), ("shards", str(shards))])
                con.commit()
            check_schema(con)
            if shards is not None and con.execute("SELECT value FROM meta WHERE key='shards'").fetchone() != (
                    str(shards),):
                raise ValueError("Store shard layout mismatch")
            yield con
        finally:
            con.close()


@contextmanager
def read_stores(output):
    paths, n = check_layout(output)
    with ExitStack() as stack:
        yield {i: stack.enter_context(locked_db(p, shards=n)) for i, p in paths.items()}, n


def register(con, cfg, runtime):
    con.execute("INSERT OR IGNORE INTO manifests VALUES (?,?)", (cfg["manifest_id"], pack(cfg)))
    con.execute("INSERT OR IGNORE INTO runtimes VALUES (?,?)", (runtime["runtime_id"], pack(runtime["environment"])))
    con.commit()


def save_run(con, t, r):
    group = group_signature(t[1], t[2]["pop_size"]);
    mid = t[2]["model_config_id"]
    assert t[0] == r["task_id"] == task_id(t[1], t[2], t[3])
    old = con.execute("SELECT status,payload FROM runs WHERE group_signature=? AND model_config_id=? AND rep=?",
                      (group, mid, t[3])).fetchone()
    if old:
        if old[0] == "ok": raise RuntimeError("Attempt to overwrite successful immutable trial")
        con.execute("INSERT INTO attempts(task_id,status,payload) VALUES (?,?,?)", (r["task_id"], old[0], old[1]))
    con.execute(
        "INSERT INTO runs VALUES (?,?,?,?,?,?) ON CONFLICT(group_signature,model_config_id,rep) DO UPDATE SET status=excluded.status,payload=excluded.payload",
        (group, mid, t[3], r["task_id"], r["status"], pack(r)))


def previous(con, case, pop):
    if con is None: return {}
    return {(mid, rep): status for mid, rep, status in
            con.execute("SELECT model_config_id,rep,status FROM runs WHERE group_signature=? AND rep<=?",
                        (group_signature(case, pop), case["repeats"]))}


def model_rows(con, case, m):
    if con is None or m["status"] != "supported": return []
    return [unpack(b) for (b,) in con.execute(
        "SELECT payload FROM runs WHERE group_signature=? AND model_config_id=? AND rep<=? ORDER BY rep",
        (group_signature(case, m["pop_size"]), m["model_config_id"], case["repeats"]))]


def registry(dbs):
    manifests = {};
    runtimes = {}
    for con in dbs.values():
        for key, payload in con.execute("SELECT id,payload FROM manifests"):
            if key not in manifests:
                cfg = unpack(payload)
                manifests[key] = {k: cfg[k] for k in
                                  ("versions", "execution_sha256", "numeric_environment", "identity_policy", "run_tag")}
        for key, payload in con.execute("SELECT id,payload FROM runtimes"):
            if key not in runtimes: runtimes[key] = {k: v for k, v in unpack(payload).items() if
                                                     k not in ("host", "job_id", "job_array_id")}
    return {"manifests": manifests, "runtimes": runtimes}


def plan(a, cfg):
    grouped = defaultdict(Counter)
    supported = defaultdict(list)
    for m in cfg["models"]:
        if m["status"] == "supported": supported[m["pop_size"]].append(m["model_config_id"])
    with read_stores(a.output) as (dbs, n):
        for case in cfg["cases"]:
            if not selected(case["suite"], a.only_suites): continue
            for pop in cfg["pop_sizes"]:
                mids = set(supported[pop]);
                nrep = case["repeats"]
                prev = previous(dbs.get(shard_for(case, pop, n)) if n else None, case, pop)
                stored = Counter(s for (m, r), s in prev.items() if m in mids and 1 <= r <= nrep)
                d = grouped[case["suite"]];
                expected = len(mids) * nrep;
                existing = sum(stored.values())
                d.update(expected=expected, successful_reusable=stored["ok"], recorded_non_ok=existing - stored["ok"],
                         missing=expected - existing,
                         to_run=expected - existing + (existing - stored["ok"] if a.retry_errors else 0))
    totals = Counter()
    for c in grouped.values(): totals.update(c)
    report = {"manifest_id": cfg["manifest_id"], "retry_errors": a.retry_errors, "suites": dict(grouped),
              "total": dict(totals)}
    print(json.dumps(report, indent=2))
    return report
