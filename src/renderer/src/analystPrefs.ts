/**
 * The analyst model choice set in Settings, persisted so the Verdict screen
 * (a separate mount) uses the same preference rather than always
 * defaulting back to Sonnet. Same per-device localStorage pattern as
 * `uiPrefs.ts` — a display/preference setting, not session data.
 */
import type { AnalystModelId } from '../../analyst/costTracker'

const STORAGE_KEY = 'aimlab.analystModel'
const DEFAULT_MODEL: AnalystModelId = 'claude-sonnet-5-5'

function isAnalystModelId(value: unknown): value is AnalystModelId {
  return value === 'claude-sonnet-5-5' || value === 'claude-opus-5-5'
}

export function loadPreferredModel(): AnalystModelId {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return isAnalystModelId(raw) ? raw : DEFAULT_MODEL
  } catch {
    return DEFAULT_MODEL
  }
}

export function savePreferredModel(model: AnalystModelId): void {
  try {
    localStorage.setItem(STORAGE_KEY, model)
  } catch {
    // Best-effort: a blocked localStorage must not break the app.
  }
}

/**
 * Sensitivity-finder model (OpenRouter id). Free models listed by OpenRouter's
 * public catalogue on 2026-11-23; the list changes, so any id can be typed in
 * Settings. `openrouter/free` lets OpenRouter route to an available free model.
 */
export const FINDER_MODEL_SUGGESTIONS: ReadonlyArray<{ readonly id: string; readonly label: string }> = [
  { id: 'google/gemma-4-31b-it:free', label: 'Gemma 4 31B (free) — recommended' },
  { id: 'openrouter/free', label: 'OpenRouter free router (any available free model)' },
  { id: 'nvidia/nemotron-3.5-super-vl:free', label: 'Nemotron 3.5 Super (free)' },
  { id: 'google/gemma-4-26b-a4b-it:free', label: 'Gemma 4 26B (free)' }
]
const FINDER_MODEL_KEY = 'aimlab.finderModel'
export const DEFAULT_FINDER_MODEL = 'google/gemma-4-31b-it:free'

export function loadFinderModel(): string {
  try {
    const raw = localStorage.getItem(FINDER_MODEL_KEY)
    return raw !== null && /^[\w.\-/:]{1,120}$/.test(raw) ? raw : DEFAULT_FINDER_MODEL
  } catch {
    return DEFAULT_FINDER_MODEL
  }
}

export function saveFinderModel(model: string): void {
  try {
    localStorage.setItem(FINDER_MODEL_KEY, model.trim())
  } catch {
    // Best-effort, as above.
  }
}
