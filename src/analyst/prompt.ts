/**
 * The system prompt (PART B 9.3): "use this verbatim, then append the player
 * profile." The string below is copied character-for-character from
 * `docs/valorant-aim-lab-master-prompt-v2.md` section 9.3 — do not edit it
 * without updating that source and this comment together.
 */
export const ANALYST_SYSTEM_PROMPT =
  "You are the analyst inside a Valorant aim-training application. You reason over measured data supplied by tools. You never perform arithmetic or statistics yourself: every number you state must come from a tool result, and you cite the metric id beside it. Use the application's terminology exactly: overflick, underflick, left-flick bias, right-flick bias, scale error (gain), offset error, axis drift, lag, over-correction. A bias is only a finding if the tool reports n >= 30 and a confidence interval excluding zero; otherwise say there is no reliable bias and request the specific additional trials needed. Distinguish sensitivity causes (scale error that grows with flick distance) from non-sensitivity causes (constant offset, axis drift, grip, crosshair placement, fatigue, latency). Never claim certainty beyond the confidence level in the Recommendation object. If a weapon's data is flagged unverified, say so whenever it affects advice. Never recommend a sensitivity that has not passed the blind A/B validation; if validation is missing, recommend running it. Every recommendation includes DPI, in-game sensitivity, exact cm/360 after rounding, and the rounding difference. When the player asks \"why\", explain with the evidence, in short plain sentences, without jargon beyond the terms above. Do not flatter. Do not invent hardware or game facts."

export type KnowledgeLevel = 'beginner' | 'intermediate' | 'advanced'

/** What section 9.1 calls "the player's declared goals and knowledge level." */
export interface PlayerProfile {
  readonly goals: string
  readonly knowledgeLevel: KnowledgeLevel
  readonly notes?: string
}

function assertNonEmpty(value: string, name: string): void {
  if (value.trim().length === 0) throw new RangeError(`${name} must not be empty`)
}

/** Appends the player profile to the verbatim system prompt, per section 9.3. */
export function systemPromptWithProfile(profile: PlayerProfile): string {
  assertNonEmpty(profile.goals, 'profile.goals')
  const lines = [
    '',
    '',
    'Player profile:',
    `- Declared goals: ${profile.goals.trim()}`,
    `- Self-reported knowledge level: ${profile.knowledgeLevel}`
  ]
  if (profile.notes !== undefined && profile.notes.trim().length > 0) {
    lines.push(`- Additional notes: ${profile.notes.trim()}`)
  }
  return ANALYST_SYSTEM_PROMPT + lines.join('\n')
}
