/**
 * PART B 5.2 tests: the six movement profiles — determinism (bit-identical
 * replay), bounds respected, stops landing exactly on target, monotonic
 * timestamps required and reconfigure.
 */
import { describe, expect, it } from 'vitest'
import {
  BotMotion,
  MOVEMENT_CONFIG,
  MOVEMENT_PROFILE_IDS,
  mulberry32,
  type MovementProfileId
} from '../../src/sim/movement'

const RANGE = MOVEMENT_CONFIG.profiles.linearStrafe.rangeM // 4 m
const STEP_MS = 16

/** Replay a profile for `ms`, sampling position/velocity every step. */
function replay(profile: MovementProfileId, ms: number, seed = 0x5eed, stepMs = STEP_MS): Array<{ t: number; x: number; v: number }> {
  const bot = new BotMotion(profile, seed)
  const samples: Array<{ t: number; x: number; v: number }> = []
  for (let t = 0; t <= ms; t += stepMs) {
    bot.advanceTo(t)
    samples.push({ t, x: bot.xM, v: bot.vMs })
  }
  return samples
}

describe('mulberry32', () => {
  it('is deterministic per seed and differs across seeds', () => {
    const a = mulberry32(42)
    const b = mulberry32(42)
    const c = mulberry32(43)
    for (let i = 0; i < 100; i++) {
      const va = a()
      const vb = b()
      const vc = c()
      expect(va).toBe(vb)
      expect(va).not.toBe(vc)
    }
  })
})

describe('BotMotion', () => {
  it('rejects unknown profiles', () => {
    expect(() => new BotMotion('nope' as MovementProfileId)).toThrow(RangeError)
    const bot = new BotMotion('stationary')
    expect(() => bot.reconfigure('nope' as MovementProfileId)).toThrow(RangeError)
  })

  it('requires monotonic timestamps', () => {
    const bot = new BotMotion('linear-strafe')
    bot.advanceTo(100)
    expect(() => bot.advanceTo(50)).toThrow(RangeError)
    expect(() => bot.advanceTo(Number.NaN)).toThrow(RangeError)
    bot.advanceTo(100) // same timestamp is a no-op, not an error
    const reference = new BotMotion('linear-strafe')
    reference.advanceTo(100)
    expect(bot.xM).toBeCloseTo(reference.xM, 9)
  })

  it('stationary never moves', () => {
    const bot = new BotMotion('stationary')
    bot.advanceTo(60_000)
    expect(bot.xM).toBe(0)
    expect(bot.vMs).toBe(0)
  })

  it('linear-strafe keeps constant speed within bounds', () => {
    const samples = replay('linear-strafe', 30_000)
    for (const s of samples) {
      expect(Math.abs(s.x)).toBeLessThanOrEqual(RANGE + 1e-9)
      expect(Math.abs(Math.abs(s.v) - MOVEMENT_CONFIG.profiles.linearStrafe.speedMs)).toBeLessThan(1e-9)
    }
    // It actually travels: both extremes are reached.
    const minX = Math.min(...samples.map((s) => s.x))
    const maxX = Math.max(...samples.map((s) => s.x))
    expect(maxX - minX).toBeGreaterThan(2 * RANGE - 0.2)
  })

  it('strafe-stop reaches zero velocity at stops and stays in bounds', () => {
    const samples = replay('strafe-stop', 30_000)
    let sawStop = false
    let sawMove = false
    for (const s of samples) {
      expect(Math.abs(s.x)).toBeLessThanOrEqual(RANGE + 1e-6)
      if (s.v === 0) sawStop = true
      else sawMove = true
    }
    expect(sawStop).toBe(true)
    expect(sawMove).toBe(true)
    // Every resting position is a legitimate stop point (inside bounds).
    for (const s of samples) {
      if (s.v === 0) expect(Math.abs(s.x)).toBeLessThanOrEqual(RANGE + 1e-6)
    }
  })

  it('random-dir alternates movement and reaction-delay holds within bounds', () => {
    const samples = replay('random-dir', 30_000)
    let sawHold = false
    let sawMove = false
    for (const s of samples) {
      expect(Math.abs(s.x)).toBeLessThanOrEqual(RANGE + 1e-9)
      if (s.v === 0) sawHold = true
      else sawMove = true
    }
    expect(sawHold).toBe(true)
    expect(sawMove).toBe(true)
  })

  it('peek-stop stops exactly at home or the exposure point', () => {
    const peek = MOVEMENT_CONFIG.profiles.peekStop.peekDistanceM
    const samples = replay('peek-stop', 30_000, 0x5eed, 4)
    let sawExposed = false
    for (const s of samples) {
      if (s.v === 0) {
        // Resting positions are exactly home (0) or the exposure point (±peek).
        const atHome = Math.abs(Math.abs(s.x)) < 1e-6
        const atPeek = Math.abs(Math.abs(s.x) - peek) < 1e-6
        expect(atHome || atPeek).toBe(true)
        if (atPeek) sawExposed = true
      }
    }
    expect(sawExposed).toBe(true)
  })

  it('jiggle-peek stays within its peek distance and alternates sides', () => {
    const peek = MOVEMENT_CONFIG.profiles.jigglePeek.peekDistanceM
    const samples = replay('jiggle-peek', 30_000, 0x5eed, 4)
    let sawLeft = false
    let sawRight = false
    for (const s of samples) {
      expect(Math.abs(s.x)).toBeLessThanOrEqual(peek + 1e-6)
      if (s.x > peek / 2) sawRight = true
      if (s.x < -peek / 2) sawLeft = true
    }
    expect(sawLeft).toBe(true)
    expect(sawRight).toBe(true)
  })

  it('replays bit-identically for the same seed and call sequence', () => {
    const a = replay('random-dir', 10_000)
    const b = replay('random-dir', 10_000)
    expect(a.length).toBe(b.length)
    for (let i = 0; i < a.length; i++) {
      const sa = a[i]
      const sb = b[i]
      if (!sa || !sb) throw new Error('length mismatch')
      expect(Object.is(sa.x, sb.x)).toBe(true)
      expect(Object.is(sa.v, sb.v)).toBe(true)
    }
    const c = replay('strafe-stop', 10_000)
    const d = replay('strafe-stop', 10_000)
    expect(c.length).toBe(d.length)
    for (let i = 0; i < c.length; i++) {
      const sc = c[i]
      const sd = d[i]
      if (!sc || !sd) throw new Error('length mismatch')
      expect(Object.is(sc.x, sd.x)).toBe(true)
    }
  })

  it('produces different trajectories for different seeds', () => {
    const a = replay('random-dir', 5_000, 1)
    const b = replay('random-dir', 5_000, 2)
    const same = a.every((s, i) => {
      const sb = b[i]
      return sb !== undefined && Object.is(s.x, sb.x)
    })
    expect(same).toBe(false)
  })

  it('is consistent under variable advanceTo chunking (integral)', () => {
    // Summing small steps must reach the same position as one big step.
    const big = new BotMotion('linear-strafe')
    big.advanceTo(2_000)
    const small = new BotMotion('linear-strafe')
    for (let t = 0; t <= 2_000; t += 50) small.advanceTo(t)
    small.advanceTo(2_000)
    expect(small.xM).toBeCloseTo(big.xM, 9)
  })

  it('reconfigure switches profile and returns home', () => {
    const bot = new BotMotion('linear-strafe')
    bot.advanceTo(3_000)
    expect(bot.xM).not.toBe(0)
    bot.reconfigure('strafe-stop')
    expect(bot.xM).toBe(0)
    expect(bot.vMs).not.toBe(0) // a fresh run begins
    bot.advanceTo(1_000)
    expect(Number.isFinite(bot.xM)).toBe(true)
  })

  it('all six profiles run ten seconds without NaN', () => {
    expect(MOVEMENT_PROFILE_IDS).toHaveLength(6)
    for (const profile of MOVEMENT_PROFILE_IDS) {
      const bot = new BotMotion(profile, 7)
      for (let t = 0; t <= 10_000; t += 8) bot.advanceTo(t)
      expect(Number.isFinite(bot.xM)).toBe(true)
      expect(Number.isFinite(bot.vMs)).toBe(true)
    }
  })
})
