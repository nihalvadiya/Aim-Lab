/**
 * Stage 3 tracking plan/runner/session tests (PART B 6 Stage 3, B7 tracking
 * metrics, E7 block/session caps, B2 resumable snapshots).
 *
 * The plan rules are structural: 19 windows (one unscored warm-up plus
 * 3 speeds x 3 distances x 2 windows), four blocks, each distance block
 * holding every speed exactly twice with no immediate repeat, and a
 * deterministic order per seed. The session is driven with explicit
 * timestamps so window boundaries, trigger intervals, pause and snapshot
 * behaviour are all exact.
 */
import { describe, expect, it } from 'vitest'
import type { TrackingMetrics } from '../../core/tracking'
import {
  STRAFE_STOP_CONFIG,
  TRACKING_CONFIG,
  TrackingRunner,
  TrackingSession,
  buildTrackingPlan,
  configForStageId,
  validateTrackingConfig,
  type TrackingConfig,
  type TrackingSessionSnapshot,
  type TrackingTrialSpec
} from '../../src/sim/trackingRunner'

const SEED = 0x5eed

function metricsFixture(
  overrides: Partial<Omit<TrackingMetrics, 'phaseLagMs' | 'reversalOvershootDeg'>> & {
    phaseLagMs?: number | null
    reversalOvershootDeg?: number | null
  } = {}
): TrackingMetrics {
  return {
    sampleCount: 100,
    durationMs: 12000,
    weightedDurationMs: 12000,
    timeOnTargetPct: 80,
    meanAbsErrorDeg: 0.2,
    rmsErrorDeg: 0.3,
    phaseLagMs: 80,
    phaseCorrelation: 0.9,
    reversalOvershootDeg: 0.1,
    reversalCount: 2,
    meanAbsJerkDegPerSec3: 100,
    jerkSampleCount: 100,
    tremorJitterDegPerSec: 2,
    fireHeldPct: 90,
    ...overrides
  }
}

function playAll(runner: TrackingRunner): void {
  while (!runner.isComplete) {
    runner.beginWindow()
    runner.completeWindow(metricsFixture(), { peakIps: 0, sensorExceedsGuard: false })
  }
}

describe('validateTrackingConfig', () => {
  it('accepts the shipped Stage 3 and Stage 4 configurations', () => {
    expect(validateTrackingConfig(TRACKING_CONFIG)).toBe(TRACKING_CONFIG)
    expect(validateTrackingConfig(STRAFE_STOP_CONFIG)).toBe(STRAFE_STOP_CONFIG)
    expect(configForStageId('stage3')).toBe(TRACKING_CONFIG)
    expect(configForStageId('stage4')).toBe(STRAFE_STOP_CONFIG)
  })

  it('validates the stage id and strafe-stop motion', () => {
    const withStage = (patch: Partial<TrackingConfig['stage']>) =>
      ({ ...STRAFE_STOP_CONFIG, stage: { ...STRAFE_STOP_CONFIG.stage, ...patch } }) as TrackingConfig
    expect(() => validateTrackingConfig(withStage({ id: 'stage5' as never }))).toThrow(/stage.id/)
    expect(() => validateTrackingConfig(withStage({ motion: { kind: 'bogus' } as never }))).toThrow(/motion.kind/)
    expect(() => validateTrackingConfig(withStage({ motion: { kind: 'strafe-stop', stopMs: 0, holdMs: 500 } }))).toThrow(
      /stopMs/
    )
    expect(() =>
      validateTrackingConfig(withStage({ motion: { kind: 'strafe-stop', stopMs: 160, holdMs: -1 } }))
    ).toThrow(/holdMs/)
    expect(() =>
      validateTrackingConfig(
        withStage({ speedsMps: [100, 4.5, 6], motion: { kind: 'strafe-stop', stopMs: 160, holdMs: 500 } })
      )
    ).toThrow(/too long/)
    expect(() => validateTrackingConfig(withStage({ motion: { kind: 'linear' } }))).not.toThrow()
  })

  it('rejects a non-triple or duplicate speed/distance axis', () => {
    const bad = (patch: Partial<TrackingConfig['stage']>) =>
      ({ ...TRACKING_CONFIG, stage: { ...TRACKING_CONFIG.stage, ...patch } }) as TrackingConfig
    expect(() => validateTrackingConfig(bad({ speedsMps: [2, 4] }))).toThrow(/three/)
    expect(() => validateTrackingConfig(bad({ speedsMps: [2, 2, 6] }))).toThrow(/distinct/)
    expect(() => validateTrackingConfig(bad({ speedsMps: [0, 4, 6] }))).toThrow(/positive/)
    expect(() => validateTrackingConfig(bad({ distancesM: [10, 25, 25] }))).toThrow(/distinct/)
  })

  it('rejects impossible window, scale, cap and warm-up values', () => {
    const bad = (patch: Partial<TrackingConfig['stage']>) =>
      ({ ...TRACKING_CONFIG, stage: { ...TRACKING_CONFIG.stage, ...patch } }) as TrackingConfig
    expect(() => validateTrackingConfig(bad({ windowSeconds: 0 }))).toThrow(/windowSeconds/)
    expect(() => validateTrackingConfig(bad({ windowsPerCondition: 0 }))).toThrow(/windowsPerCondition/)
    expect(() => validateTrackingConfig(bad({ halfWidthM: 0 }))).toThrow(/halfWidthM/)
    // A sweep that leaves the forward spawn cone at the nearest distance is rejected.
    expect(() => validateTrackingConfig(bad({ halfWidthM: 9 }))).toThrow(/forward spawn cone/)
    expect(() => validateTrackingConfig(bad({ targetScale: 0.4 }))).toThrow(/targetScale/)
    expect(() => validateTrackingConfig(bad({ warmup: { speedMps: 0, distanceM: 25, windowSeconds: 12 } }))).toThrow(
      /warmup.speedMps/
    )
    expect(() => validateTrackingConfig(bad({ warmup: { speedMps: 4, distanceM: 0, windowSeconds: 12 } }))).toThrow(
      /warmup.distanceM/
    )
    expect(() => validateTrackingConfig(bad({ warmup: { speedMps: 4, distanceM: 25, windowSeconds: 0 } }))).toThrow(
      /warmup.windowSeconds/
    )
    expect(() => validateTrackingConfig({ ...TRACKING_CONFIG, blockCapSeconds: 0 })).toThrow(/blockCapSeconds/)
    expect(() => validateTrackingConfig({ ...TRACKING_CONFIG, sessionCapMinutes: 0 })).toThrow(/sessionCapMinutes/)
    expect(() => validateTrackingConfig({ ...TRACKING_CONFIG, blockCapSeconds: 60 })).toThrow(/blockCapSeconds/)
  })

  it('rejects every invalid metric constant', () => {
    const bad = (patch: Partial<TrackingConfig['metrics']>) =>
      ({ ...TRACKING_CONFIG, metrics: { ...TRACKING_CONFIG.metrics, ...patch } }) as TrackingConfig
    expect(() => validateTrackingConfig(bad({ onTargetRadiusFactor: 0 }))).toThrow(/onTargetRadiusFactor/)
    expect(() => validateTrackingConfig(bad({ maxGapMs: 0 }))).toThrow(/maxGapMs/)
    expect(() => validateTrackingConfig(bad({ resampleHz: 0 }))).toThrow(/resampleHz/)
    expect(() => validateTrackingConfig(bad({ maxLagMs: -1 }))).toThrow(/maxLagMs/)
    expect(() => validateTrackingConfig(bad({ reversalWindowMs: 0 }))).toThrow(/reversalWindowMs/)
    expect(() => validateTrackingConfig(bad({ tremorLowHz: 0 }))).toThrow(/tremorLowHz/)
    expect(() => validateTrackingConfig(bad({ tremorHighHz: 8 }))).toThrow(/exceed/)
    expect(() => validateTrackingConfig(bad({ tremorHighHz: 200 }))).toThrow(/Nyquist/)
    expect(() => validateTrackingConfig(bad({ tremorWarmupMs: -1 }))).toThrow(/tremorWarmupMs/)
  })
})

describe('buildTrackingPlan', () => {
  const plan = buildTrackingPlan(SEED)

  it('plans one warm-up plus 18 scored windows in four blocks', () => {
    expect(plan.trials).toHaveLength(19)
    expect(plan.blocks).toHaveLength(4)
    expect(plan.blocks[0]).toMatchObject({ trialCount: 1 })
    expect(plan.blocks.slice(1).every((block) => block.trialCount === 6)).toBe(true)
    expect(plan.estimatedSeconds).toBe(228)
    expect(plan.trials[0]?.warmup).toBe(true)
    expect(plan.trials[0]?.windowMs).toBe(12000)
    expect(plan.trials.slice(1).every((trial) => !trial.warmup && trial.windowMs === 12000)).toBe(true)
  })

  it('covers every speed twice in every distance block with no adjacent repeat', () => {
    const distances = new Set<number>()
    for (const block of plan.blocks.slice(1)) {
      const trials = plan.trials.slice(block.firstTrialIndex, block.firstTrialIndex + block.trialCount)
      const distance = trials[0]?.distanceM as number
      distances.add(distance)
      expect(trials.every((trial) => trial.distanceM === distance)).toBe(true)
      const counts = new Map<number, number>()
      for (const trial of trials) counts.set(trial.speedMps, (counts.get(trial.speedMps) ?? 0) + 1)
      for (const speed of TRACKING_CONFIG.stage.speedsMps) expect(counts.get(speed)).toBe(2)
      for (let i = 1; i < trials.length; i++) {
        expect(trials[i]?.speedMps).not.toBe(trials[i - 1]?.speedMps)
      }
    }
    expect([...distances].sort((a, b) => a - b)).toEqual([...TRACKING_CONFIG.stage.distancesM].sort((a, b) => a - b))
  })

  it('derives finite head geometry for every window', () => {
    for (const trial of plan.trials) {
      expect(trial.targetRadiusDeg).toBeGreaterThan(0)
      expect(Number.isFinite(trial.targetPitchDeg)).toBe(true)
      expect(trial.targetScale).toBe(TRACKING_CONFIG.stage.targetScale)
      expect(trial.halfWidthM).toBe(TRACKING_CONFIG.stage.halfWidthM)
    }
  })

  it('is deterministic per seed and varies the order across seeds', () => {
    expect(buildTrackingPlan(SEED)).toEqual(plan)
    const other = buildTrackingPlan(SEED + 1)
    expect(JSON.stringify(other)).not.toBe(JSON.stringify(plan))
  })

  it('rejects an invalid seed', () => {
    expect(() => buildTrackingPlan(-1)).toThrow(/seed/)
    expect(() => buildTrackingPlan(1.5)).toThrow(/seed/)
    expect(() => buildTrackingPlan(0x1_0000_0000)).toThrow(/seed/)
  })

  it('plans Stage 4 with its own stage id and strafe-stop motion', () => {
    const stage4 = buildTrackingPlan(SEED, STRAFE_STOP_CONFIG)
    expect(stage4.trials).toHaveLength(19)
    expect(stage4.blocks).toHaveLength(4)
    expect(stage4.trials[0]?.stageId).toBe('warmup')
    expect(stage4.trials.slice(1).every((trial) => trial.stageId === 'stage4')).toBe(true)
    expect(stage4.trials.every((trial) => trial.motion.kind === 'strafe-stop')).toBe(true)
    expect(new Set(stage4.trials.slice(1).map((trial) => trial.speedMps))).toEqual(
      new Set(STRAFE_STOP_CONFIG.stage.speedsMps)
    )
    expect(new Set(stage4.trials.slice(1).map((trial) => trial.distanceM))).toEqual(
      new Set(STRAFE_STOP_CONFIG.stage.distancesM)
    )
    expect(stage4.estimatedSeconds).toBe(228)
  })
})

describe('TrackingRunner', () => {
  it('records windows, gates block feedback and summarizes conditions', () => {
    const runner = new TrackingRunner({ seed: SEED })
    expect(() => runner.blockSummary(0)).toThrow(/not finished/)
    expect(runner.currentTrial?.warmup).toBe(true)
    expect(runner.beginWindow().stageId).toBe('warmup')
    runner.completeWindow(metricsFixture(), { peakIps: 10, sensorExceedsGuard: false })
    expect(runner.blockSummary(0).windows).toBe(1)
    expect(() => runner.blockSummary(99)).toThrow(/unknown block/)

    playAll(runner)
    expect(runner.isComplete).toBe(true)
    expect(runner.completedTrials).toBe(19)
    expect(runner.records).toHaveLength(19)
    expect(() => runner.beginWindow()).toThrow(/complete/)
    expect(() => runner.completeWindow(metricsFixture(), { peakIps: 0, sensorExceedsGuard: false })).toThrow(/complete/)

    const summaries = runner.conditionSummaries()
    expect(summaries).toHaveLength(9)
    expect(summaries[0]).toMatchObject({ speedMps: 2, distanceM: 10, windows: 2 })
    expect(summaries[0]?.meanTimeOnTargetPct).toBeCloseTo(80, 12)
    expect(summaries[0]?.meanPhaseLagMs).toBeCloseTo(80, 12)
    expect(summaries[0]?.sensorWarnings).toBe(0)
  })

  it('exposes null means when a metric was never reported', () => {
    const runner = new TrackingRunner({ seed: SEED })
    runner.beginWindow()
    runner.completeWindow(metricsFixture({ phaseLagMs: null, reversalOvershootDeg: null }), {
      peakIps: 0,
      sensorExceedsGuard: true
    })
    const block = runner.blockSummary(0)
    expect(block.meanPhaseLagMs).toBeNull()
    expect(block.meanReversalOvershootDeg).toBeNull()
    expect(block.sensorWarnings).toBe(1)
  })

  it('enforces the session cap and validates clock/record inputs', () => {
    const runner = new TrackingRunner({ seed: SEED, sessionLimitMinutes: 0.01 })
    runner.tick(60_000)
    expect(runner.sessionExpired).toBe(true)
    expect(() => runner.beginWindow()).toThrow(/time limit/)
    expect(() => runner.tick(-1)).toThrow(/deltaMs/)

    const healthy = new TrackingRunner({ seed: SEED })
    healthy.beginWindow()
    expect(() => healthy.completeWindow(metricsFixture(), { peakIps: -1, sensorExceedsGuard: false })).toThrow(/peakIps/)
    expect(() =>
      healthy.completeWindow(metricsFixture(), { peakIps: 0, sensorExceedsGuard: 'no' as never })
    ).toThrow(/sensorExceedsGuard/)
    expect(() =>
      healthy.completeWindow(metricsFixture({ durationMs: 0 }), { peakIps: 0, sensorExceedsGuard: false })
    ).toThrow(/durationMs/)
    expect(() => new TrackingRunner({ seed: SEED, sessionLimitMinutes: 0 })).toThrow(/sessionLimitMinutes/)
    expect(() => new TrackingRunner({ seed: -1 })).toThrow(/seed/)
  })

  it('runs and summarizes a Stage 4 run with its own configuration', () => {
    const runner = new TrackingRunner({ seed: SEED, config: STRAFE_STOP_CONFIG })
    expect(runner.config.stage.id).toBe('stage4')
    expect(runner.plan.trials[0]?.motion.kind).toBe('strafe-stop')
    playAll(runner)
    const summaries = runner.conditionSummaries()
    expect(summaries).toHaveLength(9)
    expect(summaries[0]).toMatchObject({ speedMps: 3, distanceM: 10, windows: 2 })
  })

  it('round-trips a snapshot and rejects corrupted ones', () => {
    const runner = new TrackingRunner({ seed: SEED })
    runner.beginWindow()
    runner.completeWindow(metricsFixture(), { peakIps: 0, sensorExceedsGuard: false })
    runner.tick(4000)
    runner.pause()
    const snapshot = JSON.parse(JSON.stringify(runner.snapshot())) as ReturnType<TrackingRunner['snapshot']>
    const restored = TrackingRunner.fromSnapshot(snapshot)
    expect(restored.completedTrials).toBe(1)
    expect(restored.elapsedMs).toBe(4000)
    expect(restored.isPaused).toBe(true)
    expect(restored.records).toEqual(runner.records)

    const first = snapshot.records[0] as (typeof snapshot.records)[number]
    expect(() => TrackingRunner.fromSnapshot({ ...snapshot, version: 2 as never })).toThrow(/version/)
    expect(() => TrackingRunner.fromSnapshot({ ...snapshot, plan: { ...snapshot.plan, seed: 7 } })).toThrow(/plan/)
    expect(() => TrackingRunner.fromSnapshot({ ...snapshot, elapsedMs: -1 })).toThrow(/elapsedMs/)
    expect(() => TrackingRunner.fromSnapshot({ ...snapshot, records: [{ ...first, index: 5 }] })).toThrow(/index/)
    expect(() =>
      TrackingRunner.fromSnapshot({ ...snapshot, records: [{ ...first, spec: { ...first.spec, index: 5 } }] })
    ).toThrow(/spec index/)
    expect(() => TrackingRunner.fromSnapshot({ ...snapshot, records: [{ ...first, peakIps: -1 }] })).toThrow(/peakIps/)
    const many = Array.from({ length: 20 }, (_, i) => ({ ...first, index: i }))
    expect(() => TrackingRunner.fromSnapshot({ ...snapshot, records: many })).toThrow(/more records/)
  })

  it('round-trips a Stage 4 runner snapshot with its config', () => {
    const runner = new TrackingRunner({ seed: SEED, config: STRAFE_STOP_CONFIG })
    runner.beginWindow()
    runner.completeWindow(metricsFixture(), { peakIps: 0, sensorExceedsGuard: false })
    const snapshot = JSON.parse(JSON.stringify(runner.snapshot())) as ReturnType<TrackingRunner['snapshot']>
    const restored = TrackingRunner.fromSnapshot(snapshot, STRAFE_STOP_CONFIG)
    expect(restored.config.stage.id).toBe('stage4')
    expect(restored.records).toEqual(runner.records)
    expect(() => TrackingRunner.fromSnapshot(snapshot)).toThrow(/plan/)
  })
})

describe('TrackingSession', () => {
  function playFullSession(config: TrackingConfig = TRACKING_CONFIG): TrackingSession {
    const session = new TrackingSession({ seed: SEED, config })
    let t = 1000
    while (!session.progress().complete) {
      const active = session.beginWindow(t) as { spec: TrackingTrialSpec; endTMs: number }
      expect(active.spec.index).toBe(session.completedTrials)
      session.sample(t + 2, 0, 0)
      session.sample(active.endTMs - 2, 0, 0)
      session.trigger(t + 2, true)
      session.trigger(active.endTMs - 2, false)
      expect(session.sweep(active.endTMs - 1, { peakIps: 0, sensorExceedsGuard: false })).toBeNull()
      const record = session.sweep(active.endTMs, { peakIps: 0, sensorExceedsGuard: false })
      expect(record?.index).toBe(active.spec.index)
      if (session.phase === 'block-result') session.acknowledgeBlock()
      t = active.endTMs + 600
    }
    return session
  }

  it('runs every fixed window and produces 9 condition summaries', () => {
    const session = playFullSession()
    expect(session.phase).toBe('complete')
    expect(session.progress()).toEqual({ completedTrials: 19, totalTrials: 19, complete: true })
    expect(session.conditionSummaries()).toHaveLength(9)
    expect(session.conditionSummaries()[0]?.windows).toBe(2)
    expect(() => session.beginWindow(500000)).toThrow(/complete/)
    expect(session.lastBlockSummary()).toBeNull()
  })

  it('shows the block card after each block and acknowledges into the next one', () => {
    const session = new TrackingSession({ seed: SEED })
    const active = session.beginWindow(1000) as { endTMs: number }
    session.sweep(active.endTMs, { peakIps: 0, sensorExceedsGuard: false })
    expect(session.phase).toBe('block-result')
    expect(session.lastBlockSummary()?.windows).toBe(1)
    expect(() => session.beginWindow(200000)).toThrow(/acknowledge/)
    expect(() => session.snapshot()).not.toThrow()
    session.acknowledgeBlock()
    expect(session.phase).toBe('tracking')
    expect(session.lastBlockSummary()).toBeNull()
    expect(() => session.acknowledgeBlock()).toThrow(/no block result/)
  })

  it('captures trigger intervals, ignores out-of-window samples and rejects regressions', () => {
    const session = new TrackingSession({ seed: SEED })
    session.trigger(0, true) // no active window: ignored
    const active = session.beginWindow(1000) as { endTMs: number }
    session.sample(999, 0, 0) // before the window: ignored
    session.sample(active.endTMs + 5, 0, 0) // after the window: ignored
    session.trigger(900, true) // before the window: ignored
    session.trigger(1002, true)
    session.trigger(2000, false)
    session.trigger(4000, true) // still held at the end
    session.sample(2000, 0, 0)
    expect(() => session.sample(1000, 0, 0)).toThrow(/regress/)
    const record = session.sweep(active.endTMs, { peakIps: 0, sensorExceedsGuard: false })
    expect(record?.metrics.fireHeldPct).toBeCloseTo(((998 + (active.endTMs - 4000)) / 12000) * 100, 6)
  })

  it('aborts the window on pause, replays the same spec and snapshots only at boundaries', () => {
    const session = new TrackingSession({ seed: SEED })
    const active = session.beginWindow(1000) as { spec: TrackingTrialSpec; endTMs: number }
    session.sample(1002, 0, 0)
    expect(() => session.snapshot()).toThrow(/mid-window/)
    session.pause()
    expect(session.phase).toBe('paused')
    expect(session.activeWindow).toBeNull()
    const snapshot = JSON.parse(JSON.stringify(session.snapshot())) as TrackingSessionSnapshot
    expect(snapshot.paused).toBe(true)
    expect(snapshot.phase).toBe('tracking')
    const restored = TrackingSession.fromSnapshot(snapshot)
    expect(restored.phase).toBe('paused')
    restored.resume()
    expect(restored.phase).toBe('tracking')
    const replay = restored.beginWindow(5000) as { spec: TrackingTrialSpec }
    expect(replay.spec.index).toBe(active.spec.index)
    expect(restored.sweep(5000 + replay.spec.windowMs, { peakIps: 0, sensorExceedsGuard: false })?.index).toBe(0)

    expect(() => TrackingSession.fromSnapshot({ ...snapshot, version: 2 as never })).toThrow(/version/)
    expect(() => TrackingSession.fromSnapshot({ ...snapshot, sessionElapsedMs: -1 })).toThrow(/sessionElapsedMs/)
  })

  it('runs a Stage 4 session with strafe-stop specs and resumes it with its config', () => {
    const session = new TrackingSession({ seed: SEED, config: STRAFE_STOP_CONFIG })
    const active = session.beginWindow(1000) as { spec: TrackingTrialSpec; endTMs: number }
    expect(active.spec.stageId).toBe('warmup')
    expect(active.spec.motion.kind).toBe('strafe-stop')
    session.pause()
    const snapshot = JSON.parse(JSON.stringify(session.snapshot())) as TrackingSessionSnapshot
    const restored = TrackingSession.fromSnapshot(snapshot, STRAFE_STOP_CONFIG)
    expect(restored.config.stage.id).toBe('stage4')
    expect(restored.phase).toBe('paused')
    expect(() => TrackingSession.fromSnapshot(snapshot)).toThrow(/plan/)

    const complete = playFullSession(STRAFE_STOP_CONFIG)
    expect(complete.phase).toBe('complete')
    expect(complete.conditionSummaries()).toHaveLength(9)
    expect(complete.conditionSummaries()[0]?.windows).toBe(2)
  })

  it('ends a session at the cap instead of starting another window', () => {
    const session = new TrackingSession({ seed: SEED, sessionLimitMinutes: 0.01 })
    session.tick(60_000)
    expect(session.sessionExpired).toBe(true)
    expect(session.beginWindow(1000)).toBeNull()
    expect(session.phase).toBe('limit')
    expect(() => session.beginWindow(1000)).toThrow(/time limit/)
    expect(() => session.tick(-1)).toThrow(/deltaMs/)
  })
})
