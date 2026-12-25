"""Integration test: kill a runner after some commits, resume missing work.
Runs a temporary, small CEC2022 workload; never touches user results.
Linux only.
"""
import json,os,signal,sqlite3,subprocess,sys,tempfile,time
from pathlib import Path
HERE=Path(__file__).resolve().parents[1]
def run(*args):
    return subprocess.check_output([sys.executable,str(HERE/"benchmark.py"),*map(str,args)],text=True)
def main():
    with tempfile.TemporaryDirectory() as td:
        root=Path(td);manifest=root/"kill.json";db=root/"store"
        run("manifest","--manifest",manifest,"--suites","^cec2022$","--functions",r"\.F[12]2022$",
            "--dimensions","10","--pop-sizes","30","--algorithms","Original(PSO|GWO)$","--repeats","8","--pilot-fe","10000")
        args=["run","--manifest",manifest,"--output",db,"--workers","2"]
        proc=subprocess.Popen([sys.executable,str(HERE/"benchmark.py"),*map(str,args)],start_new_session=True,
                              stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        count=0;deadline=time.monotonic()+120
        try:
            while time.monotonic()<deadline and proc.poll() is None:
                paths=list(db.glob("*.sqlite"))
                if paths:
                    try:
                        with sqlite3.connect(paths[0],timeout=.1) as con:
                            count=con.execute("SELECT COUNT(*) FROM runs").fetchone()[0]
                    except sqlite3.Error:pass
                if 0<count<32:
                    os.killpg(proc.pid,signal.SIGKILL);proc.wait();break
                time.sleep(.025)
            else:raise AssertionError("Could not interrupt after some committed rows")
        finally:
            if proc.poll() is None:os.killpg(proc.pid,signal.SIGKILL);proc.wait()
        with sqlite3.connect(next(db.glob("*.sqlite"))) as con:
            before=dict(con.execute("SELECT task_id,payload FROM runs"))
        assert 0<len(before)<32
        print(f"Committed before interruption: {len(before)}")
        print(run(*args))
        with sqlite3.connect(next(db.glob("*.sqlite"))) as con:
            after=dict(con.execute("SELECT task_id,payload FROM runs"))
            assert len(after)==32 and all(after[k]==v for k,v in before.items())
        print("Forced interruption + resume: PASS")
if __name__=="__main__":main()
