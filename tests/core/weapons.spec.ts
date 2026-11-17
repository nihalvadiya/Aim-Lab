/**
 * Weapon data model tests (Milestone 6): config validation, damage-band
 * math (band edges inclusive, floor at application, clamp beyond the last
 * band), the VERIFIED Riot armour rule (66% split capped by the shield
 * pool; spent shield = full hit on health; 100 base HP), the E2 zoom
 * mapping and the 30-day data-age gate.
 *
 * Goldens cross-checked against community damage calculators and the wiki
 * (docs/VERIFICATION_REPORT.md): Vandal 160 head one-taps all shields at
 * all ranges, Phantom 140 head beyond 20 m one-taps 0/25 but not 50,
 * Operator body 150 one-shots heavy armour, Vandal body needs 4 vs heavy.
 */
import { describe, expect, it } from 'vitest'
import {
  BASE_HEALTH_HP,
  SHIELD_ABSORPTION,
  WEAPONS_CONFIG,
  WEAPON_DATA_MAX_AGE_DAYS,
  applyShield,
  damageAt,
  dataAgeDays,
  effectiveFireRateRps,
  hasZoom,
  headshotOneTapByShield,
  isLethal,
  isWeaponDataStale,
  movementPenaltyDeg,
  usesScopedMultiplier,
  validateWeaponsConfig,
  weaponByName,
  zoomMultiplierFor,
  type DamageRange,
  type WeaponSpec,
  type WeaponsConfig,
  type ZoomType
} from '../../core/weapons'

const PHANTOM = weaponByName('Phantom') as WeaponSpec
const VANDAL = weaponByName('Vandal') as WeaponSpec
const GHOST = weaponByName('Ghost') as WeaponSpec
const OPERATOR = weaponByName('Operator') as WeaponSpec
const SPECTRE = weaponByName('Spectre') as WeaponSpec
const WARDEN = weaponByName('Warden') as WeaponSpec

const DAY_MS = 86_400_000

/** Deep mutable clone of the validated config (JSON round-trip). */
function cloneConfig(): WeaponsConfig {
  return JSON.parse(JSON.stringify(WEAPONS_CONFIG)) as WeaponsConfig
}

/** A config whose single weapon is `mutate(Phantom)` (deep-cloned). */
function configWith(mutate: (spec: WeaponSpec) => WeaponSpec): WeaponsConfig {
  const c = cloneConfig()
  const weapons = c.weapons as WeaponSpec[]
  weapons[0] = mutate(JSON.parse(JSON.stringify(PHANTOM)) as WeaponSpec)
  return c
}

describe('weapons config validation', () => {
  it('accepts the shipped config and returns it unchanged', () => {
    expect(validateWeaponsConfig(WEAPONS_CONFIG)).toBe(WEAPONS_CONFIG)
  })

  it('carries the approximate defaults the sim consumes (A.2 item 15)', () => {
    const d = WEAPONS_CONFIG.approximateDefaults
    expect(d.recoilResetMs).toBe(400)
    expect(d.spreadRecoveryDegPerSec).toBe(4)
    expect(d.scopeInTimeSeconds).toBe(0.5)
    expect(d.landingSpreadPenaltyDeg).toBe(7)
    expect(d.landingSpreadWindowSeconds).toBe(0.225)
    expect(d.bloomToMaxShots).toBe(5)
    expect(d.recoilClimbMaxDeg).toBe(1.5)
    expect(d.recoilClimbShots).toBe(6)
    expect(d.recoilDriftMaxDeg).toBe(1.0)
    expect(d.baseHealthHp).toBe(100)
    expect(d.shieldAbsorption).toBe(0.66)
    expect(BASE_HEALTH_HP).toBe(100)
    expect(SHIELD_ABSORPTION).toBe(0.66)
  })

  const bad: ReadonlyArray<{ label: string; make: () => WeaponsConfig; msg: string }> = [
    { label: 'no weapons array', make: () => ({ ...cloneConfig(), weapons: [] }), msg: 'non-empty array' },
    {
      label: 'unnamed weapon',
      make: () => configWith((w) => ({ ...w, name: '' })),
      msg: 'missing "name"'
    },
    {
      label: 'non-string name',
      make: () => configWith((w) => ({ ...w, name: 7 as unknown as string })),
      msg: 'missing "name"'
    },
    {
      label: 'duplicate name',
      make: () => {
        const c = cloneConfig()
        const weapons = c.weapons as WeaponSpec[]
        weapons[1] = JSON.parse(JSON.stringify(weapons[0])) as WeaponSpec
        return c
      },
      msg: 'duplicate weapon "Phantom"'
    },
    {
      label: 'invalid fireMode',
      make: () => configWith((w) => ({ ...w, fireMode: 'bolt' as unknown as WeaponSpec['fireMode'] })),
      msg: 'fireMode must be'
    },
    {
      label: 'non-numeric fireRateRps',
      make: () => configWith((w) => ({ ...w, fireRateRps: 'fast' as unknown as number })),
      msg: 'fireRateRps must be > 0'
    },
    {
      label: 'zero fireRateRps',
      make: () => configWith((w) => ({ ...w, fireRateRps: 0 })),
      msg: 'fireRateRps must be > 0'
    },
    {
      label: 'fractional magazine',
      make: () => configWith((w) => ({ ...w, magazine: 2.5 })),
      msg: 'magazine must be an integer'
    },
    {
      label: 'zero magazine',
      make: () => configWith((w) => ({ ...w, magazine: 0 })),
      msg: 'magazine must be an integer'
    },
    {
      label: 'negative reloadSeconds',
      make: () => configWith((w) => ({ ...w, reloadSeconds: -1 })),
      msg: 'reloadSeconds must be >= 0'
    },
    {
      label: 'negative equipSeconds',
      make: () => configWith((w) => ({ ...w, equipSeconds: -0.5 })),
      msg: 'equipSeconds must be >= 0'
    },
    {
      label: 'negative firstShotAccuracyDeg',
      make: () => configWith((w) => ({ ...w, firstShotAccuracyDeg: -0.1 })),
      msg: 'firstShotAccuracyDeg must be >= 0'
    },
    {
      label: 'empty damageRanges',
      make: () => configWith((w) => ({ ...w, damageRanges: [] })),
      msg: 'damageRanges must be non-empty'
    },
    {
      label: 'non-increasing damage range',
      make: () =>
        configWith((w) => ({
          ...w,
          damageRanges: [
            { rangeStartMeters: 0, rangeEndMeters: 20, head: 156, body: 39, leg: 33.15 },
            { rangeStartMeters: 20, rangeEndMeters: 20, head: 140, body: 35, leg: 29.75 }
          ]
        })),
      msg: 'rangeEnd > rangeStart'
    },
    {
      label: 'non-contiguous damage ranges',
      make: () =>
        configWith((w) => ({
          ...w,
          damageRanges: [
            { rangeStartMeters: 0, rangeEndMeters: 20, head: 156, body: 39, leg: 33.15 },
            { rangeStartMeters: 25, rangeEndMeters: 50, head: 140, body: 35, leg: 29.75 }
          ]
        })),
      msg: 'contiguous'
    },
    {
      label: 'negative damage value',
      make: () =>
        configWith((w) => ({
          ...w,
          damageRanges: [
            { rangeStartMeters: 0, rangeEndMeters: 20, head: 156, body: -1, leg: 33.15 },
            { rangeStartMeters: 20, rangeEndMeters: 50, head: 140, body: 35, leg: 29.75 }
          ]
        })),
      msg: 'body must be >= 0'
    },
    {
      label: 'invalid zoom type',
      make: () => configWith((w) => ({ ...w, zoom: { ...w.zoom, type: 'telescope' as unknown as ZoomType } })),
      msg: 'zoom.type must be'
    },
    {
      label: 'zoomed weapon without levels',
      make: () => configWith((w) => ({ ...w, zoom: { ...w.zoom, levels: [] } })),
      msg: 'levels must be non-empty'
    },
    {
      label: 'zoomed weapon without ADS cone',
      make: () => configWith((w) => ({ ...w, adsFirstShotAccuracyDeg: null })),
      msg: 'adsFirstShotAccuracyDeg must be >= 0'
    },
    {
      label: 'negative ADS cone',
      make: () => configWith((w) => ({ ...w, adsFirstShotAccuracyDeg: -0.2 })),
      msg: 'adsFirstShotAccuracyDeg must be >= 0'
    }
  ]

  for (const b of bad) {
    it(`rejects ${b.label}`, () => {
      expect(() => validateWeaponsConfig(b.make())).toThrowError(new RegExp(b.msg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    })
  }
})

describe('damageAt (bands, edges, floor, clamp)', () => {
  it('Phantom head at 10 m = 156 (API exact value floored)', () => {
    expect(damageAt(PHANTOM, 'head', 10)).toBe(156)
  })

  it('Phantom leg at 10 m = floor(33.15) = 33 (the game rounds down)', () => {
    expect(damageAt(PHANTOM, 'leg', 10)).toBe(33)
  })

  it('band edge is inclusive of the closer, higher-damage band (Phantom 20 m = 156)', () => {
    expect(damageAt(PHANTOM, 'head', 20)).toBe(156)
    expect(damageAt(PHANTOM, 'body', 20)).toBe(39)
  })

  it('just past the edge falls into the next band (Phantom 20.0001 m = 140)', () => {
    expect(damageAt(PHANTOM, 'head', 20.0001)).toBe(140)
    expect(damageAt(PHANTOM, 'body', 20.0001)).toBe(35)
  })

  it('Ghost 30 m edge: 105 head inside, 87.5→87 beyond', () => {
    expect(damageAt(GHOST, 'head', 30)).toBe(105)
    expect(damageAt(GHOST, 'head', 30.0001)).toBe(87)
  })

  it('Spectre three bands: edges at 15 and 30 inclusive of the closer band', () => {
    expect(damageAt(SPECTRE, 'body', 15)).toBe(26)
    expect(damageAt(SPECTRE, 'body', 15.0001)).toBe(22)
    expect(damageAt(SPECTRE, 'body', 30)).toBe(22)
    expect(damageAt(SPECTRE, 'body', 30.0001)).toBe(20)
  })

  it('distances beyond the last band clamp to it (Phantom 500 m = 140)', () => {
    expect(damageAt(PHANTOM, 'head', 500)).toBe(140)
    expect(damageAt(VANDAL, 'body', 50.5)).toBe(40)
  })

  it('negative distance clamps to 0 m', () => {
    expect(damageAt(PHANTOM, 'head', -5)).toBe(156)
  })

  it('single-band weapons: Vandal 160/40/34 and Warden 200/50/42 anywhere', () => {
    expect(damageAt(VANDAL, 'head', 0)).toBe(160)
    expect(damageAt(VANDAL, 'body', 35)).toBe(40)
    expect(damageAt(VANDAL, 'leg', 49)).toBe(34)
    expect(damageAt(WARDEN, 'head', 25)).toBe(200)
    expect(damageAt(WARDEN, 'body', 25)).toBe(50)
    expect(damageAt(WARDEN, 'leg', 25)).toBe(42)
  })
})

describe('armour rule (verified: 66% split capped by pool; spent shield = full hit to HP)', () => {
  it('Vandal body 40 vs full heavy (50): 26.4 to shield, 13.6 to HP', () => {
    const r = applyShield(40, 50)
    expect(r.toShield).toBeCloseTo(26.4, 12)
    expect(r.toHp).toBeCloseTo(13.6, 12)
  })

  it('Vandal head 160 vs full heavy: shield capped at 50, 110 to HP — one-tap', () => {
    expect(applyShield(160, 50)).toEqual({ toShield: 50, toHp: 110 })
    expect(isLethal(160, 50)).toBe(true)
  })

  it('Vandal head 160 vs shield with 10 left: 10 to shield, 150 to HP — still lethal', () => {
    expect(applyShield(160, 10)).toEqual({ toShield: 10, toHp: 150 })
    expect(isLethal(150, 0)).toBe(true)
  })

  it('no shield: the whole hit lands on HP', () => {
    expect(applyShield(140, 0)).toEqual({ toShield: 0, toHp: 140 })
  })

  it('negative remaining shield is treated as 0 (defensive)', () => {
    expect(applyShield(100, -5)).toEqual({ toShield: 0, toHp: 100 })
  })

  it('lethality boundary: exactly 100 to HP kills, 99 does not', () => {
    expect(isLethal(100, 0)).toBe(true)
    expect(isLethal(99, 0)).toBe(false)
  })

  it('Operator body 150 one-shots heavy armour (100 to HP exactly)', () => {
    expect(isLethal(150, 50)).toBe(true)
  })

  it('Operator leg 120 does not one-shot heavy (54 to HP)', () => {
    expect(applyShield(120, 50)).toEqual({ toShield: 50, toHp: 70 })
    expect(isLethal(120, 50)).toBe(false)
  })

  it('Vandal body needs 4 shots vs light (25) or heavy (50) armour, 3 vs none', () => {
    const shotsToKill = (shieldStart: number): number => {
      let hp = 100
      let shield = shieldStart
      let shots = 0
      while (hp > 0) {
        const { toShield, toHp } = applyShield(40, shield)
        shield -= toShield
        hp -= toHp
        shots++
      }
      return shots
    }
    expect(shotsToKill(50)).toBe(4)
    // Light armour absorbs the first shot's 25-then-break and still costs a
    // fourth body shot (100 − 40 − 40 − 40 = −20 kills in 3 only with no armour).
    expect(shotsToKill(25)).toBe(4)
    expect(shotsToKill(0)).toBe(3)
    expect(isLethal(40, 0)).toBe(false)
  })

  it('headshot one-tap tables: Vandal taps all shields at all ranges', () => {
    expect(headshotOneTapByShield(VANDAL, 10)).toEqual({ shield0: true, shield25: true, shield50: true })
    expect(headshotOneTapByShield(VANDAL, 49)).toEqual({ shield0: true, shield25: true, shield50: true })
    expect(headshotOneTapByShield(WARDEN, 25)).toEqual({ shield0: true, shield25: true, shield50: true })
    expect(headshotOneTapByShield(OPERATOR, 40)).toEqual({ shield0: true, shield25: true, shield50: true })
  })

  it('Phantom taps 0/25 at every range but 50 only within 20 m', () => {
    expect(headshotOneTapByShield(PHANTOM, 10)).toEqual({ shield0: true, shield25: true, shield50: true })
    expect(headshotOneTapByShield(PHANTOM, 25)).toEqual({ shield0: true, shield25: true, shield50: false })
    expect(headshotOneTapByShield(PHANTOM, 49)).toEqual({ shield0: true, shield25: true, shield50: false })
  })

  it('Spectre head never one-taps (78 max < 100)', () => {
    expect(headshotOneTapByShield(SPECTRE, 5)).toEqual({ shield0: false, shield25: false, shield50: false })
  })
})

describe('fire rate and E2 zoom mapping', () => {
  it('effective fire rate: hipfire, ADS with a changed rate, ADS unchanged, ADS null', () => {
    expect(effectiveFireRateRps(PHANTOM, false)).toBe(11)
    expect(effectiveFireRateRps(PHANTOM, true)).toBe(9.9)
    expect(effectiveFireRateRps(VANDAL, true)).toBe(8.775)
    expect(effectiveFireRateRps(WARDEN, true)).toBe(6.5)
    expect(effectiveFireRateRps(OPERATOR, true)).toBe(0.6)
    expect(effectiveFireRateRps(GHOST, true)).toBe(6.75)
    expect(effectiveFireRateRps(GHOST, false)).toBe(6.75)
  })

  it('zoom multipliers: Operator dual 2.5x/5x, single-level scopes, ADS, none', () => {
    expect(zoomMultiplierFor(OPERATOR, 0)).toBe(2.5)
    expect(zoomMultiplierFor(OPERATOR, 1)).toBe(5)
    expect(zoomMultiplierFor(OPERATOR, 2)).toBe(1)
    expect(zoomMultiplierFor(PHANTOM, 0)).toBe(1.25)
    expect(zoomMultiplierFor(GHOST, 0)).toBe(1)
    expect(zoomMultiplierFor(GHOST, 3)).toBe(1)
  })

  it('E2: sniper scopes use the Scoped multiplier, ADS guns the ADS multiplier', () => {
    for (const name of ['Operator', 'Marshal', 'Outlaw']) {
      expect(usesScopedMultiplier(weaponByName(name) as WeaponSpec)).toBe(true)
    }
    for (const name of ['Phantom', 'Vandal', 'Spectre', 'Warden']) {
      expect(usesScopedMultiplier(weaponByName(name) as WeaponSpec)).toBe(false)
    }
  })

  it('hasZoom: Ghost has none (Phase 0 item 6 verdict: confirmed none)', () => {
    expect(hasZoom(GHOST)).toBe(false)
    for (const name of ['Phantom', 'Vandal', 'Warden', 'Spectre', 'Operator', 'Marshal', 'Outlaw']) {
      expect(hasZoom(weaponByName(name) as WeaponSpec)).toBe(true)
    }
  })
})

describe('movement inaccuracy tables', () => {
  it('rifles: crouchedMove 0.8 / walking 3 / running 6 / airborne 10', () => {
    expect(movementPenaltyDeg(PHANTOM, 'standing', false)).toBe(0)
    expect(movementPenaltyDeg(PHANTOM, 'standing', true)).toBe(0)
    expect(movementPenaltyDeg(PHANTOM, 'walking', true)).toBe(0.8)
    expect(movementPenaltyDeg(PHANTOM, 'running', true)).toBe(0.8)
    expect(movementPenaltyDeg(PHANTOM, 'walking', false)).toBe(3)
    expect(movementPenaltyDeg(PHANTOM, 'running', false)).toBe(6)
    expect(movementPenaltyDeg(PHANTOM, 'airborne', false)).toBe(10)
    expect(movementPenaltyDeg(PHANTOM, 'airborne', true)).toBe(10)
  })

  it('Spectre table: 0.15 / 1 / 2.5 / 10', () => {
    expect(movementPenaltyDeg(SPECTRE, 'walking', true)).toBe(0.15)
    expect(movementPenaltyDeg(SPECTRE, 'walking', false)).toBe(1)
    expect(movementPenaltyDeg(SPECTRE, 'running', false)).toBe(2.5)
    expect(movementPenaltyDeg(SPECTRE, 'airborne', false)).toBe(10)
  })

  it('a null table (Ghost, Warden — values not published) applies 0 penalty in every state', () => {
    for (const state of ['standing', 'walking', 'running', 'airborne'] as const) {
      expect(movementPenaltyDeg(GHOST, state, false)).toBe(0)
      expect(movementPenaltyDeg(GHOST, state, true)).toBe(0)
      expect(movementPenaltyDeg(WARDEN, state, false)).toBe(0)
    }
  })
})

describe('weapon lookup and provenance', () => {
  it('all eight weapons resolve by name; unknown names return null', () => {
    for (const name of ['Phantom', 'Vandal', 'Warden', 'Spectre', 'Ghost', 'Operator', 'Marshal', 'Outlaw']) {
      expect(weaponByName(name)).not.toBeNull()
    }
    expect(weaponByName('Frenzy')).toBeNull()
    expect(weaponByName('')).toBeNull()
  })

  it('every weapon carries provenance (patch, verifiedAt, sources) and spray scoring is disabled', () => {
    for (const w of WEAPONS_CONFIG.weapons) {
      expect(w.patch).toBe('13.10')
      expect(w.verifiedAt).toBe('2026-11-17')
      expect(w.sources.core).toContain('valorant-api.com')
      expect(w.recoil.pattern).toBe('approximate')
      expect(w.recoil.sprayScoringEnabled).toBe(false)
      expect(w.unverified.length).toBeGreaterThan(0)
    }
  })

  it('every zoomed weapon carries an ADS cone; the Ghost does not zoom', () => {
    for (const w of WEAPONS_CONFIG.weapons) {
      if (w.zoom.type === 'none') {
        expect(w.name).toBe('Ghost')
        expect(w.adsFirstShotAccuracyDeg).toBeNull()
      } else {
        expect(typeof w.adsFirstShotAccuracyDeg).toBe('number')
      }
    }
  })

  it('damage ranges carry the verified band structure', () => {
    const ranges = (spec: WeaponSpec): DamageRange[] => spec.damageRanges as DamageRange[]
    expect(ranges(PHANTOM).length).toBe(2)
    expect(ranges(SPECTRE).length).toBe(3)
    expect(ranges(VANDAL).length).toBe(1)
    expect(ranges(WARDEN)[0]).toEqual({ rangeStartMeters: 0, rangeEndMeters: 50, head: 200, body: 50, leg: 42 })
    expect(ranges(OPERATOR)[0]).toEqual({ rangeStartMeters: 0, rangeEndMeters: 50, head: 255, body: 150, leg: 120 })
    expect(ranges(PHANTOM)[0]).toEqual({ rangeStartMeters: 0, rangeEndMeters: 20, head: 156, body: 39, leg: 33.15 })
    expect(ranges(PHANTOM)[1]).toEqual({ rangeStartMeters: 20, rangeEndMeters: 50, head: 140, body: 35, leg: 29.75 })
  })
})

describe('data-age gate (A.2 item 7: re-verify when older than 30 days)', () => {
  it('age 0 on the verification day itself', () => {
    expect(dataAgeDays('2026-11-17', Date.parse('2026-11-17T12:34:56Z'))).toBe(0)
  })

  it('counts whole days from UTC midnight of the stored date', () => {
    expect(dataAgeDays('2026-11-17', Date.parse('2026-11-18T00:00:00Z'))).toBe(1)
    expect(dataAgeDays('2026-11-17', Date.parse('2026-11-18T23:00:00Z'))).toBe(1)
    expect(dataAgeDays('2026-11-17', Date.parse('2027-11-17T00:00:00Z'))).toBe(365)
  })

  it('exactly 30 days is fresh; 31 is stale (strict >)', () => {
    const base = Date.parse('2026-11-17T00:00:00Z')
    expect(dataAgeDays('2026-11-17', base + 30 * DAY_MS)).toBe(WEAPON_DATA_MAX_AGE_DAYS)
    expect(isWeaponDataStale(dataAgeDays('2026-11-17', base + 30 * DAY_MS))).toBe(false)
    expect(dataAgeDays('2026-11-17', base + 30 * DAY_MS + 1)).toBe(30)
    expect(dataAgeDays('2026-11-17', base + 31 * DAY_MS)).toBe(31)
    expect(isWeaponDataStale(31)).toBe(true)
    expect(isWeaponDataStale(0)).toBe(false)
  })

  it('an invalid stored date throws (never silently treated as fresh)', () => {
    expect(() => dataAgeDays('not-a-date', 0)).toThrowError(/invalid verifiedAt/)
  })
})
