import { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { getClient, type Release } from '../../lib/data';
import type { Group, Manifest, PublishedBoard, Summary, SummaryRow } from '../../lib/schema';
import {
  algorithmCategory, algorithmFamily, algorithmName, cohort, functionLabel, normalizeConfig,
  profileLabel, subset, unique, withQuery, type QueryValues,
} from '../../lib/config';
import { exclusionLabel, metricScore, metrics, rankAcrossFunctions, rankSelected, type Metric } from '../../lib/ranking';
import { project } from '../../lib/site';
import {
  AlgorithmPicker, Badge, ConfigurationPicker, FunctionPicker, MetricPicker, Notice, readMetric,
  ReleasePicker, Resource, SearchField, Select, Share, ViewBoundary,
} from './Controls';
import { useLoad, useReleaseSession } from './hooks';
import { ResearchTable, type DisplayColumn } from './Table';
import type { ExportRow } from '../../lib/export';

const statuses = [
  { value: '', label: 'All statuses' }, { value: 'complete', label: 'Complete' }, { value: 'incomplete', label: 'Incomplete or failed' },
  { value: 'not_started', label: 'Not started' }, { value: 'unsupported', label: 'Unsupported population' },
];
const statusNames: Record<string, string> = { complete: 'Complete', incomplete: 'Incomplete', not_started: 'Not started', unsupported: 'Unsupported' };

function toTableRow(id: string, row: SummaryRow | undefined, target: number, status: string): ExportRow & { id: string } {
  const threshold = row?.targets.find(value => value.target === target);
  return {
    id, algorithm: algorithmName(id), category: algorithmCategory(id), family: algorithmFamily(id),
    mean: row?.fitness?.mean, median: row?.fitness?.median, std: row?.fitness?.std, best: row?.fitness?.best, worst: row?.fitness?.worst,
    q1: row?.fitness?.q1, q3: row?.fitness?.q3, meanError: row?.absolute_error?.mean, medianError: row?.absolute_error?.median,
    seconds: row?.wall_seconds?.mean, medianSeconds: row?.wall_seconds?.median, evaluations: row?.actual_fe?.mean,
    success: threshold?.success_rate, ert: threshold?.ert, observed: row?.observed_runs, expected: row?.expected_runs,
    successful: row?.successful_runs, nonSuccessful: row ? row.observed_runs - row.successful_runs : null,
    status: row?.availability ?? status, reason: row?.constructor_reason,
  };
}
const details: DisplayColumn[] = [
  { key: 'std', label: 'Fitness SD', help: 'Sample standard deviation of final fitness across successful trials (ddof = 1).' },
  { key: 'best', label: 'Best fitness', help: 'Minimum final fitness across successful trials.' },
  { key: 'worst', label: 'Worst fitness', help: 'Maximum final fitness across successful trials.' },
  { key: 'q1', label: 'Fitness Q1', help: '25th percentile of final fitness.' },
  { key: 'q3', label: 'Fitness Q3', help: '75th percentile of final fitness.' },
  { key: 'meanError', label: 'Mean absolute error', help: 'Mean absolute difference from the known optimum across successful trials.' },
  { key: 'medianError', label: 'Median absolute error', help: 'Median absolute difference from the known optimum.' },
  { key: 'seconds', label: 'Mean wall time (s)', help: 'Elapsed wall-clock seconds across successful trials.' },
  { key: 'medianSeconds', label: 'Median wall time (s)', help: 'Median elapsed wall-clock seconds across successful trials.' },
  { key: 'evaluations', label: 'Mean actual FE', help: 'Actual objective evaluations, including trials that stop at a configured target.' },
  { key: 'success', label: 'Target hit rate', help: 'Fraction of successful trials hitting the selected error target. This differs from trial execution status.' },
  { key: 'ert', label: 'Expected running time (FE)', help: 'FE-to-target for hits plus actual FE for misses, divided by target hits.' },
  { key: 'observed', label: 'Recorded runs', help: 'Trial records of all statuses.' },
  { key: 'nonSuccessful', label: 'Non-success runs', help: 'Recorded errors, timeouts, and incomplete budgets.' },
  { key: 'reason', label: 'Constructor reason', help: 'Published reason a population configuration is unsupported.' },
].map(column => ({ ...column, numeric: column.key !== 'reason', defaultHidden: true }));

type Results = { summaries: (Summary | undefined)[]; board?: PublishedBoard };
function ResultsView({ data, groups, allGroups, config, release, metric, target, ids, unsupported, custom, boardId, query }: {
  data: Results; groups: Group[]; allGroups: Group[]; config: ReturnType<typeof normalizeConfig>; release: Release;
  metric: Metric; target: number; ids: string[]; unsupported: Set<string>; custom: boolean; boardId?: string; query: URLSearchParams;
}) {
  const [picked, setPicked] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const chosenStatus = query.get('status') ?? '';
  const category = query.get('category');
  const blocks = groups.map((group, i) => ({ group, summary: data.summaries[i] }));
  const single = groups.length === 1 && (custom || Boolean(query.get('function')));
  const local = single && custom ? rankSelected(blocks[0], ids, metric, target, unsupported) : undefined;
  const across = !single && custom ? rankAcrossFunctions(blocks, ids, metric, target, unsupported) : undefined;
  const ranks = new Map(local?.rows.map(row => [row.algorithm_id, row.custom_rank]));
  const source = new Map(data.summaries[0]?.rows.map(row => [row.algorithm_id, row]));
  const published = data.board;
  const coverage = custom ? single ? Number(Boolean(local?.rows.length)) : across?.used.length ?? 0 : single ? Number(source.size > 0) : published?.metadata.n_cases ?? 0;
  let rows: ExportRow[];
  if (single) {
    rows = (custom ? ids : [...source.keys()]).map(id => {
      const row = source.get(id);
      const rank = custom ? ranks.get(id) : metric === 'median' ? row?.rank_median : row?.rank_mean;
      return { ...toTableRow(id, row, target, unsupported.has(id) ? 'unsupported' : row ? row.availability : 'not_started'),
        rank, score: metricScore(row, metric, target) };
    }).sort((a, b) => Number(a.rank ?? Infinity) - Number(b.rank ?? Infinity) || String(a.id).localeCompare(String(b.id)));
  } else {
    rows = (custom ? across?.rows ?? [] : published?.rows ?? []).map(row => ({
      id: row.algorithm_id, algorithm: algorithmName(row.algorithm_id), category: algorithmCategory(row.algorithm_id),
      family: algorithmFamily(row.algorithm_id), rank: 'custom_rank' in row ? row.custom_rank : row.rank,
      average: row.average_rank, cases: row.n_cases,
    }));
  }
  const visible = rows.filter(row => (!chosenStatus || !single || row.status === chosenStatus) &&
    (!category || row.category === category || row.family === category) &&
    (String(row.id) + ' ' + row.category).toLowerCase().includes(search.trim().toLowerCase()));
  const visibleSelection = picked.filter(id => visible.some(row => row.id === id));
  const bestRank = rows.find(row => typeof row.rank === 'number')?.rank as number | undefined;
  const rankedScores = rows.flatMap(row => row.rank === bestRank && bestRank !== undefined && typeof row.score === 'number' ? [row.score] : []);
  const columns: DisplayColumn[] = [
    { key: 'rank', label: 'Rank', numeric: true, best: bestRank, help: 'Midrank with exact ties. Lower is better.' },
    { key: 'algorithm', label: 'Algorithm', fixed: true, render: (label, row) =>
      <a className="table-link" title={String(row.id)} href={withQuery(project('algorithms/'), { release: release.entry.release_id, detail: row.id })}>{label}</a> },
    { key: 'family', label: 'Family', help: 'MEALPY module family.' },
    { key: 'category', label: 'Category', help: 'MEALPY package grouping.', defaultHidden: true },
    ...(single ? [
      { key: 'score', label: metrics[metric].label, numeric: true, best: rankedScores[0],
        ...(metric === 'mean' ? { stdKey: 'std' } : {}), help: 'Selected metric from successful runs. Ineligible results have no rank.' },
      { key: metric === 'median' ? 'mean' : 'median', label: metric === 'median' ? 'Mean fitness' : 'Median fitness', numeric: true,
        help: 'Final objective value across successful runs.', stdKey: metric === 'median' ? 'std' : undefined },
      { key: 'successful', label: 'Successful runs', numeric: true, help: 'Trials that reached the configured FE or target criterion.' },
      { key: 'expected', label: 'Expected runs', numeric: true, help: 'Trial repetitions specified for this function.' },
      { key: 'status', label: 'Status', render: (value: ExportRow[string]) => <Badge tone={value === 'complete' ? 'good' : 'warn'}>{statusNames[String(value)] ?? 'Unavailable'}</Badge> },
      ...details.filter(detail => detail.key !== metric),
    ] : [
      { key: 'average', label: 'Average rank', numeric: true, help: 'Arithmetic mean of within-function ranks in the common cohort.' },
      { key: 'cases', label: 'Function blocks', numeric: true, help: 'Number of complete common function blocks included.' },
    ]),
  ];
  const excluded = local?.excluded.map(item => [functionLabel(groups[0]), item] as const) ??
    across?.excluded.flatMap(item => item.missing.map(reason => [functionLabel(item.group), reason] as const)) ?? [];
  const allCases = groups.length ? groups : allGroups;
  const includedGroups = custom ? single ? local?.rows.length ? [groups[0].group_id] : [] : across?.used_groups ?? []
    : single ? source.size ? [groups[0].group_id] : [] : published?.metadata.case_groups ?? [];
  const context = {
    Release: release.entry.release_id, Manifest: release.index.manifest_id, Suite: config.suite ?? '',
    Dimension: config.dimension ?? 'N/A', Population: config.population ?? 'N/A',
    Metric: metrics[metric].label, Ranking: custom ? 'Custom common-cohort midranks' : 'Published cohort',
    'Requested groups': allCases.map(group => group.group_id).join('; '), 'Included groups': includedGroups.join('; '),
    'Ranking cohort': (custom ? ids : rows.map(row => row.id)).join('; '),
    ...(metric === 'success' || metric === 'ert' ? { 'Error target': target } : {}),
  };
  return <>
    <div className="result-context">
      <div><Badge tone={custom ? 'violet' : 'good'}>{custom ? 'Custom ranking' : 'Published ranking'}</Badge>
        <p>{custom ? coverage + ' of ' + groups.length + ' selected function blocks included.' :
          single ? 'Published single-function fitness ranks.' :
            (published ? published.metadata.rank_method + '.' : 'No published board matches this configuration.')}</p>
        {!custom && published && <p className="hint">{published.metadata.n_algorithms} eligible algorithms · {coverage} function blocks
          {published.metadata.provisional ? ' · Provisional coverage' : ''}{boardId ? ' · ' + boardId : ''}</p>}
      </div>
      <Share />
    </div>
    {custom && !ids.length && <Notice title="Select at least one algorithm to calculate ranks" />}
    {custom && !groups.length && <Notice title="Select at least one function block to calculate ranks" />}
    {custom && ids.length > 0 && groups.length > 0 && coverage === 0 && <Notice kind="warning" title="No complete comparable function blocks" />}
    {!custom && !single && published && <details className="panel disclosures"><summary>Published cohort and function coverage</summary>
      <p>{published.rows.map(row => algorithmName(row.algorithm_id)).join(', ') || 'No eligible implementations'}</p>
      <p className="hint">{published.metadata.case_groups.join(' · ')}</p>
      <p className="hint">Excluded metric scopes: {published.metadata.excluded_metrics.join(', ')}.</p>
    </details>}
    {excluded.length > 0 && <details className="panel disclosures" open><summary>Exclusions · {excluded.length} algorithm/block entries</summary>
      <ul className="exclusions">{excluded.map(([group, item]) =>
        <li key={group + item.algorithm_id}>{group} · <code>{algorithmName(item.algorithm_id)}</code> · {exclusionLabel(item.reason)}</li>)}</ul>
    </details>}
    <div className="table-search">
      <SearchField label="Search ranked algorithms" value={search} change={setSearch} />
      {visibleSelection.length > 0 && <a className="button button-primary button-small" href={withQuery(project('compare/'), {
        release: release.entry.release_id, suite: config.suite, dimension: config.dimension, population: config.population,
        function: groups.length === 1 ? groups[0].group_id : undefined, algorithm: visibleSelection,
      })}>Compare selected ({visibleSelection.length}) <ArrowRight size={15} /></a>}
    </div>
    <ResearchTable label={single ? 'Per-function results' : 'Average ranks'} columns={columns} rows={visible}
      configuration={context} fileName={release.entry.release_id + '-leaderboard'} select={{ selected: visibleSelection, change: setPicked }} />
  </>;
}

function LeaderboardView({ release, manifest, query, change }: {
  release: Release; manifest: Manifest; query: URLSearchParams; change: (values: QueryValues) => void;
}) {
  const config = normalizeConfig(release.index, query);
  const selectedGroup = config.groups.find(group => group.group_id === query.get('function'));
  const custom = query.get('scope') === 'custom';
  const chosen = subset(config.groups.map(group => group.group_id), query, 'group');
  const groups = selectedGroup ? [selectedGroup] : custom ? config.groups.filter(group => chosen.includes(group.group_id)) : config.groups;
  const category = query.get('category');
  const candidates = cohort(manifest.models, config.population);
  const ids = subset(cohort(manifest.models, config.population, category), query, 'algorithm');
  const unsupported = new Set(manifest.models.filter(model => model.pop_size === config.population && model.status === 'unsupported').map(model => model.algorithm_id));
  const read = readMetric(query, manifest.targets);
  const metric = custom || (selectedGroup && read.metric === 'median') ? read.metric : 'mean';
  const target = read.target;
  const boardId = release.index.leaderboards.find(board => board.suite === config.suite && board.dimension === config.dimension
    && board.pop_size === config.population)?.leaderboard_id;
  const key = JSON.stringify([release.entry.release_id, boardId, custom, selectedGroup?.group_id, custom ? groups.map(g => g.group_id) : '',
    custom ? ids : '']);
  const result = useLoad(key, async signal => {
    const client = getClient();
    if (!custom && !selectedGroup) {
      const board = boardId ? (await client.boards(release, signal))[boardId] : undefined;
      return { summaries: [], board };
    }
    const selected = custom ? new Set(ids) : undefined;
    const summaries = selected?.size === 0 ? [] : await client.summaries(release, groups, signal, selected);
    return { summaries };
  });
  const categories = unique(candidates.map(algorithmCategory)).sort();
  const families = unique(candidates.map(algorithmFamily)).sort();
  const scopeOptions = [{ value: 'published', label: 'Published global ranking' }, { value: 'custom', label: 'Custom ranking' }];
  const option = (value: string) => ({ value, label: value });
  return <>
    <div className="panel filters leaderboard-filters">
      <ConfigurationPicker config={config} change={change} all group={selectedGroup?.group_id}
        onGroup={functionId => change({ function: functionId, group: null, status: null, metric: custom ? metric : 'mean' })} />
      <Select label="Ranking method" value={custom ? 'custom' : 'published'} options={scopeOptions}
        onChange={scope => change({ scope, status: null, metric: scope === 'published' ? 'mean' : metric })} />
      <MetricPicker metric={metric} change={change} targets={manifest.targets} target={target}
        available={custom ? undefined : selectedGroup ? ['mean', 'median'] : ['mean']} />
      <Select label="Algorithm family or category" value={category ?? ''} options={[{ value: '', label: 'All families and categories' },
        ...categories.map(option), ...families.map(option)]} onChange={value => change({ category: value, algorithm: null })} />
      <Select label="Completion status" value={query.get('status') ?? ''} options={statuses} disabled={!selectedGroup && !(custom && groups.length === 1)}
        onChange={status => change({ status })} />
      {custom && <div className="filter-extra">
        <AlgorithmPicker ids={cohort(manifest.models, config.population, category)} selected={ids} change={algorithm => change({ algorithm })} chips />
        {!selectedGroup && <FunctionPicker groups={config.groups} selected={chosen} change={group => change({ group })} />}
      </div>}
    </div>
    <Resource load={result} label="Loading ranking data…">{data => <ResultsView key={key} data={data} groups={groups} allGroups={config.groups}
      config={config} release={release} metric={metric} target={target} ids={ids} unsupported={unsupported} custom={custom} boardId={boardId} query={query} />}</Resource>
    <p className="hint page-footnote">A per-function view supports filtering by trial completion status. Lower fitness ranks higher. Ranks describe the selected release and implementation cohort. {profileLabel(release.index.profile)}.</p>
  </>;
}

export default function Leaderboard() {
  const session = useReleaseSession();
  return <ViewBoundary><Resource load={session.catalog}>{catalog => session.current ? <>
    <div className="panel filters release-selector"><ReleasePicker catalog={catalog} current={session.current.release_id} change={session.change} />
      {session.requested && session.requested !== session.current.release_id && <span className="hint">Requested release unavailable. Showing the latest release.</span>}
    </div>
    <Resource load={session.release}>{({ release, manifest }) => <LeaderboardView release={release} manifest={manifest!}
      query={session.query} change={session.change} />}</Resource>
  </> : <Notice title="No releases have been published" />}</Resource></ViewBoundary>;
}
