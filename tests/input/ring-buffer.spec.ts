/**
 * Ring buffer tests: fixed capacity, overwrite-oldest, no allocation in the
 * append path (B2 zero-alloc rule), ordered read, drain semantics.
 */
import { describe, expect, it } from 'vitest'
import { OrientationRingBuffer } from '../../src/input/ring-buffer'

describe('OrientationRingBuffer', () => {
  it('preserves record order and field values', () => {
    const rb = new OrientationRingBuffer(8)
    rb.append(1, 10, -5, 0.7, -0.35)
    rb.append(2, 3, 4, 0.91, -0.28)
    const out: number[] = [0, 0, 0, 0, 0]
    rb.read(0, out)
    expect(out).toEqual([1, 10, -5, 0.7, -0.35])
    rb.read(1, out)
    expect(out).toEqual([2, 3, 4, 0.91, -0.28])
  })

  it('overwrites the oldest record at capacity and keeps logical order', () => {
    const rb = new OrientationRingBuffer(4)
    for (let i = 0; i < 7; i++) rb.append(i, i, i, i, i)
    expect(rb.size).toBe(4)
    expect(rb.totalAppended).toBe(7)
    const out: number[] = [0, 0, 0, 0, 0]
    rb.read(0, out)
    expect(out[0]).toBe(3) // 0,1,2 already overwritten
    rb.read(3, out)
    expect(out[0]).toBe(6)
  })

  it('read throws on out-of-bounds index', () => {
    const rb = new OrientationRingBuffer(4)
    rb.append(1, 0, 0, 0, 0)
    const out: number[] = [0, 0, 0, 0, 0]
    expect(() => rb.read(1, out)).toThrow(RangeError)
    expect(() => rb.read(-1, out)).toThrow(RangeError)
  })

  it('drain returns all retained records and clears the buffer', () => {
    const rb = new OrientationRingBuffer(4)
    for (let i = 0; i < 6; i++) rb.append(i, i * 2, i * 3, i * 4, i * 5)
    const batch = rb.drain()
    expect(batch.count).toBe(4)
    expect(Array.from(batch.t)).toEqual([2, 3, 4, 5])
    expect(Array.from(batch.dx)).toEqual([4, 6, 8, 10])
    expect(Array.from(batch.pitch)).toEqual([10, 15, 20, 25])
    expect(rb.size).toBe(0)
    expect(rb.totalAppended).toBe(0)
  })

  it('rejects a non-positive or non-integer capacity', () => {
    expect(() => new OrientationRingBuffer(0)).toThrow(RangeError)
    expect(() => new OrientationRingBuffer(3.5)).toThrow(RangeError)
  })
})
