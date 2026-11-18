import { describe, expect, it } from 'vitest'
import {
  computeSprayMetrics,
  eligibleSprayWeapons,
  meanSprayMetrics,
  sprayWeaponStatuses,
  type SprayCapableWeapon,
  type SprayMetrics,
  type SprayShot
} from '../../core/spray'

const WEAPONS: SprayCapableWeapon[] = [
  { name: 'Verified', recoil: { sprayScoringEnabled: true, reason: '' } },
  { name: 'Approximate', recoil: { sprayScoringEnabled: false, reason: 'recoil/spray pattern not published' } },
  { name: 'Silent', recoil: { sprayScoringEnabled: false, reason: '' } }
]

function shot(index: number, overrides: Partial<SprayShot> = {}): SprayShot {
  return {
    index,
    tMs: index * 100,
    aimYawDeg: 0,
    aimPitchDeg: 0,
    impactYawDeg: 0,
    impactPitchDeg: 0,
    hit: true,
    headshot: false,
    ...overrides
  }
}

function metricsOf(overrides: Partial<SprayMetrics> = {}): SprayMetrics {
  return {
    shots: 10,
    hits: 8,
    headshots: 2,
    hitRatePct: 80,
    headshotRatePct: 20,
    firstShotHit: true,
    meanAbsErrorDeg: 0.2,
    meanAbsVerticalErrorDeg: 0.1,
    verticalDriftDeg: 1,
    horizontalDriftDeg: 0.5,
    controlPct: 90,
    ...overrides
  }
}

describe('spray eligibility', () => {
  it('reports only weapons whose scoring flag is enabled, with the data reason', () => {
    expect(sprayWeaponStatuses(WEAPONS)).toEqual([
      { name: 'Verified', eligible: true, reason: 'verified recoil pattern present' },
      { name: 'Approximate', eligible: false, reason: 'recoil/spray pattern not published' },
      { name: 'Silent', eligible: false, reason: 'recoil pattern is not verified' }
    ])
    expect(eligibleSprayWeapons(WEAPONS)).toEqual(['Verified'])
  })
})

describe('computeSprayMetrics', () => {
  it('measures hit/headshot rates, error and drift', () => {
    const metrics = computeSprayMetrics(
      [
        shot(1, { impactPitchDeg: 0.1, hit: true, headshot: true }),
        shot(2, { impactYawDeg: 0.3, impactPitchDeg: 0.2, hit: true }),
        shot(3, { impactYawDeg: -0.2, impactPitchDeg: 0.4, hit: false })
      ],
      0.5
    )
    expect(metrics.shots).toBe(3)
    expect(metrics.hits).toBe(2)
    expect(metrics.headshots).toBe(1)
    expect(metrics.hitRatePct).toBeCloseTo(200 / 3, 12)
    expect(metrics.headshotRatePct).toBeCloseTo(100 / 3, 12)
    expect(metrics.firstShotHit).toBe(true)
    expect(metrics.meanAbsErrorDeg).toBeCloseTo((0.1 + Math.hypot(0.3, 0.2) + Math.hypot(0.2, 0.4)) / 3, 12)
    expect(metrics.meanAbsVerticalErrorDeg).toBeCloseTo(0.7 / 3, 12)
    expect(metrics.verticalDriftDeg).toBeCloseTo(0.3, 12)
    expect(metrics.horizontalDriftDeg).toBeCloseTo(-0.2, 12)
    expect(metrics.controlPct).toBeGreaterThan(0)
    expect(metrics.controlPct).toBeLessThan(100)
  })

  it('clamps control between 0 and 100', () => {
    expect(computeSprayMetrics([shot(1)], 1).controlPct).toBe(100)
    expect(computeSprayMetrics([shot(1, { impactPitchDeg: 100 })], 0.1).controlPct).toBe(0)
  })

  it('does not claim a first-shot hit when the first shot misses', () => {
    const metrics = computeSprayMetrics([shot(1, { hit: false }), shot(2)], 1)
    expect(metrics.firstShotHit).toBe(false)
    expect(metrics.hitRatePct).toBe(50)
  })

  it('validates structural input', () => {
    expect(() => computeSprayMetrics([], 1)).toThrow(/at least one/)
    expect(() => computeSprayMetrics([shot(1)], 0)).toThrow(/targetRadiusDeg/)
    expect(() => computeSprayMetrics([shot(1)], Number.NaN)).toThrow(/targetRadiusDeg/)
    expect(() => computeSprayMetrics([shot(0)], 1)).toThrow(/index/)
    expect(() => computeSprayMetrics([shot(1.5)], 1)).toThrow(/index/)
    expect(() => computeSprayMetrics([shot(1), shot(1)], 1)).toThrow(/distinct/)
    expect(() => computeSprayMetrics([shot(1, { tMs: Number.NaN })], 1)).toThrow(/tMs/)
    expect(() => computeSprayMetrics([shot(1, { aspect: 1 } as Partial<SprayShot>)], 1)).not.toThrow()
    expect(() => computeSprayMetrics([shot(1, { aimYawDeg: Number.NaN })], 1)).toThrow(/aimYawDeg/)
    expect(() => computeSprayMetrics([shot(1, { aimPitchDeg: Number.NaN })], 1)).toThrow(/aimPitchDeg/)
    expect(() => computeSprayMetrics([shot(1, { impactYawDeg: Number.NaN })], 1)).toThrow(/impactYawDeg/)
    expect(() => computeSprayMetrics([shot(1, { impactPitchDeg: Number.NaN })], 1)).toThrow(/impactPitchDeg/)
    expect(() => computeSprayMetrics([shot(2, { tMs: 100 }), shot(1, { tMs: 0 })], 1)).toThrow(/non-decreasing/)
  })
})

describe('meanSprayMetrics', () => {
  it('averages every field and requires a first-shot hit on every trial', () => {
    expect(meanSprayMetrics([])).toBeNull()
    const mean = meanSprayMetrics([metricsOf(), metricsOf({ firstShotHit: false, hitRatePct: 60, controlPct: 70 })])
    expect(mean?.shots).toBe(10)
    expect(mean?.hits).toBe(8)
    expect(mean?.hitRatePct).toBe(70)
    expect(mean?.controlPct).toBe(80)
    expect(mean?.firstShotHit).toBe(false)
  })
})
