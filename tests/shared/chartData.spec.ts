import { describe, expect, it } from 'vitest'
import { linearScale, scatterPoints, symmetricExtent, trendPoints } from '../../src/shared/chartData'

const BOX = { width: 100, height: 50, pad: 10 }

describe('linearScale', () => {
  it('maps the domain ends onto the range ends', () => {
    const s = linearScale(0, 10, 0, 100)
    expect(s(0)).toBe(0)
    expect(s(10)).toBe(100)
    expect(s(5)).toBe(50)
  })

  it('supports an inverted range (SVG y axis)', () => {
    expect(linearScale(0, 1, 40, 10)(1)).toBe(10)
  })

  it('maps a zero-width domain to the range midpoint instead of dividing by zero', () => {
    expect(linearScale(3, 3, 0, 100)(3)).toBe(50)
  })
})

describe('symmetricExtent', () => {
  it('covers the largest absolute value', () => {
    expect(symmetricExtent([-3, 1, 2], 1)).toBe(3)
  })

  it('never goes below the floor', () => {
    expect(symmetricExtent([0.1, -0.2], 1)).toBe(1)
    expect(symmetricExtent([], 2)).toBe(2)
  })
})

describe('trendPoints', () => {
  it('returns nothing for an empty or all-null series', () => {
    expect(trendPoints([], BOX)).toEqual([])
    expect(trendPoints([null, null], BOX)).toEqual([])
  })

  it('spaces x by index and flips y so larger values sit higher', () => {
    const pts = trendPoints([1, 3], BOX)
    expect(pts[0]).toEqual({ x: 10, y: 40, index: 0 })
    expect(pts[1]).toEqual({ x: 90, y: 10, index: 1 })
  })

  it('skips nulls but keeps the original slot positions', () => {
    const pts = trendPoints([1, null, 3], BOX)
    expect(pts.map((p) => p.index)).toEqual([0, 2])
    expect(pts[1]?.x).toBe(90)
  })

  it('places a single point mid-range on x and y without NaN', () => {
    const [p] = trendPoints([5], BOX)
    expect(p).toEqual({ x: 10, y: 25, index: 0 })
  })
})

describe('scatterPoints', () => {
  it('puts the origin at the box centre and flips y', () => {
    const [origin, upperRight] = scatterPoints(
      [
        { x: 0, y: 0 },
        { x: 2, y: 2 }
      ],
      2,
      BOX
    )
    expect(origin).toEqual({ x: 50, y: 25 })
    expect(upperRight).toEqual({ x: 90, y: 10 })
  })
})
