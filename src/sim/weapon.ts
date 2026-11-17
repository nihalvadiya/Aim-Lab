/**
 * Weapon behaviour simulation (PART B 5.3): fire scheduling, magazine and
 * reload state, ADS/zoom state, spread (first-shot accuracy + bloom +
 * movement inaccuracy + landing penalty + crouch multiplier) and the
 * APPROXIMATE recoil pattern. All timing from `weapons.json` /
 * `data/verified/07-weapons.json` (patch 13.10); the recoil shape, bloom
 * cadence, recovery rate and scope-in delay are UNVERIFIED starting
 * defaults (A.2 item 15) — `sprayScoringEnabled` is false for every weapon
 * until a recoil pattern is verified (B5.3).
 *
 * Semantics decisions (recorded in docs/CHANGELOG.md):
 * - Semi-automatic weapons fire at most one shot per `pressFire`; a press
 *   during the fire-interval cooldown is DROPPED, never queued.
 * - Automatic weapons fire while `held` at the exact cadence
 *   (interval = 1000/rps). A press is also the first held shot.
 * - An empty press is a dry fire: no shot, no cooldown change, no
 *   auto-reload (manual R only).
 * - Reload keeps the rounds already in the magazine, takes `reloadSeconds`,
 *   and restores a full magazine. Firing during a reload is dropped.
 *   Per-bullet/per-barrel reload steps (Marshal, Outlaw) are NOT modelled
 *   (semantics unverified; the full-reload time is used).
 * - `equip` cancels a reload in progress (the magazine keeps its
 *   pre-reload count) and starts the equip window; firing during it is
 *   dropped. Leaving equip/reload clamps the next scheduled shot to the
 *   transition instant so a held trigger cannot dump catch-up shots.
 * - ADS (rifles/SMG) switches fire rate and spread cone immediately.
 * - Scoped weapons have a scope-in window (approximate default): during it
 *   the HIPFIRE cone applies; after it the scoped (perfect, standing) cone.
 *   The scope-out window (B5.3 "unscope time"; approximate default 0 s, i.e.
 *   the optic returns to hipfire at the release instant) keeps the scoped
 *   cone for a measured non-zero delay; re-scoping inside it cancels the
 *   scope-out without a second scope-in delay. Fire rate follows the zoom
 *   input, not the optic state.
 *   The Operator's dual zoom (2.5x/5x) toggles between level indexes.
 * - Movement inaccuracy: standing 0, walking/running/airborne from the
 *   per-weapon table; crouched while moving uses the smaller crouchedMove
 *   penalty; the crouch spread multiplier applies when crouched and not
 *   airborne. Landing after being airborne adds +7 deg for 0.225 s
 *   (patch 1.09 values, verified qualitative rule).
 * - Bloom grows per shot toward the per-gun max spread while the trigger is
 *   held and recovers linearly once the trigger is released (recovery does
 *   NOT accrue between the shots of one held burst — with the default
 *   recovery rate it would otherwise cancel the per-shot growth entirely —
 *   and recovery is PERSISTED at sync time so a re-press cannot un-recover
 *   it; unverified default semantics, recorded in docs/CHANGELOG.md). The
 *   recoil index and bloom reset after the recoil-reset gap (both
 *   unverified defaults). A weapon without a published max spread (Ghost)
 *   does not bloom.
 *
 * Determinism: a seeded mulberry32 PRNG with a FIXED consumption order per
 * shot (recoil drift, then spread disc r/theta) — the same seed and the
 * same call sequence produce bit-identical shots (tested). Zero
 * allocation in the hot path: the shot ring is preallocated and every
 * method mutates in place.
 */
import { WEAPONS_CONFIG, effectiveFireRateRps, movementPenaltyDeg, type PlayerMoveState, type WeaponSpec } from '../../core/weapons'
import { mulberry32 } from './movement'

const DEFAULTS = WEAPONS_CONFIG.approximateDefaults

export type WeaponState = 'equipping' | 'ready' | 'reloading'
export type BlockedReason = 'equipping' | 'reloading' | 'empty' | 'cooldown' | null

/** One fired shot, written into a preallocated ring entry. */
export interface WeaponShot {
  tMs: number
  ammoBefore: number
  /** Total spread cone the bullet was sampled in (degrees). */
  spreadDeg: number
  /** Recoil aim offset for this shot (degrees; +Y = climb). */
  recoilXDeg: number
  recoilYDeg: number
  /** Random spread deviation inside the cone (degrees; +Y = up). */
  devXDeg: number
  devYDeg: number
  zoomed: boolean
  /** Scoped weapons: whether the scope-in window had completed. */
  scopedReady: boolean
}

export interface WeaponSimOptions {
  seed?: number
}

const SHOT_RING_SIZE = 256

/** Two floating-point times are equal when they differ by less than this (ms). */
const EPS_MS = 1e-9

export class WeaponSim {
  ammo: number
  state: WeaponState = 'equipping'
  stateUntilMs: number
  zoomed = false
  zoomLevel = 0

  /** Blocked reason of the last pressFire that did not fire (null = it fired or none attempted). */
  lastBlocked: BlockedReason = null
  /** Number of shots fired by the most recent public call. */
  shotsInLastCall = 0

  private readonly spec: WeaponSpec
  private readonly rng: () => number
  private readonly recoilResetMs: number
  private readonly recoveryDegPerSec: number
  private readonly scopeInMs: number
  private readonly unscopeMs: number
  private readonly landingPenaltyDeg: number
  private readonly landingWindowMs: number
  private readonly bloomPerShotDeg: number
  private readonly climbMaxDeg: number
  private readonly climbShots: number
  private readonly driftMaxDeg: number

  private tMs = 0
  private held = false
  private stateIsReload = false
  private nextShotAtMs = 0
  private lastShotMs = -Infinity
  private shotIndex = 0
  private bloomDeg = 0
  /** Bloom cap in degrees above the first-shot cone (0 when no max spread is published). */
  private readonly bloomCapDeg: number
  /**
   * Instant from which unrecovered bloom counts. Infinity = suspended
   * (trigger held, or nothing to recover). Recovery is PERSISTED into
   * bloomDeg at sync time so re-pressing the trigger cannot un-recover it.
   */
  private recoveryFromMs = Infinity
  private scopedReady = false
  private scopedReadyAtMs = 0
  /** End of a non-zero scope-out window (Infinity = no scope-out pending). */
  private scopedUntilMs = Infinity
  private moveState: PlayerMoveState = 'standing'
  private crouched = false
  private landingUntilMs = -Infinity
  private readonly ring: WeaponShot[]
  private ringWrite = 0

  constructor(spec: WeaponSpec, options: WeaponSimOptions = {}) {
    this.spec = spec
    this.rng = mulberry32(options.seed ?? 0x5eed)
    this.recoilResetMs = DEFAULTS.recoilResetMs
    this.recoveryDegPerSec = DEFAULTS.spreadRecoveryDegPerSec
    this.scopeInMs = (spec.zoom.scopeInTimeSeconds ?? DEFAULTS.scopeInTimeSeconds) * 1000
    this.unscopeMs = (spec.zoom.unscopeTimeSeconds ?? DEFAULTS.unscopeTimeSeconds) * 1000
    this.landingPenaltyDeg = DEFAULTS.landingSpreadPenaltyDeg
    this.landingWindowMs = DEFAULTS.landingSpreadWindowSeconds * 1000
    this.climbMaxDeg = DEFAULTS.recoilClimbMaxDeg
    this.climbShots = DEFAULTS.recoilClimbShots
    this.driftMaxDeg = DEFAULTS.recoilDriftMaxDeg
    const cap = spec.maxSpreadDeg === null ? 0 : Math.max(0, spec.maxSpreadDeg - spec.firstShotAccuracyDeg)
    this.bloomCapDeg = cap
    this.bloomPerShotDeg = DEFAULTS.bloomToMaxShots > 0 ? cap / DEFAULTS.bloomToMaxShots : 0
    this.ammo = spec.magazine
    this.stateUntilMs = spec.equipSeconds * 1000
    this.ring = new Array<WeaponShot>(SHOT_RING_SIZE)
    for (let i = 0; i < SHOT_RING_SIZE; i++) {
      this.ring[i] = { tMs: 0, ammoBefore: 0, spreadDeg: 0, recoilXDeg: 0, recoilYDeg: 0, devXDeg: 0, devYDeg: 0, zoomed: false, scopedReady: false }
    }
  }

  /** The i-th shot fired by the most recent public call (i < shotsInLastCall). */
  shotAt(i: number): WeaponShot {
    return this.ring[(this.ringWrite - this.shotsInLastCall + i + SHOT_RING_SIZE * 2) % SHOT_RING_SIZE] as WeaponShot
  }

  /** Advance the state machine to `tMs` (monotonically non-decreasing). Returns shots fired. */
  advanceTo(tMs: number): number {
    this.shotsInLastCall = 0
    this.sync(tMs)
    return this.shotsInLastCall
  }

  /**
   * Press the trigger at `tMs`: sets `held` and attempts one immediate shot
   * (the first shot of an automatic burst, or the semi-automatic single).
   * Returns the number of shots fired (0 when blocked).
   */
  pressFire(tMs: number): number {
    this.shotsInLastCall = 0
    this.sync(tMs)
    if (this.state !== 'ready') {
      this.lastBlocked = this.state === 'equipping' ? 'equipping' : 'reloading'
      return this.shotsInLastCall
    }
    if (this.ammo <= 0) {
      this.lastBlocked = 'empty'
      return this.shotsInLastCall
    }
    // A press that is accepted latches the trigger. A press dropped by the
    // equip/reload/empty gate does NOT latch it: holding the button through a
    // transition is a dropped input, not a queued shot. A cooldown-blocked
    // press (the normal mid-burst re-press) keeps the trigger held.
    this.held = true
    if (tMs + EPS_MS < this.nextShotAtMs) {
      this.lastBlocked = 'cooldown'
      return this.shotsInLastCall
    }
    this.lastBlocked = null
    this.fireAt(tMs)
    return this.shotsInLastCall
  }

  releaseFire(tMs: number): void {
    this.shotsInLastCall = 0
    this.sync(tMs)
    this.held = false
    // Recovery starts counting from the release instant.
    this.recoveryFromMs = tMs
  }

  /**
   * Manual reload at `tMs`: only from `ready` with a non-full magazine.
   * Rounds already in the magazine are kept; the reload restores a full
   * magazine. Returns whether a reload started.
   */
  reload(tMs: number): boolean {
    this.shotsInLastCall = 0
    this.sync(tMs)
    if (this.state !== 'ready' || this.ammo >= this.spec.magazine) return false
    this.state = 'reloading'
    this.stateIsReload = true
    this.stateUntilMs = tMs + this.spec.reloadSeconds * 1000
    return true
  }

  /**
   * (Re-)equip at `tMs`: cancels any reload in progress (the magazine
   * keeps its pre-reload count) and starts the equip window. Unscopes.
   */
  equip(tMs: number): void {
    this.shotsInLastCall = 0
    this.sync(tMs)
    this.state = 'equipping'
    this.stateIsReload = false
    this.stateUntilMs = tMs + this.spec.equipSeconds * 1000
    this.nextShotAtMs = Math.max(this.nextShotAtMs, this.stateUntilMs)
    this.zoomed = false
    this.scopedReady = false
    this.scopedUntilMs = Infinity
    this.zoomLevel = 0
  }

  /**
   * Set the zoom state at `tMs` (right-click ADS / scope). No-op for
   * weapons without zoom (Ghost). Scoped weapons enter a scope-in window;
   * during it the hipfire cone applies. Releasing the zoom starts the
   * scope-out window (unverified default 0 s = the scoped cone ends at the
   * release instant); re-scoping inside that window cancels it without a
   * second scope-in delay. ADS switches fire rate and cone immediately.
   */
  setZoomed(tMs: number, on: boolean): void {
    this.shotsInLastCall = 0
    this.sync(tMs)
    if (this.spec.zoom.type === 'none' || on === this.zoomed) return
    this.zoomed = on
    if (this.spec.zoom.type !== 'scoped') return
    if (on) {
      // Re-scoping during a scope-out window cancels it: the optic never
      // fully disengaged, so no second scope-in delay applies.
      this.scopedUntilMs = Infinity
      if (!this.scopedReady) this.scopedReadyAtMs = tMs + this.scopeInMs
    } else if (this.unscopeMs <= 0) {
      // Default: the optic returns to hipfire at the release instant.
      this.scopedReady = false
      this.zoomLevel = 0
    } else {
      // A measured scope-out time keeps the scoped cone until the window
      // ends (symmetric with scope-in); the fire rate follows the input.
      this.scopedUntilMs = tMs + this.unscopeMs
    }
  }

  /** Toggle the Operator's dual zoom (2.5x ↔ 5x). No-op otherwise. */
  toggleZoomLevel(tMs: number): void {
    this.shotsInLastCall = 0
    this.sync(tMs)
    if (this.spec.zoom.type !== 'scoped' || this.spec.zoom.levels.length < 2) return
    this.zoomLevel = (this.zoomLevel + 1) % this.spec.zoom.levels.length
  }

  /**
   * Update the player's movement state. Landing (airborne → anything else)
   * starts the +7 deg landing-penalty window (patch 1.09 rule).
   */
  setMoveState(tMs: number, state: PlayerMoveState, crouched: boolean): void {
    this.shotsInLastCall = 0
    this.sync(tMs)
    if (this.moveState === 'airborne' && state !== 'airborne') {
      this.landingUntilMs = tMs + this.landingWindowMs
    }
    this.moveState = state
    this.crouched = crouched
  }

  /**
   * Total spread cone (degrees) that the NEXT shot from the current state
   * would be sampled in. `tEval` is the evaluation instant — shots scheduled
   * inside one `advanceTo` batch are evaluated at their own scheduled time
   * (the landing window is time-derived; movement/zoom state and bloom are
   * the values in effect at the last public call, which is exact because
   * every state change syncs first and recovery is persisted in sync).
   */
  currentSpreadDeg(tEval: number = this.tMs): number {
    // The zoomed cone applies while the optic is engaged: for ADS the
    // instant the zoom is held; for a scope only after the scope-in window,
    // and (with a measured scope-out time) until that window ends even
    // though the button is already released.
    const scopedCone =
      this.spec.zoom.type === 'scoped' ? this.scopedReady : this.zoomed && this.spec.adsFirstShotAccuracyDeg !== null
    const base = scopedCone ? (this.spec.adsFirstShotAccuracyDeg as number) : this.spec.firstShotAccuracyDeg
    const move = movementPenaltyDeg(this.spec, this.moveState, this.crouched)
    const landing = tEval < this.landingUntilMs ? this.landingPenaltyDeg : 0
    const applyCrouch = this.crouched && this.moveState !== 'airborne' && this.spec.crouchSpreadMultiplier !== null
    const mult = applyCrouch ? (this.spec.crouchSpreadMultiplier as number) : 1
    return (base + this.bloomDeg + move + landing) * mult
  }

  /** Milliseconds until the next automatic/semi shot may fire (0 when eligible now). */
  msUntilNextShot(): number {
    if (this.state !== 'ready') return Infinity
    return Math.max(0, this.nextShotAtMs - this.tMs)
  }

  /** Milliseconds until the reload/equip in progress completes (Infinity when none). */
  msUntilReady(): number {
    if (this.state === 'ready') return Infinity
    return Math.max(0, this.stateUntilMs - this.tMs)
  }

  // --- internals ---

  private sync(tMs: number): void {
    if (tMs + EPS_MS < this.tMs) throw new Error(`WeaponSim: non-monotonic time (${tMs} < ${this.tMs})`)
    // Bloom recovery while the trigger is not held: persist it into
    // bloomDeg (linear, from the release instant) so a later press cannot
    // un-recover it. The recoil/bloom RESET for a >400 ms shot gap is
    // evaluated in fireAt at the shot's own instant — never at the sync
    // target, which may be far beyond a legitimate shot of a held burst.
    if (!this.held && this.bloomDeg > 0 && Number.isFinite(this.recoveryFromMs) && tMs > this.recoveryFromMs) {
      this.bloomDeg = Math.max(0, this.bloomDeg - (this.recoveryDegPerSec * (tMs - this.recoveryFromMs)) / 1000)
      this.recoveryFromMs = tMs
    }
    // Equip/reload completion.
    if (this.state !== 'ready' && tMs + EPS_MS >= this.stateUntilMs) {
      const wasReload = this.stateIsReload
      this.state = 'ready'
      this.stateIsReload = false
      if (wasReload) this.ammo = this.spec.magazine
      // Clamp the next scheduled shot to the transition instant so a held
      // trigger cannot fire catch-up shots scheduled before the gap.
      this.nextShotAtMs = Math.max(this.nextShotAtMs, this.stateUntilMs)
    }
    // Scoped weapons: the scope-in window completing.
    if (this.zoomed && this.spec.zoom.type === 'scoped' && !this.scopedReady && tMs + EPS_MS >= this.scopedReadyAtMs) {
      this.scopedReady = true
    }
    // ... and a non-zero scope-out window completing (the 0 default has
    // already completed at the release instant inside setZoomed).
    if (this.spec.zoom.type === 'scoped' && this.scopedUntilMs !== Infinity && tMs + EPS_MS >= this.scopedUntilMs) {
      this.scopedReady = false
      this.zoomLevel = 0
      this.scopedUntilMs = Infinity
    }
    // Automatic fire while held, at exact scheduled times.
    if (this.held && this.spec.fireMode === 'automatic') {
      while (
        this.state === 'ready' &&
        this.ammo > 0 &&
        this.nextShotAtMs <= tMs + EPS_MS
      ) {
        this.fireAt(this.nextShotAtMs)
      }
    }
    this.tMs = tMs
  }

  private fireAt(tf: number): void {
    // Shot-gap reset, evaluated at the shot's OWN instant: after a pause
    // longer than the recoil-reset window the recoil ramp and accumulated
    // bloom start over (unverified defaults).
    if (this.shotIndex > 0 && tf - this.lastShotMs > this.recoilResetMs) {
      this.shotIndex = 0
      this.bloomDeg = 0
      this.recoveryFromMs = Infinity
    }
    const ammoBefore = this.ammo
    this.ammo -= 1
    // Fixed RNG consumption order per shot: recoil drift, then spread disc.
    const shotIndex = this.shotIndex
    const climbRamp = Math.min(1, (shotIndex + 1) / this.climbShots)
    const recoilY = this.climbMaxDeg * climbRamp
    const drift = (this.rng() * 2 - 1) * this.driftMaxDeg * climbRamp
    // Spread cone, evaluated at this shot's own scheduled instant.
    const spread = this.currentSpreadDeg(tf)
    const radius = spread * Math.sqrt(this.rng())
    const theta = 2 * Math.PI * this.rng()
    // Record into the ring.
    const shot = this.ring[this.ringWrite] as WeaponShot
    shot.tMs = tf
    shot.ammoBefore = ammoBefore
    shot.spreadDeg = spread
    shot.recoilXDeg = drift
    shot.recoilYDeg = recoilY
    shot.devXDeg = radius * Math.cos(theta)
    shot.devYDeg = radius * Math.sin(theta)
    shot.zoomed = this.zoomed
    shot.scopedReady = this.scopedReady
    this.ringWrite = (this.ringWrite + 1) % SHOT_RING_SIZE
    this.shotsInLastCall += 1
    // Schedule the next shot from the effective (zoom-aware) fire rate.
    const intervalMs = 1000 / effectiveFireRateRps(this.spec, this.zoomed)
    this.nextShotAtMs = tf + intervalMs
    // Bloom grows per shot toward the cap (already capped in the constructor).
    this.bloomDeg = Math.min(this.bloomDeg + this.bloomPerShotDeg, this.bloomCapDeg)
    this.lastShotMs = tf
    this.shotIndex = shotIndex + 1
  }
}
