/**
 * Persistence record shapes shared by the main-process store, the preload
 * bridge and the renderer (resume list + solver panel).
 *
 * Pure types plus one constant — no Node, no DOM, no I/O — so the renderer can
 * import them without pulling a main-process module into its bundle. The
 * store owns validation; these interfaces only describe the wire shape.
 */

/** The three sensitivity pools the solver can propose a change for (B8.2/B8.4). */
export type SolverPool = 'base' | 'ads' | 'scoped'

export const SOLVER_POOLS: readonly SolverPool[] = ['base', 'ads', 'scoped']

/** Resume-list row for a stage run (no snapshot, so lists stay cheap). */
export interface StageRunIndexEntry {
  readonly id: string
  readonly stageId: string
  readonly createdAt: string
  readonly updatedAt: string
  readonly completedTrials: number
  readonly totalTrials: number
  readonly complete: boolean
}

export interface StageRunRecord extends StageRunIndexEntry {
  /**
   * The `StageRunner` snapshot (B2 persistence). Opaque to the store on
   * purpose: the runner owns its snapshot schema and versioning.
   */
  readonly snapshot: unknown
}

/** Resume-list row for a solver decision. */
export interface SolverRunIndexEntry {
  readonly id: string
  readonly stageId: string
  readonly pool: SolverPool
  readonly createdAt: string
  readonly updatedAt: string
  readonly accepted: boolean
}

export interface SolverRunRecord extends SolverRunIndexEntry {
  /** The solver result payload the UI renders (opaque to the store). */
  readonly payload: unknown
}
