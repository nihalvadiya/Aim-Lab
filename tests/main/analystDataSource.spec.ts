/**
 * `createAnalystDataSource` is the one real `AnalystDataSource` — a thin
 * pass-through to the existing `StoreHandle`/`core/weapons.ts`, plus
 * defensive re-validation of Stage 0's opaque `unknown` payload.
 */
import { describe, expect, it } from 'vitest'
import type { AimStore, StoreHandle } from '../../src/main/store'
import type { SolverRunRecord, StageRunRecord } from '../../src/shared/runRecords'
import { createAnalystDataSource } from '../../src/main/analystDataSource'
import { WEAPONS_CONFIG } from '../../core/weapons'

function fakeStore(overrides: Partial<AimStore> = {}): AimStore {
  return {
    storageMode: 'json',
    saveStage0: () => undefined,
    loadStage0: () => null,
    saveStageRun: () => undefined,
    listStageRuns: () => [],
    loadStageRun: () => null,
    saveSolverRun: () => undefined,
    listSolverRuns: () => [],
    loadSolverRun: () => null,
    deleteAllData: () => undefined,
    close: () => undefined,
    ...overrides
  }
}

function handle(store: AimStore): StoreHandle {
  return { store, fallbackReason: null }
}

const VALID_STAGE0_PAYLOAD = {
  profile: {
    mouse: { model: 'Test', nominalDpi: 800, pollingHz: 1000, ipsMax: 220, accelerationG: 30, sensorModel: 'unconfirmed', weightG: 90 },
    dpi: 800,
    mousePadSizeCm: null,
    mousePadSurface: null,
    gripStyle: null,
    monitorResolutionWidthPx: 1920,
    monitorResolutionHeightPx: 1080,
    monitorRefreshHz: 144,
    monitorDiagonalInches: 24,
    aspectRatio: '16:9',
    displayMode: 'stretched',
    currentValorantSens: 0.4,
    currentAdsMult: 1,
    currentScopedMult: 1
  },
  checklist: [],
  cpiAudit: null,
  effectiveCpi: 800,
  displayCalibrationPassed: true
}

describe('createAnalystDataSource', () => {
  it('passes stage/solver run listing and loading straight through to the store', () => {
    const stageRun = { id: 'r1' } as unknown as StageRunRecord
    const solverRun = { id: 's1' } as unknown as SolverRunRecord
    const source = createAnalystDataSource(handle(fakeStore({ listStageRuns: () => [stageRun], loadStageRun: (id) => (id === 'r1' ? stageRun : null) })))
    expect(source.listStageRuns()).toEqual([stageRun])
    expect(source.loadStageRun('r1')).toBe(stageRun)
    expect(source.loadStageRun('missing')).toBeNull()
    void solverRun
  })

  it('validates and returns a well-formed Stage 0 completion payload', () => {
    const source = createAnalystDataSource(handle(fakeStore({ loadStage0: () => VALID_STAGE0_PAYLOAD })))
    expect(source.stage0Completion()?.effectiveCpi).toBe(800)
  })

  it('returns null (never throws) for a malformed Stage 0 payload', () => {
    const source = createAnalystDataSource(handle(fakeStore({ loadStage0: () => ({ profile: { dpi: -1 }, effectiveCpi: 800 }) })))
    expect(source.stage0Completion()).toBeNull()
  })

  it('returns null when Stage 0 was never completed', () => {
    const source = createAnalystDataSource(handle(fakeStore()))
    expect(source.stage0Completion()).toBeNull()
  })

  it('resolves a weapon spec from the real WEAPONS_CONFIG', () => {
    const source = createAnalystDataSource(handle(fakeStore()))
    const firstWeapon = WEAPONS_CONFIG.weapons[0]
    expect(firstWeapon).toBeDefined()
    expect(source.weaponSpec(firstWeapon!.name)?.name).toBe(firstWeapon!.name)
    expect(source.weaponSpec('Not A Real Weapon')).toBeNull()
  })
})
