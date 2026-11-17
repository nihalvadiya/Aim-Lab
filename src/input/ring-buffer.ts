/**
 * Preallocated ring buffer of orientation records (PART B 2.1: append
 * `{t, dx, dy, yaw, pitch}` on every raw mouse event).
 *
 * The backing store is a single Float64Array allocated once at construction;
 * `append` performs no allocation and overwrites the oldest record when full.
 * Allocation only happens in `drain`, which is called at flush points between
 * trials/blocks — never inside the input or render loops (B2 zero-alloc rule).
 */
import type { OrientationRecord } from './types'

const STRIDE = 5 // t, dx, dy, yaw, pitch

export class OrientationRingBuffer {
  private readonly data: Float64Array
  private readonly capacity: number
  private appended = 0

  constructor(capacity = 8192) {
    if (!Number.isInteger(capacity) || capacity < 1) {
      throw new RangeError('capacity must be a positive integer')
    }
    this.capacity = capacity
    this.data = new Float64Array(capacity * STRIDE)
  }

  /** Append one record; overwrites the oldest when at capacity. No allocation. */
  append(t: number, dx: number, dy: number, yaw: number, pitch: number): void {
    const slot = (this.appended % this.capacity) * STRIDE
    this.data[slot] = t
    this.data[slot + 1] = dx
    this.data[slot + 2] = dy
    this.data[slot + 3] = yaw
    this.data[slot + 4] = pitch
    this.appended++
  }

  /** Number of retained records ( oldest are already overwritten once full). */
  get size(): number {
    return Math.min(this.appended, this.capacity)
  }

  /** Total records appended since construction (monotonic). */
  get totalAppended(): number {
    return this.appended
  }

  /**
   * Read retained record at logical index (0 = oldest retained) into `out`
   * (a length-5 array owned by the caller). No allocation. Throws RangeError
   * when out of bounds.
   */
  read(index: number, out: number[]): void {
    if (index < 0 || index >= this.size) {
      throw new RangeError('ring buffer index out of bounds')
    }
    const first = this.appended - this.size
    const slot = ((first + index) % this.capacity) * STRIDE
    for (let i = 0; i < STRIDE; i++) {
      out[i] = this.data[slot + i] as number
    }
  }

  /**
   * Copy all retained records out as packed arrays. Allocates by design:
   * this is the flush path handed to the telemetry worker between blocks.
   */
  drain(): { count: number; t: Float64Array; dx: Float64Array; dy: Float64Array; yaw: Float64Array; pitch: Float64Array } {
    const count = this.size
    const t = new Float64Array(count)
    const dx = new Float64Array(count)
    const dy = new Float64Array(count)
    const yaw = new Float64Array(count)
    const pitch = new Float64Array(count)
    const first = this.appended - count
    for (let i = 0; i < count; i++) {
      const slot = ((first + i) % this.capacity) * STRIDE
      t[i] = this.data[slot] as number
      dx[i] = this.data[slot + 1] as number
      dy[i] = this.data[slot + 2] as number
      yaw[i] = this.data[slot + 3] as number
      pitch[i] = this.data[slot + 4] as number
    }
    this.appended = 0
    return { count, t, dx, dy, yaw, pitch }
  }
}

export type { OrientationRecord }
