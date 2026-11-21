/**
 * PART B 15 + §7 tests: the shot classifier — analytic ray-vs-primitive
 * resolution at the click event, precision-core priority, boundary cases,
 * signed endpoint errors in degrees and target radii, and the
 * hit/headshot/bodyshot/miss flags for both target shapes.
 */
import { describe, expect, it } from 'vitest'
import { EYE_HEIGHT_M } from '../../core/hitboxes'
import { TARGET_CORE_FRACTION, targetHalfExtentM, type TargetShape } from '../../core/targets'
import { placeMountedTarget } from '../../core/placement'
import { lookDirection, type ShotEvent } from '../../src/rt/hit'
import { classifyShot, classifyShotAt, createShotResult, type ShotTarget } from '../../src/sim/target'

const DIST = 25
const R = targetHalfExtentM(1)
const CORE_R = R * TARGET_CORE_FRACTION
/** Free-play centre height relative to the eye (the target rests on the floor). */
const CENTER_Y = R - EYE_HEIGHT_M

function shotAt(yawDeg: number, pitchDeg: number): ShotEvent {
  const shot: ShotEvent = { t: 0, yawDeg, pitchDeg, dirX: 0, dirY: 0, dirZ: 0 }
  lookDirection(yawDeg, pitchDeg, shot)
  return shot
}

function pitchForHeight(yM: number, distM = DIST): number {
  return (Math.atan2(yM, distM) * 180) / Math.PI
}

/** Explicit target with its centre at eye level, for clean boundary maths. */
function eyeLevelTarget(shape: TargetShape, halfExtentM = R, distM = DIST): ShotTarget {
  return { shape, centerXM: 0, centerYM: 0, centerZM: -distM, halfExtentM }
}

describe('classifyShot (free-play wrapper)', () => {
  it('reports a precision hit when aimed at the centre', () => {
    const r = createShotResult()
    classifyShot(shotAt(0, pitchForHeight(CENTER_Y)), 0, DIST, r)
    expect(r.hit).toBe(true)
    expect(r.part).toBe('core')
    expect(r.headshot).toBe(true)
    expect(r.bodyshot).toBe(false)
    expect(Math.abs(r.errorDegX)).toBeLessThan(1e-9)
    expect(Math.abs(r.errorDegY)).toBeLessThan(1e-9)
    expect(Math.abs(r.errorHeadRadiiX)).toBeLessThan(1e-9)
    expect(Math.abs(r.errorHeadRadiiY)).toBeLessThan(1e-9)
  })

  it('reports a body hit in the outer shell', () => {
    const r = createShotResult()
    const yaw = (Math.asin((0.8 * R) / DIST) * 180) / Math.PI
    classifyShot(shotAt(yaw, pitchForHeight(CENTER_Y)), 0, DIST, r)
    expect(r.hit).toBe(true)
    expect(r.part).toBe('body')
    expect(r.headshot).toBe(false)
    expect(r.bodyshot).toBe(true)
  })

  it('reports a miss when aimed away', () => {
    const r = createShotResult()
    classifyShot(shotAt(45, pitchForHeight(CENTER_Y)), 0, DIST, r)
    expect(r.hit).toBe(false)
    expect(r.part).toBeNull()
    expect(r.headshot).toBe(false)
    expect(r.bodyshot).toBe(false)
  })

  it('accounts for the target lateral offset', () => {
    const r = createShotResult()
    const botX = 3
    const yaw = (Math.atan2(botX, DIST) * 180) / Math.PI
    classifyShot(shotAt(yaw, pitchForHeight(CENTER_Y)), botX, DIST, r)
    expect(r.hit).toBe(true)
    expect(r.part).toBe('core')
    expect(Math.abs(r.errorDegX)).toBeLessThan(1e-9)
    // Aiming straight ahead while the target is offset is a clean miss.
    classifyShot(shotAt(0, pitchForHeight(CENTER_Y)), botX, DIST, r)
    expect(r.hit).toBe(false)
  })

  it('applies the requested target scale', () => {
    const targetScale = 0.75
    const r = createShotResult()
    const scaledR = targetHalfExtentM(targetScale)
    const scaledY = scaledR - EYE_HEIGHT_M
    classifyShot(shotAt(0, pitchForHeight(scaledY, 40)), 0, 40, r, 'sphere', targetScale)
    expect(r.part).toBe('core')
    expect(Math.abs(r.errorDegY)).toBeLessThan(1e-9)
    // Aim one scaled radius off-centre: a body hit, and exactly one radius in
    // the reported unit.
    const yaw = (Math.asin((0.8 * scaledR) / 40) * 180) / Math.PI
    classifyShot(shotAt(yaw, pitchForHeight(scaledY, 40)), 0, 40, r, 'sphere', targetScale)
    expect(r.part).toBe('body')
    expect(r.errorHeadRadiiX).toBeCloseTo((Math.tan((yaw * Math.PI) / 180) * Math.sqrt(40 * 40 + scaledY * scaledY)) / scaledR, 6)
  })

  it('supports both shapes', () => {
    for (const shape of ['sphere', 'box'] as const) {
      const r = createShotResult()
      classifyShot(shotAt(0, pitchForHeight(CENTER_Y)), 0, DIST, r, shape)
      expect(r.part).toBe('core')
    }
  })

  it('writes into the preallocated result (no fresh object required)', () => {
    const r = createShotResult()
    const returned = classifyShot(shotAt(0, pitchForHeight(CENTER_Y)), 0, DIST, r)
    expect(returned).toBe(r)
  })
})

describe('classifyShotAt (arbitrary yaw offsets and target scale)', () => {
  const DEG = Math.PI / 180

  function targetAt(yawDeg: number, scale: number, distM = DIST): ShotTarget {
    const y = yawDeg * DEG
    return {
      shape: 'sphere',
      centerXM: distM * Math.sin(y),
      centerYM: 0,
      centerZM: -distM * Math.cos(y),
      halfExtentM: targetHalfExtentM(scale)
    }
  }

  it('hits at a large lateral offset the camera has turned to', () => {
    const r = createShotResult()
    classifyShotAt(shotAt(80, 0), targetAt(80, 1), r)
    expect(r.part).toBe('core')
    expect(Math.abs(r.errorDegX)).toBeLessThan(1e-9)
    expect(Math.abs(r.errorDegY)).toBeLessThan(1e-9)
  })

  it('reports the underflick when a target is still behind the view', () => {
    const r = createShotResult()
    classifyShotAt(shotAt(0, 0), targetAt(110, 1), r)
    expect(r.hit).toBe(false)
    expect(r.part).toBeNull()
    expect(r.errorDegX).toBeCloseTo(-110, 9)
    const turned = createShotResult()
    classifyShotAt(shotAt(110, 0), targetAt(110, 1), turned)
    expect(turned.part).toBe('core')
    expect(Math.abs(turned.errorDegX)).toBeLessThan(1e-9)
    // The signed chord offset stays meaningful for the behind case.
    expect(r.errorHeadRadiiX).toBeLessThan(0)
  })

  it('resolves the sphere silhouette boundary exactly', () => {
    const r = createShotResult()
    const tangentDeg = (Math.asin(R / DIST) * 180) / Math.PI
    classifyShotAt(shotAt(tangentDeg * (1 - 1e-6), 0), eyeLevelTarget('sphere'), r)
    expect(r.hit).toBe(true)
    classifyShotAt(shotAt(tangentDeg * (1 + 1e-6), 0), eyeLevelTarget('sphere'), r)
    expect(r.hit).toBe(false)
  })

  it('resolves the box side-face boundary exactly', () => {
    const r = createShotResult()
    // A box's silhouette is widest at its NEAR corners (z = -(DIST - R)), not
    // at the centre plane: the ray that grazes x = R does so on the near face.
    const tangentDeg = (Math.atan(R / (DIST - R)) * 180) / Math.PI
    classifyShotAt(shotAt(tangentDeg * (1 - 1e-6), 0), eyeLevelTarget('box'), r)
    expect(r.hit).toBe(true)
    classifyShotAt(shotAt(tangentDeg * (1 + 1e-6), 0), eyeLevelTarget('box'), r)
    expect(r.hit).toBe(false)
  })

  it('hits a box corner that the inscribed sphere would miss', () => {
    const r = createShotResult()
    const x = 0.9 * R
    const y = 0.9 * R
    const yaw = (Math.atan2(x, DIST) * 180) / Math.PI
    const pitch = (Math.atan2(y, DIST) * 180) / Math.PI
    classifyShotAt(shotAt(yaw, pitch), eyeLevelTarget('box'), r)
    expect(r.hit).toBe(true)
    // The sphere of the same half-extent does not reach that corner.
    classifyShotAt(shotAt(yaw, pitch), eyeLevelTarget('sphere'), r)
    expect(r.hit).toBe(false)
  })

  it('scales endpoint error in target radii (±1 = nominal edge)', () => {
    const r = createShotResult()
    classifyShotAt(shotAt(1, 0), eyeLevelTarget('sphere'), r)
    expect(r.errorDegX).toBeCloseTo(1, 6)
    expect(r.errorHeadRadiiX).toBeCloseTo((Math.tan(DEG) * DIST) / R, 6)
    // Vertical: aim one target-radius above centre.
    classifyShotAt(shotAt(0, pitchForHeight(R)), eyeLevelTarget('sphere'), r)
    expect(r.errorDegY).toBeGreaterThan(0)
    expect(r.errorHeadRadiiY).toBeGreaterThan(0.99)
    expect(r.errorHeadRadiiY).toBeLessThan(1.01)
  })

  it('signs errors: positive = right of / above centre', () => {
    const r = createShotResult()
    classifyShotAt(shotAt(2, 0), eyeLevelTarget('sphere'), r)
    expect(r.errorDegX).toBeGreaterThan(0)
    classifyShotAt(shotAt(-2, 0), eyeLevelTarget('sphere'), r)
    expect(r.errorDegX).toBeLessThan(0)
    classifyShotAt(shotAt(0, 1), eyeLevelTarget('sphere'), r)
    expect(r.errorDegY).toBeGreaterThan(0)
    classifyShotAt(shotAt(0, -1), eyeLevelTarget('sphere'), r)
    expect(r.errorDegY).toBeLessThan(0)
  })

  it('uses the precision core radius for the headshot boundary', () => {
    const r = createShotResult()
    // Concentric core: tangent at atan(coreR / DIST) on the front face.
    const coreTangentDeg = (Math.atan(CORE_R / DIST) * 180) / Math.PI
    classifyShotAt(shotAt(coreTangentDeg * 0.98, 0), eyeLevelTarget('sphere'), r)
    expect(r.part).toBe('core')
    classifyShotAt(shotAt(coreTangentDeg * 1.02, 0), eyeLevelTarget('sphere'), r)
    expect(r.hit).toBe(true)
    expect(r.part).toBe('body')
  })

  it('matches classifyShot for a straight-ahead offset target', () => {
    const botX = 3
    const target: ShotTarget = {
      shape: 'sphere',
      centerXM: botX,
      centerYM: CENTER_Y,
      centerZM: -DIST,
      halfExtentM: R
    }
    const shot = shotAt((Math.atan2(botX, DIST) * 180) / Math.PI, pitchForHeight(CENTER_Y))
    const a = createShotResult()
    const b = createShotResult()
    classifyShot(shot, botX, DIST, a)
    classifyShotAt(shot, target, b)
    expect(b).toEqual(a)
  })

  it('validates the target geometry and treats coordinates behind the eye as a miss', () => {
    const r = createShotResult()
    expect(() =>
      classifyShotAt(shotAt(0, 0), { shape: 'sphere', centerXM: 0, centerYM: 0, centerZM: -DIST, halfExtentM: 0 }, r)
    ).toThrow(/halfExtentM/)
    expect(() =>
      classifyShotAt(
        shotAt(0, 0),
        { shape: 'sphere', centerXM: Number.NaN, centerYM: 0, centerZM: -DIST, halfExtentM: R },
        r
      )
    ).toThrow(/finite/)
    expect(() =>
      classifyShotAt(
        shotAt(0, 0),
        { shape: 'pyramid' as TargetShape, centerXM: 0, centerYM: 0, centerZM: -DIST, halfExtentM: R },
        r
      )
    ).toThrow(/shape/)
    expect(() =>
      classifyShotAt(shotAt(0, 0), { shape: 'sphere', centerXM: 0, centerYM: 0, centerZM: 1, halfExtentM: R }, r)
    ).not.toThrow()
    expect(r.hit).toBe(false)
  })
})

describe('mounted placement and the hit classifier agree (end to end)', () => {
  // The viewport fills its ShotTarget from placeMountedTarget and draws the body
  // at the same centre; this pins that a shot aimed by that same placement
  // lands, and a shot at the stand below it does not.
  const aim = (yawDeg: number, pitchDeg: number): ShotEvent => {
    const shot: ShotEvent = { t: 0, yawDeg, pitchDeg, dirX: 0, dirY: 0, dirZ: 0 }
    lookDirection(yawDeg, pitchDeg, shot)
    return shot
  }
  for (const shape of ['sphere', 'box'] as const) {
    for (const [yawDeg, distanceM] of [
      [0, 10],
      [-15, 25],
      [22, 40]
    ] as const) {
      it(`${shape} at ${distanceM} m, yaw ${yawDeg}°`, () => {
        const p = placeMountedTarget({ yawDeg, distanceM, targetScale: 1 })
        const target: ShotTarget = {
          shape,
          centerXM: p.centerRelXM,
          centerYM: p.centerRelYM,
          centerZM: p.centerRelZM,
          halfExtentM: p.halfExtentM
        }
        const centre = classifyShotAt(aim(p.yawDeg, p.pitchDeg), target, createShotResult())
        expect(centre.hit).toBe(true)
        expect(centre.headshot).toBe(true)
        expect(Math.abs(centre.errorDegX)).toBeLessThan(1e-9)
        expect(Math.abs(centre.errorDegY)).toBeLessThan(1e-9)
        // Aim at the stand: 1.5 half-extents below the centre — scenery, not target.
        const standPitch = (Math.atan2(p.centerRelYM - 1.5 * p.halfExtentM, distanceM) * 180) / Math.PI
        expect(classifyShotAt(aim(p.yawDeg, standPitch), target, createShotResult()).hit).toBe(false)
      })
    }
  }
})
