import { describe, it, expect } from 'vitest';
import { getStaticFormula, getCalculationDetails, METHOD_PREFIX_MAP } from './resultsUtils';
import { runSampling } from '../utils/samplingEngine';
import { ua } from '../locales/ua';
import { en } from '../locales/en';
import { SamplingConfig, TransactionItem } from '../types';

const pop: TransactionItem[] = Array.from({ length: 200 }, (_, i) =>
  ({ id: `i${i}`, amount: (i + 1) * 1000, date: '2025-03-10', originalRow: [] }));

const cfg = (over: Partial<SamplingConfig>): SamplingConfig => ({
  method: 'Systematic', anomalyMethod: 'None', confidenceLevel: 95,
  tolerableMisstatement: 1000000, expectedMisstatement: 0,
  clearlyTrivialThreshold: 0, riskFactor: 'Moderate', seed: 137, ...over
} as SamplingConfig);

describe('method descriptions follow the code', () => {
  it('has no trace of the removed cluster method', () => {
    expect(METHOD_PREFIX_MAP).not.toHaveProperty('Cluster');
    expect(ua.methodologyDetailed).not.toMatch(/КЛАСТЕРНА/);
    expect(en.methodologyDetailed).not.toMatch(/CLUSTER/);
  });

  it('starts the systematic pass inside the first interval', () => {
    // A start taken from the population size leaves every item before it
    // unreachable and makes the sample size depend on where it landed: with
    // seed 12345 and k 10 the sample was one item.
    const config = cfg({ systematicStep: 10 });
    const r = runSampling(pop, config);
    const { subst } = getCalculationDetails(config, r, 'ua');
    const start = (137 % 10) + 1;
    expect(start).toBeLessThanOrEqual(10);
    expect(subst).toContain(`= ${start}`);
    expect(r.samplingItems[0].selectionReason).toBe(`Systematic (i=${start})`);
    for (const text of [ua.methodologyDetailed, en.methodologyDetailed, ua.systematicEvaluationText]) {
      expect(text).not.toMatch(/seed mod N/);
    }
  });

  it('describes the attribute size on the binomial basis the code uses', () => {
    const config = cfg({ method: 'Attribute', confidenceLevel: 95, tolerableDeviationRate: 5, expectedDeviationRate: 1 });
    const r = runSampling(pop, config);
    expect(r.samplingItems.length).toBe(93);
    const { subst } = getCalculationDetails(config, r, 'ua');
    expect(subst).toContain('P(X ≤ ⌈1% × n⌉; n, 5%) ≤ 5%');
    expect(subst).toContain('k = 1');
    expect(getStaticFormula('Attribute')).toBe('n = min n: P(X ≤ ⌈EDR·n⌉; n, TDR) ≤ ROR');
    for (const text of [ua.methodologyDetailed, en.methodologyDetailed]) {
      expect(text).not.toContain('−ln(1 − C) / (TDR − EDR)');
      expect(text).not.toContain('+ RF) / n');
    }
  });

  it('states the MUS formula on the residual value, not the whole population', () => {
    expect(getStaticFormula('MUS')).toBe('n = (BV × RF) / (PM − EM × EF)');
    expect(ua.methodologyDetailed).toMatch(/BV — залишкова вартість сукупності/);
    expect(ua.methodologyDetailed).not.toMatch(/Інтервал вибірки = PM \/ RF/);
  });

  it('describes the risk method by what it selects', () => {
    expect(getStaticFormula('RiskAssessment', 'ua')).not.toMatch(/Benford|Grubbs/);
  });

  it('describes Benford and Grubbs as the tests they now run', () => {
    expect(getStaticFormula('Benford')).toBe('P(d) = log10(1 + 1/d), Z > 1.96');
    expect(getStaticFormula('Grubbs')).toBe('G = |x − x̄| / SD > G_crit(N, α)');
    for (const text of [ua.methodologyDetailed, en.methodologyDetailed]) {
      // the disclaimers from the version that only selected candidates
      expect(text).not.toMatch(/не виконується|is not performed/);
      expect(text).not.toMatch(/15 найбільших|15 largest/);
    }
    expect(ua.methodologyDetailed).toMatch(/G_крит = \(\(N−1\)\/√N\)/);
    expect(ua.methodologyDetailed).toMatch(/Нігріні/);
  });

  it('documents how credits and zero rows are handled', () => {
    for (const text of [ua.methodologyDetailed, en.methodologyDetailed]) {
      expect(text).toMatch(/КРЕДИТОВІ|CREDIT/);
      expect(text).toMatch(/НУЛЬОВІ|ZERO ROWS/);
    }
  });
});
