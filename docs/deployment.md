# Deploy MetaBench on GitHub Pages

## Enable Pages

1. In the intended repository, open **Settings → Pages** and choose **GitHub Actions** as the source.
2. Push the changes to the default branch, or manually run **Deploy GitHub Pages** from **Actions** on that branch. The current workflow watches `main`.
3. Review the build and deployment jobs, then open the environment URL. Verify a nested workspace and switch pilot releases.

The workflow uses `configure-pages` to derive the canonical origin and base path. The `MetaBench` repository serves the benchmark dashboard at `https://openopthub.github.io/MetaBench/` and workspace pages such as `https://openopthub.github.io/MetaBench/leaderboard/`. The organization site is hosted separately at `https://openopthub.github.io/`. Old links under `/MetaBench/metabench/` redirect to the corresponding workspace and retain query parameters and fragments.

The build uploads only `web/dist/`, with directory routes for direct linking and refresh. An allowlist verifies the generated pages, assets, and reviewed pilot files. It also checks canonical URLs, validates local paths, verifies pilot checksums, and enforces an 8 MiB output budget. Private files, stores, and unpublished runs live outside this artifact.

See [GitHub Pages publishing source](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site).

## Dataset storage

GitHub Pages hosts the static website and, by default, two small pilot snapshots. Full release trees belong in public HTTPS object storage or a research archive. Preserve each immutable release path and record the DOI when an archive provides one.

1. Export through `hpc/benchmark.py publish` and verify all files. Review raw records for cluster-specific paths, tracebacks, or other sensitive metadata before making them public.
2. Upload the immutable snapshot at the intended data host. Publish the release catalog after the corresponding files are accessible. Use separate cache policy for the mutable catalog and immutable release objects.
3. Set `PUBLIC_CATALOG_URL` under **Settings → Secrets and variables → Actions → Variables**. Configure `PUBLIC_SUMMARY_BASE`, `PUBLIC_CONVERGENCE_BASE`, and `PUBLIC_RAW_BASE` if those file types use separate hosts.
4. Configure CORS on the catalog, index, manifest, leaderboard, summary, convergence, and provenance hosts for the Pages origin. A raw archive needs browser-readable CORS for in-page distributions. Direct archive links are also available.
5. Redeploy when changing the build variables. Publishing another release to the existing catalog is sufficient when its URL remains stable.

Use public HTTPS URLs. Treat build variables as public configuration because their values appear in the generated site. The initial download per research page is the catalog and its current release metadata. Further requests follow the selected algorithms, dimension, population, or function groups.

## Verify locally

```bash
cd web
npm ci
npm run check
npm test
npm run build
npm run verify
npx playwright install chromium
npm run test:e2e
```

For repository Pages, set `PAGES_BASE=/MetaBench` on both build and runtime verification commands. Use `PAGES_SITE` to set the canonical origin. See the [website guide](../web/README.md) for mirrored data and local preview.
