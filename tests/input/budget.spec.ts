/**
 * PART B 2.2 latency budget: "input event → state update < 0.5 ms".
 *
 * Measured synthetically over a large batch (per-event timer calls would
 * dwarf the path being measured). 0.2 ms/event is asserted — a 2.5x margin
 * under the budget for host noise, hundreds of times above the actual cost.
 */
import { describe, expect, it } from 'vitest'
import { InputLoop } from '../../src/input/input-loop'
import { OrientationState } from '../../src/input/orientation'
import { OrientationRingBuffer } from '../../src/input/ring-buffer'

describe('input→state latency budget (B2.2: < 0.5 ms per event)', () => {
  it('processes 100k events well under the 0.5 ms/event budget', () => {
    const state = new OrientationState()
    const buffer = new OrientationRingBuffer()
    const loop = new InputLoop(state, buffer, 0.35)
    const N = 100_000
    // Warm up JIT paths so the measurement reflects steady state.
    for (let i = 0; i < 10_000; i++) loop.handleEvent({ timeStamp: i, movementX: 1, movementY: 1 })
    const start = performance.now()
    for (let i = 0; i < N; i++) loop.handleEvent({ timeStamp: 10_000 + i, movementX: 2, movementY: -1 })
    const elapsedMs = performance.now() - start
    const perEventMs = elapsedMs / N
    expect(perEventMs, `measured ${perEventMs.toFixed(6)} ms/event over ${N} events`).toBeLessThan(0.2)
  })
})
