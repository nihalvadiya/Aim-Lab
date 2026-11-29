/**
 * Stages 1-2 session screen (PART B 6/7/8 + C E7/E11/E16).
 *
 * This screen is the thin UI over `StageSession`: the controller owns every
 * trial's timing, capture and statistics, the viewport only renders the target
 * and feeds raw samples/clicks, and this file only sequences them:
 *
 * - one unscored 12-trial warm-up, then 240 scored trials of Stage 1 or 2 in
 *   four ~90-second blocks;
 * - numbers appear only on the block card, never during a trial (B6);
 * - a pause (Esc) discards the running trial instead of recording it, and the
 *   same target replays on resume;
 * - the session snapshot is autosaved after every trial/block and can be
 *   resumed from the home screen (B2 persistence; E7 resumable assessment);
 * - the solver panel appears only when the session ends, so the LLM-era
 *   `Recommendation` object (M9) has a single place to slot in later.
 *
 * The full design pass (flick scatter plot, motion, verdict reveal) belongs to
 * the UI milestone (M11); this screen deliberately uses the existing tokens
 * and layout classes.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { BiasSummary, DirectionalBias, ExclusionCounts } from '../../../../core/bias'
import { cmPer360 } from '../../../../core/sensitivity'
import type { Stage0Completion } from '../../../../core/stage0'
import { STAGES_CONFIG } from '../../../../core/stages'
import { updateBaseSensitivity, type SolverUpdate } from '../../../../core/solver'
import { targetShapeForStage } from '../../../../core/targets'
import type { ShotEvent } from '../../../../src/rt/hit'
import type { StageRunIndexEntry } from '../../../../src/shared/runRecords'
import {
  StageSession,
  type ActiveTrial,
  type SessionPhase,
  type StageSessionSnapshot,
  type TrialSensorVerdict
} from '../../../../src/sim/stageSession'
import type { BlockSummary, ConditionSummary, RunStageId, StageTrialRecord } from '../../../../src/sim/stageRunner'
import type { ShotResult } from '../../../../src/sim/target'
import { mountTrainingViewport, type StageTrialView, type ViewportHandle } from '../viewport'
import { IntervalChart, ScatterChart, biasRow } from '../charts'
import type { PlotPoint } from '../../../../src/shared/chartData'

type StageChoice = 'stage1' | 'stage2'

/** Short inter-trial gap with the target hidden: no click can start a trial for you. */
const INTER_TRIAL_MS = 180
/** UI refresh while a trial runs (progress rail / remaining time). */
const UI_REFRESH_MS = 500

const STAGE_LABELS: Record<RunStageId, string> = {
  warmup: 'Warm-up (unscored)',
  stage1: 'Stage 1 — static flick ladder',
  stage2: 'Stage 2 — micro-adjust and settle'
}

const STAGE_CHOICES: ReadonlyArray<{ id: StageChoice; label: string; note: string }> = [
  {
    id: 'stage1',
    label: 'Stage 1 — static flick ladder',
    // Derived from stages.json so the copy can never drift from the real ladder.
    note: `${(STAGES_CONFIG.stages[0]?.offsetsDeg ?? []).map((o) => `${o}°`).join(', ')} targets on both sides — inside the central view, never at the screen edge; 240 trials in four ~90 s blocks.`
  },
  {
    id: 'stage2',
    label: 'Stage 2 — micro-adjust and settle',
    note: '1°–6° corrections on a smaller head at the far preset; settle time and submovements.'
  }
]

function isResumable(run: StageRunIndexEntry): boolean {
  return !run.complete && (run.stageId === 'stage1' || run.stageId === 'stage2')
}

interface StageUi {
  readonly phase: SessionPhase
  readonly paused: boolean
  readonly stageId: RunStageId
  readonly completedTrials: number
  readonly totalTrials: number
  readonly trialIndex: number | null
  readonly remainingMs: number
  readonly block: BlockSummary | null
  /** Endpoint errors (target radii) of the finished block's trials, for the B10.4 #4 scatter plot. */
  readonly blockEndpoints: readonly PlotPoint[]
  readonly summary: ConditionSummary | null
}

const INITIAL_UI: StageUi = {
  phase: 'ready',
  paused: false,
  stageId: 'warmup',
  completedTrials: 0,
  totalTrials: 0,
  trialIndex: null,
  remainingMs: 0,
  block: null,
  blockEndpoints: [],
  summary: null
}

function pct(fraction: number): string {
  return `${Math.round(fraction * 100)}%`
}

function biasSentence(direction: 'left' | 'right', bias: DirectionalBias): string {
  const side = direction === 'left' ? 'Left' : 'Right'
  if (bias.n === 0) return `${side}: no valid trials yet`
  const ci =
    bias.ci95Radii === null ? 'CI n/a' : `95% CI ${bias.ci95Radii[0].toFixed(2)}…${bias.ci95Radii[1].toFixed(2)} r`
  return `${side}: ${bias.label.replace(/-/g, ' ')} — mean ${bias.meanErrorRadii.toFixed(2)} r (${bias.meanErrorDeg.toFixed(3)}°), ${ci}, n=${bias.n}`
}

function biasInterpretation(bias: BiasSummary): string {
  const left = bias.left.reliable
  const right = bias.right.reliable
  if (left && right) return 'Both directions carry a declared bias; the solver reads scale error against flick distance.'
  if (left || right) return 'Only one direction is reliable so far; no left/right asymmetry claim is made until both are.'
  return 'No reliable bias yet: n ≥ 30 per direction and a 95% CI excluding zero are required.'
}

function exclusionSentence(e: ExclusionCounts): string {
  const parts = [
    ['sensor', e['sensor-saturation']],
    ['fatigue', e.fatigue],
    ['mis-click', e['mis-click']],
    ['no-response', e['no-response']],
    ['invalid', e.invalid]
  ] as const
  return parts.map(([name, count]) => `${name} ${count}`).join(' · ')
}

function solverPanelText(
  update: SolverUpdate | null,
  completion: Stage0Completion | null,
  inputMode: string
): string {
  if (inputMode !== 'raw') {
    return `Solver: input mode is ${inputMode}; sessions recorded without raw input are excluded from sensitivity recommendations (E8).`
  }
  if (completion === null) {
    return 'Solver: Stage 0 has no locked DPI / current sensitivity on record, so no candidate is proposed.'
  }
  if (update === null) return 'Solver: not enough data for a fit.'
  return `Solver (base sensitivity, first update): ${solverSentence(update, completion.effectiveCpi)}`
}

function solverSentence(update: SolverUpdate, dpi: number): string {
  switch (update.status) {
    case 'ok':
      return `candidate ${(update.candidateCm360 ?? 0).toFixed(2)} cm/360 → sensitivity ${update.rounded?.sens ?? '—'} at ${dpi} DPI, exact ${update.rounded?.exactCm.toFixed(2) ?? '—'} cm (rounding ${(update.rounded?.deltaPercent ?? 0).toFixed(3)}%)`
    case 'insufficient-data':
      return 'not enough valid trials for a pooled fit yet'
    case 'no-significant-gain':
      return 'no significant scale error: the 95% CI of the pooled gain includes zero, so no sensitivity change is proposed'
    case 'asymmetric':
      return 'left and right gains differ significantly; fix technique asymmetry before changing sensitivity (E6)'
    case 'out-of-range':
      return 'the candidate falls outside the sensitivity field range at this DPI; change DPI and re-run'
    default:
      return update.status
  }
}

/**
 * The base-sensitivity update from Stage 0's locked DPI and current sens.
 * E8: a session recorded with OS-adjusted input is excluded from sensitivity
 * recommendations, so no candidate is produced for it.
 */
function solverFor(
  summary: ConditionSummary | null,
  completion: Stage0Completion | null,
  inputMode: string
): SolverUpdate | null {
  if (inputMode !== 'raw' || summary === null || completion === null) return null
  const dpi = completion.effectiveCpi
  const sens = completion.profile.currentValorantSens
  if (!Number.isFinite(dpi) || dpi <= 0 || !Number.isFinite(sens) || sens <= 0) return null
  try {
    return updateBaseSensitivity({
      currentCm360: cmPer360(dpi, sens),
      dpi,
      gains: summary.gains,
      config: STAGES_CONFIG.solver,
      // The first update is damped by 0.5 (B8.2): the player adapts to the
      // new setting, so the next session re-measures before a second move.
      updatesSoFar: 0
    })
  } catch {
    return null
  }
}

function SummaryView({ summary }: { summary: ConditionSummary }): React.ReactElement {
  const gain = summary.gains.pooled
  const w = STAGES_CONFIG.solver.weights
  return (
    <div className="stage-summary">
      <p className="status">
        {summary.valid} valid of {summary.trials} trials · hit rate {pct(summary.hitRate)} · headshots{' '}
        {pct(summary.headshotRate)} · composite {summary.composite === null ? 'n/a' : summary.composite.toFixed(3)}
      </p>
      <p className="status">exclusions: {exclusionSentence(summary.exclusions)}</p>
      <p className="status">{biasSentence('left', summary.bias.left)}</p>
      <p className="status">{biasSentence('right', summary.bias.right)}</p>
      <p className="status">
        gain (pooled): slope {gain.slope === null ? 'n/a' : gain.slope.toFixed(4)} (
        {gain.reliable ? (gain.overflick ? 'overflick, CI excludes zero' : 'underflick, CI excludes zero') : 'not reliable'}) ·
        asymmetry {summary.gains.asymmetry} · fatigue {summary.fatigue.degraded ? 'discounted late trials' : 'not detected'}
      </p>
      <p className="status">
        composite weights: headshot rate {w.headshotRate} · |ballistic error| {w.ballisticError} · submovements{' '}
        {w.submovementCount} · time to click {w.timeToClick}
      </p>
    </div>
  )
}

function BlockCard({ block, endpoints, onContinue }: { block: BlockSummary; endpoints: readonly PlotPoint[]; onContinue: () => void }): React.ReactElement {
  // Hit and miss are both counted over VALID trials: exclusions and timeouts
  // are reported separately, so they never masquerade as misses against the
  // hit rate's denominator.
  const misses = block.valid - block.hits
  return (
    <section className="stage-panel">
      <h2>Block result</h2>
      <p className="status">
        {block.hits} hit / {misses} miss · {block.valid} valid of {block.trials} trials · hit rate {pct(block.hitRate)} ·
        headshots {pct(block.headshotRate)} · mean |error| {block.meanAbsBallisticErrorRadii.toFixed(2)} head radii · mean
        time to click {block.meanTimeToClickMs.toFixed(0)} ms
      </p>
      <p className="status">{biasSentence('left', block.bias.left)}</p>
      <p className="status">{biasSentence('right', block.bias.right)}</p>
      <p className="status">{biasInterpretation(block.bias)}</p>
      <p className="status">exclusions: {exclusionSentence(block.exclusions)}</p>
      <IntervalChart title="Left and right flick bias, 95% interval" unit="target radii" rows={[biasRow('Left flicks', block.bias.left), biasRow('Right flicks', block.bias.right)]} />
      <ScatterChart title="Flick endpoints (target radii)" points={endpoints} />
      <div className="stage-panel-footer">
        <button type="button" onClick={onContinue}>
          Continue (Enter)
        </button>
      </div>
    </section>
  )
}

export default function StageFlow({ onExit }: { onExit: () => void }): React.ReactElement {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const viewportRef = useRef<ViewportHandle | null>(null)
  const sessionRef = useRef<StageSession | null>(null)
  const runMetaRef = useRef<{ id: string; createdAt: string } | null>(null)
  const pendingAtRef = useRef<number | null>(null)
  const lastFrameRef = useRef(0)
  const uiTickRef = useRef(0)
  // Watchdog: how long the session has been "aiming" with no live trial and no
  // scheduled retry. A thrown beginTrial (bad plan state) must never wedge the
  // flow, so after this grace window the sequencer simply tries again.
  const stalledSinceRef = useRef(0)

  const [started, setStarted] = useState(false)
  const [choice, setChoice] = useState<StageChoice>('stage1')
  const [inputMode, setInputMode] = useState('unknown')
  const [stage0, setStage0] = useState<Stage0Completion | null>(null)
  const [resume, setResume] = useState<StageRunIndexEntry | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [ui, setUi] = useState<StageUi>(INITIAL_UI)

  /** Mirror the controller's state into React (only at trial boundaries). */
  const publish = useCallback(() => {
    const session = sessionRef.current
    if (session === null) return
    const progress = session.progress()
    const active = session.activeTrial
    const settled = session.phase === 'complete' || session.phase === 'limit'
    const lastBlock = session.lastBlockSummary()
    setUi({
      phase: session.phase,
      paused: session.isPaused,
      stageId: session.currentStageId,
      completedTrials: progress.completedTrials,
      totalTrials: progress.totalTrials,
      trialIndex: active === null ? null : active.spec.index + 1,
      remainingMs: session.sessionRemainingMs,
      block: lastBlock,
      blockEndpoints:
        lastBlock === null
          ? []
          : session.currentRunner.records.flatMap((r) =>
              r.spec.blockIndex === lastBlock.blockIndex && r.metrics !== null
                ? [{ x: r.metrics.endpointErrorRadiiX, y: r.metrics.endpointErrorRadiiY }]
                : []
            ),
      // The condition summary runs bootstrap fits; compute it only when the
      // session has ended, never on every trial.
      summary: settled ? session.conditionSummary() : null
    })
  }, [])

  /** Autosave a boundary snapshot (never mid-trial: that is unsupported). */
  const saveRun = useCallback(async (): Promise<void> => {
    const session = sessionRef.current
    const meta = runMetaRef.current
    if (session === null || meta === null) return
    try {
      const snapshot = session.snapshot()
      const progress = session.progress()
      await window.aimlab.saveStageRun({
        id: meta.id,
        stageId: session.scoredStageId,
        createdAt: meta.createdAt,
        updatedAt: new Date().toISOString(),
        completedTrials: progress.completedTrials,
        totalTrials: progress.totalTrials,
        complete: progress.complete,
        snapshot
      })
    } catch {
      // Best effort: the in-memory session is authoritative and a failed save
      // must never interrupt a measurement.
    }
  }, [])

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
      let active: ActiveTrial | null = null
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
      const trial: StageTrialView = {
        targetYawDeg: active.spawnYawDeg + active.targetYawOffsetDeg,
        targetPitchDeg: active.spawnPitchDeg + active.targetPitchOffsetDeg,
        spawnYawDeg: active.spawnYawDeg,
        spawnPitchDeg: active.spawnPitchDeg,
        distanceM: active.spec.distanceM,
        targetScale: active.spec.targetScale,
        targetShape: targetShapeForStage(active.spec.stageId)
      }
      viewport.setStageTrial(trial)
      publish()
    },
    [publish]
  )

  const afterTrial = useCallback(
    (_record: StageTrialRecord) => {
      const session = sessionRef.current
      viewportRef.current?.setStageTrial(null)
      void saveRun()
      if (session === null) return
      if (session.phase === 'aiming') {
        pendingAtRef.current = performance.now() + INTER_TRIAL_MS
        publish()
        return
      }
      pendingAtRef.current = null
      // Numbers only after the block (B6): release the pointer so the card is
      // clickable, and never let a stray click reach the next trial.
      if (document.pointerLockElement !== null) document.exitPointerLock()
      publish()
    },
    [publish, saveRun]
  )

  const handleShot = useCallback(
    (shot: ShotEvent, result: ShotResult) => {
      const session = sessionRef.current
      const viewport = viewportRef.current
      if (session === null || viewport === null) return
      if (session.phase !== 'aiming' || session.activeTrial === null) return
      const verdict = viewport.takeTrialSensor()
      const sensor: TrialSensorVerdict = { peakIps: verdict.peakIps, sensorExceedsGuard: verdict.exceedsGuard }
      try {
        const record = session.click(
          shot.t,
          shot.yawDeg,
          shot.pitchDeg,
          { hit: result.hit, headshot: result.headshot, bodyshot: result.bodyshot },
          sensor
        )
        afterTrial(record)
      } catch {
        // A click arriving at a phase boundary (pause, timeout) is dropped,
        // never turned into a partial measurement. If a trial is still open,
        // close it as a timeout so the sequencer always advances instead of
        // leaving the target on screen forever.
        try {
          const record = session.timeout()
          afterTrial(record)
        } catch {
          // No active trial: the frame watchdog recovers the sequence.
        }
      }
    },
    [afterTrial]
  )

  const handleFrame = useCallback(
    (nowMs: number) => {
      const session = sessionRef.current
      if (session === null) return
      const previous = lastFrameRef.current
      lastFrameRef.current = nowMs
      if (previous > 0 && nowMs > previous) session.tick(nowMs - previous)
      const timedOut = session.sweep(nowMs)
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
      const nothingScheduled =
        session.phase === 'aiming' && session.activeTrial === null && pendingAtRef.current === null
      if (nothingScheduled) {
        if (stalledSinceRef.current === 0) stalledSinceRef.current = nowMs
        else if (nowMs - stalledSinceRef.current >= 750) {
          stalledSinceRef.current = 0
          beginNextTrial(nowMs)
          return
        }
      } else {
        stalledSinceRef.current = 0
      }
      if (nowMs - uiTickRef.current >= UI_REFRESH_MS) {
        uiTickRef.current = nowMs
        publish()
      }
    },
    [afterTrial, beginNextTrial, publish]
  )

  /** Mount the viewport (needs the click gesture for raw pointer lock, E8). */
  const attachViewport = useCallback((): ViewportHandle | null => {
    const existing = viewportRef.current
    if (existing !== null) return existing
    const container = containerRef.current
    if (container === null) return null
    const viewport = mountTrainingViewport(container)
    // Dedicated overlay below; the raw diagnostic panel is for free play.
    viewport.setHudVisible(false)
    viewport.setStageTrialHooks({
      onSample: (tMs, yawDeg, pitchDeg) => {
        try {
          sessionRef.current?.sample(tMs, yawDeg, pitchDeg)
        } catch {
          // An out-of-order sample is dropped instead of breaking the input loop.
        }
      },
      onShot: handleShot,
      onFrame: handleFrame
    })
    viewportRef.current = viewport
    // The orientation loop must apply the player's REAL current sensitivity
    // (B3.5 "the solver searches cm/360 ... and only then converts to the
    // user's DPI and in-game sensitivity"): the gain fit this screen feeds
    // the solver is only valid at the sens it was measured under. Falls back
    // to the viewport's own default (1.0) only when Stage 0 has not been
    // completed yet, which already withholds any candidate (see `solverFor`).
    if (stage0 !== null) viewport.setSens(stage0.profile.currentValorantSens)
    void viewport
      .enterRawLock()
      .then(() => setInputMode(viewport.getInputMode()))
      .catch(() => setInputMode(viewport.getInputMode()))
    return viewport
  }, [handleFrame, handleShot, stage0])

  /** Drop a viewport mounted for a resume attempt that could not start. */
  const releaseViewport = useCallback((): void => {
    viewportRef.current?.dispose()
    viewportRef.current = null
  }, [])

  const pauseRun = useCallback(() => {
    const session = sessionRef.current
    if (session === null || session.phase === 'complete' || session.phase === 'limit') return
    viewportRef.current?.setStageTrial(null)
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
    // A session paused on a block card (or at the end) resumes into that card:
    // grabbing the pointer here would hide the cursor the card needs.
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
    void viewportRef.current
      ?.enterRawLock()
      .then(() => setInputMode(viewportRef.current?.getInputMode() ?? 'unknown'))
    beginNextTrial(performance.now())
  }, [beginNextTrial, saveRun])

  async function startRun(): Promise<void> {
    if (sessionRef.current !== null) return
    const viewport = attachViewport()
    if (viewport === null) return
    const seed = Math.floor(Math.random() * 0xffff_fffe) + 1
    const session = new StageSession({ stages: ['warmup', choice], seed })
    sessionRef.current = session
    runMetaRef.current = { id: `run-${Date.now().toString(36)}-${choice}`, createdAt: new Date().toISOString() }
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
        setNote('The saved run is no longer available.')
        setResume(null)
        return
      }
      const session = StageSession.fromSnapshot(record.snapshot as StageSessionSnapshot)
      sessionRef.current = session
      runMetaRef.current = { id: record.id, createdAt: record.createdAt }
      lastFrameRef.current = performance.now()
      setChoice(session.scoredStageId as StageChoice)
      setStarted(true)
      setNote(null)
      if (session.phase === 'aiming' || session.phase === 'ready') {
        beginNextTrial(performance.now())
      } else {
        // A run resumed on a block card must not hide the cursor from it.
        if (document.pointerLockElement !== null) document.exitPointerLock()
        publish()
      }
    } catch {
      releaseViewport()
      setNote('The saved run was recorded on an older stage layout and cannot be resumed. Start a fresh session.')
      setResume(null)
    }
  }

  function tearDown(): void {
    const session = sessionRef.current
    if (session !== null) {
      try {
        session.pause() // aborts a running trial so the snapshot is legal
      } catch {
        // complete/limit runs cannot be paused; their snapshot is already valid.
      }
      void saveRun()
    }
    viewportRef.current?.dispose()
    viewportRef.current = null
    sessionRef.current = null
    runMetaRef.current = null
    pendingAtRef.current = null
    setStarted(false)
    setUi(INITIAL_UI)
    // Refresh the resume list so a just-saved or just-finished run is offered
    // with its current progress (or not at all once complete).
    void window.aimlab
      .listStageRuns()
      .then((runs) => setResume(runs.find(isResumable) ?? null))
      .catch(() => undefined)
  }

  // Stage 0 gives the solver its locked DPI (measured CPI when applicable) and
  // the user's current sensitivity; recent incomplete runs offer a resume.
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
        setResume(runs.find(isResumable) ?? null)
      })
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

  // Keyboard-first (B10.5): Esc pauses, Enter/Space dismisses a block card.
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

  const solver = useMemo(() => solverFor(ui.summary, stage0, inputMode), [ui.summary, stage0, inputMode])
  const progressPct = ui.totalTrials === 0 ? 0 : Math.round((ui.completedTrials / ui.totalTrials) * 100)
  const stageLabel = STAGE_LABELS[ui.stageId]
  const minutesLeft = ui.remainingMs / 60_000

  return (
    <div className="stage-flow">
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
          {started ? `${stageLabel} — trial ${ui.trialIndex ?? ui.completedTrials + 1} of ${ui.totalTrials}` : 'Stages 1–2 — flick measurement'}
        </span>
        {started && <span className="status">time left {minutesLeft.toFixed(1)} min</span>}
        <span className="status">
          input: {inputMode}
          {inputMode === 'adjusted' ? ' — excluded from recommendations' : ''}
        </span>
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
        aria-label="Session progress"
      >
        <div style={{ width: `${progressPct}%` }} />
      </div>
      <div className="stage-stage">
        <div className="stage-canvas">
          <div ref={containerRef} className="viewport-slot stage-viewport" />
          {started && (ui.phase === 'aiming' || ui.phase === 'block-result' || ui.paused) && (
            <div className="stage-hud" aria-hidden="true">
              <div className="stage-hud-top">
                <div className="stage-hud-id">
                  <span className="stage-hud-dot" />
                  <span className="stage-hud-mode">{stageLabel}</span>
                  <span className="stage-hud-sub">{ui.stageId === 'warmup' ? 'Unscored' : 'Measured'}</span>
                </div>
                <div className="stage-hud-readout">
                  <span className="stage-hud-count">
                    <span className="numeral">{ui.trialIndex ?? ui.completedTrials + 1}</span>
                    <span className="stage-hud-of">/ {ui.totalTrials}</span>
                  </span>
                  <div className="stage-hud-meter">
                    <i style={{ width: `${progressPct}%` }} />
                  </div>
                </div>
              </div>
              <div className="stage-hud-bottom">
                {ui.paused ? (
                  <span className="stage-hud-hint">Paused — resume to continue</span>
                ) : ui.phase === 'block-result' ? (
                  <span className="stage-hud-hint">Block complete — review the result card</span>
                ) : (
                  <span className="stage-hud-hint">
                    <span className="stage-hud-key">Click</span> the target · flick from centre ·{' '}
                    <kbd>Esc</kbd> pauses
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {!started && (
        <section className="stage-panel stage-intro">
          <p className="stage-eyebrow">Measurement session</p>
          <h2>Flick measurement</h2>
          <p className="stage-lead">
            One click per trial. The target is hiding between trials, and the numbers stay hidden until a block ends —
            this is a measurement, not a score. Esc pauses and discards the running trial; the same target returns on
            resume.
          </p>
          <div className="stage-facts">
            <div className="stage-fact">
              <span>Warm-up</span>
              <strong>12 unscored</strong>
            </div>
            <div className="stage-fact">
              <span>Session</span>
              <strong>240 trials</strong>
            </div>
            <div className="stage-fact">
              <span>Blocks</span>
              <strong>4 × ~90 s</strong>
            </div>
          </div>
          {STAGE_CHOICES.map((option) => (
            <label key={option.id} className="stage-choice">
              <input
                type="radio"
                name="stage"
                checked={choice === option.id}
                onChange={() => setChoice(option.id)}
              />
              <span>
                <strong>{option.label}</strong> — {option.note}
              </span>
            </label>
          ))}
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
            The running trial was discarded, not half-recorded. The same target returns when you resume.
          </p>
          <button type="button" onClick={resumeSession}>
            Resume
          </button>
        </section>
      )}

      {started && !ui.paused && ui.phase === 'block-result' && ui.block !== null && (
        <BlockCard block={ui.block} endpoints={ui.blockEndpoints} onContinue={acknowledge} />
      )}

      {started && (ui.phase === 'complete' || ui.phase === 'limit') && (
        <section className="stage-panel">
          <h2>{ui.phase === 'limit' ? 'Session cap reached' : 'Session complete'}</h2>
          <p className="status">
            {ui.phase === 'limit'
              ? 'The 25-minute session cap ended the session. Progress is saved; resume in a later session (E7).'
              : 'Every block of this condition is recorded and saved.'}
          </p>
          {ui.summary !== null ? (
            <SummaryView summary={ui.summary} />
          ) : (
            <p className="status">Not enough trials for a condition summary.</p>
          )}
          <p className="status">{solverPanelText(solver, stage0, inputMode)}</p>
          <p className="status">
            Blind A/B validation (Stage 9) is not built yet: the candidate is a measurement, not a confirmed
            recommendation.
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
