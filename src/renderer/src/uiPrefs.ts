/**
 * Per-device UI preferences (B10.3 high-contrast/reduced-saturation,
 * B13 "Reduce motion" setting). These are display preferences, not game
 * or session data, so they live in localStorage rather than the SQLite
 * store — consistent with "local-only data" but not something the user
 * would ever need to export or that affects a Recommendation.
 */
export type ThemeMode = 'default' | 'high-contrast'

export interface UiPrefs {
  readonly theme: ThemeMode
  readonly reducedSaturation: boolean
  readonly reducedMotion: boolean
}

const STORAGE_KEY = 'aimlab.uiPrefs'

const DEFAULT_PREFS: UiPrefs = { theme: 'default', reducedSaturation: false, reducedMotion: false }

function isThemeMode(value: unknown): value is ThemeMode {
  return value === 'default' || value === 'high-contrast'
}

export function loadUiPrefs(): UiPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw === null) return DEFAULT_PREFS
    const parsed = JSON.parse(raw) as Partial<UiPrefs>
    return {
      theme: isThemeMode(parsed.theme) ? parsed.theme : DEFAULT_PREFS.theme,
      reducedSaturation: typeof parsed.reducedSaturation === 'boolean' ? parsed.reducedSaturation : DEFAULT_PREFS.reducedSaturation,
      reducedMotion: typeof parsed.reducedMotion === 'boolean' ? parsed.reducedMotion : DEFAULT_PREFS.reducedMotion
    }
  } catch {
    return DEFAULT_PREFS
  }
}

export function saveUiPrefs(prefs: UiPrefs): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs))
  } catch {
    // Best-effort: a blocked/full localStorage must not break the app.
  }
}

/** Applies prefs to the document so tokens.css's `[data-theme]`/
 * `[data-saturation]`/`[data-motion]` rules take effect. `theme` and
 * `reducedSaturation` are independent attributes (not combined into one
 * value) because they affect disjoint token sets — high-contrast only
 * touches background/text, reduced-saturation only touches signal colours —
 * so both apply at once without needing a multi-value CSS selector. */
export function applyUiPrefs(prefs: UiPrefs): void {
  const root = document.documentElement
  root.setAttribute('data-theme', prefs.theme)
  root.setAttribute('data-saturation', prefs.reducedSaturation ? 'reduced' : 'normal')
  root.setAttribute('data-motion', prefs.reducedMotion ? 'reduced' : 'normal')
}
