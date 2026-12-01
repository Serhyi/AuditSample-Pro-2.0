import { DigitStat, BenfordStats } from '../types';

// Benford's law on first significant digits: P(d) = log10(1 + 1/d).
//
// Both engines count digits their own way - a loop over an array in the
// browser, a GROUP BY in SQLite - but both feed the counts through this one
// function, so the statistics and the anomalous digits cannot diverge.

export const BENFORD_EXPECTED: number[] = Array.from({ length: 9 }, (_, i) => Math.log10(1 + 1 / (i + 1)));

/** Z above which a digit's deviation is treated as significant (α = 0.05). */
export const BENFORD_Z_THRESHOLD = 1.96;

/** Chi-square at 8 degrees of freedom, α = 0.05. */
export const BENFORD_CHI2_THRESHOLD = 15.507;

/**
 * The first significant digit of an amount, 0 when there is none.
 *
 * Fixed six-decimal text, with the point and every zero removed, starts at the
 * first significant digit: 0.0305 -> "0000305000" -> "35" -> 3. The SQLite
 * engine reproduces exactly this expression in SQL, so the two agree digit for
 * digit, including on fractions and on round millions.
 */
export function leadingDigit(amount: number): number {
  const a = Math.abs(amount);
  if (!Number.isFinite(a) || a === 0 || a >= 1e15) return 0;
  const stripped = a.toFixed(6).replace('.', '').replace(/0/g, '');
  if (!stripped) return 0;
  const d = Number(stripped[0]);
  return d >= 1 && d <= 9 ? d : 0;
}

/**
 * Z test per digit plus the overall chi-square and MAD.
 *
 * The Z statistic carries Fleiss' continuity correction (the 1/(2N) term),
 * which is standard for Benford work and stops large populations flagging
 * every digit.
 */
export function benfordStats(counts: number[]): BenfordStats {
  const total = counts.reduce((acc, c) => acc + c, 0);
  const digits: DigitStat[] = [];
  let chiSquare = 0;
  let madSum = 0;

  for (let d = 1; d <= 9; d++) {
    const count = counts[d - 1] || 0;
    const expectedProp = BENFORD_EXPECTED[d - 1];
    const actualProp = total > 0 ? count / total : 0;
    const diffProp = actualProp - expectedProp;

    let zScore = 0;
    if (total > 0) {
      const se = Math.sqrt((expectedProp * (1 - expectedProp)) / total);
      const correction = 1 / (2 * total);
      const absDiff = Math.abs(diffProp);
      zScore = se > 0 ? Math.max(absDiff - (absDiff > correction ? correction : 0), 0) / se : 0;
    }

    const expectedCount = total * expectedProp;
    if (expectedCount > 0) chiSquare += Math.pow(count - expectedCount, 2) / expectedCount;
    madSum += Math.abs(diffProp);

    digits.push({
      digit: d,
      count,
      actualProp,
      expectedProp,
      diffProp,
      zScore,
      isAnomaly: zScore > BENFORD_Z_THRESHOLD,
      direction: diffProp >= 0 ? 'over' : 'under'
    });
  }

  const mad = madSum / 9;
  // Nigrini's conformity bands for first-digit MAD.
  const madInterpretation: BenfordStats['madInterpretation'] =
    mad < 0.006 ? 'Close' : mad < 0.012 ? 'Acceptable' : mad < 0.015 ? 'Marginal' : 'Nonconformity';

  return {
    digits,
    mad,
    madInterpretation,
    chiSquare,
    isChiSqSignificant: chiSquare > BENFORD_CHI2_THRESHOLD
  };
}

/**
 * The digits to pull entries from: significantly over-represented ones, which
 * are where invented or split amounts collect. Under-represented digits say
 * something is missing, and no sample of the entries that are there can show
 * what is not - so they are reported but not sampled.
 */
export function anomalousDigits(stats: BenfordStats): number[] {
  return stats.digits.filter(d => d.isAnomaly && d.direction === 'over').map(d => d.digit);
}
