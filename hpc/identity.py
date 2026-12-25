"""Conservative, content-addressed execution identity (v1).

Module scope intentionally invalidates all classes in an edited module.
Catalog-only imports and __version__ in package roots are excluded in modules
mode. Use strict policy when package-wide coupling cannot be audited.
"""
import ast
from functools import lru_cache
import hashlib
from importlib import metadata, util
import os
from pathlib import Path
import platform
import re

from runtime import VERSIONS, environment, fingerprint, resolve

import mealpy
import opfunu

ROOTS={"mealpy":Path(mealpy.__file__).resolve().parent,
       "opfunu":Path(opfunu.__file__).resolve().parent}

@lru_cache(None)
def sha(path):
    h=hashlib.sha256()
    with Path(path).open("rb") as f:
        while b:=f.read(1024*1024): h.update(b)
    return h.hexdigest()

@lru_cache(None)
def tree(root):
    return {p.relative_to(root).as_posix():sha(p) for p in sorted(root.rglob("*"))
            if p.is_file() and "__pycache__" not in p.parts and p.suffix not in (".pyc",".pyo")}

def catalog_hash(path,package,relative):
    """Exclude ONLY known catalog imports and version assignments."""
    body=[]
    for node in ast.parse(path.read_text(encoding="utf-8")).body:
        if relative=="__init__.py" and isinstance(node,ast.Assign) and all(
            isinstance(t,ast.Name) and t.id=="__version__" for t in node.targets):
            continue
        if isinstance(node,ast.ImportFrom) and node.level==1:
            if package=="mealpy" and relative=="__init__.py" and re.fullmatch(r"[a-z]+_based",node.module or ""):
                continue
            if package=="opfunu" and relative=="cec_based/__init__.py" and re.fullmatch(r"cec\d{4}(?:_\w+)?",node.module or ""):
                continue
        body.append(ast.dump(node,include_attributes=False))
    return fingerprint(body)

@lru_cache(None)
def shared_sources(package,policy):
    root=ROOTS[package]
    if policy=="strict": return tree(root)
    out={}
    for path in sorted(root.glob("*.py")):
        rel=path.relative_to(root).as_posix()
        out[rel]=catalog_hash(path,package,rel) if rel=="__init__.py" else sha(path)
    for path in sorted((root/"utils").rglob("*")):
        if path.is_file() and "__pycache__" not in path.parts and path.suffix not in (".pyc",".pyo"):
            out[path.relative_to(root).as_posix()]=sha(path)
    if package=="opfunu":
        for name in ("cec.py","__init__.py"):
            p=root/"cec_based"/name
            rel=p.relative_to(root).as_posix()
            out[rel]=catalog_hash(p,package,rel) if name=="__init__.py" else sha(p)
    return out

def module_path(name):
    root,_,rest=name.partition(".")
    if root not in ROOTS:return None
    base=ROOTS[root].joinpath(*rest.split(".")) if rest else ROOTS[root]
    for p in (base.with_suffix(".py"),base/"__init__.py"):
        if p.is_file():return p
    return None

@lru_cache(None)
def module_sources(name):
    """Track static internal imports plus MRO modules, without walking catalogs."""
    package=name.split(".")[0];root=ROOTS[package];out={};seen=set()
    def visit(mod):
        if mod in seen:return
        seen.add(mod)
        path=module_path(mod)
        if path is None or mod.split(".")[0]!=package:return
        rel=path.relative_to(root).as_posix()
        if path.name=="__init__.py":
            out[rel]=catalog_hash(path,package,rel) if rel in ("__init__.py","cec_based/__init__.py") else sha(path)
            return
        out[rel]=sha(path)
        # Parent package initialization can have behavior.
        for parent in path.parents:
            if parent==root:break
            init=parent/"__init__.py"
            if init.exists():
                rel=init.relative_to(root).as_posix()
                out[rel]=catalog_hash(init,package,rel) if rel=="cec_based/__init__.py" else sha(init)
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            if isinstance(node,ast.Import):
                for alias in node.names:visit(alias.name)
            elif isinstance(node,ast.ImportFrom):
                if node.level:
                    try: target=util.resolve_name("."*node.level+(node.module or ""),mod.rpartition(".")[0])
                    except ImportError:continue
                else:target=node.module or ""
                visit(target)
                for alias in node.names:visit(target+"."+alias.name)
    visit(name)
    return out

@lru_cache(None)
def implementation_source(name,policy,support_data_dir=None):
    cls=resolve(name);package=name.split(".")[0];root=ROOTS[package]
    files=dict(shared_sources(package,policy))
    for base in cls.__mro__:
        if base.__module__.startswith(package+"."):
            files.update(module_sources(base.__module__))
    if package=="opfunu" and policy=="modules":
        # Hash all support-data bytes for this suite (including files not loaded in midpoint probe).
        suffix=cls.__module__.split(".")[-1][3:]
        candidates={root/"cec_based"/("data_"+suffix)}
        if suffix=="2026_gnbg":candidates.add(root/"cec_based"/"data_2026")
        if support_data_dir:candidates.add(root/support_data_dir)
        for path in candidates:
            if path.is_dir():
                files.update({(path.relative_to(root)/k).as_posix():v for k,v in tree(path).items()})
    return {"package":package,"qualified_name":name,"policy":policy,"support_data_dir":support_data_dir,"files":files}

def numeric_environment():
    # Resolve installed transitive runtime dependencies. Version of mealpy/opfunu
    # itself is PROVENANCE, not an identity input; their content is hashed.
    from packaging.requirements import Requirement
    pending=["mealpy","opfunu","numpy","scipy","pandas","tqdm","packaging"]
    visited=set();deps={}
    while pending:
        p=pending.pop().lower()
        if p in visited:continue
        visited.add(p)
        ver=metadata.version(p)
        if p not in ("mealpy","opfunu"):deps[p]=ver
        for line in metadata.requires(p) or []:
            req=Requirement(line)
            if req.marker is None or req.marker.evaluate({"extra":""}):pending.append(req.name)
    return {"python":platform.python_version(),"implementation":platform.python_implementation(),
            "system":platform.system(),"machine":platform.machine(),"dependencies":deps}

def execution_identity():
    return fingerprint({p:sha(Path(__file__).with_name(p)) for p in
                        ("execution.py","runtime.py","identity.py")})

def attach_identities(cfg,policy,run_tag):
    cfg["identity_policy"]=policy;cfg["run_tag"]=run_tag
    cfg["execution_sha256"]=execution_identity();cfg["numeric_environment"]=numeric_environment()
    cfg["implementation_registry"]={"algorithms":{},"functions":{},"protocols":{}}
    reg=cfg["implementation_registry"]
    for m in cfg["models"]:
        source=implementation_source(m["algorithm_id"],policy)
        impl=fingerprint(source)
        reg["algorithms"][impl]=source;m["algorithm_impl_id"]=impl
        m["model_config_id"]=fingerprint({k:m.get(k) for k in ("algorithm_impl_id","pop_size","epoch_cap","parameters","parameter_overrides","status","initial_pop_size")})
    for c in cfg["cases"]:
        source=implementation_source(c["function_id"],policy,c.get("support_data_dir"))
        impl=fingerprint(source);reg["functions"][impl]=source;c["function_impl_id"]=impl
        # Run count, case display names, paper URLs, manifest selection and
        # installed package version labels do not change a trial.
        protocol={k:c[k] for k in ("case_id","dimension","instance","max_fe","stop_error","optimum","bounds_sha256","checkpoints","metric_scope")}
        protocol.update({k:cfg[k] for k in ("seed","epoch_cap","timeout","targets","save_solutions","run_tag","execution_sha256","numeric_environment","identity_policy")})
        protocol["seed_policy"]="numpy-SeedSequence(base_seed,repeat,instance_or_zero)"
        c["protocol_id"]=fingerprint(protocol);reg["protocols"][c["protocol_id"]]=protocol

def verify_runtime(cfg):
    if cfg["versions"]!=VERSIONS:raise ValueError("Installed versions differ from manifest; generate a new manifest under current packages")
    if cfg["execution_sha256"]!=execution_identity() or cfg["numeric_environment"]!=numeric_environment():
        raise ValueError("Execution code or numeric environment changed; generate a new manifest")
    for section in ("algorithms","functions"):
        for key,source in cfg["implementation_registry"][section].items():
            if fingerprint(implementation_source(source["qualified_name"],cfg["identity_policy"],source.get("support_data_dir")))!=key:
                raise ValueError("Implementation changed: "+source["qualified_name"]+"; generate a new manifest")

def group_signature(case,pop):
    return fingerprint([case["function_impl_id"],case["protocol_id"],pop])

def shard_for(case,pop,n):
    # Stable across manifest additions/reordering.
    return int(group_signature(case,pop)[:16],16)%n

def task_id(case,model,rep):
    return fingerprint([group_signature(case,model["pop_size"]),model["model_config_id"],rep])

def runtime_provenance(cfg):
    env=environment()
    env.update(numeric_environment=cfg["numeric_environment"],execution_sha256=cfg["execution_sha256"],
               versions=VERSIONS,job_id=os.getenv("SLURM_JOB_ID"),job_array_id=os.getenv("SLURM_ARRAY_TASK_ID"))
    return {"runtime_id":fingerprint(env),"environment":env}
