/**
 * Range spawn planner invariants: every randomised plan must stay in front of
 * the player, on the floor, and within a readable apparent-size band. These
 * are the guarantees the playable Range relies on; a regression here shows up
 * as a target spawning behind the player or at the edge of the screen.
 */
import { describe, expect, it } from 'vitest'
import { H_FOV_DEG } from '../../core/sensitivity'
import { mountedTargetPitchDeg } from '../../core/placement'
import { planRangeSpawn, RANGE_SPAWN } from '../../core/rangeSpawn'
import { targetHalfExtentM } from '../../core/targets'

/** Deterministic LCG so every assertion is reproducible. */
function seeded(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 0x1_0000_0000
  }
}

describe('planRangeSpawn', () => {
  it('keeps every target inside the forward FOV fan and on the floor', () => {
    const rand = seeded(1509)
    for (let i = 0; i < 5000; i++) {
      const aim = rand() * 360 - 180
      const plan = planRangeSpawn(aim, rand)
      // Fan half-width, never zero (a real flick), never outside the margin.
      expect(Math.abs(plan.yawOffsetDeg)).toBeGreaterThanOrEqual(RANGE_SPAWN.minYawOffsetDeg)
      expect(Math.abs(plan.yawOffsetDeg)).toBeLessThanOrEqual(RANGE_SPAWN.maxYawOffsetDeg)
      expect(Math.abs(plan.yawOffsetDeg) + plan.angularDiameterDeg / 2).toBeLessThan(
        H_FOV_DEG / 2 - RANGE_SPAWN.fovMarginDeg
      )
      // Distance and shape.
      expect(plan.distanceM).toBeGreaterThanOrEqual(RANGE_SPAWN.minDistanceM)
      expect(plan.distanceM).toBeLessThanOrEqual(RANGE_SPAWN.maxDistanceM)
      expect(['sphere', 'box']).toContain(plan.targetShape)
      // Pitch is the grounded centre elevation for this distance and scale —
      // not an independent value — so the target cannot hover or sink.
      expect(plan.pitchDeg).toBeCloseTo(mountedTargetPitchDeg(plan.distanceM, plan.targetScale), 10)
      // Half-extent is the one the renderer and classifier both use.
      expect(plan.halfExtentM).toBeCloseTo(targetHalfExtentM(plan.targetScale), 10)
    }
  })

  it('keeps the apparent diameter inside the configured band', () => {
    const rand = seeded(77)
    for (let i = 0; i < 5000; i++) {
      const plan = planRangeSpawn(0, rand)
      expect(plan.angularDiameterDeg).toBeGreaterThanOrEqual(RANGE_SPAWN.minAngularDiameterDeg - 1e-9)
      expect(plan.angularDiameterDeg).toBeLessThanOrEqual(RANGE_SPAWN.maxAngularDiameterDeg + 1e-9)
      // The reported diameter must be the true one for the returned geometry.
      const actual = (2 * Math.atan(plan.halfExtentM / plan.distanceM) * 180) / Math.PI
      expect(plan.angularDiameterDeg).toBeCloseTo(actual, 10)
    }
  })

  it('produces both shapes and both flick directions', () => {
    const rand = seeded(9)
    const shapes = new Set<string>()
    let left = 0
    let right = 0
    for (let i = 0; i < 500; i++) {
      const plan = planRangeSpawn(0, rand)
      shapes.add(plan.targetShape)
      if (plan.yawOffsetDeg < 0) left++
      else right++
    }
    expect(shapes).toEqual(new Set(['sphere', 'box']))
    expect(left).toBeGreaterThan(100)
    expect(right).toBeGreaterThan(100)
  })

  it('is deterministic for the same random stream', () => {
    const a = planRangeSpawn(12, seeded(42))
    const b = planRangeSpawn(12, seeded(42))
    expect(a).toEqual(b)
  })

  it('rejects a non-finite aim', () => {
    expect(() => planRangeSpawn(Number.NaN)).toThrow(RangeError)
    expect(() => planRangeSpawn(Number.POSITIVE_INFINITY)).toThrow(RangeError)
  })

  it('rejects a fan that would leave the FOV', () => {
    expect(() =>
      planRangeSpawn(0, seeded(1), { ...RANGE_SPAWN, maxYawOffsetDeg: H_FOV_DEG / 2 })
    ).toThrow(RangeError)
    expect(() => planRangeSpawn(0, seeded(1), { ...RANGE_SPAWN, fovMarginDeg: -1 })).toThrow(RangeError)
  })

  it('rejects empty or inverted flick fans', () => {
    expect(() => planRangeSpawn(0, seeded(1), { ...RANGE_SPAWN, minYawOffsetDeg: 0 })).toThrow(RangeError)
    expect(() =>
      planRangeSpawn(0, seeded(1), { ...RANGE_SPAWN, minYawOffsetDeg: 12, maxYawOffsetDeg: 6 })
    ).toThrow(RangeError)
  })

  it('rejects empty or unreachable ranges', () => {
    expect(() => planRangeSpawn(0, seeded(1), { ...RANGE_SPAWN, minDistanceM: 0 })).toThrow(RangeError)
    expect(() =>
      planRangeSpawn(0, seeded(1), { ...RANGE_SPAWN, maxDistanceM: 5, minDistanceM: 10 })
    ).toThrow(RangeError)
    expect(() =>
      planRangeSpawn(0, seeded(1), { ...RANGE_SPAWN, minScale: 0 })
    ).toThrow(RangeError)
    expect(() =>
      planRangeSpawn(0, seeded(1), {
        ...RANGE_SPAWN,
        minAngularDiameterDeg: 12,
        maxAngularDiameterDeg: 14
      })
    ).toThrow(RangeError)
    expect(() =>
      planRangeSpawn(0, seeded(1), {
        ...RANGE_SPAWN,
        minAngularDiameterDeg: 2,
        maxAngularDiameterDeg: 1
      })
    ).toThrow(RangeError)
  })

  it('clamps a scale the geometry would push past the hitbox range', () => {
    const plan = planRangeSpawn(0, seeded(3), {
      ...RANGE_SPAWN,
      minScale: 2.7,
      maxScale: 3
    })
    expect(plan.targetScale).toBe(2.7)
    expect(plan.halfExtentM).toBeCloseTo(targetHalfExtentM(2.7), 10)
  })
})
