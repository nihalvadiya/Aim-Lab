import { describe, expect, it } from 'vitest'
import { COUNT_IN_MS, countUpValue } from '../../src/shared/motion'

describe('countUpValue', () => {
  it('starts at 0 and lands exactly on the target', () => {
    expect(countUpValue(46.65, 0)).toBe(0)
    expect(countUpValue(46.65, COUNT_IN_MS)).toBe(46.65)
    expect(countUpValue(46.65, COUNT_IN_MS * 2)).toBe(46.65)
  })

  it('treats negative elapsed time as the start', () => {
    expect(countUpValue(10, -5)).toBe(0)
  })

  it('eases out: past halfway in value before halfway in time, monotonic', () => {
    const half = countUpValue(100, COUNT_IN_MS / 2)
    expect(half).toBeGreaterThan(50)
    expect(countUpValue(100, COUNT_IN_MS * 0.75)).toBeGreaterThan(half)
  })

  it('stays under the spec 1.2 s ceiling', () => {
    expect(COUNT_IN_MS).toBeLessThan(1200)
  })
})
