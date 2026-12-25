import { z } from 'zod';

const schema = z.literal('optibench-v1');
const count = z.number().int().nonnegative();
const positiveInt = count.positive();
const text = z.string().min(1);
const editionId = text.regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/);
const statuses = z.record(z.string(), count);
const nullableNumber = z.number().nullable();
const file = z.string().min(1);
const versions = z.object({ mealpy: text, opfunu: text });

const coverage = z.object({
  expected_runs: count, observed_runs: count, status_counts: statuses,
  groups: count, manifest_id: text, reused_runs: count,
});
export const releaseEntrySchema = z.object({
  release_id: editionId, published_utc: text, index: file, manifest_id: text,
  versions, profile: text, coverage, checksums: file,
  doi: text.optional(), notes: z.string().optional(), release_notes: z.string().optional(),
});
export const catalogSchema = z.object({
  schema, latest: editionId.nullable(), releases: z.array(releaseEntrySchema),
}).superRefine(({ latest, releases }, ctx) => {
  const ids = new Set(releases.map(entry => entry.release_id));
  if (ids.size !== releases.length || (latest === null ? releases.length > 0 : !ids.has(latest))) {
    ctx.addIssue({ code: 'custom', message: 'Release identifiers and latest release must agree.' });
  }
});
const groupMetadata = z.object({
  group_id: text, case_id: text, suite: text, function_id: text, function_name: text,
  function_number: positiveInt, competition_function_number: positiveInt, dimension: positiveInt,
  instance: positiveInt.nullable(), pop_size: positiveInt, max_fe: positiveInt,
  reference_max_fe: positiveInt, repeats: positiveInt, reference_repeats: positiveInt,
  metric_scope: text, budget_kind: text, optimum: nullableNumber, expected_runs: count,
  observed_runs: count, unsupported_algorithm_configurations: count, status_counts: statuses,
  ranked_algorithms: count, function_impl_id: text, protocol_id: text, reused_runs: count,
  executed_versions: z.array(versions.extend({ runs: count })),
  provisional: z.boolean(), manifest_id: text, release_id: editionId.nullable(),
  publication_status: z.enum(['complete', 'partial', 'not_started']),
});
export const groupSchema = groupMetadata.extend({
  files: z.object({ summary: file.optional(), convergence: file.optional(), runs_csv: file.optional() }),
});
const boardMetadata = z.object({
  suite: text, dimension: positiveInt, pop_size: positiveInt, release_id: editionId.nullable(),
  n_cases: count, n_algorithms: count, case_groups: z.array(text), excluded_metrics: z.array(text),
  rank_method: text, official_competition_rank: z.literal(false), provisional: z.boolean(),
});
export const indexSchema = z.object({
  schema, manifest_id: text, release_id: editionId, versions, profile: text, coverage,
  pop_sizes: z.array(positiveInt), groups: z.array(groupSchema),
  leaderboards: z.array(boardMetadata.extend({ leaderboard_id: text })),
  manifest_file: file, leaderboards_file: file, provenance_file: file,
  raw_csv_columns: z.array(text), structured_csv_columns: z.record(z.string(), text),
});
const stats = z.object({
  best: nullableNumber, q1: nullableNumber, median: nullableNumber, q3: nullableNumber, worst: nullableNumber,
  mean: nullableNumber, std: nullableNumber, variance: nullableNumber, iqr: nullableNumber, count,
}).nullable();
const target = z.object({
  target: z.number(), successes: count, success_rate: z.number().min(0).max(1).nullable(),
  fe_to_target: stats, ert: nullableNumber,
});
const rowSchema = z.object({
  group_id: text, algorithm_id: text, algorithm_name: text, algorithm_impl_id: text, model_config_id: text,
  expected_runs: count, observed_runs: count, successful_runs: count, missing_runs: count,
  status_counts: statuses, constructor_status: z.enum(['supported','unsupported']), constructor_reason: text.nullish(),
  availability: z.enum(['complete','incomplete','not_started','unsupported']),
  complete: z.boolean(), rank_eligible: z.boolean(), reused_runs: count, fitness: stats,
  signed_error: stats, absolute_error: stats, reported_error: stats, wall_seconds: stats, cpu_seconds: stats,
  actual_fe: stats, targets: z.array(target), rank_mean: nullableNumber, rank_median: nullableNumber,
  matching_digits: stats.optional(), best_25_digit_score: nullableNumber.optional(),
});
export const summarySchema = z.object({ metadata: groupMetadata, rows: z.array(rowSchema) });

const trace = z.object({
  count: z.array(nullableNumber), best: z.array(nullableNumber), worst: z.array(nullableNumber),
  q1: z.array(nullableNumber), q3: z.array(nullableNumber), mean: z.array(nullableNumber),
  median: z.array(nullableNumber), std: z.array(nullableNumber),
});
export const convergenceSchema = z.object({
  metadata: groupMetadata, x_axis: z.literal('function_evaluations'),
  checkpoints: z.array(positiveInt), rows: z.array(z.object({
    algorithm_id: text, algorithm_impl_id: text, successful_runs: count,
    convergence: z.object({ fitness: trace, signed_error: trace.nullable() }).nullable(),
  })),
}).refine(curve => curve.checkpoints.every((fe, i, all) =>
  fe <= curve.metadata.max_fe && (!i || fe > all[i - 1])) && curve.rows.every(row =>
  !row.convergence || Object.values(row.convergence).every(series =>
    !series || Object.values(series).every(values => values.length === curve.checkpoints.length))),
  'FE checkpoints must be ordered and all series must match the checkpoint axis.');

export const boardsSchema = z.object({
  schema, manifest_id: text, release_id: editionId,
  boards: z.record(z.string(), z.object({
    metadata: boardMetadata,
    rows: z.array(z.object({ algorithm_id: text, average_rank: z.number().positive(), rank: z.number().positive(), n_cases: count })),
  })),
});

const protocolSchema = z.object({
  dimensions: z.union([z.literal('native'), z.array(positiveInt)]), repeats: count, source: text,
  note: z.string().optional(), criteria_source: text.optional(), budget_kind: text.optional(),
  fixed_fe: positiveInt.optional(), fe_per_dim: positiveInt.optional(),
  fe_by_dim: z.record(z.string(), positiveInt).optional(), fe_by_function: z.record(z.string(), positiveInt).optional(),
  stop_error: nullableNumber.optional(), instances: positiveInt.optional(),
});
const modelSchema = z.object({
  algorithm_id: text, algorithm_name: text, pop_size: positiveInt, epoch_cap: positiveInt,
  status: z.enum(['supported','unsupported']), reason: text.optional(), initial_pop_size: positiveInt.optional(),
  parameters: z.record(z.string(), z.unknown()).optional(), algorithm_impl_id: text, model_config_id: text,
});
const caseSchema = z.object({
  case_id: text, function_id: text, function_name: text, suite: text, dimension: positiveInt,
  instance: positiveInt.nullable(), function_number: positiveInt, competition_function_number: positiveInt,
  max_fe: positiveInt, reference_max_fe: positiveInt, repeats: positiveInt, reference_repeats: positiveInt,
  function_impl_id: text, protocol_id: text, optimum: nullableNumber, lb: z.array(z.number()), ub: z.array(z.number()),
  budget_kind: text, stop_error: nullableNumber, formula: z.string().nullish(),
  properties: z.record(z.string(), z.unknown()), bounds_are_constraints: z.boolean(), randomized_term: z.boolean(),
});
export const manifestSchema = z.object({
  schema, manifest_id: text, versions, profile: text, algorithms: z.array(text),
  models: z.array(modelSchema), cases: z.array(caseSchema),
  unsupported_cases: z.array(z.object({ suite: text, function_id: text, dimension: positiveInt.optional(), reason: text })),
  targets: z.array(z.number()), protocols: z.record(z.string(), protocolSchema),
  seed: count, epoch_cap: positiveInt, timeout: z.number().nonnegative(), save_solutions: z.boolean(),
  identity_policy: text, stop_policy: text, ranking_policy: text, execution_sha256: text,
});
export const provenanceSchema = z.object({
  manifests: z.record(z.string(), z.record(z.string(), z.unknown())),
  runtimes: z.record(z.string(), z.record(z.string(), z.unknown())),
});

export type ReleaseEntry = z.infer<typeof releaseEntrySchema>;
export type Catalog = z.infer<typeof catalogSchema>;
export type ReleaseIndex = z.infer<typeof indexSchema>;
export type Group = z.infer<typeof groupSchema>;
export type GroupMetadata = z.infer<typeof groupMetadata>;
export type Summary = z.infer<typeof summarySchema>;
export type SummaryRow = z.infer<typeof rowSchema>;
export type Convergence = z.infer<typeof convergenceSchema>;
export type PublishedBoard = z.infer<typeof boardsSchema>['boards'][string];
export type Manifest = z.infer<typeof manifestSchema>;
export type Model = z.infer<typeof modelSchema>;
export type BenchmarkCase = z.infer<typeof caseSchema>;
export type Provenance = z.infer<typeof provenanceSchema>;
