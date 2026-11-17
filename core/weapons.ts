/**
 * Weapon data model (PART B 5.3, B1.3, E2, E4).
 *
 * The behaviour model comes from the root `weapons.json`, sourced from
 * `data/verified/07-weapons.json` (valorant-api.com cross-checked against
 * wikis, patch 13.10). Every number carries provenance (`sources`, `patch`,
 * `verifiedAt`); everything not published by the game is `null` or carried
 * in `unverified` — never invented (PART B 0 non-negotiable 5).
 *
 * Damage and armour use the VERIFIED Riot rule: 66% of each hit is applied
 * to the shield, capped by what the shield has left, and the remainder hits
 * health; once the shield pool is spent the whole hit lands on health
 * (Riot developer statement + wiki "Armor and Shield"; see
 * docs/VERIFICATION_REPORT.md). Agents have 100 base health, so the
 * one-shot lethality thresholds are 100 / 125 / 150 damage for 0 / 25 / 50
 * shields respectively. The in-game/wiki integer damage is the API value
 * floored at application time.
 *
 * Per E2: sniper scopes (Operator 2.5x/5x, Marshal/Outlaw 3.5x) scale with
 * the Scoped Sensitivity Multiplier; non-sniper ADS (Phantom/Vandal 1.25x,
 * Spectre 1.15x, Warden 2.0x) scales with the ADS Sensitivity Multiplier;
 * the Ghost has no zoom at all (Phase 0 item 6 verdict: confirmed none).
 *
 * Pure module: no DOM, no I/O.
 */
import weaponsJson from '../weapons.json'

export type FireMode = 'automatic' | 'semi'
export type ZoomType = 'ads' | 'scoped' | 'none'
export type DamagePart = 'head' | 'body' | 'leg'

export interface DamageRange {
  readonly rangeStartMeters: number
  readonly rangeEndMeters: number
  readonly head: number
  readonly body: number
  readonly leg: number
}

export interface MovementInaccuracy {
  readonly crouchedMove: number
  readonly walking: number
  readonly running: number
  readonly airborne: number
}

export interface WeaponSpec {
  readonly name: string
  readonly fireMode: FireMode
  readonly fireRateRps: number
  /** Fire rate while zoomed (ADS or scoped); null when it does not change. */
  readonly adsFireRateRps: number | null
  readonly magazine: number
  readonly reloadSeconds: number
  /** Per-bullet / per-barrel reload step, where the game has one (Marshal). Semantics unverified; not modelled. */
  readonly reloadPerBulletSeconds: number | null
  readonly equipSeconds: number
  readonly firstShotAccuracyDeg: number
  readonly adsFirstShotAccuracyDeg: number | null
  /** Maximum total spread during continuous fire; null when not published (no bloom modelled). */
  readonly maxSpreadDeg: number | null
  readonly movementInaccuracyDeg: MovementInaccuracy | null
  /** Crouch spread multiplier; null when not published. */
  readonly crouchSpreadMultiplier: number | null
  readonly zoom: {
    readonly type: ZoomType
    readonly levels: readonly number[]
    /** Scope-in delay in seconds; null when unverified (the approximate default applies, see approximateDefaults). */
    readonly scopeInTimeSeconds: number | null
    /**
     * Scope-out delay in seconds; null when unverified (the approximate
     * default applies — 0, i.e. the optic returns to hipfire at the release
     * instant, because no source publishes a scope-out delay).
     */
    readonly unscopeTimeSeconds: number | null
  }
  readonly recoil: {
    readonly pattern: 'approximate'
    readonly sprayScoringEnabled: boolean
    readonly reason: string
  }
  readonly damageRanges: readonly DamageRange[]
  readonly wallPenetration: string
  readonly runSpeedMultiplierEquipped: number | null
  readonly adsRunSpeedMultiplier: number | null
  readonly cost: number
  readonly sources: { readonly core: string; readonly crossCheck: string }
  readonly patch: string
  readonly verifiedAt: string
  readonly unverified: readonly string[]
}

export interface WeaponsConfig {
  readonly _comment: string
  readonly provenance: { readonly baseData: string; readonly source: string; readonly crossCheck: string; readonly patch: string; readonly verifiedAt: string }
  readonly approximateDefaults: {
    readonly recoilResetMs: number
    readonly spreadRecoveryDegPerSec: number
    readonly scopeInTimeSeconds: number
    readonly unscopeTimeSeconds: number
    readonly landingSpreadPenaltyDeg: number
    readonly landingSpreadWindowSeconds: number
    readonly bloomToMaxShots: number
    readonly recoilClimbMaxDeg: number
    readonly recoilClimbShots: number
    readonly recoilDriftMaxDeg: number
    readonly baseHealthHp: number
    readonly shieldAbsorption: number
    readonly _note: string
  }
  readonly weapons: readonly WeaponSpec[]
}

/** Thrown when the weapons file is structurally invalid. */
export function validateWeaponsConfig(c: WeaponsConfig): WeaponsConfig {
  if (!Array.isArray(c.weapons) || c.weapons.length === 0) {
    throw new Error('weapons.json: "weapons" must be a non-empty array')
  }
  const seen = new Set<string>()
  for (const w of c.weapons) {
    if (typeof w.name !== 'string' || w.name.length === 0) throw new Error(`weapons.json: weapon missing "name"`)
    if (seen.has(w.name)) throw new Error(`weapons.json: duplicate weapon "${w.name}"`)
    seen.add(w.name)
    if (w.fireMode !== 'automatic' && w.fireMode !== 'semi') throw new Error(`weapons.json: ${w.name} fireMode must be "automatic" | "semi"`)
    if (!(typeof w.fireRateRps === 'number' && w.fireRateRps > 0)) throw new Error(`weapons.json: ${w.name} fireRateRps must be > 0`)
    if (!(Number.isInteger(w.magazine) && w.magazine >= 1)) throw new Error(`weapons.json: ${w.name} magazine must be an integer >= 1`)
    if (!(typeof w.reloadSeconds === 'number' && w.reloadSeconds >= 0)) throw new Error(`weapons.json: ${w.name} reloadSeconds must be >= 0`)
    if (!(typeof w.equipSeconds === 'number' && w.equipSeconds >= 0)) throw new Error(`weapons.json: ${w.name} equipSeconds must be >= 0`)
    if (!(typeof w.firstShotAccuracyDeg === 'number' && w.firstShotAccuracyDeg >= 0)) throw new Error(`weapons.json: ${w.name} firstShotAccuracyDeg must be >= 0`)
    if (!Array.isArray(w.damageRanges) || w.damageRanges.length === 0) throw new Error(`weapons.json: ${w.name} damageRanges must be non-empty`)
    for (let i = 0; i < w.damageRanges.length; i++) {
      const r = w.damageRanges[i] as DamageRange
      if (!(r.rangeEndMeters > r.rangeStartMeters)) throw new Error(`weapons.json: ${w.name} damage range ${i} must have rangeEnd > rangeStart`)
      if (i > 0) {
        const prev = w.damageRanges[i - 1] as DamageRange
        if (r.rangeStartMeters !== prev.rangeEndMeters) throw new Error(`weapons.json: ${w.name} damage ranges must be contiguous`)
      }
      for (const part of ['head', 'body', 'leg'] as const) {
        if (!(typeof r[part] === 'number' && r[part] >= 0)) throw new Error(`weapons.json: ${w.name} damage range ${i} ${part} must be >= 0`)
      }
    }
    if (w.zoom.type !== 'ads' && w.zoom.type !== 'scoped' && w.zoom.type !== 'none') {
      throw new Error(`weapons.json: ${w.name} zoom.type must be "ads" | "scoped" | "none"`)
    }
    if (w.zoom.type !== 'none' && w.zoom.levels.length === 0) throw new Error(`weapons.json: ${w.name} zoom levels must be non-empty for a zoomed weapon`)
    if (w.zoom.type !== 'none' && !(typeof w.adsFirstShotAccuracyDeg === 'number' && w.adsFirstShotAccuracyDeg >= 0)) {
      throw new Error(`weapons.json: ${w.name} adsFirstShotAccuracyDeg must be >= 0 for a zoomed weapon (0 = perfect, snipers)`)
    }
  }
  return c
}

/** The parsed and validated weapons configuration (root weapons.json). */
export const WEAPONS_CONFIG: WeaponsConfig = validateWeaponsConfig(weaponsJson as unknown as WeaponsConfig)

/** Look a weapon up by name (the five mission weapons plus completeness weapons are all present). */
export function weaponByName(name: string): WeaponSpec | null {
  for (const w of WEAPONS_CONFIG.weapons) {
    if (w.name === name) return w
  }
  return null
}

export const BASE_HEALTH_HP = WEAPONS_CONFIG.approximateDefaults.baseHealthHp
export const SHIELD_ABSORPTION = WEAPONS_CONFIG.approximateDefaults.shieldAbsorption

/**
 * Damage for a body part at a distance, floored to the integer the game
 * applies (the API carries pre-rounding floats; the game/wiki round down).
 * Band edges are inclusive of the closer (higher-damage) band: "0–20 m"
 * includes exactly 20 m. Distances beyond the last band's end clamp to it
 * (no weapon falls off further than its published bands).
 */
export function damageAt(spec: WeaponSpec, part: DamagePart, distanceM: number): number {
  const d = distanceM < 0 ? 0 : distanceM
  const bands = spec.damageRanges
  let band: DamageRange = bands[bands.length - 1] as DamageRange
  for (let i = 0; i < bands.length; i++) {
    const r = bands[i] as DamageRange
    if (d <= r.rangeEndMeters) {
      band = r
      break
    }
  }
  return Math.floor(band[part])
}

/**
 * Riot's verified armour rule: 66% of the hit goes to the shield, capped by
 * what the shield has left; the rest hits health. When the shield is spent,
 * the whole hit lands on health.
 */
export function applyShield(damage: number, shieldRemaining: number): { toShield: number; toHp: number } {
  const toShield = Math.min(SHIELD_ABSORPTION * damage, Math.max(0, shieldRemaining))
  return { toShield, toHp: damage - toShield }
}

/** Lethal in one hit vs 100 base health after the shield takes its share. */
export function isLethal(damage: number, shieldRemaining: number): boolean {
  return applyShield(damage, shieldRemaining).toHp >= BASE_HEALTH_HP
}

/** One-shot headshot lethality vs 0 / 25 / 50 shields at a distance. */
export function headshotOneTapByShield(spec: WeaponSpec, distanceM: number): { shield0: boolean; shield25: boolean; shield50: boolean } {
  const dmg = damageAt(spec, 'head', distanceM)
  return {
    shield0: isLethal(dmg, 0),
    shield25: isLethal(dmg, 25),
    shield50: isLethal(dmg, 50)
  }
}

/** Effective fire rate (rounds/second) with and without zoom active. */
export function effectiveFireRateRps(spec: WeaponSpec, zoomed: boolean): number {
  if (zoomed && spec.adsFireRateRps !== null) return spec.adsFireRateRps
  return spec.fireRateRps
}

/** Zoom magnification at a level index (0-based); 1 for non-zoomed weapons. */
export function zoomMultiplierFor(spec: WeaponSpec, levelIndex: number): number {
  if (spec.zoom.type === 'none') return 1
  const level = spec.zoom.levels[levelIndex]
  return level === undefined ? 1 : level
}

/**
 * E2 mapping: sniper scopes use the Scoped Sensitivity Multiplier,
 * non-sniper ADS the ADS Sensitivity Multiplier, no-zoom weapons neither.
 */
export function usesScopedMultiplier(spec: WeaponSpec): boolean {
  return spec.zoom.type === 'scoped'
}

/** E2: whether the weapon exposes any zoom at all (Ghost: confirmed none). */
export function hasZoom(spec: WeaponSpec): boolean {
  return spec.zoom.type !== 'none'
}

export type PlayerMoveState = 'standing' | 'walking' | 'running' | 'airborne'

/**
 * Extra spread (degrees) from the player's movement state. A null table
 * means the values are not published (Ghost, Warden): the penalty is 0 and
 * the weapon's `unverified` list says so — never an invented number.
 * Crouched-in-place adds no movement penalty; crouched while moving uses
 * the smaller `crouchedMove` penalty.
 */
export function movementPenaltyDeg(spec: WeaponSpec, state: PlayerMoveState, crouched: boolean): number {
  const table = spec.movementInaccuracyDeg
  if (table === null) return 0
  if (state === 'airborne') return table.airborne
  if (state === 'standing') return 0
  if (crouched) return table.crouchedMove
  if (state === 'walking') return table.walking
  return table.running
}

/**
 * Weapon-data age in whole days from the stored ISO date ("2026-11-17",
 * read as UTC midnight) to `nowMs`. The Phase 0 gate requires an automatic
 * non-blocking re-verification when the data is older than 30 days
 * (A.2 item 7), with a visible data-age indicator.
 */
export function dataAgeDays(verifiedAtIso: string, nowMs: number): number {
  const t = Date.parse(`${verifiedAtIso}T00:00:00Z`)
  if (Number.isNaN(t)) throw new Error(`weapons.json: invalid verifiedAt date "${verifiedAtIso}"`)
  return Math.floor((nowMs - t) / 86_400_000)
}

/** "Older than 30 days" — exactly 30 days is still fresh. */
export const WEAPON_DATA_MAX_AGE_DAYS = 30

export function isWeaponDataStale(ageDays: number): boolean {
  return ageDays > WEAPON_DATA_MAX_AGE_DAYS
}
