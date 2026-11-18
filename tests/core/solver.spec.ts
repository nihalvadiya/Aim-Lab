/**
 * Solver tests (PART B 8, PART C E2, E6, E16).
 *
 * The gain is defined as the relative cm/360 error: `gain = optimal/current - 1`
 * measured as the signed ballistic error divided by the intended angle. With
 * that definition one undamped update recovers a known optimal sensitivity
 * exactly, which is the property the E16 "solver recovery ±2%" item demands;
 * the first update is damped by 0.5 (B8.2) and reaches the target on the
 * second pass. Synthetic trials lie on exact lines, so the Theil-Sen fit and
 * its bootstrap interval are deterministic.
 */
import { describe, expect, it } from 'vitest'
import {
  bracketSensitivities,
  bracketingSearch,
  checkConvergence,
  compositeMetrics,
  fitGains,
  isUsableSolverTrial,
  keepScopedFeelMultiplier,
  poolForWeapon,
  updateBaseSensitivity,
  updateScopedMultiplier,
  type AsymmetryVerdict,
  type DirectionGain,
  type GainFit,
  type GainFitDirection,
  type SolverTrial
} from '../../core/solver'
import { sensFromCm, SENS_MAX, SENS_MIN } from '../../core/sensitivity'
import { STAGES_CONFIG } from '../../core/stages'

const CFG = STAGES_CONFIG.solver
const MAGNITUDES = [10, 20, 35, 55, 80, 110] as const

function trial(overrides: Partial<SolverTrial> = {}): SolverTrial {
  return {
    direction: 'right',
    intendedAngleDeg: 10,
    ballisticErrorDeg: 0,
    targetRadiusDeg: 1,
    endpointErrorDegY: 0,
    exclusion: null,
    headshot: false,
    submovementCount: 0,
    timeToClickMs: 300,
    ...overrides
  }
}

/** Trials lying exactly on `error = offset + gain * intended`. */
function synth(direction: 'left' | 'right', gain: number, count = 30, offset = 0): SolverTrial[] {
  return Array.from({ length: count }, (_, i) => {
    const intended = MAGNITUDES[i % MAGNITUDES.length] as number
    return trial({ direction, intendedAngleDeg: intended, ballisticErrorDeg: offset + gain * intended })
  })
}

function dirGain(direction: GainFitDirection, slope: number | null, n: number): DirectionGain {
  const ci = slope === null ? null : ([slope, slope] as const)
  const reliable = slope !== null && slope !== 0 && n >= CFG.minValidPerDirection
  return {
    direction,
    n,
    slope,
    intercept: slope === null ? null : 0,
    slopeCi95: ci,
    distinctX: slope === null ? 0 : 6,
    reliable,
    overflick: reliable && slope > 0,
    underflick: reliable && slope < 0
  }
}

/** A hand-built fit so every refusal branch is tested in isolation. */
function gainFitOf(pooled: number | null, asymmetry: AsymmetryVerdict = 'symmetric', n = 60): GainFit {
  return {
    left: dirGain('left', pooled, n / 2),
    right: dirGain('right', pooled, n / 2),
    pooled: dirGain('pooled', pooled, n),
    asymmetry
  }
}

describe('isUsableSolverTrial', () => {
  it('accepts a complete trial and rejects broken composite fields', () => {
    expect(isUsableSolverTrial(trial())).toBe(true)
    expect(isUsableSolverTrial(trial({ exclusion: 'mis-click' }))).toBe(false)
    expect(isUsableSolverTrial(trial({ intendedAngleDeg: 0 }))).toBe(false)
    expect(isUsableSolverTrial(trial({ submovementCount: Number.NaN }))).toBe(false)
    expect(isUsableSolverTrial(trial({ submovementCount: -1 }))).toBe(false)
    expect(isUsableSolverTrial(trial({ timeToClickMs: Number.NaN }))).toBe(false)
    expect(isUsableSolverTrial(trial({ timeToClickMs: -1 }))).toBe(false)
  })
})

describe('fitGains (B8.1, E6)', () => {
  it('recovers an exact gain and offset per direction and pooled', () => {
    const fit = fitGains([...synth('left', 0.05, 30, 0.1), ...synth('right', 0.05, 30, 0.1)], CFG)
    for (const side of [fit.left, fit.right, fit.pooled]) {
      expect(side.slope).toBeCloseTo(0.05, 12)
      expect(side.intercept).toBeCloseTo(0.1, 12)
      expect(side.distinctX).toBe(6)
      expect(side.reliable).toBe(true)
      expect(side.overflick).toBe(true)
      expect(side.underflick).toBe(false)
    }
    expect(fit.left.n).toBe(30)
    expect(fit.right.n).toBe(30)
    expect(fit.pooled.n).toBe(60)
    expect(fit.asymmetry).toBe('symmetric')
  })

  it('turns a negative gain into an underflick', () => {
    const fit = fitGains(synth('left', -0.08), CFG)
    expect(fit.pooled.slope).toBeCloseTo(-0.08, 12)
    expect(fit.pooled.overflick).toBe(false)
    expect(fit.pooled.underflick).toBe(true)
  })

  it('ignores excluded trials entirely', () => {
    const dirty: SolverTrial[] = Array.from({ length: 100 }, () =>
      trial({ intendedAngleDeg: 110, ballisticErrorDeg: 50, exclusion: 'sensor-saturation' })
    )
    const fit = fitGains([...synth('right', 0.05), ...dirty], CFG)
    expect(fit.pooled.n).toBe(30)
    expect(fit.pooled.slope).toBeCloseTo(0.05, 12)
  })

  it('ignores trials with broken solver-only fields', () => {
    const broken = trial({ intendedAngleDeg: 55, ballisticErrorDeg: 99, submovementCount: -1 })
    const fit = fitGains([...synth('right', 0.05), broken], CFG)
    expect(fit.pooled.n).toBe(30)
    expect(fit.pooled.slope).toBeCloseTo(0.05, 12)
  })

  it('declares a significant asymmetry when the intervals are disjoint', () => {
    const fit = fitGains([...synth('left', 0.02), ...synth('right', 0.1)], CFG)
    expect(fit.left.slopeCi95).toEqual([0.02, 0.02])
    expect(fit.right.slopeCi95).toEqual([0.1, 0.1])
    expect(fit.asymmetry).toBe('significant')
  })

  it('makes no asymmetry or gain claim at exactly zero gain', () => {
    const fit = fitGains(synth('right', 0), CFG)
    expect(fit.pooled.slope).toBeCloseTo(0, 12)
    expect(fit.pooled.reliable).toBe(false)
    expect(fit.pooled.overflick).toBe(false)
    expect(fit.pooled.underflick).toBe(false)
    expect(fit.asymmetry).toBe('insufficient-data')
  })

  it('withholds reliability below the E11 n gate', () => {
    const fit = fitGains([...synth('left', 0.05, 10), ...synth('right', 0.05, 10)], CFG)
    expect(fit.pooled.n).toBe(20)
    expect(fit.pooled.slopeCi95).toEqual([0.05, 0.05])
    expect(fit.pooled.reliable).toBe(false)
    expect(fit.asymmetry).toBe('insufficient-data')
  })

  it('returns empty fits for a missing direction', () => {
    const fit = fitGains(synth('right', 0.05), CFG)
    expect(fit.left.n).toBe(0)
    expect(fit.left.slope).toBeNull()
    expect(fit.left.slopeCi95).toBeNull()
    expect(fit.asymmetry).toBe('insufficient-data')
  })

  it('reports a degenerate single-offset sample without a slope', () => {
    const flat = Array.from({ length: 30 }, () => trial({ intendedAngleDeg: 10, ballisticErrorDeg: 1 }))
    const fit = fitGains(flat, CFG)
    expect(fit.pooled.n).toBe(30)
    expect(fit.pooled.distinctX).toBe(1)
    expect(fit.pooled.slope).toBeNull()
    expect(fit.pooled.slopeCi95).toBeNull()
  })
})

describe('updateBaseSensitivity (B8.2, E6, E16)', () => {
  it('damps the first update by half and applies the full gain afterwards', () => {
    const fit = fitGains(synth('right', 0.08), CFG)
    const first = updateBaseSensitivity({ currentCm360: 300, dpi: 800, gains: fit, config: CFG, updatesSoFar: 0 })
    expect(first.status).toBe('ok')
    expect(first.pool).toBe('base')
    expect(first.damping).toBe(0.5)
    expect(first.gain).toBeCloseTo(0.08, 12)
    expect(first.candidateCm360).toBeCloseTo(312, 9)
    expect(first.sens).toBeCloseTo(sensFromCm(800, 312), 12)
    expect(first.rounded?.requestedCm).toBeCloseTo(312, 9)
    expect(first.recommended).toBe(true)

    const later = updateBaseSensitivity({ currentCm360: 300, dpi: 800, gains: fit, config: CFG, updatesSoFar: 2 })
    expect(later.damping).toBe(1)
    expect(later.candidateCm360).toBeCloseTo(324, 9)
    expect(later.recommended).toBe(true)
  })

  it('recovers a known optimal cm/360 within the E16 tolerance (±2%)', () => {
    const optimal = 300
    for (const current of [276, 312, 324, 348] as const) {
      const gain = optimal / current - 1
      const fit = fitGains(synth('right', gain), CFG)
      const update = updateBaseSensitivity({ currentCm360: current, dpi: 800, gains: fit, config: CFG, updatesSoFar: 1 })
      expect(update.status).toBe('ok')
      expect(Math.abs((update.candidateCm360 as number) - optimal) / optimal).toBeLessThan(0.02)
    }
  })

  it('reaches the optimum after a damped first pass and an undamped second pass', () => {
    const gainFor = (current: number): number => 300 / current - 1
    const first = updateBaseSensitivity({
      currentCm360: 324,
      dpi: 800,
      gains: fitGains(synth('right', gainFor(324)), CFG),
      config: CFG,
      updatesSoFar: 0
    })
    expect(first.candidateCm360).toBeCloseTo(312, 9)
    const second = updateBaseSensitivity({
      currentCm360: 312,
      dpi: 800,
      gains: fitGains(synth('right', gainFor(312)), CFG),
      config: CFG,
      updatesSoFar: 1
    })
    expect(second.candidateCm360).toBeCloseTo(300, 9)
    expect(second.sens).toBeCloseTo(sensFromCm(800, 300), 12)
  })

  it('makes the sensitivity slower for an overflick and faster for an underflick', () => {
    const over = updateBaseSensitivity({
      currentCm360: 300,
      dpi: 800,
      gains: fitGains(synth('right', 0.08), CFG),
      config: CFG,
      updatesSoFar: 1
    })
    const under = updateBaseSensitivity({
      currentCm360: 300,
      dpi: 800,
      gains: fitGains(synth('right', -0.08), CFG),
      config: CFG,
      updatesSoFar: 1
    })
    expect(over.candidateCm360 as number).toBeGreaterThan(300)
    expect(under.candidateCm360 as number).toBeLessThan(300)
    expect(under.candidateCm360).toBeCloseTo(276, 9)
  })

  it('refuses to move without a significant pooled gain', () => {
    const update = updateBaseSensitivity({
      currentCm360: 300,
      dpi: 800,
      gains: gainFitOf(0),
      config: CFG,
      updatesSoFar: 1
    })
    expect(update.status).toBe('no-significant-gain')
    expect(update.candidateCm360).toBeNull()
    expect(update.sens).toBeNull()
    expect(update.rounded).toBeNull()
    expect(update.recommended).toBe(false)
    expect(update.gain).toBe(0)
  })

  it('refuses with insufficient data (no slope or too few trials)', () => {
    const noSlope = updateBaseSensitivity({
      currentCm360: 300,
      dpi: 800,
      gains: gainFitOf(null),
      config: CFG,
      updatesSoFar: 1
    })
    expect(noSlope.status).toBe('insufficient-data')
    expect(noSlope.candidateCm360).toBeNull()

    const tooFew = updateBaseSensitivity({
      currentCm360: 300,
      dpi: 800,
      gains: gainFitOf(0.08, 'symmetric', 20),
      config: CFG,
      updatesSoFar: 1
    })
    expect(tooFew.status).toBe('insufficient-data')
    expect(tooFew.gain).toBeCloseTo(0.08, 12)
  })

  it('refuses to average a significant asymmetry into one change (E6)', () => {
    const update = updateBaseSensitivity({
      currentCm360: 300,
      dpi: 800,
      gains: gainFitOf(0.08, 'significant'),
      config: CFG,
      updatesSoFar: 1
    })
    expect(update.status).toBe('asymmetric')
    expect(update.candidateCm360).toBeNull()
    expect(update.recommended).toBe(false)
  })

  it('reports an out-of-range candidate instead of silently clamping', () => {
    const tooFast = updateBaseSensitivity({
      currentCm360: 51.026785714285715,
      dpi: 800,
      gains: gainFitOf(-0.99),
      config: CFG,
      updatesSoFar: 1
    })
    expect(tooFast.status).toBe('out-of-range')
    expect(tooFast.candidateCm360).toBeCloseTo(0.5102678571428572, 12)
    expect(tooFast.sens as number).toBeGreaterThan(SENS_MAX)
    expect(tooFast.recommended).toBe(false)
    expect(tooFast.rounded).toBeNull()

    const nonPositive = updateBaseSensitivity({
      currentCm360: 300,
      dpi: 800,
      gains: gainFitOf(-1.5),
      config: CFG,
      updatesSoFar: 1
    })
    expect(nonPositive.status).toBe('out-of-range')
    expect(nonPositive.candidateCm360).toBeNull()
    expect(nonPositive.sens).toBeNull()
  })

  it('also refuses a candidate below the sensitivity floor', () => {
    // A huge positive gain pushes cm/360 up until the in-game sens underflows.
    const update = updateBaseSensitivity({
      currentCm360: 300,
      dpi: 800,
      gains: gainFitOf(200),
      config: CFG,
      updatesSoFar: 1
    })
    expect(update.status).toBe('out-of-range')
    expect(update.sens as number).toBeLessThan(SENS_MIN)
    expect(update.recommended).toBe(false)
  })

  it('validates its numeric inputs', () => {
    const gains = gainFitOf(0.05)
    expect(() => updateBaseSensitivity({ currentCm360: 0, dpi: 800, gains, config: CFG, updatesSoFar: 1 })).toThrow(
      /currentCm360/
    )
    expect(() =>
      updateBaseSensitivity({ currentCm360: 300, dpi: Number.NaN, gains, config: CFG, updatesSoFar: 1 })
    ).toThrow(/dpi/)
    expect(() => updateBaseSensitivity({ currentCm360: 300, dpi: 800, gains, config: CFG, updatesSoFar: -1 })).toThrow(
      /non-negative integer/
    )
    expect(() => updateBaseSensitivity({ currentCm360: 300, dpi: 800, gains, config: CFG, updatesSoFar: 1.5 })).toThrow(
      /non-negative integer/
    )
  })
})

describe('updateScopedMultiplier (B8.4, E2)', () => {
  it('lowers the multiplier for an overflick and applies first-update damping', () => {
    const gains = fitGains(synth('right', 0.08), CFG)
    const first = updateScopedMultiplier({ oldMultiplier: 1, gains, config: CFG, updatesSoFar: 0 })
    expect(first.status).toBe('ok')
    expect(first.damping).toBe(0.5)
    expect(first.candidateMultiplier).toBeCloseTo(1 / 1.04, 12)
    expect(first.recommended).toBe(true)

    const later = updateScopedMultiplier({ oldMultiplier: 1, gains, config: CFG, updatesSoFar: 1 })
    expect(later.candidateMultiplier).toBeCloseTo(1 / 1.08, 12)
  })

  it('raises the multiplier for an underflick', () => {
    const update = updateScopedMultiplier({
      oldMultiplier: 1,
      gains: fitGains(synth('right', -0.08), CFG),
      config: CFG,
      updatesSoFar: 1
    })
    expect(update.candidateMultiplier).toBeCloseTo(1 / 0.92, 12)
  })

  it('never exposes a base-sensitivity change', () => {
    const update = updateScopedMultiplier({ oldMultiplier: 1, gains: gainFitOf(0.08), config: CFG, updatesSoFar: 1 })
    expect('candidateCm360' in update).toBe(false)
    expect('sens' in update).toBe(false)
    expect(Object.keys(update).sort()).toEqual(
      ['candidateMultiplier', 'damping', 'gain', 'oldMultiplier', 'recommended', 'status'].sort()
    )
  })

  it('mirrors every refusal branch', () => {
    expect(updateScopedMultiplier({ oldMultiplier: 1, gains: gainFitOf(null), config: CFG, updatesSoFar: 1 }).status).toBe(
      'insufficient-data'
    )
    expect(
      updateScopedMultiplier({ oldMultiplier: 1, gains: gainFitOf(0.08, 'symmetric', 10), config: CFG, updatesSoFar: 1 })
        .status
    ).toBe('insufficient-data')
    expect(updateScopedMultiplier({ oldMultiplier: 1, gains: gainFitOf(0), config: CFG, updatesSoFar: 1 }).status).toBe(
      'no-significant-gain'
    )
    expect(
      updateScopedMultiplier({ oldMultiplier: 1, gains: gainFitOf(0.08, 'significant'), config: CFG, updatesSoFar: 1 }).status
    ).toBe('asymmetric')
  })

  it('refuses a multiplier that is not positive', () => {
    const negative = updateScopedMultiplier({ oldMultiplier: 1, gains: gainFitOf(-2), config: CFG, updatesSoFar: 1 })
    expect(negative.status).toBe('invalid-multiplier')
    expect(negative.candidateMultiplier).toBeNull()

    const divideByZero = updateScopedMultiplier({ oldMultiplier: 1, gains: gainFitOf(-1), config: CFG, updatesSoFar: 1 })
    expect(divideByZero.status).toBe('invalid-multiplier')
  })

  it('validates the multiplier and update count', () => {
    const gains = gainFitOf(0.05)
    expect(() => updateScopedMultiplier({ oldMultiplier: 0, gains, config: CFG, updatesSoFar: 0 })).toThrow(
      /oldMultiplier/
    )
    expect(() => updateScopedMultiplier({ oldMultiplier: Number.NaN, gains, config: CFG, updatesSoFar: 0 })).toThrow(
      /oldMultiplier/
    )
    expect(() => updateScopedMultiplier({ oldMultiplier: 1, gains, config: CFG, updatesSoFar: -2 })).toThrow(
      /non-negative integer/
    )
  })
})

describe('keepScopedFeelMultiplier (E3)', () => {
  it('preserves scoped degrees per count when the base sens changes', () => {
    expect(keepScopedFeelMultiplier(0.3, 1, 0.6)).toBeCloseTo(0.5, 12)
    expect(keepScopedFeelMultiplier(0.5, 1.2, 1)).toBeCloseTo(0.6, 12)
    expect(keepScopedFeelMultiplier(0.4, 1, 0.4)).toBeCloseTo(1, 12)
  })

  it('validates its inputs', () => {
    expect(() => keepScopedFeelMultiplier(0, 1, 1)).toThrow(/oldSens/)
    expect(() => keepScopedFeelMultiplier(1, -1, 1)).toThrow(/oldMultiplier/)
    expect(() => keepScopedFeelMultiplier(1, 1, Number.NaN)).toThrow(/newSens/)
  })
})

describe('compositeMetrics (B8.3)', () => {
  const uniform = (patch: Partial<SolverTrial>): SolverTrial[] => Array.from({ length: 4 }, () => trial(patch))

  it('computes the documented weighted score', () => {
    const metrics = compositeMetrics(uniform({ ballisticErrorDeg: 1, submovementCount: 4, timeToClickMs: 125 }), CFG.weights, CFG.normalization)
    expect(metrics).not.toBeNull()
    expect(metrics?.n).toBe(4)
    expect(metrics?.headshotRate).toBe(0)
    expect(metrics?.meanAbsBallisticErrorRadii).toBe(1)
    expect(metrics?.meanSubmovementCount).toBe(4)
    expect(metrics?.meanTimeToClickMs).toBe(125)
    expect(metrics?.composite).toBeCloseTo(0.825, 12)
  })

  it('uses the mean absolute ballistic error and the headshot rate', () => {
    const trials = [
      trial({ ballisticErrorDeg: -2, targetRadiusDeg: 1, headshot: true }),
      trial({ ballisticErrorDeg: 2, targetRadiusDeg: 1, headshot: false }),
      trial({ ballisticErrorDeg: 2, targetRadiusDeg: 1, headshot: false }),
      trial({ ballisticErrorDeg: 2, targetRadiusDeg: 1, headshot: false })
    ]
    const metrics = compositeMetrics(trials, CFG.weights, CFG.normalization)
    expect(metrics?.meanAbsBallisticErrorRadii).toBeCloseTo(2, 12)
    expect(metrics?.headshotRate).toBe(0.25)
  })

  it('clamps every term to one', () => {
    const metrics = compositeMetrics(
      uniform({ ballisticErrorDeg: 1e6, submovementCount: 1e6, timeToClickMs: 1e6, headshot: false }),
      CFG.weights,
      CFG.normalization
    )
    expect(metrics?.composite).toBeCloseTo(1, 12)
  })

  it('scores a perfect clean trial at zero', () => {
    const metrics = compositeMetrics(
      uniform({ ballisticErrorDeg: 0, submovementCount: 0, timeToClickMs: 0, headshot: true }),
      CFG.weights,
      CFG.normalization
    )
    expect(metrics?.composite).toBe(0)
  })

  it('rejects a term that overflows to a non-finite value', () => {
    // A tiny normalisation divisor turns a finite error into Infinity; the
    // composite must refuse rather than emit NaN/Infinity into the rank order.
    expect(() =>
      compositeMetrics(
        uniform({ ballisticErrorDeg: 1 }),
        CFG.weights,
        { ...CFG.normalization, ballisticErrorRadii: Number.MIN_VALUE }
      )
    ).toThrow(/finite/)
  })

  it('counts only usable trials and refuses an empty set', () => {
    const trials = [
      trial(),
      trial(),
      trial({ exclusion: 'mis-click', ballisticErrorDeg: 500 }),
      trial({ headshot: true, submovementCount: -1 })
    ]
    expect(compositeMetrics(trials, CFG.weights, CFG.normalization)?.n).toBe(2)
    expect(compositeMetrics([], CFG.weights, CFG.normalization)).toBeNull()
    expect(
      compositeMetrics([trial({ exclusion: 'sensor-saturation' })], CFG.weights, CFG.normalization)
    ).toBeNull()
  })
})

describe('bracketSensitivities (B8.3)', () => {
  it('returns the slower, current and faster cm/360', () => {
    const bracket = bracketSensitivities(300, 0.15)
    expect(bracket.slowerCm360).toBeCloseTo(345, 9)
    expect(bracket.currentCm360).toBe(300)
    expect(bracket.fasterCm360).toBeCloseTo(255, 9)
  })

  it('validates its inputs', () => {
    expect(() => bracketSensitivities(0, 0.15)).toThrow(/currentCm360/)
    expect(() => bracketSensitivities(300, 0)).toThrow(/factor/)
    expect(() => bracketSensitivities(300, 1)).toThrow(/factor/)
    expect(() => bracketSensitivities(300, Number.NaN)).toThrow(/factor/)
  })
})

describe('bracketingSearch (B8.3)', () => {
  const search = (conditions: ReadonlyArray<{ cm360: number; trials: readonly SolverTrial[] }>) =>
    bracketingSearch(conditions, CFG, CFG.weights, CFG.normalization)

  it('sorts the conditions and locates an interpolated zero crossing', () => {
    const result = search([
      { cm360: 330, trials: synth('right', 0.1) },
      { cm360: 270, trials: synth('right', -0.05) },
      { cm360: 300, trials: synth('right', 0.05) }
    ])
    expect(result.evaluations.map((e) => e.cm360)).toEqual([270, 300, 330])
    expect(result.zeroCrossingCm360).toBeCloseTo(285, 9)
  })

  it('returns the exact tested sensitivity when a gain is zero', () => {
    const result = search([
      { cm360: 270, trials: synth('right', -0.05) },
      { cm360: 300, trials: synth('right', 0) },
      { cm360: 330, trials: synth('right', 0.05) }
    ])
    expect(result.zeroCrossingCm360).toBe(300)
  })

  it('returns the lowest tested sensitivity when its own gain is zero', () => {
    // Covers the other side of the zero-gain branch: the crossing sits at the
    // first condition of the sorted bracket, which needs no interpolation.
    const result = search([
      { cm360: 330, trials: synth('right', 0.07) },
      { cm360: 300, trials: synth('right', 0.05) },
      { cm360: 255, trials: synth('right', 0) }
    ])
    expect(result.evaluations.map((e) => e.cm360)).toEqual([255, 300, 330])
    expect(result.zeroCrossingCm360).toBe(255)
  })

  it('reports no crossing when every gain has the same sign', () => {
    const result = search([
      { cm360: 270, trials: synth('right', 0.05) },
      { cm360: 300, trials: synth('right', 0.06) },
      { cm360: 330, trials: synth('right', 0.07) }
    ])
    expect(result.zeroCrossingCm360).toBeNull()
  })

  it('skips degenerate conditions without a slope', () => {
    const flat = Array.from({ length: 30 }, () => trial({ intendedAngleDeg: 10, ballisticErrorDeg: -1 }))
    const result = search([
      { cm360: 270, trials: flat },
      { cm360: 300, trials: flat },
      { cm360: 330, trials: synth('right', 0.05) }
    ])
    expect(result.zeroCrossingCm360).toBeNull()
    expect(result.evaluations).toHaveLength(3)
  })

  it('picks the best composite and reports its index', () => {
    const best = [
      ...Array.from({ length: 4 }, () =>
        trial({ ballisticErrorDeg: 0, headshot: true, submovementCount: 0, timeToClickMs: 100 })
      )
    ]
    const middle = Array.from({ length: 4 }, () =>
      trial({ ballisticErrorDeg: 1, submovementCount: 4, timeToClickMs: 500 })
    )
    const worst = Array.from({ length: 4 }, () =>
      trial({ ballisticErrorDeg: 10, submovementCount: 40, timeToClickMs: 5000 })
    )
    const result = search([
      { cm360: 345, trials: worst },
      { cm360: 255, trials: best },
      { cm360: 300, trials: middle }
    ])
    expect(result.bestIndex).toBe(0)
    expect(result.bestByCompositeCm360).toBe(255)
    expect(result.evaluations[0]?.composite?.composite).toBeCloseTo(0.02, 12)
    expect(result.evaluations[1]?.composite?.composite).toBeCloseTo(0.9, 12)
    expect(result.evaluations[2]?.composite?.composite).toBeCloseTo(1, 12)
  })

  it('reports no best composite when no condition has usable trials', () => {
    const excluded = [trial({ exclusion: 'fatigue' }), trial({ exclusion: 'mis-click' })]
    const result = search([
      { cm360: 270, trials: excluded },
      { cm360: 330, trials: excluded }
    ])
    expect(result.bestIndex).toBeNull()
    expect(result.bestByCompositeCm360).toBeNull()
    expect(result.zeroCrossingCm360).toBeNull()
  })

  it('validates the condition list', () => {
    expect(() => search([{ cm360: 300, trials: synth('right', 0.05) }])).toThrow(/at least two/)
    expect(() =>
      search([
        { cm360: 300, trials: synth('right', 0.05) },
        { cm360: 300, trials: synth('right', 0.05) }
      ])
    ).toThrow(/distinct/)
    expect(() =>
      search([
        { cm360: 0, trials: synth('right', 0.05) },
        { cm360: 300, trials: synth('right', 0.05) }
      ])
    ).toThrow(/positive finite/)
    expect(() =>
      search([
        { cm360: Number.NaN, trials: synth('right', 0.05) },
        { cm360: 300, trials: synth('right', 0.05) }
      ])
    ).toThrow(/positive finite/)
  })
})

describe('checkConvergence (B8.6)', () => {
  it('is still moving outside the relative threshold', () => {
    const result = checkConvergence(300, 320, false, CFG)
    expect(result.relativeDiff).toBeCloseTo(20 / 300, 12)
    expect(result.converged).toBe(false)
    expect(result.reason).toBe('still-moving')
  })

  it('requires the blind A/B support before declaring convergence', () => {
    const pending = checkConvergence(300, 304, false, CFG)
    expect(pending.relativeDiff).toBeCloseTo(4 / 300, 12)
    expect(pending.converged).toBe(false)
    expect(pending.reason).toBe('needs-ab-validation')

    const converged = checkConvergence(300, 304, true, CFG)
    expect(converged.converged).toBe(true)
    expect(converged.reason).toBe('converged')
  })

  it('treats an exact threshold as still moving (strictly less than)', () => {
    const result = checkConvergence(300, 450, true, { ...CFG, convergenceRelativeDiff: 0.5 })
    expect(result.relativeDiff).toBe(0.5)
    expect(result.reason).toBe('still-moving')
  })

  it('validates both sensitivities', () => {
    expect(() => checkConvergence(0, 300, false, CFG)).toThrow(/previousCm360/)
    expect(() => checkConvergence(300, -1, false, CFG)).toThrow(/nextCm360/)
    expect(() => checkConvergence(300, Number.NaN, false, CFG)).toThrow(/nextCm360/)
  })
})

describe('poolForWeapon (B8.4, E2)', () => {
  it('routes scoped snipers to the scoped pool', () => {
    expect(poolForWeapon('Operator')).toBe('scoped')
    expect(poolForWeapon('Marshal')).toBe('scoped')
    expect(poolForWeapon('Outlaw')).toBe('scoped')
  })

  it('routes ADS-capable rifles and SMGs to the ADS pool', () => {
    expect(poolForWeapon('Phantom')).toBe('ads')
    expect(poolForWeapon('Vandal')).toBe('ads')
    expect(poolForWeapon('Warden')).toBe('ads')
    expect(poolForWeapon('Spectre')).toBe('ads')
  })

  it('routes a no-zoom weapon to the base pool', () => {
    expect(poolForWeapon('Ghost')).toBe('base')
  })

  it('never guesses a pool for an unknown weapon', () => {
    expect(poolForWeapon('Classic')).toBeNull()
    expect(poolForWeapon('')).toBeNull()
    expect(poolForWeapon('phantom')).toBeNull()
  })
})
