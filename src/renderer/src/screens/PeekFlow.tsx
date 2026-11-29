/**
 * Stage 6 peek-flick and Stage 7 scoped-flick screen (PART B 6 Stages 6–7).
 *
 * One target is hidden for the peek delay, appears at head height, and the
 * first shot ends the trial. Stage 7 additionally requires a Scope Calibration
 * for both zooms; the start button stays disabled until it exists. Visual
 * design and replay scrubbing belong to M11.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { StageRunIndexEntry } from '../../../../src/shared/runRecords'
import { targetShapeForStage } from '../../../../core/targets'
import {
  PeekSession,
  configForPeekStage,
  type PeekBlockSummary,
  type PeekConditionSummary,
  type PeekPhase,
  type PeekSessionSnapshot,
  type PeekStageId
} from '../../../../src/sim/peekRunner'
import { mountTrainingViewport, type CombatTargetView, type ViewportHandle } from '../viewport'
import { MOVEMENT_CONFIG } from '../../../../src/sim/movement'
import {
  calibratedZooms,
  entryFor,
  loadScopeCalibration,
  makeCalibration,
  saveScopeCalibration,
  type ScopeCalibrationRecord,
  type ZoomCalibration
} from '../scopeCalibration'

const UI_REFRESH_MS = 250

interface PeekUi {
  readonly phase: PeekPhase
  readonly paused: boolean
  readonly completedTrials: number
  readonly totalTrials: number
  readonly trialIndex: number | null
  readonly remainingMs: number
  readonly condition: string
  readonly block: PeekBlockSummary | null
  readonly summaries: readonly PeekConditionSummary[]
}

const INITIAL_UI: PeekUi = {
  phase: 'ready',
  paused: false,
  completedTrials: 0,
  totalTrials: 0,
  trialIndex: null,
  remainingMs: 0,
  condition: '',
  block: null,
  summaries: []
}

function pct(value: number): string {
  return `${value.toFixed(1)}%`
}

function ms(value: number | null): string {
  return value === null ? 'n/a' : `${value.toFixed(0)} ms`
}

function zoomLabel(calibration: ZoomCalibration): string {
  return `${calibration.zoom}x ${calibration.model.kind}${calibration.model.kind === 'C' ? ` (k=${calibration.model.kZoom.toFixed(3)})` : ''}`
}

function CalibrationGate({
  record,
  zooms,
  onSaved
}: {
  record: ScopeCalibrationRecord | null
  zooms: readonly number[]
  onSaved: (record: ScopeCalibrationRecord) => void
}): React.ReactElement {
  const [sens, setSens] = useState('0.4')
  const [multiplier, setMultiplier] = useState('1')
  const [measured, setMeasured] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const missing = zooms.filter((zoom) => entryFor(record, zoom) === null)

  function save(): void {
    const baseSens = Number(sens)
    const mult = Number(multiplier)
    try {
      const entries = zooms.map((zoom) =>
        makeCalibration(zoom, Number(measured[String(zoom)] ?? ''), baseSens, mult)
      )
      const saved = saveScopeCalibration(entries)
      setError(null)
      onSaved(saved)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Calibration could not be saved.')
    }
  }

  return (
    <section className="stage-panel">
      <h2>Scope Calibration required</h2>
      <p className="status">
        Stage 7 does not assume a scope formula. For each zoom, measure one full scoped 360° turn at your in-game
        sensitivity and enter the distance in centimetres.
      </p>
      {record !== null && missing.length < zooms.length && (
        <p className="status">
          Saved: {record.entries.map((entry) => zoomLabel(entry)).join(' · ')}. Measurements are tied to the
          sensitivity entered below; changing it requires recalibration.
        </p>
      )}
      <div className="calibration-grid">
        <label>
          Base sensitivity
          <input value={sens} onChange={(e) => setSens(e.target.value)} inputMode="decimal" />
        </label>
        <label>
          Scoped multiplier
          <input value={multiplier} onChange={(e) => setMultiplier(e.target.value)} inputMode="decimal" />
        </label>
        {zooms.map((zoom) => (
          <label key={zoom}>
            {zoom}x measured cm/360
            <input
              value={measured[String(zoom)] ?? ''}
              onChange={(e) => setMeasured((current) => ({ ...current, [String(zoom)]: e.target.value }))}
              inputMode="decimal"
              placeholder={entryFor(record, zoom)?.measuredCm360.toFixed(1) ?? ''}
            />
          </label>
        ))}
      </div>
      {error !== null && <p className="status">{error}</p>}
      <button type="button" onClick={save} disabled={zooms.some((zoom) => (measured[String(zoom)] ?? '').length === 0)}>
        Save calibration
      </button>
    </section>
  )
}

export default function PeekFlow({ stage, onExit }: { stage: PeekStageId; onExit: () => void }): React.ReactElement {
  const config = configForPeekStage(stage)
  const zooms = config.stage.conditions.flatMap((condition) => (condition.zoom === undefined ? [] : [condition.zoom]))
  const containerRef = useRef<HTMLDivElement | null>(null)
  const viewportRef = useRef<ViewportHandle | null>(null)
  const sessionRef = useRef<PeekSession | null>(null)
  const runMetaRef = useRef<{ id: string; createdAt: string } | null>(null)
  const pendingAtRef = useRef<number | null>(null)
  const lastFrameRef = useRef(0)
  const uiTickRef = useRef(0)

  const [started, setStarted] = useState(false)
  const [inputMode, setInputMode] = useState('unknown')
  const [resume, setResume] = useState<StageRunIndexEntry | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [calibration, setCalibration] = useState<ScopeCalibrationRecord | null>(null)
  const [ui, setUi] = useState<PeekUi>(INITIAL_UI)

  const calibrated = calibratedZooms(calibration, zooms)
  const gateOpen = stage !== 'stage7' || calibrated.length === zooms.length

  useEffect(() => {
    setCalibration(loadScopeCalibration())
  }, [])

  const publish = useCallback(() => {
    const session = sessionRef.current
    if (session === null) return
    const progress = session.progress()
    const active = session.activeTrial
    const settled = session.phase === 'complete' || session.phase === 'limit'
    setUi({
      phase: session.phase,
      paused: session.isPaused,
      completedTrials: progress.completedTrials,
      totalTrials: progress.totalTrials,
      trialIndex: active === null ? null : active.spec.index + 1,
      remainingMs: session.sessionRemainingMs,
      condition: active?.spec.conditionLabel ?? '',
      block: session.lastBlockSummary(),
      summaries: settled ? session.conditionSummaries() : []
    })
  }, [])

  const saveRun = useCallback(async (): Promise<void> => {
    const session = sessionRef.current
    const meta = runMetaRef.current
    if (session === null || meta === null) return
    try {
      const progress = session.progress()
      await window.aimlab.saveStageRun({
        id: meta.id,
        stageId: config.stage.id,
        createdAt: meta.createdAt,
        updatedAt: new Date().toISOString(),
        completedTrials: progress.completedTrials,
        totalTrials: progress.totalTrials,
        complete: progress.complete,
        snapshot: session.snapshot()
      })
    } catch {
      // Best effort; a paused mid-trial snapshot is intentionally unsupported.
    }
  }, [config.stage.id])

  const afterTrial = useCallback(() => {
    const session = sessionRef.current
    viewportRef.current?.setCombatTrial(null)
    void saveRun()
    if (session === null) return
    if (session.phase === 'aiming') {
      pendingAtRef.current = performance.now() + config.stage.interTrialMs
      publish()
      return
    }
    pendingAtRef.current = null
    if (document.pointerLockElement !== null) document.exitPointerLock()
    publish()
  }, [config.stage.interTrialMs, publish, saveRun])

  const beginNextTrial = useCallback(
    (nowMs: number) => {
      const session = sessionRef.current
      const viewport = viewportRef.current
      if (session === null || viewport === null) return
      if (
        session.isPaused ||
        session.phase === 'block-result' ||
        session.phase === 'complete' ||
        session.phase === 'limit'
      ) {
        publish()
        return
      }
      let active = null
      try {
        active = session.beginTrial(nowMs)
      } catch {
        publish()
        return
      }
      if (active === null) {
        publish()
        return
      }
      const target: CombatTargetView = {
        id: 0,
        yawOffsetDeg: active.spec.targetYawOffsetDeg,
        pitchOffsetDeg: active.spec.targetPitchOffsetDeg,
        distanceM: active.spec.distanceM,
        scale: active.spec.targetScale,
        targetShape: targetShapeForStage(stage),
        appearDelayMs: active.spec.peekDelayMs
      }
      viewport.setCombatTrial({
        targets: [target],
        spawnYawDeg: active.spec.spawnYawDeg,
        spawnPitchDeg: active.spec.spawnPitchDeg,
        startTMs: active.startTMs,
        scopedZoom: active.spec.zoom,
        scopeInMs: active.spec.scopeInMs,
        initialStrafeMps:
          stage === 'stage6'
            ? (active.spec.direction === 'right' ? 1 : -1) * MOVEMENT_CONFIG.speeds.runWithRifleMs
            : 0
      })
      publish()
    },
    [publish]
  )

  const handleFrame = useCallback(
    (nowMs: number) => {
      const session = sessionRef.current
      const viewport = viewportRef.current
      if (session === null || viewport === null) return
      const previous = lastFrameRef.current
      lastFrameRef.current = nowMs
      if (previous > 0 && nowMs > previous) session.tick(nowMs - previous)
      if (session.trialDue(nowMs)) {
        const verdict = viewport.takeTrialSensor()
        session.sweep(nowMs, { peakIps: verdict.peakIps, sensorExceedsGuard: verdict.exceedsGuard })
        afterTrial()
        return
      }
      const pending = pendingAtRef.current
      if (pending !== null && nowMs >= pending) {
        pendingAtRef.current = null
        beginNextTrial(nowMs)
        return
      }
      if (nowMs - uiTickRef.current >= UI_REFRESH_MS) {
        uiTickRef.current = nowMs
        publish()
      }
    },
    [afterTrial, beginNextTrial, publish]
  )

  const attachViewport = useCallback((): ViewportHandle | null => {
    const existing = viewportRef.current
    if (existing !== null) return existing
    const container = containerRef.current
    if (container === null) return null
    const viewport = mountTrainingViewport(container)
    // The stage shell owns the HUD; the diagnostic stats are for free play.
    viewport.setHudVisible(false)
    viewport.setCombatTrialHooks({
      onSample: (tMs, yawDeg, pitchDeg) => {
        try {
          sessionRef.current?.sample(tMs, yawDeg, pitchDeg)
        } catch {
          // Out-of-order samples are dropped.
        }
      },
      onShot: (shot, result, meta) => {
        const session = sessionRef.current
        if (session === null) return
        const active = session.activeTrial
        if (active === null) return
        const inWindow = shot.t >= active.appearTMs && shot.t <= active.endTMs
        const sensor = inWindow ? viewport.takeTrialSensor() : null
        const record = session.shot(
          shot.t,
          {
            yawDeg: shot.yawDeg,
            pitchDeg: shot.pitchDeg,
            hit: result.hit,
            headshot: result.headshot,
            bodyshot: result.bodyshot
          },
          {
            stopped: meta.stopped,
            playerSpeedMps: meta.playerSpeedMps,
            scoped: meta.scoped,
            scopeReady: meta.scopeReady,
            scopeHeldMs: meta.scopeHeldMs
          },
          { peakIps: sensor?.peakIps ?? 0, sensorExceedsGuard: sensor?.exceedsGuard ?? false }
        )
        if (record !== null) afterTrial()
      },
      onTrigger: () => undefined,
      onTargetHit: () => undefined,
      onPlayerState: () => undefined,
      onFrame: handleFrame
    })
    viewportRef.current = viewport
    void viewport
      .enterRawLock()
      .then(() => setInputMode(viewport.getInputMode()))
      .catch(() => setInputMode(viewport.getInputMode()))
    return viewport
  }, [afterTrial, handleFrame])

  const releaseViewport = useCallback((): void => {
    viewportRef.current?.dispose()
    viewportRef.current = null
  }, [])

  const pauseRun = useCallback(() => {
    const session = sessionRef.current
    if (session === null || session.phase === 'complete' || session.phase === 'limit') return
    viewportRef.current?.setCombatTrial(null)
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
    if (session.phase === 'aiming' || session.phase === 'ready') {
      void viewportRef.current
        ?.enterRawLock()
        .then(() => setInputMode(viewportRef.current?.getInputMode() ?? 'unknown'))
      beginNextTrial(performance.now())
    }
    publish()
  }, [beginNextTrial, publish])

  const acknowledge = useCallback(() => {
    const session = sessionRef.current
    if (session === null) return
    try {
      session.acknowledgeBlock()
    } catch {
      return
    }
    void saveRun()
    if (session.phase === 'aiming') {
      void viewportRef.current
        ?.enterRawLock()
        .then(() => setInputMode(viewportRef.current?.getInputMode() ?? 'unknown'))
      beginNextTrial(performance.now())
    } else {
      publish()
    }
  }, [beginNextTrial, publish, saveRun])

  async function startRun(): Promise<void> {
    if (sessionRef.current !== null || !gateOpen) return
    const viewport = attachViewport()
    if (viewport === null) return
    const seed = Math.floor(Math.random() * 0xffff_fffe) + 1
    const session = new PeekSession({ seed, config })
    sessionRef.current = session
    runMetaRef.current = {
      id: `run-${Date.now().toString(36)}-${config.stage.id}`,
      createdAt: new Date().toISOString()
    }
    lastFrameRef.current = performance.now()
    setStarted(true)
    setNote(null)
    await saveRun()
    beginNextTrial(performance.now())
  }

  async function resumeRun(): Promise<void> {
    const entry = resume
    if (entry === null || sessionRef.current !== null || !gateOpen) return
    const viewport = attachViewport()
    if (viewport === null) return
    try {
      const record = await window.aimlab.loadStageRun(entry.id)
      if (record === null) {
        releaseViewport()
        setNote('The saved peek run is no longer available.')
        setResume(null)
        return
      }
      const session = PeekSession.fromSnapshot(record.snapshot as PeekSessionSnapshot, config)
      sessionRef.current = session
      runMetaRef.current = { id: record.id, createdAt: record.createdAt }
      lastFrameRef.current = performance.now()
      setStarted(true)
      setNote(null)
      if (session.phase === 'aiming' || session.phase === 'ready') {
        beginNextTrial(performance.now())
      } else {
        if (document.pointerLockElement !== null) document.exitPointerLock()
        publish()
      }
    } catch {
      releaseViewport()
      setNote('The saved run does not match the current configuration and was not resumed.')
    }
  }

  function tearDown(): void {
    const session = sessionRef.current
    if (session !== null) {
      try {
        session.pause()
      } catch {
        // complete/limit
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
      .then((runs) => setResume(runs.find((run) => !run.complete && run.stageId === config.stage.id) ?? null))
      .catch(() => undefined)
  }

  useEffect(() => {
    void window.aimlab
      .listStageRuns()
      .then((runs) => setResume(runs.find((run) => !run.complete && run.stageId === config.stage.id) ?? null))
      .catch(() => undefined)
    return () => {
      const session = sessionRef.current
      if (session !== null) {
        try {
          session.pause()
        } catch {
          // complete/limit
        }
        void saveRun()
      }
      viewportRef.current?.dispose()
      viewportRef.current = null
      sessionRef.current = null
    }
  }, [config.stage.id, saveRun])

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
  const title = stage === 'stage6' ? 'Stage 6 — peek flick' : 'Stage 7 — scoped flick'

  return (
    <div className="stage-flow">
      <div className="viewport-bar">
        <button
          type="button"
          onClick={() => {
            tearDown()
            onExit()
          }}
        >
          ← Home
        </button>
        <span className="status">
          {started
            ? `${title} — ${ui.condition} — trial ${ui.trialIndex ?? ui.completedTrials + 1} of ${ui.totalTrials}`
            : title}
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
        aria-label={`${title} progress`}
      >
        <div style={{ width: `${progressPct}%` }} />
      </div>
      <div className="stage-stage">
        <div className="stage-canvas">
          <div ref={containerRef} className="viewport-slot stage-viewport" />
          {started && (ui.phase === 'aiming' || ui.phase === 'block-result' || ui.paused) && (
            <div className="stage-hud" aria-hidden="true">
              <div className="stage-hud-top">
                <span className="stage-hud-mode">
                  {title}
                  {ui.condition === '' ? '' : ` · ${ui.condition}`}
                </span>
                <span className="stage-hud-count">
                  <span className="numeral">{ui.trialIndex ?? ui.completedTrials + 1}</span>
                  <span className="stage-hud-of">/ {ui.totalTrials}</span>
                </span>
              </div>
              <div className="stage-hud-bottom">
                <span className="stage-hud-hint">
                  {ui.paused
                    ? 'Paused — resume to continue'
                    : ui.phase === 'block-result'                        ? 'Block complete — review the result card'
                      : stage === 'stage7'
                        ? 'Hold right mouse to scope · wait for ready · fire · Esc pauses'
                        : 'Wait for the peek · stop, then shoot · Esc pauses'}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      {!started && (
        <section className="stage-panel stage-intro">
          <p className="stage-eyebrow">Peek session</p>
          <h2>{title}</h2>
          <p className="status">
            One bot peeks at head height after a {config.stage.peekDelayMinMs === config.stage.peekDelayMaxMs
              ? `${config.stage.peekDelayMinMs} ms`
              : `${config.stage.peekDelayMinMs}–${config.stage.peekDelayMaxMs} ms`}{' '}
            delay and stays for {config.stage.responseWindowMs / 1000} s. The first shot ends the trial.
            {stage === 'stage6'
              ? ' Hold A or D to strafe and counter-strafe with the opposite key; fire only when the simulated lateral speed reaches zero.'
              : ' Hold the right mouse button to scope, wait for scope-ready, then fire one headshot. Quick-scope trials are the same mechanic measured by scope dwell.'}
          </p>
          <p className="status">
            {stage === 'stage6'
              ? `${config.stage.conditions.map((condition) => condition.label).join(' · ')} — one block per weapon, ${config.stage.trialsPerCondition} scored trials each.`
              : 'Operator at 2.5x and 5x — one block per zoom, ten scored trials each. Headshot-only scoring; no scope model is assumed.'}
          </p>
          {stage === 'stage7' && !gateOpen && (
            <CalibrationGate
              record={calibration}
              zooms={zooms}
              onSaved={(record) => {
                setCalibration(record)
                setNote(null)
              }}
            />
          )}
          {stage === 'stage7' && gateOpen && (
            <p className="status">
              Scope Calibration ready: {calibration?.entries.map((entry) => zoomLabel(entry)).join(' · ')}
            </p>
          )}
          <div className="home-actions">
            <button type="button" onClick={() => void startRun()} disabled={!gateOpen}>
              {gateOpen ? 'Start session' : 'Calibrate both zooms first'}
            </button>
            {resume !== null && gateOpen && (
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
          <p className="status">The running trial was discarded, not half-recorded. The same target returns on resume.</p>
          <button type="button" onClick={resumeSession}>
            Resume
          </button>
        </section>
      )}

      {started && !ui.paused && ui.phase === 'block-result' && ui.block !== null && (
        <section className="stage-panel">
          <h2>{ui.block.blockIndex === 0 ? 'Warm-up result (unscored)' : `${ui.block.conditionLabel} block`}</h2>
          <p className="status">
            {ui.block.hits}/{ui.block.valid} hits · {pct(ui.block.hitRatePct)} · headshot {pct(ui.block.headshotRatePct)} ·
            reaction {ms(ui.block.meanReactionMs)} · click {ms(ui.block.meanTimeToClickMs)}
          </p>
          <p className="status">
            stopped at shot {pct(ui.block.stoppedShotPct)} · scoped-ready {pct(ui.block.scopedReadyPct)} · timeouts{' '}
            {ui.block.timeouts} · mean error {ui.block.meanAbsBallisticErrorRadii?.toFixed(2) ?? 'n/a'} radii
          </p>
          <p className="status">
            {ui.block.sensorWarnings === 0
              ? 'No sensor-saturation warnings in this block.'
              : `${ui.block.sensorWarnings} trial(s) crossed the sensor guard and are flagged, not hidden.`}
          </p>
          <button type="button" onClick={acknowledge}>
            Continue (Enter)
          </button>
        </section>
      )}

      {started && (ui.phase === 'complete' || ui.phase === 'limit') && (
        <section className="stage-panel">
          <h2>{ui.phase === 'limit' ? 'Session cap reached' : 'Session complete'}</h2>
          {ui.summaries.map((summary) => (
            <p key={summary.conditionKey} className="status">
              {summary.conditionLabel}: {summary.hits}/{summary.valid} hits ({pct(summary.hitRatePct)}), headshot{' '}
              {pct(summary.headshotRatePct)}, reaction {ms(summary.meanReactionMs)}, click{' '}
              {ms(summary.meanTimeToClickMs)}, stopped {pct(summary.stoppedShotPct)}, timeouts {summary.timeouts}
            </p>
          ))}
          <p className="status">
            Peek data is diagnostic; it does not change the sensitivity candidate
            {stage === 'stage7' ? ', and the calibration record is not a recommendation' : ''}.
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
