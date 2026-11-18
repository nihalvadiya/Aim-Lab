/**
 * Stage 1-2 structure and planning (PART B 6, B8, E7 + E16 time budget).
 *
 * All constants come from the root `stages.json`, whose values are app
 * STARTING DEFAULTS per PART A.2 item 15 (validated by simulation in
 * tests/core/stages.spec.ts and recorded in docs/CHANGELOG.md) except the
 * structure the spec fixes: Stage 1 offsets {10,20,35,55,80,110}°, Stage 2
 * offsets 1°-6°, >= 20 valid trials per direction per bucket (E7), ~90 s
 * blocks and a 25-minute session cap.
 *
 * Pure module: no DOM, no I/O, no dates. Pure planning functions only.
 */
import stagesJson from '../stages.json'
import { HITBOX_CONFIG, EYE_HEIGHT_M, angularSizeDeg, distancePresetM, type DistancePreset } from './hitboxes'

export const STAGE_IDS = ['stage1', 'stage2'] as const
export type StageId = (typeof STAGE_IDS)[number]

/** Analysis thresholds for the per-trial velocity-profile decomposition. */
export interface FlickAnalysisConfig {
  readonly onsetSpeedDegPerSec: number
  readonly stopSpeedDegPerSec: number
  readonly stopHoldMs: number
  readonly submovementSpeedDegPerSec: number
}

export interface StageDefinition {
  readonly id: StageId
  readonly name: string
  readonly offsetsDeg: readonly number[]
  readonly trialsPerDirectionPerBucket: number
  readonly pitchJitterDeg: number
  readonly distancePreset: DistancePreset
  readonly targetScale: number
}

export interface WarmupDefinition {
  readonly offsetsDeg: readonly number[]
  readonly trialsPerDirectionPerBucket: number
  readonly pitchJitterDeg: number
  readonly distancePreset: DistancePreset
  readonly targetScale: number
}

export interface PacingConfig {
  readonly trialSeconds: number
  readonly trialTimeoutSeconds: number
  readonly blockCapSeconds: number
  readonly sessionCapMinutes: number
  readonly misClickWindowMs: number
}

export interface FatigueConfig {
  readonly windowTrials: number
  readonly varianceRatio: number
  readonly minTrials: number
}

export interface SolverWeights {
  readonly headshotRate: number
  readonly ballisticError: number
  readonly submovementCount: number
  readonly timeToClick: number
}

/**
 * Divisors that map each composite input onto 0-1 before weighting (B8.3).
 * They are documented starting defaults: a mean |ballistic error| of one
 * target radius, four submovements and one second to click each score 1.0.
 */
export interface SolverNormalization {
  readonly ballisticErrorRadii: number
  readonly submovementCount: number
  readonly timeToClickMs: number
}

export interface SolverConfig {
  readonly bracketFactor: number
  readonly firstUpdateDamping: number
  readonly convergenceRelativeDiff: number
  readonly minValidPerDirection: number
  readonly bootstrapResamples: number
  readonly seed: number
  readonly weights: SolverWeights
  readonly normalization: SolverNormalization
}

export interface BiasConfig {
  readonly preciseRadii: number
  readonly clearRadii: number
}

export interface StagesConfig {
  readonly provenance: { readonly status: string; readonly verifiedAt: string; readonly patch: string; readonly note: string }
  readonly pacing: PacingConfig
  readonly warmup: WarmupDefinition
  readonly stages: readonly StageDefinition[]
  readonly analysis: { readonly stage1: FlickAnalysisConfig; readonly stage2: FlickAnalysisConfig }
  readonly fatigue: FatigueConfig
  readonly solver: SolverConfig
  readonly bias: BiasConfig
}

const raw = stagesJson as unknown as StagesConfig

function isPositiveFinite(x: number): boolean {
  return Number.isFinite(x) && x > 0
}

function assertPositive(x: number, name: string): void {
  if (!isPositiveFinite(x)) throw new RangeError(`${name} must be a positive finite number`)
}

function assertNonNegative(x: number, name: string): void {
  if (!Number.isFinite(x) || x < 0) throw new RangeError(`${name} must be a non-negative finite number`)
}

function assertPositiveInteger(x: number, name: string): void {
  if (!Number.isInteger(x) || x < 1) throw new RangeError(`${name} must be a positive integer`)
}

function validateOffsets(offsets: readonly number[], name: string): void {
  if (!Array.isArray(offsets) || offsets.length === 0) throw new RangeError(`${name} must be a non-empty array`)
  for (const o of offsets) {
    // Horizontal offsets may exceed 90 degrees (Stage 1 includes 110 degrees);
    // the bound is only that the target is not behind the player (> 180).
    if (!Number.isFinite(o) || o <= 0 || o > 180) throw new RangeError(`${name} entries must be degrees in (0, 180]`)
  }
}

function validateAnalysis(a: FlickAnalysisConfig, name: string): void {
  assertPositive(a.onsetSpeedDegPerSec, `${name}.onsetSpeedDegPerSec`)
  assertPositive(a.stopSpeedDegPerSec, `${name}.stopSpeedDegPerSec`)
  assertNonNegative(a.stopHoldMs, `${name}.stopHoldMs`)
  assertPositive(a.submovementSpeedDegPerSec, `${name}.submovementSpeedDegPerSec`)
  if (a.stopSpeedDegPerSec >= a.onsetSpeedDegPerSec) {
    throw new RangeError(`${name}.stopSpeedDegPerSec must be below onsetSpeedDegPerSec`)
  }
  if (a.submovementSpeedDegPerSec <= a.stopSpeedDegPerSec) {
    throw new RangeError(`${name}.submovementSpeedDegPerSec must exceed stopSpeedDegPerSec`)
  }
}

/** Validate the whole stage configuration; returns it unchanged. */
export function validateStagesConfig(c: StagesConfig): StagesConfig {
  assertPositive(c.pacing.trialSeconds, 'pacing.trialSeconds')
  assertPositive(c.pacing.trialTimeoutSeconds, 'pacing.trialTimeoutSeconds')
  assertPositive(c.pacing.blockCapSeconds, 'pacing.blockCapSeconds')
  assertPositive(c.pacing.sessionCapMinutes, 'pacing.sessionCapMinutes')
  assertNonNegative(c.pacing.misClickWindowMs, 'pacing.misClickWindowMs')
  if (c.pacing.trialTimeoutSeconds <= c.pacing.trialSeconds) {
    throw new RangeError('pacing.trialTimeoutSeconds must exceed trialSeconds')
  }
  validateOffsets(c.warmup.offsetsDeg, 'warmup.offsetsDeg')
  assertPositiveInteger(c.warmup.trialsPerDirectionPerBucket, 'warmup.trialsPerDirectionPerBucket')
  assertNonNegative(c.warmup.pitchJitterDeg, 'warmup.pitchJitterDeg')
  if (!(c.warmup.distancePreset in HITBOX_CONFIG.distancePresetsM)) {
    throw new RangeError('warmup.distancePreset must be close, mid or far')
  }
  if (c.warmup.targetScale < 0.5 || c.warmup.targetScale > 2) {
    throw new RangeError('warmup.targetScale must be in 0.5-2 (hitbox scale range)')
  }
  if (!Array.isArray(c.stages) || c.stages.length !== STAGE_IDS.length) {
    throw new RangeError(`stages must contain exactly ${STAGE_IDS.length} entries`)
  }
  for (const id of STAGE_IDS) {
    const stage = c.stages.find((s) => s.id === id)
    if (stage === undefined) throw new RangeError(`stages must contain "${id}"`)
    validateOffsets(stage.offsetsDeg, `${id}.offsetsDeg`)
    assertPositiveInteger(stage.trialsPerDirectionPerBucket, `${id}.trialsPerDirectionPerBucket`)
    assertNonNegative(stage.pitchJitterDeg, `${id}.pitchJitterDeg`)
    assertPositive(stage.targetScale, `${id}.targetScale`)
    if (stage.targetScale < 0.5 || stage.targetScale > 2) {
      throw new RangeError(`${id}.targetScale must be in 0.5-2 (hitbox scale range)`)
    }
    if (!(stage.distancePreset in HITBOX_CONFIG.distancePresetsM)) {
      throw new RangeError(`${id}.distancePreset must be close, mid or far`)
    }
  }
  validateAnalysis(c.analysis.stage1, 'analysis.stage1')
  validateAnalysis(c.analysis.stage2, 'analysis.stage2')
  assertPositiveInteger(c.fatigue.windowTrials, 'fatigue.windowTrials')
  if (c.fatigue.windowTrials < 2) throw new RangeError('fatigue.windowTrials must be at least 2')
  assertPositive(c.fatigue.varianceRatio, 'fatigue.varianceRatio')
  if (c.fatigue.varianceRatio <= 1) throw new RangeError('fatigue.varianceRatio must exceed 1')
  assertPositiveInteger(c.fatigue.minTrials, 'fatigue.minTrials')
  if (c.fatigue.minTrials < 2 * c.fatigue.windowTrials) {
    throw new RangeError('fatigue.minTrials must be at least twice the window')
  }
  assertPositive(c.solver.bracketFactor, 'solver.bracketFactor')
  if (c.solver.bracketFactor >= 1) throw new RangeError('solver.bracketFactor must be below 1')
  assertNonNegative(c.solver.firstUpdateDamping, 'solver.firstUpdateDamping')
  if (c.solver.firstUpdateDamping > 1) throw new RangeError('solver.firstUpdateDamping must be at most 1')
  assertPositive(c.solver.convergenceRelativeDiff, 'solver.convergenceRelativeDiff')
  assertPositiveInteger(c.solver.minValidPerDirection, 'solver.minValidPerDirection')
  assertPositiveInteger(c.solver.bootstrapResamples, 'solver.bootstrapResamples')
  if (!Number.isInteger(c.solver.seed) || c.solver.seed < 0) throw new RangeError('solver.seed must be a non-negative integer')
  const w = c.solver.weights
  for (const [key, value] of Object.entries(w)) assertNonNegative(value, `solver.weights.${key}`)
  const sum = w.headshotRate + w.ballisticError + w.submovementCount + w.timeToClick
  if (Math.abs(sum - 1) > 1e-9) throw new RangeError('solver.weights must sum to 1')
  assertPositive(c.solver.normalization.ballisticErrorRadii, 'solver.normalization.ballisticErrorRadii')
  assertPositive(c.solver.normalization.submovementCount, 'solver.normalization.submovementCount')
  assertPositive(c.solver.normalization.timeToClickMs, 'solver.normalization.timeToClickMs')
  assertNonNegative(c.bias.preciseRadii, 'bias.preciseRadii')
  assertNonNegative(c.bias.clearRadii, 'bias.clearRadii')
  if (c.bias.preciseRadii >= c.bias.clearRadii) {
    throw new RangeError('bias.preciseRadii must be below bias.clearRadii')
  }
  return c
}

/** The parsed and validated stage configuration (root stages.json). */
export const STAGES_CONFIG: StagesConfig = validateStagesConfig(raw)

/** Definition of one scored stage. */
export function stageDefinition(id: StageId): StageDefinition {
  const stage = STAGES_CONFIG.stages.find((s) => s.id === id)
  if (stage === undefined) throw new RangeError(`unknown stage "${String(id)}"`)
  return stage
}

/** Per-stage velocity-profile analysis thresholds. */
export function analysisConfigFor(id: StageId): FlickAnalysisConfig {
  return STAGES_CONFIG.analysis[id]
}

/** Warm-up definition (unscored block before Stage 1 in every session). */
export function warmupDefinition(): WarmupDefinition {
  return STAGES_CONFIG.warmup
}

/** Target distance preset in metres for a stage. */
export function stageDistanceM(id: StageId): number {
  return distancePresetM(stageDefinition(id).distancePreset)
}

/** Distance in metres for the warm-up block. */
export function warmupDistanceM(): number {
  return distancePresetM(STAGES_CONFIG.warmup.distancePreset)
}

/**
 * Target radius (degrees) for a stage: the configured head radius scaled by
 * the global hitbox scale (B1.5) and the stage's target scale, seen at the
 * stage distance. This is the unit of the "target-radius" endpoint error
 * (0 = centre, +/-1 = edge of head).
 */
export function stageTargetRadiusDeg(id: StageId): number {
  const stage = stageDefinition(id)
  const radiusM = HITBOX_CONFIG.bot.head.radiusM * HITBOX_CONFIG.scaleFactor * stage.targetScale
  return angularSizeDeg(radiusM, distancePresetM(stage.distancePreset)) / 2
}

/** Target radius (degrees) for the warm-up block. */
export function warmupTargetRadiusDeg(): number {
  const w = STAGES_CONFIG.warmup
  const radiusM = HITBOX_CONFIG.bot.head.radiusM * HITBOX_CONFIG.scaleFactor * w.targetScale
  return angularSizeDeg(radiusM, distancePresetM(w.distancePreset)) / 2
}

/**
 * Spawn-view pitch (degrees) for a standing bot at `distanceM` with the
 * given target scale: the direction from the eye to the head centre when the
 * bot stands on the floor. The crosshair resets to this pitch at every trial,
 * so a head-size target appears where a real enemy's head would be while the
 * randomly jittered pitch offset is measured from a consistent reference
 * (the pitch offsets themselves are the plan's jitter).
 *
 * Positive = looking up. With the shipped geometry the head centre is below
 * the 1.65 m eye line, so this is a small negative angle (≈ -0.23° at 25 m).
 */
export function stageSpawnPitchDeg(distanceM: number, targetScale: number): number {
  if (!Number.isFinite(distanceM) || distanceM <= 0) {
    throw new RangeError('distanceM must be a positive finite number')
  }
  if (!Number.isFinite(targetScale) || targetScale <= 0) {
    throw new RangeError('targetScale must be a positive finite number')
  }
  const headCenterY = HITBOX_CONFIG.bot.head.centerYM * HITBOX_CONFIG.scaleFactor * targetScale
  return Math.atan2(headCenterY - EYE_HEIGHT_M, distanceM) * (180 / Math.PI)
}

/** Trials in one condition of a stage: buckets x 2 directions x repeats. */
export function stageTrialCount(id: StageId): number {
  const stage = stageDefinition(id)
  return stage.offsetsDeg.length * 2 * stage.trialsPerDirectionPerBucket
}

/** Trials in the unscored warm-up block. */
export function warmupTrialCount(): number {
  const w = STAGES_CONFIG.warmup
  return w.offsetsDeg.length * 2 * w.trialsPerDirectionPerBucket
}

/** Largest number of trials that fits inside the block cap at the pacing. */
export function blockTrialCount(): number {
  return Math.max(1, Math.floor(STAGES_CONFIG.pacing.blockCapSeconds / STAGES_CONFIG.pacing.trialSeconds))
}

/** Block sizes for a trial count (last block may be shorter; never over cap). */
export function planBlocks(trials: number): number[] {
  assertPositiveInteger(trials, 'trials')
  const perBlock = blockTrialCount()
  const blocks: number[] = []
  let left = trials
  while (left > 0) {
    const size = Math.min(perBlock, left)
    blocks.push(size)
    left -= size
  }
  return blocks
}

/** Active seconds a stage's trials take at the configured pacing. */
export function estimatedStageSeconds(id: StageId): number {
  return stageTrialCount(id) * STAGES_CONFIG.pacing.trialSeconds
}

/** Active seconds the warm-up block takes at the configured pacing. */
export function estimatedWarmupSeconds(): number {
  return warmupTrialCount() * STAGES_CONFIG.pacing.trialSeconds
}

export interface SessionBudget {
  /** Scored condition trial counts that make up the session. */
  readonly conditions: ReadonlyArray<{ readonly stageId: StageId; readonly trials: number }>
  /** Warm-up trials (once per session). */
  readonly warmupTrials: number
  /** Total trials in the session including the warm-up. */
  readonly trials: number
  /** Active seconds at the configured pacing (no breaks counted). */
  readonly activeSeconds: number
  /** The session cap in seconds. */
  readonly capSeconds: number
  /** True when the active time fits inside the session cap (E7). */
  readonly withinCap: boolean
}

/**
 * E7 time budget: compute a session from configured trial counts and check
 * it against the 25-minute cap. A "condition" is one full pass of a stage at
 * one sensitivity; Stage 1's bracketing search needs three of them.
 */
export function sessionBudget(stageIds: readonly StageId[]): SessionBudget {
  const conditions = stageIds.map((stageId) => ({ stageId, trials: stageTrialCount(stageId) }))
  const scored = conditions.reduce((sum, c) => sum + c.trials, 0)
  const warmupTrials = warmupTrialCount()
  const activeSeconds = (scored + warmupTrials) * STAGES_CONFIG.pacing.trialSeconds
  const capSeconds = STAGES_CONFIG.pacing.sessionCapMinutes * 60
  return {
    conditions,
    warmupTrials,
    trials: scored + warmupTrials,
    activeSeconds,
    capSeconds,
    withinCap: activeSeconds <= capSeconds
  }
}

/** Throws when a configured session would exceed the 25-minute cap (E7/E16). */
export function assertSessionWithinCap(stageIds: readonly StageId[]): SessionBudget {
  const budget = sessionBudget(stageIds)
  if (!budget.withinCap) {
    throw new RangeError(
      `configured session ${budget.activeSeconds.toFixed(0)} s exceeds the ${budget.capSeconds} s cap; split it across sessions`
    )
  }
  return budget
}
