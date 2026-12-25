# OpenOptBench v1

Reproducible benchmarks for MEALPY 3.1.0 optimizers on OPFUNU 1.2.0 CEC functions. The HPC runner tracks function evaluations (FE), stores trials in SQLite, and publishes versioned datasets for the website.

- [`hpc/`](hpc/README.md) contains the benchmark CLI, SLURM script, Python dependencies, and the detailed HPC guide.
- [`web/`](web/) contains the static site, GitHub Pages build, local preview, and two pilot releases.
- `results-v1/` holds private SQLite results. `public-data/` holds published releases. Both are generated next to `hpc/`.

## Run on MeluXina

From the repository root on your machine, copy `hpc/` to the cluster. Set `HPC_HOST` to your SSH alias or host.

```bash
HPC_HOST='YOUR_SSH_HOST'
ssh "$HPC_HOST" 'mkdir -p ~/projects/OpenOptBench/hpc'
rsync -av --exclude='.venv/' --exclude='__pycache__/' --exclude='manifests/' \
  hpc/ "$HPC_HOST:projects/OpenOptBench/hpc/"
ssh "$HPC_HOST"
```

On MeluXina, make Python 3.12 available and run these commands inside the copied directory. Replace `YOUR_PROJECT_ACCOUNT` with your SLURM account.

```bash
cd ~/projects/OpenOptBench/hpc
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python -m pip check

python benchmark.py manifest --manifest manifests/base.json
python benchmark.py plan --manifest manifests/base.json
sbatch --account=YOUR_PROJECT_ACCOUNT run.slurm
squeue --me
```

The manifest fixes the experiment definition for subsequent runs. The baseline uses 50 trials per valid algorithm, function, dimension, and population combination across nine CEC suites, for **31,424,400 planned trials**. Use `python benchmark.py manifest --help` to see filters and overrides. Suite and FE rules are in [`hpc/protocols.json`](hpc/protocols.json).

[`hpc/run.slurm`](hpc/run.slurm) requests one CPU node, 128 cores, and up to 48 hours with QoS `default`. After a job stops, submit the same command with the same manifest and results directory to resume pending trials. Keep one writer per SQLite shard. [MeluXina Slurm QoS](https://docs.lxp.lu/include/slurm_qos/)

## Publish data

After the writing job stops, run from the benchmark code directory:

```bash
python benchmark.py publish --manifest manifests/base.json \
  --release-id base-001 --deep
```

Use a new release ID for each snapshot. The catalog is written to `../public-data/releases.json` and links to release indexes, summaries, convergence curves, and compressed trial CSVs. Use `--output` to select a different SQLite directory or `--public-root` to select a different publication directory. The website reads the public catalog over HTTP.

## Preview and deploy the website

From the repository root, run `python3 web/serve.py` and open [localhost:8000](http://127.0.0.1:8000). The preview uses the included pilot data. Pass `--data-root /path/to/public-data` to preview a published dataset.

Host the public release tree and build the site with its catalog URL:

```bash
python3 web/build_pages.py --catalog-url https://data.example.org/openoptbench/releases.json
```

Deploy `web/dist/` as the Pages artifact. To build a demo with the bundled pilots, omit `--catalog-url`. If the public data is hosted on another origin, allow the Pages origin to fetch the JSON files via CORS. [GitHub Pages custom workflows](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)
