/**
 * Analytic ray-vs-hitbox intersection primitives (PART B 2.1 loop 2, B15
 * hit-test correctness). Consumed by the shot classifier at src/sim/target
 * with the `ShotEvent` ray produced by src/rt/hit.ts (orientation at the
 * click event).
 *
 * Ray convention (matches src/rt/hit.ts): right-handed, +Y up, camera at
 * the origin looking down −Z; direction is a unit vector; only hits with
 * t ≥ EPS in front of the origin count.
 *
 * Zero-allocation: primitives take scalars and return a number t (distance
 * along the ray) or null — no objects created.
 */

/**
 * Minimum ray parameter for a hit. Shots originate at the camera, which is
 * never inside a target at stage distances; EPS only rejects degenerate
 * self-hits at t = 0.
 */
export const RAY_EPS = 1e-6

/**
 * Nearest ray-sphere intersection distance, or null when the ray misses
 * (or hits behind the origin). A tangent ray (discriminant exactly 0) is a
 * hit — the boundary belongs to the volume, matching the B15 requirement
 * that boundary cases are tested.
 */
export function raySphere(
  dx: number, dy: number, dz: number,
  cx: number, cy: number, cz: number,
  r: number
): number | null {
  // Quadratic: |o + t·d − c|² = r² with o at the origin.
  const mx = -cx
  const my = -cy
  const mz = -cz
  const b = mx * dx + my * dy + mz * dz // half-b
  const c = mx * mx + my * my + mz * mz - r * r
  const disc = b * b - c
  if (disc < 0) return null
  const sq = Math.sqrt(disc)
  const t1 = -b - sq
  if (t1 >= RAY_EPS) return t1
  const t2 = -b + sq
  if (t2 >= RAY_EPS) return t2 // origin inside the sphere: exit point
  return null
}

/**
 * Nearest ray-AABB intersection distance (slab method), or null. The box
 * is axis-aligned, given by its centre (cx,cy,cz) and half-extents
 * (hx,hy,hz). A ray that starts inside the box hits at the exit distance;
 * a ray starting exactly on a face and entering counts from the EPS floor.
 * Written inline per axis (no object allocation) and the parallel-ray case
 * is handled explicitly to avoid the 0 × Infinity = NaN trap: a ray
 * parallel to a slab and starting exactly in its face plane counts as
 * inside that slab.
 */
export function rayAabb(
  dx: number, dy: number, dz: number,
  cx: number, cy: number, cz: number,
  hx: number, hy: number, hz: number
): number | null {
  let tmin = -Infinity
  let tmax = Infinity
  let t0: number
  let t1: number
  // X slab
  if (dx === 0) {
    if (cx - hx > 0 || cx + hx < 0) return null
  } else {
    const inv = 1 / dx
    t0 = (cx - hx) * inv
    t1 = (cx + hx) * inv
    if (t0 > t1) {
      const tmp = t0
      t0 = t1
      t1 = tmp
    }
    if (t0 > tmin) tmin = t0
    if (t1 < tmax) tmax = t1
  }
  // Y slab
  if (dy === 0) {
    if (cy - hy > 0 || cy + hy < 0) return null
  } else {
    const inv = 1 / dy
    t0 = (cy - hy) * inv
    t1 = (cy + hy) * inv
    if (t0 > t1) {
      const tmp = t0
      t0 = t1
      t1 = tmp
    }
    if (t0 > tmin) tmin = t0
    if (t1 < tmax) tmax = t1
  }
  // Z slab
  if (dz === 0) {
    if (cz - hz > 0 || cz + hz < 0) return null
  } else {
    const inv = 1 / dz
    t0 = (cz - hz) * inv
    t1 = (cz + hz) * inv
    if (t0 > t1) {
      const tmp = t0
      t0 = t1
      t1 = tmp
    }
    if (t0 > tmin) tmin = t0
    if (t1 < tmax) tmax = t1
  }
  if (tmax < Math.max(tmin, RAY_EPS)) return null
  return Math.max(tmin, RAY_EPS)
}
