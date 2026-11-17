/**
 * Render-loop instrumentation (PART B 2.1 loop 3 + 2.2).
 *
 * The frame loop itself lives in the renderer (rAF + three.js). This module
 * is its measurement core: frame-time recording into a preallocated ring,
 * allocation-free percentiles (in-place heapsort on scratch), FPS, refresh-
 * rate estimate, the "p99 below 50% of refresh interval" check (2.2), and
 * the event-to-frame-commit measurement for the latency HUD / self-test.
 */
const RING_CAPACITY = 256

export class FrameStats {
  private readonly deltas: Float64Array = new Float64Array(RING_CAPACITY)
  private readonly scratch: Float64Array = new Float64Array(RING_CAPACITY)
  private head = 0
  private filled = 0

  /** Record one frame delta in ms. Non-finite or negative samples are ignored. */
  recordFrame(deltaMs: number): void {
    if (!Number.isFinite(deltaMs) || deltaMs < 0) return
    this.deltas[this.head] = deltaMs
    this.head = (this.head + 1) % RING_CAPACITY
    if (this.filled < RING_CAPACITY) this.filled++
  }

  get size(): number {
    return this.filled
  }

  /**
   * The p-value (0..1) of recorded frame deltas in ms. Allocation-free:
   * copies into preallocated scratch and sorts it in place (heapsort).
   */
  percentileMs(p: number): number {
    if (p < 0 || p > 1) throw new RangeError('p must be within [0, 1]')
    if (this.filled === 0) throw new RangeError('no frames recorded')
    const n = this.filled
    for (let i = 0; i < n; i++) this.scratch[i] = this.deltas[i] as number
    // In-place heapsort of scratch[0..n).
    for (let start = (n >> 1) - 1; start >= 0; start--) this.siftDown(start, n)
    for (let end = n - 1; end > 0; end--) {
      const tmp = this.scratch[0] as number
      this.scratch[0] = this.scratch[end] as number
      this.scratch[end] = tmp
      this.siftDown(0, end)
    }
    // Rank of the p-quantile in the sorted prefix (nearest-rank method).
    const rank = Math.min(n - 1, Math.max(0, Math.round(p * (n - 1))))
    return this.scratch[rank] as number
  }

  private siftDown(root: number, end: number): void {
    for (;;) {
      const child = 2 * root + 1
      if (child >= end) return
      const pick = child + 1 < end && (this.scratch[child + 1] as number) > (this.scratch[child] as number) ? child + 1 : child
      if ((this.scratch[pick] as number) <= (this.scratch[root] as number)) return
      const tmp = this.scratch[root] as number
      this.scratch[root] = this.scratch[pick] as number
      this.scratch[pick] = tmp
      root = pick
    }
  }

  /** Mean FPS over the recorded window (1/mean-delta), or 0 when empty. */
  meanFps(): number {
    if (this.filled === 0) return 0
    let sum = 0
    for (let i = 0; i < this.filled; i++) sum += this.deltas[i] as number
    const mean = sum / this.filled
    return mean > 0 ? 1000 / mean : 0
  }

  /** Refresh-rate estimate from the median frame delta, or 0 when empty. */
  refreshHzEstimate(): number {
    if (this.filled === 0) return 0
    const median = this.percentileMs(0.5)
    return median > 0 ? 1000 / median : 0
  }

  /** PART B 2.2: p99 frame time must stay below 50% of the refresh interval. */
  p99WithinHalfRefresh(refreshHz: number): boolean {
    if (refreshHz <= 0 || this.filled === 0) return false
    return this.percentileMs(0.99) < 0.5 * (1000 / refreshHz)
  }
}

/**
 * Event-to-frame-commit latency (PART B 2.2): the time between the last
 * input event applied to the state and the frame that first reads (late-
 * latches) that state. Only software latency is measured — stated wherever
 * the number is shown.
 */
export class EventToFrameStats extends FrameStats {
  private lastEventT = 0
  private pendingSinceLastFrame = false

  /** Called by the input loop for every processed sample. */
  noteInputEvent(t: number): void {
    if (Number.isFinite(t)) {
      this.lastEventT = t
      this.pendingSinceLastFrame = true
    }
  }

  /**
   * Called by the render loop at the late-latch point when new events were
   * applied since the previous frame. Records input→use latency; frame
   * presentation follows within the same rAF callback.
   */
  noteFrameRead(t: number): void {
    if (this.pendingSinceLastFrame && Number.isFinite(t)) {
      this.recordFrame(t - this.lastEventT)
      this.pendingSinceLastFrame = false
    }
  }
}
