"""Real small integration run using installed MEALPY/OPFUNU; independent scratch DB."""
import json,subprocess,sys,tempfile,hashlib
from pathlib import Path
from collections import Counter
import csv,gzip
HERE=Path(__file__).resolve().parents[1]
def run(*args,expect_success=True):
    p=subprocess.run([sys.executable,str(HERE/"benchmark.py"),*map(str,args)],text=True,capture_output=True)
    if expect_success and p.returncode:raise AssertionError(p.stdout+p.stderr)
    if not expect_success:assert p.returncode!=0
    return p.stdout
def read(p):return json.loads(Path(p).read_text())
def checksums(root):return {p.relative_to(root).as_posix():hashlib.sha256(p.read_bytes()).hexdigest() for p in root.rglob("*") if p.is_file()}
def main():
    with tempfile.TemporaryDirectory() as td:
        root=Path(td);a=root/"a.json";b=root/"b.json";c=root/"c.json";store=root/"db";public=root/"public"
        base=["--suites","^cec2022$","--dimensions","10","--pop-sizes","30","--pilot-fe","1000"]
        run("manifest","--manifest",a,*base,"--functions",r"\.F12022$","--algorithms","Original(PSO|GWO)$","--repeats","2")
        run("run","--manifest",a,"--output",store,"--workers","2")
        assert "Finished 0 new runs" in run("run","--manifest",a,"--output",store,"--workers","2")
        run("publish","--manifest",a,"--output",store,"--public-root",public,"--release-id","pilot-a","--deep")
        old=checksums(public/"releases"/"pilot-a")
        run("manifest","--manifest",b,*base,"--functions",r"\.F[12]2022$","--algorithms","Original(PSO|GWO|DE)$","--repeats","3")
        p=read_plan(run("plan","--manifest",b,"--output",store))
        assert p["expected"]==18 and p["successful_reusable"]==4 and p["to_run"]==14
        assert "Finished 14 new runs" in run("run","--manifest",b,"--output",store,"--workers","2")
        assert "Finished 0 new runs" in run("run","--manifest",b,"--output",store,"--workers","2")
        run("publish","--manifest",b,"--output",store,"--public-root",public,"--release-id","pilot-b","--deep")
        idx=read(public/"releases"/"pilot-b"/"index.json");assert idx["coverage"]["reused_runs"]==4
        assert checksums(public/"releases"/"pilot-a")==old
        run("publish","--manifest",b,"--output",store,"--public-root",public,"--release-id","pilot-a",expect_success=False)
        assert checksums(public/"releases"/"pilot-a")==old
        # A changed budget is a new protocol, so reuse is zero.
        run("manifest","--manifest",c,*base[:-2],"--pilot-fe","1001","--functions",r"\.F12022$","--algorithms","Original(PSO|GWO)$","--repeats","2")
        p=read_plan(run("plan","--manifest",c,"--output",store));assert p["successful_reusable"]==0 and p["to_run"]==4
        # Simulate one recorded failed attempt without changing successful trials.
        # Retried failure stays archived in attempts.
        import sqlite3,zlib
        path=next(store.glob("*.sqlite"))
        with sqlite3.connect(path) as con:
            tid,payload=con.execute("SELECT task_id,payload FROM runs LIMIT 1").fetchone()
            row=json.loads(zlib.decompress(payload));row["status"]="timeout";row["termination_reason"]="timeout"
            con.execute("UPDATE runs SET status='timeout',payload=? WHERE task_id=?",(zlib.compress(json.dumps(row).encode()),tid))
        assert "Finished 0 new runs" in run("run","--manifest",b,"--output",store,"--workers","2")
        assert "Finished 1 new runs" in run("run","--manifest",b,"--output",store,"--workers","2","--retry-errors")
        with sqlite3.connect(path) as con:assert con.execute("SELECT COUNT(*) FROM attempts").fetchone()[0]==1
    print("Incremental integration: actual execution, stable IDs, retries, release immutability, changed protocol: PASS")
def read_plan(s):return json.loads(s)["total"]
if __name__=="__main__":main()
