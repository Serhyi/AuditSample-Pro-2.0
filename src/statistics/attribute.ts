/**
 * Атрибутивна вибірка (тести контролів, МСА 530).
 *
 * Одна реалізація оцінки для обох рушіїв (samplingEngine, SamplingService),
 * екрана результатів та експорту, щоб робочий документ і екран не розходились.
 */

import { incompleteBeta } from './distributions';

/** Ризик надмірної довіри (ROR) з кнопок налаштувань → рівень довіри, %. */
export function rorToConfidence(riskFactor: string | undefined): 90 | 95 | 99 {
    switch (riskFactor) {
        case 'Low': return 90;      // ROR 10%
        case 'High': return 99;     // ROR 1%
        default: return 95;         // 'Moderate', ROR 5%
    }
}

/**
 * P(X ≤ k) для X ~ Bin(n, p) через регуляризовану неповну бета-функцію:
 * P(X ≤ k) = I_{1−p}(n − k, k + 1).
 */
export function binomialCdf(k: number, n: number, p: number): number {
    if (k < 0) return 0;
    if (k >= n || p <= 0) return 1;
    if (p >= 1) return 0;
    return incompleteBeta(n - k, k + 1, 1 - p);
}

/** Межа обсягу, як і в рушіях: далі вибірка втрачає сенс як тест контролю. */
export const ATTRIBUTE_MAX_SAMPLE = 5000;

/**
 * Обсяг вибірки для тесту контролів, біноміальна основа таблиць AICPA
 * (Audit Sampling Guide, додаток A): найменше n, за якого при очікуваній
 * кількості відхилень k = ⌈EDR × n⌉ верхня межа не перевищує TDR, тобто
 * P(X ≤ k; n, TDR) ≤ ROR. Кількість у дужках таблиць - це саме k.
 * Для 5% ROR і TDR 5%: 59 (k = 0), 93 (1), 124 (2), 153 (3), 181 (4).
 *
 * Ставки у відсотках. Кидає помилку, коли EDR ≥ TDR (вибірка не може
 * підтвердити довіру) або обсяг перевищує ATTRIBUTE_MAX_SAMPLE.
 */
export function attributeSampleSize(tdrPct: number, edrPct: number, confidenceLevel: number): { n: number; expectedDeviations: number } {
    const tdr = tdrPct / 100;
    const edr = Math.max(0, edrPct) / 100;
    const alpha = 1 - confidenceLevel / 100;
    if (!(tdr > 0) || edr >= tdr) throw new Error('Expected deviation rate must be below tolerable deviation rate');
    for (let n = 1; n <= ATTRIBUTE_MAX_SAMPLE; n++) {
        // The epsilon keeps 1% × 100 = 1.0000000000000002 from rounding up to 2.
        const k = edr > 0 ? Math.ceil(edr * n - 1e-9) : 0;
        if (k < n && binomialCdf(k, n, tdr) <= alpha) return { n, expectedDeviations: k };
    }
    throw new Error('Attribute sample size exceeds the limit');
}

/**
 * Верхня межа відхилень (однобічна, точна біноміальна): p, за якого
 * P(X ≤ k; n, p) = 1 − C. Та сама основа, що й обсяг: вибірка, спланована на
 * k відхилень, за k знайдених відхилень дає межу не вище TDR.
 */
export function binomialUpperLimit(deviations: number, n: number, confidenceLevel: number): number {
    if (n <= 0) return 1;
    const k = Math.max(0, Math.floor(deviations));
    if (k >= n) return 1;
    const alpha = 1 - confidenceLevel / 100;
    // P(X ≤ k; n, p) спадає за p; бісекція на [0, 1].
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 100; i++) {
        const mid = (lo + hi) / 2;
        if (binomialCdf(k, n, mid) > alpha) lo = mid; else hi = mid;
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
        upper: n > 0 ? binomialUpperLimit(deviations, n, confidenceLevel) * 100 : 100,
        complete: all.length > 0 && n === all.length
    };
}
