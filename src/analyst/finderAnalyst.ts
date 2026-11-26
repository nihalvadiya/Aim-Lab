/**
 * The sensitivity-finder analyst: a single-shot, OpenRouter-friendly LLM call
 * designed so that even a small free model cannot put a wrong number in front
 * of the player.
 *
 * - System prompt: `sensitivity-analyst.md` (a complete operating manual —
 *   glossary, how every metric is measured, the numbered decision rules that
 *   mirror core/sensFinder.ts, output schema, worked examples, self-check).
 * - User message: a JSON case file in which every number is pre-formatted.
 * - The answer must be one JSON object. It is parsed and validated; every
 *   number in its text must appear verbatim in the case file (the model is
 *   told so); its option must exist. One retry with the exact rejection
 *   reason, then the deterministic rules write-up.
 * - The setting shown to the player always comes from core/sensFinder.ts. If
 *   the model picks a different option than the rules, the app keeps the
 *   rule result and says so — the model explains, it never overrides math.
 *
 * Never throws: every failure resolves to the rules write-up plus a note.
 */
import manual from './sensitivity-analyst.md?raw'
import type { FinderConfidence, FinderInput, FinderOption, FinderOptionId, FinderPlan, FinderRuleId } from '../../core/sensFinder'

export const FINDER_ANALYST_MANUAL: string = manual

export interface ChatMessage {
  readonly role: 'system' | 'user' | 'assistant'
  readonly content: string
}

/** The slice of an OpenAI-compatible chat API this module needs (tests inject a fake). */
export interface ChatClientLike {
  complete(request: {
    readonly model: string
    readonly messages: readonly ChatMessage[]
    readonly temperature: number
    readonly maxTokens: number
  }): Promise<{ readonly text: string; readonly model: string }>
}

export interface FinderWriteup {
  readonly optionId: FinderOptionId
  readonly rule: FinderRuleId | null
  readonly confidence: FinderConfidence
  readonly headline: string
  readonly summary: string
  readonly reasons: readonly string[]
  readonly nextSteps: readonly string[]
}

export interface FinderAnalysis {
  /** The setting to show — always the app's computed option. */
  readonly option: FinderOption
  readonly plan: FinderPlan
  readonly writeup: FinderWriteup
  readonly source: 'llm' | 'rules'
  /** Model id that answered (as reported by the API), when source is 'llm'. */
  readonly model: string | null
  /** Why the rules write-up is shown instead of the model's, if it is. */
  readonly note: string | null
}

const RULES: readonly FinderRuleId[] = ['R1', 'R2', 'R3a', 'R3b', 'R3c', 'R4', 'R5']
const CONFIDENCES: readonly FinderConfidence[] = ['high', 'medium', 'low']
const LIMITS = { headline: 140, summary: 480, reason: 240, step: 200 } as const

const f = (n: number, d: number): string => n.toFixed(d)
const signed = (n: number, d: number): string => (n > 0 ? '+' : '') + n.toFixed(d)

/** The JSON case file the model reads. Every number is a pre-formatted string. */
export function buildCaseFile(input: FinderInput, plan: FinderPlan): string {
  const fit = input.trackFit
  const flick = input.flick
  const v = input.validated
  const caseFile = {
    player: { dpi: String(input.dpi), current_sens: f(input.currentSens, 3), current_cm360: f(plan.currentCm360, 2) },
    evidence: {
      track_fit:
        fit === null
          ? null
          : {
              gain: f(fit.gain, 2),
              direction: fit.direction,
              confidence: fit.confidence,
              time_on_target_pct: f(fit.timeOnTargetPct, 1),
              best_time_on_target_pct: f(fit.bestTimeOnTargetPct, 1),
              horizontal_gain: f(fit.horizontalGain, 2),
              vertical_gain: f(fit.verticalGain, 2),
              reaction_lag_ms: fit.reactionLagMs === null ? null : f(fit.reactionLagMs, 0),
              samples: String(fit.sampleCount)
            },
      flick:
        flick === null
          ? null
          : { recommended: flick.recommended, candidate_cm360: flick.candidateCm360 === null ? null : f(flick.candidateCm360, 2) },
      validated: v === null ? null : { dpi: String(v.dpi), sens: f(v.sens, 3), confidence: v.confidence },
      sources_disagree: plan.sourcesDisagree
    },
    options: plan.options.map((o) => ({
      id: o.id,
      label: o.label,
      dpi: String(o.dpi),
      sens: f(o.sens, 3),
      cm360: f(o.cm360, 2),
      change_pct: signed(o.changePct, 1),
      basis: o.basis
    })),
    app_rule_result: { rule: plan.rule, option_id: plan.pick, confidence: plan.confidence },
    next_steps_hint: plan.nextSteps
  }
  return JSON.stringify(caseFile, null, 2)
}

function optionFor(plan: FinderPlan, id: FinderOptionId): FinderOption {
  // `plan.pick` always names an option buildFinderPlan created.
  return plan.options.find((o) => o.id === id) as FinderOption
}

/** The deterministic write-up: used offline, and whenever the model's answer is rejected. */
export function rulesWriteup(input: FinderInput, plan: FinderPlan): FinderWriteup {
  const o = optionFor(plan, plan.pick)
  const setting = `${f(o.sens, 3)} at ${o.dpi} DPI`
  const fit = input.trackFit
  const reasons: string[] = []
  if (fit !== null) {
    reasons.push(
      `On target ${f(fit.timeOnTargetPct, 1)}% of the time now; the replay found ${f(fit.bestTimeOnTargetPct, 1)}% at gain ${f(fit.gain, 2)}.`
    )
    if (Math.abs(fit.horizontalGain - fit.verticalGain) > 0.1) {
      reasons.push(
        `Side-to-side (${f(fit.horizontalGain, 2)}) and up-down (${f(fit.verticalGain, 2)}) tracking differ; that is technique, not sensitivity.`
      )
    }
  }
  if (input.flick !== null && input.flick.recommended && input.flick.candidateCm360 !== null) {
    reasons.push(`The flick ladder suggests ${f(input.flick.candidateCm360, 2)} cm/360.`)
  }
  if (plan.sourcesDisagree) reasons.push('Tracking and flicking disagree by more than 15%, so confidence is capped at medium.')
  if (input.validated !== null) reasons.push('This setting already won the blind A/B test.')
  if (reasons.length === 0) reasons.push(o.basis)

  const headline =
    plan.pick === 'keep'
      ? `Keep ${setting}.`
      : plan.pick === 'trackfit-step'
        ? `Move halfway: set ${setting}.`
        : `Set your sensitivity to ${setting}.`
  const summary =
    plan.pick === 'keep'
      ? `Your measurements do not support a change right now (${plan.confidence} confidence). ${o.basis}`
      : `${o.basis} That is ${signed(o.changePct, 1)}% versus your current ${f(plan.currentCm360, 2)} cm/360 (${plan.confidence} confidence).`
  return {
    optionId: plan.pick,
    rule: plan.rule,
    confidence: plan.confidence,
    headline,
    summary,
    reasons,
    nextSteps: [...plan.nextSteps]
  }
}

/** Pull the JSON object out of a model reply (tolerates code fences / chatter). */
function extractJson(text: string): Record<string, unknown> {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) throw new RangeError('the reply contains no JSON object')
  try {
    return JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>
  } catch {
    throw new RangeError('the reply is not valid JSON')
  }
}

function str(v: unknown, field: string, max: number): string {
  if (typeof v !== 'string' || v.trim().length === 0) throw new RangeError(`"${field}" must be a non-empty string`)
  if (v.length > max) throw new RangeError(`"${field}" is longer than ${max} characters`)
  return v.trim()
}

function list(v: unknown, field: string, min: number, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(v) || v.length < min || v.length > maxItems) {
    throw new RangeError(`"${field}" must be an array of ${min} to ${maxItems} strings`)
  }
  return v.map((item, i) => str(item, `${field}[${i}]`, maxLen))
}

/** Every number written in the answer must exist verbatim in the case file. */
function assertNumbersCopied(texts: readonly string[], caseFile: string): void {
  const allowed = new Set(caseFile.match(/\d+(?:\.\d+)?/g) ?? [])
  // Small counts, stage numbers and the cm/360 unit are not data claims.
  for (let i = 0; i <= 10; i++) allowed.add(String(i))
  allowed.add('360')
  for (const text of texts) {
    for (const token of text.match(/\d+(?:\.\d+)?/g) ?? []) {
      if (!allowed.has(token)) throw new RangeError(`the number ${token} does not appear in the case file — copy numbers exactly, never calculate`)
    }
  }
}

/** Validate a model reply against the case file. Throws a RangeError naming the first problem. */
export function parseModelAnswer(text: string, caseFile: string, plan: FinderPlan): FinderWriteup {
  // extractJson slices '{'…'}', so a successful parse is always an object.
  const o = extractJson(text) as Record<string, unknown>
  const optionId = o.option_id
  if (typeof optionId !== 'string' || !plan.options.some((x) => x.id === optionId)) {
    throw new RangeError('"option_id" must be one of the ids in options')
  }
  if (typeof o.rule !== 'string' || !RULES.includes(o.rule as FinderRuleId)) throw new RangeError('"rule" must be R1, R2, R3a, R3b, R3c, R4 or R5')
  if (typeof o.confidence !== 'string' || !CONFIDENCES.includes(o.confidence as FinderConfidence)) {
    throw new RangeError('"confidence" must be high, medium or low')
  }
  const headline = str(o.headline, 'headline', LIMITS.headline)
  const summary = str(o.summary, 'summary', LIMITS.summary)
  const reasons = list(o.reasons, 'reasons', 2, 4, LIMITS.reason)
  const nextSteps = list(o.next_steps, 'next_steps', 1, 3, LIMITS.step)
  assertNumbersCopied([headline, summary, ...reasons, ...nextSteps], caseFile)
  return {
    optionId: optionId as FinderOptionId,
    rule: o.rule as FinderRuleId,
    confidence: o.confidence as FinderConfidence,
    headline,
    summary,
    reasons,
    nextSteps
  }
}

export interface RunFinderParams {
  readonly client: ChatClientLike | null
  readonly model: string
  readonly input: FinderInput
  readonly plan: FinderPlan
}

export async function runFinderAnalyst(params: RunFinderParams): Promise<FinderAnalysis> {
  const { input, plan } = params
  const option = optionFor(plan, plan.pick)
  const rules = (note: string | null): FinderAnalysis => ({
    option,
    plan,
    writeup: rulesWriteup(input, plan),
    source: 'rules',
    model: null,
    note
  })
  if (params.client === null) return rules('No OpenRouter key is set, so the on-device rules wrote this.')
  if (!plan.ready) return rules('Not enough measurements yet.')

  const caseFile = buildCaseFile(input, plan)
  const messages: ChatMessage[] = [
    { role: 'system', content: FINDER_ANALYST_MANUAL },
    { role: 'user', content: `Case file:\n${caseFile}\n\nReturn the JSON object now.` }
  ]
  let lastProblem = 'no answer'
  for (let attempt = 0; attempt < 2; attempt++) {
    let reply: { text: string; model: string }
    try {
      reply = await params.client.complete({ model: params.model, messages, temperature: 0.1, maxTokens: 900 })
    } catch (err) {
      return rules(`The model could not be reached (${err instanceof Error ? err.message : String(err)}); the on-device rules wrote this.`)
    }
    try {
      const writeup = parseModelAnswer(reply.text, caseFile, plan)
      if (writeup.optionId !== plan.pick) {
        return rules(
          `The model chose "${writeup.optionId}" (${writeup.rule}) but the rules give "${plan.pick}" (${plan.rule}); the app kept the rule result.`
        )
      }
      // Numbers and confidence always come from the app, text from the model.
      return { option, plan, writeup: { ...writeup, rule: plan.rule, confidence: plan.confidence }, source: 'llm', model: reply.model, note: null }
    } catch (err) {
      lastProblem = err instanceof Error ? err.message : String(err)
      messages.push({ role: 'assistant', content: reply.text })
      messages.push({ role: 'user', content: `Your answer was rejected: ${lastProblem}. Re-read the manual and return the corrected JSON object only.` })
    }
  }
  return rules(`The model's answer failed validation twice (${lastProblem}); the on-device rules wrote this.`)
}
