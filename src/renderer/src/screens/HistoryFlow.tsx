import React, { useEffect, useState } from 'react'
import { StageRunner, type ConditionSummary } from '../../../sim/stageRunner'
import { diffSummaries } from '../../../analyst/tools'
import type { StageRunIndexEntry } from '../../../shared/runRecords'
import { TrendChart } from '../charts'

const FLICK_STAGES = new Set(['stage1', 'stage2', 'warmup'])

/** Readable stage names; the stored id stays visible as the mono suffix. */
const STAGE_LABEL: Readonly<Record<string, string>> = {
  warmup: 'Warm-up',
  stage1: 'Flick ladder',
  stage2: 'Micro-adjust',
  stage3: 'Tracking',
  stage4: 'Strafe-stop',
  stage5: 'Switching',
  stage6: 'Peek',
  stage7: 'Scoped peek',
  stage9: 'Blind A/B',
  trackfit: 'Track fit'
}

interface RunRow {
  readonly entry: StageRunIndexEntry
  /** Null for runs that are not `StageRunner`-shaped (tracking, switching, peek...) or failed to rebuild. */
  readonly summary: ConditionSummary | null
}

async function loadRows(): Promise<RunRow[]> {
  const entries = await window.aimlab.listStageRuns()
  const rows = await Promise.all(
    entries.map(async (entry): Promise<RunRow> => {
      const record = await window.aimlab.loadStageRun(entry.id)
      if (!FLICK_STAGES.has(entry.stageId)) return { entry, summary: null }
      const snap = record?.snapshot as { version?: unknown; records?: unknown } | null | undefined
      if (snap === null || snap === undefined || typeof snap !== 'object' || snap.version !== 1 || !Array.isArray(snap.records)) {
        return { entry, summary: null }
      }
      try {
        return { entry, summary: StageRunner.fromSnapshot(record?.snapshot as Parameters<typeof StageRunner.fromSnapshot>[0]).conditionSummary() }
      } catch {
        return { entry, summary: null }
      }
    })
  )
  // Oldest first, so trend lines read left to right in time.
  return rows.sort((a, b) => (a.entry.createdAt < b.entry.createdAt ? -1 : 1))
}

function describe(entry: StageRunIndexEntry): string {
  return `${entry.stageId} — ${entry.createdAt.slice(0, 16).replace('T', ' ')} (${entry.completedTrials}/${entry.totalTrials} trials)`
}

/**
 * History (B10.4 #8): sessions list, trend lines for key metrics, compare
 * two sessions. Only `StageRunner`-backed runs (stage1/stage2/warm-up) have
 * the per-trial metrics to trend and compare; other stage types are listed
 * but say so rather than showing invented numbers — the same boundary the
 * analyst's `compare_sessions` tool has (M10).
 */
export default function HistoryFlow(): React.ReactElement {
  const [rows, setRows] = useState<RunRow[] | null>(null)
  const [aId, setAId] = useState('')
  const [bId, setBId] = useState('')

  useEffect(() => {
    void loadRows().then(setRows)
  }, [])

  const measured = (rows ?? []).filter((r): r is RunRow & { summary: ConditionSummary } => r.summary !== null)
  const a = measured.find((r) => r.entry.id === aId)
  const b = measured.find((r) => r.entry.id === bId)
  const delta = a !== undefined && b !== undefined ? diffSummaries(a.summary, b.summary) : null

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="page-eyebrow">Review</span>
          <h1>History</h1>
          <p>Every recorded run, resumable or complete, with a two-session comparison.</p>
        </div>
      </div>
      {rows === null && <p className="status">Loading...</p>}
      {rows !== null && rows.length === 0 && <p className="status">No sessions yet. Complete a stage and it will appear here.</p>}

      {rows !== null && rows.length > 0 && (
        <>
          <section className="stage-panel">
            <h2>Sessions</h2>
            <table className="tracking-table">
              <thead>
                <tr>
                  <th>Stage</th>
                  <th>Started</th>
                  <th>Trials</th>
                  <th>Status</th>
                  <th>Metrics</th>
                </tr>
              </thead>
              <tbody>
                {[...rows].reverse().map((r) => (
                  <tr key={r.entry.id}>
                    <td>
                      {STAGE_LABEL[r.entry.stageId] ?? r.entry.stageId} <span className="note metric">{r.entry.stageId}</span>
                    </td>
                    <td>{r.entry.createdAt.slice(0, 16).replace('T', ' ')}</td>
                    <td>
                      {r.entry.completedTrials}/{r.entry.totalTrials}
                    </td>
                    <td>{r.entry.complete ? 'complete' : 'in progress'}</td>
                    <td>{r.summary === null ? 'not trendable for this stage type' : `headshot ${(r.summary.headshotRate * 100).toFixed(1)}%`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className="stage-panel">
            <h2>Trends</h2>
            {measured.length === 0 ? (
              <p className="status">No flick-stage sessions to trend yet.</p>
            ) : (
              <>
                <TrendChart title="Headshot rate" values={measured.map((r) => r.summary.headshotRate)} unit="fraction" />
                <TrendChart title="Mean absolute ballistic error" values={measured.map((r) => r.summary.meanAbsBallisticErrorRadii)} unit="target radii" />
                <TrendChart title="Composite (lower is better)" values={measured.map((r) => r.summary.composite)} unit="" />
              </>
            )}
          </section>

          <section className="stage-panel">
            <h2>Compare two sessions</h2>
            {measured.length < 2 ? (
              <p className="status">Needs at least two flick-stage sessions.</p>
            ) : (
              <>
                <label>
                  From{' '}
                  <select value={aId} onChange={(e) => setAId(e.target.value)}>
                    <option value="">choose a session</option>
                    {measured.map((r) => (
                      <option key={r.entry.id} value={r.entry.id}>
                        {describe(r.entry)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  To{' '}
                  <select value={bId} onChange={(e) => setBId(e.target.value)}>
                    <option value="">choose a session</option>
                    {measured.map((r) => (
                      <option key={r.entry.id} value={r.entry.id}>
                        {describe(r.entry)}
                      </option>
                    ))}
                  </select>
                </label>
                {delta !== null && (
                  <ul className="metric">
                    <li>Headshot rate change: {(delta.headshotRateDelta * 100).toFixed(1)} percentage points</li>
                    <li>Mean absolute ballistic error change: {delta.meanAbsBallisticErrorRadiiDelta.toFixed(3)} target radii</li>
                    <li>Composite change: {delta.compositeDelta === null ? 'not available' : delta.compositeDelta.toFixed(3)} (lower is better)</li>
                  </ul>
                )}
              </>
            )}
          </section>
        </>
      )}
    </div>
  )
}
