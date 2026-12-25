import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { averageRanks, rankAcrossFunctions, rankSelected, type Block } from '../src/lib/ranking';
import { indexSchema, summarySchema } from '../src/lib/schema';
import { chiSquareSurvival, friedman, omnibus, pairwiseCounts } from '../src/lib/statistics';

const dir = 'example-public-data/releases/pilot-002/';
const json = async (file: string) => JSON.parse(await readFile(dir + file, 'utf8'));
const index = indexSchema.parse(await json('index.json'));
const groups: Block[] = await Promise.all(index.groups.map(async group => ({
  group, summary: summarySchema.parse(await json(group.files.summary!)),
})));
const ids = groups[0].summary!.rows.map(row => row.algorithm_id);
const [a, b, c] = ids;

describe('custom ranking', () => {
  it('matches the complete published mean-fitness cohort and average ties', async () => {
    const published = Object.values((await json('leaderboards.json')).boards)[0] as { rows: { algorithm_id: string; rank: number; average_rank: number }[] };
    const custom = rankAcrossFunctions(groups, ids);
    expect(custom.rows.map(row => [row.algorithm_id, row.custom_rank, row.average_rank]))
      .toEqual(published.rows.map(row => [row.algorithm_id, row.rank, row.average_rank]));
    expect(custom.rows.map(row => row.average_rank)).toEqual([1.5, 1.5, 3]);
    expect(averageRanks([1, 2, 2, -1])).toEqual([2, 3.5, 3.5, 1]);
  });
  it('recomputes ranks for a subset instead of reusing published mean ranks', () => {
    expect(rankAcrossFunctions(groups, [c, a]).rows.map(row => row.average_rank)).toEqual([1, 2]);
    expect(rankSelected(groups[0], [b, c]).rows.map(row => row.custom_rank)).toEqual([1, 2]);
  });
  it('rejects unsupported, failed, and incomplete trials', () => {
    const summary = groups[0].summary!;
    const altered: Block = { ...groups[0], summary: { ...summary, rows: [
      { ...summary.rows[0], constructor_status: 'unsupported' },
      { ...summary.rows[1], status_counts: { ok: 2, timeout: 1 }, successful_runs: 2 },
      { ...summary.rows[2], complete: false },
    ] } };
    expect(rankSelected(altered, ids).excluded.map(row => row.reason)).toEqual([
      'unsupported_population', 'incomplete_or_failed_runs', 'incomplete_or_failed_runs',
    ]);
  });
  it('drops whole common blocks when any member has a missing or unpublished observation', () => {
    const missing: Block = { ...groups[1], summary: { ...groups[1].summary!, rows: [] } };
    const result = rankAcrossFunctions([groups[0], missing], [a, b]);
    expect(result.used_groups).toEqual([groups[0].group.group_id]);
    expect(result.excluded[0].missing.map(row => row.reason)).toEqual(['not_in_summary', 'not_in_summary']);
    expect(rankAcrossFunctions([{ group: groups[1].group }], [a]).excluded[0].missing[0].reason).toBe('not_published');
    expect(rankAcrossFunctions(groups, [a], 'ert').rows).toEqual([]);
  });
  it('handles empty and single-algorithm selections', () => {
    expect(rankAcrossFunctions(groups, []).rows).toEqual([]);
    expect(rankAcrossFunctions([], [a]).used_groups).toEqual([]);
    expect(rankAcrossFunctions(groups, [a]).rows[0]).toMatchObject({ average_rank: 1, n_cases: 2 });
  });
  it('ranks success rates in the correct direction and keeps numeric zero', () => {
    const s = groups[0].summary!;
    const changed = { ...s, rows: s.rows.map((row, i) => ({
      ...row, targets: [{ ...row.targets[0], target: 1, success_rate: i / 2 }],
    })) };
    expect(rankSelected({ ...groups[0], summary: changed }, ids, 'success', 1).rows.map(row => row.score)).toEqual([1, .5, 0]);
  });
  it('rejects mixed population configurations and duplicate blocks', () => {
    expect(() => rankAcrossFunctions([groups[0], { ...groups[1], group: { ...groups[1].group, pop_size: 60 } }], ids)).toThrow('one release');
    expect(() => rankAcrossFunctions([groups[0], groups[0]], ids)).toThrow('twice');
  });
});

describe('statistics against SciPy 1.16.3', () => {
  it('matches Friedman midrank tie correction and Iman–Davenport F survival', () => {
    const scores = Array.from({ length: 13 }, (_, b) =>
      Array.from({ length: 7 }, (_, a) => Math.floor(((b * 13 + a * 7) % (17 + a)) / 2) + a / 3));
    const fit = friedman(scores.map(values => averageRanks(values)))!;
    expect(fit.statistic).toBeCloseTo(20.833795013850445, 11);
    expect(fit.kendallW).toBeCloseTo(0.2670999360750057, 11);
    const result = omnibus(fit);
    expect(result.friedmanP).toBeCloseTo(0.001965098198930686, 12);
    expect(result.f).toBeCloseTo(4.373310074138692, 11);
    expect(result.imanDavenportP).toBeCloseTo(0.0008053948137362911, 12);
    expect(chiSquareSurvival(100, 6) / 2.509303552201055e-19).toBeCloseTo(1, 11);
  });
  it('handles all ties and computes descriptive win/tie/loss counts', () => {
    expect(friedman([[1.5, 1.5], [1.5, 1.5]])).toBeUndefined();
    const ranking = rankAcrossFunctions(groups, [a, b]);
    expect(pairwiseCounts([a, b], ranking.used)[0]).toMatchObject({ wins: 1, losses: 1, ties: 0, net_win_rate: 0 });
  });
});
