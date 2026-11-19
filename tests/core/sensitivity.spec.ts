/**
 * PART B 4 unit tests for core/sensitivity.ts: math goldens (B15), the E5
 * worked rounding example, the E3 Model A reference values for all six zoom
 * levels, property-based tests (round-trip, monotonicity, eDPI invariance)
 * and the branch/boundary cases needed for 100% branch coverage (B4).
 */
import { describe, expect, it } from 'vitest'
import {
  H_FOV_DEG,
  SENS_DECIMALS,
  SENS_MAX,
  SENS_MIN,
  SENSOR_IPS_GUARD,
  SENSOR_IPS_MAX,
  SYNAPSE_FACTORY_DPIS,
  YAW_DEG_PER_COUNT,
  angleToPixels,
  bestDpiForTarget,
  cmPer360,
  degPerCount,
  edpi,
  keepScopedFeelMultiplier,
  pixelToAngle,
  roundHalfUpDecimal,
  roundToValorantPrecision,
  scopedDegPerCount,
  sensFromCm,
  toPlainDecimalString,
  vFovFromHFov,
  hFovFromVFov
} from '../../core/sensitivity'

describe('math goldens (PART B 15)', () => {
  it('800 DPI × 0.35 → 46.65 cm/360 (±0.01) and 280 eDPI', () => {
    expect(cmPer360(800, 0.35)).toBeCloseTo(46.65, 2)
    expect(edpi(800, 0.35)).toBe(280)
  })

  it('degrees per count at 0.35 is 0.0245 (E5 quantization)', () => {
    expect(degPerCount(0.35)).toBeCloseTo(0.0245, 10)
  })

  it('round-trips sens↔cm within precision', () => {
    const sens = 0.4711
    const dpi = 1600
    const back = sensFromCm(dpi, cmPer360(dpi, sens))
    expect(back).toBeCloseTo(sens, 12)
  })

  it('DPI×sens invariance at constant eDPI', () => {
    const ed = 420
    const cmA = cmPer360(800, ed / 800)
    const cmB = cmPer360(400, ed / 400)
    expect(cmA).toBeCloseTo(cmB, 12)
  })

  it('monotonicity: cm/360 and sens-from-cm strictly decrease as DPI or sens increases', () => {
    // cm/360 strictly decreases in sens (fixed DPI) and in DPI (fixed sens).
    let prevSens = cmPer360(800, 0.001)
    for (let sens = 0.002; sens <= 10.0001; sens += 0.37) {
      const v = cmPer360(800, sens)
      expect(v).toBeLessThan(prevSens)
      prevSens = v
    }
    let prevDpi = cmPer360(200, 0.35)
    for (let dpi = 201; dpi <= 6400; dpi += 173) {
      const v = cmPer360(dpi, 0.35)
      expect(v).toBeLessThan(prevDpi)
      prevDpi = v
    }
    // sensFromCm strictly decreases in DPI for a fixed cm/360 target.
    let prevBack = sensFromCm(200, 40)
    for (let dpi = 201; dpi <= 6400; dpi += 173) {
      const v = sensFromCm(dpi, 40)
      expect(v).toBeLessThan(prevBack)
      prevBack = v
    }
  })

  it('rounding delta is reported correctly for every DPI in 200–6400', () => {
    for (let dpi = 200; dpi <= 6400; dpi++) {
      const target = 40
      const exact = sensFromCm(dpi, target)
      const r = roundToValorantPrecision(exact, dpi, SENS_DECIMALS)
      expect(r.exactCm).toBeCloseTo(cmPer360(dpi, r.sens), 12)
      expect(r.requestedCm).toBeCloseTo(target, 9)
      // E5 worst-case relative rounding error: (0.5·10^-d)/sens
      const bound = (0.5 * Math.pow(10, -SENS_DECIMALS) / r.sens) * 100
      expect(Math.abs(r.deltaPercent)).toBeLessThanOrEqual(bound + 1e-9)
    }
  })
})

describe('E5 worked rounding example', () => {
  it('target 40 cm/360 at 800 DPI: exact 0.40821, 3dp → 40.021 cm (+0.05%), 2dp → 39.826 cm (−0.174 cm)', () => {
    const exact = sensFromCm(800, 40)
    expect(exact).toBeCloseTo(0.40821, 5)

    const three = roundToValorantPrecision(exact, 800, 3)
    expect(three.sens).toBe(0.408)
    expect(three.exactCm).toBeCloseTo(40.021, 3)
    expect(Math.abs(three.deltaCm - 0.021)).toBeLessThan(0.001)
    expect(Math.abs(three.deltaPercent - 0.05)).toBeLessThan(0.01)

    const two = roundToValorantPrecision(exact, 800, 2)
    expect(two.sens).toBe(0.41)
    expect(two.exactCm).toBeCloseTo(39.826, 3)
    expect(Math.abs(two.deltaCm + 0.174)).toBeLessThan(0.001)
  })
})

describe('roundHalfUpDecimal (defined tie rule: half away from zero)', () => {
  it('rounds exact ties up', () => {
    expect(roundHalfUpDecimal(0.4085, 3)).toBe(0.409)
    expect(roundHalfUpDecimal(2.5, 0)).toBe(3)
  })

  it('rounds below-half down', () => {
    expect(roundHalfUpDecimal(0.4084, 3)).toBe(0.408)
  })

  it('handles exponent-notation canonicalization', () => {
    expect(roundHalfUpDecimal(1e-7, 3)).toBe(0)
    // 0.0000002 is an exact tie at 7 decimals → ties up.
    expect(roundHalfUpDecimal(1.5e-7, 7)).toBe(0.0000002)
    expect(toPlainDecimalString(1.5e-7)).toBe('0.00000015')
    expect(toPlainDecimalString(-1.5e-7)).toBe('-0.00000015')
    expect(toPlainDecimalString(12)).toBe('12')
    // Doubles at or above 1e21 print in exponent form with point beyond the
    // digit string: pure zero-padding, no mid-string split.
    expect(toPlainDecimalString(1e21)).toBe('1000000000000000000000')
    expect(toPlainDecimalString(1.5e21)).toBe('1500000000000000000000')
    expect(toPlainDecimalString(-2.5e21)).toBe('-2500000000000000000000')
    expect(roundHalfUpDecimal(1.5e21, 3)).toBe(1.5e21)
  })

  it('rounds half away from zero for negatives', () => {
    expect(roundHalfUpDecimal(-0.4085, 3)).toBe(-0.409)
    expect(roundHalfUpDecimal(-2.5, 0)).toBe(-3)
  })

  it('carries across the decimal point', () => {
    expect(roundHalfUpDecimal(0.9995, 3)).toBe(1)
  })

  it('rejects invalid input', () => {
    expect(() => roundHalfUpDecimal(Number.NaN, 3)).toThrow(RangeError)
    expect(() => roundHalfUpDecimal(1, -1)).toThrow(RangeError)
    expect(() => roundHalfUpDecimal(1, 0.5)).toThrow(RangeError)
    expect(() => toPlainDecimalString(Number.POSITIVE_INFINITY)).toThrow(RangeError)
  })
})

describe('E3 Model A reference values (all six zoom levels)', () => {
  const cases: Array<[number, number]> = [
    [1.15, 0.7894],
    [1.25, 0.6964],
    [1.5, 0.5433],
    [2.5, 0.299],
    [3.5, 0.2089],
    [5, 0.1446]
  ]
  for (const [zoom, expected] of cases) {
    it(`zoom ${zoom}x scale ≈ ${expected}`, () => {
      const scoped = scopedDegPerCount({ kind: 'A' }, zoom, 1, 1)
      expect(scoped / degPerCount(1)).toBeCloseTo(expected, 4)
    })
  }
  it('Model B is the pure multiplier and Model C the fitted scale', () => {
    expect(scopedDegPerCount({ kind: 'B' }, 2.5, 1, 1)).toBeCloseTo(YAW_DEG_PER_COUNT, 12)
    expect(scopedDegPerCount({ kind: 'C', kZoom: 0.75 }, 2.5, 1, 1)).toBeCloseTo(YAW_DEG_PER_COUNT * 0.75, 12)
  })
  it('rejects invalid model/argument combinations', () => {
    expect(() => scopedDegPerCount({ kind: 'A' }, 0, 1, 1)).toThrow(RangeError)
    expect(() => scopedDegPerCount({ kind: 'B' }, 2.5, 0, 1)).toThrow(RangeError)
    expect(() => scopedDegPerCount({ kind: 'C', kZoom: 0 }, 2.5, 1, 1)).toThrow(RangeError)
    expect(() => scopedDegPerCount({ kind: 'B' }, 2.5, 1, -0.1)).toThrow(RangeError)
  })
})

describe('keepScopedFeelMultiplier (E3)', () => {
  it('preserves scoped degrees per count when only base sens changes', () => {
    const before = scopedDegPerCount({ kind: 'B' }, 3.5, 0.35, 1.2)
    const newSens = 0.4
    const kept = keepScopedFeelMultiplier(0.35, 1.2, newSens)
    const after = scopedDegPerCount({ kind: 'B' }, 3.5, newSens, kept)
    expect(after).toBeCloseTo(before, 12)
  })
  it('rejects invalid input', () => {
    expect(() => keepScopedFeelMultiplier(0, 1, 1)).toThrow(RangeError)
    expect(() => keepScopedFeelMultiplier(1, -1, 1)).toThrow(RangeError)
    expect(() => keepScopedFeelMultiplier(1, 1, 0)).toThrow(RangeError)
  })
})

describe('angle/pixel projection (verified FOV model)', () => {
  it('is mutually inverse (rectilinear)', () => {
    for (const angle of [-89, -45, -0.5, 0, 0.5, 45, 89]) {
      const px = angleToPixels(angle, 1920, H_FOV_DEG)
      expect(pixelToAngle(px, 1920, H_FOV_DEG)).toBeCloseTo(angle, 9)
    }
  })

  it('centre maps to centre and beyond-FOV projects outside the viewport', () => {
    expect(angleToPixels(0, 1920)).toBe(0)
    expect(angleToPixels(H_FOV_DEG / 2, 1920)).toBeCloseTo(960, 9)
    expect(angleToPixels(60, 1920)).toBeGreaterThan(960) // outside the 103° frustum edge (51.5°)
  })

  it('rejects invalid arguments', () => {
    expect(() => angleToPixels(90, 1920)).toThrow(RangeError)
    expect(() => angleToPixels(Number.NaN, 1920)).toThrow(RangeError)
    expect(() => angleToPixels(10, 0)).toThrow(RangeError)
    expect(() => angleToPixels(10, 1920, 180)).toThrow(RangeError)
    expect(() => pixelToAngle(Number.NaN, 1920)).toThrow(RangeError)
    expect(() => pixelToAngle(0, 1920, 0)).toThrow(RangeError)
    expect(() => vFovFromHFov(180, 16 / 9)).toThrow(RangeError)
    expect(() => vFovFromHFov(103, 0)).toThrow(RangeError)
  })

  it('reference vertical FOVs (E9): 16:9 → 70.53°, 16:10 → 76.32°, 4:3 → 86.63°', () => {
    expect(vFovFromHFov(103, 16 / 9)).toBeCloseTo(70.53, 2)
    expect(vFovFromHFov(103, 16 / 10)).toBeCloseTo(76.32, 2)
    expect(vFovFromHFov(103, 4 / 3)).toBeCloseTo(86.63, 2)
  })
})

describe('hFovFromVFov (E9 locked-axis inverse)', () => {
  it('is the exact inverse of vFovFromHFov at several aspect ratios', () => {
    for (const aspect of [16 / 9, 16 / 10, 4 / 3, 21 / 9]) {
      const v = vFovFromHFov(103, aspect)
      expect(hFovFromVFov(v, aspect)).toBeCloseTo(103, 9)
    }
  })

  it('rejects invalid arguments', () => {
    expect(() => hFovFromVFov(180, 16 / 9)).toThrow(RangeError)
    expect(() => hFovFromVFov(0, 16 / 9)).toThrow(RangeError)
    expect(() => hFovFromVFov(Number.NaN, 16 / 9)).toThrow(RangeError)
    expect(() => hFovFromVFov(70.53, 0)).toThrow(RangeError)
  })
})

describe('bestDpiForTarget (E5 ranking order)', () => {
  it('ranks by post-rounding error, then higher sens, then Synapse tier', () => {
    const result = bestDpiForTarget(40, [200, 6400], 3, 8)
    expect(result.candidates.length).toBe(8)
    // The returned list is already sorted by the E5 order; verify monotonicity.
    for (let i = 1; i < result.candidates.length; i++) {
      const prev = result.candidates[i - 1] as (typeof result.candidates)[number]
      const curr = result.candidates[i] as (typeof result.candidates)[number]
      const cmp =
        Math.round((prev.errorCm / 40) * 1e10) - Math.round((curr.errorCm / 40) * 1e10) ||
        curr.sens - prev.sens ||
        tierRank(prev) - tierRank(curr)
      expect(cmp).toBeLessThanOrEqual(0)
    }
    // Flagging: every candidate above 3200 carries the unverified-smoothness note.
    for (const c of result.candidates) {
      expect(c.highDpiWarning).toBe(c.dpi > 3200 ? 'verify smoothness on your sensor' : null)
      expect(c.sens).toBeGreaterThan(0)
    }
  })

  it('E5 ranking order: error first, then higher sens, then Synapse tier (tie-forced)', () => {
    // Construct two DPIs whose post-rounding error quantizes into the SAME
    // 1e-10 bucket but whose sens values order differently from their tier
    // rank; E5 requires the higher-sens candidate to come first regardless
    // of Synapse tier.
    const [lo, hi] = [800, 6400]
    const sensA = sensFromCm(lo, 40)
    const sensB = sensFromCm(hi, 40)
    const roundedA = roundToValorantPrecision(sensA, lo, 3)
    const roundedB = roundToValorantPrecision(sensB, hi, 3)
    const bucket = (c: { errorCm: number }): number => Math.round((c.errorCm / 40) * 1e10)
    // Sanity: both endpoints must be evaluated by the search.
    const result = bestDpiForTarget(40, [lo, hi], 3, 6400 - lo + 1)
    const atA = result.candidates.find((c) => c.dpi === lo)
    const atB = result.candidates.find((c) => c.dpi === hi)
    expect(atA).toBeDefined()
    expect(atB).toBeDefined()
    if (atA && atB) {
      expect(atA.sens).toBe(roundedA.sens)
      expect(atB.sens).toBe(roundedB.sens)
      if (bucket(atA) === bucket(atB)) {
        // Same error bucket → E5 says higher sens wins the earlier slot.
        const idxA = result.candidates.indexOf(atA)
        const idxB = result.candidates.indexOf(atB)
        const higherSensFirst = atA.sens >= atB.sens ? idxA < idxB : idxB < idxA
        expect(higherSensFirst).toBe(true)
      }
    }
  })

  it('reproduces the E5 worked example as its top candidate at 800 DPI', () => {
    const at800 = bestDpiForTarget(40, [800, 800], 3, 1).candidates[0]
    expect(at800).toBeDefined()
    if (at800) {
      expect(at800.sens).toBe(0.408)
      expect(at800.exactCm).toBeCloseTo(40.021, 3)
      expect(at800.synapseTier).toBe('factory')
    }
  })

  it('rejects invalid ranges/limits', () => {
    expect(() => bestDpiForTarget(0)).toThrow(RangeError)
    expect(() => bestDpiForTarget(40, [1000, 500])).toThrow(RangeError)
    expect(() => bestDpiForTarget(40, [800.5, 900])).toThrow(RangeError)
    expect(() => bestDpiForTarget(40, [0, 900])).toThrow(RangeError)
    expect(() => bestDpiForTarget(40, [200, 6400], 3, 0)).toThrow(RangeError)
  })
})

function tierRank(c: { synapseTier: string }): number {
  return c.synapseTier === 'factory' ? 0 : c.synapseTier === 'hundred' ? 1 : 2
}

describe('basic function guards (branch coverage)', () => {
  it('rejects non-positive inputs', () => {
    expect(() => cmPer360(0, 1)).toThrow(RangeError)
    expect(() => cmPer360(800, 0)).toThrow(RangeError)
    expect(() => cmPer360(Number.NaN, 1)).toThrow(RangeError)
    expect(() => sensFromCm(-1, 40)).toThrow(RangeError)
    expect(() => sensFromCm(800, 0)).toThrow(RangeError)
    expect(() => edpi(0, 1)).toThrow(RangeError)
    expect(() => degPerCount(0)).toThrow(RangeError)
    expect(() => roundToValorantPrecision(0, 800)).toThrow(RangeError)
    expect(() => roundToValorantPrecision(0.35, 0)).toThrow(RangeError)
    expect(() => roundToValorantPrecision(0.35, 800, 1.5)).toThrow(RangeError)
  })

  it('constants come from valorant.config.json', () => {
    expect(YAW_DEG_PER_COUNT).toBe(0.07)
    expect(H_FOV_DEG).toBe(103)
    expect(SENS_DECIMALS).toBe(3)
    expect(SENS_MIN).toBe(0.001)
    expect(SENS_MAX).toBe(10)
    expect(SENSOR_IPS_MAX).toBe(220)
    expect(SENSOR_IPS_GUARD).toBe(176)
    expect(SYNAPSE_FACTORY_DPIS).toEqual([400, 800, 1600, 3200, 6400])
  })
})
