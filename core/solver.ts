/**
 * The deterministic sensitivity solver (PART B 8 + PART C E2, E6, E16).
 *
 * Everything here is pure arithmetic over measured trials — the LLM never
 * runs before this, and never performs its own statistics (B8 "deterministic,
 * runs before the LLM").
 *
 * Sign convention (E6, tested):
 * - `eAlong = flickDir · (ballisticEndAngle − targetCentreAngle)` is positive
 *   on an overflick for BOTH directions.
 * - Fit `eAlong = offset + gain · mag` per direction and pooled.
 * - `gain > 0` (CI excluding zero) means the ballistic phase travels too far:
 *   the player is overflicking because the sensitivity is too fast, so
 *   `cm360_new = cm360_old · (1 + damping · gain)` (larger cm/360 = slower).
 * - The scoped/ADS multiplier moves the other way at fixed base sensitivity
 *   (degrees per count are proportional to sens · mult): an overflick lowers
 *   the multiplier, `mult_new = mult_old / (1 + damping · gain)`. The base
 *   solver and the multiplier solver are separate functions; a multiplier
 *   update can never return a base-sensitivity change (B8.4).
 *
 * Pool routing (B8.4 + E2): scoped weapons (Operator/Marshal/Outlaw) feed the
 * scoped pool only; ADS weapons (Phantom/Vandal/Spectre/Warden) feed the ADS
 * pool; no-zoom weapons (Ghost) and every hipfire trial feed the base pool.
 * `poolForWeapon` is the single classification point; callers route trials
 * into pools and never mix them.
 *
 * The first update is damped by 0.5 (B8.2) because the player adapts to the
 * new setting; later updates use the full gain. Bracketing (B8.3) evaluates
 * gains at the current and ±15% cm/360 and reports both the zero crossing of
 * the gain and the best composite score. Stage 9's blind A/B validation is
 * not built in this milestone, so convergence can report
 * "needs-ab-validation" — the honest state until M9 (recorded in
 * docs/CHANGELOG.md).
 *
 * Pure module: no DOM, no I/O, no dates.
 */
import { effectiveExclusion, type BiasTrial } from './bias'
import { robustFit } from './regression'
import { mean } from './stats'
import { roundToValorantPrecision, sensFromCm, SENS_MAX, SENS_MIN, type RoundedSens } from './sensitivity'
import type { SolverConfig, SolverNormalization, SolverWeights } from './stages'
import { weaponByName } from './weapons'

/** A flick trial with the extra fields the composite score needs (B8.3). */
export interface SolverTrial extends BiasTrial {
  readonly headshot: boolean
  readonly submovementCount: number
  readonly timeToClickMs: number
}

/** Solver-side validity: the E11 exclusion record plus the composite fields. */
export function isUsableSolverTrial(trial: SolverTrial): boolean {
  if (effectiveExclusion(trial) !== null) return false
  if (!Number.isFinite(trial.submovementCount) || trial.submovementCount < 0) return false
  if (!Number.isFinite(trial.timeToClickMs) || trial.timeToClickMs < 0) return false
  return true
}

export type GainFitDirection = 'left' | 'right' | 'pooled'

export interface DirectionGain {
  readonly direction: GainFitDirection
  /** Valid trials in this fit. */
  readonly n: number
  /** Theil-Sen slope (gain error); null when fewer than two distinct offsets. */
  readonly slope: number | null
  readonly intercept: number | null
  readonly slopeCi95: readonly [number, number] | null
  readonly distinctX: number
  /** E11-style gate: n >= min, and the slope CI excludes zero. */
  readonly reliable: boolean
  readonly overflick: boolean
  readonly underflick: boolean
}

export type AsymmetryVerdict = 'symmetric' | 'significant' | 'insufficient-data'

export interface GainFit {
  readonly left: DirectionGain
  readonly right: DirectionGain
  readonly pooled: DirectionGain
  /**
   * Non-overlap of the two 95% slope intervals — a conservative test. E6:
   * when it fires, do not average a real L/R difference into one sens change.
   */
  readonly asymmetry: AsymmetryVerdict
}

function emptyGain(direction: GainFitDirection): DirectionGain {
  return {
    direction,
    n: 0,
    slope: null,
    intercept: null,
    slopeCi95: null,
    distinctX: 0,
    reliable: false,
    overflick: false,
    underflick: false
  }
}

function fitDirection(
  points: ReadonlyArray<readonly [number, number]>,
  direction: GainFitDirection,
  config: SolverConfig
): DirectionGain {
  const n = points.length
  const distinctX = new Set(points.map((p) => p[0])).size
  if (n < 2 || distinctX < 2) {
    return { ...emptyGain(direction), n, distinctX }
  }
  const fit = robustFit(points, { seed: config.seed, resamples: config.bootstrapResamples })
  const ci = fit.slopeCi95
  const reliable = n >= config.minValidPerDirection && ci !== null && (ci[0] > 0 || ci[1] < 0)
  return {
    direction,
    n,
    slope: fit.slope,
    intercept: fit.intercept,
    slopeCi95: ci,
    distinctX: fit.distinctX,
    reliable,
    overflick: reliable && fit.slope > 0,
    underflick: reliable && fit.slope < 0
  }
}

function collectPoints(trials: readonly SolverTrial[], direction: 'left' | 'right' | null): Array<readonly [number, number]> {
  const points: Array<readonly [number, number]> = []
  for (const trial of trials) {
    if (direction !== null && trial.direction !== direction) continue
    if (!isUsableSolverTrial(trial)) continue
    points.push([trial.intendedAngleDeg, trial.ballisticErrorDeg] as const)
  }
  return points
}

/**
 * Per-direction and pooled gain fits with bootstrap CIs. `asymmetry` compares
 * the two directional intervals; "insufficient-data" means at least one side
 * is not reliable, in which case no asymmetry claim is made at all.
 */
export function fitGains(trials: readonly SolverTrial[], config: SolverConfig): GainFit {
  const left = fitDirection(collectPoints(trials, 'left'), 'left', config)
  const right = fitDirection(collectPoints(trials, 'right'), 'right', config)
  const pooled = fitDirection(collectPoints(trials, null), 'pooled', config)
  let asymmetry: AsymmetryVerdict = 'insufficient-data'
  if (left.reliable && right.reliable && left.slopeCi95 !== null && right.slopeCi95 !== null) {
    const [aLo, aHi] = left.slopeCi95
    const [bLo, bHi] = right.slopeCi95
    asymmetry = aHi < bLo || bHi < aLo ? 'significant' : 'symmetric'
  }
  return { left, right, pooled, asymmetry }
}

function dampingFor(updatesSoFar: number, config: SolverConfig): number {
  return updatesSoFar === 0 ? config.firstUpdateDamping : 1
}

function assertUpdateInputs(currentCm360: number, dpi: number, updatesSoFar: number): void {
  if (!Number.isFinite(currentCm360) || currentCm360 <= 0) {
    throw new RangeError('currentCm360 must be a positive finite number')
  }
  if (!Number.isFinite(dpi) || dpi <= 0) throw new RangeError('dpi must be a positive finite number')
  if (!Number.isInteger(updatesSoFar) || updatesSoFar < 0) {
    throw new RangeError('updatesSoFar must be a non-negative integer')
  }
}

export type SolverUpdateStatus = 'ok' | 'insufficient-data' | 'no-significant-gain' | 'asymmetric' | 'out-of-range'

export interface SolverUpdate {
  readonly status: SolverUpdateStatus
  readonly pool: 'base'
  /** Pooled gain actually used (or reported when no update applies). */
  readonly gain: number | null
  readonly damping: number
  readonly currentCm360: number
  readonly candidateCm360: number | null
  /** In-game sensitivity at this DPI for the candidate (unrounded). */
  readonly sens: number | null
  /** The value to enter, with its post-rounding cm/360 and error (E5). */
  readonly rounded: RoundedSens | null
  readonly recommended: boolean
}

export interface BaseUpdateInput {
  readonly currentCm360: number
  readonly dpi: number
  readonly gains: GainFit
  readonly config: SolverConfig
  /** 0 for the first update (damped by config.firstUpdateDamping). */
  readonly updatesSoFar: number
}

/**
 * B8.2 candidate update for the base (hipfire) sensitivity. Refuses to move
 * when the pooled gain is not significant, when the two directions differ
 * significantly (E6), or when the result leaves the sensitivity field range.
 * An out-of-range candidate is still reported so the UI can clamp with a
 * reason rather than silently.
 */
export function updateBaseSensitivity(input: BaseUpdateInput): SolverUpdate {
  assertUpdateInputs(input.currentCm360, input.dpi, input.updatesSoFar)
  const damping = dampingFor(input.updatesSoFar, input.config)
  const pooled = input.gains.pooled
  const gain = pooled.slope
  const base: Omit<SolverUpdate, 'status' | 'candidateCm360' | 'sens' | 'rounded' | 'recommended'> = {
    pool: 'base',
    gain,
    damping,
    currentCm360: input.currentCm360
  }
  if (gain === null || pooled.slopeCi95 === null || pooled.n < input.config.minValidPerDirection) {
    return { ...base, status: 'insufficient-data', candidateCm360: null, sens: null, rounded: null, recommended: false }
  }
  const [ciLow, ciHigh] = pooled.slopeCi95
  if (!(ciLow > 0 || ciHigh < 0)) {
    return { ...base, status: 'no-significant-gain', candidateCm360: null, sens: null, rounded: null, recommended: false }
  }
  if (input.gains.asymmetry === 'significant') {
    return { ...base, status: 'asymmetric', candidateCm360: null, sens: null, rounded: null, recommended: false }
  }
  const candidateCm360 = input.currentCm360 * (1 + damping * gain)
  if (!Number.isFinite(candidateCm360) || candidateCm360 <= 0) {
    return { ...base, status: 'out-of-range', candidateCm360: null, sens: null, rounded: null, recommended: false }
  }
  const sens = sensFromCm(input.dpi, candidateCm360)
  const inRange = sens >= SENS_MIN && sens <= SENS_MAX
  // Only an in-range sensitivity is rounded: the rounding helper legitimately
  // rejects values that collapse to zero, and a value outside the field can
  // never be entered, so it carries no displayable rounded form.
  const rounded = inRange ? roundToValorantPrecision(sens, input.dpi) : null
  return {
    ...base,
    status: inRange ? 'ok' : 'out-of-range',
    candidateCm360,
    sens,
    rounded,
    recommended: inRange
  }
}

export type MultiplierUpdateStatus = 'ok' | 'insufficient-data' | 'no-significant-gain' | 'asymmetric' | 'invalid-multiplier'

export interface MultiplierUpdate {
  readonly status: MultiplierUpdateStatus
  readonly oldMultiplier: number
  readonly gain: number | null
  readonly damping: number
  readonly candidateMultiplier: number | null
  readonly recommended: boolean
}

export interface MultiplierUpdateInput {
  readonly oldMultiplier: number
  readonly gains: GainFit
  readonly config: SolverConfig
  readonly updatesSoFar: number
}

/**
 * B8.4 scoped/ADS multiplier update. `mult_new = mult_old / (1 + damping ·
 * gain)`; an overflick (gain > 0) lowers the multiplier. This function cannot
 * express a base-sensitivity change — that is the structural guarantee that a
 * scoped result never alters hipfire sens.
 */
export function updateScopedMultiplier(input: MultiplierUpdateInput): MultiplierUpdate {
  if (!Number.isFinite(input.oldMultiplier) || input.oldMultiplier <= 0) {
    throw new RangeError('oldMultiplier must be a positive finite number')
  }
  if (!Number.isInteger(input.updatesSoFar) || input.updatesSoFar < 0) {
    throw new RangeError('updatesSoFar must be a non-negative integer')
  }
  const damping = dampingFor(input.updatesSoFar, input.config)
  const pooled = input.gains.pooled
  const gain = pooled.slope
  const base: Omit<MultiplierUpdate, 'status' | 'candidateMultiplier' | 'recommended'> = {
    oldMultiplier: input.oldMultiplier,
    gain,
    damping
  }
  if (gain === null || pooled.slopeCi95 === null || pooled.n < input.config.minValidPerDirection) {
    return { ...base, status: 'insufficient-data', candidateMultiplier: null, recommended: false }
  }
  const [ciLow, ciHigh] = pooled.slopeCi95
  if (!(ciLow > 0 || ciHigh < 0)) {
    return { ...base, status: 'no-significant-gain', candidateMultiplier: null, recommended: false }
  }
  if (input.gains.asymmetry === 'significant') {
    return { ...base, status: 'asymmetric', candidateMultiplier: null, recommended: false }
  }
  const candidateMultiplier = input.oldMultiplier / (1 + damping * gain)
  if (!Number.isFinite(candidateMultiplier) || candidateMultiplier <= 0) {
    return { ...base, status: 'invalid-multiplier', candidateMultiplier: null, recommended: false }
  }
  return { ...base, status: 'ok', candidateMultiplier, recommended: true }
}

/**
 * E3 "keep my scoped feel": when only the base sensitivity changes, the
 * multiplier that preserves the scoped degrees per count is
 * `oldSens · oldMult / newSens`. Surfaced by the multiplier wizard; it is a
 * conversion, not a recommendation.
 */
export function keepScopedFeelMultiplier(oldSens: number, oldMultiplier: number, newSens: number): number {
  for (const [value, name] of [
    [oldSens, 'oldSens'],
    [oldMultiplier, 'oldMultiplier'],
    [newSens, 'newSens']
  ] as const) {
    if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${name} must be a positive finite number`)
  }
  return (oldSens * oldMultiplier) / newSens
}

export interface CompositeMetrics {
  readonly n: number
  readonly headshotRate: number
  readonly meanAbsBallisticErrorRadii: number
  readonly meanSubmovementCount: number
  readonly meanTimeToClickMs: number
  /** Weighted 0-1 score; lower is better. */
  readonly composite: number
}

function clamp01(x: number): number {
  if (!Number.isFinite(x)) throw new RangeError('composite input must be finite')
  // Every input is a rate, a magnitude or a duration divided by a positive
  // normalisation divisor, so only the upper bound is reachable; the finite
  // check above already rejects the division-overflow case.
  return Math.min(1, x)
}

/**
 * B8.3 composite score over one condition. Each input is divided by its
 * configured normalisation divisor and clamped to [0, 1] before weighting, so
 * the score is unit-free and comparable across conditions. Lower is better.
 */
export function compositeMetrics(
  trials: readonly SolverTrial[],
  weights: SolverWeights,
  normalization: SolverNormalization
): CompositeMetrics | null {
  const valid = trials.filter(isUsableSolverTrial)
  if (valid.length === 0) return null
  const headshots = valid.filter((t) => t.headshot).length
  const headshotRate = headshots / valid.length
  const meanAbsError = mean(valid.map((t) => Math.abs(t.ballisticErrorDeg) / t.targetRadiusDeg))
  const meanSubmovements = mean(valid.map((t) => t.submovementCount))
  const meanTime = mean(valid.map((t) => t.timeToClickMs))
  const composite =
    weights.headshotRate * clamp01(1 - headshotRate) +
    weights.ballisticError * clamp01(meanAbsError / normalization.ballisticErrorRadii) +
    weights.submovementCount * clamp01(meanSubmovements / normalization.submovementCount) +
    weights.timeToClick * clamp01(meanTime / normalization.timeToClickMs)
  return {
    n: valid.length,
    headshotRate,
    meanAbsBallisticErrorRadii: meanAbsError,
    meanSubmovementCount: meanSubmovements,
    meanTimeToClickMs: meanTime,
    composite
  }
}

export interface BracketCondition {
  readonly cm360: number
  readonly trials: readonly SolverTrial[]
}

export interface BracketEvaluation {
  readonly cm360: number
  readonly gains: GainFit
  readonly composite: CompositeMetrics | null
}

export interface BracketResult {
  /** Evaluations sorted by cm360 ascending. */
  readonly evaluations: readonly BracketEvaluation[]
  /** Interpolated cm/360 where the pooled signed gain crosses zero. */
  readonly zeroCrossingCm360: number | null
  /** The tested cm/360 with the lowest composite (null when none scored). */
  readonly bestByCompositeCm360: number | null
  /** Index into `evaluations` of the best composite. */
  readonly bestIndex: number | null
}

/** The three B8.3 sensitivities: slower (+factor cm/360), current, faster. */
export interface BracketSensitivities {
  readonly slowerCm360: number
  readonly currentCm360: number
  readonly fasterCm360: number
}

export function bracketSensitivities(currentCm360: number, factor: number): BracketSensitivities {
  if (!Number.isFinite(currentCm360) || currentCm360 <= 0) {
    throw new RangeError('currentCm360 must be a positive finite number')
  }
  if (!Number.isFinite(factor) || factor <= 0 || factor >= 1) {
    throw new RangeError('factor must be in (0, 1)')
  }
  return {
    slowerCm360: currentCm360 * (1 + factor),
    currentCm360,
    fasterCm360: currentCm360 * (1 - factor)
  }
}

/**
 * B8.3 bracketing: fit the gain at each tested sensitivity, locate the zero
 * crossing of the signed gain, and pick the tested point with the lowest
 * composite. Requires at least two distinct conditions.
 */
export function bracketingSearch(
  conditions: readonly BracketCondition[],
  config: SolverConfig,
  weights: SolverWeights,
  normalization: SolverNormalization
): BracketResult {
  if (conditions.length < 2) throw new RangeError('bracketingSearch requires at least two conditions')
  const seen = new Set<number>()
  for (const condition of conditions) {
    if (!Number.isFinite(condition.cm360) || condition.cm360 <= 0) {
      throw new RangeError('condition cm360 must be a positive finite number')
    }
    if (seen.has(condition.cm360)) throw new RangeError('condition cm360 values must be distinct')
    seen.add(condition.cm360)
  }
  const evaluations = conditions
    .map((c) => ({ cm360: c.cm360, gains: fitGains(c.trials, config), composite: compositeMetrics(c.trials, weights, normalization) }))
    .sort((a, b) => a.cm360 - b.cm360)

  let zeroCrossingCm360: number | null = null
  for (let i = 0; i < evaluations.length - 1; i++) {
    const a = evaluations[i] as BracketEvaluation
    const b = evaluations[i + 1] as BracketEvaluation
    const ga = a.gains.pooled.slope
    const gb = b.gains.pooled.slope
    if (ga === null || gb === null) continue
    if (ga === 0) {
      zeroCrossingCm360 = a.cm360
      break
    }
    if (gb === 0) {
      zeroCrossingCm360 = b.cm360
      break
    }
    if (Math.sign(ga) !== Math.sign(gb)) {
      zeroCrossingCm360 = a.cm360 + ((0 - ga) * (b.cm360 - a.cm360)) / (gb - ga)
      break
    }
  }

  let bestIndex: number | null = null
  let bestScore = Number.POSITIVE_INFINITY
  for (let i = 0; i < evaluations.length; i++) {
    const composite = (evaluations[i] as BracketEvaluation).composite
    if (composite === null) continue
    if (composite.composite < bestScore) {
      bestScore = composite.composite
      bestIndex = i
    }
  }
  return {
    evaluations,
    zeroCrossingCm360,
    bestByCompositeCm360: bestIndex === null ? null : (evaluations[bestIndex] as BracketEvaluation).cm360,
    bestIndex
  }
}

export interface ConvergenceResult {
  readonly relativeDiff: number
  readonly converged: boolean
  readonly reason: 'converged' | 'needs-ab-validation' | 'still-moving'
}

/**
 * B8.6 convergence: two consecutive updates within 1.5% cm/360 AND the blind
 * A/B test supports the candidate. Stage 9 is not built in this milestone, so
 * a numerically converged pair reports `needs-ab-validation` unless the caller
 * supplies `abSupported` (M9 will).
 */
export function checkConvergence(
  previousCm360: number,
  nextCm360: number,
  abSupported: boolean,
  config: SolverConfig
): ConvergenceResult {
  if (!Number.isFinite(previousCm360) || previousCm360 <= 0) {
    throw new RangeError('previousCm360 must be a positive finite number')
  }
  if (!Number.isFinite(nextCm360) || nextCm360 <= 0) throw new RangeError('nextCm360 must be a positive finite number')
  const relativeDiff = Math.abs(nextCm360 - previousCm360) / previousCm360
  const within = relativeDiff < config.convergenceRelativeDiff
  if (!within) return { relativeDiff, converged: false, reason: 'still-moving' }
  if (!abSupported) return { relativeDiff, converged: false, reason: 'needs-ab-validation' }
  return { relativeDiff, converged: true, reason: 'converged' }
}

/** Solver pool a weapon's trials belong to (B8.4 + E2). */
export type SolverPoolId = 'base' | 'ads' | 'scoped'

/**
 * Classify a weapon into its solver pool. Unknown names return null — the
 * caller must never guess a pool for a weapon it does not have data for.
 */
export function poolForWeapon(weaponName: string): SolverPoolId | null {
  const spec = weaponByName(weaponName)
  if (spec === null) return null
  if (spec.zoom.type === 'scoped') return 'scoped'
  if (spec.zoom.type === 'ads') return 'ads'
  return 'base'
}
