/**
 * A.3 independent re-implementation of every formula in PART B and PART C.
 *
 * Deliberately different mechanics from core/sensitivity.ts:
 * - all rational math is exact fixed-point BigInt arithmetic at scale 1e18
 *   (values passed as decimal strings, never as doubles);
 * - trig uses continued-fraction expansions evaluated in fixed point
 *   (tan via its S-fraction; atan via its inverse faithfulness), not Math.tan.
 *
 * The audit test runs both implementations over 10,000 randomized cases plus
 * the A.3 edge cases and fails above 1e-9 relative error, reporting the max.
 */

export const SCALE = 10n ** 18n
// pi to 25+ digits, truncated into scale 1e18.
const PI_SCALED = 3141592653589793238n
const HALF_PI_SCALED = PI_SCALED / 2n

export function fromDecimalString(s: string): bigint {
  const negative = s.startsWith('-')
  const unsigned = negative ? s.slice(1) : s
  const dot = unsigned.indexOf('.')
  const intPart = dot === -1 ? unsigned : unsigned.slice(0, dot)
  const fracPart = dot === -1 ? '' : unsigned.slice(dot + 1)
  if (fracPart.length > 18) throw new RangeError('audit inputs limited to 18 decimals')
  const scaled = BigInt(intPart + fracPart) * 10n ** BigInt(18 - fracPart.length)
  return negative ? -scaled : scaled
}

/** Round-half-up multiply of two non-negative fixed-point values. */
export function fmul(a: bigint, b: bigint): bigint {
  return (a * b + SCALE / 2n) / SCALE
}

/** Round-half-up divide of two non-negative fixed-point values. */
export function fdiv(a: bigint, b: bigint): bigint {
  return (a * SCALE * 2n + b) / (2n * b)
}

/** Multiply by an exact integer factor without precision loss. */
function fmulInt(a: bigint, k: number | bigint): bigint {
  return a * BigInt(k)
}

export function fadd(a: bigint, b: bigint): bigint {
  return a + b
}

export function fsub(a: bigint, b: bigint): bigint {
  return a - b
}

/**
 * tan(x) for x ≠ 0 with |x| < pi/2 via the continued fraction
 *   tan x = x / (1 - x^2/(3 - x^2/(5 - ...)))
 * evaluated tail-first with K terms; odd symmetry extends to negatives.
 */
export function ftan(x: bigint): bigint {
  if (x === 0n) return 0n
  if (x < 0n) return -ftan(-x)
  if (x >= HALF_PI_SCALED) throw new RangeError('audit tan: |x| must be < pi/2')
  const K = 64
  const x2 = fmul(x, x)
  let v = fmulInt(SCALE, 2 * K + 1) // d_K = 2K+1
  for (let i = K - 1; i >= 1; i--) {
    v = fsub(fmulInt(SCALE, 2 * i + 1), fdiv(x2, v))
  }
  const d0 = fsub(SCALE, fdiv(x2, v)) // d0 = 1
  return fdiv(x, d0)
}

/**
 * atan(x) via Lambert's continued fraction
 *   atan x = x / (1 + x^2/(3 + (2x)^2/(5 + (3x)^2/(7 + ...))))
 * i.e. denominator (2i+1) carries numerator ((i+1)·x)^2; odd symmetry extends
 * to negatives. For |x| > 1 uses atan(x) = sign(x)·(pi/2 − atan(1/|x|)).
 */
export function fatan(x: bigint): bigint {
  if (x === 0n) return 0n
  if (x < 0n) return -fatan(-x)
  if (x > SCALE) {
    return fsub(HALF_PI_SCALED, fatan(fdiv(SCALE, x)))
  }
  const K = 64
  const x2 = fmul(x, x)
  let v = fmulInt(SCALE, 2 * K + 1)
  for (let i = K - 1; i >= 1; i--) {
    // v_i = (2i+1) + ((i+1)·x)^2 / v_{i+1}
    const nx = fmulInt(x, i + 1)
    const num = fmul(nx, nx)
    v = fadd(fmulInt(SCALE, 2 * i + 1), fdiv(num, v))
  }
  const d0 = fadd(SCALE, fdiv(x2, v))
  return fdiv(x, d0)
}

const RAD_PER_DEG_SCALED = fdiv(PI_SCALED, 180n * SCALE)

export function degToRad(degFixed: bigint): bigint {
  return fmul(degFixed, RAD_PER_DEG_SCALED)
}

export function radToDeg(radFixed: bigint): bigint {
  return fdiv(radFixed, RAD_PER_DEG_SCALED)
}

/** Canonical decimal string of a fixed-point value (no exponent form). */
export function toDecimalString(v: bigint): string {
  const negative = v < 0n
  const abs = negative ? -v : v
  const whole = abs / SCALE
  const frac = (abs % SCALE).toString().padStart(18, '0').replace(/0+$/, '')
  const body = frac.length === 0 ? whole.toString() : `${whole}.${frac}`
  return negative ? '-' + body : body
}

/** Relative difference of two fixed-point values as a Number. */
export function relativeError(appValue: number, auditFixed: bigint): number {
  const auditValue = Number(auditFixed) / Number(SCALE)
  if (auditValue === 0) return appValue === 0 ? 0 : Infinity
  return Math.abs((appValue - auditValue) / auditValue)
}

// ---- formulas (PART B 1.1/4, PART C E3/E5) ----

const CM_PER_360_AUDIT = fromDecimalString('914.4')
const YAW_AUDIT = fromDecimalString('0.07')
const TWO_SCALED = 2n * SCALE

export function auditCmPer360(dpiStr: string, sensStr: string): bigint {
  const dpi = fromDecimalString(dpiStr)
  const sens = fromDecimalString(sensStr)
  return fdiv(CM_PER_360_AUDIT, fmul(fmul(dpi, sens), YAW_AUDIT))
}

export function auditSensFromCm(dpiStr: string, cmStr: string): bigint {
  const dpi = fromDecimalString(dpiStr)
  const cm = fromDecimalString(cmStr)
  return fdiv(CM_PER_360_AUDIT, fmul(fmul(dpi, YAW_AUDIT), cm))
}

export function auditEdpi(dpiStr: string, sensStr: string): bigint {
  return fmul(fromDecimalString(dpiStr), fromDecimalString(sensStr))
}

export function auditDegPerCount(sensStr: string): bigint {
  return fmul(YAW_AUDIT, fromDecimalString(sensStr))
}

/** Round half up (ties away from zero) at `decimals`, string-digit mechanics. */
export function auditRoundHalfUp(decStr: string, decimals: number): string {
  const negative = decStr.startsWith('-')
  const unsigned = negative ? decStr.slice(1) : decStr
  const dot = unsigned.indexOf('.')
  const intPart = dot === -1 ? unsigned : unsigned.slice(0, dot)
  const fracPart = dot === -1 ? '' : unsigned.slice(dot + 1)
  let keep: string
  let up: boolean
  if (fracPart.length <= decimals) {
    keep = fracPart + '0'.repeat(decimals - fracPart.length)
    up = false
  } else {
    keep = fracPart.slice(0, decimals)
    up = Number(fracPart[decimals]) >= 5
  }
  let combined = intPart + keep
  if (up) {
    // string increment with carry
    const arr = combined.split('')
    let i = arr.length - 1
    while (i >= 0) {
      if (arr[i] === '9') {
        arr[i] = '0'
        i--
      } else {
        arr[i] = String(Number(arr[i]) + 1)
        break
      }
    }
    combined = i < 0 ? '1' + arr.join('') : arr.join('')
  }
  const int = decimals === 0 ? combined : combined.slice(0, combined.length - decimals)
  const result = decimals === 0 ? int : `${int}.${combined.slice(combined.length - decimals)}`
  return negative ? '-' + result : result
}

export function auditRoundToValorantPrecision(
  dpiStr: string,
  sensStr: string,
  decimals: number
): { sens: string; exactCm: bigint; requestedCm: bigint; deltaCm: number; deltaPercent: number } {
  const rounded = auditRoundHalfUp(sensStr, decimals)
  const exactCm = auditCmPer360(dpiStr, rounded)
  const requestedCm = auditCmPer360(dpiStr, sensStr)
  const deltaCm = Number(exactCm - requestedCm) / Number(SCALE)
  const deltaPercent = (deltaCm / (Number(requestedCm) / Number(SCALE))) * 100
  return { sens: rounded, exactCm, requestedCm, deltaCm, deltaPercent }
}

export function auditAngleToPixels(angleDegStr: string, viewportWidthPx: number, hFovDeg: string): bigint {
  const angle = degToRad(fromDecimalString(angleDegStr))
  const tanAngle = ftan(angle)
  const halfFov = degToRad(fdiv(fromDecimalString(hFovDeg), TWO_SCALED))
  const tanHalf = ftan(halfFov)
  const wHalf = fmul(fromDecimalString(String(viewportWidthPx)), fromDecimalString('0.5'))
  return fmul(wHalf, fdiv(tanAngle, tanHalf))
}

export function auditPixelToAngle(px: number, viewportWidthPx: number, hFovDeg: string): bigint {
  const tanHalf = ftan(degToRad(fdiv(fromDecimalString(hFovDeg), TWO_SCALED)))
  // r = (2*px / width); the projection ratio the app feeds into atan.
  const r = fdiv(fmul(fromDecimalString(String(2 * px)), SCALE), fmul(fromDecimalString(String(viewportWidthPx)), SCALE))
  const angleRad = fatan(fmul(r, tanHalf))
  return radToDeg(angleRad)
}

export function auditVFovFromHFov(hFovDeg: string, aspectNum: number, aspectDen: number): bigint {
  const halfFov = degToRad(fdiv(fromDecimalString(hFovDeg), TWO_SCALED))
  const tanHalf = ftan(halfFov)
  const aspect = fdiv(fmulInt(SCALE, aspectNum), fmulInt(SCALE, aspectDen))
  const halfV = fatan(fdiv(tanHalf, aspect))
  return radToDeg(fadd(halfV, halfV))
}

const BASE_FOV_DEG = fromDecimalString('103')

export function auditScopedDegPerCountModelA(zoomStr: string, sensStr: string, multStr: string): bigint {
  const zoom = fromDecimalString(zoomStr)
  const zoomFov = fdiv(BASE_FOV_DEG, zoom)
  const tanZoom = ftan(degToRad(fdiv(zoomFov, TWO_SCALED)))
  const tanBase = ftan(degToRad(fdiv(BASE_FOV_DEG, TWO_SCALED)))
  const scale = fdiv(tanZoom, tanBase)
  return fmul(fmul(fmul(YAW_AUDIT, fromDecimalString(sensStr)), fromDecimalString(multStr)), scale)
}

export function auditScopedDegPerCountModelB(sensStr: string, multStr: string): bigint {
  return fmul(fmul(YAW_AUDIT, fromDecimalString(sensStr)), fromDecimalString(multStr))
}

export function auditScopedDegPerCountModelC(sensStr: string, multStr: string, kStr: string): bigint {
  return fmul(fmul(YAW_AUDIT, fromDecimalString(sensStr)), fmul(fromDecimalString(multStr), fromDecimalString(kStr)))
}
