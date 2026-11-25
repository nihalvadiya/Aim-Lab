/**
 * Tests for the 10 deterministic tools (PART B 9.2). Fixtures use the REAL
 * `StageRunner` (same as `tests/sim/stageRunner.spec.ts`) so a snapshot the
 * tools read back is exactly what the app itself would have persisted —
 * never a hand-rolled shape that could drift from reality.
 */
import { describe, expect, it } from 'vitest'
import { StageRunner } from '../../src/sim/stageRunner'
import type { FlickTrialMetrics } from '../../core/flick'
import type { Stage0Completion } from '../../core/stage0'
import type { WeaponSpec } from '../../core/weapons'
import type { AnalystDataSource } from '../../src/analyst/dataSource'
import type { SolverRunIndexEntry, SolverRunRecord, StageRunIndexEntry, StageRunRecord } from '../../src/shared/runRecords'
import { sensFromCm } from '../../core/sensitivity'
import {
  bestDpiCandidates,
  compareSessions,
  computeSens,
  getDirectionalBias,
  getHardwareProfile,
  getSessionSummary,
  getStageMetrics,
  getTrialReplay,
  getWeaponSpec,
  runSolverUpdate,
  trialReplayId
} from '../../src/analyst/tools'

function metrics(patch: Partial<FlickTrialMetrics> = {}): FlickTrialMetrics {
  return {
    intendedAngleDeg: 10,
    reactionTimeMs: 200,
    timeToFirstArrivalMs: 260,
    timeToClickMs: 300,
    movementObserved: true,
    endpointErrorDegX: 0,
    endpointErrorDegY: 0,
    endpointErrorRadiiX: 0,
    endpointErrorRadiiY: 0,
    peakOvershootDeg: 0,
    undershootDeg: 0,
    submovementCount: 0,
    overCorrectionCount: 0,
    ballisticErrorDeg: 0,
    settleTimeMs: 280,
    pathEfficiency: 1,
    axisDriftDegPerDeg: 0,
    hit: true,
    headshot: true,
    bodyshot: false,
    miss: false,
    ...patch
  }
}

function play(runner: StageRunner, gain: number): void {
  const spec = runner.beginTrial()
  runner.completeTrial({
    metrics: metrics({ intendedAngleDeg: spec.targetYawOffsetDeg, ballisticErrorDeg: gain * spec.offsetDeg }),
    peakIps: 100,
    sensorExceedsGuard: false
  })
}

function buildStageRun(stageId: 'stage1' | 'stage2', gain: number, id: string, updatedAt = '2026-01-02T00:00:00.000Z'): StageRunRecord {
  const runner = new StageRunner({ stageId, seed: 7 })
  while (runner.completedTrials < runner.plan.trials.length) play(runner, gain)
  const snapshot = runner.snapshot()
  return { id, stageId, createdAt: '2026-01-01T00:00:00.000Z', updatedAt, completedTrials: runner.completedTrials, totalTrials: runner.plan.trials.length, complete: true, snapshot }
}

const HARDWARE: Stage0Completion = {
  profile: {
    mouse: { model: 'Test Mouse', nominalDpi: 800, pollingHz: 1000, ipsMax: 220, accelerationG: 30, sensorModel: 'unconfirmed', weightG: 90 },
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

interface FakeSourceOptions {
  readonly stageRuns?: readonly StageRunRecord[]
  readonly solverRuns?: readonly SolverRunRecord[]
  readonly stage0?: Stage0Completion | null
  readonly weapons?: Readonly<Record<string, WeaponSpec>>
}

function fakeSource(opts: FakeSourceOptions = {}): AnalystDataSource {
  const stageRuns = opts.stageRuns ?? []
  const solverRuns = opts.solverRuns ?? []
  return {
    listStageRuns: (): readonly StageRunIndexEntry[] => stageRuns.map(({ snapshot: _s, ...rest }) => rest),
    loadStageRun: (id) => stageRuns.find((r) => r.id === id) ?? null,
    listSolverRuns: (): readonly SolverRunIndexEntry[] => solverRuns.map(({ payload: _p, ...rest }) => rest),
    loadSolverRun: (id) => solverRuns.find((r) => r.id === id) ?? null,
    stage0Completion: () => ('stage0' in opts ? (opts.stage0 as Stage0Completion | null) : HARDWARE),
    weaponSpec: (name) => opts.weapons?.[name] ?? null
  }
}

describe('getStageMetrics', () => {
  it('reconstructs the real ConditionSummary from a stored run', () => {
    const run = buildStageRun('stage1', 0, 'run-1')
    const source = fakeSource({ stageRuns: [run] })
    const result = getStageMetrics(source, 'stage1')
    expect(result.ok).toBe(true)
    expect(result.data?.runId).toBe('run-1')
    expect(result.data?.summary.trials).toBe(run.totalTrials)
  })

  it('reports a reason when no run exists for the stage', () => {
    const result = getStageMetrics(fakeSource(), 'stage2')
    expect(result.ok).toBe(false)
    expect(result.reason).toMatch(/no stored run/)
  })

  it('picks the most recently updated run when several exist for the same stage', () => {
    const older = buildStageRun('stage1', 0, 'run-old', '2026-01-01T00:00:00.000Z')
    const newer = buildStageRun('stage1', 0.02, 'run-new', '2026-01-05T00:00:00.000Z')
    const result = getStageMetrics(fakeSource({ stageRuns: [older, newer] }), 'stage1')
    expect(result.data?.runId).toBe('run-new')
  })
})

describe('getDirectionalBias', () => {
  it('pools a declared overflick bias across both directions when gain is positive', () => {
    const run = buildStageRun('stage1', 0.05, 'run-1')
    const source = fakeSource({ stageRuns: [run] })
    const right = getDirectionalBias(source, 'stage1', 'right')
    expect(right.ok).toBe(true)
    expect(right.data?.n).toBeGreaterThanOrEqual(30)
    expect(right.data?.biasDeclared).toBe(true)
    expect(right.data?.label).toMatch(/overflick/)
  })

  it('filters by distance and reports a reason when nothing matches', () => {
    const run = buildStageRun('stage1', 0, 'run-1')
    const source = fakeSource({ stageRuns: [run] })
    const result = getDirectionalBias(source, 'stage1', 'left', 999_999)
    expect(result.ok).toBe(false)
    expect(result.reason).toMatch(/no trials at distance/)
  })
})

describe('runSolverUpdate', () => {
  it('mirrors StageFlow.tsx: ok status with a rounded candidate when gain is reliable', () => {
    const run = buildStageRun('stage1', 0.1, 'run-1')
    const result = runSolverUpdate(fakeSource({ stageRuns: [run] }), 'stage1')
    expect(result.ok).toBe(true)
    expect(result.data?.pool).toBe('base')
    expect(result.data?.status).toBe('ok')
    expect(result.data?.rounded).not.toBeNull()
  })

  it('fails honestly when Stage 0 was never completed', () => {
    const run = buildStageRun('stage1', 0.1, 'run-1')
    const result = runSolverUpdate(fakeSource({ stageRuns: [run], stage0: null }), 'stage1')
    expect(result.ok).toBe(false)
    expect(result.reason).toMatch(/Stage 0/)
  })
})

describe('compute_sens / best_dpi_candidates', () => {
  it('computeSens delegates to core/sensitivity.ts sensFromCm unchanged', () => {
    expect(computeSens(800, 30)).toBe(sensFromCm(800, 30))
  })

  it('bestDpiCandidates returns ranked, non-empty candidates', () => {
    const result = bestDpiCandidates(30)
    expect(result.candidates.length).toBeGreaterThan(0)
    expect(result.targetCm360).toBe(30)
  })
})

describe('get_weapon_spec / get_hardware_profile', () => {
  const vandal = { name: 'Vandal', unverified: ['maxSpreadDeg'] } as unknown as WeaponSpec

  it('returns the fixtured weapon spec unchanged', () => {
    expect(getWeaponSpec(fakeSource({ weapons: { Vandal: vandal } }), 'Vandal')).toBe(vandal)
  })

  it('returns null for an unknown weapon', () => {
    expect(getWeaponSpec(fakeSource(), 'Nonexistent')).toBeNull()
  })

  it('returns the locked hardware profile', () => {
    expect(getHardwareProfile(fakeSource())).toEqual(HARDWARE.profile)
  })
})

describe('get_trial_replay', () => {
  it('returns one trial record by composite id', () => {
    const run = buildStageRun('stage1', 0, 'run-1')
    const source = fakeSource({ stageRuns: [run] })
    const id = trialReplayId('run-1', 0)
    const result = getTrialReplay(source, id)
    expect(result.ok).toBe(true)
    expect(result.data?.index).toBe(0)
  })

  it('reports a reason for an out-of-range index', () => {
    const run = buildStageRun('stage1', 0, 'run-1')
    const result = getTrialReplay(fakeSource({ stageRuns: [run] }), trialReplayId('run-1', 99999))
    expect(result.ok).toBe(false)
    expect(result.reason).toMatch(/no trial at index/)
  })

  it('reports a reason for a malformed id', () => {
    const result = getTrialReplay(fakeSource(), 'not-a-valid-id')
    expect(result.ok).toBe(false)
    expect(result.reason).toMatch(/malformed/)
  })
})

describe('compare_sessions', () => {
  it('computes precomputed deltas between two runs', () => {
    const a = buildStageRun('stage1', 0, 'run-a')
    const b = buildStageRun('stage1', 0.05, 'run-b')
    const result = compareSessions(fakeSource({ stageRuns: [a, b] }), 'run-a', 'run-b')
    expect(result.ok).toBe(true)
    expect(result.data?.delta.meanAbsBallisticErrorRadiiDelta).toBeCloseTo(
      (result.data?.b.summary.meanAbsBallisticErrorRadii ?? 0) - (result.data?.a.summary.meanAbsBallisticErrorRadii ?? 0),
      10
    )
  })
})

describe('get_session_summary', () => {
  it('surfaces the hardware profile and the latest recommendation-shaped solver run', () => {
    const run = buildStageRun('stage1', 0, 'run-1')
    const rec: SolverRunRecord = {
      id: 'sr-1',
      stageId: 'stage9',
      pool: 'base',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      accepted: true,
      payload: { status: 'ok', recommendation: null, limitations: [], nextSteps: [] }
    }
    const summary = getSessionSummary(fakeSource({ stageRuns: [run], solverRuns: [rec] }))
    expect(summary.hardwareProfile).toEqual(HARDWARE.profile)
    expect(summary.latestRecommendationResult?.status).toBe('ok')
    expect(summary.stageRuns).toHaveLength(1)
  })
})
