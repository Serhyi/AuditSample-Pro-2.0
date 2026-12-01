import { studentTInv } from './distributions';

// Grubbs' test for outliers, two-sided, applied iteratively.
//
// The test only ever removes the value furthest from the mean, which is either
// the current minimum or the current maximum. So the whole iteration can run
// from the population's count, sum and sum of squares plus the two tails -
// there is no need to hold millions of rows in memory. Both engines build the
// same input and call this function, so they cannot disagree.

/** Safety stop for the iterative test, and the tail size the engines supply. */
export const GRUBBS_MAX_OUTLIERS = 20;

export type GrubbsCandidate = { key: string | number; value: number };

export type GrubbsInput = {
  /** Number of items in the population under test. */
  n: number;
  sum: number;
  sumSq: number;
  /** The smallest values, ascending. */
  lowTail: GrubbsCandidate[];
  /** The largest values, descending. */
  highTail: GrubbsCandidate[];
  /** Significance level, e.g. 0.05. */
  alpha: number;
  /** Safety stop; also the number of tail values each engine must supply. */
  maxOutliers?: number;
};

export type GrubbsOutlier = GrubbsCandidate & {
  /** The G statistic at the step that flagged this value. */
  g: number;
  gCrit: number;
  /** Population size at that step. */
  n: number;
  mean: number;
  sd: number;
};

export type GrubbsResult = {
  outliers: GrubbsOutlier[];
  /** Statistics of the first step, i.e. of the untouched population. */
  initial: { n: number; mean: number; sd: number; g: number; gCrit: number } | null;
  /** True when the tails ran out before the test stopped finding outliers. */
  truncated: boolean;
};

/**
 * Two-sided critical value:
 *   G_crit = (n − 1)/√n × √( t² / (n − 2 + t²) ),  t = t_{α/(2n), n−2}
 */
export function grubbsCriticalValue(n: number, alpha: number): number {
  if (n < 3) return Infinity;
  const t = studentTInv(1 - alpha / (2 * n), n - 2);
  const t2 = t * t;
  return ((n - 1) / Math.sqrt(n)) * Math.sqrt(t2 / (n - 2 + t2));
}

export function findGrubbsOutliers(input: GrubbsInput): GrubbsResult {
  const maxOutliers = input.maxOutliers ?? 20;
  const low = input.lowTail.slice();
  const high = input.highTail.slice();
  let n = input.n;
  let sum = input.sum;
  let sumSq = input.sumSq;

  const outliers: GrubbsOutlier[] = [];
  let initial: GrubbsResult['initial'] = null;
  let truncated = false;

  while (outliers.length < maxOutliers) {
    if (n < 3) break;
    const mean = sum / n;
    // Sample standard deviation from the running sums. Clamped at zero:
    // cancellation can push the numerator a hair below it on flat data.
    const variance = Math.max((sumSq - n * mean * mean) / (n - 1), 0);
    const sd = Math.sqrt(variance);
    if (sd === 0) break;

    if (low.length === 0 || high.length === 0) { truncated = true; break; }
    const candidate = Math.abs(high[0].value - mean) >= Math.abs(low[0].value - mean) ? high[0] : low[0];
    const g = Math.abs(candidate.value - mean) / sd;
    const gCrit = grubbsCriticalValue(n, input.alpha);

    if (!initial) initial = { n, mean, sd, g, gCrit };
    if (!(g > gCrit)) break;

    outliers.push({ ...candidate, g, gCrit, n, mean, sd });
    if (candidate === high[0]) high.shift(); else low.shift();
    n -= 1;
    sum -= candidate.value;
    sumSq -= candidate.value * candidate.value;
  }

  if (outliers.length === maxOutliers) truncated = true;
  return { outliers, initial, truncated };
}

/** Builds the test input from an in-memory population. */
export function grubbsInputFromValues(
  items: GrubbsCandidate[],
  alpha: number,
  maxOutliers = 20
): GrubbsInput {
  const sorted = items.slice().sort((a, b) => a.value - b.value);
  // One more than the test can remove, so the loop never mistakes an empty
  // tail for a converged test.
  const take = maxOutliers + 1;
  return {
    n: items.length,
    sum: items.reduce((acc, i) => acc + i.value, 0),
    sumSq: items.reduce((acc, i) => acc + i.value * i.value, 0),
    lowTail: sorted.slice(0, take),
    highTail: sorted.slice(Math.max(0, sorted.length - take)).reverse(),
    alpha,
    maxOutliers
  };
}
