/**
 * Colour math tests (B10.2 contrast rules, B10.3/12.6 calibration tool):
 * hex parsing round-trip, WCAG contrast-ratio goldens, pixel averaging,
 * and the 3:1 / 7:1 / 4.5:1 threshold checks.
 */
import { describe, expect, it } from 'vitest'
import { averageColor, averageRegion, checkContrast, colorToInt, contrastRatio, parseHexColor, relativeLuminance, toHexColor } from '../../core/color'

describe('parseHexColor', () => {
  it('parses 6-digit hex', () => {
    expect(parseHexColor('#3dd6c6')).toEqual({ r: 0x3d, g: 0xd6, b: 0xc6 })
  })

  it('parses 3-digit shorthand hex by doubling each nibble', () => {
    expect(parseHexColor('#0f8')).toEqual({ r: 0x00, g: 0xff, b: 0x88 })
  })

  it('is case-insensitive', () => {
    expect(parseHexColor('#FFFFFF')).toEqual({ r: 255, g: 255, b: 255 })
  })

  it('rejects a malformed hex string', () => {
    expect(() => parseHexColor('not-a-colour')).toThrow(/not a valid/)
  })
})

describe('toHexColor', () => {
  it('round-trips a parsed colour', () => {
    expect(toHexColor(parseHexColor('#3dd6c6'))).toBe('#3dd6c6')
  })

  it('clamps out-of-range channel values', () => {
    expect(toHexColor({ r: -10, g: 300, b: 128 })).toBe('#00ff80')
  })

  it('rounds fractional channel values', () => {
    expect(toHexColor({ r: 127.6, g: 0, b: 0 })).toBe('#800000')
  })
})

describe('relativeLuminance', () => {
  it('black is 0', () => {
    expect(relativeLuminance({ r: 0, g: 0, b: 0 })).toBeCloseTo(0, 6)
  })

  it('white is 1', () => {
    expect(relativeLuminance({ r: 255, g: 255, b: 255 })).toBeCloseTo(1, 6)
  })

  it('exercises the low-channel linear branch (c <= 0.03928)', () => {
    // 255 * 0.03928 ≈ 10.0 — channel value 5 stays under the threshold.
    expect(relativeLuminance({ r: 5, g: 0, b: 0 })).toBeGreaterThan(0)
  })
})

describe('contrastRatio', () => {
  it('black on white is the WCAG maximum, 21:1', () => {
    expect(contrastRatio({ r: 0, g: 0, b: 0 }, { r: 255, g: 255, b: 255 })).toBeCloseTo(21, 1)
  })

  it('a colour against itself is 1:1', () => {
    expect(contrastRatio({ r: 100, g: 100, b: 100 }, { r: 100, g: 100, b: 100 })).toBeCloseTo(1, 6)
  })

  it('is symmetric regardless of argument order', () => {
    const a = { r: 20, g: 120, b: 200 }
    const b = { r: 230, g: 230, b: 230 }
    expect(contrastRatio(a, b)).toBeCloseTo(contrastRatio(b, a), 10)
  })
})

describe('averageColor', () => {
  it('averages several sampled pixels', () => {
    expect(
      averageColor([
        { r: 0, g: 0, b: 0 },
        { r: 255, g: 255, b: 255 }
      ])
    ).toEqual({ r: 127.5, g: 127.5, b: 127.5 })
  })

  it('a single sample returns itself', () => {
    expect(averageColor([{ r: 10, g: 20, b: 30 }])).toEqual({ r: 10, g: 20, b: 30 })
  })

  it('refuses an empty sample set', () => {
    expect(() => averageColor([])).toThrow(/at least one sample/)
  })
})

describe('checkContrast (B10.3 3:1 warning, B10.2 7:1/4.5:1 body-text rules)', () => {
  it('flags the B10.3 enemy-colour-vs-backdrop case below 3:1', () => {
    const result = checkContrast({ r: 120, g: 120, b: 120 }, { r: 100, g: 100, b: 100 }, 3)
    expect(result.belowThreshold).toBe(true)
  })

  it('passes a high-contrast pair at the 7:1 body-text threshold', () => {
    const result = checkContrast({ r: 0, g: 0, b: 0 }, { r: 255, g: 255, b: 255 }, 7)
    expect(result.belowThreshold).toBe(false)
    expect(result.ratio).toBeCloseTo(21, 1)
  })
})

describe('colorToInt', () => {
  it('packs channels as 0xRRGGBB', () => {
    expect(colorToInt({ r: 0xd6, g: 0x45, b: 0x45 })).toBe(0xd64545)
  })

  it('clamps and rounds out-of-range channels', () => {
    expect(colorToInt({ r: 300, g: -5, b: 127.6 })).toBe(0xff0080)
  })
})

describe('averageRegion', () => {
  // 2x2 image: red, green / blue, transparent-black
  const rgba = [255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 0, 0, 0, 0]

  it('averages the opaque pixels inside the rectangle', () => {
    const c = averageRegion(rgba, 2, 2, { x: 0, y: 0, width: 2, height: 1 })
    expect(c).toEqual({ r: 127.5, g: 127.5, b: 0 })
  })

  it('skips fully transparent pixels', () => {
    const c = averageRegion(rgba, 2, 2, { x: 0, y: 0, width: 2, height: 2 })
    expect(c.r).toBeCloseTo(85, 5)
    expect(c.g).toBeCloseTo(85, 5)
    expect(c.b).toBeCloseTo(85, 5)
  })

  it('clamps a rectangle that overhangs the image', () => {
    // x/y in [-5, 1) clamps to the single top-left pixel, which is pure red.
    expect(averageRegion(rgba, 2, 2, { x: -5, y: -5, width: 6, height: 6 })).toEqual({ r: 255, g: 0, b: 0 })
    // A rectangle running past the right/bottom edge clamps to the whole image.
    expect(averageRegion(rgba, 2, 2, { x: 0, y: 0, width: 50, height: 50 }).r).toBeCloseTo(85, 5)
  })

  it('refuses pixel data that does not match the stated size', () => {
    expect(() => averageRegion([0, 0, 0, 255], 2, 2, { x: 0, y: 0, width: 1, height: 1 })).toThrow(/does not match/)
  })

  it('refuses a region with no opaque pixels', () => {
    expect(() => averageRegion(rgba, 2, 2, { x: 1, y: 1, width: 1, height: 1 })).toThrow(/at least one sample/)
  })
})
