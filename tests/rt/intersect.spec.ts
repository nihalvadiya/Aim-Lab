/**
 * PART B 15 (hit-test correctness) tests for the analytic ray-primitive
 * intersections: goldens, tangency/boundary-on-face inclusion, parallel
 * rays, behind-origin rejection, origin-inside exit distances and the
 * NaN trap of the naive slab method.
 */
import { describe, expect, it } from 'vitest'
import { RAY_EPS, rayAabb, raySphere } from '../../src/rt/intersect'

describe('raySphere', () => {
  it('hits a sphere straight ahead at the entry distance', () => {
    // Centre (0,0,-10), r = 0.1; ray (0,0,-1): entry at z = -9.9.
    expect(raySphere(0, 0, -1, 0, 0, -10, 0.1)).toBeCloseTo(9.9, 10)
  })

  it('computes a diagonal golden', () => {
    // Centre (3,4,0), r = 1; ray (0.6, 0.8, 0): t = 4.
    expect(raySphere(0.6, 0.8, 0, 3, 4, 0, 1)).toBeCloseTo(4, 12)
  })

  it('counts a tangent ray as a hit (boundary belongs to the volume)', () => {
    // Centre (0, 0.1, -10), r = 0.1; ray (0,0,-1) grazes the top: disc = 0.
    expect(raySphere(0, 0, -1, 0, 0.1, -10, 0.1)).toBeCloseTo(10, 10)
  })

  it('misses a sphere beyond its surface', () => {
    expect(raySphere(0, 0, -1, 0, 0.2, -10, 0.1)).toBeNull()
    expect(raySphere(0.7071067811865476, 0, -0.7071067811865476, 0, 0, -10, 0.1)).toBeNull()
  })

  it('rejects hits behind the origin', () => {
    expect(raySphere(0, 0, -1, 0, 0, 10, 1)).toBeNull()
  })

  it('returns the exit distance when the origin is inside', () => {
    // Centre (0,0,-0.05), r = 0.1: exit at z = -0.15.
    expect(raySphere(0, 0, -1, 0, 0, -0.05, 0.1)).toBeCloseTo(0.15, 12)
  })
})

describe('rayAabb', () => {
  it('hits a box straight ahead at the near-face distance', () => {
    // Centre (0,0,-10), half (0.25, 0.3, 0.15): near face at z = -9.85.
    expect(rayAabb(0, 0, -1, 0, 0, -10, 0.25, 0.3, 0.15)).toBeCloseTo(9.85, 10)
  })

  it('computes a diagonal golden', () => {
    // Centre (3,4,0), half (1,1,1); ray (0.6,0.8,0):
    // x slab [3.33, 6.67], y slab [3.75, 6.25] → entry 3.75.
    expect(rayAabb(0.6, 0.8, 0, 3, 4, 0, 1, 1, 1)).toBeCloseTo(3.75, 12)
  })

  it('counts a ray lying exactly IN a face plane (0 × Infinity NaN trap)', () => {
    // Ray parallel to X, starting exactly in the box's +X face plane.
    expect(rayAabb(0, 0, -1, 0.25, 0, -10, 0.25, 0.3, 0.15)).toBeCloseTo(9.85, 10)
    // Parallel and strictly outside the slab: miss.
    expect(rayAabb(0, 0, -1, 0.3, 0, -10, 0.25, 0.3, 0.15)).toBeNull()
    // Corner boundary: |offset| exactly half-extent counts as inside.
    expect(rayAabb(0, 0, -1, 0.25, 0, -10, 0.25, 0.3, 0.15)).not.toBeNull()
  })

  it('handles a parallel ray per-axis independently', () => {
    // Parallel to Z and inside the z slab, but offset in X beyond the box.
    expect(rayAabb(1, 0, 0, 0, 0, -10, 0.25, 0.3, 0.15)).toBeNull()
  })

  it('counts a boundary-on-face entry as a hit at the EPS floor', () => {
    // Origin exactly on the near face (z = 0), entering the box.
    const t = rayAabb(0, 0, -1, 0, 0, -5, 1, 1, 5)
    expect(t).toBe(RAY_EPS)
  })

  it('returns the exit distance when the origin is inside', () => {
    // Origin inside a box centred (0,0,-5), half (1,1,1): exit at z = -4.
    expect(rayAabb(0, 0, -1, 0, 0, -5, 1, 1, 1)).toBeCloseTo(4, 12)
  })

  it('misses when the slab intervals do not overlap', () => {
    // Ray offset diagonally so x and z entry/exit ranges never intersect.
    expect(rayAabb(0.7071067811865476, 0, -0.7071067811865476, 0, 0, -10, 0.25, 0.3, 0.15)).toBeNull()
  })

  it('rejects a box entirely behind the origin', () => {
    expect(rayAabb(0, 0, -1, 0, 0, 10, 1, 1, 1)).toBeNull()
  })

  it('supports grazing corner rays (entry equals exit)', () => {
    // Ray along the box's edge plane: entry = exit = 9.85.
    expect(rayAabb(0, 0, -1, 0.25, 0.3, -10, 0.25, 0.3, 0.15)).toBeCloseTo(9.85, 10)
  })
})
