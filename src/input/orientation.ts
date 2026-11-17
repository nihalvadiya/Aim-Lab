/**
 * Orientation state of the input loop (PART B 2.1).
 *
 * B2.1 formula: `yaw += dx × sens × 0.07`, `pitch -= dy × sens × 0.07`
 * (clamp pitch). The 0.07 constant comes from core/sensitivity.ts, which
 * loads it from valorant.config.json (Phase 0, community-verified).
 *
 * Sign conventions (recorded in docs/CHANGELOG.md):
 * - yaw in degrees, positive = turn right (+X in the render convention);
 *   mouse right (dx > 0) increases yaw.
 * - pitch in degrees, positive = look up; mouse down (dy > 0) decreases pitch.
 * - pitch clamps at ±90 degrees (the full vertical range Valorant allows)
 *   so downstream ray construction stays finite.
 */
import { YAW_DEG_PER_COUNT } from '../../core/sensitivity'

export const PITCH_LIMIT_DEG = 90

export class OrientationState {
  yawDeg = 0
  pitchDeg = 0

  /** Apply one raw sample in counts. No allocation; mutates in place. */
  update(dx: number, dy: number, sens: number): void {
    this.yawDeg += dx * sens * YAW_DEG_PER_COUNT
    this.pitchDeg -= dy * sens * YAW_DEG_PER_COUNT
    if (this.pitchDeg > PITCH_LIMIT_DEG) this.pitchDeg = PITCH_LIMIT_DEG
    else if (this.pitchDeg < -PITCH_LIMIT_DEG) this.pitchDeg = -PITCH_LIMIT_DEG
  }

  reset(yawDeg: number, pitchDeg: number): void {
    this.yawDeg = yawDeg
    this.pitchDeg = Math.max(-PITCH_LIMIT_DEG, Math.min(PITCH_LIMIT_DEG, pitchDeg))
  }
}
