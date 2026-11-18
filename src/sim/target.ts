/**
 * Shot classifier (PART B 5.2 + §7 endpoint error + B15 hit-test
 * correctness). Consumes the `ShotEvent` produced by src/rt/hit.ts (the
 * orientation AT the click event) and resolves it analytically against the
 * bot's hit volumes at its current lateral position and distance.
 *
 * Part priority: head sphere first (a ray through both volumes counts as a
 * headshot — matching the range-bot rule that the neck counts toward the
 * head), then upper body, then legs. Boundary rays (tangent to the sphere,
 * lying in a box face) hit — the boundary belongs to the volume.
 *
 * Endpoint error (§7): signed horizontal error = yaw of the ray minus yaw
 * of the head centre (positive = aiming right of centre); signed vertical
 * error = pitch of the ray minus pitch of the head centre (positive =
 * aiming above centre). Both are also given in head-radius units, converted
 * with the slant distance to the head centre (targets stand near the
 * horizon in every stage, so the slant/plane distinction is far below
 * measurement precision; noted in docs/CHANGELOG.md).
 *
 * Zero-allocation: results are written into a preallocated `out` object.
 */
import { HITBOX_CONFIG } from '../../core/hitboxes'
import { rayAabb, raySphere } from '../rt/intersect'
import type { ShotEvent } from '../rt/hit'

const RAD_PER_DEG = Math.PI / 180
const DEG_PER_RAD = 180 / Math.PI

export type HitPart = 'head' | 'upperBody' | 'legs'

/** Preallocated shot result (mutated in place by classifyShot). */
export interface ShotResult {
  /** Any part was hit. */
  hit: boolean
  /** The part hit, or null on a miss. Head has priority over body. */
  part: HitPart | null
  headshot: boolean
  bodyshot: boolean
  /** Signed horizontal error in degrees (positive = right of head centre). */
  errorDegX: number
  /** Signed vertical error in degrees (positive = above head centre). */
  errorDegY: number
  /** Horizontal error in head radii (±1 = edge of head). */
  errorHeadRadiiX: number
  /** Vertical error in head radii. */
  errorHeadRadiiY: number
}

/**
 * An explicit target in the STAGE frame (the eye at the origin, +X right,
 * +Y up, −Z straight ahead at yaw 0). The camera may have turned away from
 * yaw 0 by the time of the click, so "in front" is decided against the shot
 * ray, not against −Z. Stage trials place targets at arbitrary yaw/pitch
 * offsets and scales, so the classifier must not assume the bot stands
 * straight ahead.
 */
export interface ShotTarget {
  /** Head-centre position relative to the eye, in metres. */
  readonly headCenterXM: number
  readonly headCenterYM: number
  readonly headCenterZM: number
  /** Uniform scale of the hit volumes about the bot's feet (B1.5 × stage). */
  readonly scale: number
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
 * Resolve `shot` against the bot standing at lateral offset `botXM` (m)
 * and distance `distanceM` (m, straight ahead on −Z). Deterministic and
 * allocation-free. Free-play convenience wrapper over `classifyShotAt`.
 */
export function classifyShot(shot: ShotEvent, botXM: number, distanceM: number, out: ShotResult): ShotResult {
  const cfg = HITBOX_CONFIG
  const s = cfg.scaleFactor
  // The tool's scale factor (B1.5) is a uniform scale of the whole bot
  // about its origin (the feet): every linear dimension AND every height
  // is multiplied by s. The viewport applies the identical transform to
  // the bot meshes (bot.scale.setScalar(s)), so the rendered volume and
  // this analytic volume agree exactly at any scale (B15 correctness).
  return classifyShotAt(
    shot,
    { headCenterXM: botXM, headCenterYM: cfg.bot.head.centerYM * s, headCenterZM: -distanceM, scale: s },
    out
  )
}

/**
 * Resolve `shot` against an explicit target position and scale. The head
 * centre is expressed in the stage frame, so any yaw/pitch offset (including
 * the > 90° horizontal offsets Stage 1 specifies, once the player has turned
 * to face them) and any target scale work with exactly the same arithmetic as
 * the straight-ahead case.
 */
export function classifyShotAt(shot: ShotEvent, target: ShotTarget, out: ShotResult): ShotResult {
  const cfg = HITBOX_CONFIG
  if (!Number.isFinite(target.scale) || target.scale <= 0) {
    throw new RangeError('target.scale must be a positive finite number')
  }
  const s = target.scale
  const headR = cfg.bot.head.radiusM * s
  const ub = cfg.bot.upperBody
  const legs = cfg.bot.legs
  const tx = target.headCenterXM
  const ty = target.headCenterYM
  const tz = target.headCenterZM
  if (!Number.isFinite(tx) || !Number.isFinite(ty) || !Number.isFinite(tz)) {
    throw new RangeError('target head centre coordinates must be finite numbers')
  }
  // The bot's feet sit directly below the head centre by the (scaled) head
  // height; every volume is positioned from those feet.
  const feetY = ty - cfg.bot.head.centerYM * s

  // Head-centre direction → signed yaw/pitch errors. Defined for any
  // direction, including the > 90° Stage 1 offsets when the player has not
  // turned far enough (the errors then describe a large under/overflick).
  const yawTarget = Math.atan2(tx, -tz) // + = right of forward
  const planar = Math.sqrt(tx * tx + tz * tz)
  const pitchTarget = Math.atan2(ty, planar)
  const errX = shot.yawDeg * RAD_PER_DEG - yawTarget
  const errY = shot.pitchDeg * RAD_PER_DEG - pitchTarget
  out.errorDegX = errX * DEG_PER_RAD
  out.errorDegY = errY * DEG_PER_RAD
  const slant = Math.sqrt(tx * tx + ty * ty + tz * tz)
  // Behind the RAY, not behind the world −Z hemisphere: the camera may face
  // any yaw (Stage 1 offsets exceed 90°), so a target at +Z is perfectly
  // reachable once the player has turned that far. The dot product is the
  // only correct test — a target at or behind the eye is unreachable by a
  // forward ray and is a miss.
  const toTargetDot = shot.dirX * tx + shot.dirY * ty + shot.dirZ * tz
  const behind = toTargetDot <= 0
  // In front of the eye the tangent mapping is the lateral offset at the
  // target's distance (the definition the classifier has always used). For a
  // target behind the ray the tangent diverges and flips sign past 90°, so
  // the signed perpendicular (chord) offset is reported instead — the only
  // meaningful "how far off" figure for a direction no forward ray reaches.
  const offXM = (behind ? Math.sin(errX) : Math.tan(errX)) * slant
  const offYM = (behind ? Math.sin(errY) : Math.tan(errY)) * slant
  out.errorHeadRadiiX = offXM / headR
  out.errorHeadRadiiY = offYM / headR

  // A target behind the ray is unreachable: a miss with the errors above and
  // no intersection test needed.
  if (behind) {
    out.hit = false
    out.part = null
    out.headshot = false
    out.bodyshot = false
    return out
  }

  // Head sphere (priority 1).
  const tHead = raySphere(shot.dirX, shot.dirY, shot.dirZ, tx, ty, tz, headR)
  if (tHead !== null) {
    out.hit = true
    out.part = 'head'
    out.headshot = true
    out.bodyshot = false
    return out
  }

  // Upper-body box (priority 2).
  const ubCY = feetY + ((ub.yMinM + ub.yMaxM) / 2) * s
  const tUb = rayAabb(
    shot.dirX, shot.dirY, shot.dirZ,
    tx, ubCY, tz,
    (ub.widthM * s) / 2, ((ub.yMaxM - ub.yMinM) * s) / 2, (ub.depthM * s) / 2
  )
  if (tUb !== null) {
    out.hit = true
    out.part = 'upperBody'
    out.headshot = false
    out.bodyshot = true
    return out
  }

  // Legs box (priority 3).
  const legCY = feetY + ((legs.yMinM + legs.yMaxM) / 2) * s
  const tLeg = rayAabb(
    shot.dirX, shot.dirY, shot.dirZ,
    tx, legCY, tz,
    (legs.widthM * s) / 2, ((legs.yMaxM - legs.yMinM) * s) / 2, (legs.depthM * s) / 2
  )
  if (tLeg !== null) {
    out.hit = true
    out.part = 'legs'
    out.headshot = false
    out.bodyshot = true
    return out
  }

  out.hit = false
  out.part = null
  out.headshot = false
  out.bodyshot = false
  return out
}
