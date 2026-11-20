/**
 * Weapon skins (PART B section 11, non-negotiable 4): "cosmetics never change
 * physics". A skin is data in `skins/<weapon>/<skinId>.json`: material slots,
 * a palette, optional animated material parameters and optional extra mesh
 * parts. The schema is CLOSED — every object rejects unknown keys, and a key
 * that looks like a physics field (damage, fire rate, hitbox, zoom, ...) gets
 * a specific message — so a skin file cannot carry physics at all. Physics
 * lives only in `weapons.json`; `effectivePhysics` below is what the blocking
 * isolation test hashes.
 *
 * This guards the skin DATA path. It is not a whole-app proof: that no other
 * module reads skin data into hit timing is pinned separately by a source
 * guard in `tests/skins/physicsIsolation.test.ts`.
 */
import type { WeaponSpec } from './weapons'
import { HITBOX_CONFIG, type HitboxConfig } from './hitboxes'

export const SKINNED_WEAPONS = ['Phantom', 'Vandal', 'Spectre', 'Ghost', 'Operator'] as const
export type SkinnedWeapon = (typeof SKINNED_WEAPONS)[number]

/** Every weapon model assigns each of its parts to one of these. */
export const MATERIAL_SLOTS = ['body', 'barrel', 'grip', 'magazine', 'accent'] as const
export type MaterialSlot = (typeof MATERIAL_SLOTS)[number]

export const MIN_SKINS_PER_WEAPON = 6

export interface SkinMaterial {
  /** `#rrggbb`. */
  readonly albedo: string
  readonly metalness: number
  readonly roughness: number
  /** `#rrggbb`; `#000000` means no emission. */
  readonly emissive: string
}

export type AnimatedParameter = 'metalness' | 'roughness' | 'emissive'
export const ANIMATED_PARAMETERS: readonly AnimatedParameter[] = ['metalness', 'roughness', 'emissive']

export interface SkinAnimation {
  readonly slot: MaterialSlot
  readonly parameter: AnimatedParameter
  /** Sine wave around the static value (emissive: scales brightness down from full). */
  readonly periodSeconds: number
  /** 0-1: how far the parameter swings. */
  readonly amplitude: number
}

/**
 * Non-negotiable 5 (provenance): every shipped config carries where its data
 * came from. A skin has no real-world fact to cite — it is original creative
 * work, not a claim about the game — so `origin` says that plainly rather
 * than fabricating a `source`/`verifiedAt` that would wrongly imply the
 * colours were looked up somewhere. `createdAt` is the one fact that exists.
 */
export interface SkinProvenance {
  readonly origin: 'original'
  /** YYYY-MM-DD. */
  readonly createdAt: string
}

export type PartShape = 'box' | 'cylinder'

/** One primitive of a procedural weapon mesh. Metres, weapon-local, the muzzle points along -z. */
export interface ModelPart {
  readonly shape: PartShape
  readonly slot: MaterialSlot
  /** box: [width, height, depth]; cylinder: [radius, length]. */
  readonly size: readonly number[]
  readonly position: readonly [number, number, number]
  /** Cylinders only: which axis they run along. Default 'z'. */
  readonly axis?: 'y' | 'z'
  /** Optional rotation about x, y, z in degrees. */
  readonly rotationDeg?: readonly [number, number, number]
}

export interface Skin {
  readonly id: string
  readonly name: string
  readonly weapon: SkinnedWeapon
  /** 2-6 swatches shown by the skin picker. */
  readonly palette: readonly string[]
  readonly materials: Readonly<Record<MaterialSlot, SkinMaterial>>
  readonly provenance: SkinProvenance
  readonly animations?: readonly SkinAnimation[]
  readonly extraParts?: readonly ModelPart[]
}

/** A skin may not grow a part this far from the weapon origin or this large: viewmodel bulk can occlude targets. */
export const MAX_PART_COORD_M = 0.7
export const MAX_PART_SIZE_M = 0.4
/** Base weapon models (ours, reviewed) may be longer than any single skin-added part. */
export const MAX_MODEL_PART_SIZE_M = 0.6
export const MAX_EXTRA_PARTS = 6

const HEX6 = /^#[0-9a-fA-F]{6}$/
const ID_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const PHYSICS_LIKE =
  /damage|fire|rate|hit|zoom|recoil|accura|spread|magazine|reload|equip|speed|range|penetrat|cost|ballistic|physics|tracer|scope/i

function fail(path: string, message: string): never {
  throw new RangeError(`invalid skin: ${path} ${message}`)
}

function asRecord(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) fail(path, 'must be an object')
  return value as Record<string, unknown>
}

/** Closed schema: any key outside `allowed` is an error, with a pointed message for physics-like names. */
function assertClosed(obj: Record<string, unknown>, allowed: readonly string[], path: string): void {
  for (const key of Object.keys(obj)) {
    if (allowed.includes(key)) continue
    if (PHYSICS_LIKE.test(key)) fail(`${path}.${key}`, 'looks like a physics field; skins are cosmetic only and physics lives in weapons.json')
    fail(`${path}.${key}`, 'is not a known skin field')
  }
}

function asString(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) fail(path, 'must be a non-empty string')
  return value as string
}

function asHex(value: unknown, path: string): string {
  if (typeof value !== 'string' || !HEX6.test(value)) fail(path, 'must be a #rrggbb colour')
  return value as string
}

function asUnit(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) fail(path, 'must be a number from 0 to 1')
  return value as number
}

function asFinite(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(path, 'must be a finite number')
  return value as number
}

function asVec3(value: unknown, path: string): [number, number, number] {
  if (!Array.isArray(value) || value.length !== 3) fail(path, 'must be an array of three numbers')
  const v = value as unknown[]
  return [asFinite(v[0], `${path}[0]`), asFinite(v[1], `${path}[1]`), asFinite(v[2], `${path}[2]`)]
}

function asSlot(value: unknown, path: string): MaterialSlot {
  if (typeof value !== 'string' || !(MATERIAL_SLOTS as readonly string[]).includes(value)) {
    fail(path, `must be one of ${MATERIAL_SLOTS.join(', ')}`)
  }
  return value as MaterialSlot
}

export function validateMaterial(value: unknown, path: string): SkinMaterial {
  const o = asRecord(value, path)
  assertClosed(o, ['albedo', 'metalness', 'roughness', 'emissive'], path)
  return {
    albedo: asHex(o.albedo, `${path}.albedo`),
    metalness: asUnit(o.metalness, `${path}.metalness`),
    roughness: asUnit(o.roughness, `${path}.roughness`),
    emissive: asHex(o.emissive, `${path}.emissive`)
  }
}

export function validatePart(value: unknown, path: string, maxSizeM: number = MAX_PART_SIZE_M): ModelPart {
  const o = asRecord(value, path)
  assertClosed(o, ['shape', 'slot', 'size', 'position', 'axis', 'rotationDeg'], path)
  const shape = o.shape
  if (shape !== 'box' && shape !== 'cylinder') fail(`${path}.shape`, 'must be "box" or "cylinder"')
  const expected = shape === 'box' ? 3 : 2
  if (!Array.isArray(o.size) || o.size.length !== expected) fail(`${path}.size`, `must have ${expected} numbers for a ${shape}`)
  const size = (o.size as unknown[]).map((n, i) => {
    const v = asFinite(n, `${path}.size[${i}]`)
    if (v <= 0 || v > maxSizeM) fail(`${path}.size[${i}]`, `must be above 0 and at most ${maxSizeM} m`)
    return v
  })
  const position = asVec3(o.position, `${path}.position`)
  position.forEach((v, i) => {
    if (Math.abs(v) > MAX_PART_COORD_M) fail(`${path}.position[${i}]`, `must be within ${MAX_PART_COORD_M} m of the weapon origin`)
  })
  let axis: 'y' | 'z' | undefined
  if (o.axis !== undefined) {
    if (shape !== 'cylinder') fail(`${path}.axis`, 'only applies to a cylinder')
    if (o.axis !== 'y' && o.axis !== 'z') fail(`${path}.axis`, 'must be "y" or "z"')
    axis = o.axis
  }
  let rotationDeg: [number, number, number] | undefined
  if (o.rotationDeg !== undefined) {
    rotationDeg = asVec3(o.rotationDeg, `${path}.rotationDeg`)
    rotationDeg.forEach((v, i) => {
      if (Math.abs(v) > 180) fail(`${path}.rotationDeg[${i}]`, 'must be within +/-180 degrees')
    })
  }
  const part: ModelPart = { shape, slot: asSlot(o.slot, `${path}.slot`), size, position }
  return { ...part, ...(axis === undefined ? {} : { axis }), ...(rotationDeg === undefined ? {} : { rotationDeg }) }
}

function validateAnimation(value: unknown, path: string): SkinAnimation {
  const o = asRecord(value, path)
  assertClosed(o, ['slot', 'parameter', 'periodSeconds', 'amplitude'], path)
  if (typeof o.parameter !== 'string' || !(ANIMATED_PARAMETERS as readonly string[]).includes(o.parameter)) {
    fail(`${path}.parameter`, `must be one of ${ANIMATED_PARAMETERS.join(', ')}`)
  }
  const period = asFinite(o.periodSeconds, `${path}.periodSeconds`)
  if (period < 0.5 || period > 30) fail(`${path}.periodSeconds`, 'must be between 0.5 and 30 seconds')
  return {
    slot: asSlot(o.slot, `${path}.slot`),
    parameter: o.parameter as AnimatedParameter,
    periodSeconds: period,
    amplitude: asUnit(o.amplitude, `${path}.amplitude`)
  }
}

/**
 * Validates an untrusted parsed `skins/<weapon>/<skinId>.json`. `expectedWeapon`
 * (the folder it was found in) must match the file's own `weapon` field, so a
 * file cannot be dropped into another weapon's folder.
 */
export function validateSkin(value: unknown, expectedWeapon?: SkinnedWeapon): Skin {
  const o = asRecord(value, 'skin')
  assertClosed(o, ['id', 'name', 'weapon', 'palette', 'materials', 'provenance', 'animations', 'extraParts'], 'skin')
  const id = asString(o.id, 'skin.id')
  if (!ID_PATTERN.test(id)) fail('skin.id', 'must be lowercase words joined by hyphens')
  if (typeof o.weapon !== 'string' || !(SKINNED_WEAPONS as readonly string[]).includes(o.weapon)) {
    fail('skin.weapon', `must be one of ${SKINNED_WEAPONS.join(', ')}`)
  }
  const weapon = o.weapon as SkinnedWeapon
  if (expectedWeapon !== undefined && weapon !== expectedWeapon) fail('skin.weapon', `is ${weapon} but the file is in the ${expectedWeapon} folder`)

  if (!Array.isArray(o.palette) || o.palette.length < 2 || o.palette.length > 6) fail('skin.palette', 'must have 2 to 6 colours')
  const palette = (o.palette as unknown[]).map((c, i) => asHex(c, `skin.palette[${i}]`))

  const mats = asRecord(o.materials, 'skin.materials')
  assertClosed(mats, MATERIAL_SLOTS, 'skin.materials')
  const materials = {} as Record<MaterialSlot, SkinMaterial>
  for (const slot of MATERIAL_SLOTS) {
    if (mats[slot] === undefined) fail(`skin.materials.${slot}`, 'is required: every slot needs a material')
    materials[slot] = validateMaterial(mats[slot], `skin.materials.${slot}`)
  }

  const prov = asRecord(o.provenance, 'skin.provenance')
  assertClosed(prov, ['origin', 'createdAt'], 'skin.provenance')
  if (prov.origin !== 'original') fail('skin.provenance.origin', 'must be "original" — this schema has no other kind yet')
  const createdAt = asString(prov.createdAt, 'skin.provenance.createdAt')
  if (!DATE_PATTERN.test(createdAt)) fail('skin.provenance.createdAt', 'must be YYYY-MM-DD')
  const provenance: SkinProvenance = { origin: 'original', createdAt }

  let animations: SkinAnimation[] | undefined
  if (o.animations !== undefined) {
    if (!Array.isArray(o.animations) || o.animations.length > MATERIAL_SLOTS.length) fail('skin.animations', 'must be a short array')
    animations = (o.animations as unknown[]).map((a, i) => validateAnimation(a, `skin.animations[${i}]`))
  }

  let extraParts: ModelPart[] | undefined
  if (o.extraParts !== undefined) {
    if (!Array.isArray(o.extraParts) || o.extraParts.length > MAX_EXTRA_PARTS) fail('skin.extraParts', `must be an array of at most ${MAX_EXTRA_PARTS} parts`)
    extraParts = (o.extraParts as unknown[]).map((p, i) => validatePart(p, `skin.extraParts[${i}]`))
  }

  return {
    id,
    name: asString(o.name, 'skin.name'),
    weapon,
    palette,
    materials,
    provenance,
    ...(animations === undefined ? {} : { animations }),
    ...(extraParts === undefined ? {} : { extraParts })
  }
}

/**
 * A material at time `tSeconds` with the skin's animations applied. Pure and
 * allocation-light on purpose; the training viewport never calls it (section
 * 10.4: no animation during active trials) — only the rotation viewer does.
 */
export function animatedMaterial(material: SkinMaterial, animations: readonly SkinAnimation[], slot: MaterialSlot, tSeconds: number): SkinMaterial {
  let { metalness, roughness } = material
  let emissiveScale = 1
  for (const a of animations) {
    if (a.slot !== slot) continue
    // 0..1 sine, so the value swings DOWN from its static maximum by `amplitude`.
    const wave = 0.5 + 0.5 * Math.sin((2 * Math.PI * tSeconds) / a.periodSeconds)
    const factor = 1 - a.amplitude * (1 - wave)
    if (a.parameter === 'metalness') metalness *= factor
    else if (a.parameter === 'roughness') roughness *= factor
    else emissiveScale *= factor
  }
  if (emissiveScale === 1) return { ...material, metalness, roughness }
  const hex = material.emissive
  const channel = (offset: number): string =>
    Math.round(parseInt(hex.slice(offset, offset + 2), 16) * emissiveScale)
      .toString(16)
      .padStart(2, '0')
  return { ...material, metalness, roughness, emissive: `#${channel(1)}${channel(3)}${channel(5)}` }
}

/** JSON with object keys sorted at every depth, so equal content always serialises identically (hash input). */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (typeof value === 'object' && value !== null) {
    const o = value as Record<string, unknown>
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}

export interface EffectivePhysics {
  /** The whole `weapons.json` entry: fire timing, equip/reload, accuracy, zoom, damage, recoil. */
  readonly weapon: WeaponSpec
  /** The bot hitbox configuration shots are resolved against. */
  readonly hitboxes: HitboxConfig
}

/**
 * Everything that decides how a shot behaves for this weapon. It takes the
 * skin so the isolation test exercises the real call shape with a real skin
 * — and reads nothing from it. If this function ever starts depending on
 * `skin`, the blocking test fails because hashes diverge across skins.
 */
export function effectivePhysics(spec: WeaponSpec, _skin: Skin): EffectivePhysics {
  return { weapon: spec, hitboxes: HITBOX_CONFIG }
}
