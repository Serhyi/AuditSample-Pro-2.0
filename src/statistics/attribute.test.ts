import { describe, it, expect } from 'vitest';
import { binomialCdf, binomialUpperLimit, attributeSampleSize, evaluateAttribute, rorToConfidence } from './attribute';

describe('binomialCdf', () => {
    it('matches direct summation', () => {
        // P(X ≤ 1; 93, 0.05) = 0.95^93 + 93 · 0.05 · 0.95^92
        const direct = Math.pow(0.95, 93) + 93 * 0.05 * Math.pow(0.95, 92);
        expect(binomialCdf(1, 93, 0.05)).toBeCloseTo(direct, 12);
        expect(binomialCdf(0, 59, 0.05)).toBeCloseTo(Math.pow(0.95, 59), 12);
        expect(binomialCdf(5, 5, 0.3)).toBe(1);
    });
});

describe('attributeSampleSize (AICPA binomial tables)', () => {
    // Sample size and, in parentheses in the tables, expected deviations.
    it.each([
        // ROR 5%
        [5, 0, 95, 59, 0], [5, 0.5, 95, 93, 1], [5, 1, 95, 93, 1], [5, 1.5, 95, 124, 2],
        [5, 2, 95, 181, 4], [5, 2.5, 95, 234, 6], [5, 3, 95, 361, 11],
        [6, 0, 95, 49, 0], [6, 1.5, 95, 103, 2], [6, 2, 95, 127, 3], [6, 2.5, 95, 150, 4],
        [10, 0, 95, 29, 0], [10, 2.5, 95, 61, 2],
        // ROR 10%
        [5, 0, 90, 45, 0], [5, 1, 90, 77, 1], [5, 1.5, 90, 105, 2], [5, 2, 90, 132, 3], [5, 2.5, 90, 158, 4],
        // ROR 1%
        [5, 0, 99, 90, 0],
    ])('TDR %f%%, EDR %f%%, C %i%% -> %i (%i)', (tdr, edr, cl, n, k) => {
        expect(attributeSampleSize(tdr, edr, cl)).toEqual({ n, expectedDeviations: k });
    });

    it('is the smallest n: the planned sample meets TDR, one fewer does not', () => {
        for (const [tdr, edr, cl] of [[5, 1, 95], [5, 2, 95], [10, 3, 90], [3, 0, 99], [7, 1.5, 95]]) {
            const { n, expectedDeviations: k } = attributeSampleSize(tdr, edr, cl);
            expect(binomialUpperLimit(k, n, cl) * 100).toBeLessThanOrEqual(tdr);
            const kPrev = Math.ceil(edr / 100 * (n - 1) - 1e-9);
            expect(binomialUpperLimit(kPrev, n - 1, cl) * 100).toBeGreaterThan(tdr);
        }
    });

    it('grows with the expected deviation rate', () => {
        const sizes = [0, 0.5, 1, 1.5, 2, 2.5, 3].map(e => attributeSampleSize(5, e, 95).n);
        for (let i = 1; i < sizes.length; i++) expect(sizes[i]).toBeGreaterThanOrEqual(sizes[i - 1]);
    });

    it('refuses an expected rate at or above the tolerable rate, and an oversized sample', () => {
        expect(() => attributeSampleSize(3, 3, 95)).toThrow('below tolerable');
        expect(() => attributeSampleSize(3, 4, 95)).toThrow('below tolerable');
        expect(() => attributeSampleSize(3, 2.5, 99)).toThrow('exceeds the limit');
    });
});

describe('binomialUpperLimit', () => {
    it('is the one-sided exact (Clopper-Pearson) limit', () => {
        // No deviations: 1 − α^(1/n).
        expect(binomialUpperLimit(0, 59, 95)).toBeCloseTo(1 - Math.pow(0.05, 1 / 59), 9);
        expect(binomialCdf(2, 124, binomialUpperLimit(2, 124, 95))).toBeCloseTo(0.05, 9);
        expect(binomialUpperLimit(3, 3, 95)).toBe(1);
    });
});

describe('rorToConfidence', () => {
    it('maps the ROR buttons to confidence', () => {
        expect(rorToConfidence('Low')).toBe(90);       // ROR 10%
        expect(rorToConfidence('Moderate')).toBe(95);  // ROR 5%
        expect(rorToConfidence('High')).toBe(99);      // ROR 1%
        expect(rorToConfidence(undefined)).toBe(95);
    });
});

describe('evaluateAttribute', () => {
    const untested = (n: number) => Array.from({ length: n }, () => ({ auditedValue: '' as const, difference: 100 }));
    const passed = (n: number) => Array.from({ length: n }, () => ({ auditedValue: 100, difference: 0 }));
    const deviation = { auditedValue: 90, difference: 10 };

    it('does not count untested items as deviations', () => {
        const e = evaluateAttribute(untested(60), 95);
        expect(e).toMatchObject({ planned: 60, tested: 0, deviations: 0, rate: 0, upper: 100, complete: false });
    });

    it('evaluates over tested items only', () => {
        const e = evaluateAttribute([...passed(19), deviation, ...untested(40)], 95);
        expect(e.tested).toBe(20);
        expect(e.deviations).toBe(1);
        expect(e.rate).toBeCloseTo(5, 9);
        expect(e.upper).toBeCloseTo(binomialUpperLimit(1, 20, 95) * 100, 9);
        expect(e.complete).toBe(false);
    });

    it('supports reliance at the planned n = 59, 95%, no deviations, TDR 5%', () => {
        const e = evaluateAttribute(passed(59), 95);
        expect(e.complete).toBe(true);
        expect(e.upper).toBeLessThanOrEqual(5);
    });

    it('rejects reliance at that n once one deviation is found', () => {
        const e = evaluateAttribute([...passed(58), deviation], 95);
        // The original (k + RF0) / n gave 6.78%; the exact limit is about 7.9%.
        expect(e.upper).toBeGreaterThan(7.5);
    });

    it('supports reliance when the deviations planned for are found', () => {
        // 93 planned for one deviation at TDR 5%, ROR 5%.
        expect(evaluateAttribute([...passed(92), deviation], 95).upper).toBeLessThanOrEqual(5);
    });

    it('reaches 100% only when every tested item deviates', () => {
        expect(evaluateAttribute(passed(1), 99).upper).toBeCloseTo(99, 6);
        expect(evaluateAttribute([deviation], 95).upper).toBe(100);
    });
});
