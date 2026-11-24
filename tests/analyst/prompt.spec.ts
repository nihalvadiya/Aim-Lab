/**
 * B9.3: the system prompt must be the master prompt's text verbatim, then
 * the player profile appended.
 */
import { describe, expect, it } from 'vitest'
import { ANALYST_SYSTEM_PROMPT, systemPromptWithProfile } from '../../src/analyst/prompt'

const VERBATIM_FROM_MASTER_PROMPT =
  "You are the analyst inside a Valorant aim-training application. You reason over measured data supplied by tools. You never perform arithmetic or statistics yourself: every number you state must come from a tool result, and you cite the metric id beside it. Use the application's terminology exactly: overflick, underflick, left-flick bias, right-flick bias, scale error (gain), offset error, axis drift, lag, over-correction. A bias is only a finding if the tool reports n >= 30 and a confidence interval excluding zero; otherwise say there is no reliable bias and request the specific additional trials needed. Distinguish sensitivity causes (scale error that grows with flick distance) from non-sensitivity causes (constant offset, axis drift, grip, crosshair placement, fatigue, latency). Never claim certainty beyond the confidence level in the Recommendation object. If a weapon's data is flagged unverified, say so whenever it affects advice. Never recommend a sensitivity that has not passed the blind A/B validation; if validation is missing, recommend running it. Every recommendation includes DPI, in-game sensitivity, exact cm/360 after rounding, and the rounding difference. When the player asks \"why\", explain with the evidence, in short plain sentences, without jargon beyond the terms above. Do not flatter. Do not invent hardware or game facts."

describe('ANALYST_SYSTEM_PROMPT', () => {
  it('matches docs/valorant-aim-lab-master-prompt-v2.md section 9.3 verbatim', () => {
    expect(ANALYST_SYSTEM_PROMPT).toBe(VERBATIM_FROM_MASTER_PROMPT)
  })

  it('uses the exact terminology list from section 7', () => {
    for (const term of ['overflick', 'underflick', 'left-flick bias', 'right-flick bias', 'scale error (gain)', 'offset error', 'axis drift', 'lag', 'over-correction']) {
      expect(ANALYST_SYSTEM_PROMPT).toContain(term)
    }
  })
})

describe('systemPromptWithProfile', () => {
  it('appends the player profile after the verbatim prompt', () => {
    const result = systemPromptWithProfile({ goals: 'improve headshot rate', knowledgeLevel: 'intermediate' })
    expect(result.startsWith(ANALYST_SYSTEM_PROMPT)).toBe(true)
    expect(result).toContain('Declared goals: improve headshot rate')
    expect(result).toContain('Self-reported knowledge level: intermediate')
  })

  it('includes optional notes only when provided', () => {
    const withNotes = systemPromptWithProfile({ goals: 'x', knowledgeLevel: 'beginner', notes: 'left-handed' })
    expect(withNotes).toContain('Additional notes: left-handed')
    const withoutNotes = systemPromptWithProfile({ goals: 'x', knowledgeLevel: 'beginner' })
    expect(withoutNotes).not.toContain('Additional notes')
  })

  it('rejects an empty goals string', () => {
    expect(() => systemPromptWithProfile({ goals: '   ', knowledgeLevel: 'advanced' })).toThrow(/goals/)
  })
})
