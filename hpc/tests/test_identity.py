"""Small synthetic source-tree tests; do not modify installed libraries."""
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import identity as I

def reset():
    for name in ("sha","tree","shared_sources","module_sources","implementation_source"):
        getattr(I,name).cache_clear()

def main():
    with tempfile.TemporaryDirectory() as td:
        root=Path(td)
        m=root/"mealpy";o=root/"opfunu"
        for p in (m/"utils",m/"swarm_based",o/"utils",o/"cec_based"/"data_2022",o/"cec_based"/"data_2021"):p.mkdir(parents=True)
        for p in (m/"__init__.py",o/"__init__.py"):p.write_text('__version__="1"\n')
        (m/"optimizer.py").write_text("class Optimizer: pass\n")
        (m/"swarm_based"/"__init__.py").write_text("")
        (m/"swarm_based"/"A.py").write_text("from mealpy.optimizer import Optimizer\nclass A(Optimizer): pass\n")
        (o/"cec_based"/"__init__.py").write_text("from .cec2022 import *\n")
        (o/"cec_based"/"cec.py").write_text("class CecBenchmark: pass\n")
        for year in (2021,2022):
            (o/"cec_based"/f"cec{year}.py").write_text(f"class F1{year}: pass\n")
            (o/"cec_based"/f"data_{year}"/"shift.txt").write_text("1")
        def fake_resolve(name):return type(name.rsplit(".",1)[1],(),{"__module__":name.rsplit(".",1)[0]})
        with patch.object(I,"ROOTS",{"mealpy":m,"opfunu":o}),patch.object(I,"resolve",fake_resolve):
            a="mealpy.swarm_based.A.A";f="opfunu.cec_based.cec2022.F12022";g="opfunu.cec_based.cec2021.F12021"
            def fid(name,policy="modules"):return I.fingerprint(I.implementation_source(name,policy))
            reset();a0=fid(a);f0=fid(f);g0=fid(g);strict0=fid(a,"strict")
            (m/"swarm_based"/"B.py").write_text("class B: pass\n")
            (m/"__init__.py").write_text('__version__="2"\nfrom .swarm_based import B\n')
            reset();assert fid(a)==a0 and fid(a,"strict")!=strict0
            (m/"swarm_based"/"A.py").write_text("from mealpy.optimizer import Optimizer\nclass A(Optimizer): x=1\n")
            reset();assert fid(a)!=a0 and fid(f)==f0
            a1=fid(a)
            (m/"optimizer.py").write_text("class Optimizer: x=1\n")
            reset();assert fid(a)!=a1
            (o/"cec_based"/"data_2022"/"shift.txt").write_text("2")
            reset();assert fid(f)!=f0 and fid(g)==g0
            f1=fid(f)
            (o/"cec_based"/"cec.py").write_text("class CecBenchmark: x=1\n")
            reset();assert fid(f)!=f1 and fid(g)!=g0
        reset()
    print("Source identity tests: catalog-only upgrade, new module, edited optimizer, shared core, suite data: PASS")
if __name__=="__main__":main()
