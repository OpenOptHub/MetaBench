import { Activity, ArrowRight, Download, Trophy } from 'lucide-react';
import { getClient, type Release } from '../lib/data';
import type { Convergence, Group, Manifest } from '../lib/schema';
import { algorithmColor, algorithmName, groupQuery, int, numeric, releaseCoverage, suiteLabel, withQuery, type QueryValues } from '../lib/config';
import { project } from '../lib/site';
import { Notice, ReleasePicker, Resource, Select, ViewBoundary } from './research/Controls';
import { useLoad, useReleaseSession } from './research/hooks';

export function Coverage({ release, manifest, extended = false }: { release: Release; manifest?: Manifest; extended?: boolean }) {
  const values = releaseCoverage(release.index, manifest);
  const items = [
    { label: 'Algorithm implementations', value: values.algorithms },
    { label: 'Benchmark functions', value: values.functions },
    { label: 'Successful trials', value: values.successful },
    { label: 'Planned trials in release', value: values.planned },
    ...(extended ? [
      { label: 'Recorded trials', value: values.observed }, { label: 'Published trial records', value: values.published },
      { label: 'Failed trials', value: values.failed }, { label: 'Incomplete budgets', value: values.incomplete },
      { label: 'Pending trials', value: values.pending }, { label: 'Unsupported group configurations', value: values.unsupported },
      { label: 'Reused trial records', value: values.reused }, { label: 'Benchmark suites', value: values.suites },
    ] : []),
  ];
  return <dl className="coverage-cards">{items.map(item => <div key={item.label}>
    <dt>{item.label}</dt><dd>{item.value === undefined ? 'N/A' : int.format(item.value)}</dd>
  </div>)}</dl>;
}

function MiniCurve({ data, group }: { data: Convergence; group: Group }) {
  const signed = data.rows.some(row => row.convergence?.signed_error);
  const source = signed ? 'signed_error' : 'fitness';
  const lines = data.rows.filter(row => row.convergence?.[source]).slice(0, 3);
  const all = lines.flatMap(row => row.convergence![source]!.mean.filter(value => value !== null));
  if (!all.length) return <Notice title="Convergence checkpoints are unavailable" />;
  const log = all.every(value => value > 0) && Math.max(...all) / Math.min(...all) >= 30;
  const transform = (value: number) => log ? Math.log10(value) : value;
  const transformed = all.map(transform);
  const lo = Math.min(...transformed), hi = Math.max(...transformed);
  const maxFE = data.checkpoints.at(-1) ?? group.max_fe;
  const x = (fe: number) => 70 + 440 * fe / maxFE;
  const y = (value: number) => 163 - 126 * ((value - lo) / (hi - lo || 1));
  const ticks = [0, .25, .5, .75, 1];
  const unit = signed ? 'Signed error' : 'Fitness';
  const seriesColor = (id: string) => 'color-mix(in srgb, ' + algorithmColor(id) + ' 72%, var(--text))';
  return <>
    <svg className="preview-chart" viewBox="0 0 540 218" role="img"
      aria-label={'Mean ' + unit.toLowerCase() + ' by function evaluation for ' + group.function_name + '. ' + (log ? 'Logarithmic y-axis.' : 'Linear y-axis.')}>
      <text x="70" y="19">{unit}{log ? ' (log)' : ''}</text>
      {ticks.map(tick => <g key={tick}><line x1={x(tick * maxFE)} x2={x(tick * maxFE)} y1="32" y2="168" stroke="var(--line)" />
        <text x={x(tick * maxFE)} y="184" textAnchor="middle">{numeric(tick * maxFE)}</text></g>)}
      {(hi === lo ? [0] : ticks).map(tick => {
        const value = lo + tick * (hi - lo);
        const height = y(value);
        return <g key={tick}><line x1="70" x2="510" y1={height} y2={height} stroke="var(--line)" />
          <text x="64" y={height + 4} textAnchor="end">{numeric(log ? 10 ** value : value)}</text></g>;
      })}
      {lines.map((row, i) => {
        let start = true;
        const path = row.convergence![source]!.mean.flatMap((value, index) => {
          if (value === null) { start = true; return []; }
          const prefix = start ? 'M' : 'L'; start = false;
          return [prefix + x(data.checkpoints[index]).toFixed(2) + ',' + y(transform(value)).toFixed(2)];
        }).join(' ');
        return <path key={row.algorithm_id} d={path} fill="none" stroke={seriesColor(row.algorithm_id)}
          strokeWidth="2" vectorEffect="non-scaling-stroke" strokeDasharray={i === 0 ? undefined : i === 1 ? '6 3' : '2 3'} />;
      })}
      <text x="290" y="207" textAnchor="middle">Function evaluations</text>
    </svg>
    <div className="chart-key">{lines.map(row => <span key={row.algorithm_id}>
      <i aria-hidden="true" style={{ borderColor: seriesColor(row.algorithm_id) }} />
      {algorithmName(row.algorithm_id)} · {row.successful_runs} runs
    </span>)}</div>
  </>;
}

function PublishedRanks({ release, group }: { release: Release; group: Group | undefined }) {
  const { release_id: releaseId } = release.entry;
  const boards = useLoad(releaseId, signal => getClient().boards(release, signal));
  const board = boards.state === 'ready'
    ? Object.values(boards.value).find(item => item.rows.length && (!group || item.metadata.case_groups.includes(group.group_id)))
    : undefined;
  const context = board?.metadata;
  const filters = context ? { suite: context.suite, dimension: context.dimension, population: context.pop_size } : {};
  return <section className="overview-panel" aria-labelledby="published-ranks">
    <header className="overview-panel-head">
      <span className="overview-icon"><Trophy size={18} aria-hidden="true" /></span>
      <div><h3 id="published-ranks">Published rankings</h3><p>Average ranks by mean fitness</p></div>
    </header>
    <div className="overview-panel-body">
      {context && <p className="overview-context">
        {suiteLabel(context.suite)} · {context.dimension}D · P{context.pop_size} · {context.n_cases} {context.n_cases === 1 ? 'function block' : 'function blocks'}
      </p>}
      <Resource load={boards} compact label="Loading published rankings…">{() => board ? (
        <table className="overview-ranks" aria-label="Published average ranks">
          <thead><tr><th scope="col">Rank</th><th scope="col">Algorithm</th><th scope="col">Avg. rank</th></tr></thead>
          <tbody>{board.rows.slice(0, 5).map(row => (
            <tr key={row.algorithm_id} data-leading={row.rank === board.rows[0].rank ? '' : undefined}>
              <td><span className="overview-rank-number">{numeric(row.rank)}</span></td>
              <th scope="row">{algorithmName(row.algorithm_id)}</th>
              <td>{numeric(row.average_rank)}</td>
            </tr>
          ))}</tbody>
        </table>
      ) : <Notice title="No published ranking for this configuration" />}</Resource>
    </div>
    <footer className="overview-panel-foot">
      <a className="text-link" href={withQuery(project('leaderboard/'), { release: releaseId, ...filters })}>
        Open leaderboard <ArrowRight size={15} aria-hidden="true" />
      </a>
    </footer>
  </section>;
}

function PreviewContent({ release, manifest, query, change }: {
  release: Release; manifest?: Manifest; query: URLSearchParams; change: (values: QueryValues) => void;
}) {
  const { release_id: releaseId } = release.entry;
  const groups = release.index.groups.filter(group => group.files.convergence);
  const group = groups.find(item => item.group_id === query.get('function')) ?? groups[0];
  const curve = useLoad(group ? releaseId + '/' + group.group_id : null, signal => getClient().convergence(release, group!, signal));
  return <>
    <div className="overview-coverage"><Coverage release={release} manifest={manifest} /></div>
    <div className="overview-panels">
      <PublishedRanks release={release} group={group} />
      <section className="overview-panel overview-convergence" aria-labelledby="convergence-title">
        <header className="overview-panel-head">
          <span className="overview-icon"><Activity size={18} aria-hidden="true" /></span>
          <div><h3 id="convergence-title">Convergence</h3><p>Progress by function evaluations</p></div>
          {groups.length > 1 && <Select label="Preview function" value={group?.group_id ?? ''}
            options={groups.map(item => ({ value: item.group_id, label: item.function_name }))}
            onChange={value => change({ function: value })} />}
        </header>
        <div className="overview-panel-body">
          {group ? <Resource load={curve} compact label="Loading convergence…">
            {data => data ? <MiniCurve data={data} group={group} /> : <Notice title="Convergence checkpoints are unavailable" />}
          </Resource> : <Notice title="This release has no published convergence curves" />}
        </div>
        <footer className="overview-panel-foot">
          {group && <span className="overview-context">{suiteLabel(group.suite)} · F{group.function_number} · {group.dimension}D · P{group.pop_size}</span>}
          <a className="text-link" href={withQuery(project('compare/'), group ? groupQuery(releaseId, group) : { release: releaseId })}>
            Explore curves <ArrowRight size={15} aria-hidden="true" />
          </a>
        </footer>
      </section>
    </div>
  </>;
}

export default function Preview() {
  const session = useReleaseSession();
  return <ViewBoundary>
    <div className="overview-release">
      <div>
        <h2 id="release-overview">Release overview</h2>
        {session.release.state === 'ready' && <p className="hint">
          MEALPY {session.release.value.release.index.versions.mealpy} · OPFUNU {session.release.value.release.index.versions.opfunu}
        </p>}
      </div>
      {session.catalog.state === 'ready' && session.current && <div className="overview-release-actions">
        <ReleasePicker catalog={session.catalog.value} current={session.current.release_id}
          change={values => session.change({ ...values, function: null })} />
        <a className="button button-quiet" href={withQuery(project('datasets/'), { release: session.current.release_id })}>
          <Download size={15} aria-hidden="true" /> Dataset files
        </a>
      </div>}
    </div>
    <Resource load={session.catalog} label="Loading release catalog…">{() => session.current ? <>
      {session.requested && session.current.release_id !== session.requested && (
        <Notice title="Requested release unavailable. Showing the latest release." kind="warning" />
      )}
      <Resource load={session.release} label="Loading published release…">{data => (
        <PreviewContent release={data.release} manifest={data.manifest} query={session.query} change={session.change} />
      )}</Resource>
    </> : <Notice title="No releases have been published" />}</Resource>
  </ViewBoundary>;
}
