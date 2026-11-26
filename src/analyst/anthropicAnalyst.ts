/**
 * The live Anthropic analyst (PART B 2, PART D E17). Runs ONLY from the main
 * process — the renderer never sees the API key (`src/main/keychain.ts`
 * reads it) and never calls this module directly; it goes through IPC to a
 * main-process handler that calls `runAnthropicAnalyst`.
 *
 * E17 constraints this module enforces:
 * - "send only compact computed summaries (never raw per-event streams)":
 *   the caller supplies `initialSummary`, a short string built from tool
 *   outputs, not a trial-by-trial dump.
 * - "call it once per completed block or stage and once for the final
 *   verdict (not per trial)": enforced by the caller's call sites, not here
 *   (this module makes exactly one top-level analysis per invocation).
 * - "cache identical requests": an in-memory cache keyed on the full request
 *   seed (model + profile + summary); a second identical call never re-hits
 *   the network.
 * - cost cap: `checkCap` is consulted before the first network call; a
 *   capped or failing call never throws out to the UI — the caller
 *   (`src/main/index.ts`'s IPC handler) always has a non-null
 *   `OfflineAnalystInput` to fall back to.
 *
 * The model is never trusted to self-report valid JSON: its final answer is
 * a forced tool call (`submit_analysis`) whose `input` is validated by
 * `schema.ts#validateAnalystOutput` before this function returns it.
 */
import type { AnalystDataSource } from './dataSource'
import { ANALYST_SYSTEM_PROMPT, systemPromptWithProfile, type PlayerProfile } from './prompt'
import { validateAnalystOutput, type AnalystOutput } from './schema'
import * as tools from './tools'
import { type AnalystModelId, type CapCheck, type CostTrackerState, checkCap } from './costTracker'

/** Narrow structural slice of `Anthropic.Messages.create` — lets tests inject a fake client
 * without depending on the full SDK type surface; the real `@anthropic-ai/sdk` client satisfies this. */
export interface AnthropicClientLike {
  messages: {
    create(params: {
      model: string
      max_tokens: number
      system: string
      messages: readonly AnthropicMessage[]
      tools: readonly AnthropicToolDef[]
    }): Promise<AnthropicMessageResult>
  }
}

export interface AnthropicToolDef {
  readonly name: string
  readonly description: string
  readonly input_schema: Record<string, unknown>
}

export interface AnthropicContentBlock {
  readonly type: string
  readonly text?: string
  readonly id?: string
  readonly name?: string
  readonly input?: unknown
}

export interface AnthropicMessage {
  readonly role: 'user' | 'assistant'
  readonly content: string | readonly AnthropicContentBlock[] | readonly ToolResultBlock[]
}

export interface ToolResultBlock {
  readonly type: 'tool_result'
  readonly tool_use_id: string
  readonly content: string
}

export interface AnthropicMessageResult {
  readonly content: readonly AnthropicContentBlock[]
  readonly stop_reason: string | null
  readonly usage: { readonly input_tokens: number | null; readonly output_tokens: number }
}

const TOOL_DEFS: readonly AnthropicToolDef[] = [
  { name: 'get_session_summary', description: 'Summary of all stored stage runs, the locked hardware profile, and the most recent recommendation result.', input_schema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'get_stage_metrics', description: 'Aggregate metrics (hit rate, bias, gain fit, composite) for the most recent run of a stage.', input_schema: { type: 'object', properties: { stage: { type: 'string' } }, required: ['stage'], additionalProperties: false } },
  { name: 'get_directional_bias', description: 'Pooled left/right flick bias for a stage, optionally filtered to one distance in metres.', input_schema: { type: 'object', properties: { stage: { type: 'string' }, direction: { type: 'string', enum: ['left', 'right'] }, distanceM: { type: 'number' } }, required: ['stage', 'direction'], additionalProperties: false } },
  { name: 'run_solver_update', description: 'The deterministic B8.2 base-sensitivity candidate update for a stage, from the locked DPI/current sensitivity.', input_schema: { type: 'object', properties: { stage: { type: 'string' } }, required: ['stage'], additionalProperties: false } },
  { name: 'compute_sens', description: 'Convert a target cm/360 at a given DPI to an in-game sensitivity value.', input_schema: { type: 'object', properties: { dpi: { type: 'number' }, cm360: { type: 'number' } }, required: ['dpi', 'cm360'], additionalProperties: false } },
  { name: 'best_dpi_candidates', description: 'Ranked DPI/sensitivity candidates that hit a target cm/360 with the least rounding error.', input_schema: { type: 'object', properties: { cm360: { type: 'number' } }, required: ['cm360'], additionalProperties: false } },
  { name: 'get_weapon_spec', description: 'The stored spec for one weapon, including which fields are flagged unverified.', input_schema: { type: 'object', properties: { weapon: { type: 'string' } }, required: ['weapon'], additionalProperties: false } },
  { name: 'get_hardware_profile', description: "The player's locked hardware profile from Stage 0.", input_schema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'get_trial_replay', description: 'One trial\'s full recorded metrics, by id ("<runId>#<trialIndex>").', input_schema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false } },
  { name: 'compare_sessions', description: 'Side-by-side metrics and precomputed deltas for two stored runs.', input_schema: { type: 'object', properties: { a: { type: 'string' }, b: { type: 'string' } }, required: ['a', 'b'], additionalProperties: false } }
]

/** Mirrors `schema.ts#AnalystOutput` as a JSON Schema the model's final answer must match. */
const SUBMIT_ANALYSIS_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    headline: { type: 'string' },
    findings: { type: 'array', items: { type: 'object', properties: { metricId: { type: 'string' }, text: { type: 'string' }, severity: { type: 'string', enum: ['info', 'notice', 'warning'] } }, required: ['metricId', 'text', 'severity'] } },
    diagnosis: { type: 'array', items: { type: 'object', properties: { cause: { type: 'string' }, type: { type: 'string', enum: ['sensitivity', 'technique', 'hardware', 'fatigue', 'data'] }, evidence: { type: 'string' } }, required: ['cause', 'type', 'evidence'] } },
    corrections: { type: 'array', items: { type: 'object', properties: { action: { type: 'string' }, why: { type: 'string' }, howToPractice: { type: 'string' }, expectedEffect: { type: 'string' } }, required: ['action', 'why', 'howToPractice', 'expectedEffect'] } },
    recommendation: { type: ['object', 'null'] },
    requestedData: { type: 'array', items: { type: 'object', properties: { stage: { type: 'string' }, trials: { type: 'integer' }, reason: { type: 'string' } }, required: ['stage', 'trials', 'reason'] } }
  },
  required: ['headline', 'findings', 'diagnosis', 'corrections', 'recommendation', 'requestedData'],
  additionalProperties: false
}

const SUBMIT_ANALYSIS_TOOL: AnthropicToolDef = {
  name: 'submit_analysis',
  description: 'Submit the final analysis. Call this exactly once, as the last step, with the complete B9.4 schema.',
  input_schema: SUBMIT_ANALYSIS_SCHEMA
}

function dispatchTool(dataSource: AnalystDataSource, name: string, input: unknown): unknown {
  const args = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>
  switch (name) {
    case 'get_session_summary':
      return tools.getSessionSummary(dataSource)
    case 'get_stage_metrics':
      return tools.getStageMetrics(dataSource, String(args.stage))
    case 'get_directional_bias':
      return tools.getDirectionalBias(dataSource, String(args.stage), args.direction === 'left' ? 'left' : 'right', typeof args.distanceM === 'number' ? args.distanceM : undefined)
    case 'run_solver_update':
      return tools.runSolverUpdate(dataSource, String(args.stage))
    case 'compute_sens':
      return tools.computeSens(Number(args.dpi), Number(args.cm360))
    case 'best_dpi_candidates':
      return tools.bestDpiCandidates(Number(args.cm360))
    case 'get_weapon_spec':
      return tools.getWeaponSpec(dataSource, String(args.weapon))
    case 'get_hardware_profile':
      return tools.getHardwareProfile(dataSource)
    case 'get_trial_replay':
      return tools.getTrialReplay(dataSource, String(args.id))
    case 'compare_sessions':
      return tools.compareSessions(dataSource, String(args.a), String(args.b))
    default:
      return { ok: false, data: null, reason: `unknown tool "${name}"` }
  }
}

export interface AnthropicAnalystParams {
  readonly client: AnthropicClientLike
  readonly model: AnalystModelId
  readonly profile: PlayerProfile
  readonly dataSource: AnalystDataSource
  /** A compact, already-computed summary (E17) that seeds the first user turn — never a raw per-event dump. */
  readonly initialSummary: string
  readonly maxToolTurns?: number
}

const responseCache = new Map<string, AnalystOutput>()

export function clearAnalystCache(): void {
  responseCache.clear()
}

function cacheKey(params: AnthropicAnalystParams): string {
  return JSON.stringify({ model: params.model, profile: params.profile, summary: params.initialSummary })
}

export interface AnalystRunOutcome {
  readonly output: AnalystOutput | null
  /** Non-null means "fell back"; the caller must use the offline analyst instead. Never thrown. */
  readonly fallbackReason: string | null
  readonly cacheHit: boolean
  /** Total tokens actually billed this call, for `costTracker.recordUsage`. Null when no network call was made (cache hit or capped). */
  readonly usage: { readonly inputTokens: number; readonly outputTokens: number } | null
}

/**
 * Runs the tool-calling loop to a final `submit_analysis` call, or returns a
 * fallback reason (E17 "never fail a session"). Callers must have already
 * checked `checkCap` — passing an already-capped `capCheck` here skips the
 * network call entirely and fails over immediately.
 */
export async function runAnthropicAnalyst(params: AnthropicAnalystParams, capCheck: CapCheck): Promise<AnalystRunOutcome> {
  const key = cacheKey(params)
  const cached = responseCache.get(key)
  if (cached !== undefined) return { output: cached, fallbackReason: null, cacheHit: true, usage: null }

  if (!capCheck.allowed) {
    return { output: null, fallbackReason: capCheck.reason ?? 'analyst cost cap reached', cacheHit: false, usage: null }
  }

  const maxToolTurns = params.maxToolTurns ?? 8
  const system = systemPromptWithProfile(params.profile)
  const messages: AnthropicMessage[] = [{ role: 'user', content: params.initialSummary }]
  let inputTokens = 0
  let outputTokens = 0

  try {
    for (let turn = 0; turn < maxToolTurns; turn++) {
      const result = await params.client.messages.create({
        model: params.model,
        max_tokens: 4096,
        system,
        messages,
        tools: [...TOOL_DEFS, SUBMIT_ANALYSIS_TOOL]
      })
      inputTokens += result.usage.input_tokens ?? 0
      outputTokens += result.usage.output_tokens
      messages.push({ role: 'assistant', content: result.content })

      const submit = result.content.find((b) => b.type === 'tool_use' && b.name === 'submit_analysis')
      if (submit !== undefined) {
        const output = validateAnalystOutput(submit.input)
        responseCache.set(key, output)
        return { output, fallbackReason: null, cacheHit: false, usage: { inputTokens, outputTokens } }
      }

      const toolUses = result.content.filter((b) => b.type === 'tool_use')
      if (toolUses.length === 0) {
        return { output: null, fallbackReason: 'model stopped without calling submit_analysis', cacheHit: false, usage: { inputTokens, outputTokens } }
      }
      const toolResults: ToolResultBlock[] = toolUses.map((use) => ({
        type: 'tool_result',
        tool_use_id: use.id as string,
        content: JSON.stringify(dispatchTool(params.dataSource, use.name as string, use.input))
      }))
      messages.push({ role: 'user', content: toolResults })
    }
    return { output: null, fallbackReason: `exceeded ${maxToolTurns} tool-calling turns without a final analysis`, cacheHit: false, usage: { inputTokens, outputTokens } }
  } catch (err) {
    return { output: null, fallbackReason: err instanceof Error ? err.message : String(err), cacheHit: false, usage: { inputTokens, outputTokens } }
  }
}

export { ANALYST_SYSTEM_PROMPT, checkCap, type CostTrackerState }
