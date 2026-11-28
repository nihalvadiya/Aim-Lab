/**
 * Per-device cosmetic choices: which skin each weapon wears, and the
 * viewmodel setting (section 11: full / reduced / hidden). Display
 * preferences only — stored like `uiPrefs.ts`, never part of any run.
 */
import { SKINNED_WEAPONS, type SkinnedWeapon } from '../../../core/skins'
import { VIEWMODEL_MODES, type ViewmodelMode } from '../../../core/weaponModels'

export interface ViewmodelPrefs {
  readonly mode: ViewmodelMode
  readonly weapon: SkinnedWeapon
}

const SKIN_KEY = 'aimlab.skins'
const VIEWMODEL_KEY = 'aimlab.viewmodel'
const DEFAULT_VIEWMODEL: ViewmodelPrefs = { mode: 'full', weapon: 'Vandal' }

function readJson(key: string): unknown {
  try {
    const raw = localStorage.getItem(key)
    return raw === null ? null : (JSON.parse(raw) as unknown)
  } catch {
    return null
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Best-effort: a blocked localStorage must not break the app.
  }
}

/** The stored skin id for a weapon, or null (the caller falls back to the default skin). */
export function loadSelectedSkinId(weapon: SkinnedWeapon): string | null {
  const stored = readJson(SKIN_KEY)
  if (typeof stored !== 'object' || stored === null) return null
  const id = (stored as Record<string, unknown>)[weapon]
  return typeof id === 'string' ? id : null
}

export function saveSelectedSkinId(weapon: SkinnedWeapon, id: string): void {
  const stored = readJson(SKIN_KEY)
  const current = typeof stored === 'object' && stored !== null ? (stored as Record<string, unknown>) : {}
  writeJson(SKIN_KEY, { ...current, [weapon]: id })
}

export function loadViewmodelPrefs(): ViewmodelPrefs {
  const stored = readJson(VIEWMODEL_KEY) as Partial<ViewmodelPrefs> | null
  if (stored === null || typeof stored !== 'object') return DEFAULT_VIEWMODEL
  return {
    mode: VIEWMODEL_MODES.includes(stored.mode as ViewmodelMode) ? (stored.mode as ViewmodelMode) : DEFAULT_VIEWMODEL.mode,
    weapon: (SKINNED_WEAPONS as readonly string[]).includes(stored.weapon as string) ? (stored.weapon as SkinnedWeapon) : DEFAULT_VIEWMODEL.weapon
  }
}

export function saveViewmodelPrefs(prefs: ViewmodelPrefs): void {
  writeJson(VIEWMODEL_KEY, prefs)
}
