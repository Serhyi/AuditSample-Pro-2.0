import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as os from 'os';
import * as fs from 'fs';
import * as path from 'path';
import { DatabaseService } from './DatabaseService';
import { SamplingService } from './SamplingService';
import { runSampling } from '../../utils/samplingEngine';
import { leadingDigit } from '../../statistics/benford';
import { SamplingConfig, TransactionItem } from '../../types';

// The two engines are separate implementations of the same methods: the web
// build runs samplingEngine.ts, the packaged app runs SQL. A divergence is
// invisible until an auditor compares two working papers, so it is asserted.

let dir: string;
let db: DatabaseService;
let service: SamplingService;

const population: TransactionItem[] = [];
for (let i = 1; i <= 120; i++) {
  population.push({ id: `i${i}`, amount: i * 1000, date: '2025-03-10', originalRow: [] });
}
// One value far outside the rest, so the Grubbs comparison is not an
// agreement about an empty sample.
population.push({ id: 'spike', amount: 900000, date: '2025-03-10', originalRow: [] });
population.push({ id: 'neg1', amount: -40000, date: '2025-03-10', originalRow: [] });
population.push({ id: 'neg2', amount: -7000, date: '2025-03-10', originalRow: [] });

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parity-'));
  db = new DatabaseService();
  await db.initialize('parity', dir);
  await db.execute(`CREATE TABLE population (id TEXT, date TEXT, amount REAL, bookValue REAL, difference REAL, originalRow TEXT)`);
  for (const item of population) {
    await db.execute(`INSERT INTO population VALUES (?, ?, ?, ?, ?, ?)`,
      [String(item.id), item.date, item.amount, item.amount, item.amount, '[]']);
  }
  service = new SamplingService(db);
}, 60000);

afterAll(async () => {
  await db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const cfg = (over: Partial<SamplingConfig>): SamplingConfig => ({
  method: 'MUS', anomalyMethod: 'None', confidenceLevel: 95,
  tolerableMisstatement: 100000, expectedMisstatement: 0,
  clearlyTrivialThreshold: 5000, riskFactor: 'Moderate', seed: 2025, ...over
} as SamplingConfig);

const ids = (items: any[]) => items.map(i => String(i.id)).sort();

describe('web and packaged engines agree', () => {
  // Benford is a random draw: both engines draw from the same pool with the
  // same seed, but through different shuffles, so only the basis is compared.
  for (const method of ['MUS', 'Pareto', 'Percentile', 'Grubbs', 'Systematic'] as const) {
    it(`${method}: same population basis and same sample`, async () => {
      const config = cfg({ method, paretoCoverage: 80, percentileCount: 5, systematicStep: 7 });
      const web = runSampling(population, config);
      const exe = await service.runSampling(config);

      expect(exe.populationValue).toBeCloseTo(web.populationValue, 6);
      expect(exe.populationSize).toBe(web.populationSize);
      expect(exe.negativeCount).toBe(web.negativeCount);
      expect(exe.negativeValue).toBeCloseTo(web.negativeValue!, 6);
      expect(exe.trivialCount).toBe(web.trivialCount);
      expect(exe.trivialValue).toBeCloseTo(web.trivialValue, 6);
      expect(ids(exe.samplingItems)).toEqual(ids(web.samplingItems));
      expect(ids(exe.keyItems)).toEqual(ids(web.keyItems));
    }, 60000);
  }

  it('Benford: same digit statistics and the same flagged digits', async () => {
    const config = cfg({ method: 'Benford', benfordSampleSize: 20 });
    const web = runSampling(population, config);
    const exe = await service.runSampling(config);

    // The two draw through different shuffles, so the ids may differ; the
    // test itself, and the digits it flags, must not.
    expect(exe.benfordStats.digits.map((d: any) => d.count))
      .toEqual(web.benfordStats!.digits.map(d => d.count));
    expect(exe.benfordStats.chiSquare).toBeCloseTo(web.benfordStats!.chiSquare, 9);
    expect(exe.benfordStats.mad).toBeCloseTo(web.benfordStats!.mad, 12);

    const flagged = web.benfordStats!.digits.filter(d => d.isAnomaly && d.direction === 'over').map(d => d.digit);
    for (const items of [web.samplingItems, exe.samplingItems]) {
      expect(items.length).toBeGreaterThan(0);
      if (flagged.length > 0) {
        for (const i of items) expect(flagged).toContain(leadingDigit(i.amount));
      }
    }
  }, 60000);

  it('Grubbs: same outliers, same statistic', async () => {
    const config = cfg({ method: 'Grubbs', grubbsAlpha: 0.05 });
    const web = runSampling(population, config);
    const exe = await service.runSampling(config);

    expect(web.samplingItems.length).toBeGreaterThan(0);
    expect(web.samplingItems.map(i => String(i.id))).toContain('spike');
    expect(ids(exe.samplingItems)).toEqual(ids(web.samplingItems));
    expect(exe.grubbsStats.firstG).toBeCloseTo(web.grubbsStats!.firstG, 9);
    expect(exe.grubbsStats.criticalValue).toBeCloseTo(web.grubbsStats!.criticalValue, 9);
    expect(exe.grubbsStats.testedCount).toBe(web.grubbsStats!.testedCount);
  }, 60000);

  it('Attribute: whole population, same size, trivial cut-off ignored', async () => {
    // A cut-off left over from another method is hidden for Attribute and
    // must not narrow a test of controls.
    const config = cfg({ method: 'Attribute', confidenceLevel: 95, tolerableDeviationRate: 5,
      expectedDeviationRate: 0, clearlyTrivialThreshold: 50000 });
    const web = runSampling(population, config);
    const exe = await service.runSampling(config);

    for (const r of [web, exe]) {
      expect(r.trivialCount).toBe(0);
      expect(r.populationSize).toBe(121);    // every non-negative entry
      expect(r.samplingItems.length).toBe(59); // AICPA: ROR 5%, TDR 5%, EDR 0%
      // Nothing tested yet: no deviations, no evidence for reliance.
      expect(r.projectedMisstatement).toBe(0);
      expect(r.upperMisstatementBound).toBe(100);
    }
  }, 60000);

  it('repeats the same MUS sample for the same seed', async () => {
    const config = cfg({ method: 'MUS' });
    const a = await service.runSampling(config);
    const b = await service.runSampling(config);
    expect(ids(a.samplingItems)).toEqual(ids(b.samplingItems));
    const c = await service.runSampling(cfg({ method: 'MUS', seed: 7 }));
    expect(ids(c.samplingItems)).not.toEqual(ids(a.samplingItems));
  }, 60000);

  it('keeps credits out of every value-based sample', async () => {
    const exe = await service.runSampling(cfg({ method: 'MUS' }));
    expect(exe.samplingItems.every((i: any) => i.amount >= 0)).toBe(true);
    expect(ids(exe.keyItems)).toContain('neg1');
  }, 60000);
});
