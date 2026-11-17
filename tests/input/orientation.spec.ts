/**
 * Orientation-state tests (PART B 2.1): formula goldens cross-checked against
 * the A.3 audit's fixed-point values, pitch sign and clamp, reset clamping.
 */
import { describe, expect, it } from 'vitest'
import { PITCH_LIMIT_DEG, OrientationState } from '../../src/input/orientation'

describe('orientation update (B2.1 formula)', () => {
  it('dx=100 counts at sens 0.35 turns yaw by 2.45 degrees (audit-checked)', () => {
    // Independent value: 0.07 * 0.35 = 0.0245 deg/count; 100 counts -> 2.45 deg.
    // The audit implementation (tests/audit/fixedpoint.ts) verifies this to
    // 1e-18; here we assert the golden to 1e-9 relative (A.3 tolerance).
    const state = new OrientationState()
    state.update(100, 0, 0.35)
    expect(state.yawDeg).toBeCloseTo(2.45, 9)
    expect(state.pitchDeg).toBe(0)
  })

  it('mouse down (dy > 0) decreases pitch; mouse up increases it', () => {
    const state = new OrientationState()
    state.update(0, 10, 0.35)
    expect(state.pitchDeg).toBeLessThan(0)
    state.update(0, -20, 0.35)
    expect(state.pitchDeg).toBeGreaterThan(0)
  })

  it('accumulates across events in order', () => {
    const state = new OrientationState()
    state.update(10, 0, 1)
    state.update(10, 0, 1)
    expect(state.yawDeg).toBeCloseTo(1.4, 9)
  })

  it('clamps pitch at ±90 degrees', () => {
    const state = new OrientationState()
    state.update(0, 10_000_000, 1)
    expect(state.pitchDeg).toBe(-PITCH_LIMIT_DEG)
    state.reset(0, 0)
    state.update(0, -10_000_000, 1)
    expect(state.pitchDeg).toBe(PITCH_LIMIT_DEG)
  })

  it('reset clamps an out-of-range pitch', () => {
    const state = new OrientationState()
    state.reset(180, 95)
    expect(state.pitchDeg).toBe(PITCH_LIMIT_DEG)
    state.reset(0, -95)
    expect(state.pitchDeg).toBe(-PITCH_LIMIT_DEG)
  })

  it('yaw is not clamped (full 360+ rotation allowed)', () => {
    const state = new OrientationState()
    state.update(1_000_000, 0, 1)
    expect(state.yawDeg).toBeGreaterThan(60_000)
  })
})
