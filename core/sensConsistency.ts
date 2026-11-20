/**
 * Per-weapon sensitivity consistency report (section 14 item 15): "does the
 * recommended base sens hold across Phantom, Vandal, Spectre, Ghost?" Stage 6
 * (B6.6) measures peek-flick accuracy per weapon at the player's current
 * sens; if one weapon's ballistic error diverges sharply from the others,
 * the sens isn't actually holding for that weapon (technique/grip/weapon
 * feel, not something the base-sens solver can fix).
 *
 * Takes a minimal structural shape, not `PeekConditionSummary` itself, so
 * `core/` stays independent of `src/sim` (core never imports from src/).
 */

export interface WeaponAccuracy {
  readonly weapon: string
  /** Null when the condition has no valid trials yet. */
  readonly meanAbsBallisticErrorRadii: number | null
  readonly hitRatePct: number
  readonly trials: number
}

export interface WeaponConsistencyRow extends WeaponAccuracy {
  /** Fraction by which this weapon's error differs from the median of weapons with data; null if either is unavailable. */
  readonly relativeDeviation: number | null
  readonly diverges: boolean
}

export interface ConsistencyReport {
  readonly medianAbsBallisticErrorRadii: number | null
  readonly rows: readonly WeaponConsistencyRow[]
  /** True when every weapon has valid data and none diverges. */
  readonly consistent: boolean
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2 : (sorted[mid] as number)
}

/**
 * `thresholdFraction` (default 0.4): a weapon diverges when its ballistic
 * error differs from the cross-weapon median by more than this fraction of
 * the median — a generous threshold since peek-flick inherently has higher
 * variance than the flick ladder (fewer trials, reaction-time noise).
 */
export function summarizeConsistency(weapons: readonly WeaponAccuracy[], thresholdFraction = 0.4): ConsistencyReport {
  if (weapons.length === 0) throw new RangeError('summarizeConsistency needs at least one weapon')
  const present = weapons.map((w) => w.meanAbsBallisticErrorRadii).filter((v): v is number => v !== null)
  const med = median(present)
  const rows: WeaponConsistencyRow[] = weapons.map((w) => {
    if (w.meanAbsBallisticErrorRadii === null || med === null || med === 0) {
      return { ...w, relativeDeviation: null, diverges: false }
    }
    const relativeDeviation = (w.meanAbsBallisticErrorRadii - med) / med
    return { ...w, relativeDeviation, diverges: Math.abs(relativeDeviation) > thresholdFraction }
  })
  const consistent = rows.every((r) => r.meanAbsBallisticErrorRadii !== null) && rows.every((r) => !r.diverges)
  return { medianAbsBallisticErrorRadii: med, rows, consistent }
}
