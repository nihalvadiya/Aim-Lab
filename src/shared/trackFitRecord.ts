/**
 * Persisted Track fit result (saved as a completed run with stageId
 * 'trackfit'). The snapshot keeps only the summary the sensitivity finder
 * needs plus the setup it was measured at — a gain is relative to the
 * sensitivity in use during the test, so a fit taken at another cm/360 is
 * stale and must not be applied to the current setup.
 *
 * Pure: parse defensively (the store hands back `unknown`).
 */
import type { FinderTrackFit } from '../../core/sensFinder'
import { cmPer360 } from '../../core/sensitivity'

export const TRACKFIT_STAGE_ID = 'trackfit'
export const TRACKFIT_SNAPSHOT_VERSION = 'trackfit-2d-1'
/** A fit measured at a cm/360 more than this far from the current one is stale. */
export const TRACKFIT_STALE_PCT = 1

export interface TrackFitSnapshot {
  readonly version: typeof TRACKFIT_SNAPSHOT_VERSION
  readonly dpi: number
  readonly sens: number
  readonly fit: FinderTrackFit
}

const CONFIDENCE = ['high', 'medium', 'low'] as const
const DIRECTION = ['raise', 'lower', 'keep'] as const

function finite(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

export function parseTrackFitSnapshot(value: unknown): TrackFitSnapshot | null {
  if (typeof value !== 'object' || value === null) return null
  const s = value as Record<string, unknown>
  if (s.version !== TRACKFIT_SNAPSHOT_VERSION || !finite(s.dpi) || !finite(s.sens) || s.dpi <= 0 || s.sens <= 0) return null
  const f = s.fit as Record<string, unknown> | null
  if (typeof f !== 'object' || f === null) return null
  const ok =
    finite(f.gain) &&
    f.gain > 0 &&
    CONFIDENCE.includes(f.confidence as (typeof CONFIDENCE)[number]) &&
    DIRECTION.includes(f.direction as (typeof DIRECTION)[number]) &&
    finite(f.timeOnTargetPct) &&
    finite(f.bestTimeOnTargetPct) &&
    finite(f.horizontalGain) &&
    finite(f.verticalGain) &&
    (f.reactionLagMs === null || finite(f.reactionLagMs)) &&
    finite(f.sampleCount)
  return ok ? (value as TrackFitSnapshot) : null
}

/** The fit to feed the finder for the current setup, or null when it is stale. */
export function trackFitForSetup(snapshot: TrackFitSnapshot, dpi: number, sens: number): FinderTrackFit | null {
  const measured = cmPer360(snapshot.dpi, snapshot.sens)
  const now = cmPer360(dpi, sens)
  return (Math.abs(measured - now) / now) * 100 > TRACKFIT_STALE_PCT ? null : snapshot.fit
}
