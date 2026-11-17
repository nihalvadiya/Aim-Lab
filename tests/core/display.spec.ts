/**
 * Display calibration tests (PART B 3.4): the E9 vFOV reference values
 * (16:9 → 70.53°, 16:10 → 76.32°, 4:3 → 86.63° at 103° hFOV), px-per-cm,
 * expected ruler-tick separation, and the verification verdict.
 */
import { describe, expect, it } from 'vitest'
import { expectedTickSeparationCm, pxPerCmFromMonitor, verifyViewportFov } from '../../core/display'
import { angleToPixels, H_FOV_DEG, vFovFromHFov } from '../../core/sensitivity'

describe('E9 vFOV reference values via vFovFromHFov (B3.4 display calibration)', () => {
  it('16:9 → 70.53°', () => {
    expect(vFovFromHFov(H_FOV_DEG, 16 / 9)).toBeCloseTo(70.53, 2)
  })

  it('16:10 → 76.32°', () => {
    expect(vFovFromHFov(H_FOV_DEG, 16 / 10)).toBeCloseTo(76.32, 2)
  })

  it('4:3 → 86.63°', () => {
    expect(vFovFromHFov(H_FOV_DEG, 4 / 3)).toBeCloseTo(86.63, 2)
  })
})

describe('pxPerCmFromMonitor', () => {
  it('1920×1080 at 24" diagonal: diagonal px / (24 × 2.54)', () => {
    const diagPx = Math.hypot(1920, 1080)
    expect(pxPerCmFromMonitor(1920, 1080, 24)).toBeCloseTo(diagPx / (24 * 2.54), 10)
  })

  it('matches independently-known panel densities (pixels are square: one scalar)', () => {
    // 27" 1440p ≈ 108.8 PPI → 42.83 px/cm; 24" 1080p ≈ 91.8 PPI → 36.14 px/cm.
    expect(pxPerCmFromMonitor(2560, 1440, 27)).toBeCloseTo(42.83, 1)
    expect(pxPerCmFromMonitor(1920, 1080, 24)).toBeCloseTo(36.14, 1)
  })

  it('rejects invalid inputs', () => {
    expect(() => pxPerCmFromMonitor(0, 1080, 24)).toThrow(RangeError)
    expect(() => pxPerCmFromMonitor(1920, Number.NaN, 24)).toThrow(RangeError)
    expect(() => pxPerCmFromMonitor(1920, 1080, 0)).toThrow(RangeError)
    expect(() => pxPerCmFromMonitor(1920, 1080, -1)).toThrow(RangeError)
  })
})

describe('expectedTickSeparationCm (ruler overlay)', () => {
  it('ticks 1° apart at a known setup: 1° at 103° hFOV on 1920 px wide, 24" 1080p', () => {
    const pxPerCm = pxPerCmFromMonitor(1920, 1080, 24)
    const expected = expectedTickSeparationCm(1, 1920, H_FOV_DEG, pxPerCm)
    // angleToPixels(1°, 1920, 103) = 1920·tan(0.5°)/tan(51.5°) ≈ 13.33 px;
    // at 36.14 px/cm → ≈ 0.369 cm — a bit over 3 mm.
    expect(expected).toBeGreaterThan(0.3)
    expect(expected).toBeLessThan(0.45)
  })

  it('equals the projected pixel distance divided by pxPerCm (exact identity)', () => {
    const pxPerCm = pxPerCmFromMonitor(1920, 1080, 24)
    const expected = expectedTickSeparationCm(5, 1920, H_FOV_DEG, pxPerCm)
    expect(expected).toBeCloseTo(angleToPixels(5, 1920, H_FOV_DEG) / pxPerCm, 12)
  })

  it('tan projection is slightly superlinear: 5° spans a little more than 5× 1°', () => {
    // NOT exactly linear — the tan projection grows with the angle. The
    // ruler overlay therefore places each tick at its exact projected
    // position rather than accumulating equal spacings.
    const pxPerCm = pxPerCmFromMonitor(1920, 1080, 24)
    const one = expectedTickSeparationCm(1, 1920, H_FOV_DEG, pxPerCm)
    const five = expectedTickSeparationCm(5, 1920, H_FOV_DEG, pxPerCm)
    const ratio = five / one
    expect(ratio).toBeGreaterThan(5)
    expect(ratio).toBeLessThan(5.03)
  })

  it('rejects invalid inputs', () => {
    const pxPerCm = pxPerCmFromMonitor(1920, 1080, 24)
    expect(() => expectedTickSeparationCm(0, 1920, H_FOV_DEG, pxPerCm)).toThrow(RangeError)
    expect(() => expectedTickSeparationCm(1, 1920, H_FOV_DEG, 0)).toThrow(RangeError)
    expect(() => expectedTickSeparationCm(1, 0, H_FOV_DEG, pxPerCm)).toThrow(RangeError)
  })
})

describe('verifyViewportFov', () => {
  it('within 2% passes (boundary inclusive)', () => {
    const r = verifyViewportFov(10.2, 10, 2)
    expect(r.deviationPercent).toBeCloseTo(2, 10)
    expect(r.fovVerified).toBe(true)
  })

  it('above 2% fails (strict rule, mirroring the CPI audit)', () => {
    const r = verifyViewportFov(10.3, 10, 2)
    expect(r.deviationPercent).toBeGreaterThan(2)
    expect(r.fovVerified).toBe(false)
  })

  it('deviation is symmetric in sign', () => {
    expect(verifyViewportFov(9.8, 10).deviationPercent).toBeCloseTo(2, 10)
  })

  it('custom tolerance honoured; invalid inputs rejected', () => {
    expect(verifyViewportFov(10.5, 10, 5).fovVerified).toBe(true)
    expect(() => verifyViewportFov(0, 10)).toThrow(RangeError)
    expect(() => verifyViewportFov(10, 0)).toThrow(RangeError)
    expect(() => verifyViewportFov(10, 10, -1)).toThrow(RangeError)
  })
})
