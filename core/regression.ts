/**
 * Robust linear regression for the gait/gain fit (PART B 8.1 + E6).
 *
 * Theil-Sen: slope = median of all pairwise slopes, intercept = median of
 * (y_i - slope·x_i). Robust to the heavy-tailed error of a human flick
 * sample without any tuning constant. The 95% slope interval is a percentile
 * bootstrap over (x, y) pairs with a seeded PRNG (core/stats mulberry32), so
 * the CI is deterministic for a given sample and seed.
 *
 * No dependencies, no I/O.
 */
import { median, mulberry32, quantile, randomInt } from './stats'

export interface TheilSenFit {
  readonly slope: number
  readonly intercept: number
  /** Number of points used (all finite pairs). */
  readonly n: number
  /** Distinct x values present; a slope needs at least 2. */
  readonly distinctX: number
}

export interface RobustFit extends TheilSenFit {
  /** Percentile bootstrap 95% interval for the slope; null when n < 3. */
  readonly slopeCi95: readonly [number, number] | null
  /** Bootstrap resamples actually used (0 when the CI is null). */
  readonly resamples: number
}

function isFinitePair(x: number, y: number): boolean {
  return Number.isFinite(x) && Number.isFinite(y)
}

/**
 * Theil-Sen fit over finite (x, y) pairs. Throws when fewer than two points
 * with distinct x values remain — a slope would be invented otherwise.
 */
export function theilSen(points: ReadonlyArray<readonly [number, number]>): TheilSenFit {
  const xs: number[] = []
  const ys: number[] = []
  for (const [x, y] of points) {
    if (isFinitePair(x, y)) {
      xs.push(x)
      ys.push(y)
    }
  }
  if (xs.length < 2) throw new RangeError('theilSen requires at least two finite points')
  const slopes: number[] = []
  for (let i = 0; i < xs.length - 1; i++) {
    for (let j = i + 1; j < xs.length; j++) {
      const dx = (xs[j] as number) - (xs[i] as number)
      if (dx !== 0) slopes.push(((ys[j] as number) - (ys[i] as number)) / dx)
    }
  }
  if (slopes.length === 0) throw new RangeError('theilSen requires at least two distinct x values')
  const slope = median(slopes)
  const intercepts: number[] = xs.map((x, i) => (ys[i] as number) - slope * x)
  return {
    slope,
    intercept: median(intercepts),
    n: xs.length,
    distinctX: new Set(xs).size
  }
}

export interface BootstrapOptions {
  readonly seed: number
  readonly resamples: number
}

/**
 * Theil-Sen fit plus a percentile bootstrap 95% CI for the slope. Requires
 * at least three points (and two distinct x); otherwise slopeCi95 is null.
 * Bootstrap resampling is with replacement over the original pairs.
 */
export function robustFit(points: ReadonlyArray<readonly [number, number]>, options: BootstrapOptions): RobustFit {
  const base = theilSen(points)
  if (!Number.isInteger(options.resamples) || options.resamples < 1) {
    throw new RangeError('resamples must be a positive integer')
  }
  if (base.n < 3) {
    return { ...base, slopeCi95: null, resamples: 0 }
  }
  const rng = mulberry32(options.seed)
  const slopes: number[] = []
  const pairs = points.filter(([x, y]) => isFinitePair(x, y))
  let used = 0
  for (let r = 0; r < options.resamples; r++) {
    const sample: Array<readonly [number, number]> = []
    for (let i = 0; i < pairs.length; i++) {
      sample.push(pairs[randomInt(rng, pairs.length)] as readonly [number, number])
    }
    // A bootstrap draw can be degenerate (all draws at one x value, or fewer
    // than two points) especially for tiny samples or few distinct offsets.
    // Such a draw carries no slope information; skip it and report the number
    // of draws actually used, never a fabricated interval.
    try {
      slopes.push(theilSen(sample).slope)
      used++
    } catch {
      continue
    }
  }
  if (used === 0) return { ...base, slopeCi95: null, resamples: 0 }
  return {
    ...base,
    slopeCi95: [quantile(slopes, 0.025), quantile(slopes, 0.975)],
    resamples: used
  }
}
