import type { Group, Manifest, Model, ReleaseIndex } from './schema';

export const unique = <T>(values: Iterable<T>) => [...new Set(values)];
export const numbers = (values: number[]) => unique(values).sort((a, b) => a - b);
export const suiteLabel = (suite: string) => suite.toUpperCase().replaceAll('_', ' ');
export const algorithmName = (id: string) => id.split('.').at(-1) ?? id;
export const algorithmFamily = (id: string) => id.split('.').at(-2) ?? id;
export function algorithmCategory(id: string) {
  const part = id.split('.')[1];
  return part?.endsWith('_based') ? part.replaceAll('_', ' ').replace(/^./, c => c.toUpperCase()) : 'Uncategorized';
}
export const functionLabel = (group: Group) =>
  'F' + group.function_number + (group.instance === null ? '' : ' · instance ' + group.instance);
export const profileLabel = (profile: string) => profile === 'pilot' ? 'Pilot dataset' : profile.replaceAll('-', ' ');
export const int = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 5 });
export function numeric(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value)) return 'N/A';
  const abs = Math.abs(value);
  return abs >= 1e5 || (abs > 0 && abs < 1e-3) ? value.toExponential(3) : decimal.format(value);
}
export function normalizeConfig(index: ReleaseIndex, query: URLSearchParams) {
  const suites = unique(index.groups.map(g => g.suite)).sort();
  const requestedSuite = query.get('suite');
  const suite = requestedSuite && suites.includes(requestedSuite) ? requestedSuite : suites[0];
  const suiteGroups = index.groups.filter(g => g.suite === suite);
  const dimensions = numbers(suiteGroups.map(g => g.dimension));
  const dimension = dimensions.find(d => String(d) === query.get('dimension')) ?? dimensions[0];
  const dimensionalGroups = suiteGroups.filter(g => g.dimension === dimension);
  const populations = numbers(dimensionalGroups.map(g => g.pop_size));
  const population = populations.find(p => String(p) === query.get('population')) ?? populations[0];
  const groups = dimensionalGroups.filter(g => g.pop_size === population)
    .sort((a, b) => a.function_number - b.function_number || (a.instance ?? 0) - (b.instance ?? 0));
  return { suites, suite, dimensions, dimension, populations, population, groups };
}
export type Configuration = ReturnType<typeof normalizeConfig>;

export function subset(allowed: string[], query: URLSearchParams, name: string, initial = allowed) {
  if (!query.has(name)) return initial;
  const valid = new Set(allowed);
  return unique(query.getAll(name).filter(id => valid.has(id)));
}
export function cohort(models: Model[], pop?: number, category?: string | null) {
  return unique(models.filter(m => (!pop || m.pop_size === pop) &&
    (!category || algorithmCategory(m.algorithm_id) === category || algorithmFamily(m.algorithm_id) === category))
    .map(m => m.algorithm_id)).sort((a, b) => algorithmName(a).localeCompare(algorithmName(b)) || a.localeCompare(b));
}

export function releaseCoverage(index: ReleaseIndex, manifest?: Manifest) {
  const { groups, coverage } = index;
  const successful = coverage.status_counts.ok ?? 0;
  const incomplete = coverage.status_counts.incomplete_budget ?? 0;
  return {
    suites: unique(groups.map(g => g.suite)).length,
    functions: unique(groups.map(g => g.function_id)).length,
    dimensions: numbers(groups.map(g => g.dimension)),
    algorithms: manifest ? unique(manifest.algorithms).length : undefined,
    planned: coverage.expected_runs, observed: coverage.observed_runs,
    completed: successful, successful, incomplete,
    failed: coverage.observed_runs - successful - incomplete,
    pending: coverage.expected_runs - coverage.observed_runs,
    unsupported: groups.reduce((sum, group) => sum + group.unsupported_algorithm_configurations, 0),
    published: groups.filter(g => g.files.summary).reduce((sum, group) => sum + group.observed_runs, 0),
    groups: groups.length, reused: coverage.reused_runs,
  };
}

export const palette = ['#d0803f', '#dc6d9d', '#a28b2d', '#3cc4aa', '#b099ff', '#5ca6ed', '#667eea', '#6b9b48'];
export function algorithmColor(id: string) {
  let hash = 0;
  for (const char of id) hash = (Math.imul(31, hash) + char.charCodeAt(0)) >>> 0;
  const channel = palette.length;
  return palette[hash % channel];
}

export type QueryValues = Record<string, string | number | null | undefined | (string | number)[]>;
export function updateQuery(previous: URLSearchParams, changes: QueryValues) {
  const params = new URLSearchParams(previous);
  for (const [key, value] of Object.entries(changes)) {
    params.delete(key);
    if (Array.isArray(value)) {
      for (const part of value.length ? value : ['']) params.append(key, String(part));
    } else if (value !== undefined && value !== null && value !== '') {
      params.set(key, String(value));
    }
  }
  return params;
}
export function withQuery(path: string, values: QueryValues) {
  const params = updateQuery(new URLSearchParams(), values).toString();
  return path + (params ? '?' + params : '');
}
export function groupQuery(release: string, group: Group): QueryValues {
  return { release, suite: group.suite, dimension: group.dimension, population: group.pop_size, function: group.group_id };
}
