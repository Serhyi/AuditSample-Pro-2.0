/**
 * Атрибутивна вибірка (тести контролів, МСА 530).
 *
 * Одна реалізація оцінки для обох рушіїв (samplingEngine, SamplingService),
 * екрана результатів та експорту, щоб робочий документ і екран не розходились.
 */

/** Ризик надмірної довіри (ROR) з кнопок налаштувань → рівень довіри, %. */
export function rorToConfidence(riskFactor: string | undefined): 90 | 95 | 99 {
    switch (riskFactor) {
        case 'Low': return 90;      // ROR 10%
        case 'High': return 99;     // ROR 1%
        default: return 95;         // 'Moderate', ROR 5%
    }
}

/**
 * Верхній коефіцієнт Пуассона: λ, за якого P(X ≤ k; λ) = 1 − C.
 * Для k = 0 це −ln(1 − C), тобто той самий коефіцієнт, що в формулі обсягу.
 * Таблиці AICPA: 95% → 3.00, 4.75, 6.30; 90% → 2.31, 3.89, 5.33 для k = 0, 1, 2.
 */
export function poissonUpperFactor(deviations: number, confidenceLevel: number): number {
    const alpha = 1 - confidenceLevel / 100;
    const k = Math.max(0, Math.floor(deviations));
    const cdf = (lambda: number): number => {
        let term = Math.exp(-lambda);
        let sum = term;
        for (let i = 1; i <= k; i++) {
            term *= lambda / i;
            sum += term;
        }
        return sum;
    };
    // cdf спадає за λ; верхня межа з запасом, далі бісекція.
    let lo = 0;
    let hi = k + 10 + 10 * Math.sqrt(k + 1);
    while (cdf(hi) > alpha) hi *= 2;
    for (let i = 0; i < 100; i++) {
        const mid = (lo + hi) / 2;
        if (cdf(mid) > alpha) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
}

interface EvaluatedItem {
    auditedValue?: number | string | null;
    difference?: number;
}

export interface AttributeEvaluation {
    planned: number;      // відібрано елементів
    tested: number;       // з них перевірено (внесено результат)
    deviations: number;   // відхилень серед перевірених
    rate: number;         // фактичний ступінь відхилень, %
    upper: number;        // верхня межа відхилень (CUER), %
    complete: boolean;    // перевірено всі відібрані елементи
}

/**
 * Оцінка лише за перевіреними елементами. Неперевірений елемент не є
 * відхиленням: він ще не дає доказів ні в який бік. Доки нічого не
 * перевірено, верхня межа дорівнює 100% - доказів ефективності контролю немає.
 */
export function evaluateAttribute(items: EvaluatedItem[] | undefined, confidenceLevel: number): AttributeEvaluation {
    const all = items || [];
    const tested = all.filter(i => i.auditedValue !== '' && i.auditedValue !== undefined && i.auditedValue !== null);
    const deviations = tested.filter(i => Math.abs(i.difference || 0) > 0.001).length;
    const n = tested.length;
    return {
        planned: all.length,
        tested: n,
        deviations,
        rate: n > 0 ? (deviations / n) * 100 : 0,
        upper: n > 0 ? Math.min(100, (poissonUpperFactor(deviations, confidenceLevel) / n) * 100) : 100,
        complete: all.length > 0 && n === all.length
    };
}
