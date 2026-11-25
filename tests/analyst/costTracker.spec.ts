/**
 * E17: "show an estimated and a running token/cost counter ... with a
 * user-set monthly cap that disables LLM calls when reached." Pure
 * accounting — tested as plain arithmetic, no mocks needed.
 */
import { describe, expect, it } from 'vitest'
import { checkCap, costUsd, emptyState, estimatedUsdPerAnalysis, monthKeyFor, recordUsage } from '../../src/analyst/costTracker'

describe('costUsd', () => {
  it('computes cost from published per-million-token rates', () => {
    const cost = costUsd({ model: 'claude-sonnet-5-5', inputTokens: 1_000_000, outputTokens: 1_000_000 })
    expect(cost).toBeCloseTo(3 + 15, 10)
  })

  it('rejects negative or non-integer token counts', () => {
    expect(() => costUsd({ model: 'claude-sonnet-5-5', inputTokens: -1, outputTokens: 0 })).toThrow(/inputTokens/)
    expect(() => costUsd({ model: 'claude-sonnet-5-5', inputTokens: 1.5, outputTokens: 0 })).toThrow(/inputTokens/)
  })
})

describe('checkCap / recordUsage', () => {
  const now = new Date('2026-11-18T12:00:00.000Z')

  it('allows calls under the cap and disallows at/over it', () => {
    const state = emptyState(1, now)
    expect(checkCap(state, now).allowed).toBe(true)
    const spent = recordUsage(state, { model: 'claude-sonnet-5-5', inputTokens: 1_000_000, outputTokens: 0 }, now)
    expect(spent.spentUsd).toBeCloseTo(3, 10)
    expect(checkCap(spent, now).allowed).toBe(false)
    expect(checkCap(spent, now).reason).toMatch(/cap reached/)
  })

  it('rolls over to a fresh month automatically rather than carrying a stale total', () => {
    const novState = recordUsage(emptyState(1, now), { model: 'claude-sonnet-5-5', inputTokens: 1_000_000, outputTokens: 0 }, now)
    expect(checkCap(novState, now).allowed).toBe(false)
    const december = new Date('2026-12-01T00:00:00.000Z')
    const rolled = checkCap(novState, december)
    expect(rolled.allowed).toBe(true)
    expect(rolled.state.spentUsd).toBe(0)
    expect(rolled.state.inputTokens).toBe(0)
    expect(rolled.state.analyses).toBe(0)
    expect(rolled.state.monthKey).toBe(monthKeyFor(december))
  })

  it('accumulates token and call counts alongside dollars (E17 running counter)', () => {
    let state = emptyState(10, now)
    state = recordUsage(state, { model: 'claude-sonnet-5-5', inputTokens: 1000, outputTokens: 200 }, now)
    state = recordUsage(state, { model: 'claude-sonnet-5-5', inputTokens: 500, outputTokens: 100 }, now)
    expect(state.inputTokens).toBe(1500)
    expect(state.outputTokens).toBe(300)
    expect(state.analyses).toBe(2)
  })

  it('estimates cost per analysis as the monthly average, and has no estimate before the first one', () => {
    const empty = emptyState(10, now)
    expect(estimatedUsdPerAnalysis(empty)).toBeNull()
    const one = recordUsage(empty, { model: 'claude-sonnet-5-5', inputTokens: 1_000_000, outputTokens: 0 }, now)
    const two = recordUsage(one, { model: 'claude-sonnet-5-5', inputTokens: 1_000_000, outputTokens: 0 }, now)
    expect(estimatedUsdPerAnalysis(two)).toBeCloseTo(3, 10)
  })

  it('rejects a negative cap', () => {
    expect(() => emptyState(-1, now)).toThrow(/capUsd/)
  })
})
