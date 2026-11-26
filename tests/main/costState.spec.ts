/**
 * `CostTrackerState` persistence across app restarts (E17's running counter).
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_CAP_USD, loadCostState, saveCostState } from '../../src/main/costState'

let dir: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aimlab-coststate-'))
})
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

const NOW = new Date('2026-11-18T12:00:00.000Z')

describe('loadCostState / saveCostState', () => {
  it('starts fresh with the default cap when no file exists yet', () => {
    const state = loadCostState(dir, NOW)
    expect(state).toEqual({ monthKey: '2026-11', spentUsd: 0, capUsd: DEFAULT_CAP_USD, inputTokens: 0, outputTokens: 0, analyses: 0 })
  })

  it('round-trips a saved state', () => {
    saveCostState(dir, { monthKey: '2026-11', spentUsd: 1.23, capUsd: 10, inputTokens: 1000, outputTokens: 200, analyses: 2 })
    expect(loadCostState(dir, NOW)).toEqual({ monthKey: '2026-11', spentUsd: 1.23, capUsd: 10, inputTokens: 1000, outputTokens: 200, analyses: 2 })
  })

  it('keeps the dollar total of an older file that predates the token counters', () => {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'analyst-cost.json'), JSON.stringify({ monthKey: '2026-11', spentUsd: 2.5, capUsd: 5 }))
    expect(loadCostState(dir, NOW)).toEqual({ monthKey: '2026-11', spentUsd: 2.5, capUsd: 5, inputTokens: 0, outputTokens: 0, analyses: 0 })
  })

  it('starts fresh rather than throwing on a corrupted file', () => {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'analyst-cost.json'), '{not valid json')
    expect(loadCostState(dir, NOW)).toEqual({ monthKey: '2026-11', spentUsd: 0, capUsd: DEFAULT_CAP_USD, inputTokens: 0, outputTokens: 0, analyses: 0 })
  })
})
