/**
 * 2D time-on-target tracking fit. Synthetic players with a KNOWN gain error,
 * reaction lag and hand noise track the exact Lissajous path; the fit must
 * recover the truth. A player whose aim covers 1/g of the target's motion
 * needs their sensitivity multiplied by g.
 */
import { describe, expect, it } from 'vitest'
import {
  FIT_GAIN_MAX,
  FIT_MIN_SAMPLES,
  estimateTrackingFit,
  fitTargetPitchDeg,
  fitTargetXM,
  fitTargetYM,
  fitTargetYawDeg,
  type FitPath,
  type TrackingFitWindow
} from '../../core/trackingFit'
import { cmPer360 } from '../../core/sensitivity'

const PATH: FitPath = { speedMps: 1.5, distanceM: 18, halfWidthM: 4, halfHeightM: 0.6, verticalRatio: 1.37 }

interface Player {
  readonly yawGain?: number
  readonly pitchGain?: number
  readonly lagMs?: number
  readonly noiseDeg?: number
  readonly still?: boolean
}

/** Deterministic noise in [-1, 1]. */
function noise(i: number): number {
  const x = Math.sin(i * 12.9898) * 43758.5453
  return (x - Math.floor(x)) * 2 - 1
}

function window(player: Player, path: FitPath = PATH, seconds = 12, hz = 250): TrackingFitWindow {
  const n = Math.round(seconds * hz)
  const tMs = new Float64Array(n)
  const yawDeg = new Float64Array(n)
  const pitchDeg = new Float64Array(n)
  const p0 = fitTargetPitchDeg(0, path)
  const spawn = 1000
  for (let i = 0; i < n; i++) {
    const elapsed = (i * 1000) / hz
    const t = elapsed - (player.lagMs ?? 0)
    tMs[i] = spawn + elapsed
    if (player.still === true) {
      yawDeg[i] = 0
      pitchDeg[i] = p0
      continue
    }
    const jitter = (player.noiseDeg ?? 0) * noise(i)
    yawDeg[i] = fitTargetYawDeg(t, path) / (player.yawGain ?? 1) + jitter
    pitchDeg[i] = p0 + (fitTargetPitchDeg(t, path) - p0) / (player.pitchGain ?? player.yawGain ?? 1) + jitter * 0.5
  }
  return { ...path, spawnTMs: spawn, endTMs: spawn + seconds * 1000, targetScale: 1, samples: { count: n, tMs, yawDeg, pitchDeg } }
}

const fit = (windows: TrackingFitWindow[], sens = 0.35, dpi = 800) => estimateTrackingFit({ windows, currentSens: sens, dpi })

describe('the 2D path', () => {
  it('moves on both axes from the centre, smoothly', () => {
    expect(fitTargetXM(0, PATH)).toBe(0)
    expect(fitTargetYM(0, PATH)).toBe(0)
    let maxX = 0
    let maxY = 0
    for (let t = 0; t < 30_000; t += 5) {
      maxX = Math.max(maxX, Math.abs(fitTargetXM(t, PATH)))
      maxY = Math.max(maxY, Math.abs(fitTargetYM(t, PATH)))
    }
    expect(maxX).toBeCloseTo(PATH.halfWidthM, 2)
    expect(maxY).toBeCloseTo(PATH.halfHeightM, 2)
    // Peak horizontal speed equals speedMps (finite difference at t = 0).
    expect(((fitTargetXM(1, PATH) - fitTargetXM(0, PATH)) / 1) * 1000).toBeCloseTo(PATH.speedMps, 3)
    // Spawn pitch is head height relative to the eye: atan2(1.55 − 1.65, 18).
    expect(fitTargetPitchDeg(0, PATH)).toBeCloseTo((Math.atan2(1.55 - 1.65, 18) * 180) / Math.PI, 10)
  })
})

describe('estimateTrackingFit (2D, time on target)', () => {
  it('recovers an under-tracking gain and the cm/360 it implies', () => {
    const r = fit([window({ yawGain: 1.25, noiseDeg: 0.05 })])
    expect(r.gain).toBeGreaterThan(1.22)
    expect(r.gain).toBeLessThan(1.28)
    expect(r.direction).toBe('raise')
    expect(r.candidateCm360).toBeCloseTo(cmPer360(800, 0.35) / r.gain, 10)
    expect(r.bestTimeOnTargetPct).toBeGreaterThan(r.timeOnTargetPct)
    expect(r.onTargetGainPts).toBeCloseTo(r.bestTimeOnTargetPct - r.timeOnTargetPct, 10)
  })

  it('recovers an over-tracking gain (sensitivity too high)', () => {
    const r = fit([window({ yawGain: 0.8, noiseDeg: 0.05 })])
    expect(r.gain).toBeGreaterThan(0.77)
    expect(r.gain).toBeLessThan(0.83)
    expect(r.direction).toBe('lower')
    expect(r.candidateCm360).toBeGreaterThan(r.currentCm360)
  })

  it('says keep for a player already on the right sensitivity', () => {
    const r = fit([window({ noiseDeg: 0.05 })])
    expect(Math.abs(r.gain - 1)).toBeLessThanOrEqual(0.03)
    expect(r.direction).toBe('keep')
    expect(r.timeOnTargetPct).toBeGreaterThan(90)
  })

  it('separates horizontal and vertical tracking', () => {
    const r = fit([window({ yawGain: 1.3, pitchGain: 1.0, noiseDeg: 0.02 })])
    expect(r.horizontalGain).toBeGreaterThan(1.25)
    expect(r.verticalGain).toBeLessThan(1.06)
  })

  it('uses the combined gain for vertical when the path is horizontal only', () => {
    const flat: FitPath = { ...PATH, halfHeightM: 0 }
    const r = fit([window({ yawGain: 1.2 }, flat)])
    expect(r.verticalGain).toBe(r.gain)
  })

  it('measures reaction lag', () => {
    const r = fit([window({ lagMs: 120 })])
    expect(r.reactionLagMs).not.toBeNull()
    expect(Math.abs((r.reactionLagMs as number) - 120)).toBeLessThanOrEqual(10)
  })

  it('reports no lag and low confidence when the aim never moves', () => {
    const r = fit([window({ still: true })])
    expect(r.reactionLagMs).toBeNull()
    expect(r.confidence).toBe('low')
  })

  it('pins an extreme miss to the grid edge and never rates it above low', () => {
    const r = fit([window({ yawGain: 3 })])
    expect(r.gain).toBe(FIT_GAIN_MAX)
    expect(r.confidence).toBe('low')
  })

  it('rates a long, clean, clearly-peaked run high and reports a full curve', () => {
    const r = fit([window({ yawGain: 1.2, noiseDeg: 0.03 }), window({ yawGain: 1.2, noiseDeg: 0.03 }, { ...PATH, speedMps: 2.2, verticalRatio: 1.61 })])
    expect(r.confidence).toBe('high')
    expect(r.peakProminencePts).toBeGreaterThanOrEqual(6)
    expect(r.curve).toHaveLength(21)
    for (const point of r.curve) {
      expect(point.timeOnTargetPct).toBeGreaterThanOrEqual(0)
      expect(point.timeOnTargetPct).toBeLessThanOrEqual(100)
    }
    expect(r.windows).toHaveLength(2)
    expect(r.sampleCount).toBe(6000)
  })

  it('rates a clear but short run medium, and a flat noisy run low', () => {
    // 2 s at 250 Hz = 500 samples: a clear peak, but under the 600-sample bar for high.
    expect(fit([window({ yawGain: 1.2, noiseDeg: 0.03 }, PATH, 2)]).confidence).toBe('medium')
    // 1 s = 250 samples: enough to fit, too few to trust beyond low.
    const brief = fit([window({ yawGain: 1.2, noiseDeg: 0.03 }, PATH, 1)])
    expect(brief.sampleCount).toBeLessThan(300)
    expect(brief.confidence).toBe('low')
  })

  it('reports zero improvement for a noise-free perfect tracker', () => {
    const r = fit([window({})])
    expect(r.rmsErrorDeg).toBeLessThan(1e-5)
    expect(r.improvementPct).toBeCloseTo(0, 6)
    expect(r.gain).toBe(1)
  })

  it('stays at the current DPI when it can express the fit, and moves DPI when it cannot', () => {
    const stay = fit([window({ yawGain: 1.2 })], 0.35, 800)
    expect(stay.recommendedDpi).toBe(800)
    expect(stay.edpi).toBeCloseTo(800 * stay.candidateSens, 10)
    // 6400 DPI @ 0.05: one 0.001 step is 2 % of cm/360, too coarse to express the fit.
    const move = fit([window({ yawGain: 1.13 })], 0.05, 6400)
    expect(move.recommendedDpi).not.toBe(6400)
  })

  it('refuses to guess and validates its inputs', () => {
    const good = window({})
    expect(() => estimateTrackingFit({ windows: [], currentSens: 0.35, dpi: 800 })).toThrow(/at least one/)
    expect(() => fit([window({}, PATH, 0.2)])).toThrow(new RegExp(`${FIT_MIN_SAMPLES}`))
    expect(() => fit([good], 0)).toThrow(/currentSens/)
    expect(() => fit([good], 0.35, 800.5)).toThrow(/integer/)
    expect(() => fit([good], 0.35, 0)).toThrow(/dpi/)
    expect(() => fit([{ ...good, speedMps: 0 }])).toThrow(/speedMps/)
    expect(() => fit([{ ...good, halfHeightM: -1 }])).toThrow(/halfHeightM/)
    expect(() => fit([{ ...good, verticalRatio: 0 }])).toThrow(/verticalRatio/)
    expect(() => fit([{ ...good, targetScale: 0 }])).toThrow(/targetScale/)
    expect(() => fit([{ ...good, endTMs: good.spawnTMs }])).toThrow(/endTMs/)
  })

  it('treats a stalled stream as no data, never as a perfect fit', () => {
    const n = 400
    const t = new Float64Array(n).fill(5000)
    const stalled: TrackingFitWindow = {
      ...PATH,
      spawnTMs: 1000,
      endTMs: 5000,
      targetScale: 1,
      samples: { count: n, tMs: t, yawDeg: new Float64Array(n), pitchDeg: new Float64Array(n) }
    }
    expect(() => fit([stalled])).toThrow(/stalled/)
    // One stalled window beside a good one: the good one carries the fit, and
    // the stalled window reports zeros rather than Infinity.
    const r = fit([window({ yawGain: 1.2 }), stalled])
    expect(r.windows[1]?.rmsErrorDeg).toBe(0)
    expect(r.windows[1]?.durationMs).toBe(0)
  })
})
