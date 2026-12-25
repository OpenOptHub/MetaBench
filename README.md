# MetaBench

Open Optimization Hub advances optimization through open science. **MetaBench**, its first project, publishes reproducible results for MEALPY metaheuristics on OPFUNU CEC benchmark functions. It combines an HPC benchmark engine with a static research website.

| Path | Contents |
| --- | --- |
| [hpc/](hpc/README.md) | Manifest discovery, FE-based trial execution, incremental results, immutable exports, and verification |
| [web/](web/README.md) | Astro website, interactive research tools, tests, and reviewed pilot datasets |
| [docs/](docs/deployment.md) | GitHub Pages deployment and external dataset hosting |
| [CITATION.cff](CITATION.cff) | Software citation metadata |

## Run the website locally

Use Node.js 24 or newer.

```bash
cd web
npm ci
npm run dev
```

Open [localhost:4321](http://localhost:4321). The site includes two genuine pilot releases. The latest pilot contains 18 successful trials across three optimizer implementations and two CEC2022 functions. See the [website guide](web/README.md) for testing and production builds.

## Run experiments on MeluXina

Copy the HPC code from the repository root to the cluster. Set `HPC_HOST` to your SSH alias. Adjust the cluster path to match your checkout.

```bash
HPC_HOST='YOUR_SSH_HOST'
ssh "$HPC_HOST" 'mkdir -p ~/projects/MetaBench/hpc'
rsync -av --exclude='.venv/' --exclude='__pycache__/' --exclude='manifests/' \
  hpc/ "$HPC_HOST:projects/MetaBench/hpc/"
ssh "$HPC_HOST"
```

Use the same Python 3.12 environment to create and execute each manifest. Adjust the Conda init path, environment name, and SLURM account. The personal `hpc/run.slurm` is kept out of Git and copied with `rsync`.

```bash
cd ~/projects/MetaBench/hpc
source /path/to/miniconda3/etc/profile.d/conda.sh
conda activate pve_mealpy
unset PYTHONPATH
python --version
python -m pip install -r requirements.txt
python -m pip check

python benchmark.py manifest --manifest manifests/base.json
python benchmark.py plan --manifest manifests/base.json
sbatch --account=YOUR_PROJECT_ACCOUNT run.slurm
squeue --me
```

The documented baseline plans 31,424,400 trials across nine suites. The manifest fixes the experiment definition. Resume with the same manifest, output directory, and shard layout, with one writer per SQLite shard. See [the HPC guide](hpc/README.md) and [protocol rules](hpc/protocols.json).

## Publish data

After stopping writers, run from the HPC directory.

```bash
python benchmark.py publish --manifest manifests/base.json \
  --release-id base-001 --deep
python verify_export.py ../public-data/releases/base-001 --deep
```

Each publication creates a new immutable release and updates the catalog at `../public-data/releases.json`. Use `--output` to read another SQLite directory and `--public-root` to select the export directory. See [external dataset hosting](docs/deployment.md#dataset-storage).

Private SQLite stores, local job scripts, credentials, and HPC logs stay local. The Pages workflow uploads the verified website output from `web/dist/`.

## Contribute and cite

See [CONTRIBUTING.md](CONTRIBUTING.md) and [CITATION.cff](CITATION.cff). When reporting benchmark measurements, cite MetaBench and include the dataset release, manifest ID, and experimental configuration.
