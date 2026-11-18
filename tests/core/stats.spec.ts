/**
 * Statistics tests (PART B 15 "Statistics goldens versus SciPy reference
 * values"). The t critical values are the published two-sided 95% Student-t
 * quantiles; the mean/variance/quantile values are closed-form. The PRNG is
 * pinned so the bootstrap CIs used by the solver are reproducible.
 */
import { describe, expect, it } from 'vitest'
import {
  mean,
  meanCi95,
  median,
  mulberry32,
  quantile,
  randomInt,
  sampleStdDev,
  sampleVariance,
  shuffleInPlace,
  sortedCopy,
  tCritical95
} from '../../core/stats'

describe('descriptive statistics', () => {
  it('computes the mean', () => {
    expect(mean([1, 2, 3, 4])).toBe(2.5)
    expect(mean([5])).toBe(5)
    expect(() => mean([])).toThrow(/at least one/)
  })

  it('computes the n-1 sample variance and standard deviation', () => {
    expect(sampleVariance([1, 2, 3, 4])).toBeCloseTo(5 / 3, 12)
    expect(sampleStdDev([1, 2, 3, 4])).toBeCloseTo(1.2909944487358056, 12)
    expect(() => sampleVariance([1])).toThrow(/at least two/)
  })

  it('sorts without mutating the input', () => {
    const input = [3, 1, 2]
    expect(sortedCopy(input)).toEqual([1, 2, 3])
    expect(input).toEqual([3, 1, 2])
  })

  it('computes the median for odd and even counts', () => {
    expect(median([3, 1, 2])).toBe(2)
    expect(median([4, 1, 3, 2])).toBe(2.5)
    expect(() => median([])).toThrow(/at least one/)
  })

  it('computes the type-7 quantile', () => {
    expect(quantile([1, 2, 3, 4], 0)).toBe(1)
    expect(quantile([1, 2, 3, 4], 1)).toBe(4)
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5)
    expect(quantile([1, 2, 3, 4], 0.25)).toBe(1.75)
    expect(quantile([7], 0.4)).toBe(7)
    expect(() => quantile([1], -0.1)).toThrow(/\[0, 1\]/)
    expect(() => quantile([1], 1.1)).toThrow(/\[0, 1\]/)
    expect(() => quantile([], 0.5)).toThrow(/at least one/)
  })
})

describe('t critical values (published two-sided 95%)', () => {
  it('matches the published table for small df', () => {
    expect(tCritical95(1)).toBeCloseTo(12.7062047361747, 10)
    expect(tCritical95(2)).toBeCloseTo(4.30265272974946, 10)
    expect(tCritical95(3)).toBeCloseTo(3.18244630528426, 10)
    expect(tCritical95(10)).toBeCloseTo(2.22813885196494, 10)
    expect(tCritical95(29)).toBeCloseTo(2.0452296421327, 10)
    expect(tCritical95(30)).toBeCloseTo(2.04227245630124, 10)
  })

  it('approaches the published values above the table (Cornish-Fisher)', () => {
    expect(tCritical95(31)).toBeCloseTo(2.0395134464, 3)
    expect(tCritical95(100)).toBeCloseTo(1.9839715184, 4)
    expect(tCritical95(1000)).toBeCloseTo(1.962339, 4)
  })

  it('rejects non-integer or out-of-range df', () => {
    expect(() => tCritical95(0)).toThrow(/positive integer/)
    expect(() => tCritical95(2.5)).toThrow(/positive integer/)
  })
})

describe('meanCi95', () => {
  it('reports the t-based interval', () => {
    const ci = meanCi95([1, 2, 3, 4])
    expect(ci.n).toBe(4)
    expect(ci.mean).toBe(2.5)
    expect(ci.sd).toBeCloseTo(1.2909944487358056, 12)
    expect(ci.se).toBeCloseTo(0.6454972243679028, 12)
    expect(ci.tCritical).toBeCloseTo(3.18244630528426, 10)
    expect(ci.ciLow).toBeCloseTo(2.5 - 3.18244630528426 * 0.6454972243679028, 10)
    expect(ci.ciHigh).toBeCloseTo(2.5 + 3.18244630528426 * 0.6454972243679028, 10)
  })

  it('gives a zero-width interval for a single value', () => {
    const ci = meanCi95([3])
    expect(ci).toEqual({ n: 1, mean: 3, sd: 0, se: 0, tCritical: 0, ciLow: 3, ciHigh: 3 })
  })

  it('rejects an empty sample', () => {
    expect(() => meanCi95([])).toThrow(/at least one/)
  })
})

describe('seeded randomness', () => {
  it('reproduces the pinned mulberry32 sequence', () => {
    const rng = mulberry32(1509)
    expect(rng()).toBe(0.8773274144623429)
    expect(rng()).toBe(0.8785997831728309)
    expect(rng()).toBe(0.9172336724586785)
  })

  it('is deterministic per seed and stays inside [0, 1)', () => {
    const a = mulberry32(42)
    const b = mulberry32(42)
    const c = mulberry32(43)
    const valuesA: number[] = []
    for (let i = 0; i < 100; i++) valuesA.push(a())
    const valuesB: number[] = []
    for (let i = 0; i < 100; i++) valuesB.push(b())
    expect(valuesA).toEqual(valuesB)
    expect(valuesA.some((v) => v !== c())).toBe(true)
    for (const v of valuesA) {
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThan(1)
    }
  })

  it('rejects invalid seeds', () => {
    expect(() => mulberry32(-1)).toThrow(/unsigned 32-bit/)
    expect(() => mulberry32(1.5)).toThrow(/unsigned 32-bit/)
    expect(() => mulberry32(0x1_0000_0000)).toThrow(/unsigned 32-bit/)
  })

  it('maps a PRNG to bounded integers', () => {
    const rng = mulberry32(7)
    for (let i = 0; i < 200; i++) {
      const v = randomInt(rng, 3)
      expect(Number.isInteger(v)).toBe(true)
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThan(3)
    }
    expect(() => randomInt(rng, 0)).toThrow(/positive integer/)
    expect(() => randomInt(rng, 2.5)).toThrow(/positive integer/)
  })

  it('shuffles in place deterministically and preserves the multiset', () => {
    const rng = mulberry32(7)
    const values = [1, 2, 3, 4, 5]
    const result = shuffleInPlace(values, rng)
    expect(result).toBe(values)
    expect(values).toEqual([4, 2, 3, 5, 1])
    expect([...values].sort((x, y) => x - y)).toEqual([1, 2, 3, 4, 5])
  })
})
