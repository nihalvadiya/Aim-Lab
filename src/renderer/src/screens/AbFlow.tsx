/**
 * Stage 9 blind A/B validation session screen (PART B 6 Stage 9, B8.5/B8.6,
 * C E10) plus the B8.7 `Recommendation` reveal.
 *
 * Mirrors `StageFlow.tsx`'s session-screen shape (warm-up-free here: Stage 9
 * has no warm-up block), but the player only ever sees the blind label
 * (`Condition A` / `Condition B`) from `AbRunner` — never `candidate` /
 * `baseline`. The candidate sensitivity is taken from the most recent
 * COMPLETE Stage 1 run with a significant pooled gain (B8.2's first update);
 * the baseline is the player's current in-game sensitivity from Stage 0. Both
 * run at the same locked DPI (B3.5). The viewport's applied sensitivity is
 * switched between the two values at every block boundary (`setSens`), which
 * is the one thing that actually distinguishes the two blind conditions.
 *
 * The full visual design pass (verdict reveal motion, flick scatter plot)
 * belongs to the UI milestone (M11); this screen uses the existing tokens.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AB_CONFIG } from '../../../../core/ab'
import { buildRecommendation, type RecommendationResult } from '../../../../core/recommendation'
import { cmPer360 } from '../../../../core/sensitivity'
import type { Stage0Completion } from '../../../../core/stage0'
import { updateBaseSensitivity, type SolverUpdate } from '../../../../core/solver'
import { STAGES_CONFIG } from '../../../../core/stages'
import { targetShapeForStage } from '../../../../core/targets'
import type { ShotEvent } from '../../../../src/rt/hit'
import type { SolverRunRecord, StageRunIndexEntry, StageRunRecord } from '../../../../src/shared/runRecords'
import {
  AbRunner,
  type AbActiveTrial,
  type AbBlockCard,
  type AbResult,
  type AbRunSnapshot,
  type AbSessionPhase,
  type AbTrialRecord
} from '../../../../src/sim/abRunner'
import { StageRunner, type StageRunSnapshot } from '../../../../src/sim/stageRunner'
import type { ShotResult } from '../../../../src/sim/target'
import { loadScopeCalibration } from '../scopeCalibration'
import { mountTrainingViewport, type StageTrialView, type ViewportHandle } from '../viewport'

const INTER_TRIAL_MS = 600
const UI_REFRESH_MS = 500

interface Candidate {
  readonly dpi: number
  readonly update: SolverUpdate
  readonly candidateSens: number
  readonly baselineSens: number
  readonly sourceStageRunId: string
}

/**
 * What gets persisted for a Stage 9 run: the runner's own state PLUS the
 * exact candidate/baseline sens it was started with. Without this, a run
 * paused and resumed after the player finishes another Stage 1 session (or
 * edits their current sens in Settings) would silently switch to different
 * sens values mid-measurement — the two blind conditions must stay fixed for
 * the life of one run, independent of whatever the "next run" candidate
 * becomes in the meantime.
 */
interface AbPersistedRun {
  readonly version: 1
  readonly runner: AbRunSnapshot
  readonly candidate: Candidate
}

function pct(fraction: number): string {
  return `${Math.round(fraction * 100)}%`
}

/** The same B8.2 first-update candidate StageFlow.tsx computes, from a saved Stage 1 run. */
function candidateFromStage1(record: StageRunRecord, completion: Stage0Completion): Candidate | null {
  try {
    const runner = StageRunner.fromSnapshot(record.snapshot as StageRunSnapshot)
    if (runner.stageId !== 'stage1' || !runner.isComplete) return null
    const dpi = completion.effectiveCpi
    const sens = completion.profile.currentValorantSens
    if (!Number.isFinite(dpi) || dpi <= 0 || !Number.isFinite(sens) || sens <= 0) return null
    const update = updateBaseSensitivity({
      currentCm360: cmPer360(dpi, sens),
      dpi,
      gains: runner.conditionSummary().gains,
      config: STAGES_CONFIG.solver,
      updatesSoFar: 0
    })
    if (update.status !== 'ok' || update.rounded === null) return null
    return { dpi, update, candidateSens: update.rounded.sens, baselineSens: sens, sourceStageRunId: record.id }
  } catch {
    return null
  }
}

interface AbUi {
  readonly phase: AbSessionPhase
  readonly completedTrials: number
  readonly totalTrials: number
  readonly label: 'A' | 'B' | null
  readonly block: AbBlockCard | null
  readonly result: AbResult | null
}

const INITIAL_UI: AbUi = { phase: 'ready', completedTrials: 0, totalTrials: 0, label: null, block: null, result: null }

function BlindBlockCard({ card, onContinue }: { card: AbBlockCard; onContinue: () => void }): React.ReactElement {
  const misses = card.valid - card.hits
  return (
    <section className="stage-panel">
      <h2>Block result — Condition {card.label}</h2>
      <p className="status">
        {card.hits} hit / {misses} miss · {card.valid} valid of {card.trials} trials · headshots{' '}
        {pct(card.headshotRate)} · mean |error| {card.meanAbsBallisticErrorRadii.toFixed(2)} head radii
      </p>
      <p className="status">Numbers only — which condition is which stays hidden until every block is done (B6).</p>
      <button type="button" onClick={onContinue}>
        Continue (Enter)
      </button>
    </section>
  )
}

function ResultView({ result, recommendation }: { result: AbResult; recommendation: RecommendationResult }): React.ReactElement {
  const g = result.gate
  return (
    <div className="stage-summary">
      <h2>Stage 9 — blind A/B result (unblinded)</h2>
      <p className="status">
        candidate mean composite {g.candidateMean?.toFixed(3) ?? '—'} (n={g.candidateN} blocks) vs baseline mean{' '}
        {g.baselineMean?.toFixed(3) ?? '—'} (n={g.baselineN} blocks) · 95% CI of the difference [
        {g.ci95?.[0].toFixed(3) ?? '—'}, {g.ci95?.[1].toFixed(3) ?? '—'}]
      </p>
      <p className="status">verdict: {g.reason} {g.supported ? '— the candidate is confirmed' : '— not yet confirmed'}</p>
      {recommendation.recommendation !== null ? (
        <div className="stage-panel">
          <h3>Recommendation</h3>
          <p className="status">
            {recommendation.recommendation.dpi} DPI · sensitivity {recommendation.recommendation.sens} · eDPI{' '}
            {recommendation.recommendation.edpi.toFixed(0)} · {recommendation.recommendation.exactCm360.toFixed(3)} cm/360
            (rounding {recommendation.recommendation.roundingDeltaCm.toFixed(3)} cm) · confidence{' '}
            {recommendation.recommendation.confidence}
          </p>
          {recommendation.recommendation.limitations.map((l, i) => (
            <p className="status" key={i}>
              limitation: {l}
            </p>
          ))}
        </div>
      ) : (
        <div className="stage-panel">
          {recommendation.nextSteps.map((s, i) => (
            <p className="status" key={i}>
              next: {s}
            </p>
          ))}
        </div>
      )}
    </div>
  )
}

export default function AbFlow({ onExit }: { onExit: () => void }): React.ReactElement {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const viewportRef = useRef<ViewportHandle | null>(null)
  const runnerRef = useRef<AbRunner | null>(null)
  /** The candidate this run was started/resumed with — fixed for the run's life, independent of the live `candidate` state. */
  const runCandidateRef = useRef<Candidate | null>(null)
  const runMetaRef = useRef<{ id: string; createdAt: string } | null>(null)
  const pendingAtRef = useRef<number | null>(null)
  const lastFrameRef = useRef(0)
  const uiTickRef = useRef(0)

  const [started, setStarted] = useState(false)
  const [inputMode, setInputMode] = useState('unknown')
  const [stage0, setStage0] = useState<Stage0Completion | null>(null)
  const [stage1Runs, setStage1Runs] = useState<StageRunIndexEntry[]>([])
  const [candidate, setCandidate] = useState<Candidate | null>(null)
  const [resume, setResume] = useState<StageRunIndexEntry | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [ui, setUi] = useState<AbUi>(INITIAL_UI)

  const applySensForCurrentTrial = useCallback(() => {
    const runner = runnerRef.current
    const viewport = viewportRef.current
    const cand = runCandidateRef.current
    if (runner === null || viewport === null || cand === null) return
    const trial = runner.currentTrial
    if (trial === null) return
    viewport.setSens(trial.role === 'candidate' ? cand.candidateSens : cand.baselineSens)
  }, [])

  const publish = useCallback(() => {
    const runner = runnerRef.current
    if (runner === null) return
    const settled = runner.phase === 'complete' || runner.phase === 'limit'
    setUi({
      phase: runner.phase,
      completedTrials: runner.completedTrials,
      totalTrials: runner.totalTrials,
      label: runner.isComplete && !settled ? null : runner.currentLabel,
      block: runner.lastBlockCard(),
      result: settled ? runner.result() : null
    })
  }, [])

  const saveRun = useCallback(async (): Promise<void> => {
    const runner = runnerRef.current
    const meta = runMetaRef.current
    const cand = runCandidateRef.current
    if (runner === null || meta === null || cand === null) return
    try {
      const snapshot: AbPersistedRun = { version: 1, runner: runner.snapshot(), candidate: cand }
      await window.aimlab.saveStageRun({
        id: meta.id,
        stageId: 'stage9',
        createdAt: meta.createdAt,
        updatedAt: new Date().toISOString(),
        completedTrials: runner.completedTrials,
        totalTrials: runner.totalTrials,
        complete: runner.isComplete,
        snapshot
      })
    } catch {
      // Best effort: the in-memory run is authoritative.
    }
  }, [])

  const recommendationFor = useCallback(
    (gate: AbResult['gate']): RecommendationResult | null => {
      const cand = runCandidateRef.current
      if (cand === null || stage0 === null) return null
      const calibration = loadScopeCalibration()
      return buildRecommendation({
        dpi: cand.dpi,
        baseUpdate: cand.update,
        abGate: gate,
        currentAdsMult: stage0.profile.currentAdsMult,
        currentScopedMult: stage0.profile.currentScopedMult,
        inputModeAdjusted: inputMode !== 'raw',
        scopeModel: calibration?.entries[0]?.model ?? null
      })
    },
    [inputMode, stage0]
  )

  const saveRecommendation = useCallback(
    async (result: AbResult): Promise<void> => {
      const rec = recommendationFor(result.gate)
      if (rec === null) return
      try {
        const record: SolverRunRecord = {
          id: `ab-${Date.now().toString(36)}`,
          stageId: 'stage9',
          pool: 'base',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          accepted: result.gate.supported,
          payload: rec
        }
        await window.aimlab.saveSolverRun(record)
      } catch {
        // Best effort.
      }
    },
    [recommendationFor]
  )

  const recommendation = useMemo<RecommendationResult | null>(() => {
    if (ui.result === null) return null
    return recommendationFor(ui.result.gate)
  }, [ui.result, recommendationFor])

  const beginNextTrial = useCallback(
    (nowMs: number) => {
      const runner = runnerRef.current
      const viewport = viewportRef.current
      if (runner === null || viewport === null) return
      if (runner.phase === 'block-result' || runner.phase === 'complete' || runner.phase === 'limit') {
        publish()
        return
      }
      applySensForCurrentTrial()
      let active: AbActiveTrial | null = null
      try {
        active = runner.beginTrial(nowMs)
      } catch {
        publish()
        return
      }
      if (active === null) {
        publish()
        return
      }
      const trial: StageTrialView = {
        targetYawDeg: active.spawnYawDeg + active.targetYawOffsetDeg,
        targetPitchDeg: active.spawnPitchDeg + active.targetPitchOffsetDeg,
        spawnYawDeg: active.spawnYawDeg,
        spawnPitchDeg: active.spawnPitchDeg,
        distanceM: active.spec.distanceM,
        targetScale: active.spec.targetScale,
        targetShape: targetShapeForStage('stage9')
      }
      viewport.setStageTrial(trial)
      publish()
    },
    [applySensForCurrentTrial, publish]
  )

  const afterTrial = useCallback(
    (_record: AbTrialRecord) => {
      const runner = runnerRef.current
      viewportRef.current?.setStageTrial(null)
      void saveRun()
      if (runner === null) return
      if (runner.phase === 'aiming') {
        pendingAtRef.current = performance.now() + INTER_TRIAL_MS
        publish()
        return
      }
      pendingAtRef.current = null
      if (document.pointerLockElement !== null) document.exitPointerLock()
      if (runner.phase === 'complete') void saveRecommendation(runner.result())
      publish()
    },
    [publish, saveRecommendation, saveRun]
  )

  const handleShot = useCallback(
    (shot: ShotEvent, result: ShotResult) => {
      const runner = runnerRef.current
      const viewport = viewportRef.current
      if (runner === null || viewport === null) return
      if (runner.phase !== 'aiming' || runner.activeTrial === null) return
      const verdict = viewport.takeTrialSensor()
      try {
        const record = runner.click(
          shot.t,
          shot.yawDeg,
          shot.pitchDeg,
          { hit: result.hit, headshot: result.headshot, bodyshot: result.bodyshot },
          { peakIps: verdict.peakIps, sensorExceedsGuard: verdict.exceedsGuard }
        )
        afterTrial(record)
      } catch {
        // A click at a phase boundary is dropped, never a partial measurement.
      }
    },
    [afterTrial]
  )

  const handleFrame = useCallback(
    (nowMs: number) => {
      const runner = runnerRef.current
      if (runner === null) return
      const previous = lastFrameRef.current
      lastFrameRef.current = nowMs
      if (previous > 0 && nowMs > previous) runner.tick(nowMs - previous)
      const timedOut = runner.sweep(nowMs)
      if (timedOut !== null) {
        viewportRef.current?.takeTrialSensor()
        afterTrial(timedOut)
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
    // The A/B screen has its own trial HUD; raw stats must not give the block away.
    viewport.setHudVisible(false)
    viewport.setStageTrialHooks({
      onSample: (tMs, yawDeg, pitchDeg) => {
        try {
          runnerRef.current?.sample(tMs, yawDeg, pitchDeg)
        } catch {
          // dropped
        }
      },
      onShot: handleShot,
      onFrame: handleFrame
    })
    viewportRef.current = viewport
    void viewport
      .enterRawLock()
      .then(() => setInputMode(viewport.getInputMode()))
      .catch(() => setInputMode(viewport.getInputMode()))
    return viewport
  }, [handleFrame, handleShot])

  useEffect(() => {
    void window.aimlab
      .loadStage0()
      .then((r) => {
        const payload = r.payload as Stage0Completion | null
        if (payload !== null && typeof payload === 'object' && 'effectiveCpi' in payload) setStage0(payload)
      })
      .catch(() => undefined)
    void window.aimlab
      .listStageRuns()
      .then((runs) => {
        setStage1Runs(runs.filter((r) => r.stageId === 'stage1' && r.complete))
        setResume(runs.find((r) => r.stageId === 'stage9' && !r.complete) ?? null)
      })
      .catch(() => undefined)
    return () => {
      const runner = runnerRef.current
      if (runner !== null) {
        try {
          runner.pause()
        } catch {
          // already complete
        }
        void saveRun()
      }
      viewportRef.current?.dispose()
      viewportRef.current = null
      runnerRef.current = null
    }
  }, [saveRun])

  useEffect(() => {
    // Only the MOST RECENT Stage 1 run (listStageRuns is newest-first)
    // counts: an older run's gain is a measurement of the player's aim as it
    // was then, and may already be stale (the player may have re-run Stage 1
    // precisely because they changed something). Falling back through
    // history to find an older run that happens to show a significant gain
    // would resurface a candidate the player's own more recent data has
    // already superseded.
    const latest = stage1Runs[0]
    if (stage0 === null || latest === undefined) {
      setCandidate(null)
      return
    }
    void window.aimlab.loadStageRun(latest.id).then((record) => {
      setCandidate(record === null ? null : candidateFromStage1(record, stage0))
    })
  }, [stage0, stage1Runs])

  async function startRun(): Promise<void> {
    if (runnerRef.current !== null || candidate === null) return
    const viewport = attachViewport()
    if (viewport === null) return
    const seed = Math.floor(Math.random() * 0xffff_fffe) + 1
    const runner = new AbRunner(seed)
    runnerRef.current = runner
    runCandidateRef.current = candidate
    runMetaRef.current = { id: `run-${Date.now().toString(36)}-stage9`, createdAt: new Date().toISOString() }
    lastFrameRef.current = performance.now()
    setStarted(true)
    setNote(null)
    await saveRun()
    beginNextTrial(performance.now())
  }

  async function resumeRun(): Promise<void> {
    const entry = resume
    if (entry === null || runnerRef.current !== null) return
    const viewport = attachViewport()
    if (viewport === null) return
    try {
      const record = await window.aimlab.loadStageRun(entry.id)
      if (record === null) {
        setNote('The saved run is no longer available.')
        setResume(null)
        return
      }
      const persisted = record.snapshot as AbPersistedRun
      const runner = AbRunner.fromSnapshot(persisted.runner)
      runnerRef.current = runner
      runCandidateRef.current = persisted.candidate
      runMetaRef.current = { id: record.id, createdAt: record.createdAt }
      lastFrameRef.current = performance.now()
      setStarted(true)
      setNote(null)
      if (runner.phase === 'aiming' || runner.phase === 'ready') {
        beginNextTrial(performance.now())
      } else {
        if (document.pointerLockElement !== null) document.exitPointerLock()
        publish()
      }
    } catch {
      setNote('The saved run does not match the current AB configuration and was not resumed.')
    }
  }

  function pauseRun(): void {
    const runner = runnerRef.current
    if (runner === null || runner.phase === 'complete' || runner.phase === 'limit') return
    viewportRef.current?.setStageTrial(null)
    pendingAtRef.current = null
    runner.pause()
    if (document.pointerLockElement !== null) document.exitPointerLock()
    void saveRun()
    publish()
  }

  function resumeAfterPause(): void {
    const runner = runnerRef.current
    if (runner === null) return
    runner.resume()
    lastFrameRef.current = performance.now()
    if (runner.phase === 'aiming') {
      void viewportRef.current?.enterRawLock().then(() => setInputMode(viewportRef.current?.getInputMode() ?? 'unknown'))
      beginNextTrial(performance.now())
    }
    publish()
  }

  function acknowledge(): void {
    const runner = runnerRef.current
    if (runner === null) return
    try {
      runner.acknowledgeBlock()
    } catch {
      return
    }
    void saveRun()
    void viewportRef.current?.enterRawLock().then(() => setInputMode(viewportRef.current?.getInputMode() ?? 'unknown'))
    beginNextTrial(performance.now())
  }

  useEffect(() => {
    if (!started) return undefined
    function onKey(e: KeyboardEvent): void {
      const runner = runnerRef.current
      if (runner === null) return
      if (e.key === 'Escape') {
        if (runner.phase === 'paused') resumeAfterPause()
        else pauseRun()
      } else if ((e.key === 'Enter' || e.key === ' ') && runner.phase === 'block-result') {
        acknowledge()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [started])

  if (!started) {
    return (
      <div className="stage-flow">
        <div className="viewport-bar">
          <button type="button" onClick={onExit}>
            ← Home
          </button>
          <span className="status">Stage 9 — blind A/B validation</span>
        </div>
        <section className="stage-panel stage-page">
          <p className="stage-eyebrow">Validation</p>
          <h1>Blind A/B sensitivity</h1>
          <p className="status">
            {AB_CONFIG.blocksPerCondition} blocks of each condition, counterbalanced and blind (B6): you will never see
            which block is the candidate sensitivity and which is your current one.
          </p>
          {note !== null && <p className="status">{note}</p>}
          {candidate === null ? (
            <p className="status">
              No candidate yet: finish Stage 1 with a statistically significant pooled gain (a "candidate ... cm/360"
              solver result) before Stage 9 can run.
            </p>
          ) : (
            <p className="status">
              candidate {candidate.update.candidateCm360?.toFixed(2) ?? '—'} cm/360 (sens {candidate.candidateSens}) vs
              your current sens {candidate.baselineSens}, both at {candidate.dpi} DPI.
            </p>
          )}
          <div className="home-actions">
            {resume !== null && (
              <button type="button" onClick={() => void resumeRun()}>
                Resume Stage 9 ({resume.completedTrials}/{resume.totalTrials} trials)
              </button>
            )}
            <button type="button" className="primary" onClick={() => void startRun()} disabled={candidate === null}>
              Start Stage 9
            </button>
          </div>
          <div ref={containerRef} className="viewport-slot" style={{ height: 280, marginTop: 20 }} />
        </section>
      </div>
    )
  }

  return (
    <div className="stage-flow">
      <div className="viewport-bar">
        <span className="status">
          Stage 9 · trial {ui.completedTrials}/{ui.totalTrials} · inputMode {inputMode}
        </span>
        {ui.phase !== 'complete' && ui.phase !== 'limit' && (
          <button type="button" onClick={ui.phase === 'paused' ? resumeAfterPause : pauseRun}>
            {ui.phase === 'paused' ? 'Resume (Esc)' : 'Pause (Esc)'}
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            const runner = runnerRef.current
            if (runner !== null) {
              try {
                runner.pause()
              } catch {
                // complete/limit
              }
              void saveRun()
            }
            viewportRef.current?.dispose()
            viewportRef.current = null
            onExit()
          }}
        >
          ← Home
        </button>
      </div>
      <div ref={containerRef} className="viewport-slot" />
      {ui.phase === 'block-result' && ui.block !== null && <BlindBlockCard card={ui.block} onContinue={acknowledge} />}
      {(ui.phase === 'complete' || ui.phase === 'limit') && ui.result !== null && recommendation !== null && (
        <ResultView result={ui.result} recommendation={recommendation} />
      )}
      {ui.phase === 'ready' && ui.label !== null && <p className="status">Condition {ui.label} — click to begin.</p>}
    </div>
  )
}
