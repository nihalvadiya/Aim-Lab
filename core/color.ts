/**
 * Colour math for the B10.2 contrast rules (≥7:1 body / ≥4.5:1 secondary)
 * and the B10.3/12.6 colour calibration tool: "checks contrast of the
 * chosen enemy colour against the selected backdrop and the user's
 * crosshair colour, and warns if contrast ratio is below 3:1."
 *
 * WCAG 2.x relative luminance / contrast ratio (the same formula browsers
 * and accessibility tooling use), plus the pixel-averaging the calibration
 * tool needs when the user selects an outline region (several sampled
 * pixels, not one) to get a stable value rather than one noisy pixel.
 */

export interface RgbColor {
  readonly r: number // 0-255
  readonly g: number
  readonly b: number
}

const HEX_PATTERN = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/

export function parseHexColor(hex: string): RgbColor {
  if (!HEX_PATTERN.test(hex)) throw new RangeError(`"${hex}" is not a valid #RGB or #RRGGBB colour`)
  const body = hex.slice(1)
  const full =
    body.length === 3
      ? body
          .split('')
          .map((c) => c + c)
          .join('')
      : body
  return {
    r: parseInt(full.slice(0, 2), 16),
    g: parseInt(full.slice(2, 4), 16),
    b: parseInt(full.slice(4, 6), 16)
  }
}

export function toHexColor(color: RgbColor): string {
  const byte = (v: number): string =>
    Math.max(0, Math.min(255, Math.round(v)))
      .toString(16)
      .padStart(2, '0')
  return `#${byte(color.r)}${byte(color.g)}${byte(color.b)}`
}

function srgbToLinear(channel8bit: number): number {
  const c = channel8bit / 255
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

/** WCAG relative luminance (0 = black, 1 = white). */
export function relativeLuminance(color: RgbColor): number {
  return 0.2126 * srgbToLinear(color.r) + 0.7152 * srgbToLinear(color.g) + 0.0722 * srgbToLinear(color.b)
}

/** WCAG contrast ratio, always >= 1; colour order does not matter. */
export function contrastRatio(a: RgbColor, b: RgbColor): number {
  const la = relativeLuminance(a)
  const lb = relativeLuminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

/** Mean of 1+ sampled pixels — the calibration tool's reading from an outline selection. */
export function averageColor(samples: readonly RgbColor[]): RgbColor {
  if (samples.length === 0) throw new RangeError('averageColor needs at least one sample')
  const sum = samples.reduce((acc, s) => ({ r: acc.r + s.r, g: acc.g + s.g, b: acc.b + s.b }), { r: 0, g: 0, b: 0 })
  return { r: sum.r / samples.length, g: sum.g / samples.length, b: sum.b / samples.length }
}

export interface ContrastCheck {
  readonly ratio: number
  readonly belowThreshold: boolean
}

/** B10.3: "warns if contrast ratio is below 3:1." `minRatio` is a parameter so the
 * body-text 7:1/4.5:1 rules (B10.2) reuse this with a different minimum. */
export function checkContrast(foreground: RgbColor, background: RgbColor, minRatio: number): ContrastCheck {
  const ratio = contrastRatio(foreground, background)
  return { ratio, belowThreshold: ratio < minRatio }
}

/** 0xRRGGBB integer (what three.js `setHex` takes) from a colour with 0-255 channels. */
export function colorToInt(color: RgbColor): number {
  const channel = (v: number): number => Math.max(0, Math.min(255, Math.round(v)))
  return (channel(color.r) << 16) | (channel(color.g) << 8) | channel(color.b)
}

export interface PixelRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/**
 * Mean colour of a rectangular region of RGBA pixel data (canvas
 * `getImageData().data` layout) — the calibration tool's sampling step.
 * The rectangle is clamped to the image; fully transparent pixels are
 * skipped so an empty screenshot margin cannot drag the reading toward black.
 */
export function averageRegion(rgba: ArrayLike<number>, imageWidth: number, imageHeight: number, rect: PixelRect): RgbColor {
  if (rgba.length !== imageWidth * imageHeight * 4) throw new RangeError('pixel data does not match the stated image size')
  const x0 = Math.max(0, Math.floor(rect.x))
  const y0 = Math.max(0, Math.floor(rect.y))
  const x1 = Math.min(imageWidth, Math.ceil(rect.x + rect.width))
  const y1 = Math.min(imageHeight, Math.ceil(rect.y + rect.height))
  const samples: RgbColor[] = []
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * imageWidth + x) * 4
      if ((rgba[i + 3] as number) === 0) continue
      samples.push({ r: rgba[i] as number, g: rgba[i + 1] as number, b: rgba[i + 2] as number })
    }
  }
  return averageColor(samples)
}
