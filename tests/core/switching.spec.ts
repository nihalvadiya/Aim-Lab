/** Stage 5 switching metric tests (PART B 6 Stage 5, B7). */
import { describe, expect, it } from 'vitest'
import {
  computeSwitchingMetrics,
  type SwitchTargetGeometry,
  type SwitchingMetricsInput
} from '../../core/switching'
import type { SampleWindow } from '../../core/flick'

function windowOf(t: readonly number[], yaw: readonly number[], pitch?: readonly number[]): SampleWindow {
  return {
    count: t.length,
    tMs: Float64Array.from(t),
    yawDeg: Float64Array.from(yaw),
    pitchDeg: Float64Array.from(pitch ?? t.map(() => 0))
  }
}

const TARGETS: SwitchTargetGeometry[] = [
  { yawOffsetDeg: -10, pitchOffsetDeg: 0, radiusDeg: 1 },
  { yawOffsetDeg: 0, pitchOffsetDeg: 0, radiusDeg: 1 },
  { yawOffsetDeg: 10, pitchOffsetDeg: 0, radiusDeg: 1 }
]

function inputOf(overrides: Partial<SwitchingMetricsInput> = {}): SwitchingMetricsInput {
  return {
    samples: windowOf([0, 50, 100, 150, 200, 250], [-10, -10, 0, 0, 10, 10]),
    spawnTMs: 0,
    endTMs: 250,
    targets: TARGETS,
    outcomes: [
      { activatedAtMs: 0, hitAtMs: 50, headshot: true },
      { activatedAtMs: 50, hitAtMs: 150, headshot: false },
      { activatedAtMs: 150, hitAtMs: 250, headshot: false }
    ],
    ...overrides
  }
}

describe('computeSwitchingMetrics', () => {
  it('measures transfer cost and re-acquisition on a clean three-target trial', () => {
    const metrics = computeSwitchingMetrics(inputOf())
    expect(metrics.targetCount).toBe(3)
    expect(metrics.hits).toBe(3)
    expect(metrics.headshots).toBe(1)
    expect(metrics.hitRatePct).toBe(100)
    expect(metrics.headshotRatePct).toBeCloseTo(100 / 3, 12)
    expect(metrics.completionTimeMs).toBe(250)
    expect(metrics.initialAcquisitionMs).toBe(0)
    expect(metrics.transferCostsMs).toEqual([100, 100])
    expect(metrics.meanTransferMs).toBe(100)
    // The aim stream only moves to the next target one sample after it becomes
    // active (t=100 and t=200), so each re-acquisition takes 50 ms; target 0
    // is already on target at spawn.
    expect(metrics.reacquisitionTimesMs).toEqual([0, 50, 50])
    expect(metrics.meanReacquisitionMs).toBeCloseTo(100 / 3, 12)
  })

  it('does not count a near miss as re-acquisition', () => {
    const metrics = computeSwitchingMetrics(
      inputOf({
        samples: windowOf([0, 10, 20], [2.1, 2.1, 2.1]),
        outcomes: [{ activatedAtMs: 0, hitAtMs: null, headshot: false }],
        targets: [{ yawOffsetDeg: 0, pitchOffsetDeg: 0, radiusDeg: 1 }],
        endTMs: 20
      })
    )
    expect(metrics.hits).toBe(0)
    expect(metrics.completionTimeMs).toBeNull()
    expect(metrics.initialAcquisitionMs).toBeNull()
    expect(metrics.meanReacquisitionMs).toBeNull()
    expect(metrics.meanTransferMs).toBeNull()
  })

  it('reports partial hits without inventing a completion time or transfer', () => {
    const metrics = computeSwitchingMetrics(
      inputOf({
        outcomes: [
          { activatedAtMs: 0, hitAtMs: 50, headshot: false },
          { activatedAtMs: 50, hitAtMs: null, headshot: false },
          { activatedAtMs: 250, hitAtMs: null, headshot: false }
        ]
      })
    )
    expect(metrics.hits).toBe(1)
    expect(metrics.completionTimeMs).toBeNull()
    expect(metrics.transferCostsMs).toEqual([])
    expect(metrics.meanTransferMs).toBeNull()
  })

  it('keeps the latest hit time when hit records share a timestamp', () => {
    const metrics = computeSwitchingMetrics(
      inputOf({
        targets: [TARGETS[0] as SwitchTargetGeometry, TARGETS[1] as SwitchTargetGeometry],
        outcomes: [
          { activatedAtMs: 0, hitAtMs: 50, headshot: false },
          { activatedAtMs: 0, hitAtMs: 50, headshot: true }
        ]
      })
    )
    expect(metrics.hits).toBe(2)
    expect(metrics.completionTimeMs).toBe(50)
  })

  it('uses the frame angle for vertical acquisition', () => {
    const metrics = computeSwitchingMetrics(
      inputOf({
        samples: windowOf([0, 10], [0, 0], [0, 3.5]),
        targets: [{ yawOffsetDeg: 0, pitchOffsetDeg: 5, radiusDeg: 0.5 }],
        outcomes: [{ activatedAtMs: 0, hitAtMs: 10, headshot: false }],
        endTMs: 10
      })
    )
    // 3.5 deg from the target and > 2 x 0.5 deg: no arrival, but the hit is
    // still recorded because hit registration is a separate event.
    expect(metrics.meanReacquisitionMs).toBeNull()
    expect(metrics.hits).toBe(1)
  })

  it('validates every structural input', () => {
    const bad = (patch: Partial<SwitchingMetricsInput>) => inputOf(patch)
    expect(() => computeSwitchingMetrics(bad({ samples: { ...windowOf([], []), count: -1 } }))).toThrow(/count/)
    expect(() =>
      computeSwitchingMetrics(bad({ samples: { count: 2, tMs: Float64Array.from([0]), yawDeg: Float64Array.from([0, 0]), pitchDeg: Float64Array.from([0, 0]) } }))
    ).toThrow(/at least count/)
    expect(() => computeSwitchingMetrics(bad({ spawnTMs: Number.NaN }))).toThrow(/spawnTMs/)
    expect(() => computeSwitchingMetrics(bad({ endTMs: 0 }))).toThrow(/after spawn/)
    expect(() => computeSwitchingMetrics(bad({ targets: [], outcomes: [] }))).toThrow(/at least one/)
    expect(() => computeSwitchingMetrics(bad({ outcomes: [{ activatedAtMs: 0, hitAtMs: 1, headshot: false }] }))).toThrow(
      /equal length/
    )
    expect(() =>
      computeSwitchingMetrics(bad({ samples: windowOf([-1], [0]) }))
    ).toThrow(/inside the trial/)
    expect(() =>
      computeSwitchingMetrics(bad({ samples: windowOf([10, 5], [0, 0]) }))
    ).toThrow(/non-decreasing/)
    expect(() =>
      computeSwitchingMetrics(bad({ samples: windowOf([0], [Number.NaN]) }))
    ).toThrow(/orientation/)
    expect(() =>
      computeSwitchingMetrics(
        bad({
          targets: [{ yawOffsetDeg: Number.NaN, pitchOffsetDeg: 0, radiusDeg: 1 }],
          outcomes: [{ activatedAtMs: 0, hitAtMs: 10, headshot: false }]
        })
      )
    ).toThrow(/yawOffsetDeg/)
    expect(() =>
      computeSwitchingMetrics(
        bad({
          targets: [{ yawOffsetDeg: 0, pitchOffsetDeg: 0, radiusDeg: 0 }],
          outcomes: [{ activatedAtMs: 0, hitAtMs: 10, headshot: false }]
        })
      )
    ).toThrow(/must be positive/)
    expect(() =>
      computeSwitchingMetrics(
        bad({
          targets: [TARGETS[0] as SwitchTargetGeometry],
          outcomes: [{ activatedAtMs: -1, hitAtMs: null, headshot: false }]
        })
      )
    ).toThrow(/activatedAtMs/)
    expect(() =>
      computeSwitchingMetrics(
        bad({
          targets: [TARGETS[0] as SwitchTargetGeometry],
          outcomes: [{ activatedAtMs: 0, hitAtMs: -1, headshot: false }]
        })
      )
    ).toThrow(/hitAtMs/)
    expect(() =>
      computeSwitchingMetrics(
        bad({
          targets: [TARGETS[0] as SwitchTargetGeometry],
          outcomes: [{ activatedAtMs: 0, hitAtMs: 999, headshot: false }]
        })
      )
    ).toThrow(/hitAtMs/)
  })
})
