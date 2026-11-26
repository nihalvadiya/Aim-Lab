/**
 * The orchestrator (E17 "never fail a session"): no key → offline
 * immediately; live failure of any kind → offline with a visible reason;
 * live success → its output, with usage recorded into the returned cost
 * state.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AnalystDataSource } from '../../src/analyst/dataSource'
import { clearAnalystCache, type AnthropicClientLike } from '../../src/analyst/anthropicAnalyst'
import { emptyState } from '../../src/analyst/costTracker'
import type { OfflineAnalystInput } from '../../src/analyst/offlineAnalyst'
import { analyze } from '../../src/analyst/runAnalyst'

function fakeDataSource(): AnalystDataSource {
  return { listStageRuns: () => [], loadStageRun: () => null, listSolverRuns: () => [], loadSolverRun: () => null, stage0Completion: () => null, weaponSpec: () => null }
}

const OFFLINE_INPUT: OfflineAnalystInput = { stageId: 'stage1', conditionSummary: null, recommendationResult: null, weaponsReferenced: [] }
const NOW = new Date('2026-11-18T12:00:00.000Z')

afterEach(() => clearAnalystCache())

describe('analyze', () => {
  it('uses the offline analyst immediately when no client (no API key) is given', async () => {
    const result = await analyze({
      dataSource: fakeDataSource(),
      profile: { goals: 'x', knowledgeLevel: 'beginner' },
      initialSummary: 'n/a',
      model: 'claude-sonnet-5-5',
      costState: emptyState(5, NOW),
      now: NOW,
      offlineInput: OFFLINE_INPUT,
      client: null
    })
    expect(result.source).toBe('offline')
    expect(result.fallbackReason).toMatch(/no Anthropic API key/)
  })

  it('returns the live output and records its token cost when the live call succeeds', async () => {
    const create = vi.fn().mockResolvedValue({
      content: [{ type: 'tool_use', id: 't1', name: 'submit_analysis', input: { headline: 'live', findings: [], diagnosis: [], corrections: [], recommendation: null, requestedData: [] } }],
      stop_reason: 'tool_use',
      usage: { input_tokens: 1000, output_tokens: 500 }
    })
    const client: AnthropicClientLike = { messages: { create } }
    const result = await analyze({
      dataSource: fakeDataSource(),
      profile: { goals: 'x', knowledgeLevel: 'beginner' },
      initialSummary: 'live summary',
      model: 'claude-sonnet-5-5',
      costState: emptyState(5, NOW),
      now: NOW,
      offlineInput: OFFLINE_INPUT,
      client
    })
    expect(result.source).toBe('live')
    expect(result.output.headline).toBe('live')
    expect(result.costState.spentUsd).toBeGreaterThan(0)
  })

  it('falls back to offline (with the reason) when the live call fails, never throwing', async () => {
    const create = vi.fn().mockRejectedValue(new Error('out of credit'))
    const client: AnthropicClientLike = { messages: { create } }
    const result = await analyze({
      dataSource: fakeDataSource(),
      profile: { goals: 'x', knowledgeLevel: 'beginner' },
      initialSummary: 'fails',
      model: 'claude-sonnet-5-5',
      costState: emptyState(5, NOW),
      now: NOW,
      offlineInput: OFFLINE_INPUT,
      client
    })
    expect(result.source).toBe('offline')
    expect(result.fallbackReason).toMatch(/out of credit/)
  })

  it('falls back to offline without calling the client when the cap is already spent', async () => {
    const create = vi.fn()
    const client: AnthropicClientLike = { messages: { create } }
    const spentState = { monthKey: '2026-11', spentUsd: 5, capUsd: 5, inputTokens: 0, outputTokens: 0, analyses: 0 }
    const result = await analyze({
      dataSource: fakeDataSource(),
      profile: { goals: 'x', knowledgeLevel: 'beginner' },
      initialSummary: 'capped',
      model: 'claude-sonnet-5-5',
      costState: spentState,
      now: NOW,
      offlineInput: OFFLINE_INPUT,
      client
    })
    expect(create).not.toHaveBeenCalled()
    expect(result.source).toBe('offline')
    expect(result.fallbackReason).toMatch(/cap reached/)
  })
})
