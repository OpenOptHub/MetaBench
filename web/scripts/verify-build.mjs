import assert from 'node:assert/strict';
import { readFile, readdir, stat } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { createHash } from 'node:crypto';

const directory = resolve(process.argv[2] ?? 'dist');
const prefix = '/' + (process.env.PAGES_BASE ?? '').replace(/^\/+|\/+$/g, '');
const base = prefix === '/' ? '/' : prefix + '/';
const origin = new URL(process.env.PAGES_SITE || 'https://openopthub.github.io').origin;
const paths = ['', 'leaderboard/', 'compare/', 'algorithms/', 'benchmarks/', 'statistics/', 'datasets/',
  'methodology/', 'documentation/'];
const redirects = new Map([
  ...paths.map(path => ['metabench/' + path, origin + base + path]),
  ...['projects/', 'about/', 'contribute/'].map(path => [path, 'https://openopthub.github.io/' + path]),
]);
const fixed = new Set([...paths.map(path => path + 'index.html'), '404.html', '.nojekyll', 'robots.txt', 'sitemap.xml',
  ...[...redirects.keys()].map(path => path + 'index.html'),
  'brand/openopthub.svg', 'brand/openopthub-light.svg', 'brand/metabench.svg', 'brand/metabench-light.svg',
  'brand/social.svg', 'brand/social.png']);

async function walk(root) {
  const entries = await readdir(root, { withFileTypes: true });
  const result = await Promise.all(entries.map(entry => {
    const file = join(root, entry.name);
    assert(!entry.isSymbolicLink(), 'Unexpected symlink ' + file);
    return entry.isDirectory() ? walk(file) : relative(directory, file);
  }));
  return result.flat();
}
const all = new Set(await walk(directory));
let size = 0;
const allowedData = new Set();
if (!process.env.PUBLIC_CATALOG_URL) {
  const catalogPath = 'data/releases.json';
  allowedData.add(catalogPath);
  const catalog = JSON.parse(await readFile(join(directory, catalogPath), 'utf8'));
  assert.equal(catalog.schema, 'optibench-v1');
  assert.deepEqual(catalog.releases.map(release => release.release_id).sort(), ['pilot-001', 'pilot-002']);
  for (const release of catalog.releases) {
    const folder = 'data/releases/' + release.release_id + '/';
    assert.equal('data/' + release.checksums, folder + 'SHA256SUMS');
    allowedData.add(folder + 'SHA256SUMS');
    const checksums = await readFile(join(directory, folder, 'SHA256SUMS'), 'utf8');
    for (const line of checksums.trim().split('\n')) {
      const match = /^([a-f0-9]{64})  ([a-z0-9_/.]+)$/i.exec(line);
      assert(match && !match[2].split('/').includes('..'), 'Invalid pilot checksum line');
      const path = folder + match[2];
      allowedData.add(path);
      const bytes = await readFile(join(directory, path));
      assert.equal(createHash('sha256').update(bytes).digest('hex'), match[1], 'Changed immutable pilot artifact ' + path);
    }
  }
}

for (const path of all) {
  assert(fixed.has(path) || allowedData.has(path) || /^_astro\/[\w.-]+\.(?:js|css|woff2|svg)$/.test(path),
    'Unexpected deployment artifact ' + path);
  size += (await stat(join(directory, path))).size;
}
for (const path of [...fixed, ...allowedData]) assert(all.has(path), 'Missing artifact ' + path);
assert(size < 8 * 1024 * 1024, 'Static artifact exceeds the 8 MiB project size budget.');

const sitemap = await readFile(join(directory, 'sitemap.xml'), 'utf8');
assert.equal([...sitemap.matchAll(/<loc>/g)].length, paths.length, 'Unexpected number of sitemap entries');
for (const path of paths) {
  const page = path + 'index.html';
  const markup = await readFile(join(directory, page), 'utf8');
  assert(markup.includes('rel="canonical" href="' + origin + base + path + '"'), 'Canonical path is incorrect in ' + page);
  assert(sitemap.includes('<loc>' + origin + base + path + '</loc>'), 'Route is missing from sitemap ' + path);
  for (const match of markup.matchAll(/\b(?:href|src)="(\/[^"]*)"/g)) {
    const target = new URL(match[1], origin).pathname;
    assert(target.startsWith(base), 'Internal URL escapes deployment base in ' + page + ' ' + match[1]);
    const file = target.slice(base.length) + (target.endsWith('/') ? 'index.html' : '');
    assert(all.has(file), 'Broken internal URL in ' + page + ' ' + match[1]);
  }
}
for (const [path, destination] of redirects) {
  const markup = await readFile(join(directory, path, 'index.html'), 'utf8');
  assert(markup.includes('rel="canonical" href="' + destination + '"'), 'Incorrect redirect target for ' + path);
  assert(markup.includes('name="robots" content="noindex"'), 'Redirect can be indexed ' + path);
}
console.log('Verified ' + paths.length + ' canonical pages at ' + base + ', ' + all.size + ' files, ' + size + ' bytes.');
