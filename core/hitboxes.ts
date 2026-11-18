/**
 * Parametric bot hitboxes and angular-size math (PART B 1.5, 5.2 + E12).
 *
 * The bot's hit volumes come from the root `hitboxes.json` — every dimension
 * is an app starting default flagged `unverified` (Valorant's exact hit
 * geometry is not published; Phase 0 item 9). The Angular Size Reference
 * tool (B1.5) adjusts a single `scaleFactor` — a uniform scale of the whole
 * bot about its origin (the feet): every linear dimension and every height
 * is multiplied by it, matching `bot.scale` in the viewport and the shot
 * classifier exactly.
 *
 * Angular size (E12): a disc of radius r at distance d subtends
 * θ = 2·atan(r/d). The E12 reference values (r = 0.10 m: 1.146° at 10 m,
 * 0.458° at 25 m, 0.286° at 40 m) are illustrative geometry, pinned by
 * tests; no in-game calibration is claimed. The HUD shows the head's
 * angular size (diameter in degrees) so results are comparable across
 * distances (B5.2).
 *
 * Pure module: no DOM, no I/O.
 */
import hitboxesJson from '../hitboxes.json'

export const HITBOX_SCALE_MIN = 0.5
export const HITBOX_SCALE_MAX = 2

/**
 * Camera (eye) height above the floor in metres. Valorant does not publish an
 * eye height; 1.65 m is an app STARTING DEFAULT for a first-person view, kept
 * here so the stage geometry (where a standing bot's head sits relative to the
 * crosshair) is one constant instead of a number duplicated in the viewport.
 */
export const EYE_HEIGHT_M = 1.65

export interface HeadHitbox {
  readonly shape: 'sphere'
  readonly centerYM: number
  readonly radiusM: number
  readonly unverified: true
}

export interface BoxHitbox {
  readonly shape: 'box'
  readonly widthM: number
  readonly depthM: number
  readonly yMinM: number
  readonly yMaxM: number
  readonly unverified: true
}

export interface HitboxConfig {
  readonly provenance: { readonly verifiedAt: string; readonly patch: string; readonly status: string }
  readonly bot: {
    readonly standingHeightM: number
    readonly head: HeadHitbox
    readonly upperBody: BoxHitbox
    readonly legs: BoxHitbox
  }
  readonly scaleFactor: number
  readonly distancePresetsM: { readonly close: number; readonly mid: number; readonly far: number }
}

const config: HitboxConfig = hitboxesJson as unknown as HitboxConfig

/** The parsed and validated hitbox configuration (root hitboxes.json). */
export const HITBOX_CONFIG: HitboxConfig = validateHitboxConfig(config)

/** Thrown when the parametric hitbox file is structurally invalid. */
export function validateHitboxConfig(c: HitboxConfig): HitboxConfig {
  const parts: Array<HeadHitbox | BoxHitbox> = [c.bot.head, c.bot.upperBody, c.bot.legs]
  for (const part of parts) {
    const shape: string = part.shape
    if (shape !== 'sphere' && shape !== 'box') {
      throw new RangeError(`hitbox part shape must be "sphere" or "box", got "${shape}"`)
    }
  }
  if (!Number.isFinite(c.bot.head.radiusM) || c.bot.head.radiusM <= 0) {
    throw new RangeError('head radiusM must be a positive finite number')
  }
  if (!Number.isFinite(c.bot.head.centerYM) || c.bot.head.centerYM <= 0) {
    throw new RangeError('head centerYM must be a positive finite number')
  }
  for (const box of [c.bot.upperBody, c.bot.legs]) {
    if (
      !Number.isFinite(box.widthM) ||
      box.widthM <= 0 ||
      !Number.isFinite(box.depthM) ||
      box.depthM <= 0 ||
      !Number.isFinite(box.yMinM) ||
      !Number.isFinite(box.yMaxM) ||
      box.yMinM >= box.yMaxM
    ) {
      throw new RangeError('box hitbox needs positive widthM/depthM and yMinM < yMaxM')
    }
  }
  if (!Number.isFinite(c.scaleFactor) || c.scaleFactor < HITBOX_SCALE_MIN || c.scaleFactor > HITBOX_SCALE_MAX) {
    throw new RangeError(`scaleFactor must be in ${HITBOX_SCALE_MIN}–${HITBOX_SCALE_MAX}`)
  }
  for (const preset of [c.distancePresetsM.close, c.distancePresetsM.mid, c.distancePresetsM.far]) {
    if (!Number.isFinite(preset) || preset <= 0) {
      throw new RangeError('distance presets must be positive finite numbers')
    }
  }
  return c
}

/**
 * Angular size in degrees of a disc of radius `radiusM` seen from
 * `distanceM`: θ = 2·atan(r/d) (E12). Distance must exceed the radius.
 */
export function angularSizeDeg(radiusM: number, distanceM: number): number {
  if (!Number.isFinite(radiusM) || radiusM <= 0) {
    throw new RangeError('radiusM must be a positive finite number')
  }
  if (!Number.isFinite(distanceM) || distanceM <= radiusM) {
    throw new RangeError('distanceM must be a finite number greater than radiusM')
  }
  return 2 * Math.atan(radiusM / distanceM) * (180 / Math.PI)
}

/**
 * The head's angular size (its diameter in degrees) at `distanceM`, using
 * the configured head radius and the tool's scale factor. This is the HUD
 * comparability metric (B5.2) and the quantity the Angular Size Reference
 * tool matches against the Practice Range.
 */
export function headAngularSizeDeg(distanceM: number): number {
  return angularSizeDeg(HITBOX_CONFIG.bot.head.radiusM * HITBOX_CONFIG.scaleFactor, distanceM)
}

export type DistancePreset = 'close' | 'mid' | 'far'

/** Metres for a distance preset (B5.2: close, mid, far). */
export function distancePresetM(preset: DistancePreset): number {
  return HITBOX_CONFIG.distancePresetsM[preset]
}

/** Half-angular-size (degrees) of a part of `halfExtentM` at `distanceM`. */
export function halfAngularSizeDeg(halfExtentM: number, distanceM: number): number {
  if (!Number.isFinite(halfExtentM) || halfExtentM <= 0) {
    throw new RangeError('halfExtentM must be a positive finite number')
  }
  return Math.atan(halfExtentM / distanceM) * (180 / Math.PI)
}
