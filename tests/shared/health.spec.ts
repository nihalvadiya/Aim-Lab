import { describe, expect, it } from 'vitest'
import { ratePerSecond } from '../../src/shared/health'

describe('ratePerSecond', () => {
  it('counts events inside the trailing window', () => {
    // 60 frames ending exactly at now; the window excludes only an event exactly one window old.
    const ts = Array.from({ length: 60 }, (_, i) => 1000 + (i + 1) * (1000 / 60))
    expect(ratePerSecond(ts, 2000)).toBe(60)
  })

  it('ignores events older than the window and events in the future', () => {
    expect(ratePerSecond([100, 1500, 3000], 2000)).toBe(1)
  })

  it('excludes an event exactly one window old, includes one exactly now', () => {
    expect(ratePerSecond([1000, 2000], 2000)).toBe(1)
  })

  it('scales a non-1s window to per-second', () => {
    expect(ratePerSecond([1900, 1950], 2000, 500)).toBe(4)
  })

  it('is 0 with no events and rejects a non-positive window', () => {
    expect(ratePerSecond([], 2000)).toBe(0)
    expect(() => ratePerSecond([1], 2000, 0)).toThrow(/positive/)
  })
})
