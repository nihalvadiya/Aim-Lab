/**
 * PART B 5.1 tests: the crosshair model — validation, presets and the
 * resolved colour. The numeric ranges are app-chosen starting defaults
 * (A.2 item 15), pinned here so silent drift is caught.
 */
import { describe, expect, it } from 'vitest'
import {
  CROSSHAIR_COLOR_PRESETS,
  CROSSHAIR_LENGTH_MAX,
  CROSSHAIR_OFFSET_MAX,
  CROSSHAIR_THICKNESS_MAX,
  DEFAULT_CROSSHAIR,
  crosshairColor,
  validateCrosshair,
  type CrosshairConfig
} from '../../core/crosshair'

/** Mutable deep copy of a config for validation-failure probing. */
type DeepMutable<T> = { -readonly [K in keyof T]: T[K] extends object ? DeepMutable<T[K]> : T[K] }

function mutate(fn: (c: DeepMutable<CrosshairConfig>) => void): CrosshairConfig {
  const c = JSON.parse(JSON.stringify(DEFAULT_CROSSHAIR)) as DeepMutable<CrosshairConfig>
  fn(c)
  return c
}

describe('DEFAULT_CROSSHAIR', () => {
  it('is valid', () => {
    expect(() => validateCrosshair(DEFAULT_CROSSHAIR)).not.toThrow()
  })

  it('stays within the documented ranges', () => {
    expect(DEFAULT_CROSSHAIR.inner.length).toBeLessThanOrEqual(CROSSHAIR_LENGTH_MAX)
    expect(DEFAULT_CROSSHAIR.inner.thickness).toBeLessThanOrEqual(CROSSHAIR_THICKNESS_MAX)
    expect(DEFAULT_CROSSHAIR.inner.offset).toBeLessThanOrEqual(CROSSHAIR_OFFSET_MAX)
    expect(DEFAULT_CROSSHAIR.outer.length).toBeLessThanOrEqual(CROSSHAIR_LENGTH_MAX)
    expect(DEFAULT_CROSSHAIR.outer.offset).toBeLessThanOrEqual(CROSSHAIR_OFFSET_MAX)
    expect(DEFAULT_CROSSHAIR.dot.thickness).toBeLessThanOrEqual(CROSSHAIR_THICKNESS_MAX)
    expect(DEFAULT_CROSSHAIR.outline.thickness).toBeLessThanOrEqual(CROSSHAIR_THICKNESS_MAX)
  })
})

describe('validateCrosshair', () => {
  it('accepts every named preset', () => {
    for (const preset of Object.keys(CROSSHAIR_COLOR_PRESETS)) {
      expect(() =>
        validateCrosshair(mutate((c) => {
          c.colorPreset = preset as CrosshairConfig['colorPreset']
        }))
      ).not.toThrow()
    }
  })

  it('rejects an unknown preset name', () => {
    const c = mutate((m) => {
      m.colorPreset = 'magenta' as CrosshairConfig['colorPreset']
    })
    expect(() => validateCrosshair(c)).toThrow(RangeError)
    expect(() => validateCrosshair(c)).toThrow(/preset/)
  })

  it('requires a valid hex string for the custom preset', () => {
    expect(() =>
      validateCrosshair(mutate((c) => {
        c.colorPreset = 'custom'
        c.colorHex = '#00FF66'
      }))
    ).not.toThrow()
    expect(() =>
      validateCrosshair(mutate((c) => {
        c.colorPreset = 'custom'
        c.colorHex = '#0F6'
      }))
    ).not.toThrow()
    expect(() =>
      validateCrosshair(mutate((c) => {
        c.colorPreset = 'custom'
        c.colorHex = '00FF66'
      }))
    ).toThrow(RangeError)
    expect(() =>
      validateCrosshair(mutate((c) => {
        c.colorPreset = 'custom'
        c.colorHex = '#GGGGGG'
      }))
    ).toThrow(RangeError)
    expect(() =>
      validateCrosshair(mutate((c) => {
        c.colorPreset = 'custom'
        c.colorHex = ''
      }))
    ).toThrow(RangeError)
  })

  it('ignores colorHex for named presets', () => {
    expect(() =>
      validateCrosshair(mutate((c) => {
        c.colorPreset = 'green'
        c.colorHex = 'not-hex'
      }))
    ).not.toThrow()
  })

  it('rejects opacity outside 0–1', () => {
    for (const opacity of [-0.1, 1.1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() =>
        validateCrosshair(mutate((c) => {
          c.opacity = opacity
        }))
      ).toThrow(RangeError)
    }
    expect(() =>
      validateCrosshair(mutate((c) => {
        c.opacity = 0
      }))
    ).not.toThrow()
    expect(() =>
      validateCrosshair(mutate((c) => {
        c.opacity = 1
      }))
    ).not.toThrow()
  })

  it('rejects invalid inner line fields', () => {
    expect(() =>
      validateCrosshair(mutate((c) => {
        c.inner.length = -1
      }))
    ).toThrow(RangeError)
    expect(() =>
      validateCrosshair(mutate((c) => {
        c.inner.length = CROSSHAIR_LENGTH_MAX + 1
      }))
    ).toThrow(RangeError)
    expect(() =>
      validateCrosshair(mutate((c) => {
        c.inner.thickness = -0.5
      }))
    ).toThrow(RangeError)
    expect(() =>
      validateCrosshair(mutate((c) => {
        c.inner.thickness = CROSSHAIR_THICKNESS_MAX + 1
      }))
    ).toThrow(RangeError)
    expect(() =>
      validateCrosshair(mutate((c) => {
        c.inner.offset = -1
      }))
    ).toThrow(RangeError)
    expect(() =>
      validateCrosshair(mutate((c) => {
        c.inner.offset = CROSSHAIR_OFFSET_MAX + 1
      }))
    ).toThrow(RangeError)
    expect(() =>
      validateCrosshair(mutate((c) => {
        c.inner.length = Number.NaN
      }))
    ).toThrow(RangeError)
  })

  it('rejects invalid outer line fields', () => {
    expect(() =>
      validateCrosshair(mutate((c) => {
        c.outer.length = CROSSHAIR_LENGTH_MAX + 1
      }))
    ).toThrow(RangeError)
    expect(() =>
      validateCrosshair(mutate((c) => {
        c.outer.thickness = -1
      }))
    ).toThrow(RangeError)
    expect(() =>
      validateCrosshair(mutate((c) => {
        c.outer.offset = Number.NaN
      }))
    ).toThrow(RangeError)
  })

  it('rejects invalid dot and outline thickness', () => {
    expect(() =>
      validateCrosshair(mutate((c) => {
        c.dot.thickness = -1
      }))
    ).toThrow(RangeError)
    expect(() =>
      validateCrosshair(mutate((c) => {
        c.dot.thickness = CROSSHAIR_THICKNESS_MAX + 1
      }))
    ).toThrow(RangeError)
    expect(() =>
      validateCrosshair(mutate((c) => {
        c.dot.thickness = Number.NaN
      }))
    ).toThrow(RangeError)
    expect(() =>
      validateCrosshair(mutate((c) => {
        c.outline.thickness = -1
      }))
    ).toThrow(RangeError)
    expect(() =>
      validateCrosshair(mutate((c) => {
        c.outline.thickness = CROSSHAIR_THICKNESS_MAX + 1
      }))
    ).toThrow(RangeError)
    expect(() =>
      validateCrosshair(mutate((c) => {
        c.outline.thickness = Number.POSITIVE_INFINITY
      }))
    ).toThrow(RangeError)
  })

  it('accepts zero thickness (line/dot hidden, outline off)', () => {
    expect(() =>
      validateCrosshair(mutate((c) => {
        c.inner.thickness = 0
        c.outer.thickness = 0
        c.dot.thickness = 0
        c.outline.thickness = 0
      }))
    ).not.toThrow()
  })
})

describe('crosshairColor', () => {
  it('resolves named presets to their swatches', () => {
    for (const [preset, hex] of Object.entries(CROSSHAIR_COLOR_PRESETS)) {
      const c = mutate((m) => {
        m.colorPreset = preset as CrosshairConfig['colorPreset']
      })
      expect(crosshairColor(c)).toBe(hex)
    }
  })

  it('resolves the custom preset to colorHex', () => {
    const c = mutate((m) => {
      m.colorPreset = 'custom'
      m.colorHex = '#ABCDEF'
    })
    expect(crosshairColor(c)).toBe('#ABCDEF')
  })
})
