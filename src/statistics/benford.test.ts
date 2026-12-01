import { describe, it, expect } from 'vitest';
import { leadingDigit, benfordStats, anomalousDigits, BENFORD_EXPECTED } from './benford';

describe('leading digit', () => {
  it('reads the first significant digit', () => {
    expect(leadingDigit(1234.56)).toBe(1);
    expect(leadingDigit(-9876)).toBe(9);
    expect(leadingDigit(0.0305)).toBe(3);
    expect(leadingDigit(1000000)).toBe(1);
    expect(leadingDigit(0.0000004)).toBe(0); // below the six decimals kept
    expect(leadingDigit(700)).toBe(7);
  });

  it('has no digit for zero or nonsense', () => {
    expect(leadingDigit(0)).toBe(0);
    expect(leadingDigit(NaN)).toBe(0);
    expect(leadingDigit(Infinity)).toBe(0);
  });
});

describe('Benford statistics', () => {
  const conforming = (total: number) => BENFORD_EXPECTED.map(p => Math.round(p * total));

  it('calls a conforming population conforming', () => {
    const s = benfordStats(conforming(100000));
    expect(s.mad).toBeLessThan(0.006);
    expect(s.madInterpretation).toBe('Close');
    expect(s.isChiSqSignificant).toBe(false);
    expect(anomalousDigits(s)).toEqual([]);
  });

  it('flags an over-represented digit', () => {
    const counts = conforming(10000);
    counts[6] += 2000; // a flood of amounts starting with 7
    const s = benfordStats(counts);
    expect(anomalousDigits(s)).toContain(7);
    expect(s.digits[6].direction).toBe('over');
    expect(s.isChiSqSignificant).toBe(true);
  });

  it('reports an under-represented digit but does not sample it', () => {
    const counts = conforming(10000);
    counts[0] = Math.round(counts[0] * 0.5); // half the expected 1s
    const s = benfordStats(counts);
    expect(s.digits[0].isAnomaly).toBe(true);
    expect(s.digits[0].direction).toBe('under');
    expect(anomalousDigits(s)).not.toContain(1);
  });

  it('keeps the expected proportions of the law', () => {
    const s = benfordStats(conforming(1000));
    expect(s.digits[0].expectedProp).toBeCloseTo(0.30103, 5);
    expect(s.digits[8].expectedProp).toBeCloseTo(0.04576, 5);
    expect(s.digits.reduce((a, d) => a + d.expectedProp, 0)).toBeCloseTo(1, 12);
  });

  it('survives an empty population', () => {
    const s = benfordStats([0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(s.digits.every(d => d.zScore === 0)).toBe(true);
    expect(anomalousDigits(s)).toEqual([]);
  });
});
