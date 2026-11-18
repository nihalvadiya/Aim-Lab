/**
 * Stage 8 spray transfer runner (PART B 6 Stage 8, B5.3).
 *
 * The engine is complete but deliberately has no data to run on: a weapon is
 * planned only when weapons.json marks its recoil pattern verified AND a
 * verified pattern is supplied for it. With the shipped roster the plan is
 * empty and the screen explains why. No recoil path is fabricated.
 */
import stage8Json from '../../stage8.json'
import { HITBOX_CONFIG, angularSizeDeg } from '../../core/hitboxes'
import { stageSpawnPitchDeg } from '../../core/stages'
import {
  computeSprayMetrics,
  eligibleSprayWeapons,
  sprayWeaponStatuses,
  type SprayMetrics,
  type SprayWeaponStatus,
  type VerifiedSprayPattern
} from '../../core/spray'
import { WEAPONS_CONFIG, type WeaponSpec } from '../../core/weapons'

export interface SprayStageDefinition {
  readonly id: 'stage8'
  readonly name: string
  readonly weapons: readonly string[]
  readonly trialsPerWeapon: number
  readonly shotsPerTrial: number
  readonly fireIntervalMs: number
  readonly targetDistanceM: number
  readonly targetScale: number
  readonly interTrialMs: number
}

export interface SprayConfig {
  readonly provenance: { readonly status: string; readonly verifiedAt: string; readonly patch: string; readonly note: string }
  readonly stage: SprayStageDefinition
  readonly blockCapSeconds: number
  readonly sessionCapMinutes: number
}

function assertPositive(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${name} must be a positive finite number`)
}

function assertPositiveInteger(value: number, name: string): void {
  if (!Number.isInteger(value) || value < 1) throw new RangeError(`${name} must be a positive integer`)
}

export function validateSprayConfig(c: SprayConfig): SprayConfig {
  const s = c.stage
  if (s.id !== 'stage8') throw new RangeError('stage.id must be stage8')
  if (!Array.isArray(s.weapons) || s.weapons.length === 0) throw new RangeError('stage.weapons must not be empty')
  assertPositiveInteger(s.trialsPerWeapon, 'stage.trialsPerWeapon')
  assertPositiveInteger(s.shotsPerTrial, 'stage.shotsPerTrial')
  assertPositive(s.fireIntervalMs, 'stage.fireIntervalMs')
  assertPositive(s.targetDistanceM, 'stage.targetDistanceM')
  if (!Number.isFinite(s.targetScale) || s.targetScale < 0.5 || s.targetScale > 2) {
    throw new RangeError('stage.targetScale must be in 0.5-2')
  }
  assertPositive(c.blockCapSeconds, 'blockCapSeconds')
  assertPositive(c.sessionCapMinutes, 'sessionCapMinutes')
  const blockMs = s.trialsPerWeapon * s.shotsPerTrial * s.fireIntervalMs
  if (blockMs / 1000 > c.blockCapSeconds) throw new RangeError('a spray block exceeds blockCapSeconds')
  return c
}

export const SPRAY_CONFIG: SprayConfig = validateSprayConfig(stage8Json as unknown as SprayConfig)

export class SprayUnavailableError extends Error {
  readonly statuses: readonly SprayWeaponStatus[]
  constructor(reason: string, statuses: readonly SprayWeaponStatus[]) {
    super(reason)
    this.name = 'SprayUnavailableError'
    this.statuses = statuses
  }
}

/** Eligibility for the roster named in stage8.json, with reasons. */
export function stageSprayStatuses(
  weapons: readonly WeaponSpec[] = WEAPONS_CONFIG.weapons,
  config: SprayConfig = SPRAY_CONFIG
): SprayWeaponStatus[] {
  const roster = config.stage.weapons
    .map((name) => weapons.find((weapon) => weapon.name === name))
    .filter((weapon): weapon is WeaponSpec => weapon !== undefined)
  return sprayWeaponStatuses(roster)
}

export interface SprayTrialSpec {
  readonly index: number
  readonly blockIndex: number
  readonly blockTrialIndex: number
  readonly weapon: string
  readonly pattern: VerifiedSprayPattern
  readonly shots: number
  readonly fireIntervalMs: number
  readonly distanceM: number
  readonly targetScale: number
  readonly spawnYawDeg: number
  readonly spawnPitchDeg: number
  readonly targetRadiusDeg: number
}

export interface SprayBlockSpec {
  readonly index: number
  readonly weapon: string
  readonly firstTrialIndex: number
  readonly trialCount: number
}

export interface SprayPlan {
  readonly stageId: 'stage8'
  readonly seed: number
  readonly trials: readonly SprayTrialSpec[]
  readonly blocks: readonly SprayBlockSpec[]
  readonly eligibleWeapons: readonly string[]
  readonly unavailableReason: string | null
}

/**
 * Build a plan from the roster + supplied verified patterns. The only way to
 * get a non-empty plan is for both the weapon flag and a verified pattern to
 * exist; a mismatch is reported, never repaired.
 */
export function buildSprayPlan(
  seed: number,
  config: SprayConfig,
  weapons: readonly WeaponSpec[] = WEAPONS_CONFIG.weapons,
  patterns: readonly VerifiedSprayPattern[] = []
): SprayPlan {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffff_ffff) {
    throw new RangeError('seed must be an unsigned 32-bit integer')
  }
  const statuses = stageSprayStatuses(weapons, config)
  const eligible = eligibleSprayWeapons(
    config.stage.weapons
      .map((name) => weapons.find((weapon) => weapon.name === name))
      .filter((weapon): weapon is WeaponSpec => weapon !== undefined)
  )
  const trials: SprayTrialSpec[] = []
  const blocks: SprayBlockSpec[] = []
  const basePitch = stageSpawnPitchDeg(config.stage.targetDistanceM, config.stage.targetScale)
  const radiusM = HITBOX_CONFIG.bot.head.radiusM * HITBOX_CONFIG.scaleFactor * config.stage.targetScale
  const radiusDeg = angularSizeDeg(radiusM, config.stage.targetDistanceM) / 2
  let index = 0
  for (const weapon of config.stage.weapons) {
    if (!eligible.includes(weapon)) continue
    const pattern = patterns.find((candidate) => candidate.weapon === weapon && candidate.verified)
    if (pattern === undefined) continue
    const firstTrialIndex = index
    for (let trial = 0; trial < config.stage.trialsPerWeapon; trial++) {
      trials.push({
        index,
        blockIndex: blocks.length,
        blockTrialIndex: trial,
        weapon,
        pattern,
        shots: config.stage.shotsPerTrial,
        fireIntervalMs: config.stage.fireIntervalMs,
        distanceM: config.stage.targetDistanceM,
        targetScale: config.stage.targetScale,
        spawnYawDeg: 0,
        spawnPitchDeg: basePitch,
        targetRadiusDeg: radiusDeg
      })
      index++
    }
    blocks.push({ index: blocks.length, weapon, firstTrialIndex, trialCount: config.stage.trialsPerWeapon })
  }
  const missingPatterns = eligible.filter((weapon) => !patterns.some((pattern) => pattern.weapon === weapon && pattern.verified))
  const ineligible = statuses.filter((status) => !status.eligible)
  const reason =
    eligible.length === 0
      ? ineligible.length > 0
        ? 'No weapon in the Stage 8 roster has a verified recoil pattern; spray scoring is disabled.'
        : 'The Stage 8 roster is empty.'
      : missingPatterns.length > 0
        ? `Eligible weapon(s) missing a verified pattern: ${missingPatterns.join(', ')}.`
        : null
  if (trials.length === 0 && reason === null) throw new Error('spray plan is unexpectedly empty')
  return {
    stageId: 'stage8',
    seed,
    trials,
    blocks,
    eligibleWeapons: eligible,
    unavailableReason: trials.length === 0 ? reason : null
  }
}

export function buildShippedSprayPlan(seed: number): SprayPlan {
  return buildSprayPlan(seed, SPRAY_CONFIG, WEAPONS_CONFIG.weapons, [])
}

/** A spray trial's impact record, ready for computeSprayMetrics. */
export interface SprayTrialResult {
  readonly spec: SprayTrialSpec
  readonly metrics: SprayMetrics
  readonly sensorExceedsGuard: boolean
}

export class SprayRunner {
  readonly plan: SprayPlan
  readonly config: SprayConfig
  private readonly results: SprayTrialResult[] = []
  private nextIndex = 0

  constructor(plan: SprayPlan, config: SprayConfig = SPRAY_CONFIG) {
    if (plan.trials.length === 0) {
      throw new SprayUnavailableError(plan.unavailableReason ?? 'spray scoring is unavailable', stageSprayStatuses(WEAPONS_CONFIG.weapons, config))
    }
    this.plan = plan
    this.config = config
  }

  get records(): readonly SprayTrialResult[] {
    return this.results
  }
  get completedTrials(): number {
    return this.nextIndex
  }
  get totalTrials(): number {
    return this.plan.trials.length
  }
  get isComplete(): boolean {
    return this.nextIndex >= this.plan.trials.length
  }
  get currentTrial(): SprayTrialSpec | null {
    return this.isComplete ? null : (this.plan.trials[this.nextIndex] as SprayTrialSpec)
  }

  completeTrial(shots: Parameters<typeof computeSprayMetrics>[0], sensorExceedsGuard: boolean): SprayTrialResult {
    if (this.isComplete) throw new Error('spray run is complete')
    const spec = this.plan.trials[this.nextIndex] as SprayTrialSpec
    if (shots.length !== spec.shots) throw new RangeError(`trial expects ${spec.shots} shots, got ${shots.length}`)
    const result: SprayTrialResult = { spec, metrics: computeSprayMetrics(shots, spec.targetRadiusDeg), sensorExceedsGuard }
    this.results.push(result)
    this.nextIndex++
    return result
  }

  blockSummary(blockIndex: number): SprayTrialResult[] {
    const block = this.plan.blocks[blockIndex]
    if (block === undefined) throw new RangeError(`unknown block ${blockIndex}`)
    const end = block.firstTrialIndex + block.trialCount
    if (this.nextIndex < end) throw new Error(`block ${blockIndex} is not finished yet`)
    return this.results.slice(block.firstTrialIndex, end)
  }
}
