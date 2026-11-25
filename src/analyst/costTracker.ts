/**
 * Token/cost accounting and the monthly cap (PART D E17): "show an estimated
 * and a running token/cost counter in Settings with a user-set monthly cap
 * that disables LLM calls when reached." Pure accounting — no network, no
 * dates beyond what the caller passes in — so it is fully unit-testable and
 * so the math stays auditable (plain multiplication, never an LLM guess).
 *
 * Settings UI to display/edit this (M11) is out of scope here; this module
 * is the data/logic the UI will call into.
 */

/** USD per million tokens. Rates are a setting, not hardcoded forever, but a
 * sane published default must exist so a fresh install has a working cap. */
export interface ModelRates {
  readonly inputPerMillionUsd: number
  readonly outputPerMillionUsd: number
}

export type AnalystModelId = 'claude-sonnet-5-5' | 'claude-opus-5-5'

export const DEFAULT_MODEL_RATES: Readonly<Record<AnalystModelId, ModelRates>> = {
  'claude-sonnet-5-5': { inputPerMillionUsd: 3, outputPerMillionUsd: 15 },
  'claude-opus-5-5': { inputPerMillionUsd: 15, outputPerMillionUsd: 75 }
}

export interface UsageEvent {
  readonly model: AnalystModelId
  readonly inputTokens: number
  readonly outputTokens: number
}

export function costUsd(event: UsageEvent, rates: Readonly<Record<AnalystModelId, ModelRates>> = DEFAULT_MODEL_RATES): number {
  if (!Number.isInteger(event.inputTokens) || event.inputTokens < 0) throw new RangeError('inputTokens must be a non-negative integer')
  if (!Number.isInteger(event.outputTokens) || event.outputTokens < 0) throw new RangeError('outputTokens must be a non-negative integer')
  const rate = rates[event.model]
  return (event.inputTokens / 1_000_000) * rate.inputPerMillionUsd + (event.outputTokens / 1_000_000) * rate.outputPerMillionUsd
}

export interface CostTrackerState {
  /** ISO month key, e.g. "2026-11", so the running total resets each calendar month. */
  readonly monthKey: string
  readonly spentUsd: number
  readonly capUsd: number
  /** Running token and call totals for the month (E17: "a running token/cost counter"). */
  readonly inputTokens: number
  readonly outputTokens: number
  readonly analyses: number
}

export function monthKeyFor(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`
}

export function emptyState(capUsd: number, now: Date): CostTrackerState {
  if (!Number.isFinite(capUsd) || capUsd < 0) throw new RangeError('capUsd must be a non-negative finite number')
  return { monthKey: monthKeyFor(now), spentUsd: 0, capUsd, inputTokens: 0, outputTokens: 0, analyses: 0 }
}

/** Rolls over to a fresh month automatically — never silently keeps charging against a stale total. */
function currentState(state: CostTrackerState, now: Date): CostTrackerState {
  const key = monthKeyFor(now)
  return key === state.monthKey ? state : { monthKey: key, spentUsd: 0, capUsd: state.capUsd, inputTokens: 0, outputTokens: 0, analyses: 0 }
}

export interface CapCheck {
  readonly allowed: boolean
  readonly state: CostTrackerState
  readonly reason: string | null
}

/** Must be checked BEFORE every live API call (E17 "disables LLM calls when reached"). */
export function checkCap(state: CostTrackerState, now: Date): CapCheck {
  const rolled = currentState(state, now)
  if (rolled.spentUsd >= rolled.capUsd) {
    return { allowed: false, state: rolled, reason: `monthly analyst cost cap reached ($${rolled.spentUsd.toFixed(2)} / $${rolled.capUsd.toFixed(2)}) for ${rolled.monthKey}` }
  }
  return { allowed: true, state: rolled, reason: null }
}

/** Records a completed call's usage. Always call `checkCap` first — this does not re-check the cap itself. */
export function recordUsage(state: CostTrackerState, event: UsageEvent, now: Date, rates?: Readonly<Record<AnalystModelId, ModelRates>>): CostTrackerState {
  const rolled = currentState(state, now)
  return {
    ...rolled,
    spentUsd: rolled.spentUsd + costUsd(event, rates),
    inputTokens: rolled.inputTokens + event.inputTokens,
    outputTokens: rolled.outputTokens + event.outputTokens,
    analyses: rolled.analyses + 1
  }
}

/**
 * E17's "estimated" counter: the average cost of the analyses already made
 * this month, or null before the first one (nothing real to average yet, so
 * the Settings screen shows the per-million-token rates instead of a guess).
 */
export function estimatedUsdPerAnalysis(state: CostTrackerState): number | null {
  return state.analyses === 0 ? null : state.spentUsd / state.analyses
}
