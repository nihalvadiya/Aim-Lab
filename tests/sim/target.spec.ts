/**
 * PART B 15 + §7 tests: the shot classifier — analytic ray-vs-hitbox
 * resolution at the click event, part priority (head over body), boundary
 * cases near the head's edge, signed endpoint errors in degrees and head
 * radii, and the hit/headshot/bodyshot/miss flags.
 */
import { describe, expect, it } from 'vitest'
import { HITBOX_CONFIG } from '../../core/hitboxes'
import { lookDirection, type ShotEvent } from '../../src/rt/hit'
import { classifyShot, createShotResult } from '../../src/sim/target'

const DIST = 25
const HEAD_Y = HITBOX_CONFIG.bot.head.centerYM // 1.55
const HEAD_R = HITBOX_CONFIG.bot.head.radiusM * HITBOX_CONFIG.scaleFactor // 0.10
const UB_TOP = HITBOX_CONFIG.bot.upperBody.yMaxM
const UB_BOTTOM = HITBOX_CONFIG.bot.upperBody.yMinM
const LEGS_MID = (HITBOX_CONFIG.bot.legs.yMinM + HITBOX_CONFIG.bot.legs.yMaxM) / 2

function shotAt(yawDeg: number, pitchDeg: number): ShotEvent {
  const shot: ShotEvent = { t: 0, yawDeg, pitchDeg, dirX: 0, dirY: 0, dirZ: 0 }
  lookDirection(yawDeg, pitchDeg, shot)
  return shot
}

function pitchForHeight(yM: number, distM = DIST): number {
  return (Math.atan2(yM, distM) * 180) / Math.PI
}

describe('classifyShot', () => {
  it('reports a headshot when aimed at the head centre', () => {
    const r = createShotResult()
    classifyShot(shotAt(0, pitchForHeight(HEAD_Y)), 0, DIST, r)
    expect(r.hit).toBe(true)
    expect(r.part).toBe('head')
    expect(r.headshot).toBe(true)
    expect(r.bodyshot).toBe(false)
    // Errors are ~0 at dead centre.
    expect(Math.abs(r.errorDegX)).toBeLessThan(1e-9)
    expect(Math.abs(r.errorDegY)).toBeLessThan(1e-9)
    expect(Math.abs(r.errorHeadRadiiX)).toBeLessThan(1e-9)
    expect(Math.abs(r.errorHeadRadiiY)).toBeLessThan(1e-9)
  })

  it('reports bodyshots on the upper body and legs', () => {
    const r = createShotResult()
    classifyShot(shotAt(0, pitchForHeight((UB_TOP + UB_BOTTOM) / 2)), 0, DIST, r)
    expect(r.part).toBe('upperBody')
    expect(r.headshot).toBe(false)
    expect(r.bodyshot).toBe(true)
    expect(r.hit).toBe(true)

    classifyShot(shotAt(0, pitchForHeight(LEGS_MID)), 0, DIST, r)
    expect(r.part).toBe('legs')
    expect(r.headshot).toBe(false)
    expect(r.bodyshot).toBe(true)
  })

  it('reports a miss when aimed away', () => {
    const r = createShotResult()
    classifyShot(shotAt(45, pitchForHeight(HEAD_Y)), 0, DIST, r)
    expect(r.hit).toBe(false)
    expect(r.part).toBeNull()
    expect(r.headshot).toBe(false)
    expect(r.bodyshot).toBe(false)
  })

  it('reports a headshot for rays inside the head sphere within the body’s horizontal footprint', () => {
    const r = createShotResult()
    // The ray passes through (0.05, 1.47, -25): |x| is inside the upper
    // body's half-width (0.225) and the point is 0.094 m from the head
    // centre — inside the head sphere, which is checked first.
    const yaw = (Math.atan2(0.05, DIST) * 180) / Math.PI
    classifyShot(shotAt(yaw, pitchForHeight(1.47)), 0, DIST, r)
    expect(r.part).toBe('head')
    expect(r.headshot).toBe(true)
    expect(r.bodyshot).toBe(false)
  })

  it('resolves the head boundary: just inside hits, just outside misses', () => {
    const r = createShotResult()
    // Exact tangent-yaw for a ray pitched at the head centre: solving
    // distance² = r² for δ gives
    // cos δ = (slant·√(slant² − r²) − h²) / D².
    const slant2 = DIST * DIST + HEAD_Y * HEAD_Y
    const slant = Math.sqrt(slant2)
    const cosDelta =
      (slant * Math.sqrt(slant2 - HEAD_R * HEAD_R) - HEAD_Y * HEAD_Y) / (DIST * DIST)
    const tangentDeg = (Math.acos(cosDelta) * 180) / Math.PI
    const pitch = pitchForHeight(HEAD_Y)
    // Marginally inside the tangent angle (error scales ~linearly: 1e-4
    // relative margin is ≫ float noise and ≪ the head's 0.1 m radius).
    classifyShot(shotAt(tangentDeg * (1 - 1e-4), pitch), 0, DIST, r)
    expect(r.hit).toBe(true)
    expect(r.part).toBe('head')
    // Marginally outside.
    classifyShot(shotAt(tangentDeg * (1 + 1e-4), pitch), 0, DIST, r)
    expect(r.hit).toBe(false)
  })

  it('scales endpoint error in head radii (±1 = edge of head)', () => {
    const r = createShotResult()
    // Aim 1° right of the head centre: errorDegX ≈ 1, radii = tan(1°)·slant / r.
    const pitch = pitchForHeight(HEAD_Y)
    classifyShot(shotAt(1, pitch), 0, DIST, r)
    expect(r.errorDegX).toBeCloseTo(1, 6)
    const slant = Math.sqrt(DIST * DIST + HEAD_Y * HEAD_Y)
    expect(r.errorHeadRadiiX).toBeCloseTo((Math.tan((Math.PI / 180) * 1) * slant) / HEAD_R, 6)
    // Vertical: aim one head-radius above centre.
    const radiusPitch = pitchForHeight(HEAD_Y + HEAD_R)
    classifyShot(shotAt(0, radiusPitch), 0, DIST, r)
    expect(r.errorDegY).toBeGreaterThan(0)
    expect(r.errorHeadRadiiY).toBeGreaterThan(0.99)
    expect(r.errorHeadRadiiY).toBeLessThan(1.01)
  })

  it('signs errors: positive = right of / above centre', () => {
    const r = createShotResult()
    const pitch = pitchForHeight(HEAD_Y)
    classifyShot(shotAt(2, pitch), 0, DIST, r)
    expect(r.errorDegX).toBeGreaterThan(0)
    classifyShot(shotAt(-2, pitch), 0, DIST, r)
    expect(r.errorDegX).toBeLessThan(0)
    classifyShot(shotAt(0, pitch + 1), 0, DIST, r)
    expect(r.errorDegY).toBeGreaterThan(0)
    classifyShot(shotAt(0, pitch - 1), 0, DIST, r)
    expect(r.errorDegY).toBeLessThan(0)
  })

  it('accounts for the bot’s lateral offset', () => {
    const r = createShotResult()
    const botX = 3
    const yaw = (Math.atan2(botX, DIST) * 180) / Math.PI
    classifyShot(shotAt(yaw, pitchForHeight(HEAD_Y)), botX, DIST, r)
    expect(r.hit).toBe(true)
    expect(r.part).toBe('head')
    expect(Math.abs(r.errorDegX)).toBeLessThan(1e-9)
    expect(Math.abs(r.errorHeadRadiiX)).toBeLessThan(1e-9)
    // Aiming straight ahead while the bot is offset is a clean miss.
    classifyShot(shotAt(0, pitchForHeight(HEAD_Y)), botX, DIST, r)
    expect(r.hit).toBe(false)
  })

  it('applies the scale factor as a uniform scale about the bot origin (B1.5)', () => {
    // HITBOX_CONFIG is the validated singleton; mutate its scaleFactor and
    // restore it afterwards so other tests see the shipped value.
    const cfg = HITBOX_CONFIG as unknown as { scaleFactor: number }
    const prev = cfg.scaleFactor
    cfg.scaleFactor = 2 // head: r 0.10 → 0.20, centre y 1.55 → 3.10
    try {
      const r = createShotResult()
      // A ray pitched at the SCALED head centre hits the head. Under the
      // old radial-only semantics the centre stayed at 1.55 and this ray
      // (aimed at 3.10 m height) missed everything.
      classifyShot(shotAt(0, pitchForHeight(HEAD_Y * 2)), 0, DIST, r)
      expect(r.part).toBe('head')
      expect(Math.abs(r.errorDegY)).toBeLessThan(1e-9)
      // The scaled tangent boundary doubles: aiming just outside the
      // doubled head misses, just inside hits. Exact tangent: with the
      // head centre at slant distance L = √(D²+h²) and the ray pitched at
      // the centre, the point-to-ray distance is r when
      // cosΔ = (L·√(L²−r²) − h²) / D².
      const h2 = HEAD_Y * 2
      const slant2 = Math.sqrt(DIST * DIST + h2 * h2) // L
      const cosDelta =
        (slant2 * Math.sqrt(slant2 * slant2 - (2 * HEAD_R) * (2 * HEAD_R)) - h2 * h2) /
        (DIST * DIST)
      const tangentDeg = (Math.acos(cosDelta) * 180) / Math.PI
      const pitch = pitchForHeight(HEAD_Y * 2)
      classifyShot(shotAt(tangentDeg * (1 - 1e-4), pitch), 0, DIST, r)
      expect(r.hit).toBe(true)
      classifyShot(shotAt(tangentDeg * (1 + 1e-4), pitch), 0, DIST, r)
      expect(r.hit).toBe(false)
      // The head-radius unit conversion uses the scaled radius and the
      // scaled slant distance: a 1° yaw offset at the scaled head centre
      // is tan(1°)·L metres, divided by the doubled radius.
      classifyShot(shotAt(1, pitch), 0, DIST, r)
      const radii2 = r.errorHeadRadiiX
      const offM = Math.tan((1 * Math.PI) / 180) * slant2
      expect(radii2).toBeCloseTo(offM / (2 * HEAD_R), 9)
      cfg.scaleFactor = prev
      classifyShot(shotAt(1, pitchForHeight(HEAD_Y)), 0, DIST, r)
      expect(r.errorHeadRadiiX).toBeGreaterThan(radii2) // smaller head = more radii
    } finally {
      cfg.scaleFactor = prev
    }
  })

  it('writes into the preallocated result (no fresh object required)', () => {
    const r = createShotResult()
    const returned = classifyShot(shotAt(0, pitchForHeight(HEAD_Y)), 0, DIST, r)
    expect(returned).toBe(r)
  })
})
