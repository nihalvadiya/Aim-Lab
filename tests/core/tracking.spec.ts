/**
 * Stage 3 tracking tests (PART B 6 Stage 3, PART B 7 per-tracking metrics).
 *
 * The synthetic streams are generated from the same public path function the
 * app uses, so every expected value is closed-form: a tracker that follows
 * the target exactly, one delayed by a known lag, and one with a known
 * tremor frequency added. The frequency tests pin the band-pass and jerk
 * definitions rather than whatever the implementation happens to output.
 */
import { describe, expect, it } from 'vitest'
import {
  computeTrackingMetrics,
  overlapMs,
  smoothAccelerationMps2,
  smoothOmegaRadPerSec,
  smoothPositionM,
  smoothVelocityMps,
  strafeStopPositionM,
  strafeStopTiming,
  trackingPositionM,
  trackingReversalTimesMs,
  trackingTargetYawDeg,
  triangularPositionM,
  type FireInterval,
  type TrackingCondition,
  type TrackingMetricInput,
  type TrackingMetricsConfig,
  type TrackingMotion,
  type TrackingSampleWindow
} from '../../core/tracking'

const CONDITION: TrackingCondition = { speedMps: 2, distanceM: 10 }
const HALF_WIDTH = 6
const CONFIG: TrackingMetricsConfig = {
  onTargetRadiusFactor: 1,
  maxGapMs: 50,
  resampleHz: 250,
  maxLagMs: 300,
  reversalWindowMs: 200,
  tremorLowHz: 8,
  tremorHighHz: 12,
  tremorWarmupMs: 300
}

function windowOf(t: readonly number[], yaw: readonly number[], pitch?: readonly number[]): TrackingSampleWindow {
  return {
    count: t.length,
    tMs: Float64Array.from(t),
    yawDeg: Float64Array.from(yaw),
    pitchDeg: Float64Array.from(pitch ?? t.map(() => 0))
  }
}

/** Aim that follows the target with a constant delay and optional wobble. */
function followWindow(options: {
  durationMs: number
  stepMs: number
  lagMs: number
  wobbleHz?: number
  wobbleAmpDeg?: number
  condition?: TrackingCondition
}): TrackingSampleWindow {
  const condition = options.condition ?? CONDITION
  const t: number[] = []
  const yaw: number[] = []
  for (let ms = 0; ms <= options.durationMs; ms += options.stepMs) {
    t.push(ms)
    const followed = Math.max(0, ms - options.lagMs)
    let angle = trackingTargetYawDeg(followed, condition, HALF_WIDTH)
    if (options.wobbleHz !== undefined) {
      angle += (options.wobbleAmpDeg ?? 1) * Math.sin((2 * Math.PI * options.wobbleHz * ms) / 1000)
    }
    yaw.push(angle)
  }
  return windowOf(t, yaw)
}

function inputOf(overrides: Partial<TrackingMetricInput> = {}): TrackingMetricInput {
  return {
    samples: followWindow({ durationMs: 12000, stepMs: 2, lagMs: 0 }),
    condition: CONDITION,
    spawnTMs: 0,
    endTMs: 12000,
    targetPitchDeg: 0,
    targetRadiusDeg: 0.3,
    halfWidthM: HALF_WIDTH,
    fireIntervals: [{ startMs: 0, endMs: 12000 }],
    config: CONFIG,
    ...overrides
  }
}

describe('triangularPositionM', () => {
  it('starts at the left bound and reverses at both bounds', () => {
    expect(triangularPositionM(0, 2, 6)).toBe(-6)
    expect(triangularPositionM(1000, 2, 6)).toBe(-4)
    expect(triangularPositionM(3000, 2, 6)).toBe(0)
    expect(triangularPositionM(6000, 2, 6)).toBe(6)
    expect(triangularPositionM(9000, 2, 6)).toBe(0)
    expect(triangularPositionM(12000, 2, 6)).toBe(-6)
  })

  it('is linear between reversals and symmetric on the return', () => {
    expect(triangularPositionM(750, 4, 6)).toBe(-3)
    expect(triangularPositionM(2250, 4, 6)).toBe(3)
    expect(triangularPositionM(3000, 4, 6)).toBe(6)
    expect(triangularPositionM(5000, 4, 6)).toBeCloseTo(-2, 12)
  })

  it('validates its inputs', () => {
    expect(() => triangularPositionM(-1, 2, 6)).toThrow(/elapsedMs/)
    expect(() => triangularPositionM(Number.NaN, 2, 6)).toThrow(/elapsedMs/)
    expect(() => triangularPositionM(0, 0, 6)).toThrow(/speedMps/)
    expect(() => triangularPositionM(0, 2, 0)).toThrow(/halfWidthM/)
  })
})

describe('strafeStopPositionM (Stage 4)', () => {
  // speed 4 m/s, half-width 6 m, 160 ms stop, 500 ms hold:
  // decel = 0.32 m, run = 2.92 s, traverse = 3.58 s, cycle = 7.16 s.
  it('runs, decelerates exactly to the bound, holds, then reverses', () => {
    expect(strafeStopPositionM(0, 4, 6, 160, 500)).toBe(-6)
    expect(strafeStopPositionM(1460, 4, 6, 160, 500)).toBeCloseTo(-0.16, 12)
    expect(strafeStopPositionM(2920, 4, 6, 160, 500)).toBeCloseTo(5.68, 12)
    expect(strafeStopPositionM(3000, 4, 6, 160, 500)).toBeCloseTo(5.92, 12)
    expect(strafeStopPositionM(3080, 4, 6, 160, 500)).toBeCloseTo(6, 12)
    expect(strafeStopPositionM(3500, 4, 6, 160, 500)).toBe(6)
    expect(strafeStopPositionM(3580, 4, 6, 160, 500)).toBe(6)
    expect(strafeStopPositionM(6500, 4, 6, 160, 500)).toBeCloseTo(-5.68, 12)
    expect(strafeStopPositionM(7160, 4, 6, 160, 500)).toBe(-6)
  })

  it('never leaves the strafe bounds and is continuous across phases', () => {
    let previous = strafeStopPositionM(0, 6, 6, 160, 500)
    for (let t = 1; t <= 12000; t++) {
      const x = strafeStopPositionM(t, 6, 6, 160, 500)
      expect(Math.abs(x)).toBeLessThanOrEqual(6)
      expect(Math.abs(x - previous)).toBeLessThan(0.007)
      previous = x
    }
  })

  it('validates its inputs and rejects a stop that cannot reach the bound', () => {
    expect(() => strafeStopPositionM(-1, 4, 6, 160, 500)).toThrow(/elapsedMs/)
    expect(() => strafeStopPositionM(0, 0, 6, 160, 500)).toThrow(/speedMps/)
    expect(() => strafeStopPositionM(0, 4, 0, 160, 500)).toThrow(/halfWidthM/)
    expect(() => strafeStopPositionM(0, 4, 6, 0, 500)).toThrow(/stopMs/)
    expect(() => strafeStopPositionM(0, 4, 6, 160, -1)).toThrow(/holdMs/)
    expect(() => strafeStopPositionM(0, 10, 6, 1600, 500)).toThrow(/too long/)
  })
})

describe('strafe with a physical pull-away (accelMs)', () => {
  const v = 5.4
  const A = 6

  it('accelMs 0 is exactly the legacy path', () => {
    for (let t = 0; t <= 8000; t += 37) {
      expect(strafeStopPositionM(t, 4, 6, 160, 500, 0)).toBe(strafeStopPositionM(t, 4, 6, 160, 500))
    }
  })

  it('starts at rest, reaches the bounds exactly and never overshoots', () => {
    const { traverseMs } = strafeStopTiming(v, A, 160, 0, 160)
    expect(strafeStopPositionM(0, v, A, 160, 0, 160)).toBe(-A)
    expect(strafeStopPositionM(traverseMs, v, A, 160, 0, 160)).toBeCloseTo(A, 9)
    expect(strafeStopPositionM(2 * traverseMs, v, A, 160, 0, 160)).toBeCloseTo(-A, 9)
    // Accel phase covers v·T/2.
    expect(strafeStopPositionM(160, v, A, 160, 0, 160)).toBeCloseTo(-A + (v * 160) / 2000, 12)
    for (let t = 0; t <= 4 * traverseMs; t += 3) {
      expect(Math.abs(strafeStopPositionM(t, v, A, 160, 0, 160))).toBeLessThanOrEqual(A + 1e-9)
    }
  })

  it('has continuous velocity everywhere (no infinite-acceleration step)', () => {
    // Finite-difference velocity; a step in velocity would show as a jump far
    // larger than the bounded change a 160 ms linear ramp allows per 1 ms.
    const dt = 0.5
    const maxDeltaV = (v / 160) * 2 * dt + 1e-6 // accel bound per step, m/s
    let prevV = 0
    for (let t = dt; t <= 6000; t += dt) {
      const vel = ((strafeStopPositionM(t, v, A, 160, 0, 160) - strafeStopPositionM(t - dt, v, A, 160, 0, 160)) / dt) * 1000
      expect(Math.abs(vel)).toBeLessThanOrEqual(v + 1e-6)
      if (t > dt) expect(Math.abs(vel - prevV)).toBeLessThanOrEqual(maxDeltaV)
      prevV = vel
    }
  })

  it('places reversals at the end of each traverse', () => {
    const condition = { speedMps: v, distanceM: 10, motion: { kind: 'strafe-stop' as const, stopMs: 160, holdMs: 0, accelMs: 160 } }
    const { traverseMs } = strafeStopTiming(v, A, 160, 0, 160)
    const times = trackingReversalTimesMs(3 * traverseMs + 1, condition, A)
    expect(times).toHaveLength(3)
    expect(times[0]).toBeCloseTo(traverseMs, 9)
    expect(trackingPositionM(traverseMs, v, A, condition.motion)).toBeCloseTo(A, 9)
  })

  it('rejects a negative pull-away and one that leaves no cruise', () => {
    expect(() => strafeStopTiming(v, A, 160, 0, -1)).toThrow(/accelMs/)
    // Brake alone fits (0.43 m < 0.5 m) but brake + pull-away exceed 2·A.
    expect(() => strafeStopTiming(1, 0.5, 860, 0, 1200)).toThrow(/too long/)
  })
})

describe('trackingPositionM', () => {
  const motion: TrackingMotion = { kind: 'strafe-stop', stopMs: 160, holdMs: 500 }

  it('selects the linear path by default and the strafe-stop path when configured', () => {
    expect(trackingPositionM(6000, 2, 6)).toBe(triangularPositionM(6000, 2, 6))
    expect(trackingPositionM(3000, 4, 6, motion)).toBe(strafeStopPositionM(3000, 4, 6, 160, 500))
    expect(trackingPositionM(1234, 2, 6, { kind: 'smooth' })).toBe(smoothPositionM(1234, 2, 6))
  })

  it('rejects an unknown motion kind', () => {
    const bad = { kind: 'bogus' } as unknown as TrackingMotion
    expect(() => trackingPositionM(0, 4, 6, bad)).toThrow(/unknown tracking motion/)
  })
})

describe('smooth strafe physics', () => {
  it('starts at the centre and reaches exactly ±halfWidth at the sine peaks', () => {
    expect(smoothPositionM(0, 2, 6)).toBe(0)
    // ω = 2/6 rad/s; the first peak is at (π/2)/ω = 4.712 s.
    expect(smoothPositionM(4712.389, 2, 6)).toBeCloseTo(6, 6)
    expect(smoothPositionM(14137.167, 2, 6)).toBeCloseTo(-6, 6)
  })

  it('has an analytic velocity whose peak equals the requested speed', () => {
    const omega = smoothOmegaRadPerSec(2, 6)
    expect(smoothVelocityMps(0, 2, 6)).toBeCloseTo(2, 12)
    expect(smoothVelocityMps((Math.PI / omega) * 1000, 2, 6)).toBeCloseTo(-2, 12)
    // Numeric derivative of position matches the analytic velocity.
    const t = 1234
    const dt = 0.5
    const numeric = (smoothPositionM(t + dt, 2, 6) - smoothPositionM(t - dt, 2, 6)) / (2 * (dt / 1000))
    expect(numeric).toBeCloseTo(smoothVelocityMps(t, 2, 6), 4)
  })

  it('has a bounded, continuous acceleration (no reversal spike)', () => {
    const peak = (2 * 2) / 6
    expect(Math.abs(smoothAccelerationMps2(4712.389, 2, 6))).toBeCloseTo(peak, 6)
    expect(Math.abs(smoothAccelerationMps2(0, 2, 6))).toBeLessThan(1e-12)
    // The triangle path changes velocity instantly at its reversals; the
    // smooth path's acceleration is finite at the same instant.
    expect(Math.abs(smoothAccelerationMps2(3000, 2, 6))).toBeLessThanOrEqual(peak + 1e-12)
  })

  it('reverses at the sine peaks and reports them before the duration', () => {
    const condition: TrackingCondition = { speedMps: 2, distanceM: 10, motion: { kind: 'smooth' } }
    const times = trackingReversalTimesMs(20000, condition, 6)
    expect(times).toHaveLength(2)
    expect(times[0]).toBeCloseTo(4712.389, 3)
    expect(times[1]).toBeCloseTo(14137.167, 3)
  })

  it('rejects non-positive inputs', () => {
    expect(() => smoothPositionM(-1, 2, 6)).toThrow(/elapsedMs/)
    expect(() => smoothPositionM(0, 0, 6)).toThrow(/speedMps/)
    expect(() => smoothPositionM(0, 2, 0)).toThrow(/halfWidthM/)
    expect(() => smoothVelocityMps(-1, 2, 6)).toThrow(/elapsedMs/)
    expect(() => smoothAccelerationMps2(-1, 2, 6)).toThrow(/elapsedMs/)
  })
})

describe('trackingReversalTimesMs', () => {
  it('returns the linear reversals at half-period multiples', () => {
    expect(trackingReversalTimesMs(12000, CONDITION, HALF_WIDTH)).toEqual([6000])
    expect(trackingReversalTimesMs(13000, CONDITION, HALF_WIDTH)).toEqual([6000, 12000])
  })

  it('returns the strafe-stop reversals at the end of each traverse', () => {
    const condition: TrackingCondition = {
      speedMps: 4,
      distanceM: 10,
      motion: { kind: 'strafe-stop', stopMs: 160, holdMs: 500 }
    }
    expect(trackingReversalTimesMs(12000, condition, HALF_WIDTH)).toEqual([3580, 7160, 10740])
    expect(trackingReversalTimesMs(3580, condition, HALF_WIDTH)).toEqual([])
  })

  it('validates its inputs and the motion', () => {
    expect(() => trackingReversalTimesMs(-1, CONDITION, HALF_WIDTH)).toThrow(/durationMs/)
    expect(() => trackingReversalTimesMs(100, { speedMps: 0, distanceM: 10 }, HALF_WIDTH)).toThrow(/speedMps/)
    expect(() => trackingReversalTimesMs(100, { speedMps: 2, distanceM: 0 }, HALF_WIDTH)).toThrow(/distanceM/)
    expect(() => trackingReversalTimesMs(100, CONDITION, 0)).toThrow(/halfWidthM/)
    const tooLong: TrackingCondition = {
      speedMps: 10,
      distanceM: 10,
      motion: { kind: 'strafe-stop', stopMs: 1600, holdMs: 0 }
    }
    expect(() => trackingReversalTimesMs(100, tooLong, 6)).toThrow(/too long/)
    const bad = { speedMps: 2, distanceM: 10, motion: { kind: 'bogus' } as unknown as TrackingMotion }
    expect(() => trackingReversalTimesMs(100, bad, 6)).toThrow(/unknown/)
  })
})

describe('trackingTargetYawDeg', () => {
  it('converts the path to yaw at the condition distance', () => {
    expect(trackingTargetYawDeg(0, CONDITION, HALF_WIDTH)).toBeCloseTo((-Math.atan2(6, 10) * 180) / Math.PI, 12)
    expect(trackingTargetYawDeg(6000, CONDITION, HALF_WIDTH)).toBeCloseTo((Math.atan2(6, 10) * 180) / Math.PI, 12)
    expect(trackingTargetYawDeg(3000, CONDITION, HALF_WIDTH)).toBeCloseTo(0, 12)
  })

  it('uses the configured strafe-stop path', () => {
    const condition: TrackingCondition = {
      speedMps: 4,
      distanceM: 10,
      motion: { kind: 'strafe-stop', stopMs: 160, holdMs: 500 }
    }
    expect(trackingTargetYawDeg(3000, condition, HALF_WIDTH)).toBeCloseTo(
      (Math.atan2(strafeStopPositionM(3000, 4, 6, 160, 500), 10) * 180) / Math.PI,
      12
    )
  })

  it('validates the distance', () => {
    expect(() => trackingTargetYawDeg(0, { speedMps: 2, distanceM: 0 }, HALF_WIDTH)).toThrow(/distanceM/)
  })
})

describe('overlapMs', () => {
  it('clips to the window, merges overlaps and ignores empty intervals', () => {
    expect(overlapMs(0, 100, [])).toBe(0)
    expect(overlapMs(0, 100, [{ startMs: 10, endMs: 30 }])).toBe(20)
    expect(overlapMs(0, 100, [{ startMs: 10, endMs: 30 }, { startMs: 20, endMs: 50 }])).toBe(40)
    expect(overlapMs(0, 100, [{ startMs: 10, endMs: 80 }, { startMs: 20, endMs: 30 }])).toBe(70)
    expect(overlapMs(0, 100, [{ startMs: -50, endMs: 20 }])).toBe(20)
    expect(overlapMs(0, 100, [{ startMs: 90, endMs: 200 }])).toBe(10)
    expect(overlapMs(0, 100, [{ startMs: 100, endMs: 100 }])).toBe(0)
    // Touching intervals merge without double counting their shared edge.
    expect(overlapMs(0, 100, [{ startMs: 10, endMs: 30 }, { startMs: 30, endMs: 50 }])).toBe(40)
  })

  it('validates the window and the intervals', () => {
    expect(() => overlapMs(Number.NaN, 100, [])).toThrow(/startMs/)
    expect(() => overlapMs(0, Number.NaN, [])).toThrow(/endMs/)
    expect(() => overlapMs(100, 0, [])).toThrow(/endMs/)
    expect(() => overlapMs(0, 100, [{ startMs: Number.NaN, endMs: 10 }])).toThrow(/interval.startMs/)
    expect(() => overlapMs(0, 100, [{ startMs: 0, endMs: Number.NaN }])).toThrow(/interval.endMs/)
    expect(() => overlapMs(0, 100, [{ startMs: 20, endMs: 10 }])).toThrow(/interval.endMs/)
  })
})

describe('computeTrackingMetrics', () => {
  it('reports a perfect follower as fully on target with no lag or overshoot', () => {
    const metrics = computeTrackingMetrics(inputOf())
    expect(metrics.sampleCount).toBe(6001)
    expect(metrics.durationMs).toBe(12000)
    expect(metrics.weightedDurationMs).toBeCloseTo(12000, 9)
    expect(metrics.timeOnTargetPct).toBeCloseTo(100, 12)
    expect(metrics.meanAbsErrorDeg).toBeCloseTo(0, 10)
    expect(metrics.rmsErrorDeg).toBeCloseTo(0, 10)
    expect(metrics.phaseLagMs).toBe(0)
    expect(metrics.phaseCorrelation).toBeCloseTo(1, 9)
    expect(metrics.reversalOvershootDeg).toBeCloseTo(0, 9)
    expect(metrics.reversalCount).toBe(1)
    expect(metrics.meanAbsJerkDegPerSec3).toBeGreaterThan(0)
    expect(metrics.tremorJitterDegPerSec).toBeGreaterThan(0)
    expect(metrics.fireHeldPct).toBeCloseTo(100, 12)
  })

  it('scores a perfect Stage 4 follower through stops and holds', () => {
    const condition: TrackingCondition = {
      speedMps: 4,
      distanceM: 10,
      motion: { kind: 'strafe-stop', stopMs: 160, holdMs: 500 }
    }
    const metrics = computeTrackingMetrics(
      inputOf({
        condition,
        samples: followWindow({ durationMs: 12000, stepMs: 2, lagMs: 0, condition })
      })
    )
    expect(metrics.timeOnTargetPct).toBeCloseTo(100, 12)
    expect(metrics.meanAbsErrorDeg).toBeCloseTo(0, 10)
    expect(metrics.phaseLagMs).toBe(0)
    expect(metrics.reversalCount).toBe(3)
    expect(metrics.reversalOvershootDeg).toBeCloseTo(0, 9)
  })

  it('recovers a known 100 ms tracking lag and the reversal overshoot it causes', () => {
    const metrics = computeTrackingMetrics(inputOf({ samples: followWindow({ durationMs: 12000, stepMs: 2, lagMs: 100 }) }))
    expect(metrics.phaseLagMs).not.toBeNull()
    expect(Math.abs((metrics.phaseLagMs as number) - 100)).toBeLessThanOrEqual(8)
    expect(metrics.phaseCorrelation as number).toBeGreaterThan(0.99)
    expect(metrics.reversalOvershootDeg as number).toBeGreaterThan(0)
    expect(metrics.timeOnTargetPct).toBeLessThan(100)
    expect(metrics.meanAbsErrorDeg).toBeGreaterThan(0)
  })

  it('shows the tremor band by attenuation: 10 Hz passes, 2 Hz is suppressed', () => {
    const ten = computeTrackingMetrics(
      inputOf({ samples: followWindow({ durationMs: 12000, stepMs: 2, lagMs: 0, wobbleHz: 10, wobbleAmpDeg: 1 }) })
    )
    const two = computeTrackingMetrics(
      inputOf({ samples: followWindow({ durationMs: 12000, stepMs: 2, lagMs: 0, wobbleHz: 2, wobbleAmpDeg: 1 }) })
    )
    expect(ten.tremorJitterDegPerSec).toBeGreaterThan(two.tremorJitterDegPerSec * 3)
    expect(ten.meanAbsJerkDegPerSec3).toBeGreaterThan(two.meanAbsJerkDegPerSec3 * 5)
  })

  it('counts correction jitter as worse smoothness than a clean path', () => {
    const clean = computeTrackingMetrics(inputOf())
    const jittery = computeTrackingMetrics(
      inputOf({ samples: followWindow({ durationMs: 12000, stepMs: 2, lagMs: 0, wobbleHz: 10, wobbleAmpDeg: 0.5 }) })
    )
    expect(jittery.meanAbsJerkDegPerSec3).toBeGreaterThan(clean.meanAbsJerkDegPerSec3 * 5)
  })

  it('handles an empty window without inventing data', () => {
    const metrics = computeTrackingMetrics(inputOf({ samples: windowOf([], []), fireIntervals: [] }))
    expect(metrics.sampleCount).toBe(0)
    expect(metrics.weightedDurationMs).toBe(0)
    expect(metrics.timeOnTargetPct).toBe(0)
    expect(metrics.meanAbsErrorDeg).toBe(0)
    expect(metrics.rmsErrorDeg).toBe(0)
    expect(metrics.phaseLagMs).toBeNull()
    expect(metrics.phaseCorrelation).toBeNull()
    expect(metrics.reversalOvershootDeg).toBeNull()
    expect(metrics.reversalCount).toBe(0)
    expect(metrics.meanAbsJerkDegPerSec3).toBe(0)
    expect(metrics.jerkSampleCount).toBe(0)
    expect(metrics.tremorJitterDegPerSec).toBe(0)
    expect(metrics.fireHeldPct).toBe(0)
  })

  it('reports no lag for a motionless aim stream', () => {
    const metrics = computeTrackingMetrics(
      inputOf({ samples: windowOf([0, 2000, 4000, 6000, 8000, 10000, 12000], [0, 0, 0, 0, 0, 0, 0]), targetRadiusDeg: 0.1 })
    )
    expect(metrics.phaseLagMs).toBeNull()
    expect(metrics.phaseCorrelation).toBeNull()
  })

  it('weights only the captured time when the input stream has a gap', () => {
    const metrics = computeTrackingMetrics(
      inputOf({
        samples: windowOf([0, 1000], [0, 0]),
        endTMs: 2000,
        targetRadiusDeg: 0.1
      })
    )
    // Two samples, each clamped to the 50 ms gap cap.
    expect(metrics.weightedDurationMs).toBeCloseTo(100, 9)
    expect(metrics.timeOnTargetPct).toBe(0)
  })

  it('counts only trigger time inside the window', () => {
    const intervals: FireInterval[] = [
      { startMs: -100, endMs: 3000 },
      { startMs: 2900, endMs: 6000 },
      { startMs: 10000, endMs: 20000 }
    ]
    const metrics = computeTrackingMetrics(inputOf({ fireIntervals: intervals }))
    // [0, 3000] and [2900, 6000] merge to 6000 ms; [10000, 12000] adds 2000.
    expect(metrics.fireHeldPct).toBeCloseTo((8000 / 12000) * 100, 9)
  })

  it('validates the sample container and window', () => {
    expect(() => computeTrackingMetrics(inputOf({ samples: { ...windowOf([], []), count: -1 } }))).toThrow(
      /non-negative integer/
    )
    expect(() => computeTrackingMetrics(inputOf({ samples: { ...windowOf([], []), count: 1.5 } }))).toThrow(
      /non-negative integer/
    )
    expect(() =>
      computeTrackingMetrics(
        inputOf({
          samples: { count: 2, tMs: Float64Array.from([0]), yawDeg: Float64Array.from([0, 0]), pitchDeg: Float64Array.from([0, 0]) }
        })
      )
    ).toThrow(/at least count long/)
    expect(() => computeTrackingMetrics(inputOf({ spawnTMs: Number.NaN }))).toThrow(/spawnTMs/)
    expect(() => computeTrackingMetrics(inputOf({ endTMs: Number.NaN }))).toThrow(/endTMs/)
    expect(() => computeTrackingMetrics(inputOf({ endTMs: 0 }))).toThrow(/after spawnTMs/)
    expect(() => computeTrackingMetrics(inputOf({ targetPitchDeg: Number.NaN }))).toThrow(/targetPitchDeg/)
    expect(() => computeTrackingMetrics(inputOf({ targetRadiusDeg: 0 }))).toThrow(/targetRadiusDeg/)
    expect(() => computeTrackingMetrics(inputOf({ halfWidthM: 0 }))).toThrow(/halfWidthM/)
    expect(() => computeTrackingMetrics(inputOf({ condition: { speedMps: 0, distanceM: 10 } }))).toThrow(/speedMps/)
    expect(() => computeTrackingMetrics(inputOf({ condition: { speedMps: 2, distanceM: 0 } }))).toThrow(/distanceM/)
  })

  it('validates every metric constant', () => {
    const cases: Array<[string, Partial<TrackingMetricsConfig>]> = [
      ['onTargetRadiusFactor', { onTargetRadiusFactor: 0 }],
      ['maxGapMs', { maxGapMs: 0 }],
      ['resampleHz', { resampleHz: 0 }],
      ['maxLagMs', { maxLagMs: -1 }],
      ['reversalWindowMs', { reversalWindowMs: 0 }],
      ['tremorLowHz', { tremorLowHz: 0 }],
      ['tremorHighHz', { tremorHighHz: 0 }],
      ['tremorWarmupMs', { tremorWarmupMs: -1 }]
    ]
    for (const [name, patch] of cases) {
      expect(() => computeTrackingMetrics(inputOf({ config: { ...CONFIG, ...patch } }))).toThrow(new RegExp(name))
    }
    expect(() => computeTrackingMetrics(inputOf({ config: { ...CONFIG, tremorHighHz: 8 } }))).toThrow(/exceed/)
    expect(() => computeTrackingMetrics(inputOf({ config: { ...CONFIG, tremorHighHz: 200 } }))).toThrow(/Nyquist/)
  })

  it('validates sample timestamps and orientations', () => {
    expect(() =>
      computeTrackingMetrics(inputOf({ samples: windowOf([Number.NaN], [0]) }))
    ).toThrow(/sample time must be finite/)
    expect(() =>
      computeTrackingMetrics(inputOf({ samples: windowOf([-1], [0]) }))
    ).toThrow(/inside the window/)
    expect(() =>
      computeTrackingMetrics(inputOf({ samples: windowOf([13000], [0]) }))
    ).toThrow(/inside the window/)
    expect(() =>
      computeTrackingMetrics(inputOf({ samples: windowOf([10, 5], [0, 0]) }))
    ).toThrow(/non-decreasing/)
    expect(() =>
      computeTrackingMetrics(inputOf({ samples: windowOf([10], [Number.NaN]) }))
    ).toThrow(/sample orientation/)
    expect(() =>
      computeTrackingMetrics(inputOf({ samples: windowOf([10], [0], [Number.NaN]) }))
    ).toThrow(/sample orientation/)
  })

  it('averages reversal overshoot over every reversal in the window', () => {
    const fast: TrackingCondition = { speedMps: 4, distanceM: 10 }
    const metrics = computeTrackingMetrics(
      inputOf({
        condition: fast,
        samples: followWindow({ durationMs: 12000, stepMs: 2, lagMs: 100, condition: fast })
      })
    )
    expect(metrics.reversalCount).toBe(3)
    expect(metrics.reversalOvershootDeg as number).toBeGreaterThan(0)
  })

  it('returns zero tremor when the filter warm-up exceeds the captured window', () => {
    const metrics = computeTrackingMetrics(
      inputOf({ samples: followWindow({ durationMs: 100, stepMs: 2, lagMs: 0 }), endTMs: 100 })
    )
    expect(metrics.tremorJitterDegPerSec).toBe(0)
    expect(metrics.meanAbsJerkDegPerSec3).toBeGreaterThan(0)
  })

  it('does not invent lag or overshoot for a window shorter than a resample step', () => {
    const metrics = computeTrackingMetrics(
      inputOf({
        samples: windowOf([0, 1], [0, 1]),
        endTMs: 2,
        targetRadiusDeg: 0.1,
        condition: { speedMps: 2, distanceM: 10 }
      })
    )
    expect(metrics.phaseLagMs).toBeNull()
    expect(metrics.reversalOvershootDeg).toBeNull()
    expect(metrics.tremorJitterDegPerSec).toBe(0)
  })
})
