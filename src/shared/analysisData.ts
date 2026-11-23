/**
 * Pure shaping for the Analysis view's gain-vs-distance plot. Takes minimal
 * structural inputs (not sim types) so it is usable from the renderer and
 * from tests without dragging the runner in.
 */
import type { PlotPoint } from './chartData'

export interface GainPlotTrial {
  readonly direction: 'left' | 'right'
  readonly intendedAngleDeg: number
  readonly ballisticErrorDeg: number
  /** True when the runner excluded the trial from the fit (E11) or it timed out. */
  readonly excluded: boolean
}

/** The trials the Theil-Sen fit actually used for one direction, as (angle, error) points. */
export function gainPlotPoints(trials: readonly GainPlotTrial[], direction: 'left' | 'right'): PlotPoint[] {
  return trials.filter((t) => t.direction === direction && !t.excluded).map((t) => ({ x: t.intendedAngleDeg, y: t.ballisticErrorDeg }))
}

/** Endpoints of `y = intercept + slope * x` across [xMin, xMax]; null when the fit is unavailable. */
export function fitLineEndpoints(intercept: number | null, slope: number | null, xMin: number, xMax: number): [PlotPoint, PlotPoint] | null {
  if (intercept === null || slope === null) return null
  return [
    { x: xMin, y: intercept + slope * xMin },
    { x: xMax, y: intercept + slope * xMax }
  ]
}
