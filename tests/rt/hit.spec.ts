/**
 * Hit-loop seam tests (B2.1 loop 2): ray construction goldens, unit length,
 * sign conventions, and the resolution against a preallocated packet.
 */
import { describe, expect, it } from 'vitest'
import { lookDirection, resolveShotAtEvent } from '../../src/rt/hit'

describe('lookDirection (analytic ray from orientation)', () => {
  it('yaw 0 / pitch 0 looks down -Z', () => {
    const out = { dirX: 0, dirY: 0, dirZ: 0 }
    lookDirection(0, 0, out)
    expect(out.dirX).toBeCloseTo(0, 12)
    expect(out.dirY).toBeCloseTo(0, 12)
    expect(out.dirZ).toBeCloseTo(-1, 12)
  })

  it('yaw +90 looks toward +X (screen-right)', () => {
    const out = { dirX: 0, dirY: 0, dirZ: 0 }
    lookDirection(90, 0, out)
    expect(out.dirX).toBeCloseTo(1, 9)
    expect(out.dirZ).toBeCloseTo(0, 9)
  })

  it('yaw -90 looks toward -X', () => {
    const out = { dirX: 0, dirY: 0, dirZ: 0 }
    lookDirection(-90, 0, out)
    expect(out.dirX).toBeCloseTo(-1, 9)
  })

  it('pitch +90 looks straight up; pitch -90 straight down', () => {
    const up = { dirX: 0, dirY: 0, dirZ: 0 }
    lookDirection(0, 90, up)
    expect(up.dirY).toBeCloseTo(1, 9)
    const down = { dirX: 0, dirY: 0, dirZ: 0 }
    lookDirection(0, -90, down)
    expect(down.dirY).toBeCloseTo(-1, 9)
  })

  it('is a unit vector for mixed angles', () => {
    const out = { dirX: 0, dirY: 0, dirZ: 0 }
    for (const yaw of [-170, -45, 0, 33.7, 160]) {
      for (const pitch of [-89, -12, 0, 12, 89]) {
        lookDirection(yaw, pitch, out)
        expect(Math.hypot(out.dirX, out.dirY, out.dirZ)).toBeCloseTo(1, 12)
      }
    }
  })

  it('45-degree yaw cancels the -Z forward component', () => {
    const out = { dirX: 0, dirY: 0, dirZ: 0 }
    lookDirection(45, 0, out)
    expect(out.dirX).toBeCloseTo(Math.SQRT1_2, 12)
    expect(out.dirZ).toBeCloseTo(-Math.SQRT1_2, 12)
  })
})

describe('resolveShotAtEvent (click-time packet)', () => {
  it('records the event time, orientation and ray without mutating the state', () => {
    const snapshot = { t: 1234.5, yawDeg: 27.3, pitchDeg: -4.2 }
    const out = { t: 0, yawDeg: 0, pitchDeg: 0, dirX: 0, dirY: 0, dirZ: 0 }
    resolveShotAtEvent(snapshot, out)
    expect(out.t).toBe(1234.5)
    expect(out.yawDeg).toBe(27.3)
    expect(out.pitchDeg).toBe(-4.2)
    const expected = { dirX: 0, dirY: 0, dirZ: 0 }
    lookDirection(27.3, -4.2, expected)
    expect(out.dirX).toBeCloseTo(expected.dirX, 15)
    expect(out.dirY).toBeCloseTo(expected.dirY, 15)
    expect(out.dirZ).toBeCloseTo(expected.dirZ, 15)
    // Snapshot untouched.
    expect(snapshot).toEqual({ t: 1234.5, yawDeg: 27.3, pitchDeg: -4.2 })
  })
})
