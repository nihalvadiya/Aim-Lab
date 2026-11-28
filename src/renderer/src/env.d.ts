/** Ambient types for the preload bridge (window.aimlab). */
import type {
  SolverRunIndexEntry,
  SolverRunRecord,
  StageRunIndexEntry,
  StageRunRecord
} from '../../shared/runRecords'
import type { AnalyzeParams, AnalyzeResult } from '../../analyst/runAnalyst'
import type { CostTrackerState } from '../../analyst/costTracker'

export {}

declare global {
  interface Window {
    aimlab: {
      version: string
      saveStage0(payload: unknown): Promise<'sqlite' | 'json'>
      loadStage0(): Promise<{ payload: unknown; storageMode: 'sqlite' | 'json'; fallbackReason: string | null }>
      getStorageMode(): Promise<{ storageMode: 'sqlite' | 'json'; fallbackReason: string | null }>
      saveStageRun(record: StageRunRecord): Promise<boolean>
      listStageRuns(): Promise<StageRunIndexEntry[]>
      loadStageRun(id: string): Promise<StageRunRecord | null>
      saveSolverRun(record: SolverRunRecord): Promise<boolean>
      listSolverRuns(): Promise<SolverRunIndexEntry[]>
      loadSolverRun(id: string): Promise<SolverRunRecord | null>
      getWeaponDataStatus(): Promise<{
        status: { verifiedAt: string; ageDays: number; stale: boolean; patch: string }
        fetched: boolean
        diffs: Array<{ weapon: string; field: string; current: string; live: string }>
        error: string | null
        needsReview: boolean
      }>
      deleteAllData(): Promise<boolean>
      // LLM analyst (M10 IPC, M11 first UI caller). The key itself never
      // crosses this bridge: hasAnalystKey reports presence only.
      hasAnalystKey(): Promise<boolean>
      setAnalystKey(apiKey: string): Promise<boolean>
      clearAnalystKey(): Promise<boolean>
      getAnalystCostState(): Promise<CostTrackerState>
      setAnalystCostCap(capUsd: number): Promise<CostTrackerState>
      analyze(payload: Pick<AnalyzeParams, 'profile' | 'initialSummary' | 'offlineInput' | 'model'>): Promise<AnalyzeResult>
      hasFinderKey(): Promise<boolean>
      setFinderKey(apiKey: string): Promise<boolean>
      clearFinderKey(): Promise<boolean>
      runFinder(payload: { input: import('../../../core/sensFinder').FinderInput; model: string }): Promise<import('../../analyst/finderAnalyst').FinderAnalysis>
    }
  }
}
