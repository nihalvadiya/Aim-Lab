/**
 * Stage 9 blind A/B config + B8.5 gate tests (PART B 6 Stage 9, B8.5, C E10).
 */
import { describe, expect, it } from 'vitest'
import { distancePresetM } from '../../core/hitboxes'
import { FRONT_FACING_OFFSET_LIMIT_DEG, STAGES_CONFIG } from '../../core/stages'
import { targetAngularRadiusDeg, targetHalfExtentM } from '../../core/targets'
import {
  AB_CONFIG,
  abDistanceM,
  abEstimatedSeconds,
  abTargetRadiusDeg,
  evaluateAbGate,
  validateAbConfig,
  type AbConfig
} from '../../core/ab'

type DeepMutable<T> = T extends readonly (infer U)[]
  ? DeepMutable<U>[]
  : T extends object
    ? { -readonly [K in keyof T]: DeepMutable<T[K]> }
    : T

function clone(): DeepMutable<AbConfig> {
  return structuredClone(AB_CONFIG) as unknown as DeepMutable<AbConfig>
}

function invalid(mutate: (c: DeepMutable<AbConfig>) => void): void {
  const c = clone()
  mutate(c)
  expect(() => validateAbConfig(c as unknown as AbConfig)).toThrow(RangeError)
}

describe('AB_CONFIG', () => {
  it('validates the shipped configuration unchanged', () => {
    expect(validateAbConfig(AB_CONFIG)).toBe(AB_CONFIG)
  })

  it('reuses the Stage 1 flick-ladder offsets', () => {
    expect(AB_CONFIG.flick.offsetsDeg).toEqual([5, 10, 15, 20, 25, 30])
    expect(AB_CONFIG.flick.offsetsDeg).toEqual(STAGES_CONFIG.stages[0]?.offsetsDeg)
    expect(Math.max(...AB_CONFIG.flick.offsetsDeg)).toBeLessThan(FRONT_FACING_OFFSET_LIMIT_DEG)
  })

  it('derives the AB battery distance and target radius from the hitbox config', () => {
    const expectedDistance = distancePresetM(AB_CONFIG.flick.distancePreset)
    expect(abDistanceM()).toBe(expectedDistance)
    // Since M13 the shootable volume is the solid practice primitive (sphere /
    // cube), so the AB battery's nominal radius is that half-extent at the
    // battery distance and scale — not the old humanoid head sphere.
    const radiusM = targetHalfExtentM(AB_CONFIG.flick.targetScale)
    expect(abTargetRadiusDeg()).toBeCloseTo(targetAngularRadiusDeg(radiusM, expectedDistance), 12)
  })

  it('estimates both conditions worth of trials at the shared pacing', () => {
    const cellsPerBlock = AB_CONFIG.flick.offsetsDeg.length * 2 * AB_CONFIG.flick.trialsPerDirectionPerBucketPerBlock
    const expected = cellsPerBlock * AB_CONFIG.blocksPerCondition * 2 * STAGES_CONFIG.pacing.trialSeconds
    expect(abEstimatedSeconds()).toBe(expected)
  })

  it('fits comfortably inside the 25-minute session cap (E7)', () => {
    expect(abEstimatedSeconds()).toBeLessThan(STAGES_CONFIG.pacing.sessionCapMinutes * 60)
  })

  it('rejects every malformed field', () => {
    invalid((c) => (c.flick.offsetsDeg = []))
    invalid((c) => (c.flick.offsetsDeg = [0]))
    invalid((c) => (c.flick.offsetsDeg = [181]))
    invalid((c) => (c.flick.offsetsDeg = [FRONT_FACING_OFFSET_LIMIT_DEG]))
    invalid((c) => (c.flick.trialsPerDirectionPerBucketPerBlock = 0))
    invalid((c) => (c.flick.trialsPerDirectionPerBucketPerBlock = 1.5))
    invalid((c) => (c.flick.pitchJitterDeg = -1))
    invalid((c) => ((c.flick as { distancePreset: string }).distancePreset = 'nope'))
    invalid((c) => (c.flick.targetScale = 0))
    invalid((c) => (c.flick.targetScale = -1))
    invalid((c) => (c.flick.targetScale = 0.4))
    invalid((c) => (c.flick.targetScale = 2.5))
    invalid((c) => (c.blocksPerCondition = 0))
    invalid((c) => (c.minBlocksForCi = 1))
    invalid((c) => (c.minBlocksForCi = c.blocksPerCondition + 1))
  })
})

describe('evaluateAbGate (B8.5)', () => {
  const min = 3

  it('reports insufficient-data below the minimum block count on either side', () => {
    const r = evaluateAbGate([0.2, 0.2], [0.3, 0.3, 0.3], min)
    expect(r.reason).toBe('insufficient-data')
    expect(r.supported).toBe(false)
    expect(r.candidateN).toBe(2)
    expect(r.baselineN).toBe(3)
    expect(r.ci95).toBeNull()
    // candidateMean is still reported from whatever was collected.
    expect(r.candidateMean).toBeCloseTo(0.2, 12)
  })

  it('reports insufficient-data with null means when a side is empty', () => {
    const r = evaluateAbGate([], [], min)
    expect(r.candidateMean).toBeNull()
    expect(r.baselineMean).toBeNull()
  })

  it('supports the candidate when it scores consistently lower with CI support', () => {
    const r = evaluateAbGate([0.1, 0.11, 0.09, 0.1], [0.3, 0.31, 0.29, 0.3], min)
    expect(r.reason).toBe('supported')
    expect(r.supported).toBe(true)
    expect(r.differenceMean).toBeGreaterThan(0)
    expect(r.ci95?.[0]).toBeGreaterThan(0)
  })

  it('reports baseline-better when the candidate scores consistently higher (worse)', () => {
    const r = evaluateAbGate([0.3, 0.31, 0.29, 0.3], [0.1, 0.11, 0.09, 0.1], min)
    expect(r.reason).toBe('baseline-better')
    expect(r.supported).toBe(false)
    expect(r.ci95?.[1]).toBeLessThan(0)
  })

  it('reports inconclusive when the composites overlap heavily', () => {
    const r = evaluateAbGate([0.1, 0.5, 0.2], [0.15, 0.45, 0.25], min)
    expect(r.reason).toBe('inconclusive')
    expect(r.supported).toBe(false)
  })

  it('handles zero-variance ties as inconclusive (difference exactly zero)', () => {
    // Integer values so the mean/variance arithmetic is exact in IEEE-754,
    // which is what actually forces the se === 0 branch (not just "close to
    // zero" floats, whose variance is a tiny nonzero rounding artefact).
    const r = evaluateAbGate([1, 1, 1], [1, 1, 1], min)
    expect(r.differenceMean).toBe(0)
    expect(r.ci95).toEqual([0, 0])
    expect(r.reason).toBe('inconclusive')
  })

  it('handles zero-variance with a real difference as a degenerate but valid interval', () => {
    const r = evaluateAbGate([1, 1, 1], [2, 2, 2], min)
    expect(r.ci95).toEqual([1, 1])
    expect(r.reason).toBe('supported')
  })

  it('rejects an invalid minBlocksForCi', () => {
    expect(() => evaluateAbGate([0.1, 0.1, 0.1], [0.2, 0.2, 0.2], 0)).toThrow(RangeError)
    expect(() => evaluateAbGate([0.1, 0.1, 0.1], [0.2, 0.2, 0.2], 1.5)).toThrow(RangeError)
  })
})
