import { describe, expect, it } from 'vitest'
import { cmPer360 } from '../../core/sensitivity'
import { describeSetupChange } from '../../src/shared/setupChange'

describe('describeSetupChange', () => {
  it('reports a slower recommendation when cm/360 grows', () => {
    const current = { dpi: 800, sens: 0.35 }
    const base = cmPer360(800, 0.35)
    const change = describeSetupChange(current, { dpi: 800, sens: 0.3, exactCm360: cmPer360(800, 0.3) })
    expect(change.currentCm360).toBeCloseTo(base, 10)
    expect(change.deltaPercent).toBeGreaterThan(0)
    expect(change.text).toContain('slower')
    expect(change.text).toContain('Now 0.35 at 800 DPI')
  })

  it('reports a faster recommendation when cm/360 shrinks', () => {
    const change = describeSetupChange({ dpi: 800, sens: 0.35 }, { dpi: 800, sens: 0.4, exactCm360: cmPer360(800, 0.4) })
    expect(change.deltaPercent).toBeLessThan(0)
    expect(change.text).toContain('faster')
  })

  it('compares physical cm/360 across a DPI change, not raw sens', () => {
    // 400 DPI at sens 0.7 is the same physical speed as 800 DPI at sens 0.35.
    const change = describeSetupChange({ dpi: 800, sens: 0.35 }, { dpi: 400, sens: 0.7, exactCm360: cmPer360(400, 0.7) })
    expect(change.deltaPercent).toBeCloseTo(0, 8)
    expect(change.text).toContain('no meaningful change')
  })
})
