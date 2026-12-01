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

  it('Grubbs takes the 15 largest by modulus', () => {
    const r = runSampling(pop, baseConfig({ method: 'Grubbs' }));
    expect(r.samplingItems.length).toBe(15);
    expect(Math.min(...r.samplingItems.map(i => i.amount))).toBe(186000);
    expect(r.samplingItems[0].selectionReason).toBe('Grubbs Outlier');
  });

  it('Benford draws the configured count, reproducibly', () => {
    const cfg = baseConfig({ method: 'Benford', benfordSampleSize: 30 });
    const a = runSampling(pop, cfg);
    const b = runSampling(pop, cfg);
    expect(a.samplingItems.length).toBe(30);
    expect(a.samplingItems.map(i => i.id)).toEqual(b.samplingItems.map(i => i.id));
    expect(a.samplingItems[0].selectionReason).toBe('Benford Review');
    // a different seed must give a different draw
    const c = runSampling(pop, baseConfig({ method: 'Benford', benfordSampleSize: 30, seed: 7 }));
    expect(c.samplingItems.map(i => i.id)).not.toEqual(a.samplingItems.map(i => i.id));
  });

  it('gives each method its own sample', () => {
    const ids = (m: string) =>
      runSampling(pop, baseConfig({ method: m as SamplingConfig['method'] })).samplingItems.map(i => i.id).sort().join();
    const sets = ['Pareto', 'Percentile', 'Benford', 'Grubbs'].map(ids);
    expect(new Set(sets).size).toBe(4);
  });
});
