"""Configure the numerical runtime and discover installed benchmark implementations."""
import hashlib
import importlib
from importlib import metadata
import inspect
import json
import os
from pathlib import Path
import pkgutil
import platform
import re
import sys

# These variables must be set before importing the numerical libraries.
for var in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS",
            "BLIS_NUM_THREADS", "VECLIB_MAXIMUM_THREADS", "NUMEXPR_NUM_THREADS"):
    os.environ[var] = "1"
os.environ.setdefault("MPLBACKEND", "Agg")

import numpy as np
import mealpy
import opfunu
from opfunu.cec_based.cec import CecBenchmark

VERSIONS = {p: metadata.version(p) for p in ("mealpy", "opfunu")}

def jsonstr(x):
    return json.dumps(x, sort_keys=True, allow_nan=False, separators=(",", ":"))

def fingerprint(x):
    return hashlib.sha256(jsonstr(x).encode()).hexdigest()

def qualified(c):
    return c.__module__ + "." + c.__name__

def resolve(name):
    module, cls = name.rsplit(".", 1)
    return getattr(importlib.import_module(module), cls)

def selected(name, pattern):
    return re.search(pattern, name, re.I) is not None

def environment():
    return dict(python=sys.version, platform=platform.platform(),
                cpu=platform.processor(), host=platform.node(),
                dependencies={p: metadata.version(p) for p in
                    ("mealpy", "opfunu", "numpy", "scipy", "pandas", "tqdm")},
                code_sha256=hashlib.sha256(Path(__file__).read_bytes()).hexdigest())

def optimizers():
    # Use package modules rather than bare class names (avoid name collisions).
    found = {qualified(c) for c in mealpy.get_all_optimizers(verbose=False).values()}
    for group in pkgutil.iter_modules(mealpy.__path__):
        if not group.name.endswith("_based"):
            continue
        pkg = importlib.import_module("mealpy." + group.name)
        if not hasattr(pkg, "__path__"):
            continue
        for item in pkgutil.iter_modules(pkg.__path__, pkg.__name__ + "."):
            module = importlib.import_module(item.name)
            for _, c in inspect.getmembers(module, inspect.isclass):
                if (c.__module__ == module.__name__ and
                    issubclass(c, mealpy.Optimizer) and not inspect.isabstract(c)):
                    found.add(qualified(c))
    return sorted(found)

def functions():
    for item in sorted(pkgutil.iter_modules(opfunu.cec_based.__path__), key=lambda x:x.name):
        if not re.match(r"cec\d{4}", item.name):
            continue
        module = importlib.import_module("opfunu.cec_based." + item.name)
        for _, cls in inspect.getmembers(module, inspect.isclass):
            if (cls.__module__ == module.__name__ and issubclass(cls, CecBenchmark)
                and not inspect.isabstract(cls) and re.match(r"F\d", cls.__name__)):
                yield item.name, cls

def bounds(f):
    lb, ub = np.asarray(f.lb, dtype=float), np.asarray(f.ub, dtype=float)
    if lb.shape != (f.ndim,) or ub.shape != lb.shape or not (
        np.isfinite(lb).all() and np.isfinite(ub).all() and (lb < ub).all()):
        raise ValueError("Invalid bounds")
    return lb, ub


