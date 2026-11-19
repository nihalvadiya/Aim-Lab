/**
 * Core sensitivity math for Valorant — PART B 4 (+ PART C E5).
 *
 * Pure functions only; no DOM, no I/O. Constants come from the root
 * `valorant.config.json`, whose values are sourced from
 * docs/VERIFICATION_REPORT.md (Phase 0, retrieved 2026-11-17, patch 13.10).
 *
 * Sign/rounding conventions:
 * - Rounding of the sensitivity value is decimal-correct round half away from
 *   zero (ties up), computed on the canonical decimal string of the value.
 * - An independent re-implementation used by the A.3 audit lives in
 *   tests/audit/fixedpoint.ts; discrepancies above 1e-9 relative fail CI.
 */
import config from '../valorant.config.json'

export const YAW_DEG_PER_COUNT: number = config.yaw.degreesPerCount
export const H_FOV_DEG: number = config.fov.horizontalDeg16x9
export const SENS_DECIMALS: number = config.sensField.decimals
export const SENS_MIN: number = config.sensField.min
export const SENS_MAX: number = config.sensField.max
export const SENSOR_IPS_MAX: number = config.hardware.ipsMax
export const SENSOR_IPS_GUARD: number = SENSOR_IPS_MAX * config.hardware.ipsGuardFraction

const CM_PER_INCH = 2.54
const CM_PER_360 = 360 * CM_PER_INCH // 914.4
const RAD_PER_DEG = Math.PI / 180
const TAN_HALF_BASE_FOV = Math.tan((H_FOV_DEG / 2) * RAD_PER_DEG)

function assertPositive(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive finite number`)
  }
}

function assertNonNegative(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative finite number`)
  }
}

function assertInteger(value: number, name: string): void {
  if (!Number.isInteger(value)) {
    throw new RangeError(`${name} must be an integer`)
  }
}

/** cm/360 for a given DPI and in-game sensitivity. */
export function cmPer360(dpi: number, sens: number): number {
  assertPositive(dpi, 'dpi')
  assertPositive(sens, 'sens')
  return CM_PER_360 / (dpi * sens * YAW_DEG_PER_COUNT)
}

/** In-game sensitivity that produces the requested cm/360 at a DPI. */
export function sensFromCm(dpi: number, cm360: number): number {
  assertPositive(dpi, 'dpi')
  assertPositive(cm360, 'cm360')
  return CM_PER_360 / (dpi * YAW_DEG_PER_COUNT * cm360)
}

/** eDPI is only comparable inside Valorant (PART B 1.1). */
export function edpi(dpi: number, sens: number): number {
  assertPositive(dpi, 'dpi')
  assertPositive(sens, 'sens')
  return dpi * sens
}

/** Degrees rotated by a single mouse count at this sensitivity. */
export function degPerCount(sens: number): number {
  assertPositive(sens, 'sens')
  return YAW_DEG_PER_COUNT * sens
}

function pow10(exponent: number): bigint {
  let result = 1n
  for (let i = 0; i < exponent; i++) result *= 10n
  return result
}

/**
 * Expand a finite number to its canonical (shortest round-trip) decimal
 * string without exponent notation. Undefined for non-finite input.
 */
export function toPlainDecimalString(x: number): string {
  if (!Number.isFinite(x)) throw new RangeError('value must be finite')
  const raw = x.toString()
  const eIndex = raw.indexOf('e')
  if (eIndex === -1) return raw
  const mantissa = raw.slice(0, eIndex)
  const exponent = Number(raw.slice(eIndex + 1))
  const negative = mantissa.startsWith('-')
  const unsigned = negative ? mantissa.slice(1) : mantissa
  const dot = unsigned.indexOf('.')
  const digits = unsigned.replace('.', '')
  const point = (dot === -1 ? unsigned.length : dot) + exponent
  let plain: string
  if (point <= 0) {
    plain = '0.' + '0'.repeat(-point) + digits
  } else {
    // For doubles, exponent form only occurs for |x| < 1e-6 (point <= -6)
    // or |x| >= 1e21 (point >= 22, while digits.length <= 17), so `point`
    // is never strictly inside the digit string here — no mid-split case.
    plain = digits + '0'.repeat(point - digits.length)
  }
  return negative ? '-' + plain : plain
}

/**
 * Round to `decimals` places with decimal-correct half-up (ties away from
 * zero) semantics, operating on the canonical decimal string of the value.
 * This is the one rounding rule the app defines for sensitivity values.
 * Exported for the audit and unit tests; not for general use.
 */
export function roundHalfUpDecimal(x: number, decimals: number): number {
  if (!Number.isFinite(x)) throw new RangeError('value must be finite')
  assertInteger(decimals, 'decimals')
  if (decimals < 0) throw new RangeError('decimals must be non-negative')
  const plain = toPlainDecimalString(x)
  const negative = plain.startsWith('-')
  const unsigned = negative ? plain.slice(1) : plain
  const dot = unsigned.indexOf('.')
  const intPart = dot === -1 ? unsigned : unsigned.slice(0, dot)
  const fracPart = dot === -1 ? '' : unsigned.slice(dot + 1)
  let digits: bigint
  let fracLen: number
  if (fracPart.length <= decimals) {
    fracLen = decimals
    digits = BigInt(intPart + fracPart + '0'.repeat(fracLen - fracPart.length))
  } else {
    fracLen = fracPart.length
    digits = BigInt(intPart + fracPart)
    // Count of 10^-decimals steps after half-up rounding of the dropped tail.
    const step = pow10(fracLen - decimals)
    digits = (digits + step / 2n) / step
    fracLen = decimals
  }
  const scale = pow10(fracLen)
  const whole = digits / scale
  const frac = (digits % scale).toString().padStart(fracLen, '0')
  const joined = fracLen === 0 ? whole.toString() : `${whole.toString()}.${frac}`
  return Number(negative ? '-' + joined : joined)
}

export interface RoundedSens {
  /** The value to enter in Valorant. */
  sens: number
  /** cm/360 produced by the rounded value at this DPI. */
  exactCm: number
  /** cm/360 of the unrounded value at this DPI. */
  requestedCm: number
  /** exactCm - requestedCm. */
  deltaCm: number
  /** Relative rounding error in percent (E5). */
  deltaPercent: number
}

/**
 * Round a sensitivity to Valorant's field precision and report the exact
 * resulting cm/360 and the rounding error (B4.2/E5 needs dpi because
 * requestedCm/exactCm are DPI-dependent).
 */
export function roundToValorantPrecision(
  sens: number,
  dpi: number,
  decimals: number = SENS_DECIMALS
): RoundedSens {
  assertPositive(sens, 'sens')
  assertPositive(dpi, 'dpi')
  assertInteger(decimals, 'decimals')
  const rounded = roundHalfUpDecimal(sens, decimals)
  const requestedCm = cmPer360(dpi, sens)
  const exactCm = cmPer360(dpi, rounded)
  const deltaCm = exactCm - requestedCm
  const deltaPercent = (deltaCm / requestedCm) * 100
  return { sens: rounded, exactCm, requestedCm, deltaCm, deltaPercent }
}

/** DPI values available as factory stages in Razer Synapse (Phase 0 item 10). */
export const SYNAPSE_FACTORY_DPIS: readonly number[] = [400, 800, 1600, 3200, 6400]

export interface DpiCandidate {
  dpi: number
  /** Rounded sensitivity at this DPI for the requested cm/360. */
  sens: number
  exactCm: number
  errorCm: number
  errorPercent: number
  synapseTier: 'factory' | 'hundred' | 'other'
  /** Set for DPI above 3200: sensor smoothness at extreme DPI is unverified. */
  highDpiWarning: string | null
}

export interface DpiSearchResult {
  targetCm360: number
  decimals: number
  candidates: DpiCandidate[]
}

/**
 * Enumerate every integer DPI in the range, compute the sens that hits the
 * target, round it to Valorant precision, and rank by the E5 order:
 * 1. smallest post-rounding cm/360 error,
 * 2. higher sensitivity (smaller relative rounding error),
 * 3. DPI values the user can set in Synapse (factory stage, then 100-step).
 */
export function bestDpiForTarget(
  cm360Target: number,
  dpiRange: readonly [number, number] = [200, 6400],
  decimals: number = SENS_DECIMALS,
  limit: number = 5
): DpiSearchResult {
  assertPositive(cm360Target, 'cm360Target')
  assertInteger(decimals, 'decimals')
  assertInteger(limit, 'limit')
  if (limit < 1) throw new RangeError('limit must be at least 1')
  const [lo, hi] = dpiRange
  assertInteger(lo, 'dpiRange[0]')
  assertInteger(hi, 'dpiRange[1]')
  if (lo < 1 || hi < lo) throw new RangeError('dpiRange must satisfy 1 <= lo <= hi')

  interface Scored extends DpiCandidate {
    quantizedError: number
  }
  const scored: Scored[] = []
  for (let dpi = lo; dpi <= hi; dpi++) {
    const exact = sensFromCm(dpi, cm360Target)
    const { sens, exactCm, deltaCm } = roundToValorantPrecision(exact, dpi, decimals)
    const errorCm = Math.abs(deltaCm)
    const errorPercent = Math.abs((deltaCm / cm360Target) * 100)
    // Tie bucket at 1e-10 relative so near-equal candidates fall through to
    // the next preference levels deterministically.
    const quantizedError = Math.round((errorCm / cm360Target) * 1e10)
    const synapseTier = SYNAPSE_FACTORY_DPIS.includes(dpi)
      ? 'factory'
      : dpi % 100 === 0
        ? 'hundred'
        : 'other'
    scored.push({
      dpi,
      sens,
      exactCm,
      errorCm,
      errorPercent,
      synapseTier,
      highDpiWarning: dpi > 3200 ? 'verify smoothness on your sensor' : null,
      quantizedError
    })
  }
  // Stable sort (ES2019+ TimSort): full ties keep the enumeration's
  // DPI-ascending order, so no dpi term is needed (and each dpi occurs
  // exactly once, making an equality outcome there unreachable).
  scored.sort(
    (a, b) =>
      a.quantizedError - b.quantizedError ||
      b.sens - a.sens ||
      a.synapseTier.localeCompare(b.synapseTier)
  )
  const candidates: DpiCandidate[] = scored.slice(0, limit).map(({ quantizedError: _q, ...rest }) => rest)
  return { targetCm360: cm360Target, decimals, candidates }
}

/**
 * Exact rectilinear projection (the verified FOV model): a direction rotated
 * `angleDeg` from the view axis projects to a horizontal pixel offset from
 * screen centre of (w/2) · tan(θ) / tan(hFOV/2). Points beyond the FOV edge
 * project outside the viewport (valid math, invalid visibility).
 */
export function angleToPixels(angleDeg: number, viewportWidthPx: number, hFovDeg: number = H_FOV_DEG): number {
  if (!Number.isFinite(angleDeg) || Math.abs(angleDeg) >= 90) {
    throw new RangeError('angleDeg must be finite with |angle| < 90 degrees')
  }
  assertPositive(viewportWidthPx, 'viewportWidthPx')
  if (!Number.isFinite(hFovDeg) || hFovDeg <= 0 || hFovDeg >= 180) {
    throw new RangeError('hFovDeg must satisfy 0 < hFovDeg < 180')
  }
  const tanAngle = Math.tan(angleDeg * RAD_PER_DEG)
  return (viewportWidthPx / 2) * (tanAngle / Math.tan((hFovDeg / 2) * RAD_PER_DEG))
}

/** Exact inverse of angleToPixels. */
export function pixelToAngle(px: number, viewportWidthPx: number, hFovDeg: number = H_FOV_DEG): number {
  if (!Number.isFinite(px)) throw new RangeError('px must be finite')
  assertPositive(viewportWidthPx, 'viewportWidthPx')
  if (!Number.isFinite(hFovDeg) || hFovDeg <= 0 || hFovDeg >= 180) {
    throw new RangeError('hFovDeg must satisfy 0 < hFovDeg < 180')
  }
  const ratio = (2 * px) / viewportWidthPx
  // tan(theta) = (2px/w) · tan(hFov/2) — the exact inverse of angleToPixels.
  return Math.atan(ratio * Math.tan((hFovDeg / 2) * RAD_PER_DEG)) / RAD_PER_DEG
}

/** Vertical FOV for a horizontal FOV at a display aspect ratio (w/h). */
export function vFovFromHFov(hFovDeg: number, aspect: number): number {
  if (!Number.isFinite(hFovDeg) || hFovDeg <= 0 || hFovDeg >= 180) {
    throw new RangeError('hFovDeg must satisfy 0 < hFovDeg < 180')
  }
  assertPositive(aspect, 'aspect')
  return 2 * (Math.atan(Math.tan((hFovDeg / 2) * RAD_PER_DEG) / aspect) / RAD_PER_DEG)
}

/**
 * The exact inverse of `vFovFromHFov` (E9): horizontal FOV for a LOCKED
 * vertical FOV at a display aspect ratio. Needed because PART B only pins
 * the 103° figure as the horizontal FOV "at 16:9"; which axis Valorant
 * actually locks at other aspect ratios is unverified (E9), so the app must
 * be able to compute either direction once the user picks which axis to
 * treat as locked.
 */
export function hFovFromVFov(vFovDeg: number, aspect: number): number {
  if (!Number.isFinite(vFovDeg) || vFovDeg <= 0 || vFovDeg >= 180) {
    throw new RangeError('vFovDeg must satisfy 0 < vFovDeg < 180')
  }
  assertPositive(aspect, 'aspect')
  return 2 * (Math.atan(Math.tan((vFovDeg / 2) * RAD_PER_DEG) * aspect) / RAD_PER_DEG)
}

/**
 * Pluggable scope model (PART B 1.5 + E3).
 * A: angular-consistent, zoomFov = 103°/zoom (favoured by the audit).
 * B: pure multiplier.
 * C: free fitted scale per zoom level (wizard output).
 */
export interface ScopeModelA {
  kind: 'A'
}
export interface ScopeModelB {
  kind: 'B'
}
export interface ScopeModelC {
  kind: 'C'
  kZoom: number
}
export type ScopeModel = ScopeModelA | ScopeModelB | ScopeModelC

/** Effective degrees per mouse count while zoomed. */
export function scopedDegPerCount(model: ScopeModel, zoom: number, sens: number, multiplier: number): number {
  assertPositive(zoom, 'zoom')
  assertPositive(sens, 'sens')
  assertNonNegative(multiplier, 'multiplier')
  const base = YAW_DEG_PER_COUNT * sens * multiplier
  switch (model.kind) {
    case 'B':
      return base
    case 'A': {
      const zoomFovRad = ((H_FOV_DEG / zoom) / 2) * RAD_PER_DEG
      return base * (Math.tan(zoomFovRad) / TAN_HALF_BASE_FOV)
    }
    case 'C':
      assertPositive(model.kZoom, 'kZoom')
      return base * model.kZoom
  }
}

/**
 * "Keep my scoped feel" (E3): when only the base sensitivity changes, the
 * multiplier that preserves the scoped degrees/count under any model where
 * scoped rotation is proportional to sens × mult.
 */
export function keepScopedFeelMultiplier(oldSens: number, oldMult: number, newSens: number): number {
  assertPositive(oldSens, 'oldSens')
  assertNonNegative(oldMult, 'oldMult')
  assertPositive(newSens, 'newSens')
  return (oldSens * oldMult) / newSens
}

/** A concrete DPI + in-game sensitivity that realises a cm/360 target. */
export interface SettingForCm360 {
  readonly dpi: number
  /** The value to enter in Valorant (3 decimals). */
  readonly sens: number
  /** cm/360 the rounded setting actually produces. */
  readonly exactCm360: number
  /** (exact − requested) / requested × 100. */
  readonly roundingErrorPct: number
}

/**
 * The setting to hand a player for a cm/360 target: stay at their DPI unless
 * that DPI cannot express the target within 0.5 % after Valorant's 3-decimal
 * rounding (far below what a hand can feel); otherwise the nearest DPI that
 * can. One shared rule so every screen and the analyst round identically.
 */
export function settingForCm360(cm360Target: number, currentDpi: number): SettingForCm360 {
  assertPositive(cm360Target, 'cm360Target')
  assertPositive(currentDpi, 'currentDpi')
  if (!Number.isInteger(currentDpi)) throw new RangeError('currentDpi must be an integer')
  const atCurrent = roundToValorantPrecision(sensFromCm(currentDpi, cm360Target), currentDpi)
  if (Math.abs(atCurrent.deltaPercent) <= 0.5) {
    return { dpi: currentDpi, sens: atCurrent.sens, exactCm360: atCurrent.exactCm, roundingErrorPct: atCurrent.deltaPercent }
  }
  // Nearest DPI to the current one; the stable sort keeps the better-ranked
  // candidate when two are equally near. bestDpiForTarget always returns some.
  const nearest = [...bestDpiForTarget(cm360Target, [200, 6400], SENS_DECIMALS, 5).candidates].sort(
    (a, b) => Math.abs(a.dpi - currentDpi) - Math.abs(b.dpi - currentDpi)
  )[0] as DpiCandidate
  return { dpi: nearest.dpi, sens: nearest.sens, exactCm360: nearest.exactCm, roundingErrorPct: nearest.errorPercent }
}
