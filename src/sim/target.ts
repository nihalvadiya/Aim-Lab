/**
 * Shot classifier (PART B 5.2 + §7 endpoint error + B15 hit-test
 * correctness). Consumes the `ShotEvent` produced by src/rt/hit.ts (the
 * orientation AT the click event) and resolves it analytically against the
 * target's solid volume at its current position and size.
 *
 * A target is one primitive: a sphere or an axis-aligned cube, parameterised
 * by a single half-extent `R`. The precision "core" is a concentric sphere of
 * radius `R × TARGET_CORE_FRACTION`; a ray through it scores a headshot
 * (precision) hit, while the outer shell scores a normal body hit. The same
 * rule applies to both shapes, so the visible front marker and the analytic
 * precision zone agree.
 *
 * Endpoint error (§7): signed horizontal error = yaw of the ray minus yaw of
 * the target centre (positive = aiming right of centre); signed vertical
 * error = pitch of the ray minus pitch of the centre (positive = aiming above
 * centre). Both are also given in target-radius units (the nominal half-extent
 * seen at the slant distance), so ±1 is the nominal silhouette edge.
 *
 * Zero-allocation: results are written into a preallocated `out` object.
 */
import { EYE_HEIGHT_M, HITBOX_CONFIG } from '../../core/hitboxes'
import { TARGET_CORE_FRACTION, assertTargetShape, targetHalfExtentM, type TargetShape } from '../../core/targets'
import { rayAabb, raySphere } from '../rt/intersect'
import type { ShotEvent } from '../rt/hit'

const RAD_PER_DEG = Math.PI / 180
const DEG_PER_RAD = 180 / Math.PI

export type HitPart = 'core' | 'body'

/** Preallocated shot result (mutated in place by classifyShot). */
export interface ShotResult {
  /** Any part of the target was hit. */
  hit: boolean
  /** The part hit, or null on a miss. The precision core wins over the shell. */
  part: HitPart | null
  headshot: boolean
  bodyshot: boolean
  /** Signed horizontal error in degrees (positive = right of centre). */
  errorDegX: number
  /** Signed vertical error in degrees (positive = above centre). */
  errorDegY: number
  /** Horizontal error in target radii (±1 = nominal edge). */
  errorHeadRadiiX: number
  /** Vertical error in target radii. */
  errorHeadRadiiY: number
}

/**
 * An explicit target in the STAGE frame (the eye at the origin, +X right,
 * +Y up, −Z straight ahead at yaw 0). The camera may have turned away from
 * yaw 0 by the time of the click, so "in front" is decided against the shot
 * ray, not against −Z. Trials place targets at arbitrary yaw/pitch offsets and
 * scales, so the classifier must not assume the target stands straight ahead.
 */
export interface ShotTarget {
  /**
   * Solid primitive the target is rendered and tested as. Fields are mutable
   * on purpose: the viewport keeps one preallocated target per mode and fills
   * it each frame/trial (zero allocation in the hot path). Treat an instance
   * as owned by whichever loop filled it, not as a shared value.
   */
  shape: TargetShape
  /** Centre position relative to the eye, in metres. */
  centerXM: number
  centerYM: number
  centerZM: number
  /** Sphere radius / cube half-edge, metres. */
  halfExtentM: number
}

export function createShotResult(): ShotResult {
  return {
    hit: false,
    part: null,
    headshot: false,
    bodyshot: false,
    errorDegX: 0,
    errorDegY: 0,
    errorHeadRadiiX: 0,
    errorHeadRadiiY: 0
  }
}

/**
 * Resolve `shot` against a grounded target at lateral offset `botXM` (m) and
 * distance `distanceM` (m, straight ahead on −Z). Deterministic and
 * allocation-free. Free-play convenience wrapper over `classifyShotAt`.
 */
export function classifyShot(
  shot: ShotEvent,
  botXM: number,
  distanceM: number,
  out: ShotResult,
  shape: TargetShape = 'sphere',
  targetScale = 1
): ShotResult {
  const halfExtentM = targetHalfExtentM(targetScale)
  return classifyShotAt(
    shot,
    {
      shape,
      centerXM: botXM,
      // The classifier frame has its origin at the eye, so a target resting on
      // the floor sits `R − eyeHeight` below it.
      centerYM: halfExtentM - EYE_HEIGHT_M,
      centerZM: -distanceM,
      halfExtentM
    },
    out
  )
}

/**
 * Resolve `shot` against an explicit target position and size. The centre is
 * expressed in the stage frame, so any yaw/pitch offset (including the large
 * horizontal offsets Stage 1 specifies once the player has turned to face
 * them) and any target scale work with exactly the same arithmetic as the
 * straight-ahead case.
 */
export function classifyShotAt(shot: ShotEvent, target: ShotTarget, out: ShotResult): ShotResult {
  const halfExtentM = target.halfExtentM
  if (!Number.isFinite(halfExtentM) || halfExtentM <= 0) {
    throw new RangeError('target.halfExtentM must be a positive finite number')
  }
  const shape = assertTargetShape(target.shape, 'target.shape')
  const tx = target.centerXM
  const ty = target.centerYM
  const tz = target.centerZM
  if (!Number.isFinite(tx) || !Number.isFinite(ty) || !Number.isFinite(tz)) {
    throw new RangeError('target centre coordinates must be finite numbers')
  }

  // Target-centre direction → signed yaw/pitch errors. Defined for any
  // direction, including a target that is still behind the view.
  const yawTarget = Math.atan2(tx, -tz) // + = right of forward
  const planar = Math.sqrt(tx * tx + tz * tz)
  const pitchTarget = Math.atan2(ty, planar)
  const errX = shot.yawDeg * RAD_PER_DEG - yawTarget
  const errY = shot.pitchDeg * RAD_PER_DEG - pitchTarget
  out.errorDegX = errX * DEG_PER_RAD
  out.errorDegY = errY * DEG_PER_RAD
  const slant = Math.sqrt(tx * tx + ty * ty + tz * tz)
  // Behind the RAY, not behind the world −Z hemisphere: the camera may face
  // any yaw, so a target at +Z is perfectly reachable once the player has
  // turned that far. A target at or behind the eye is unreachable by a
  // forward ray and is a miss.
  const toTargetDot = shot.dirX * tx + shot.dirY * ty + shot.dirZ * tz
  const behind = toTargetDot <= 0
  // In front of the eye the tangent mapping is the lateral offset at the
  // target's distance. For a target behind the ray the tangent diverges and
  // flips sign past 90°, so the signed perpendicular (chord) offset is
  // reported instead — the only meaningful "how far off" figure there.
  const offXM = (behind ? Math.sin(errX) : Math.tan(errX)) * slant
  const offYM = (behind ? Math.sin(errY) : Math.tan(errY)) * slant
  out.errorHeadRadiiX = offXM / halfExtentM
  out.errorHeadRadiiY = offYM / halfExtentM

  // A target behind the ray is unreachable: a miss with the errors above and
  // no intersection test needed.
  if (behind) {
    out.hit = false
    out.part = null
    out.headshot = false
    out.bodyshot = false
    return out
  }

  const hit =
    shape === 'sphere'
      ? raySphere(shot.dirX, shot.dirY, shot.dirZ, tx, ty, tz, halfExtentM) !== null
      : rayAabb(shot.dirX, shot.dirY, shot.dirZ, tx, ty, tz, halfExtentM, halfExtentM, halfExtentM) !== null
  if (!hit) {
    out.hit = false
    out.part = null
    out.headshot = false
    out.bodyshot = false
    return out
  }

  // Precision core: a concentric sphere for both shapes, so the visible
  // bullseye and the analytic zone agree.
  const coreHit =
    raySphere(
      shot.dirX, shot.dirY, shot.dirZ,
      tx, ty, tz,
      halfExtentM * TARGET_CORE_FRACTION
    ) !== null
  out.hit = true
  out.part = coreHit ? 'core' : 'body'
  out.headshot = coreHit
  out.bodyshot = !coreHit
  return out
}

/** Shipped free-play scale factor, exported for callers that need the unit. */
export const FREE_PLAY_TARGET_HALF_EXTENT_M = targetHalfExtentM(1, HITBOX_CONFIG.scaleFactor)
