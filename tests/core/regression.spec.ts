/**
 * Robust regression tests (PART B 8.1 + E6). Theil-Sen is exercised on exact
 * lines, on an outlier, and on the bootstrap path; the seeded PRNG makes the
 * CI deterministic.
 */
import { describe, expect, it } from 'vitest'
import { robustFit, theilSen } from '../../core/regression'

describe('theilSen', () => {
  it('recovers an exact line', () => {
    const fit = theilSen([
      [0, 1],
      [1, 3],
      [2, 5],
      [3, 7]
    ])
    expect(fit.slope).toBe(2)
    expect(fit.intercept).toBe(1)
    expect(fit.n).toBe(4)
    expect(fit.distinctX).toBe(4)
  })

  it('ignores a single outlier (median of pairwise slopes)', () => {
    const fit = theilSen([
      [0, 1],
      [1, 3],
      [2, 5],
      [3, 7],
      [100, 9999]
    ])
    expect(fit.slope).toBe(2)
    expect(fit.intercept).toBe(1)
  })

  it('drops non-finite pairs', () => {
    const fit = theilSen([
      [0, 1],
      [1, Number.NaN],
      [2, 5]
    ])
    expect(fit.n).toBe(2)
    expect(fit.slope).toBe(2)
  })

  it('rejects fewer than two points', () => {
    expect(() => theilSen([[1, 1]])).toThrow(/at least two finite/)
    expect(() => theilSen([])).toThrow(/at least two finite/)
  })

  it('rejects a sample with a single x value', () => {
    expect(() =>
      theilSen([
        [3, 1],
        [3, 2],
        [3, 5]
      ])
    ).toThrow(/distinct x/)
  })
})

describe('robustFit', () => {
  it('returns no interval below three points', () => {
    const fit = robustFit([
      [0, 0],
      [1, 1]
    ], { seed: 1, resamples: 10 })
    expect(fit.slopeCi95).toBeNull()
    expect(fit.resamples).toBe(0)
  })

  it('pins a zero-noise interval to the exact slope', () => {
    const fit = robustFit([
      [1, 2],
      [2, 4],
      [3, 6],
      [4, 8]
    ], { seed: 1509, resamples: 200 })
    expect(fit.slope).toBe(2)
    expect(fit.slopeCi95).toEqual([2, 2])
    // Degenerate all-same-x draws are skipped, so at most 200 are used.
    expect(fit.resamples).toBeGreaterThan(0)
    expect(fit.resamples).toBeLessThanOrEqual(200)
  })

  it('is deterministic for a seed and reports every draw used', () => {
    const points = [
      [1, 2.1],
      [2, 3.9],
      [3, 6.2],
      [4, 8.1],
      [5, 10.4],
      [6, 11.8]
    ] as const
    const a = robustFit(points, { seed: 99, resamples: 300 })
    const b = robustFit(points, { seed: 99, resamples: 300 })
    expect(a.slopeCi95).toEqual(b.slopeCi95)
    expect(a.resamples).toBeGreaterThan(0)
    expect(a.resamples).toBeLessThanOrEqual(300)
    expect(a.slopeCi95).not.toBeNull()
    const [lo, hi] = a.slopeCi95 as readonly [number, number]
    expect(lo).toBeLessThan(hi)
    expect(a.slope).toBeGreaterThanOrEqual(lo)
    expect(a.slope).toBeLessThanOrEqual(hi)
  })

  it('skips degenerate bootstrap draws instead of fabricating an interval', () => {
    // Two points share x = 1, so some resamples collapse to a single x value.
    const fit = robustFit([
      [1, 0],
      [1, 1],
      [2, 2]
    ], { seed: 0, resamples: 1 })
    expect(fit.slopeCi95).toBeNull()
    expect(fit.resamples).toBe(0)
  })

  it('keeps non-degenerate draws when some draws collapse', () => {
    const fit = robustFit([
      [1, 0],
      [1, 1],
      [2, 2]
    ], { seed: 0, resamples: 400 })
    expect(fit.resamples).toBeGreaterThan(0)
    expect(fit.resamples).toBeLessThan(400)
    expect(fit.slopeCi95).not.toBeNull()
  })

  it('rejects invalid resample counts', () => {
    expect(() => robustFit([[0, 0], [1, 1]], { seed: 1, resamples: 0 })).toThrow(/positive integer/)
    expect(() => robustFit([[0, 0], [1, 1]], { seed: 1, resamples: 2.5 })).toThrow(/positive integer/)
  })
})
