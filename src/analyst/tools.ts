/**
 * The 10 deterministic tools exposed to the LLM analyst (PART B 9.2):
 * `get_session_summary`, `get_stage_metrics`, `get_directional_bias`,
 * `run_solver_update`, `compute_sens`, `best_dpi_candidates`,
 * `get_weapon_spec`, `get_hardware_profile`, `get_trial_replay`,
 * `compare_sessions`.
 *
 * "Deterministic math is never done by the LLM" (master prompt section 1):
 * every function here either calls an existing, already-tested `core/*`
 * function, or reuses `StageRunner`'s own public summary methods
 * (`fromSnapshot(...).conditionSummary()` / `.blockSummary()`) so a tool's
 * numbers can never drift from what the real app already computed for the
 * same run. None of these functions does I/O itself — all persistence goes
 * through the injected `AnalystDataSource` (see `dataSource.ts`), so every
 * tool is a pure function of its inputs and is unit-testable without
 * Electron, SQLite, or a network call.
 *
 * A tool that cannot answer (no matching run, malformed/incompatible
 * snapshot, not enough trials) never throws into the LLM loop and never
 * invents a value — it returns `{ ok: false, data: null, reason }` so the
 * analyst (offline or live) can honestly say "I need more data" (B9.1).
 */
import { recordToBias, StageRunner, type RunStageId, type StageRunSnapshot, type StageTrialRecord } from '../sim/stageRunner'
import { STAGES_CONFIG } from '../../core/stages'
import { poolDirection, type BiasSummary, type DirectionalBias } from '../../core/bias'
import { updateBaseSensitivity, type GainFit, type SolverUpdate } from '../../core/solver'
import { bestDpiForTarget, cmPer360, sensFromCm, type DpiSearchResult } from '../../core/sensitivity'
import type { HardwareProfile } from '../../core/stage0'
import type { WeaponSpec } from '../../core/weapons'
import type { Recommendation, RecommendationResult } from '../../core/recommendation'
import type { AnalystDataSource } from './dataSource'
import type { StageRunIndexEntry } from '../shared/runRecords'

export interface ToolResult<T> {
  readonly ok: boolean
  readonly data: T | null
  /** Always set when `ok` is false: why the data is unavailable (never invented). */
  readonly reason: string | null
}

function ok<T>(data: T): ToolResult<T> {
  return { ok: true, data, reason: null }
}

function fail<T>(reason: string): ToolResult<T> {
  return { ok: false, data: null, reason }
}

/** Only `StageRunner`-backed stages (stage1/stage2/warmup) have this snapshot shape today (M7). */
function parseStageRunnerSnapshot(snapshot: unknown): StageRunSnapshot | null {
  if (typeof snapshot !== 'object' || snapshot === null) return null
  const s = snapshot as { version?: unknown; records?: unknown }
  if (s.version !== 1 || !Array.isArray(s.records)) return null
  return snapshot as StageRunSnapshot
}

/** Most recent (by `updatedAt`) completed-or-in-progress run for a given stageId, or null. */
function latestRunFor(runs: readonly StageRunIndexEntry[], stageId: string): StageRunIndexEntry | null {
  let latest: StageRunIndexEntry | null = null
  for (const run of runs) {
    if (run.stageId !== stageId) continue
    if (latest === null || run.updatedAt > latest.updatedAt) latest = run
  }
  return latest
}

function loadLatestSnapshot(source: AnalystDataSource, stageId: string): ToolResult<{ runId: string; snapshot: StageRunSnapshot }> {
  const index = latestRunFor(source.listStageRuns(), stageId)
  if (index === null) return fail(`no stored run for stage "${stageId}"`)
  const record = source.loadStageRun(index.id)
  if (record === null) return fail(`stage run "${index.id}" was indexed but could not be loaded`)
  const snapshot = parseStageRunnerSnapshot(record.snapshot)
  if (snapshot === null) return fail(`stage "${stageId}" run "${index.id}" is not a StageRunner-shaped run (e.g. tracking/switching/peek/AB runs use a different snapshot and are not yet supported by this tool)`)
  return ok({ runId: index.id, snapshot })
}

// ---------------------------------------------------------------------------
// 1. get_session_summary
// ---------------------------------------------------------------------------

export interface SessionSummary {
  readonly stageRuns: readonly StageRunIndexEntry[]
  readonly hardwareProfile: HardwareProfile | null
  readonly effectiveCpi: number | null
  /** The most recently saved `Recommendation` outcome (M9's `buildRecommendation`), if any run has one. */
  readonly latestRecommendationResult: RecommendationResult | null
}

export function getSessionSummary(source: AnalystDataSource): SessionSummary {
  const completion = source.stage0Completion()
  const solverRuns = [...source.listSolverRuns()].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
  let latestRecommendationResult: RecommendationResult | null = null
  for (const entry of solverRuns) {
    const record = source.loadSolverRun(entry.id)
    const payload = record?.payload
    if (payload !== null && payload !== undefined && typeof payload === 'object' && 'status' in payload && 'recommendation' in payload) {
      latestRecommendationResult = payload as RecommendationResult
      break
    }
  }
  return {
    stageRuns: source.listStageRuns(),
    hardwareProfile: completion?.profile ?? null,
    effectiveCpi: completion?.effectiveCpi ?? null,
    latestRecommendationResult
  }
}

// ---------------------------------------------------------------------------
// 2. get_stage_metrics
// ---------------------------------------------------------------------------

export interface StageMetrics {
  readonly runId: string
  /** `StageRunner.conditionSummary()` — the exact aggregate the app's own StageFlow screen shows. */
  readonly summary: ReturnType<StageRunner['conditionSummary']>
}

export function getStageMetrics(source: AnalystDataSource, stageId: string): ToolResult<StageMetrics> {
  const loaded = loadLatestSnapshot(source, stageId)
  if (!loaded.ok || loaded.data === null) return fail(loaded.reason ?? 'unknown error')
  try {
    const runner = StageRunner.fromSnapshot(loaded.data.snapshot)
    return ok({ runId: loaded.data.runId, summary: runner.conditionSummary() })
  } catch (err) {
    return fail(`could not reconstruct stage "${stageId}" run "${loaded.data.runId}": ${err instanceof Error ? err.message : String(err)}`)
  }
}

// ---------------------------------------------------------------------------
// 3. get_directional_bias
// ---------------------------------------------------------------------------

export function getDirectionalBias(
  source: AnalystDataSource,
  stageId: string,
  direction: 'left' | 'right',
  distanceM?: number
): ToolResult<DirectionalBias> {
  const loaded = loadLatestSnapshot(source, stageId)
  if (!loaded.ok || loaded.data === null) return fail(loaded.reason ?? 'unknown error')
  const records: readonly StageTrialRecord[] =
    distanceM === undefined ? loaded.data.snapshot.records : loaded.data.snapshot.records.filter((r) => r.spec.distanceM === distanceM)
  if (records.length === 0) {
    return fail(distanceM === undefined ? `stage "${stageId}" run has no trials` : `stage "${stageId}" run has no trials at distance ${distanceM}m`)
  }
  const trials = records.map(recordToBias)
  return ok(poolDirection(trials, direction, STAGES_CONFIG.bias, STAGES_CONFIG.solver.minValidPerDirection))
}

// ---------------------------------------------------------------------------
// 4. run_solver_update
// ---------------------------------------------------------------------------

export function runSolverUpdate(source: AnalystDataSource, stageId: string): ToolResult<SolverUpdate> {
  const loaded = loadLatestSnapshot(source, stageId)
  if (!loaded.ok || loaded.data === null) return fail(loaded.reason ?? 'unknown error')
  const completion = source.stage0Completion()
  if (completion === null) return fail('Stage 0 has not been completed; no DPI/current sensitivity to update from')
  const dpi = completion.effectiveCpi
  const sens = completion.profile.currentValorantSens
  if (!Number.isFinite(dpi) || dpi <= 0 || !Number.isFinite(sens) || sens <= 0) {
    return fail('Stage 0 hardware profile has an invalid DPI or current sensitivity')
  }
  try {
    const runner = StageRunner.fromSnapshot(loaded.data.snapshot)
    const gains: GainFit = runner.conditionSummary().gains
    // `updatesSoFar: 0` matches the live app (StageFlow.tsx/AbFlow.tsx): the
    // app does not yet track a cross-session update counter, so the first
    // update's 0.5 damping (B8.2) always applies — this tool mirrors that,
    // not a new invented policy.
    return ok(updateBaseSensitivity({ currentCm360: cmPer360(dpi, sens), dpi, gains, config: STAGES_CONFIG.solver, updatesSoFar: 0 }))
  } catch (err) {
    return fail(`could not compute a solver update for stage "${stageId}": ${err instanceof Error ? err.message : String(err)}`)
  }
}

// ---------------------------------------------------------------------------
// 5. compute_sens
// ---------------------------------------------------------------------------

export function computeSens(dpi: number, cm360: number): number {
  return sensFromCm(dpi, cm360)
}

// ---------------------------------------------------------------------------
// 6. best_dpi_candidates
// ---------------------------------------------------------------------------

export function bestDpiCandidates(cm360: number): DpiSearchResult {
  return bestDpiForTarget(cm360)
}

// ---------------------------------------------------------------------------
// 7. get_weapon_spec
// ---------------------------------------------------------------------------

export function getWeaponSpec(source: AnalystDataSource, weaponName: string): WeaponSpec | null {
  return source.weaponSpec(weaponName)
}

// ---------------------------------------------------------------------------
// 8. get_hardware_profile
// ---------------------------------------------------------------------------

export function getHardwareProfile(source: AnalystDataSource): HardwareProfile | null {
  return source.stage0Completion()?.profile ?? null
}

// ---------------------------------------------------------------------------
// 9. get_trial_replay
// ---------------------------------------------------------------------------

/** Composite id `"<runId>#<trialIndex>"` — a single argument per section 9.2's `get_trial_replay(id)`. */
export function trialReplayId(runId: string, trialIndex: number): string {
  return `${runId}#${trialIndex}`
}

export function getTrialReplay(source: AnalystDataSource, id: string): ToolResult<StageTrialRecord> {
  const sep = id.indexOf('#')
  if (sep === -1) return fail(`malformed trial id "${id}"; expected "<runId>#<trialIndex>"`)
  const runId = id.slice(0, sep)
  const index = Number(id.slice(sep + 1))
  if (!Number.isInteger(index) || index < 0) return fail(`malformed trial index in id "${id}"`)
  const record = source.loadStageRun(runId)
  if (record === null) return fail(`no stored run with id "${runId}"`)
  const snapshot = parseStageRunnerSnapshot(record.snapshot)
  if (snapshot === null) return fail(`run "${runId}" is not a StageRunner-shaped run`)
  const trial = snapshot.records[index]
  if (trial === undefined) return fail(`run "${runId}" has no trial at index ${index} (it has ${snapshot.records.length})`)
  return ok(trial)
}

// ---------------------------------------------------------------------------
// 10. compare_sessions
// ---------------------------------------------------------------------------

export interface SessionComparison {
  readonly a: { runId: string; summary: ReturnType<StageRunner['conditionSummary']> }
  readonly b: { runId: string; summary: ReturnType<StageRunner['conditionSummary']> }
  /** b - a for each metric; precomputed so the LLM never subtracts these itself. */
  readonly delta: {
    readonly compositeDelta: number | null
    readonly headshotRateDelta: number
    readonly meanAbsBallisticErrorRadiiDelta: number
  }
}

function summaryOf(source: AnalystDataSource, runId: string): ToolResult<{ runId: string; summary: ReturnType<StageRunner['conditionSummary']> }> {
  const record = source.loadStageRun(runId)
  if (record === null) return fail(`no stored run with id "${runId}"`)
  const snapshot = parseStageRunnerSnapshot(record.snapshot)
  if (snapshot === null) return fail(`run "${runId}" is not a StageRunner-shaped run`)
  try {
    return ok({ runId, summary: StageRunner.fromSnapshot(snapshot).conditionSummary() })
  } catch (err) {
    return fail(`could not reconstruct run "${runId}": ${err instanceof Error ? err.message : String(err)}`)
  }
}

/** b - a for each compared metric. Exported so the History screen's compare
 * view shows exactly the deltas the analyst's `compare_sessions` tool reports. */
export function diffSummaries(
  a: ReturnType<StageRunner['conditionSummary']>,
  b: ReturnType<StageRunner['conditionSummary']>
): SessionComparison['delta'] {
  return {
    compositeDelta: a.composite === null || b.composite === null ? null : b.composite - a.composite,
    headshotRateDelta: b.headshotRate - a.headshotRate,
    meanAbsBallisticErrorRadiiDelta: b.meanAbsBallisticErrorRadii - a.meanAbsBallisticErrorRadii
  }
}

export function compareSessions(source: AnalystDataSource, runIdA: string, runIdB: string): ToolResult<SessionComparison> {
  const a = summaryOf(source, runIdA)
  if (!a.ok || a.data === null) return fail(a.reason ?? 'unknown error')
  const b = summaryOf(source, runIdB)
  if (!b.ok || b.data === null) return fail(b.reason ?? 'unknown error')
  return ok({ a: a.data, b: b.data, delta: diffSummaries(a.data.summary, b.data.summary) })
}

export type { BiasSummary, Recommendation, RecommendationResult, RunStageId }
