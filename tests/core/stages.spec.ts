/**
 * Stage structure and planning tests (PART B 6, C E7, E16 time budget).
 *
 * The spec-fixed structure is asserted directly (offsets, trial counts, the
 * 25-minute cap). Every validation branch of the root `stages.json` loader is
 * exercised so a corrupt configuration fails loudly instead of silently
 * changing the protocol.
 */
import { describe, expect, it } from 'vitest'
import { HITBOX_CONFIG } from '../../core/hitboxes'
import { H_FOV_DEG } from '../../core/sensitivity'
import { TARGET_BASE_HALF_EXTENT_M } from '../../core/targets'
import {
  STAGES_CONFIG,
  FRONT_FACING_OFFSET_LIMIT_DEG,
  analysisConfigFor,
  assertSessionWithinCap,
  blockTrialCount,
  estimatedStageSeconds,
  estimatedWarmupSeconds,
  planBlocks,
  sessionBudget,
  stageDefinition,
  stageDistanceM,
  stageSpawnPitchDeg,
  stageTargetRadiusDeg,
  stageTrialCount,
  validateStagesConfig,
  warmupDefinition,
  warmupDistanceM,
  warmupTargetRadiusDeg,
  warmupTrialCount,
  type StagesConfig,
  type StageId
} from '../../core/stages'

type DeepMutable<T> = T extends readonly (infer U)[]
  ? DeepMutable<U>[]
  : T extends object
    ? { -readonly [K in keyof T]: DeepMutable<T[K]> }
    : T

function clone(): DeepMutable<StagesConfig> {
  return structuredClone(STAGES_CONFIG) as unknown as DeepMutable<StagesConfig>
}

function invalid(mutate: (c: DeepMutable<StagesConfig>) => void): void {
  const c = clone()
  mutate(c)
  expect(() => validateStagesConfig(c as unknown as StagesConfig)).toThrow(RangeError)
}

describe('spec-fixed stage structure', () => {
  it('validates the shipped configuration unchanged', () => {
    expect(validateStagesConfig(STAGES_CONFIG)).toBe(STAGES_CONFIG)
  })

  it('defines Stage 1 as a front-facing flick ladder', () => {
    const s = stageDefinition('stage1')
    expect(s.name).toBe('Static flick ladder')
    // Every offset sits inside the forward spawn cone, so a target always
    // appears in the central view (never at the screen edge or behind).
    expect(s.offsetsDeg).toEqual([5, 10, 15, 20, 25, 30])
    expect(Math.max(...s.offsetsDeg)).toBeLessThan(FRONT_FACING_OFFSET_LIMIT_DEG)
    expect(FRONT_FACING_OFFSET_LIMIT_DEG).toBeLessThanOrEqual(32)
    // The cone itself must sit well inside the 103° horizontal FOV.
    expect(FRONT_FACING_OFFSET_LIMIT_DEG).toBeLessThan(H_FOV_DEG / 2)
    expect(s.trialsPerDirectionPerBucket).toBe(20)
    expect(s.distancePreset).toBe('mid')
    expect(s.targetScale).toBe(1)
    expect(s.pitchJitterDeg).toBe(0.5)
  })

  it('defines Stage 2 as 1-6 degrees on small head-size targets', () => {
    const s = stageDefinition('stage2')
    expect(s.offsetsDeg).toEqual([1, 2, 3, 4, 5, 6])
    expect(s.trialsPerDirectionPerBucket).toBe(20)
    expect(s.distancePreset).toBe('far')
    // Head-sized at scale 1 (the base half-extent is the head-hitbox radius).
    expect(s.targetScale).toBe(1)
    expect(s.pitchJitterDeg).toBe(0.2)
  })

  it('exposes per-stage analysis thresholds', () => {
    expect(analysisConfigFor('stage1')).toEqual({
      onsetSpeedDegPerSec: 20,
      stopSpeedDegPerSec: 15,
      stopHoldMs: 40,
      submovementSpeedDegPerSec: 30
    })
    expect(analysisConfigFor('stage2')).toEqual({
      onsetSpeedDegPerSec: 5,
      stopSpeedDegPerSec: 3,
      stopHoldMs: 40,
      submovementSpeedDegPerSec: 5
    })
  })

  it('defines one unscored warm-up block', () => {
    const w = warmupDefinition()
    expect(w.offsetsDeg).toEqual([5, 10, 15, 20, 25, 30])
    expect(Math.max(...w.offsetsDeg)).toBeLessThan(FRONT_FACING_OFFSET_LIMIT_DEG)
    expect(w.trialsPerDirectionPerBucket).toBe(1)
    expect(w.distancePreset).toBe('mid')
    expect(w.targetScale).toBe(1)
  })

  it('rejects an unknown stage id', () => {
    expect(() => stageDefinition('stage3' as StageId)).toThrow(/unknown stage/)
  })
})

describe('trial and time planning (E7)', () => {
  it('counts 240 trials per Stage 1/2 condition and 12 warm-up trials', () => {
    expect(stageTrialCount('stage1')).toBe(240)
    expect(stageTrialCount('stage2')).toBe(240)
    expect(warmupTrialCount()).toBe(12)
  })

  it('maps distance presets to metres', () => {
    expect(stageDistanceM('stage1')).toBe(25)
    expect(stageDistanceM('stage2')).toBe(40)
    expect(warmupDistanceM()).toBe(25)
  })

  it('computes the target angular radius per stage', () => {
    // Targets are 1.5x the 0.10 m head-hitbox radius (0.15 m): atan(R / d).
    const deg = (rad: number): number => (rad * 180) / Math.PI
    expect(stageTargetRadiusDeg('stage1')).toBeCloseTo(deg(Math.atan(0.15 / 25)), 12)
    expect(stageTargetRadiusDeg('stage2')).toBeCloseTo(deg(Math.atan(0.15 / 40)), 12)
    expect(warmupTargetRadiusDeg()).toBeCloseTo(deg(Math.atan(0.15 / 25)), 12)
    // Still head-like: under three quarters of a degree across at mid range.
    expect(2 * stageTargetRadiusDeg('stage1')).toBeLessThan(0.75)
  })

  it('aims the spawn view at the head-height target centre at each stage distance', () => {
    // The 1.55 m head centre vs the 1.65 m eye: just below the eye line, so the
    // spawn pitch is a tiny NEGATIVE angle, atan2(head − eye, d).
    const deg = (rad: number): number => (rad * 180) / Math.PI
    expect(stageSpawnPitchDeg(25, 1)).toBeCloseTo(deg(Math.atan2(1.55 - 1.65, 25)), 12)
    // Farther away the same centre sits at a shallower angle.
    expect(stageSpawnPitchDeg(40, 0.75)).toBeCloseTo(deg(Math.atan2(1.55 - 1.65, 40)), 12)
    // Even 1 m away the head is only a few degrees below the view.
    expect(stageSpawnPitchDeg(1, 1)).toBeLessThan(0)
    expect(stageSpawnPitchDeg(1, 1)).toBeGreaterThan(-10)
    // The spawn pitch always matches the configured stage geometry.
    expect(stageSpawnPitchDeg(stageDistanceM('stage1'), stageDefinition('stage1').targetScale)).toBeCloseTo(
      stageSpawnPitchDeg(25, 1),
      12
    )
    expect(stageSpawnPitchDeg(stageDistanceM('stage2'), stageDefinition('stage2').targetScale)).toBeCloseTo(
      stageSpawnPitchDeg(40, 1),
      12
    )
  })

  it('rejects invalid spawn-pitch arguments', () => {
    expect(() => stageSpawnPitchDeg(0, 1)).toThrow(/distanceM/)
    expect(() => stageSpawnPitchDeg(-1, 1)).toThrow(/distanceM/)
    expect(() => stageSpawnPitchDeg(Number.POSITIVE_INFINITY, 1)).toThrow(/distanceM/)
    expect(() => stageSpawnPitchDeg(25, 0)).toThrow(/targetScale/)
    expect(() => stageSpawnPitchDeg(25, Number.NaN)).toThrow(/targetScale/)
  })

  it('scales the target radius with the global hitbox scale factor', () => {
    // The shipped scale factor is 1, so the goldens above are unchanged; this
    // pins the relationship so a future scale change cannot silently leave the
    // analysis radius describing a differently sized target.
    const cfg = HITBOX_CONFIG as { scaleFactor: number }
    const original = cfg.scaleFactor
    try {
      cfg.scaleFactor = 2
      expect(stageTargetRadiusDeg('stage1')).toBeCloseTo(
        (Math.atan((2 * TARGET_BASE_HALF_EXTENT_M) / 25) * 180) / Math.PI,
        12
      )
      expect(warmupTargetRadiusDeg()).toBeCloseTo(
        (Math.atan((2 * TARGET_BASE_HALF_EXTENT_M) / 25) * 180) / Math.PI,
        12
      )
    } finally {
      cfg.scaleFactor = original
    }
  })

  it('plans 90-second blocks', () => {
    expect(blockTrialCount()).toBe(60)
    expect(planBlocks(240)).toEqual([60, 60, 60, 60])
    expect(planBlocks(120)).toEqual([60, 60])
    expect(planBlocks(50)).toEqual([50])
    expect(planBlocks(61)).toEqual([60, 1])
    expect(() => planBlocks(0)).toThrow(/positive integer/)
    expect(() => planBlocks(-5)).toThrow(/positive integer/)
    expect(() => planBlocks(1.5)).toThrow(/positive integer/)
  })

  it('estimates active seconds at the configured pacing', () => {
    expect(estimatedStageSeconds('stage1')).toBe(360)
    expect(estimatedStageSeconds('stage2')).toBe(360)
    expect(estimatedWarmupSeconds()).toBe(18)
  })

  it('keeps a bracketed Stage 1 session inside the 25-minute cap (E16)', () => {
    const budget = assertSessionWithinCap(['stage1', 'stage1', 'stage1'])
    expect(budget.conditions.map((c) => c.trials)).toEqual([240, 240, 240])
    expect(budget.warmupTrials).toBe(12)
    expect(budget.trials).toBe(732)
    expect(budget.activeSeconds).toBe(1098)
    expect(budget.activeSeconds / 60).toBeCloseTo(18.3, 1)
    expect(budget.capSeconds).toBe(1500)
    expect(budget.withinCap).toBe(true)
  })

  it('budgets a Stage 1 + Stage 2 session', () => {
    const budget = sessionBudget(['stage1', 'stage2'])
    expect(budget.trials).toBe(492)
    expect(budget.activeSeconds).toBe(738)
    expect(budget.withinCap).toBe(true)
  })

  it('refuses a configured session over the cap', () => {
    expect(() => assertSessionWithinCap(['stage1', 'stage1', 'stage1', 'stage1', 'stage1'])).toThrow(
      /exceeds the 1500 s cap/
    )
  })
})

describe('configuration validation branches', () => {
  it('rejects invalid pacing', () => {
    invalid((c) => (c.pacing.trialSeconds = 0))
    invalid((c) => (c.pacing.trialTimeoutSeconds = 0))
    invalid((c) => (c.pacing.blockCapSeconds = 0))
    invalid((c) => (c.pacing.sessionCapMinutes = 0))
    invalid((c) => (c.pacing.misClickWindowMs = -1))
    invalid((c) => (c.pacing.trialTimeoutSeconds = c.pacing.trialSeconds))
  })

  it('rejects invalid warm-up settings', () => {
    invalid((c) => (c.warmup.offsetsDeg = []))
    invalid((c) => (c.warmup.offsetsDeg = [180.5]))
    invalid((c) => (c.warmup.offsetsDeg = [FRONT_FACING_OFFSET_LIMIT_DEG]))
    invalid((c) => (c.warmup.trialsPerDirectionPerBucket = 0))
    invalid((c) => (c.warmup.pitchJitterDeg = -1))
    invalid((c) => (c.warmup.distancePreset = 'nope' as never))
    invalid((c) => (c.warmup.targetScale = 0.4))
  })

  it('rejects an incomplete or invalid stage list', () => {
    invalid((c) => (c.stages = [c.stages[0] as never]))
    invalid((c) => {
      const second = c.stages[1] as unknown as DeepMutable<StagesConfig['stages'][number]>
      c.stages = [second, second] as never
    })
    invalid((c) => ((c.stages[0] as { offsetsDeg: number[] }).offsetsDeg = [0]))
    invalid((c) => ((c.stages[0] as { offsetsDeg: number[] }).offsetsDeg = [181]))
    invalid((c) => ((c.stages[0] as { offsetsDeg: number[] }).offsetsDeg = [FRONT_FACING_OFFSET_LIMIT_DEG]))
    invalid((c) => ((c.stages[0] as { trialsPerDirectionPerBucket: number }).trialsPerDirectionPerBucket = 0))
    invalid((c) => ((c.stages[0] as { pitchJitterDeg: number }).pitchJitterDeg = -1))
    invalid((c) => ((c.stages[0] as { targetScale: number }).targetScale = 0))
    invalid((c) => ((c.stages[0] as { targetScale: number }).targetScale = 0.4))
    invalid((c) => ((c.stages[0] as { targetScale: number }).targetScale = 2.5))
    invalid((c) => ((c.stages[0] as { distancePreset: string }).distancePreset = 'nope'))
  })

  it('rejects invalid analysis thresholds on both stages', () => {
    invalid((c) => (c.analysis.stage1.onsetSpeedDegPerSec = 0))
    invalid((c) => (c.analysis.stage1.stopSpeedDegPerSec = 0))
    invalid((c) => (c.analysis.stage1.stopHoldMs = -1))
    invalid((c) => (c.analysis.stage1.submovementSpeedDegPerSec = 0))
    invalid((c) => (c.analysis.stage1.stopSpeedDegPerSec = c.analysis.stage1.onsetSpeedDegPerSec))
    invalid((c) => (c.analysis.stage1.submovementSpeedDegPerSec = c.analysis.stage1.stopSpeedDegPerSec))
    invalid((c) => (c.analysis.stage2.onsetSpeedDegPerSec = 0))
  })

  it('rejects invalid fatigue settings', () => {
    invalid((c) => (c.fatigue.windowTrials = 1))
    invalid((c) => (c.fatigue.windowTrials = 1.5))
    invalid((c) => (c.fatigue.varianceRatio = 0))
    invalid((c) => (c.fatigue.varianceRatio = 1))
    invalid((c) => (c.fatigue.minTrials = 0))
    invalid((c) => (c.fatigue.minTrials = 39))
  })

  it('rejects invalid solver settings', () => {
    invalid((c) => (c.solver.bracketFactor = 0))
    invalid((c) => (c.solver.bracketFactor = 1))
    invalid((c) => (c.solver.firstUpdateDamping = -0.1))
    invalid((c) => (c.solver.firstUpdateDamping = 1.5))
    invalid((c) => (c.solver.convergenceRelativeDiff = 0))
    invalid((c) => (c.solver.minValidPerDirection = 0))
    invalid((c) => (c.solver.bootstrapResamples = 0))
    invalid((c) => (c.solver.seed = -1))
    invalid((c) => (c.solver.seed = 1.5))
    invalid((c) => (c.solver.weights.headshotRate = -0.1))
    invalid((c) => (c.solver.weights.headshotRate = 0.4))
    invalid((c) => (c.solver.normalization.ballisticErrorRadii = 0))
    invalid((c) => (c.solver.normalization.submovementCount = 0))
    invalid((c) => (c.solver.normalization.timeToClickMs = 0))
  })

  it('rejects invalid bias thresholds', () => {
    invalid((c) => (c.bias.preciseRadii = -1))
    invalid((c) => (c.bias.clearRadii = -1))
    invalid((c) => (c.bias.preciseRadii = c.bias.clearRadii))
  })
})
