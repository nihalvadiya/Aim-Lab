/**
 * The B10.3 colour tokens as plain hex literals, so `core/color.ts`'s
 * contrast math can verify them in a test (`tests/renderer/designTokens.spec.ts`).
 * `tokens.css`'s `:root` block is the actual rendering source of truth; the
 * two are intentionally kept in sync by hand (11 fixed brand colours — not
 * worth a CSS-variable-parsing build step). If you change one, change both.
 *
 * Palette note ("Instrument" redesign): graphite surfaces with a neutral cast
 * — dark, solid, never blue-black and never brown — bone-white ink and a
 * single lime signal accent reserved for the primary action, the active state
 * and focus. The four verdict signals (mint hit, amber over, blue under, red
 * miss) are distinct in hue from each other and from the accent, and every
 * one also carries a shape and a word in the UI (B10.3).
 */
export const DESIGN_TOKENS = {
  'ink-950': '#0c0d0f',
  'ink-900': '#121316',
  'ink-800': '#18191d',
  line: '#2a2c31',
  'text-1': '#ececee',
  'text-2': '#a4a7ae',
  accent: '#c8f04a',
  'signal-hit': '#5ad19a',
  'signal-over': '#eab055',
  'signal-under': '#7ea6f2',
  'signal-miss': '#f06b6b'
} as const

export const SURFACE_TOKENS = ['ink-950', 'ink-900', 'ink-800'] as const

/** `tokens.css` `:root[data-theme='high-contrast']` overrides (background/text only). */
export const HIGH_CONTRAST_TOKENS = {
  'ink-950': '#000000',
  'ink-900': '#070708',
  'ink-800': '#0e0f11',
  'text-1': '#ffffff',
  'text-2': '#d2d4d8'
} as const

/** `tokens.css` `:root[data-saturation='reduced']` signal/accent replacements. */
export const REDUCED_SATURATION_TOKENS = {
  'signal-hit': '#94c2aa',
  'signal-over': '#cdb183',
  'signal-under': '#a3b6d8',
  'signal-miss': '#d59d9d',
  accent: '#c5d494'
} as const
