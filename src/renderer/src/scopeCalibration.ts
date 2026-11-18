/**
 * Scope Calibration records (PART B 1.5 / E3, Stage 7 gate).
 *
 * The wizard measures the user's real 360° scoped distance at each zoom and
 * fits one of the three audited scope models. Stage 7 refuses to start until a
 * record exists for both 2.5x and 5x, so the stage never assumes a formula.
 */
import {
  YAW_DEG_PER_COUNT,
  scopedDegPerCount,
  type ScopeModel
} from '../../../core/sensitivity'

export interface ZoomCalibration {
  readonly zoom: number
  readonly measuredCm360: number
  readonly baseSens: number
  readonly multiplier: number
  readonly model: ScopeModel
}

export interface ScopeCalibrationRecord {
  readonly version: 1
  readonly entries: readonly ZoomCalibration[]
  readonly updatedAt: string
}

export const SCOPE_CALIBRATION_KEY = 'aimlab.scope-calibration.v1'
const MODEL_TOLERANCE = 0.01

export function cm360For(model: ScopeModel, zoom: number, sens: number, multiplier: number): number {
  const degPerCount = scopedDegPerCount(model, zoom, sens, multiplier)
  return (360 * 2.54) / degPerCount
}

/**
 * Fit a model to a measured scoped 360° distance. A and B are accepted when
 * within 1%; otherwise model C is fitted exactly (k = measured dpc / base dpc).
 * A wins a tie because it is the audit-favoured angular model.
 */
export function fitScopeModel(zoom: number, measuredCm360: number, sens: number, multiplier: number): ScopeModel {
  if (!Number.isFinite(zoom) || zoom <= 1) throw new RangeError('zoom must be above 1')
  if (!Number.isFinite(measuredCm360) || measuredCm360 <= 0) throw new RangeError('measuredCm360 must be positive')
  if (!Number.isFinite(sens) || sens <= 0) throw new RangeError('sens must be positive')
  if (!Number.isFinite(multiplier) || multiplier < 0) throw new RangeError('multiplier must be non-negative')
  const a = cm360For({ kind: 'A' }, zoom, sens, multiplier)
  const b = cm360For({ kind: 'B' }, zoom, sens, multiplier)
  if (Math.abs(a - measuredCm360) / measuredCm360 <= MODEL_TOLERANCE) return { kind: 'A' }
  if (Math.abs(b - measuredCm360) / measuredCm360 <= MODEL_TOLERANCE) return { kind: 'B' }
  const measuredDegPerCount = (360 * 2.54) / measuredCm360
  const baseDegPerCount = YAW_DEG_PER_COUNT * sens * multiplier
  return { kind: 'C', kZoom: measuredDegPerCount / baseDegPerCount }
}

export function makeCalibration(
  zoom: number,
  measuredCm360: number,
  sens: number,
  multiplier: number
): ZoomCalibration {
  return {
    zoom,
    measuredCm360,
    baseSens: sens,
    multiplier,
    model: fitScopeModel(zoom, measuredCm360, sens, multiplier)
  }
}

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

function isModel(value: unknown): value is ScopeModel {
  if (typeof value !== 'object' || value === null) return false
  const kind = (value as { kind?: unknown }).kind
  if (kind === 'A' || kind === 'B') return true
  if (kind !== 'C') return false
  const k = (value as { kZoom?: unknown }).kZoom
  return typeof k === 'number' && Number.isFinite(k) && k > 0
}

function isEntry(value: unknown): value is ZoomCalibration {
  if (typeof value !== 'object' || value === null) return false
  const entry = value as Record<string, unknown>
  return (
    typeof entry.zoom === 'number' &&
    Number.isFinite(entry.zoom) &&
    entry.zoom > 1 &&
    typeof entry.measuredCm360 === 'number' &&
    Number.isFinite(entry.measuredCm360) &&
    entry.measuredCm360 > 0 &&
    typeof entry.baseSens === 'number' &&
    Number.isFinite(entry.baseSens) &&
    entry.baseSens > 0 &&
    typeof entry.multiplier === 'number' &&
    Number.isFinite(entry.multiplier) &&
    entry.multiplier >= 0 &&
    isModel(entry.model)
  )
}

export function loadScopeCalibration(): ScopeCalibrationRecord | null {
  const store = storage()
  if (store === null) return null
  try {
    const raw = store.getItem(SCOPE_CALIBRATION_KEY)
    if (raw === null) return null
    const parsed = JSON.parse(raw) as { version?: unknown; entries?: unknown; updatedAt?: unknown }
    if (parsed.version !== 1 || !Array.isArray(parsed.entries) || typeof parsed.updatedAt !== 'string') return null
    if (!parsed.entries.every(isEntry)) return null
    return { version: 1, entries: parsed.entries, updatedAt: parsed.updatedAt }
  } catch {
    return null
  }
}

export function saveScopeCalibration(entries: readonly ZoomCalibration[]): ScopeCalibrationRecord {
  const record: ScopeCalibrationRecord = {
    version: 1,
    entries,
    updatedAt: new Date().toISOString()
  }
  const store = storage()
  if (store === null) throw new Error('localStorage is unavailable')
  store.setItem(SCOPE_CALIBRATION_KEY, JSON.stringify(record))
  return record
}

/** True when every zoom Stage 7 uses has a calibration entry. */
export function calibratedZooms(record: ScopeCalibrationRecord | null, zooms: readonly number[]): number[] {
  if (record === null) return []
  return zooms.filter((zoom) => record.entries.some((entry) => entry.zoom === zoom))
}

export function entryFor(record: ScopeCalibrationRecord | null, zoom: number): ZoomCalibration | null {
  return record?.entries.find((entry) => entry.zoom === zoom) ?? null
}
