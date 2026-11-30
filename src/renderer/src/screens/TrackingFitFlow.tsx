/**
 * Track fit — the 2D tracking assessment behind the sensitivity finder.
 *
 * Three ~12 s passes of a target moving smoothly in every direction (a
 * Lissajous path: left/right and up/down at an uneven ratio). The player's
 * aim is recorded; `core/trackingFit.ts` replays it at gains 0.60–1.60 and
 * finds the sensitivity that would have kept the crosshair ON the target
 * longest. The summary is saved (stageId 'trackfit') so the finder can use it,
 * and the result hands off to "Find my sensitivity", where the analyst model
 * explains the final pick.
 *
 * This is an ESTIMATE, not a validated verdict: the screen says so, and the
 * blind A/B stage remains the gate.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { mountedTargetPitchDeg } from '../../../../core/placement'
import type { TrackingSampleWindow } from '../../../../core/tracking'
import { estimateTrackingFit, type FitPath, type TrackingFitResult, type TrackingFitWindow } from '../../../../core/trackingFit'
import { TRACKFIT_SNAPSHOT_VERSION, TRACKFIT_STAGE_ID, type TrackFitSnapshot } from '../../../shared/trackFitRecord'
import { readSetup } from '../finderData'
import { mountTrainingViewport, type ViewportHandle } from '../viewport'

type Phase = 'intro' | 'running' | 'between' | 'analyzing' | 'done' | 'paused' | 'error'

interface FitWindowSpec extends FitPath {
  readonly label: string
  readonly seconds: number
}

/** Uneven vertical ratios so the path never settles into a repeating loop. */
const WINDOWS: readonly FitWindowSpec[] = [
  { label: 'Controlled', speedMps: 0.9, distanceM: 18, halfWidthM: 4, halfHeightM: 0.55, verticalRatio: 1.37, seconds: 12 },
  { label: 'Measured', speedMps: 1.5, distanceM: 18, halfWidthM: 4, halfHeightM: 0.6, verticalRatio: 1.61, seconds: 12 },
  { label: 'Fast', speedMps: 2.2, distanceM: 18, halfWidthM: 4, halfHeightM: 0.65, verticalRatio: 1.83, seconds: 12 }
]

const SAMPLE_CAPACITY = 24_000
const BETWEEN_MS = 900

interface Insight {
  readonly tone: 'good' | 'notice' | 'warning'
  readonly title: string
  readonly body: string
}

function insightsFor(fit: TrackingFitResult): Insight[] {
  const out: Insight[] = []
  if (fit.direction === 'raise') {
    out.push({
      tone: 'notice',
      title: 'Your crosshair moved less than the target',
      body: `A ${Math.round((fit.gain - 1) * 100)}% faster sensitivity would have kept you on target ${fit.onTargetGainPts.toFixed(1)} points longer.`
    })
  } else if (fit.direction === 'lower') {
    out.push({
      tone: 'notice',
      title: 'Your crosshair ran past the target',
      body: `A ${Math.round((1 - fit.gain) * 100)}% slower sensitivity would have kept you on target ${fit.onTargetGainPts.toFixed(1)} points longer.`
    })
  } else {
    out.push({ tone: 'good', title: 'Your sensitivity already fits', body: 'Time on target peaks within a few percent of your current setting.' })
  }
  if (Math.abs(fit.horizontalGain - fit.verticalGain) > 0.1) {
    const weaker = fit.horizontalGain > fit.verticalGain ? 'side-to-side' : 'up-and-down'
    out.push({
      tone: 'notice',
      title: `Your ${weaker} tracking is weaker`,
      body: `Horizontal ×${fit.horizontalGain.toFixed(2)} vs vertical ×${fit.verticalGain.toFixed(2)}. Valorant has one sensitivity for both axes, so this is technique (grip, wrist vs arm), not a setting.`
    })
  }
  if (fit.reactionLagMs !== null && fit.reactionLagMs > 180) {
    out.push({
      tone: 'warning',
      title: 'You trail the target',
      body: `About ${fit.reactionLagMs.toFixed(0)} ms behind. Read where it is going and lead it slightly; no sensitivity fixes a timing gap.`
    })
  }
  if (fit.confidence === 'low') {
    out.push({
      tone: 'notice',
      title: 'Flat result',
      body: 'Several sensitivities scored about the same, so this read is directional. Warm up and run it again.'
    })
  }
  return out
}

/** Used only until Calibration is saved; the intro says so plainly. */
const DEFAULT_SETUP = { sens: 0.35, dpi: 800 }

/** Time on target across the tested sensitivities, with now and best marked. */
function FitCurve({ fit }: { fit: TrackingFitResult }): React.ReactElement {
  const w = 300
  const h = 96
  const pad = 8
  const xs = (g: number): number => pad + ((g - 0.6) / 1.0) * (w - 2 * pad)
  const max = Math.max(1, ...fit.curve.map((p) => p.timeOnTargetPct))
  const ys = (v: number): number => h - pad - (v / max) * (h - 2 * pad)
  const points = fit.curve.map((p) => `${xs(p.gain).toFixed(1)},${ys(p.timeOnTargetPct).toFixed(1)}`).join(' ')
  return (
    <figure className="fit-curve" aria-label="Time on target by sensitivity">
      <svg viewBox={`0 0 ${w} ${h}`} width="100%" height={h} role="img">
        <line x1={xs(1)} y1={pad} x2={xs(1)} y2={h - pad} stroke="var(--line-strong)" strokeDasharray="3 3" />
        <polyline fill="none" stroke="var(--text-2)" strokeWidth={1.5} points={points} />
        <circle cx={xs(1)} cy={ys(fit.timeOnTargetPct)} r={3.5} fill="var(--text-1)" />
        <circle cx={xs(fit.gain)} cy={ys(fit.bestTimeOnTargetPct)} r={4.5} fill="var(--accent)" />
      </svg>
      <figcaption>
        <span>slower</span>
        <span>
          <i className="dot dot--now" /> now · <i className="dot dot--best" /> best fit
        </span>
        <span>faster</span>
      </figcaption>
    </figure>
  )
}

export default function TrackingFitFlow({ onExit, onOpenFinder }: { onExit: () => void; onOpenFinder: () => void }): React.ReactElement {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const viewportRef = useRef<ViewportHandle | null>(null)
  const [phase, setPhase] = useState<Phase>('intro')
  const phaseRef = useRef<Phase>('intro')
  const [windowIndex, setWindowIndex] = useState(0)
  const [remainingMs, setRemainingMs] = useState((WINDOWS[0]?.seconds ?? 12) * 1000)
  const [setup, setSetup] = useState(DEFAULT_SETUP)
  const [calibrated, setCalibrated] = useState<boolean | null>(null)
  const [fit, setFit] = useState<TrackingFitResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saveNote, setSaveNote] = useState<string | null>(null)

  const samplesRef = useRef({
    t: new Float64Array(SAMPLE_CAPACITY),
    yaw: new Float64Array(SAMPLE_CAPACITY),
    pitch: new Float64Array(SAMPLE_CAPACITY),
    count: 0
  })
  const activeRef = useRef<{ index: number; start: number; end: number } | null>(null)
  const finishedRef = useRef<TrackingFitWindow[]>([])
  const setupRef = useRef(setup)
  setupRef.current = setup
  const lastTickRef = useRef(0)
  // Forward edges of the window state machine, assigned after their
  // definitions: a window can finish before the next render, and the callbacks
  // must never see a stale closure.
  const startWindowRef = useRef<(index: number) => void>(() => undefined)
  const finishRef = useRef<() => void>(() => undefined)

  /** Set the phase and its ref together: the pointer-lock handler reads the ref synchronously. */
  const applyPhase = useCallback((next: Phase) => {
    phaseRef.current = next
    setPhase(next)
  }, [])

  useEffect(() => {
    void window.aimlab
      .loadStage0()
      .then((result) => {
        const saved = readSetup(result.payload)
        setCalibrated(saved !== null)
        setSetup(saved ?? DEFAULT_SETUP)
      })
      .catch(() => undefined)
  }, [])

  const completeWindow = useCallback(() => {
    const viewport = viewportRef.current
    const active = activeRef.current
    if (viewport === null || active === null || phaseRef.current !== 'running') return
    viewport.setTrackingTrial(null)
    viewport.takeTrialSensor()
    activeRef.current = null
    const spec = WINDOWS[active.index]
    if (spec === undefined) return
    const sample = samplesRef.current
    const count = sample.count
    const samples: TrackingSampleWindow = {
      count,
      tMs: sample.t.slice(0, count),
      yawDeg: sample.yaw.slice(0, count),
      pitchDeg: sample.pitch.slice(0, count)
    }
    finishedRef.current.push({
      speedMps: spec.speedMps,
      distanceM: spec.distanceM,
      halfWidthM: spec.halfWidthM,
      halfHeightM: spec.halfHeightM,
      verticalRatio: spec.verticalRatio,
      spawnTMs: active.start,
      endTMs: active.end,
      targetScale: 1,
      samples
    })
    if (active.index + 1 < WINDOWS.length) {
      applyPhase('between')
      const next = active.index + 1
      setWindowIndex(next)
      window.setTimeout(() => {
        if (phaseRef.current === 'between') startWindowRef.current(next)
      }, BETWEEN_MS)
    } else {
      finishRef.current()
    }
  }, [applyPhase])

  const frameRef = useRef<(now: number) => void>(() => undefined)
  frameRef.current = (now: number) => {
    if (phaseRef.current !== 'running') return
    const active = activeRef.current
    if (active === null) return
    if (now >= active.end) {
      completeWindow()
      return
    }
    if (now - lastTickRef.current >= 100) {
      lastTickRef.current = now
      setRemainingMs(Math.max(0, active.end - now))
    }
  }

  const mount = useCallback((): ViewportHandle | null => {
    if (viewportRef.current !== null) return viewportRef.current
    const container = containerRef.current
    if (container === null) return null
    const viewport = mountTrainingViewport(container)
    viewport.setHudVisible(false)
    viewport.setTrackingTrialHooks({
      onSample: (tMs, yawDeg, pitchDeg) => {
        const sample = samplesRef.current
        if (sample.count >= SAMPLE_CAPACITY) return
        const i = sample.count
        sample.t[i] = tMs
        sample.yaw[i] = yawDeg
        sample.pitch[i] = pitchDeg
        sample.count = i + 1
      },
      onTrigger: () => undefined,
      onFrame: (now) => frameRef.current(now)
    })
    viewport.setSens(setupRef.current.sens)
    viewportRef.current = viewport
    return viewport
  }, [])

  const startWindowAt = useCallback(
    (index: number) => {
      const viewport = viewportRef.current
      const spec = WINDOWS[index]
      if (viewport === null || spec === undefined) return
      const now = performance.now()
      samplesRef.current.count = 0
      lastTickRef.current = now
      activeRef.current = { index, start: now, end: now + spec.seconds * 1000 }
      setWindowIndex(index)
      setRemainingMs(spec.seconds * 1000)
      viewport.setTrackingTrial({
        speedMps: spec.speedMps,
        distanceM: spec.distanceM,
        halfWidthM: spec.halfWidthM,
        fitPath: spec,
        targetScale: 1,
        // The path starts at the lane centre at head height: the crosshair resets there.
        targetPitchDeg: mountedTargetPitchDeg(spec.distanceM, 1),
        targetShape: 'sphere',
        startTMs: now,
        endTMs: now + spec.seconds * 1000
      })
      applyPhase('running')
    },
    [applyPhase]
  )
  startWindowRef.current = startWindowAt

  const finishAssessment = useCallback(() => {
    applyPhase('analyzing')
    // Release the mouse BEFORE the fit so the pointer-lock listener cannot mistake the exit for a pause.
    if (document.pointerLockElement !== null) document.exitPointerLock()
    const current = setupRef.current
    try {
      const result = estimateTrackingFit({ windows: finishedRef.current, currentSens: current.sens, dpi: current.dpi })
      setFit(result)
      applyPhase('done')
      const snapshot: TrackFitSnapshot = {
        version: TRACKFIT_SNAPSHOT_VERSION,
        dpi: current.dpi,
        sens: current.sens,
        fit: {
          gain: result.gain,
          confidence: result.confidence,
          direction: result.direction,
          timeOnTargetPct: result.timeOnTargetPct,
          bestTimeOnTargetPct: result.bestTimeOnTargetPct,
          horizontalGain: result.horizontalGain,
          verticalGain: result.verticalGain,
          reactionLagMs: result.reactionLagMs,
          sampleCount: result.sampleCount
        }
      }
      const at = new Date().toISOString()
      void window.aimlab
        .saveStageRun({
          id: `trackfit-${Date.now()}`,
          stageId: TRACKFIT_STAGE_ID,
          createdAt: at,
          updatedAt: at,
          completedTrials: WINDOWS.length,
          totalTrials: WINDOWS.length,
          complete: true,
          snapshot
        })
        .then(() => setSaveNote(null))
        .catch(() => setSaveNote('The result could not be saved; the finder will not see it.'))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      applyPhase('error')
    }
  }, [applyPhase])
  finishRef.current = finishAssessment

  const begin = useCallback(async () => {
    const viewport = mount()
    if (viewport === null) return
    setError(null)
    setFit(null)
    finishedRef.current = []
    setWindowIndex(0)
    try {
      await viewport.enterRawLock()
    } catch {
      // The input warning panel is handled inside the viewport; Esc still aborts.
    }
    startWindowAt(0)
  }, [mount, startWindowAt])

  const pause = useCallback(() => {
    const viewport = viewportRef.current
    if (viewport === null) return
    viewport.setTrackingTrial(null)
    activeRef.current = null
    applyPhase('paused')
    if (document.pointerLockElement !== null) document.exitPointerLock()
  }, [applyPhase])

  const resume = useCallback(async () => {
    const viewport = viewportRef.current
    if (viewport === null) return
    try {
      await viewport.enterRawLock()
    } catch {
      /* keep going; the warning panel explains the fallback */
    }
    startWindowAt(windowIndex)
  }, [windowIndex, startWindowAt])

  useEffect(() => {
    mount()
    const onPointerLock = (): void => {
      if (document.pointerLockElement === null && phaseRef.current === 'running') pause()
    }
    document.addEventListener('pointerlockchange', onPointerLock)
    return () => {
      document.removeEventListener('pointerlockchange', onPointerLock)
      viewportRef.current?.dispose()
      viewportRef.current = null
    }
  }, [mount, pause])

  const leave = useCallback(() => {
    if (document.pointerLockElement !== null) document.exitPointerLock()
    onExit()
  }, [onExit])

  const spec = WINDOWS[windowIndex] ?? WINDOWS[0]
  const totalMs = (spec?.seconds ?? 12) * 1000
  const elapsedPct = phase === 'running' ? Math.min(100, Math.max(0, ((totalMs - remainingMs) / totalMs) * 100)) : 0
  const insights = fit === null ? [] : insightsFor(fit)

  return (
    <div className={`fit-flow fit-flow--${phase}`}>
      <div ref={containerRef} className="fit-viewport" aria-hidden="true" />
      <div className="fit-scrim" aria-hidden="true" />

      <header className="fit-top">
        <div className="fit-brand">
          <span className="fit-brand-mark" aria-hidden="true" />
          <span className="fit-brand-name">Track fit</span>
          <span className="fit-brand-sub">step 2 of finding your sensitivity</span>
        </div>
        <div className="fit-top-meta">
          <span className="fit-chip">{setup.dpi} DPI</span>
          <span className="fit-chip">{setup.sens.toFixed(3)} sens</span>
          <button type="button" className="fit-exit" onClick={leave}>
            {phase === 'running' || phase === 'between' ? 'Stop' : 'Exit'}
          </button>
        </div>
      </header>

      <AnimatePresence mode="wait">
        {phase === 'intro' && (
          <motion.div key="intro" className="fit-overlay" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.22 }}>
            <motion.section
              className="fit-intro"
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.32, ease: [0.16, 1, 0.3, 1] }}
            >
              <p className="fit-eyebrow">Tracking · about 40 seconds</p>
              <h1 className="fit-title">
                Keep the crosshair on it.
                <span> Every direction.</span>
              </h1>
              <p className="fit-lede">
                A target moves smoothly left, right, up, down and diagonally. Keep your crosshair on it. The app measures
                how long you stay on target, then replays your exact hand movement at faster and slower sensitivities to
                find the one that would have kept you on it longest.
              </p>
              <ol className="fit-windows">
                {WINDOWS.map((w, i) => (
                  <li key={w.label} className="fit-window">
                    <span className="fit-window-index">{String(i + 1).padStart(2, '0')}</span>
                    <span className="fit-window-name">{w.label}</span>
                    <span className="fit-window-detail">
                      {w.speedMps.toFixed(1)} m/s · all directions · {w.seconds}s
                    </span>
                  </li>
                ))}
              </ol>
              <div className="fit-actions">
                <button type="button" className="fit-primary" onClick={() => void begin()}>
                  Start tracking
                </button>
                <button type="button" className="fit-secondary" onClick={leave}>
                  Back
                </button>
              </div>
              <p className="fit-fineprint">
                {calibrated === false
                  ? `No Calibration saved, so this uses ${setup.dpi} DPI at ${setup.sens.toFixed(3)}. Calibrate first if that is not your setup — the result is relative to the sensitivity you play on.`
                  : `Click to lock the mouse; Esc pauses and the pass restarts clean. Uses your Calibration: ${setup.dpi} DPI at ${setup.sens.toFixed(3)}.`}
              </p>
            </motion.section>
          </motion.div>
        )}

        {(phase === 'running' || phase === 'between' || phase === 'paused') && (
          <motion.div key="live" className="fit-live" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            <div className="fit-live-top">
              <div className="fit-live-window">
                <span className="fit-live-index">
                  {String(windowIndex + 1).padStart(2, '0')} / 0{WINDOWS.length}
                </span>
                <strong>{spec?.label}</strong>
                <span>{spec?.speedMps.toFixed(1)} m/s · all directions</span>
              </div>
              <div className="fit-live-clock">
                <span>Remaining</span>
                <strong className="numeral">{(Math.max(0, remainingMs) / 1000).toFixed(1)}</strong>
              </div>
            </div>
            <div className="fit-progress" aria-hidden="true">
              <motion.i animate={{ width: `${elapsedPct}%` }} transition={{ ease: 'linear', duration: 0.1 }} />
            </div>
            {phase === 'paused' && (
              <div className="fit-pause">
                <p className="fit-eyebrow">Paused</p>
                <h2>Pass stopped</h2>
                <p>The current pass is discarded so the fit only sees clean, uninterrupted tracking.</p>
                <div className="fit-actions">
                  <button type="button" className="fit-primary" onClick={() => void resume()}>
                    Restart pass
                  </button>
                  <button type="button" className="fit-secondary" onClick={leave}>
                    Exit
                  </button>
                </div>
              </div>
            )}
            {phase === 'between' && (
              <motion.div className="fit-between" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                <p className="fit-eyebrow">Pass complete</p>
                <h2>{WINDOWS[windowIndex - 1]?.label ?? 'Pass'} recorded</h2>
                <p>The next pass is faster. Stay on the target, not ahead of it or behind it.</p>
              </motion.div>
            )}
            <p className="fit-live-hint">{phase === 'running' ? 'Keep the crosshair on the target · Esc pauses' : 'Stand by'}</p>
          </motion.div>
        )}

        {phase === 'analyzing' && (
          <motion.div key="analyzing" className="fit-overlay" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            <div className="fit-analyzing">
              <span className="fit-spinner" aria-hidden="true" />
              <p className="fit-eyebrow">Fitting</p>
              <h2>Replaying your aim at 101 sensitivities</h2>
              <p>Measuring how long each one would have kept your crosshair on the target.</p>
            </div>
          </motion.div>
        )}

        {phase === 'error' && (
          <motion.div key="error" className="fit-overlay" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            <div className="fit-analyzing">
              <p className="fit-eyebrow">Could not fit</p>
              <h2>Not enough clean tracking data</h2>
              <p>{error}</p>
              <div className="fit-actions">
                <button type="button" className="fit-primary" onClick={() => void begin()}>
                  Run it again
                </button>
                <button type="button" className="fit-secondary" onClick={leave}>
                  Back
                </button>
              </div>
            </div>
          </motion.div>
        )}

        {phase === 'done' && fit !== null && (
          <motion.div key="done" className="fit-overlay fit-overlay--results" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.25 }}>
            <motion.div
              className="fit-results"
              initial={{ opacity: 0, y: 22 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
            >
              <section className="fit-verdict">
                <div className="fit-verdict-head">
                  <p className="fit-eyebrow">Tracking result · saved</p>
                  <span className={`fit-confidence fit-confidence--${fit.confidence}`}>{fit.confidence} confidence</span>
                </div>
                <div className="fit-numbers">
                  <div className="fit-number">
                    <span>On target now</span>
                    <strong className="numeral">{fit.timeOnTargetPct.toFixed(1)}%</strong>
                    <em>at {setup.sens.toFixed(3)}</em>
                  </div>
                  <div className="fit-number">
                    <span>At best fit</span>
                    <strong className="numeral">{fit.bestTimeOnTargetPct.toFixed(1)}%</strong>
                    <em>at {fit.candidateSens.toFixed(3)}</em>
                  </div>
                  <div className="fit-number">
                    <span>Change</span>
                    <strong className="numeral">
                      {fit.direction === 'keep' ? 'Keep' : `${fit.gain > 1 ? '+' : '−'}${Math.abs(Math.round((fit.gain - 1) * 100))}%`}
                    </strong>
                    <em>{fit.direction === 'raise' ? 'faster' : fit.direction === 'lower' ? 'slower' : 'already fits'}</em>
                  </div>
                </div>
                <FitCurve fit={fit} />
                <p className="fit-caveat">
                  This is one piece of evidence. The finder combines it with your other results and the analyst explains
                  the final pick.
                </p>
                {saveNote !== null && <p className="fit-fineprint">{saveNote}</p>}
                <div className="fit-actions">
                  <button type="button" className="fit-primary" onClick={onOpenFinder}>
                    Get my sensitivity →
                  </button>
                  <button type="button" className="fit-secondary" onClick={() => void begin()}>
                    Run again
                  </button>
                </div>
              </section>

              <section className="fit-read">
                <div className="fit-metrics">
                  {[
                    ['Horizontal fit', `×${fit.horizontalGain.toFixed(2)}`],
                    ['Vertical fit', `×${fit.verticalGain.toFixed(2)}`],
                    ['Reaction lag', fit.reactionLagMs === null ? '—' : `${fit.reactionLagMs.toFixed(0)} ms`],
                    ['Avg error', `${fit.rmsErrorDeg.toFixed(2)}°`],
                    ['Samples', fit.sampleCount.toLocaleString()],
                    ['Peak', `${fit.peakProminencePts.toFixed(1)} pts`]
                  ].map(([label, value]) => (
                    <div key={label} className="fit-metric">
                      <span>{label}</span>
                      <strong>{value}</strong>
                    </div>
                  ))}
                </div>
                <div className="fit-insights">
                  {insights.map((insight) => (
                    <article key={insight.title} className={`fit-insight fit-insight--${insight.tone}`}>
                      <h3>{insight.title}</h3>
                      <p>{insight.body}</p>
                    </article>
                  ))}
                </div>
              </section>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
