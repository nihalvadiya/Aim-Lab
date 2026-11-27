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
import { openStore, type AimStore } from '../../src/main/store'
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

function stageRun(overrides: Partial<Parameters<AimStore['saveStageRun']>[0]> = {}): Parameters<AimStore['saveStageRun']>[0] {
  return {
    id: 'run-1',
    stageId: 'stage1',
    createdAt: '2026-11-18T10:00:00.000Z',
    updatedAt: '2026-11-18T10:05:00.000Z',
    completedTrials: 60,
    totalTrials: 240,
    complete: false,
    snapshot: { version: 1, stageId: 'stage1', records: [] },
    ...overrides
  }
}

function solverRun(overrides: Partial<Parameters<AimStore['saveSolverRun']>[0]> = {}): Parameters<AimStore['saveSolverRun']>[0] {
  return {
    id: 'solve-1',
    stageId: 'stage1',
    pool: 'base',
    createdAt: '2026-11-18T10:00:00.000Z',
    updatedAt: '2026-11-18T10:05:00.000Z',
    accepted: false,
    payload: { status: 'ok', gain: 0.05 },
    ...overrides
  }
}

/** Storage-mode-agnostic run persistence assertions. */
function exerciseRunPersistence(open: () => ReturnType<typeof openStore>): void {
  const { store } = open()
  expect(store.listStageRuns()).toEqual([])
  expect(store.loadStageRun('run-1')).toBeNull()
  expect(store.listSolverRuns()).toEqual([])
  expect(store.loadSolverRun('solve-1')).toBeNull()

  const run = stageRun()
  store.saveStageRun(run)
  expect(store.loadStageRun('run-1')).toEqual(run)
  expect(store.listStageRuns()).toEqual([
    {
      id: 'run-1',
      stageId: 'stage1',
      createdAt: run.createdAt,
      updatedAt: run.updatedAt,
      completedTrials: 60,
      totalTrials: 240,
      complete: false
    }
  ])

  // Re-saving updates the index and snapshot but never rewinds createdAt.
  store.saveStageRun(
    stageRun({ createdAt: '2027-01-01T00:00:00.000Z', updatedAt: '2026-11-18T11:00:00.000Z', completedTrials: 240, complete: true, snapshot: { version: 1, stageId: 'stage1', records: [1] } })
  )
  const reloaded = store.loadStageRun('run-1')
  expect(reloaded?.createdAt).toBe(run.createdAt)
  expect(reloaded?.updatedAt).toBe('2026-11-18T11:00:00.000Z')
  expect(reloaded?.completedTrials).toBe(240)
  expect(reloaded?.complete).toBe(true)
  expect(reloaded?.snapshot).toEqual({ version: 1, stageId: 'stage1', records: [1] })

  // Newest first, with the id as a stable tie-breaker.
  store.saveStageRun(stageRun({ id: 'run-2', stageId: 'stage2', updatedAt: '2026-11-18T12:00:00.000Z' }))
  store.saveStageRun(stageRun({ id: 'run-0', updatedAt: '2026-11-18T09:00:00.000Z' }))
  expect(store.listStageRuns().map((entry) => entry.id)).toEqual(['run-2', 'run-1', 'run-0'])

  const solve = solverRun()
  store.saveSolverRun(solve)
  expect(store.loadSolverRun('solve-1')).toEqual(solve)
  expect(store.listSolverRuns()).toEqual([
    {
      id: 'solve-1',
      stageId: 'stage1',
      pool: 'base',
      createdAt: solve.createdAt,
      updatedAt: solve.updatedAt,
      accepted: false
    }
  ])
  store.saveSolverRun(solverRun({ pool: 'scoped', accepted: true, updatedAt: '2026-11-18T13:00:00.000Z' }))
  expect(store.listSolverRuns()[0]?.pool).toBe('scoped')
  expect(store.listSolverRuns()[0]?.accepted).toBe(true)
  store.close()
}

describe('run persistence: validation', () => {
  it('rejects malformed run records with a clear message', () => {
    const dir = makeTempDir()
    const { store } = openStore(dir, 'forbidden?name')
    expect(() => store.saveStageRun(stageRun({ id: '' }))).toThrow(/id/)
    expect(() => store.saveStageRun(stageRun({ completedTrials: -1 }))).toThrow(/completedTrials/)
    expect(() => store.saveStageRun(stageRun({ completedTrials: 241 }))).toThrow(/cannot exceed/)
    expect(() => store.saveStageRun(stageRun({ totalTrials: 1.5 }))).toThrow(/totalTrials/)
    expect(() => store.saveStageRun(stageRun({ complete: 'yes' as never }))).toThrow(/complete/)
    expect(() => store.saveStageRun(stageRun({ snapshot: undefined as never }))).toThrow(/snapshot/)
    expect(() => store.saveSolverRun(solverRun({ pool: 'hipfire' as never }))).toThrow(/pool/)
    expect(() => store.saveSolverRun(solverRun({ id: '' }))).toThrow(/id/)
    expect(() => store.saveSolverRun(solverRun({ accepted: 1 as never }))).toThrow(/accepted/)
    expect(() => store.saveSolverRun(solverRun({ payload: undefined as never }))).toThrow(/payload/)
    store.close()
  })
})

describe('run persistence: SQLite primary path', () => {
  it.skipIf(!sqliteLoadable)('stores and reloads stage and solver runs', () => {
    exerciseRunPersistence(() => openStore(makeTempDir()))
  })

  it.skipIf(!sqliteLoadable)('deleteAllData wipes Stage 0 and every stage/solver run', () => {
    const { store } = openStore(makeTempDir())
    store.saveStage0(sampleCompletion())
    store.saveStageRun(stageRun())
    store.saveSolverRun(solverRun())
    store.deleteAllData()
    expect(store.loadStage0()).toBeNull()
    expect(store.listStageRuns()).toEqual([])
    expect(store.listSolverRuns()).toEqual([])
    store.close()
  })
})

describe('run persistence: JSON fallback path', () => {
  it('stores and reloads stage and solver runs', () => {
    exerciseRunPersistence(() => openStore(makeTempDir(), 'forbidden?name'))
  })

  it('deleteAllData wipes Stage 0 and every stage/solver run', () => {
    const { store } = openStore(makeTempDir(), 'forbidden?name')
    store.saveStage0(sampleCompletion())
    store.saveStageRun(stageRun())
    store.saveSolverRun(solverRun())
    store.deleteAllData()
    expect(store.loadStage0()).toBeNull()
    expect(store.listStageRuns()).toEqual([])
    expect(store.listSolverRuns()).toEqual([])
    store.close()
  })

  it('keeps a stage0-only file backwards compatible and preserves both sides', () => {
    const dir = makeTempDir()
    const file = path.join(dir, 'aimlab-state.json')
    fs.writeFileSync(file, JSON.stringify({ stage0: { profile: { dpi: 800 } }, updatedAt: '2026-01-01' }), 'utf-8')
    const { store } = openStore(dir, 'forbidden?name')
    expect(store.loadStage0()).toEqual({ profile: { dpi: 800 } })
    expect(store.listStageRuns()).toEqual([])
    store.saveStageRun(stageRun())
    store.saveSolverRun(solverRun())
    // Writing runs does not drop Stage 0, and writing Stage 0 does not drop runs.
    expect(store.loadStage0()).toEqual({ profile: { dpi: 800 } })
    store.saveStage0({ profile: { dpi: 1600 } })
    expect(store.listStageRuns()).toHaveLength(1)
    expect(store.loadSolverRun('solve-1')?.pool).toBe('base')
    const raw = JSON.parse(fs.readFileSync(file, 'utf-8')) as Record<string, unknown>
    expect(raw.stage0).toEqual({ profile: { dpi: 1600 } })
    expect(Object.keys(raw.stageRuns as object)).toEqual(['run-1'])
    expect(Object.keys(raw.solverRuns as object)).toEqual(['solve-1'])
    store.close()
  })

  it('rejects a stored solver run with an unknown pool instead of guessing', () => {
    const dir = makeTempDir()
    const file = path.join(dir, 'aimlab-state.json')
    const { store } = openStore(dir, 'forbidden?name')
    store.saveSolverRun(solverRun())
    store.close()
    const raw = JSON.parse(fs.readFileSync(file, 'utf-8')) as {
      solverRuns: Record<string, { pool: string }>
    }
    ;(raw.solverRuns['solve-1'] as { pool: string }).pool = 'hipfire'
    fs.writeFileSync(file, JSON.stringify(raw), 'utf-8')
    const reopened = openStore(dir, 'forbidden?name').store
    expect(() => reopened.loadSolverRun('solve-1')).toThrow(/pool/)
    expect(() => reopened.listSolverRuns()).toThrow(/pool/)
    expect(() => reopened.loadStageRun('missing')).not.toThrow()
    reopened.close()
  })
})
