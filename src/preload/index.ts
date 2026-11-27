import { contextBridge, ipcRenderer } from 'electron'
import type {
  SolverRunIndexEntry,
  SolverRunRecord,
  StageRunIndexEntry,
  StageRunRecord
} from '../shared/runRecords'
import type { VerificationResult } from '../main/weaponData'
import type { AnalyzeParams, AnalyzeResult } from '../analyst/runAnalyst'
import type { CostTrackerState } from '../analyst/costTracker'
import type { FinderAnalysis } from '../analyst/finderAnalyst'
import type { FinderInput } from '../../core/sensFinder'

/**
 * Preload bridge. Surface stays minimal: Stage 0 persistence, resumable
 * stage/solver runs, the storage-mode indicator (SQLite primary, reported
 * JSON fallback) and the weapon-data age/verification indicator (A.2 item 7).
 */
contextBridge.exposeInMainWorld('aimlab', {
  version: process.versions.electron,
  saveStage0: (payload: unknown): Promise<'sqlite' | 'json'> => ipcRenderer.invoke('stage0:save', payload),
  loadStage0: (): Promise<{ payload: unknown; storageMode: 'sqlite' | 'json'; fallbackReason: string | null }> =>
    ipcRenderer.invoke('stage0:load'),
  getStorageMode: (): Promise<{ storageMode: 'sqlite' | 'json'; fallbackReason: string | null }> =>
    ipcRenderer.invoke('storage:mode'),
  saveStageRun: (record: StageRunRecord): Promise<boolean> => ipcRenderer.invoke('runs:save', record),
  listStageRuns: (): Promise<StageRunIndexEntry[]> => ipcRenderer.invoke('runs:list'),
  loadStageRun: (id: string): Promise<StageRunRecord | null> => ipcRenderer.invoke('runs:load', id),
  saveSolverRun: (record: SolverRunRecord): Promise<boolean> => ipcRenderer.invoke('solver:save', record),
  listSolverRuns: (): Promise<SolverRunIndexEntry[]> => ipcRenderer.invoke('solver:list'),
  loadSolverRun: (id: string): Promise<SolverRunRecord | null> => ipcRenderer.invoke('solver:load', id),
  getWeaponDataStatus: (): Promise<VerificationResult> => ipcRenderer.invoke('weapons:dataStatus'),
  // Settings "data delete" (B10.4 #9): irreversible, confirmed in the renderer first.
  deleteAllData: (): Promise<boolean> => ipcRenderer.invoke('data:deleteAll'),
  // LLM analyst (M10). The key itself never crosses this bridge: `hasAnalystKey`
  // returns presence only, and `setAnalystKey`/`clearAnalystKey` are write-only.
  hasAnalystKey: (): Promise<boolean> => ipcRenderer.invoke('analyst:hasKey'),
  setAnalystKey: (apiKey: string): Promise<boolean> => ipcRenderer.invoke('analyst:setKey', apiKey),
  clearAnalystKey: (): Promise<boolean> => ipcRenderer.invoke('analyst:clearKey'),
  getAnalystCostState: (): Promise<CostTrackerState> => ipcRenderer.invoke('analyst:costState'),
  setAnalystCostCap: (capUsd: number): Promise<CostTrackerState> => ipcRenderer.invoke('analyst:setCostCap', capUsd),
  analyze: (payload: Pick<AnalyzeParams, 'profile' | 'initialSummary' | 'offlineInput' | 'model'>): Promise<AnalyzeResult> =>
    ipcRenderer.invoke('analyst:analyze', payload),
  // Sensitivity finder (OpenRouter). Write-only key, presence-only check.
  hasFinderKey: (): Promise<boolean> => ipcRenderer.invoke('finder:hasKey'),
  setFinderKey: (apiKey: string): Promise<boolean> => ipcRenderer.invoke('finder:setKey', apiKey),
  clearFinderKey: (): Promise<boolean> => ipcRenderer.invoke('finder:clearKey'),
  runFinder: (payload: { input: FinderInput; model: string }): Promise<FinderAnalysis> => ipcRenderer.invoke('finder:analyze', payload)
})
