/**
 * Mounted target placement invariants (B15 correctness).
 *
 * These tests pin the single source of truth shared by the renderer, the
 * measurement controllers and the shot classifier: a target's centre is ALWAYS
 * at head height (the head hitbox's centerYM × bot scale), its stand reaches
 * from the floor to its underside, and the reported elevation is the actual one.
 */
import { describe, expect, it } from 'vitest'
import { EYE_HEIGHT_M, HITBOX_CONFIG } from '../../core/hitboxes'
import { mountedTargetPitchDeg, placeMountedTarget, targetCenterHeightM } from '../../core/placement'
import { stageSpawnPitchDeg } from '../../core/stages'
import { TARGET_BASE_HALF_EXTENT_M, TARGET_SCALE_MAX } from '../../core/targets'

const deg = (rad: number): number => (rad * 180) / Math.PI

describe('placeMountedTarget', () => {
  it('puts every target centre at head height, whatever its size', () => {
    for (const targetScale of [0.5, 0.75, 1, 1.25, 1.9, 2]) {
      const placement = placeMountedTarget({ yawDeg: 0, distanceM: 18, targetScale })
      const expectedHalfExtent = TARGET_BASE_HALF_EXTENT_M * targetScale
      expect(placement.centerWorldYM).toBeCloseTo(HITBOX_CONFIG.bot.head.centerYM, 12)
      expect(placement.centerWorldYM).toBeCloseTo(1.55, 12)
      expect(placement.scale).toBeCloseTo(targetScale, 12)
      expect(placement.halfExtentM).toBeCloseTo(expectedHalfExtent, 12)
      expect(placement.centerRelYM).toBeCloseTo(placement.centerWorldYM - EYE_HEIGHT_M, 12)
      // The stand top is the target's underside.
      expect(placement.bottomWorldYM).toBeCloseTo(placement.centerWorldYM - expectedHalfExtent, 12)
    }
  })

  it('never lets even the largest target touch or sink into the floor', () => {
    const largest = placeMountedTarget({ yawDeg: 0, distanceM: 10, targetScale: TARGET_SCALE_MAX })
    expect(largest.bottomWorldYM).toBeGreaterThan(1)
  })

  it('reports the actual centre elevation, not an independent pitch', () => {
    for (const yawDeg of [-19, 0, 19]) {
      for (const distanceM of [10, 18, 40]) {
        for (const targetScale of [0.6, 1.25, 1.9]) {
          const placement = placeMountedTarget({ yawDeg, distanceM, targetScale })
          expect(placement.pitchDeg).toBeCloseTo(deg(Math.atan2(placement.centerRelYM, distanceM)), 12)
          expect(placement.centerRelZM).toBeCloseTo(-distanceM * Math.cos((yawDeg * Math.PI) / 180), 12)
          expect(placement.centerRelXM).toBeCloseTo(distanceM * Math.sin((yawDeg * Math.PI) / 180), 12)
        }
      }
    }
  })

  it('sits just under the eye line, where a Valorant crosshair lives', () => {
    // 1.55 m head vs 1.65 m eye: −0.57° at 10 m, −0.23° at 25 m, −0.14° at 40 m.
    expect(mountedTargetPitchDeg(25, 1)).toBeCloseTo(deg(Math.atan2(1.55 - 1.65, 25)), 12)
    for (const d of [10, 25, 40]) {
      expect(mountedTargetPitchDeg(d, 1)).toBeLessThan(0)
      expect(mountedTargetPitchDeg(d, 1)).toBeGreaterThan(-0.6)
    }
    // Size no longer changes where the centre is.
    expect(mountedTargetPitchDeg(20, 0.6)).toBeCloseTo(mountedTargetPitchDeg(20, 1.5), 12)
  })

  it('agrees with the measurement helper used at trial spawn', () => {
    for (const [distanceM, scale] of [
      [40, 0.75],
      [18, 1.25],
      [10, 0.6],
      [22, 1.5]
    ] as const) {
      expect(mountedTargetPitchDeg(distanceM, scale)).toBeCloseTo(stageSpawnPitchDeg(distanceM, scale), 12)
    }
  })

  it('scales head height with the bot about its feet (B1.5)', () => {
    expect(targetCenterHeightM(2)).toBeCloseTo(2 * HITBOX_CONFIG.bot.head.centerYM, 12)
    expect(placeMountedTarget({ yawDeg: 0, distanceM: 10, targetScale: 1, scaleFactor: 2 }).centerWorldYM).toBeCloseTo(
      3.1,
      12
    )
  })

  it('rejects non-positive or non-finite geometry', () => {
    expect(() => placeMountedTarget({ yawDeg: 0, distanceM: 0, targetScale: 1 })).toThrow(/distanceM/)
    expect(() => placeMountedTarget({ yawDeg: 0, distanceM: 10, targetScale: 0 })).toThrow(/targetScale/)
    expect(() => placeMountedTarget({ yawDeg: Number.NaN, distanceM: 10, targetScale: 1 })).toThrow(/yawDeg/)
    expect(() => placeMountedTarget({ yawDeg: 0, distanceM: 10, targetScale: 1, scaleFactor: 0 })).toThrow(
      /scaleFactor/
    )
  })
})
