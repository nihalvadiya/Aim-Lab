import { contextBridge, ipcRenderer } from 'electron'

/**
 * Preload bridge. Surface stays minimal: Stage 0 persistence and the
 * storage-mode indicator (SQLite primary, reported JSON fallback).
 */
contextBridge.exposeInMainWorld('aimlab', {
  version: process.versions.electron,
  saveStage0: (payload: unknown): Promise<'sqlite' | 'json'> => ipcRenderer.invoke('stage0:save', payload),
  loadStage0: (): Promise<{ payload: unknown; storageMode: 'sqlite' | 'json'; fallbackReason: string | null }> =>
    ipcRenderer.invoke('stage0:load'),
  getStorageMode: (): Promise<{ storageMode: 'sqlite' | 'json'; fallbackReason: string | null }> =>
    ipcRenderer.invoke('storage:mode')
})
