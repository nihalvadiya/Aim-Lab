import React from 'react'
import type { DirectionalBias } from '../../../core/bias'
import { linearScale, scatterPoints, symmetricExtent, trendPoints, type ChartBox, type PlotPoint } from '../../shared/chartData'

const AXIS = 'var(--line)'
const MARK = 'var(--accent)'

/** Line chart over a series (nulls leave a gap). Text summary always present, so the chart is never the only channel. */
export function TrendChart({
  title,
  values,
  unit,
  box = { width: 360, height: 120, pad: 16 }
}: {
  title: string
  values: readonly (number | null)[]
  unit: string
  box?: ChartBox
}): React.ReactElement {
  const pts = trendPoints(values, box)
  const present = values.filter((v): v is number => v !== null)
  const summary =
    present.length === 0
      ? 'no data'
      : `${present.length} point${present.length === 1 ? '' : 's'}, latest ${present[present.length - 1]?.toFixed(3)} ${unit}, min ${Math.min(...present).toFixed(3)}, max ${Math.max(...present).toFixed(3)}`
  return (
    <figure>
      <svg width={box.width} height={box.height} role="img" aria-label={`${title}: ${summary}`}>
        <line x1={box.pad} y1={box.height - box.pad} x2={box.width - box.pad} y2={box.height - box.pad} stroke={AXIS} />
        <line x1={box.pad} y1={box.pad} x2={box.pad} y2={box.height - box.pad} stroke={AXIS} />
        {pts.length > 1 && <polyline fill="none" stroke={MARK} strokeWidth={1.5} points={pts.map((p) => `${p.x},${p.y}`).join(' ')} />}
        {pts.map((p) => (
          <circle key={p.index} cx={p.x} cy={p.y} r={3} fill={MARK} />
        ))}
      </svg>
      <figcaption className="status metric">
        {title} — {summary}
      </figcaption>
    </figure>
  )
}

/** Flick endpoint scatter (B10.4 #4): error in target-radius units, centred on the target,
 * with a circle at radius 1 — the target's own edge, i.e. a point inside it is a hit. */
export function ScatterChart({
  title,
  points,
  box = { width: 240, height: 240, pad: 16 }
}: {
  title: string
  points: readonly PlotPoint[]
  box?: ChartBox
}): React.ReactElement {
  const extent = symmetricExtent(
    points.flatMap((p) => [p.x, p.y]),
    1.5
  )
  const plotted = scatterPoints(points, extent, box)
  const radiusPx = linearScale(0, extent, 0, (box.width - 2 * box.pad) / 2)(1)
  const cx = box.width / 2
  const cy = box.height / 2
  const inside = points.filter((p) => Math.hypot(p.x, p.y) <= 1).length
  const summary = `${points.length} flick${points.length === 1 ? '' : 's'}, ${inside} ended inside the target circle`
  return (
    <figure>
      <svg width={box.width} height={box.height} role="img" aria-label={`${title}: ${summary}`}>
        <line x1={box.pad} y1={cy} x2={box.width - box.pad} y2={cy} stroke={AXIS} />
        <line x1={cx} y1={box.pad} x2={cx} y2={box.height - box.pad} stroke={AXIS} />
        <circle cx={cx} cy={cy} r={radiusPx} fill="none" stroke="var(--text-2)" strokeDasharray="4 3" />
        {plotted.map((p, i) => (
          <circle key={i} cx={p.x} cy={p.y} r={3} fill={MARK} />
        ))}
      </svg>
      <figcaption className="status metric">
        {title} — {summary}
      </figcaption>
    </figure>
  )
}

/** ▲/▼ plus words, so over/under is never carried by colour or position alone (B10.3). */
export function biasRow(label: string, bias: DirectionalBias): IntervalRow {
  const glyph = bias.label.includes('overflick') ? '▲ ' : bias.label.includes('underflick') ? '▼ ' : ''
  return {
    label,
    mean: bias.n === 0 ? null : bias.meanErrorRadii,
    ci: bias.ci95Radii,
    text: `${glyph}${bias.label}${bias.biasDeclared ? '' : ' (no reliable bias)'}, n=${bias.n}`
  }
}

export interface IntervalRow {
  readonly label: string
  readonly mean: number | null
  readonly ci: readonly [number, number] | null
  /** Plain-language reading shown as text beside the mark (never colour/position alone). */
  readonly text: string
}

/** Horizontal point-with-CI-whisker rows on one shared symmetric axis (direction bias, L vs R). */
export function IntervalChart({
  title,
  rows,
  unit,
  width = 360
}: {
  title: string
  rows: readonly IntervalRow[]
  unit: string
  width?: number
}): React.ReactElement {
  const pad = 16
  const rowH = 40
  const height = pad * 2 + rows.length * rowH
  const extent = symmetricExtent(
    rows.flatMap((r) => [r.mean ?? 0, ...(r.ci ?? [])]),
    0.5
  )
  const x = linearScale(-extent, extent, pad, width - pad)
  return (
    <figure>
      <svg width={width} height={height} role="img" aria-label={`${title}: ${rows.map((r) => `${r.label} ${r.text}`).join('; ')}`}>
        <line x1={x(0)} y1={pad} x2={x(0)} y2={height - pad} stroke={AXIS} />
        {rows.map((r, i) => {
          const y = pad + i * rowH + rowH / 2
          return (
            <g key={r.label}>
              {r.ci !== null && <line x1={x(r.ci[0])} y1={y} x2={x(r.ci[1])} y2={y} stroke="var(--text-2)" />}
              {r.mean !== null && <circle cx={x(r.mean)} cy={y} r={4} fill={MARK} />}
              <text x={pad} y={y - 10} fill="var(--text-2)" fontSize={12}>
                {r.label}
              </text>
            </g>
          )
        })}
      </svg>
      <figcaption className="status metric">
        {title} ({unit}) — {rows.map((r) => `${r.label}: ${r.text}`).join(' · ')}
      </figcaption>
    </figure>
  )
}

export interface XYSeries {
  readonly name: string
  readonly shape: 'circle' | 'square'
  readonly points: readonly PlotPoint[]
  readonly line: readonly [PlotPoint, PlotPoint] | null
}

/** Scatter + fit line over free x/y ranges (gain error vs flick distance). Series differ by marker SHAPE and a text legend, not colour alone. */
export function XYPlot({
  title,
  series,
  xUnit,
  yUnit,
  box = { width: 360, height: 224, pad: 24 }
}: {
  title: string
  series: readonly XYSeries[]
  xUnit: string
  yUnit: string
  box?: ChartBox
}): React.ReactElement {
  const all = series.flatMap((s) => [...s.points, ...(s.line ?? [])])
  const xs = all.map((p) => p.x)
  const ys = all.map((p) => p.y)
  const x = linearScale(Math.min(0, ...xs), Math.max(0, ...xs), box.pad, box.width - box.pad)
  const y = linearScale(Math.min(0, ...ys), Math.max(0, ...ys), box.height - box.pad, box.pad)
  const total = series.reduce((n, s) => n + s.points.length, 0)
  return (
    <figure>
      <svg width={box.width} height={box.height} role="img" aria-label={`${title}: ${series.map((s) => `${s.name} ${s.points.length} trials`).join(', ')}`}>
        <line x1={box.pad} y1={y(0)} x2={box.width - box.pad} y2={y(0)} stroke={AXIS} />
        <line x1={x(0)} y1={box.pad} x2={x(0)} y2={box.height - box.pad} stroke={AXIS} />
        {series.map((s) => (
          <g key={s.name}>
            {s.line !== null && <line x1={x(s.line[0].x)} y1={y(s.line[0].y)} x2={x(s.line[1].x)} y2={y(s.line[1].y)} stroke="var(--text-2)" strokeDasharray="4 3" />}
            {s.points.map((p, i) =>
              s.shape === 'circle' ? (
                <circle key={i} cx={x(p.x)} cy={y(p.y)} r={3} fill={MARK} />
              ) : (
                <rect key={i} x={x(p.x) - 3} y={y(p.y) - 3} width={6} height={6} fill="var(--signal-over)" />
              )
            )}
          </g>
        ))}
      </svg>
      <figcaption className="status metric">
        {title} — x: {xUnit}, y: {yUnit}; {series.map((s) => `${s.shape === 'circle' ? '●' : '■'} ${s.name}`).join('  ')}; {total} trials
      </figcaption>
    </figure>
  )
}
