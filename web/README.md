# OpenOptHub website

Astro generates directory-based static routes. React islands provide the research workspaces. TypeScript, Zod, TanStack Table, ECharts, Lucide, and shared CSS tokens cover data validation, tables, charting, icons, and light/dark themes. The comparison page loads ECharts separately when chart data is ready.

## Development

Use Node.js 24 or newer. Run the following from `web/`.

```bash
npm ci
npm run dev
npm run check
npm test
npm run build
npm run verify
npx playwright install chromium
npm run test:e2e
```

Run `npm run preview` to serve the static build. Playwright starts its own preview server and expects the current build under `dist/`. Set `PLAYWRIGHT_CHANNEL=chrome` to use an installed Chrome instead of Playwright Chromium.

Run the same build and browser tests with a repository prefix.

```bash
export PAGES_SITE=https://openopthub.github.io
export PAGES_BASE=/MetaBench
npm run build
npm run verify
npm run test:e2e
```

## Source map

| Path | Responsibility |
| --- | --- |
| `src/pages/` | Organization and MetaBench routes, dataset file endpoints, sitemap, and robots |
| `src/layouts/` | Shared metadata, navigation, and research page layout |
| `src/components/` | Organization UI, preview, and research workspaces |
| `src/lib/` | Exporter models, network client, URL state, metric/ranking/statistics, and raw archive worker |
| `src/styles/` | Design tokens, theme variants, and responsive components |
| `public/brand/` | Original logos, favicon artwork, and social images |
| `example-public-data/` | Exact verified bytes of the two published pilots |
| `scripts/verify-build.mjs` | Output allowlist, path and canonical checks, pilot checksums, and artifact size budget |
| `tests/` | Vitest, Playwright, and Python preview tests |

## Data sources

The site reads the unchanged `optibench-v1` publisher schema. The catalog points to each release index. The index paths resolve relative to the index file. Summary and convergence files are fetched when the current view needs them. Raw browser exploration requires an explicit action and uses a worker with 8 MiB input and 32 MiB decompressed limits.

Pass public build variables in the shell or through GitHub repository Actions variables.

| Variable | Example or meaning |
| --- | --- |
| `PAGES_SITE` | Site origin, such as `https://openopthub.github.io` |
| `PAGES_BASE` | Empty for an organization site, or `/MetaBench` for repository Pages |
| `PUBLIC_REPOSITORY_URL` | Repository link used by the site |
| `PUBLIC_CATALOG_URL` | Full HTTPS URL of the externally hosted `releases.json` |
| `PUBLIC_SUMMARY_BASE` | Optional summary mirror root containing `releases/` |
| `PUBLIC_CONVERGENCE_BASE` | Optional convergence mirror root containing `releases/` |
| `PUBLIC_RAW_BASE` | Optional raw archive root containing `releases/` |

With no catalog override, the build includes the two reviewed, checksum-verified pilot snapshots. Setting `PUBLIC_CATALOG_URL` omits bundled data. Each mirror retains `releases/<release-id>/<group-path>/<file>`. For DOI archives without browser CORS, host the JSON files on a CORS-enabled mirror and surface the archive separately as a download.

The compatibility command `python3 web/build_pages.py --catalog-url URL --base /MetaBench` delegates to Astro, using dependencies already installed. The optional Python preview can serve the build and a local published data tree.

```bash
python3 web/serve.py --data-root /path/to/public-data
```

Run it from the repository root after building. For a subpath build, pass the matching `--base /MetaBench`.

## Maintenance

Publish a release from the HPC engine after reviewing the exported files. The website derives options and coverage from manifests and indexes, so new implementations, suites, dimensions, and populations published under the schema appear automatically. For a new MEALPY or OPFUNU version, regenerate and verify the experiment manifest in the intended environment before scheduling or publishing.

For a new independent OpenOptHub project, add its page and project entry, then add public routes to the sitemap. Project-specific navigation and data loading live outside the organization pages.

See the [deployment guide](../docs/deployment.md) for Pages configuration and the [benchmark guide](../hpc/README.md) for HPC execution.

## Validation and scientific limits

The unit tests compare custom pilot rankings with the published boards and validate Friedman, Kendall’s W, and Iman–Davenport statistics against SciPy reference values. The pilot releases support descriptive ranking and trial distributions. Approximate omnibus p-values require at least 11 complete function blocks and 7 algorithms, distinct functions, and confirmation of block independence.

Trial-level Wilcoxon and Mann–Whitney tests, Holm-adjusted post hoc comparisons, and critical-difference diagrams are future work once their assumptions can be supported and validated. Violin plots need enough observations for a meaningful density estimate. The current comparison view provides published boxplots, histograms, and empirical CDFs.

In local Chrome with Lighthouse 13.9.1 mobile simulation, the organization homepage, methodology, and comparison pages each scored 100 for performance, accessibility, best practices, and SEO. Cumulative layout shift was 0 on those runs. The comparison page loads the ECharts bundle on demand. The verified Pages artifact occupies about 2.2 MB with pilot data and 1.9 MB with an external catalog.
