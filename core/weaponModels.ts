/**
 * Original procedural weapon geometry for the five skinned weapons, built from
 * boxes and cylinders: matte-first (12.1), consistent scale (metres, muzzle
 * along -z, origin near the receiver). These are our own simple shapes, not
 * copies of any game model. Pure data, independent of skins and of physics — a
 * skin only decides what colour/finish each part's slot gets.
 *
 * Each gun is assembled the way a real one reads: a receiver, a railed
 * handguard with vent slots, a barrel with a muzzle device, sights, a trigger
 * group, a curved magazine and a skeleton stock (or a slide and grip for the
 * pistol). Every part is a flat-shaded primitive, so the silhouette — not
 * texture detail — is what makes it recognisable at viewmodel distance.
 */
import { MATERIAL_SLOTS, MAX_MODEL_PART_SIZE_M, SKINNED_WEAPONS, validatePart, type ModelPart, type SkinnedWeapon } from './skins'

const box = (
  slot: ModelPart['slot'],
  size: [number, number, number],
  position: [number, number, number],
  rotationDeg?: [number, number, number]
): ModelPart => ({
  shape: 'box',
  slot,
  size,
  position,
  ...(rotationDeg === undefined ? {} : { rotationDeg })
})

const barrel = (
  slot: ModelPart['slot'],
  radius: number,
  length: number,
  position: [number, number, number]
): ModelPart => ({
  shape: 'cylinder',
  slot,
  size: [radius, length],
  position,
  axis: 'z'
})

/** A row of rail teeth; `barrel` slot by default so skins keep them gunmetal. */
function railTeeth(
  fromZ: number,
  count: number,
  step: number,
  y: number,
  size: [number, number, number] = [0.05, 0.009, 0.014]
): ModelPart[] {
  return Array.from({ length: count }, (_, i) => box('barrel', size, [0, y, fromZ - i * step]))
}

export const WEAPON_MODELS: Readonly<Record<SkinnedWeapon, readonly ModelPart[]>> = {
  // Vandal: long railed handguard, straight barrel with a muzzle device, a
  // curved magazine and the angular skeleton stock of the reference rifle.
  Vandal: [
    // Barrel comes first: it owns the muzzle-most position (checked by test).
    barrel('barrel', 0.0115, 0.3, [0, 0.018, -0.6]),
    barrel('barrel', 0.019, 0.07, [0, 0.018, -0.6]),
    box('barrel', [0.03, 0.05, 0.055], [0, 0.04, -0.44]),
    box('barrel', [0.048, 0.012, 0.3], [0, 0.066, -0.3]),
    ...railTeeth(-0.17, 7, 0.04, 0.076),
    box('body', [0.064, 0.082, 0.3], [0, 0.01, -0.3]),
    box('barrel', [0.004, 0.028, 0.1], [-0.033, 0.005, -0.265]),
    box('barrel', [0.004, 0.028, 0.1], [0.033, 0.005, -0.265]),
    box('accent', [0.066, 0.012, 0.014], [0, -0.006, -0.437]),
    box('barrel', [0.03, 0.016, 0.03], [0, 0.094, -0.42]),
    box('accent', [0.006, 0.03, 0.006], [0, 0.112, -0.42]),
    box('barrel', [0.004, 0.03, 0.02], [-0.013, 0.105, -0.42]),
    box('barrel', [0.004, 0.03, 0.02], [0.013, 0.105, -0.42]),
    // Receiver.
    box('body', [0.07, 0.1, 0.3], [0, 0.005, 0]),
    box('body', [0.062, 0.045, 0.26], [0, 0.068, 0]),
    box('barrel', [0.004, 0.03, 0.075], [0.0355, 0.022, 0.02]),
    box('barrel', [0.022, 0.012, 0.035], [0.044, 0.052, 0.07]),
    box('accent', [0.003, 0.02, 0.17], [-0.0355, 0.02, 0.02]),
    box('accent', [0.003, 0.02, 0.17], [0.0355, 0.02, 0.02]),
    box('body', [0.06, 0.04, 0.24], [0, -0.06, 0.02]),
    // Trigger group.
    box('barrel', [0.007, 0.007, 0.08], [0, -0.09, 0.02]),
    box('barrel', [0.007, 0.03, 0.007], [0, -0.078, -0.02]),
    box('accent', [0.007, 0.022, 0.009], [0, -0.068, 0.025]),
    // Black pinlines along the panel seams: the reference art is outlined in
    // black, and without them the blue body reads as one flat slab.
    box('barrel', [0.0025, 0.004, 0.26], [-0.0325, 0.041, -0.3]),
    box('barrel', [0.0025, 0.004, 0.26], [0.0325, 0.041, -0.3]),
    box('barrel', [0.0025, 0.004, 0.24], [-0.0355, 0.042, 0.02]),
    box('barrel', [0.0025, 0.004, 0.24], [0.0355, 0.042, 0.02]),
    // Skeleton stock: an open triangular frame, not a solid board.
    box('body', [0.042, 0.022, 0.175], [0, 0.052, 0.275]),
    box('body', [0.04, 0.022, 0.11], [0, 0.072, 0.25]),
    box('body', [0.038, 0.024, 0.185], [0, -0.045, 0.285], [16, 0, 0]),
    box('body', [0.044, 0.032, 0.03], [0, 0.012, 0.38]),
    box('body', [0.048, 0.14, 0.026], [0, -0.006, 0.405]),
    box('grip', [0.05, 0.12, 0.008], [0, -0.006, 0.42]),
    box('accent', [0.043, 0.008, 0.09], [0, 0.052, 0.285]),
    box('barrel', [0.043, 0.004, 0.18], [0, 0.038, 0.275]),
    // Pistol grip.
    box('grip', [0.036, 0.1, 0.05], [0, -0.105, 0.115], [18, 0, 0]),
    box('grip', [0.04, 0.014, 0.055], [0, -0.155, 0.088], [18, 0, 0]),
    box('accent', [0.037, 0.01, 0.05], [0, -0.118, 0.116], [18, 0, 0]),
    // Curved magazine (four segments) with a light witness stripe.
    box('magazine', [0.04, 0.055, 0.095], [0, -0.105, -0.045], [-4, 0, 0]),
    box('magazine', [0.04, 0.058, 0.09], [0, -0.152, -0.062], [-13, 0, 0]),
    box('magazine', [0.04, 0.05, 0.085], [0, -0.19, -0.092], [-24, 0, 0]),
    box('magazine', [0.042, 0.016, 0.088], [0, -0.216, -0.128], [-30, 0, 0]),
    box('accent', [0.0415, 0.008, 0.06], [0, -0.152, -0.062], [-13, 0, 0]),
    // Sights.
    box('barrel', [0.034, 0.018, 0.03], [0, 0.096, 0.02]),
    barrel('accent', 0.009, 0.012, [0, 0.108, 0.02]),
    // Muzzle ring, so the barrel terminates in a deliberate detail.
    barrel('accent', 0.0125, 0.012, [0, 0.018, -0.6])
  ],
  // Phantom: boxy railed handguard and the thick suppressor that defines it.
  Phantom: [
    barrel('barrel', 0.027, 0.24, [0, 0.018, -0.55]),
    barrel('barrel', 0.03, 0.02, [0, 0.018, -0.55]),
    box('barrel', [0.046, 0.012, 0.28], [0, 0.062, -0.28]),
    ...railTeeth(-0.16, 6, 0.04, 0.072),
    box('body', [0.066, 0.086, 0.3], [0, 0.008, -0.28]),
    box('barrel', [0.004, 0.03, 0.11], [-0.034, 0, -0.24]),
    box('barrel', [0.004, 0.03, 0.11], [0.034, 0, -0.24]),
    box('accent', [0.068, 0.012, 0.014], [0, -0.012, -0.42]),
    box('barrel', [0.032, 0.016, 0.03], [0, 0.09, -0.4]),
    box('accent', [0.006, 0.028, 0.006], [0, 0.107, -0.4]),
    box('body', [0.07, 0.1, 0.3], [0, 0, 0]),
    box('body', [0.062, 0.045, 0.26], [0, 0.062, 0]),
    box('barrel', [0.004, 0.028, 0.07], [0.0355, 0.018, 0.02]),
    box('accent', [0.003, 0.018, 0.16], [-0.0355, 0.016, 0.02]),
    box('accent', [0.003, 0.018, 0.16], [0.0355, 0.016, 0.02]),
    box('body', [0.06, 0.04, 0.24], [0, -0.062, 0.02]),
    box('barrel', [0.007, 0.007, 0.08], [0, -0.092, 0.02]),
    box('barrel', [0.007, 0.03, 0.007], [0, -0.08, -0.02]),
    box('accent', [0.007, 0.022, 0.009], [0, -0.07, 0.025]),
    box('body', [0.044, 0.034, 0.2], [0, 0.032, 0.29]),
    box('body', [0.04, 0.026, 0.13], [0, 0.058, 0.27]),
    box('body', [0.04, 0.026, 0.18], [0, -0.022, 0.3], [12, 0, 0]),
    box('body', [0.05, 0.12, 0.028], [0, -0.008, 0.41]),
    box('grip', [0.05, 0.1, 0.008], [0, -0.008, 0.427]),
    box('grip', [0.036, 0.1, 0.05], [0, -0.108, 0.115], [18, 0, 0]),
    box('grip', [0.04, 0.014, 0.055], [0, -0.158, 0.088], [18, 0, 0]),
    box('accent', [0.037, 0.01, 0.05], [0, -0.12, 0.116], [18, 0, 0]),
    box('magazine', [0.042, 0.07, 0.095], [0, -0.115, -0.03], [4, 0, 0]),
    box('magazine', [0.042, 0.06, 0.09], [0, -0.172, -0.038], [-6, 0, 0]),
    box('magazine', [0.044, 0.016, 0.09], [0, -0.205, -0.05], [-6, 0, 0]),
    box('accent', [0.0435, 0.008, 0.055], [0, -0.172, -0.038], [-6, 0, 0]),
    box('barrel', [0.036, 0.018, 0.03], [0, 0.09, 0.02]),
    barrel('accent', 0.009, 0.012, [0, 0.102, 0.02])
  ],
  // Spectre: compact SMG — short suppressor, stubby handguard, folding stock.
  Spectre: [
    barrel('barrel', 0.024, 0.16, [0, 0.016, -0.34]),
    barrel('barrel', 0.027, 0.018, [0, 0.016, -0.34]),
    box('barrel', [0.04, 0.01, 0.18], [0, 0.055, -0.2]),
    ...railTeeth(-0.13, 4, 0.04, 0.065, [0.042, 0.008, 0.012]),
    box('body', [0.06, 0.078, 0.2], [0, 0.006, -0.2]),
    box('barrel', [0.004, 0.026, 0.07], [-0.031, 0, -0.2]),
    box('barrel', [0.004, 0.026, 0.07], [0.031, 0, -0.2]),
    box('body', [0.066, 0.095, 0.26], [0, 0, 0.02]),
    box('body', [0.058, 0.04, 0.22], [0, 0.058, 0.02]),
    box('barrel', [0.004, 0.026, 0.06], [0.0335, 0.016, 0.05]),
    box('accent', [0.003, 0.016, 0.14], [-0.0335, 0.014, 0.02]),
    box('accent', [0.003, 0.016, 0.14], [0.0335, 0.014, 0.02]),
    box('body', [0.056, 0.038, 0.2], [0, -0.06, 0.03]),
    box('barrel', [0.007, 0.007, 0.07], [0, -0.088, 0.04]),
    box('barrel', [0.007, 0.028, 0.007], [0, -0.076, 0.005]),
    box('accent', [0.007, 0.02, 0.009], [0, -0.066, 0.045]),
    box('body', [0.036, 0.03, 0.14], [0, 0.022, 0.22]),
    box('body', [0.03, 0.028, 0.1], [0, -0.02, 0.24], [16, 0, 0]),
    box('body', [0.038, 0.09, 0.026], [0, 0, 0.3]),
    box('grip', [0.04, 0.08, 0.008], [0, 0, 0.315]),
    box('grip', [0.034, 0.095, 0.048], [0, -0.1, 0.1], [18, 0, 0]),
    box('grip', [0.038, 0.014, 0.052], [0, -0.148, 0.075], [18, 0, 0]),
    box('accent', [0.035, 0.01, 0.048], [0, -0.112, 0.101], [18, 0, 0]),
    box('magazine', [0.038, 0.06, 0.075], [0, -0.1, -0.02], [-2, 0, 0]),
    box('magazine', [0.038, 0.06, 0.07], [0, -0.145, -0.036], [-12, 0, 0]),
    box('magazine', [0.04, 0.014, 0.072], [0, -0.182, -0.058], [-12, 0, 0]),
    box('accent', [0.0395, 0.007, 0.05], [0, -0.145, -0.036], [-12, 0, 0]),
    box('barrel', [0.032, 0.016, 0.026], [0, 0.082, 0.03]),
    barrel('accent', 0.008, 0.01, [0, 0.093, 0.03])
  ],
  // Ghost: a service pistol — slide, exposed barrel, trigger guard, grip.
  Ghost: [
    barrel('barrel', 0.0105, 0.06, [0, 0.018, -0.12]),
    barrel('barrel', 0.013, 0.012, [0, 0.018, -0.12]),
    box('body', [0.028, 0.042, 0.22], [0, 0.012, 0]),
    box('barrel', [0.024, 0.016, 0.06], [0, -0.002, -0.035]),
    box('body', [0.026, 0.016, 0.11], [0, -0.012, -0.055]),
    box('barrel', [0.003, 0.012, 0.04], [0.0145, 0.012, 0.03]),
    box('accent', [0.002, 0.008, 0.12], [-0.0145, 0.02, 0]),
    box('accent', [0.002, 0.008, 0.12], [0.0145, 0.02, 0]),
    box('accent', [0.006, 0.008, 0.008], [0, 0.038, -0.098]),
    box('accent', [0.014, 0.006, 0.008], [0, 0.038, 0.085]),
    box('barrel', [0.024, 0.008, 0.006], [0, 0.034, 0.085]),
    box('barrel', [0.006, 0.03, 0.006], [0, -0.048, 0.026]),
    box('barrel', [0.007, 0.007, 0.05], [0, -0.062, 0.002]),
    box('accent', [0.006, 0.02, 0.008], [0, -0.045, 0.004]),
    box('grip', [0.03, 0.1, 0.048], [0, -0.078, 0.085], [16, 0, 0]),
    box('grip', [0.033, 0.014, 0.05], [0, -0.128, 0.062], [16, 0, 0]),
    box('accent', [0.031, 0.008, 0.04], [0, -0.085, 0.081], [16, 0, 0]),
    box('magazine', [0.026, 0.014, 0.04], [0, -0.132, 0.064], [16, 0, 0])
  ],
  // Operator: long precision rifle with a large optic and a heavy stock.
  Operator: [
    barrel('barrel', 0.012, 0.34, [0, 0.018, -0.62]),
    barrel('barrel', 0.018, 0.08, [0, 0.018, -0.62]),
    box('barrel', [0.032, 0.05, 0.06], [0, 0.04, -0.44]),
    box('body', [0.068, 0.084, 0.28], [0, 0.008, -0.28]),
    box('barrel', [0.04, 0.012, 0.24], [0, 0.058, -0.28]),
    ...railTeeth(-0.16, 5, 0.045, 0.068, [0.042, 0.009, 0.014]),
    box('barrel', [0.004, 0.03, 0.09], [-0.035, 0, -0.24]),
    box('barrel', [0.004, 0.03, 0.09], [0.035, 0, -0.24]),
    box('body', [0.074, 0.1, 0.32], [0, 0, 0.02]),
    box('body', [0.066, 0.045, 0.28], [0, 0.07, 0.02]),
    box('barrel', [0.004, 0.03, 0.08], [0.0375, 0.018, 0.06]),
    box('accent', [0.003, 0.018, 0.18], [-0.0375, 0.016, 0.02]),
    box('accent', [0.003, 0.018, 0.18], [0.0375, 0.016, 0.02]),
    box('body', [0.064, 0.04, 0.26], [0, -0.062, 0.03]),
    box('barrel', [0.007, 0.007, 0.08], [0, -0.092, 0.04]),
    box('barrel', [0.007, 0.03, 0.007], [0, -0.08, 0]),
    box('accent', [0.007, 0.022, 0.009], [0, -0.07, 0.045]),
    // Scope: tube, objective bell, turret and both mounts.
    barrel('accent', 0.026, 0.22, [0, 0.125, 0]),
    barrel('barrel', 0.033, 0.05, [0, 0.125, -0.105]),
    box('accent', [0.024, 0.03, 0.03], [0, 0.158, -0.02]),
    box('barrel', [0.02, 0.045, 0.025], [0, 0.095, -0.08]),
    box('barrel', [0.02, 0.045, 0.025], [0, 0.095, 0.08]),
    // Stock with adjustable cheek rest.
    box('body', [0.046, 0.034, 0.22], [0, 0.03, 0.32]),
    box('body', [0.044, 0.05, 0.14], [0, 0.062, 0.27]),
    box('body', [0.042, 0.03, 0.18], [0, -0.022, 0.33], [10, 0, 0]),
    box('body', [0.05, 0.14, 0.03], [0, -0.005, 0.44]),
    box('grip', [0.052, 0.11, 0.01], [0, -0.005, 0.458]),
    box('grip', [0.038, 0.105, 0.052], [0, -0.112, 0.13], [18, 0, 0]),
    box('grip', [0.042, 0.014, 0.056], [0, -0.165, 0.1], [18, 0, 0]),
    box('accent', [0.039, 0.01, 0.05], [0, -0.126, 0.131], [18, 0, 0]),
    box('magazine', [0.044, 0.08, 0.1], [0, -0.11, -0.01], [2, 0, 0]),
    box('magazine', [0.044, 0.05, 0.095], [0, -0.165, -0.02], [-6, 0, 0]),
    box('magazine', [0.046, 0.016, 0.095], [0, -0.198, -0.03], [-6, 0, 0])
  ]
}

/** Throws if any model is malformed or leaves a slot unused. Run at module load by the tests and viewer. */
export function validateWeaponModels(models: Readonly<Record<SkinnedWeapon, readonly ModelPart[]>>): void {
  for (const weapon of SKINNED_WEAPONS) {
    const parts = models[weapon]
    if (parts === undefined || parts.length === 0) throw new RangeError(`weapon model ${weapon} has no parts`)
    parts.forEach((p, i) => validatePart(p, `${weapon}.parts[${i}]`, MAX_MODEL_PART_SIZE_M))
    for (const slot of MATERIAL_SLOTS) {
      if (!parts.some((p) => p.slot === slot)) throw new RangeError(`weapon model ${weapon} never uses the "${slot}" slot, so skins could not recolour it`)
    }
  }
}

export interface ModelBounds {
  readonly center: readonly [number, number, number]
  /** Radius of a sphere around `center` that contains every part, ignoring part rotation (conservative). */
  readonly radius: number
}

function halfExtents(part: ModelPart): [number, number, number] {
  if (part.shape === 'box') return [(part.size[0] as number) / 2, (part.size[1] as number) / 2, (part.size[2] as number) / 2]
  const radius = part.size[0] as number
  const half = (part.size[1] as number) / 2
  return part.axis === 'y' ? [radius, half, radius] : [radius, radius, half]
}

export function modelBounds(parts: readonly ModelPart[]): ModelBounds {
  if (parts.length === 0) throw new RangeError('modelBounds needs at least one part')
  // Rotation can swing a part's corners out to its full half-diagonal, so each part is
  // bounded by a sphere of that radius around its position; the result encloses all of them.
  const spheres = parts.map((p) => {
    const h = halfExtents(p)
    return { position: p.position, reach: Math.hypot(h[0], h[1], h[2]) }
  })
  const centerOf = (axis: 0 | 1 | 2): number => {
    const lo = Math.min(...spheres.map((s) => (s.position[axis] as number) - s.reach))
    const hi = Math.max(...spheres.map((s) => (s.position[axis] as number) + s.reach))
    return (lo + hi) / 2
  }
  const center: [number, number, number] = [centerOf(0), centerOf(1), centerOf(2)]
  const radius = Math.max(
    ...spheres.map((s) => Math.hypot((s.position[0] as number) - center[0], (s.position[1] as number) - center[1], (s.position[2] as number) - center[2]) + s.reach)
  )
  return { center, radius }
}

/** Camera distance at which a sphere of `radius` just fits the vertical field of view, with a margin. */
export function framingDistance(radius: number, vFovDeg: number, margin = 1.15): number {
  if (!(radius > 0)) throw new RangeError('radius must be positive')
  if (!(vFovDeg > 0 && vFovDeg < 180)) throw new RangeError('vFovDeg must be between 0 and 180')
  return (radius * margin) / Math.sin((vFovDeg * Math.PI) / 360)
}

export const MIN_ORBIT_PITCH_DEG = -85
export const MAX_ORBIT_PITCH_DEG = 85

/** Camera position on a sphere around `target`; pitch is clamped so the camera never flips over the pole. */
export function orbitPosition(
  target: readonly [number, number, number],
  distance: number,
  yawDeg: number,
  pitchDeg: number
): [number, number, number] {
  const pitch = (Math.max(MIN_ORBIT_PITCH_DEG, Math.min(MAX_ORBIT_PITCH_DEG, pitchDeg)) * Math.PI) / 180
  const yaw = (yawDeg * Math.PI) / 180
  return [
    (target[0] as number) + distance * Math.cos(pitch) * Math.sin(yaw),
    (target[1] as number) + distance * Math.sin(pitch),
    (target[2] as number) + distance * Math.cos(pitch) * Math.cos(yaw)
  ]
}

export type ViewmodelMode = 'full' | 'reduced' | 'hidden'
export const VIEWMODEL_MODES: readonly ViewmodelMode[] = ['full', 'reduced', 'hidden']

/**
 * Camera-space resting place of the viewmodel: lower right, muzzle pointing
 * forward. Offset so the barrel line converges toward — but never across —
 * the screen centre, keeping the crosshair and the target clear.
 */
export const VIEWMODEL_POSITION: readonly [number, number, number] = [0.3, -0.27, -0.8]

/** The guns are modelled at true scale (~1 m); camera-space they need shrinking. */
export const VIEWMODEL_SCALE = 0.62
/** Muzzle turned a few degrees inward, as a held rifle points at the target. */
export const VIEWMODEL_YAW_DEG = 6
/** Roll, so the viewmodel is not a perfectly axis-aligned slab. */
export const VIEWMODEL_ROLL_DEG = 2

export interface ViewmodelPlacement {
  readonly visible: boolean
  readonly scale: number
  readonly opacity: number
}

/** Section 11's "viewmodel visibility (full / reduced / hidden)": reduced is smaller and translucent. */
export function viewmodelPlacement(mode: ViewmodelMode): ViewmodelPlacement {
  if (mode === 'full') return { visible: true, scale: 1, opacity: 1 }
  if (mode === 'reduced') return { visible: true, scale: 0.55, opacity: 0.45 }
  return { visible: false, scale: 0, opacity: 0 }
}
