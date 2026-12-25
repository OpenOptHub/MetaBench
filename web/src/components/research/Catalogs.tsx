import { useState } from 'react';
import { ArrowRight, ArrowUpRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { getClient, type Release } from '../../lib/data';
import type { BenchmarkCase, Catalog, Group, Manifest } from '../../lib/schema';
import { algorithmCategory, algorithmFamily, algorithmName, cohort, functionLabel, groupQuery, int, normalizeConfig,
  numeric, suiteLabel, unique, withQuery, type QueryValues } from '../../lib/config';
import { mealpy, mealpyDocs, opfunu, project } from '../../lib/site';
import { Badge, ConfigurationPicker, Notice, ReleasePicker, Resource, SearchField, Select, Share, ViewBoundary } from './Controls';
import { useLoad, useReleaseSession } from './hooks';

function safeLink(url: string | undefined) {
  if (!url) return;
  try { const link = new URL(url); if (link.protocol === 'https:' && !link.username && !link.password) return link.href; }
  catch { return; }
}

function AlgorithmDetail({ id, release, manifest, catalog, close }: {
  id: string; release: Release; manifest: Manifest; catalog: Catalog; close: () => void;
}) {
  const models = manifest.models.filter(model => model.algorithm_id === id);
  const supported = models.filter(model => model.status === 'supported');
  const possible = release.index.groups.filter(group => supported.some(model => model.pop_size === group.pop_size));
  const [picked, setPicked] = useState('');
  const [hist, setHist] = useState(false);
  const candidate = possible.find(group => group.group_id === picked);
  const data = useLoad(candidate ? release.entry.release_id + '/' + candidate.group_id + '/' + id : null,
    signal => getClient().summary(release, candidate!, signal));
  const history = useLoad(hist ? release.entry.release_id + '#' + id : null, async signal => {
    const found: string[] = [];
    for (const entry of [...catalog.releases].reverse()) {
      signal.throwIfAborted();
      const client = getClient();
      const stored = entry.release_id === release.entry.release_id ? manifest : await client.manifest(await client.release(entry, signal), signal);
      if (stored.algorithms.includes(id)) found.push(entry.release_id);
    }
    return found;
  });
  const module = id.split('.').slice(0, -1).join('.');
  return <section className="panel detail-panel" aria-label="Algorithm details">
    <div className="detail-heading"><div><Badge tone="violet">{algorithmCategory(id)}</Badge><h2>{algorithmName(id)}</h2><code>{id}</code></div>
      <button className="button button-small" type="button" onClick={close}>Close details</button></div>
    <dl className="facts">
      <div><dt>MEALPY module</dt><dd><code>{module}</code></dd></div>
      <div><dt>Family</dt><dd>{algorithmFamily(id)}</dd></div>
      <div><dt>Compatible populations</dt><dd>{supported.map(model => model.pop_size).join(', ') || 'None'}</dd></div>
      <div><dt>Compatible function groups in release</dt><dd>{int.format(possible.length)}</dd></div>
    </dl>
    <div className="toolbar">
      {/^[\w.]+$/.test(module) && <a className="text-link" href={mealpy + '/blob/master/' + module.replaceAll('.', '/') + '.py'}>Upstream source <ArrowUpRight size={15} /></a>}
      <a className="text-link" href={mealpyDocs}>MEALPY documentation <ArrowUpRight size={15} /></a>
      <a className="text-link" href={withQuery(project('compare/'), { release: release.entry.release_id, algorithm: [id], population: supported[0]?.pop_size })}>
        Compare implementation <ArrowRight size={15} /></a>
    </div>
    <details className="disclosures" open><summary>Constructor parameters and identities</summary>
      <div className="detail-stack">{models.map(model => <article key={model.model_config_id}>
        <h3>Population {model.pop_size} <Badge tone={model.status === 'supported' ? 'good' : 'warn'}>{model.status}</Badge></h3>
        <dl className="facts"><div><dt>Implementation ID</dt><dd><code>{model.algorithm_impl_id}</code></dd></div>
          <div><dt>Model configuration ID</dt><dd><code>{model.model_config_id}</code></dd></div></dl>
        {model.reason && <p>{model.reason}</p>}
        {model.parameters && <div className="parameter-list">{Object.entries(model.parameters).map(([key, value]) =>
          <span key={key}><code>{key}</code> {JSON.stringify(value)}</span>)}</div>}
      </article>)}</div>
    </details>
    <div className="filters chart-filters">
      <Select label="Performance summary" value={picked} onChange={setPicked}
        options={[{ value: '', label: 'Choose a configuration' }, ...possible.map(group => ({ value: group.group_id,
          label: suiteLabel(group.suite) + ' · ' + functionLabel(group) + ' · ' + group.dimension + 'D · P' + group.pop_size }))]} />
    </div>
    {candidate && <Resource load={data}>{summary => {
      const row = summary?.rows.find(item => item.algorithm_id === id);
      return <><p className="hint">{row ? 'Mean fitness ' + numeric(row.fitness?.mean) + ' · ' + row.successful_runs +
        '/' + row.expected_runs + ' successful trials · Mean rank ' + numeric(row.rank_mean) : 'No result published for this implementation and configuration.'}</p>
        <a className="text-link" href={withQuery(project('leaderboard/'), { ...groupQuery(release.entry.release_id, candidate), scope: 'custom', algorithm: [id] })}>
          Open results <ArrowRight size={15} /></a></>;
    }}</Resource>}
    <div className="toolbar chart-toolbar">
      {!hist && <button className="button button-small" type="button" onClick={() => setHist(true)}>Find this implementation in other releases</button>}
      {hist && <Resource load={history} compact label="Checking historical manifests…">{versions =>
        versions.map(releaseId => <a className="chip" key={releaseId} href={withQuery(project('algorithms/'), { release: releaseId, detail: id })}>{releaseId}</a>)}</Resource>}
    </div>
  </section>;
}

function Paginator({ page, length, size, change }: { page: number; length: number; size: number; change: (page: number) => void }) {
  const total = Math.max(1, Math.ceil(length / size));
  return <div className="table-pagination"><span>{length} matching entries</span><span>Page {page + 1} of {total}</span><div className="toolbar">
    <button className="icon-button" aria-label="Previous page" type="button" onClick={() => change(page - 1)} disabled={page === 0}><ChevronLeft size={17} /></button>
    <button className="icon-button" aria-label="Next page" type="button" onClick={() => change(page + 1)} disabled={page + 1 >= total}><ChevronRight size={17} /></button>
  </div></div>;
}

function Algorithms({ release, manifest, catalog, query, change }: {
  release: Release; manifest: Manifest; catalog: Catalog; query: URLSearchParams; change: (values: QueryValues) => void;
}) {
  const [page, setPage] = useState(0);
  const selection = query.get('detail');
  const q = query.get('q') ?? '';
  const family = query.get('family');
  const pop = query.get('population');
  const all = cohort(manifest.models);
  const families = unique(all.flatMap(id => [algorithmCategory(id), algorithmFamily(id)])).sort();
  const ids = cohort(manifest.models, pop ? Number(pop) : undefined, family).filter(id =>
    (id + ' ' + algorithmCategory(id)).toLowerCase().includes(q.trim().toLowerCase()));
  const pageSize = 12;
  const shown = Math.min(page, Math.max(0, Math.ceil(ids.length / pageSize) - 1));
  const changeFilter = (values: QueryValues) => { setPage(0); change(values); };
  return <>
    <div className="panel filters">
      <SearchField label="Search implementations" value={q} change={value => changeFilter({ q: value })} />
      <Select label="Family or category" value={family ?? ''} options={[{ value: '', label: 'All families and categories' },
        ...families.map(value => ({ value, label: value }))]} onChange={family => changeFilter({ family })} />
      <Select label="Population size" value={pop ?? ''} options={[{ value: '', label: 'All populations' },
        ...release.index.pop_sizes.map(value => ({ value, label: String(value) }))]} onChange={population => changeFilter({ population })} />
      <Share />
    </div>
    {selection && all.includes(selection) && <AlgorithmDetail key={selection} id={selection} release={release} manifest={manifest}
      catalog={catalog} close={() => change({ detail: null })} />}
    {selection && !all.includes(selection) && <Notice title="This implementation is unavailable in the selected release" />}
    <div className="catalog-grid">
      {ids.slice(shown * pageSize, (shown + 1) * pageSize).map(id => {
        const models = manifest.models.filter(model => model.algorithm_id === id && (!pop || String(model.pop_size) === pop));
        const populations = models.filter(model => model.status === 'supported').map(model => model.pop_size);
        return <article key={id} className="panel catalog-card">
          <div><Badge tone="violet">{algorithmCategory(id)}</Badge><h2>{algorithmName(id)}</h2><p className="hint">{algorithmFamily(id)} · {populations.length ?
            'Populations ' + populations.join(', ') : 'No compatible population'}</p><code>{id}</code></div>
          <a className="text-link" href={withQuery(project('algorithms/'), { release: release.entry.release_id, detail: id, family, population: pop, q })}
            onClick={event => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              event.preventDefault(); change({ detail: id }); requestAnimationFrame(() => document.querySelector('.detail-panel')?.scrollIntoView({ block: 'nearest' }));
            }}>View implementation <ArrowRight size={15} /></a>
        </article>;
      })}
    </div>
    {!ids.length && <Notice title="No implementations match these filters" />}
    <Paginator page={shown} length={ids.length} size={pageSize} change={setPage} />
  </>;
}

function boundsText(c: BenchmarkCase) {
  if (!c.lb.length || !c.ub.length) return 'N/A';
  if (new Set(c.lb).size === 1 && new Set(c.ub).size === 1) return '[' + numeric(c.lb[0]) + ', ' + numeric(c.ub[0]) + '] per coordinate';
  return 'Coordinate-specific';
}
function BenchmarkDetail({ release, manifest, group, close }: { release: Release; manifest: Manifest; group: Group; close: () => void }) {
  const detail = manifest.cases.find(item => item.case_id === group.case_id);
  const rules = manifest.protocols[group.suite];
  const context = groupQuery(release.entry.release_id, group);
  const reference = safeLink(rules?.source);
  return <section className="panel detail-panel" aria-label="Benchmark function details">
    <div className="detail-heading"><div><Badge>{suiteLabel(group.suite)}</Badge><h2>{group.function_name}</h2><code>{group.function_id}</code></div>
      <button type="button" className="button button-small" onClick={close}>Close details</button></div>
    <dl className="facts">
      <div><dt>Dimension and instance</dt><dd>{group.dimension}D · {group.instance === null ? 'Default instance' : 'Instance ' + group.instance}</dd></div>
      <div><dt>Population</dt><dd>{group.pop_size}</dd></div>
      <div><dt>Search space</dt><dd>{detail ? boundsText(detail) : 'N/A'}</dd></div>
      <div><dt>Known optimum</dt><dd>{numeric(group.optimum)}</dd></div>
      <div><dt>Published FE cap</dt><dd>{int.format(group.max_fe)}{group.budget_kind === 'project_cap' ? ' · Project cap' : group.max_fe < group.reference_max_fe ? ' · Pilot cap' : ''}</dd></div>
      <div><dt>{group.budget_kind === 'project_cap' ? 'Project reference cap' : 'Reference FE budget'}</dt><dd>{int.format(group.reference_max_fe)}</dd></div>
      <div><dt>Independent runs per algorithm</dt><dd>{group.repeats} · Reference {group.reference_repeats}</dd></div>
      <div><dt>Publication status</dt><dd>{group.publication_status.replaceAll('_', ' ')}</dd></div>
      <div><dt>Trial coverage</dt><dd>{int.format(group.observed_runs)}/{int.format(group.expected_runs)} recorded</dd></div>
      <div><dt>Metric scope</dt><dd>{group.metric_scope}</dd></div>
    </dl>
    {detail && <details className="disclosures"><summary>Function metadata and coordinate bounds</summary>
      <dl className="facts">{Object.entries(detail.properties).map(([key, value]) =>
        <div key={key}><dt>{key}</dt><dd>{value == null ? 'N/A' : String(value)}</dd></div>)}
        <div><dt>Stop error</dt><dd>{numeric(detail.stop_error)}</dd></div>
        <div><dt>Function implementation ID</dt><dd><code>{detail.function_impl_id}</code></dd></div>
        <div><dt>Protocol ID</dt><dd><code>{detail.protocol_id}</code></dd></div>
      </dl>
      {detail.lb.length > 0 && <p className="hint"><code>Lower {detail.lb.map(numeric).join(', ')}</code><br />
        <code>Upper {detail.ub.map(numeric).join(', ')}</code></p>}
    </details>}
    {rules?.note && <p className="hint">{rules.note}</p>}
    <div className="toolbar">
      <a className="text-link" href={withQuery(project('leaderboard/'), context)}>Leaderboard <ArrowRight size={15} /></a>
      <a className="text-link" href={withQuery(project('compare/'), context)}>Convergence <ArrowRight size={15} /></a>
      {reference && <a className="text-link" href={reference}>Protocol reference <ArrowUpRight size={15} /></a>}
      {safeLink(rules?.criteria_source) && <a className="text-link" href={safeLink(rules?.criteria_source)}>Evaluation criteria <ArrowUpRight size={15} /></a>}
      <a className="text-link" href={opfunu}>OPFUNU <ArrowUpRight size={15} /></a>
    </div>
  </section>;
}

function Benchmarks({ release, manifest, query, change }: {
  release: Release; manifest: Manifest; query: URLSearchParams; change: (values: QueryValues) => void;
}) {
  const [page, setPage] = useState(0);
  const config = normalizeConfig(release.index, query);
  const q = query.get('q') ?? '';
  const groups = config.groups.filter(group => (group.function_name + ' ' + group.function_id).toLowerCase().includes(q.toLowerCase().trim()));
  const picked = config.groups.find(group => group.group_id === query.get('detail'));
  const unsupported = manifest.unsupported_cases.filter(item => item.suite === config.suite);
  const pageSize = 12, shown = Math.min(page, Math.max(0, Math.ceil(groups.length / pageSize) - 1));
  return <>
    <div className="panel filters">
      <ConfigurationPicker config={config} change={values => { setPage(0); change(values); }} />
      <SearchField label="Search benchmark functions" value={q} change={value => { setPage(0); change({ q: value }); }} />
      <Share />
    </div>
    {picked && <BenchmarkDetail release={release} manifest={manifest} group={picked} close={() => change({ detail: null })} />}
    <div className="catalog-grid">{groups.slice(shown * pageSize, (shown + 1) * pageSize).map(group => <article className="panel catalog-card" key={group.group_id}>
      <div><Badge tone={group.publication_status === 'complete' ? 'good' : 'warn'}>{group.publication_status.replaceAll('_', ' ')}</Badge>
        <h2>{group.function_name}</h2><p className="hint">{group.dimension}D · P{group.pop_size} · {int.format(group.max_fe)} FE · {group.repeats} repeats</p>
        {group.instance !== null && <p className="hint">Instance {group.instance}</p>}</div>
      <a className="text-link" href={withQuery(project('benchmarks/'), { ...groupQuery(release.entry.release_id, group), detail: group.group_id })}
        onClick={event => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault(); change({ detail: group.group_id }); requestAnimationFrame(() => document.querySelector('.detail-panel')?.scrollIntoView({ block: 'nearest' }));
        }}>View function <ArrowRight size={15} /></a>
    </article>)}</div>
    {!groups.length && <Notice title="No benchmark functions match these filters" />}
    <Paginator page={shown} length={groups.length} size={pageSize} change={setPage} />
    {unsupported.length > 0 && <details className="panel disclosures"><summary>Unsupported function configurations · {unsupported.length}</summary>
      <ul className="exclusions">{unsupported.map((item, index) => <li key={index}><code>{item.function_id}</code> {item.dimension ?? ''} · {item.reason}</li>)}</ul>
    </details>}
  </>;
}

export default function Catalogs({ kind }: { kind: 'algorithms' | 'benchmarks' }) {
  const session = useReleaseSession();
  return <ViewBoundary><Resource load={session.catalog}>{catalog => session.current ? <>
    <div className="panel filters release-selector"><ReleasePicker catalog={catalog} current={session.current.release_id} change={session.change} /></div>
    <Resource load={session.release}>{({ release, manifest }) => kind === 'algorithms' ?
      <Algorithms release={release} manifest={manifest!} catalog={catalog} query={session.query} change={session.change} /> :
      <Benchmarks release={release} manifest={manifest!} query={session.query} change={session.change} />}</Resource>
  </> : <Notice title="No releases have been published" />}</Resource></ViewBoundary>;
}
