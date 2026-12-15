import { describe, it, expect } from 'vitest';
import { poissonUpperFactor, evaluateAttribute, rorToConfidence } from './attribute';

describe('poissonUpperFactor', () => {
    // AICPA Audit Sampling guide, Poisson factors for upper limits.
    it.each([
        [0, 90, 2.303], [1, 90, 3.890], [2, 90, 5.322],
        [0, 95, 2.996], [1, 95, 4.744], [2, 95, 6.296], [3, 95, 7.754],
        [0, 99, 4.605], [1, 99, 6.638],
    ])('k=%i at %i%% is %f', (k, cl, expected) => {
        expect(poissonUpperFactor(k, cl)).toBeCloseTo(expected, 2);
    });

    it('is above the old k + RF0 approximation once a deviation is found', () => {
        expect(poissonUpperFactor(1, 95)).toBeGreaterThan(1 + 3.0);
        expect(poissonUpperFactor(2, 90)).toBeGreaterThan(2 + 2.31);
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
        expect(e.upper).toBeCloseTo(4.744 / 20 * 100, 1);
        expect(e.complete).toBe(false);
    });

    it('supports reliance at n = 60, 95%, no deviations, TDR 5%', () => {
        const e = evaluateAttribute(passed(60), 95);
        expect(e.complete).toBe(true);
        expect(e.upper).toBeLessThanOrEqual(5);
    });

    it('rejects reliance at the same n once one deviation is found', () => {
        const e = evaluateAttribute([...passed(59), deviation], 95);
        // The old (k + RF0) / n gave 6.67%; the Poisson limit is 7.91%.
        expect(e.upper).toBeCloseTo(4.744 / 60 * 100, 1);
        expect(e.upper).toBeGreaterThan(7);
    });

    it('caps the limit at 100%', () => {
        expect(evaluateAttribute(passed(1), 99).upper).toBe(100);
    });
});
