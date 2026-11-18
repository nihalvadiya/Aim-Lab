/** Ambient types for the preload bridge (window.aimlab). */
import type {
  SolverRunIndexEntry,
  SolverRunRecord,
  StageRunIndexEntry,
  StageRunRecord
} from '../../shared/runRecords'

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
    }
  }
}
