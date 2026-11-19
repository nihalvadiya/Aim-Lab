/**
 * Stages 3–4 tracking: the target paths and the per-tracking metric set
 * (PART B 6 Stages 3–4, PART B 7 "per tracking trial"; A.2 item 15 defaults).
 *
 * Paths: Stage 3 is a triangle wave (constant speed, instant reversals at
 * +/-halfWidth); Stage 4 runs to each bound, decelerates linearly to a full
 * stop over `stopMs`, holds `holdMs`, then reverses. The rendered bot and
 * every metric use the same pure path function, so the aim error is measured
 * against the target's true position at the input sample's own timestamp —
 * never against a rendered frame.
 *
 * Metrics, in the spec's terms:
 * - time-on-target %: time-weighted fraction of the window whose angular
 *   error is inside the head radius (configurable factor);
 * - mean and RMS angular error, time-weighted the same way;
 * - phase lag (ms) from the cross-correlation of aim horizontal velocity and
 *   target horizontal velocity, searched up to `maxLagMs`; positive means the
 *   aim follows the target (lag), and the peak correlation is reported with
 *   it;
 * - reversal overshoot: after each target reversal, how far the aim remains
 *   ahead of the reversed target in the pre-reversal direction, averaged over
 *   reversals in the window (reversal instants come from the motion path, so
 *   a Stage 4 stop is not treated as a reversal);
 * - jerk-based smoothness: mean absolute angular jerk of the aim (lower is
 *   smoother), from a uniform resample;
 * - tremor-band jitter: RMS of the aim angular velocity after an 8-12 Hz
 *   band-pass (RBJ biquad) and a filter warm-up, in deg/s;
 * - fireHeldPct: time-weighted fraction of the window the trigger was held
 *   (B6's "hold fire for fixed windows"), from the session's trigger
 *   intervals.
 *
 * All constants are injected (tracking.json / stage4.json); this module has
 * no hidden tuning. Pure: no DOM, no I/O, no dates.
 */
import { angularDistanceDeg } from './flick'

/**
 * Target motion inside a tracking window. `linear` is the Stage 3 triangle
 * strafe; `strafe-stop` is the Stage 4 pattern: run, decelerate to a full
 * stop over `stopMs`, hold for `holdMs`, then reverse. Both paths are pure
 * functions of elapsed time and are shared by rendering and scoring.
 */
export interface StrafeStopSettings {
  readonly stopMs: number
  readonly holdMs: number
  /**
   * Linear pull-away from rest to full speed after each hold (ms). Omitted or
   * 0 keeps the legacy instant departure. A positive value removes the last
   * infinite-acceleration step from the path: velocity is then continuous
   * everywhere (rest → accelerate → cruise → brake → rest), which is how a
   * real counter-strafing player moves.
   */
  readonly accelMs?: number
}

export type TrackingMotion =
  | { readonly kind: 'linear' }
  | ({ readonly kind: 'strafe-stop' } & StrafeStopSettings)
  /**
   * Smooth sinusoidal strafe: x(t) = A sin(ωt), with ω chosen so the peak
   * lateral speed equals `speedMps`. Unlike the triangle path, position,
   * velocity and acceleration are continuous everywhere — there is no
   * instantaneous reversal, so the target's motion is physically realisable
   * and a player is never asked to track an infinite acceleration spike.
   */
  | { readonly kind: 'smooth' }

export interface TrackingCondition {
  readonly speedMps: number
  readonly distanceM: number
  /** Omitted = Stage 3's linear triangle. */
  readonly motion?: TrackingMotion
}

/** Recorded aim stream for one fixed window. */
export interface TrackingSampleWindow {
  readonly count: number
  readonly tMs: Float64Array
  readonly yawDeg: Float64Array
  readonly pitchDeg: Float64Array
}

/** Trigger-held interval in the same `performance.now()` timebase. */
export interface FireInterval {
  readonly startMs: number
  readonly endMs: number
}

export interface TrackingMetricsConfig {
  readonly onTargetRadiusFactor: number
  readonly maxGapMs: number
  readonly resampleHz: number
  readonly maxLagMs: number
  readonly reversalWindowMs: number
  readonly tremorLowHz: number
  readonly tremorHighHz: number
  readonly tremorWarmupMs: number
}

export interface TrackingMetricInput {
  readonly samples: TrackingSampleWindow
  readonly condition: TrackingCondition
  readonly spawnTMs: number
  readonly endTMs: number
  /** Pitch of the head centre at this distance (constant over the window). */
  readonly targetPitchDeg: number
  /** Angular head radius in degrees at this distance and scale. */
  readonly targetRadiusDeg: number
  readonly halfWidthM: number
  readonly fireIntervals: readonly FireInterval[]
  readonly config: TrackingMetricsConfig
}

export interface TrackingMetrics {
  readonly sampleCount: number
  readonly durationMs: number
  /** Time actually weighted after gap clamping (missed input time excluded). */
  readonly weightedDurationMs: number
  readonly timeOnTargetPct: number
  readonly meanAbsErrorDeg: number
  readonly rmsErrorDeg: number
  /** Greatest cross-correlation of aim and target velocity; null if degenerate. */
  readonly phaseLagMs: number | null
  readonly phaseCorrelation: number | null
  readonly reversalOvershootDeg: number | null
  readonly reversalCount: number
  readonly meanAbsJerkDegPerSec3: number
  readonly jerkSampleCount: number
  readonly tremorJitterDegPerSec: number
  readonly fireHeldPct: number
}

function assertFinite(value: number, name: string): void {
  if (!Number.isFinite(value)) throw new RangeError(`${name} must be a finite number`)
}

function assertPositive(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${name} must be a positive finite number`)
}

function assertNonNegative(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative finite number`)
  }
}

function validateMetricsConfig(config: TrackingMetricsConfig): void {
  assertPositive(config.onTargetRadiusFactor, 'config.onTargetRadiusFactor')
  assertPositive(config.maxGapMs, 'config.maxGapMs')
  assertPositive(config.resampleHz, 'config.resampleHz')
  assertNonNegative(config.maxLagMs, 'config.maxLagMs')
  assertPositive(config.reversalWindowMs, 'config.reversalWindowMs')
  assertPositive(config.tremorLowHz, 'config.tremorLowHz')
  assertPositive(config.tremorHighHz, 'config.tremorHighHz')
  if (config.tremorHighHz <= config.tremorLowHz) {
    throw new RangeError('config.tremorHighHz must exceed config.tremorLowHz')
  }
  if (config.tremorHighHz >= config.resampleHz / 2) {
    throw new RangeError('config.tremorHighHz must be below the resample Nyquist frequency')
  }
  assertNonNegative(config.tremorWarmupMs, 'config.tremorWarmupMs')
}

/**
 * Lateral position (m) of the linear strafe at `elapsedMs` after the window
 * starts. Starts at -halfWidth, moves at `speedMps`, reverses instantly at
 * +halfWidth and -halfWidth. Validated rather than clamped: a bad plan is a
 * bug, not a measurement.
 */
export function triangularPositionM(elapsedMs: number, speedMps: number, halfWidthM: number): number {
  assertNonNegative(elapsedMs, 'elapsedMs')
  assertPositive(speedMps, 'speedMps')
  assertPositive(halfWidthM, 'halfWidthM')
  const periodM = 4 * halfWidthM
  const travelledM = (speedMps * elapsedMs) / 1000
  const u = travelledM % periodM
  return u <= 2 * halfWidthM ? -halfWidthM + u : 3 * halfWidthM - u
}

/** Angular frequency (rad/s) of the smooth strafe with a given peak speed. */
export function smoothOmegaRadPerSec(speedMps: number, halfWidthM: number): number {
  assertPositive(speedMps, 'speedMps')
  assertPositive(halfWidthM, 'halfWidthM')
  return speedMps / halfWidthM
}

/**
 * Smooth strafe position (m): x(t) = A sin(ωt), starting at the centre and
 * moving right. `speedMps` is the PEAK lateral speed; the peak acceleration is
 * speed² / A, so a wider strafe at the same peak speed is gentler. C∞, with no
 * reversal discontinuity — the physically correct path for tracking.
 */
export function smoothPositionM(elapsedMs: number, speedMps: number, halfWidthM: number): number {
  assertNonNegative(elapsedMs, 'elapsedMs')
  return halfWidthM * Math.sin(smoothOmegaRadPerSec(speedMps, halfWidthM) * (elapsedMs / 1000))
}

/** Analytic lateral velocity (m/s) of the smooth strafe at `elapsedMs`. */
export function smoothVelocityMps(elapsedMs: number, speedMps: number, halfWidthM: number): number {
  assertNonNegative(elapsedMs, 'elapsedMs')
  const omega = smoothOmegaRadPerSec(speedMps, halfWidthM)
  return speedMps * Math.cos(omega * (elapsedMs / 1000))
}

/** Analytic lateral acceleration (m/s²) of the smooth strafe at `elapsedMs`. */
export function smoothAccelerationMps2(elapsedMs: number, speedMps: number, halfWidthM: number): number {
  assertNonNegative(elapsedMs, 'elapsedMs')
  const omega = smoothOmegaRadPerSec(speedMps, halfWidthM)
  return -speedMps * omega * Math.sin(omega * (elapsedMs / 1000))
}

/**
 * Stage 4 strafe-stop position (m): start at -halfWidth, run to the far bound,
 * decelerate linearly to rest over exactly `stopMs` (a counter-strafe), hold
 * `holdMs`, then run back. Bounds are reached exactly, so the target never
 * overshoots its strafe limits. The deceleration distance must leave a
 * positive run phase.
 */
export function strafeStopTiming(
  speedMps: number,
  halfWidthM: number,
  stopMs: number,
  holdMs: number,
  accelMs = 0
): { readonly runMs: number; readonly traverseMs: number } {
  assertPositive(speedMps, 'speedMps')
  assertPositive(halfWidthM, 'halfWidthM')
  assertPositive(stopMs, 'stopMs')
  assertNonNegative(holdMs, 'holdMs')
  assertNonNegative(accelMs, 'accelMs')
  const decelM = (speedMps * stopMs) / 2000
  const accelM = (speedMps * accelMs) / 2000
  if (decelM + accelM >= 2 * halfWidthM || decelM >= halfWidthM) {
    throw new RangeError('stopMs is too long to reach the strafe bound')
  }
  const runMs = ((2 * halfWidthM - decelM - accelM) / speedMps) * 1000
  return { runMs, traverseMs: accelMs + runMs + stopMs + holdMs }
}

export function strafeStopPositionM(
  elapsedMs: number,
  speedMps: number,
  halfWidthM: number,
  stopMs: number,
  holdMs: number,
  accelMs = 0
): number {
  assertNonNegative(elapsedMs, 'elapsedMs')
  const { runMs, traverseMs } = strafeStopTiming(speedMps, halfWidthM, stopMs, holdMs, accelMs)
  const cycleMs = 2 * traverseMs
  const u = elapsedMs % cycleMs
  const dir = u < traverseMs ? 1 : -1
  const startM = dir === 1 ? -halfWidthM : halfWidthM
  const localMs = dir === 1 ? u : u - traverseMs
  // Pull-away: x = v·t²/(2·T) covers v·T/2 over the accel phase.
  if (accelMs > 0 && localMs <= accelMs) return startM + (dir * speedMps * localMs * localMs) / (2000 * accelMs)
  const accelM = (speedMps * accelMs) / 2000
  const cruiseLocalMs = localMs - accelMs
  if (cruiseLocalMs <= runMs) return startM + dir * (accelM + (speedMps * cruiseLocalMs) / 1000)
  const runEndM = startM + dir * (accelM + (speedMps * runMs) / 1000)
  const stopLocalMs = cruiseLocalMs - runMs
  if (stopLocalMs <= stopMs) {
    const f = stopLocalMs / stopMs
    return runEndM + dir * ((speedMps * stopMs) / 1000) * (f - 0.5 * f * f)
  }
  return dir * halfWidthM
}

/** Lateral target position for a condition's motion at `elapsedMs`. */
export function trackingPositionM(
  elapsedMs: number,
  speedMps: number,
  halfWidthM: number,
  motion: TrackingMotion = { kind: 'linear' }
): number {
  switch (motion.kind) {
    case 'linear':
      return triangularPositionM(elapsedMs, speedMps, halfWidthM)
    case 'smooth':
      return smoothPositionM(elapsedMs, speedMps, halfWidthM)
    case 'strafe-stop':
      return strafeStopPositionM(elapsedMs, speedMps, halfWidthM, motion.stopMs, motion.holdMs, motion.accelMs ?? 0)
    default:
      throw new RangeError(`unknown tracking motion "${String((motion as { kind?: unknown }).kind)}"`)
  }
}

/** Target head-centre yaw (degrees, + right) at `elapsedMs` into the window. */
export function trackingTargetYawDeg(
  elapsedMs: number,
  condition: TrackingCondition,
  halfWidthM: number
): number {
  assertPositive(condition.distanceM, 'condition.distanceM')
  const x = trackingPositionM(elapsedMs, condition.speedMps, halfWidthM, condition.motion)
  return (Math.atan2(x, condition.distanceM) * 180) / Math.PI
}

/**
 * Instants (ms from window start) at which the target reverses direction.
 * Both paths reverse at the end of a completed traverse; the direction before
 * the first reversal is always +x, alternating thereafter. Stage 4's stops do
 * not reverse direction by themselves — the stop is followed by a hold, and
 * the reversal happens when the target leaves the hold.
 */
export function trackingReversalTimesMs(
  durationMs: number,
  condition: TrackingCondition,
  halfWidthM: number
): number[] {
  assertNonNegative(durationMs, 'durationMs')
  assertPositive(condition.speedMps, 'condition.speedMps')
  assertPositive(condition.distanceM, 'condition.distanceM')
  assertPositive(halfWidthM, 'halfWidthM')
  const motion = condition.motion ?? { kind: 'linear' }
  let periodMs: number
  if (motion.kind === 'linear') {
    periodMs = ((2 * halfWidthM) / condition.speedMps) * 1000
  } else if (motion.kind === 'smooth') {
    // Reversals happen at the sine peaks: t = (π/2 + kπ)/ω.
    const omega = smoothOmegaRadPerSec(condition.speedMps, halfWidthM)
    const times: number[] = []
    for (let k = 0; ; k++) {
      const t = ((Math.PI / 2 + k * Math.PI) / omega) * 1000
      if (t >= durationMs) break
      times.push(t)
    }
    return times
  } else if (motion.kind === 'strafe-stop') {
    // The traverse duration comes from the same timing helper the path uses.
    periodMs = strafeStopTiming(condition.speedMps, halfWidthM, motion.stopMs, motion.holdMs, motion.accelMs ?? 0).traverseMs
  } else {
    throw new RangeError('unknown tracking motion')
  }
  const times: number[] = []
  for (let t = periodMs; t < durationMs; t += periodMs) times.push(t)
  return times
}

/**
 * Total time (ms) covered by `intervals` inside [startMs, endMs]. Intervals
 * may overlap or extend outside the window; they are clipped, sorted and
 * merged so a trigger that is held across a window boundary is counted once.
 */
export function overlapMs(
  startMs: number,
  endMs: number,
  intervals: readonly FireInterval[]
): number {
  assertFinite(startMs, 'startMs')
  assertFinite(endMs, 'endMs')
  if (endMs < startMs) throw new RangeError('endMs must not precede startMs')
  const clipped: Array<readonly [number, number]> = []
  for (const interval of intervals) {
    assertFinite(interval.startMs, 'interval.startMs')
    assertFinite(interval.endMs, 'interval.endMs')
    if (interval.endMs < interval.startMs) throw new RangeError('interval.endMs must not precede interval.startMs')
    const a = Math.max(startMs, interval.startMs)
    const b = Math.min(endMs, interval.endMs)
    if (b > a) clipped.push([a, b])
  }
  clipped.sort((x, y) => x[0] - y[0])
  let total = 0
  let currentStart = Number.NEGATIVE_INFINITY
  let currentEnd = Number.NEGATIVE_INFINITY
  for (const [a, b] of clipped) {
    if (a > currentEnd) {
      if (currentEnd > currentStart) total += currentEnd - currentStart
      currentStart = a
      currentEnd = b
    } else if (b > currentEnd) {
      currentEnd = b
    }
  }
  if (currentEnd > currentStart) total += currentEnd - currentStart
  return total
}

/** Uniform resample of the aim yaw at the configured rate (linear interp). */
function resampleYaw(
  samples: TrackingSampleWindow,
  spawnTMs: number,
  endTMs: number,
  stepMs: number
): Float64Array {
  const n = samples.count
  const count = Math.floor((endTMs - spawnTMs) / stepMs) + 1
  const out = new Float64Array(count)
  let j = 0
  for (let k = 0; k < count; k++) {
    const t = spawnTMs + k * stepMs
    while (j + 1 < n && (samples.tMs[j + 1] as number) <= t) j++
    if (t <= (samples.tMs[0] as number)) {
      out[k] = samples.yawDeg[0] as number
    } else if (j >= n - 1) {
      out[k] = samples.yawDeg[n - 1] as number
    } else {
      const t0 = samples.tMs[j] as number
      const t1 = samples.tMs[j + 1] as number
      // The scan above advances j past every sample at or before `t`, so
      // t0 < t <= t1 and the denominator is strictly positive here.
      const f = (t - t0) / (t1 - t0)
      out[k] = (samples.yawDeg[j] as number) + f * ((samples.yawDeg[j + 1] as number) - (samples.yawDeg[j] as number))
    }
  }
  return out
}

/** Central-difference velocity of a uniform series, deg/s. */
function centralVelocity(values: Float64Array, dtSeconds: number): Float64Array {
  const n = values.length
  if (n < 3) return new Float64Array(0)
  const out = new Float64Array(n - 2)
  for (let i = 1; i < n - 1; i++) {
    out[i - 1] = ((values[i + 1] as number) - (values[i - 1] as number)) / (2 * dtSeconds)
  }
  return out
}

/** Mean absolute central-difference jerk of a velocity series, deg/s^3. */
function meanAbsJerk(velocity: Float64Array, dtSeconds: number): { mean: number; count: number } {
  const n = velocity.length
  if (n < 3) return { mean: 0, count: 0 }
  let sum = 0
  let count = 0
  for (let i = 1; i < n - 1; i++) {
    sum += Math.abs(((velocity[i + 1] as number) - (velocity[i - 1] as number)) / (2 * dtSeconds))
    count++
  }
  return { mean: sum / count, count }
}

/**
 * RMS of the velocity after an RBJ constant-0 dB-peak band-pass, skipping the
 * filter's warm-up transient. The band is centred on the geometric-ish mean
 * of the configured edges with Q = f0 / bandwidth.
 */
function bandPassRms(
  velocity: Float64Array,
  sampleHz: number,
  lowHz: number,
  highHz: number,
  warmupSamples: number
): number {
  if (velocity.length === 0) return 0
  const f0 = (lowHz + highHz) / 2
  const q = f0 / (highHz - lowHz)
  const w0 = (2 * Math.PI * f0) / sampleHz
  const alpha = Math.sin(w0) / (2 * q)
  const a0 = 1 + alpha
  const b0 = alpha / a0
  const b2 = -alpha / a0
  const a1 = (-2 * Math.cos(w0)) / a0
  const a2 = (1 - alpha) / a0
  let x1 = 0
  let x2 = 0
  let y1 = 0
  let y2 = 0
  let sum = 0
  let count = 0
  for (let i = 0; i < velocity.length; i++) {
    const x = velocity[i] as number
    const y = b0 * x + b2 * x2 - a1 * y1 - a2 * y2
    if (i >= warmupSamples) {
      sum += y * y
      count++
    }
    x2 = x1
    x1 = x
    y2 = y1
    y1 = y
  }
  return count === 0 ? 0 : Math.sqrt(sum / count)
}

/**
 * Every per-tracking metric for one fixed window. Throws on a structurally
 * unusable stream (non-monotonic or out-of-window samples, non-finite values,
 * a non-positive radius/speed/distance) instead of returning numbers that
 * look measured.
 */
export function computeTrackingMetrics(input: TrackingMetricInput): TrackingMetrics {
  const { samples, condition, config } = input
  const n = samples.count
  if (!Number.isInteger(n) || n < 0) throw new RangeError('samples.count must be a non-negative integer')
  if (samples.tMs.length < n || samples.yawDeg.length < n || samples.pitchDeg.length < n) {
    throw new RangeError('sample arrays must be at least count long')
  }
  validateMetricsConfig(config)
  assertFinite(input.spawnTMs, 'spawnTMs')
  assertFinite(input.endTMs, 'endTMs')
  if (input.endTMs <= input.spawnTMs) throw new RangeError('endTMs must be after spawnTMs')
  assertFinite(input.targetPitchDeg, 'targetPitchDeg')
  assertPositive(input.targetRadiusDeg, 'targetRadiusDeg')
  assertPositive(input.halfWidthM, 'halfWidthM')
  assertPositive(condition.speedMps, 'condition.speedMps')
  assertPositive(condition.distanceM, 'condition.distanceM')

  let previousT = input.spawnTMs
  for (let i = 0; i < n; i++) {
    const ti = samples.tMs[i] as number
    if (!Number.isFinite(ti)) throw new RangeError('sample time must be finite')
    if (ti < input.spawnTMs || ti > input.endTMs) throw new RangeError('sample time must lie inside the window')
    if (ti < previousT) throw new RangeError('sample times must be non-decreasing')
    if (!Number.isFinite(samples.yawDeg[i] as number) || !Number.isFinite(samples.pitchDeg[i] as number)) {
      throw new RangeError('sample orientation must be finite')
    }
    previousT = ti
  }

  const durationMs = input.endTMs - input.spawnTMs
  const onTargetRadius = config.onTargetRadiusFactor * input.targetRadiusDeg
  let weighted = 0
  let absSum = 0
  let squareSum = 0
  let onTarget = 0
  for (let i = 0; i < n; i++) {
    const next = i + 1 < n ? (samples.tMs[i + 1] as number) : input.endTMs
    const dt = Math.min(Math.max(0, next - (samples.tMs[i] as number)), config.maxGapMs)
    if (dt <= 0) continue
    const targetYaw = trackingTargetYawDeg((samples.tMs[i] as number) - input.spawnTMs, condition, input.halfWidthM)
    const error = angularDistanceDeg(
      samples.yawDeg[i] as number,
      samples.pitchDeg[i] as number,
      targetYaw,
      input.targetPitchDeg
    )
    weighted += dt
    absSum += dt * error
    squareSum += dt * error * error
    if (error <= onTargetRadius) onTarget += dt
  }
  const timeOnTargetPct = weighted === 0 ? 0 : (onTarget / weighted) * 100
  const meanAbsErrorDeg = weighted === 0 ? 0 : absSum / weighted
  const rmsErrorDeg = weighted === 0 ? 0 : Math.sqrt(squareSum / weighted)

  // Uniform resample for the frequency/velocity metrics.
  const stepMs = 1000 / config.resampleHz
  let phaseLagMs: number | null = null
  let phaseCorrelation: number | null = null
  let jerkMean = 0
  let jerkCount = 0
  let tremorJitter = 0
  if (n > 0) {
    const aimYaw = resampleYaw(samples, input.spawnTMs, input.endTMs, stepMs)
    const targetYaw = new Float64Array(aimYaw.length)
    for (let k = 0; k < targetYaw.length; k++) {
      targetYaw[k] = trackingTargetYawDeg(k * stepMs, condition, input.halfWidthM)
    }
    const aimVelocity = centralVelocity(aimYaw, stepMs / 1000)
    const targetVelocity = centralVelocity(targetYaw, stepMs / 1000)
    if (aimVelocity.length >= 3 && targetVelocity.length >= 3) {
      const maxLagSamples = Math.min(Math.floor(config.maxLagMs / stepMs), aimVelocity.length - 2)
      let best = Number.NEGATIVE_INFINITY
      let bestLag = 0
      for (let lag = 0; lag <= maxLagSamples; lag++) {
        let dot = 0
        let aimEnergy = 0
        let targetEnergy = 0
        for (let i = lag; i < aimVelocity.length; i++) {
          const a = aimVelocity[i] as number
          const t = targetVelocity[i - lag] as number
          dot += a * t
          aimEnergy += a * a
          targetEnergy += t * t
        }
        const denominator = Math.sqrt(aimEnergy * targetEnergy)
        if (denominator === 0) continue
        const correlation = dot / denominator
        if (correlation > best) {
          best = correlation
          bestLag = lag
        }
      }
      if (best !== Number.NEGATIVE_INFINITY) {
        phaseLagMs = bestLag * stepMs
        phaseCorrelation = best
      }
    }
    const jerk = meanAbsJerk(aimVelocity, stepMs / 1000)
    jerkMean = jerk.mean
    jerkCount = jerk.count
    const warmupSamples = Math.ceil(config.tremorWarmupMs / stepMs)
    tremorJitter = bandPassRms(aimVelocity, config.resampleHz, config.tremorLowHz, config.tremorHighHz, warmupSamples)
  }

  // Reversal overshoot: after each reversal, how far the aim stays ahead of
  // the already-reversed target in the pre-reversal direction. The reversal
  // instants come from the same motion definition the target path uses.
  const reversalTimes = trackingReversalTimesMs(durationMs, condition, input.halfWidthM)
  let reversalSum = 0
  let reversalCount = 0
  let reversalIndex = 0
  for (const revElapsed of reversalTimes) {
    const dirBefore = reversalIndex % 2 === 0 ? 1 : -1
    let maxAhead = 0
    let seen = false
    for (let i = 0; i < n; i++) {
      const elapsed = (samples.tMs[i] as number) - input.spawnTMs
      if (elapsed < revElapsed || elapsed > revElapsed + config.reversalWindowMs) continue
      seen = true
      const targetYaw = trackingTargetYawDeg(elapsed, condition, input.halfWidthM)
      const ahead = dirBefore * ((samples.yawDeg[i] as number) - targetYaw)
      if (ahead > maxAhead) maxAhead = ahead
    }
    if (seen) {
      reversalSum += maxAhead
      reversalCount++
    }
    reversalIndex++
  }

  const fireHeldPct = (overlapMs(input.spawnTMs, input.endTMs, input.fireIntervals) / durationMs) * 100
  return {
    sampleCount: n,
    durationMs,
    weightedDurationMs: weighted,
    timeOnTargetPct,
    meanAbsErrorDeg,
    rmsErrorDeg,
    phaseLagMs,
    phaseCorrelation,
    reversalOvershootDeg: reversalCount === 0 ? null : reversalSum / reversalCount,
    reversalCount,
    meanAbsJerkDegPerSec3: jerkMean,
    jerkSampleCount: jerkCount,
    tremorJitterDegPerSec: tremorJitter,
    fireHeldPct
  }
}
