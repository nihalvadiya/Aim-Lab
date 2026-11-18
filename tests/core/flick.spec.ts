/**
 * Flick metric derivation tests (PART B 7, C E6/E11/E13).
 *
 * Each test builds the orientation stream by hand so the expected velocity
 * profile — and therefore every derived metric — is exact. The overflick test
 * also pins the E6 sign convention (positive = overflick on both sides).
 */
import { describe, expect, it } from 'vitest'
import { angularDistanceDeg, deriveFlickMetrics, type FlickTrialInput, type SampleWindow } from '../../core/flick'
import type { FlickAnalysisConfig } from '../../core/stages'

function windowOf(t: readonly number[], yaw: readonly number[], pitch?: readonly number[]): SampleWindow {
  return {
    count: t.length,
    tMs: Float64Array.from(t),
    yawDeg: Float64Array.from(yaw),
    pitchDeg: Float64Array.from(pitch ?? t.map(() => 0))
  }
}

const CONFIG: FlickAnalysisConfig = {
  onsetSpeedDegPerSec: 20,
  stopSpeedDegPerSec: 15,
  stopHoldMs: 40,
  submovementSpeedDegPerSec: 30
}

function inputOf(overrides: Partial<FlickTrialInput>): FlickTrialInput {
  return {
    samples: windowOf([], []),
    spawnTMs: 0,
    clickTMs: 300,
    spawnYawDeg: 0,
    spawnPitchDeg: 0,
    clickYawDeg: 0,
    clickPitchDeg: 0,
    targetYawOffsetDeg: 10,
    targetPitchOffsetDeg: 0,
    targetRadiusDeg: 1,
    direction: 'right',
    shot: { hit: true, headshot: false, bodyshot: true },
    config: CONFIG,
    ...overrides
  }
}

function rampTo(deg: number, durationMs: number, stepMs = 16): { t: number[]; yaw: number[] } {
  const t: number[] = []
  const yaw: number[] = []
  for (let ms = stepMs; ms <= durationMs; ms += stepMs) {
    t.push(ms)
    yaw.push((deg * ms) / durationMs)
  }
  return { t, yaw }
}

describe('angularDistanceDeg', () => {
  it('measures great-circle angles', () => {
    expect(angularDistanceDeg(0, 0, 0, 0)).toBe(0)
    expect(angularDistanceDeg(0, 0, 10, 0)).toBeCloseTo(10, 12)
    expect(angularDistanceDeg(0, 0, 0, 10)).toBeCloseTo(10, 12)
    expect(angularDistanceDeg(0, 0, 0, 90)).toBeCloseTo(90, 12)
    expect(angularDistanceDeg(0, 0, 180, 0)).toBeCloseTo(180, 12)
  })
})

describe('perfect flick', () => {
  it('derives the closed-form metrics of a clean right flick', () => {
    const ramp = rampTo(10, 192)
    const t = [...ramp.t, 208, 224, 240, 256]
    const yaw = [...ramp.yaw, 10, 10, 10, 10]
    const metrics = deriveFlickMetrics(
      inputOf({
        samples: windowOf(t, yaw),
        clickTMs: 300,
        clickYawDeg: 10,
        targetYawOffsetDeg: 10
      })
    )
    expect(metrics.intendedAngleDeg).toBe(10)
    expect(metrics.reactionTimeMs).toBe(16)
    expect(metrics.timeToClickMs).toBe(300)
    expect(metrics.movementObserved).toBe(true)
    expect(metrics.ballisticErrorDeg).toBeCloseTo(0, 12)
    expect(metrics.peakOvershootDeg).toBeCloseTo(0, 12)
    expect(metrics.undershootDeg).toBeCloseTo(0, 12)
    expect(metrics.submovementCount).toBe(0)
    expect(metrics.overCorrectionCount).toBe(0)
    expect(metrics.settleTimeMs).toBe(192)
    expect(metrics.pathEfficiency).toBeCloseTo(1, 12)
    expect(metrics.endpointErrorDegX).toBeCloseTo(0, 12)
    expect(metrics.endpointErrorDegY).toBeCloseTo(0, 12)
    expect(metrics.endpointErrorRadiiX).toBeCloseTo(0, 12)
    expect(metrics.axisDriftDegPerDeg).toBeCloseTo(0, 12)
    // 2x radius = 2 deg from the target centre (10 deg), reached at yaw 8.
    expect(metrics.timeToFirstArrivalMs).toBe(160)
    expect(metrics.hit).toBe(true)
    expect(metrics.headshot).toBe(false)
    expect(metrics.bodyshot).toBe(true)
    expect(metrics.miss).toBe(false)
  })
})

describe('overflick (E6 sign convention)', () => {
  it('reports a positive ballistic error, the overshoot and the correction', () => {
    const ramp = rampTo(12, 240)
    const t = [...ramp.t, 256, 272, 288, 304, 320, 336, 352, 368]
    const yaw = [...ramp.yaw, 12, 12, 12, 12, 10.5, 9, 9, 9]
    const metrics = deriveFlickMetrics(
      inputOf({
        samples: windowOf(t, yaw),
        clickTMs: 400,
        clickYawDeg: 9,
        targetYawOffsetDeg: 10,
        targetRadiusDeg: 1
      })
    )
    expect(metrics.ballisticErrorDeg).toBeCloseTo(2, 12)
    expect(metrics.peakOvershootDeg).toBeCloseTo(2, 12)
    expect(metrics.undershootDeg).toBe(0)
    expect(metrics.submovementCount).toBe(1)
    expect(metrics.overCorrectionCount).toBe(1)
    expect(metrics.settleTimeMs).toBe(336)
    expect(metrics.pathEfficiency).toBeCloseTo(0.6, 12)
    expect(metrics.endpointErrorDegX).toBeCloseTo(-1, 12)
    expect(metrics.endpointErrorRadiiX).toBeCloseTo(-1, 12)
    expect(metrics.timeToFirstArrivalMs).toBe(160)
  })

  it('reports a negative ballistic error for an underflick on the left', () => {
    const ramp = rampTo(-8, 192)
    const t = [...ramp.t, 208, 224, 240, 256]
    const yaw = [...ramp.yaw, -8, -8, -8, -8]
    const metrics = deriveFlickMetrics(
      inputOf({
        samples: windowOf(t, yaw),
        clickTMs: 300,
        clickYawDeg: -8,
        targetYawOffsetDeg: -10,
        direction: 'left',
        targetRadiusDeg: 1
      })
    )
    expect(metrics.intendedAngleDeg).toBe(-10)
    expect(metrics.ballisticErrorDeg).toBeCloseTo(-2, 12)
    expect(metrics.undershootDeg).toBeCloseTo(2, 12)
    expect(metrics.peakOvershootDeg).toBe(0)
    expect(metrics.endpointErrorDegX).toBeCloseTo(2, 12)
    expect(metrics.timeToFirstArrivalMs).toBe(192)
  })

  it('reports axis drift from the vertical endpoint error', () => {
    const ramp = rampTo(10, 192)
    const t = [...ramp.t, 208, 224, 240, 256]
    const yaw = [...ramp.yaw, 10, 10, 10, 10]
    const metrics = deriveFlickMetrics(
      inputOf({
        samples: windowOf(t, yaw, t.map(() => 0.5)),
        clickTMs: 300,
        clickYawDeg: 10,
        clickPitchDeg: 0.5,
        targetYawOffsetDeg: 10,
        targetPitchOffsetDeg: 0.2
      })
    )
    expect(metrics.endpointErrorDegY).toBeCloseTo(0.3, 12)
    expect(metrics.endpointErrorRadiiY).toBeCloseTo(0.3, 12)
    expect(metrics.axisDriftDegPerDeg).toBeCloseTo(0.03, 12)
  })
})

describe('settle and submovement edge cases', () => {
  it('counts an over-correction when the click lands mid-correction', () => {
    const ramp = rampTo(10, 192)
    const t = [...ramp.t, 208, 224, 240, 256, 272, 288, 304, 320]
    const yaw = [...ramp.yaw, 10, 10, 10, 10, 13, 16, 16, 16]
    const metrics = deriveFlickMetrics(
      inputOf({ samples: windowOf(t, yaw), clickTMs: 320, clickYawDeg: 16, targetYawOffsetDeg: 10 })
    )
    expect(metrics.submovementCount).toBe(1)
    expect(metrics.overCorrectionCount).toBe(1)
    expect(metrics.ballisticErrorDeg).toBeCloseTo(0, 12)
    expect(metrics.settleTimeMs).toBe(288)
  })

  it('does not count an over-correction when the correction stays short of the target', () => {
    const ramp = rampTo(8, 160)
    const t = [...ramp.t, 176, 192, 208, 224, 240, 256, 272]
    const yaw = [...ramp.yaw, 8, 8, 8, 8, 8, 9.5, 10]
    const metrics = deriveFlickMetrics(
      inputOf({ samples: windowOf(t, yaw), clickTMs: 280, clickYawDeg: 10, targetYawOffsetDeg: 10 })
    )
    expect(metrics.ballisticErrorDeg).toBeCloseTo(-2, 12)
    expect(metrics.submovementCount).toBe(1)
    expect(metrics.overCorrectionCount).toBe(0)
  })

  it('ignores a stop shorter than the hold window and keeps scanning', () => {
    const t = [16, 32, 48, 64, 80, 96, 112, 128, 144, 160, 176, 192, 208]
    const yaw = [1, 2, 3, 4, 5, 5, 5, 8, 10, 10, 10, 10, 10]
    const metrics = deriveFlickMetrics(
      inputOf({ samples: windowOf(t, yaw), clickTMs: 240, clickYawDeg: 10, targetYawOffsetDeg: 10 })
    )
    expect(metrics.ballisticErrorDeg).toBeCloseTo(0, 12)
    expect(metrics.movementObserved).toBe(true)
  })

  it('treats a short stop that runs to the click as the ballistic end', () => {
    const ramp = rampTo(10, 160)
    const t = [...ramp.t, 176, 192]
    const yaw = [...ramp.yaw, 10, 10]
    const metrics = deriveFlickMetrics(
      inputOf({ samples: windowOf(t, yaw), clickTMs: 200, clickYawDeg: 10, targetYawOffsetDeg: 10 })
    )
    expect(metrics.ballisticErrorDeg).toBeCloseTo(0, 12)
    expect(metrics.settleTimeMs).toBe(160)
  })

  it('detects no movement when the whole stream stays below the onset speed', () => {
    const ramp = rampTo(2, 192)
    const metrics = deriveFlickMetrics(
      inputOf({ samples: windowOf(ramp.t, ramp.yaw), clickTMs: 300, clickYawDeg: 2, targetYawOffsetDeg: 10 })
    )
    expect(metrics.movementObserved).toBe(false)
    expect(metrics.reactionTimeMs).toBeNull()
    expect(metrics.ballisticErrorDeg).toBeCloseTo(-8, 12)
    expect(metrics.settleTimeMs).toBe(0)
    expect(metrics.submovementCount).toBe(0)
  })

  it('handles a trial with no samples at all', () => {
    const metrics = deriveFlickMetrics(inputOf({ clickTMs: 300, clickYawDeg: 0, targetYawOffsetDeg: 10 }))
    expect(metrics.movementObserved).toBe(false)
    expect(metrics.reactionTimeMs).toBeNull()
    expect(metrics.timeToFirstArrivalMs).toBeNull()
    expect(metrics.ballisticErrorDeg).toBeCloseTo(-10, 12)
    expect(metrics.undershootDeg).toBeCloseTo(10, 12)
    expect(metrics.pathEfficiency).toBe(0)
    expect(metrics.endpointErrorRadiiX).toBeCloseTo(-10, 12)
    expect(metrics.miss).toBe(false)
  })

  it('falls back to the click when arrival only happens at the click', () => {
    const metrics = deriveFlickMetrics(
      inputOf({ clickTMs: 300, clickYawDeg: 9.5, targetYawOffsetDeg: 10, targetRadiusDeg: 0.5 })
    )
    expect(metrics.timeToFirstArrivalMs).toBe(300)
    expect(metrics.pathEfficiency).toBe(1)
  })

  it('clamps floating-point drift at coincident and antipodal directions', () => {
    // At these pitch pairs the spherical law's cosine overshoots [-1, 1] by
    // one ulp; without the clamp Math.acos would return NaN.
    expect(angularDistanceDeg(0, -82, 0, -82)).toBeCloseTo(0, 12)
    expect(angularDistanceDeg(0, -82, 180, 82)).toBeCloseTo(180, 12)
  })

  it('treats a sample at the spawn instant as zero initial speed', () => {
    const metrics = deriveFlickMetrics(
      inputOf({
        samples: windowOf([0, 16], [0, 10]),
        clickTMs: 300,
        clickYawDeg: 10,
        targetYawOffsetDeg: 10
      })
    )
    expect(metrics.movementObserved).toBe(true)
    expect(metrics.reactionTimeMs).toBe(16)
  })

  it('counts a corrective move still running at the click as an over-correction', () => {
    // Ballistic phase reaches 10 deg and holds 48 ms (a sustained stop), then
    // a correction carries past the target and is still moving when the
    // player clicks at 20 deg: travel exceeds the error left to fix.
    const ramp = rampTo(10, 160)
    const t = [...ramp.t, 176, 192, 208, 224, 240]
    const yaw = [...ramp.yaw, 10, 10, 10, 10, 16]
    const metrics = deriveFlickMetrics(
      inputOf({
        samples: windowOf(t, yaw),
        clickTMs: 250,
        clickYawDeg: 20,
        targetYawOffsetDeg: 10
      })
    )
    expect(metrics.submovementCount).toBe(1)
    expect(metrics.overCorrectionCount).toBe(1)
  })

  it('ignores samples recorded after the click', () => {
    const metrics = deriveFlickMetrics(
      inputOf({
        samples: windowOf([16, 32], [4, 8]),
        clickTMs: 24,
        clickYawDeg: 5,
        targetYawOffsetDeg: 10
      })
    )
    expect(metrics.timeToClickMs).toBe(24)
    expect(Number.isFinite(metrics.ballisticErrorDeg)).toBe(true)
  })
})

describe('validation', () => {
  const validSamples = () => windowOf([16, 32], [4, 8])

  it('rejects a malformed sample count and short arrays', () => {
    expect(() => deriveFlickMetrics(inputOf({ samples: { ...validSamples(), count: -1 } }))).toThrow(/non-negative integer/)
    expect(() => deriveFlickMetrics(inputOf({ samples: { ...validSamples(), count: 1.5 } }))).toThrow(/non-negative integer/)
    expect(() =>
      deriveFlickMetrics(
        inputOf({ samples: { count: 2, tMs: Float64Array.from([1]), yawDeg: Float64Array.from([0, 1]), pitchDeg: Float64Array.from([0, 0]) } })
      )
    ).toThrow(/at least count long/)
  })

  it('rejects non-finite inputs', () => {
    expect(() => deriveFlickMetrics(inputOf({ spawnYawDeg: Number.NaN }))).toThrow(/spawnYawDeg/)
    expect(() => deriveFlickMetrics(inputOf({ spawnPitchDeg: Number.POSITIVE_INFINITY }))).toThrow(/spawnPitchDeg/)
    expect(() => deriveFlickMetrics(inputOf({ clickYawDeg: Number.NaN }))).toThrow(/clickYawDeg/)
    expect(() => deriveFlickMetrics(inputOf({ clickPitchDeg: Number.NaN }))).toThrow(/clickPitchDeg/)
    expect(() => deriveFlickMetrics(inputOf({ spawnTMs: Number.NaN }))).toThrow(/spawnTMs/)
    expect(() => deriveFlickMetrics(inputOf({ clickTMs: Number.NaN }))).toThrow(/clickTMs/)
  })

  it('rejects a click before spawn and a non-positive radius', () => {
    expect(() => deriveFlickMetrics(inputOf({ spawnTMs: 100, clickTMs: 50 }))).toThrow(/must not precede/)
    expect(() => deriveFlickMetrics(inputOf({ targetRadiusDeg: 0 }))).toThrow(/positive finite/)
  })

  it('rejects contradictory analysis thresholds', () => {
    expect(() =>
      deriveFlickMetrics(inputOf({ config: { ...CONFIG, stopSpeedDegPerSec: CONFIG.onsetSpeedDegPerSec } }))
    ).toThrow(/below onset/)
    expect(() =>
      deriveFlickMetrics(inputOf({ config: { ...CONFIG, submovementSpeedDegPerSec: CONFIG.stopSpeedDegPerSec } }))
    ).toThrow(/must exceed/)
  })

  it('rejects a zero target offset and a sign mismatch', () => {
    expect(() => deriveFlickMetrics(inputOf({ targetYawOffsetDeg: 0 }))).toThrow(/non-zero/)
    expect(() => deriveFlickMetrics(inputOf({ direction: 'left', targetYawOffsetDeg: 10 }))).toThrow(/must match direction/)
  })

  it('rejects invalid sample values and regressing times', () => {
    expect(() =>
      deriveFlickMetrics(inputOf({ samples: { count: 1, tMs: Float64Array.from([Number.NaN]), yawDeg: Float64Array.from([0]), pitchDeg: Float64Array.from([0]) } }))
    ).toThrow(/sample time must be finite/)
    expect(() =>
      deriveFlickMetrics(inputOf({ samples: { count: 1, tMs: Float64Array.from([16]), yawDeg: Float64Array.from([Number.NaN]), pitchDeg: Float64Array.from([0]) } }))
    ).toThrow(/sample orientation must be finite/)
    expect(() => deriveFlickMetrics(inputOf({ samples: windowOf([16, 8], [4, 8]) }))).toThrow(/non-decreasing/)
  })
})
