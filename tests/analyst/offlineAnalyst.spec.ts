/**
 * The offline rules-based analyst (PART B 2 "Offline mode"): every
 * finding/diagnosis/correction here must trace to a typed field on the
 * fixture, never to invented text.
 */
import { describe, expect, it } from 'vitest'
import { emptyExclusionCounts, type BiasSummary, type DirectionalBias } from '../../core/bias'
import type { DirectionGain, GainFit } from '../../core/solver'
import type { WeaponSpec } from '../../core/weapons'
import type { RecommendationResult } from '../../core/recommendation'
import { buildOfflineAnalystOutput, type OfflineAnalystInput } from '../../src/analyst/offlineAnalyst'
import { validateAnalystOutput } from '../../src/analyst/schema'

function bias(direction: 'left' | 'right', overrides: Partial<DirectionalBias> = {}): DirectionalBias {
  return {
    direction,
    n: 0,
    nExcluded: 0,
    exclusionCounts: emptyExclusionCounts(),
    meanErrorDeg: 0,
    meanErrorRadii: 0,
    meanErrorPercent: 0,
    meanIntendedAngleDeg: 0,
    spreadRadii: 0,
    spreadDeg: 0,
    spreadPercent: 0,
    ci95Radii: null,
    ci95Deg: null,
    includesZero: true,
    reliable: false,
    label: 'no-reliable-bias',
    biasDeclared: false,
    additionalTrialsNeeded: 30,
    ...overrides
  }
}

function gain(direction: 'left' | 'right' | 'pooled', overrides: Partial<DirectionGain> = {}): DirectionGain {
  return { direction, n: 0, slope: null, intercept: null, slopeCi95: null, distinctX: 0, reliable: false, overflick: false, underflick: false, ...overrides }
}

function biasSummary(left: DirectionalBias, right: DirectionalBias): BiasSummary {
  return { left, right, asymmetry: { differenceRadii: 0, ci95Radii: null, significant: false, label: 'insufficient-data' }, totalValid: left.n + right.n, totalExcluded: left.nExcluded + right.nExcluded }
}

function gainFit(left: DirectionGain, right: DirectionGain, pooled: DirectionGain, asymmetry: GainFit['asymmetry'] = 'symmetric'): GainFit {
  return { left, right, pooled, asymmetry }
}

function baseInput(overrides: Partial<OfflineAnalystInput> = {}): OfflineAnalystInput {
  return { stageId: 'stage1', conditionSummary: null, recommendationResult: null, weaponsReferenced: [], ...overrides }
}

describe('buildOfflineAnalystOutput', () => {
  it('produces schema-valid output with no run data at all', () => {
    const output = buildOfflineAnalystOutput(baseInput())
    expect(() => validateAnalystOutput(output)).not.toThrow()
    expect(output.diagnosis.some((d) => d.type === 'data')).toBe(true)
  })

  it('reports a reliable right-flick overflick as a sensitivity finding with the matching correction', () => {
    const right = bias('right', { n: 40, biasDeclared: true, label: 'clear-overflick', ci95Radii: [0.1, 0.2] })
    const left = bias('left', { n: 40 })
    const rightGain = gain('right', { n: 40, reliable: true, overflick: true, slope: 0.08, slopeCi95: [0.05, 0.11] })
    const leftGain = gain('left', { n: 40 })
    const pooled = gain('pooled', { n: 80, reliable: true, overflick: true, slope: 0.06 })
    const output = buildOfflineAnalystOutput(
      baseInput({ conditionSummary: { bias: biasSummary(left, right), gains: gainFit(leftGain, rightGain, pooled), meanSubmovementCount: 1, composite: 0.2 } })
    )
    expect(() => validateAnalystOutput(output)).not.toThrow()
    expect(output.diagnosis.some((d) => d.cause.includes('right-flick overflick') && d.type === 'sensitivity')).toBe(true)
    expect(output.corrections.some((c) => c.action.startsWith('Reduce cm/360'))).toBe(true)
    expect(output.findings.some((f) => f.metricId === 'bias.stage1.right' && f.severity === 'warning')).toBe(true)
  })

  it('reports a significant L/R gain asymmetry with its correction', () => {
    const left = bias('left', { n: 40 })
    const right = bias('right', { n: 40 })
    const leftGain = gain('left', { n: 40, reliable: true, underflick: true, slope: -0.1 })
    const rightGain = gain('right', { n: 40, reliable: true, overflick: true, slope: 0.1 })
    const pooled = gain('pooled', { n: 80 })
    const output = buildOfflineAnalystOutput(
      baseInput({ conditionSummary: { bias: biasSummary(left, right), gains: gainFit(leftGain, rightGain, pooled, 'significant'), meanSubmovementCount: 1, composite: 0.2 } })
    )
    expect(output.diagnosis.some((d) => d.type === 'technique' && d.cause.includes('asymmetry'))).toBe(true)
    expect(output.corrections.some((c) => c.action.includes('mouse angle'))).toBe(true)
  })

  it('requests more trials when a bias is not yet reliable, citing the real additionalTrialsNeeded', () => {
    const left = bias('left', { n: 10, additionalTrialsNeeded: 25 })
    const right = bias('right', { n: 10, additionalTrialsNeeded: 25 })
    const output = buildOfflineAnalystOutput(
      baseInput({ conditionSummary: { bias: biasSummary(left, right), gains: gainFit(gain('left'), gain('right'), gain('pooled')), meanSubmovementCount: 1, composite: 0.1 } })
    )
    expect(output.requestedData).toContainEqual({ stage: 'stage1', trials: 25, reason: expect.stringContaining('left-flick') })
  })

  it('flags excessive submovements on stage2 against the real normalisation divisor', () => {
    const left = bias('left', { n: 40 })
    const right = bias('right', { n: 40 })
    const output = buildOfflineAnalystOutput(
      baseInput({
        stageId: 'stage2',
        conditionSummary: { bias: biasSummary(left, right), gains: gainFit(gain('left'), gain('right'), gain('pooled')), meanSubmovementCount: 10, composite: 0.3 }
      })
    )
    expect(output.diagnosis.some((d) => d.cause.includes('excessive corrective submovements'))).toBe(true)
    expect(output.corrections.some((c) => c.action === 'Micro-adjust drills at short range.')).toBe(true)
  })

  it('surfaces an unverified weapon as a limitation finding', () => {
    const weapon = { name: 'Operator', unverified: ['scopeInTimeSeconds'] } as unknown as WeaponSpec
    const output = buildOfflineAnalystOutput(baseInput({ weaponsReferenced: [weapon] }))
    expect(output.findings.some((f) => f.metricId === 'weapon.Operator.unverified' && f.text.includes('scopeInTimeSeconds'))).toBe(true)
  })

  it('never invents a recommendation: passes through null when none was built upstream', () => {
    const result: RecommendationResult = { status: 'insufficient-data', recommendation: null, limitations: [], nextSteps: ['run more trials'] }
    const output = buildOfflineAnalystOutput(baseInput({ recommendationResult: result }))
    expect(output.recommendation).toBeNull()
    expect(output.findings.some((f) => f.text === 'run more trials')).toBe(true)
  })
})
