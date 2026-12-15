import { SamplingConfig, SamplingResult, Language } from '../types';
import { attributeSampleSize } from '../statistics/attribute';
import { DEFAULT_HOLIDAYS, sanitizeHolidays } from '../utils/holidays';
import { t } from '../utils/translations';

export const METHOD_PREFIX_MAP: Record<string, string> = {
  MUS: 'mus',
  RiskAssessment: 'riskAssessment',
  Random: 'random',
  FixedRandom: 'fixedRandom',
  Systematic: 'systematic',
  CVS: 'cvs',
  Attribute: 'attr',
  StopOrGo: 'stopOrGo',
  Benford: 'benford',
  Pareto: 'pareto',
  Percentile: 'percentile',
  Grubbs: 'grubbs'
};

export function getDynamicMethodName(config: SamplingConfig, lang: Language): string {
    const mPrefix = METHOD_PREFIX_MAP[config.method] || config.method.toLowerCase();
    let name = t(mPrefix + 'Name', lang);
    if (config.method === 'Pareto') {
        const pCov = config.paretoCoverage || 80;
        name = name.replace('80', String(pCov)).replace('20', String(100 - pCov));
    }
    return name;
}

export function getDynamicMethodDescription(config: SamplingConfig, lang: Language): string {
    const mPrefix = METHOD_PREFIX_MAP[config.method] || config.method.toLowerCase();
    let desc = t(mPrefix + 'EvaluationText', lang);
    if (config.method === 'RiskAssessment') {
        // Spelled out from the configuration: the criteria are switchable and
        // the holidays come from the settings, so a fixed sentence would
        // describe a run that did not happen.
        const isUa = lang === 'ua';
        const opts = riskCriteriaOptions(config);
        const parts: string[] = [];

        if (opts.includeWeekend) {
            parts.push(isUa
                ? 'операції у вихідні дні (субота, неділя) — день тижня визначається з дати операції'
                : 'entries on weekends (Saturday, Sunday), derived from the entry date');
        }
        if (opts.includeHoliday) {
            const days = opts.holidayList.map(formatHoliday).join(', ');
            parts.push(isUa
                ? `операції у святкові дні за списком з налаштувань (${opts.holidayList.length}): ${days}`
                : `entries on the holidays listed in the settings (${opts.holidayList.length}): ${days}`);
        }
        if (opts.closingDays > 0) {
            parts.push(isUa
                ? `операції періоду закриття — останні ${opts.closingDays} дн. кожного місяця`
                : `entries in the closing period - the last ${opts.closingDays} days of each month`);
        }

        const criteria = parts.length > 0
            ? (isUa ? `Критерії ризику: ${parts.join('; ')}.` : `Risk criteria: ${parts.join('; ')}.`)
            : (isUa ? 'Жоден критерій ризику не увімкнено.' : 'No risk criterion is enabled.');

        const cap = Number(config.riskMaxByCriteria) || 0;
        const capText = cap > 0
            ? (isUa
                ? `Обсяг вибірки обмежено ${cap} елементами: квота розподіляється між критеріями пропорційно кількості збігів, не менше одного елемента на критерій, добір усередині критерію — псевдовипадковий за зерном (seed).`
                : `The sample is capped at ${cap} items: the quota is split across the criteria in proportion to their matches, at least one item each, and drawn within a criterion pseudo-randomly from the seed.`)
            : (isUa
                ? 'Обмеження обсягу не задано: перевіряються всі операції, що відповідають критеріям.'
                : 'No cap is set: every entry meeting the criteria is checked.');

        const random = config.riskRandomAuto === false
            ? (isUa
                ? `Додатково відбирається ${config.riskRandomCount ?? 5} випадкових елементів з тих, що не відповідають жодному критерію (елемент непередбачуваності, МСА 240).`
                : `A further ${config.riskRandomCount ?? 5} items are drawn at random from entries matching no criterion (unpredictability, ISA 240).`)
            : (isUa
                ? 'Додатково відбираються випадкові елементи з тих, що не відповідають жодному критерію: 1% від їх кількості, але не менше 5 (елемент непередбачуваності, МСА 240).'
                : 'A random control group is drawn from entries matching no criterion: 1% of them, at least 5 (unpredictability, ISA 240).');

        const evaluation = isUa
            ? 'Метод нестатистичний (цільовий): прогнозоване викривлення та верхня межа дорівнюють сумі фактично встановлених помилок, екстраполяція на неперевірену частину сукупності не здійснюється.'
            : 'The method is non-statistical (judgmental): projected and upper misstatement equal the errors actually established, with no extrapolation to the untested remainder.';

        return `${criteria} ${capText} ${random} ${evaluation}`;
    }
    if (config.method === 'Pareto') {
        const pCov = config.paretoCoverage || 80;
        desc = desc.replace('80%', `${pCov}%`).replace('80', String(pCov));
    }
    return desc;
}


import { formatMoney } from '../utils/samplingEngine';
import { formatHoliday } from '../utils/holidays';
import { riskCriteriaOptions } from '../utils/riskSelection';
import { getReliabilityFactor, getExpansionFactor } from '../statistics/reliabilityFactor';

export function getCalculationDetails(config: SamplingConfig, results: SamplingResult, lang: string): { vars: Record<string, string|number>, subst: string } {
    const isUa = lang === 'ua';
    const rf = getReliabilityFactor(config.confidenceLevel);
    
    // Residual population: the same expression the engines use, so the
    // substitution printed here is the arithmetic that was actually run.
    // trivialValue is a sum of moduli, so it is subtracted as it stands.
    // Credits sit in keyItems so the auditor can work on them, but they are
    // outside populationValue: counting their modulus here would deduct
    // 15 000 that was never added, and report a residual value short by it.
    const keyValue = results.keyItems
        .filter(i => i.amount >= 0)
        .reduce((acc, curr) => acc + curr.amount, 0);
    const bv = results.populationValue - keyValue - results.trivialValue;
    const pm = config.tolerableMisstatement || 1;

    const vars: Record<string, string|number> = {};
    let subst = '';

    const bvStr = formatMoney(bv);
    const pmStr = formatMoney(pm);
    const methodStr = isUa ? 'Метод:' : 'Method:';
    const confLevelStr = isUa ? 'Рівень впевненості:' : 'Confidence Level:';
    
    if (config.method === 'MUS') {
        const expectedMisstatement = config.expectedMisstatement || 0;
        const expansionFactor = getExpansionFactor(config.confidenceLevel);
        const denominator = Math.max(pm - expectedMisstatement * expansionFactor, pm * 0.01);
        const denomStr = formatMoney(denominator);

        vars[isUa ? 'Залишкова сукупність (BV):' : 'Residual Book Value (BV):'] = bvStr;
        if ((results.negativeCount || 0) > 0) {
            vars[isUa ? 'Від’ємні виключено:' : 'Credits excluded:'] =
                `${results.negativeCount} ${isUa ? 'ел. на' : 'items,'} ${formatMoney(results.negativeValue || 0)}`;
        }
        vars[isUa ? `Коефіцієнт RF (${config.confidenceLevel}%):` : `Reliability Factor RF (${config.confidenceLevel}%):`] = rf;
        vars[isUa ? 'Допустиме викривлення (PM):' : 'Tolerable Misstatement (PM):'] = pmStr;

        const calcN = Math.ceil((bv * rf) / denominator);
        const actualN = results.samplingItems.length;

        // How the residual value was arrived at. Without this the reader sees
        // one number and has to take on trust what was taken out of it.
        const bvParts = [`${formatMoney(results.populationValue)}`];
        if (keyValue > 0) bvParts.push(`${formatMoney(keyValue)} (${isUa ? 'ключові' : 'key items'})`);
        // Stated rather than deducted: the credits are already out of the basis.
        const creditNote = (results.negativeCount || 0) > 0
            ? (isUa
                ? `\nВід’ємні виключено до розрахунку: ${results.negativeCount} ел. на ${formatMoney(results.negativeValue || 0)}`
                : `\nCredits excluded before the calculation: ${results.negativeCount} items, ${formatMoney(results.negativeValue || 0)}`)
            : '';
        if (results.trivialValue > 0) bvParts.push(`${formatMoney(results.trivialValue)} (${isUa ? 'ВНС' : 'trivial'})`);
        const bvLine = (bvParts.length > 1 ? `BV = ${bvParts.join(' − ')} = ${bvStr}` : '') + creditNote;

        let nLines: string;
        if (expectedMisstatement > 0) {
            const eeStr = formatMoney(expectedMisstatement);
            vars[isUa ? 'Очікуване викривлення (EM):' : 'Expected Misstatement (EM):'] = eeStr;
            vars[isUa ? `Коефіцієнт розширення (EF):` : `Expansion Factor (EF):`] = expansionFactor;
            nLines = `n = (${bvStr} × ${rf}) / (${pmStr} − ${eeStr} × ${expansionFactor})\nn = (${bvStr} × ${rf}) / ${denomStr}\nn = ${calcN}`;
        } else {
            nLines = `n = (${bvStr} × ${rf}) / ${pmStr}\nn = ${calcN}`;
        }

        // The formula gives the planned size; the cumulative pass can place
        // fewer hits when the population runs out before the last interval.
        // Reporting only the formula would describe a sample that was not drawn.
        const tail = actualN !== calcN
            ? (isUa
                ? `\nФактично відібрано: n = ${actualN} (сукупність вичерпано раніше за розрахунковий обсяг)`
                : `\nActually selected: n = ${actualN} (the population ran out before the planned size)`)
            : '';
        const intervalLine = actualN > 0
            ? (isUa
                ? `\nІнтервал відбору = ${bvStr} / ${actualN} = ${formatMoney(bv / actualN)}`
                : `\nSampling interval = ${bvStr} / ${actualN} = ${formatMoney(bv / actualN)}`)
            : '';
        subst = `${bvLine ? bvLine + '\n' : ''}${nLines}${tail}${intervalLine}`;
    } else if (config.method === 'Random' || config.method === 'FixedRandom') {
        vars[methodStr] = config.method;
        if (config.method === 'Random') {
            vars[confLevelStr] = `${config.confidenceLevel}%`;
            vars[isUa ? 'Допустиме викривлення (PM):' : 'Tolerable Misstatement (PM):'] = pmStr;
        }
        vars[isUa ? 'Кількість відібраних елементів (n):' : 'Sample Size (n):'] = results.samplingItems.length;
        subst = `n = ${results.samplingItems.length}`;
    } else if (config.method === 'Systematic') {
        const sysStep = Math.max(1, Math.floor(config.systematicStep || 10));
        const sysKeyFromPool = (results.keyItems?.length || 0) - (results.negativeCount || 0);
        const sysN = Math.max(1, results.populationSize - results.trivialCount - sysKeyFromPool);
        const sysStart = (((Math.floor(config.seed || 0) % sysStep) + sysStep) % sysStep) + 1;
        vars[methodStr] = config.method;
        vars[isUa ? 'Зерно генератора (Seed):' : 'Seed:'] = config.seed || 0;
        vars[isUa ? 'Залишкова сукупність (N):' : 'Residual Population (N):'] = sysN;
        vars[isUa ? 'Початковий елемент (старт = seed mod k + 1):' : 'Starting Item (start = seed mod k + 1):'] = sysStart;
        vars[isUa ? 'Крок відбору (k):' : 'Selection Step (k):'] = sysStep;
        vars[isUa ? 'Кількість відібраних елементів (n):' : 'Sample Size (n):'] = results.samplingItems.length;
        subst = `start = ${config.seed || 0} mod ${sysStep} + 1 = ${sysStart}\niₙ = ${sysStart} + (n − 1) × ${sysStep}\nN = ${sysN}, n = ${results.samplingItems.length}`;
    } else if (config.method === 'CVS') {
        vars[isUa ? 'Залишкова сукупність (BV):' : 'Residual Book Value (BV):'] = bvStr;
        vars[confLevelStr] = `${config.confidenceLevel}%`;
        vars[isUa ? 'Допустиме викривлення (PM):' : 'Tolerable Misstatement (PM):'] = pmStr;
        vars[isUa ? 'Кількість відібраних елементів (n):' : 'Sample Size (n):'] = results.samplingItems.length;
        subst = `n = ${results.samplingItems.length}`;
    } else if (config.method === 'RiskAssessment') {
        // Only the parameters this method actually uses. Materiality and the
        // risk factor are deliberately absent: neither is configurable for
        // RiskAssessment, so showing them would report values the user never set.
        const closingDays = config.riskClosingDays ?? 5;
        const includeWeekend = config.riskWeekend !== false;
        const includeHoliday = config.riskHoliday !== false;
        const randomCount = config.riskRandomCount ?? 5;
        const randomAuto = config.riskRandomAuto !== false;
        const cap = Number(config.riskMaxByCriteria) || 0;
        const configuredHolidays = sanitizeHolidays(config.holidays);
        const holidayList = configuredHolidays.length > 0 ? configuredHolidays : DEFAULT_HOLIDAYS;
        // 'Risk Criteria' is the older, undifferentiated label; current runs
        // name the criteria that matched ('Risk: holiday, weekend').
        const isByCriteria = (r?: string) => !!r && (r === 'Risk Criteria' || r.startsWith('Risk:'));
        const byCriteria = (results.samplingItems || []).filter(i => isByCriteria(i.selectionReason)).length;
        const byRandom = (results.samplingItems || []).filter(i => i.selectionReason === 'Random (Risk)').length;
        const yes = isUa ? 'так' : 'yes';
        const no = isUa ? 'ні' : 'no';

        // Hits are what the engine actually matched; showing them next to each
        // criterion makes a mismatch between description and selection visible.
        const hits = results.riskCriteriaHits;
        const withHits = (label: string, n: number | undefined) =>
            n === undefined ? label : `${label} — ${n}`;

        // When the selection was capped, each criterion reports selected/matched
        // so the auditor sees the coverage rather than assuming it was complete.
        const sel = results.riskCriteriaSelected;
        const withCoverage = (label: string, c: 'weekend' | 'holiday' | 'closing') => {
            const matched = hits?.[c];
            if (matched === undefined) return label;
            const chosen = sel?.[c];
            if (chosen === undefined || chosen === matched) return withHits(label, matched);
            return isUa ? `${label} — ${chosen} з ${matched}` : `${label} — ${chosen} of ${matched}`;
        };

        const criteria: string[] = [];
        if (includeWeekend) criteria.push(withCoverage(isUa ? 'вихідні дні' : 'weekends', 'weekend'));
        if (includeHoliday) criteria.push(withCoverage(isUa ? `святкові дні (${holidayList.length})` : `public holidays (${holidayList.length})`, 'holiday'));
        if (closingDays > 0) criteria.push(withCoverage(isUa ? `останні ${closingDays} дн. місяця` : `last ${closingDays} days of month`, 'closing'));

        vars[methodStr] = config.method;
        vars[isUa ? 'Операції у вихідні:' : 'Weekend entries:'] = includeWeekend ? yes : no;
        vars[isUa ? 'Операції у свята:' : 'Holiday entries:'] = includeHoliday
            ? (isUa ? `${yes} (у списку днів: ${holidayList.length})` : `${yes} (${holidayList.length} days listed)`)
            : no;
        vars[isUa ? 'Днів закриття періоду:' : 'Period closing days:'] = closingDays;
        vars[isUa ? 'Зерно генератора (Seed):' : 'Generator Seed:'] = config.seed || 0;
        const matchedTotal = results.riskMatchedTotal;
        vars[isUa ? 'Відібрано за критеріями ризику:' : 'Selected by risk criteria:'] =
            (matchedTotal !== undefined && matchedTotal !== byCriteria)
                ? (isUa ? `${byCriteria} з ${matchedTotal} збігів (ліміт ${cap})` : `${byCriteria} of ${matchedTotal} matches (cap ${cap})`)
                : byCriteria;
        vars[isUa ? 'Додано випадкових (контроль):' : 'Random control items:'] =
            randomAuto ? `${byRandom} (${isUa ? 'авто' : 'auto'})` : `${byRandom} / ${randomCount}`;
        vars[isUa ? 'Кількість відібраних елементів (n):' : 'Sample Size (n):'] = results.samplingItems.length;

        const criteriaStr = criteria.length > 0
            ? criteria.join(', ')
            : (isUa ? 'критерії вимкнено' : 'no criteria enabled');
        subst = isUa
            ? `Критерії ризику: ${criteriaStr}\nn = ${byCriteria} (за критеріями) + ${byRandom} (випадкові) = ${results.samplingItems.length}`
            : `Risk criteria: ${criteriaStr}\nn = ${byCriteria} (by criteria) + ${byRandom} (random) = ${results.samplingItems.length}`;
    } else if (config.method === 'Benford') {
        const b = results.benfordStats;
        vars[methodStr] = config.method;
        if (b) {
            const tested = b.digits.reduce((acc, d) => acc + d.count, 0);
            vars[isUa ? 'Перевірено елементів:' : 'Items tested:'] = tested;
            vars[isUa ? 'MAD:' : 'MAD:'] = `${b.mad.toFixed(4)} (${b.madInterpretation})`;
            vars[isUa ? 'Хі-квадрат (df=8):' : 'Chi-square (df=8):'] =
                `${b.chiSquare.toFixed(2)} ${b.isChiSqSignificant ? (isUa ? '> 15,507 — значуще' : '> 15.507 - significant') : (isUa ? '≤ 15,507' : '<= 15.507')}`;
            const over = b.digits.filter(d => d.isAnomaly && d.direction === 'over').map(d => d.digit);
            const under = b.digits.filter(d => d.isAnomaly && d.direction === 'under').map(d => d.digit);
            vars[isUa ? 'Цифри понад норму (Z > 1,96):' : 'Over-represented digits (Z > 1.96):'] =
                over.length > 0 ? over.join(', ') : (isUa ? 'немає' : 'none');
            vars[isUa ? 'Цифри нижче норми:' : 'Under-represented digits:'] =
                under.length > 0 ? under.join(', ') : (isUa ? 'немає' : 'none');

            const table = b.digits
                .map(d => `${d.digit}: ${(d.actualProp * 100).toFixed(2)}% ${isUa ? 'проти' : 'vs'} ${(d.expectedProp * 100).toFixed(2)}% (Z=${d.zScore.toFixed(2)})`)
                .join('\n');
            const pick = over.length > 0
                ? (isUa
                    ? `Вибірку сформовано з операцій, що починаються з цифр ${over.join(', ')} — ${results.samplingItems.length} елементів.`
                    : `The sample is drawn from entries starting with ${over.join(', ')} - ${results.samplingItems.length} items.`)
                : (isUa
                    ? `Значущих відхилень не виявлено; відібрано ${results.samplingItems.length} випадкових елементів для перевірки.`
                    : `No significant deviation; ${results.samplingItems.length} items drawn at random for review.`);
            subst = `P(d) = log10(1 + 1/d)\n${table}\n${pick}`;
        } else {
            subst = isUa ? 'Статистику не розраховано.' : 'No statistics computed.';
        }

    } else if (config.method === 'Pareto') {
        vars[methodStr] = config.method;
        vars[isUa ? 'Цільове покриття (%):' : 'Target Coverage (%):'] = config.paretoCoverage || 80;
        subst = isUa ? `Відібрано найбільші суми для покриття ${config.paretoCoverage || 80}% ген. сукупності` : `Selected top amounts to cover ${config.paretoCoverage || 80}% of population`;
    } else if (config.method === 'Percentile') {
        vars[methodStr] = config.method;
        vars[isUa ? 'Відсоток хвостів (%):' : 'Tails Percentage (%):'] = config.percentileCount || 5;
        subst = isUa ? `Відібрано верхні та нижні ${config.percentileCount || 5}% значень` : `Selected top and bottom ${config.percentileCount || 5}% values`;
    } else if (config.method === 'Grubbs') {
        const alpha = config.grubbsAlpha || 0.05;
        const g = results.grubbsStats;
        vars[methodStr] = config.method;
        vars[isUa ? 'Рівень значущості (Alpha):' : 'Significance Level (Alpha):'] = alpha;
        if (g) {
            vars[isUa ? 'Перевірено елементів (N):' : 'Items tested (N):'] = g.testedCount;
            vars[isUa ? 'Середнє (за модулем):' : 'Mean (modulus):'] = formatMoney(g.mean);
            vars[isUa ? 'Стандартне відхилення (SD):' : 'Standard deviation (SD):'] = formatMoney(g.sd);
            vars[isUa ? 'Критичне значення G:' : 'Critical value G:'] = g.criticalValue.toFixed(4);
        }
        vars[isUa ? 'Виявлено викидів:' : 'Outliers found:'] = results.samplingItems.length;

        if (!g || g.testedCount < 3) {
            subst = isUa
                ? 'Для тесту Граббса потрібно щонайменше 3 елементи.'
                : 'The Grubbs test needs at least 3 items.';
        } else if (results.samplingItems.length === 0) {
            // An empty sample is the test's answer, not a failure to run it.
            subst = isUa
                ? `G = |x − x̄| / SD = ${g.firstG.toFixed(4)} ≤ G_крит = ${g.criticalValue.toFixed(4)}\nВикидів на рівні значущості ${alpha} не виявлено.`
                : `G = |x − mean| / SD = ${g.firstG.toFixed(4)} ≤ G_crit = ${g.criticalValue.toFixed(4)}\nNo outliers at significance level ${alpha}.`;
        } else {
            const truncated = g.truncated
                ? (isUa ? `\nДосягнуто межу в ${results.samplingItems.length} викидів: тест зупинено.` : `\nStopped at the limit of ${results.samplingItems.length} outliers.`)
                : '';
            subst = isUa
                ? `G_крит = ((N−1)/√N) × √(t² / (N−2+t²)), t = t(${alpha}/2N; N−2)\nКрок 1: G = ${g.firstG.toFixed(4)} > ${g.criticalValue.toFixed(4)} → викид\nТест повторено на решті елементів; усього виявлено ${results.samplingItems.length}${truncated}`
                : `G_crit = ((N−1)/√N) × √(t² / (N−2+t²)), t = t(${alpha}/2N; N−2)\nStep 1: G = ${g.firstG.toFixed(4)} > ${g.criticalValue.toFixed(4)} → outlier\nThe test repeats on the remainder; ${results.samplingItems.length} found in total${truncated}`;
        }
    } else if (config.method === 'Attribute') {
        vars[confLevelStr] = `${config.confidenceLevel}%`;
        vars[isUa ? 'Допустимий ступінь відхилення (TDR):' : 'Tolerable Deviation Rate (TDR):'] = `${config.tolerableDeviationRate || 5}%`;
        vars[isUa ? 'Очікуваний ступінь відхилення (EDR):' : 'Expected Deviation Rate (EDR):'] = `${config.expectedDeviationRate || 0}%`;
        vars[isUa ? 'Ризик надмірної довіри (ROR):' : 'Risk of Over-Reliance (ROR):'] = `${100 - config.confidenceLevel}%`;
        vars[isUa ? 'Кількість відібраних елементів (n):' : 'Sample Size (n):'] = results.samplingItems.length;
        // The upper limit is the Poisson factor for the deviations found over
        // the items actually tested (statistics/attribute.ts).
        // Binomial basis of the AICPA tables, for both n and the upper limit
        // (statistics/attribute.ts); k is the expected number of deviations.
        const tdrP = config.tolerableDeviationRate ?? 5;
        const edrP = config.expectedDeviationRate ?? 0;
        let kExp = 0;
        try { kExp = attributeSampleSize(tdrP, edrP, config.confidenceLevel).expectedDeviations; } catch { /* reported at run time */ }
        subst = isUa
            ? `n = найменше n: P(X ≤ ⌈${edrP}% × n⌉; n, ${tdrP}%) ≤ ${100 - config.confidenceLevel}%\nn = ${results.samplingItems.length}, очікуваних відхилень k = ${kExp}\nВерхня межа: p, за якого P(X ≤ k; n перевірених, p) = ${100 - config.confidenceLevel}%, k — знайдені відхилення`
            : `n = smallest n: P(X ≤ ⌈${edrP}% × n⌉; n, ${tdrP}%) ≤ ${100 - config.confidenceLevel}%\nn = ${results.samplingItems.length}, expected deviations k = ${kExp}\nUpper limit: p such that P(X ≤ k; n tested, p) = ${100 - config.confidenceLevel}%, k = deviations found`;
    } else if (config.method === 'StopOrGo') {
        vars[methodStr] = config.method;
        vars[isUa ? 'Початковий розмір (Етап 1):' : 'Initial Size (Stage 1):'] = config.stopOrGoInitialSize || 50;
        vars[isUa ? 'Резервний розмір (Етап 2):' : 'Expansion Size (Stage 2):'] = config.stopOrGoExpansionSize || 100;
        vars[isUa ? 'Фактичний розмір (n):' : 'Actual Sample Size (n):'] = results.samplingItems.length;
        subst = isUa ? `Відібрано ${results.samplingItems.length} елементів` : `Selected ${results.samplingItems.length} items`;
    } else {
        vars[methodStr] = config.method;
        subst = isUa ? `Тестування алгоритмом ${config.method}` : `Testing with ${config.method} algorithm.`;
    }

    return { vars, subst };
}

export function getStaticFormula(method: string, lang: string = 'en'): string {
    const isUa = lang === 'ua';
    switch(method) {
        case 'MUS': return 'n = (BV × RF) / (PM − EM × EF)';
        case 'Random': return 'n = (Z × σ / E)² / (1 + (Z × σ / E)² / N), E = PM / N';
        case 'FixedRandom': return 'n = const';
        case 'Systematic': return 'iₙ = start + (n − 1) × k';
        case 'CVS': return 'n = (Z × σ / E)² / (1 + (Z × σ / E)² / N), E = PM / N';
        case 'Attribute': return 'n = min n: P(X ≤ ⌈EDR·n⌉; n, TDR) ≤ ROR';
        case 'StopOrGo': return 'n = n1 + n2';
        case 'Benford': return 'P(d) = log10(1 + 1/d), Z > 1.96';
        case 'Pareto': return isUa ? 'Σ|x| ≥ Поріг покриття × BV (за спаданням |x|)' : 'Σ|x| ≥ Coverage × BV (largest first)';
        case 'Percentile': return isUa ? 'Верхні та нижні K% за сумою, K% від N' : 'Top and bottom K% by amount, K% of N';
        case 'Grubbs': return 'G = |x − x̄| / SD > G_crit(N, α)';
        case 'RiskAssessment': return isUa ? 'n = (за критеріями ризику) + (випадковий контроль)' : 'n = (risk-criteria matches) + (random control)';
        default: return '';
    }
}
