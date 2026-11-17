/**
 * Store tests (PART B 2 storage; B3.1 Stage 0 persistence).
 *
 * openStore capability-probes better-sqlite3 in a child process before
 * requiring it (an ABI-mismatch access violation kills the whole process
 * and is not catchable — observed under node 20; verified working inside
 * Electron 45 — probe 2026-11-17). The SQLite persistence tests are
 * SKIPPED with the explicit reason when the probe fails; they run for real
 * in CI (node 22). The JSON fallback path is native-dep-free and always
 * tested — it is the path the app itself takes if SQLite cannot load.
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openStore } from '../../src/main/store'
import { buildStage0Completion, initialWindowsChecklist, confirmAutoItem } from '../../core/stage0'

let sqliteLoadable = false
beforeAll(() => {
  try {
    execFileSync(
      process.execPath,
      ['-e', "const Database = require('better-sqlite3'); new Database(':memory:').exec('CREATE TABLE t(a)')"],
      { cwd: process.cwd(), stdio: 'pipe' }
    )
    sqliteLoadable = true
  } catch {
    sqliteLoadable = false
  }
})

const tmpDirs: string[] = []
afterAll(() => {
  for (const dir of tmpDirs) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aimlab-store-'))
  tmpDirs.push(dir)
  return dir
}

function sampleCompletion(): Record<string, unknown> {
  const checklist = confirmAutoItem(initialWindowsChecklist(), 'raw-input-confirmed', 'probe evidence')
  return buildStage0Completion(
    {
      mouse: { model: 'Razer DeathAdder Essential', nominalDpi: 800, pollingHz: 1000, ipsMax: 220, accelerationG: 30, sensorModel: 'unconfirmed', weightG: 96 },
      dpi: 800,
      mousePadSizeCm: 45,
      mousePadSurface: 'cloth',
      gripStyle: 'palm',
      monitorResolutionWidthPx: 1920,
      monitorResolutionHeightPx: 1080,
      monitorRefreshHz: 144,
      monitorDiagonalInches: 24,
      aspectRatio: '16:9',
      displayMode: 'letterboxed',
      currentValorantSens: 0.35,
      currentAdsMult: 1,
      currentScopedMult: 1
    },
    checklist,
    null,
    true
  ) as unknown as Record<string, unknown>
}

describe('openStore: storage-mode selection', () => {
  it('reports a mode consistent with the capability probe, and a reason iff JSON', () => {
    const dir = makeTempDir()
    const { store, fallbackReason } = openStore(dir)
    if (sqliteLoadable) {
      expect(store.storageMode).toBe('sqlite')
      expect(fallbackReason).toBeNull()
    } else {
      expect(store.storageMode).toBe('json')
      expect(fallbackReason).not.toBeNull()
      expect(fallbackReason).toContain('SQLite unavailable')
    }
    store.close()
  })
})

describe('openStore: SQLite primary path', () => {
  it.skipIf(!sqliteLoadable)('persists and reloads Stage 0 state from SQLite', () => {
    const dir = makeTempDir()
    const { store, fallbackReason } = openStore(dir)
    // The probe passed, so SQLite must be the chosen mode here.
    expect(fallbackReason).toBeNull()
    expect(store.storageMode).toBe('sqlite')

    const completion = sampleCompletion()
    store.saveStage0(completion)
    const loaded = store.loadStage0() as Record<string, unknown>
    expect(loaded).toEqual(completion)
    expect((loaded.profile as Record<string, unknown>).dpi).toBe(800)
    store.close()
  })

  it.skipIf(!sqliteLoadable)('returns null before anything is saved; overwrite on re-save', () => {
    const dir = makeTempDir()
    const { store } = openStore(dir)
    expect(store.loadStage0()).toBeNull()
    store.saveStage0({ v: 1 })
    store.saveStage0({ v: 2 })
    expect(store.loadStage0()).toEqual({ v: 2 })
    store.close()
  })
})

describe('openStore: JSON fallback path', () => {
  it('is used when sqliteFilename cannot be created, with a reported reason', () => {
    const dir = makeTempDir()
    // A filename that is invalid on Windows and unwritable elsewhere.
    const { store, fallbackReason } = openStore(dir, 'bad/name.sqlite')
    expect(store.storageMode).toBe('json')
    expect(fallbackReason).not.toBeNull()
    expect(fallbackReason).toContain('SQLite unavailable')
    store.close()
  })

  it('persists and reloads Stage 0 state from JSON', () => {
    const dir = makeTempDir()
    const { store } = openStore(dir, 'forbidden?name')
    const completion = sampleCompletion()
    store.saveStage0(completion)
    expect(store.loadStage0()).toEqual(completion)
    // The file is readable JSON on disk (all data stays on the machine).
    const raw = JSON.parse(fs.readFileSync(path.join(dir, 'aimlab-state.json'), 'utf-8')) as Record<string, unknown>
    expect(raw.stage0).toEqual(completion)
    expect(typeof raw.updatedAt).toBe('string')
    store.close()
  })

  it('returns null before anything is saved; overwrite on re-save', () => {
    const dir = makeTempDir()
    const { store } = openStore(dir, 'forbidden?name')
    expect(store.loadStage0()).toBeNull()
    store.saveStage0({ v: 1 })
    store.saveStage0({ v: 2 })
    expect(store.loadStage0()).toEqual({ v: 2 })
    store.close()
  })
})
