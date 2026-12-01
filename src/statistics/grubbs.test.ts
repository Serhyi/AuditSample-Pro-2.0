import { describe, it, expect } from 'vitest';
import { grubbsCriticalValue, findGrubbsOutliers, grubbsInputFromValues } from './grubbs';

const run = (values: number[], alpha = 0.05, max = 20) =>
  findGrubbsOutliers(grubbsInputFromValues(values.map((v, i) => ({ key: i, value: v })), alpha, max));

describe('Grubbs critical values', () => {
  it('matches the published table', () => {
    // Two-sided table. The one-sided table is a different column: at N = 100
    // it reads 3.210, which is why the two must not be mixed up.
    expect(grubbsCriticalValue(3, 0.05)).toBeCloseTo(1.1543, 3);
    expect(grubbsCriticalValue(10, 0.05)).toBeCloseTo(2.290, 3);
    expect(grubbsCriticalValue(20, 0.05)).toBeCloseTo(2.708, 2);
    expect(grubbsCriticalValue(100, 0.05)).toBeCloseTo(3.383, 2);
    expect(grubbsCriticalValue(10, 0.01)).toBeCloseTo(2.482, 3);
  });

  it('is undefined below three observations', () => {
    expect(grubbsCriticalValue(2, 0.05)).toBe(Infinity);
  });
});

describe('iterative Grubbs test', () => {
  it('finds the textbook outlier', () => {
    // Classic example: the 245 in an otherwise tight sample.
    const values = [199.31, 199.53, 200.19, 200.82, 201.92, 201.95, 202.18, 245.57];
    const r = run(values);
    expect(r.outliers).toHaveLength(1);
    expect(r.outliers[0].value).toBe(245.57);
    expect(r.outliers[0].g).toBeCloseTo(2.4688, 3);
    expect(r.outliers[0].g).toBeGreaterThan(r.outliers[0].gCrit);
  });

  it('finds nothing in a clean sample', () => {
    const r = run([10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
    expect(r.outliers).toHaveLength(0);
    expect(r.initial!.g).toBeLessThan(r.initial!.gCrit);
  });

  it('removes outliers one at a time, from either tail', () => {
    const values = [-500, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 600];
    const r = run(values);
    const found = r.outliers.map(o => o.value);
    expect(found).toContain(600);
    expect(found).toContain(-500);
    // masking: the second is only detectable once the first is gone
    expect(r.outliers[0].n).toBe(12);
    expect(r.outliers[1].n).toBe(11);
  });

  it('reports truncation when it hits its own limit', () => {
    const values = [...Array(48).fill(10), 1000, 1100];
    const unlimited = run(values, 0.05, 20);
    expect(unlimited.outliers).toHaveLength(2);
    expect(unlimited.truncated).toBe(false);

    const limited = run(values, 0.05, 1);
    expect(limited.outliers).toHaveLength(1);
    expect(limited.truncated).toBe(true);
  });

  it('stops on a constant population instead of dividing by zero', () => {
    const r = run([5, 5, 5, 5, 5]);
    expect(r.outliers).toHaveLength(0);
    expect(Number.isFinite(r.initial?.g ?? 0)).toBe(true);
  });

  it('gives the same answer from tails as from the whole array', () => {
    const values = Array.from({ length: 500 }, (_, i) => (i * 37) % 101);
    values.push(5000, 4800);
    const full = run(values);
    // the same data, but only 4 values per tail supplied
    const narrow = findGrubbsOutliers(
      grubbsInputFromValues(values.map((v, i) => ({ key: i, value: v })), 0.05, 3)
    );
    expect(narrow.outliers.map(o => o.value)).toEqual(full.outliers.slice(0, 3).map(o => o.value));
  });
});
