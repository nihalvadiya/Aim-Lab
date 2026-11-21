/**
 * Tracking-based sensitivity fit (2D, time-on-target).
 *
 * The target follows a smooth Lissajous path — horizontal x(t) = A·sin(ωt),
 * vertical y(t) = B·sin(r·ωt) around head height — so it moves left, right,
 * up, down and diagonally without repeating, with continuous velocity and
 * acceleration (no teleporting, no instant reversals). ω = v/A, so `speedMps`
 * is the peak horizontal speed.
 *
 * The player's aim (yaw and pitch) is recorded while they track it. Valorant
 * applies one sensitivity to both axes, so replaying the recorded aim at a
 * candidate gain g —
 *   yaw'(t)   = g · yaw(t)                      (spawn yaw is 0)
 *   pitch'(t) = p0 + g · (pitch(t) − p0)        (p0 = spawn pitch)
 * — reproduces exactly what the same hand movement would have produced at
 * sensitivity × g. For each g the fit measures the share of time the replayed
 * crosshair is INSIDE the target's true angular outline (time on target), and
 * picks the g that maximises it; near-ties (within TIE_PTS) go to the lowest
 * angular RMS error, which is the smoother objective.
 *
 * Honest limits, stated where the result is shown: tracking is closed-loop —
 * the player corrects against what they see — so the replay understates how
 * far off a sensitivity is (the estimate is biased toward "keep"). It is an
 * ESTIMATE; the blind A/B stage validates it.
 *
 * Pure: no DOM, no I/O, no dates. All arithmetic lives here, never in the LLM.
 */
import { EYE_HEIGHT_M } from './hitboxes'
import { targetCenterHeightM } from './placement'
import { cmPer360, settingForCm360 } from './sensitivity'
import type { TrackingSampleWindow } from './tracking'
import { targetHalfExtentM } from './targets'

export const FIT_GAIN_MIN = 0.6
export const FIT_GAIN_MAX = 1.6
export const FIT_GAIN_STEP = 0.01
/** Below this many samples across all windows the fit refuses to guess. */
export const FIT_MIN_SAMPLES = 120
/** Gains whose time on target is within this many points of the best are ties. */
export const FIT_TIE_PTS = 0.5
/** |gain − 1| at or below this is reported as "keep your sensitivity". */
export const FIT_KEEP_BAND = 0.03
/** Longest gap a single sample may weigh, ms (a stalled stream cannot dominate). */
export const FIT_MAX_GAP_MS = 50
/** Reaction-lag search range and step, ms. */
export const FIT_LAG_MAX_MS = 300
export const FIT_LAG_STEP_MS = 10

const DEG = 180 / Math.PI

/** The motion one tracking window follows. */
export interface FitPath {
  /** Peak horizontal speed, m/s. */
  readonly speedMps: number
  /** Horizontal distance to the target lane, m. */
  readonly distanceM: number
  /** Horizontal amplitude A, m. */
  readonly halfWidthM: number
  /** Vertical amplitude B around head height, m (0 = horizontal only). */
  readonly halfHeightM: number
  /** Vertical/horizontal frequency ratio r (an uneven value avoids repeats). */
  readonly verticalRatio: number
}

export interface TrackingFitWindow extends FitPath {
  readonly spawnTMs: number
  readonly endTMs: number
  readonly targetScale: number
  readonly samples: TrackingSampleWindow
}

export interface TrackingFitInput {
  readonly windows: readonly TrackingFitWindow[]
  readonly currentSens: number
  readonly dpi: number
}

export type TrackingFitConfidence = 'high' | 'medium' | 'low'
/** What the fit says to do with the in-game sensitivity. */
export type TrackingFitDirection = 'raise' | 'lower' | 'keep'

export interface FitWindowMetrics {
  readonly sampleCount: number
  readonly durationMs: number
  /** % of the window the crosshair was inside the target (at the current sens). */
  readonly timeOnTargetPct: number
  readonly rmsErrorDeg: number
  readonly meanAbsErrorDeg: number
}

export interface FitCurvePoint {
  readonly gain: number
  readonly timeOnTargetPct: number
}

export interface TrackingFitResult {
  /** Multiplier on the recorded aim that keeps the crosshair on target longest. */
  readonly gain: number
  /** Same fit using only horizontal / only vertical error (diagnostic). */
  readonly horizontalGain: number
  readonly verticalGain: number
  readonly direction: TrackingFitDirection
  /** Sensitivity the gain implies, at the recommended DPI (Valorant 3-decimal). */
  readonly candidateSens: number
  readonly candidateCm360: number
  readonly recommendedDpi: number
  readonly currentCm360: number
  readonly edpi: number
  /** Time on target at the current sensitivity, %. */
  readonly timeOnTargetPct: number
  /** Time on target the replay predicts at the fitted gain, %. */
  readonly bestTimeOnTargetPct: number
  /** bestTimeOnTargetPct − timeOnTargetPct, percentage points. */
  readonly onTargetGainPts: number
  /** How sharply the curve peaks: best minus the mean at gain ± 0.15, points. */
  readonly peakProminencePts: number
  readonly rmsErrorDeg: number
  /** Relative RMS error reduction at the fitted gain, %. */
  readonly improvementPct: number
  /** Delay between the target's motion and the aim's, ms (null if aim never moved). */
  readonly reactionLagMs: number | null
  readonly confidence: TrackingFitConfidence
  readonly sampleCount: number
  readonly windows: readonly FitWindowMetrics[]
  /** Time on target across gains 0.60–1.60 in 0.05 steps (for charts/LLM). */
  readonly curve: readonly FitCurvePoint[]
}

function assertPositive(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${name} must be a positive finite number`)
}

function assertNonNegative(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0) throw new RangeError(`${name} must be a non-negative finite number`)
}

function validatePath(path: FitPath, name: string): void {
  assertPositive(path.speedMps, `${name}.speedMps`)
  assertPositive(path.distanceM, `${name}.distanceM`)
  assertPositive(path.halfWidthM, `${name}.halfWidthM`)
  assertNonNegative(path.halfHeightM, `${name}.halfHeightM`)
  assertPositive(path.verticalRatio, `${name}.verticalRatio`)
}

/** Horizontal target offset from the lane centre at `elapsedMs`, m. */
export function fitTargetXM(elapsedMs: number, path: FitPath): number {
  const omega = path.speedMps / path.halfWidthM
  return path.halfWidthM * Math.sin((omega * elapsedMs) / 1000)
}

/** Vertical target offset from head height at `elapsedMs`, m. */
export function fitTargetYM(elapsedMs: number, path: FitPath): number {
  const omega = path.speedMps / path.halfWidthM
  return path.halfHeightM * Math.sin((path.verticalRatio * omega * elapsedMs) / 1000)
}

/** Target centre yaw from the eye (+ right), degrees. */
export function fitTargetYawDeg(elapsedMs: number, path: FitPath): number {
  return Math.atan2(fitTargetXM(elapsedMs, path), path.distanceM) * DEG
}

/** Target centre pitch from the eye (+ up), degrees. */
export function fitTargetPitchDeg(elapsedMs: number, path: FitPath): number {
  const x = fitTargetXM(elapsedMs, path)
  const yRel = targetCenterHeightM() + fitTargetYM(elapsedMs, path) - EYE_HEIGHT_M
  return Math.atan2(yRel, Math.hypot(x, path.distanceM)) * DEG
}

/** Exact great-circle angle between two view directions, degrees. */
function angleBetweenDeg(yaw1: number, pitch1: number, yaw2: number, pitch2: number): number {
  const p1 = pitch1 / DEG
  const p2 = pitch2 / DEG
  const c = Math.sin(p1) * Math.sin(p2) + Math.cos(p1) * Math.cos(p2) * Math.cos((yaw2 - yaw1) / DEG)
  // Float rounding can push c just past ±1; acos is only defined on [-1, 1].
  return Math.acos(Math.min(1, Math.max(-1, c))) * DEG
}

/** Per-sample arrays precomputed once; only the aim is rescaled per gain. */
interface Prepared {
  readonly n: number
  readonly weightMs: Float64Array
  readonly targetYaw: Float64Array
  readonly targetPitch: Float64Array
  readonly radiusDeg: Float64Array
  readonly aimYaw: Float64Array
  readonly aimPitch: Float64Array
  readonly spawnPitch: Float64Array
  readonly window: Int32Array
  readonly elapsedMs: Float64Array
}

function prepare(windows: readonly TrackingFitWindow[]): Prepared {
  let n = 0
  for (const w of windows) n += w.samples.count
  const p: Prepared = {
    n,
    weightMs: new Float64Array(n),
    targetYaw: new Float64Array(n),
    targetPitch: new Float64Array(n),
    radiusDeg: new Float64Array(n),
    aimYaw: new Float64Array(n),
    aimPitch: new Float64Array(n),
    spawnPitch: new Float64Array(n),
    window: new Int32Array(n),
    elapsedMs: new Float64Array(n)
  }
  let k = 0
  windows.forEach((w, wi) => {
    const halfExtent = targetHalfExtentM(w.targetScale)
    const centerY = targetCenterHeightM()
    const p0 = fitTargetPitchDeg(0, w)
    const count = w.samples.count
    for (let i = 0; i < count; i++, k++) {
      const t = w.samples.tMs[i] as number
      const next = i + 1 < count ? (w.samples.tMs[i + 1] as number) : w.endTMs
      const elapsed = t - w.spawnTMs
      const x = fitTargetXM(elapsed, w)
      const yRel = centerY + fitTargetYM(elapsed, w) - EYE_HEIGHT_M
      const slant = Math.sqrt(x * x + yRel * yRel + w.distanceM * w.distanceM)
      p.weightMs[k] = Math.min(Math.max(0, next - t), FIT_MAX_GAP_MS)
      p.targetYaw[k] = Math.atan2(x, w.distanceM) * DEG
      p.targetPitch[k] = Math.atan2(yRel, Math.hypot(x, w.distanceM)) * DEG
      p.radiusDeg[k] = Math.atan(halfExtent / slant) * DEG
      p.aimYaw[k] = w.samples.yawDeg[i] as number
      p.aimPitch[k] = w.samples.pitchDeg[i] as number
      p.spawnPitch[k] = p0
      p.window[k] = wi
      p.elapsedMs[k] = elapsed
    }
  })
  return p
}

interface Score {
  readonly onTargetPct: number
  readonly rmsDeg: number
  readonly meanAbsDeg: number
  readonly weightMs: number
}

type Axis = 'both' | 'yaw' | 'pitch'

function score(p: Prepared, gain: number, axis: Axis = 'both', windowIndex = -1): Score {
  let on = 0
  let sq = 0
  let abs = 0
  let weight = 0
  for (let k = 0; k < p.n; k++) {
    if (windowIndex >= 0 && p.window[k] !== windowIndex) continue
    const w = p.weightMs[k] as number
    if (w <= 0) continue
    const yaw = gain * (p.aimYaw[k] as number)
    const p0 = p.spawnPitch[k] as number
    const pitch = p0 + gain * ((p.aimPitch[k] as number) - p0)
    let err: number
    if (axis === 'yaw') err = Math.abs(yaw - (p.targetYaw[k] as number))
    else if (axis === 'pitch') err = Math.abs(pitch - (p.targetPitch[k] as number))
    else err = angleBetweenDeg(yaw, pitch, p.targetYaw[k] as number, p.targetPitch[k] as number)
    if (err <= (p.radiusDeg[k] as number)) on += w
    sq += w * err * err
    abs += w * err
    weight += w
  }
  if (weight === 0) return { onTargetPct: 0, rmsDeg: Number.POSITIVE_INFINITY, meanAbsDeg: Number.POSITIVE_INFINITY, weightMs: 0 }
  return { onTargetPct: (on / weight) * 100, rmsDeg: Math.sqrt(sq / weight), meanAbsDeg: abs / weight, weightMs: weight }
}

function gainGrid(): number[] {
  const out: number[] = []
  const steps = Math.round((FIT_GAIN_MAX - FIT_GAIN_MIN) / FIT_GAIN_STEP)
  for (let i = 0; i <= steps; i++) out.push(Math.round((FIT_GAIN_MIN + i * FIT_GAIN_STEP) * 100) / 100)
  return out
}

/** Best gain by time on target; near-ties resolved by the lowest RMS error. */
function bestGainFor(p: Prepared, axis: Axis): { gain: number; score: Score; byGain: Map<number, Score> } {
  const byGain = new Map<number, Score>()
  let topOn = Number.NEGATIVE_INFINITY
  for (const g of gainGrid()) {
    const s = score(p, g, axis)
    byGain.set(g, s)
    if (s.onTargetPct > topOn) topOn = s.onTargetPct
  }
  let bestG = 1
  let bestS = byGain.get(1) as Score
  let bestRms = Number.POSITIVE_INFINITY
  for (const [g, s] of byGain) {
    if (s.onTargetPct >= topOn - FIT_TIE_PTS && s.rmsDeg < bestRms) {
      bestRms = s.rmsDeg
      bestG = g
      bestS = s
    }
  }
  return { gain: bestG, score: bestS, byGain }
}

/** Delay τ (ms) that best aligns the aim with the target path at `gain`. */
function reactionLagMs(p: Prepared, windows: readonly TrackingFitWindow[], gain: number): number | null {
  // A crosshair that never moves has no lag to measure.
  let minYaw = Number.POSITIVE_INFINITY
  let maxYaw = Number.NEGATIVE_INFINITY
  for (let k = 0; k < p.n; k++) {
    const v = p.aimYaw[k] as number
    if (v < minYaw) minYaw = v
    if (v > maxYaw) maxYaw = v
  }
  if (!(maxYaw - minYaw > 0.5)) return null
  let bestLag = 0
  let bestErr = Number.POSITIVE_INFINITY
  for (let lag = 0; lag <= FIT_LAG_MAX_MS; lag += FIT_LAG_STEP_MS) {
    let sq = 0
    let weight = 0
    for (let k = 0; k < p.n; k++) {
      const w = p.weightMs[k] as number
      if (w <= 0) continue
      const path = windows[p.window[k] as number] as TrackingFitWindow
      const t = (p.elapsedMs[k] as number) - lag
      const yawT = fitTargetYawDeg(t, path)
      const pitchT = fitTargetPitchDeg(t, path)
      const p0 = p.spawnPitch[k] as number
      const err = angleBetweenDeg(gain * (p.aimYaw[k] as number), p0 + gain * ((p.aimPitch[k] as number) - p0), yawT, pitchT)
      sq += w * err * err
      weight += w
    }
    const rms = Math.sqrt(sq / weight)
    if (rms < bestErr) {
      bestErr = rms
      bestLag = lag
    }
  }
  return bestLag
}

/**
 * Estimate the sensitivity that keeps the crosshair on a moving target
 * longest. Throws when the data cannot support a fit rather than returning a
 * fabricated number (the UI shows "not enough tracking data").
 */
export function estimateTrackingFit(input: TrackingFitInput): TrackingFitResult {
  assertPositive(input.currentSens, 'currentSens')
  if (!Number.isInteger(input.dpi)) throw new RangeError('dpi must be an integer')
  assertPositive(input.dpi, 'dpi')
  if (input.windows.length === 0) throw new RangeError('at least one tracking window is required')
  input.windows.forEach((w, i) => {
    validatePath(w, `windows[${i}]`)
    assertPositive(w.targetScale, `windows[${i}].targetScale`)
    if (w.endTMs <= w.spawnTMs) throw new RangeError(`windows[${i}].endTMs must be after spawnTMs`)
  })
  const p = prepare(input.windows)
  if (p.n < FIT_MIN_SAMPLES) {
    throw new RangeError(`tracking fit needs at least ${FIT_MIN_SAMPLES} samples (got ${p.n})`)
  }

  const current = score(p, 1)
  if (current.weightMs === 0) throw new RangeError('tracking samples carry no time (stalled input stream)')
  const both = bestGainFor(p, 'both')
  const gain = both.gain
  const best = both.score
  const horizontalGain = bestGainFor(p, 'yaw').gain
  const verticalGain = input.windows.some((w) => w.halfHeightM > 0) ? bestGainFor(p, 'pitch').gain : gain

  const around = (g: number): number => {
    const clamped = Math.round(Math.min(FIT_GAIN_MAX, Math.max(FIT_GAIN_MIN, g)) * 100) / 100
    return (both.byGain.get(clamped) as Score).onTargetPct
  }
  const peakProminencePts = best.onTargetPct - (around(gain - 0.15) + around(gain + 0.15)) / 2
  const clampedEdge = gain === FIT_GAIN_MIN || gain === FIT_GAIN_MAX
  const confidence: TrackingFitConfidence = clampedEdge
    ? 'low'
    : peakProminencePts >= 6 && p.n >= 600
      ? 'high'
      : peakProminencePts >= 2.5 && p.n >= 300
        ? 'medium'
        : 'low'
  const direction: TrackingFitDirection =
    Math.abs(gain - 1) <= FIT_KEEP_BAND ? 'keep' : gain > 1 ? 'raise' : 'lower'

  // Sens × g moves the crosshair g times as far per count, so cm/360 ÷ g.
  const currentCm360 = cmPer360(input.dpi, input.currentSens)
  const candidateCm360 = currentCm360 / gain
  const chosen = settingForCm360(candidateCm360, input.dpi)

  const windows: FitWindowMetrics[] = input.windows.map((w, wi) => {
    const s = score(p, 1, 'both', wi)
    // A window whose stream stalled carries no time; report zeros, not Infinity.
    const timed = s.weightMs > 0
    return {
      sampleCount: w.samples.count,
      durationMs: s.weightMs,
      timeOnTargetPct: s.onTargetPct,
      rmsErrorDeg: timed ? s.rmsDeg : 0,
      meanAbsErrorDeg: timed ? s.meanAbsDeg : 0
    }
  })
  const curve: FitCurvePoint[] = []
  for (let g = FIT_GAIN_MIN; g <= FIT_GAIN_MAX + 1e-9; g += 0.05) {
    const key = Math.round(g * 100) / 100
    curve.push({ gain: key, timeOnTargetPct: (both.byGain.get(key) as Score).onTargetPct })
  }

  return {
    gain,
    horizontalGain,
    verticalGain,
    direction,
    candidateSens: chosen.sens,
    candidateCm360,
    recommendedDpi: chosen.dpi,
    currentCm360,
    edpi: chosen.dpi * chosen.sens,
    timeOnTargetPct: current.onTargetPct,
    bestTimeOnTargetPct: best.onTargetPct,
    onTargetGainPts: best.onTargetPct - current.onTargetPct,
    peakProminencePts,
    rmsErrorDeg: current.rmsDeg,
    // Floor the denominator: an exactly-zero error would otherwise divide by zero.
    improvementPct: ((current.rmsDeg - best.rmsDeg) / Math.max(current.rmsDeg, 1e-12)) * 100,
    reactionLagMs: reactionLagMs(p, input.windows, gain),
    confidence,
    sampleCount: p.n,
    windows,
    curve
  }
}
