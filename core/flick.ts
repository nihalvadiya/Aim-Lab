/**
 * Per-flick-trial metric derivation (PART B 7 + E6 + E11 + E13).
 *
 * Consumes the recorded orientation stream of one trial and produces every
 * metric the spec lists for a flick trial. The decomposition is a velocity-
 * profile analysis: the ballistic phase starts at movement onset and ends at
 * the first sustained stop; corrective movements after that stop are
 * submovements. All thresholds are injected (stages.json, per stage) — they
 * are app starting defaults, not game facts.
 *
 * Conventions (documented in docs/CHANGELOG.md):
 * - `intendedAngle` is the signed yaw offset of the target from the crosshair
 *   at spawn (+ right, - left); `flickDir` is +1 right / -1 left (E6).
 * - `ballisticError` is `eAlong` from E6: flickDir·(ballisticEndYaw − spawnYaw)
 *   − |intendedAngle|. Positive = overflick, negative = underflick.
 * - `endpointErrorDegX/Y` use the same signed yaw/pitch differences the shot
 *   classifier reports (M5 convention), so trial metrics and hit results
 *   cannot disagree. Radii divide by the target's angular radius (0 = centre,
 *   ±1 = edge of head).
 * - `peakOvershoot` is the maximum travel beyond the intended angle;
 *   `undershoot` is the shortfall when the crosshair never reached it.
 * - `settleTime` is the time from spawn to the last sample with speed above
 *   the stop threshold (the moment the crosshair came to rest).
 * - `pathEfficiency` is the angular chord divided by the travelled path,
 *   clamped to [0, 1]; 0 when the recorded path length is zero (no
 *   displacement at all).
 * - `axisDrift` is the vertical endpoint error per degree of intended
 *   horizontal travel (the trial's flick offset, signed; + means the endpoint
 *   drifts above the target). It is measured against the intended distance
 *   rather than the achieved displacement so a short, stopped flick cannot
 *   inflate the ratio through a near-zero denominator.
 * - `overCorrectionCount` counts corrective submovements whose travel
 *   exceeded the remaining absolute error when they started.
 *
 * Pure module: no DOM, no I/O, no allocation beyond the derived record.
 */
import type { FlickAnalysisConfig } from './stages'

const DEG_TO_RAD = Math.PI / 180

export interface SampleWindow {
  readonly count: number
  readonly tMs: Float64Array
  readonly yawDeg: Float64Array
  readonly pitchDeg: Float64Array
}

export interface ShotOutcome {
  readonly hit: boolean
  readonly headshot: boolean
  readonly bodyshot: boolean
}

export interface FlickTrialInput {
  readonly samples: SampleWindow
  readonly spawnTMs: number
  readonly clickTMs: number
  readonly spawnYawDeg: number
  readonly spawnPitchDeg: number
  readonly clickYawDeg: number
  readonly clickPitchDeg: number
  /** Signed target yaw offset from the spawn orientation (+ right, - left). */
  readonly targetYawOffsetDeg: number
  /** Target pitch offset from the spawn orientation (+ up). */
  readonly targetPitchOffsetDeg: number
  /** Angular radius of the target in degrees (head radius at its distance). */
  readonly targetRadiusDeg: number
  readonly direction: 'left' | 'right'
  readonly shot: ShotOutcome
  readonly config: FlickAnalysisConfig
}

export interface FlickTrialMetrics {
  readonly intendedAngleDeg: number
  readonly reactionTimeMs: number | null
  readonly timeToFirstArrivalMs: number | null
  readonly timeToClickMs: number
  readonly movementObserved: boolean
  readonly endpointErrorDegX: number
  readonly endpointErrorDegY: number
  readonly endpointErrorRadiiX: number
  readonly endpointErrorRadiiY: number
  readonly peakOvershootDeg: number
  readonly undershootDeg: number
  readonly submovementCount: number
  readonly overCorrectionCount: number
  readonly ballisticErrorDeg: number
  readonly settleTimeMs: number
  readonly pathEfficiency: number
  readonly axisDriftDegPerDeg: number
  readonly hit: boolean
  readonly headshot: boolean
  readonly bodyshot: boolean
  readonly miss: boolean
}

/** Angular distance in degrees between two look directions (spherical law). */
export function angularDistanceDeg(yaw1Deg: number, pitch1Deg: number, yaw2Deg: number, pitch2Deg: number): number {
  const p1 = pitch1Deg * DEG_TO_RAD
  const p2 = pitch2Deg * DEG_TO_RAD
  const dYaw = (yaw2Deg - yaw1Deg) * DEG_TO_RAD
  let cos = Math.sin(p1) * Math.sin(p2) + Math.cos(p1) * Math.cos(p2) * Math.cos(dYaw)
  if (cos > 1) cos = 1
  else if (cos < -1) cos = -1
  return Math.acos(cos) / DEG_TO_RAD
}

function assertFinite(x: number, name: string): void {
  if (!Number.isFinite(x)) throw new RangeError(`${name} must be a finite number`)
}

/**
 * Derive all flick metrics for one trial. Throws on structurally invalid
 * input (non-monotonic sample times, arrays shorter than count, span <= 0,
 * mismatched direction/sign, non-positive target radius) — the runner
 * excludes such trials before this is called, so a throw is a bug.
 */
export function deriveFlickMetrics(input: FlickTrialInput): FlickTrialMetrics {
  const { samples, config } = input
  const n = samples.count
  if (!Number.isInteger(n) || n < 0) throw new RangeError('samples.count must be a non-negative integer')
  if (samples.tMs.length < n || samples.yawDeg.length < n || samples.pitchDeg.length < n) {
    throw new RangeError('sample arrays must be at least count long')
  }
  assertFinite(input.spawnYawDeg, 'spawnYawDeg')
  assertFinite(input.spawnPitchDeg, 'spawnPitchDeg')
  assertFinite(input.clickYawDeg, 'clickYawDeg')
  assertFinite(input.clickPitchDeg, 'clickPitchDeg')
  assertFinite(input.spawnTMs, 'spawnTMs')
  assertFinite(input.clickTMs, 'clickTMs')
  if (input.clickTMs < input.spawnTMs) throw new RangeError('clickTMs must not precede spawnTMs')
  if (!Number.isFinite(input.targetRadiusDeg) || input.targetRadiusDeg <= 0) {
    throw new RangeError('targetRadiusDeg must be a positive finite number')
  }
  if (config.stopSpeedDegPerSec >= config.onsetSpeedDegPerSec) {
    throw new RangeError('stopSpeedDegPerSec must be below onsetSpeedDegPerSec')
  }
  if (config.submovementSpeedDegPerSec <= config.stopSpeedDegPerSec) {
    throw new RangeError('submovementSpeedDegPerSec must exceed stopSpeedDegPerSec')
  }
  const mag = Math.abs(input.targetYawOffsetDeg)
  if (mag <= 0) throw new RangeError('targetYawOffsetDeg must be non-zero')
  const flickDir = input.direction === 'right' ? 1 : -1
  if (Math.sign(input.targetYawOffsetDeg) !== flickDir) {
    throw new RangeError('targetYawOffsetDeg sign must match direction (E6)')
  }
  // Usable samples: up to the click, in non-decreasing time order. Index
  // `last` is the click snapshot itself; negative indices are never requested.
  const last = usableSampleCount(samples, n, input)
  const t = (i: number): number => (i >= last ? input.clickTMs : (samples.tMs[i] as number))
  const yaw = (i: number): number => (i >= last ? input.clickYawDeg : (samples.yawDeg[i] as number))
  const pitch = (i: number): number => (i >= last ? input.clickPitchDeg : (samples.pitchDeg[i] as number))
  // Speed of the segment ending at index i. Index 0 is measured from the
  // spawn snapshot (movement between spawn and the first recorded sample is
  // real movement); every later index spans samples i-1 -> i, and index
  // `last` ends at the click orientation.
  const speed = (i: number): number => {
    if (i === 0) {
      const dtSpawn = t(0) - input.spawnTMs
      if (dtSpawn <= 0) return 0
      return (angularDistanceDeg(input.spawnYawDeg, input.spawnPitchDeg, yaw(0), pitch(0)) / dtSpawn) * 1000
    }
    const dt = t(i) - t(i - 1)
    if (dt <= 0) return 0
    return (angularDistanceDeg(yaw(i - 1), pitch(i - 1), yaw(i), pitch(i)) / dt) * 1000
  }
  const along = (i: number): number => flickDir * (yaw(i) - input.spawnYawDeg)

  // --- onset + ballistic end -------------------------------------------------
  let onsetIdx = -1
  for (let i = 0; i <= last; i++) {
    if (speed(i) >= config.onsetSpeedDegPerSec) {
      onsetIdx = i
      break
    }
  }
  const movementObserved = onsetIdx !== -1
  let ballisticEnd = last
  if (movementObserved) {
    ballisticEnd = last
    for (let i = onsetIdx; i <= last; i++) {
      if (speed(i) > config.stopSpeedDegPerSec) continue
      let j = i
      while (j + 1 <= last && speed(j + 1) <= config.stopSpeedDegPerSec) j++
      const heldLongEnough = t(j) - t(i) >= config.stopHoldMs
      if (j === last || heldLongEnough) {
        ballisticEnd = i
        break
      }
    }
  }

  // --- per-trial metrics -----------------------------------------------------
  let reactionTimeMs: number | null = null
  if (onsetIdx !== -1) reactionTimeMs = t(onsetIdx) - input.spawnTMs
  const ballisticErrorDeg = along(ballisticEnd) - mag

  let maxAlong = along(onsetIdx === -1 ? 0 : onsetIdx)
  for (let i = Math.max(0, onsetIdx); i <= last; i++) {
    const a = along(i)
    if (a > maxAlong) maxAlong = a
  }
  const peakOvershootDeg = Math.max(0, maxAlong - mag)
  const undershootDeg = Math.max(0, mag - maxAlong)

  // Submovements after the ballistic stop + over-corrections.
  let submovementCount = 0
  let overCorrectionCount = 0
  let wasStopped = true
  let subStartAlong = along(ballisticEnd)
  for (let i = ballisticEnd + 1; i <= last; i++) {
    const s = speed(i)
    if (wasStopped && s >= config.submovementSpeedDegPerSec) {
      submovementCount++
      wasStopped = false
      subStartAlong = along(i - 1)
    } else if (!wasStopped && s <= config.stopSpeedDegPerSec) {
      wasStopped = true
      if (isOverCorrection(along(i), subStartAlong, mag)) overCorrectionCount++
    }
  }
  if (!wasStopped && isOverCorrection(along(last), subStartAlong, mag)) overCorrectionCount++

  // Settle: last segment above the stop threshold.
  let settleTimeMs = 0
  for (let i = 0; i <= last; i++) {
    if (speed(i) > config.stopSpeedDegPerSec) settleTimeMs = t(i) - input.spawnTMs
  }

  // First arrival within 2x the target radius (B7).
  const targetYaw = input.spawnYawDeg + input.targetYawOffsetDeg
  const targetPitch = input.spawnPitchDeg + input.targetPitchOffsetDeg
  const arrivalRadius = 2 * input.targetRadiusDeg
  let timeToFirstArrivalMs: number | null = null
  for (let i = 0; i <= last; i++) {
    if (angularDistanceDeg(yaw(i), pitch(i), targetYaw, targetPitch) <= arrivalRadius) {
      timeToFirstArrivalMs = t(i) - input.spawnTMs
      break
    }
  }
  // Path efficiency: angular chord / angular path from spawn to click.
  let pathDeg = angularDistanceDeg(input.spawnYawDeg, input.spawnPitchDeg, yaw(0), pitch(0))
  for (let i = 1; i <= last; i++) {
    pathDeg += angularDistanceDeg(yaw(i - 1), pitch(i - 1), yaw(i), pitch(i))
  }
  pathDeg += angularDistanceDeg(yaw(last), pitch(last), input.clickYawDeg, input.clickPitchDeg)
  const chordDeg = angularDistanceDeg(input.spawnYawDeg, input.spawnPitchDeg, input.clickYawDeg, input.clickPitchDeg)
  const pathEfficiency = pathDeg > 0 ? Math.min(1, chordDeg / pathDeg) : 0

  const endpointErrorDegX = input.clickYawDeg - targetYaw
  const endpointErrorDegY = input.clickPitchDeg - targetPitch

  return {
    intendedAngleDeg: flickDir * mag,
    reactionTimeMs,
    timeToFirstArrivalMs,
    timeToClickMs: input.clickTMs - input.spawnTMs,
    movementObserved,
    endpointErrorDegX,
    endpointErrorDegY,
    endpointErrorRadiiX: endpointErrorDegX / input.targetRadiusDeg,
    endpointErrorRadiiY: endpointErrorDegY / input.targetRadiusDeg,
    peakOvershootDeg,
    undershootDeg,
    submovementCount,
    overCorrectionCount,
    ballisticErrorDeg,
    settleTimeMs,
    pathEfficiency,
    axisDriftDegPerDeg: endpointErrorDegY / Math.max(mag, 1),
    hit: input.shot.hit,
    headshot: input.shot.headshot,
    bodyshot: input.shot.bodyshot,
    miss: !input.shot.hit
  }
}

/** A corrective movement that travelled farther than the error left to fix. */
function isOverCorrection(endAlong: number, startAlong: number, mag: number): boolean {
  const travel = Math.abs(endAlong - startAlong)
  const remaining = Math.abs(mag - startAlong)
  return travel > remaining + 1e-9
}

/**
 * Number of leading samples usable for the trial: ascending times, not
 * after the click. Throws when a sample precedes spawn or times regress.
 */
function usableSampleCount(samples: SampleWindow, n: number, input: FlickTrialInput): number {
  let last = 0
  let prevT = input.spawnTMs
  for (let i = 0; i < n; i++) {
    const ti = samples.tMs[i] as number
    if (!Number.isFinite(ti)) throw new RangeError('sample time must be finite')
    if (!Number.isFinite(samples.yawDeg[i] as number) || !Number.isFinite(samples.pitchDeg[i] as number)) {
      throw new RangeError('sample orientation must be finite')
    }
    if (ti < prevT) throw new RangeError('sample times must be non-decreasing')
    if (ti > input.clickTMs) break
    prevT = ti
    last = i + 1
  }
  return last
}
