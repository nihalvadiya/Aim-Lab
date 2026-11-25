/**
 * B9.5: "Corrections the system must be able to produce" lists 7 specific
 * finding→correction mappings. This test checks the table is complete and
 * every entry has all 4 required fields non-empty.
 */
import { describe, expect, it } from 'vitest'
import { CORRECTIONS, correctionFor, type CorrectionTrigger } from '../../src/analyst/corrections'

const EXPECTED_TRIGGERS: readonly CorrectionTrigger[] = [
  'right-flick-overflick',
  'left-flick-underflick',
  'asymmetric-lr-bias',
  'axis-drift',
  'excessive-submovements-short-range',
  'tracking-lag',
  'scoped-overflick-only'
]

describe('CORRECTIONS', () => {
  it('has exactly the 7 triggers from section 9.5', () => {
    expect(Object.keys(CORRECTIONS).sort()).toEqual([...EXPECTED_TRIGGERS].sort())
  })

  it.each(EXPECTED_TRIGGERS)('"%s" has all 4 non-empty fields', (trigger) => {
    const correction = correctionFor(trigger)
    expect(correction.action.length).toBeGreaterThan(0)
    expect(correction.why.length).toBeGreaterThan(0)
    expect(correction.howToPractice.length).toBeGreaterThan(0)
    expect(correction.expectedEffect.length).toBeGreaterThan(0)
  })
})
