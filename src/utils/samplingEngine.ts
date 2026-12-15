import { TransactionItem, SamplingConfig, SamplingResult, SampledItem, BenfordStats } from '../types';
import { Mulberry32 } from '../statistics/prng';
import { formatIsoDate, formatNumber } from '../utils/locale';
import { getReliabilityFactor, getZScore, getExpansionFactor } from '../statistics/reliabilityFactor';
import { evaluateAttribute } from '../statistics/attribute';
import { leadingDigit, benfordStats, anomalousDigits } from '../statistics/benford';
import { findGrubbsOutliers, grubbsInputFromValues, GrubbsResult, GRUBBS_MAX_OUTLIERS } from '../statistics/grubbs';
import { allocateRiskSample, autoRandomCount, riskReasonLabel, riskCriteriaOptions, evaluateRiskFlags, anyFlag, emptyCounts, RiskFlags, RiskCounts } from './riskSelection';

export const methodsSupportingAnomalies = ['MUS', 'CVS', 'Random', 'FixedRandom'];

export function formatMoney(val: number): string {
    // Grouping and decimal separators follow the operating system, the same
    // source the date format comes from.
    return formatNumber(val);
}

export function formatDate(val: string): string {
    // Dates are stored as ISO and shown the way the operating system writes
    // them, which is also the format the Excel export uses.
    return formatIsoDate(val);
}

export function smartFormat(val: any): string {
    if (val === null || val === undefined) return '';
    if (typeof val === 'number') {
        // Integers are identifiers or codes as often as they are amounts, so
        // they stay bare; only fractional values get the money rendering.
        return Number.isInteger(val) ? val.toString() : formatNumber(val);
    }
    const str = String(val);
    // Cells normalized on import store dates as ISO; show them in the user's
    // format instead of leaking the storage representation into the table.
    if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return formatDate(str);
    return str;
}

/**
 * Misstatements the auditor has actually established: only items with an audit
 * value entered are counted. Unaudited items carry difference = bookValue as a
 * placeholder, so summing everything would report the whole sample as an error.
 */
export function getEnteredMisstatements(results: SamplingResult): { total: number; audited: number; items: number } {
    const all = [...(results.samplingItems || []), ...(results.keyItems || [])];
    const entered = all.filter(i => i.auditedValue !== '' && i.auditedValue !== null && i.auditedValue !== undefined);
    const total = entered.reduce((acc, i) => acc + (i.bookValue - Number(i.auditedValue)), 0);
    return { total, audited: entered.length, items: all.length };
}

export function calculateExtrapolation(results: SamplingResult, config: SamplingConfig): { projected: number, ub: number } {
    const hasEditableItems = (results.samplingItems?.length || 0) > 0 || (results.keyItems?.length || 0) > 0;
    if (!hasEditableItems && results.samplingInterval === 0 && (results.projectedMisstatement !== 0 || results.upperMisstatementBound !== 0)) {
        // Fallback for imported projects where config/interval is lost AND there are no
        // items to recompute from — show the stored final numbers as-is.
        return { projected: results.projectedMisstatement, ub: results.upperMisstatementBound };
    }

    const rf = getReliabilityFactor(config.confidenceLevel);

    let pm = 0;
    
    // Key items errors
    const keyMisstatements = (results.keyItems || []).reduce((acc, item) => acc + (item.difference || 0), 0);
    
    // Sample items projected errors
    const sampleProjected = (results.samplingItems || []).reduce((acc, item) => {
        const diff = item.difference || 0;
        const tainting = item.bookValue !== 0 ? diff / item.bookValue : 0;
        return acc + (tainting * results.samplingInterval);
    }, 0);

    pm = keyMisstatements + sampleProjected;
    
    // In MUS, Basic Precision should equal Materiality (Tolerable Misstatement) when sample is planned ideally.
    // We use Tolerable Misstatement for the Basic Precision if available, otherwise fallback to reconstructed standard.
    const basicPrecision = config.method === 'MUS' && config.tolerableMisstatement > 0 
        ? config.tolerableMisstatement 
        : (results.samplingInterval * rf);
        
    let ub = basicPrecision + pm;

    if (config.method === 'Attribute') {
        // Rates in %, over tested items only; upper limit from the Poisson
        // factor for the number of deviations actually found.
        const attr = evaluateAttribute(results.samplingItems, config.confidenceLevel);
        pm = attr.rate;
        ub = attr.upper;
    } else if (config.method === 'RiskAssessment' || config.method === 'FixedRandom' || config.method === 'Systematic' || config.method === 'Pareto' || config.method === 'Percentile' || config.method === 'Grubbs' || config.method === 'Benford' || config.method === 'StopOrGo') {
        pm = keyMisstatements + (results.samplingItems || []).reduce((acc, item) => acc + (item.difference || 0), 0);
        ub = pm;
    } else if (config.method === 'Random' || config.method === 'CVS') {
        const sampleErrors = (results.samplingItems || []).reduce((acc, item) => acc + (item.difference || 0), 0);
        const n = results.samplingItems?.length || 1;
        const keyFromPool = (results.keyItems?.length || 0) - (results.negativeCount || 0);
        const N_rem = Math.max(0, results.populationSize - keyFromPool - (results.trivialCount || 0));
        const meanDiff = sampleErrors / n;
        
        pm = keyMisstatements + (meanDiff * N_rem);
        
        if (config.method === 'Random' || config.method === 'CVS') {
            let variance = (results.samplingItems || []).reduce((acc, item) => acc + Math.pow((item.difference || 0) - meanDiff, 2), 0);
            if (n > 1) {
                variance = variance / (n - 1);
            }
            const stdErr = N_rem * Math.sqrt(variance) / Math.sqrt(n);
            const zScore = getZScore(config.confidenceLevel);
            ub = pm + Math.abs(zScore * stdErr);
        } else {
            ub = pm;
        }
    }

    return {
        projected: pm,
        ub: ub
    };
}

export function runSampling(population: TransactionItem[], config: SamplingConfig): SamplingResult {
    if (!population || population.length === 0) {
        throw new Error('Population cannot be empty');
    }

    // RiskAssessment never splits off key items: it is not a value-based
    // method, so an amount alone says nothing about the risk of an entry.
    // Everything above the clearly-trivial threshold goes into one pool.
    const isRisk = config.method === 'RiskAssessment';
    // A test of controls covers every transaction the control applies to: a
    // small amount says nothing about whether the control operated, so the
    // clearly-trivial cut-off (hidden for this method) must not narrow it.
    const trivialThreshold = config.method === 'Attribute' ? 0 : config.clearlyTrivialThreshold;

    // Credit (negative) entries leave the value-based population. Monetary
    // selection walks a cumulative sum of money units and assumes it only
    // grows; a credit reverses it, so AICPA/ISA 530 practice is to take the
    // negatives out and examine them separately rather than by their modulus.
    // RiskAssessment keeps them: there the risk is the circumstance of the
    // entry, not its sign, and a credit note on a holiday is still a hit.
    const negativeItems: SampledItem[] = [];
    const valuePool: TransactionItem[] = [];
    population.forEach((item) => {
        if (!isRisk && item.amount < 0) {
            negativeItems.push({
                ...item,
                bookValue: item.amount,
                auditedValue: '',
                difference: item.amount,
                tainting: 1,
                isKeyItem: true,
                selectionReason: 'Negative (credit)'
            });
        } else {
            valuePool.push(item);
        }
    });
    const negativeValue = negativeItems.reduce((acc, curr) => acc + curr.amount, 0);

    // Every item left in the pool is non-negative for the value-based methods,
    // so the modulus is a no-op there and only matters for RiskAssessment.
    const popValue = valuePool.reduce((acc, curr) => acc + Math.abs(curr.amount), 0);

    const keyItems: SampledItem[] = [];
    const trivialItems: TransactionItem[] = [];
    const regularItems: TransactionItem[] = [];

    let trivialCount = 0;
    let trivialValue = 0;

    valuePool.forEach((item) => {
        if (isRisk) {
            if (trivialThreshold && Math.abs(item.amount) < trivialThreshold) {
                if (trivialItems.length < 10) trivialItems.push(item);
                trivialCount++;
                trivialValue += Math.abs(item.amount);
            } else {
                regularItems.push(item);
            }
            return;
        }
        if (trivialThreshold && Math.abs(item.amount) < trivialThreshold) {
            if (trivialItems.length < 10) trivialItems.push(item);
            trivialCount++;
            trivialValue += Math.abs(item.amount);
        } else if (
            config.method === 'MUS' &&
            config.tolerableMisstatement &&
            Math.abs(item.amount) >= config.tolerableMisstatement
        ) {
            // ISA 530: items whose individual value ≥ PM must be audited 100%.
            // They are separated from the probabilistic pool so the interval and
            // sample size formula operate on the correct residual population.
            keyItems.push({
                ...item,
                bookValue: item.amount,
                auditedValue: '',
                difference: item.amount,
                tainting: 1,
                isKeyItem: true
            });
        } else if (
            config.anomalyMethod !== 'None' &&
            ['Random', 'FixedRandom', 'CVS', 'RiskAssessment'].includes(config.method) &&
            config.tolerableMisstatement &&
            Math.abs(item.amount) >= config.tolerableMisstatement
        ) {
            keyItems.push({
                ...item,
                bookValue: item.amount,
                auditedValue: '',
                difference: item.amount,
                tainting: 1,
                isKeyItem: true
            });
        } else {
            regularItems.push(item);
        }
    });

    const rf = getReliabilityFactor(config.confidenceLevel);

    const rng = new Mulberry32(config.seed ?? Math.floor(Math.random() * 100000));

    let sampleSize = 10;
    // trivialValue is a sum of moduli, the same basis as popValue, so the
    // deduction is exact. Taking Math.abs() of a signed total here would
    // subtract a different number from the one that went in.
    const remPopValue = popValue - keyItems.reduce((acc, curr) => acc + Math.abs(curr.amount), 0) - trivialValue;

    let sampleItems: SampledItem[] = [];
    let benfordResult: BenfordStats | undefined;
    let grubbsResult: GrubbsResult | undefined;
    let riskCriteriaHits: RiskCounts | undefined;
    let riskCriteriaSelected: RiskCounts | undefined;
    let riskMatchedTotal: number | undefined;

    const getRandomSamples = <T>(array: T[], count: number): T[] => {
        const result: T[] = [];
        const n = array.length;
        count = Math.min(count, n);
        if (count === 0) return result;

        if (n > 10000 && count < 1000) {
            const picked = new Set<number>();
            while(picked.size < count) {
                picked.add(Math.floor(rng.next() * n));
            }
            for (const idx of picked) {
                result.push(array[idx]);
            }
        } else {
            const copy = array.slice();
            for(let i=0; i<count; i++) {
                const r = i + Math.floor(rng.next() * (n - i));
                const temp = copy[i];
                copy[i] = copy[r];
                copy[r] = temp;
                result.push(copy[i]);
            }
        }
        return result;
    };

    if (config.method === 'RiskAssessment') {
        const opts = riskCriteriaOptions(config);

        const riskMatched: TransactionItem[] = [];
        const riskUnmatched: TransactionItem[] = [];
        // Per-criterion hit counts: they are the evidence that the reported
        // criteria are the ones the selection actually used. An item can hit
        // several, so every enabled criterion is evaluated for every item.
        const criteriaHits = emptyCounts();
        const matchedFlags = new Map<TransactionItem, RiskFlags>();

        regularItems.forEach(item => {
            const flags = evaluateRiskFlags(item.date, opts);
            if (flags.weekend) criteriaHits.weekend++;
            if (flags.holiday) criteriaHits.holiday++;
            if (flags.closing) criteriaHits.closing++;

            if (anyFlag(flags)) {
                riskMatched.push(item);
                matchedFlags.set(item, flags);
            } else {
                riskUnmatched.push(item);
            }
        });
        riskCriteriaHits = criteriaHits;
        riskMatchedTotal = riskMatched.length;

        // Cap the criteria selection instead of truncating it: a plain slice
        // would cut chronologically and silently drop the tail of the year.
        const cap = Number(config.riskMaxByCriteria) || 0;
        const allocation = allocateRiskSample(
            riskMatched,
            item => matchedFlags.get(item) || { weekend: false, holiday: false, closing: false },
            cap,
            config.seed ?? 0
        );
        riskCriteriaSelected = allocation.selected;

        const riskSampled = allocation.picked.map(item => ({
            ...item,
            bookValue: item.amount,
            auditedValue: '' as const,
            difference: item.amount,
            tainting: 1,
            isSampled: true,
            selectionReason: riskReasonLabel(matchedFlags.get(item) || { weekend: false, holiday: false, closing: false })
        }));
        
        sampleItems = sampleItems.concat(riskSampled as any);
        
        // The control group scales with the untouched part of the population
        // unless the auditor pinned an explicit number.
        const randomCount = config.riskRandomAuto === false
            ? (config.riskRandomCount ?? 5)
            : autoRandomCount(riskUnmatched.length);
        const randomSampled = getRandomSamples(riskUnmatched, randomCount).map(item => ({
            ...item,
            bookValue: item.amount,
            auditedValue: '' as const,
            difference: item.amount,
            tainting: 1,
            isSampled: true,
            selectionReason: 'Random (Risk)'
        }));
        
        sampleItems = sampleItems.concat(randomSampled as any);
    } else {
        if (config.method === 'MUS') {
            const pm = config.tolerableMisstatement || 1;
            // ISA 530 / AICPA: знаменник зменшується на очікувані помилки,
            // зважені expansion factor. Захищаємо від нуля/від'ємного значення
            // (коли очікувані помилки наближаються до допустимого викривлення).
            const expectedMisstatement = config.expectedMisstatement || 0;
            const expansionFactor = getExpansionFactor(config.confidenceLevel);
            const denominator = Math.max(pm - expectedMisstatement * expansionFactor, pm * 0.01);
            sampleSize = Math.ceil((remPopValue * rf) / denominator);
            // A sample cannot be larger than the pool it is drawn from, and the
            // interval below is derived from this number: capping it after the
            // interval was computed would give the two engines different
            // intervals on the same data.
            if (sampleSize > regularItems.length) sampleSize = regularItems.length;
            if (sampleSize > 5000) sampleSize = 5000;

            // Інтервал відбору узгоджуємо з фактичним (можливо обмеженим) розміром
            // вибірки, щоб MUS-петля давала саме sampleSize влучань.
            const interval = sampleSize > 0 && remPopValue > 0 ? remPopValue / sampleSize : Math.max(pm / rf, 1);

            let runningTotal = 0;
            let nextHit = rng.next() * interval;
            const picked = new Set<number>();
            
            for (let i = 0; i < regularItems.length; i++) {
                const item = regularItems[i];
                runningTotal += Math.abs(item.amount);
                while (runningTotal >= nextHit) {
                    picked.add(i);
                    nextHit += interval;
                    if (picked.size >= sampleSize) break;
                }
                if (picked.size >= sampleSize) break;
            }
            
            sampleItems = Array.from(picked).map((idx) => {
                const item = regularItems[idx];
                return {
                    ...item,
                    bookValue: item.amount,
                    auditedValue: '',
                    difference: item.amount,
                    tainting: 1,
                    isSampled: true,
                    selectionReason: 'MUS Hit'
                };
            });

        } else if (config.method === 'Pareto') {
            // Deterministic: largest moduli first until the cumulative value
            // reaches the requested share of the residual population.
            const target = remPopValue * ((config.paretoCoverage || 80) / 100);
            const ordered = regularItems.slice().sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
            let covered = 0;
            sampleItems = [];
            for (const item of ordered) {
                if (covered >= target) break;
                covered += Math.abs(item.amount);
                sampleItems.push({
                    ...item,
                    bookValue: item.amount,
                    auditedValue: '',
                    difference: item.amount,
                    tainting: 1,
                    isSampled: true,
                    selectionReason: 'Pareto (Top)'
                });
                if (sampleItems.length >= 5000) break;
            }
            sampleSize = sampleItems.length;

        } else if (config.method === 'Percentile') {
            // Both tails of the signed distribution, counted off the whole
            // population so the share means what the setting says.
            const percent = config.percentileCount || 5;
            const limitCount = Math.max(1, Math.ceil((valuePool.length * percent) / 100));
            const byAmount = regularItems.slice().sort((a, b) => b.amount - a.amount);
            const top = byAmount.slice(0, limitCount);
            const bottom = byAmount.slice(Math.max(0, byAmount.length - limitCount));
            const seen = new Set<string | number>();
            sampleItems = [];
            for (const item of [...top, ...bottom]) {
                if (seen.has(item.id)) continue;
                seen.add(item.id);
                sampleItems.push({
                    ...item,
                    bookValue: item.amount,
                    auditedValue: '',
                    difference: item.amount,
                    tainting: 1,
                    isSampled: true,
                    selectionReason: 'Percentile Tail'
                });
            }
            sampleSize = sampleItems.length;

        } else if (config.method === 'Benford') {
            // The digit test runs over the whole residual population; the
            // sample is then drawn from the entries behind the digits that
            // came out significantly over-represented.
            const counts = new Array(9).fill(0);
            for (const item of regularItems) {
                const d = leadingDigit(item.amount);
                if (d >= 1) counts[d - 1]++;
            }
            benfordResult = benfordStats(counts);
            const flagged = anomalousDigits(benfordResult);

            const pool = flagged.length > 0
                ? regularItems.filter(i => flagged.includes(leadingDigit(i.amount)))
                : regularItems;
            const benfordCount = config.benfordSampleSize || 50;
            sampleItems = getRandomSamples(pool, benfordCount).map(item => ({
                ...item,
                bookValue: item.amount,
                auditedValue: '' as const,
                difference: item.amount,
                tainting: 1,
                isSampled: true,
                selectionReason: flagged.length > 0
                    ? `Benford (digit ${leadingDigit(item.amount)})`
                    : 'Benford Review (no anomalous digits)'
            }));
            sampleSize = sampleItems.length;

        } else if (config.method === 'Grubbs') {
            // Iterative two-sided Grubbs test at the configured alpha. The
            // sample is exactly the values the test rejects, so it is empty
            // when the population holds no outlier - which is itself a result.
            const alpha = config.grubbsAlpha || 0.05;
            const byKey = new Map<string, TransactionItem>();
            const candidates = regularItems.map((item, idx) => {
                const key = `${idx}`;
                byKey.set(key, item);
                return { key, value: Math.abs(item.amount) };
            });
            grubbsResult = findGrubbsOutliers(grubbsInputFromValues(candidates, alpha, GRUBBS_MAX_OUTLIERS));
            sampleItems = grubbsResult.outliers.map(o => {
                const item = byKey.get(String(o.key))!;
                return {
                    ...item,
                    bookValue: item.amount,
                    auditedValue: '' as const,
                    difference: item.amount,
                    tainting: 1,
                    isSampled: true,
                    anomalyScore: o.g,
                    selectionReason: `Grubbs Outlier (G=${o.g.toFixed(3)} > ${o.gCrit.toFixed(3)})`
                };
            });
            sampleSize = sampleItems.length;

        } else if (config.method === 'Systematic') {
            // Систематична вибірка з фіксованим кроком: i_n = старт + (n - 1) × k.
            // Старт = (seed mod k) + 1, тобто випадкова точка ВСЕРЕДИНІ першого
            // інтервалу. Старт, узятий від розміру сукупності, лишав елементи
            // перед ним недосяжними і давав довільний обсяг вибірки - від
            // одного елемента до N/k.
            const step = Math.max(1, Math.floor(config.systematicStep || 10));
            const start = (((Math.floor(config.seed || 0) % step) + step) % step) + 1;
            sampleItems = [];
            for (let i = start - 1; i < regularItems.length; i += step) {
                const item = regularItems[i];
                sampleItems.push({
                    ...item,
                    bookValue: item.amount,
                    auditedValue: '',
                    difference: item.amount,
                    tainting: 1,
                    isSampled: true,
                    selectionReason: `Systematic (i=${i + 1})`
                });
                if (sampleItems.length >= 5000) break;
            }
            sampleSize = sampleItems.length;
        } else {
            if (config.method === 'FixedRandom') {
                sampleSize = config.fixedSampleSize || 10;
            } else if (config.method === 'StopOrGo') {
                sampleSize = (config.stopOrGoInitialSize || 25) + (config.stopOrGoExpansionSize || 25);
            } else if (config.method === 'Attribute') {
                // AICPA attribute table approximation: n ≈ -ln(alpha) / TDR
                // where alpha = 1 − confidence, TDR = tolerable deviation rate.
                const tdr = (config.tolerableDeviationRate ?? 5) / 100;
                const edr = (config.expectedDeviationRate ?? 0) / 100;
                const alphaAttr = 1 - config.confidenceLevel / 100;
                const rfAttr = -Math.log(alphaAttr); // Poisson RF at zero expected deviations
                const denominatorAttr = Math.max(tdr - edr, tdr * 0.01);
                sampleSize = Math.ceil(rfAttr / denominatorAttr);
            } else if (config.method === 'CVS' || config.method === 'Random') {
                // Classical Variables / Random: n = (z × σ / E)² with finite-population correction.
                // σ is the standard deviation of individual item amounts in the residual population.
                // E (precision) ≈ PM / N_rem (mean-per-unit precision).
                const z = getZScore(config.confidenceLevel);
                const N_rem = regularItems.length;
                if (N_rem > 1) {
                    const mean = remPopValue / N_rem;
                    const variance = regularItems.reduce((acc, it) => acc + Math.pow(Math.abs(it.amount) - mean, 2), 0) / (N_rem - 1);
                    const sigma = Math.sqrt(variance);
                    const pm = config.tolerableMisstatement || remPopValue * 0.01;
                    // Desired precision = PM / sqrt(N_rem) gives a per-unit precision;
                    // alternatively: E = PM / N_rem for total error bound.
                    const E = pm / N_rem; // tolerable mean error per item
                    const n0 = Math.pow(z * sigma / E, 2); // infinite-population size
                    // Finite-population correction (FPC):
                    sampleSize = Math.ceil(n0 / (1 + n0 / N_rem));
                } else {
                    sampleSize = N_rem;
                }
            } else {
                sampleSize = config.fixedSampleSize || 25;
            }
            
            if (sampleSize > 5000) sampleSize = 5000;
            if (sampleSize > regularItems.length) sampleSize = regularItems.length;

            sampleItems = getRandomSamples(regularItems, sampleSize).map((item, idx) => ({
                ...item,
                bookValue: item.amount,
                auditedValue: '',
                difference: item.amount,
                tainting: 1,
                isSampled: true,
                selectionReason: config.method === 'StopOrGo' ? (idx < (config.stopOrGoInitialSize || 25) ? 'Stage 1' : 'Stage 2') : 'Sampled'
            }));
        }
    }

    const interval = sampleItems.length > 0 ? (remPopValue / sampleItems.length) : 1;

    // Credits join the 100%-examined group only after the residual value has
    // been computed: they were never part of popValue, so subtracting them
    // again would shrink the basis twice.
    keyItems.unshift(...negativeItems);

    const preResult: SamplingResult = {
        // The value pool, not the imported file: credits are reported on their
        // own line so the totals on screen add up to what was sampled.
        populationSize: valuePool.length,
        populationValue: popValue,
        negativeCount: negativeItems.length,
        negativeValue,
        negativeItems,
        trivialCount: trivialCount,
        trivialValue: trivialValue,
        areTrivialExcluded: true,
        sampleSize: sampleItems.length,
        sampleValue: sampleItems.reduce((acc, curr) => acc + curr.bookValue, 0),
        samplingInterval: interval,
        keyItems,
        samplingItems: sampleItems,
        excludedItems: trivialItems,
        projectedMisstatement: 0,
        upperMisstatementBound: 0,
        riskCriteriaHits,
        riskCriteriaSelected,
        riskMatchedTotal,
        benfordStats: benfordResult,
        grubbsStats: grubbsResult && {
            testedCount: grubbsResult.initial?.n ?? 0,
            mean: grubbsResult.initial?.mean ?? 0,
            sd: grubbsResult.initial?.sd ?? 0,
            firstG: grubbsResult.initial?.g ?? 0,
            criticalValue: grubbsResult.initial?.gCrit ?? 0,
            alpha: config.grubbsAlpha || 0.05,
            truncated: grubbsResult.truncated
        }
    };

    const calculated = calculateExtrapolation(preResult, config);
    preResult.projectedMisstatement = calculated.projected;
    preResult.upperMisstatementBound = calculated.ub;

    return preResult;
}
