/**
 * Validator tests for the B9.4 constrained-output contract. This is the gate
 * untrusted live-model JSON passes through before the UI ever sees it, so
 * every rejection path is tested, not just the happy path.
 */
import { describe, expect, it } from 'vitest'
import { validateAnalystOutput } from '../../src/analyst/schema'

function validOutput(): unknown {
  return {
    headline: 'Right-flick overflick found.',
    findings: [{ metricId: 'bias.stage1.right', text: 'right-flick bias: slight-overflick', severity: 'notice' }],
    diagnosis: [{ cause: 'right-flick overflick', type: 'sensitivity', evidence: 'gain.stage1.right slope=0.08' }],
    corrections: [{ action: 'Reduce cm/360 speed.', why: 'overflick', howToPractice: 'Stage 1 ladder', expectedEffect: 'error trends to zero' }],
    recommendation: null,
    requestedData: [{ stage: 'stage9', trials: 4, reason: 'AB validation' }]
  }
}

describe('validateAnalystOutput', () => {
  it('accepts a well-formed output with a null recommendation', () => {
    expect(() => validateAnalystOutput(validOutput())).not.toThrow()
  })

  it('accepts a well-formed Recommendation object', () => {
    const out = validOutput() as Record<string, unknown>
    out.recommendation = {
      dpi: 800,
      sens: 0.4,
      edpi: 320,
      exactCm360: 30,
      requestedCm360: 30,
      roundingDeltaCm: 0,
      adsMult: 1,
      scopedMult: 1,
      scopeModel: { kind: 'A' },
      confidence: 'high',
      evidenceMetrics: [{ metricId: 'solver.pooled.gain', text: 'pooled gain 0.01' }],
      limitations: [],
      nextSteps: ['enter in Valorant']
    }
    expect(() => validateAnalystOutput(out)).not.toThrow()
  })

  it('rejects a non-object', () => {
    expect(() => validateAnalystOutput('not an object')).toThrow(/must be an object/)
  })

  it('rejects an unexpected top-level key', () => {
    const out = validOutput() as Record<string, unknown>
    out.extraProse = 'the model added free text here'
    expect(() => validateAnalystOutput(out)).toThrow(/unexpected top-level key/)
  })

  it('rejects a missing headline', () => {
    const out = validOutput() as Record<string, unknown>
    delete out.headline
    expect(() => validateAnalystOutput(out)).toThrow(/headline/)
  })

  it('rejects an invalid finding severity', () => {
    const out = validOutput() as Record<string, unknown>
    ;(out.findings as unknown[])[0] = { metricId: 'x', text: 'y', severity: 'critical' }
    expect(() => validateAnalystOutput(out)).toThrow(/severity/)
  })

  it('rejects an invalid diagnosis type', () => {
    const out = validOutput() as Record<string, unknown>
    ;(out.diagnosis as unknown[])[0] = { cause: 'x', type: 'mystery', evidence: 'y' }
    expect(() => validateAnalystOutput(out)).toThrow(/type/)
  })

  it('rejects a negative requestedData.trials', () => {
    const out = validOutput() as Record<string, unknown>
    ;(out.requestedData as unknown[])[0] = { stage: 'stage1', trials: -1, reason: 'x' }
    expect(() => validateAnalystOutput(out)).toThrow(/trials/)
  })

  it('rejects a recommendation with a bad scopeModel kind', () => {
    const out = validOutput() as Record<string, unknown>
    out.recommendation = {
      dpi: 800,
      sens: 0.4,
      edpi: 320,
      exactCm360: 30,
      requestedCm360: 30,
      roundingDeltaCm: 0,
      adsMult: 1,
      scopedMult: 1,
      scopeModel: { kind: 'Z' },
      confidence: 'high',
      evidenceMetrics: [],
      limitations: [],
      nextSteps: []
    }
    expect(() => validateAnalystOutput(out)).toThrow(/kind/)
  })

  it('rejects a recommendation with an invalid confidence level', () => {
    const out = validOutput() as Record<string, unknown>
    out.recommendation = {
      dpi: 800,
      sens: 0.4,
      edpi: 320,
      exactCm360: 30,
      requestedCm360: 30,
      roundingDeltaCm: 0,
      adsMult: 1,
      scopedMult: 1,
      scopeModel: null,
      confidence: 'certain',
      evidenceMetrics: [],
      limitations: [],
      nextSteps: []
    }
    expect(() => validateAnalystOutput(out)).toThrow(/confidence/)
  })
})
