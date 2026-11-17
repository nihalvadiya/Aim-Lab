/**
 * WeaponSim adversarial tests (Milestone 6): fire scheduling, magazine and
 * reload state, ADS/zoom state, spread composition, bloom/recoil shape and
 * determinism. Exact scheduled times are asserted (Vandal hipfire interval
 * 1000/9.75 ≈ 102.564 ms, Phantom ADS 1000/9.9, Ghost semi 1000/6.75,
 * Operator 1000/0.6).
 *
 * Semantics under test (recorded in docs/CHANGELOG.md):
 * - semi: at most one shot per press; a press during cooldown is DROPPED.
 * - auto: exact cadence while held; the press is the first burst shot.
 * - empty press = dry fire; no auto-reload.
 * - reload keeps rounds, takes reloadSeconds, restores full; firing during
 *   reload dropped; per-bullet/per-barrel steps not modelled.
 * - equip cancels reload (keeps pre-reload count); the next scheduled shot
 *   is clamped to the transition instant (a held trigger cannot dump
 *   catch-up shots).
 * - ADS switches rate/cone immediately; scoped weapons have a scope-in
 *   window during which the HIPFIRE cone applies; Operator dual zoom
 *   toggles level indexes.
 * - landing after airborne = +7 deg for 0.225 s (patch 1.09 values),
 *   evaluated at the SHOT's scheduled time.
 * - bloom grows per held shot toward the per-gun cap and recovers only
 *   after trigger release (persisted — a re-press cannot un-recover it);
 *   recoil index resets after the 400 ms gap.
 * - fixed RNG consumption order (drift, then spread disc) → bit-identical
 *   replay under the same seed and call sequence.
 *
 * NOTE on shot indexing: `shotsInLastCall` counts only the most recent
 * public call, and `shotAt(0)` is the earliest shot OF THAT CALL — a press
 * plus an advance therefore needs the press shot captured separately.
 */
import { describe, expect, it } from 'vitest'
import { weaponByName, zoomMultiplierFor, type WeaponSpec } from '../../core/weapons'
import { WeaponSim } from '../../src/sim/weapon'

const PHANTOM = weaponByName('Phantom') as WeaponSpec
const VANDAL = weaponByName('Vandal') as WeaponSpec
const GHOST = weaponByName('Ghost') as WeaponSpec
const OPERATOR = weaponByName('Operator') as WeaponSpec
const MARSHAL = weaponByName('Marshal') as WeaponSpec
const SPECTRE = weaponByName('Spectre') as WeaponSpec
const WARDEN = weaponByName('Warden') as WeaponSpec

const VANDAL_INTERVAL = 1000 / 9.75
const PHANTOM_INTERVAL = 1000 / 11
const PHANTOM_ADS_INTERVAL = 1000 / 9.9
const GHOST_INTERVAL = 1000 / 6.75
const OPERATOR_INTERVAL = 1000 / 0.6

/** Vandal: equip window is 1.0 s, so t = 1000 is the first ready instant. */
function newVandal(seed = 0x5eed): WeaponSim {
  return new WeaponSim(VANDAL, { seed })
}

describe('equip state', () => {
  it('starts equipping for equipSeconds and blocks firing during it', () => {
    const sim = new WeaponSim(VANDAL)
    expect(sim.state).toBe('equipping')
    expect(sim.ammo).toBe(25)
    expect(sim.pressFire(500)).toBe(0)
    expect(sim.lastBlocked).toBe('equipping')
    expect(sim.shotsInLastCall).toBe(0)
    expect(sim.pressFire(1000)).toBe(1)
    expect(sim.lastBlocked).toBeNull()
    expect(sim.shotAt(0).tMs).toBe(1000)
  })

  it('reports msUntilReady during equip and Infinity when ready', () => {
    const sim = new WeaponSim(VANDAL)
    expect(sim.msUntilReady()).toBe(1000)
    sim.advanceTo(400)
    expect(sim.msUntilReady()).toBe(600)
    sim.advanceTo(1000)
    expect(sim.msUntilReady()).toBe(Infinity)
    expect(sim.state).toBe('ready')
  })

  it('re-equipping unscopes and resets the zoom level', () => {
    const sim = new WeaponSim(OPERATOR)
    sim.advanceTo(1500)
    sim.setZoomed(1500, true)
    sim.toggleZoomLevel(1500)
    sim.equip(1600)
    expect(sim.zoomed).toBe(false)
    expect(sim.zoomLevel).toBe(0)
    expect(sim.state).toBe('equipping')
    expect(sim.stateUntilMs).toBe(1600 + 1500)
  })
})

describe('automatic fire cadence', () => {
  it('a press fires immediately at the ready instant', () => {
    const sim = newVandal()
    expect(sim.pressFire(1000)).toBe(1)
    expect(sim.ammo).toBe(24)
    expect(sim.shotAt(0).tMs).toBe(1000)
    expect(sim.shotAt(0).ammoBefore).toBe(25)
  })

  it('schedules the burst at the exact interval 1000/9.75 while held', () => {
    const sim = newVandal()
    sim.pressFire(1000)
    sim.advanceTo(1000 + 3 * VANDAL_INTERVAL + 0.001)
    expect(sim.shotsInLastCall).toBe(3)
    expect(sim.shotAt(0).tMs).toBeCloseTo(1000 + VANDAL_INTERVAL, 9)
    expect(sim.shotAt(1).tMs).toBeCloseTo(1000 + 2 * VANDAL_INTERVAL, 9)
    expect(sim.shotAt(2).tMs).toBeCloseTo(1000 + 3 * VANDAL_INTERVAL, 9)
    expect(sim.ammo).toBe(21)
  })

  it('does not fire a shot scheduled after the sync target (no overshoot)', () => {
    const sim = newVandal()
    sim.pressFire(1000)
    expect(sim.advanceTo(1000 + VANDAL_INTERVAL - 1)).toBe(0)
    expect(sim.ammo).toBe(24)
    expect(sim.msUntilNextShot()).toBeCloseTo(1, 9)
  })

  it('a long advance drains the correct number of rounds and continues the cadence', () => {
    const sim = newVandal()
    sim.pressFire(1000)
    // Shots at 1000 + k·102.564 for k = 0..9 (k = 10 lands at 2025.6 > 2000).
    expect(sim.advanceTo(2000)).toBe(9)
    expect(sim.ammo).toBe(15)
    sim.advanceTo(1000 + 10 * VANDAL_INTERVAL + 0.001)
    expect(sim.shotsInLastCall).toBe(1)
    expect(sim.shotAt(0).tMs).toBeCloseTo(1000 + 10 * VANDAL_INTERVAL, 9)
  })

  it('release stops the burst; pressing again after the cooldown fires immediately', () => {
    const sim = newVandal()
    sim.pressFire(1000)
    sim.advanceTo(1200) // shot at 1102.56
    sim.releaseFire(1200)
    expect(sim.advanceTo(1500)).toBe(0)
    expect(sim.ammo).toBe(23)
    expect(sim.pressFire(1600)).toBe(1)
    expect(sim.shotAt(0).tMs).toBe(1600)
  })
})

describe('semi-automatic fire (drop-on-cooldown, never queued)', () => {
  it('Ghost fires one shot per press; a press inside the interval is dropped', () => {
    const sim = new WeaponSim(GHOST)
    sim.advanceTo(750)
    expect(sim.pressFire(750)).toBe(1)
    expect(sim.pressFire(760)).toBe(0)
    expect(sim.lastBlocked).toBe('cooldown')
    expect(sim.ammo).toBe(12)
    expect(sim.pressFire(750 + GHOST_INTERVAL)).toBe(1)
    expect(sim.shotAt(0).tMs).toBeCloseTo(750 + GHOST_INTERVAL, 9)
  })

  it('a press just barely inside the interval (epsilon) is dropped; past it fires', () => {
    const sim = new WeaponSim(GHOST)
    sim.advanceTo(750)
    sim.pressFire(750)
    expect(sim.pressFire(750 + GHOST_INTERVAL - 1e-6)).toBe(0)
    expect(sim.pressFire(750 + GHOST_INTERVAL + 1e-6)).toBe(1)
  })

  it('semi weapons do not auto-fire while held', () => {
    const sim = new WeaponSim(GHOST)
    sim.advanceTo(750)
    sim.pressFire(750)
    expect(sim.advanceTo(750 + 5 * GHOST_INTERVAL)).toBe(0)
    expect(sim.ammo).toBe(12)
  })

  it('semi cooldown uses the ADS rate when zoomed at fire time (Marshal 1.5 → 1.2 rps)', () => {
    const sim = new WeaponSim(MARSHAL)
    sim.advanceTo(1250)
    sim.setZoomed(1250, true)
    sim.pressFire(1250)
    // The next shot is scheduled from the ADS interval (zoomed at fire time).
    const adsInterval = 1000 / 1.2
    expect(sim.pressFire(1250 + 1000 / 1.5)).toBe(0)
    expect(sim.pressFire(1250 + adsInterval + 0.001)).toBe(1)
    expect(sim.shotAt(0).tMs).toBeCloseTo(1250 + adsInterval + 0.001, 9)
  })
})

describe('zoom-aware fire rate mid-burst (Phantom 11 → 9.9 rps)', () => {
  it('the shot scheduled before the zoom keeps the hipfire interval; later shots use ADS', () => {
    const sim = new WeaponSim(PHANTOM)
    sim.advanceTo(1000)
    sim.pressFire(1000)
    const shot2 = 1000 + PHANTOM_INTERVAL
    sim.setZoomed(1000 + PHANTOM_INTERVAL / 2, true)
    sim.advanceTo(shot2 + 0.001)
    expect(sim.shotsInLastCall).toBe(1)
    expect(sim.shotAt(0).tMs).toBeCloseTo(shot2, 9)
    expect(sim.shotAt(0).zoomed).toBe(true)
    // Shot 3 is scheduled from the ADS rate.
    sim.advanceTo(shot2 + PHANTOM_ADS_INTERVAL + 0.001)
    expect(sim.shotsInLastCall).toBe(1)
    expect(sim.shotAt(0).tMs).toBeCloseTo(shot2 + PHANTOM_ADS_INTERVAL, 9)
  })

  it('unzooming mid-burst: the already-scheduled shot fires on the ADS interval, the next one on hipfire again', () => {
    const sim = new WeaponSim(PHANTOM)
    sim.advanceTo(1000)
    sim.pressFire(1000)
    const shot2 = 1000 + PHANTOM_INTERVAL
    sim.setZoomed(1005, true)
    sim.advanceTo(shot2 + 0.001) // shot 2 on the hipfire interval, scheduled while ADS → next is ADS-paced
    sim.setZoomed(shot2 + 0.001, false)
    // Shot 3 was scheduled at the ADS interval while zoomed.
    sim.advanceTo(shot2 + PHANTOM_ADS_INTERVAL + 0.001)
    expect(sim.shotAt(0).tMs).toBeCloseTo(shot2 + PHANTOM_ADS_INTERVAL, 9)
    // Shot 4 is back on the hipfire interval.
    sim.advanceTo(shot2 + PHANTOM_ADS_INTERVAL + PHANTOM_INTERVAL + 0.001)
    expect(sim.shotAt(0).tMs).toBeCloseTo(shot2 + PHANTOM_ADS_INTERVAL + PHANTOM_INTERVAL, 9)
  })

  it('setZoomed is a no-op for the Ghost (no zoom) and idempotent otherwise', () => {
    const simGhost = new WeaponSim(GHOST)
    simGhost.advanceTo(750)
    simGhost.setZoomed(750, true)
    expect(simGhost.zoomed).toBe(false)

    const sim = new WeaponSim(PHANTOM)
    sim.advanceTo(1000)
    sim.setZoomed(1000, true)
    sim.setZoomed(1000, true)
    expect(sim.zoomed).toBe(true)
    sim.setZoomed(1000, false)
    sim.setZoomed(1000, false)
    expect(sim.zoomed).toBe(false)
  })
})

describe('ammo state machine', () => {
  it('exhausts the magazine mid-burst and stops cleanly (held trigger keeps nothing-firing)', () => {
    const sim = newVandal()
    sim.ammo = 3
    sim.pressFire(1000)
    expect(sim.advanceTo(2000)).toBe(2)
    expect(sim.ammo).toBe(0)
    expect(sim.advanceTo(3000)).toBe(0)
    expect(sim.ammo).toBe(0)
    expect(sim.state).toBe('ready')
  })

  it('an empty press is a dry fire: blocked, no cooldown change, no auto-reload', () => {
    const sim = newVandal()
    sim.ammo = 0
    sim.advanceTo(1000)
    expect(sim.pressFire(1000)).toBe(0)
    expect(sim.lastBlocked).toBe('empty')
    expect(sim.ammo).toBe(0)
    expect(sim.state).toBe('ready')
    expect(sim.msUntilReady()).toBe(Infinity)
    expect(sim.msUntilNextShot()).toBe(0)
    sim.releaseFire(1001)
    // Manual reload is the only way back to ammo.
    expect(sim.reload(1001)).toBe(true)
    sim.advanceTo(3501)
    expect(sim.ammo).toBe(25)
  })

  it('reload: keeps rounds, takes reloadSeconds, restores full magazine; firing during it dropped', () => {
    const sim = newVandal()
    sim.advanceTo(1000)
    sim.pressFire(1000)
    sim.releaseFire(1000) // ammo 24, trigger released
    expect(sim.reload(1100)).toBe(true)
    expect(sim.state).toBe('reloading')
    expect(sim.ammo).toBe(24)
    expect(sim.msUntilReady()).toBeCloseTo(2500, 6)
    expect(sim.pressFire(2000)).toBe(0)
    expect(sim.lastBlocked).toBe('reloading')
    expect(sim.reload(2000)).toBe(false)
    sim.advanceTo(3600)
    expect(sim.state).toBe('ready')
    expect(sim.ammo).toBe(25)
  })

  it('reload on a full magazine is a no-op', () => {
    const sim = newVandal()
    sim.advanceTo(1000)
    expect(sim.reload(1000)).toBe(false)
    expect(sim.state).toBe('ready')
  })

  it('reload from empty restores the full magazine', () => {
    const sim = new WeaponSim(OPERATOR)
    sim.ammo = 0
    sim.advanceTo(1500)
    expect(sim.reload(1500)).toBe(true)
    sim.advanceTo(1500 + 3700 + 0.001)
    expect(sim.ammo).toBe(5)
    expect(sim.state).toBe('ready')
  })

  it('equip cancels a reload: the magazine keeps its pre-reload count (no refill)', () => {
    const sim = newVandal()
    sim.advanceTo(1000)
    sim.pressFire(1000) // ammo 24
    sim.releaseFire(1000)
    sim.reload(1100) // until 3600
    sim.equip(2000) // equip window until 3000
    expect(sim.state).toBe('equipping')
    expect(sim.ammo).toBe(24)
    expect(sim.pressFire(2500)).toBe(0)
    expect(sim.lastBlocked).toBe('equipping')
    sim.advanceTo(3000)
    expect(sim.state).toBe('ready')
    expect(sim.ammo).toBe(24)
    expect(sim.reload(3100)).toBe(true)
    sim.advanceTo(5600)
    expect(sim.ammo).toBe(25)
  })

  it('the next scheduled shot is clamped to the transition instant — a held trigger cannot dump catch-up shots', () => {
    const sim = newVandal()
    sim.pressFire(1000) // next at 1000 + 102.564; trigger stays held
    sim.reload(1010) // reload until 3510
    // Reload completes at 3510 with the trigger held. The magazine refills
    // to 25 and exactly ONE shot fires at the transition instant — not the
    // ~24 catch-up shots a naive "fire everything whose time has passed"
    // loop would dump.
    expect(sim.advanceTo(3520)).toBe(1)
    expect(sim.shotAt(0).tMs).toBeCloseTo(3510, 6)
    expect(sim.ammo).toBe(24)
    // And the cadence continues from the transition instant.
    sim.advanceTo(3510 + VANDAL_INTERVAL + 0.001)
    expect(sim.shotAt(0).tMs).toBeCloseTo(3510 + VANDAL_INTERVAL, 9)
  })
})

describe('spread composition', () => {
  it('standing hipfire cone = the first-shot accuracy value', () => {
    const sim = newVandal()
    sim.advanceTo(1000)
    expect(sim.currentSpreadDeg()).toBeCloseTo(0.25, 12)
    sim.pressFire(1000)
    expect(sim.shotAt(0).spreadDeg).toBeCloseTo(0.25, 12)
  })

  it('ADS switches the cone immediately (Phantom 0.2 → 0.11)', () => {
    const sim = new WeaponSim(PHANTOM)
    sim.advanceTo(1000)
    expect(sim.currentSpreadDeg()).toBeCloseTo(0.2, 12)
    sim.setZoomed(1000, true)
    expect(sim.currentSpreadDeg()).toBeCloseTo(0.11, 12)
  })

  it('movement penalties apply per state (Vandal walking 3, running 6, airborne 10)', () => {
    const sim = newVandal()
    sim.advanceTo(1000)
    sim.setMoveState(1000, 'walking', false)
    expect(sim.currentSpreadDeg()).toBeCloseTo(3.25, 12)
    sim.setMoveState(1000, 'running', false)
    expect(sim.currentSpreadDeg()).toBeCloseTo(6.25, 12)
    sim.setMoveState(1000, 'airborne', false)
    expect(sim.currentSpreadDeg()).toBeCloseTo(10.25, 12)
  })

  it('crouched while moving uses the smaller crouchedMove penalty; the crouch multiplier applies', () => {
    const sim = new WeaponSim(PHANTOM) // crouchedMove 0.8, crouch mult 0.85
    sim.advanceTo(1000)
    sim.setMoveState(1000, 'walking', true)
    expect(sim.currentSpreadDeg()).toBeCloseTo((0.2 + 0.8) * 0.85, 12)
    sim.setMoveState(1000, 'standing', true)
    // Crouched in place: no movement penalty, but the crouch multiplier applies.
    expect(sim.currentSpreadDeg()).toBeCloseTo(0.2 * 0.85, 12)
  })

  it('a weapon without a crouch multiplier (Spectre) is not multiplied', () => {
    const sim = new WeaponSim(SPECTRE)
    sim.advanceTo(750)
    sim.setMoveState(750, 'standing', true)
    expect(sim.currentSpreadDeg()).toBeCloseTo(0.4, 12)
    sim.setMoveState(750, 'walking', true)
    expect(sim.currentSpreadDeg()).toBeCloseTo(0.4 + 0.15, 12)
  })

  it('a weapon without a movement table (Ghost) applies no movement penalty', () => {
    const sim = new WeaponSim(GHOST)
    sim.advanceTo(750)
    sim.setMoveState(750, 'running', false)
    expect(sim.currentSpreadDeg()).toBeCloseTo(0.3, 12)
    sim.setMoveState(750, 'airborne', false)
    expect(sim.currentSpreadDeg()).toBeCloseTo(0.3, 12)
  })

  it('landing after airborne adds +7 deg for exactly 0.225 s (patch 1.09 values)', () => {
    const sim = newVandal()
    sim.advanceTo(1000)
    sim.setMoveState(1000, 'airborne', false)
    sim.setMoveState(1200, 'standing', false)
    expect(sim.currentSpreadDeg()).toBeCloseTo(0.25 + 7, 12)
    sim.advanceTo(1424.999)
    expect(sim.currentSpreadDeg()).toBeCloseTo(0.25 + 7, 9)
    sim.advanceTo(1425)
    expect(sim.currentSpreadDeg()).toBeCloseTo(0.25, 12)
  })

  it('the landing window is evaluated at the SHOT time, not the sync time (composed with bloom)', () => {
    const sim = newVandal()
    sim.advanceTo(1000)
    sim.setMoveState(1000, 'airborne', false)
    sim.setMoveState(1100, 'standing', false) // window until 1325
    sim.pressFire(1100) // shot A at 1100: inside the window, no bloom yet
    expect(sim.shotAt(0).spreadDeg).toBeCloseTo(7.25, 9)
    // Held burst through 1450 ms: shots at 1202.56 (inside window, bloom
    // 0.15), 1305.13 (inside window, bloom 0.30), 1407.69 (outside window,
    // bloom 0.45).
    sim.advanceTo(1450)
    expect(sim.shotsInLastCall).toBe(3)
    expect(sim.shotAt(0).spreadDeg).toBeCloseTo(7.4, 9)
    expect(sim.shotAt(1).spreadDeg).toBeCloseTo(7.55, 9)
    expect(sim.shotAt(2).spreadDeg).toBeCloseTo(0.7, 9)
  })

  it('a pending scheduled shot fires with the state in effect before a later state change', () => {
    const sim = newVandal()
    sim.pressFire(1000)
    // The pending shot at 1102.56 fires during the sync INSIDE the
    // setMoveState call at 1200 — i.e. with the old (standing) state, so the
    // cone is 0.25 + bloom 0.15, NOT 6.25 + bloom.
    sim.setMoveState(1200, 'running', false)
    expect(sim.shotsInLastCall).toBe(1)
    expect(sim.shotAt(0).spreadDeg).toBeCloseTo(0.4, 9)
    expect(sim.shotAt(0).tMs).toBeCloseTo(1000 + VANDAL_INTERVAL, 9)
  })
})

describe('scoped weapons (scope-in window, dual zoom)', () => {
  it('Operator: hipfire cone during the scope-in window, perfect cone after', () => {
    const sim = new WeaponSim(OPERATOR)
    sim.advanceTo(1500)
    sim.setZoomed(1500, true)
    expect(sim.currentSpreadDeg()).toBeCloseTo(5, 12)
    expect(sim.pressFire(1700)).toBe(1)
    expect(sim.shotAt(0).spreadDeg).toBeCloseTo(5, 12)
    expect(sim.shotAt(0).scopedReady).toBe(false)
    sim.advanceTo(2000)
    expect(sim.currentSpreadDeg()).toBeCloseTo(0, 12)
    // Cooldown: 0.6 rps → next shot no earlier than 1700 + 1666.7.
    expect(sim.pressFire(2000)).toBe(0)
    expect(sim.pressFire(1700 + OPERATOR_INTERVAL + 0.001)).toBe(1)
    expect(sim.shotAt(0).scopedReady).toBe(true)
    expect(sim.shotAt(0).spreadDeg).toBeCloseTo(0, 12)
  })

  it('scope-in completion is detected on sync, not only on the next shot attempt', () => {
    const sim = new WeaponSim(OPERATOR)
    sim.advanceTo(1500)
    sim.setZoomed(1500, true)
    sim.advanceTo(2050)
    expect(sim.currentSpreadDeg()).toBeCloseTo(0, 12)
  })

  it('unscoping resets the zoom level and scope readiness', () => {
    const sim = new WeaponSim(OPERATOR)
    sim.advanceTo(1500)
    sim.setZoomed(1500, true)
    sim.toggleZoomLevel(1500)
    expect(sim.zoomLevel).toBe(1)
    sim.advanceTo(2050)
    sim.setZoomed(2050, false)
    expect(sim.zoomed).toBe(false)
    expect(sim.zoomLevel).toBe(0)
    expect(sim.currentSpreadDeg()).toBeCloseTo(5, 12)
  })

  it('Operator dual zoom toggles 2.5x ↔ 5x and wraps', () => {
    const sim = new WeaponSim(OPERATOR)
    sim.advanceTo(1500)
    sim.toggleZoomLevel(1500)
    expect(zoomMultiplierFor(OPERATOR, sim.zoomLevel)).toBe(5)
    sim.toggleZoomLevel(1500)
    expect(zoomMultiplierFor(OPERATOR, sim.zoomLevel)).toBe(2.5)
    sim.toggleZoomLevel(1500)
    expect(zoomMultiplierFor(OPERATOR, sim.zoomLevel)).toBe(5)
  })

  it('toggleZoomLevel is a no-op for single-level and non-zoomed weapons', () => {
    const simPhantom = new WeaponSim(PHANTOM)
    simPhantom.advanceTo(1000)
    simPhantom.toggleZoomLevel(1000)
    expect(simPhantom.zoomLevel).toBe(0)
    const simGhost = new WeaponSim(GHOST)
    simGhost.advanceTo(750)
    simGhost.toggleZoomLevel(750)
    expect(simGhost.zoomLevel).toBe(0)
  })

  it('no shipped weapon publishes a scope-in duration, so the 0.5 s default applies', () => {
    for (const w of [PHANTOM, VANDAL, WARDEN, SPECTRE, OPERATOR, MARSHAL]) {
      expect(w.zoom.scopeInTimeSeconds).toBeNull()
    }
    const sim = new WeaponSim(OPERATOR)
    sim.advanceTo(1500)
    sim.setZoomed(1500, true)
    sim.advanceTo(1999.999)
    expect(sim.currentSpreadDeg()).toBeCloseTo(5, 9)
    sim.advanceTo(2000)
    expect(sim.currentSpreadDeg()).toBeCloseTo(0, 12)
  })

  it('no shipped weapon publishes an unscope duration; the default 0 ends the scoped cone at the release instant', () => {
    for (const w of [PHANTOM, VANDAL, WARDEN, SPECTRE, OPERATOR, MARSHAL, GHOST]) {
      expect(w.zoom.unscopeTimeSeconds).toBeNull()
    }
    const sim = new WeaponSim(OPERATOR)
    sim.advanceTo(1500)
    sim.setZoomed(1500, true)
    sim.advanceTo(2050)
    expect(sim.currentSpreadDeg()).toBeCloseTo(0, 12)
    sim.setZoomed(2050, false)
    expect(sim.zoomed).toBe(false)
    expect(sim.currentSpreadDeg()).toBeCloseTo(5, 12)
  })

  it('a measured scope-out time keeps the scoped cone until the window ends (B5.3 unscope time)', () => {
    const SLOW_OUT: WeaponSpec = { ...OPERATOR, zoom: { ...OPERATOR.zoom, unscopeTimeSeconds: 0.2 } }
    const sim = new WeaponSim(SLOW_OUT)
    sim.advanceTo(1500)
    sim.setZoomed(1500, true)
    sim.advanceTo(2050)
    sim.toggleZoomLevel(2050)
    expect(sim.zoomLevel).toBe(1)
    sim.setZoomed(2050, false)
    // The optic is symmetric with scope-in: still scoped for 200 ms.
    sim.advanceTo(2249.999)
    expect(sim.currentSpreadDeg()).toBeCloseTo(0, 9)
    // Firing inside the window samples the scoped cone even though the
    // button is released (fire rate follows the input).
    expect(sim.pressFire(2249.999)).toBe(1)
    expect(sim.shotAt(0).zoomed).toBe(false)
    expect(sim.shotAt(0).scopedReady).toBe(true)
    expect(sim.shotAt(0).spreadDeg).toBeCloseTo(0, 9)
    // Window end: hipfire cone and the zoom level resets.
    sim.advanceTo(2250)
    expect(sim.currentSpreadDeg()).toBeCloseTo(5, 12)
    expect(sim.zoomLevel).toBe(0)
  })

  it('re-scoping inside the scope-out window cancels it with no second scope-in delay', () => {
    const SLOW_OUT: WeaponSpec = { ...OPERATOR, zoom: { ...OPERATOR.zoom, unscopeTimeSeconds: 0.2 } }
    const sim = new WeaponSim(SLOW_OUT)
    sim.advanceTo(1500)
    sim.setZoomed(1500, true)
    sim.advanceTo(2050)
    sim.setZoomed(2050, false)
    sim.advanceTo(2100)
    expect(sim.currentSpreadDeg()).toBeCloseTo(0, 12)
    sim.setZoomed(2100, true) // the optic never fully disengaged
    sim.advanceTo(2101)
    expect(sim.currentSpreadDeg()).toBeCloseTo(0, 12) // no 0.5 s scope-in wait
  })
})

describe('bloom and recoil shape (unverified defaults)', () => {
  it('bloom grows per held shot toward the max-spread cap and stops there', () => {
    const sim = newVandal()
    sim.advanceTo(1000)
    sim.pressFire(1000)
    expect(sim.shotAt(0).spreadDeg).toBeCloseTo(0.25, 9) // press shot: no bloom yet
    // Held burst through 7 shots total: spread = 0.25 + k·0.15, capped at 1.0.
    sim.advanceTo(1000 + 6 * VANDAL_INTERVAL + 0.001)
    const spreads = [0, 1, 2, 3, 4, 5].map((i) => sim.shotAt(i).spreadDeg)
    expect(spreads[0]).toBeCloseTo(0.4, 9)
    expect(spreads[1]).toBeCloseTo(0.55, 9)
    expect(spreads[2]).toBeCloseTo(0.7, 9)
    expect(spreads[3]).toBeCloseTo(0.85, 9)
    expect(spreads[4]).toBeCloseTo(1.0, 9)
    expect(spreads[5]).toBeCloseTo(1.0, 9)
    // Further shots stay at the cap.
    sim.advanceTo(1000 + 8 * VANDAL_INTERVAL + 0.001)
    expect(sim.shotAt(0).spreadDeg).toBeCloseTo(1.0, 9)
  })

  it('the Ghost does not bloom (no published max spread → cap 0)', () => {
    const sim = new WeaponSim(GHOST)
    sim.advanceTo(750)
    expect(sim.pressFire(750)).toBe(1)
    expect(sim.shotAt(0).spreadDeg).toBeCloseTo(0.3, 9)
    for (let i = 0; i < 5; i++) {
      const t = 750 + (i + 1) * GHOST_INTERVAL + 0.002
      sim.advanceTo(t - 0.001)
      expect(sim.pressFire(t)).toBe(1)
      // Each press is its own call: shotAt(0) is that call's shot.
      expect(sim.shotAt(0).spreadDeg).toBeCloseTo(0.3, 9)
    }
  })

  it('bloom recovers after the trigger is released (persisted), and resets after the 400 ms gap', () => {
    const sim = newVandal()
    sim.advanceTo(1000)
    sim.pressFire(1000)
    sim.advanceTo(1000 + 6 * VANDAL_INTERVAL + 0.001) // bloom at cap 0.75
    sim.releaseFire(1615.4)
    // Recovery 4 deg/s from the release instant: 100 ms → 0.4 off.
    sim.advanceTo(1715.4)
    expect(sim.currentSpreadDeg()).toBeCloseTo(0.25 + 0.35, 9)
    // 400 ms after the last shot the recoil index and bloom reset fully.
    sim.advanceTo(2020)
    expect(sim.currentSpreadDeg()).toBeCloseTo(0.25, 12)
  })

  it('re-pressing the trigger cannot un-recover bloom (recovery is persisted)', () => {
    const sim = newVandal()
    sim.advanceTo(1000)
    sim.pressFire(1000)
    sim.advanceTo(1000 + 6 * VANDAL_INTERVAL + 0.001) // bloom cap
    sim.releaseFire(1615.4)
    sim.advanceTo(1715.4) // bloom 0.75 − 0.4 = 0.35 → spread 0.60
    expect(sim.currentSpreadDeg()).toBeCloseTo(0.6, 9)
    // Press (blocked by cooldown, but the trigger is now held): recovery is
    // suspended at the persisted value, NOT recomputed as if unrecovered.
    // Evaluate just BEFORE the next scheduled shot (~1717.95) so the burst
    // itself does not add bloom.
    sim.pressFire(1715.4)
    sim.advanceTo(1717.9)
    expect(sim.currentSpreadDeg()).toBeCloseTo(0.6, 9)
    // Releasing again resumes recovery from the release instant.
    sim.releaseFire(1717.9)
    sim.advanceTo(1900) // 0.35 − 4·0.182 → floor 0
    expect(sim.currentSpreadDeg()).toBeCloseTo(0.25, 12)
  })

  it('recoil climb ramps to the max over recoilClimbShots and resets after the gap', () => {
    const sim = newVandal()
    sim.advanceTo(1000)
    sim.pressFire(1000)
    expect(sim.shotAt(0).recoilYDeg).toBeCloseTo(1.5 / 6, 12) // press shot: ramp 1/6
    sim.advanceTo(1000 + 8 * VANDAL_INTERVAL + 0.001)
    const climb = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => sim.shotAt(i).recoilYDeg)
    // Burst shots: shot indexes 1..8 → ramp (i+2)/6, capped at 1.
    expect(climb[0]).toBeCloseTo(1.5 * (2 / 6), 12)
    expect(climb[4]).toBeCloseTo(1.5, 12) // shot index 6 → ramp min(1, 7/6)
    expect(climb[7]).toBeCloseTo(1.5, 12)
    // Release, wait out the reset window, then press again: the pattern
    // restarts from the ramp base at the shot instant.
    sim.releaseFire(1820.6)
    sim.advanceTo(3500)
    sim.pressFire(3500)
    expect(sim.shotAt(0).recoilYDeg).toBeCloseTo(1.5 / 6, 12)
    expect(sim.shotAt(0).spreadDeg).toBeCloseTo(0.25, 12)
  })

  it('recoil drift stays within the drift bound and scales with the ramp', () => {
    const sim = newVandal()
    sim.advanceTo(1000)
    sim.pressFire(1000)
    expect(Math.abs(sim.shotAt(0).recoilXDeg)).toBeLessThanOrEqual(1.0 / 6 + 1e-12) // ramp 1/6
    sim.advanceTo(1000 + 8 * VANDAL_INTERVAL + 0.001)
    for (let i = 0; i < 8; i++) {
      expect(Math.abs(sim.shotAt(i).recoilXDeg)).toBeLessThanOrEqual(1.0 + 1e-12)
    }
  })
})

describe('determinism (fixed RNG consumption order)', () => {
  interface ReplayShot {
    tMs: number
    spreadDeg: number
    recoilXDeg: number
    recoilYDeg: number
    devXDeg: number
    devYDeg: number
  }

  function replay(seed: number): ReplayShot[] {
    const sim = newVandal(seed)
    const out: ReplayShot[] = []
    const collect = (): void => {
      for (let i = 0; i < sim.shotsInLastCall; i++) {
        const s = sim.shotAt(i)
        out.push({ tMs: s.tMs, spreadDeg: s.spreadDeg, recoilXDeg: s.recoilXDeg, recoilYDeg: s.recoilYDeg, devXDeg: s.devXDeg, devYDeg: s.devYDeg })
      }
    }
    sim.pressFire(1000)
    collect()
    sim.advanceTo(1400)
    collect()
    sim.releaseFire(1400)
    sim.advanceTo(2500) // reset gap
    sim.pressFire(2500)
    collect()
    sim.advanceTo(2900)
    collect()
    sim.releaseFire(2900)
    return out
  }

  it('the same seed and call sequence produce bit-identical shots', () => {
    const a = replay(0x1234)
    const b = replay(0x1234)
    expect(a.length).toBe(b.length)
    expect(a).toEqual(b)
  })

  it('different seeds diverge in the random components only', () => {
    const a = replay(1)
    const b = replay(2)
    expect(a.length).toBe(b.length)
    for (let i = 0; i < a.length; i++) {
      expect(a[i]!.tMs).toBe(b[i]!.tMs)
      expect(a[i]!.spreadDeg).toBe(b[i]!.spreadDeg)
      expect(a[i]!.recoilYDeg).toBe(b[i]!.recoilYDeg)
      const differs = a[i]!.recoilXDeg !== b[i]!.recoilXDeg || a[i]!.devXDeg !== b[i]!.devXDeg || a[i]!.devYDeg !== b[i]!.devYDeg
      expect(differs).toBe(true)
    }
  })

  it('the spread disc radius is spread·√u (uniform in the disc, never outside the cone)', () => {
    const sim = newVandal()
    sim.advanceTo(1000)
    sim.pressFire(1000)
    sim.advanceTo(1000 + 8 * VANDAL_INTERVAL + 0.001)
    for (let i = 0; i < 9; i++) {
      const s = sim.shotAt(i)
      expect(Math.hypot(s.devXDeg, s.devYDeg)).toBeLessThanOrEqual(s.spreadDeg + 1e-12)
    }
    // Direct probe of the fixed consumption order: the FIRST rng draw feeds
    // the recoil drift, with ramp 1/6. Recompute mulberry32(0x5eed) draw 1
    // independently and check drift = (2·u1 − 1)·1.0·(1/6).
    const probe = newVandal(0x5eed)
    probe.advanceTo(1000)
    probe.pressFire(1000)
    const first = probe.shotAt(0)
    let state = 0x5eed
    const draw = (): number => {
      state = (state + 0x6d2b79f5) | 0
      let t = state
      t = Math.imul(t ^ (t >>> 15), t | 1)
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
    const u1 = draw()
    expect(first.recoilXDeg).toBeCloseTo((2 * u1 - 1) * (1 / 6), 12)
  })
})

describe('guards and misc', () => {
  it('non-monotonic time throws on every public entry point', () => {
    const sim = new WeaponSim(VANDAL)
    sim.advanceTo(1000)
    expect(() => sim.advanceTo(999)).toThrowError(/non-monotonic/)
    expect(() => sim.pressFire(500)).toThrowError(/non-monotonic/)
    expect(() => sim.releaseFire(0)).toThrowError(/non-monotonic/)
    expect(() => sim.reload(10)).toThrowError(/non-monotonic/)
    expect(() => sim.equip(20)).toThrowError(/non-monotonic/)
    expect(() => sim.setZoomed(30, true)).toThrowError(/non-monotonic/)
    expect(() => sim.toggleZoomLevel(40)).toThrowError(/non-monotonic/)
    expect(() => sim.setMoveState(50, 'standing', false)).toThrowError(/non-monotonic/)
  })

  it('just before the transition instant the state is still pending; at it, complete', () => {
    const sim = newVandal()
    sim.advanceTo(1000)
    sim.pressFire(1000)
    sim.releaseFire(1000)
    sim.reload(1000)
    sim.advanceTo(3499.999)
    expect(sim.state).toBe('reloading')
    sim.advanceTo(3500)
    expect(sim.state).toBe('ready')
    expect(sim.ammo).toBe(25)
  })

  it('the shot ring indexes the last call correctly', () => {
    const sim = newVandal()
    sim.advanceTo(1000)
    sim.pressFire(1000)
    sim.advanceTo(1000 + 24 * VANDAL_INTERVAL + 0.001) // all 25 rounds
    expect(sim.ammo).toBe(0)
    expect(sim.shotsInLastCall).toBe(24)
    expect(sim.shotAt(0).ammoBefore).toBe(24)
    expect(sim.shotAt(23).ammoBefore).toBe(1)
  })
})
