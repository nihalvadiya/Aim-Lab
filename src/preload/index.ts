import { contextBridge, ipcRenderer } from 'electron'
import type {
  SolverRunIndexEntry,
  SolverRunRecord,
  StageRunIndexEntry,
  StageRunRecord
} from '../shared/runRecords'
import type { VerificationResult } from '../main/weaponData'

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
  getWeaponDataStatus: (): Promise<VerificationResult> => ipcRenderer.invoke('weapons:dataStatus')
})
