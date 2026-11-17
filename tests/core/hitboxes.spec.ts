/**
 * PART B 1.5 / 5.2 + E12 tests: parametric hitbox config validation and the
 * angular-size math. The E12 reference values (r = 0.10 m → 1.146° at 10 m,
 * 0.458° at 25 m, 0.286° at 40 m) are illustrative geometry pinned here; no
 * in-game calibration is claimed.
 */
import { describe, expect, it } from 'vitest'
import {
  HITBOX_CONFIG,
  HITBOX_SCALE_MAX,
  HITBOX_SCALE_MIN,
  angularSizeDeg,
  distancePresetM,
  halfAngularSizeDeg,
  headAngularSizeDeg,
  validateHitboxConfig,
  type HitboxConfig
} from '../../core/hitboxes'

/** E12 tolerance: the spec's values are given to 3 decimals. */
const E12_TOL_DEG = 0.0005

describe('angularSizeDeg (E12)', () => {
  it('matches the E12 reference values for r = 0.10 m', () => {
    expect(angularSizeDeg(0.1, 10)).toBeCloseTo(1.146, 2)
    expect(angularSizeDeg(0.1, 25)).toBeCloseTo(0.458, 2)
    expect(angularSizeDeg(0.1, 40)).toBeCloseTo(0.286, 2)
    expect(Math.abs(angularSizeDeg(0.1, 10) - 1.146)).toBeLessThan(E12_TOL_DEG)
    expect(Math.abs(angularSizeDeg(0.1, 25) - 0.458)).toBeLessThan(E12_TOL_DEG)
    expect(Math.abs(angularSizeDeg(0.1, 40) - 0.286)).toBeLessThan(E12_TOL_DEG)
  })

  it('is monotonically decreasing in distance', () => {
    expect(angularSizeDeg(0.1, 5)).toBeGreaterThan(angularSizeDeg(0.1, 10))
    expect(angularSizeDeg(0.1, 10)).toBeGreaterThan(angularSizeDeg(0.1, 100))
  })

  it('rejects invalid radius and distance', () => {
    expect(() => angularSizeDeg(0, 10)).toThrow(RangeError)
    expect(() => angularSizeDeg(-1, 10)).toThrow(RangeError)
    expect(() => angularSizeDeg(Number.NaN, 10)).toThrow(RangeError)
    expect(() => angularSizeDeg(0.1, 0)).toThrow(RangeError)
    expect(() => angularSizeDeg(0.1, 0.1)).toThrow(RangeError) // distance must exceed radius
    expect(() => angularSizeDeg(0.1, Number.NaN)).toThrow(RangeError)
    expect(() => angularSizeDeg(0.1, Number.POSITIVE_INFINITY)).toThrow(RangeError)
  })
})

describe('headAngularSizeDeg', () => {
  it('uses the configured head radius and scale factor', () => {
    const r = HITBOX_CONFIG.bot.head.radiusM * HITBOX_CONFIG.scaleFactor
    expect(headAngularSizeDeg(distancePresetM('close'))).toBeCloseTo(angularSizeDeg(r, 10), 12)
    expect(headAngularSizeDeg(distancePresetM('mid'))).toBeCloseTo(angularSizeDeg(r, 25), 12)
    expect(headAngularSizeDeg(distancePresetM('far'))).toBeCloseTo(angularSizeDeg(r, 40), 12)
  })
})

describe('halfAngularSizeDeg', () => {
  it('is exactly half the full angular size for the same extent', () => {
    const full = angularSizeDeg(0.1, 25)
    const half = halfAngularSizeDeg(0.1, 25)
    expect(full).toBeCloseTo(2 * half, 12)
  })

  it('rejects invalid extents', () => {
    expect(() => halfAngularSizeDeg(0, 10)).toThrow(RangeError)
    expect(() => halfAngularSizeDeg(-0.5, 10)).toThrow(RangeError)
    expect(() => halfAngularSizeDeg(Number.NaN, 10)).toThrow(RangeError)
  })
})

describe('distancePresetM', () => {
  it('returns the configured presets (B5.2: close, mid, far)', () => {
    expect(distancePresetM('close')).toBe(HITBOX_CONFIG.distancePresetsM.close)
    expect(distancePresetM('mid')).toBe(HITBOX_CONFIG.distancePresetsM.mid)
    expect(distancePresetM('far')).toBe(HITBOX_CONFIG.distancePresetsM.far)
    expect(distancePresetM('close')).toBeGreaterThan(0)
    expect(distancePresetM('mid')).toBeGreaterThan(distancePresetM('close'))
    expect(distancePresetM('far')).toBeGreaterThan(distancePresetM('mid'))
  })
})

describe('validateHitboxConfig', () => {
  /** Mutable deep copy of a config for validation-failure probing. */
  type DeepMutable<T> = { -readonly [K in keyof T]: T[K] extends object ? DeepMutable<T[K]> : T[K] }

  function mutate(fn: (c: DeepMutable<HitboxConfig>) => void): HitboxConfig {
    const c = JSON.parse(JSON.stringify(HITBOX_CONFIG)) as DeepMutable<HitboxConfig>
    fn(c)
    return c
  }

  it('accepts the shipped configuration', () => {
    expect(validateHitboxConfig(HITBOX_CONFIG)).toBe(HITBOX_CONFIG)
  })

  it('rejects a bad part shape', () => {
    const c = mutate((m) => {
      m.bot.head.shape = 'cylinder' as unknown as 'sphere'
    })
    expect(() => validateHitboxConfig(c)).toThrow(RangeError)
    expect(() => validateHitboxConfig(c)).toThrow(/sphere/)
  })

  it('rejects an invalid head radius', () => {
    for (const radiusM of [0, -0.1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() =>
        validateHitboxConfig(mutate((m) => {
          m.bot.head.radiusM = radiusM
        }))
      ).toThrow(RangeError)
    }
  })

  it('rejects an invalid head centre height', () => {
    for (const centerYM of [0, -1.55, Number.NaN]) {
      expect(() =>
        validateHitboxConfig(mutate((m) => {
          m.bot.head.centerYM = centerYM
        }))
      ).toThrow(RangeError)
    }
  })

  it('rejects invalid box dimensions', () => {
    expect(() =>
      validateHitboxConfig(mutate((m) => {
        m.bot.upperBody.widthM = 0
      }))
    ).toThrow(RangeError)
    expect(() =>
      validateHitboxConfig(mutate((m) => {
        m.bot.upperBody.depthM = Number.NaN
      }))
    ).toThrow(RangeError)
    expect(() =>
      validateHitboxConfig(mutate((m) => {
        m.bot.legs.yMinM = 1
        m.bot.legs.yMaxM = 1
      }))
    ).toThrow(RangeError)
    expect(() =>
      validateHitboxConfig(mutate((m) => {
        m.bot.legs.yMinM = 0.9
        m.bot.legs.yMaxM = 0.5
      }))
    ).toThrow(RangeError)
    expect(() =>
      validateHitboxConfig(mutate((m) => {
        m.bot.legs.yMinM = Number.NaN
      }))
    ).toThrow(RangeError)
  })

  it('rejects scale factors outside 0.5–2', () => {
    expect(() =>
      validateHitboxConfig(mutate((m) => {
        m.scaleFactor = HITBOX_SCALE_MIN - 0.01
      }))
    ).toThrow(RangeError)
    expect(() =>
      validateHitboxConfig(mutate((m) => {
        m.scaleFactor = HITBOX_SCALE_MAX + 0.01
      }))
    ).toThrow(RangeError)
    expect(() =>
      validateHitboxConfig(mutate((m) => {
        m.scaleFactor = Number.NaN
      }))
    ).toThrow(RangeError)
  })

  it('accepts the scale bounds themselves', () => {
    expect(validateHitboxConfig(mutate((m) => {
      m.scaleFactor = HITBOX_SCALE_MIN
    })).scaleFactor).toBe(HITBOX_SCALE_MIN)
    expect(validateHitboxConfig(mutate((m) => {
      m.scaleFactor = HITBOX_SCALE_MAX
    })).scaleFactor).toBe(HITBOX_SCALE_MAX)
  })

  it('rejects invalid distance presets', () => {
    expect(() =>
      validateHitboxConfig(mutate((m) => {
        m.distancePresetsM.close = 0
      }))
    ).toThrow(RangeError)
    expect(() =>
      validateHitboxConfig(mutate((m) => {
        m.distancePresetsM.mid = -25
      }))
    ).toThrow(RangeError)
    expect(() =>
      validateHitboxConfig(mutate((m) => {
        m.distancePresetsM.far = Number.NaN
      }))
    ).toThrow(RangeError)
  })
})
