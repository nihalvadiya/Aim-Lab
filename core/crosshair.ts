/**
 * Crosshair model (PART B 5.1): the editor matches Valorant's parameter
 * list — inner lines, outer lines, centre dot, outlines, gaps (offsets),
 * thickness, opacity, colour presets plus custom hex — and the crosshair
 * itself never moves relative to the screen centre.
 *
 * The numeric ranges are app-chosen starting defaults (the exact ranges of
 * Valorant's own editor are not verified, Phase 0 has no item for them);
 * they are recorded in docs/CHANGELOG.md per A.2 item 15 and may be
 * re-validated later. Units map 1:1 to on-screen pixels.
 *
 * Pure module: no DOM, no I/O.
 */

export const CROSSHAIR_LENGTH_MAX = 10
export const CROSSHAIR_THICKNESS_MAX = 4
export const CROSSHAIR_OFFSET_MAX = 20

export type CrosshairColorPreset = 'green' | 'cyan' | 'white' | 'yellow' | 'red' | 'custom'

/** Approximate preset swatches; the colour-calibration tool (B10.3) does not touch crosshair colours. */
export const CROSSHAIR_COLOR_PRESETS: Readonly<Record<Exclude<CrosshairColorPreset, 'custom'>, string>> = {
  green: '#00FF66',
  cyan: '#00FFFF',
  white: '#FFFFFF',
  yellow: '#FFFF00',
  red: '#FF3D3D'
}

export interface CrosshairLine {
  readonly enabled: boolean
  /** Line length in px units, 0–10. */
  readonly length: number
  /** Line thickness in px units, 0–4 (0 hides the line). */
  readonly thickness: number
  /** Gap from the centre dot in px units, 0–20. */
  readonly offset: number
}

export interface CrosshairConfig {
  readonly colorPreset: CrosshairColorPreset
  /** Used when colorPreset is 'custom'; #RGB or #RRGGBB hex. */
  readonly colorHex: string
  /** 0–1; applied to the whole crosshair. */
  readonly opacity: number
  readonly inner: CrosshairLine
  readonly outer: CrosshairLine
  /** Centre dot: thickness is its side length in px units, 0–4. */
  readonly dot: { readonly enabled: boolean; readonly thickness: number }
  /** Outline around lines and dot, thickness in px units, 0–4 (0 = off). */
  readonly outline: { readonly enabled: boolean; readonly thickness: number }
}

export const DEFAULT_CROSSHAIR: CrosshairConfig = {
  colorPreset: 'white',
  colorHex: '#FFFFFF',
  opacity: 1,
  // Precision default: a 2 px centre dot with a 1 px black outline, no lines.
  // A dot never covers a head-sized target the way arms do, and the outline
  // keeps it readable on bright targets and walls. Lines stay one click away
  // in the editor (their values are kept so enabling them looks right).
  inner: { enabled: false, length: 5, thickness: 2, offset: 3 },
  outer: { enabled: false, length: 2, thickness: 2, offset: 6 },
  dot: { enabled: true, thickness: 2 },
  outline: { enabled: true, thickness: 1 }
}

const HEX_PATTERN = /^#[0-9a-fA-F]{6}$|^#[0-9a-fA-F]{3}$/

function validateLine(line: CrosshairLine, name: string): void {
  for (const [field, max] of [
    ['length', CROSSHAIR_LENGTH_MAX],
    ['thickness', CROSSHAIR_THICKNESS_MAX],
    ['offset', CROSSHAIR_OFFSET_MAX]
  ] as const) {
    const value = line[field]
    if (!Number.isFinite(value) || value < 0 || value > max) {
      throw new RangeError(`crosshair ${name}.${field} must be a finite number in 0–${max}`)
    }
  }
}

/**
 * Validate a crosshair configuration. Throws RangeError naming the first
 * invalid field. The resolved colour is checked too: 'custom' must carry a
 * valid hex string; named presets ignore `colorHex`.
 */
export function validateCrosshair(config: CrosshairConfig): void {
  if (!Object.prototype.hasOwnProperty.call(CROSSHAIR_COLOR_PRESETS, config.colorPreset) && config.colorPreset !== 'custom') {
    throw new RangeError(`crosshair colorPreset "${String(config.colorPreset)}" is not a known preset or "custom"`)
  }
  if (config.colorPreset === 'custom' && !HEX_PATTERN.test(config.colorHex)) {
    throw new RangeError('crosshair colorHex must be #RGB or #RRGGBB when colorPreset is "custom"')
  }
  if (!Number.isFinite(config.opacity) || config.opacity < 0 || config.opacity > 1) {
    throw new RangeError('crosshair opacity must be a finite number in 0–1')
  }
  validateLine(config.inner, 'inner')
  validateLine(config.outer, 'outer')
  if (!Number.isFinite(config.dot.thickness) || config.dot.thickness < 0 || config.dot.thickness > CROSSHAIR_THICKNESS_MAX) {
    throw new RangeError(`crosshair dot.thickness must be a finite number in 0–${CROSSHAIR_THICKNESS_MAX}`)
  }
  if (!Number.isFinite(config.outline.thickness) || config.outline.thickness < 0 || config.outline.thickness > CROSSHAIR_THICKNESS_MAX) {
    throw new RangeError(`crosshair outline.thickness must be a finite number in 0–${CROSSHAIR_THICKNESS_MAX}`)
  }
}

/** The resolved display colour for a config (preset swatch or custom hex). */
export function crosshairColor(config: CrosshairConfig): string {
  return config.colorPreset === 'custom' ? config.colorHex : CROSSHAIR_COLOR_PRESETS[config.colorPreset]
}
