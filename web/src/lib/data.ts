import type { ZodType } from 'zod';
import {
  boardsSchema, catalogSchema, convergenceSchema, indexSchema, manifestSchema, provenanceSchema, summarySchema,
  type Catalog, type Group, type GroupMetadata, type ReleaseEntry, type ReleaseIndex, type Summary,
} from './schema';

export type DataSources = { catalog: string; summaries?: string; convergence?: string; raw?: string };
export type Release = { entry: ReleaseEntry; index: ReleaseIndex; url: URL };

export class DataError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'DataError';
  }
}

function publicURL(path: string, base: string | URL) {
  const url = new URL(path, base);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
    throw new DataError('The release contains an invalid public download URL.');
  }
  return url;
}

function relativeMirrorPath(release: Release, path: string) {
  const decoded = path.split('/').map(part => decodeURIComponent(part));
  if (decoded.some(part => !/^[\w.-]+$/.test(part) || part === '.' || part === '..')) {
    throw new DataError('Mirrored paths must use the exporter’s relative file layout.');
  }
  return 'releases/' + encodeURIComponent(release.entry.release_id) + '/' + path;
}

export function selectRelease(catalog: Catalog, id: string | null) {
  return catalog.releases.find(entry => entry.release_id === id)
    ?? catalog.releases.find(entry => entry.release_id === catalog.latest);
}

export class DatasetClient {
  private cache = new Map<string, { value: unknown; expires: number }>();
  private catalogURL: URL;

  constructor(private sources: DataSources, origin: string, private fetcher: typeof fetch = globalThis.fetch.bind(globalThis)) {
    this.catalogURL = publicURL(sources.catalog, origin);
  }

  private async json<T>(url: URL, validator: ZodType<T>, signal: AbortSignal, ttl = Infinity): Promise<T> {
    signal.throwIfAborted();
    const key = url.href;
    const cached = this.cache.get(key);
    if (cached && Date.now() < cached.expires) {
      this.cache.delete(key);
      this.cache.set(key, cached);
      return cached.value as T;
    }
    let response: Response;
    try {
      response = await this.fetcher(key, { signal, credentials: 'omit', cache: ttl === Infinity ? 'default' : 'no-cache' });
    } catch (error) {
      if (signal.aborted) throw error;
      throw new DataError('Could not reach the dataset host. Check the connection and the host’s CORS settings.');
    }
    if (!response.ok) {
      const file = url.pathname.split('/').pop();
      throw new DataError(file + ' returned HTTP ' + response.status + '.', response.status);
    }
    let body: unknown;
    try { body = await response.json(); } catch (error) {
      if (signal.aborted) throw error;
      throw new DataError('The dataset host returned invalid JSON.');
    }
    const result = validator.safeParse(body);
    if (!result.success) {
      const where = result.error.issues[0]?.path.join('.') || 'root';
      throw new DataError('The dataset schema could not be validated at ' + where + '.');
    }
    signal.throwIfAborted();
    this.cache.set(key, { value: result.data, expires: Date.now() + ttl });
    while (this.cache.size > 18) this.cache.delete(this.cache.keys().next().value!);
    return result.data;
  }

  catalog(signal: AbortSignal) {
    return this.json(this.catalogURL, catalogSchema, signal, 30_000);
  }

  async release(entry: ReleaseEntry, signal: AbortSignal): Promise<Release> {
    const url = publicURL(entry.index, this.catalogURL);
    const index = await this.json(url, indexSchema, signal);
    const groups = new Set(index.groups.map(group => group.group_id));
    if (entry.release_id !== index.release_id || entry.manifest_id !== index.manifest_id ||
      index.coverage.manifest_id !== index.manifest_id || groups.size !== index.groups.length ||
      index.groups.some(group => group.manifest_id !== index.manifest_id || group.release_id !== index.release_id)) {
      throw new DataError('Release index and catalog identities do not match.');
    }
    return { entry, index, url };
  }

  private groupURL(release: Release, group: Group, kind: keyof Group['files']) {
    const file = group.files[kind];
    if (!file) return undefined;
    const mirror = kind === 'summary' ? this.sources.summaries : kind === 'convergence' ? this.sources.convergence : this.sources.raw;
    return mirror
      ? publicURL(relativeMirrorPath(release, file), new URL(mirror.replace(/\/?$/, '/'), this.catalogURL))
      : publicURL(file, release.url);
  }

  private checkGroup(release: Release, group: Group, data: GroupMetadata) {
    if (data.group_id !== group.group_id || data.case_id !== group.case_id ||
      data.release_id !== release.index.release_id || data.manifest_id !== release.index.manifest_id ||
      data.function_impl_id !== group.function_impl_id || data.protocol_id !== group.protocol_id ||
      data.suite !== group.suite || data.dimension !== group.dimension || data.pop_size !== group.pop_size) {
      throw new DataError('Results do not match the selected release and configuration.');
    }
  }

  async summary(release: Release, group: Group, signal: AbortSignal) {
    const url = this.groupURL(release, group, 'summary');
    if (!url) return undefined;
    const data = await this.json(url, summarySchema, signal);
    this.checkGroup(release, group, data.metadata);
    return data;
  }

  async summaries(release: Release, groups: Group[], signal: AbortSignal, algorithms?: Set<string>) {
    const results: Array<Summary | undefined> = new Array(groups.length);
    let next = 0;
    const batch = new AbortController();
    const abort = () => batch.abort(signal.reason);
    signal.throwIfAborted();
    signal.addEventListener('abort', abort, { once: true });
    try {
      // Limit simultaneous requests and abort the rest if any group fails validation.
      const client = this;
      async function load() {
        while (next < groups.length) {
          const i = next++;
          batch.signal.throwIfAborted();
          const data = await client.summary(release, groups[i], batch.signal);
          results[i] = data && algorithms ? { ...data, rows: data.rows.filter(row => algorithms.has(row.algorithm_id)) } : data;
        }
      }
      await Promise.all(Array.from({ length: Math.min(groups.length, 4) }, load));
      return results;
    } catch (error) {
      batch.abort();
      throw error;
    } finally { signal.removeEventListener('abort', abort); }
  }

  async convergence(release: Release, group: Group, signal: AbortSignal) {
    const url = this.groupURL(release, group, 'convergence');
    if (!url) return undefined;
    const data = await this.json(url, convergenceSchema, signal);
    this.checkGroup(release, group, data.metadata);
    return data;
  }

  async manifest(release: Release, signal: AbortSignal) {
    const manifest = await this.json(publicURL(release.index.manifest_file, release.url), manifestSchema, signal);
    if (manifest.manifest_id !== release.index.manifest_id) throw new DataError('Manifest identity does not match the release.');
    return manifest;
  }

  async boards(release: Release, signal: AbortSignal) {
    const boards = await this.json(publicURL(release.index.leaderboards_file, release.url), boardsSchema, signal);
    if (boards.release_id !== release.entry.release_id || boards.manifest_id !== release.index.manifest_id) {
      throw new DataError('Published leaderboard identity does not match the release.');
    }
    return boards.boards;
  }

  provenance(release: Release, signal: AbortSignal) {
    return this.json(publicURL(release.index.provenance_file, release.url), provenanceSchema, signal);
  }

  rawURL(release: Release, group: Group) { return this.groupURL(release, group, 'runs_csv')?.href; }
  summaryURL(release: Release, group: Group) { return this.groupURL(release, group, 'summary')?.href; }
  convergenceURL(release: Release, group: Group) { return this.groupURL(release, group, 'convergence')?.href; }

  downloads(release: Release) {
    return {
      'Release index': release.url.href,
      'Experiment manifest': publicURL(release.index.manifest_file, release.url).href,
      'Runtime provenance': publicURL(release.index.provenance_file, release.url).href,
      'Published rankings': publicURL(release.index.leaderboards_file, release.url).href,
      'SHA‑256 checksums': publicURL(release.entry.checksums, this.catalogURL).href,
    };
  }
}

let client: DatasetClient | undefined;
export function getClient(): DatasetClient {
  const root = document.documentElement.dataset;
  return client ??= new DatasetClient({
    catalog: root.catalog ?? './data/releases.json', summaries: root.summaries,
    convergence: root.convergence, raw: root.raw,
  }, location.origin);
}
