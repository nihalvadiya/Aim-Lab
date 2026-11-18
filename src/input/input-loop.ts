/**
 * Input loop core (PART B 2.1 loop 1 + PART C E8).
 *
 * Every raw pointer event is applied to the orientation state immediately,
 * in order, along with all of its coalesced samples (`getCoalescedEvents`
 * processed oldest-first inside the handler). Per E8, timestamps come from
 * `event.timeStamp` (monotonic) — never Date.now(). The observed events-per-
 * second count is computed from those timestamps in a 1-second sliding window
 * with no per-event allocation.
 *
 * The DOM glue (listener registration, pointer-lock flow) lives in the
 * renderer; this module is the loop itself so tests can drive it headlessly.
 */
import { OrientationState } from './orientation'
import { OrientationRingBuffer } from './ring-buffer'
import type { RawPointerEventLike } from './types'

const EVENT_RATE_WINDOW_MS = 1000

/**
 * Per-applied-sample observer. Called once for every raw sample the loop
 * applies, in order, with the orientation AFTER the sample — exactly the
 * stream a flick trial needs. Kept as a plain function so the hot path adds
 * one null check per sample and no allocation.
 */
export type SampleListener = (tMs: number, yawDeg: number, pitchDeg: number) => void

export class InputLoop {
  private readonly state: OrientationState
  private readonly buffer: OrientationRingBuffer
  /** The sensitivity in effect (B2.1: the loop consumes it per event). */
  sens: number
  private windowStartT = 0
  private windowCount = 0
  private windowArmed = false
  private listener: SampleListener | null = null

  /** Events per second over the last completed 1-second window. */
  observedEventsPerSecond = 0

  constructor(state: OrientationState, buffer: OrientationRingBuffer, sens: number) {
    this.state = state
    this.buffer = buffer
    this.sens = sens
  }

  /** Attach (or clear, with null) the per-sample observer. */
  setSampleListener(listener: SampleListener | null): void {
    this.listener = listener
  }

  /**
   * Handle one raw pointer event, applying every sample it carries in order.
   * `ev.coalesced` (pre-extracted by the glue) is applied oldest-first when
   * present; the parent sample is not applied separately in that case.
   */
  handleEvent(ev: RawPointerEventLike): void {
    const coalesced = ev.coalesced
    if (coalesced === undefined || coalesced.length === 0) {
      this.processOne(ev.timeStamp, ev.movementX, ev.movementY)
      return
    }
    for (const sample of coalesced) {
      this.processOne(sample.timeStamp, sample.movementX, sample.movementY)
    }
  }

  private processOne(t: number, dx: number, dy: number): void {
    this.state.update(dx, dy, this.sens)
    this.buffer.append(t, dx, dy, this.state.yawDeg, this.state.pitchDeg)
    const listener = this.listener
    if (listener !== null) listener(t, this.state.yawDeg, this.state.pitchDeg)
    if (!this.windowArmed) {
      this.windowArmed = true
      this.windowStartT = t
      this.windowCount = 0
    }
    this.windowCount++
    if (t - this.windowStartT >= EVENT_RATE_WINDOW_MS) {
      this.observedEventsPerSecond = (this.windowCount * EVENT_RATE_WINDOW_MS) / (t - this.windowStartT)
      this.windowStartT = t
      this.windowCount = 0
    }
  }
}
