/**
 * Stage 9 blind A/B sensitivity validation — config and gate (PART B 6 Stage
 * 9, B8.5/B8.6, PART C E10).
 *
 * This module holds only what is genuinely config/statistics (parallel to
 * `core/stages.ts` for Stage 1-2): the validated `ab.json` structure and the
 * deterministic B8.5 gate. The seeded trial plan (which needs the same
 * no-repeat block ordering as Stage 1) lives in `src/sim/abRunner.ts`,
 * exactly as Stage 1's `buildStagePlan` lives in `src/sim/stageRunner.ts`
 * rather than here — core modules depend on nothing under `src/`.
 *
 * B8.5: "The recommendation is confirmed only if the candidate beats
 * baseline on the composite with CI support across counterbalanced blocks.
 * Otherwise the solver reports 'inconclusive'." The composite is "lower is
 * better" (core/solver.ts `compositeMetrics`), so "candidate beats baseline"
 * is `baselineComposite - candidateComposite > 0` with a 95% Welch interval
 * (same two-sample construction as `core/bias.ts` `compareDirections`,
 * reimplemented here over composite scores rather than directional bias
 * means) that excludes zero on the positive side.
 *
 * Pure module: no DOM, no I/O, no dates.
 */
import abJson from '../ab.json'
import { HITBOX_CONFIG, distancePresetM, type DistancePreset } from './hitboxes'
import { FRONT_FACING_OFFSET_LIMIT_DEG, STAGES_CONFIG } from './stages'
import { targetAngularRadiusDeg, targetHalfExtentM } from './targets'
import { mean, sampleVariance, tCritical95 } from './stats'

export interface AbFlickConfig {
  readonly offsetsDeg: readonly number[]
  readonly trialsPerDirectionPerBucketPerBlock: number
  readonly pitchJitterDeg: number
  readonly distancePreset: DistancePreset
  readonly targetScale: number
}

export interface AbConfig {
  readonly provenance: { readonly status: string; readonly verifiedAt: string; readonly patch: string; readonly note: string }
  readonly flick: AbFlickConfig
  readonly blocksPerCondition: number
  readonly minBlocksForCi: number
}

const raw = abJson as unknown as AbConfig

function assertPositiveInteger(x: number, name: string): void {
  if (!Number.isInteger(x) || x < 1) throw new RangeError(`${name} must be a positive integer`)
}

function assertPositive(x: number, name: string): void {
  if (!Number.isFinite(x) || x <= 0) throw new RangeError(`${name} must be a positive finite number`)
}

function assertNonNegative(x: number, name: string): void {
  if (!Number.isFinite(x) || x < 0) throw new RangeError(`${name} must be a non-negative finite number`)
}

/** Validate the whole AB configuration; returns it unchanged. */
export function validateAbConfig(c: AbConfig): AbConfig {
  if (!Array.isArray(c.flick.offsetsDeg) || c.flick.offsetsDeg.length === 0) {
    throw new RangeError('flick.offsetsDeg must be a non-empty array')
  }
  for (const o of c.flick.offsetsDeg) {
    if (!Number.isFinite(o) || o <= 0 || o >= FRONT_FACING_OFFSET_LIMIT_DEG) {
      throw new RangeError(
        `flick.offsetsDeg entries must stay inside the ${FRONT_FACING_OFFSET_LIMIT_DEG}° forward spawn cone`
      )
    }
  }
  assertPositiveInteger(c.flick.trialsPerDirectionPerBucketPerBlock, 'flick.trialsPerDirectionPerBucketPerBlock')
  assertNonNegative(c.flick.pitchJitterDeg, 'flick.pitchJitterDeg')
  if (!(c.flick.distancePreset in HITBOX_CONFIG.distancePresetsM)) {
    throw new RangeError('flick.distancePreset must be close, mid or far')
  }
  assertPositive(c.flick.targetScale, 'flick.targetScale')
  if (c.flick.targetScale < 0.5 || c.flick.targetScale > 2) {
    throw new RangeError('flick.targetScale must be in 0.5-2 (hitbox scale range)')
  }
  assertPositiveInteger(c.blocksPerCondition, 'blocksPerCondition')
  assertPositiveInteger(c.minBlocksForCi, 'minBlocksForCi')
  if (c.minBlocksForCi < 2) throw new RangeError('minBlocksForCi must be at least 2 (a variance needs n >= 2)')
  if (c.minBlocksForCi > c.blocksPerCondition) {
    throw new RangeError('minBlocksForCi cannot exceed blocksPerCondition (the gate could never fire)')
  }
  return c
}

/** The parsed and validated AB configuration (root ab.json). */
export const AB_CONFIG: AbConfig = validateAbConfig(raw)

/** Target distance in metres for the AB flick battery (same preset as Stage 1 by default). */
export function abDistanceM(): number {
  return distancePresetM(AB_CONFIG.flick.distancePreset)
}

/** Angular target radius (degrees) at the AB battery's distance and scale. */
export function abTargetRadiusDeg(): number {
  return targetAngularRadiusDeg(targetHalfExtentM(AB_CONFIG.flick.targetScale), abDistanceM())
}

/** Active seconds for one full AB run (both conditions, every block) at the shared pacing. */
export function abEstimatedSeconds(): number {
  const cellsPerBlock = AB_CONFIG.flick.offsetsDeg.length * 2 * AB_CONFIG.flick.trialsPerDirectionPerBucketPerBlock
  return cellsPerBlock * AB_CONFIG.blocksPerCondition * 2 * STAGES_CONFIG.pacing.trialSeconds
}

export type AbGateReason = 'insufficient-data' | 'inconclusive' | 'supported' | 'baseline-better'

export interface AbGateResult {
  readonly candidateN: number
  readonly baselineN: number
  readonly candidateMean: number | null
  readonly baselineMean: number | null
  /** baseline mean - candidate mean; positive means the candidate scored lower (better). */
  readonly differenceMean: number | null
  readonly ci95: readonly [number, number] | null
  /** B8.5: true only when the candidate beats baseline with CI support. */
  readonly supported: boolean
  readonly reason: AbGateReason
}

/**
 * B8.5 blind A/B gate over per-block composite scores (lower is better,
 * core/solver.ts `compositeMetrics`). Requires at least `minBlocksForCi`
 * block composites on each side; below that the gate is honestly
 * `insufficient-data` rather than a CI built on too few points. The
 * two-sample Welch construction mirrors `core/bias.ts` `compareDirections`.
 */
export function evaluateAbGate(
  candidateBlockComposites: readonly number[],
  baselineBlockComposites: readonly number[],
  minBlocksForCi: number
): AbGateResult {
  assertPositiveInteger(minBlocksForCi, 'minBlocksForCi')
  const candidateN = candidateBlockComposites.length
  const baselineN = baselineBlockComposites.length
  if (candidateN < minBlocksForCi || baselineN < minBlocksForCi) {
    return {
      candidateN,
      baselineN,
      candidateMean: candidateN === 0 ? null : mean(candidateBlockComposites),
      baselineMean: baselineN === 0 ? null : mean(baselineBlockComposites),
      differenceMean: null,
      ci95: null,
      supported: false,
      reason: 'insufficient-data'
    }
  }
  const candidateMean = mean(candidateBlockComposites)
  const baselineMean = mean(baselineBlockComposites)
  const differenceMean = baselineMean - candidateMean
  const candidateVar = sampleVariance(candidateBlockComposites)
  const baselineVar = sampleVariance(baselineBlockComposites)
  const seC = candidateVar / candidateN
  const seB = baselineVar / baselineN
  const se = Math.sqrt(seC + seB)
  let ci95: readonly [number, number]
  if (se === 0) {
    ci95 = [differenceMean, differenceMean]
  } else {
    const df = (seC + seB) ** 2 / (seC ** 2 / (candidateN - 1) + seB ** 2 / (baselineN - 1))
    const margin = tCritical95(Math.max(1, Math.floor(df))) * se
    ci95 = [differenceMean - margin, differenceMean + margin]
  }
  let reason: AbGateReason
  if (ci95[0] > 0) reason = 'supported'
  else if (ci95[1] < 0) reason = 'baseline-better'
  else reason = 'inconclusive'
  return {
    candidateN,
    baselineN,
    candidateMean,
    baselineMean,
    differenceMean,
    ci95,
    supported: reason === 'supported',
    reason
  }
}
