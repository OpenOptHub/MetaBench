import { ArrowRight, Database, Download } from 'lucide-react';
import { getClient, type Release } from '../lib/data';
import type { Convergence, Group, Manifest } from '../lib/schema';
import { algorithmColor, algorithmName, groupQuery, int, numeric, profileLabel, releaseCoverage, suiteLabel, withQuery } from '../lib/config';
import { project } from '../lib/site';
import { Badge, Color, Notice, ReleasePicker, Resource, Select, ViewBoundary } from './research/Controls';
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
  const x = (fe: number) => 62 + 454 * fe / maxFE;
  const y = (value: number) => 140 - 112 * ((value - lo) / (hi - lo || 1));
  const vertical = [0, .25, .5, .75, 1];
  const horizontal = [0, .25, .5, .75, 1];
  const unit = signed ? 'Signed error' : 'Fitness';
  return <>
    <svg className="preview-chart" viewBox="0 0 540 192" role="img"
      aria-label={'Mean ' + unit.toLowerCase() + ' by function evaluation for ' + group.function_name + '. ' + (log ? 'Logarithmic y-axis.' : 'Linear y-axis.')}>
      <text x="62" y="16">{unit}{log ? ' (log)' : ''}</text>
      {vertical.map(tick => <g key={tick}><line x1={x(tick * maxFE)} x2={x(tick * maxFE)} y1="24" y2="145" stroke="var(--line)" />
        <text x={x(tick * maxFE)} y="158" textAnchor="middle">{numeric(tick * maxFE)}</text></g>)}
      {horizontal.map(tick => {
        const value = lo + tick * (hi - lo);
        const height = 140 - 112 * tick;
        return <g key={tick}><line x1="62" x2="516" y1={height} y2={height} stroke="var(--line)" />
          <text x="55" y={height + 3} textAnchor="end">{numeric(log ? 10 ** value : value)}</text></g>;
      })}
      {lines.map((row, i) => {
        let start = true;
        const path = row.convergence![source]!.mean.flatMap((value, index) => {
          if (value === null) { start = true; return []; }
          const prefix = start ? 'M' : 'L'; start = false;
          return [prefix + x(data.checkpoints[index]).toFixed(2) + ',' + y(transform(value)).toFixed(2)];
        }).join(' ');
        return <path key={row.algorithm_id} d={path} fill="none" stroke={algorithmColor(row.algorithm_id)}
          strokeWidth="2.1" strokeDasharray={i === 0 ? undefined : i === 1 ? '6 3' : '2 3'} />;
      })}
      <text x="288" y="178" textAnchor="middle">Function evaluations</text>
    </svg>
    <div className="chart-key">{lines.map(row => <span key={row.algorithm_id}><Color id={row.algorithm_id} />{algorithmName(row.algorithm_id)} · {row.successful_runs} runs</span>)}</div>
  </>;
}

function PreviewContent({ release, manifest, compact }: { release: Release; manifest?: Manifest; compact: boolean }) {
  const groups = release.index.groups.filter(group => group.files.convergence);
  const { query, change } = useReleaseSessionQuery();
  const group = groups.find(item => item.group_id === query.get('function')) ?? groups[0];
  const curve = useLoad(group ? release.entry.release_id + '/' + group.group_id : null, signal => getClient().convergence(release, group!, signal));
  const boards = useLoad(!compact ? release.entry.release_id : null, signal => getClient().boards(release, signal));
  const panel = <div className="preview-panel">
    <div className="preview-heading"><strong>Convergence preview</strong><Badge tone="violet">{profileLabel(release.index.profile)}</Badge></div>
    {group ? <Resource load={curve} compact label="Loading convergence…">{data => data ? <MiniCurve data={data} group={group} /> : null}</Resource> :
      <Notice title="This release has no published convergence curves" />}
    <div className="preview-footer"><span className="hint mono">{group ? suiteLabel(group.suite) + ' · F' + group.function_number + ' · ' + group.dimension + 'D · P' + group.pop_size : release.entry.release_id}</span>
      <a className="text-link" href={withQuery(project('compare/'), group ? groupQuery(release.entry.release_id, group) : { release: release.entry.release_id })}>
        Explore curves <ArrowRight size={15} aria-hidden="true" />
      </a></div>
  </div>;
  if (compact) return panel;
  return <>
    <div className="release-heading"><div><Badge tone="violet">{profileLabel(release.index.profile)}</Badge>
      <p className="hint">MEALPY {release.index.versions.mealpy} · OPFUNU {release.index.versions.opfunu}</p></div>
      <a className="button button-small" href={withQuery(project('datasets/'), { release: release.entry.release_id })}><Download size={15} /> Dataset files</a></div>
    <Coverage release={release} manifest={manifest} />
    <div className="workspace-grid">
      <section className="panel preview-wrap">
        {groups.length > 1 && <Select label="Preview function" value={group?.group_id ?? ''} options={groups.map(item => ({ value: item.group_id, label: item.function_name }))}
          onChange={value => change({ function: value })} />}
        {panel}
      </section>
      <section className="panel">
        <h2>Leaderboard preview</h2>
        <p className="hint">Published mean-fitness ranks for the complete common cohort.</p>
        <Resource load={boards} compact>{data => {
          const board = Object.values(data).find(item => item.rows.length && (!group || item.metadata.case_groups.includes(group.group_id)));
          return board ? <ol className="preview-ranks">{board.rows.slice(0, 5).map(row => <li key={row.algorithm_id}>
            <span className="rank-box">{numeric(row.rank)}</span><strong>{algorithmName(row.algorithm_id)}</strong>
            <span className="hint">{row.n_cases} {row.n_cases === 1 ? 'case' : 'cases'}</span>
          </li>)}</ol> : <Notice title="No published ranking for this configuration" />;
        }}</Resource>
        <a className="text-link" href={withQuery(project('leaderboard/'), { release: release.entry.release_id })}>Open leaderboard <ArrowRight size={15} /></a>
      </section>
    </div>
    <div className="quick-links">
      <a href={withQuery(project('benchmarks/'), { release: release.entry.release_id })}><strong>Benchmark suites</strong><span>Inspect functions, budgets, and bounds <ArrowRight size={16} /></span></a>
      <a href={withQuery(project('algorithms/'), { release: release.entry.release_id })}><strong>Algorithm families</strong><span>Browse implementations and populations <ArrowRight size={16} /></span></a>
      <a href={project('methodology/')}><strong>Methodology</strong><span>Read the experimental protocol <ArrowRight size={16} /></span></a>
    </div>
  </>;
}
import { useQuery as useReleaseSessionQuery } from './research/hooks';

export default function Preview({ compact = false }: { compact?: boolean }) {
  const session = useReleaseSession(!compact);
  return <ViewBoundary><Resource load={session.catalog} compact={compact} label="Loading release catalog…">{catalog =>
    session.current ? <>
      {!compact && <div className="panel filters release-selector"><ReleasePicker catalog={catalog} current={session.current.release_id} change={session.change} />
        {session.requested && session.current.release_id !== session.requested && <span className="hint">Requested release unavailable. Showing the latest release.</span>}
      </div>}
      <Resource load={session.release} compact={compact} label="Loading published release…">{data =>
        <PreviewContent release={data.release} manifest={data.manifest} compact={compact} />}</Resource>
    </> : <Notice title="No releases have been published" ><Database size={16} /></Notice>}</Resource></ViewBoundary>;
}
