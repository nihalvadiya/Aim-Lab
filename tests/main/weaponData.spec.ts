/**
 * Weapon-data verification pipeline tests (A.2 item 7): status computation,
 * stale-gated fetching with an injected fetch implementation (no network in
 * tests), the live-vs-stored diff and the never-throws non-blocking contract.
 */
import { describe, expect, it } from 'vitest'
import { WEAPONS_CONFIG, type WeaponSpec } from '../../core/weapons'
import { diffLive, fetchLiveStats, statusFor, verifyWeaponData, type LiveWeaponStats, type WeaponDiff } from '../../src/main/weaponData'

const DAY_MS = 86_400_000
const VERIFIED_AT = WEAPONS_CONFIG.provenance.verifiedAt
const BASE = Date.parse(`${VERIFIED_AT}T00:00:00Z`)

/** A stored weapon mapped to the live-stat shape with identical values. */
function liveFrom(w: WeaponSpec): LiveWeaponStats {
  return {
    fireRateRps: w.fireRateRps,
    magazine: w.magazine,
    reloadSeconds: w.reloadSeconds,
    equipSeconds: w.equipSeconds,
    adsFireRateRps: w.adsFireRateRps,
    damageRanges: w.damageRanges.map((r) => ({ ...r })),
    level1Zoom: w.zoom.levels.length > 0 ? (w.zoom.levels[0] as number) : null
  }
}

function liveMapFromConfig(): Map<string, LiveWeaponStats> {
  const m = new Map<string, LiveWeaponStats>()
  for (const w of WEAPONS_CONFIG.weapons) m.set(w.name, liveFrom(w))
  return m
}

/** A fetchImpl returning the given value list shaped like valorant-api /v1/weapons. */
function fetchReturning(data: unknown): typeof fetch {
  return (async () =>
    ({
      ok: true,
      status: 200,
      json: async () => ({ data })
    }) as unknown as Response) as unknown as typeof fetch
}

describe('statusFor', () => {
  it('fresh on the verification day and up to 30 days', () => {
    expect(statusFor(VERIFIED_AT, '13.10', BASE)).toEqual({ verifiedAt: VERIFIED_AT, ageDays: 0, stale: false, patch: '13.10' })
    expect(statusFor(VERIFIED_AT, '13.10', BASE + 30 * DAY_MS).stale).toBe(false)
  })

  it('stale from day 31 (strict > 30)', () => {
    const s = statusFor(VERIFIED_AT, '13.10', BASE + 31 * DAY_MS)
    expect(s.ageDays).toBe(31)
    expect(s.stale).toBe(true)
  })
})

describe('verifyWeaponData (non-blocking, stale-gated)', () => {
  it('a fresh dataset performs NO fetch at all', async () => {
    let fetched = false
    const spying: typeof fetch = (() => {
      fetched = true
      return Promise.reject(new Error('must not be called'))
    }) as unknown as typeof fetch
    const r = await verifyWeaponData(BASE + 5 * DAY_MS, spying)
    expect(fetched).toBe(false)
    expect(r.fetched).toBe(false)
    expect(r.diffs).toEqual([])
    expect(r.error).toBeNull()
    expect(r.needsReview).toBe(false)
    expect(r.status.stale).toBe(false)
  })

  it('a stale dataset fetches and reports zero diffs when live values match', async () => {
    // Build a valorant-api-shaped response from the stored config.
    const data = WEAPONS_CONFIG.weapons.map((w) => ({
      displayName: w.name,
      weaponStats: {
        fireRate: w.fireRateRps,
        magazineSize: w.magazine,
        reloadTimeSeconds: w.reloadSeconds,
        equipTimeSeconds: w.equipSeconds,
        adsStats: w.adsFireRateRps === null ? null : { fireRate: w.adsFireRateRps, zoomMultiplier: w.zoom.levels[0] ?? null }
      },
      damageRanges: w.damageRanges.map((r) => ({ rangeStartMeters: r.rangeStartMeters, rangeEndMeters: r.rangeEndMeters, headDamage: r.head, bodyDamage: r.body, legDamage: r.leg }))
    }))
    const r = await verifyWeaponData(BASE + 40 * DAY_MS, fetchReturning(data))
    expect(r.fetched).toBe(true)
    expect(r.error).toBeNull()
    expect(r.diffs).toEqual([])
    expect(r.needsReview).toBe(false)
    expect(r.status.stale).toBe(true)
    expect(r.status.ageDays).toBe(40)
  })

  it('a stale dataset with a changed magazine reports a golden diff and needsReview', async () => {
    const data = WEAPONS_CONFIG.weapons.map((w) => ({
      displayName: w.name,
      weaponStats: {
        fireRate: w.fireRateRps,
        magazineSize: w.name === 'Vandal' ? 30 : w.magazine,
        reloadTimeSeconds: w.reloadSeconds,
        equipTimeSeconds: w.equipSeconds,
        adsStats: w.adsFireRateRps === null ? null : { fireRate: w.adsFireRateRps, zoomMultiplier: w.zoom.levels[0] ?? null }
      },
      damageRanges: w.damageRanges.map((r) => ({ rangeStartMeters: r.rangeStartMeters, rangeEndMeters: r.rangeEndMeters, headDamage: r.head, bodyDamage: r.body, legDamage: r.leg }))
    }))
    const r = await verifyWeaponData(BASE + 40 * DAY_MS, fetchReturning(data))
    expect(r.needsReview).toBe(true)
    expect(r.diffs).toEqual([{ weapon: 'Vandal', field: 'magazine', current: '25', live: '30' }])
  })

  it('a failed HTTP response is reported as an error, never thrown', async () => {
    const failing = (async () => ({ ok: false, status: 503, json: async () => ({}) })) as unknown as typeof fetch
    const r = await verifyWeaponData(BASE + 40 * DAY_MS, failing)
    expect(r.fetched).toBe(true)
    expect(r.error).toContain('HTTP 503')
    expect(r.needsReview).toBe(false)
    expect(r.diffs).toEqual([])
  })

  it('a malformed response body is reported as an error, never thrown', async () => {
    const malformed = (async () => ({ ok: true, status: 200, json: async () => ({ data: 'nope' }) })) as unknown as typeof fetch
    const r = await verifyWeaponData(BASE + 40 * DAY_MS, malformed)
    expect(r.error).toContain('no weapon list')
    const throwing = (() => Promise.reject(new Error('network down'))) as unknown as typeof fetch
    const r2 = await verifyWeaponData(BASE + 40 * DAY_MS, throwing)
    expect(r2.error).toBe('network down')
    expect(r2.needsReview).toBe(false)
  })
})

describe('fetchLiveStats (valorant-api mapping)', () => {
  it('maps the API shape, skipping melee entries (weaponStats null)', async () => {
    const data = [
      {
        displayName: 'Melee Knife',
        weaponStats: null,
        damageRanges: []
      },
      {
        displayName: 'Ghost',
        weaponStats: { fireRate: 6.75, magazineSize: 13, reloadTimeSeconds: 1.5, equipTimeSeconds: 0.75, adsStats: null },
        damageRanges: [{ rangeStartMeters: 0, rangeEndMeters: 30, headDamage: 105, bodyDamage: 30, legDamage: 25.5 }]
      },
      {
        displayName: 'Phantom',
        weaponStats: { fireRate: 11, magazineSize: 30, reloadTimeSeconds: 2.5, equipTimeSeconds: 1.0, adsStats: { fireRate: 9.9, zoomMultiplier: 1.25 } },
        damageRanges: [{ rangeStartMeters: 0, rangeEndMeters: 20, headDamage: 156, bodyDamage: 39, legDamage: 33.15 }]
      }
    ]
    const m = await fetchLiveStats(fetchReturning(data))
    expect(m.size).toBe(2)
    expect(m.has('Melee Knife')).toBe(false)
    const ghost = m.get('Ghost')
    expect(ghost).toEqual({
      fireRateRps: 6.75,
      magazine: 13,
      reloadSeconds: 1.5,
      equipSeconds: 0.75,
      adsFireRateRps: null,
      damageRanges: [{ rangeStartMeters: 0, rangeEndMeters: 30, head: 105, body: 30, leg: 25.5 }],
      level1Zoom: null
    })
    expect(m.get('Phantom')?.level1Zoom).toBe(1.25)
    expect(m.get('Phantom')?.adsFireRateRps).toBe(9.9)
  })
})

describe('diffLive', () => {
  it('reports no diffs for identical values (including float tolerance)', () => {
    expect(diffLive(WEAPONS_CONFIG.weapons, liveMapFromConfig())).toEqual([])
  })

  it('reports a presence diff for a weapon missing from the live response', () => {
    const m = liveMapFromConfig()
    m.delete('Outlaw')
    const diffs: WeaponDiff[] = diffLive(WEAPONS_CONFIG.weapons, m)
    expect(diffs).toEqual([{ weapon: 'Outlaw', field: 'presence', current: 'stored', live: 'missing from valorant-api response' }])
  })

  it('reports every changed field with weapon, field and both values', () => {
    const m = liveMapFromConfig()
    const phantom = m.get('Phantom') as LiveWeaponStats
    m.set('Phantom', { ...phantom, fireRateRps: 12, magazine: 25, reloadSeconds: 3, equipSeconds: 1.5, adsFireRateRps: null, level1Zoom: 1.3 })
    const diffs = diffLive(WEAPONS_CONFIG.weapons, m)
    const fields = diffs.map((d) => d.field)
    expect(fields).toContain('fireRateRps')
    expect(fields).toContain('magazine')
    expect(fields).toContain('reloadSeconds')
    expect(fields).toContain('equipSeconds')
    expect(fields).toContain('adsFireRateRps')
    expect(fields).toContain('zoom.levels[0]')
    const ads = diffs.find((d) => d.field === 'adsFireRateRps')
    expect(ads).toEqual({ weapon: 'Phantom', field: 'adsFireRateRps', current: '9.9', live: 'none' })
  })

  it('diffs damage ranges per field and reports a count mismatch', () => {
    const m = liveMapFromConfig()
    const spectre = m.get('Spectre') as LiveWeaponStats
    m.set('Spectre', { ...spectre, damageRanges: spectre.damageRanges.slice(0, 2) })
    const vandal = m.get('Vandal') as LiveWeaponStats
    const vRange = { ...vandal.damageRanges[0]!, head: 150 }
    m.set('Vandal', { ...vandal, damageRanges: [vRange] })
    const diffs = diffLive(WEAPONS_CONFIG.weapons, m)
    expect(diffs).toContainEqual({ weapon: 'Spectre', field: 'damageRanges.count', current: '3', live: '2' })
    expect(diffs).toContainEqual({ weapon: 'Vandal', field: 'damageRanges[0].head', current: '160', live: '150' })
  })

  it('a zoomed weapon with a null live zoom is a diff; the no-zoom Ghost is never zoom-diffed', () => {
    const m = liveMapFromConfig()
    const op = m.get('Operator') as LiveWeaponStats
    m.set('Operator', { ...op, level1Zoom: null })
    const diffs = diffLive(WEAPONS_CONFIG.weapons, m)
    expect(diffs).toEqual([{ weapon: 'Operator', field: 'zoom.levels[0]', current: '2.5', live: 'none' }])
  })

  it('float noise within tolerance is not a diff', () => {
    const m = liveMapFromConfig()
    const vandal = m.get('Vandal') as LiveWeaponStats
    m.set('Vandal', { ...vandal, fireRateRps: 9.75 + 1e-12 })
    expect(diffLive(WEAPONS_CONFIG.weapons, m)).toEqual([])
  })
})
