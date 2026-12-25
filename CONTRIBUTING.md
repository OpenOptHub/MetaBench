# Contributing to OpenOptHub

Open an issue for benchmark discrepancies, website bugs, or research proposals. Include a release ID and group configuration when relevant. For reproducibility questions, include the manifest identity, library versions, and a minimal way to reproduce the result.

## Website changes

Use Node.js 24 or newer. In `web/`, run `npm ci`, `npm run dev`, `npm run check`, and `npm test`. Build before running Playwright. Check both the organization root and a repository subpath when changing URLs or data links. See the [website guide](web/README.md).

## Benchmark changes

Use the Python 3.12 environment and pinned packages in the [HPC guide](hpc/README.md). Run the existing identity, incremental execution, and resume tests. Use new release IDs for newly published data. Keep private stores and unpublished HPC output local.

Describe the experiment or UX change in your pull request, including tests and the release or protocol affected.
