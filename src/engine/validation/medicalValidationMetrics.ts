/**
 * Pure statistical metrics helpers for offline validation of the medical
 * intelligence engine. Intentionally never computes Brier Score or treats
 * ordinal risk labels / internal 0-100 scores as calibrated probabilities.
 */

export interface WilsonCI {
  point: number;
  low: number;
  high: number;
}

export interface BinaryConfusion {
  tp: number;
  fp: number;
  fn: number;
  tn: number;
}

export interface BinaryClassificationMetrics extends BinaryConfusion {
  n: number;
  positives: number;
  negatives: number;
  predictedPositives: number;
  baseRate: number | null;
  baseRateCI: WilsonCI | null;
  precision: number | null;
  precisionCI: WilsonCI | null;
  recall: number | null;
  recallCI: WilsonCI | null;
  specificity: number | null;
  specificityCI: WilsonCI | null;
  fpr: number | null;
  fnr: number | null;
  balancedAccuracy: number | null;
  lift: number | null;
  sampleStatus: 'ok' | 'baixa_amostra' | 'sem_positivos' | 'sem_negativos' | 'sem_alertas';
}

export interface RiskBandStat {
  band: string;
  n: number;
  events: number;
  eventRate: number | null;
  eventRateCI: WilsonCI | null;
}

export function safeRate(num: number, den: number): number | null {
  if (!Number.isFinite(num) || !Number.isFinite(den) || den <= 0) return null;
  return num / den;
}

/**
 * Wilson score 95% confidence interval for a binomial proportion.
 * Note: Under longitudinal repeated measures (same player/club across rounds),
 * this assumes independent Bernoulli trials and therefore understates true
 * uncertainty. Always report alongside seed/season summaries and non-overlapping
 * windows.
 */
export function wilsonCI(successes: number, trials: number, z = 1.959963984540054): WilsonCI | null {
  if (!Number.isFinite(trials) || trials <= 0 || successes < 0 || successes > trials) {
    return null;
  }
  const p = successes / trials;
  const z2 = z * z;
  const denom = 1 + z2 / trials;
  const center = (p + z2 / (2 * trials)) / denom;
  const half = (z * Math.sqrt((p * (1 - p) + z2 / (4 * trials)) / trials)) / denom;
  return {
    point: p,
    low: Math.max(0, center - half),
    high: Math.min(1, center + half),
  };
}

export function createEmptyConfusion(): BinaryConfusion {
  return { tp: 0, fp: 0, fn: 0, tn: 0 };
}

export function recordConfusion(c: BinaryConfusion, predictedPositive: boolean, actualPositive: boolean): void {
  if (predictedPositive && actualPositive) c.tp += 1;
  else if (predictedPositive && !actualPositive) c.fp += 1;
  else if (!predictedPositive && actualPositive) c.fn += 1;
  else c.tn += 1;
}

export function mergeConfusions(a: BinaryConfusion, b: BinaryConfusion): BinaryConfusion {
  return {
    tp: a.tp + b.tp,
    fp: a.fp + b.fp,
    fn: a.fn + b.fn,
    tn: a.tn + b.tn,
  };
}

export function computeBinaryMetrics(c: BinaryConfusion): BinaryClassificationMetrics {
  const positives = c.tp + c.fn;
  const negatives = c.fp + c.tn;
  const predictedPositives = c.tp + c.fp;
  const n = positives + negatives;

  const baseRate = safeRate(positives, n);
  const precision = safeRate(c.tp, predictedPositives);
  const recall = safeRate(c.tp, positives);
  const specificity = safeRate(c.tn, negatives);
  const fpr = safeRate(c.fp, negatives);
  const fnr = safeRate(c.fn, positives);
  const balancedAccuracy =
    recall !== null && specificity !== null ? (recall + specificity) / 2 : null;
  const lift =
    precision !== null && baseRate !== null && baseRate > 0 ? precision / baseRate : null;

  let sampleStatus: BinaryClassificationMetrics['sampleStatus'] = 'ok';
  if (positives === 0) sampleStatus = 'sem_positivos';
  else if (negatives === 0) sampleStatus = 'sem_negativos';
  else if (predictedPositives === 0) sampleStatus = 'sem_alertas';
  else if (positives < 20 || predictedPositives < 20) sampleStatus = 'baixa_amostra';

  return {
    ...c,
    n,
    positives,
    negatives,
    predictedPositives,
    baseRate,
    baseRateCI: wilsonCI(positives, n),
    precision,
    precisionCI: wilsonCI(c.tp, predictedPositives),
    recall,
    recallCI: wilsonCI(c.tp, positives),
    specificity,
    specificityCI: wilsonCI(c.tn, negatives),
    fpr,
    fnr,
    balancedAccuracy,
    lift,
    sampleStatus,
  };
}

export function computeMeanAndSd(values: number[]): { mean: number | null; sd: number | null; min: number | null; max: number | null } {
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length === 0) return { mean: null, sd: null, min: null, max: null };
  const mean = finite.reduce((s, v) => s + v, 0) / finite.length;
  const variance =
    finite.length > 1
      ? finite.reduce((s, v) => s + (v - mean) * (v - mean), 0) / (finite.length - 1)
      : 0;
  return {
    mean,
    sd: Math.sqrt(variance),
    min: Math.min(...finite),
    max: Math.max(...finite),
  };
}

export function formatPct(value: number | null, digits = 2): string {
  if (value === null || !Number.isFinite(value)) return 'n/d';
  return `${(value * 100).toFixed(digits)}%`;
}

export function formatCI(ci: WilsonCI | null, digits = 2): string {
  if (!ci) return 'n/d';
  return `${(ci.point * 100).toFixed(digits)}% [${(ci.low * 100).toFixed(digits)}%, ${(ci.high * 100).toFixed(digits)}%]`;
}

export function formatRatio(value: number | null, digits = 2): string {
  if (value === null || !Number.isFinite(value)) return 'n/d';
  return `${value.toFixed(digits)}x`;
}
