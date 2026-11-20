/**
 * Target placement (PART B 1.5, 5.2 + B15 correctness).
 *
 * A target stands in for an enemy's head, so its centre sits at HEAD HEIGHT —
 * the head hitbox's `centerYM` from hitboxes.json (1.55 m), scaled with the
 * bot about its feet (B1.5) — not on the floor. It is mounted on a thin,
 * non-scoring stand that runs from the floor to the target's lowest point, so
 * it never floats. Head height sits just under the 1.65 m eye line, which is
 * where a Valorant player's crosshair actually lives; resting a head-sized
 * target on the floor (the old rule, inherited from torso-sized blocks) made
 * every flick a downward one the game never asks for.
 *
 * Placement has two inputs besides the scale: the horizontal bearing (yaw)
 * and the ground distance. The elevation to the centre is derived from those
 * and reported as `pitchDeg`; a caller must never invent a separate pitch.
 * This module is the single source of that relationship, shared by the
 * renderer (where the mesh is drawn) and by the measurement controllers and
 * shot classifier (where the hit volume is), so the visible volume and the
 * analytic hit volume cannot disagree.
 *
 * Pure module: no DOM, no I/O, no allocation beyond the returned record.
 */
import { EYE_HEIGHT_M, HITBOX_CONFIG } from './hitboxes'
import { targetHalfExtentM } from './targets'

const DEG_TO_RAD = Math.PI / 180
const RAD_TO_DEG = 180 / Math.PI

/** Where a mounted target's centre actually is, in the stage frame. */
export interface TargetPlacement {
  /** Horizontal bearing from the eye to the centre (+ right), degrees. */
  readonly yawDeg: number
  /** Elevation from the eye to the centre (+ up), degrees. */
  readonly pitchDeg: number
  /** Centre X relative to the eye (+ right), metres. */
  readonly centerRelXM: number
  /** Centre Y relative to the eye (+ up), metres. */
  readonly centerRelYM: number
  /** Centre Z relative to the eye (forward is negative), metres. */
  readonly centerRelZM: number
  /** Centre height above the floor, metres (head height × bot scale). */
  readonly centerWorldYM: number
  /** Lowest point of the target above the floor = top of its stand, metres. */
  readonly bottomWorldYM: number
  /** Half-extent of the target (sphere radius / cube half-edge), metres. */
  readonly halfExtentM: number
  /** Uniform scale applied to the unit mesh (global x target). */
  readonly scale: number
}

export interface TargetPlacementOptions {
  /** Horizontal bearing from the eye (+ right), degrees. */
  readonly yawDeg: number
  /** Horizontal distance from the eye to the target's ground point, metres. */
  readonly distanceM: number
  /** The stage/Range target scale, before the global hitbox scale factor. */
  readonly targetScale: number
  /** Overrides the global scale factor (tests / calibration tools). */
  readonly scaleFactor?: number
}

function assertFinite(value: number, name: string): void {
  if (!Number.isFinite(value)) throw new RangeError(`${name} must be a finite number`)
}

/** Head-centre height above the floor for a bot scale factor (B1.5). */
export function targetCenterHeightM(scaleFactor: number = HITBOX_CONFIG.scaleFactor): number {
  return HITBOX_CONFIG.bot.head.centerYM * scaleFactor
}

/**
 * Place a target at head height at a horizontal bearing and distance, and
 * report its centre relative to the eye. The returned pitch is the *actual*
 * elevation of the centre.
 */
export function placeMountedTarget(options: TargetPlacementOptions): TargetPlacement {
  assertFinite(options.yawDeg, 'yawDeg')
  assertFinite(options.distanceM, 'distanceM')
  assertFinite(options.targetScale, 'targetScale')
  if (options.distanceM <= 0) throw new RangeError('distanceM must be a positive finite number')
  if (options.targetScale <= 0) throw new RangeError('targetScale must be a positive finite number')
  const scaleFactor = options.scaleFactor ?? HITBOX_CONFIG.scaleFactor
  if (!Number.isFinite(scaleFactor) || scaleFactor <= 0) {
    throw new RangeError('scaleFactor must be a positive finite number')
  }
  const scale = scaleFactor * options.targetScale
  const halfExtentM = targetHalfExtentM(options.targetScale, scaleFactor)
  const yaw = options.yawDeg * DEG_TO_RAD
  const centerWorldYM = targetCenterHeightM(scaleFactor)
  const centerRelYM = centerWorldYM - EYE_HEIGHT_M
  return {
    yawDeg: options.yawDeg,
    pitchDeg: Math.atan2(centerRelYM, options.distanceM) * RAD_TO_DEG,
    centerRelXM: options.distanceM * Math.sin(yaw),
    centerRelYM,
    centerRelZM: -options.distanceM * Math.cos(yaw),
    centerWorldYM,
    bottomWorldYM: centerWorldYM - halfExtentM,
    halfExtentM,
    scale
  }
}

/**
 * The elevation of a mounted target's centre at a distance and scale. This is
 * the pitch a trial's crosshair must reset to if the centre is to appear on
 * the crosshair at spawn. Thin wrapper for callers that only need the angle.
 */
export function mountedTargetPitchDeg(distanceM: number, targetScale: number, scaleFactor?: number): number {
  return placeMountedTarget({ yawDeg: 0, distanceM, targetScale, scaleFactor }).pitchDeg
}
