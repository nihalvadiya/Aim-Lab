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

/** Storage contract for everything persisted before the schema grows (M6+). */
export interface AimStore {
  readonly storageMode: 'sqlite' | 'json'
  saveStage0(payload: unknown): void
  loadStage0(): unknown | null
  close(): void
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
)
`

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

  close(): void {
    ;(this.db as { close(): void }).close()
  }
}

class JsonStore implements AimStore {
  readonly storageMode = 'json' as const

  constructor(private readonly filePath: string) {}

  saveStage0(payload: unknown): void {
    const tmp = `${this.filePath}.tmp`
    fs.writeFileSync(tmp, JSON.stringify({ stage0: payload, updatedAt: new Date().toISOString() }, null, 2), 'utf-8')
    fs.renameSync(tmp, this.filePath)
  }

  loadStage0(): unknown | null {
    if (!fs.existsSync(this.filePath)) return null
    const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as { stage0?: unknown }
    return parsed.stage0 === undefined ? null : parsed.stage0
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
