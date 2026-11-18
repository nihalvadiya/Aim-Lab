/**
 * Input-loop tests (B2.1 loop 1 + E8): coalesced samples applied in order,
 * fall back to the parent sample, observed events-per-second window, and the
 * click-at-event ordering contract shared with src/rt/hit.ts.
 */
import { describe, expect, it } from 'vitest'
import { InputLoop } from '../../src/input/input-loop'
import { OrientationState } from '../../src/input/orientation'
import { OrientationRingBuffer } from '../../src/input/ring-buffer'
import type { RawPointerEventLike } from '../../src/input/types'
import { resolveShotAtEvent } from '../../src/rt/hit'

function makeLoop(sens = 0.35): { loop: InputLoop; state: OrientationState; buffer: OrientationRingBuffer } {
  const state = new OrientationState()
  const buffer = new OrientationRingBuffer()
  return { loop: new InputLoop(state, buffer, sens), state, buffer }
}

function lastRecord(buffer: OrientationRingBuffer): { t: number; dx: number; dy: number } {
  const out: number[] = [0, 0, 0, 0, 0]
  buffer.read(buffer.size - 1, out)
  return { t: out[0] as number, dx: out[1] as number, dy: out[2] as number }
}

describe('coalesced sample processing (E8)', () => {
  it('applies coalesced samples in order, not just the parent', () => {
    const { loop, buffer } = makeLoop(1)
    const ev: RawPointerEventLike = {
      timeStamp: 100,
      movementX: 999,
      movementY: 999,
      coalesced: [
        { timeStamp: 97, movementX: 1, movementY: -2 },
        { timeStamp: 98, movementX: 3, movementY: -4 },
        { timeStamp: 99, movementX: 5, movementY: -6 }
      ]
    }
    loop.handleEvent(ev)
    expect(buffer.size).toBe(3)
    expect(lastRecord(buffer)).toEqual({ t: 99, dx: 5, dy: -6 })
  })

  it('the parent sample itself is not re-applied after its coalesced list', () => {
    const { loop, buffer } = makeLoop(1)
    loop.handleEvent({
      timeStamp: 100,
      movementX: 999,
      movementY: 999,
      coalesced: [{ timeStamp: 97, movementX: 1, movementY: 1 }]
    })
    expect(buffer.size).toBe(1)
  })

  it('falls back to the parent sample when no coalesced list is present', () => {
    const { loop, buffer } = makeLoop(1)
    loop.handleEvent({ timeStamp: 5, movementX: 7, movementY: -3 })
    expect(buffer.size).toBe(1)
    expect(lastRecord(buffer)).toEqual({ t: 5, dx: 7, dy: -3 })
  })

  it('empty coalesced arrays behave like no coalescing', () => {
    const { loop, buffer } = makeLoop(1)
    loop.handleEvent({ timeStamp: 5, movementX: 2, movementY: 2, coalesced: [] })
    expect(buffer.size).toBe(1)
    expect(lastRecord(buffer)).toEqual({ t: 5, dx: 2, dy: 2 })
  })
})

describe('observed events per second (E8: display the measured rate)', () => {
  it('completes a 1-second window and reports the rate', () => {
    const { loop } = makeLoop(1)
    for (let i = 0; i <= 1000; i++) loop.handleEvent({ timeStamp: i, movementX: 0, movementY: 0 })
    // Window closes when t - start >= 1000: 1001 samples over 1000 ms.
    expect(loop.observedEventsPerSecond).toBeCloseTo(1001, 6)
  })

  it('reports ~2x rate for 0.5 ms sample spacing', () => {
    const { loop } = makeLoop(1)
    for (let i = 0; i < 2001; i++) loop.handleEvent({ timeStamp: i * 0.5, movementX: 1, movementY: 0 })
    // Window closes at t = 1000 ms with 2001 samples over the 1000 ms span.
    expect(loop.observedEventsPerSecond).toBeCloseTo(2001, 6)
  })
})

describe('hit-at-event ordering (B2.1 loop 2: orientation at the click event)', () => {
  it('a click between mouse events resolves against the state at that event', () => {
    const { loop, state } = makeLoop(0.35)
    loop.handleEvent({ timeStamp: 1, movementX: 100, movementY: 0 })
    loop.handleEvent({ timeStamp: 2, movementX: -40, movementY: 30 })
    loop.handleEvent({ timeStamp: 3, movementX: 10, movementY: -10 })
    // The click handler captures the SNAPSHOT without touching the state.
    const snapshot = { t: 3.5, yawDeg: state.yawDeg, pitchDeg: state.pitchDeg }
    const out = { t: 0, yawDeg: 0, pitchDeg: 0, dirX: 0, dirY: 0, dirZ: 0 }
    resolveShotAtEvent(snapshot, out)
    expect(out.yawDeg).toBe(state.yawDeg)
    expect(out.pitchDeg).toBe(state.pitchDeg)
    const norm = Math.hypot(out.dirX, out.dirY, out.dirZ)
    expect(norm).toBeCloseTo(1, 12)
  })

  it('coalesced samples are all applied before the click resolves', () => {
    const { loop, state } = makeLoop(1)
    loop.handleEvent({
      timeStamp: 10,
      movementX: 0,
      movementY: 0,
      coalesced: [
        { timeStamp: 8, movementX: 100, movementY: 0 },
        { timeStamp: 9, movementX: 100, movementY: 0 }
      ]
    })
    expect(state.yawDeg).toBeCloseTo(14, 9) // 200 counts × 1 × 0.07 = 14°
  })
})

describe('per-sample observer (M7 trial capture)', () => {
  it('reports every applied sample in order with the post-sample orientation', () => {
    const { loop } = makeLoop(1)
    const seen: Array<[number, number, number]> = []
    loop.setSampleListener((t, yaw, pitch) => seen.push([t, yaw, pitch]))
    loop.handleEvent({
      timeStamp: 10,
      movementX: 0,
      movementY: 0,
      coalesced: [
        { timeStamp: 8, movementX: 10, movementY: -10 },
        { timeStamp: 9, movementX: 5, movementY: 0 }
      ]
    })
    expect(seen).toHaveLength(2)
    expect(seen[0]?.[0]).toBe(8)
    expect(seen[0]?.[1]).toBeCloseTo(0.7, 9) // 10 × 1 × 0.07
    expect(seen[0]?.[2]).toBeCloseTo(0.7, 9) // pitch -= dy × sens × 0.07
    expect(seen[1]?.[0]).toBe(9)
    expect(seen[1]?.[1]).toBeCloseTo(1.05, 9)
  })

  it('emits exactly one sample per uncoalesced event and stops when cleared', () => {
    const { loop } = makeLoop(0.5)
    const count = { value: 0 }
    const listener = (): void => {
      count.value++
    }
    loop.setSampleListener(listener)
    loop.handleEvent({ timeStamp: 1, movementX: 4, movementY: 0 })
    loop.handleEvent({ timeStamp: 2, movementX: 4, movementY: 0 })
    expect(count.value).toBe(2)
    loop.setSampleListener(null)
    loop.handleEvent({ timeStamp: 3, movementX: 4, movementY: 0 })
    expect(count.value).toBe(2)
  })
})
