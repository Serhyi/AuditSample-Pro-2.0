import { describe, it, expect } from 'vitest';
import { studentTCdf, studentTInv, incompleteBeta } from './distributions';

describe('student t', () => {
  it('matches published critical values', () => {
    // Two-sided 5% critical values from standard t tables.
    expect(studentTInv(0.975, 1)).toBeCloseTo(12.706, 3);
    expect(studentTInv(0.975, 10)).toBeCloseTo(2.228, 3);
    expect(studentTInv(0.975, 30)).toBeCloseTo(2.042, 3);
    expect(studentTInv(0.995, 20)).toBeCloseTo(2.845, 3);
    // and approaches the normal quantile for large df
    expect(studentTInv(0.975, 100000)).toBeCloseTo(1.96, 3);
  });

  it('is symmetric and consistent with its inverse', () => {
    expect(studentTCdf(0, 7)).toBeCloseTo(0.5, 12);
    expect(studentTCdf(-2.1, 7)).toBeCloseTo(1 - studentTCdf(2.1, 7), 12);
    for (const df of [3, 12, 45]) {
      for (const p of [0.6, 0.9, 0.99, 0.9999]) {
        expect(studentTCdf(studentTInv(p, df), df)).toBeCloseTo(p, 8);
      }
    }
  });

  it('computes the incomplete beta at known points', () => {
    expect(incompleteBeta(0.5, 0.5, 0.5)).toBeCloseTo(0.5, 12);
    expect(incompleteBeta(2, 3, 0.5)).toBeCloseTo(0.6875, 12);
    expect(incompleteBeta(5, 1, 1)).toBe(1);
  });
});
