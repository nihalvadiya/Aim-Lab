/** Stage 5 switching plan/runner/session tests (PART B 6 Stage 5, E7, B2). */
import { describe, expect, it } from 'vitest'
import { FRONT_FACING_OFFSET_LIMIT_DEG } from '../../core/stages'
import {
  SWITCHING_CONFIG,
  SwitchingRunner,
  SwitchingSession,
  buildSwitchingPlan,
  validateSwitchingConfig,
  type SwitchingConfig,
  type SwitchingSessionSnapshot
} from '../../src/sim/switchingRunner'

const SEED = 0x5eed
const SENSOR = { peakIps: 0, sensorExceedsGuard: false }

describe('validateSwitchingConfig', () => {
  it('accepts the shipped configuration', () => {
    expect(validateSwitchingConfig(SWITCHING_CONFIG)).toBe(SWITCHING_CONFIG)
  })

  it('rejects impossible target, pool, block and pacing values', () => {
    const bad = (patch: Partial<SwitchingConfig['stage']>) =>
      ({ ...SWITCHING_CONFIG, stage: { ...SWITCHING_CONFIG.stage, ...patch } }) as SwitchingConfig
    expect(() => validateSwitchingConfig(bad({ id: 'stage4' as never }))).toThrow(/stage.id/)
    expect(() => validateSwitchingConfig(bad({ targetCount: 1 }))).toThrow(/targetCount/)
    expect(() => validateSwitchingConfig(bad({ targetCount: 4 }))).toThrow(/targetCount/)
    expect(() => validateSwitchingConfig(bad({ distanceM: 0 }))).toThrow(/distanceM/)
    expect(() => validateSwitchingConfig(bad({ targetScale: 0.4 }))).toThrow(/targetScale/)
    expect(() => validateSwitchingConfig(bad({ anglePoolDeg: [1, 2] }))).toThrow(/anglePoolDeg/)
    expect(() => validateSwitchingConfig(bad({ anglePoolDeg: [0, 10, 20, 30] }))).toThrow(/anglePoolDeg/)
    expect(() => validateSwitchingConfig(bad({ anglePoolDeg: [10, 10, 20, 30] }))).toThrow(/distinct/)
    expect(() => validateSwitchingConfig(bad({ anglePoolDeg: [10, FRONT_FACING_OFFSET_LIMIT_DEG, 20, 30] }))).toThrow(/forward spawn cone/)
    expect(() => validateSwitchingConfig(bad({ pitchJitterDeg: -1 }))).toThrow(/pitchJitterDeg/)
    expect(() => validateSwitchingConfig(bad({ trialLimitMs: 0 }))).toThrow(/trialLimitMs/)
    expect(() => validateSwitchingConfig(bad({ scoredTrials: 0 }))).toThrow(/scoredTrials/)
    expect(() => validateSwitchingConfig(bad({ blocks: 0 }))).toThrow(/blocks/)
    expect(() => validateSwitchingConfig(bad({ scoredTrials: 31 }))).toThrow(/divide/)
    expect(() => validateSwitchingConfig(bad({ warmupTrials: 0 }))).toThrow(/warmupTrials/)
    expect(() => validateSwitchingConfig(bad({ interTrialMs: -1 }))).toThrow(/interTrialMs/)
    expect(() => validateSwitchingConfig({ ...SWITCHING_CONFIG, blockCapSeconds: 0 })).toThrow(/blockCapSeconds/)
    expect(() => validateSwitchingConfig({ ...SWITCHING_CONFIG, sessionCapMinutes: 0 })).toThrow(/sessionCapMinutes/)
    expect(() => validateSwitchingConfig({ ...SWITCHING_CONFIG, blockCapSeconds: 30 })).toThrow(/blockCapSeconds/)
  })
})

describe('buildSwitchingPlan', () => {
  const plan = buildSwitchingPlan(SEED)

  it('builds one warm-up plus three scored blocks of ten trials', () => {
    expect(plan.trials).toHaveLength(31)
    expect(plan.blocks).toHaveLength(4)
    expect(plan.blocks[0]).toMatchObject({ trialCount: 1 })
    expect(plan.blocks.slice(1).every((block) => block.trialCount === 10)).toBe(true)
    expect(plan.trials[0]?.warmup).toBe(true)
    expect(plan.trials.slice(1).every((trial) => !trial.warmup && trial.targets.length === 3)).toBe(true)
    expect(plan.estimatedSeconds).toBe(186)
  })

  it('spreads targets on both sides with a seeded activation order', () => {
    for (const trial of plan.trials) {
      expect(trial.targets).toHaveLength(3)
      expect(trial.targets.some((target) => target.yawOffsetDeg > 0)).toBe(true)
      expect(trial.targets.some((target) => target.yawOffsetDeg < 0)).toBe(true)
      expect(new Set(trial.targets.map((target) => target.yawOffsetDeg)).size).toBe(3)
      expect(trial.targets.every((target) => target.radiusDeg > 0)).toBe(true)
    }
  })

  it('is deterministic per seed', () => {
    expect(buildSwitchingPlan(SEED)).toEqual(plan)
    expect(JSON.stringify(buildSwitchingPlan(SEED + 1))).not.toBe(JSON.stringify(plan))
  })

  it('rejects an invalid seed', () => {
    expect(() => buildSwitchingPlan(-1)).toThrow(/seed/)
    expect(() => buildSwitchingPlan(1.5)).toThrow(/seed/)
  })
})

describe('SwitchingRunner', () => {
  it('records trials, gates block feedback and aggregates', () => {
    const runner = new SwitchingRunner({ seed: SEED })
    expect(() => runner.blockSummary(0)).toThrow(/not finished/)
    expect(runner.currentTrial?.warmup).toBe(true)
    runner.beginTrial()
    const spec = runner.currentTrial
    if (spec === null) throw new Error('expected a trial')
    const metrics = {
      targetCount: 3,
      hits: 3,
      headshots: 2,
      hitRatePct: 100,
      headshotRatePct: (2 / 3) * 100,
      completionTimeMs: 900,
      initialAcquisitionMs: 100,
      meanTransferMs: 200,
      meanReacquisitionMs: 150,
      transferCostsMs: [200, 200],
      reacquisitionTimesMs: [100, 150, 200]
    }
    runner.completeTrial(metrics, SENSOR, false)
    expect(runner.blockSummary(0).trials).toBe(1)
    expect(() => runner.blockSummary(99)).toThrow(/unknown block/)
    expect(() => runner.beginTrial()).not.toThrow()
    expect(() => runner.tick(-1)).toThrow(/deltaMs/)
    expect(() => new SwitchingRunner({ seed: -1 })).toThrow(/seed/)
    expect(() => new SwitchingRunner({ seed: SEED, sessionLimitMinutes: 0 })).toThrow(/sessionLimitMinutes/)
  })

  it('round-trips a snapshot and rejects corruption', () => {
    const runner = new SwitchingRunner({ seed: SEED })
    runner.beginTrial()
    const spec = runner.currentTrial
    if (spec === null) throw new Error('expected a trial')
    runner.completeTrial(
      {
        targetCount: 3,
        hits: 2,
        headshots: 0,
        hitRatePct: (2 / 3) * 100,
        headshotRatePct: 0,
        completionTimeMs: null,
        initialAcquisitionMs: 100,
        meanTransferMs: 200,
        meanReacquisitionMs: null,
        transferCostsMs: [200],
        reacquisitionTimesMs: [100]
      },
      SENSOR,
      true
    )
    runner.tick(3000)
    runner.pause()
    const snapshot = JSON.parse(JSON.stringify(runner.snapshot())) as ReturnType<SwitchingRunner['snapshot']>
    const restored = SwitchingRunner.fromSnapshot(snapshot)
    expect(restored.completedTrials).toBe(1)
    expect(restored.elapsedMs).toBe(3000)
    expect(restored.isPaused).toBe(true)
    expect(() => SwitchingRunner.fromSnapshot({ ...snapshot, version: 2 as never })).toThrow(/version/)
    expect(() => SwitchingRunner.fromSnapshot({ ...snapshot, plan: { ...snapshot.plan, seed: 7 } })).toThrow(/plan/)
    expect(() => SwitchingRunner.fromSnapshot({ ...snapshot, elapsedMs: -1 })).toThrow(/elapsedMs/)
    expect(() => SwitchingRunner.fromSnapshot({ ...snapshot, records: [{ ...snapshot.records[0]!, index: 4 }] })).toThrow(
      /index/
    )
    expect(() =>
      SwitchingRunner.fromSnapshot({
        ...snapshot,
        records: [{ ...snapshot.records[0]!, spec: { ...snapshot.records[0]!.spec, index: 4 } }]
      })
    ).toThrow(/spec index/)
  })
})

describe('SwitchingSession', () => {
  function playAll(): SwitchingSession {
    const session = new SwitchingSession({ seed: SEED })
    let t = 1000
    while (!session.progress().complete) {
      const active = session.beginTrial(t)
      if (active === null) break
      for (let targetIndex = 0; targetIndex < active.spec.targets.length; targetIndex++) {
        session.sample(t + 10, active.spec.targets[targetIndex]!.yawOffsetDeg, active.spec.targets[targetIndex]!.pitchOffsetDeg)
        session.shot(t + 20, targetIndex, { hit: true, headshot: targetIndex === 0, bodyshot: false }, SENSOR)
      }
      if (session.phase === 'block-result') session.acknowledgeBlock()
      t += 7000
    }
    return session
  }

  it('runs all switching trials and summarizes hits and transfer time', () => {
    const session = playAll()
    expect(session.phase).toBe('complete')
    expect(session.progress()).toEqual({ completedTrials: 31, totalTrials: 31, complete: true })
    const summary = session.overallSummary()
    expect(summary.trials).toBe(31)
    expect(summary.hits).toBe(93)
    expect(summary.hitRatePct).toBe(100)
    expect(summary.meanTransferMs).toBe(0)
    expect(session.lastBlockSummary()).toBeNull()
  })

  it('records a timeout when the trial limit expires with targets alive', () => {
    const session = new SwitchingSession({ seed: SEED })
    const active = session.beginTrial(1000)
    if (active === null) throw new Error('expected a trial')
    session.sample(1002, 0, 0)
    expect(session.sweep(active.endTMs - 1, SENSOR)).toBeNull()
    const record = session.sweep(active.endTMs, SENSOR)
    expect(record?.timedOut).toBe(true)
    expect(record?.metrics.hits).toBe(0)
    expect(record?.metrics.completionTimeMs).toBeNull()
    expect(session.phase).toBe('block-result')
  })

  it('aborts on pause, resumes the same trial, and snapshots at boundaries', () => {
    const session = new SwitchingSession({ seed: SEED })
    const active = session.beginTrial(1000)
    expect(() => session.snapshot()).toThrow(/mid-trial/)
    session.pause()
    expect(session.phase).toBe('paused')
    expect(session.activeTrial).toBeNull()
    const snapshot = JSON.parse(JSON.stringify(session.snapshot())) as SwitchingSessionSnapshot
    const restored = SwitchingSession.fromSnapshot(snapshot)
    expect(restored.phase).toBe('paused')
    restored.resume()
    const replay = restored.beginTrial(5000)
    expect(replay?.spec.index).toBe(active?.spec.index)
    expect(() => SwitchingSession.fromSnapshot({ ...snapshot, version: 2 as never })).toThrow(/version/)
    expect(() => SwitchingSession.fromSnapshot({ ...snapshot, sessionElapsedMs: -1 })).toThrow(/sessionElapsedMs/)
  })

  it('ends at the session cap', () => {
    const session = new SwitchingSession({ seed: SEED, sessionLimitMinutes: 0.01 })
    session.tick(60_000)
    expect(session.beginTrial(1000)).toBeNull()
    expect(session.phase).toBe('limit')
    expect(() => session.beginTrial(1000)).toThrow(/time limit/)
  })
})
