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
 * allocation-free.
 */
export function classifyShot(shot: ShotEvent, botXM: number, distanceM: number, out: ShotResult): ShotResult {
  const cfg = HITBOX_CONFIG
  const s = cfg.scaleFactor
  // The tool's scale factor (B1.5) is a uniform scale of the whole bot
  // about its origin (the feet): every linear dimension AND every height
  // is multiplied by s. The viewport applies the identical transform to
  // the bot meshes (bot.scale.setScalar(s)), so the rendered volume and
  // this analytic volume agree exactly at any scale (B15 correctness).
  const headR = cfg.bot.head.radiusM * s
  const headCY = cfg.bot.head.centerYM * s
  const ub = cfg.bot.upperBody
  const legs = cfg.bot.legs

  // Head-centre direction → signed yaw/pitch errors.
  const tx = botXM
  const ty = headCY
  const tz = -distanceM
  const yawTarget = Math.atan2(tx, -tz) // + = right of forward
  const planar = Math.sqrt(tx * tx + tz * tz)
  const pitchTarget = Math.atan2(ty, planar)
  const errX = shot.yawDeg * RAD_PER_DEG - yawTarget
  const errY = shot.pitchDeg * RAD_PER_DEG - pitchTarget
  out.errorDegX = errX * DEG_PER_RAD
  out.errorDegY = errY * DEG_PER_RAD
  const slant = Math.sqrt(tx * tx + ty * ty + tz * tz)
  const offXM = Math.tan(errX) * slant
  const offYM = Math.tan(errY) * slant
  out.errorHeadRadiiX = offXM / headR
  out.errorHeadRadiiY = offYM / headR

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
  const ubCY = ((ub.yMinM + ub.yMaxM) / 2) * s
  const tUb = rayAabb(
    shot.dirX, shot.dirY, shot.dirZ,
    botXM, ubCY, tz,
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
  const legCY = ((legs.yMinM + legs.yMaxM) / 2) * s
  const tLeg = rayAabb(
    shot.dirX, shot.dirY, shot.dirZ,
    botXM, legCY, tz,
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
