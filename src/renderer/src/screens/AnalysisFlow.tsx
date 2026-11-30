import React, { useEffect, useMemo, useState } from 'react'
import { StageRunner, type StageTrialRecord } from '../../../sim/stageRunner'
import type { StageRunIndexEntry } from '../../../shared/runRecords'
import { fitLineEndpoints, gainPlotPoints, type GainPlotTrial } from '../../../shared/analysisData'
import { IntervalChart, TrendChart, XYPlot, biasRow } from '../charts'

const FLICK_STAGES = new Set(['stage1', 'stage2', 'warmup'])
const TRACKING_STAGES = new Set(['stage3', 'stage4'])

interface Loaded {
  readonly entry: StageRunIndexEntry
  readonly runner: StageRunner
}

function newestFirst(entries: readonly StageRunIndexEntry[]): StageRunIndexEntry[] {
  return [...entries].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
}

async function loadRunner(entry: StageRunIndexEntry): Promise<Loaded | null> {
  const record = await window.aimlab.loadStageRun(entry.id)
  if (record === null) return null
  try {
    return { entry, runner: StageRunner.fromSnapshot(record.snapshot as Parameters<typeof StageRunner.fromSnapshot>[0]) }
  } catch {
    return null
  }
}


function trialsOf(records: readonly StageTrialRecord[]): GainPlotTrial[] {
  return records.flatMap((r) =>
    r.metrics === null
      ? []
      : [{ direction: r.spec.direction, intendedAngleDeg: r.spec.offsetDeg, ballisticErrorDeg: r.metrics.ballisticErrorDeg, excluded: r.exclusion !== null }]
  )
}

/**
 * Analysis view (B10.4 #5): direction bias (L vs R), gain error vs distance,
 * tracking time-on-target over windows, and a trial scrubber.
 *
 * Known gap, stated rather than faked: the spec's scrubber shows the
 * crosshair PATH against the target path, but trial records persist only the
 * derived metrics (E17's "compact summaries, never raw per-event streams" —
 * the raw sample stream is discarded after the metrics are computed). The
 * scrubber below therefore steps through each stored trial's measured
 * values; a true path replay needs per-trial path persistence, which changes
 * the persisted snapshot schema and belongs in its own task.
 */
export default function AnalysisFlow(): React.ReactElement {
  const [flick, setFlick] = useState<Loaded | null | undefined>(undefined)
  const [trackingValues, setTrackingValues] = useState<number[] | null>(null)
  const [trialIndex, setTrialIndex] = useState(0)

  useEffect(() => {
    void (async () => {
      const entries = newestFirst(await window.aimlab.listStageRuns())
      const flickEntry = entries.find((e) => FLICK_STAGES.has(e.stageId) && e.completedTrials > 0)
      setFlick(flickEntry === undefined ? null : await loadRunner(flickEntry))
      const trackEntry = entries.find((e) => TRACKING_STAGES.has(e.stageId) && e.completedTrials > 0)
      if (trackEntry !== undefined) {
        const record = await window.aimlab.loadStageRun(trackEntry.id)
        const records = (record?.snapshot as { records?: unknown } | undefined)?.records
        if (Array.isArray(records)) {
          setTrackingValues(
            records.flatMap((r: { metrics?: { timeOnTargetPct?: unknown } }) =>
              typeof r.metrics?.timeOnTargetPct === 'number' ? [r.metrics.timeOnTargetPct] : []
            )
          )
        }
      }
    })()
  }, [])

  const summary = useMemo(() => (flick ? flick.runner.conditionSummary() : null), [flick])
  const records = flick ? flick.runner.records : []
  const trials = useMemo(() => trialsOf(records), [records])
  const lineRange = useMemo(() => {
    const xs = trials.map((t) => t.intendedAngleDeg)
    return [Math.min(0, ...xs), Math.max(0, ...xs)] as const
  }, [trials])

  const selected = records[Math.min(trialIndex, Math.max(records.length - 1, 0))]

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="page-eyebrow">Review</span>
          <h1>Analysis</h1>
          <p>Bias, gain error and trial-level evidence behind the latest measured run.</p>
        </div>
      </div>
      {flick === undefined && <p className="status">Loading...</p>}
      {flick === null && <p className="status">No flick-stage data yet. Complete Stage 1 or 2 first.</p>}

      {flick && summary && (
        <>
          <p className="status">
            Run {flick.entry.stageId}, started {flick.entry.createdAt.slice(0, 16).replace('T', ' ')}.
          </p>
          <section className="stage-panel">
            <h2>Direction bias</h2>
            <IntervalChart
              title="Mean endpoint error with 95% interval"
              unit="target radii"
              rows={[biasRow('Left flicks', summary.bias.left), biasRow('Right flicks', summary.bias.right)]}
            />
          </section>
          <section className="stage-panel">
            <h2>Gain error vs distance</h2>
            <XYPlot
              title="Ballistic error by flick angle"
              xUnit="intended angle (deg)"
              yUnit="ballistic error (deg)"
              series={[
                {
                  name: 'left',
                  shape: 'circle',
                  points: gainPlotPoints(trials, 'left'),
                  line: fitLineEndpoints(summary.gains.left.intercept, summary.gains.left.slope, lineRange[0], lineRange[1])
                },
                {
                  name: 'right',
                  shape: 'square',
                  points: gainPlotPoints(trials, 'right'),
                  line: fitLineEndpoints(summary.gains.right.intercept, summary.gains.right.slope, lineRange[0], lineRange[1])
                }
              ]}
            />
          </section>
        </>
      )}

      <section className="stage-panel">
        <h2>Tracking</h2>
        {trackingValues === null || trackingValues.length === 0 ? (
          <p className="status">No tracking sessions yet. Complete Stage 3 or 4 first.</p>
        ) : (
          <TrendChart title="Time on target per window" values={trackingValues} unit="%" />
        )}
      </section>

      {flick && records.length > 0 && selected !== undefined && (
        <section className="stage-panel">
          <h2>Trial scrubber</h2>
          <label>
            Trial {Math.min(trialIndex, records.length - 1) + 1} of {records.length}{' '}
            <input type="range" min={0} max={records.length - 1} value={Math.min(trialIndex, records.length - 1)} onChange={(e) => setTrialIndex(Number(e.target.value))} />
          </label>
          <ul className="metric">
            <li>
              Direction {selected.spec.direction}, intended angle {selected.spec.offsetDeg.toFixed(1)}°
            </li>
            <li>{selected.metrics === null ? 'Timed out — no metrics recorded.' : `Ballistic error ${selected.metrics.ballisticErrorDeg.toFixed(3)}°, ${selected.metrics.submovementCount} submovements`}</li>
            <li>Time to click {selected.timeToClickMs === null ? 'n/a' : `${selected.timeToClickMs.toFixed(0)} ms`}</li>
            <li>{selected.exclusion === null ? 'Included in the fit.' : `Excluded from the fit: ${selected.exclusion}`}</li>
          </ul>
        </section>
      )}
    </div>
  )
}
