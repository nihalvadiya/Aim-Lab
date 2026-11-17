/**
 * Stage 0 core tests (PART B 3.1/3.3/3.5): profile validation, the
 * Windows-checklist model, and the constant-DPI rule.
 */
import { describe, expect, it } from 'vitest'
import {
  DEATHADDER_ESSENTIAL_DEFAULTS,
  DPI_MAX,
  DPI_MIN,
  buildStage0Completion,
  checklistComplete,
  confirmAutoItem,
  dpiChangeInvalidates,
  initialWindowsChecklist,
  validateHardwareProfile,
  type HardwareProfile
} from '../../core/stage0'

function validProfile(overrides: Partial<HardwareProfile> = {}): HardwareProfile {
  return {
    mouse: { ...DEATHADDER_ESSENTIAL_DEFAULTS },
    dpi: 800,
    mousePadSizeCm: 45,
    mousePadSurface: 'cloth',
    gripStyle: 'palm',
    monitorResolutionWidthPx: 1920,
    monitorResolutionHeightPx: 1080,
    monitorRefreshHz: 144,
    monitorDiagonalInches: 24,
    aspectRatio: '16:9',
    displayMode: 'letterboxed',
    currentValorantSens: 0.35,
    currentAdsMult: 1,
    currentScopedMult: 1,
    ...overrides
  }
}

describe('DeathAdder Essential defaults (B3.1, sourced from data/verified/10-deathadder.json)', () => {
  it('carries the verified specs', () => {
    expect(DEATHADDER_ESSENTIAL_DEFAULTS.model).toBe('Razer DeathAdder Essential')
    expect(DEATHADDER_ESSENTIAL_DEFAULTS.ipsMax).toBe(220)
    expect(DEATHADDER_ESSENTIAL_DEFAULTS.accelerationG).toBe(30)
    expect(DEATHADDER_ESSENTIAL_DEFAULTS.pollingHz).toBe(1000)
    expect(DEATHADDER_ESSENTIAL_DEFAULTS.weightG).toBe(96)
    expect(DEATHADDER_ESSENTIAL_DEFAULTS.sensorModel).toBe('unconfirmed')
  })
})

describe('validateHardwareProfile (B3.1)', () => {
  it('accepts a valid profile', () => {
    expect(() => validateHardwareProfile(validProfile())).not.toThrow()
  })

  it('enforces the user DPI range 200–6400 as integers', () => {
    expect(() => validateHardwareProfile(validProfile({ dpi: DPI_MIN }))).not.toThrow()
    expect(() => validateHardwareProfile(validProfile({ dpi: DPI_MAX }))).not.toThrow()
    expect(() => validateHardwareProfile(validProfile({ dpi: 199 }))).toThrow(/200–6400/)
    expect(() => validateHardwareProfile(validProfile({ dpi: 6401 }))).toThrow(RangeError)
    expect(() => validateHardwareProfile(validProfile({ dpi: 800.5 }))).toThrow(RangeError)
    // The nominal DPI the CPI audit compares against obeys the same range (B1.2).
    expect(() =>
      validateHardwareProfile(validProfile({ mouse: { ...DEATHADDER_ESSENTIAL_DEFAULTS, nominalDpi: 199 } }))
    ).toThrow(/nominalDpi.*200–6400/)
    expect(() =>
      validateHardwareProfile(validProfile({ mouse: { ...DEATHADDER_ESSENTIAL_DEFAULTS, nominalDpi: 6400.5 } }))
    ).toThrow(/nominalDpi/)
  })

  it('rejects non-positive polling and monitor fields', () => {
    expect(() =>
      validateHardwareProfile(validProfile({ mouse: { ...DEATHADDER_ESSENTIAL_DEFAULTS, pollingHz: 0 } }))
    ).toThrow(/pollingHz/)
    expect(() => validateHardwareProfile(validProfile({ monitorResolutionWidthPx: 0 }))).toThrow(/resolution/)
    expect(() => validateHardwareProfile(validProfile({ monitorRefreshHz: 0 }))).toThrow(/RefreshHz/)
    expect(() => validateHardwareProfile(validProfile({ monitorDiagonalInches: 0 }))).toThrow(/Diagonal/)
  })

  it('rejects invalid display modes', () => {
    expect(() => validateHardwareProfile(validProfile({ displayMode: 'windowed' as never }))).toThrow(/displayMode/)
  })

  it('enforces the 3-decimal sens precision; multipliers positive-finite only (range unverified)', () => {
    expect(() => validateHardwareProfile(validProfile({ currentValorantSens: 0.35 }))).not.toThrow()
    expect(() => validateHardwareProfile(validProfile({ currentValorantSens: 0.3514 }))).toThrow(/3 decimals/)
    expect(() => validateHardwareProfile(validProfile({ currentValorantSens: 0 }))).toThrow(RangeError)
    expect(() => validateHardwareProfile(validProfile({ currentAdsMult: 0 }))).toThrow(/currentAdsMult/)
    expect(() => validateHardwareProfile(validProfile({ currentScopedMult: Number.NaN }))).toThrow(/currentScopedMult/)
  })
})

describe('Windows checklist (B3.3)', () => {
  it('has the five specified items; manual ones start unconfirmed', () => {
    const items = initialWindowsChecklist()
    expect(items.map((i) => i.id)).toEqual([
      'pointer-precision-off',
      'pointer-speed-6of11',
      'raw-input-confirmed',
      'synapse-polling-1000',
      'no-sensitivity-stages'
    ])
    expect(checklistComplete(items)).toBe(false)
    expect(items.filter((i) => i.mode === 'auto')).toHaveLength(1)
  })

  it('auto items are confirmed with evidence; manual items are not auto-confirmable', () => {
    const items = initialWindowsChecklist()
    const updated = confirmAutoItem(items, 'raw-input-confirmed', 'unadjustedMovement pointer lock granted')
    const raw = updated.find((i) => i.id === 'raw-input-confirmed')
    expect(raw?.confirmed).toBe(true)
    expect(raw?.autoEvidence).toContain('unadjustedMovement')
    // A manual item cannot be confirmed through the auto path.
    const untouched = confirmAutoItem(updated, 'pointer-precision-off', 'should not apply')
    expect(untouched.find((i) => i.id === 'pointer-precision-off')?.confirmed).toBe(false)
    // Unknown id is a no-op.
    expect(confirmAutoItem(updated, 'synapse-polling-1000', 'evidence')).toEqual(updated)
  })

  it('completes only when every item is confirmed', () => {
    let items = confirmAutoItem(initialWindowsChecklist(), 'raw-input-confirmed', 'evidence')
    items = items.map((i) => ({ ...i, confirmed: true }))
    expect(checklistComplete(items)).toBe(true)
  })
})

describe('constant-DPI rule (B3.5)', () => {
  it('any different DPI invalidates the session', () => {
    expect(dpiChangeInvalidates(800, 801)).toBe(true)
    expect(dpiChangeInvalidates(800, 800)).toBe(false)
  })
})

describe('buildStage0Completion', () => {
  it('without a CPI audit, the effective CPI is the nominal DPI', () => {
    const completion = buildStage0Completion(validProfile(), initialWindowsChecklist(), null, true)
    expect(completion.effectiveCpi).toBe(800)
    expect(completion.displayCalibrationPassed).toBe(true)
  })

  it('with a >2% audit deviation, the effective CPI is the measured mean', () => {
    const audit = {
      trials: [{ cpi: 850, inches: 1 }],
      meanCpi: 850,
      stdDevCpi: 0,
      spreadCpi: 0,
      deviationPercent: 6.25,
      useMeasuredCpi: true
    }
    const completion = buildStage0Completion(validProfile(), initialWindowsChecklist(), audit, false)
    expect(completion.effectiveCpi).toBe(850)
  })

  it('validates the profile before assembling', () => {
    expect(() => buildStage0Completion(validProfile({ dpi: 100 }), initialWindowsChecklist(), null, true)).toThrow(RangeError)
  })
})
