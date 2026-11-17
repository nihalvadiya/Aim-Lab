/** Ambient types for the preload bridge (window.aimlab). */
export {}

declare global {
  interface Window {
    aimlab: {
      version: string
      saveStage0(payload: unknown): Promise<'sqlite' | 'json'>
      loadStage0(): Promise<{ payload: unknown; storageMode: 'sqlite' | 'json'; fallbackReason: string | null }>
      getStorageMode(): Promise<{ storageMode: 'sqlite' | 'json'; fallbackReason: string | null }>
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
