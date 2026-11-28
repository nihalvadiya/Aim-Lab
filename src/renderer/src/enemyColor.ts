/**
 * The enemy colour the viewport draws bots in (B10.3): the approximate red
 * until the player calibrates their own from an in-game screenshot. A
 * per-device display preference, stored like `uiPrefs.ts`.
 */
import { parseHexColor } from '../../../core/color'

const STORAGE_KEY = 'aimlab.enemyColor'

export const DEFAULT_ENEMY_HEX = '#d64545'

/** Approximate starting values, not measured game colours — replaced by calibration. */
export const ENEMY_PRESETS: ReadonlyArray<{ readonly name: string; readonly hex: string }> = [
  { name: 'Red (approximate default)', hex: DEFAULT_ENEMY_HEX },
  { name: 'Purple (approximate)', hex: '#a34fd6' },
  { name: 'Yellow (approximate)', hex: '#e6d02e' }
]

export function loadEnemyHex(): string {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw === null) return DEFAULT_ENEMY_HEX
    parseHexColor(raw)
    return raw
  } catch {
    return DEFAULT_ENEMY_HEX
  }
}

export function saveEnemyHex(hex: string): void {
  try {
    parseHexColor(hex)
    localStorage.setItem(STORAGE_KEY, hex)
  } catch {
    // Best-effort: an invalid value or blocked storage must not break the app.
  }
}
