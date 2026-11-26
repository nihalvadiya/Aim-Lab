/**
 * Persists `CostTrackerState` (PART D E17's running cost counter + monthly
 * cap) across app restarts. Plain JSON — unlike the API key this is not a
 * secret, so it does not go through `keychain.ts`'s `safeStorage` wrapper.
 */
import fs from 'node:fs'
import path from 'node:path'
import { emptyState, type CostTrackerState } from '../analyst/costTracker'

const FILENAME = 'analyst-cost.json'
export const DEFAULT_CAP_USD = 5

export function loadCostState(userDataDir: string, now: Date): CostTrackerState {
  try {
    const raw = fs.readFileSync(path.join(userDataDir, FILENAME), 'utf8')
    const parsed = JSON.parse(raw) as Partial<CostTrackerState>
    if (typeof parsed.monthKey === 'string' && typeof parsed.spentUsd === 'number' && typeof parsed.capUsd === 'number') {
      // Token/call totals were added after the first release: an older file
      // without them keeps its dollar total and counts the rest from zero.
      const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0)
      return {
        monthKey: parsed.monthKey,
        spentUsd: parsed.spentUsd,
        capUsd: parsed.capUsd,
        inputTokens: count(parsed.inputTokens),
        outputTokens: count(parsed.outputTokens),
        analyses: count(parsed.analyses)
      }
    }
  } catch {
    // No file yet, or malformed: start fresh rather than throwing at startup.
  }
  return emptyState(DEFAULT_CAP_USD, now)
}

export function saveCostState(userDataDir: string, state: CostTrackerState): void {
  fs.mkdirSync(userDataDir, { recursive: true })
  fs.writeFileSync(path.join(userDataDir, FILENAME), JSON.stringify(state), 'utf8')
}
