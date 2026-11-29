/**
 * Range — the pick-up-and-play aim mode (Aim Lab-style).
 *
 * The measurement stages (Stage 1-2, tracking, peeking) are deliberately
 * clinical: one click per trial, a hidden target between trials, feedback only
 * after a block. That is the right shape for measurement and the wrong shape
 * for warming up. This screen is the opposite:
 *
 * - every target spawns in FRONT of the player, inside the 103 deg horizontal
 *   FOV, relative to where the crosshair currently is;
 * - a hit respawns the next target immediately (no 600 ms hidden gap), a miss
 *   leaves the target up so the shot can be corrected;
 * - score, accuracy, headshots and streak update live, with a countdown and a
 *   results card;
 * - it does not write measurement runs, so it can never pollute the solver.
 *
 * The viewport is imperative (PART B 2): React owns the container and the HUD,
 * the viewport owns the canvas. All timing comes from the viewport's single
 * `onFrame` clock, exactly like the measurement flows.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { CrosshairConfig } from '../../../../core/crosshair'
import { planRangeSpawn } from '../../../../core/rangeSpawn'
import type { Stage0Completion } from '../../../../core/stage0'
import type { ShotEvent } from '../../../../src/rt/hit'
import type { ShotResult } from '../../../../src/sim/target'
import { mountTrainingViewport, type ViewportHandle } from '../viewport'

type Duration = 30 | 60 | 90
type Phase = 'idle' | 'running' | 'over'

interface Stats {
  shots: number
  hits: number
  headshots: number
  score: number
  streak: number
  bestStreak: number
}

interface Feedback {
  readonly id: number
  readonly kind: 'head' | 'hit' | 'miss'
  readonly points: number
}

const DURATIONS: readonly Duration[] = [30, 60, 90]
/**
 * Spawn geometry lives in `core/rangeSpawn.ts`: a small forward fan with a
 * bounded apparent size, so every random target is provably inside the 103°
 * field of view, resting on the floor, and within a readable angular band.
 */
/**
 * Safety nets, not gameplay: if the player looks away, or a target survives
 * this long, it is recycled in front of the current aim. A miss never blocks
 * the next target for more than this, so the range cannot stall.
 */
const TARGET_LIFETIME_MS = 9000
const STRAY_YAW_DEG = 42
const STRAY_PITCH_DEG = 28
/** Fallback sensitivity so a fresh profile still feels like Valorant. */
const FALLBACK_SENS = 0.35
const EMPTY_STATS: Stats = { shots: 0, hits: 0, headshots: 0, score: 0, streak: 0, bestStreak: 0 }

function bestKey(duration: Duration): string {
  return `aimlab.range.best.${duration}`
}

function readBest(duration: Duration): number {
  try {
    const raw = window.localStorage.getItem(bestKey(duration))
    const value = raw === null ? 0 : Number(raw)
    return Number.isFinite(value) && value > 0 ? value : 0
  } catch {
    return 0
  }
}

function writeBest(duration: Duration, score: number): void {
  try {
    window.localStorage.setItem(bestKey(duration), String(score))
  } catch {
    // Storage can be unavailable; the in-memory best is still shown.
  }
}

function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${minutes}:${seconds.toString().padStart(2, '0')}`
}

function accuracyOf(stats: Stats): number | null {
  return stats.shots === 0 ? null : Math.round((stats.hits / stats.shots) * 100)
}

export default function RangeFlow({
  crosshair,
  onExit
}: {
  crosshair: CrosshairConfig
  onExit: () => void
}): React.ReactElement {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const viewportRef = useRef<ViewportHandle | null>(null)
  const phaseRef = useRef<Phase>('idle')
  const durationRef = useRef<Duration>(60)
  const statsRef = useRef<Stats>({ ...EMPTY_STATS })
  const endsAtRef = useRef(0)
  const lastUiRef = useRef(0)
  const sensRef = useRef(FALLBACK_SENS)
  const crosshairRef = useRef(crosshair)
  // The crosshair's last applied orientation. The watchdog uses it to decide
  // where a recycled target should appear without waiting for a shot.
  const aimRef = useRef({ yawDeg: 0, pitchDeg: 0 })
  const spawnedAtRef = useRef(0)
  const targetYawRef = useRef(0)
  const targetPitchRef = useRef(0)
  const feedbackSeqRef = useRef(0)

  const [phase, setPhase] = useState<Phase>('idle')
  const [duration, setDuration] = useState<Duration>(60)
  const [remainingMs, setRemainingMs] = useState(60_000)
  const [stats, setStats] = useState<Stats>({ ...EMPTY_STATS })
  const [best, setBest] = useState(0)
  const [newBest, setNewBest] = useState(false)
  const [inputMode, setInputMode] = useState('unknown')
  const [feedback, setFeedback] = useState<Feedback | null>(null)

  // The crosshair can be edited between sessions; keep the mounted viewport in
  // sync without remounting it.
  useEffect(() => {
    crosshairRef.current = crosshair
    viewportRef.current?.setCrosshair(crosshair)
  }, [crosshair])

  useEffect(() => {
    setBest(readBest(duration))
  }, [duration, phase])

  // Use the real current sensitivity when Stage 0 has one; otherwise a normal
  // Valorant-like fallback. Without this the viewport would stay at sens 1.0.
  useEffect(() => {
    void window.aimlab
      .loadStage0()
      .then((result) => {
        const payload = result.payload as Stage0Completion | null
        if (payload === null || typeof payload !== 'object') return
        const value = payload.profile?.currentValorantSens
        if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
          sensRef.current = value
          viewportRef.current?.setSens(value)
        }
      })
      .catch(() => undefined)
  }, [])

  const spawnTarget = useCallback((fromYawDeg: number) => {
    const viewport = viewportRef.current
    if (viewport === null) return
    // One pure planner decides distance, scale, shape, flick direction and
    // grounded elevation together: the centre height is derived from the
    // target's own half-extent, so it can never float or sink, and the size is
    // chosen from a fixed angular band instead of an arbitrary metre scale.
    const plan = planRangeSpawn(fromYawDeg)
    const targetYawDeg = fromYawDeg + plan.yawOffsetDeg
    targetYawRef.current = targetYawDeg
    targetPitchRef.current = plan.pitchDeg
    aimRef.current = { yawDeg: fromYawDeg, pitchDeg: plan.pitchDeg }
    spawnedAtRef.current = performance.now()
    viewport.setStageTrial({
      targetYawDeg,
      targetPitchDeg: plan.pitchDeg,
      spawnYawDeg: fromYawDeg,
      spawnPitchDeg: plan.pitchDeg,
      distanceM: plan.distanceM,
      targetScale: plan.targetScale,
      targetShape: plan.targetShape
    })
  }, [])

  const showFeedback = useCallback((kind: Feedback['kind'], points: number) => {
    feedbackSeqRef.current += 1
    setFeedback({ id: feedbackSeqRef.current, kind, points })
  }, [])

  const finish = useCallback(() => {
    if (phaseRef.current !== 'running') return
    phaseRef.current = 'over'
    const viewport = viewportRef.current
    viewport?.setStageTrial(null)
    viewport?.takeTrialSensor()
    if (document.pointerLockElement !== null) document.exitPointerLock()
    setPhase('over')
    setRemainingMs(0)
    const finalScore = statsRef.current.score
    const previousBest = readBest(durationRef.current)
    setNewBest(finalScore > previousBest)
    if (finalScore > previousBest) writeBest(durationRef.current, finalScore)
    setBest(readBest(durationRef.current))
  }, [])

  const handleShot = useCallback(
    (shot: ShotEvent, result: ShotResult) => {
      if (phaseRef.current !== 'running') return
      const viewport = viewportRef.current
      if (viewport === null) return
      const s = statsRef.current
      s.shots += 1
      let points = 0
      if (result.hit) {
        s.hits += 1
        if (result.headshot) s.headshots += 1
        s.streak += 1
        if (s.streak > s.bestStreak) s.bestStreak = s.streak
        points = 100 + (result.headshot ? 75 : 0) + Math.min(s.streak, 10) * 10
        s.score += points
      } else {
        s.streak = 0
      }
      setStats({ ...s })
      showFeedback(result.headshot ? 'head' : result.hit ? 'hit' : 'miss', points)
      // Close the sensor window for this target before the next setStageTrial
      // opens a fresh one.
      viewport.takeTrialSensor()
      if (result.hit) {
        spawnTarget(shot.yawDeg)
      } else {
        // Keep the target up for a correction, but the lifetime watchdog still
        // applies; a miss must not reset the stall timer indefinitely.
        spawnedAtRef.current = Math.max(spawnedAtRef.current, performance.now() - TARGET_LIFETIME_MS / 2)
      }
    },
    [showFeedback, spawnTarget]
  )

  const handleFrame = useCallback(
    (nowMs: number) => {
      if (phaseRef.current !== 'running') return
      const remaining = endsAtRef.current - nowMs
      if (remaining <= 0) {
        finish()
        return
      }
      // Never stall: recycle a stale target, or one the player has turned away
      // from, in front of the current aim.
      const aim = aimRef.current
      const strayYaw = Math.abs(aim.yawDeg - targetYawRef.current)
      const strayPitch = Math.abs(aim.pitchDeg - targetPitchRef.current)
      if (
        nowMs - spawnedAtRef.current > TARGET_LIFETIME_MS ||
        strayYaw > STRAY_YAW_DEG ||
        strayPitch > STRAY_PITCH_DEG
      ) {
        viewportRef.current?.takeTrialSensor()
        spawnTarget(aim.yawDeg)
      }
      if (nowMs - lastUiRef.current >= 100) {
        lastUiRef.current = nowMs
        setRemainingMs(remaining)
      }
    },
    [finish, spawnTarget]
  )

  const attachViewport = useCallback((): ViewportHandle | null => {
    const existing = viewportRef.current
    if (existing !== null) return existing
    const container = containerRef.current
    if (container === null) return null
    const viewport = mountTrainingViewport(container)
    viewport.setCrosshair(crosshairRef.current)
    viewport.setSens(sensRef.current)
    // The range draws its own HUD; the diagnostic stats panel would be noise.
    viewport.setHudVisible(false)
    viewport.setHitEffects(true)
    viewport.setStageTrialHooks({
      onSample: (_tMs, yawDeg, pitchDeg) => {
        aimRef.current = { yawDeg, pitchDeg }
      },
      onShot: handleShot,
      onFrame: handleFrame
    })
    viewportRef.current = viewport
    return viewport
  }, [handleFrame, handleShot])

  // Mount the viewport as soon as the screen opens so the range environment is
  // visible behind the idle card, not a flat black rectangle. Pointer lock is
  // still only requested by Start (a user gesture, E8).
  useEffect(() => {
    attachViewport()
  }, [attachViewport])

  const start = useCallback(async () => {
    const viewport = attachViewport()
    if (viewport === null) return
    durationRef.current = duration
    statsRef.current = { ...EMPTY_STATS }
    setStats({ ...EMPTY_STATS })
    setNewBest(false)
    setFeedback(null)
    phaseRef.current = 'running'
    setPhase('running')
    endsAtRef.current = performance.now() + duration * 1000
    lastUiRef.current = 0
    setRemainingMs(duration * 1000)
    spawnTarget(0)
    await viewport.enterRawLock()
    setInputMode(viewport.getInputMode())
  }, [attachViewport, duration, spawnTarget])

  const chooseDuration = useCallback((next: Duration) => {
    durationRef.current = next
    setDuration(next)
    setRemainingMs(next * 1000)
  }, [])

  const exit = useCallback(() => {
    if (phaseRef.current === 'running') finish()
    viewportRef.current?.dispose()
    viewportRef.current = null
    onExit()
  }, [finish, onExit])

  // Esc ends the run (the browser also uses Esc to leave pointer lock).
  useEffect(() => {
    function onKey(e: KeyboardEvent): void {
      if (e.code === 'Escape' && phaseRef.current === 'running') finish()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [finish])

  // Losing pointer lock (alt-tab, Esc) ends the run rather than letting the
  // clock run on unseen.
  useEffect(() => {
    function onLockChange(): void {
      if (phaseRef.current === 'running' && document.pointerLockElement === null) finish()
    }
    document.addEventListener('pointerlockchange', onLockChange)
    return () => document.removeEventListener('pointerlockchange', onLockChange)
  }, [finish])

  useEffect(() => {
    return () => {
      viewportRef.current?.dispose()
      viewportRef.current = null
      phaseRef.current = 'idle'
    }
  }, [])

  const accuracy = accuracyOf(stats)
  const progress = duration > 0 ? Math.max(0, Math.min(1, remainingMs / (duration * 1000))) : 0
  const combo = Math.min(stats.streak, 10)

  return (
    <div className={`range-flow range-flow--${phase}`}>
      <div ref={containerRef} className="range-viewport" />

      {phase === 'running' && (
        <>
          <div className="range-progress" aria-hidden="true">
            <div style={{ width: `${progress * 100}%` }} />
          </div>
          <div className="range-hud">
            <header className="range-hud-top">
              <div className="range-brand">
                <span className="range-brand-mark" aria-hidden="true" />
                <span className="range-brand-name">Range</span>
                <span className="range-brand-sub">Flick</span>
              </div>
              <div className="range-clock">
                <span>Remaining</span>
                <strong className={`range-timer${remainingMs <= 10_000 ? ' is-critical' : ''}`}>
                  {formatClock(remainingMs)}
                </strong>
              </div>
              <button type="button" className="range-quit" onClick={exit}>
                Exit
              </button>
            </header>

            <div className="range-hud-bottom">
              <div className="range-stat-rail">
                <div className="range-hud-stat">
                  <span>Accuracy</span>
                  <strong className="numeral">{accuracy === null ? '—' : `${accuracy}%`}</strong>
                </div>
                <div className="range-hud-stat">
                  <span>Headshots</span>
                  <strong className="numeral">{stats.headshots}</strong>
                </div>
                <div className="range-hud-stat">
                  <span>Shots</span>
                  <strong className="numeral">{stats.shots}</strong>
                </div>
                <div className="range-hud-stat">
                  <span>Best streak</span>
                  <strong className="numeral">{stats.bestStreak}</strong>
                </div>
              </div>
              <div className="range-score">
                <span className="range-score-label">Score</span>
                <strong className="range-score-value numeral">{stats.score.toLocaleString()}</strong>
                <span className="range-score-best">PB {best.toLocaleString()}</span>
              </div>
            </div>

            <div className={`range-combo${combo > 0 ? ' is-live' : ''}`}>
              <span className="range-combo-label">Streak</span>
              <div className="range-combo-track">
                <i style={{ width: `${(combo / 10) * 100}%` }} />
              </div>
              <b className="numeral">×{stats.streak}</b>
            </div>

            {feedback !== null && (
              <div
                key={feedback.id}
                className={`range-feedback range-feedback--${feedback.kind}`}
                aria-live="polite"
              >
                <strong>
                  {feedback.kind === 'head' ? 'Headshot' : feedback.kind === 'hit' ? 'Hit' : 'Miss'}
                </strong>
                {feedback.points > 0 && <span>+{feedback.points}</span>}
              </div>
            )}
          </div>
          <p className="range-input-note">
            {inputMode === 'raw'
              ? 'Raw input'
              : inputMode === 'adjusted'
                ? 'OS-adjusted input — this run is practice only'
                : 'Click to capture the mouse · Esc ends the run'}
          </p>
        </>
      )}

      {phase === 'idle' && (
        <div className="range-overlay">
          <div className="range-card">
            <p className="range-eyebrow">Play mode</p>
            <h1 className="range-title">The Range</h1>
            <p className="range-lede">
              Endless front-facing targets. Hit one and the next appears where you are already aiming — no waiting, no
              hidden respawn. Warm up, chase a streak, then take that feel into a measurement stage.
            </p>
            <div className="range-durations" role="group" aria-label="Session length">
              {DURATIONS.map((option) => (
                <button
                  key={option}
                  type="button"
                  className={`range-duration${option === duration ? ' is-selected' : ''}`}
                  aria-pressed={option === duration}
                  onClick={() => chooseDuration(option)}
                >
                  <strong className="numeral">{option}s</strong>
                  <span>{option === 30 ? 'Quick warm-up' : option === 60 ? 'Standard run' : 'Full session'}</span>
                </button>
              ))}
            </div>
            <div className="range-card-footer">
              <p className="range-best">
                Personal best <strong className="numeral">{readBest(duration).toLocaleString()}</strong>
              </p>
              <div className="range-actions">
                <button type="button" className="range-primary" onClick={() => void start()}>
                  Enter the range
                </button>
                <button type="button" className="range-secondary" onClick={exit}>
                  Back
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {phase === 'over' && (
        <div className="range-overlay">
          <div className="range-card range-card--results">
            <p className="range-eyebrow">Run ended</p>
            <h1 className="range-title">
              <span className="numeral">{stats.score.toLocaleString()}</span>
            </h1>
            <p className="range-lede">
              {newBest ? 'New personal best for this length.' : `Personal best for ${duration}s: ${best.toLocaleString()}.`}
            </p>
            <div className="range-result-grid">
              <div>
                <span>Accuracy</span>
                <strong className="numeral">{accuracy === null ? '—' : `${accuracy}%`}</strong>
              </div>
              <div>
                <span>Hits</span>
                <strong className="numeral">{stats.hits}</strong>
              </div>
              <div>
                <span>Headshots</span>
                <strong className="numeral">{stats.headshots}</strong>
              </div>
              <div>
                <span>Best streak</span>
                <strong className="numeral">{stats.bestStreak}</strong>
              </div>
            </div>
            <div className="range-actions">
              <button type="button" className="range-primary" onClick={() => void start()}>
                Run it again
              </button>
              <button
                type="button"
                className="range-secondary"
                onClick={() => {
                  phaseRef.current = 'idle'
                  setPhase('idle')
                  setStats({ ...EMPTY_STATS })
                }}
              >
                Change length
              </button>
              <button type="button" className="range-secondary" onClick={exit}>
                Back to home
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
