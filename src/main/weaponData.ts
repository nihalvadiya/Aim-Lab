/**
 * Weapon-data verification pipeline (A.2 item 7 gate, PART B 1.3): the
 * stored weapon data carries `verifiedAt`; when it is older than 30 days
 * the app re-runs the weapon verification NON-BLOCKINGLY at startup by
 * fetching valorant-api.com and diffing the live values against the stored
 * config. The result is surfaced over IPC for the visible "data age"
 * indicator.
 *
 * Conservative no-silent-write rule (A.1.4): a re-verification with ZERO
 * differences legitimately refreshes the "verified" status (same source,
 * same values), but the pipeline never rewrites the data file itself —
 * differences are REPORTED (`needsReview: true` + the diff list) and the
 * data file is updated only through the maintainer path, because
 * valorant-api carries no patch version and silent rewrites would erase
 * provenance. Everything is additive and reported, never hidden.
 */
import { WEAPONS_CONFIG, dataAgeDays, isWeaponDataStale, type WeaponSpec } from '../../core/weapons'

export interface WeaponDataStatus {
  verifiedAt: string
  ageDays: number
  stale: boolean
  patch: string
}

/** The stat fields the pipeline compares against the live datamine. */
export interface LiveWeaponStats {
  fireRateRps: number
  magazine: number
  reloadSeconds: number
  equipSeconds: number
  /** Fire rate while zoomed; null when it does not change / no zoom. */
  adsFireRateRps: number | null
  /** Standing hipfire first-shot cone (degrees). */
  firstShotAccuracyDeg: number
  /** Standing first-shot cone while zoomed; null when the weapon has no zoom. */
  adsFirstShotAccuracyDeg: number | null
  /** Movement speed multiplier while equipped (hipfire). */
  runSpeedMultiplierEquipped: number | null
  /** Movement speed multiplier while zoomed; null when the weapon has no zoom. */
  adsRunSpeedMultiplier: number | null
  /** Wall penetration class, normalised to the game's "Low" / "Medium" / "High". */
  wallPenetration: string | null
  damageRanges: ReadonlyArray<{ rangeStartMeters: number; rangeEndMeters: number; head: number; body: number; leg: number }>
  level1Zoom: number | null
}

export interface WeaponDiff {
  weapon: string
  field: string
  current: string
  live: string
}

export interface VerificationResult {
  status: WeaponDataStatus
  /** Whether a live fetch was attempted (only when stale). */
  fetched: boolean
  diffs: WeaponDiff[]
  /** Fetch/parse error, when the live check failed (non-blocking). */
  error: string | null
  /** True when live values differ from the stored config — data-file review required. */
  needsReview: boolean
}

export function statusFor(verifiedAt: string, patch: string, nowMs: number): WeaponDataStatus {
  const ageDays = dataAgeDays(verifiedAt, nowMs)
  return { verifiedAt, ageDays, stale: isWeaponDataStale(ageDays), patch }
}

function fmt(n: number | null): string {
  return n === null ? 'none' : String(n)
}

function sameNumber(a: number, b: number): boolean {
  // Relative tolerance with a small absolute floor: the datamine carries
  // float32 noise (e.g. 0.11000001 for 0.11) that must not read as a change,
  // while any real balance change is far larger.
  return Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b))
}

/** Normalise the datamine's enum string ("EWallPenetrationDisplayType::Medium") to "Medium". */
function normaliseWallPenetration(s: string): string {
  const i = s.lastIndexOf('::')
  return i === -1 ? s : s.slice(i + 2)
}

/** Diff the stored weapon specs against the live datamine values. */
export function diffLive(current: readonly WeaponSpec[], live: Map<string, LiveWeaponStats>): WeaponDiff[] {
  const diffs: WeaponDiff[] = []
  for (const w of current) {
    const l = live.get(w.name)
    if (l === undefined) {
      diffs.push({ weapon: w.name, field: 'presence', current: 'stored', live: 'missing from valorant-api response' })
      continue
    }
    if (!sameNumber(w.fireRateRps, l.fireRateRps)) diffs.push({ weapon: w.name, field: 'fireRateRps', current: String(w.fireRateRps), live: String(l.fireRateRps) })
    if (w.magazine !== l.magazine) diffs.push({ weapon: w.name, field: 'magazine', current: String(w.magazine), live: String(l.magazine) })
    if (!sameNumber(w.reloadSeconds, l.reloadSeconds)) diffs.push({ weapon: w.name, field: 'reloadSeconds', current: String(w.reloadSeconds), live: String(l.reloadSeconds) })
    if (!sameNumber(w.equipSeconds, l.equipSeconds)) diffs.push({ weapon: w.name, field: 'equipSeconds', current: String(w.equipSeconds), live: String(l.equipSeconds) })
    if (!sameNumber(w.firstShotAccuracyDeg, l.firstShotAccuracyDeg)) {
      diffs.push({ weapon: w.name, field: 'firstShotAccuracyDeg', current: String(w.firstShotAccuracyDeg), live: fmt(l.firstShotAccuracyDeg) })
    }
    if (w.zoom.type !== 'none') {
      // The datamine reports -1 for "no value" (sniper ADS is perfectly
      // accurate standing), already mapped to our 0 by fetchLiveStats.
      if (l.adsFirstShotAccuracyDeg === null || w.adsFirstShotAccuracyDeg === null || !sameNumber(w.adsFirstShotAccuracyDeg, l.adsFirstShotAccuracyDeg)) {
        diffs.push({ weapon: w.name, field: 'adsFirstShotAccuracyDeg', current: fmt(w.adsFirstShotAccuracyDeg), live: fmt(l.adsFirstShotAccuracyDeg) })
      }
    }
    if (w.runSpeedMultiplierEquipped !== null || l.runSpeedMultiplierEquipped !== null) {
      if (w.runSpeedMultiplierEquipped === null || l.runSpeedMultiplierEquipped === null || !sameNumber(w.runSpeedMultiplierEquipped, l.runSpeedMultiplierEquipped)) {
        diffs.push({ weapon: w.name, field: 'runSpeedMultiplierEquipped', current: fmt(w.runSpeedMultiplierEquipped), live: fmt(l.runSpeedMultiplierEquipped) })
      }
    }
    if (w.adsRunSpeedMultiplier !== null || l.adsRunSpeedMultiplier !== null) {
      if (w.adsRunSpeedMultiplier === null || l.adsRunSpeedMultiplier === null || !sameNumber(w.adsRunSpeedMultiplier, l.adsRunSpeedMultiplier)) {
        diffs.push({ weapon: w.name, field: 'adsRunSpeedMultiplier', current: fmt(w.adsRunSpeedMultiplier), live: fmt(l.adsRunSpeedMultiplier) })
      }
    }
    if (l.wallPenetration !== null && w.wallPenetration !== l.wallPenetration) {
      diffs.push({ weapon: w.name, field: 'wallPenetration', current: w.wallPenetration, live: l.wallPenetration })
    }
    if ((w.adsFireRateRps === null) !== (l.adsFireRateRps === null) || (w.adsFireRateRps !== null && l.adsFireRateRps !== null && !sameNumber(w.adsFireRateRps, l.adsFireRateRps))) {
      diffs.push({ weapon: w.name, field: 'adsFireRateRps', current: fmt(w.adsFireRateRps), live: fmt(l.adsFireRateRps) })
    }
    const curRanges = w.damageRanges
    if (curRanges.length !== l.damageRanges.length) {
      diffs.push({ weapon: w.name, field: 'damageRanges.count', current: String(curRanges.length), live: String(l.damageRanges.length) })
    } else {
      for (let i = 0; i < curRanges.length; i++) {
        const c = curRanges[i] as (typeof curRanges)[number]
        const v = l.damageRanges[i] as (typeof l.damageRanges)[number]
        for (const [field, cv, lv] of [
          ['rangeStartMeters', c.rangeStartMeters, v.rangeStartMeters],
          ['rangeEndMeters', c.rangeEndMeters, v.rangeEndMeters],
          ['head', c.head, v.head],
          ['body', c.body, v.body],
          ['leg', c.leg, v.leg]
        ] as const) {
          if (!sameNumber(cv, lv)) diffs.push({ weapon: w.name, field: `damageRanges[${i}].${field}`, current: String(cv), live: String(lv) })
        }
      }
    }
    if (w.zoom.levels.length > 0) {
      const zoom0 = w.zoom.levels[0] as number
      if (l.level1Zoom === null || !sameNumber(zoom0, l.level1Zoom)) {
        diffs.push({ weapon: w.name, field: 'zoom.levels[0]', current: String(zoom0), live: fmt(l.level1Zoom) })
      }
    }
  }
  return diffs
}

interface ValorantApiWeapon {
  displayName: string
  weaponStats: {
    fireRate: number
    magazineSize: number
    reloadTimeSeconds: number
    equipTimeSeconds: number
    firstBulletAccuracy: number
    runSpeedMultiplier: number
    wallPenetration?: string
    adsStats: { fireRate: number; zoomMultiplier: number; runSpeedMultiplier: number; firstBulletAccuracy: number } | null
    damageRanges: ReadonlyArray<{ rangeStartMeters: number; rangeEndMeters: number; headDamage: number; bodyDamage: number; legDamage: number }>
  } | null
}

/** Fetch the live weapon stats from valorant-api.com and map them to our stat shape. */
export async function fetchLiveStats(fetchImpl: typeof fetch): Promise<Map<string, LiveWeaponStats>> {
  const res = await fetchImpl('https://valorant-api.com/v1/weapons')
  if (!res.ok) throw new Error(`valorant-api fetch failed: HTTP ${res.status}`)
  const body = (await res.json()) as { data?: ValorantApiWeapon[] }
  const list = body.data
  if (!Array.isArray(list)) throw new Error('valorant-api response has no weapon list')
  const map = new Map<string, LiveWeaponStats>()
  for (const w of list) {
    const s = w.weaponStats
    if (s === null) continue // melee
    map.set(w.displayName, {
      fireRateRps: s.fireRate,
      magazine: s.magazineSize,
      reloadSeconds: s.reloadTimeSeconds,
      equipSeconds: s.equipTimeSeconds,
      adsFireRateRps: s.adsStats === null ? null : s.adsStats.fireRate,
      firstShotAccuracyDeg: s.firstBulletAccuracy,
      // -1 is the datamine's "no value": sniper ADS is perfectly accurate
      // standing still, which our model carries as 0.
      adsFirstShotAccuracyDeg: s.adsStats === null ? null : s.adsStats.firstBulletAccuracy < 0 ? 0 : s.adsStats.firstBulletAccuracy,
      runSpeedMultiplierEquipped: s.runSpeedMultiplier,
      adsRunSpeedMultiplier: s.adsStats === null ? null : s.adsStats.runSpeedMultiplier,
      wallPenetration: s.wallPenetration === undefined ? null : normaliseWallPenetration(s.wallPenetration),
      // valorant-api nests the damage bands under weaponStats (there is no
      // top-level damageRanges on a weapon entry).
      damageRanges: (s.damageRanges ?? []).map((r) => ({
        rangeStartMeters: r.rangeStartMeters,
        rangeEndMeters: r.rangeEndMeters,
        head: r.headDamage,
        body: r.bodyDamage,
        leg: r.legDamage
      })),
      level1Zoom: s.adsStats === null ? null : s.adsStats.zoomMultiplier
    })
  }
  return map
}

const VERDICT_URL = 'https://valorant-api.com/v1/weapons'

/**
 * Non-blocking re-verification: compute the data age; when stale (older
 * than 30 days), fetch the live values and diff. Never throws — a failed
 * fetch is reported on the result and the app keeps running on the stored
 * data (with the age indicator saying so).
 */
export async function verifyWeaponData(nowMs: number, fetchImpl: typeof fetch): Promise<VerificationResult> {
  const status = statusFor(WEAPONS_CONFIG.provenance.verifiedAt, WEAPONS_CONFIG.provenance.patch, nowMs)
  if (!status.stale) {
    return { status, fetched: false, diffs: [], error: null, needsReview: false }
  }
  try {
    const live = await fetchLiveStats(fetchImpl)
    const diffs = diffLive(WEAPONS_CONFIG.weapons, live)
    return { status, fetched: true, diffs, error: null, needsReview: diffs.length > 0 }
  } catch (err) {
    return { status, fetched: true, diffs: [], error: err instanceof Error ? err.message : String(err), needsReview: false }
  }
}

/** The URL the pipeline fetches (exported for the status panel text). */
export const WEAPON_DATA_SOURCE_URL = VERDICT_URL
