import { describe, expect, it } from 'vitest'
import {
  FINDER_ANALYST_MANUAL,
  buildCaseFile,
  parseModelAnswer,
  rulesWriteup,
  runFinderAnalyst,
  type ChatClientLike,
  type ChatMessage
} from '../../src/analyst/finderAnalyst'
import { buildFinderPlan, type FinderInput } from '../../core/sensFinder'
import { cmPer360 } from '../../core/sensitivity'

const input: FinderInput = {
  dpi: 800,
  currentSens: 0.35,
  trackFit: {
    gain: 1.1,
    confidence: 'high',
    direction: 'raise',
    timeOnTargetPct: 41.24,
    bestTimeOnTargetPct: 52.81,
    horizontalGain: 1.11,
    verticalGain: 1.06,
    reactionLagMs: 130,
    sampleCount: 9000
  },
  flick: null,
  validated: null
}
const plan = buildFinderPlan(input)
const caseFile = buildCaseFile(input, plan)
const chosen = plan.options.find((o) => o.id === plan.pick)!

function answer(over: Record<string, unknown> = {}): string {
  return JSON.stringify({
    option_id: 'trackfit',
    rule: 'R3c',
    confidence: 'high',
    headline: `Set your sensitivity to ${chosen.sens.toFixed(3)} at 800 DPI.`,
    summary: 'On target 41.2% now versus 52.8% at the chosen sensitivity.',
    reasons: ['On target 41.2% now versus 52.8%.', 'Gain 1.10 means your current sensitivity is a little slow.'],
    next_steps: ['Confirm it with the Blind A/B test (Stage 9).'],
    ...over
  })
}

function fakeClient(replies: Array<string | Error>): ChatClientLike & { calls: ChatMessage[][] } {
  const calls: ChatMessage[][] = []
  return {
    calls,
    async complete(req) {
      calls.push([...req.messages])
      const next = replies.shift()
      if (next instanceof Error) throw next
      return { text: next ?? '', model: 'test/model:free' }
    }
  }
}

describe('the operating manual', () => {
  it('documents exactly the rules the code applies', () => {
    for (const rule of ['R1', 'R2', 'R3a', 'R3b', 'R3c', 'R4', 'R5']) expect(FINDER_ANALYST_MANUAL).toContain(`**${rule}**`)
    for (const id of ['keep', 'trackfit', 'trackfit-step', 'flick', 'blend', 'validated']) expect(FINDER_ANALYST_MANUAL).toContain(`\`${id}\``)
  })

  it('uses correct numbers in its worked example (a weak model may copy them)', () => {
    expect(FINDER_ANALYST_MANUAL).toContain(`"current_cm360": "${cmPer360(800, 0.35).toFixed(2)}"`)
    expect(FINDER_ANALYST_MANUAL).toContain(`"cm360": "${cmPer360(800, 0.385).toFixed(2)}"`)
  })
})

describe('buildCaseFile', () => {
  it('pre-formats every number and carries the rule result', () => {
    const c = JSON.parse(caseFile)
    expect(c.player.current_sens).toBe('0.350')
    expect(c.evidence.track_fit.time_on_target_pct).toBe('41.2')
    expect(c.options.find((o: { id: string }) => o.id === 'trackfit').sens).toBe(chosen.sens.toFixed(3))
    expect(c.app_rule_result).toEqual({ rule: 'R3c', option_id: 'trackfit', confidence: 'high' })
  })

  it('handles flick / validated / missing lag', () => {
    const other: FinderInput = {
      ...input,
      trackFit: { ...input.trackFit!, reactionLagMs: null },
      flick: { recommended: true, candidateCm360: null },
      validated: { dpi: 800, sens: 0.4, confidence: 'medium' }
    }
    const c = JSON.parse(buildCaseFile(other, buildFinderPlan(other)))
    expect(c.evidence.track_fit.reaction_lag_ms).toBeNull()
    expect(c.evidence.flick.candidate_cm360).toBeNull()
    expect(c.evidence.validated.sens).toBe('0.400')
    const none = JSON.parse(buildCaseFile({ ...input, trackFit: null }, buildFinderPlan({ ...input, trackFit: null })))
    expect(none.evidence.track_fit).toBeNull()
  })
})

describe('parseModelAnswer', () => {
  it('accepts a correct answer, even inside code fences', () => {
    const w = parseModelAnswer('```json\n' + answer() + '\n```', caseFile, plan)
    expect(w.optionId).toBe('trackfit')
    expect(w.reasons).toHaveLength(2)
  })

  it('rejects invented numbers, unknown options and broken shapes', () => {
    expect(() => parseModelAnswer(answer({ summary: 'You should go to 0.391 sens.' }), caseFile, plan)).toThrow(/0\.391/)
    expect(() => parseModelAnswer(answer({ option_id: 'magic' }), caseFile, plan)).toThrow(/option_id/)
    expect(() => parseModelAnswer(answer({ rule: 'R9' }), caseFile, plan)).toThrow(/rule/)
    expect(() => parseModelAnswer(answer({ confidence: 'certain' }), caseFile, plan)).toThrow(/confidence/)
    expect(() => parseModelAnswer(answer({ headline: 'x'.repeat(141) }), caseFile, plan)).toThrow(/headline/)
    expect(() => parseModelAnswer(answer({ headline: '' }), caseFile, plan)).toThrow(/headline/)
    expect(() => parseModelAnswer(answer({ reasons: ['only one'] }), caseFile, plan)).toThrow(/reasons/)
    expect(() => parseModelAnswer(answer({ next_steps: 'not a list' }), caseFile, plan)).toThrow(/next_steps/)
    expect(() => parseModelAnswer('no json here', caseFile, plan)).toThrow(/no JSON/)
    expect(() => parseModelAnswer('{not: valid}', caseFile, plan)).toThrow(/valid JSON/)
  })
})

describe('runFinderAnalyst', () => {
  it('uses the model text with the app’s numbers and confidence', async () => {
    const client = fakeClient([answer({ confidence: 'medium' })])
    const r = await runFinderAnalyst({ client, model: 'm', input, plan })
    expect(r.source).toBe('llm')
    expect(r.model).toBe('test/model:free')
    expect(r.option.sens).toBe(chosen.sens)
    expect(r.writeup.confidence).toBe('high')
    expect(client.calls[0]?.[0]?.content).toBe(FINDER_ANALYST_MANUAL)
  })

  it('retries once with the exact rejection reason, then succeeds', async () => {
    const client = fakeClient([answer({ summary: 'Try 0.999.' }), answer()])
    const r = await runFinderAnalyst({ client, model: 'm', input, plan })
    expect(r.source).toBe('llm')
    expect(client.calls[1]?.at(-1)?.content).toMatch(/0\.999 does not appear/)
  })

  it('falls back to the rules after two bad answers', async () => {
    const r = await runFinderAnalyst({ client: fakeClient(['nope', 'still nope']), model: 'm', input, plan })
    expect(r.source).toBe('rules')
    expect(r.note).toMatch(/failed validation twice/)
    expect(r.writeup).toEqual(rulesWriteup(input, plan))
  })

  it('keeps the rule result when the model picks a different option', async () => {
    const r = await runFinderAnalyst({ client: fakeClient([answer({ option_id: 'keep', rule: 'R5' })]), model: 'm', input, plan })
    expect(r.source).toBe('rules')
    expect(r.option.id).toBe('trackfit')
    expect(r.note).toMatch(/kept the rule result/)
  })

  it('never throws on network errors, a missing key or missing data', async () => {
    expect((await runFinderAnalyst({ client: fakeClient([new Error('offline')]), model: 'm', input, plan })).note).toMatch(/offline/)
    expect((await runFinderAnalyst({ client: null, model: 'm', input, plan })).note).toMatch(/No OpenRouter key/)
    const empty = buildFinderPlan({ ...input, trackFit: null })
    expect((await runFinderAnalyst({ client: fakeClient([]), model: 'm', input: { ...input, trackFit: null }, plan: empty })).note).toMatch(
      /Not enough/
    )
  })
})

describe('rulesWriteup', () => {
  it('writes every pick type in plain language', () => {
    const keep = buildFinderPlan({ ...input, trackFit: { ...input.trackFit!, confidence: 'low' } })
    expect(rulesWriteup(input, keep).headline).toMatch(/^Keep /)
    const stepIn = { ...input, trackFit: { ...input.trackFit!, gain: 1.4, horizontalGain: 1.4, verticalGain: 1.1 } }
    const step = rulesWriteup(stepIn, buildFinderPlan(stepIn))
    expect(step.headline).toMatch(/^Move halfway/)
    expect(step.reasons.join(' ')).toMatch(/technique/)
    const both: FinderInput = { ...input, flick: { recommended: true, candidateCm360: cmPer360(800, 0.35) * 1.4 } }
    expect(rulesWriteup(both, buildFinderPlan(both)).reasons.join(' ')).toMatch(/disagree/)
    const validated: FinderInput = { ...input, validated: { dpi: 800, sens: 0.4, confidence: 'high' } }
    expect(rulesWriteup(validated, buildFinderPlan(validated)).reasons.join(' ')).toMatch(/blind A\/B/)
    const flickOnly: FinderInput = { ...input, trackFit: null, flick: { recommended: true, candidateCm360: 44 } }
    expect(rulesWriteup(flickOnly, buildFinderPlan(flickOnly)).headline).toMatch(/^Set your sensitivity/)
    const nothing: FinderInput = { ...input, trackFit: null }
    expect(rulesWriteup(nothing, buildFinderPlan(nothing)).reasons.length).toBeGreaterThan(0)
  })
})
