/**
 * Advanced render options (B10.4 #9 Settings; 12.2 "MSAA 4x default, option
 * for off"). Read once when a viewport mounts, so a change applies the next
 * time a training screen opens — a WebGL context's antialiasing cannot be
 * changed after creation. `antialias: true` asks the browser for MSAA; the
 * sample count itself is the browser's choice, so "4x" is not forced here.
 */
export interface RenderPrefs {
  readonly msaa: boolean
}

const STORAGE_KEY = 'aimlab.renderPrefs'
const DEFAULT_PREFS: RenderPrefs = { msaa: true }

export function loadRenderPrefs(): RenderPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw === null) return DEFAULT_PREFS
    const parsed = JSON.parse(raw) as Partial<RenderPrefs>
    return { msaa: typeof parsed.msaa === 'boolean' ? parsed.msaa : DEFAULT_PREFS.msaa }
  } catch {
    return DEFAULT_PREFS
  }
}

export function saveRenderPrefs(prefs: RenderPrefs): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs))
  } catch {
    // Best-effort: a blocked localStorage must not break the app.
  }
}
