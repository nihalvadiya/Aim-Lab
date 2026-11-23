import { describe, expect, it } from 'vitest'
import { fitLineEndpoints, gainPlotPoints, type GainPlotTrial } from '../../src/shared/analysisData'

const trials: GainPlotTrial[] = [
  { direction: 'left', intendedAngleDeg: 10, ballisticErrorDeg: 1, excluded: false },
  { direction: 'left', intendedAngleDeg: 20, ballisticErrorDeg: 2, excluded: true },
  { direction: 'right', intendedAngleDeg: 10, ballisticErrorDeg: -1, excluded: false }
]

describe('gainPlotPoints', () => {
  it('keeps only the requested direction and drops excluded trials', () => {
    expect(gainPlotPoints(trials, 'left')).toEqual([{ x: 10, y: 1 }])
    expect(gainPlotPoints(trials, 'right')).toEqual([{ x: 10, y: -1 }])
  })

  it('returns an empty list when nothing qualifies', () => {
    expect(gainPlotPoints([], 'left')).toEqual([])
  })
})

describe('fitLineEndpoints', () => {
  it('evaluates intercept + slope * x at both ends', () => {
    expect(fitLineEndpoints(0.5, 0.1, 0, 30)).toEqual([
      { x: 0, y: 0.5 },
      { x: 30, y: 3.5 }
    ])
  })

  it('is null when the fit is unavailable', () => {
    expect(fitLineEndpoints(null, 0.1, 0, 30)).toBeNull()
    expect(fitLineEndpoints(0, null, 0, 30)).toBeNull()
  })
})
