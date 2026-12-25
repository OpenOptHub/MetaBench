import { lazy, Suspense, useState } from 'react';
import { ArrowRight, Download, FileJson } from 'lucide-react';
import { getClient, type Release } from '../../lib/data';
import type { Convergence, Group, Manifest, Summary } from '../../lib/schema';
import { algorithmCategory, algorithmColor, algorithmFamily, algorithmName, cohort, functionLabel, groupQuery, normalizeConfig,
  numeric, profileLabel, subset, suiteLabel, unique, withQuery, type QueryValues } from '../../lib/config';
import { metrics, rankAcrossFunctions, type Metric } from '../../lib/ranking';
import { project } from '../../lib/site';
import type { RawMetric, RawResponse } from '../../lib/raw';
import {
  AlgorithmPicker, Badge, ConfigurationPicker, ExportMenu, Loading, Notice, ReleasePicker, Resource, Select, Share, ViewBoundary,
} from './Controls';
import { useLoad, useReleaseSession } from './hooks';
import { ResearchTable } from './Table';

const Chart = lazy(() => import('./Chart'));
const chartLabel = (label: string, id: string) => label + ' · ' + algorithmFamily(id);
const compactAlgoLabels = (ids: string[]) => new Map(ids.map(id => {
  const name = algorithmName(id);
  const label = ids.filter(other => algorithmName(other) === name).length > 1 ? chartLabel(name, id) : name;
  return [id, label];
}));
const strokeStyles = ['solid', 'dashed', 'dotted'] as const;
const chartColor = (token: string) => getComputedStyle(document.documentElement).getPropertyValue(token).trim();

const views = [
  { value: 'convergence', label: 'Convergence' }, { value: 'distribution', label: 'Boxplot' },
  { value: 'performance', label: 'Across functions' }, { value: 'runtime', label: 'Runtime & targets' },
  { value: 'raw', label: 'Raw distributions' },
] as const;
const contextLabel = (release: Release, group: Group) =>
  release.entry.release_id + ' · ' + suiteLabel(group.suite) + ' ' + functionLabel(group) + ' · ' + group.dimension + 'D · P' + group.pop_size;
const tabLoading = <Loading compact label="Loading chart renderer…" />;
const axes = (name: string, type = 'value') => ({
  type, name, nameLocation: 'middle', nameGap: 32, nameTextStyle: { color: chartColor('--subtle') },
  axisLabel: { color: chartColor('--muted'), formatter: (value: number | string) => typeof value === 'number' ? numeric(value) : value },
  splitLine: { lineStyle: { color: chartColor('--line') } },
});

function ConvergenceView({ data, release, group, ids }: { data: Convergence; release: Release; group: Group; ids: string[] }) {
  const [aggregate, setAggregate] = useState('mean');
  const [measure, setMeasure] = useState<'fitness' | 'signed_error'>('fitness');
  const [scale, setScale] = useState('log');
  const [xScale, setXScale] = useState('value');
  const [band, setBand] = useState('quartiles');
  const source = data.rows.filter(row => ids.includes(row.algorithm_id) && row.convergence?.[measure]);
  const labels = compactAlgoLabels(ids);
  if (!source.length) return <Notice title="No convergence curves for the selected algorithms" />;
  const curve = source.map(row => {
    const trace = row.convergence![measure]!;
    return { id: row.algorithm_id, count: trace.count, lo: trace.q1, hi: trace.q3,
      successful: row.successful_runs, values: aggregate === 'mean' ? trace.mean : trace.median };
  });
  const sanitize = (value: number | null) => value === null || (scale === 'log' && value <= 0) ? null : value;
  const hidden = scale === 'log' ? curve.reduce((sum, line) => sum + line.values.filter(value => value !== null && value <= 0).length, 0) : 0;
  const label = (aggregate === 'mean' ? 'Mean ' : 'Median ') + (measure === 'fitness' ? 'fitness' : 'signed error');
  const config = contextLabel(release, group);
  const rows = curve.flatMap(line => data.checkpoints.map((fe, i) => ({
    algorithm: line.id, fe, value: line.values[i], count: line.count[i], q1: line.lo[i], q3: line.hi[i],
  })));
  const option = () => {
    const lines = curve.map((line, i) => ({
      name: labels.get(line.id), type: 'line', z: 3, showSymbol: false, connectNulls: false, itemStyle: { color: algorithmColor(line.id) },
      lineStyle: { width: 2, type: strokeStyles[i % strokeStyles.length] },
      data: data.checkpoints.map((fe, j) => [fe, sanitize(line.values[j])]),
    }));
    const bands = band === 'quartiles' ? curve.map(line => ({
      type: 'custom', name: labels.get(line.id), clip: true, silent: true, tooltip: { show: false }, z: 1,
      encode: { x: [0, 1], y: [2, 3, 4, 5] },
      data: data.checkpoints.slice(1).flatMap((fe, i) => {
        const ends = [line.lo[i], line.hi[i], line.lo[i + 1], line.hi[i + 1]].map(sanitize);
        return ends.includes(null) ? [] : [[data.checkpoints[i], fe, ...ends]];
      }),
      renderItem: (_params: unknown, api: { coord: (value: number[]) => number[]; value: (index: number) => number }) => ({
        type: 'polygon', style: { fill: algorithmColor(line.id), opacity: .14 },
        shape: { points: [[0, 2], [0, 3], [1, 5], [1, 4]].map(([x, y]) => api.coord([api.value(x), api.value(y)])) },
      }),
    })) : [];
    return {
      grid: { left: 77, right: 24, top: 52, bottom: 87 },
      legend: { data: curve.map(line => labels.get(line.id)), type: 'scroll', textStyle: { color: chartColor('--text') }, top: 7 },
      tooltip: { trigger: 'axis', renderMode: 'richText' },
      xAxis: { ...axes('Function evaluations', xScale), min: xScale === 'log' ? 1 : 0, max: group.max_fe },
      yAxis: { ...axes(label, scale), scale: true, nameGap: 59 },
      dataZoom: [{ type: 'inside', zoomOnMouseWheel: 'shift', xAxisIndex: 0, filterMode: 'none' },
        { type: 'slider', bottom: 10, height: 22, xAxisIndex: 0, filterMode: 'none', textStyle: { color: chartColor('--muted') } }],
      series: [...lines, ...bands],
    };
  };
  return <section className="panel chart-panel" aria-label="Convergence results">
    <div className="section-heading"><div><h2>FE-based convergence</h2><p className="hint">{config}</p></div><Badge tone="violet">{profileLabel(release.index.profile)}</Badge></div>
    <div className="filters chart-filters">
      <Select label="Aggregation" value={aggregate} options={[{ value: 'mean', label: 'Mean' }, { value: 'median', label: 'Median' }]} onChange={setAggregate} />
      <Select label="Y-axis metric" value={measure} options={[{ value: 'fitness', label: 'Objective fitness' },
        { value: 'signed_error', label: 'Signed error', disabled: group.optimum === null }]}
        onChange={value => setMeasure(value === 'signed_error' ? value : 'fitness')} />
      <Select label="Y-axis scale" value={scale} options={[{ value: 'value', label: 'Linear' }, { value: 'log', label: 'Logarithmic' }]} onChange={setScale} />
      <Select label="FE axis scale" value={xScale} options={[{ value: 'value', label: 'Linear' }, { value: 'log', label: 'Logarithmic' }]} onChange={setXScale} />
      <Select label="Interval" value={band} options={[{ value: 'quartiles', label: 'Q1–Q3 band' }, { value: 'none', label: 'No band' }]} onChange={setBand} />
    </div>
    {hidden > 0 && <p className="hint" role="status">{hidden} non-positive checkpoints are gaps on a log axis. Use linear scale to inspect them.</p>}
    {curve.every(line => line.values.every(value => sanitize(value) === null)) ? <Notice title="No positive values on this scale" /> :
      <Suspense fallback={tabLoading}><Chart option={option} label={label + ' by function evaluations'} file={release.entry.release_id + '-convergence'} context={config} reset /></Suspense>}
    <div className="chart-source toolbar">
      <a className="text-link" href={getClient().convergenceURL(release, group)}><FileJson size={15} /> Curve source</a>
      {getClient().rawURL(release, group) && <a className="text-link" href={getClient().rawURL(release, group)}><Download size={15} /> Trial archive</a>}
      <ExportMenu columns={[{ key: 'algorithm', label: 'Algorithm' }, { key: 'fe', label: 'FE' }, { key: 'value', label },
        { key: 'q1', label: 'Q1' }, { key: 'q3', label: 'Q3' }, { key: 'count', label: 'Checkpoint count' }]}
        rows={rows} configuration={{ ...groupQuery(release.entry.release_id, group), metric: measure, aggregation: aggregate } as Record<string, string | number>} />
    </div>
    <details className="disclosures">
      <summary>Convergence data table</summary>
      <div className="table-scroll" tabIndex={0} role="region" aria-label="Convergence data table">
        <table><caption className="sr-only">Published FE checkpoints and selected statistic</caption>
          <thead><tr><th>Algorithm</th><th>FE</th><th>{label}</th><th>Q1</th><th>Q3</th><th>Runs at checkpoint</th></tr></thead>
          <tbody>{rows.map(row => <tr key={row.algorithm + ':' + row.fe}><td>{labels.get(row.algorithm)}</td><td>{row.fe}</td>
            <td>{numeric(row.value)}</td><td>{numeric(row.q1)}</td><td>{numeric(row.q3)}</td><td>{numeric(row.count)}</td></tr>)}</tbody>
        </table>
      </div>
    </details>
    <p className="hint">Published checkpoints use successful trials. Values after a target stop may be carried forward. Q1–Q3 is a descriptive interval.</p>
    {ids.length > source.length && <p className="hint">Missing curve data for {ids.filter(id => !source.some(row => row.algorithm_id === id)).map(algorithmName).join(', ')}.</p>}
  </section>;
}

function SummaryPlots({ summary, release, group, ids, view, targets }: {
  summary: Summary; release: Release; group: Group; ids: string[]; view: 'distribution' | 'runtime'; targets: number[];
}) {
  const [measure, setMeasure] = useState('fitness');
  const [target, setTarget] = useState(targets.includes(1e-8) ? 1e-8 : targets[0] ?? 1e-8);
  const [runtime, setRuntime] = useState('seconds');
  const source = summary.rows.filter(row => ids.includes(row.algorithm_id));
  const labels = compactAlgoLabels(ids);
  const context = contextLabel(release, group);
  const field = measure === 'absolute_error' ? 'absolute_error' : 'fitness';
  const distribution = view === 'distribution';
  const statLabel = distribution ? (field === 'fitness' ? 'Final objective fitness' : 'Final absolute error')
    : runtime === 'hit' ? 'Target hit rate (%)' : runtime === 'fe' ? 'Mean FE to target' : runtime === 'ert' ? 'Expected running time (FE)' : 'Mean wall time (s)';
  const rows = ids.map(id => {
    const row = source.find(candidate => candidate.algorithm_id === id);
    const stats = row?.[field];
    const hit = row?.targets.find(value => value.target === target);
    return { id, algorithm: id, samples: stats?.count, best: stats?.best, q1: stats?.q1, median: stats?.median, q3: stats?.q3,
      worst: stats?.worst, seconds: row?.wall_seconds?.mean, hit: hit?.success_rate == null ? null : 100 * hit.success_rate,
      fe: hit?.fe_to_target?.mean, ert: hit?.ert, observed: row?.observed_runs, successful: row?.successful_runs };
  });
  function runtimeValue(row: typeof rows[number]) {
    return runtime === 'hit' ? row.hit : runtime === 'fe' ? row.fe : runtime === 'ert' ? row.ert : row.seconds;
  }
  const box = rows.filter(row => [row.best, row.q1, row.median, row.q3, row.worst].every(value => value != null));
  const chartRows = distribution ? box : rows;
  const hasData = distribution ? box.length > 0 : rows.some(row => runtimeValue(row) != null);
  const option = () => ({
    grid: { top: 20, bottom: 76, left: 79, right: 24 }, tooltip: { trigger: 'item', renderMode: 'richText' },
    xAxis: { ...axes('Algorithm', 'category'), data: chartRows.map(row => labels.get(row.id)), axisLabel: { color: chartColor('--muted'), hideOverlap: true } },
    yAxis: { ...axes(statLabel), scale: distribution, nameGap: 60, ...(runtime === 'hit' && !distribution ? { min: 0, max: 100 } : {}) },
    series: [distribution ? { type: 'boxplot', boxWidth: [8, 42], data: box.map(row => ({
      value: [row.best, row.q1, row.median, row.q3, row.worst],
      itemStyle: { color: algorithmColor(row.id) + '48', borderColor: algorithmColor(row.id), borderWidth: 2 },
    })) } : { type: 'bar', barMaxWidth: 42, data: rows.map(row => ({ value: runtimeValue(row),
      itemStyle: { color: algorithmColor(row.id), borderRadius: [4, 4, 0, 0] } })) }],
  });
  const columns = distribution ? [
    { key: 'samples', label: 'Successful samples' }, { key: 'best', label: 'Minimum' }, { key: 'q1', label: 'Q1' },
    { key: 'median', label: 'Median' }, { key: 'q3', label: 'Q3' }, { key: 'worst', label: 'Maximum' },
  ] : [
    { key: 'seconds', label: 'Mean wall time (s)' }, { key: 'hit', label: 'Target hit rate (%)' },
    { key: 'fe', label: 'Mean FE to target' }, { key: 'ert', label: 'ERT (FE)' },
    { key: 'observed', label: 'Observed trials' }, { key: 'successful', label: 'Successful trials' },
  ];
  return <section className="panel chart-panel">
    <h2>{distribution ? 'Final performance distribution' : 'Runtime and target attainment'}</h2>
    <p className="hint">{distribution ? 'Whiskers show observed minimum and maximum. Boxes show published Q1, median, and Q3.' :
      'Target attainment is calculated among successful trials. ERT is unavailable when no trial reaches the selected target.'}</p>
    <div className="filters chart-filters">
      {distribution ? <Select label="Distribution metric" value={measure} onChange={setMeasure} options={[
        { value: 'fitness', label: 'Objective fitness' }, { value: 'absolute_error', label: 'Absolute error' },
      ]} /> : <>
        <Select label="Runtime metric" value={runtime} onChange={setRuntime} options={[
          { value: 'seconds', label: 'Wall time' }, { value: 'hit', label: 'Target hit rate' },
          { value: 'fe', label: 'FE to target' }, { value: 'ert', label: 'Expected running time' },
        ]} />
        <Select label="Error target" value={target} onChange={value => setTarget(Number(value))}
          options={targets.map(value => ({ value, label: numeric(value) }))} />
      </>}
    </div>
    {hasData ? <Suspense fallback={tabLoading}><Chart option={option} label={statLabel} file={release.entry.release_id + '-' + view} context={context} /></Suspense>
      : <Notice title="The selected metric is unavailable" />}
    <ResearchTable label={distribution ? 'Published quantiles' : 'Runtime and target data'} rows={rows}
      columns={[{ key: 'algorithm', label: 'Algorithm', fixed: true }, ...columns.map(column => ({ ...column, numeric: true }))]}
      configuration={{ Release: release.entry.release_id, Group: group.group_id, Metric: statLabel, ...(!distribution ? { Target: target } : {}) }} />
  </section>;
}

function Performance({ release, groups, ids }: { release: Release; groups: Group[]; ids: string[] }) {
  const [metric, setMetric] = useState<Metric>('mean');
  const load = useLoad(JSON.stringify([release.entry.release_id, groups.map(g => g.group_id), ids]), signal =>
    getClient().summaries(release, groups, signal, new Set(ids)));
  return <Resource load={load}>{summaries => {
    const ranking = rankAcrossFunctions(groups.map((group, i) => ({ group, summary: summaries[i] })), ids, metric);
    const rows = ranking.rows.map(row => ({
      id: row.algorithm_id, algorithm: row.algorithm_id, average: row.average_rank,
      ...Object.fromEntries(ranking.used.map(block => [block.group.group_id, block.ranks[ranking.ids.indexOf(row.algorithm_id)]])),
    }));
    return <section className="panel chart-panel"><h2>Function-by-function ranks</h2>
      <p className="hint">{ranking.used.length} of {groups.length} comparable function blocks, ranked within each block.</p>
      <div className="filters chart-filters"><Select label="Performance metric" value={metric}
        options={(['mean', 'median', 'meanError'] as const).map(value => ({ value, label: metrics[value].label }))}
        onChange={value => setMetric(value as Metric)} /></div>
      {ranking.used.length > 0 && <Suspense fallback={tabLoading}><Chart
        label="Average rank over the included function blocks" file={release.entry.release_id + '-average-rank'}
        context={release.entry.release_id + ' · ' + metrics[metric].label + ' · ' + ranking.used.length + ' blocks'}
        option={() => ({
          grid: { left: 64, right: 22, top: 19, bottom: 64 },
          tooltip: { renderMode: 'richText' }, xAxis: { ...axes('Algorithm', 'category'), data: ranking.rows.map(row => algorithmName(row.algorithm_id)) },
          yAxis: axes('Average rank'), series: [{ type: 'bar', barMaxWidth: 40,
            data: ranking.rows.map(row => ({ value: row.average_rank, itemStyle: { color: algorithmColor(row.algorithm_id), borderRadius: [4, 4, 0, 0] } })) }],
        })} /></Suspense>}
      <ResearchTable label="Rank heatmap" rows={rows} columns={[
        { key: 'algorithm', label: 'Algorithm', fixed: true }, { key: 'average', label: 'Average rank', numeric: true },
        ...ranking.used.map(block => ({ key: block.group.group_id, label: functionLabel(block.group), numeric: true,
          render: (value: string | number | null | undefined) => <span className="heat-cell"
            style={{ backgroundColor: 'color-mix(in srgb, var(--accent) ' + (typeof value === 'number' ? Math.round(25 / value) : 0) + '%, transparent)' }}>
            {typeof value === 'number' ? numeric(value) : 'N/A'}</span> })),
      ]} configuration={{ Release: release.entry.release_id, 'Included groups': ranking.used_groups.join('; '), Metric: metrics[metric].label }} />
      {ranking.excluded.length > 0 && <Notice title="Excluded function blocks">{ranking.excluded.map(item => functionLabel(item.group)).join(', ')} lack eligible results for at least one selected implementation.</Notice>}
    </section>;
  }}</Resource>;
}

function rawLoad(url: string, release: Release, group: Group, ids: string[], metric: RawMetric, signal: AbortSignal) {
  return new Promise<RawResponse>((resolve, reject) => {
    const worker = new Worker(new URL('../../lib/raw.worker.ts', import.meta.url), { type: 'module' });
    const done = () => { worker.terminate(); signal.removeEventListener('abort', abort); };
    const abort = () => { done(); reject(signal.reason); };
    signal.addEventListener('abort', abort, { once: true });
    worker.onerror = () => { done(); reject(new Error('The browser could not analyze the trial archive.')); };
    worker.onmessage = (event: MessageEvent<{ result?: RawResponse; error?: string }>) => {
      done();
      if (event.data.result) resolve(event.data.result);
      else reject(new Error(event.data.error ?? 'Could not load raw trials.'));
    };
    worker.postMessage({ url, ids, metric, expected: { release: release.entry.release_id,
      groupCase: group.case_id, popSize: group.pop_size, manifest: release.index.manifest_id } });
  });
}

function RawDistributions({ release, group, ids }: { release: Release; group: Group; ids: string[] }) {
  const [metric, setMetric] = useState<RawMetric>('best_fitness');
  const [plot, setPlot] = useState('ecdf');
  const [enabled, setEnabled] = useState(false);
  const url = getClient().rawURL(release, group);
  const load = useLoad(enabled && url ? JSON.stringify([url, ids, metric]) : null, signal => rawLoad(url!, release, group, ids, metric, signal));
  const label = { best_fitness: 'Final fitness', absolute_error: 'Absolute error', actual_fe: 'Actual FE', wall_seconds: 'Wall time (s)' }[metric];
  return <section className="panel chart-panel"><h2>Trial-level distributions</h2>
    <p className="hint">Downloads and analyzes this configuration’s archive in a background worker. Charts include successful trials with a recorded metric.</p>
    {!url ? <Notice title="Raw trials are unpublished for this configuration" /> : <div className="toolbar chart-toolbar">
      {!enabled && <button type="button" className="button button-primary" onClick={() => setEnabled(true)}>Load trial archive</button>}
      <a className="text-link" href={url}><Download size={15} /> Download gzip CSV</a>
    </div>}
    {enabled && url && <>
      <div className="filters chart-filters">
        <Select label="Trial metric" value={metric} onChange={value => setMetric(value as RawMetric)} options={[
          { value: 'best_fitness', label: 'Final fitness' }, { value: 'absolute_error', label: 'Absolute error' },
          { value: 'actual_fe', label: 'Actual FE' }, { value: 'wall_seconds', label: 'Wall time' },
        ]} />
        <Select label="Distribution chart" value={plot} onChange={setPlot} options={[
          { value: 'ecdf', label: 'Empirical CDF' }, { value: 'hist', label: 'Histogram' },
        ]} />
      </div>
      <Resource load={load} label="Reading compressed trials…">{data => {
        const nonempty = data.values.filter(([, values]) => values.length);
        if (!nonempty.length) return <Notice title="No selected trials have the requested metric" />;
        const bounds = nonempty.reduce(([lo, hi], [, values]) => values.reduce(([min, max], value) =>
          [Math.min(min, value), Math.max(max, value)], [lo, hi]), [Infinity, -Infinity]);
        const [lo, hi] = bounds;
        const bins = lo === hi ? 1 : Math.max(4, Math.min(20, Math.ceil(Math.sqrt(nonempty.reduce((n, [, values]) => n + values.length, 0)))));
        const width = (hi - lo) / bins || 1;
        const series = nonempty.map(([id, values], i) => {
          if (plot === 'ecdf') {
            const sorted = [...values].sort((a, b) => a - b);
            const cdf = [[sorted[0], 0], ...sorted.flatMap((value, j) =>
              j + 1 === sorted.length || sorted[j + 1] !== value ? [[value, (j + 1) / sorted.length]] : [])];
            return { name: algorithmName(id), type: 'line', data: cdf, step: 'end', showSymbol: false,
              itemStyle: { color: algorithmColor(id) }, lineStyle: { type: strokeStyles[i % strokeStyles.length] } };
          }
          const counts = Array<number>(bins).fill(0);
          for (const value of values) counts[Math.min(bins - 1, Math.max(0, Math.floor((value - lo) / width)))]++;
          return { name: algorithmName(id), type: 'bar', data: counts, itemStyle: { color: algorithmColor(id) } };
        });
        return <><Suspense fallback={tabLoading}><Chart label={(plot === 'ecdf' ? 'Empirical CDF' : 'Histogram') + ' of ' + label}
          file={release.entry.release_id + '-' + plot} context={contextLabel(release, group)}
          option={() => ({
            grid: { left: 75, right: 23, top: 52, bottom: 72 }, tooltip: { trigger: 'axis', renderMode: 'richText' },
            legend: { type: 'scroll', top: 9, textStyle: { color: chartColor('--text') } },
            xAxis: plot === 'ecdf' ? { ...axes(label), scale: true } : {
              ...axes(label + ' · bin lower edges', 'category'),
              data: Array.from({ length: bins }, (_, i) => numeric(lo + i * width)),
            },
            yAxis: axes(plot === 'ecdf' ? 'Cumulative proportion' : 'Trial count'), series,
          })} /></Suspense>
          <p className="hint">{data.values.map(([id, values]) => algorithmName(id) + ' n=' + values.length).join(' · ')}. {data.nonSuccess} non-success trials and {data.missing} missing values excluded.</p>
          <details className="disclosures"><summary>Accessible trial values</summary>
            {data.values.map(([id, values]) => <p key={id}><strong>{algorithmName(id)}</strong> {values.slice(0, 60).map(numeric).join(', ') || 'N/A'}{values.length > 60 ? ' · First 60 values; download the archive for the full series.' : ''}</p>)}
          </details></>;
      }}</Resource>
    </>}
  </section>;
}

function ComparisonView({ release, manifest, query, change }: {
  release: Release; manifest: Manifest; query: URLSearchParams; change: (values: QueryValues) => void;
}) {
  const config = normalizeConfig(release.index, query);
  const group = config.groups.find(item => item.group_id === query.get('function')) ?? config.groups.find(item => item.files.summary) ?? config.groups[0];
  const family = query.get('family');
  const possible = cohort(manifest.models, config.population);
  const options = cohort(manifest.models, config.population, family);
  const ids = subset(options, query, 'algorithm', options.slice(0, 3));
  const view = views.find(item => item.value === query.get('view'))?.value ?? 'convergence';
  const key = group && ids.length ? JSON.stringify([release.entry.release_id, group.group_id]) : null;
  const curve = useLoad(view === 'convergence' ? key : null, signal => getClient().convergence(release, group!, signal));
  const summary = useLoad(view === 'distribution' || view === 'runtime' ? key : null, signal => getClient().summary(release, group!, signal));
  return <>
    <div className="panel filters comparison-filters">
      <ConfigurationPicker config={config} change={change} group={group?.group_id} onGroup={functionId => change({ function: functionId })} />
      <Select label="Algorithm family or category" value={family ?? ''} options={[{ value: '', label: 'All families and categories' },
        ...unique(possible.flatMap(id => [algorithmCategory(id), algorithmFamily(id)])).sort().map(value => ({ value, label: value }))]}
        onChange={family => change({ family, algorithm: null })} />
      <div className="filter-extra"><AlgorithmPicker ids={options} selected={ids} change={algorithm => change({ algorithm })} chips /></div>
    </div>
    <div className="result-context">
      <div className="tabs" aria-label="Comparison views">{views.map(item => <button key={item.value} type="button" aria-pressed={view === item.value}
        onClick={() => change({ view: item.value })}>{item.label}</button>)}</div>
      <Share />
    </div>
    {!ids.length || !group ? <Notice title={!ids.length ? 'Select at least one algorithm to compare' : 'No configurations are available'} /> : <>
      {view === 'convergence' && <Resource load={curve} label="Loading FE checkpoints…">{data => data ?
        <ConvergenceView key={key} data={data} release={release} group={group} ids={ids} /> : <Notice title="Convergence is unpublished for this configuration" />}</Resource>}
      {(view === 'distribution' || view === 'runtime') && <Resource load={summary}>{data => data ?
        <SummaryPlots key={key + view} summary={data} release={release} group={group} ids={ids} view={view} targets={manifest.targets} /> :
        <Notice title="Summary is unpublished for this configuration" />}</Resource>}
      {view === 'performance' && <Performance release={release} groups={config.groups} ids={ids} />}
      {view === 'raw' && <RawDistributions key={key} release={release} group={group} ids={ids} />}
      <a className="text-link page-footnote" href={withQuery(project('leaderboard/'), groupQuery(release.entry.release_id, group))}>
        Open configuration leaderboard <ArrowRight size={15} />
      </a>
    </>}
  </>;
}

export default function Comparison() {
  const session = useReleaseSession();
  return <ViewBoundary><Resource load={session.catalog}>{catalog => session.current ? <>
    <div className="panel filters release-selector"><ReleasePicker catalog={catalog} current={session.current.release_id} change={session.change} /></div>
    <Resource load={session.release}>{({ release, manifest }) => <ComparisonView release={release} manifest={manifest!}
      query={session.query} change={session.change} />}</Resource>
  </> : <Notice title="No releases have been published" />}</Resource></ViewBoundary>;
}
