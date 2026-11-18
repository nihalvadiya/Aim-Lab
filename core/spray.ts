/**
 * Stage 8 spray transfer metrics and eligibility (PART B 6 Stage 8, B5.3).
 *
 * B5.3 is strict: spray scoring runs only for a weapon whose recoil pattern is
 * verified. `weapons.json` currently marks every pattern approximate and
 * disables spray scoring, so the shipped roster has zero eligible weapons.
 * This module never fills a pattern in; it reports eligibility and computes
 * metrics over impacts supplied by a verified-pattern run.
 */

export interface SprayCapableWeapon {
  readonly name: string
  readonly recoil: {
    readonly sprayScoringEnabled: boolean
    readonly reason: string
  }
}

export interface SprayWeaponStatus {
  readonly name: string
  readonly eligible: boolean
  readonly reason: string
}

export interface SprayPatternPoint {
  readonly tMs: number
  readonly yawDeg: number
  readonly pitchDeg: number
}

/** A pattern may only be shipped when `verified` is true. */
export interface VerifiedSprayPattern {
  readonly weapon: string
  readonly verified: true
  readonly points: readonly SprayPatternPoint[]
}

export function sprayWeaponStatuses(weapons: readonly SprayCapableWeapon[]): SprayWeaponStatus[] {
  return weapons.map((weapon) => ({
    name: weapon.name,
    eligible: weapon.recoil.sprayScoringEnabled,
    reason: weapon.recoil.sprayScoringEnabled
      ? 'verified recoil pattern present'
      : weapon.recoil.reason.length > 0
        ? weapon.recoil.reason
        : 'recoil pattern is not verified'
  }))
}

export function eligibleSprayWeapons(weapons: readonly SprayCapableWeapon[]): string[] {
  return sprayWeaponStatuses(weapons)
    .filter((status) => status.eligible)
    .map((status) => status.name)
}

export interface SprayShot {
  /** 1-based shot order within the spray. */
  readonly index: number
  readonly tMs: number
  readonly aimYawDeg: number
  readonly aimPitchDeg: number
  readonly impactYawDeg: number
  readonly impactPitchDeg: number
  readonly hit: boolean
  readonly headshot: boolean
}

export interface SprayMetrics {
  readonly shots: number
  readonly hits: number
  readonly headshots: number
  readonly hitRatePct: number
  readonly headshotRatePct: number
  readonly firstShotHit: boolean
  readonly meanAbsErrorDeg: number
  readonly meanAbsVerticalErrorDeg: number
  /** Last impact pitch minus first impact pitch; positive is upward climb. */
  readonly verticalDriftDeg: number
  readonly horizontalDriftDeg: number
  /** 100 at zero mean error, 0 at two target radii of mean error. */
  readonly controlPct: number
}

function finite(value: number, name: string): void {
  if (!Number.isFinite(value)) throw new RangeError(`${name} must be a finite number`)
}

export function computeSprayMetrics(shots: readonly SprayShot[], targetRadiusDeg: number): SprayMetrics {
  if (!Number.isFinite(targetRadiusDeg) || targetRadiusDeg <= 0) {
    throw new RangeError('targetRadiusDeg must be positive')
  }
  if (shots.length === 0) throw new RangeError('at least one spray shot is required')
  const seen = new Set<number>()
  let previousT = Number.NEGATIVE_INFINITY
  let hits = 0
  let headshots = 0
  let errorSum = 0
  let verticalErrorSum = 0
  for (const shot of shots) {
    if (!Number.isInteger(shot.index) || shot.index < 1) throw new RangeError('shot.index must be a positive integer')
    if (seen.has(shot.index)) throw new RangeError('shot.index values must be distinct')
    seen.add(shot.index)
    finite(shot.tMs, 'shot.tMs')
    finite(shot.aimYawDeg, 'shot.aimYawDeg')
    finite(shot.aimPitchDeg, 'shot.aimPitchDeg')
    finite(shot.impactYawDeg, 'shot.impactYawDeg')
    finite(shot.impactPitchDeg, 'shot.impactPitchDeg')
    if (shot.tMs < previousT) throw new RangeError('shot.tMs must be non-decreasing')
    previousT = shot.tMs
    if (shot.hit) hits++
    if (shot.headshot) headshots++
    const dx = shot.impactYawDeg - shot.aimYawDeg
    const dy = shot.impactPitchDeg - shot.aimPitchDeg
    errorSum += Math.hypot(dx, dy)
    verticalErrorSum += Math.abs(dy)
  }
  const first = shots[0] as SprayShot
  const last = shots[shots.length - 1] as SprayShot
  const meanAbsErrorDeg = errorSum / shots.length
  const controlPct = Math.max(0, Math.min(100, (1 - meanAbsErrorDeg / (2 * targetRadiusDeg)) * 100))
  return {
    shots: shots.length,
    hits,
    headshots,
    hitRatePct: (hits / shots.length) * 100,
    headshotRatePct: (headshots / shots.length) * 100,
    firstShotHit: first.hit,
    meanAbsErrorDeg,
    meanAbsVerticalErrorDeg: verticalErrorSum / shots.length,
    verticalDriftDeg: last.impactPitchDeg - first.impactPitchDeg,
    horizontalDriftDeg: last.impactYawDeg - first.impactYawDeg,
    controlPct
  }
}

export function meanSprayMetrics(records: readonly SprayMetrics[]): SprayMetrics | null {
  if (records.length === 0) return null
  const sum = (pick: (record: SprayMetrics) => number): number =>
    records.reduce((total, record) => total + pick(record), 0)
  return {
    shots: Math.round(sum((record) => record.shots) / records.length),
    hits: Math.round(sum((record) => record.hits) / records.length),
    headshots: Math.round(sum((record) => record.headshots) / records.length),
    hitRatePct: sum((record) => record.hitRatePct) / records.length,
    headshotRatePct: sum((record) => record.headshotRatePct) / records.length,
    firstShotHit: records.every((record) => record.firstShotHit),
    meanAbsErrorDeg: sum((record) => record.meanAbsErrorDeg) / records.length,
    meanAbsVerticalErrorDeg: sum((record) => record.meanAbsVerticalErrorDeg) / records.length,
    verticalDriftDeg: sum((record) => record.verticalDriftDeg) / records.length,
    horizontalDriftDeg: sum((record) => record.horizontalDriftDeg) / records.length,
    controlPct: sum((record) => record.controlPct) / records.length
  }
}
