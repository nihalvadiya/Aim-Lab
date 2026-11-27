/**
 * Local storage (PART B 2: "local SQLite (better-sqlite3) via the main
 * process. All data stays on the machine by default.").
 *
 * The native binding is verified to load inside Electron 45's main process
 * (N-API ABI stability — probe 2026-11-17, Electron node 24.22.3, ABI 150).
 * Under some runtimes loading the binding HARD-CRASHES the process (a
 * native access violation on ABI mismatch, observed under node 20) — and
 * an access violation is not catchable by try/catch. openStore therefore
 * capability-probes the binding in a throwaway child process FIRST and only
 * requires it when the probe proves it safe. If the probe fails, the store
 * falls back to a JSON file in the same directory and the fallback is
 * REPORTED (`storageMode: 'json'` + reason), never silent:
 * - the renderer never touches storage; only the main process does (IPC);
 * - the probe result and any fallback reason are surfaced over IPC so the
 *   UI can show which storage mode is actually in effect.
 */

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { SOLVER_POOLS as SOLVER_POOLS_SHARED } from '../shared/runRecords'
import type {
  SolverPool,
  SolverRunIndexEntry,
  SolverRunRecord,
  StageRunIndexEntry,
  StageRunRecord
} from '../shared/runRecords'

/** Storage contract: Stage 0 material plus resumable runs (M7+). */
export interface AimStore {
  readonly storageMode: 'sqlite' | 'json'
  saveStage0(payload: unknown): void
  loadStage0(): unknown | null
  saveStageRun(record: StageRunRecord): void
  listStageRuns(): StageRunIndexEntry[]
  loadStageRun(id: string): StageRunRecord | null
  saveSolverRun(record: SolverRunRecord): void
  listSolverRuns(): SolverRunIndexEntry[]
  loadSolverRun(id: string): SolverRunRecord | null
  /** Settings "data delete" (B10.4 #9): wipes Stage 0 + every stage/solver run. Irreversible. */
  deleteAllData(): void
  close(): void
}

// Record shapes live in src/shared so the renderer can import them without
// pulling this Node-dependent module into its bundle. Re-exported here for
// callers that already reach the store.
export type {
  SolverPool,
  SolverRunIndexEntry,
  SolverRunRecord,
  StageRunIndexEntry,
  StageRunRecord
} from '../shared/runRecords'

const SOLVER_POOLS: readonly SolverPool[] = SOLVER_POOLS_SHARED

function assertNonEmptyString(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new RangeError(`${name} must be a non-empty string`)
  }
  return value
}

function assertCount(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative integer`)
  }
  return value
}

function assertStageRunRecord(record: StageRunRecord): void {
  assertNonEmptyString(record.id, 'stageRun.id')
  assertNonEmptyString(record.stageId, 'stageRun.stageId')
  assertNonEmptyString(record.createdAt, 'stageRun.createdAt')
  assertNonEmptyString(record.updatedAt, 'stageRun.updatedAt')
  assertCount(record.completedTrials, 'stageRun.completedTrials')
  assertCount(record.totalTrials, 'stageRun.totalTrials')
  if (record.completedTrials > record.totalTrials) {
    throw new RangeError('stageRun.completedTrials cannot exceed stageRun.totalTrials')
  }
  if (typeof record.complete !== 'boolean') throw new RangeError('stageRun.complete must be a boolean')
  if (record.snapshot === undefined) throw new RangeError('stageRun.snapshot is required')
}

function assertSolverRunRecord(record: SolverRunRecord): void {
  assertNonEmptyString(record.id, 'solverRun.id')
  assertNonEmptyString(record.stageId, 'solverRun.stageId')
  if (!SOLVER_POOLS.includes(record.pool)) throw new RangeError('solverRun.pool must be base, ads or scoped')
  assertNonEmptyString(record.createdAt, 'solverRun.createdAt')
  assertNonEmptyString(record.updatedAt, 'solverRun.updatedAt')
  if (typeof record.accepted !== 'boolean') throw new RangeError('solverRun.accepted must be a boolean')
  if (record.payload === undefined) throw new RangeError('solverRun.payload is required')
}

export interface StoreHandle {
  store: AimStore
  /** When the fallback fired, why (shown in the UI data section, E17 spirit). */
  fallbackReason: string | null
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS app_state (
  key TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS stage_runs (
  id TEXT PRIMARY KEY,
  stageId TEXT NOT NULL,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL,
  completedTrials INTEGER NOT NULL,
  totalTrials INTEGER NOT NULL,
  complete INTEGER NOT NULL,
  snapshot TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS solver_runs (
  id TEXT PRIMARY KEY,
  stageId TEXT NOT NULL,
  pool TEXT NOT NULL,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL,
  accepted INTEGER NOT NULL,
  payload TEXT NOT NULL
)
`

/**
 * Newest-first ordering, with creation time and id as stable tie-breakers so
 * two runs saved in the same millisecond still list deterministically.
 */
function byRecency(a: { updatedAt: string; createdAt: string; id: string }, b: typeof a): number {
  return (
    b.updatedAt.localeCompare(a.updatedAt) ||
    b.createdAt.localeCompare(a.createdAt) ||
    a.id.localeCompare(b.id)
  )
}

interface StageRunRow {
  id: string
  stageId: string
  createdAt: string
  updatedAt: string
  completedTrials: number
  totalTrials: number
  complete: number
  snapshot: string
}

interface SolverRunRow {
  id: string
  stageId: string
  pool: string
  createdAt: string
  updatedAt: string
  accepted: number
  payload: string
}

function stageRowToRecord(row: StageRunRow): StageRunRecord {
  return {
    id: row.id,
    stageId: row.stageId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    completedTrials: row.completedTrials,
    totalTrials: row.totalTrials,
    complete: row.complete !== 0,
    snapshot: JSON.parse(row.snapshot) as unknown
  }
}

function stageRowToEntry(row: Omit<StageRunRow, 'snapshot'>): StageRunIndexEntry {
  return {
    id: row.id,
    stageId: row.stageId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    completedTrials: row.completedTrials,
    totalTrials: row.totalTrials,
    complete: row.complete !== 0
  }
}

function solverRowToRecord(row: SolverRunRow): SolverRunRecord {
  const pool = row.pool
  if (!SOLVER_POOLS.includes(pool as SolverPool)) {
    throw new RangeError(`stored solver run ${row.id} has an unknown pool`)
  }
  return {
    id: row.id,
    stageId: row.stageId,
    pool: pool as SolverPool,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    accepted: row.accepted !== 0,
    payload: JSON.parse(row.payload) as unknown
  }
}

class SqliteStore implements AimStore {
  readonly storageMode = 'sqlite' as const
  private readonly db: unknown

  constructor(databasePath: string, Database: unknown) {
    const Ctor = Database as new (path: string) => {
      exec(sql: string): void
      prepare(sql: string): { run(...args: unknown[]): unknown; get(...args: unknown[]): unknown }
      close(): void
    }
    this.db = new Ctor(databasePath)
    ;(this.db as { exec(sql: string): void }).exec(SCHEMA_SQL)
  }

  saveStage0(payload: unknown): void {
    const db = this.db as { prepare(sql: string): { run(...args: unknown[]): unknown } }
    db.prepare(
      'INSERT INTO app_state (key, payload, updatedAt) VALUES (?, ?, ?) ' +
        'ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, updatedAt = excluded.updatedAt'
    ).run('stage0', JSON.stringify(payload), new Date().toISOString())
  }

  loadStage0(): unknown | null {
    const db = this.db as { prepare(sql: string): { get(...args: unknown[]): unknown } }
    const row = db.prepare('SELECT payload FROM app_state WHERE key = ?').get('stage0') as
      | { payload: string }
      | undefined
    return row === undefined ? null : JSON.parse(row.payload)
  }

  saveStageRun(record: StageRunRecord): void {
    assertStageRunRecord(record)
    const db = this.db as { prepare(sql: string): { run(...args: unknown[]): unknown } }
    // createdAt is deliberately NOT updated: a run's creation time is a fact
    // about the run, not about the latest save.
    db.prepare(
      'INSERT INTO stage_runs ' +
        '(id, stageId, createdAt, updatedAt, completedTrials, totalTrials, complete, snapshot) ' +
        'VALUES (?, ?, ?, ?, ?, ?, ?, ?) ' +
        'ON CONFLICT(id) DO UPDATE SET stageId = excluded.stageId, updatedAt = excluded.updatedAt, ' +
        'completedTrials = excluded.completedTrials, totalTrials = excluded.totalTrials, ' +
        'complete = excluded.complete, snapshot = excluded.snapshot'
    ).run(
      record.id,
      record.stageId,
      record.createdAt,
      record.updatedAt,
      record.completedTrials,
      record.totalTrials,
      record.complete ? 1 : 0,
      JSON.stringify(record.snapshot)
    )
  }

  listStageRuns(): StageRunIndexEntry[] {
    const db = this.db as { prepare(sql: string): { all(...args: unknown[]): unknown[] } }
    const rows = db
      .prepare(
        'SELECT id, stageId, createdAt, updatedAt, completedTrials, totalTrials, complete ' +
          'FROM stage_runs ORDER BY updatedAt DESC, createdAt DESC, id ASC'
      )
      .all() as Array<Omit<StageRunRow, 'snapshot'>>
    return rows.map(stageRowToEntry)
  }

  loadStageRun(id: string): StageRunRecord | null {
    const db = this.db as { prepare(sql: string): { get(...args: unknown[]): unknown } }
    const row = db.prepare('SELECT * FROM stage_runs WHERE id = ?').get(id) as StageRunRow | undefined
    return row === undefined ? null : stageRowToRecord(row)
  }

  saveSolverRun(record: SolverRunRecord): void {
    assertSolverRunRecord(record)
    const db = this.db as { prepare(sql: string): { run(...args: unknown[]): unknown } }
    db.prepare(
      'INSERT INTO solver_runs (id, stageId, pool, createdAt, updatedAt, accepted, payload) ' +
        'VALUES (?, ?, ?, ?, ?, ?, ?) ' +
        'ON CONFLICT(id) DO UPDATE SET stageId = excluded.stageId, pool = excluded.pool, ' +
        'updatedAt = excluded.updatedAt, accepted = excluded.accepted, payload = excluded.payload'
    ).run(
      record.id,
      record.stageId,
      record.pool,
      record.createdAt,
      record.updatedAt,
      record.accepted ? 1 : 0,
      JSON.stringify(record.payload)
    )
  }

  listSolverRuns(): SolverRunIndexEntry[] {
    const db = this.db as { prepare(sql: string): { all(...args: unknown[]): unknown[] } }
    const rows = db
      .prepare(
        'SELECT id, stageId, pool, createdAt, updatedAt, accepted FROM solver_runs ' +
          'ORDER BY updatedAt DESC, createdAt DESC, id ASC'
      )
      .all() as Array<Omit<SolverRunRow, 'payload'>>
    return rows.map((row) => {
      if (!SOLVER_POOLS.includes(row.pool as SolverPool)) {
        throw new RangeError(`stored solver run ${row.id} has an unknown pool`)
      }
      return {
        id: row.id,
        stageId: row.stageId,
        pool: row.pool as SolverPool,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        accepted: row.accepted !== 0
      }
    })
  }

  loadSolverRun(id: string): SolverRunRecord | null {
    const db = this.db as { prepare(sql: string): { get(...args: unknown[]): unknown } }
    const row = db.prepare('SELECT * FROM solver_runs WHERE id = ?').get(id) as SolverRunRow | undefined
    return row === undefined ? null : solverRowToRecord(row)
  }

  deleteAllData(): void {
    ;(this.db as { exec(sql: string): void }).exec('DELETE FROM app_state; DELETE FROM stage_runs; DELETE FROM solver_runs;')
  }

  close(): void {
    ;(this.db as { close(): void }).close()
  }
}

/**
 * On-disk JSON shape. Older installs wrote only `{ stage0, updatedAt }`; the
 * run maps are optional and unknown keys are preserved on write, so a file
 * produced by an earlier milestone keeps working and a newer file is not
 * silently downgraded by a single save.
 */
interface JsonState {
  stage0?: unknown
  stageRuns?: Record<string, StageRunRecord>
  solverRuns?: Record<string, SolverRunRecord>
  updatedAt?: string
  [key: string]: unknown
}

class JsonStore implements AimStore {
  readonly storageMode = 'json' as const

  constructor(private readonly filePath: string) {}

  private readState(): JsonState {
    if (!fs.existsSync(this.filePath)) return {}
    const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as unknown
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new RangeError('stored JSON state is not an object')
    }
    return parsed as JsonState
  }

  private writeState(state: JsonState): void {
    const tmp = `${this.filePath}.tmp`
    fs.writeFileSync(tmp, JSON.stringify({ ...state, updatedAt: new Date().toISOString() }, null, 2), 'utf-8')
    fs.renameSync(tmp, this.filePath)
  }

  saveStage0(payload: unknown): void {
    this.writeState({ ...this.readState(), stage0: payload })
  }

  loadStage0(): unknown | null {
    const parsed = this.readState()
    return parsed.stage0 === undefined ? null : parsed.stage0
  }

  saveStageRun(record: StageRunRecord): void {
    assertStageRunRecord(record)
    const state = this.readState()
    const existing = state.stageRuns?.[record.id]
    const runs: Record<string, StageRunRecord> = { ...(state.stageRuns ?? {}) }
    runs[record.id] = existing === undefined ? record : { ...record, createdAt: existing.createdAt }
    this.writeState({ ...state, stageRuns: runs })
  }

  listStageRuns(): StageRunIndexEntry[] {
    const runs = Object.values(this.readState().stageRuns ?? {})
    return runs
      .map((record) => {
        assertStageRunRecord(record)
        const { snapshot: _snapshot, ...entry } = record
        return entry
      })
      .sort(byRecency)
  }

  loadStageRun(id: string): StageRunRecord | null {
    const record = this.readState().stageRuns?.[id]
    if (record === undefined) return null
    assertStageRunRecord(record)
    return record
  }

  saveSolverRun(record: SolverRunRecord): void {
    assertSolverRunRecord(record)
    const state = this.readState()
    const existing = state.solverRuns?.[record.id]
    const runs: Record<string, SolverRunRecord> = { ...(state.solverRuns ?? {}) }
    runs[record.id] = existing === undefined ? record : { ...record, createdAt: existing.createdAt }
    this.writeState({ ...state, solverRuns: runs })
  }

  listSolverRuns(): SolverRunIndexEntry[] {
    const runs = Object.values(this.readState().solverRuns ?? {})
    return runs
      .map((record) => {
        assertSolverRunRecord(record)
        const { payload: _payload, ...entry } = record
        return entry
      })
      .sort(byRecency)
  }

  loadSolverRun(id: string): SolverRunRecord | null {
    const record = this.readState().solverRuns?.[id]
    if (record === undefined) return null
    assertSolverRunRecord(record)
    return record
  }

  deleteAllData(): void {
    this.writeState({})
  }

  close(): void {
    // Nothing to close for a file store.
  }
}

/**
 * Capability probe: can the current runtime load better-sqlite3 WITHOUT
 * hard-crashing? Runs the require in a throwaway child process — an access
 * violation kills only the child, which `spawnSync` reports as a non-zero
 * exit. ELECTRON_RUN_AS_NODE lets the probe run inside an Electron binary
 * as plain Node (so the Electron main process probes itself safely too).
 */
function probeSqliteBinding(): { loadable: boolean; reason: string | null } {
  const result = spawnSync(
    process.execPath,
    ['-e', "const Database = require('better-sqlite3'); new Database(':memory:').exec('CREATE TABLE t(a INTEGER)')"],
    { stdio: 'ignore', timeout: 15000, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }
  )
  if (result.status === 0) return { loadable: true, reason: null }
  const why =
    result.error !== undefined && result.error !== null
      ? result.error.message
      : `probe exited with code ${result.status} (native binding unusable in this runtime)`
  return { loadable: false, reason: why }
}

/**
 * Open the store. `directory` is created if missing; `sqliteFilename`
 * defaults to 'aimlab.sqlite'. Probes better-sqlite3 safely (child
 * process), uses it when the probe passes, and otherwise falls back to
 * JSON with a reported reason.
 */
export function openStore(directory: string, sqliteFilename = 'aimlab.sqlite'): StoreHandle {
  fs.mkdirSync(directory, { recursive: true })
  const jsonFallback = (reason: string): StoreHandle => ({
    store: new JsonStore(path.join(directory, 'aimlab-state.json')),
    fallbackReason: `SQLite unavailable (${reason.slice(0, 160)}); using JSON fallback`
  })

  const probe = probeSqliteBinding()
  if (!probe.loadable) {
    return jsonFallback(probe.reason ?? 'unknown probe failure')
  }
  try {
    // createRequire keeps the CJS interop of the native module explicit in
    // the ESM main bundle. The probe above proved this require safe; the
    // try still covers catchable failures (e.g. the file cannot be opened).
    const req = createRequire(import.meta.url)
    const Database = req('better-sqlite3')
    const store = new SqliteStore(path.join(directory, sqliteFilename), Database)
    return { store, fallbackReason: null }
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    return jsonFallback(reason)
  }
}
