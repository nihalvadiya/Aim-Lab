/**
 * Hit loop (PART B 2.1 loop 2).
 *
 * On mousedown, the shot must be resolved against the orientation state at
 * that exact event — not the last rendered frame. Because events are applied
 * to the state in stream order, the state's current value at the click IS the
 * orientation at the click event; this module captures that snapshot and
 * constructs the analytic ray the (later) intersection stage consumes.
 *
 * Ray convention (documented in docs/CHANGELOG.md):
 * - right-handed, +Y up, camera looks down -Z at yaw 0 / pitch 0;
 * - positive yaw turns right (screen-right is +X), positive pitch looks up;
 * - the direction is a unit vector; origin is the camera position (0,0,0).
 *
 * Ray-vs-hitbox intersection primitives arrive with the scene milestone
 * (Milestone 5: "scene, targets, hit-testing"); the intersection stage
 * receives the `ShotEvent` produced here, so the orientation-at-event
 * contract is already enforceable by tests (PART B 15 hit-test correctness).
 */

const RAD_PER_DEG = Math.PI / 180

/** Orientation snapshot at a click event (preallocated, mutated in place). */
export interface OrientationSnapshot {
  t: number
  yawDeg: number
  pitchDeg: number
}

/** A resolved shot: the orientation at the event plus the analytic ray. */
export interface ShotEvent {
  t: number
  yawDeg: number
  pitchDeg: number
  dirX: number
  dirY: number
  dirZ: number
}

/** Unit look direction for yaw/pitch in degrees, written into `out`. */
export function lookDirection(yawDeg: number, pitchDeg: number, out: { dirX: number; dirY: number; dirZ: number }): void {
  const cy = Math.cos(yawDeg * RAD_PER_DEG)
  const sy = Math.sin(yawDeg * RAD_PER_DEG)
  const cp = Math.cos(pitchDeg * RAD_PER_DEG)
  const sp = Math.sin(pitchDeg * RAD_PER_DEG)
  out.dirX = sy * cp
  out.dirY = sp
  out.dirZ = -cy * cp
}

/**
 * Capture the shot at the click event: the snapshot's orientation plus its
 * analytic ray, into a preallocated `out`. This is the hit loop's entry
 * point; the intersection stage at Milestone 5 consumes the result.
 */
export function resolveShotAtEvent(snapshot: OrientationSnapshot, out: ShotEvent): void {
  out.t = snapshot.t
  out.yawDeg = snapshot.yawDeg
  out.pitchDeg = snapshot.pitchDeg
  lookDirection(snapshot.yawDeg, snapshot.pitchDeg, out)
}
