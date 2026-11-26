/**
 * Orchestrates one analyst call: try the live Anthropic analyst (if a key is
 * configured and the cost cap allows it), otherwise — or on ANY failure —
 * fall back to the offline rules-based analyst. Per PART D E17, this never
 * throws: a missing/invalid key, a capped budget, a network error, or a
 * malformed model response all resolve to the offline analyst's output plus
 * a visible `fallbackReason`, never a blocked session.
 *
 * No `electron` import here: the live `client` (built by
 * `src/main/anthropicClient.ts` from the keychain-stored key) is handed in
 * by the caller, keeping this module testable without Electron and without
 * a reverse dependency from `src/analyst` onto `src/main`.
 */
import { buildOfflineAnalystOutput, type OfflineAnalystInput } from './offlineAnalyst'
import { runAnthropicAnalyst, type AnthropicClientLike } from './anthropicAnalyst'
import { checkCap, recordUsage, type AnalystModelId, type CostTrackerState } from './costTracker'
import type { AnalystDataSource } from './dataSource'
import type { AnalystOutput } from './schema'
import type { PlayerProfile } from './prompt'

export interface AnalyzeParams {
  readonly dataSource: AnalystDataSource
  readonly profile: PlayerProfile
  /** Compact computed summary seeding the first turn (E17); unused when falling back to offline. */
  readonly initialSummary: string
  readonly model: AnalystModelId
  readonly costState: CostTrackerState
  readonly now: Date
  readonly offlineInput: OfflineAnalystInput
  /** Null when no API key is configured — skips the live path entirely, no network attempted. */
  readonly client: AnthropicClientLike | null
}

export interface AnalyzeResult {
  readonly output: AnalystOutput
  readonly source: 'offline' | 'live'
  readonly fallbackReason: string | null
  readonly costState: CostTrackerState
}

export async function analyze(params: AnalyzeParams): Promise<AnalyzeResult> {
  if (params.client === null) {
    return {
      output: buildOfflineAnalystOutput(params.offlineInput),
      source: 'offline',
      fallbackReason: 'no Anthropic API key configured; using the offline analyst',
      costState: params.costState
    }
  }

  const cap = checkCap(params.costState, params.now)
  const outcome = await runAnthropicAnalyst(
    { client: params.client, model: params.model, profile: params.profile, dataSource: params.dataSource, initialSummary: params.initialSummary },
    cap
  )
  const costState = outcome.usage === null ? cap.state : recordUsage(cap.state, { model: params.model, ...outcome.usage }, params.now)

  if (outcome.output === null) {
    return {
      output: buildOfflineAnalystOutput(params.offlineInput),
      source: 'offline',
      fallbackReason: outcome.fallbackReason ?? 'live analyst call failed',
      costState
    }
  }
  return { output: outcome.output, source: 'live', fallbackReason: null, costState }
}
