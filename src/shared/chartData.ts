/**
 * Pure coordinate shaping for the hand-rolled SVG charts (History trend
 * lines, flick scatter plot, gain-vs-distance plot). No DOM, no React: the
 * components only turn these numbers into SVG elements, so the part that can
 * be wrong (scaling, flipping the y axis, degenerate ranges) is unit-tested.
 */

export interface ChartBox {
  readonly width: number
  readonly height: number
  readonly pad: number
}

export interface PlotPoint {
  readonly x: number
  readonly y: number
}

/** Maps [d0, d1] onto [r0, r1]; a zero-width domain maps to the range midpoint. */
export function linearScale(d0: number, d1: number, r0: number, r1: number): (value: number) => number {
  if (d0 === d1) return () => (r0 + r1) / 2
  return (value) => r0 + ((value - d0) / (d1 - d0)) * (r1 - r0)
}

/** Half-width of a symmetric [-e, e] axis covering every value, never below `floor`. */
export function symmetricExtent(values: readonly number[], floor: number): number {
  let max = floor
  for (const v of values) max = Math.max(max, Math.abs(v))
  return max
}

export interface TrendPoint extends PlotPoint {
  /** Position in the original series (nulls keep their slot, so gaps stay visible). */
  readonly index: number
}

/** One point per non-null value, x evenly spaced by series index, y scaled to the
 * series' own min/max with the SVG y axis flipped (larger value = higher on screen). */
export function trendPoints(values: readonly (number | null)[], box: ChartBox): TrendPoint[] {
  const present = values.filter((v): v is number => v !== null)
  if (present.length === 0) return []
  const x = linearScale(0, Math.max(values.length - 1, 1), box.pad, box.width - box.pad)
  const y = linearScale(Math.min(...present), Math.max(...present), box.height - box.pad, box.pad)
  const out: TrendPoint[] = []
  values.forEach((v, index) => {
    if (v !== null) out.push({ x: x(index), y: y(v), index })
  })
  return out
}

/** Scatter points on a symmetric [-extent, extent] square axis, origin at the centre, y flipped. */
export function scatterPoints(points: readonly PlotPoint[], extent: number, box: ChartBox): PlotPoint[] {
  const x = linearScale(-extent, extent, box.pad, box.width - box.pad)
  const y = linearScale(-extent, extent, box.height - box.pad, box.pad)
  return points.map((p) => ({ x: x(p.x), y: y(p.y) }))
}
