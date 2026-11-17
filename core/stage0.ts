/**
 * Stage 0 calibration core (PART B 3).
 *
 * Pure models and validation for:
 * - the hardware profile form (B3.1) with the DeathAdder Essential
 *   pre-filled from the Phase 0 verified data (data/verified/10-deathadder.json);
 * - the Windows checklist (B3.3): items the app can verify are set
 *   automatically, the rest are manual checkboxes the user confirms;
 * - the constant-DPI rule (B3.5): DPI is locked for the whole assessment;
 *   changing it invalidates the session.
 *
 * Multiplier precision is NOT validated against a decimal bound: the range
 * and precision of the ADS/Scoped multiplier fields are unverified (Phase 0
 * item 5) — only "positive finite" is enforced. No invented facts.
 */

import { effectiveCpi, type CpiAuditResult } from './cpi'
import { SENS_DECIMALS } from './sensitivity'

/** The user's DPI range, implemented exactly as specified (PART B 1.2). */
export const DPI_MIN = 200
export const DPI_MAX = 6400

export interface MouseProfile {
  model: string
  nominalDpi: number
  pollingHz: number
  ipsMax: number
  accelerationG: number
  /** Always "unconfirmed" for this mouse; no logic may branch on it (B1.2). */
  sensorModel: 'unconfirmed'
  weightG: number
}

/** Pre-filled mouse defaults — every value from data/verified/10-deathadder.json. */
export const DEATHADDER_ESSENTIAL_DEFAULTS: MouseProfile = {
  model: 'Razer DeathAdder Essential',
  nominalDpi: 800,
  pollingHz: 1000,
  ipsMax: 220,
  accelerationG: 30,
  sensorModel: 'unconfirmed',
  weightG: 96
}

export type DisplayMode = 'stretched' | 'letterboxed'

export interface HardwareProfile {
  mouse: MouseProfile
  /** The DPI the assessment runs at; locked at completion (B3.5). */
  dpi: number
  mousePadSizeCm: number | null
  mousePadSurface: string | null
  gripStyle: string | null
  monitorResolutionWidthPx: number
  monitorResolutionHeightPx: number
  monitorRefreshHz: number
  monitorDiagonalInches: number
  aspectRatio: string
  displayMode: DisplayMode
  /** The user's current in-game values, for the "what changed" comparison. */
  currentValorantSens: number
  currentAdsMult: number
  currentScopedMult: number
}

export interface WindowsChecklistItem {
  id: 'pointer-precision-off' | 'pointer-speed-6of11' | 'raw-input-confirmed' | 'synapse-polling-1000' | 'no-sensitivity-stages'
  label: string
  /** 'auto' items are verified by the app; 'manual' items the user confirms. */
  mode: 'auto' | 'manual'
  confirmed: boolean
  /** For auto items: how the app verified it (shown to the user). */
  autoEvidence: string | null
}

/** The B3.3 checklist in its specified order; manual items start unconfirmed. */
export function initialWindowsChecklist(): WindowsChecklistItem[] {
  return [
    { id: 'pointer-precision-off', label: 'Enhance pointer precision is off', mode: 'manual', confirmed: false, autoEvidence: null },
    { id: 'pointer-speed-6of11', label: 'Windows pointer speed is set to 6 of 11', mode: 'manual', confirmed: false, autoEvidence: null },
    { id: 'raw-input-confirmed', label: 'Raw (unadjusted) input confirmed working', mode: 'auto', confirmed: false, autoEvidence: null },
    { id: 'synapse-polling-1000', label: 'Synapse polling rate is 1000 Hz', mode: 'manual', confirmed: false, autoEvidence: null },
    { id: 'no-sensitivity-stages', label: 'No Synapse "sensitivity stages" conflicts', mode: 'manual', confirmed: false, autoEvidence: null }
  ]
}

/** Record an auto-verified item (e.g. raw input confirmed via the E8 flow). */
export function confirmAutoItem(items: WindowsChecklistItem[], id: WindowsChecklistItem['id'], evidence: string): WindowsChecklistItem[] {
  return items.map((item) =>
    item.id === id && item.mode === 'auto' ? { ...item, confirmed: true, autoEvidence: evidence } : item
  )
}

/** A checklist is complete when every item is confirmed. */
export function checklistComplete(items: WindowsChecklistItem[]): boolean {
  return items.every((item) => item.confirmed)
}

export interface Stage0Completion {
  profile: HardwareProfile
  checklist: WindowsChecklistItem[]
  /** CPI audit, if run; the effective CPI every calculation must use. */
  cpiAudit: CpiAuditResult | null
  effectiveCpi: number
  displayCalibrationPassed: boolean
}

/**
 * Validate a hardware profile. Throws RangeError with a specific message on
 * the first invalid field. Strings are not enum-constrained (grip style,
 * pad surface are free-form per B3.1); numeric fields are.
 */
export function validateHardwareProfile(profile: HardwareProfile): void {
  if (!Number.isInteger(profile.dpi) || profile.dpi < DPI_MIN || profile.dpi > DPI_MAX) {
    throw new RangeError(`dpi must be an integer in ${DPI_MIN}–${DPI_MAX} (B1.2 user range)`)
  }
  // B1.2: the nominal DPI (the value the CPI audit checks against) is a DPI
  // of this mouse and obeys the same exact user range.
  if (!Number.isInteger(profile.mouse.nominalDpi) || profile.mouse.nominalDpi < DPI_MIN || profile.mouse.nominalDpi > DPI_MAX) {
    throw new RangeError(`mouse.nominalDpi must be an integer in ${DPI_MIN}–${DPI_MAX} (B1.2 user range)`)
  }
  if (!Number.isFinite(profile.mouse.pollingHz) || profile.mouse.pollingHz <= 0) {
    throw new RangeError('pollingHz must be a positive finite number')
  }
  if (
    !Number.isInteger(profile.monitorResolutionWidthPx) ||
    !Number.isInteger(profile.monitorResolutionHeightPx) ||
    profile.monitorResolutionWidthPx <= 0 ||
    profile.monitorResolutionHeightPx <= 0
  ) {
    throw new RangeError('monitor resolution must be positive integers')
  }
  if (!Number.isFinite(profile.monitorRefreshHz) || profile.monitorRefreshHz <= 0) {
    throw new RangeError('monitorRefreshHz must be a positive finite number')
  }
  if (!Number.isFinite(profile.monitorDiagonalInches) || profile.monitorDiagonalInches <= 0) {
    throw new RangeError('monitorDiagonalInches must be a positive finite number')
  }
  if (profile.displayMode !== 'stretched' && profile.displayMode !== 'letterboxed') {
    throw new RangeError('displayMode must be "stretched" or "letterboxed"')
  }
  // Sens field precision is the verified 3-decimal limit (valorant.config.json).
  const sensDecimals = decimalsOf(profile.currentValorantSens)
  if (!Number.isFinite(profile.currentValorantSens) || profile.currentValorantSens <= 0) {
    throw new RangeError('currentValorantSens must be a positive finite number')
  }
  if (sensDecimals > SENS_DECIMALS) {
    throw new RangeError(`currentValorantSens must have at most ${SENS_DECIMALS} decimals (B1.5)`)
  }
  // Multiplier ranges are unverified (Phase 0 item 5): positive finite only.
  if (!Number.isFinite(profile.currentAdsMult) || profile.currentAdsMult <= 0) {
    throw new RangeError('currentAdsMult must be a positive finite number')
  }
  if (!Number.isFinite(profile.currentScopedMult) || profile.currentScopedMult <= 0) {
    throw new RangeError('currentScopedMult must be a positive finite number')
  }
}

function decimalsOf(value: number): number {
  const s = String(value)
  const dot = s.indexOf('.')
  return dot === -1 ? 0 : s.length - dot - 1
}

/**
 * The constant-DPI rule (B3.5): changing DPI mid-run invalidates the
 * session. Returns true when the two DPI values differ (i.e. the session
 * must be invalidated and a new one started).
 */
export function dpiChangeInvalidates(sessionDpi: number, newDpi: number): boolean {
  return sessionDpi !== newDpi
}

/** Assemble the Stage 0 completion record, applying the CPI-audit verdict. */
export function buildStage0Completion(
  profile: HardwareProfile,
  checklist: WindowsChecklistItem[],
  cpiAudit: CpiAuditResult | null,
  displayCalibrationPassed: boolean
): Stage0Completion {
  validateHardwareProfile(profile)
  const effective = cpiAudit === null ? profile.dpi : effectiveCpi(cpiAudit, profile.dpi)
  return {
    profile,
    checklist,
    cpiAudit,
    effectiveCpi: effective,
    displayCalibrationPassed
  }
}
