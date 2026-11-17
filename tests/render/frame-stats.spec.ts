/**
 * Frame-statistic tests (B2.1 loop 3, B2.2): allocation-free percentiles
 * against a reference implementation, FPS, refresh estimate, the p99 rule,
 * and event-to-frame-commit recording.
 */
import { describe, expect, it } from 'vitest'
import { EventToFrameStats, FrameStats } from '../../src/render/frame-stats'

/** Reference percentile via sort (allowed to allocate — it is the reference). */
function referencePercentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b)
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))
  return sorted[rank] as number
}

function feed(stats: FrameStats, generator: (i: number) => number, n: number): number[] {
  const values: number[] = []
  for (let i = 0; i < n; i++) {
    const v = generator(i)
    values.push(v)
    stats.recordFrame(v)
  }
  return values
}

describe('FrameStats percentiles', () => {
  it('matches a reference sort-based p50/p99 across a mixture of loads', () => {
    const stats = new FrameStats()
    const values = feed(stats, (i) => (i % 17 === 0 ? 20 + (i % 5) : 4 + (i % 3)) + (i % 2) * 0.5, 256)
    expect(stats.percentileMs(0.5)).toBeCloseTo(referencePercentile(values, 0.5), 12)
    expect(stats.percentileMs(0.99)).toBeCloseTo(referencePercentile(values, 0.99), 12)
    expect(stats.percentileMs(0)).toBeCloseTo(referencePercentile(values, 0), 12)
    expect(stats.percentileMs(1)).toBeCloseTo(referencePercentile(values, 1), 12)
  })

  it('ring behaviour: only the last 256 deltas are consulted', () => {
    const stats = new FrameStats()
    for (let i = 0; i < 300; i++) stats.recordFrame(i === 0 ? 5000 : 10) // one huge old outlier
    // The 5000 ms sample has been overwritten by the ring; p99 must be 10.
    expect(stats.percentileMs(0.99)).toBe(10)
    expect(stats.size).toBe(256)
  })

  it('tracks a window that turns hostile mid-run', () => {
    const stats = new FrameStats()
    for (let i = 0; i < 200; i++) stats.recordFrame(8)
    for (let i = 0; i < 56; i++) stats.recordFrame(30) // recent spikes remain in-window
    expect(stats.percentileMs(0.99)).toBe(30)
  })

  it('meanFps and refresh estimate', () => {
    const stats = new FrameStats()
    for (let i = 0; i < 100; i++) stats.recordFrame(1000 / 144)
    expect(stats.meanFps()).toBeCloseTo(144, 6)
    expect(stats.refreshHzEstimate()).toBeCloseTo(144, 6)
  })

  it('p99 rule: 144 Hz requires p99 < 3.472 ms', () => {
    const stats = new FrameStats()
    for (let i = 0; i < 200; i++) stats.recordFrame(3.0)
    expect(stats.p99WithinHalfRefresh(144)).toBe(true)
    const bad = new FrameStats()
    for (let i = 0; i < 200; i++) bad.recordFrame(4.0)
    expect(bad.p99WithinHalfRefresh(144)).toBe(false)
  })

  it('ignores non-finite and negative deltas; throws before data exists', () => {
    const stats = new FrameStats()
    expect(() => stats.percentileMs(0.5)).toThrow(RangeError)
    stats.recordFrame(Number.NaN)
    stats.recordFrame(-1)
    expect(stats.size).toBe(0)
    stats.recordFrame(10)
    expect(stats.size).toBe(1)
    expect(stats.percentileMs(0.5)).toBe(10)
    expect(stats.meanFps()).toBeCloseTo(100, 6)
    expect(stats.refreshHzEstimate()).toBeCloseTo(100, 6)
    expect(stats.p99WithinHalfRefresh(0)).toBe(false)
  })

  it('rejects out-of-range p', () => {
    const stats = new FrameStats()
    stats.recordFrame(10)
    expect(() => stats.percentileMs(-0.1)).toThrow(RangeError)
    expect(() => stats.percentileMs(1.1)).toThrow(RangeError)
  })
})

describe('EventToFrameStats (B2.2 software-only measurement)', () => {
  it('records latency only for events that arrived since the last frame read', () => {
    const stats = new EventToFrameStats()
    stats.noteInputEvent(1000.25)
    stats.noteInputEvent(1000.75) // supersede: only the last event counts
    stats.noteFrameRead(1001.5)
    expect(stats.size).toBe(1)
    expect(stats.percentileMs(0.5)).toBeCloseTo(0.75, 12)
    stats.noteFrameRead(1002.0) // no new events: nothing recorded
    expect(stats.size).toBe(1)
  })

  it('accumulates across several event→frame cycles', () => {
    const stats = new EventToFrameStats()
    stats.noteInputEvent(0)
    stats.noteFrameRead(2.5)
    stats.noteInputEvent(10)
    stats.noteFrameRead(14)
    stats.noteInputEvent(20)
    stats.noteFrameRead(21)
    expect(stats.size).toBe(3)
    expect(stats.percentileMs(0.99)).toBeCloseTo(4, 12)
  })

  it('ignores non-finite event timestamps', () => {
    const stats = new EventToFrameStats()
    stats.noteInputEvent(Number.NaN)
    stats.noteFrameRead(5)
    expect(stats.size).toBe(0)
  })
})
