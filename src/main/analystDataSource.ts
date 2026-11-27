/**
 * The one real `AnalystDataSource` (`src/analyst/dataSource.ts`), built from
 * the existing main-process `StoreHandle` (`store.ts`) and `core/weapons.ts`.
 * No new persistence format — reads exactly the rows `runs:save`/`solver:save`
 * already write (M7-M9). `loadStage0`'s payload is opaque `unknown` by the
 * store's own design, so it is defensively re-validated here with the
 * existing `validateHardwareProfile` rather than trusted blindly.
 */
import { validateHardwareProfile, type Stage0Completion } from '../../core/stage0'
import { weaponByName, type WeaponSpec } from '../../core/weapons'
import type { AnalystDataSource } from '../analyst/dataSource'
import type { StoreHandle } from './store'

function parseStage0Completion(payload: unknown): Stage0Completion | null {
  if (typeof payload !== 'object' || payload === null) return null
  const v = payload as Partial<Stage0Completion>
  if (v.profile === undefined || typeof v.effectiveCpi !== 'number') return null
  try {
    validateHardwareProfile(v.profile)
  } catch {
    return null
  }
  return v as Stage0Completion
}

export function createAnalystDataSource(handle: StoreHandle): AnalystDataSource {
  return {
    listStageRuns: () => handle.store.listStageRuns(),
    loadStageRun: (id) => handle.store.loadStageRun(id),
    listSolverRuns: () => handle.store.listSolverRuns(),
    loadSolverRun: (id) => handle.store.loadSolverRun(id),
    stage0Completion: () => parseStage0Completion(handle.store.loadStage0()),
    weaponSpec: (name): WeaponSpec | null => weaponByName(name)
  }
}
