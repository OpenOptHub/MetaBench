"""Execution semantics. Hash this file separately from publication code."""
import functools
import importlib
import inspect
import logging
import math
import os
from pathlib import Path
import random
import signal
import time
import traceback

from runtime import bounds, fingerprint, resolve

import mealpy
from mealpy.utils.problem import Problem
import numpy as np
import opfunu

def clean(x):
    if isinstance(x,np.ndarray): return clean(x.tolist())
    if isinstance(x,np.generic): return clean(x.item())
    if isinstance(x,dict): return {str(k):clean(v) for k,v in x.items()}
    if isinstance(x,(tuple,list)): return [clean(v) for v in x]
    if isinstance(x,float) and not math.isfinite(x): return None
    if isinstance(x,(str,int,float,bool,type(None))): return x
    return repr(x)

def create_function(cls,d,inst,seed):
    kw={} if d is None else {"ndim":d}
    params=inspect.signature(cls).parameters
    if "instance" in params: kw["instance"]=inst
    if "seed" in params: kw["seed"]=seed
    return cls(**kw)

class StopBudget(BaseException): pass
class StopTarget(BaseException): pass
class StopTimeout(BaseException): pass

class Objective:
    def __init__(self,f,case,targets):
        self.f=f;self.case=case;self.targets=targets
        self.lb=np.asarray(case["lb"]);self.ub=np.asarray(case["ub"])
        self.budget=case["max_fe"];self.opt=case["optimum"]
        self.checkpoint_set=set(case["checkpoints"])
        self.nfe=0;self.best=float("inf");self.solution=None;self.best_fe=None
        self.trace={};self.hits={};self.negative_error=False
        self.pending_targets=list(targets)
    def __call__(self,x):
        if self.nfe>=self.budget: raise StopBudget
        x=np.asarray(x)
        if x.shape!=self.lb.shape or not np.isfinite(x).all():
            raise ValueError("invalid candidate")
        # Use the package-supplied search range consistently, including CEC2005.
        if (x<self.lb).any() or (x>self.ub).any():
            raise ValueError("candidate outside OPFUNU search bounds")
        self.nfe+=1
        val=float(self.f.evaluate(x))
        if not math.isfinite(val): raise FloatingPointError("objective returned nonfinite value")
        if val<self.best:
            self.best=val;self.solution=x.copy();self.best_fe=self.nfe
        if self.opt is not None:
            err=abs(val-self.opt)
            if val-self.opt<-1e-8: self.negative_error=True
            while self.pending_targets and err<=self.pending_targets[0]:
                t=self.pending_targets.pop(0);self.hits[str(t)]=self.nfe
        if self.nfe in self.checkpoint_set: self.trace[str(self.nfe)]=self.best
        threshold=self.case["stop_error"]
        if threshold is not None and self.opt is not None and abs(val-self.opt)<=threshold: raise StopTarget
        return val

def cec2019_digits(fitness):
    # Count the consecutive matching significant decimal digits of 1.000000000.
    from decimal import Decimal
    if fitness is None or fitness<1 or fitness>=2:return 0
    actual=format(Decimal(str(fitness)),"f").replace(".","").ljust(10,"0")
    count=0
    for a,b in zip(actual,"1000000000"):
        if a!=b:break
        count+=1
    return count

def worker_init(cpus):
    logging.disable(logging.CRITICAL)
    module=importlib.import_module("mealpy.optimizer")
    module.tqdm=functools.partial(module.tqdm,disable=True)
    # Pin each long-lived process to a unique allocated CPU when supported.
    core=cpus.get()
    if core is not None: os.sched_setaffinity(0,{core})
    signal.signal(signal.SIGALRM,lambda *_: (_ for _ in ()).throw(StopTimeout()))

def execute(task):
    key,case,model,rep,settings=task
    pop=model["pop_size"];seed=int(np.random.SeedSequence([settings["seed"],rep,case["instance"] or 0]).generate_state(1)[0])
    r=dict(task_id=key,case_id=case["case_id"],suite=case["suite"],function_id=case["function_id"],dimension=case["dimension"],instance=case["instance"],max_fe=case["max_fe"],algorithm_id=model["algorithm_id"],
           pop_size=pop,repeat=rep,seed=seed,status="error",termination_reason=None,
           manifest_id=settings["manifest_id"],algorithm_impl_id=model["algorithm_impl_id"],
           function_impl_id=case["function_impl_id"],model_config_id=model["model_config_id"],protocol_id=case["protocol_id"],
           executed_mealpy_version=settings["versions"]["mealpy"],executed_opfunu_version=settings["versions"]["opfunu"],
           runtime_id=settings["runtime_id"],worker_pid=os.getpid(),
           worker_cpu=next(iter(os.sched_getaffinity(0))) if hasattr(os,"sched_getaffinity") else None)
    obj=None;model_obj=None;t0=time.perf_counter();cpu0=time.process_time()
    random.seed(seed);np.random.seed(seed)
    try:
        if settings["timeout"]: signal.setitimer(signal.ITIMER_REAL,settings["timeout"])
        f=create_function(resolve(case["function_id"]),case["dimension"],case["instance"],seed)
        support=getattr(f,"support_path",None)
        rel=Path(support).resolve().relative_to(Path(opfunu.__file__).resolve().parent).as_posix() if support else None
        if rel!=case.get("support_data_dir"): raise ValueError("Support data directory changed since manifest")
        lb,ub=bounds(f)
        if fingerprint([lb.tolist(),ub.tolist()])!=case["bounds_sha256"] or f.ndim!=case["dimension"]:
            raise ValueError("case changed since manifest")
        if (None if f.f_global is None else float(f.f_global))!=case["optimum"]: raise ValueError("optimum changed")
        obj=Objective(f,case,settings["targets"])
        model_obj=resolve(model["algorithm_id"])(epoch=settings["epoch_cap"],pop_size=pop)
        if clean(model_obj.get_parameters())!=model["parameters"]: raise ValueError("optimizer parameters changed since manifest")
        r["initial_pop_size"]=int(model_obj.pop_size)
        if model_obj.pop_size!=pop: raise ValueError("population changed at initialization")
        problem=Problem(bounds=mealpy.FloatVar(lb=lb,ub=ub,name="x"),minmax="min",
                        obj_func=obj,log_to=None,save_population=False)
        problem._n_objs=1;problem.obj_weights=np.ones(1)
        try:
            model_obj.solve(problem,mode="single",seed=seed)
            r.update(status="ok" if obj.nfe==obj.budget else "incomplete_budget",
                     termination_reason="max_fe" if obj.nfe==obj.budget else "optimizer_returned_early")
        except StopBudget: r.update(status="ok",termination_reason="max_fe")
        except StopTarget: r.update(status="ok",termination_reason="target_reached")
    except StopTimeout: r.update(status="timeout",termination_reason="timeout")
    except Exception as e:
        r.update(error=f"{type(e).__name__}: {e}",traceback=traceback.format_exc(limit=12),termination_reason="exception")
    finally:
        signal.setitimer(signal.ITIMER_REAL,0)
        r.update(wall_seconds=time.perf_counter()-t0,cpu_seconds=time.process_time()-cpu0,
                 actual_fe=obj.nfe if obj else 0,best_fe=obj.best_fe if obj else None,
                 best_fitness=obj.best if obj and math.isfinite(obj.best) else None,
                 negative_error=bool(obj and obj.negative_error),convergence=obj.trace if obj else {},
                 target_hits=obj.hits if obj else {},final_pop_size=clean(getattr(model_obj,"pop_size",None)))
        if obj and settings["save_solutions"] and obj.solution is not None: r["best_solution"]=obj.solution.tolist()
        r["signed_error"]=r["best_fitness"]-case["optimum"] if r["best_fitness"] is not None and case["optimum"] is not None else None
        r["absolute_error"]=abs(r["signed_error"]) if r["signed_error"] is not None else None
        r["reported_error"]=None if r["signed_error"] is None or r["signed_error"] < -1e-8 else (0.0 if r["absolute_error"]<=1e-8 else r["signed_error"])
        if case["suite"]=="cec2019": r["cec2019_matching_digits"]=cec2019_digits(r["best_fitness"])
        # Early-stop values carried forward for plotting only, explicitly marked.
        if r["termination_reason"]=="target_reached":
            r["carried_forward_after_fe"]=r["actual_fe"]
            for cp in case["checkpoints"]:
                if cp>=r["actual_fe"]: r["convergence"][str(cp)]=r["best_fitness"]
    return clean(r)

