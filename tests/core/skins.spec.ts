/**
 * Skin schema tests (PART B section 11): the schema is closed, so a skin file
 * cannot carry physics; plus the pure helpers (animated material, canonical
 * JSON, effectivePhysics).
 */
import { describe, expect, it } from 'vitest'
import {
  animatedMaterial,
  canonicalJson,
  effectivePhysics,
  MAX_EXTRA_PARTS,
  MAX_PART_COORD_M,
  validateSkin,
  type Skin,
  type SkinMaterial
} from '../../core/skins'
import { WEAPONS_CONFIG } from '../../core/weapons'

const MAT = { albedo: '#112233', metalness: 0.5, roughness: 0.4, emissive: '#000000' }

function skinObject(): Record<string, unknown> {
  return {
    id: 'test-skin',
    name: 'Test Skin',
    weapon: 'Phantom',
    palette: ['#112233', '#445566'],
    materials: { body: { ...MAT }, barrel: { ...MAT }, grip: { ...MAT }, magazine: { ...MAT }, accent: { ...MAT } },
    provenance: { origin: 'original', createdAt: '2026-11-19' }
  }
}

const PART = { shape: 'box', slot: 'accent', size: [0.01, 0.02, 0.1], position: [0, 0.07, -0.1] }

function withChange(change: (o: Record<string, unknown>) => void): unknown {
  const o = skinObject()
  change(o)
  return o
}

describe('validateSkin: accepts a well-formed skin', () => {
  it('returns the skin unchanged in meaning', () => {
    const skin = validateSkin(skinObject(), 'Phantom')
    expect(skin.id).toBe('test-skin')
    expect(skin.materials.body.albedo).toBe('#112233')
    expect(skin.provenance).toEqual({ origin: 'original', createdAt: '2026-11-19' })
    expect(skin.animations).toBeUndefined()
    expect(skin.extraParts).toBeUndefined()
  })

  it('accepts animations and extra parts, including a cylinder with axis and rotation', () => {
    const skin = validateSkin(
      withChange((o) => {
        o.animations = [{ slot: 'accent', parameter: 'emissive', periodSeconds: 3, amplitude: 0.5 }]
        o.extraParts = [PART, { shape: 'cylinder', slot: 'barrel', size: [0.01, 0.1], position: [0, 0, -0.2], axis: 'y', rotationDeg: [0, 90, 0] }]
      })
    )
    expect(skin.animations).toHaveLength(1)
    expect(skin.extraParts?.[1]?.axis).toBe('y')
    expect(skin.extraParts?.[1]?.rotationDeg).toEqual([0, 90, 0])
  })

  it('does not require an expected weapon', () => {
    expect(validateSkin(skinObject()).weapon).toBe('Phantom')
  })
})

describe('validateSkin: closed schema (cosmetic only)', () => {
  it('rejects a physics-like top-level key with a pointed message', () => {
    for (const key of ['damage', 'fireRate', 'hitbox', 'zoom', 'recoil', 'accuracy', 'magazine', 'reload', 'damageMultiplier']) {
      expect(() => validateSkin(withChange((o) => (o[key] = 1))), key).toThrow(/looks like a physics field/)
    }
  })

  it('rejects any other unknown key at every level', () => {
    expect(() => validateSkin(withChange((o) => (o.sparkle = true)))).toThrow(/not a known skin field/)
    expect(() => validateSkin(withChange((o) => ((o.materials as Record<string, unknown>).glow = MAT)))).toThrow(/not a known skin field/)
    expect(() => validateSkin(withChange((o) => ((o.materials as Record<string, Record<string, unknown>>).body!.shine = 1)))).toThrow(/not a known skin field/)
    expect(() => validateSkin(withChange((o) => (o.extraParts = [{ ...PART, mass: 1 }])))).toThrow(/not a known skin field/)
    expect(() =>
      validateSkin(withChange((o) => (o.animations = [{ slot: 'accent', parameter: 'emissive', periodSeconds: 3, amplitude: 0.5, damage: 9 }])))
    ).toThrow(/looks like a physics field/)
  })
})

describe('validateSkin: rejects malformed values', () => {
  const bad: Array<[string, (o: Record<string, unknown>) => void, RegExp]> = [
    ['empty id', (o) => (o.id = ''), /skin\.id/],
    ['id with capitals', (o) => (o.id = 'Bad Id'), /hyphens/],
    ['blank name', (o) => (o.name = '  '), /skin\.name/],
    ['unknown weapon', (o) => (o.weapon = 'Warden'), /skin\.weapon/],
    ['palette too short', (o) => (o.palette = ['#112233']), /2 to 6/],
    ['palette too long', (o) => (o.palette = Array(7).fill('#112233')), /2 to 6/],
    ['palette not a colour', (o) => (o.palette = ['#112233', 'red']), /#rrggbb/],
    ['missing slot', (o) => delete (o.materials as Record<string, unknown>).accent, /is required/],
    ['albedo not a colour', (o) => ((o.materials as Record<string, Record<string, unknown>>).body!.albedo = '#12'), /#rrggbb/],
    ['metalness above 1', (o) => ((o.materials as Record<string, Record<string, unknown>>).body!.metalness = 1.5), /0 to 1/],
    ['roughness NaN', (o) => ((o.materials as Record<string, Record<string, unknown>>).body!.roughness = Number.NaN), /0 to 1/],
    ['materials not an object', (o) => (o.materials = []), /must be an object/],
    ['skin not an object', () => undefined, /must be an object/],
    ['animations not an array', (o) => (o.animations = 'pulse'), /short array/],
    ['too many animations', (o) => (o.animations = Array(6).fill({ slot: 'accent', parameter: 'emissive', periodSeconds: 3, amplitude: 0.5 })), /short array/],
    ['unknown animated parameter', (o) => (o.animations = [{ slot: 'accent', parameter: 'albedo', periodSeconds: 3, amplitude: 0.5 }]), /parameter/],
    ['animation period too short', (o) => (o.animations = [{ slot: 'accent', parameter: 'emissive', periodSeconds: 0.1, amplitude: 0.5 }]), /between 0.5 and 30/],
    ['animation slot unknown', (o) => (o.animations = [{ slot: 'scope', parameter: 'emissive', periodSeconds: 3, amplitude: 0.5 }]), /slot/],
    ['extraParts not an array', (o) => (o.extraParts = {}), /at most/],
    ['too many extra parts', (o) => (o.extraParts = Array(MAX_EXTRA_PARTS + 1).fill(PART)), /at most/],
    ['part shape unknown', (o) => (o.extraParts = [{ ...PART, shape: 'sphere' }]), /box" or "cylinder/],
    ['box with 2 sizes', (o) => (o.extraParts = [{ ...PART, size: [0.01, 0.02] }]), /3 numbers/],
    ['cylinder with 3 sizes', (o) => (o.extraParts = [{ shape: 'cylinder', slot: 'barrel', size: [0.01, 0.1, 0.1], position: [0, 0, 0] }]), /2 numbers/],
    ['part too large', (o) => (o.extraParts = [{ ...PART, size: [0.01, 0.02, 0.5] }]), /at most/],
    ['part size not positive', (o) => (o.extraParts = [{ ...PART, size: [0.01, 0, 0.1] }]), /above 0/],
    ['part too far out', (o) => (o.extraParts = [{ ...PART, position: [0, 0, -(MAX_PART_COORD_M + 0.1)] }]), /weapon origin/],
    ['size value not a number', (o) => (o.extraParts = [{ ...PART, size: [0.01, 'tall', 0.1] }]), /finite number/],
    ['position value not a number', (o) => (o.extraParts = [{ ...PART, position: [0, 0, Number.NaN] }]), /finite number/],
    ['animation period not a number', (o) => (o.animations = [{ slot: 'accent', parameter: 'emissive', periodSeconds: 'fast', amplitude: 0.5 }]), /finite number/],
    ['position wrong length',(o) => (o.extraParts = [{ ...PART, position: [0, 0] }]), /three numbers/],
    ['axis on a box', (o) => (o.extraParts = [{ ...PART, axis: 'z' }]), /only applies to a cylinder/],
    ['axis invalid', (o) => (o.extraParts = [{ shape: 'cylinder', slot: 'barrel', size: [0.01, 0.1], position: [0, 0, 0], axis: 'x' }]), /"y" or "z"/],
    ['rotation out of range', (o) => (o.extraParts = [{ ...PART, rotationDeg: [0, 270, 0] }]), /180 degrees/],
    ['part slot unknown', (o) => (o.extraParts = [{ ...PART, slot: 'stock' }]), /slot/],
    ['provenance missing', (o) => delete o.provenance, /skin\.provenance/],
    ['provenance not an object', (o) => (o.provenance = 'original'), /skin\.provenance/],
    ['provenance origin not "original"', (o) => (o.provenance = { origin: 'riot', createdAt: '2026-11-19' }), /must be "original"/],
    ['provenance createdAt malformed', (o) => (o.provenance = { origin: 'original', createdAt: '11/19/2026' }), /YYYY-MM-DD/],
    ['provenance has an unknown key', (o) => (o.provenance = { origin: 'original', createdAt: '2026-11-19', source: 'riot' }), /not a known skin field/]
  ]
  for (const [label, change, message] of bad) {
    it(`rejects: ${label}`, () => {
      const value = label === 'skin not an object' ? 'nope' : withChange(change)
      expect(() => validateSkin(value)).toThrow(message)
    })
  }

  it('rejects a skin filed under the wrong weapon folder', () => {
    expect(() => validateSkin(skinObject(), 'Vandal')).toThrow(/is Phantom but the file is in the Vandal folder/)
  })
})

describe('animatedMaterial', () => {
  const material: SkinMaterial = { albedo: '#ffffff', metalness: 0.8, roughness: 0.6, emissive: '#ff8040' }

  it('returns the static material when no animation targets the slot', () => {
    const out = animatedMaterial(material, [{ slot: 'body', parameter: 'metalness', periodSeconds: 2, amplitude: 1 }], 'accent', 0.7)
    expect(out).toEqual(material)
  })

  it('swings metalness and roughness down from their static value, never above it', () => {
    const anims = [
      { slot: 'accent', parameter: 'metalness', periodSeconds: 2, amplitude: 0.5 },
      { slot: 'accent', parameter: 'roughness', periodSeconds: 2, amplitude: 0.5 }
    ] as const
    // sine is 0 at t=0 (wave 0.5) -> factor 0.75; at t=0.5 the wave peaks (1) -> factor 1.
    const mid = animatedMaterial(material, anims, 'accent', 0)
    expect(mid.metalness).toBeCloseTo(0.8 * 0.75, 10)
    expect(mid.roughness).toBeCloseTo(0.6 * 0.75, 10)
    const peak = animatedMaterial(material, anims, 'accent', 0.5)
    expect(peak.metalness).toBeCloseTo(0.8, 10)
  })

  it('scales emissive brightness, leaves the albedo alone, and keeps a valid #rrggbb', () => {
    const anims = [{ slot: 'accent', parameter: 'emissive', periodSeconds: 2, amplitude: 1 }] as const
    const trough = animatedMaterial(material, anims, 'accent', 1.5)
    expect(trough.emissive).toBe('#000000')
    expect(trough.albedo).toBe('#ffffff')
    const half = animatedMaterial(material, anims, 'accent', 0)
    expect(half.emissive).toBe('#804020')
    expect(half.emissive).toMatch(/^#[0-9a-f]{6}$/)
  })
})

describe('canonicalJson', () => {
  it('is independent of key order at every depth', () => {
    expect(canonicalJson({ b: 1, a: { d: [3, { y: 1, x: 2 }], c: null } })).toBe(canonicalJson({ a: { c: null, d: [3, { x: 2, y: 1 }] }, b: 1 }))
  })

  it('distinguishes different content', () => {
    expect(canonicalJson({ a: 1 })).not.toBe(canonicalJson({ a: 2 }))
    expect(canonicalJson([1, 2])).not.toBe(canonicalJson([2, 1]))
  })

  it('serialises primitives like JSON', () => {
    expect(canonicalJson('x')).toBe('"x"')
    expect(canonicalJson(null)).toBe('null')
  })
})

describe('effectivePhysics', () => {
  const spec = WEAPONS_CONFIG.weapons[0]!
  const skin = validateSkin(skinObject()) as Skin

  it('carries the weapons.json entry and the hitbox configuration', () => {
    const p = effectivePhysics(spec, skin)
    expect(p.weapon).toBe(spec)
    expect(p.hitboxes.bot.head.radiusM).toBeGreaterThan(0)
  })

  it('does not depend on the skin it is given', () => {
    const other = validateSkin(withChange((o) => ((o.materials as Record<string, Record<string, unknown>>).body!.albedo = '#abcdef')))
    expect(canonicalJson(effectivePhysics(spec, other))).toBe(canonicalJson(effectivePhysics(spec, skin)))
  })
})
