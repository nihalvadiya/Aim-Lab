import { describe, expect, it } from 'vitest'
import { summarizeConsistency, type WeaponAccuracy } from '../../core/sensConsistency'

function acc(weapon: string, err: number | null, hitRatePct = 80, trials = 20): WeaponAccuracy {
  return { weapon, meanAbsBallisticErrorRadii: err, hitRatePct, trials }
}

describe('summarizeConsistency', () => {
  it('is consistent when every weapon is close to the median', () => {
    const report = summarizeConsistency([acc('Phantom', 0.3), acc('Vandal', 0.32), acc('Spectre', 0.28), acc('Ghost', 0.31)])
    expect(report.medianAbsBallisticErrorRadii).toBeCloseTo(0.305, 10)
    expect(report.consistent).toBe(true)
    for (const row of report.rows) expect(row.diverges).toBe(false)
  })

  it('flags a weapon whose error diverges well beyond the threshold', () => {
    const report = summarizeConsistency([acc('Phantom', 0.3), acc('Vandal', 0.3), acc('Spectre', 0.9), acc('Ghost', 0.3)])
    expect(report.consistent).toBe(false)
    const spectre = report.rows.find((r) => r.weapon === 'Spectre')!
    expect(spectre.diverges).toBe(true)
    expect(spectre.relativeDeviation).toBeGreaterThan(0.4)
    const phantom = report.rows.find((r) => r.weapon === 'Phantom')!
    expect(phantom.diverges).toBe(false)
  })

  it('treats a weapon with no valid trials as unresolved, not falsely consistent or falsely diverging', () => {
    const report = summarizeConsistency([acc('Phantom', 0.3), acc('Vandal', null, 0, 0), acc('Spectre', 0.3), acc('Ghost', 0.3)])
    expect(report.consistent).toBe(false)
    const vandal = report.rows.find((r) => r.weapon === 'Vandal')!
    expect(vandal.relativeDeviation).toBeNull()
    expect(vandal.diverges).toBe(false)
  })

  it('reports no median and no consistency when no weapon has valid trials', () => {
    const report = summarizeConsistency([acc('Phantom', null, 0, 0), acc('Vandal', null, 0, 0)])
    expect(report.medianAbsBallisticErrorRadii).toBeNull()
    expect(report.consistent).toBe(false)
    for (const row of report.rows) {
      expect(row.relativeDeviation).toBeNull()
      expect(row.diverges).toBe(false)
    }
  })

  it('never divides by zero when the median error is exactly zero', () => {
    const report = summarizeConsistency([acc('Phantom', 0), acc('Vandal', 0)])
    expect(report.medianAbsBallisticErrorRadii).toBe(0)
    for (const row of report.rows) expect(row.relativeDeviation).toBeNull()
  })

  it('respects a custom threshold', () => {
    // Median is Phantom's 0.3; Vandal is 20% above it, over a 10% threshold but under the 40% default.
    const report = summarizeConsistency([acc('Phantom', 0.3), acc('Spectre', 0.3), acc('Vandal', 0.36)], 0.1)
    expect(report.rows.find((r) => r.weapon === 'Vandal')!.diverges).toBe(true)
    expect(summarizeConsistency([acc('Phantom', 0.3), acc('Spectre', 0.3), acc('Vandal', 0.36)]).rows.find((r) => r.weapon === 'Vandal')!.diverges).toBe(false)
  })

  it('refuses an empty weapon list', () => {
    expect(() => summarizeConsistency([])).toThrow(/at least one weapon/)
  })
})
