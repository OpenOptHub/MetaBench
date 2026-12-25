"""Schedule and commit trials for a single store shard."""
from collections import Counter, defaultdict
import concurrent.futures as cf
import itertools
import multiprocessing as mp
import os
import time

from execution import execute, worker_init
from identity import runtime_provenance, shard_for, task_id
from manifest import groups, load_manifest
from runtime import selected
from store import check_layout, locked_db, previous, register, save_run


def allocated_cpus():
    if hasattr(os, "sched_getaffinity"):
        return sorted(os.sched_getaffinity(0))
    return [None] * (os.cpu_count() or 1)


def run(a):
    cfg=load_manifest(a.manifest)
    if not any(selected(c["suite"],a.only_suites) for c in cfg["cases"]):raise ValueError("No matching suites in manifest")
    a.output.mkdir(parents=True,exist_ok=True)
    if not 0<=a.shard<a.shards: raise ValueError("invalid shard")
    check_layout(a.output,a.shards)
    available=allocated_cpus()
    if a.workers>len(available): raise ValueError(f"Requested {a.workers} workers, only {len(available)} allocated CPUs")
    path=a.output/f"runs-{a.shard:05d}-of-{a.shards:05d}.sqlite"
    runtime=runtime_provenance(cfg)
    with locked_db(path,write=True,shards=a.shards) as con:
        register(con,cfg,runtime)
        bypop=defaultdict(list)
        for m in cfg["models"]:
            if m["status"]=="supported": bypop[m["pop_size"]].append(m)
        settings={k:cfg[k] for k in ("manifest_id","seed","epoch_cap","timeout","targets","save_solutions","versions")}
        settings["runtime_id"]=runtime["runtime_id"]
        def pending():
            for case,pop in groups(cfg):
                if shard_for(case,pop,a.shards)!=a.shard or not selected(case["suite"],a.only_suites): continue
                prev=previous(con,case,pop)
                for m,rep in itertools.product(bypop[pop],range(1,case["repeats"]+1)):
                    status=prev.get((m["model_config_id"],rep))
                    if status is None or (a.retry_errors and status!="ok"):
                        yield task_id(case,m,rep),case,m,rep,settings
        ctx=mp.get_context("fork");cpus=ctx.Queue()
        for core in available[:a.workers]: cpus.put(core)
        iterator=iter(pending());count=0;start=time.monotonic();statuses=Counter()
        with cf.ProcessPoolExecutor(a.workers,mp_context=ctx,initializer=worker_init,initargs=(cpus,)) as pool:
            live={pool.submit(execute,t):t for t in itertools.islice(iterator,a.workers*2)}
            print(f"Workers={a.workers}, in-flight={len(live)}, manifest={cfg['manifest_id']}",flush=True)
            while live:
                ready,_=cf.wait(live,return_when=cf.FIRST_COMPLETED)
                for fut in ready:
                    t=live.pop(fut);r=fut.result()
                    save_run(con,t,r);count+=1;statuses[r["status"]]+=1
                    nxt=next(iterator,None)
                    if nxt is not None: live[pool.submit(execute,nxt)]=nxt
                con.commit()
                if count%100<len(ready):
                    print(f"Saved {count:,}; {count/max(1,time.monotonic()-start):.2f} runs/s; {dict(statuses)}",flush=True)
        print(f"Finished {count:,} new runs; {dict(statuses)}",flush=True)
