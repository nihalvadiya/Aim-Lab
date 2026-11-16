import { contextBridge } from 'electron'

// Preload bridge: expanded in Milestone 3 (input pipeline IPC) and later.
// Keep the surface minimal; nothing beyond what the renderer needs.
contextBridge.exposeInMainWorld('aimlab', {
  version: process.versions.electron
})
