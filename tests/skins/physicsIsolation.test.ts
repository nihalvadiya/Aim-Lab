/**
 * BLOCKING physics-isolation test (PART B section 11 / B0.4 / section 15):
 * "hash the effective physics config for every (weapon, skin) pair and assert
 * all skins of the same weapon produce identical hashes, identical hitboxes,
 * identical fire timing, identical zoom values."
 *
 * Runs against the REAL files in `skins/`, not fixtures. Two layers:
 *  1. data: every skin file is valid under the closed schema, and the
 *     effective physics hash is identical across all skins of a weapon (and
 *     does change when the weapon's own physics changes, so the hash is not
 *     vacuous);
 *  2. code: no module on the hit / simulation / input path imports skin or
 *     viewmodel code, and `weapons.json` carries no cosmetic keys. Layer 1
 *     proves the skin pipeline cannot carry physics; layer 2 is what stops a
 *     renderer-only shortcut from feeding skin data back into hit timing.
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { canonicalJson, effectivePhysics, MIN_SKINS_PER_WEAPON, SKINNED_WEAPONS, validateSkin, type Skin, type SkinnedWeapon } from '../../core/skins'
import { WEAPONS_CONFIG, weaponByName } from '../../core/weapons'

const ROOT = path.resolve(__dirname, '..', '..')
const SKINS_DIR = path.join(ROOT, 'skins')

// The Riot skin names the (garbled) spec line gives as examples. The skins are
// original; none may reuse them.
const RIOT_EXAMPLE_NAMES = ['primodium', 'kuronami', 'singularity', 'phaseguard']

interface LoadedSkin {
  readonly skin: Skin
  readonly file: string
}

function loadAll(): Map<SkinnedWeapon, LoadedSkin[]> {
  const out = new Map<SkinnedWeapon, LoadedSkin[]>()
  for (const weapon of SKINNED_WEAPONS) {
    const dir = path.join(SKINS_DIR, weapon.toLowerCase())
    const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort() : []
    out.set(
      weapon,
      files.map((file) => ({ file, skin: validateSkin(JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) as unknown, weapon) }))
    )
  }
  return out
}

const SKINS = loadAll()
const ALL: LoadedSkin[] = [...SKINS.values()].flat()

function physicsHash(weapon: SkinnedWeapon, skin: Skin): string {
  const spec = weaponByName(weapon)
  if (spec === null) throw new Error(`weapons.json has no ${weapon}`)
  return createHash('sha256').update(canonicalJson(effectivePhysics(spec, skin))).digest('hex')
}

describe('skin files on disk', () => {
  it('has exactly the five skinned-weapon folders', () => {
    const dirs = fs
      .readdirSync(SKINS_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort()
    expect(dirs).toEqual(SKINNED_WEAPONS.map((w) => w.toLowerCase()).sort())
  })

  it('has at least 6 valid skins for every skinned weapon (30 shipped)', () => {
    for (const weapon of SKINNED_WEAPONS) expect(SKINS.get(weapon)!.length, weapon).toBeGreaterThanOrEqual(MIN_SKINS_PER_WEAPON)
    expect(ALL).toHaveLength(30)
  })

  it('names each file after the skin id, with unique ids and names per weapon', () => {
    for (const weapon of SKINNED_WEAPONS) {
      const loaded = SKINS.get(weapon)!
      for (const { skin, file } of loaded) expect(file).toBe(`${skin.id}.json`)
      expect(new Set(loaded.map((l) => l.skin.id)).size).toBe(loaded.length)
      expect(new Set(loaded.map((l) => l.skin.name.toLowerCase())).size).toBe(loaded.length)
    }
  })

  it('reuses none of the Riot skin names the spec gives as examples', () => {
    for (const { skin } of ALL) expect(RIOT_EXAMPLE_NAMES, skin.name).not.toContain(skin.name.toLowerCase())
  })
})

describe('physics isolation (blocking)', () => {
  it('weapons.json has an entry for every skinned weapon', () => {
    for (const weapon of SKINNED_WEAPONS) expect(weaponByName(weapon), weapon).not.toBeNull()
  })

  it('every skin of the same weapon yields the identical effective-physics hash', () => {
    for (const weapon of SKINNED_WEAPONS) {
      const hashes = new Set(SKINS.get(weapon)!.map(({ skin }) => physicsHash(weapon, skin)))
      expect(hashes.size, `${weapon} has skins whose physics differ`).toBe(1)
    }
  })

  it('every (weapon, skin) pair has identical hitboxes, fire timing and zoom to its weapon baseline', () => {
    for (const weapon of SKINNED_WEAPONS) {
      const spec = weaponByName(weapon)!
      for (const { skin } of SKINS.get(weapon)!) {
        const p = effectivePhysics(spec, skin)
        expect(canonicalJson(p.hitboxes), `${weapon}/${skin.id} hitboxes`).toBe(canonicalJson(effectivePhysics(spec, SKINS.get(weapon)![0]!.skin).hitboxes))
        expect(p.weapon.fireRateRps, `${weapon}/${skin.id} fire rate`).toBe(spec.fireRateRps)
        expect(p.weapon.adsFireRateRps).toBe(spec.adsFireRateRps)
        expect(p.weapon.equipSeconds).toBe(spec.equipSeconds)
        expect(p.weapon.reloadSeconds).toBe(spec.reloadSeconds)
        expect(canonicalJson(p.weapon.zoom), `${weapon}/${skin.id} zoom`).toBe(canonicalJson(spec.zoom))
      }
    }
  })

  it('the hash is not vacuous: changing the weapon\'s own physics changes it, and weapons differ from each other', () => {
    const phantom = weaponByName('Phantom')!
    const skin = SKINS.get('Phantom')![0]!.skin
    const base = createHash('sha256').update(canonicalJson(effectivePhysics(phantom, skin))).digest('hex')
    const faster = createHash('sha256').update(canonicalJson(effectivePhysics({ ...phantom, fireRateRps: phantom.fireRateRps + 1 }, skin))).digest('hex')
    expect(faster).not.toBe(base)
    const hashes = new Set(SKINNED_WEAPONS.map((w) => physicsHash(w, SKINS.get(w)![0]!.skin)))
    expect(hashes.size).toBe(SKINNED_WEAPONS.length)
  })
})

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...sourceFiles(full))
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full)
  }
  return out
}

describe('code path isolation (blocking)', () => {
  // Modules that exist only for looks. Nothing that resolves a shot, advances the
  // simulation, reads input or holds physics data may import them.
  const COSMETIC = /(from|import)\s*\(?\s*['"][^'"]*(skins|skin[A-Z]\w*|weaponModels|weaponView|viewmodel|Viewmodel)['"]/

  it('no module in core/, src/rt, src/sim, src/input or src/render imports skin or viewmodel code', () => {
    const offenders: string[] = []
    const dirs = ['core', 'src/rt', 'src/sim', 'src/input', 'src/render'].map((d) => path.join(ROOT, d))
    for (const file of dirs.flatMap(sourceFiles)) {
      const rel = path.relative(ROOT, file).replace(/\\/g, '/')
      // The skin schema and weapon models themselves live in core/ by design.
      if (rel === 'core/skins.ts' || rel === 'core/weaponModels.ts') continue
      if (COSMETIC.test(fs.readFileSync(file, 'utf8'))) offenders.push(rel)
    }
    expect(offenders).toEqual([])
  })

  it('hit detection never reads the three.js scene: no raycaster or scene-graph picking anywhere', () => {
    const offenders: string[] = []
    for (const file of ['core', 'src'].map((d) => path.join(ROOT, d)).flatMap(sourceFiles)) {
      if (/(Raycaster|intersectObjects?)/.test(fs.readFileSync(file, 'utf8'))) offenders.push(path.relative(ROOT, file).split(path.sep).join('/'))
    }
    expect(offenders).toEqual([])
  })

  it('the skin schema itself imports only weapon/hitbox physics types, never the reverse', () => {
    const skins = fs.readFileSync(path.join(ROOT, 'core', 'skins.ts'), 'utf8')
    const imports = [...skins.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1])
    expect(imports.sort()).toEqual(['./hitboxes', './weapons'])
  })

  it('weapons.json carries no cosmetic keys', () => {
    const text = fs.readFileSync(path.join(ROOT, 'weapons.json'), 'utf8')
    expect(text).not.toMatch(/"(skin|skins|albedo|metalness|roughness|emissive|palette|material|materials)"/i)
  })

  it('the weapons config the test hashes is the one the app loads', () => {
    expect(WEAPONS_CONFIG.weapons.map((w) => w.name)).toEqual(expect.arrayContaining([...SKINNED_WEAPONS]))
  })
})
