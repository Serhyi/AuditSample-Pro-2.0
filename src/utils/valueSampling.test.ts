import { describe, it, expect } from 'vitest';
import { runSampling } from './samplingEngine';
import { getCalculationDetails } from '../components/resultsUtils';
import { SamplingConfig, TransactionItem } from '../types';

const item = (id: string, amount: number, date = '2025-03-10'): TransactionItem =>
  ({ id, amount, date, originalRow: [] });

const baseConfig = (over: Partial<SamplingConfig>): SamplingConfig => ({
  method: 'MUS',
  anomalyMethod: 'None',
  confidenceLevel: 95,
  tolerableMisstatement: 1000000,
  expectedMisstatement: 0,
  clearlyTrivialThreshold: 0,
  riskFactor: 'Moderate',
  seed: 42,
  ...over
} as SamplingConfig);

/** The population from the auditor's test file: one credit among the debits. */
const population = (): TransactionItem[] => {
  // 3 key items (>= PM) worth 3 945 000, one credit of -15 000, three amounts
  // below the 20 000 threshold, and regular items making the net 10 000 000.
  const items = [
    item('k1', 1500000), item('k2', 1445000), item('k3', 1000000),
    item('neg', -15000), item('t1', 10000), item('t2', 12000), item('t3', 13000)
  ];
  const rest = 100 - items.length - 1;
  const each = 60000;
  for (let i = 0; i < rest; i++) items.push(item(`r${i}`, each));
  const sum = items.reduce((a, i) => a + i.amount, 0);
  items.push(item('last', 10000000 - sum));
  return items;
};

describe('credit entries', () => {
  it('leave the value basis and are examined in full', () => {
    const pop = population();
    const r = runSampling(pop, baseConfig({}));

    // The modulus of a credit used to be added to the population: a file
    // netting to 10 000 000 with a -15 000 credit read as 10 030 000.
    expect(r.populationValue).toBe(10015000);
    expect(r.populationSize).toBe(99);
    expect(r.populationValue + r.negativeValue!).toBe(10000000);
    expect(r.negativeCount).toBe(1);
    expect(r.negativeValue).toBe(-15000);

    const credit = r.keyItems.find(i => i.id === 'neg');
    expect(credit?.selectionReason).toBe('Negative (credit)');
    expect(r.samplingItems.some(i => i.amount < 0)).toBe(false);
  });

  it('stay in the population for RiskAssessment, which is not value-based', () => {
    const r = runSampling(population(), baseConfig({ method: 'RiskAssessment', riskClosingDays: 31 }));
    expect(r.negativeCount).toBe(0);
    expect(r.populationSize).toBe(100);
    expect(r.samplingItems.some(i => i.amount < 0)).toBe(true);
  });
});

describe('clearly trivial amounts', () => {
  it('are deducted on the same basis they were added on', () => {
    const pop = [item('a', 5000000), item('b', 4000000), item('t1', 10000), item('t2', 12000)];
    const r = runSampling(pop, baseConfig({ clearlyTrivialThreshold: 20000, tolerableMisstatement: 9999999 }));
    expect(r.trivialCount).toBe(2);
    expect(r.trivialValue).toBe(22000);
    // populationValue - keyItems - trivialValue must be the value actually sampled
    expect(r.populationValue - r.trivialValue).toBe(9000000);
  });
});

describe('MUS calculation card', () => {
  it('prints the residual value it used and the sample it drew', () => {
    const pop = population();
    const config = baseConfig({ clearlyTrivialThreshold: 20000 });
    const r = runSampling(pop, config);
    const { subst } = getCalculationDetails(config, r, 'ua');

    // The breakdown must name every deduction, not just the net figure.
    expect(subst).toContain('(ключові)');
    expect(subst).toContain('(ВНС)');
    expect(subst).toContain('Інтервал відбору');
    // and the interval printed must be the residual value over the real n
    const bv = r.populationValue - r.keyItems.filter(i => i.amount >= 0).reduce((a, i) => a + i.amount, 0) - r.trivialValue;
    expect(r.samplingInterval).toBeCloseTo(bv / r.samplingItems.length, 6);
  });

  it('reports the actual sample size when the population runs out', () => {
    // Few, very large items: the cumulative pass cannot place every planned hit.
    const pop = [item('a', 900000), item('b', 900000), item('c', 900000)];
    const config = baseConfig({ tolerableMisstatement: 1000000 });
    const r = runSampling(pop, config);
    const { subst } = getCalculationDetails(config, r, 'ua');
    expect(r.samplingItems.length).toBeLessThan(Math.ceil((r.populationValue * 3) / 100000));
    expect(subst).toContain('Фактично відібрано');
  });
});

describe('deterministic methods behave as described', () => {
  const pop = Array.from({ length: 200 }, (_, i) => item(`i${i}`, (i + 1) * 1000));

  it('Pareto takes the largest items until the coverage is reached', () => {
    const r = runSampling(pop, baseConfig({ method: 'Pareto', paretoCoverage: 80 }));
    const amounts = r.samplingItems.map(i => i.amount);
    expect(amounts[0]).toBe(200000);
    expect([...amounts].sort((a, b) => b - a)).toEqual(amounts);
    expect(r.samplingItems[0].selectionReason).toBe('Pareto (Top)');
    const covered = amounts.reduce((a, b) => a + b, 0);
    expect(covered).toBeGreaterThanOrEqual(r.populationValue * 0.8);
    // and not wildly more: the loop stops at the first item past the target
    expect(covered - amounts[amounts.length - 1]).toBeLessThan(r.populationValue * 0.8);
  });

  it('Percentile takes both tails and counts them off the population', () => {
    const r = runSampling(pop, baseConfig({ method: 'Percentile', percentileCount: 5 }));
    const amounts = r.samplingItems.map(i => i.amount);
    expect(amounts).toContain(200000);
    expect(amounts).toContain(1000);
    expect(r.samplingItems.length).toBe(20); // 5% of 200, from each tail
    expect(r.samplingItems[0].selectionReason).toBe('Percentile Tail');
  });

  it('Grubbs returns the values its test rejects, and nothing when there are none', () => {
    // An evenly spread population holds no outlier: the empty sample is the
    // test's answer, and the card still reports the statistic it computed.
    const clean = runSampling(pop, baseConfig({ method: 'Grubbs' }));
    expect(clean.samplingItems).toHaveLength(0);
    expect(clean.grubbsStats!.firstG).toBeLessThanOrEqual(clean.grubbsStats!.criticalValue);
    expect(clean.grubbsStats!.testedCount).toBe(200);

    const spiked = runSampling([...pop, item('spike', 5000000)], baseConfig({ method: 'Grubbs' }));
    expect(spiked.samplingItems.map(i => i.id)).toEqual(['spike']);
    expect(spiked.samplingItems[0].selectionReason).toMatch(/^Grubbs Outlier \(G=/);
    expect(spiked.samplingItems[0].anomalyScore).toBeGreaterThan(spiked.grubbsStats!.criticalValue);
  });

  it('Grubbs honours the significance level', () => {
    // A value that clears the bar at 5% but not at a far stricter alpha.
    const borderline = [...Array(30).fill(0).map((_, i) => item(`n${i}`, 1000 + i)), item('odd', 1120)];
    const at05 = runSampling(borderline, baseConfig({ method: 'Grubbs', grubbsAlpha: 0.05 }));
    const at0001 = runSampling(borderline, baseConfig({ method: 'Grubbs', grubbsAlpha: 0.0001 }));
    expect(at05.samplingItems.length).toBeGreaterThanOrEqual(at0001.samplingItems.length);
    expect(at05.grubbsStats!.criticalValue).toBeLessThan(at0001.grubbsStats!.criticalValue);
  });

  it('Benford tests the population and samples the over-represented digits', () => {
    // Amounts starting with 7 are poured in until the digit is significant.
    const skewed = [...pop, ...Array.from({ length: 300 }, (_, i) => item(`s${i}`, 7000 + i))];
    const cfg = baseConfig({ method: 'Benford', benfordSampleSize: 30 });
    const r = runSampling(skewed, cfg);

    const seven = r.benfordStats!.digits[6];
    expect(seven.isAnomaly).toBe(true);
    expect(seven.direction).toBe('over');
    expect(r.benfordStats!.isChiSqSignificant).toBe(true);
    expect(r.samplingItems).toHaveLength(30);
    for (const i of r.samplingItems) {
      expect(String(i.amount)[0]).toBe('7');
      expect(i.selectionReason).toBe('Benford (digit 7)');
    }

    // reproducible for the same seed, different for another
    expect(runSampling(skewed, cfg).samplingItems.map(i => i.id))
      .toEqual(r.samplingItems.map(i => i.id));
    expect(runSampling(skewed, baseConfig({ method: 'Benford', benfordSampleSize: 30, seed: 7 })).samplingItems.map(i => i.id))
      .not.toEqual(r.samplingItems.map(i => i.id));
  });

  it('Benford falls back to a random draw when no digit is anomalous', () => {
    // A population built to the law itself: nothing should be flagged.
    const conforming: TransactionItem[] = [];
    const counts = [301, 176, 125, 97, 79, 67, 58, 51, 46];
    counts.forEach((n, idx) => {
      for (let k = 0; k < n; k++) conforming.push(item(`d${idx}-${k}`, (idx + 1) * 1000 + k));
    });
    const r = runSampling(conforming, baseConfig({ method: 'Benford', benfordSampleSize: 20 }));
    expect(r.benfordStats!.digits.some(d => d.isAnomaly)).toBe(false);
    expect(r.samplingItems).toHaveLength(20);
    expect(r.samplingItems[0].selectionReason).toBe('Benford Review (no anomalous digits)');
  });

  it('gives each method its own sample', () => {
    const ids = (m: string) =>
      runSampling(pop, baseConfig({ method: m as SamplingConfig['method'] })).samplingItems.map(i => i.id).sort().join();
    const sets = ['Pareto', 'Percentile', 'Benford', 'Grubbs'].map(ids);
    expect(new Set(sets).size).toBe(4);
  });

  it('counts the digits of the whole pool, not of the sample', () => {
    const r = runSampling(pop, baseConfig({ method: 'Benford', benfordSampleSize: 10 }));
    const tested = r.benfordStats!.digits.reduce((a, d) => a + d.count, 0);
    expect(tested).toBe(200);
    expect(r.samplingItems.length).toBe(10);
  });
});
