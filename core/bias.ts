/**
 * Bias pooling, exclusions, left/right bias labels and fatigue detection
 * (PART B 6 "trial design rules", PART B 7, PART C E11 and E13).
 *
 * The rules implemented here are the ones the spec fixes:
 * - E11: "n >= 30" is evaluated on the POOLED valid trials per direction per
 *   condition after exclusions; the result always carries `n`, `nExcluded`,
 *   the exclusion reasons and the CI.
 * - E13: the mean signed ballistic error is reported in degrees, in
 *   target-radius units and as a percentage of intended distance; a label is
 *   only declared with the E11 rule, and the spread (SD) is reported
 *   separately from the bias.
 * - B6: rising error variance within a session flags fatigue and the late
 *   trials are discounted (E11 names them among the exclusions). This module
 *   reports WHICH trials to discount; the runner applies it before the
 *   solver run, so every consumer sees the same exclusion record.
 *
 * Exclusion reasons are the E11 list plus the two trial-validity states the
 * runner produces: `no-response` (the trial timed out with no click) and
 * `invalid` (a structurally unusable record — never produced by the runner,
 * recorded so a corrupt persisted trial cannot silently enter a fit).
 *
 * `minValidTrials` is passed in rather than read here so that the same
 * pooling function serves both the E11 rule (30) and any future stage with a
 * different floor. The config default lives in `stages.json` /
 * `core/stages.ts` (`solver.minValidPerDirection`).
 *
 * Pure module: no DOM, no I/O, no dates.
 */
import { mean, meanCi95, sampleVariance, tCritical95 } from './stats'
import type { BiasConfig, FatigueConfig } from './stages'

/** Every exclusion reason a trial can carry (E11 + runner validity states). */
export const EXCLUSION_REASONS = ['sensor-saturation', 'fatigue', 'mis-click', 'no-response', 'invalid'] as const
export type ExclusionReason = (typeof EXCLUSION_REASONS)[number]

/** One trial, reduced to the fields the bias model needs. */
export interface BiasTrial {
  readonly direction: 'left' | 'right'
  /** Magnitude of the target offset from the spawn crosshair, in degrees. */
  readonly intendedAngleDeg: number
  /** E6 signed error along the flick direction: > 0 overflick, < 0 underflick. */
  readonly ballisticErrorDeg: number
  /** Angular radius of the head at the trial's distance, in degrees. */
  readonly targetRadiusDeg: number
  /** Signed vertical endpoint error in degrees (+ above the target). */
  readonly endpointErrorDegY: number
  /** Exclusion recorded by the runner; null means the trial is a candidate. */
  readonly exclusion: ExclusionReason | null
}

/** Counts per exclusion reason (always all keys, so tool output is stable). */
export type ExclusionCounts = Record<ExclusionReason, number>

export function emptyExclusionCounts(): ExclusionCounts {
  return { 'sensor-saturation': 0, fatigue: 0, 'mis-click': 0, 'no-response': 0, invalid: 0 }
}

function isPositiveFinite(x: number): boolean {
  return Number.isFinite(x) && x > 0
}

/**
 * The exclusion actually in force for a trial. A runner-recorded exclusion
 * wins; otherwise a structurally unusable numeric record is `invalid` so it
 * can never enter a fit. This is the single definition shared by the bias
 * model and the solver (E11: both must report the same exclusion record).
 */
export function effectiveExclusion(trial: BiasTrial): ExclusionReason | null {
  if (trial.exclusion !== null) return trial.exclusion
  if (!isPositiveFinite(trial.intendedAngleDeg)) return 'invalid'
  if (!Number.isFinite(trial.ballisticErrorDeg)) return 'invalid'
  if (!isPositiveFinite(trial.targetRadiusDeg)) return 'invalid'
  if (!Number.isFinite(trial.endpointErrorDegY)) return 'invalid'
  return null
}

/** True when the trial contributes to a fit (no exclusion of any kind). */
export function isUsableTrial(trial: BiasTrial): boolean {
  return effectiveExclusion(trial) === null
}

/** Bias labels of E13 (plus the honest "cannot say" verdict of B7). */
export type BiasLabel =
  | 'precise'
  | 'slight-overflick'
  | 'slight-underflick'
  | 'clear-overflick'
  | 'clear-underflick'
  | 'no-reliable-bias'

export interface DirectionalBias {
  readonly direction: 'left' | 'right'
  /** Valid trials after exclusions (the E11 n). */
  readonly n: number
  readonly nExcluded: number
  readonly exclusionCounts: ExclusionCounts
  readonly meanErrorDeg: number
  readonly meanErrorRadii: number
  readonly meanErrorPercent: number
  readonly meanIntendedAngleDeg: number
  /** Spread (SD) is reported separately from the bias (E13). */
  readonly spreadRadii: number
  readonly spreadDeg: number
  readonly spreadPercent: number
  /** 95% CI of the mean signed error, in radii and degrees; null when n = 0. */
  readonly ci95Radii: readonly [number, number] | null
  readonly ci95Deg: readonly [number, number] | null
  /** True when the CI contains zero (or when n = 0, where nothing is known). */
  readonly includesZero: boolean
  /** E11 gate: n >= min AND the CI excludes zero. */
  readonly reliable: boolean
  readonly label: BiasLabel
  /** True only for the four over/under labels (a declared bias, not "precise"). */
  readonly biasDeclared: boolean
  /**
   * Additional valid trials that would make the CI exclude zero IF the true
   * bias equals the observed mean, never fewer than needed to reach the E11
   * n gate (B7 "how many more trials would resolve it"). 0 when already
   * reliable or already precise. The t value is taken at the current n, which
   * makes the estimate slightly conservative.
   */
  readonly additionalTrialsNeeded: number
}

/** Zero-filled directional result (n = 0), so callers never branch on null. */
function emptyDirectionalBias(direction: 'left' | 'right', counts: ExclusionCounts, minValidTrials: number): DirectionalBias {
  return {
    direction,
    n: 0,
    nExcluded: counts['sensor-saturation'] + counts.fatigue + counts['mis-click'] + counts['no-response'] + counts.invalid,
    exclusionCounts: counts,
    meanErrorDeg: 0,
    meanErrorRadii: 0,
    meanErrorPercent: 0,
    meanIntendedAngleDeg: 0,
    spreadRadii: 0,
    spreadDeg: 0,
    spreadPercent: 0,
    ci95Radii: null,
    ci95Deg: null,
    includesZero: true,
    reliable: false,
    label: 'no-reliable-bias',
    biasDeclared: false,
    additionalTrialsNeeded: minValidTrials
  }
}

function labelFor(meanRadii: number, includesZero: boolean, nEnough: boolean, config: BiasConfig): BiasLabel {
  if (!nEnough) return 'no-reliable-bias'
  const absMean = Math.abs(meanRadii)
  if (!includesZero) {
    if (absMean < config.preciseRadii) return 'precise'
    if (absMean <= config.clearRadii) return meanRadii > 0 ? 'slight-overflick' : 'slight-underflick'
    return meanRadii > 0 ? 'clear-overflick' : 'clear-underflick'
  }
  // A CI that contains zero cannot support a bias. It can still show that
  // the estimate sits inside the "precise" band (E13's first definition).
  return absMean < config.preciseRadii ? 'precise' : 'no-reliable-bias'
}

/**
 * Trials that would resolve the CI under the observed effect size, combined
 * with the E11 n gate. For the t-based CI to exclude zero the standard error
 * must satisfy t·sd/sqrt(n) < |mean|, i.e. n > (t·sd/|mean|)². A zero observed
 * spread already excludes zero, so only the gate remains. A zero observed
 * mean has no finite n that makes the interval exclude zero, so only the gate
 * applies there too. The t value is evaluated at the current n (conservative:
 * it only shrinks as n grows).
 */
function additionalTrialsFor(meanRadii: number, sd: number, n: number, minValidTrials: number): number {
  const gate = Math.max(0, minValidTrials - n)
  if (sd === 0 || meanRadii === 0) return gate
  const t = tCritical95(Math.max(1, Math.floor(Math.max(n, 1)) - 1))
  const needed = Math.ceil(((t * sd) / Math.abs(meanRadii)) ** 2)
  return Math.max(gate, needed - n)
}

/**
 * Pool the valid trials of one direction into the E11/E13 report. Trials of
 * the other direction are ignored (callers route them explicitly).
 */
export function poolDirection(
  trials: readonly BiasTrial[],
  direction: 'left' | 'right',
  config: BiasConfig,
  minValidTrials: number
): DirectionalBias {
  if (!Number.isInteger(minValidTrials) || minValidTrials < 1) {
    throw new RangeError('minValidTrials must be a positive integer')
  }
  const counts = emptyExclusionCounts()
  const errorsDeg: number[] = []
  const radii: number[] = []
  const percents: number[] = []
  const intended: number[] = []
  for (const trial of trials) {
    if (trial.direction !== direction) continue
    const exclusion = effectiveExclusion(trial)
    if (exclusion !== null) {
      counts[exclusion]++
      continue
    }
    errorsDeg.push(trial.ballisticErrorDeg)
    radii.push(trial.ballisticErrorDeg / trial.targetRadiusDeg)
    percents.push((trial.ballisticErrorDeg / trial.intendedAngleDeg) * 100)
    intended.push(trial.intendedAngleDeg)
  }
  const n = radii.length
  if (n === 0) return emptyDirectionalBias(direction, counts, minValidTrials)

  const ci = meanCi95(radii)
  const meanRadii = ci.mean
  const includesZero = ci.ciLow <= 0 && ci.ciHigh >= 0
  const nEnough = n >= minValidTrials
  const reliable = nEnough && !includesZero
  const label = labelFor(meanRadii, includesZero, nEnough, config)
  const means = meanCi95(percents)
  const degPerRadius = meanRadiiToDeg(radii, errorsDeg)
  const biasDeclared = label === 'slight-overflick' || label === 'slight-underflick' || label === 'clear-overflick' || label === 'clear-underflick'
  const needsMore = reliable || label === 'precise'
  return {
    direction,
    n,
    nExcluded: counts['sensor-saturation'] + counts.fatigue + counts['mis-click'] + counts['no-response'] + counts.invalid,
    exclusionCounts: counts,
    meanErrorDeg: mean(errorsDeg),
    meanErrorRadii: meanRadii,
    meanErrorPercent: means.mean,
    meanIntendedAngleDeg: mean(intended),
    spreadRadii: ci.sd,
    spreadDeg: ci.sd * degPerRadius,
    spreadPercent: means.sd,
    ci95Radii: [ci.ciLow, ci.ciHigh],
    ci95Deg: [ci.ciLow * degPerRadius, ci.ciHigh * degPerRadius],
    includesZero,
    reliable,
    label,
    biasDeclared,
    additionalTrialsNeeded: needsMore ? 0 : additionalTrialsFor(meanRadii, ci.sd, n, minValidTrials)
  }
}

/**
 * Mean degrees per radius across the pooled trials. The pooled condition uses
 * one target scale and distance, so this is the single conversion factor
 * between radii and degrees; it is averaged rather than assumed so a mixed
 * pool (only ever stage 1, per E7) cannot silently mis-scale the CI.
 */
function meanRadiiToDeg(radii: readonly number[], errorsDeg: readonly number[]): number {
  let sum = 0
  let count = 0
  for (let i = 0; i < radii.length; i++) {
    const r = radii[i] as number
    if (r !== 0) {
      sum += (errorsDeg[i] as number) / r
      count++
    }
  }
  return count === 0 ? 1 : sum / count
}

export interface AsymmetryResult {
  /** left mean - right mean, in target-radius units. */
  readonly differenceRadii: number
  readonly ci95Radii: readonly [number, number] | null
  readonly significant: boolean
  readonly label: 'symmetric' | 'significant-asymmetry' | 'insufficient-data'
}

/**
 * Welch comparison of the two directional means. Declares asymmetry only when
 * both directions satisfy the E11 gate AND the Welch 95% interval excludes
 * zero. The df is floored before the t lookup, which widens the interval
 * slightly (conservative).
 */
export function compareDirections(
  left: DirectionalBias,
  right: DirectionalBias,
  minValidTrials: number
): AsymmetryResult {
  const difference = left.meanErrorRadii - right.meanErrorRadii
  if (left.n < minValidTrials || right.n < minValidTrials || left.n < 2 || right.n < 2) {
    return { differenceRadii: difference, ci95Radii: null, significant: false, label: 'insufficient-data' }
  }
  const seL = left.spreadRadii ** 2 / left.n
  const seR = right.spreadRadii ** 2 / right.n
  const se = Math.sqrt(seL + seR)
  if (se === 0) {
    const significant = difference !== 0
    return {
      differenceRadii: difference,
      ci95Radii: [difference, difference],
      significant,
      label: significant ? 'significant-asymmetry' : 'symmetric'
    }
  }
  const df = (seL + seR) ** 2 / (seL ** 2 / (left.n - 1) + seR ** 2 / (right.n - 1))
  const t = tCritical95(Math.max(1, Math.floor(df)))
  const margin = t * se
  const significant = Math.abs(difference) > margin
  return {
    differenceRadii: difference,
    ci95Radii: [difference - margin, difference + margin],
    significant,
    label: significant ? 'significant-asymmetry' : 'symmetric'
  }
}

export interface BiasSummary {
  readonly left: DirectionalBias
  readonly right: DirectionalBias
  readonly asymmetry: AsymmetryResult
  readonly totalValid: number
  readonly totalExcluded: number
}

/** Both directions plus the L/R asymmetry test, from one condition's trials. */
export function summarizeBias(
  trials: readonly BiasTrial[],
  config: BiasConfig,
  minValidTrials: number
): BiasSummary {
  const left = poolDirection(trials, 'left', config, minValidTrials)
  const right = poolDirection(trials, 'right', config, minValidTrials)
  return {
    left,
    right,
    asymmetry: compareDirections(left, right, minValidTrials),
    totalValid: left.n + right.n,
    totalExcluded: left.nExcluded + right.nExcluded
  }
}

export interface FatigueResult {
  /** True when there were enough valid trials to evaluate the trend. */
  readonly evaluated: boolean
  readonly degraded: boolean
  readonly firstVarianceRadii: number
  readonly lastVarianceRadii: number
  /** last / first; Infinity when the first window has zero variance and the last does not. */
  readonly ratio: number | null
  /** Indices (into the input array) of late trials to discount as `fatigue`. */
  readonly discountedIndices: readonly number[]
}

/**
 * B6 fatigue guard: compare the ballistic-error variance of the first window
 * with the last window of the valid trials (chronological input order).
 * "Rising error variance" is precisely `last / first > varianceRatio`.
 * Requires `minTrials` valid trials; the last window is discounted, which the
 * caller applies as exclusion reason `fatigue` before any solver run.
 */
export function analyzeFatigue(trials: readonly BiasTrial[], config: FatigueConfig): FatigueResult {
  if (!Number.isInteger(config.windowTrials) || config.windowTrials < 2) {
    throw new RangeError('fatigue.windowTrials must be an integer >= 2')
  }
  if (!(config.varianceRatio > 1)) throw new RangeError('fatigue.varianceRatio must exceed 1')
  if (!Number.isInteger(config.minTrials) || config.minTrials < 2 * config.windowTrials) {
    throw new RangeError('fatigue.minTrials must be at least twice the window')
  }
  const validIndices: number[] = []
  const radii: number[] = []
  for (let i = 0; i < trials.length; i++) {
    const trial = trials[i] as BiasTrial
    if (!isUsableTrial(trial)) continue
    validIndices.push(i)
    radii.push(trial.ballisticErrorDeg / trial.targetRadiusDeg)
  }
  if (validIndices.length < config.minTrials) {
    return {
      evaluated: false,
      degraded: false,
      firstVarianceRadii: 0,
      lastVarianceRadii: 0,
      ratio: null,
      discountedIndices: []
    }
  }
  const w = config.windowTrials
  const first = radii.slice(0, w)
  const last = radii.slice(radii.length - w)
  const firstVariance = sampleVariance(first)
  const lastVariance = sampleVariance(last)
  const ratio = firstVariance === 0 ? (lastVariance === 0 ? 1 : Number.POSITIVE_INFINITY) : lastVariance / firstVariance
  const degraded = ratio > config.varianceRatio
  return {
    evaluated: true,
    degraded,
    firstVarianceRadii: firstVariance,
    lastVarianceRadii: lastVariance,
    ratio,
    discountedIndices: degraded ? validIndices.slice(validIndices.length - w) : []
  }
}

/**
 * Apply fatigue discounting to a chronological trial list: returns a copy in
 * which the discounted trials carry `exclusion: 'fatigue'` (an already-set
 * exclusion is never overwritten).
 */
export function applyFatigueDiscount<T extends BiasTrial>(trials: readonly T[], fatigue: FatigueResult): T[] {
  if (!fatigue.degraded) return [...trials]
  const set = new Set(fatigue.discountedIndices)
  return trials.map((trial, i) => {
    if (!set.has(i) || trial.exclusion !== null) return trial
    return { ...trial, exclusion: 'fatigue' as const } as T
  })
}

/** Exclusion counts over every trial, both directions (tool-output helper). */
export function countExclusions(trials: readonly BiasTrial[]): ExclusionCounts {
  const counts = emptyExclusionCounts()
  for (const trial of trials) {
    const exclusion = effectiveExclusion(trial)
    if (exclusion !== null) counts[exclusion]++
  }
  return counts
}
