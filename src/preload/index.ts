import { contextBridge, ipcRenderer } from 'electron'
import type { VerificationResult } from '../main/weaponData'

/**
 * Preload bridge. Surface stays minimal: Stage 0 persistence, the
 * storage-mode indicator (SQLite primary, reported JSON fallback) and the
 * weapon-data age/verification indicator (A.2 item 7).
 */
contextBridge.exposeInMainWorld('aimlab', {
  version: process.versions.electron,
  saveStage0: (payload: unknown): Promise<'sqlite' | 'json'> => ipcRenderer.invoke('stage0:save', payload),
  loadStage0: (): Promise<{ payload: unknown; storageMode: 'sqlite' | 'json'; fallbackReason: string | null }> =>
    ipcRenderer.invoke('stage0:load'),
  getStorageMode: (): Promise<{ storageMode: 'sqlite' | 'json'; fallbackReason: string | null }> =>
    ipcRenderer.invoke('storage:mode'),
  getWeaponDataStatus: (): Promise<VerificationResult> => ipcRenderer.invoke('weapons:dataStatus')
})
