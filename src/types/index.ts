
export type SamplingMethod = 'StopOrGo' | 'MUS' | 'Attribute' | 'Random' | 'FixedRandom' | 'Systematic' | 'CVS' | 'Benford' | 'Pareto' | 'Percentile' | 'Grubbs' | 'RiskAssessment';
export type CVSSubMethod = 'MeanPerUnit' | 'Difference' | 'Ratio';
export type AnomalyMethod = 'ModifiedZ' | 'None';
export type Language = 'en' | 'ua';

export interface GlobalSettings {
  // Date and number formatting are not settings: they follow the operating
  // system's locale (see utils/locale.ts), so what is shown on screen, what is
  // read on import and what is written on export can never disagree.
  language: Language;
  /**
   * Holidays used by the RiskAssessment method. Entries are 'MM-DD' (recurring)
   * or 'YYYY-MM-DD' (a single date). See utils/holidays.ts.
   */
  holidays: string[];
}

export interface ColumnIndices {
  id: number;
  date: number;
  amount: number;
}

export interface TransactionItem {
  id: string | number;
  amount: number;
  date: string; // Stored strictly as YYYY-MM-DD
  originalRow: any[];
  // For sampling results
  isKeyItem?: boolean;
  isSampled?: boolean;
  cumulativeValue?: number; // For MUS
}

export interface GoogleConfig {
  clientId: string;
  apiKey: string;
}

export interface SamplingConfig {
  method: SamplingMethod;
  cvsSubMethod?: CVSSubMethod;
  anomalyMethod: AnomalyMethod;
  confidenceLevel: 70 | 80 | 90 | 95 | 99;
  tolerableMisstatement: number; // Performance Materiality
  expectedMisstatement: number; // Amount (for CVS)
  expectedErrorRate?: number; // Percent 0-10 (for MUS)
  
  // Attribute Sampling specific
  tolerableDeviationRate?: number; // TDR (3-20%)
  expectedDeviationRate?: number; // EDR (0-4%)
  
  clearlyTrivialThreshold: number; // Items below this are ignored
  riskFactor: 'High' | 'Moderate' | 'Low';
  seed?: number; // For reproducibility
  
  // New Params for additional methods
  fixedSampleSize?: number; // For Fixed Random
  systematicStep?: number; // For Systematic: step k between selected items; start derives from seed
  percentileCount?: number; // e.g. 5 for Top 5% / Bottom 5%
  paretoCoverage?: number; // e.g. 80 for Pareto
  grubbsAlpha?: number; // e.g. 0.05
  stopOrGoInitialSize?: number; // Stage 1
  stopOrGoExpansionSize?: number; // Stage 2
  benfordSampleSize?: number; // Sample size for Benford anomalies
  isolationTrees?: number; // For Isolation Forest (Legacy/Removed, kept in interface just in case or can be removed)

  // Risk Assessment Specific
  riskClosingDays?: number;
  riskRandomCount?: number;
  riskWeekend?: boolean;
  riskHoliday?: boolean;
  // Upper limit on the sample drawn by the criteria (0 = no limit).
  riskMaxByCriteria?: number;
  // Derive the number of random control items from the non-risk pool size.
  riskRandomAuto?: boolean;
  /** Holidays copied from global settings at run time (see utils/holidays.ts). */
  holidays?: string[];
}

export interface ValidationResult {
  isValid: boolean;
  errors: string[];
  totalValue: number;
  itemCount: number;
  negativeCount: number;
  zeroCount: number; // New: Track zero value items
  duplicateCount: number; // New: Track duplicate IDs
}

export interface SampledItem extends TransactionItem {
  bookValue: number;
  auditedValue: number | ''; 
  difference: number;
  tainting: number;
  selectionReason?: string; // Generalized reason
  anomalyScore?: number; // For Isolation Forest / Grubbs G-Score
  comments?: string; // Auditor comments
}

// New Interface for Benford Analysis Details
export interface DigitStat {
  digit: number;
  count: number;
  actualProp: number;
  expectedProp: number;
  diffProp: number;
  zScore: number;
  isAnomaly: boolean; // Z > 1.96
  direction: 'over' | 'under';
}

export interface BenfordStats {
  digits: DigitStat[];
  mad: number;
  madInterpretation: 'Close' | 'Acceptable' | 'Marginal' | 'Nonconformity';
  chiSquare: number;
  isChiSqSignificant: boolean; // > 15.507
}

export interface SamplingResult {
  populationSize: number;
  populationValue: number;
  trivialCount: number;
  /** Sum of the moduli of the trivial items, the same basis as populationValue. */
  trivialValue: number;
  /**
   * Credit entries taken out of the value-based population (ISA 530 / AICPA:
   * monetary selection assumes a growing cumulative sum). They are examined in
   * full rather than sampled, and are not part of populationSize/populationValue.
   * RiskAssessment leaves negatives in the pool, so these are empty there.
   */
  negativeCount?: number;
  negativeValue?: number;
  negativeItems?: SampledItem[];
  areTrivialExcluded: boolean;
  sampleSize: number;
  sampleValue: number;
  samplingInterval: number;
  keyItems: SampledItem[];
  samplingItems: SampledItem[];
  excludedItems?: TransactionItem[]; // Items below CTT
  projectedMisstatement: number;
  upperMisstatementBound: number;
  // How many population items each enabled risk criterion matched. Reported
  // next to the criteria so the description cannot drift from the selection.
  riskCriteriaHits?: { weekend: number; holiday: number; closing: number };
  // How many of those matches actually entered the sample, per criterion, and
  // the totals behind the coverage figure shown in the calculation card.
  riskCriteriaSelected?: { weekend: number; holiday: number; closing: number };
  riskMatchedTotal?: number;
  statisticalStats?: {
    mean: number;
    stdDev: number;
    threshold: number;
    median?: number;
    mad?: number;
  };
  benfordStats?: BenfordStats;
  /** Grubbs test statistics for the untouched population (see statistics/grubbs.ts). */
  grubbsStats?: {
    testedCount: number;
    mean: number;
    sd: number;
    firstG: number;
    criticalValue: number;
    alpha: number;
    truncated: boolean;
  };
}

export interface ProjectState {
  version: string;
  timestamp: string;
  settings: GlobalSettings;
  config: SamplingConfig;
  population: TransactionItem[];
  results: SamplingResult | null;
  sourceHeaders: string[];
  columnIndices: ColumnIndices;
}

/**
 * Елемент генеральної сукупності
 */
export interface PopulationItem {
  id: string;
  bookValue: number;      // Облікова вартість
  auditValue?: number;    // Аудиторська вартість (після перевірки)
  description?: string;
  stratum?: string;       // Для стратифікованої вибірки
}

/**
 * Параметри вибірки
 */
export interface SamplingParams {
  population: PopulationItem[];
  tolerableMisstatement: number; // PM - Допустиме викривлення
  confidenceLevel: number;       // Рівень довіри (0.90, 0.95, 0.99)
  expectedError?: number;        // Очікувана помилка
  seed?: number;                 // Seed для відтворюваності
}

/**
 * Типи методів вибірки
 */
export type SamplingMethodType =
  | 'MUS'
  | 'RANDOM'
  | 'ATTRIBUTE'
  | 'STOP_OR_GO'
  | 'CVS'
  | 'CLUSTER'
  | 'BENFORD'
  | 'PARETO'
  | 'PERCENTILE';

/**
 * Аудиторський слід
 */
export interface AuditTrailEntry {
  id: string;
  timestamp: Date;
  action: string;
  method: SamplingMethodType;
  parameters: Record<string, unknown>;
  result: unknown;
  userId?: string;
}