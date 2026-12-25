import { useState } from 'react';
import { ArrowRight, ArrowUpRight, Download, FileText } from 'lucide-react';
import { getClient, type Release } from '../../lib/data';
import type { Catalog, Manifest } from '../../lib/schema';
import { groupQuery, int, normalizeConfig, profileLabel, releaseCoverage, suiteLabel, withQuery, type QueryValues } from '../../lib/config';
import { catalog as catalogURL, project } from '../../lib/site';
import { Coverage } from '../Preview';
import { Badge, ConfigurationPicker, Notice, ReleasePicker, Resource, Share, ViewBoundary } from './Controls';
import { useLoad, useReleaseSession } from './hooks';

const dateFormat = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' });
function date(value: string) {
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? 'N/A' : dateFormat.format(timestamp);
}

function ReleaseDetails({ release, manifest, catalog, query, change }: {
  release: Release; manifest: Manifest; catalog: Catalog; query: URLSearchParams; change: (values: QueryValues) => void;
}) {
  const open = query.get('section') === 'provenance';
  const [provenanceOpen, setProvenanceOpen] = useState(open);
  const provenance = useLoad(provenanceOpen ? release.entry.release_id : null, signal => getClient().provenance(release, signal));
  const config = normalizeConfig(release.index, query);
  const group = config.groups.find(group => group.group_id === query.get('function')) ?? config.groups[0];
  const downloads = getClient().downloads(release);
  const raw = group && getClient().rawURL(release, group);
  const counts = releaseCoverage(release.index, manifest);
  const notes = release.entry.release_notes ?? release.entry.notes;
  const doi = release.entry.doi?.match(/^(?:https:\/\/doi\.org\/)?(10\.\d{4,}\/\S+)$/)?.[1];
  return <>
    <div className="release-heading">
      <div><Badge tone="violet">{profileLabel(release.index.profile)}</Badge><h2>{release.entry.release_id}</h2><p>Published {date(release.entry.published_utc)} · UTC</p></div><Share />
    </div>
    <Coverage release={release} manifest={manifest} extended />
    {release.index.profile === 'pilot' && <Notice title="Pilot release" kind="warning">
      Coverage describes the selected snapshot. Pilot FE limits and repeats may differ from the reference protocol.
    </Notice>}
    <div className="workspace-grid">
      <section className="panel"><h2>Release files</h2><p className="hint">Stable links to the files associated with this version.</p>
        <div className="download-list">{Object.entries(downloads).map(([label, url]) =>
          <a href={url} key={label}><FileText size={17} /> {label} <ArrowUpRight size={15} /></a>)}</div>
        {doi && <a className="text-link" href={'https://doi.org/' + doi}>DOI {doi} <ArrowUpRight size={15} /></a>}
        {notes && <p>{notes}</p>}
      </section>
      <section className="panel"><h2>Experiment metadata</h2>
        <dl className="facts">
          <div><dt>MEALPY</dt><dd>{release.index.versions.mealpy}</dd></div><div><dt>OPFUNU</dt><dd>{release.index.versions.opfunu}</dd></div>
          <div><dt>Dimensions</dt><dd>{counts.dimensions.join(', ') || 'N/A'}</dd></div><div><dt>Population sizes</dt><dd>{release.index.pop_sizes.join(', ')}</dd></div>
          <div><dt>Identity policy</dt><dd>{manifest.identity_policy}</dd></div><div><dt>Base seed</dt><dd>{manifest.seed}</dd></div>
          <div><dt>Manifest ID</dt><dd><code>{release.index.manifest_id}</code></dd></div>
          <div><dt>Trial statuses</dt><dd>{Object.entries(release.index.coverage.status_counts).map(([status, count]) => status + ' ' + int.format(count)).join(' · ') || 'No trial records'}</dd></div>
        </dl>
      </section>
    </div>
    <details className="panel disclosures" id="provenance" open={open || undefined} onToggle={event => setProvenanceOpen(event.currentTarget.open)}>
      <summary>Runtime and manifest provenance</summary>
      {provenanceOpen && <Resource load={provenance} compact>{prov => <>
        <p>Source manifests {Object.keys(prov.manifests).length} · Runtime environments {Object.keys(prov.runtimes).length}</p>
        <div className="detail-stack">{Object.entries(prov.runtimes).map(([id, runtime]) => <details className="disclosures" key={id}>
          <summary>{String(runtime.platform ?? 'Runtime')} · <code>{id.slice(0, 12)}</code></summary>
          <pre><code>{JSON.stringify(runtime, null, 2)}</code></pre>
        </details>)}</div>
        <a href={downloads['Runtime provenance']} className="text-link">Download provenance JSON <Download size={15} /></a>
      </>}</Resource>}
    </details>
    <section className="panel">
      <h2>Group downloads</h2>
      <p className="hint">Select a function, dimension, and population. Trial archives remain on their configured data host.</p>
      <div className="filters chart-filters"><ConfigurationPicker config={config} change={change} group={group?.group_id}
        onGroup={functionId => change({ function: functionId })} /></div>
      {group && (group.files.summary ? <div className="toolbar download-toolbar">
        <a className="button button-small" href={getClient().summaryURL(release, group)}><Download size={15} /> Summary JSON</a>
        {group.files.convergence && <a className="button button-small" href={getClient().convergenceURL(release, group)}><Download size={15} /> Convergence JSON</a>}
        {raw && <a className="button button-small button-primary" href={raw}><Download size={15} /> Trial CSV (gzip)</a>}
        <a className="text-link" href={withQuery(project('leaderboard/'), groupQuery(release.entry.release_id, group))}>Open {suiteLabel(group.suite)} results <ArrowRight size={15} /></a>
      </div> : <Notice title="This group has no published result files" />)}
    </section>
    <section className="panel history-panel">
      <div className="section-heading"><h2>Release history</h2><a className="text-link" href={catalogURL}>Catalog JSON <ArrowUpRight size={15} /></a></div>
      <ul className="release-history">{[...catalog.releases].reverse().map(entry =>
        <li key={entry.release_id}>
          <a href={withQuery(project('datasets/'), { release: entry.release_id })}>{entry.release_id}</a>
          <span>{date(entry.published_utc)}</span><Badge tone="violet">{profileLabel(entry.profile)}</Badge>
          <span className="hint">{int.format(entry.coverage.status_counts.ok ?? 0)} successful trials</span>
        </li>)}
      </ul>
    </section>
  </>;
}
export default function Datasets() {
  const session = useReleaseSession();
  return <ViewBoundary><Resource load={session.catalog}>{catalog => session.current ? <>
    <div className="panel filters release-selector"><ReleasePicker catalog={catalog} current={session.current.release_id} change={session.change} /></div>
    <Resource load={session.release}>{({ release, manifest }) => <ReleaseDetails key={release.entry.release_id} release={release}
      manifest={manifest!} catalog={catalog} query={session.query} change={session.change} />}</Resource>
  </> : <Notice title="No releases have been published" />}</Resource></ViewBoundary>;
}
