/**
 * Renderer-side helpers shared by the Home ("last verdict at a glance") and
 * Verdict screens: both need the latest Stage 9 `RecommendationResult` and
 * (Verdict only) the latest flick-stage `ConditionSummary`. Mirrors
 * `src/analyst/tools.ts#getSessionSummary`'s duck-typing, but through the
 * renderer's own IPC — the renderer cannot call the main-process
 * `AnalystDataSource` tools directly.
 */
import { StageRunner, type ConditionSummary, type StageRunSnapshot } from '../../sim/stageRunner'
import type { OfflineAnalystInput } from '../../analyst/offlineAnalyst'
import type { RecommendationResult } from '../../../core/recommendation'

const STAGE_RUNNER_BACKED_STAGES = new Set(['stage1', 'stage2', 'warmup'])

function parseStageRunnerSnapshot(snapshot: unknown): StageRunSnapshot | null {
  if (typeof snapshot !== 'object' || snapshot === null) return null
  const s = snapshot as { version?: unknown; records?: unknown }
  return s.version === 1 && Array.isArray(s.records) ? (snapshot as StageRunSnapshot) : null
}

function isRecommendationResult(payload: unknown): payload is RecommendationResult {
  return typeof payload === 'object' && payload !== null && 'status' in payload && 'recommendation' in payload
}

export async function findLatestRecommendation(): Promise<RecommendationResult | null> {
  const entries = await window.aimlab.listSolverRuns()
  const sorted = [...entries].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
  for (const entry of sorted) {
    const record = await window.aimlab.loadSolverRun(entry.id)
    if (record !== null && isRecommendationResult(record.payload)) return record.payload
  }
  return null
}

export async function gatherOfflineInput(): Promise<OfflineAnalystInput> {
  const stageEntries = await window.aimlab.listStageRuns()
  const latestStage = [...stageEntries].filter((e) => STAGE_RUNNER_BACKED_STAGES.has(e.stageId)).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))[0]
  let stageId = 'stage1'
  let conditionSummary: Pick<ConditionSummary, 'bias' | 'gains' | 'meanSubmovementCount' | 'composite'> | null = null
  if (latestStage !== undefined) {
    stageId = latestStage.stageId
    const record = await window.aimlab.loadStageRun(latestStage.id)
    const snapshot = record === null ? null : parseStageRunnerSnapshot(record.snapshot)
    if (snapshot !== null) {
      try {
        conditionSummary = StageRunner.fromSnapshot(snapshot).conditionSummary()
      } catch {
        conditionSummary = null
      }
    }
  }

  return { stageId, conditionSummary, recommendationResult: await findLatestRecommendation(), weaponsReferenced: [] }
}
