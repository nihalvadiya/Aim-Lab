/**
 * Stage 5 target-switching metrics (PART B 6 Stage 5, PART B 7).
 *
 * One switching trial presents 2–3 bots at spread angles. The player flicks,
 * settles and clicks the active bot; the next bot becomes active immediately
 * after a hit. This module derives the two stage-specific quantities:
 *
 * - transfer cost: time from the previous target's hit to the next target's
 *   first hit (the re-flick), and
 * - re-acquisition: time from a target becoming active to the first aim
 *   sample inside 2x its head radius.
 *
 * It also reports hits/headshots and completion time. Aim samples and target
 * geometry are in the same spawn frame the flick metrics use; only the
 * horizontal/vertical angular offset to each target is needed.
 *
 * Pure module: no DOM, no I/O, no allocation beyond the derived record.
 */
import { angularDistanceDeg, type SampleWindow } from './flick'

export interface SwitchTargetGeometry {
  /** Signed target yaw offset from the spawn view (+ right). */
  readonly yawOffsetDeg: number
  /** Signed pitch offset from the spawn view (+ up). */
  readonly pitchOffsetDeg: number
  /** Angular head radius in degrees. */
  readonly radiusDeg: number
}

export interface SwitchTargetOutcome {
  /** When this target became active (the previous hit, or trial spawn). */
  readonly activatedAtMs: number
  /** First hit on this target; null if it was never hit. */
  readonly hitAtMs: number | null
  readonly headshot: boolean
}

export interface SwitchingMetricsInput {
  readonly samples: SampleWindow
  readonly spawnTMs: number
  readonly endTMs: number
  readonly targets: readonly SwitchTargetGeometry[]
  readonly outcomes: readonly SwitchTargetOutcome[]
}

export interface SwitchingMetrics {
  readonly targetCount: number
  readonly hits: number
  readonly headshots: number
  readonly hitRatePct: number
  readonly headshotRatePct: number
  /** Spawn to the last hit; null when the trial timed out before all hits. */
  readonly completionTimeMs: number | null
  /** Spawn to first arrival on target 0. */
  readonly initialAcquisitionMs: number | null
  readonly meanTransferMs: number | null
  readonly meanReacquisitionMs: number | null
  readonly transferCostsMs: readonly number[]
  readonly reacquisitionTimesMs: readonly number[]
}

function assertFinite(value: number, name: string): void {
  if (!Number.isFinite(value)) throw new RangeError(`${name} must be a finite number`)
}

function meanOrNull(values: readonly number[]): number | null {
  if (values.length === 0) return null
  let sum = 0
  for (const value of values) sum += value
  return sum / values.length
}

/**
 * Derive the switching metrics. Structural errors throw instead of producing
 * numbers that look measured (the session excludes malformed trials before
 * this point).
 */
export function computeSwitchingMetrics(input: SwitchingMetricsInput): SwitchingMetrics {
  const { samples, targets, outcomes } = input
  const n = samples.count
  if (!Number.isInteger(n) || n < 0) throw new RangeError('samples.count must be a non-negative integer')
  if (samples.tMs.length < n || samples.yawDeg.length < n || samples.pitchDeg.length < n) {
    throw new RangeError('sample arrays must be at least count long')
  }
  assertFinite(input.spawnTMs, 'spawnTMs')
  assertFinite(input.endTMs, 'endTMs')
  if (input.endTMs <= input.spawnTMs) throw new RangeError('endTMs must be after spawnTMs')
  if (targets.length === 0) throw new RangeError('a switching trial needs at least one target')
  if (targets.length !== outcomes.length) throw new RangeError('targets and outcomes must have equal length')

  let previousT = input.spawnTMs
  for (let i = 0; i < n; i++) {
    const t = samples.tMs[i] as number
    assertFinite(t, 'sample time')
    if (t < input.spawnTMs || t > input.endTMs) throw new RangeError('sample time must lie inside the trial')
    if (t < previousT) throw new RangeError('sample times must be non-decreasing')
    if (!Number.isFinite(samples.yawDeg[i] as number) || !Number.isFinite(samples.pitchDeg[i] as number)) {
      throw new RangeError('sample orientation must be finite')
    }
    previousT = t
  }

  for (let i = 0; i < targets.length; i++) {
    const target = targets[i] as SwitchTargetGeometry
    const outcome = outcomes[i] as SwitchTargetOutcome
    assertFinite(target.yawOffsetDeg, `targets[${i}].yawOffsetDeg`)
    assertFinite(target.pitchOffsetDeg, `targets[${i}].pitchOffsetDeg`)
    assertFinite(target.radiusDeg, `targets[${i}].radiusDeg`)
    if (target.radiusDeg <= 0) throw new RangeError(`targets[${i}].radiusDeg must be positive`)
    assertFinite(outcome.activatedAtMs, `outcomes[${i}].activatedAtMs`)
    if (outcome.activatedAtMs < input.spawnTMs || outcome.activatedAtMs > input.endTMs) {
      throw new RangeError(`outcomes[${i}].activatedAtMs must lie inside the trial`)
    }
    if (outcome.hitAtMs !== null) {
      assertFinite(outcome.hitAtMs, `outcomes[${i}].hitAtMs`)
      if (outcome.hitAtMs < outcome.activatedAtMs || outcome.hitAtMs > input.endTMs) {
        throw new RangeError(`outcomes[${i}].hitAtMs must be at or after activation and inside the trial`)
      }
    }
  }

  const reacquisitionTimesMs: number[] = []
  const firstArrivals: Array<number | null> = []
  for (let targetIndex = 0; targetIndex < targets.length; targetIndex++) {
    const target = targets[targetIndex] as SwitchTargetGeometry
    const outcome = outcomes[targetIndex] as SwitchTargetOutcome
    let arrival: number | null = null
    for (let i = 0; i < n; i++) {
      const t = samples.tMs[i] as number
      if (t < outcome.activatedAtMs) continue
      const distance = angularDistanceDeg(
        samples.yawDeg[i] as number,
        samples.pitchDeg[i] as number,
        target.yawOffsetDeg,
        target.pitchOffsetDeg
      )
      if (distance <= 2 * target.radiusDeg) {
        arrival = t
        break
      }
    }
    firstArrivals.push(arrival)
    if (arrival !== null) reacquisitionTimesMs.push(arrival - outcome.activatedAtMs)
  }

  const transferCostsMs: number[] = []
  for (let i = 1; i < outcomes.length; i++) {
    const previous = outcomes[i - 1] as SwitchTargetOutcome
    const current = outcomes[i] as SwitchTargetOutcome
    if (previous.hitAtMs !== null && current.hitAtMs !== null) {
      transferCostsMs.push(current.hitAtMs - previous.hitAtMs)
    }
  }

  let hits = 0
  let headshots = 0
  let lastHit: number | null = null
  for (const outcome of outcomes) {
    if (outcome.hitAtMs !== null) {
      hits++
      if (outcome.headshot) headshots++
      if (lastHit === null || outcome.hitAtMs > lastHit) lastHit = outcome.hitAtMs
    }
  }
  const allHit = hits === targets.length
  const firstArrival = firstArrivals[0] ?? null
  return {
    targetCount: targets.length,
    hits,
    headshots,
    hitRatePct: (hits / targets.length) * 100,
    headshotRatePct: (headshots / targets.length) * 100,
    completionTimeMs: allHit && lastHit !== null ? lastHit - input.spawnTMs : null,
    initialAcquisitionMs: firstArrival === null ? null : firstArrival - input.spawnTMs,
    meanTransferMs: meanOrNull(transferCostsMs),
    meanReacquisitionMs: meanOrNull(reacquisitionTimesMs),
    transferCostsMs,
    reacquisitionTimesMs
  }
}
