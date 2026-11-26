/**
 * Tool-calling loop tests against a mocked `AnthropicClientLike` — never a
 * real network call (no API key exists in CI). Covers: dispatching a data
 * tool and then accepting `submit_analysis`, caching identical requests
 * (E17), refusing to call out when the cost cap is already reached, and
 * never throwing out to the caller on a malformed or missing final answer.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AnalystDataSource } from '../../src/analyst/dataSource'
import { clearAnalystCache, runAnthropicAnalyst, type AnthropicClientLike, type AnthropicMessageResult } from '../../src/analyst/anthropicAnalyst'
import type { CapCheck } from '../../src/analyst/costTracker'

const ALLOWED: CapCheck = { allowed: true, state: { monthKey: '2026-11', spentUsd: 0, capUsd: 5, inputTokens: 0, outputTokens: 0, analyses: 0 }, reason: null }
const CAPPED: CapCheck = { allowed: false, state: { monthKey: '2026-11', spentUsd: 5, capUsd: 5, inputTokens: 0, outputTokens: 0, analyses: 0 }, reason: 'monthly analyst cost cap reached ($5.00 / $5.00) for 2026-11' }

function fakeDataSource(): AnalystDataSource {
  return {
    listStageRuns: () => [],
    loadStageRun: () => null,
    listSolverRuns: () => [],
    loadSolverRun: () => null,
    stage0Completion: () => null,
    weaponSpec: () => null
  }
}

function validOutputPayload(): Record<string, unknown> {
  return { headline: 'ok', findings: [], diagnosis: [], corrections: [], recommendation: null, requestedData: [] }
}

function toolUseResult(name: string, input: unknown, id = 'tool-1'): AnthropicMessageResult {
  return { content: [{ type: 'tool_use', id, name, input }], stop_reason: 'tool_use', usage: { input_tokens: 100, output_tokens: 20 } }
}

function textResult(text: string): AnthropicMessageResult {
  return { content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 50, output_tokens: 10 } }
}

afterEach(() => {
  clearAnalystCache()
  vi.restoreAllMocks()
})

describe('runAnthropicAnalyst', () => {
  it('dispatches a data tool then accepts submit_analysis', async () => {
    const create = vi
      .fn()
      .mockResolvedValueOnce(toolUseResult('get_hardware_profile', {}, 'tool-1'))
      .mockResolvedValueOnce(toolUseResult('submit_analysis', validOutputPayload(), 'tool-2'))
    const client: AnthropicClientLike = { messages: { create } }
    const outcome = await runAnthropicAnalyst(
      { client, model: 'claude-sonnet-5-5', profile: { goals: 'x', knowledgeLevel: 'beginner' }, dataSource: fakeDataSource(), initialSummary: 'summary A' },
      ALLOWED
    )
    expect(outcome.fallbackReason).toBeNull()
    expect(outcome.output?.headline).toBe('ok')
    expect(create).toHaveBeenCalledTimes(2)
    expect(outcome.usage).toEqual({ inputTokens: 200, outputTokens: 40 })
  })

  it('caches identical requests: a second identical call never hits the client again', async () => {
    const create = vi.fn().mockResolvedValue(toolUseResult('submit_analysis', validOutputPayload()))
    const client: AnthropicClientLike = { messages: { create } }
    const params = { client, model: 'claude-sonnet-5-5' as const, profile: { goals: 'x', knowledgeLevel: 'beginner' as const }, dataSource: fakeDataSource(), initialSummary: 'same summary' }
    const first = await runAnthropicAnalyst(params, ALLOWED)
    const second = await runAnthropicAnalyst(params, ALLOWED)
    expect(first.cacheHit).toBe(false)
    expect(second.cacheHit).toBe(true)
    expect(create).toHaveBeenCalledTimes(1)
  })

  it('refuses to call out when the cost cap is already reached', async () => {
    const create = vi.fn()
    const client: AnthropicClientLike = { messages: { create } }
    const outcome = await runAnthropicAnalyst(
      { client, model: 'claude-sonnet-5-5', profile: { goals: 'x', knowledgeLevel: 'beginner' }, dataSource: fakeDataSource(), initialSummary: 'capped summary' },
      CAPPED
    )
    expect(create).not.toHaveBeenCalled()
    expect(outcome.output).toBeNull()
    expect(outcome.fallbackReason).toMatch(/cap reached/)
  })

  it('falls back (never throws) when the model never calls submit_analysis', async () => {
    const create = vi.fn().mockResolvedValue(textResult('I am done.'))
    const client: AnthropicClientLike = { messages: { create } }
    const outcome = await runAnthropicAnalyst(
      { client, model: 'claude-sonnet-5-5', profile: { goals: 'x', knowledgeLevel: 'beginner' }, dataSource: fakeDataSource(), initialSummary: 'no submit' },
      ALLOWED
    )
    expect(outcome.output).toBeNull()
    expect(outcome.fallbackReason).toMatch(/submit_analysis/)
  })

  it('falls back when submit_analysis input fails schema validation', async () => {
    const create = vi.fn().mockResolvedValue(toolUseResult('submit_analysis', { headline: 'missing everything else' }))
    const client: AnthropicClientLike = { messages: { create } }
    const outcome = await runAnthropicAnalyst(
      { client, model: 'claude-sonnet-5-5', profile: { goals: 'x', knowledgeLevel: 'beginner' }, dataSource: fakeDataSource(), initialSummary: 'malformed' },
      ALLOWED
    )
    expect(outcome.output).toBeNull()
    expect(outcome.fallbackReason).toMatch(/invalid analyst output/)
  })

  it('falls back when the client rejects (network error, invalid key, rate limit, ...)', async () => {
    const create = vi.fn().mockRejectedValue(new Error('401 invalid x-api-key'))
    const client: AnthropicClientLike = { messages: { create } }
    const outcome = await runAnthropicAnalyst(
      { client, model: 'claude-sonnet-5-5', profile: { goals: 'x', knowledgeLevel: 'beginner' }, dataSource: fakeDataSource(), initialSummary: 'network fail' },
      ALLOWED
    )
    expect(outcome.output).toBeNull()
    expect(outcome.fallbackReason).toMatch(/invalid x-api-key/)
  })

  it('gives up honestly after exceeding maxToolTurns', async () => {
    const create = vi.fn().mockResolvedValue(toolUseResult('get_hardware_profile', {}))
    const client: AnthropicClientLike = { messages: { create } }
    const outcome = await runAnthropicAnalyst(
      { client, model: 'claude-sonnet-5-5', profile: { goals: 'x', knowledgeLevel: 'beginner' }, dataSource: fakeDataSource(), initialSummary: 'loops forever', maxToolTurns: 2 },
      ALLOWED
    )
    expect(outcome.output).toBeNull()
    expect(outcome.fallbackReason).toMatch(/exceeded 2 tool-calling turns/)
    expect(create).toHaveBeenCalledTimes(2)
  })
})
