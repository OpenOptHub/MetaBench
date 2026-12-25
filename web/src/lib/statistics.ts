import type { ScoredBlock } from './ranking';

export function pairwiseCounts(ids: string[], blocks: ScoredBlock[]) {
  return ids.flatMap((first, i) => ids.slice(i + 1).map((second, j) => {
    const secondIndex = i + j + 1;
    let wins = 0, ties = 0, losses = 0;
    for (const block of blocks) {
      const difference = block.ranks[i] - block.ranks[secondIndex];
      if (difference < 0) wins++;
      else if (difference === 0) ties++;
      else losses++;
    }
    return { first, second, wins, ties, losses, net_win_rate: blocks.length ? (wins - losses) / blocks.length : null };
  }));
}

export type RankInference = { statistic: number; kendallW: number; df: number; blocks: number; algorithms: number };
export function friedman(ranks: number[][]): RankInference | undefined {
  const n = ranks.length;
  const k = ranks[0]?.length ?? 0;
  if (n < 2 || k < 2 || ranks.some(row => row.length !== k)) return undefined;
  const rankSums = Array<number>(k).fill(0);
  let ties = 0;
  for (const row of ranks) {
    const counts = new Map<number, number>();
    row.forEach((rank, index) => {
      rankSums[index] += rank;
      counts.set(rank, (counts.get(rank) ?? 0) + 1);
    });
    ties += [...counts.values()].reduce((sum, size) => sum + size ** 3 - size, 0);
  }
  const correction = 1 - ties / (n * (k ** 3 - k));
  if (correction <= 0) return undefined;
  const centered = rankSums.reduce((sum, rank) => sum + (rank - n * (k + 1) / 2) ** 2, 0);
  const statistic = 12 * centered / (n * k * (k + 1) * correction);
  return { statistic, kendallW: Math.min(1, statistic / (n * (k - 1))), df: k - 1, blocks: n, algorithms: k };
}

// Lanczos approximation for the gamma factors in the survival functions.
function logGamma(x: number): number {
  const coefficients = [676.5203681218851, -1259.1392167224028, 771.3234287776531,
    -176.6150291621406, 12.507343278686905, -.13857109526572012, 9.984369578019572e-6, 1.5056327351493116e-7];
  const z = x - 1;
  const series = coefficients.reduce((sum, coefficient, index) => sum + coefficient / (z + index + 1), .9999999999998099);
  return .5 * Math.log(2 * Math.PI) + (z + .5) * Math.log(z + 7.5) - (z + 7.5) + Math.log(series);
}
const tiny = 1e-300;
const epsilon = 2e-14;
const guard = (value: number) => Math.abs(value) < tiny ? tiny : value;

export function chiSquareSurvival(value: number, degrees: number) {
  if (value <= 0) return 1;
  if (!Number.isFinite(value)) return 0;
  const a = degrees / 2;
  const x = value / 2;
  const factor = Math.exp(a * Math.log(x) - x - logGamma(a));
  if (x < a + 1) {
    let term = 1 / a, sum = term;
    for (let i = 1; i < 10_000; i++) {
      term *= x / (a + i);
      sum += term;
      if (Math.abs(term) < Math.abs(sum) * epsilon) break;
    }
    return Math.max(0, 1 - factor * sum);
  }
  let b = x + 1 - a, c = 1 / tiny, d = 1 / b, fraction = d;
  for (let i = 1; i < 10_000; i++) {
    const weight = i * (a - i);
    b += 2;
    d = 1 / guard(b + weight * d);
    c = guard(b + weight / c);
    const factor = d * c;
    fraction *= factor;
    if (Math.abs(factor - 1) < epsilon) break;
  }
  return factor * fraction;
}

function betaFraction(x: number, a: number, b: number) {
  let c = 1, d = 1 / guard(1 - (a + b) * x / (a + 1)), fraction = d;
  for (let i = 1; i < 10_000; i++) {
    const twice = 2 * i;
    const even = i * (b - i) * x / ((a + twice - 1) * (a + twice));
    d = 1 / guard(1 + even * d);
    c = guard(1 + even / c);
    fraction *= d * c;
    const odd = -(a + i) * (a + b + i) * x / ((a + twice) * (a + twice + 1));
    d = 1 / guard(1 + odd * d);
    c = guard(1 + odd / c);
    const factor = d * c;
    fraction *= factor;
    if (Math.abs(factor - 1) < epsilon) break;
  }
  return fraction;
}

function regularizedBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const factor = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log1p(-x));
  return x < (a + 1) / (a + b + 2)
    ? factor * betaFraction(x, a, b) / a
    : 1 - factor * betaFraction(1 - x, b, a) / b;
}

export function omnibus(result: RankInference) {
  const { statistic, blocks, df } = result;
  const maximum = blocks * df;
  const denominator = maximum - statistic;
  const f = denominator <= maximum * 1e-14 ? Infinity : (blocks - 1) * statistic / denominator;
  const df2 = df * (blocks - 1);
  return {
    friedmanP: chiSquareSurvival(statistic, df), f, df2,
    imanDavenportP: regularizedBeta(df2 / (df2 + df * f), df2 / 2, df / 2),
  };
}
