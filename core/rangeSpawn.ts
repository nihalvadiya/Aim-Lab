/**
 * Range spawn planner (PART B 5.2 + B15 correctness).
 *
 * The Range is free play, so its targets are placed by a small randomised
 * planner rather than by a stage plan. The planner's job is to make the
 * randomised placement *provably* sane instead of merely usually sane:
 *
 * - every target is inside the 103° horizontal FOV with a margin, so nothing
 *   can appear behind the player or half off-screen;
 * - every target is a sphere or a cube mounted at head height (core/placement),
 *   its pitch derived from that one placement (never an independent pitch),
 *   so the visible mesh and the analytic hit volume agree;
 * - apparent size is bounded in *degrees*, not metres. Distance and scale are
 *   chosen together, so a near target is small and a far target is large
 *   enough to read: the drill stays a consistent precision task instead of
 *   sometimes throwing a huge near cube and sometimes a pinhead at 24 m.
 *
 * Pure module: no DOM, no I/O, randomness injected so it can be tested.
 */
import { H_FOV_DEG } from './sensitivity'
import { mountedTargetPitchDeg } from './placement'
import { targetHalfExtentM, type TargetShape } from './targets'

export interface RangeSpawnConfig {
  /** Smallest horizontal fan half-width around the player's current aim. */
  readonly minYawOffsetDeg: number
  /** Largest horizontal fan half-width around the player's current aim. */
  readonly maxYawOffsetDeg: number
  /** Nearest engagement distance. */
  readonly minDistanceM: number
  /** Farthest engagement distance. */
  readonly maxDistanceM: number
  /** Smallest apparent (full) target diameter. */
  readonly minAngularDiameterDeg: number
  /** Largest apparent (full) target diameter. */
  readonly maxAngularDiameterDeg: number
  /** Hard clamps on the per-target scale, mirroring the hitbox scale range. */
  readonly minScale: number
  readonly maxScale: number
  /** Angular clearance kept between a target's silhouette and the FOV edge. */
  readonly fovMarginDeg: number
}

/**
 * Defaults. The fan stays well inside the verified field of view; the angular
 * band is the 1.5×-head target at engagement range — 0.30 m is 1.43° at 12 m
 * and 0.78° at 22 m — so free play trains head-like precision instead of the
 * old 1.8°–2.9° (4–6× a head) warm-up blobs.
 */
export const RANGE_SPAWN: RangeSpawnConfig = {
  // A narrow forward lane: the target always appears ahead of the player in
  // the central part of the screen, never out toward the side walls or behind
  // the viewmodel. 11° is still a real flick at 1280 px (~270 px off centre).
  minYawOffsetDeg: 2.5,
  maxYawOffsetDeg: 11,
  minDistanceM: 12,
  maxDistanceM: 22,
  // 0.8° is ~10 px and 1.4° ~17 px across a 1280 px, 103° view.
  minAngularDiameterDeg: 0.8,
  maxAngularDiameterDeg: 1.4,
  minScale: 0.8,
  maxScale: 1.3,
  fovMarginDeg: 4
}

export interface RangeSpawnPlan {
  /** Yaw offset from the player's aim, degrees, positive = to the right. */
  readonly yawOffsetDeg: number
  /** Elevation of the target centre from the eye, degrees (+ = above). */
  readonly pitchDeg: number
  /** Horizontal distance from the eye to the target's ground point, metres. */
  readonly distanceM: number
  /** Per-target scale before the global hitbox scale factor. */
  readonly targetScale: number
  /** Sphere or cube. */
  readonly targetShape: TargetShape
  /** Apparent diameter actually achieved after the scale clamp, degrees. */
  readonly angularDiameterDeg: number
  /** Half-extent (sphere radius / cube half-edge), metres. */
  readonly halfExtentM: number
}

const DEG_TO_RAD = Math.PI / 180

function assertFinite(value: number, name: string): void {
  if (!Number.isFinite(value)) throw new RangeError(`${name} must be a finite number`)
}

function assertConfig(config: RangeSpawnConfig): void {
  for (const [value, name] of [
    [config.minYawOffsetDeg, 'minYawOffsetDeg'],
    [config.maxYawOffsetDeg, 'maxYawOffsetDeg'],
    [config.minDistanceM, 'minDistanceM'],
    [config.maxDistanceM, 'maxDistanceM'],
    [config.minAngularDiameterDeg, 'minAngularDiameterDeg'],
    [config.maxAngularDiameterDeg, 'maxAngularDiameterDeg'],
    [config.minScale, 'minScale'],
    [config.maxScale, 'maxScale'],
    [config.fovMarginDeg, 'fovMarginDeg']
  ] as const) {
    assertFinite(value, `RANGE_SPAWN.${name}`)
  }
  if (config.minYawOffsetDeg <= 0 || config.maxYawOffsetDeg < config.minYawOffsetDeg) {
    throw new RangeError('RANGE_SPAWN yaw offset bounds must be positive and ordered')
  }
  if (
    config.maxYawOffsetDeg >= H_FOV_DEG / 2 - config.fovMarginDeg ||
    config.fovMarginDeg < 0
  ) {
    throw new RangeError('RANGE_SPAWN yaw fan must stay inside the horizontal FOV with its margin')
  }
  if (config.minDistanceM <= 0 || config.maxDistanceM < config.minDistanceM) {
    throw new RangeError('RANGE_SPAWN distance bounds must be positive and ordered')
  }
  if (
    config.minAngularDiameterDeg <= 0 ||
    config.maxAngularDiameterDeg < config.minAngularDiameterDeg
  ) {
    throw new RangeError('RANGE_SPAWN angular diameter bounds must be positive and ordered')
  }
  const maxPossibleDiameter =
    2 * Math.atan((targetHalfExtentM(config.maxScale) / config.minDistanceM)) / DEG_TO_RAD
  if (maxPossibleDiameter < config.minAngularDiameterDeg) {
    throw new RangeError('RANGE_SPAWN scale/distance ranges cannot reach the minimum apparent size')
  }
  if (config.minScale <= 0 || config.maxScale < config.minScale) {
    throw new RangeError('RANGE_SPAWN scale bounds must be positive and ordered')
  }
}

/**
 * Plan one Range target in front of `aimYawDeg`.
 *
 * `rand` must return values in [0, 1); `Math.random` is the production source
 * and a seeded generator is used in tests. The returned `yawOffsetDeg` is
 * relative to the aim, so the caller keeps the current view and the player
 * flicks to the target rather than being teleported.
 */
export function planRangeSpawn(
  aimYawDeg: number,
  rand: () => number = Math.random,
  config: RangeSpawnConfig = RANGE_SPAWN
): RangeSpawnPlan {
  assertFinite(aimYawDeg, 'aimYawDeg')
  assertConfig(config)

  // Horizontal fan: a genuine flick every time (never directly under the
  // crosshair) but always inside the forward view.
  const side = rand() < 0.5 ? -1 : 1
  const magnitude = config.minYawOffsetDeg + rand() * (config.maxYawOffsetDeg - config.minYawOffsetDeg)
  const yawOffsetDeg = side * magnitude

  const distanceM = config.minDistanceM + rand() * (config.maxDistanceM - config.minDistanceM)
  // Bias toward the smaller end of the band: small targets at range are the
  // ones this app exists to train, and a uniform band would make "huge" the
  // common case because the eye reads area, not diameter.
  const t = Math.sqrt(rand())
  const angularDiameterDeg =
    config.minAngularDiameterDeg + t * (config.maxAngularDiameterDeg - config.minAngularDiameterDeg)

  // Size the target to hit the wanted apparent diameter at the chosen
  // distance, then clamp the scale to the hitbox range and report the
  // diameter that clamp actually produced (never a figure the geometry does
  // not have).
  const wantedHalfExtentM = Math.tan((angularDiameterDeg * DEG_TO_RAD) / 2) * distanceM
  const unitHalfExtentM = targetHalfExtentM(1)
  const rawScale = wantedHalfExtentM / unitHalfExtentM
  const targetScale = Math.min(config.maxScale, Math.max(config.minScale, rawScale))
  const halfExtentM = targetHalfExtentM(targetScale)
  const achievedDiameterDeg = (2 * Math.atan(halfExtentM / distanceM)) / DEG_TO_RAD

  return {
    yawOffsetDeg,
    pitchDeg: mountedTargetPitchDeg(distanceM, targetScale),
    distanceM,
    targetScale,
    targetShape: rand() < 0.5 ? 'sphere' : 'box',
    angularDiameterDeg: achievedDiameterDeg,
    halfExtentM
  }
}
