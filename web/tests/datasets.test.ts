import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { DatasetClient, selectRelease } from '../src/lib/data';
import { normalizeConfig, releaseCoverage, subset, updateQuery, withQuery } from '../src/lib/config';
import { catalogSchema, convergenceSchema, indexSchema, summarySchema } from '../src/lib/schema';

const host = 'https://test.invalid';
const dataRoot = resolve('example-public-data');
const request = async (input: RequestInfo | URL, init?: RequestInit) => {
  init?.signal?.throwIfAborted();
  const url = new URL(String(input));
  const file = url.pathname.split('/data/')[1];
  try { return new Response(new Uint8Array(await readFile(resolve(dataRoot, file)))); }
  catch { return new Response(null, { status: 404 }); }
};
const make = (fetcher: typeof fetch = request) => new DatasetClient({ catalog: '/MetaBench/data/releases.json' }, host, fetcher);
const abort = new AbortController().signal;

describe('exporter v1 compatibility', () => {
  it('loads the latest release through a project base and derives actual coverage', async () => {
    const client = make();
    const catalog = await client.catalog(abort);
    const latest = selectRelease(catalog, null)!;
    const release = await client.release(latest, abort);
    const manifest = await client.manifest(release, abort);
    expect(latest.release_id).toBe('pilot-002');
    expect(releaseCoverage(release.index, manifest)).toMatchObject({
      functions: 2, algorithms: 3, planned: 18, published: 18, successful: 18, reused: 4, failed: 0,
    });
    expect(client.rawURL(release, release.index.groups[0])).toContain('/MetaBench/data/releases/pilot-002/');
  });
  it('selects and validates the historical snapshot independently', async () => {
    const client = make();
    const catalog = await client.catalog(abort);
    const release = await client.release(selectRelease(catalog, 'pilot-001')!, abort);
    expect(release.index.coverage.observed_runs).toBe(4);
    expect(release.index.groups).toHaveLength(1);
    expect(selectRelease(catalog, 'unknown')?.release_id).toBe('pilot-002');
    expect(catalogSchema.safeParse({ ...catalog, latest: 'unknown' }).success).toBe(false);
  });
  it('only loads the requested FE curves and caches immutable files', async () => {
    const fetcher = vi.fn(request);
    const client = make(fetcher);
    const catalog = await client.catalog(abort);
    const release = await client.release(selectRelease(catalog, null)!, abort);
    await client.convergence(release, release.index.groups[1], abort);
    await client.convergence(release, release.index.groups[1], abort);
    const paths = fetcher.mock.calls.map(([url]) => String(url));
    expect(paths.filter(path => path.includes('/f02/'))).toHaveLength(1);
    expect(paths.some(path => path.includes('/f01/') || path.includes('runs.csv.gz'))).toBe(false);
  });
  it('preserves planned conditions without requesting missing artifacts', async () => {
    const fetcher = vi.fn(request);
    const client = make(fetcher);
    const release = await client.release(selectRelease(await client.catalog(abort), null)!, abort);
    expect(await client.summary(release, { ...release.index.groups[0], files: {} }, abort)).toBeUndefined();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('surfaces missing files and rejects data from a different group', async () => {
    const client = make();
    const release = await client.release(selectRelease(await client.catalog(abort), null)!, abort);
    const [a, b] = release.index.groups;
    await expect(client.summary(release, { ...a, files: { summary: 'missing.json' } }, abort)).rejects.toThrow('HTTP 404');
    await expect(client.summary(release, { ...a, files: b.files }, abort)).rejects.toThrow('do not match');
  });
  it('resolves independently configured data mirrors', async () => {
    const fetcher = vi.fn(request);
    const client = new DatasetClient({ catalog: '/data/releases.json', summaries: 'https://summary.invalid/data/',
      raw: 'https://raw.invalid/export/' }, host, fetcher);
    const release = await client.release(selectRelease(await client.catalog(abort), null)!, abort);
    const group = release.index.groups[0];
    await client.summary(release, group, abort);
    expect(String(fetcher.mock.calls.at(-1)?.[0])).toContain('https://summary.invalid/data/releases/');
    expect(client.rawURL(release, group)).toContain('https://raw.invalid/export/releases/');
  });
  it('propagates cancellation and can retry a network failure', async () => {
    const fetch = vi.fn(request).mockRejectedValueOnce(new TypeError('network'));
    const client = make(fetch);
    await expect(client.catalog(abort)).rejects.toThrow('dataset host');
    await expect(client.catalog(abort)).resolves.toHaveProperty('latest', 'pilot-002');
    await expect(client.catalog(AbortSignal.abort())).rejects.toHaveProperty('name', 'AbortError');
  });
  it('rejects invalid counts, checkpoints, and missing scientific fields', async () => {
    const client = make();
    const release = await client.release(selectRelease(await client.catalog(abort), null)!, abort);
    const group = release.index.groups[0];
    const curve = (await client.convergence(release, group, abort))!;
    const summary = (await client.summary(release, group, abort))!;
    expect(convergenceSchema.safeParse({ ...curve, x_axis: 'epochs' }).success).toBe(false);
    expect(convergenceSchema.safeParse({ ...curve, checkpoints: [1, 1] }).success).toBe(false);
    expect(indexSchema.safeParse({ ...release.index, coverage: { ...release.index.coverage, expected_runs: -1 } }).success).toBe(false);
    expect(summarySchema.safeParse({ ...summary, rows: [{ ...summary.rows[0], fitness: 0 }] }).success).toBe(false);
  });
});

describe('dynamic filters and URL state', () => {
  it('selects only a valid release configuration with stale query values', async () => {
    const client = make();
    const release = await client.release(selectRelease(await client.catalog(abort), null)!, abort);
    const config = normalizeConfig(release.index, new URLSearchParams('suite=unknown&dimension=99&population=400'));
    expect(config).toMatchObject({ suite: 'cec2022', dimension: 10, population: 30 });
    expect(config.groups).toHaveLength(2);
  });
  it('round-trips explicit empty subsets and preserves a Pages subpath', () => {
    const old = new URLSearchParams('release=pilot-001&group=old');
    const changed = updateQuery(old, { group: [], algorithm: ['mealpy.A', 'mealpy.B'], population: 30 });
    expect(subset(['old'], changed, 'group')).toEqual([]);
    expect(subset(['mealpy.A', 'mealpy.B'], changed, 'algorithm')).toEqual(['mealpy.A', 'mealpy.B']);
    expect(withQuery('/MetaBench/metabench/compare/', { release: 'pilot-002', algorithm: ['A', 'B'] }))
      .toBe('/MetaBench/metabench/compare/?release=pilot-002&algorithm=A&algorithm=B');
    expect(old.get('group')).toBe('old');
  });
});
