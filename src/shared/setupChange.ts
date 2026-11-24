/**
 * The Verdict screen's "what changed vs your current setup" line (B10.4 #6).
 * Compares in cm/360 — the physical quantity — because the recommendation may
 * also change DPI, where raw sensitivity numbers are not comparable.
 */
import { cmPer360 } from '../../core/sensitivity'

export interface CurrentSetup {
  /** The DPI the calculations use (the measured CPI when the Stage 0 audit says so). */
  readonly dpi: number
  readonly sens: number
}

export interface RecommendedSetup {
  readonly dpi: number
  readonly sens: number
  readonly exactCm360: number
}

export interface SetupChange {
  readonly currentCm360: number
  /** Positive = the recommendation is slower (more cm per turn). */
  readonly deltaPercent: number
  readonly text: string
}

export function describeSetupChange(current: CurrentSetup, recommended: RecommendedSetup): SetupChange {
  const currentCm360 = cmPer360(current.dpi, current.sens)
  const deltaPercent = ((recommended.exactCm360 - currentCm360) / currentCm360) * 100
  const now = `${current.sens} at ${current.dpi} DPI (${currentCm360.toFixed(2)} cm/360)`
  const next = `${recommended.sens} at ${recommended.dpi} DPI (${recommended.exactCm360.toFixed(2)} cm/360)`
  const direction = Math.abs(deltaPercent) < 0.05 ? 'no meaningful change' : `${Math.abs(deltaPercent).toFixed(1)}% ${deltaPercent > 0 ? 'slower' : 'faster'}`
  return { currentCm360, deltaPercent, text: `Now ${now}. Recommended ${next}: ${direction}.` }
}
