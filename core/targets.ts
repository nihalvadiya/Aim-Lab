/**
 * Practice-target geometry (replaces the humanoid bot as the shootable shape).
 *
 * Every target is one solid primitive — a sphere or a cube — resting on the
 * floor. Both shapes are parameterised by a single **half-extent**:
 *
 *   sphere: radius          = halfExtentM
 *   box:    half-edge       = halfExtentM
 *
 * That makes the grounding rule identical for both shapes: the centre sits at
 * `halfExtentM` above the floor, so the lowest point of the volume is exactly
 * `y = 0`. There is no independent vertical offset to get wrong, which is what
 * used to let a target sink under the floor or hover.
 *
 * The half-extent is `TARGET_BASE_HALF_EXTENT_M × scaleFactor × targetScale`.
 * `scaleFactor` is the Angular Size Reference tool's global multiplier; the
 * stage/Range scale is the per-target multiplier. The renderer and the shot
 * classifier both consume these functions, so the visible mesh and the
 * analytic hit volume cannot disagree.
 *
 * Pure module: no DOM, no I/O.
 */
import { HITBOX_CONFIG } from './hitboxes'

export const TARGET_SHAPES = ['sphere', 'box'] as const
export type TargetShape = (typeof TARGET_SHAPES)[number]

/**
 * Target size relative to a real head (user-tuned). 1.5× the head hitbox keeps
 * targets head-like and small — far from the old 2.4× torso-sized blocks —
 * while leaving a little room for fast flicks.
 */
export const TARGET_HEAD_MULTIPLIER = 1.5

/**
 * Half-extent of a target at scale 1 (metres): the bot's head-hitbox radius
 * from hitboxes.json (0.10 m) × TARGET_HEAD_MULTIPLIER = 0.15 m, i.e. ~0.69°
 * across at the 25 m mid preset and ~0.43° at 40 m. Derived, not duplicated:
 * the Angular Size tool's scale factor and any future hitbox measurement move
 * both together.
 */
export const TARGET_BASE_HALF_EXTENT_M: number = HITBOX_CONFIG.bot.head.radiusM * TARGET_HEAD_MULTIPLIER

/**
 * Precision core as a fraction of the half-extent. A ray through the inner
 * half of the target counts as a "headshot"/precision hit; the outer shell is
 * a normal body hit. At the mid preset the core is ~0.34° across.
 */
export const TARGET_CORE_FRACTION = 0.5

/** Smallest/largest per-target scale accepted by the spawners. */
export const TARGET_SCALE_MIN = 0.5
export const TARGET_SCALE_MAX = 2

/**
 * Shape presented by each stage. Variation is deliberate: a sphere invites a
 * round flick onto its centre, a box hides the corner-overshoot part of the
 * error, so alternating the two keeps the ladder from being trained on one
 * silhouette. `stage9` (the blind A/B flick battery) mirrors Stage 1 because it
 * replays the same ladder. Unknown ids fall back to a sphere.
 */
const STAGE_SHAPES: Readonly<Record<string, TargetShape>> = {
  warmup: 'sphere',
  stage1: 'box',
  stage2: 'sphere',
  stage3: 'sphere',
  stage4: 'box',
  stage5: 'box',
  stage6: 'sphere',
  stage7: 'sphere',
  stage9: 'box'
}

export function targetShapeForStage(stageId: string): TargetShape {
  return STAGE_SHAPES[stageId] ?? 'sphere'
}

/** Radius (metres) of the precision core inside a target half-extent. */
export function targetCoreRadiusM(halfExtentM: number): number {
  if (!Number.isFinite(halfExtentM) || halfExtentM <= 0) {
    throw new RangeError('halfExtentM must be a positive finite number')
  }
  return halfExtentM * TARGET_CORE_FRACTION
}

export function isTargetShape(value: unknown): value is TargetShape {
  return value === 'sphere' || value === 'box'
}

export function assertTargetShape(value: unknown, name = 'shape'): TargetShape {
  if (!isTargetShape(value)) {
    throw new RangeError(`${name} must be "sphere" or "box", got "${String(value)}"`)
  }
  return value
}

/**
 * Final half-extent in metres for a target scale. The scale must be positive
 * and finite; the global factor is validated by the hitbox config itself.
 */
export function targetHalfExtentM(
  targetScale: number,
  scaleFactor: number = HITBOX_CONFIG.scaleFactor
): number {
  if (!Number.isFinite(targetScale) || targetScale <= 0) {
    throw new RangeError('targetScale must be a positive finite number')
  }
  if (!Number.isFinite(scaleFactor) || scaleFactor <= 0) {
    throw new RangeError('scaleFactor must be a positive finite number')
  }
  return TARGET_BASE_HALF_EXTENT_M * scaleFactor * targetScale
}

/**
 * Nominal angular radius (degrees) of a target at a distance: `atan(r/d)`.
 *
 * For the sphere this is the exact silhouette radius. For the cube it is the
 * face half-angle; the corners subtend slightly more (`sqrt(2)·r` laterally),
 * which is why measurement error is reported in units of this nominal radius
 * and the classifier uses the exact volume, not this angle.
 */
export function targetAngularRadiusDeg(halfExtentM: number, distanceM: number): number {
  if (!Number.isFinite(halfExtentM) || halfExtentM <= 0) {
    throw new RangeError('halfExtentM must be a positive finite number')
  }
  if (!Number.isFinite(distanceM) || distanceM <= halfExtentM) {
    throw new RangeError('distanceM must be a finite number greater than halfExtentM')
  }
  return Math.atan(halfExtentM / distanceM) * (180 / Math.PI)
}

/** Full angular width (degrees) of a target at a distance. */
export function targetAngularDiameterDeg(halfExtentM: number, distanceM: number): number {
  return 2 * targetAngularRadiusDeg(halfExtentM, distanceM)
}
