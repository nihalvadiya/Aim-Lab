/**
 * Verifies the actual B10.3 design-token hex values (duplicated by hand in
 * `designTokens.ts`/`tokens.css` — see that file's doc comment) meet B10.2's
 * contrast rules: body text >= 7:1, secondary text >= 4.5:1, against every
 * surface colour the token can appear on.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkContrast, parseHexColor } from '../../core/color'
import { DESIGN_TOKENS, HIGH_CONTRAST_TOKENS, REDUCED_SATURATION_TOKENS, SURFACE_TOKENS } from '../../src/shared/designTokens'

describe('B10.2 contrast thresholds for the B10.3 design tokens', () => {
  for (const surface of SURFACE_TOKENS) {
    it(`text-1 on ${surface} meets the >= 7:1 body-text threshold`, () => {
      const result = checkContrast(parseHexColor(DESIGN_TOKENS['text-1']), parseHexColor(DESIGN_TOKENS[surface]), 7)
      expect(result.belowThreshold).toBe(false)
    })

    it(`text-2 on ${surface} meets the >= 4.5:1 secondary-text threshold`, () => {
      const result = checkContrast(parseHexColor(DESIGN_TOKENS['text-2']), parseHexColor(DESIGN_TOKENS[surface]), 4.5)
      expect(result.belowThreshold).toBe(false)
    })
  }
})

describe('high-contrast theme (B10.3)', () => {
  for (const surface of SURFACE_TOKENS) {
    it(`text-1 on ${surface} meets 7:1 and text-2 meets 4.5:1`, () => {
      const bg = parseHexColor(HIGH_CONTRAST_TOKENS[surface])
      expect(checkContrast(parseHexColor(HIGH_CONTRAST_TOKENS['text-1']), bg, 7).belowThreshold).toBe(false)
      expect(checkContrast(parseHexColor(HIGH_CONTRAST_TOKENS['text-2']), bg, 4.5).belowThreshold).toBe(false)
    })

    it(`high-contrast text-1 on ${surface} beats the default theme's ratio`, () => {
      const hc = checkContrast(parseHexColor(HIGH_CONTRAST_TOKENS['text-1']), parseHexColor(HIGH_CONTRAST_TOKENS[surface]), 1).ratio
      const normal = checkContrast(parseHexColor(DESIGN_TOKENS['text-1']), parseHexColor(DESIGN_TOKENS[surface]), 1).ratio
      expect(hc).toBeGreaterThan(normal)
    })
  }
})

describe('reduced-saturation theme (B10.3)', () => {
  for (const [name, hex] of Object.entries(REDUCED_SATURATION_TOKENS)) {
    for (const surface of ['ink-950', 'ink-900'] as const) {
      it(`${name} on ${surface} stays readable (>= 4.5:1)`, () => {
        expect(checkContrast(parseHexColor(hex), parseHexColor(DESIGN_TOKENS[surface]), 4.5).belowThreshold).toBe(false)
      })
    }
  }
})

describe('tokens.css mirrors designTokens.ts', () => {
  // The contrast checks above are only meaningful if they test the colours the
  // app actually renders. Read the real :root block and compare.
  const css = readFileSync(join(__dirname, '../../src/renderer/src/tokens.css'), 'utf8')
  const rootBlock = /:root\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
  const highContrastBlock = /:root\[data-theme='high-contrast'\]\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
  const value = (block: string, name: string): string | undefined =>
    new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})\\s*;`).exec(block)?.[1]?.toLowerCase()

  for (const [name, hex] of Object.entries(DESIGN_TOKENS)) {
    it(`--${name} matches`, () => expect(value(rootBlock, name)).toBe(hex))
  }
  for (const [name, hex] of Object.entries(HIGH_CONTRAST_TOKENS)) {
    it(`high-contrast --${name} matches`, () => expect(value(highContrastBlock, name)).toBe(hex))
  }
  for (const [name, hex] of Object.entries(REDUCED_SATURATION_TOKENS)) {
    it(`reduced --${name}-reduced matches`, () => expect(value(rootBlock, `${name}-reduced`)).toBe(hex))
  }
})
