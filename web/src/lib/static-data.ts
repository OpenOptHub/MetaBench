import { readFileSync, lstatSync, realpathSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { catalogSchema, indexSchema, manifestSchema } from './schema';

const directory = resolve('example-public-data');
const approved = new Set(['pilot-001', 'pilot-002']);
const releaseFile = /^(?:index|manifest|provenance|leaderboards)\.json$|^SHA256SUMS$|^[a-z0-9_]+\/d[0-9]+\/f[0-9]+\/(?:i[0-9]+\/)?p[0-9]+\/(?:summary\.json|convergence\.json|runs\.csv\.gz)$/;
export const includesPilots = () => !import.meta.env.PUBLIC_CATALOG_URL;

export function readPilot(path: string) {
  const full = join(directory, path);
  const info = lstatSync(full);
  if (!info.isFile() || relative(realpathSync(directory), realpathSync(full)) !== path || info.size > 512 * 1024) {
    throw new Error('Invalid example dataset file ' + path);
  }
  return readFileSync(full);
}

export function pilotFiles() {
  const catalog = catalogSchema.parse(JSON.parse(readPilot('releases.json').toString()));
  const files = ['releases.json'];
  for (const entry of catalog.releases) {
    const prefix = 'releases/' + entry.release_id + '/';
    if (!approved.has(entry.release_id) || entry.index !== prefix + 'index.json' || entry.checksums !== prefix + 'SHA256SUMS') {
      throw new Error('Only reviewed pilot releases may be included in the website artifact.');
    }
    const index = indexSchema.parse(JSON.parse(readPilot(entry.index).toString()));
    if (index.profile !== 'pilot' || index.coverage.observed_runs > 100) throw new Error('Public demo data exceeds pilot scope.');
    const paths = ['index.json', 'SHA256SUMS', index.manifest_file, index.leaderboards_file, index.provenance_file,
      ...index.groups.flatMap(group => Object.values(group.files))];
    for (const path of paths) {
      if (!path || !releaseFile.test(path)) throw new Error('Invalid public pilot path: ' + path);
      files.push(prefix + path);
    }
  }
  return [...new Set(files)];
}

export function latestPilot() {
  if (!includesPilots()) return undefined;
  const catalog = catalogSchema.parse(JSON.parse(readPilot('releases.json').toString()));
  const entry = catalog.releases.find(item => item.release_id === catalog.latest);
  if (!entry || !approved.has(entry.release_id)) return undefined;
  const index = indexSchema.parse(JSON.parse(readPilot(entry.index).toString()));
  if (index.manifest_file !== 'manifest.json') throw new Error('Invalid pilot manifest path.');
  const manifest = manifestSchema.parse(JSON.parse(readPilot('releases/' + entry.release_id + '/' + index.manifest_file).toString()));
  return { entry, index, manifest };
}
