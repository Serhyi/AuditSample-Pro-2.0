import { describe, it, expect } from 'vitest';
import { doValidation } from './ImportWorker';

const indices = { id: 0, date: 1, amount: 2 };
const rows = (...data: any[][]) => doValidation(data, 0, indices);

describe('import filtering', () => {
  it('keeps a zero row out of the population but reports it', () => {
    const r = rows(
      ['a', '01.03.2025', '1000'],
      ['b', '01.03.2025', '0'],
      ['c', '01.03.2025', '2000']
    );
    expect(r.normalized.map(i => i.id)).toEqual(['a', 'c']);
    expect(r.zeroCount).toBe(1);
    expect(r.totalVal).toBe(3000);
  });

  it('keeps credits in the population: the engine decides what to do with them', () => {
    const r = rows(['a', '01.03.2025', '1000'], ['b', '01.03.2025', '-500']);
    expect(r.normalized.map(i => i.amount)).toEqual([1000, -500]);
    expect(r.negativeCount).toBe(1);
  });

  it('rejects a row whose amount is not a number', () => {
    const r = rows(['a', '01.03.2025', '1000'], ['total', '01.03.2025', 'разом']);
    expect(r.normalized).toHaveLength(1);
    expect(r.invalidAmountRows).toEqual([2]);
  });
});
