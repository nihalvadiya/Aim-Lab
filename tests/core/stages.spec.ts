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
import {
  STAGES_CONFIG,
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

  it('defines Stage 1 exactly as B6 specifies', () => {
    const s = stageDefinition('stage1')
    expect(s.name).toBe('Static flick ladder')
    expect(s.offsetsDeg).toEqual([10, 20, 35, 55, 80, 110])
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
    expect(s.targetScale).toBe(0.75)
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
    expect(w.offsetsDeg).toEqual([10, 20, 35, 55, 80, 110])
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
    expect(stageTargetRadiusDeg('stage1')).toBeCloseTo(0.2291818957541004, 12)
    expect(stageTargetRadiusDeg('stage2')).toBeCloseTo(0.10742946069324812, 12)
    expect(warmupTargetRadiusDeg()).toBeCloseTo(0.2291818957541004, 12)
  })

  it('aims the spawn view at a standing bot head at each stage distance', () => {
    // 1.55 m head centre, 1.65 m eye: the head sits slightly below the eye
    // line, so the spawn pitch is a small NEGATIVE angle.
    expect(stageSpawnPitchDeg(25, 1)).toBeCloseTo(-0.22918189575410038, 12)
    // Stage 2 is farther and 0.75 scale, so its head hangs further below.
    expect(stageSpawnPitchDeg(40, 0.75)).toBeCloseTo(
      (Math.atan2(1.55 * 0.75 - 1.65, 40) * 180) / Math.PI,
      12
    )
    // A target scale of 1 at a very short distance looks steeply down.
    expect(stageSpawnPitchDeg(1, 1)).toBeLessThan(-1)
    // The spawn pitch always matches the configured stage geometry.
    expect(stageSpawnPitchDeg(stageDistanceM('stage1'), stageDefinition('stage1').targetScale)).toBeCloseTo(
      stageSpawnPitchDeg(25, 1),
      12
    )
    expect(stageSpawnPitchDeg(stageDistanceM('stage2'), stageDefinition('stage2').targetScale)).toBeCloseTo(
      stageSpawnPitchDeg(40, 0.75),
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
    // analysis radius describing a differently sized bot.
    const cfg = HITBOX_CONFIG as { scaleFactor: number }
    const original = cfg.scaleFactor
    try {
      cfg.scaleFactor = 2
      expect(stageTargetRadiusDeg('stage1')).toBeCloseTo(
        (Math.atan(2 * HITBOX_CONFIG.bot.head.radiusM / 25) * 180) / Math.PI,
        12
      )
      expect(warmupTargetRadiusDeg()).toBeCloseTo(
        (Math.atan(2 * HITBOX_CONFIG.bot.head.radiusM / 25) * 180) / Math.PI,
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
