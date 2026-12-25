# MetaBench HPC runner

This directory contains everything needed to run the benchmark on an HPC
cluster. The runner discovers MEALPY optimizers and OPFUNU functions, executes
seeded trials under function evaluation (FE) budgets, records them in SQLite,
and exports versioned datasets for analysis and the website.

## Code map

| File | Role |
|---|---|
| [`benchmark.py`](benchmark.py) and local `run.slurm` | Command-line interface and MeluXina batch entry point |
| [`manifest.py`](manifest.py) and [`protocols.json`](protocols.json) | Workload discovery, suite rules, and experiment manifests |
| [`execution.py`](execution.py) and [`runner.py`](runner.py) | Individual trials, FE accounting, and parallel scheduling |
| [`runtime.py`](runtime.py) and [`identity.py`](identity.py) | Runtime setup, implementation discovery, and trial identity |
| [`store.py`](store.py) | Private SQLite storage, shard locking, and progress counts |
| [`publishing.py`](publishing.py) and [`verify_export.py`](verify_export.py) | Dataset export, release catalog, and validation |

## Set up the environment

Copy this directory to the cluster and run the commands below from inside it.
Use Python 3.12 with the versions pinned in [`requirements.txt`](requirements.txt).
Use the Conda environment selected in your local `run.slurm`.

```bash
source /path/to/miniconda3/etc/profile.d/conda.sh
conda activate pve_mealpy
unset PYTHONPATH
python --version
python -m pip install -r requirements.txt
python -m pip check
python -m pip freeze > environment.lock.txt
```

Generate the manifest on the HPC using the environment that will execute it.
Keep the manifest, environment snapshot, and code commit with the results.

## Create and inspect an experiment

```bash
python benchmark.py manifest --manifest manifests/base.json
python benchmark.py plan --manifest manifests/base.json
```

`manifest` creates a JSON file with the selected algorithms, cases, parameters,
budgets, seeds, and execution fingerprints. Use a new filename for a changed
experiment. `plan` reports how many trials are expected, reusable, recorded
with a non-success status, missing, and due to run.

The default scope covers nine CEC suites, populations of 30, 50, 60, and 100,
and **50 trials per valid configuration**. The baseline discovers 307
optimizers, 1,218 compatible algorithm/population configurations, and 516
function/dimension cases. The full workload is **31,424,400 planned trials**.

| Suite | Function/dimension cases | Trials at 50 repeats |
|---|---:|---:|
| CEC2005 | 75 | 4,567,500 |
| CEC2013 | 84 | 5,115,600 |
| CEC2014 | 120 | 7,308,000 |
| CEC2015 | 30 | 1,827,000 |
| CEC2017 | 116 | 7,064,400 |
| CEC2019 | 10 | 609,000 |
| CEC2020 | 37 | 2,253,300 |
| CEC2021 | 20 | 1,218,000 |
| CEC2022 | 24 | 1,461,600 |

See [`protocols.json`](protocols.json) for FE budgets, reference repeat counts,
early-stop criteria, and suite-specific deviations.

| Manifest option | Purpose |
|---|---|
| `--suites`, `--algorithms`, `--functions` | Select entries by regular expression |
| `--dimensions 10 20`, `--pop-sizes 30,50` | Select dimensions and population sizes |
| `--repeats 50` | Set trials per configuration. Use `--repeats 0` for suite reference counts. |
| `--seed` | Set the base seed from which trial seeds are derived |
| `--pilot-fe 1000` | Cap each trial at 1,000 FE for a pilot |
| `--timeout 600` | Set a wall-clock limit of 600 seconds per trial |

A small pilot can run directly inside an allocated CPU session:

```bash
python benchmark.py manifest --manifest manifests/smoke.json \
  --suites '^cec2022$' --functions '\.F12022$' --dimensions 10 \
  --pop-sizes 30 --algorithms 'Original(PSO|GWO)$' --repeats 2 --pilot-fe 1000
python benchmark.py run --manifest manifests/smoke.json \
  --output ../results-smoke --workers 2
```

## Submit and resume on MeluXina

The local `run.slurm` activates Conda inside the job and requests one CPU
node, QoS `default`, 128 cores, and a 48-hour walltime. It is kept out of
Git because it contains cluster-specific settings. Submit from this
directory and set `MELUXINA_ACCOUNT` to your project account.
[MeluXina Slurm QoS](https://docs.lxp.lu/include/slurm_qos/)

```bash
MELUXINA_ACCOUNT='YOUR_PROJECT_ACCOUNT'
sbatch --account="$MELUXINA_ACCOUNT" run.slurm
squeue --me
```

The positional arguments are manifest path, results directory, shard count,
suite regex, and optional `--retry-errors`. To start with CEC2022 using the
same baseline manifest and store:

```bash
sbatch --account="$MELUXINA_ACCOUNT" run.slurm \
  manifests/base.json ../results-v1 1 '^cec2022$'
```

- When a job stops, resubmit with the same manifest, output directory, and
  shard layout. Committed trials are reused. Interrupted trials restart
  from their first evaluation.
- Recorded failures are skipped by the regular submission. Pass
  `--retry-errors` as the fifth script argument to retry them.
- Use one writer per SQLite shard. For separate suite submissions sharing
  one shard, wait for the previous job to finish. Stop writers before
  planning against existing results, exporting, or publishing.
- Choose the shard count before the first run. For multiple shards, submit
  a SLURM array with one task per shard. The array task index selects the
  shard, starting at zero.

## Publish and verify data

The default private store is `../results-v1/`. It holds the SQLite shards
and trial history. Publish a snapshot after the writer stops:

```bash
python benchmark.py publish --manifest manifests/base.json \
  --only-suites '^cec2022$' --release-id cec2022-001 --deep
python verify_export.py ../public-data/releases/cec2022-001 --deep
```

The public catalog is `../public-data/releases.json`. Release indexes link to
group summaries (`summary.json`), FE convergence curves (`convergence.json`),
and compressed trial records (`runs.csv.gz`). Each release also includes its
manifest, provenance, leaderboard, and `SHA256SUMS`. Use a new release ID
for each snapshot.

Use `--output` to read another SQLite directory and `--public-root` to publish
elsewhere. Use `benchmark.py export --export-dir PATH` with a manifest for a
standalone export outside the release catalog. Review exported failure
tracebacks for cluster paths before putting a release online.

## Reproducibility and validation

- Trial seeds are derived from the base seed, repeat index, and function
  instance. Convergence is measured in objective evaluations.
- Trial identity includes implementation, constructor parameters,
  evaluation protocol, and runtime fingerprints. Raising the repeat count
  reuses eligible trials when these inputs match. Changes to implementation,
  runtime, or FE budget can require new trials.
- The CEC2019 FE cap is a project setting. Leaderboards report project
  rankings for eligible results. A trial that returns before reaching the
  FE budget or configured success target is recorded as `incomplete_budget`.
- The baseline workload has been checked through manifest discovery.
  The tests below use small local workloads.

```bash
python tests/test_identity.py
python tests/test_incremental.py
python tests/test_resume.py
```
