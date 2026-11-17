/**
 * CPI-audit math (PART B 3.2).
 *
 * Procedure: the user moves the mouse a measured physical distance (e.g.
 * 20 cm) against a ruler; the app reports the raw counts received. Counts
 * are accumulated as the per-event Euclidean path length hypot(dx, dy),
 * which equals the moved distance along the path for a straight move and is
 * the honest total for slightly curved ones. Repeated three times; the mean
 * and spread are shown.
 *
 * Decision rule (verbatim B3.2): "If real CPI deviates more than 2% from
 * nominal" — strictly greater than 2% — "all calculations use the measured
 * CPI and the UI says so."
 *
 * These functions are pure and part of the 100%-coverage core.
 */

export interface CpiTrial {
  /** Raw counts received over the move (path length, per-event hypot sum). */
  counts: number
  /** The measured physical distance in centimetres. */
  cm: number
}

export interface CpiTrialResult {
  /** Counts per inch for this trial. */
  cpi: number
  /** The physical distance in inches. */
  inches: number
}

export interface CpiAuditResult {
  /** Per-trial CPI values in trial order. */
  trials: CpiTrialResult[]
  /** Arithmetic mean CPI over the trials. */
  meanCpi: number
  /** Sample standard deviation of the per-trial CPI values. */
  stdDevCpi: number
  /** Max−min spread of the per-trial CPI values. */
  spreadCpi: number
  /** |meanCpi − nominal| / nominal × 100. */
  deviationPercent: number
  /**
   * True when deviationPercent is strictly greater than `tolerancePercent`
   * (default 2): all calculations must then use the measured CPI.
   */
  useMeasuredCpi: boolean
}

const CM_PER_INCH = 2.54

/** Counts-per-inch for one trial. */
export function trialCpi(trial: CpiTrial): CpiTrialResult {
  if (!Number.isFinite(trial.counts) || trial.counts < 0) {
    throw new RangeError('counts must be a non-negative finite number')
  }
  if (!Number.isFinite(trial.cm) || trial.cm <= 0) {
    throw new RangeError('cm must be a positive finite number')
  }
  const inches = trial.cm / CM_PER_INCH
  return { cpi: trial.counts / inches, inches }
}

/**
 * Summarize the three (or more) audit trials against the nominal DPI.
 * `tolerancePercent` defaults to 2 per B3.2 ("more than 2%").
 */
export function summarizeCpiAudit(trials: CpiTrial[], nominalCpi: number, tolerancePercent = 2): CpiAuditResult {
  if (!Array.isArray(trials) || trials.length === 0) {
    throw new RangeError('at least one trial is required')
  }
  if (!Number.isFinite(nominalCpi) || nominalCpi <= 0) {
    throw new RangeError('nominalCpi must be a positive finite number')
  }
  if (!Number.isFinite(tolerancePercent) || tolerancePercent < 0) {
    throw new RangeError('tolerancePercent must be a non-negative finite number')
  }
  const results = trials.map(trialCpi)
  const values = results.map((r) => r.cpi)
  const mean = values.reduce((a, b) => a + b, 0) / values.length
  // Sample standard deviation (n−1 denominator); 1 for a single trial.
  const variance =
    values.length > 1
      ? values.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / (values.length - 1)
      : 0
  const stdDev = Math.sqrt(variance)
  const spread = Math.max(...values) - Math.min(...values)
  const deviationPercent = (Math.abs(mean - nominalCpi) / nominalCpi) * 100
  return {
    trials: results,
    meanCpi: mean,
    stdDevCpi: stdDev,
    spreadCpi: spread,
    deviationPercent,
    useMeasuredCpi: deviationPercent > tolerancePercent
  }
}

/**
 * The CPI all calculations must use: the measured mean when the audit
 * deviation exceeds the tolerance, the nominal value otherwise.
 */
export function effectiveCpi(audit: CpiAuditResult, nominalCpi: number): number {
  return audit.useMeasuredCpi ? audit.meanCpi : nominalCpi
}

/**
 * Total raw counts received for a captured move: the per-event Euclidean
 * path length. `count` samples from parallel dx/dy arrays (e.g. a drained
 * ring-buffer batch). For a straight move this equals the moved distance;
 * for a slightly curved one it is the honest path total.
 */
export function countsFromDeltas(dx: ArrayLike<number>, dy: ArrayLike<number>, count: number): number {
  if (count < 0 || count > dx.length || count > dy.length) {
    throw new RangeError('count out of bounds for the delta arrays')
  }
  let total = 0
  for (let i = 0; i < count; i++) {
    total += Math.hypot(dx[i] as number, dy[i] as number)
  }
  return total
}
