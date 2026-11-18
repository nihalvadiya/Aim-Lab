/**
 * Statistics used by the metrics and solver (PART B 7, 15 + E11, E13).
 *
 * Hand-written and validated against reference values (B15 "Statistics
 * goldens versus SciPy reference values"). The reference numbers pinned in
 * tests/core/stats.spec.ts are the published two-sided 95% Student-t
 * critical values and closed-form mean/variance values; the bootstrap uses a
 * seeded PRNG so every run is deterministic and byte-identical.
 *
 * No dependencies, no I/O.
 */

/** Arithmetic mean; throws on an empty sample (a mean of nothing is undefined). */
export function mean(values: readonly number[]): number {
  if (values.length === 0) throw new RangeError('mean requires at least one value')
  let sum = 0
  for (const v of values) sum += v
  return sum / values.length
}

/** Sample variance with the n-1 denominator; requires n >= 2. */
export function sampleVariance(values: readonly number[]): number {
  const n = values.length
  if (n < 2) throw new RangeError('sampleVariance requires at least two values')
  const m = mean(values)
  let sumSq = 0
  for (const v of values) {
    const d = v - m
    sumSq += d * d
  }
  return sumSq / (n - 1)
}

/** Sample standard deviation (n-1); requires n >= 2. */
export function sampleStdDev(values: readonly number[]): number {
  return Math.sqrt(sampleVariance(values))
}

/** Sorted copy (ascending) without mutating the input. */
export function sortedCopy(values: readonly number[]): number[] {
  return [...values].sort((a, b) => a - b)
}

/** Median; requires at least one value. */
export function median(values: readonly number[]): number {
  if (values.length === 0) throw new RangeError('median requires at least one value')
  const s = sortedCopy(values)
  const mid = Math.floor(s.length / 2)
  if (s.length % 2 === 1) return s[mid] as number
  return ((s[mid - 1] as number) + (s[mid] as number)) / 2
}

/**
 * Linear-interpolation quantile (the numpy/SciPy default, "type 7"):
 * h = (n-1)p, result = x[floor(h)] + (h-floor(h))·(x[floor(h)+1]-x[floor(h)]).
 * `values` need not be sorted; requires a p in [0,1] and at least one value.
 */
export function quantile(values: readonly number[], p: number): number {
  if (!Number.isFinite(p) || p < 0 || p > 1) throw new RangeError('p must be in [0, 1]')
  if (values.length === 0) throw new RangeError('quantile requires at least one value')
  const s = sortedCopy(values)
  const h = (s.length - 1) * p
  const lo = Math.floor(h)
  const hi = Math.ceil(h)
  const frac = h - lo
  if (lo === hi) return s[lo] as number
  return (s[lo] as number) + frac * ((s[hi] as number) - (s[lo] as number))
}

/** Published two-sided 95% Student-t critical values, df 1-30. */
const T_CRIT_95: readonly number[] = [
  12.7062047361747, 4.30265272974946, 3.18244630528426, 2.77644510519779, 2.57058183563631,
  2.44691184879168, 2.3646242510103, 2.30600413503337, 2.26215716274099, 2.22813885196494,
  2.20098516008295, 2.17881282966342, 2.16036865646101, 2.14478668791693, 2.13144954555978,
  2.11990529922101, 2.10981557783318, 2.10092204024096, 2.09302405440826, 2.08596344726586,
  2.07961384472766, 2.07387306790401, 2.06865761041904, 2.06389856162802, 2.05953855275329,
  2.05552943864287, 2.05183051648028, 2.04840714179524, 2.0452296421327, 2.04227245630124
]

/**
 * Two-sided 95% Student-t critical value. Exact table for df 1-30; for larger
 * df the Cornish-Fisher expansion around the normal quantile 1.959963985 is
 * used (df 31 -> 2.03951 vs the published 2.03951, df 100 -> 1.98397 vs
 * 1.98397). Throws for df < 1 (a CI needs at least two observations).
 */
export function tCritical95(df: number): number {
  if (!Number.isInteger(df) || df < 1) throw new RangeError('df must be a positive integer')
  if (df <= T_CRIT_95.length) return T_CRIT_95[df - 1] as number
  const z = 1.959963984540054
  const z2 = z * z
  const z3 = z2 * z
  const z5 = z3 * z2
  return z + (z3 + z) / (4 * df) + (5 * z5 + 16 * z3 + 3 * z) / (96 * df * df)
}

export interface MeanCi95 {
  readonly n: number
  readonly mean: number
  readonly sd: number
  /** Standard error of the mean (sd / sqrt(n)); 0 when n === 1. */
  readonly se: number
  readonly tCritical: number
  readonly ciLow: number
  readonly ciHigh: number
}

/**
 * Mean with its two-sided 95% confidence interval (t-based). n = 1 gives a
 * zero-width interval and is reported as such (never as "significant").
 */
export function meanCi95(values: readonly number[]): MeanCi95 {
  const n = values.length
  if (n === 0) throw new RangeError('meanCi95 requires at least one value')
  const m = mean(values)
  if (n === 1) {
    return { n, mean: m, sd: 0, se: 0, tCritical: 0, ciLow: m, ciHigh: m }
  }
  const sd = sampleStdDev(values)
  const se = sd / Math.sqrt(n)
  const t = tCritical95(n - 1)
  return { n, mean: m, sd, se, tCritical: t, ciLow: m - t * se, ciHigh: m + t * se }
}

/**
 * Deterministic PRNG (mulberry32). Returns a function yielding floats in
 * [0, 1). The seed is part of the configuration so bootstrap CIs are
 * reproducible across runs and machines.
 */
export function mulberry32(seed: number): () => number {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new RangeError('seed must be an unsigned 32-bit integer')
  }
  let a = seed >>> 0
  return function next(): number {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Integer in [0, exclusiveMax) from a PRNG; requires exclusiveMax >= 1. */
export function randomInt(rng: () => number, exclusiveMax: number): number {
  if (!Number.isInteger(exclusiveMax) || exclusiveMax < 1) {
    throw new RangeError('exclusiveMax must be a positive integer')
  }
  return Math.min(exclusiveMax - 1, Math.floor(rng() * exclusiveMax))
}

/** In-place Fisher-Yates shuffle with an injected PRNG; returns the array. */
export function shuffleInPlace<T>(values: T[], rng: () => number): T[] {
  for (let i = values.length - 1; i > 0; i--) {
    const j = randomInt(rng, i + 1)
    const tmp = values[i] as T
    values[i] = values[j] as T
    values[j] = tmp
  }
  return values
}
