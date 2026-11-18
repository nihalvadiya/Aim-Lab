/**
 * Bias pooling and fatigue tests (PART B 7, C E11/E13).
 *
 * The E11 gate (n >= 30 after exclusions), the E13 label thresholds and the
 * separation of bias from spread are pinned with exact synthetic samples.
 */
import { describe, expect, it } from 'vitest'
import {
  analyzeFatigue,
  applyFatigueDiscount,
  compareDirections,
  countExclusions,
  effectiveExclusion,
  emptyExclusionCounts,
  isUsableTrial,
  poolDirection,
  summarizeBias,
  type BiasTrial,
  type ExclusionReason
} from '../../core/bias'
import type { BiasConfig, FatigueConfig } from '../../core/stages'

const BIAS: BiasConfig = { preciseRadii: 0.15, clearRadii: 0.5 }
const FATIGUE: FatigueConfig = { windowTrials: 20, varianceRatio: 1.5, minTrials: 40 }

function trial(
  direction: 'left' | 'right',
  intended: number,
  errorDeg: number,
  radius = 1,
  exclusion: ExclusionReason | null = null,
  errorYDeg = 0
): BiasTrial {
  return {
    direction,
    intendedAngleDeg: intended,
    ballisticErrorDeg: errorDeg,
    targetRadiusDeg: radius,
    endpointErrorDegY: errorYDeg,
    exclusion
  }
}

function repeated(direction: 'left' | 'right', count: number, errorDeg: number, intended = 10, radius = 1): BiasTrial[] {
  return Array.from({ length: count }, () => trial(direction, intended, errorDeg, radius))
}

function alternating(direction: 'left' | 'right', count: number, a: number, b: number): BiasTrial[] {
  return Array.from({ length: count }, (_, i) => trial(direction, 10, i % 2 === 0 ? a : b))
}

describe('effectiveExclusion', () => {
  it('keeps runner-recorded exclusions', () => {
    expect(effectiveExclusion(trial('left', 10, 0.1, 1, 'sensor-saturation'))).toBe('sensor-saturation')
    expect(effectiveExclusion(trial('left', 10, 0.1, 1, 'fatigue'))).toBe('fatigue')
    expect(effectiveExclusion(trial('left', 10, 0.1, 1, 'mis-click'))).toBe('mis-click')
    expect(effectiveExclusion(trial('left', 10, 0.1, 1, 'no-response'))).toBe('no-response')
    expect(effectiveExclusion(trial('left', 10, 0.1, 1, 'invalid'))).toBe('invalid')
  })

  it('flags structurally unusable numeric records as invalid', () => {
    expect(effectiveExclusion(trial('left', 0, 0.1))).toBe('invalid')
    expect(effectiveExclusion(trial('left', 10, Number.NaN))).toBe('invalid')
    expect(effectiveExclusion(trial('left', 10, 0.1, 0))).toBe('invalid')
    expect(effectiveExclusion(trial('left', 10, 0.1, 1, null, Number.NaN))).toBe('invalid')
    expect(effectiveExclusion(trial('left', 10, 0.1))).toBeNull()
    expect(isUsableTrial(trial('left', 10, 0.1))).toBe(true)
    expect(isUsableTrial(trial('left', 10, 0.1, 1, 'fatigue'))).toBe(false)
  })

  it('starts every count at zero', () => {
    expect(emptyExclusionCounts()).toEqual({
      'sensor-saturation': 0,
      fatigue: 0,
      'mis-click': 0,
      'no-response': 0,
      invalid: 0
    })
  })
})

describe('poolDirection (E11 + E13)', () => {
  it('reports a reliable slight overflick with its CI and spread', () => {
    const bias = poolDirection(alternating('right', 30, 0.2, 0.4), 'right', BIAS, 30)
    const sd = Math.sqrt((30 * 0.01) / 29)
    const margin = 2.0452296421327 * (sd / Math.sqrt(30))
    expect(bias.n).toBe(30)
    expect(bias.nExcluded).toBe(0)
    expect(bias.meanErrorRadii).toBeCloseTo(0.3, 12)
    expect(bias.meanErrorDeg).toBeCloseTo(0.3, 12)
    expect(bias.meanErrorPercent).toBeCloseTo(3, 12)
    expect(bias.meanIntendedAngleDeg).toBe(10)
    expect(bias.spreadRadii).toBeCloseTo(sd, 12)
    expect(bias.spreadPercent).toBeCloseTo(sd * 10, 12)
    expect(bias.ci95Radii?.[0]).toBeCloseTo(0.3 - margin, 12)
    expect(bias.ci95Radii?.[1]).toBeCloseTo(0.3 + margin, 12)
    expect(bias.includesZero).toBe(false)
    expect(bias.reliable).toBe(true)
    expect(bias.label).toBe('slight-overflick')
    expect(bias.biasDeclared).toBe(true)
    expect(bias.additionalTrialsNeeded).toBe(0)
  })

  it('declares "precise" when the CI includes zero inside the precise band', () => {
    const bias = poolDirection(alternating('left', 30, -0.05, 0.05), 'left', BIAS, 30)
    expect(bias.meanErrorRadii).toBe(0)
    expect(bias.includesZero).toBe(true)
    expect(bias.reliable).toBe(false)
    expect(bias.label).toBe('precise')
    expect(bias.biasDeclared).toBe(false)
    expect(bias.additionalTrialsNeeded).toBe(0)
  })

  it('still calls a tiny bias precise when the CI excludes zero', () => {
    const bias = poolDirection(repeated('right', 30, 0.05), 'right', BIAS, 30)
    expect(bias.includesZero).toBe(false)
    expect(bias.label).toBe('precise')
    expect(bias.biasDeclared).toBe(false)
  })

  it('withholds a verdict below the E11 n gate and counts the missing trials', () => {
    const bias = poolDirection(repeated('right', 10, 0.3), 'right', BIAS, 30)
    expect(bias.n).toBe(10)
    expect(bias.label).toBe('no-reliable-bias')
    expect(bias.reliable).toBe(false)
    expect(bias.additionalTrialsNeeded).toBe(20)
  })

  it('asks only for the n gate when the observed mean is exactly zero', () => {
    // A symmetric spread below the E11 gate: the interval can never exclude
    // zero, so "more trials" is the 30-trial gate, not an infinite request.
    const bias = poolDirection(alternating('right', 10, -0.3, 0.3), 'right', BIAS, 30)
    expect(bias.meanErrorRadii).toBe(0)
    expect(bias.spreadRadii).toBeGreaterThan(0)
    expect(bias.label).toBe('no-reliable-bias')
    expect(bias.additionalTrialsNeeded).toBe(20)
  })

  it('withholds a verdict when the CI includes zero above the precise band', () => {
    const bias = poolDirection(alternating('right', 40, 1.3, -0.7), 'right', BIAS, 30)
    expect(bias.meanErrorRadii).toBeCloseTo(0.3, 12)
    expect(bias.includesZero).toBe(true)
    expect(bias.label).toBe('no-reliable-bias')
    expect(bias.additionalTrialsNeeded).toBe(7)
  })

  it('applies the E13 threshold boundaries', () => {
    expect(poolDirection(repeated('right', 30, 0.15), 'right', BIAS, 30).label).toBe('slight-overflick')
    expect(poolDirection(repeated('right', 30, -0.15), 'right', BIAS, 30).label).toBe('slight-underflick')
    expect(poolDirection(repeated('right', 30, 0.5), 'right', BIAS, 30).label).toBe('slight-overflick')
    expect(poolDirection(repeated('right', 30, 0.5001), 'right', BIAS, 30).label).toBe('clear-overflick')
    expect(poolDirection(repeated('right', 30, -0.6), 'right', BIAS, 30).label).toBe('clear-underflick')
  })

  it('scales degrees and radii by the per-trial target radius', () => {
    const bias = poolDirection(repeated('right', 30, 0.1, 10, 0.5), 'right', BIAS, 30)
    expect(bias.meanErrorRadii).toBeCloseTo(0.2, 12)
    expect(bias.ci95Deg?.[0]).toBeCloseTo(0.1, 12)
    expect(bias.spreadDeg).toBeCloseTo(0, 12)
  })

  it('handles a zero error without inventing a conversion factor', () => {
    const bias = poolDirection(repeated('right', 30, 0), 'right', BIAS, 30)
    expect(bias.meanErrorRadii).toBe(0)
    expect(bias.label).toBe('precise')
    expect(bias.spreadDeg).toBe(0)
    expect(bias.ci95Deg).toEqual([0, 0])
  })

  it('returns a complete zero result for an empty direction', () => {
    const bias = poolDirection([], 'left', BIAS, 30)
    expect(bias.n).toBe(0)
    expect(bias.nExcluded).toBe(0)
    expect(bias.ci95Radii).toBeNull()
    expect(bias.ci95Deg).toBeNull()
    expect(bias.includesZero).toBe(true)
    expect(bias.label).toBe('no-reliable-bias')
    expect(bias.additionalTrialsNeeded).toBe(30)
  })

  it('ignores the other direction and records every exclusion reason', () => {
    const trials: BiasTrial[] = [
      trial('left', 10, 0.2),
      trial('right', 10, 0.2),
      trial('right', 10, 0.2, 1, 'sensor-saturation'),
      trial('right', 10, 0.2, 1, 'fatigue'),
      trial('right', 10, 0.2, 1, 'mis-click'),
      trial('right', 10, 0.2, 1, 'no-response'),
      trial('right', 10, 0.2, 1, 'invalid'),
      trial('right', 10, Number.NaN)
    ]
    const bias = poolDirection(trials, 'right', BIAS, 30)
    expect(bias.n).toBe(1)
    expect(bias.nExcluded).toBe(6)
    expect(bias.exclusionCounts).toEqual({
      'sensor-saturation': 1,
      fatigue: 1,
      'mis-click': 1,
      'no-response': 1,
      invalid: 2
    })
  })

  it('validates the minimum trial count', () => {
    expect(() => poolDirection([], 'left', BIAS, 0)).toThrow(/positive integer/)
    expect(() => poolDirection([], 'left', BIAS, 2.5)).toThrow(/positive integer/)
  })
})

describe('summarizeBias and the L/R asymmetry test', () => {
  it('reports both directions and their totals', () => {
    const summary = summarizeBias(
      [...repeated('left', 30, 0.1), ...repeated('right', 30, 0.2), trial('left', 10, 0.1, 1, 'mis-click')],
      BIAS,
      30
    )
    expect(summary.left.n).toBe(30)
    expect(summary.right.n).toBe(30)
    expect(summary.totalValid).toBe(60)
    expect(summary.totalExcluded).toBe(1)
  })

  it('declares a significant asymmetry with zero spread', () => {
    const summary = summarizeBias([...repeated('left', 30, 0.5), ...repeated('right', 30, -0.5)], BIAS, 30)
    expect(summary.asymmetry.differenceRadii).toBeCloseTo(1, 12)
    expect(summary.asymmetry.ci95Radii).toEqual([1, 1])
    expect(summary.asymmetry.significant).toBe(true)
    expect(summary.asymmetry.label).toBe('significant-asymmetry')
  })

  it('calls equal zero-spread directions symmetric', () => {
    const summary = summarizeBias([...repeated('left', 30, 0.5), ...repeated('right', 30, 0.5)], BIAS, 30)
    expect(summary.asymmetry.differenceRadii).toBe(0)
    expect(summary.asymmetry.ci95Radii).toEqual([0, 0])
    expect(summary.asymmetry.significant).toBe(false)
    expect(summary.asymmetry.label).toBe('symmetric')
  })

  it('detects a real difference against noise', () => {
    const summary = summarizeBias(
      [...alternating('left', 30, 0.5, 0.3), ...alternating('right', 30, 0.3, 0.1)],
      BIAS,
      30
    )
    expect(summary.asymmetry.differenceRadii).toBeCloseTo(0.2, 12)
    expect(summary.asymmetry.significant).toBe(true)
  })

  it('calls a small difference against wide spread symmetric', () => {
    const summary = summarizeBias(
      [...alternating('left', 30, 1.2, -0.8), ...alternating('right', 30, 1.0, -1.0)],
      BIAS,
      30
    )
    expect(summary.asymmetry.differenceRadii).toBeCloseTo(0.2, 12)
    expect(summary.asymmetry.significant).toBe(false)
    expect(summary.asymmetry.label).toBe('symmetric')
  })

  it('refuses an asymmetry claim below the n gate', () => {
    const summary = summarizeBias([...repeated('left', 10, 0.5), ...repeated('right', 10, -0.5)], BIAS, 30)
    expect(summary.asymmetry.significant).toBe(false)
    expect(summary.asymmetry.label).toBe('insufficient-data')
    expect(summary.asymmetry.ci95Radii).toBeNull()
  })

  it('also refuses with a single trial per side', () => {
    const left = poolDirection([trial('left', 10, 0.5)], 'left', BIAS, 1)
    const right = poolDirection([trial('right', 10, -0.5)], 'right', BIAS, 1)
    expect(compareDirections(left, right, 1).label).toBe('insufficient-data')
  })
})

describe('fatigue detection (B6)', () => {
  it('skips the analysis below the minimum trial count', () => {
    const result = analyzeFatigue(repeated('right', 39, 0.1), FATIGUE)
    expect(result.evaluated).toBe(false)
    expect(result.ratio).toBeNull()
    expect(result.discountedIndices).toEqual([])
  })

  it('flags rising variance and discounts the late trials', () => {
    const trials = [...alternating('right', 20, 0.01, -0.01), ...alternating('right', 20, 1, -1)]
    const result = analyzeFatigue(trials, FATIGUE)
    expect(result.evaluated).toBe(true)
    expect(result.degraded).toBe(true)
    expect(result.firstVarianceRadii).toBeCloseTo(0.0001052631578947, 12)
    expect(result.lastVarianceRadii).toBeCloseTo(1.0526315789473684, 12)
    expect(result.ratio).toBeCloseTo(10000, 6)
    expect(result.discountedIndices).toEqual(Array.from({ length: 20 }, (_, i) => i + 20))
  })

  it('does not flag stable variance', () => {
    const result = analyzeFatigue([...alternating('right', 20, 1, -1), ...alternating('right', 20, 1, -1)], FATIGUE)
    expect(result.degraded).toBe(false)
    expect(result.ratio).toBeCloseTo(1, 12)
    expect(result.discountedIndices).toEqual([])
  })

  it('flags variance that rises from exactly zero', () => {
    const result = analyzeFatigue([...repeated('right', 20, 0.5), ...alternating('right', 20, 1, -1)], FATIGUE)
    expect(result.firstVarianceRadii).toBe(0)
    expect(result.ratio).toBe(Number.POSITIVE_INFINITY)
    expect(result.degraded).toBe(true)
  })

  it('treats two zero-variance windows as stable', () => {
    const result = analyzeFatigue([...repeated('right', 20, 0.5), ...repeated('right', 20, 0.5)], FATIGUE)
    expect(result.ratio).toBe(1)
    expect(result.degraded).toBe(false)
  })

  it('uses only usable trials, in input order', () => {
    const base = [...alternating('right', 20, 0.01, -0.01), ...alternating('right', 20, 1, -1)]
    const withExcluded = [{ ...trial('right', 10, 0.5), exclusion: 'mis-click' as const }, ...base]
    const result = analyzeFatigue(withExcluded, FATIGUE)
    expect(result.evaluated).toBe(true)
    expect(result.degraded).toBe(true)
    expect(result.discountedIndices[0]).toBe(21)
    expect(result.discountedIndices.length).toBe(20)
  })

  it('validates the configuration', () => {
    expect(() => analyzeFatigue([], { ...FATIGUE, windowTrials: 1 })).toThrow(/integer >= 2/)
    expect(() => analyzeFatigue([], { ...FATIGUE, windowTrials: 1.5 })).toThrow(/integer >= 2/)
    expect(() => analyzeFatigue([], { ...FATIGUE, varianceRatio: 1 })).toThrow(/exceed 1/)
    expect(() => analyzeFatigue([], { ...FATIGUE, minTrials: 39 })).toThrow(/twice the window/)
    expect(() => analyzeFatigue([], { ...FATIGUE, minTrials: 1.5 })).toThrow(/twice the window/)
  })
})

describe('applyFatigueDiscount', () => {
  it('returns an untouched copy when fatigue was not flagged', () => {
    const trials = repeated('right', 40, 0.1)
    const result = analyzeFatigue([...alternating('right', 20, 1, -1), ...alternating('right', 20, 1, -1)], FATIGUE)
    const out = applyFatigueDiscount(trials, result)
    expect(out).not.toBe(trials)
    expect(out).toEqual(trials)
  })

  it('marks the late trials and preserves existing exclusions', () => {
    const trials = [...alternating('right', 20, 0.01, -0.01), ...alternating('right', 20, 1, -1)]
    const result = analyzeFatigue(trials, FATIGUE)
    const mutated = trials.map((t, i) => (i === 39 ? { ...t, exclusion: 'mis-click' as const } : t))
    const out = applyFatigueDiscount(mutated, result)
    expect(out[20]?.exclusion).toBe('fatigue')
    expect(out[38]?.exclusion).toBe('fatigue')
    expect(out[39]?.exclusion).toBe('mis-click')
    expect(out[0]?.exclusion).toBeNull()
  })
})

describe('countExclusions', () => {
  it('counts every effective exclusion', () => {
    const counts = countExclusions([
      trial('left', 10, 0.1),
      trial('left', 10, 0.1, 1, 'fatigue'),
      trial('left', 0, 0.1),
      trial('right', 10, 0.1, 1, 'no-response')
    ])
    expect(counts).toEqual({
      'sensor-saturation': 0,
      fatigue: 1,
      'mis-click': 0,
      'no-response': 1,
      invalid: 1
    })
  })
})
