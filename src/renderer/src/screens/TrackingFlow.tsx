/**
 * Stage 3/4 tracking screen (PART B 6 Stages 3–4, B7 tracking metrics).
 *
 * Thin UI over `TrackingSession`: the controller owns window timing, capture,
 * trigger intervals and metrics; the viewport only moves the bot along the
 * pure strafe path and feeds raw samples/trigger transitions. This screen
 * sequences windows, pauses, block cards and the summary. The full design
 * pass (analysis charts, replay scrubber) remains the UI milestone (M11).
 */
import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { TrackingMetricsConfig } from '../../../../core/tracking'
import { targetShapeForStage } from '../../../../core/targets'
import type { StageRunIndexEntry } from '../../../../src/shared/runRecords'
import {
  STRAFE_STOP_CONFIG,
  TRACKING_CONFIG,
  TrackingSession,
  type ActiveTrackingWindow,
  type TrackingBlockSummary,
  type TrackingConditionSummary,
  type TrackingPhase,
  type TrackingSessionSnapshot
} from '../../../../src/sim/trackingRunner'
import { mountTrainingViewport, type TrackingTrialView, type ViewportHandle } from '../viewport'

const INTER_WINDOW_MS = 600
const UI_REFRESH_MS = 250

interface TrackingUi {
  readonly phase: TrackingPhase
  readonly paused: boolean
  readonly stageId: 'warmup' | 'stage3' | 'stage4'
  readonly completedTrials: number
  readonly totalTrials: number
  readonly windowIndex: number | null
  readonly remainingMs: number
  readonly block: TrackingBlockSummary | null
  readonly conditions: readonly TrackingConditionSummary[]
}

const INITIAL_UI: TrackingUi = {
  phase: 'ready',
  paused: false,
  stageId: 'warmup',
  completedTrials: 0,
  totalTrials: 0,
  windowIndex: null,
  remainingMs: 0,
  block: null,
  conditions: []
}

function windowCount(config: typeof TRACKING_CONFIG): number {
  return (
    1 +
    config.stage.speedsMps.length *
      config.stage.distancesM.length *
      config.stage.windowsPerCondition
  )
}

function pct(value: number): string {
  return `${value.toFixed(1)}%`
}

function deg(value: number, digits = 2): string {
  return `${value.toFixed(digits)}°`
}

function isResumable(run: StageRunIndexEntry, stageId: 'stage3' | 'stage4'): boolean {
  return !run.complete && run.stageId === stageId
}

function BlockCard({
  block,
  warmup,
  onContinue
}: {
  block: TrackingBlockSummary
  warmup: boolean
  onContinue: () => void
}): React.ReactElement {
  return (
    <section className="stage-panel">
      <h2>{warmup ? 'Warm-up result (unscored)' : 'Block result'}</h2>
      <p className="status">
        {block.windows} windows · on target {pct(block.meanTimeOnTargetPct)} · mean error {deg(block.meanAbsErrorDeg, 3)} ·
        RMS {deg(block.meanRmsErrorDeg, 3)} · lag {block.meanPhaseLagMs === null ? 'n/a' : `${block.meanPhaseLagMs.toFixed(0)} ms`}
      </p>
      <p className="status">
        reversal overshoot {block.meanReversalOvershootDeg === null ? 'n/a' : deg(block.meanReversalOvershootDeg, 3)} ·
        jerk {block.meanAbsJerkDegPerSec3.toFixed(0)}°/s³ · tremor {block.meanTremorJitterDegPerSec.toFixed(2)}°/s · fire
        held {pct(block.meanFireHeldPct)}
      </p>
      <p className="status">
        {block.sensorWarnings === 0
          ? 'no sensor-saturation warnings in this block'
          : `${block.sensorWarnings} window(s) crossed the 80% sensor-speed guard; the tracking metrics are still reported but treat them as less reliable`}
      </p>
      <button type="button" onClick={onContinue}>
        Continue (Enter)
      </button>
    </section>
  )
}

function SummaryTable({ conditions }: { conditions: readonly TrackingConditionSummary[] }): React.ReactElement {
  return (
    <table className="tracking-table">
      <thead>
        <tr>
          <th>Speed</th>
          <th>Distance</th>
          <th>Windows</th>
          <th>On target</th>
          <th>Mean error</th>
          <th>RMS</th>
          <th>Lag</th>
          <th>Reversal</th>
          <th>Jerk</th>
          <th>Tremor</th>
          <th>Fire held</th>
        </tr>
      </thead>
      <tbody>
        {conditions.map((condition) => (
          <tr key={`${condition.speedMps}-${condition.distanceM}`}>
            <td>{condition.speedMps} m/s</td>
            <td>{condition.distanceM} m</td>
            <td>{condition.windows}</td>
            <td>{pct(condition.meanTimeOnTargetPct)}</td>
            <td>{deg(condition.meanAbsErrorDeg, 3)}</td>
            <td>{deg(condition.meanRmsErrorDeg, 3)}</td>
            <td>{condition.meanPhaseLagMs === null ? 'n/a' : `${condition.meanPhaseLagMs.toFixed(0)} ms`}</td>
            <td>{condition.meanReversalOvershootDeg === null ? 'n/a' : deg(condition.meanReversalOvershootDeg, 3)}</td>
            <td>{condition.meanAbsJerkDegPerSec3.toFixed(0)}°/s³</td>
            <td>{condition.meanTremorJitterDegPerSec.toFixed(2)}°/s</td>
            <td>{pct(condition.meanFireHeldPct)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export default function TrackingFlow({
  stage,
  onExit
}: {
  stage: 'stage3' | 'stage4'
  onExit: () => void
}): React.ReactElement {
  const stageConfig = stage === 'stage3' ? TRACKING_CONFIG : STRAFE_STOP_CONFIG
  const stageId = stageConfig.stage.id
  const stageName = stage === 'stage3' ? 'Stage 3 — linear tracking' : 'Stage 4 — strafe-stop tracking'
  const windows = windowCount(stageConfig)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const viewportRef = useRef<ViewportHandle | null>(null)
  const sessionRef = useRef<TrackingSession | null>(null)
  const runMetaRef = useRef<{ id: string; createdAt: string } | null>(null)
  const pendingAtRef = useRef<number | null>(null)
  const lastFrameRef = useRef(0)
  const uiTickRef = useRef(0)

  const [started, setStarted] = useState(false)
  const [inputMode, setInputMode] = useState('unknown')
  const [resume, setResume] = useState<StageRunIndexEntry | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [ui, setUi] = useState<TrackingUi>(INITIAL_UI)

  const publish = useCallback(() => {
    const session = sessionRef.current
    if (session === null) return
    const progress = session.progress()
    const active = session.activeWindow
    const settled = session.phase === 'complete' || session.phase === 'limit'
    setUi({
      phase: session.phase,
      paused: session.isPaused,
      stageId: active?.spec.stageId ?? session.currentStageId,
      completedTrials: progress.completedTrials,
      totalTrials: progress.totalTrials,
      windowIndex: active === null ? null : active.spec.index + 1,
      remainingMs: session.sessionRemainingMs,
      block: session.lastBlockSummary(),
      conditions: settled ? session.conditionSummaries() : []
    })
  }, [])

  const saveRun = useCallback(async (): Promise<void> => {
    const session = sessionRef.current
    const meta = runMetaRef.current
    if (session === null || meta === null) return
    try {
      const snapshot = session.snapshot()
      const progress = session.progress()
      await window.aimlab.saveStageRun({
        id: meta.id,
        stageId,
        createdAt: meta.createdAt,
        updatedAt: new Date().toISOString(),
        completedTrials: progress.completedTrials,
        totalTrials: progress.totalTrials,
        complete: progress.complete,
        snapshot
      })
    } catch {
      // Best effort: the in-memory session stays authoritative.
    }
  }, [])

  const beginNextWindow = useCallback(
    (nowMs: number) => {
      const session = sessionRef.current
      const viewport = viewportRef.current
      if (session === null || viewport === null) return
      if (session.isPaused || session.phase === 'block-result' || session.phase === 'complete' || session.phase === 'limit') {
        publish()
        return
      }
      let active: ActiveTrackingWindow | null = null
      try {
        active = session.beginWindow(nowMs)
      } catch {
        publish()
        return
      }
      if (active === null) {
        publish()
        return
      }
      const trial: TrackingTrialView = {
        speedMps: active.spec.speedMps,
        distanceM: active.spec.distanceM,
        halfWidthM: active.spec.halfWidthM,
        motion: active.spec.motion,
        targetScale: active.spec.targetScale,
        targetPitchDeg: active.spec.targetPitchDeg,
        targetShape: targetShapeForStage(active.spec.stageId),
        startTMs: active.startTMs,
        endTMs: active.endTMs
      }
      viewport.setTrackingTrial(trial)
      publish()
    },
    [publish]
  )

  const afterWindow = useCallback(() => {
    const session = sessionRef.current
    viewportRef.current?.setTrackingTrial(null)
    void saveRun()
    if (session === null) return
    if (session.phase === 'tracking') {
      pendingAtRef.current = performance.now() + INTER_WINDOW_MS
      publish()
      return
    }
    pendingAtRef.current = null
    if (document.pointerLockElement !== null) document.exitPointerLock()
    publish()
  }, [publish, saveRun])

  const handleFrame = useCallback(
    (nowMs: number) => {
      const session = sessionRef.current
      const viewport = viewportRef.current
      if (session === null || viewport === null) return
      const previous = lastFrameRef.current
      lastFrameRef.current = nowMs
      if (previous > 0 && nowMs > previous) session.tick(nowMs - previous)
      if (session.windowDue(nowMs)) {
        const verdict = viewport.takeTrialSensor()
        const record = session.sweep(nowMs, { peakIps: verdict.peakIps, sensorExceedsGuard: verdict.exceedsGuard })
        if (record !== null) {
          afterWindow()
          return
        }
      }
      const pending = pendingAtRef.current
      if (pending !== null && nowMs >= pending) {
        pendingAtRef.current = null
        beginNextWindow(nowMs)
        return
      }
      if (nowMs - uiTickRef.current >= UI_REFRESH_MS) {
        uiTickRef.current = nowMs
        publish()
      }
    },
    [afterWindow, beginNextWindow, publish]
  )

  const attachViewport = useCallback((): ViewportHandle | null => {
    const existing = viewportRef.current
    if (existing !== null) return existing
    const container = containerRef.current
    if (container === null) return null
    const viewport = mountTrainingViewport(container)
    // The stage shell owns the HUD; the diagnostic stats are for free play.
    viewport.setHudVisible(false)
    viewport.setTrackingTrialHooks({
      onSample: (tMs, yawDeg, pitchDeg) => {
        try {
          sessionRef.current?.sample(tMs, yawDeg, pitchDeg)
        } catch {
          // Out-of-order samples are dropped rather than breaking the input loop.
        }
      },
      onTrigger: (tMs, held) => {
        try {
          sessionRef.current?.trigger(tMs, held)
        } catch {
          // A trigger event at a window boundary is dropped.
        }
      },
      onFrame: handleFrame
    })
    viewportRef.current = viewport
    void viewport
      .enterRawLock()
      .then(() => setInputMode(viewport.getInputMode()))
      .catch(() => setInputMode(viewport.getInputMode()))
    return viewport
  }, [handleFrame])

  const releaseViewport = useCallback((): void => {
    viewportRef.current?.dispose()
    viewportRef.current = null
  }, [])

  const pauseRun = useCallback(() => {
    const session = sessionRef.current
    if (session === null || session.phase === 'complete' || session.phase === 'limit') return
    viewportRef.current?.setTrackingTrial(null)
    pendingAtRef.current = null
    session.pause()
    if (document.pointerLockElement !== null) document.exitPointerLock()
    void saveRun()
    publish()
  }, [publish, saveRun])

  const resumeSession = useCallback(() => {
    const session = sessionRef.current
    if (session === null) return
    session.resume()
    lastFrameRef.current = performance.now()
    // A pause taken on a block card resumes into that card, not the pointer.
    if (session.phase === 'tracking' || session.phase === 'ready') {
      void viewportRef.current
        ?.enterRawLock()
        .then(() => setInputMode(viewportRef.current?.getInputMode() ?? 'unknown'))
      beginNextWindow(performance.now())
    }
    publish()
  }, [beginNextWindow, publish])

  const acknowledge = useCallback(() => {
    const session = sessionRef.current
    if (session === null) return
    try {
      session.acknowledgeBlock()
    } catch {
      return
    }
    void saveRun()
    if (session.phase === 'tracking') {
      void viewportRef.current
        ?.enterRawLock()
        .then(() => setInputMode(viewportRef.current?.getInputMode() ?? 'unknown'))
      beginNextWindow(performance.now())
    } else {
      publish()
    }
  }, [beginNextWindow, publish, saveRun])

  async function startRun(): Promise<void> {
    if (sessionRef.current !== null) return
    const viewport = attachViewport()
    if (viewport === null) return
    const seed = Math.floor(Math.random() * 0xffff_fffe) + 1
    const session = new TrackingSession({ seed, config: stageConfig })
    sessionRef.current = session
    runMetaRef.current = { id: `run-${Date.now().toString(36)}-${stageId}`, createdAt: new Date().toISOString() }
    lastFrameRef.current = performance.now()
    setStarted(true)
    setNote(null)
    await saveRun()
    beginNextWindow(performance.now())
  }

  async function resumeRun(): Promise<void> {
    const entry = resume
    if (entry === null || sessionRef.current !== null) return
    const viewport = attachViewport()
    if (viewport === null) return
    try {
      const record = await window.aimlab.loadStageRun(entry.id)
      if (record === null) {
        releaseViewport()
        setNote('The saved tracking run is no longer available.')
        setResume(null)
        return
      }
      const session = TrackingSession.fromSnapshot(
        record.snapshot as TrackingSessionSnapshot,
        stageConfig
      )
      sessionRef.current = session
      runMetaRef.current = { id: record.id, createdAt: record.createdAt }
      lastFrameRef.current = performance.now()
      setStarted(true)
      setNote(null)
      if (session.phase === 'tracking' || session.phase === 'ready') {
        beginNextWindow(performance.now())
      } else {
        // A run resumed on a block card must not hide the cursor from it.
        if (document.pointerLockElement !== null) document.exitPointerLock()
        publish()
      }
    } catch {
      releaseViewport()
      setNote(`The saved run does not match the current ${stageName} configuration and was not resumed.`)
    }
  }

  function tearDown(): void {
    const session = sessionRef.current
    if (session !== null) {
      try {
        session.pause()
      } catch {
        // complete/limit runs cannot be paused; their snapshot is already valid.
      }
      void saveRun()
    }
    releaseViewport()
    sessionRef.current = null
    runMetaRef.current = null
    pendingAtRef.current = null
    setStarted(false)
    setUi(INITIAL_UI)
    void window.aimlab
      .listStageRuns()
      .then((runs) => setResume(runs.find((run) => isResumable(run, stageId)) ?? null))
      .catch(() => undefined)
  }

  useEffect(() => {
    void window.aimlab
      .listStageRuns()
      .then((runs) => setResume(runs.find((run) => isResumable(run, stageId)) ?? null))
      .catch(() => undefined)
    return () => {
      const session = sessionRef.current
      if (session !== null) {
        try {
          session.pause()
        } catch {
          // already complete
        }
        void saveRun()
      }
      viewportRef.current?.dispose()
      viewportRef.current = null
      sessionRef.current = null
    }
  }, [saveRun])

  useEffect(() => {
    if (!started) return undefined
    function onKey(e: KeyboardEvent): void {
      const session = sessionRef.current
      if (session === null) return
      if (e.code === 'Escape') {
        pauseRun()
        return
      }
      if ((e.code === 'Enter' || e.code === 'Space') && session.phase === 'block-result') {
        e.preventDefault()
        acknowledge()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [acknowledge, pauseRun, started])

  const progressPct = ui.totalTrials === 0 ? 0 : Math.round((ui.completedTrials / ui.totalTrials) * 100)
  const stageLabel = ui.stageId === 'warmup' ? 'Warm-up (unscored)' : stageName
  const config: TrackingMetricsConfig = stageConfig.metrics

  return (
    <div className="stage-flow tracking-flow">
      <div className="viewport-bar">
        <button
          type="button"
          onClick={() => {
            const session = sessionRef.current
            if (session !== null) {
              try {
                session.pause()
              } catch {
                // complete/limit
              }
              void saveRun()
            }
            tearDown()
            onExit()
          }}
        >
          ← Home
        </button>
        <span className="status">
          {started ? `${stageLabel} — window ${ui.windowIndex ?? ui.completedTrials + 1} of ${ui.totalTrials}` : stageName}
        </span>
        {started && <span className="status">time left {(ui.remainingMs / 60_000).toFixed(1)} min</span>}
        <span className="status">input: {inputMode}</span>
        {started && ui.phase !== 'complete' && ui.phase !== 'limit' && (
          <button type="button" onClick={ui.paused ? resumeSession : pauseRun}>
            {ui.paused ? 'Resume' : 'Pause (Esc)'}
          </button>
        )}
      </div>
      <div
        className="stage-progress"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progressPct}
        aria-label={`${stageName} progress`}
      >
        <div style={{ width: `${progressPct}%` }} />
      </div>
      <div className="stage-stage">
        <div className="stage-canvas">
          <div ref={containerRef} className="viewport-slot stage-viewport" />
          {started && (ui.phase === 'tracking' || ui.phase === 'block-result' || ui.paused) && (
            <div className="stage-hud" aria-hidden="true">
              <div className="stage-hud-top">
                <span className="stage-hud-mode">{stageLabel}</span>
                <span className="stage-hud-count">
                  <span className="numeral">{ui.windowIndex ?? ui.completedTrials + 1}</span>
                  <span className="stage-hud-of">/ {ui.totalTrials}</span>
                </span>
              </div>
              <div className="stage-hud-bottom">
                <span className="stage-hud-hint">
                  {ui.paused
                    ? 'Paused — resume to continue'
                    : ui.phase === 'block-result'
                      ? 'Block complete — review the result card'
                      : 'Hold fire · track through the reversal · Esc pauses'}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      {!started && (
        <section className="stage-panel stage-intro">
          <p className="stage-eyebrow">Tracking session</p>
          <h2>{stageName}</h2>
          <p className="status">
            {windows} fixed windows: one unscored warm-up, then every combination of {stageConfig.stage.speedsMps.length}{' '}
            speeds and {stageConfig.stage.distancesM.length} distances, twice each. Each window is{' '}
            {stageConfig.stage.windowSeconds} s. Hold the left mouse button for the whole window: fire-held time is part
            of the record.
          </p>
          <p className="status">
            {stage === 'stage4'
              ? `The target runs to each bound, brakes to a full stop in ${stageConfig.stage.motion?.kind === 'strafe-stop' ? stageConfig.stage.motion.stopMs : 0} ms, holds for ${stageConfig.stage.motion?.kind === 'strafe-stop' ? stageConfig.stage.motion.holdMs : 0} ms, then pulls away the other way. Track through the stop: reversal handling and lag are the scored signals.`
              : 'The target strafes at constant speed between the bounds and turns around like a real player — a short brake, then a pull-away the other way.'}
          </p>
          <p className="status">
            Numbers appear only between blocks. Esc pauses and discards the running window; the same window returns on
            resume.
          </p>
          <p className="status">
            Tracking metrics diagnose smoothness, lag and reversal handling. They do not change the sensitivity candidate
            (B8.4); that remains the flick solver's job.
          </p>
          <div className="home-actions">
            <button type="button" onClick={() => void startRun()}>
              Start session
            </button>
            {resume !== null && (
              <button type="button" onClick={() => void resumeRun()}>
                Resume saved run ({resume.completedTrials}/{resume.totalTrials})
              </button>
            )}
          </div>
          {note !== null && <p className="status">{note}</p>}
        </section>
      )}

      {started && ui.paused && (
        <section className="stage-panel">
          <h2>Paused</h2>
          <p className="status">
            The running window was discarded, not half-recorded. The same target speed and distance return when you
            resume.
          </p>
          <button type="button" onClick={resumeSession}>
            Resume
          </button>
        </section>
      )}

      {started && !ui.paused && ui.phase === 'block-result' && ui.block !== null && (
        <BlockCard block={ui.block} warmup={ui.block.blockIndex === 0} onContinue={acknowledge} />
      )}

      {started && (ui.phase === 'complete' || ui.phase === 'limit') && (
        <section className="stage-panel">
          <h2>{ui.phase === 'limit' ? 'Session cap reached' : 'Session complete'}</h2>
          <p className="status">
            {ui.phase === 'limit'
              ? 'The 25-minute cap ended the session. Progress is saved; resume in a later session (E7).'
              : `Every scored window is recorded. Metrics use an ${config.resampleHz} Hz resample, a ${config.tremorLowHz}–${config.tremorHighHz} Hz tremor band and a ${config.maxLagMs} ms lag search.`}
          </p>
          {ui.conditions.length === 0 ? (
            <p className="status">Not enough windows for a condition summary.</p>
          ) : (
            <SummaryTable conditions={ui.conditions} />
          )}
          <p className="status">
            Lag is aim delay behind the target; reversal overshoot is how far the aim stays ahead after the target
            reverses; jerk is mean absolute angular jerk (lower is smoother); tremor is RMS angular velocity in the
            tremor band. On-target uses the head radius.
          </p>
          <div className="home-actions">
            <button type="button" onClick={tearDown}>
              New session
            </button>
            <button
              type="button"
              onClick={() => {
                tearDown()
                onExit()
              }}
            >
              Exit
            </button>
          </div>
        </section>
      )}
    </div>
  )
}
