/**
 * `Recommendation` output-contract tests (PART B 8.7, PART C E2/E3/E8/E18).
 */
import { describe, expect, it } from 'vitest'
import type { AbGateResult } from '../../core/ab'
import { AB_CONFIG } from '../../core/ab'
import { buildRecommendation, type BuildRecommendationInput } from '../../core/recommendation'
import type { MultiplierUpdate, SolverUpdate } from '../../core/solver'

const OK_UPDATE: SolverUpdate = {
  status: 'ok',
  pool: 'base',
  gain: 0.08,
  damping: 0.5,
  currentCm360: 46.65,
  candidateCm360: 50,
  sens: 0.326,
  rounded: { sens: 0.326, exactCm: 50.02, requestedCm: 50, deltaCm: 0.02, deltaPercent: 0.04 },
  recommended: true
}

const SUPPORTED_GATE: AbGateResult = {
  candidateN: 4,
  baselineN: 4,
  candidateMean: 0.1,
  baselineMean: 0.3,
  differenceMean: 0.2,
  ci95: [0.05, 0.35],
  supported: true,
  reason: 'supported'
}

function baseInput(overrides: Partial<BuildRecommendationInput> = {}): BuildRecommendationInput {
  return {
    dpi: 800,
    baseUpdate: OK_UPDATE,
    abGate: SUPPORTED_GATE,
    currentAdsMult: 1,
    currentScopedMult: 1,
    inputModeAdjusted: false,
    ...overrides
  }
}

describe('buildRecommendation input validation', () => {
  it('rejects a non-positive dpi', () => {
    expect(() => buildRecommendation(baseInput({ dpi: 0 }))).toThrow(RangeError)
  })

  it('rejects a non-positive currentAdsMult / currentScopedMult', () => {
    expect(() => buildRecommendation(baseInput({ currentAdsMult: 0 }))).toThrow(RangeError)
    expect(() => buildRecommendation(baseInput({ currentScopedMult: -1 }))).toThrow(RangeError)
  })
})

describe('E8: adjusted input is excluded', () => {
  it('refuses a recommendation and names the fix', () => {
    const result = buildRecommendation(baseInput({ inputModeAdjusted: true }))
    expect(result.status).toBe('adjusted-input')
    expect(result.recommendation).toBeNull()
    expect(result.limitations.some((l) => l.includes('OS-adjusted input'))).toBe(true)
    expect(result.nextSteps[0]).toMatch(/raw input/i)
  })
})

describe('base update not ok: no recommendation, status passes through', () => {
  const cases: SolverUpdate['status'][] = ['insufficient-data', 'no-significant-gain', 'asymmetric', 'out-of-range']
  for (const status of cases) {
    it(`status ${status}`, () => {
      const result = buildRecommendation(baseInput({ baseUpdate: { ...OK_UPDATE, status, rounded: null, recommended: false } }))
      expect(result.status).toBe(status)
      expect(result.recommendation).toBeNull()
      expect(result.nextSteps.length).toBeGreaterThan(0)
    })
  }
})

describe('B8.5: AB gate not supported', () => {
  it('insufficient-data names the block counts and the minimum', () => {
    const gate: AbGateResult = { ...SUPPORTED_GATE, supported: false, reason: 'insufficient-data', candidateN: 1, baselineN: 4, ci95: null }
    const result = buildRecommendation(baseInput({ abGate: gate }))
    expect(result.status).toBe('needs-ab-validation')
    expect(result.recommendation).toBeNull()
    expect(result.nextSteps[0]).toContain(String(AB_CONFIG.minBlocksForCi))
    expect(result.nextSteps[0]).toContain('1')
  })

  it('baseline-better tells the player to keep the baseline', () => {
    const gate: AbGateResult = { ...SUPPORTED_GATE, supported: false, reason: 'baseline-better', ci95: [-0.4, -0.1] }
    const result = buildRecommendation(baseInput({ abGate: gate }))
    expect(result.status).toBe('needs-ab-validation')
    expect(result.nextSteps[0]).toMatch(/keep the baseline/i)
  })

  it('inconclusive asks for more blocks', () => {
    const gate: AbGateResult = { ...SUPPORTED_GATE, supported: false, reason: 'inconclusive', ci95: [-0.1, 0.1] }
    const result = buildRecommendation(baseInput({ abGate: gate }))
    expect(result.status).toBe('needs-ab-validation')
    expect(result.nextSteps[0]).toMatch(/not yet statistically significant/i)
  })
})

describe('B8.7: a full, supported recommendation', () => {
  it('carries every required field and is high confidence with no limitations', () => {
    const adsUpdate: MultiplierUpdate = { status: 'ok', oldMultiplier: 1, gain: -0.05, damping: 0.5, candidateMultiplier: 1.03, recommended: true }
    const scopedUpdate: MultiplierUpdate = { status: 'ok', oldMultiplier: 1, gain: 0.05, damping: 0.5, candidateMultiplier: 0.97, recommended: true }
    const result = buildRecommendation(
      baseInput({ adsUpdate, scopedUpdate, scopeModel: { kind: 'A' } })
    )
    expect(result.status).toBe('ok')
    const rec = result.recommendation
    expect(rec).not.toBeNull()
    if (rec === null) throw new Error('unreachable')
    expect(rec.dpi).toBe(800)
    expect(rec.sens).toBe(OK_UPDATE.rounded?.sens)
    expect(rec.edpi).toBeCloseTo(800 * (OK_UPDATE.rounded?.sens ?? 0), 9)
    expect(rec.exactCm360).toBe(OK_UPDATE.rounded?.exactCm)
    expect(rec.requestedCm360).toBe(OK_UPDATE.rounded?.requestedCm)
    expect(rec.roundingDeltaCm).toBe(OK_UPDATE.rounded?.deltaCm)
    expect(rec.adsMult).toBe(1.03)
    expect(rec.scopedMult).toBe(0.97)
    expect(rec.scopeModel).toEqual({ kind: 'A' })
    expect(rec.confidence).toBe('high')
    expect(rec.limitations).toEqual([])
    expect(rec.evidenceMetrics.length).toBeGreaterThan(0)
    expect(rec.nextSteps.length).toBeGreaterThan(0)
  })

  it('keeps the current multipliers and flags a limitation when no update is supplied', () => {
    const result = buildRecommendation(baseInput())
    const rec = result.recommendation
    expect(rec).not.toBeNull()
    if (rec === null) throw new Error('unreachable')
    expect(rec.adsMult).toBe(1)
    expect(rec.scopedMult).toBe(1)
    expect(rec.scopeModel).toBeNull()
    expect(rec.confidence).toBe('medium')
    expect(rec.limitations.some((l) => l.includes('ADS multiplier was not re-measured'))).toBe(true)
    expect(rec.limitations.some((l) => l.includes('Scoped multiplier was not re-measured'))).toBe(true)
    expect(rec.limitations.some((l) => l.includes('Scope Calibration Wizard'))).toBe(true)
  })

  it('keeps the current multiplier and flags it when a supplied update is explicitly null', () => {
    const result = buildRecommendation(baseInput({ adsUpdate: null, scopedUpdate: null }))
    const rec = result.recommendation
    if (rec === null) throw new Error('unreachable')
    expect(rec.adsMult).toBe(1)
    expect(rec.scopedMult).toBe(1)
  })

  it('keeps the current multiplier and names the status when a supplied update is not recommended', () => {
    const notRecommended: MultiplierUpdate = { status: 'no-significant-gain', oldMultiplier: 1, gain: 0, damping: 0.5, candidateMultiplier: null, recommended: false }
    const result = buildRecommendation(baseInput({ adsUpdate: notRecommended }))
    const rec = result.recommendation
    if (rec === null) throw new Error('unreachable')
    expect(rec.adsMult).toBe(1)
    expect(rec.limitations.some((l) => l.includes("'no-significant-gain'"))).toBe(true)
  })

  it('keeps the current multiplier if a supplied update is flagged recommended with no candidate value (defensive)', () => {
    const malformed = { status: 'ok', oldMultiplier: 1, gain: 0.1, damping: 0.5, candidateMultiplier: null, recommended: true } as MultiplierUpdate
    const result = buildRecommendation(baseInput({ adsUpdate: malformed }))
    const rec = result.recommendation
    if (rec === null) throw new Error('unreachable')
    expect(rec.adsMult).toBe(1)
  })

  it('records unverified weapons and uncapped core constants as limitations, capping confidence at medium', () => {
    const result = buildRecommendation(
      baseInput({ unverifiedWeapons: ['Ghost'], coreConstantsUnverified: true, scopeModel: { kind: 'B' } })
    )
    const rec = result.recommendation
    if (rec === null) throw new Error('unreachable')
    expect(rec.confidence).toBe('medium')
    expect(rec.limitations.some((l) => l.startsWith('Ghost weapon data'))).toBe(true)
    expect(rec.limitations.some((l) => l.includes('E18'))).toBe(true)
  })

  it('falls back to an em dash in the evidence text when the gate carries no CI (defensive)', () => {
    const oddGate: AbGateResult = { ...SUPPORTED_GATE, ci95: null }
    const result = buildRecommendation(baseInput({ abGate: oddGate }))
    const rec = result.recommendation
    if (rec === null) throw new Error('unreachable')
    const abMetric = rec.evidenceMetrics.find((m) => m.metricId === 'ab.gate')
    expect(abMetric?.text).toContain('—')
  })

  it('falls back to 0 in the evidence text when gain/means are missing (defensive)', () => {
    const oddUpdate: SolverUpdate = { ...OK_UPDATE, gain: null }
    const oddGate: AbGateResult = { ...SUPPORTED_GATE, candidateMean: null, baselineMean: null }
    const result = buildRecommendation(baseInput({ baseUpdate: oddUpdate, abGate: oddGate }))
    const rec = result.recommendation
    if (rec === null) throw new Error('unreachable')
    expect(rec.evidenceMetrics.find((m) => m.metricId === 'solver.pooled.gain')?.text).toContain('0.0000')
    const abMetric = rec.evidenceMetrics.find((m) => m.metricId === 'ab.gate')
    expect(abMetric?.text).toContain('0.000')
  })

  it('throws if an "ok" base update somehow carries no rounded value (internal consistency)', () => {
    const malformedUpdate: SolverUpdate = { ...OK_UPDATE, rounded: null }
    expect(() => buildRecommendation(baseInput({ baseUpdate: malformedUpdate }))).toThrow(RangeError)
  })
})
