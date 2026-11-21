import { describe, expect, it } from 'vitest'
import { MATERIAL_SLOTS, SKINNED_WEAPONS, type ModelPart } from '../../core/skins'
import {
  framingDistance,
  MAX_ORBIT_PITCH_DEG,
  MIN_ORBIT_PITCH_DEG,
  modelBounds,
  orbitPosition,
  validateWeaponModels,
  VIEWMODEL_MODES,
  VIEWMODEL_POSITION,
  viewmodelPlacement,
  WEAPON_MODELS
} from '../../core/weaponModels'

describe('WEAPON_MODELS', () => {
  it('has a valid model for every skinned weapon that uses all five slots', () => {
    expect(() => validateWeaponModels(WEAPON_MODELS)).not.toThrow()
    for (const weapon of SKINNED_WEAPONS) {
      for (const slot of MATERIAL_SLOTS) expect(WEAPON_MODELS[weapon].some((p) => p.slot === slot)).toBe(true)
    }
  })

  it('points every muzzle forward: the barrel part sits at the most negative z', () => {
    for (const weapon of SKINNED_WEAPONS) {
      const barrel = WEAPON_MODELS[weapon].find((p) => p.slot === 'barrel')!
      const minZ = Math.min(...WEAPON_MODELS[weapon].map((p) => p.position[2]))
      expect(barrel.position[2]).toBe(minZ)
    }
  })

  it('keeps the long gun longer than the pistol (consistent scale)', () => {
    expect(modelBounds(WEAPON_MODELS.Operator).radius).toBeGreaterThan(modelBounds(WEAPON_MODELS.Ghost).radius)
  })

  it('rejects an empty model, a model missing a slot, and a malformed part', () => {
    const ok = WEAPON_MODELS
    expect(() => validateWeaponModels({ ...ok, Ghost: [] })).toThrow(/no parts/)
    expect(() => validateWeaponModels({ ...ok, Ghost: ok.Ghost.filter((p) => p.slot !== 'accent') })).toThrow(/never uses the "accent" slot/)
    const broken: ModelPart = { shape: 'box', slot: 'body', size: [0.1, 0.1], position: [0, 0, 0] }
    expect(() => validateWeaponModels({ ...ok, Ghost: [...ok.Ghost, broken] })).toThrow(/3 numbers/)
  })
})

describe('modelBounds', () => {
  it('bounds a single box around its position', () => {
    const b = modelBounds([{ shape: 'box', slot: 'body', size: [0.2, 0.2, 0.2], position: [1, 0, 0] }])
    expect(b.center).toEqual([1, 0, 0])
    expect(b.radius).toBeCloseTo(Math.hypot(0.1, 0.1, 0.1), 10)
  })

  it('covers cylinders along either axis', () => {
    const z = modelBounds([{ shape: 'cylinder', slot: 'barrel', size: [0.01, 0.4], position: [0, 0, 0], axis: 'z' }])
    const y = modelBounds([{ shape: 'cylinder', slot: 'barrel', size: [0.01, 0.4], position: [0, 0, 0], axis: 'y' }])
    expect(z.radius).toBeCloseTo(Math.hypot(0.01, 0.01, 0.2), 10)
    expect(y.radius).toBeCloseTo(Math.hypot(0.01, 0.2, 0.01), 10)
  })

  it('refuses an empty part list', () => {
    expect(() => modelBounds([])).toThrow(/at least one part/)
  })
})

describe('framingDistance', () => {
  it('fits a sphere in the vertical FOV with the margin', () => {
    // 60 degree vFOV: sin(30 deg) = 0.5, so distance = radius * margin / 0.5.
    expect(framingDistance(1, 60, 1)).toBeCloseTo(2, 10)
    expect(framingDistance(1, 60)).toBeCloseTo(2.3, 10)
  })

  it('rejects a non-positive radius and an out-of-range FOV', () => {
    expect(() => framingDistance(0, 60)).toThrow(/radius/)
    expect(() => framingDistance(1, 0)).toThrow(/vFovDeg/)
    expect(() => framingDistance(1, 180)).toThrow(/vFovDeg/)
  })
})

describe('orbitPosition', () => {
  it('sits straight ahead on +z at yaw 0, pitch 0', () => {
    const p = orbitPosition([0, 0, 0], 2, 0, 0)
    expect(p[0]).toBeCloseTo(0, 10)
    expect(p[1]).toBeCloseTo(0, 10)
    expect(p[2]).toBeCloseTo(2, 10)
  })

  it('moves to +x at yaw 90 and keeps the distance to the target', () => {
    const t: [number, number, number] = [1, 2, 3]
    const p = orbitPosition(t, 2, 90, 30)
    expect(Math.hypot(p[0] - 1, p[1] - 2, p[2] - 3)).toBeCloseTo(2, 10)
    expect(p[0]).toBeGreaterThan(1)
  })

  it('clamps pitch so the camera cannot flip over the pole', () => {
    const top = orbitPosition([0, 0, 0], 1, 0, 500)
    expect(top[1]).toBeCloseTo(Math.sin((MAX_ORBIT_PITCH_DEG * Math.PI) / 180), 10)
    const bottom = orbitPosition([0, 0, 0], 1, 0, -500)
    expect(bottom[1]).toBeCloseTo(Math.sin((MIN_ORBIT_PITCH_DEG * Math.PI) / 180), 10)
  })
})

describe('viewmodelPlacement', () => {
  it('full is opaque at full size, reduced is smaller and translucent, hidden is absent', () => {
    expect(viewmodelPlacement('full')).toEqual({ visible: true, scale: 1, opacity: 1 })
    const reduced = viewmodelPlacement('reduced')
    expect(reduced.visible).toBe(true)
    expect(reduced.scale).toBeLessThan(1)
    expect(reduced.opacity).toBeLessThan(1)
    expect(viewmodelPlacement('hidden').visible).toBe(false)
  })

  it('covers every mode', () => {
    for (const mode of VIEWMODEL_MODES) expect(typeof viewmodelPlacement(mode).visible).toBe('boolean')
  })

  it('keeps the barrel line off the screen centre at every distance (never across the crosshair)', () => {
    // The muzzle line stays at the same x/y offset while z grows, so it can only approach the
    // centre asymptotically: the offset itself must be non-zero on both axes.
    expect(Math.abs(VIEWMODEL_POSITION[0])).toBeGreaterThan(0.1)
    expect(Math.abs(VIEWMODEL_POSITION[1])).toBeGreaterThan(0.1)
  })
})
