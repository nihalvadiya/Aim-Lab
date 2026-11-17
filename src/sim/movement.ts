/**
 * Target movement profiles (PART B 5.2): stationary, linear strafe,
 * strafe with counter-strafe stops, random direction changes with reaction
 * delay, peek-and-stop, jiggle peek. Speeds come from the root
 * movement.json (sources + approximate flags); profile cadence parameters
 * are starting defaults per A.2 item 15.
 *
 * Determinism: the random profiles use a seeded mulberry32 PRNG — the same
 * seed and the same advanceTo call sequence produce bit-identical
 * trajectories (tested). Zero-allocation: advanceTo mutates in place and
 * never allocates, so it can run inside the render loop.
 *
 * Coordinate convention: lateral position along world X in metres, bounded
 * to ±rangeM; the bot faces the camera at the origin. Stop phases decelerate
 * linearly to zero over the stop-timing window (Riot 2020 model, approximate
 * — movement.json), integrated in 5 ms sub-steps.
 */
import movementJson from '../../movement.json'

export type MovementProfileId =
  | 'stationary'
  | 'linear-strafe'
  | 'strafe-stop'
  | 'random-dir'
  | 'peek-stop'
  | 'jiggle-peek'

export const MOVEMENT_PROFILE_IDS: readonly MovementProfileId[] = [
  'stationary',
  'linear-strafe',
  'strafe-stop',
  'random-dir',
  'peek-stop',
  'jiggle-peek'
]

export interface MovementConfig {
  readonly speeds: { readonly runWithRifleMs: number }
  readonly profiles: {
    readonly linearStrafe: { readonly speedMs: number; readonly rangeM: number }
    readonly strafeStop: { readonly speedMs: number; readonly rangeM: number; readonly stopMs: number; readonly holdMs: number; readonly runMinMs: number; readonly runMaxMs: number }
    readonly randomDir: { readonly speedMs: number; readonly rangeM: number; readonly reactionDelayMs: number; readonly segmentMinMs: number; readonly segmentMaxMs: number }
    readonly peekStop: { readonly speedMs: number; readonly peekDistanceM: number; readonly stopMs: number; readonly holdMinMs: number; readonly holdMaxMs: number }
    readonly jigglePeek: { readonly speedMs: number; readonly peekDistanceM: number; readonly stopMs: number; readonly holdMs: number }
  }
}

/** The parsed movement configuration (root movement.json). */
export const MOVEMENT_CONFIG: MovementConfig = movementJson as unknown as MovementConfig

/** Deterministic PRNG (mulberry32). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const EPS_MS = 1e-9
/** Position tolerance for "at home / at the exposure point" checks (1 µm; the stop integral is exact). */
const AT_TARGET_EPS_M = 1e-6

/**
 * Bot lateral motion. `advanceTo(tMs)` must be called with monotonically
 * non-decreasing timestamps; the current lateral position is `xM` and the
 * current velocity `vMs` (m/s, signed).
 */
export class BotMotion {
  xM = 0
  vMs = 0

  private profile: MovementProfileId
  private readonly cfg: MovementConfig
  private readonly rng: () => number
  private tMs = 0
  // Phase state.
  private dir = 1 // ±1
  private phase: 'move' | 'stop' | 'hold' = 'hold'
  private phaseEndMs = 0
  private stopStartMs = 0
  private stopStartVMs = 0
  private stopDurationMs = 0

  constructor(profile: MovementProfileId, seed = 0x5eed) {
    if (!MOVEMENT_PROFILE_IDS.includes(profile)) {
      throw new RangeError(`unknown movement profile "${String(profile)}"`)
    }
    this.profile = profile
    this.cfg = MOVEMENT_CONFIG
    this.rng = mulberry32(seed)
    this.beginAt(0)
  }

  /**
   * Switch to a new profile and restart from home at t = 0. The PRNG keeps
   * its internal state, so the sequence stays deterministic per seed.
   */
  reconfigure(profile: MovementProfileId): void {
    if (!MOVEMENT_PROFILE_IDS.includes(profile)) {
      throw new RangeError(`unknown movement profile "${String(profile)}"`)
    }
    this.profile = profile
    this.tMs = 0
    this.dir = 1
    this.xM = 0
    this.vMs = 0
    this.phase = 'hold'
    this.phaseEndMs = 0
    this.stopStartMs = 0
    this.stopStartVMs = 0
    this.stopDurationMs = 0
    this.beginAt(0)
  }

  private rand(min: number, max: number): number {
    return min + this.rng() * (max - min)
  }

  /** Distance (m, positive) from the current x to the bound in `dir`. */
  private distToBound(rangeM: number): number {
    const bound = this.dir * rangeM
    return Math.abs(bound - this.xM)
  }

  /** Set up the first phase at t0 (construction). */
  private beginAt(t0: number): void {
    const p = this.cfg.profiles
    switch (this.profile) {
      case 'stationary':
        this.phase = 'hold'
        this.vMs = 0
        this.phaseEndMs = Infinity
        break
      case 'linear-strafe':
        this.phase = 'move'
        this.vMs = p.linearStrafe.speedMs
        this.phaseEndMs = Infinity
        break
      case 'strafe-stop':
        this.beginRun(t0, p.strafeStop.speedMs, p.strafeStop.rangeM, p.strafeStop.runMinMs, p.strafeStop.runMaxMs, p.strafeStop.stopMs)
        break
      case 'random-dir':
        this.phase = 'move'
        this.vMs = this.dir * p.randomDir.speedMs
        this.phaseEndMs = t0 + this.rand(p.randomDir.segmentMinMs, p.randomDir.segmentMaxMs)
        break
      case 'peek-stop':
        this.phase = 'hold'
        this.vMs = 0
        this.phaseEndMs = t0 + this.rand(p.peekStop.holdMinMs, p.peekStop.holdMaxMs)
        break
      case 'jiggle-peek':
        this.phase = 'hold'
        this.vMs = 0
        this.phaseEndMs = t0 + p.jigglePeek.holdMs
        break
    }
  }

  /** Begin a bounded run for run-based profiles (strafe-stop). */
  private beginRun(t0: number, speedMs: number, rangeM: number, runMinMs: number, runMaxMs: number, stopMs: number): void {
    this.phase = 'move'
    this.vMs = this.dir * speedMs
    const randRun = this.rand(runMinMs, runMaxMs)
    // Cap the run so the subsequent stop deceleration ends exactly at the
    // bound: run distance + decel distance = distToBound.
    const decelDist = (speedMs * stopMs) / 2000
    const runDist = Math.max(0, this.distToBound(rangeM) - decelDist)
    const cappedRunMs = (runDist / speedMs) * 1000
    this.phaseEndMs = t0 + Math.min(randRun, cappedRunMs)
  }

  /** Begin a linear-deceleration stop toward `targetX` ending exactly there. */
  private beginStop(t: number, stopMs: number, targetX: number): void {
    this.phase = 'stop'
    this.stopStartMs = t
    this.stopDurationMs = stopMs
    // Linear decel from v0 to 0 over stopMs covers v0·stopMs/2 metres.
    const dist = targetX - this.xM
    this.stopStartVMs = (dist / (stopMs / 1000)) * 2
    this.vMs = this.stopStartVMs
    this.phaseEndMs = t + stopMs
  }

  /** Advance the simulation to `tMs` (must be ≥ the previous timestamp). */
  advanceTo(tMs: number): void {
    if (!Number.isFinite(tMs) || tMs < this.tMs - EPS_MS) {
      throw new RangeError('advanceTo requires a monotonic timestamp')
    }
    if (tMs === this.tMs) return
    const p = this.cfg.profiles
    for (;;) {
      let sliceEnd = Math.min(tMs, this.phaseEndMs)
      // Bounce profiles: cut the slice at the exact bound-crossing instant.
      if (this.phase === 'move' && this.vMs !== 0) {
        const rangeM =
          this.profile === 'linear-strafe'
            ? p.linearStrafe.rangeM
            : this.profile === 'random-dir'
              ? p.randomDir.rangeM
              : null
        if (rangeM !== null) {
          const bound = this.vMs > 0 ? rangeM : -rangeM
          const tbMs = ((bound - this.xM) / this.vMs) * 1000
          if (tbMs >= 0 && this.tMs + tbMs < sliceEnd) {
            sliceEnd = this.tMs + tbMs
          }
        }
      }
      const dtMs = sliceEnd - this.tMs
      if (dtMs > EPS_MS) {
        this.integrate(dtMs)
        this.tMs = sliceEnd
      }
      if (sliceEnd >= tMs - EPS_MS) break
      // A phase boundary or a bounce happened at sliceEnd.
      const bounced =
        this.phase === 'move' &&
        (this.profile === 'linear-strafe' || this.profile === 'random-dir') &&
        Math.abs(sliceEnd - this.phaseEndMs) > EPS_MS
      if (bounced) {
        this.xM = this.vMs > 0 ? this.boundFor() : -this.boundFor()
        this.vMs = -this.vMs
      } else {
        this.nextPhase(sliceEnd)
      }
    }
  }

  private boundFor(): number {
    const p = this.cfg.profiles
    return this.profile === 'linear-strafe' ? p.linearStrafe.rangeM : p.randomDir.rangeM
  }

  /**
   * Integrate over dtMs. Constant velocity is exact; the stop phase uses
   * the closed-form linear-decel integral x(e) = x0 + v0·t − v0·t²/(2·T)
   * so a stop lands exactly on its target (up to float rounding).
   */
  private integrate(dtMs: number): void {
    if (this.phase !== 'stop') {
      this.xM += this.vMs * (dtMs / 1000)
      return
    }
    const T = this.stopDurationMs
    const e0 = this.tMs - this.stopStartMs
    const e1 = Math.min(e0 + dtMs, T)
    const ds =
      (this.stopStartVMs * (e1 - e0)) / 1000 -
      (this.stopStartVMs * (e1 * e1 - e0 * e0)) / (2 * T * 1000)
    this.xM += ds
    this.tMs += e1 - e0
    const frac = e1 / T
    this.vMs = frac >= 1 ? 0 : this.stopStartVMs * (1 - frac)
  }

  /** Transition out of the current phase at time t. */
  private nextPhase(t: number): void {
    const p = this.cfg.profiles
    switch (this.profile) {
      case 'stationary':
      case 'linear-strafe':
        return // infinite phases; never reached
      case 'strafe-stop': {
        if (this.phase === 'move') {
          this.beginStop(t, p.strafeStop.stopMs, this.xM + this.vMs * (p.strafeStop.stopMs / 2000))
        } else if (this.phase === 'stop') {
          this.phase = 'hold'
          this.vMs = 0
          this.phaseEndMs = t + p.strafeStop.holdMs
        } else {
          this.dir = -this.dir
          this.beginRun(t, p.strafeStop.speedMs, p.strafeStop.rangeM, p.strafeStop.runMinMs, p.strafeStop.runMaxMs, p.strafeStop.stopMs)
        }
        return
      }
      case 'random-dir': {
        if (this.phase === 'move') {
          this.phase = 'hold' // reaction delay: velocity 0
          this.vMs = 0
          this.phaseEndMs = t + p.randomDir.reactionDelayMs
        } else {
          this.dir = this.rng() < 0.5 ? 1 : -1
          this.phase = 'move'
          this.vMs = this.dir * p.randomDir.speedMs
          this.phaseEndMs = t + this.rand(p.randomDir.segmentMinMs, p.randomDir.segmentMaxMs)
        }
        return
      }
      case 'peek-stop': {
        if (this.phase === 'hold') {
          if (Math.abs(this.xM) < AT_TARGET_EPS_M) {
            // At home: peek out and stop at the exposure point.
            this.dir = this.rng() < 0.5 ? 1 : -1
            this.beginStop(t, p.peekStop.stopMs, this.dir * p.peekStop.peekDistanceM)
          } else {
            // Exposed: return home and hold there.
            this.beginStop(t, p.peekStop.stopMs, 0)
          }
        } else {
          this.phase = 'hold'
          this.vMs = 0
          this.phaseEndMs = t + this.rand(p.peekStop.holdMinMs, p.peekStop.holdMaxMs)
        }
        return
      }
      case 'jiggle-peek': {
        if (this.phase === 'hold') {
          const atHome = Math.abs(this.xM) < AT_TARGET_EPS_M
          const target = atHome ? this.dir * p.jigglePeek.peekDistanceM : 0
          this.beginStop(t, p.jigglePeek.stopMs, target)
        } else {
          this.phase = 'hold'
          this.vMs = 0
          // Alternate sides: flip only when the bot has returned home.
          if (Math.abs(this.xM) < AT_TARGET_EPS_M) this.dir = -this.dir
          this.phaseEndMs = t + p.jigglePeek.holdMs
        }
        return
      }
    }
  }
}
