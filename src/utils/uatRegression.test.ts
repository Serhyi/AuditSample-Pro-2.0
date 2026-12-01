import { describe, it, expect } from 'vitest';
import { runSampling, formatMoney } from './samplingEngine';
import { getCalculationDetails } from '../components/resultsUtils';
import { SamplingConfig, TransactionItem } from '../types';

// The two defects raised by acceptance testing on
// Test_Population_AuditSample_v4.xlsx: 100 rows, 99 debits worth 10 015 000
// and one credit, DOC-006, of -15 000.

const population = (): TransactionItem[] => {
  const items: TransactionItem[] = [];
  const push = (n: number, amount: number) =>
    items.push({ id: `DOC-${String(n).padStart(3, '0')}`, amount, date: '2025-03-10', originalRow: [] });
  for (let i = 1; i <= 99; i++) {
    if (i <= 4) push(i, 5000);                  // below the 10 000 threshold
    else if (i === 6) push(i, -15000);          // the credit
    else if (i >= 90 && i <= 94) push(i, 789000); // key items at PM = 400 000
    else push(i, 67000);
  }
  // the hundredth row balances the debits to exactly 10 015 000
  const debits = items.filter(i => i.amount > 0).reduce((a, i) => a + i.amount, 0);
  push(100, 10015000 - debits);
  return items;
};

const config = (over: Partial<SamplingConfig>): SamplingConfig => ({
  method: 'MUS', anomalyMethod: 'None', confidenceLevel: 95,
  tolerableMisstatement: 400000, expectedMisstatement: 0,
  clearlyTrivialThreshold: 10000, riskFactor: 'Moderate', seed: 12345, ...over
} as SamplingConfig);

describe('BUG-01: systematic sampling returned a single item', () => {
  it('covers the pool from a start inside the first interval', () => {
    const cfg = config({ method: 'Systematic', systematicStep: 10 });
    const r = runSampling(population(), cfg);

    // start = (12345 mod 10) + 1 = 6, not (12345 mod N) + 1 = 91, which left
    // only one position before the pool ended.
    expect(r.samplingItems[0].selectionReason).toBe('Systematic (i=6)');
    expect(r.samplingItems.length).toBeGreaterThan(1);

    const pool = r.populationSize - r.trivialCount - (r.keyItems.length - (r.negativeCount || 0));
    expect(r.samplingItems.length).toBe(Math.ceil((pool - 5) / 10));

    // every selected position is a step apart, and the first is within one step
    const positions = r.samplingItems.map(i => Number(i.selectionReason!.match(/i=(\d+)/)![1]));
    expect(positions[0]).toBeLessThanOrEqual(10);
    for (let i = 1; i < positions.length; i++) {
      expect(positions[i] - positions[i - 1]).toBe(10);
    }
  });

  it('reaches every part of the population as the seed changes', () => {
    // No seed may leave the front of the population unreachable.
    const firsts = [1, 7, 12345, 99999].map(seed => {
      const r = runSampling(population(), config({ method: 'Systematic', systematicStep: 10, seed }));
      return Number(r.samplingItems[0].selectionReason!.match(/i=(\d+)/)![1]);
    });
    expect(Math.max(...firsts)).toBeLessThanOrEqual(10);
    expect(new Set(firsts).size).toBeGreaterThan(1);
  });

  it('keeps the sample size stable across seeds', () => {
    const sizes = [1, 7, 12345, 99999].map(seed =>
      runSampling(population(), config({ method: 'Systematic', systematicStep: 10, seed })).samplingItems.length);
    expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
  });
});

describe('BUG-02: the credit was added to the key-items total', () => {
  it('leaves the credit out of the key-items value and of the residual value', () => {
    const cfg = config({ method: 'MUS' });
    const r = runSampling(population(), cfg);

    expect(r.populationValue).toBe(10015000);
    expect(r.negativeCount).toBe(1);
    expect(r.negativeValue).toBe(-15000);

    const keyValue = r.keyItems.filter(i => i.amount >= 0).reduce((a, i) => a + i.amount, 0);
    expect(keyValue).toBe(3945000); // not 3 960 000

    const { subst, vars } = getCalculationDetails(cfg, r, 'ua');
    // Separators follow the operating system's locale, so the expected text
    // is built with the same formatter the card uses.
    expect(subst).toContain(`${formatMoney(3945000)} (ключові)`);
    expect(subst).not.toContain(formatMoney(3960000));
    expect(subst).toContain(`Від’ємні виключено до розрахунку: 1 ел. на ${formatMoney(-15000)}`);
    expect(vars['Від’ємні виключено:']).toBe(`1 ел. на ${formatMoney(-15000)}`);

    // BV and n are exactly the figures acceptance testing expected
    expect(r.populationValue - keyValue - r.trivialValue).toBe(6050000);
    expect(subst).toContain('n = 46');
  });

  it('counts the credit once, in its own line', () => {
    const r = runSampling(population(), config({ method: 'MUS' }));
    // it is in the 100%-examined list, so the auditor sees it
    expect(r.keyItems.map(i => i.id)).toContain('DOC-006');
    // but the population basis never contained it
    expect(r.populationValue + (r.negativeValue || 0)).toBe(10000000);
  });
});
