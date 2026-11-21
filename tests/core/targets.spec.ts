/**
 * Practice-target geometry (core/targets.ts): the single half-extent model
 * shared by the renderer, the spawn planners and the shot classifier. These
 * tests pin the shape/shape-selection rules, the scale arithmetic and the
 * angular-size conversions, including their rejection paths.
 */
import { describe, expect, it } from 'vitest'
import { HITBOX_CONFIG } from '../../core/hitboxes'
import {
  TARGET_BASE_HALF_EXTENT_M,
  TARGET_CORE_FRACTION,
  TARGET_SCALE_MAX,
  TARGET_SCALE_MIN,
  TARGET_SHAPES,
  assertTargetShape,
  isTargetShape,
  targetAngularDiameterDeg,
  targetAngularRadiusDeg,
  targetCoreRadiusM,
  targetHalfExtentM,
  targetShapeForStage
} from '../../core/targets'

describe('target shapes', () => {
  it('exposes the two supported primitives', () => {
    expect(TARGET_SHAPES).toEqual(['sphere', 'box'])
  })

  it('recognises only real shape names', () => {
    expect(isTargetShape('sphere')).toBe(true)
    expect(isTargetShape('box')).toBe(true)
    expect(isTargetShape('capsule')).toBe(false)
    expect(isTargetShape(null)).toBe(false)
    expect(isTargetShape(1)).toBe(false)
  })

  it('asserts a shape or throws with the field name', () => {
    expect(assertTargetShape('box')).toBe('box')
    expect(() => assertTargetShape('triangle', 'trial.shape')).toThrow(/trial\.shape/)
    expect(() => assertTargetShape(undefined)).toThrow(RangeError)
  })

  it('assigns a shape to every shipped stage and falls back to a sphere', () => {
    for (const id of ['warmup', 'stage1', 'stage2', 'stage3', 'stage4', 'stage5', 'stage6', 'stage7', 'stage9']) {
      expect(TARGET_SHAPES).toContain(targetShapeForStage(id))
    }
    // Deliberate variety: the ladder is not trained on one silhouette.
    expect(new Set(['stage1', 'stage2', 'stage4', 'stage6'].map(targetShapeForStage)).size).toBeGreaterThan(1)
    expect(targetShapeForStage('not-a-stage')).toBe('sphere')
  })
})

describe('half-extent and core geometry', () => {
  it('scales the base half-extent by the global factor and the target scale', () => {
    expect(targetHalfExtentM(1)).toBeCloseTo(TARGET_BASE_HALF_EXTENT_M * HITBOX_CONFIG.scaleFactor, 12)
    expect(targetHalfExtentM(1.5, 1.1)).toBeCloseTo(TARGET_BASE_HALF_EXTENT_M * 1.1 * 1.5, 12)
    expect(targetHalfExtentM(TARGET_SCALE_MIN)).toBeLessThan(targetHalfExtentM(TARGET_SCALE_MAX))
  })

  it('rejects non-positive or non-finite scales', () => {
    expect(() => targetHalfExtentM(0)).toThrow(/targetScale/)
    expect(() => targetHalfExtentM(Number.NaN)).toThrow(/targetScale/)
    expect(() => targetHalfExtentM(1, 0)).toThrow(/scaleFactor/)
    expect(() => targetHalfExtentM(1, Number.POSITIVE_INFINITY)).toThrow(/scaleFactor/)
  })

  it('puts the precision core at a fixed fraction of the half-extent', () => {
    const r = targetHalfExtentM(1)
    expect(targetCoreRadiusM(r)).toBeCloseTo(r * TARGET_CORE_FRACTION, 12)
    expect(TARGET_CORE_FRACTION).toBeGreaterThan(0)
    expect(TARGET_CORE_FRACTION).toBeLessThan(1)
    expect(() => targetCoreRadiusM(0)).toThrow(/halfExtentM/)
    expect(() => targetCoreRadiusM(Number.NaN)).toThrow(/halfExtentM/)
  })
})

describe('angular size', () => {
  it('converts a half-extent and distance to a half-angle', () => {
    const r = 0.24
    const d = 25
    expect(targetAngularRadiusDeg(r, d)).toBeCloseTo((Math.atan(r / d) * 180) / Math.PI, 12)
    expect(targetAngularDiameterDeg(r, d)).toBeCloseTo((2 * Math.atan(r / d) * 180) / Math.PI, 12)
  })

  it('shrinks with distance and grows with size', () => {
    expect(targetAngularRadiusDeg(0.24, 40)).toBeLessThan(targetAngularRadiusDeg(0.24, 20))
    expect(targetAngularRadiusDeg(0.36, 20)).toBeGreaterThan(targetAngularRadiusDeg(0.24, 20))
  })

  it('rejects geometry that cannot be seen', () => {
    expect(() => targetAngularRadiusDeg(0, 20)).toThrow(/halfExtentM/)
    expect(() => targetAngularRadiusDeg(-0.1, 20)).toThrow(/halfExtentM/)
    expect(() => targetAngularRadiusDeg(0.24, 0.24)).toThrow(/distanceM/)
    expect(() => targetAngularRadiusDeg(0.24, Number.NaN)).toThrow(/distanceM/)
  })
})
