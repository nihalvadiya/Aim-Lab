/**
 * The seam between the 10 deterministic tools (B9.2) and real persisted data.
 *
 * `tools.ts` never touches the store, SQLite, or the file system directly —
 * it only calls methods on an `AnalystDataSource`. That keeps every tool a
 * pure function testable with a fixture object, while `src/main/analystDataSource.ts`
 * supplies the one real implementation, built from the existing
 * `StoreHandle` (`src/main/store.ts`) and `core/weapons.ts`. Nothing here
 * invents a new persistence format: it reads the same `StageRunRecord` /
 * `SolverRunRecord` rows the app already writes (M7-M9).
 */
import type { Stage0Completion } from '../../core/stage0'
import type { WeaponSpec } from '../../core/weapons'
import type {
  SolverRunIndexEntry,
  SolverRunRecord,
  StageRunIndexEntry,
  StageRunRecord
} from '../shared/runRecords'

export interface AnalystDataSource {
  /** Most-recent-first index of every stored stage run (M7 `runs:list`). */
  listStageRuns(): readonly StageRunIndexEntry[]
  /** The full record (including its opaque snapshot) for one stage run id. */
  loadStageRun(id: string): StageRunRecord | null
  /** Most-recent-first index of every stored solver/recommendation run. */
  listSolverRuns(): readonly SolverRunIndexEntry[]
  loadSolverRun(id: string): SolverRunRecord | null
  /** Stage 0's locked hardware profile + effective CPI, or null if Stage 0 was never completed. */
  stage0Completion(): Stage0Completion | null
  /** `core/weapons.ts` `weaponByName`, routed through the data source so tests can fixture it. */
  weaponSpec(name: string): WeaponSpec | null
}
