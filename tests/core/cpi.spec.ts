/**
 * CPI-audit math tests (PART B 3.2) — goldens, the strict >2% decision rule,
 * spread statistics, error guards, and raw-count accumulation.
 */
import { describe, expect, it } from 'vitest'
import { countsFromDeltas, effectiveCpi, summarizeCpiAudit, trialCpi, type CpiTrial } from '../../core/cpi'

describe('trialCpi', () => {
  it('converts counts over measured cm (1 inch = 2.54 cm)', () => {
    // 500 counts over 2.54 cm → exactly 500 CPI.
    expect(trialCpi({ counts: 500, cm: 2.54 })).toEqual({ cpi: 500, inches: 1 })
  })

  it('rejects non-finite or negative counts', () => {
    expect(() => trialCpi({ counts: Number.NaN, cm: 5 })).toThrow(RangeError)
    expect(() => trialCpi({ counts: -1, cm: 5 })).toThrow(RangeError)
  })

  it('rejects non-positive distances', () => {
    expect(() => trialCpi({ counts: 100, cm: 0 })).toThrow(RangeError)
    expect(() => trialCpi({ counts: 100, cm: Number.NaN })).toThrow(RangeError)
  })
})

describe('summarizeCpiAudit (B3.2: mean, spread, >2% rule)', () => {
  const nominal = 800

  it('three consistent trials within tolerance keep the nominal DPI', () => {
    const trials: CpiTrial[] = [
      { counts: 2032, cm: 6.4516 }, // 800.0 cpi (2.54 in)
      { counts: 2020, cm: 6.4516 }, // 795.3
      { counts: 2040, cm: 6.4516 } // 803.2
    ]
    const r = summarizeCpiAudit(trials, nominal)
    expect(r.trials).toHaveLength(3)
    expect(r.meanCpi).toBeGreaterThan(795)
    expect(r.meanCpi).toBeLessThan(804)
    expect(r.deviationPercent).toBeLessThan(1)
    expect(r.useMeasuredCpi).toBe(false)
    expect(r.spreadCpi).toBeCloseTo(803.2 - 795.3, 1)
    expect(r.stdDevCpi).toBeGreaterThan(0)
  })

  it('deviation of exactly 2.000% does NOT trigger the measured-CPI rule (strict >)', () => {
    // mean = 816 → deviation exactly 2% of 800.
    const trials: CpiTrial[] = [
      { counts: 816, cm: 2.54 },
      { counts: 816, cm: 2.54 }
    ]
    const r = summarizeCpiAudit(trials, nominal)
    expect(r.deviationPercent).toBeCloseTo(2, 10)
    expect(r.useMeasuredCpi).toBe(false)
  })

  it('deviation just above 2% triggers the measured-CPI rule', () => {
    const trials: CpiTrial[] = [{ counts: 817, cm: 2.54 }]
    const r = summarizeCpiAudit(trials, nominal)
    expect(r.deviationPercent).toBeGreaterThan(2)
    expect(r.useMeasuredCpi).toBe(true)
    expect(effectiveCpi(r, nominal)).toBe(r.meanCpi)
  })

  it('when within tolerance, calculations keep the nominal value', () => {
    const trials: CpiTrial[] = [{ counts: 800, cm: 2.54 }]
    expect(effectiveCpi(summarizeCpiAudit(trials, nominal), nominal)).toBe(800)
  })

  it('a single trial has zero standard deviation', () => {
    const r = summarizeCpiAudit([{ counts: 800, cm: 2.54 }], nominal)
    expect(r.stdDevCpi).toBe(0)
    expect(r.spreadCpi).toBe(0)
  })

  it('a custom tolerance is honoured', () => {
    const r = summarizeCpiAudit([{ counts: 816, cm: 2.54 }], nominal, 1)
    expect(r.deviationPercent).toBeCloseTo(2, 10)
    expect(r.useMeasuredCpi).toBe(true)
  })

  it('rejects empty trials and invalid inputs', () => {
    expect(() => summarizeCpiAudit([], nominal)).toThrow(RangeError)
    expect(() => summarizeCpiAudit([{ counts: 100, cm: 1 }], 0)).toThrow(RangeError)
    expect(() => summarizeCpiAudit([{ counts: 100, cm: 1 }], nominal, -1)).toThrow(RangeError)
    expect(() => summarizeCpiAudit([{ counts: 100, cm: 1 }], Number.NaN)).toThrow(RangeError)
  })
})

describe('countsFromDeltas (raw-count accumulation for the audit capture)', () => {
  it('sums per-event Euclidean path length', () => {
    expect(countsFromDeltas([3, 4], [4, -3], 2)).toBeCloseTo(5 + 5, 12)
  })

  it('zero deltas contribute nothing; partial counts respected', () => {
    expect(countsFromDeltas([0, 0], [0, 0], 2)).toBe(0)
    expect(countsFromDeltas([3, 999], [4, 999], 1)).toBeCloseTo(5, 12)
  })

  it('rejects out-of-bounds counts', () => {
    expect(() => countsFromDeltas([1], [1], -1)).toThrow(RangeError)
    expect(() => countsFromDeltas([1], [1], 2)).toThrow(RangeError)
    expect(() => countsFromDeltas([1, 2], [1], 2)).toThrow(RangeError)
  })
})
