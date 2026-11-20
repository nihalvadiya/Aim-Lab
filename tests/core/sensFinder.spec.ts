import { describe, expect, it } from 'vitest'
import { FINDER_AGREE_PCT, buildFinderPlan, type FinderInput, type FinderTrackFit } from '../../core/sensFinder'
import { cmPer360, settingForCm360 } from '../../core/sensitivity'

const fit = (over: Partial<FinderTrackFit> = {}): FinderTrackFit => ({
  gain: 1.1,
  confidence: 'high',
  direction: 'raise',
  timeOnTargetPct: 40,
  bestTimeOnTargetPct: 52,
  horizontalGain: 1.1,
  verticalGain: 1.05,
  reactionLagMs: 120,
  sampleCount: 9000,
  ...over
})

const base: FinderInput = { dpi: 800, currentSens: 0.35, trackFit: null, flick: null, validated: null }
const current = cmPer360(800, 0.35)

describe('settingForCm360', () => {
  it('stays at the current DPI when it can express the target within 0.5%', () => {
    const s = settingForCm360(40, 800)
    expect(s.dpi).toBe(800)
    expect(Math.abs(s.roundingErrorPct)).toBeLessThanOrEqual(0.5)
    expect(s.exactCm360).toBeCloseTo(cmPer360(800, s.sens), 10)
  })

  it('moves to the nearest DPI that can, and validates input', () => {
    // 6400 DPI cannot express ~5% steps finely: 0.001 sens is ~2% of cm/360 there.
    const s = settingForCm360(cmPer360(6400, 0.05) / 1.13, 6400)
    expect(s.dpi).not.toBe(6400)
    expect(Math.abs(s.roundingErrorPct)).toBeLessThan(0.5)
    // Picks the candidate nearest the current DPI whatever order they rank in.
    for (const dpi of [5000, 300]) {
      const far = settingForCm360(cmPer360(dpi, 0.03) / 1.07, dpi)
      expect(Math.abs(far.roundingErrorPct)).toBeLessThan(0.5)
    }
    expect(() => settingForCm360(0, 800)).toThrow(/cm360Target/)
    expect(() => settingForCm360(40, 0)).toThrow(/currentDpi/)
    expect(() => settingForCm360(40, 800.5)).toThrow(/integer/)
  })
})

describe('buildFinderPlan', () => {
  it('is not ready with no evidence and asks for calibration + track fit', () => {
    const p = buildFinderPlan(base)
    expect(p.ready).toBe(false)
    expect(p.rule).toBeNull()
    expect(p.pick).toBe('keep')
    expect(p.options.map((o) => o.id)).toEqual(['keep'])
    expect(p.currentCm360).toBeCloseTo(current, 10)
  })

  it('R1: a blind-validated setting always wins', () => {
    const p = buildFinderPlan({ ...base, trackFit: fit(), validated: { dpi: 800, sens: 0.4, confidence: 'high' } })
    expect(p.pick).toBe('validated')
    expect(p.rule).toBe('R1')
    expect(p.validated).toBe(true)
    const v = p.options.find((o) => o.id === 'validated')
    expect(v?.cm360).toBeCloseTo(cmPer360(800, 0.4), 10)
    expect(v?.changePct).toBeCloseTo((0.4 / 0.35 - 1) * 100, 8)
  })

  it('R2: agreeing tracking and flick estimates blend', () => {
    const p = buildFinderPlan({ ...base, trackFit: fit({ gain: 1.1 }), flick: { recommended: true, candidateCm360: current / 1.14 } })
    expect(p.pick).toBe('blend')
    expect(p.rule).toBe('R2')
    expect(p.confidence).toBe('high')
    const blend = p.options.find((o) => o.id === 'blend')
    expect(blend?.cm360).toBeCloseTo(settingForCm360(Math.sqrt((current / 1.1) * (current / 1.14)), 800).exactCm360, 10)
    // medium track-fit confidence caps the blend at medium
    expect(buildFinderPlan({ ...base, trackFit: fit({ confidence: 'medium' }), flick: { recommended: true, candidateCm360: current / 1.1 } }).confidence).toBe('medium')
  })

  it('R3a: a confident "keep" track fit keeps the setting', () => {
    const p = buildFinderPlan({ ...base, trackFit: fit({ gain: 1.01, direction: 'keep' }) })
    expect(p.pick).toBe('keep')
    expect(p.rule).toBe('R3a')
    expect(p.confidence).toBe('high')
  })

  it('R3b: a change over 20% is taken in a halfway step', () => {
    const p = buildFinderPlan({ ...base, trackFit: fit({ gain: 1.4 }) })
    expect(p.pick).toBe('trackfit-step')
    expect(p.rule).toBe('R3b')
    const step = p.options.find((o) => o.id === 'trackfit-step')
    const full = p.options.find((o) => o.id === 'trackfit')
    expect(step && full && Math.abs(step.changePct) < Math.abs(full.changePct)).toBe(true)
  })

  it('R3c: a normal track fit is picked, positive change = faster', () => {
    const p = buildFinderPlan({ ...base, trackFit: fit({ gain: 1.1 }) })
    expect(p.pick).toBe('trackfit')
    expect(p.rule).toBe('R3c')
    const o = p.options.find((x) => x.id === 'trackfit')
    expect(o?.changePct).toBeGreaterThan(9)
    expect(o?.changePct).toBeLessThan(11)
  })

  it('R3 with disagreeing flick: caps confidence at medium and says so', () => {
    const p = buildFinderPlan({ ...base, trackFit: fit({ gain: 1.1 }), flick: { recommended: true, candidateCm360: current * 1.3 } })
    expect(p.sourcesDisagree).toBe(true)
    expect(p.options.some((o) => o.id === 'blend')).toBe(false)
    expect(p.pick).toBe('trackfit')
    expect(p.confidence).toBe('medium')
    expect(p.nextSteps[0]).toMatch(new RegExp(`${FINDER_AGREE_PCT}%`))
    const keep = buildFinderPlan({ ...base, trackFit: fit({ gain: 1.0, direction: 'keep' }), flick: { recommended: true, candidateCm360: current * 1.3 } })
    expect(keep.rule).toBe('R3a')
    expect(keep.confidence).toBe('medium')
  })

  it('R4: flick only', () => {
    const p = buildFinderPlan({ ...base, flick: { recommended: true, candidateCm360: current / 1.05 } })
    expect(p.pick).toBe('flick')
    expect(p.rule).toBe('R4')
    // a non-recommended solver result is not an option
    expect(buildFinderPlan({ ...base, flick: { recommended: false, candidateCm360: 30 } }).ready).toBe(false)
  })

  it('R5: only a low-confidence track fit keeps the setting', () => {
    const p = buildFinderPlan({ ...base, trackFit: fit({ confidence: 'low', gain: 1.2 }) })
    expect(p.pick).toBe('keep')
    expect(p.rule).toBe('R5')
    expect(p.confidence).toBe('low')
    expect(p.ready).toBe(true)
  })

  it('validates its inputs', () => {
    expect(() => buildFinderPlan({ ...base, dpi: 800.5 })).toThrow(/integer/)
    expect(() => buildFinderPlan({ ...base, dpi: 0 })).toThrow(/dpi/)
    expect(() => buildFinderPlan({ ...base, currentSens: 0 })).toThrow(/currentSens/)
    expect(() => buildFinderPlan({ ...base, trackFit: fit({ gain: 0 }) })).toThrow(/gain/)
    expect(() => buildFinderPlan({ ...base, flick: { recommended: true, candidateCm360: -1 } })).toThrow(/candidateCm360/)
    expect(() => buildFinderPlan({ ...base, validated: { dpi: 800, sens: 0, confidence: 'high' } })).toThrow(/sens/)
    expect(() => buildFinderPlan({ ...base, validated: { dpi: 1.5, sens: 0.3, confidence: 'high' } })).toThrow(/integer/)
    expect(() => buildFinderPlan({ ...base, validated: { dpi: -800, sens: 0.3, confidence: 'high' } })).toThrow(/dpi/)
  })
})
