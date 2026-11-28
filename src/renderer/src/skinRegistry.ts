/**
 * Loads every `skins/<weapon>/<skinId>.json` at build time and validates it
 * with the same closed schema the blocking physics-isolation test uses, so a
 * malformed or physics-carrying skin file fails loudly instead of rendering.
 */
import { SKINNED_WEAPONS, validateSkin, type Skin, type SkinnedWeapon } from '../../../core/skins'

const FILES = import.meta.glob('../../../skins/*/*.json', { eager: true, import: 'default' }) as Record<string, unknown>

const BY_WEAPON: Record<SkinnedWeapon, Skin[]> = { Phantom: [], Vandal: [], Spectre: [], Ghost: [], Operator: [] }

for (const [file, json] of Object.entries(FILES)) {
  const folder = file.split('/').slice(-2, -1)[0] ?? ''
  const weapon = SKINNED_WEAPONS.find((w) => w.toLowerCase() === folder)
  if (weapon === undefined) throw new RangeError(`skin file ${file} is in an unknown weapon folder`)
  BY_WEAPON[weapon].push(validateSkin(json, weapon))
}
for (const weapon of SKINNED_WEAPONS) BY_WEAPON[weapon].sort((a, b) => a.name.localeCompare(b.name))

export function isSkinnedWeapon(name: string): name is SkinnedWeapon {
  return (SKINNED_WEAPONS as readonly string[]).includes(name)
}

export function skinsFor(weapon: SkinnedWeapon): readonly Skin[] {
  return BY_WEAPON[weapon]
}

export function findSkin(weapon: SkinnedWeapon, id: string): Skin | null {
  return BY_WEAPON[weapon].find((s) => s.id === id) ?? null
}

/** The first skin alphabetically; every skinned weapon ships at least six. */
export function defaultSkin(weapon: SkinnedWeapon): Skin {
  const skin = BY_WEAPON[weapon][0]
  if (skin === undefined) throw new RangeError(`no skins found for ${weapon}`)
  return skin
}
