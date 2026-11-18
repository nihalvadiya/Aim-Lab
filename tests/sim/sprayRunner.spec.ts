import { describe, expect, it } from 'vitest'
import {
  SPRAY_CONFIG,
  SprayRunner,
  SprayUnavailableError,
  buildShippedSprayPlan,
  buildSprayPlan,
  stageSprayStatuses,
  validateSprayConfig,
  type SprayConfig,
  type SprayTrialSpec
} from '../../src/sim/sprayRunner'
import type { SprayShot, VerifiedSprayPattern } from '../../core/spray'
import type { WeaponSpec } from '../../core/weapons'

const PATTERN: VerifiedSprayPattern = {
  weapon: 'Phantom',
  verified: true,
  points: [
    { tMs: 0, yawDeg: 0, pitchDeg: 0 },
    { tMs: 100, yawDeg: 0.1, pitchDeg: 0.4 }
  ]
}

const ELIGIBLE_WEAPON = {
  name: 'Phantom',
  recoil: { sprayScoringEnabled: true, reason: '' }
} as unknown as WeaponSpec

function config(overrides: Partial<SprayConfig['stage']> = {}): SprayConfig {
  return {
    ...SPRAY_CONFIG,
    stage: {
      ...SPRAY_CONFIG.stage,
      weapons: ['Phantom'],
      trialsPerWeapon: 2,
      shotsPerTrial: 2,
      ...overrides
    }
  }
}

function shots(count: number): SprayShot[] {
  return Array.from({ length: count }, (_, i) => ({
    index: i + 1,
    tMs: i * SPRAY_CONFIG.stage.fireIntervalMs,
    aimYawDeg: 0,
    aimPitchDeg: 0,
    impactYawDeg: 0,
    impactPitchDeg: 0.1 * i,
    hit: true,
    headshot: i === 0
  }))
}

describe('stage 8 eligibility', () => {
  it('ships zero eligible weapons and says why', () => {
    const statuses = stageSprayStatuses()
    expect(statuses.map((status) => status.name)).toEqual(['Phantom', 'Vandal', 'Spectre'])
    expect(statuses.every((status) => !status.eligible)).toBe(true)
    expect(statuses[0]?.reason).toMatch(/not published/)
    const plan = buildShippedSprayPlan(1)
    expect(plan.trials).toEqual([])
    expect(plan.eligibleWeapons).toEqual([])
    expect(plan.unavailableReason).toContain('No weapon in the Stage 8 roster has a verified recoil pattern')
    expect(() => new SprayRunner(plan)).toThrow(SprayUnavailableError)
  })

  it('validates configuration', () => {
    expect(() => validateSprayConfig(config({ id: 'stage6' } as never))).toThrow(/stage8/)
    expect(() => validateSprayConfig(config({ weapons: [] }))).toThrow(/weapons/)
    expect(() => validateSprayConfig(config({ trialsPerWeapon: 0 }))).toThrow(/trialsPerWeapon/)
    expect(() => validateSprayConfig(config({ shotsPerTrial: 0 }))).toThrow(/shotsPerTrial/)
    expect(() => validateSprayConfig(config({ fireIntervalMs: 0 }))).toThrow(/fireIntervalMs/)
    expect(() => validateSprayConfig(config({ targetDistanceM: 0 }))).toThrow(/targetDistanceM/)
    expect(() => validateSprayConfig(config({ targetScale: 3 }))).toThrow(/targetScale/)
    expect(() => validateSprayConfig({ ...SPRAY_CONFIG, blockCapSeconds: 0 })).toThrow(/blockCapSeconds/)
    expect(() =>
      validateSprayConfig({ ...SPRAY_CONFIG, blockCapSeconds: 0.01, stage: { ...SPRAY_CONFIG.stage, trialsPerWeapon: 100 } })
    ).toThrow(/blockCapSeconds/)
  })

  it('plans only with both the flag and a verified pattern', () => {
    const plan = buildSprayPlan(4, config(), [ELIGIBLE_WEAPON], [PATTERN])
    expect(plan.trials).toHaveLength(2)
    expect(plan.blocks).toEqual([{ index: 0, weapon: 'Phantom', firstTrialIndex: 0, trialCount: 2 }])
    expect(plan.eligibleWeapons).toEqual(['Phantom'])
    expect(plan.unavailableReason).toBeNull()
    expect(plan.trials[0]?.shots).toBe(2)
    expect(plan.trials[0]?.pattern.verified).toBe(true)
    expect(plan.trials[1]?.blockTrialIndex).toBe(1)
  })

  it('reports an eligible weapon with no verified pattern instead of inventing one', () => {
    const plan = buildSprayPlan(4, config(), [ELIGIBLE_WEAPON], [])
    expect(plan.trials).toEqual([])
    expect(plan.unavailableReason).toMatch(/missing a verified pattern/)
  })

  it('ignores a pattern for a weapon whose flag is off', () => {
    const off = { name: 'Phantom', recoil: { sprayScoringEnabled: false, reason: 'approximate' } } as unknown as WeaponSpec
    const plan = buildSprayPlan(4, config(), [off], [PATTERN])
    expect(plan.trials).toEqual([])
    expect(plan.unavailableReason).toMatch(/No weapon/)
  })

  it('rejects an invalid seed', () => {
    expect(() => buildSprayPlan(-1, config(), [ELIGIBLE_WEAPON], [PATTERN])).toThrow(/seed/)
  })
})

describe('SprayRunner', () => {
  const plan = buildSprayPlan(4, config(), [ELIGIBLE_WEAPON], [PATTERN])

  it('records each planned trial and refuses the wrong shot count', () => {
    const runner = new SprayRunner(plan, config())
    expect(runner.currentTrial?.weapon).toBe('Phantom')
    expect(runner.totalTrials).toBe(2)
    expect(() => runner.completeTrial(shots(3), false)).toThrow(/expects 2/)
    const first = runner.completeTrial(shots(2), false)
    expect(first.metrics.hits).toBe(2)
    expect(first.metrics.firstShotHit).toBe(true)
    expect(() => runner.blockSummary(0)).toThrow(/not finished/)
    const second = runner.completeTrial(shots(2), true)
    expect(second.sensorExceedsGuard).toBe(true)
    expect(runner.isComplete).toBe(true)
    expect(runner.currentTrial).toBeNull()
    expect(runner.blockSummary(0)).toHaveLength(2)
    expect(() => runner.blockSummary(9)).toThrow(/unknown block/)
    expect(() => runner.completeTrial(shots(2), false)).toThrow(/complete/)
  })

  it('accepts a prebuilt eligible trial spec shape', () => {
    const trial: SprayTrialSpec = plan.trials[0] as SprayTrialSpec
    expect(trial.targetRadiusDeg).toBeGreaterThan(0)
    expect(Number.isFinite(trial.spawnPitchDeg)).toBe(true)
  })
})
