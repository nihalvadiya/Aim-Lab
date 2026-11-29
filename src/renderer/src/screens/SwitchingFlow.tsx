/**
 * Stage 5 target-switching screen (PART B 6 Stage 5, B7).
 *
 * Functional session surface only: three bots at spread angles, the active
 * bot highlighted, hit-to-advance, block cards and a transfer/re-acquisition
 * summary. The full visual design and replay scrubber belong to M11.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { StageRunIndexEntry } from '../../../../src/shared/runRecords'
import { targetShapeForStage } from '../../../../core/targets'
import {
  SWITCHING_CONFIG,
  SwitchingSession,
  type SwitchingBlockSummary,
  type SwitchingPhase,
  type SwitchingSessionSnapshot
} from '../../../../src/sim/switchingRunner'
import { mountTrainingViewport, type CombatTargetView, type ViewportHandle } from '../viewport'

const UI_REFRESH_MS = 250

interface SwitchingUi {
  readonly phase: SwitchingPhase
  readonly paused: boolean
  readonly completedTrials: number
  readonly totalTrials: number
  readonly trialIndex: number | null
  readonly remainingMs: number
  readonly block: SwitchingBlockSummary | null
  readonly summary: SwitchingBlockSummary | null
}

const INITIAL_UI: SwitchingUi = {
  phase: 'ready',
  paused: false,
  completedTrials: 0,
  totalTrials: 0,
  trialIndex: null,
  remainingMs: 0,
  block: null,
  summary: null
}

function pct(value: number): string {
  return `${value.toFixed(1)}%`
}

function ms(value: number | null): string {
  return value === null ? 'n/a' : `${value.toFixed(0)} ms`
}

function isResumable(run: StageRunIndexEntry): boolean {
  return !run.complete && run.stageId === 'stage5'
}

function BlockCard({ block, onContinue }: { block: SwitchingBlockSummary; onContinue: () => void }): React.ReactElement {
  return (
    <section className="stage-panel">
      <h2>{block.blockIndex === 0 ? 'Warm-up result (unscored)' : 'Block result'}</h2>
      <p className="status">
        {block.trials} trials · hit {block.hits}/{block.targets} ({pct(block.hitRatePct)}) · headshot{' '}
        {pct(block.headshotRatePct)}
      </p>
      <p className="status">
        transfer {ms(block.meanTransferMs)} · re-acquisition {ms(block.meanReacquisitionMs)} · completion{' '}
        {ms(block.meanCompletionMs)} · first acquisition {ms(block.meanInitialAcquisitionMs)}
      </p>
      <p className="status">
        {block.sensorWarnings === 0
          ? 'no sensor-saturation warnings in this block'
          : `${block.sensorWarnings} trial(s) crossed the sensor guard; they are flagged, not hidden`}
      </p>
      <button type="button" onClick={onContinue}>
        Continue (Enter)
      </button>
    </section>
  )
}

export default function SwitchingFlow({ onExit }: { onExit: () => void }): React.ReactElement {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const viewportRef = useRef<ViewportHandle | null>(null)
  const sessionRef = useRef<SwitchingSession | null>(null)
  const runMetaRef = useRef<{ id: string; createdAt: string } | null>(null)
  const pendingAtRef = useRef<number | null>(null)
  const lastFrameRef = useRef(0)
  const uiTickRef = useRef(0)

  const [started, setStarted] = useState(false)
  const [inputMode, setInputMode] = useState('unknown')
  const [resume, setResume] = useState<StageRunIndexEntry | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [ui, setUi] = useState<SwitchingUi>(INITIAL_UI)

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
      block: session.lastBlockSummary(),
      summary: settled ? { blockIndex: -1, ...session.overallSummary() } : null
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
        stageId: 'stage5',
        createdAt: meta.createdAt,
        updatedAt: new Date().toISOString(),
        completedTrials: progress.completedTrials,
        totalTrials: progress.totalTrials,
        complete: progress.complete,
        snapshot
      })
    } catch {
      // Best effort; the in-memory session remains authoritative.
    }
  }, [])

  const afterTrial = useCallback(() => {
    const session = sessionRef.current
    viewportRef.current?.setCombatTrial(null)
    void saveRun()
    if (session === null) return
    if (session.phase === 'aiming') {
      pendingAtRef.current = performance.now() + SWITCHING_CONFIG.stage.interTrialMs
      publish()
      return
    }
    pendingAtRef.current = null
    if (document.pointerLockElement !== null) document.exitPointerLock()
    publish()
  }, [publish, saveRun])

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
      const targets: CombatTargetView[] = active.spec.targets.map((target) => ({
        id: target.id,
        yawOffsetDeg: target.yawOffsetDeg,
        pitchOffsetDeg: target.pitchOffsetDeg,
        distanceM: target.distanceM,
        scale: target.scale,
        targetShape: targetShapeForStage('stage5')
      }))
      viewport.setCombatTrial({
        targets,
        spawnYawDeg: active.spec.spawnYawDeg,
        spawnPitchDeg: active.spec.spawnPitchDeg,
        startTMs: active.startTMs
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
        const finalTarget =
          result.hit && active.activeIndex === active.spec.targets.length - 1
        const sensor = finalTarget ? viewport.takeTrialSensor() : null
        const record = session.shot(
          shot.t,
          meta.activeTarget ?? active.activeIndex,
          { hit: result.hit, headshot: result.headshot, bodyshot: result.bodyshot },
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
    if (sessionRef.current !== null) return
    const viewport = attachViewport()
    if (viewport === null) return
    const seed = Math.floor(Math.random() * 0xffff_fffe) + 1
    const session = new SwitchingSession({ seed })
    sessionRef.current = session
    runMetaRef.current = { id: `run-${Date.now().toString(36)}-stage5`, createdAt: new Date().toISOString() }
    lastFrameRef.current = performance.now()
    setStarted(true)
    setNote(null)
    await saveRun()
    beginNextTrial(performance.now())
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
        setNote('The saved switching run is no longer available.')
        setResume(null)
        return
      }
      const session = SwitchingSession.fromSnapshot(record.snapshot as SwitchingSessionSnapshot)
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
      setNote('The saved run does not match the current Stage 5 configuration and was not resumed.')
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
      .then((runs) => setResume(runs.find(isResumable) ?? null))
      .catch(() => undefined)
  }

  useEffect(() => {
    void window.aimlab
      .listStageRuns()
      .then((runs) => setResume(runs.find(isResumable) ?? null))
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
            ? `Stage 5 — target switching — trial ${ui.trialIndex ?? ui.completedTrials + 1} of ${ui.totalTrials}`
            : 'Stage 5 — target switching'}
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
        aria-label="Stage 5 progress"
      >
        <div style={{ width: `${progressPct}%` }} />
      </div>
      <div className="stage-stage">
        <div className="stage-canvas">
          <div ref={containerRef} className="viewport-slot stage-viewport" />
          {started && (ui.phase === 'aiming' || ui.phase === 'block-result' || ui.paused) && (
            <div className="stage-hud" aria-hidden="true">
              <div className="stage-hud-top">
                <span className="stage-hud-mode">Stage 5 — target switching</span>
                <span className="stage-hud-count">
                  <span className="numeral">{ui.trialIndex ?? ui.completedTrials + 1}</span>
                  <span className="stage-hud-of">/ {ui.totalTrials}</span>
                </span>
              </div>
              <div className="stage-hud-bottom">
                <span className="stage-hud-hint">
                  {ui.paused
                    ? 'Paused — resume to continue'
                    : ui.phase === 'block-result'
                      ? 'Block complete — review the result card'
                      : 'Flick–settle–click the lit bot · Esc pauses'}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      {!started && (
        <section className="stage-panel stage-intro">
          <p className="stage-eyebrow">Switching session</p>
          <h2>Target switching</h2>
          <p className="status">
            Three bots at spread angles, one highlighted. Flick–settle–click the active bot; the next one activates
            immediately, so every kill is a re-flick. {SWITCHING_CONFIG.stage.scoredTrials} scored trials plus one
            unscored warm-up. A trial ends when all three are hit or {SWITCHING_CONFIG.stage.trialLimitMs / 1000} s
            expire.
          </p>
          <p className="status">
            Transfer cost is the time from one hit to the next; re-acquisition is the time from activation to the first
            aim sample inside 2× the head radius. Numbers appear between blocks only.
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
          <p className="status">The running trial was discarded, not half-recorded. The same target set returns on resume.</p>
          <button type="button" onClick={resumeSession}>
            Resume
          </button>
        </section>
      )}

      {started && !ui.paused && ui.phase === 'block-result' && ui.block !== null && (
        <BlockCard block={ui.block} onContinue={acknowledge} />
      )}

      {started && (ui.phase === 'complete' || ui.phase === 'limit') && ui.summary !== null && (
        <section className="stage-panel">
          <h2>{ui.phase === 'limit' ? 'Session cap reached' : 'Session complete'}</h2>
          <p className="status">
            {ui.summary.hits}/{ui.summary.targets} targets hit · {pct(ui.summary.hitRatePct)} hits ·{' '}
            {pct(ui.summary.headshotRatePct)} headshots · transfer {ms(ui.summary.meanTransferMs)} · re-acquisition{' '}
            {ms(ui.summary.meanReacquisitionMs)} · completion {ms(ui.summary.meanCompletionMs)}
          </p>
          <p className="status">
            Sensor warnings: {ui.summary.sensorWarnings}. Switching is diagnostic; it does not change the sensitivity
            candidate.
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
