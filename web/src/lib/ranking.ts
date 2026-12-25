import type { Group, Summary, SummaryRow } from './schema';

type MetricDefinition = {
  label: string;
  direction: 'min' | 'max';
  score: (row: SummaryRow, target: number) => number | null | undefined;
};
export const metrics = {
  mean: { label: 'Mean fitness', direction: 'min', score: row => row.fitness?.mean },
  median: { label: 'Median fitness', direction: 'min', score: row => row.fitness?.median },
  best: { label: 'Best fitness', direction: 'min', score: row => row.fitness?.best },
  worst: { label: 'Worst fitness', direction: 'min', score: row => row.fitness?.worst },
  meanError: { label: 'Mean absolute error', direction: 'min', score: row => row.absolute_error?.mean },
  medianError: { label: 'Median absolute error', direction: 'min', score: row => row.absolute_error?.median },
  seconds: { label: 'Mean wall time (s)', direction: 'min', score: row => row.wall_seconds?.mean },
  evaluations: { label: 'Mean actual FE', direction: 'min', score: row => row.actual_fe?.mean },
  success: { label: 'Target hit rate', direction: 'max', score: (row, t) => row.targets.find(x => x.target === t)?.success_rate },
  ert: { label: 'Expected running time (FE)', direction: 'min', score: (row, t) => row.targets.find(x => x.target === t)?.ert },
} satisfies Record<string, MetricDefinition>;
export type Metric = keyof typeof metrics;
export const metricKeys = Object.keys(metrics) as Metric[];
export const isMetric = (value: string | null): value is Metric => metricKeys.some(metric => metric === value);
export function metricScore(row: SummaryRow | undefined, metric: Metric, target: number): number | undefined {
  if (!row) return undefined;
  const score = metrics[metric].score(row, target);
  return typeof score === 'number' && Number.isFinite(score) ? score : undefined;
}

/** Same midrank policy as the exporter and the original frontend ranking module. */
export function averageRanks(values: number[], direction: 'min' | 'max' = 'min') {
  const sign = direction === 'min' ? 1 : -1;
  const sorted = values.map((value, i) => ({ value, i }))
    .sort((a, b) => sign * (a.value - b.value) || a.i - b.i);
  const ranks = new Array<number>(values.length);
  for (let first = 0; first < sorted.length;) {
    let end = first + 1;
    while (end < sorted.length && sorted[end].value === sorted[first].value) end++;
    const rank = (first + 1 + end) / 2;
    for (let i = first; i < end; i++) ranks[sorted[i].i] = rank;
    first = end;
  }
  return ranks;
}

const reasons = {
  not_published: 'Group results are unpublished',
  not_in_summary: 'Algorithm is absent from the summary',
  unsupported_population: 'Population is unsupported',
  not_started: 'No trial was recorded',
  incomplete_or_failed_runs: 'Trials are incomplete or unsuccessful',
  not_rank_eligible: 'Release marks this result ineligible',
  missing_metric: 'Selected metric is unavailable',
} as const;
export type Exclusion = { algorithm_id: string; reason: keyof typeof reasons };
export const exclusionLabel = (reason: Exclusion['reason']) => reasons[reason];

function missingReason(row: SummaryRow | undefined, published: boolean, unsupported = false): Exclusion['reason'] {
  if (unsupported || row?.constructor_status === 'unsupported') return 'unsupported_population';
  if (!published) return 'not_published';
  if (!row) return 'not_in_summary';
  if (row.observed_runs === 0) return 'not_started';
  if (!row.complete || row.successful_runs !== row.expected_runs || Object.entries(row.status_counts).some(([status, count]) => status !== 'ok' && count > 0)) {
    return 'incomplete_or_failed_runs';
  }
  if (!row.rank_eligible) return 'not_rank_eligible';
  return 'missing_metric';
}

function scoreOf(row: SummaryRow | undefined, metric: Metric, target: number) {
  return row?.rank_eligible && row.complete && row.constructor_status === 'supported' &&
    row.expected_runs > 0 && row.successful_runs === row.expected_runs && row.observed_runs === row.expected_runs &&
    Object.entries(row.status_counts).every(([status, count]) => status === 'ok' || count === 0)
    ? metricScore(row, metric, target) : undefined;
}

export type Block = { group: Group; summary?: Summary };
export type ScoredBlock = { group: Group; scores: number[]; ranks: number[] };
type RankedRow = { algorithm_id: string; custom_rank: number; score: number; global_rank: number | null };
const byRank = (a: RankedRow, b: RankedRow) => a.custom_rank - b.custom_rank || a.algorithm_id.localeCompare(b.algorithm_id);

/** Single-function rankings rank the eligible members and explicitly report excluded algorithms. */
export function rankSelected(
  block: Block, algorithmIds: string[], metric: Metric = 'mean', target = 1e-8, unsupported = new Set<string>(),
) {
  const result: RankedRow[] = [];
  const excluded: Exclusion[] = [];
  const source = new Map(block.summary?.rows.map(row => [row.algorithm_id, row]));
  for (const algorithm_id of new Set(algorithmIds)) {
    const row = source.get(algorithm_id);
    const score = scoreOf(row, metric, target);
    if (score === undefined) {
      excluded.push({ algorithm_id, reason: missingReason(row, Boolean(block.summary), unsupported.has(algorithm_id)) });
    } else {
      result.push({ algorithm_id, score, custom_rank: 0,
        global_rank: (metric === 'mean' ? row?.rank_mean : metric === 'median' ? row?.rank_median : null) ?? null });
    }
  }
  const ranks = averageRanks(result.map(row => row.score), metrics[metric].direction);
  result.forEach((row, i) => { row.custom_rank = ranks[i]; });
  return { metric, group_id: block.group.group_id, rows: result.sort(byRank), excluded };
}

const configKeys = ['release_id', 'manifest_id', 'suite', 'dimension', 'pop_size'] as const;
/** Multi-function results use complete common blocks for the full selected cohort. */
export function rankAcrossFunctions(
  blocks: Block[], algorithmIds: string[], metric: Metric = 'mean', target = 1e-8, unsupported = new Set<string>(),
) {
  const ids = [...new Set(algorithmIds)];
  const used: ScoredBlock[] = [];
  const excluded: { group: Group; missing: Exclusion[] }[] = [];
  const seen = new Set<string>();
  const first = blocks[0]?.group;
  if (ids.length && first) for (const block of blocks) {
    const { group, summary } = block;
    if (configKeys.some(key => group[key] !== first[key])) throw new Error('Ranking requires one release, suite, dimension and population.');
    if (seen.has(group.group_id)) throw new Error('Ranking cannot include a function block twice.');
    seen.add(group.group_id);
    const source = new Map(summary?.rows.map(row => [row.algorithm_id, row]));
    const scores: number[] = [];
    const missing: Exclusion[] = [];
    for (const algorithm_id of ids) {
      const row = source.get(algorithm_id);
      const score = scoreOf(row, metric, target);
      if (score === undefined) {
        missing.push({ algorithm_id, reason: missingReason(row, Boolean(summary), unsupported.has(algorithm_id)) });
      } else {
        scores.push(score);
      }
    }
    if (missing.length) excluded.push({ group, missing });
    else used.push({ group, scores, ranks: averageRanks(scores, metrics[metric].direction) });
  }
  const averages = used.length ? ids.map((_, i) => used.reduce((sum, block) => sum + block.ranks[i], 0) / used.length) : [];
  const ranks = averageRanks(averages);
  const rows = averages.map((average_rank, i) => ({
    algorithm_id: ids[i], average_rank, custom_rank: ranks[i], n_cases: used.length,
  })).sort((a, b) => a.custom_rank - b.custom_rank || a.algorithm_id.localeCompare(b.algorithm_id));
  return { metric, ids, rows, used, excluded, used_groups: used.map(block => block.group.group_id) };
}
