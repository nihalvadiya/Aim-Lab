import { describe, expect, it } from 'vitest'
import { FRONT_FACING_OFFSET_LIMIT_DEG } from '../../core/stages'
import {
  PEEK6_CONFIG,
  PEEK7_CONFIG,
  PeekRunner,
  PeekSession,
  buildPeekPlan,
  configForPeekStage,
  validatePeekConfig,
  type PeekConfig,
  type PeekSessionSnapshot
} from '../../src/sim/peekRunner'

const SENSOR = { peakIps: 120, sensorExceedsGuard: false }

function shotAt(session: PeekSession, atMs: number, targetYaw: number, hit = true): boolean {
  const active = session.activeTrial
  if (active === null) throw new Error('no active trial')
  session.sample(atMs, 0, active.spec.spawnPitchDeg)
  session.sample(atMs, targetYaw / 2, active.spec.spawnPitchDeg)
  const record = session.shot(
    atMs,
    {
      yawDeg: targetYaw,
      pitchDeg: active.spec.spawnPitchDeg,
      hit,
      headshot: hit,
      bodyshot: false
    },
    { stopped: true, playerSpeedMps: 0, scoped: false, scopeReady: false, scopeHeldMs: 0 },
    SENSOR
  )
  return record !== null
}

describe('peek plan', () => {
  it('builds Stage 6 blocks, balanced directions and signed spread offsets', () => {
    const plan = buildPeekPlan(1234, PEEK6_CONFIG)
    expect(plan.trials).toHaveLength(41)
    expect(plan.blocks.map((block) => block.trialCount)).toEqual([1, 10, 10, 10, 10])
    expect(plan.trials.filter((trial) => trial.warmup)).toHaveLength(1)
    for (const block of plan.blocks.slice(1)) {
      const trials = plan.trials.slice(block.firstTrialIndex, block.firstTrialIndex + block.trialCount)
      expect(trials.filter((trial) => trial.direction === 'right')).toHaveLength(5)
      expect(trials.filter((trial) => trial.direction === 'left')).toHaveLength(5)
      for (const trial of trials) {
        expect(Math.sign(trial.targetYawOffsetDeg)).toBe(trial.direction === 'right' ? 1 : -1)
        expect(PEEK6_CONFIG.stage.offsetsDeg).toContain(Math.abs(trial.targetYawOffsetDeg))
      }
      for (let i = 1; i < trials.length; i++) {
        expect(trials[i]?.targetYawOffsetDeg).not.toBe(trials[i - 1]?.targetYawOffsetDeg)
      }
    }
    expect(plan.estimatedSeconds).toBeGreaterThan(30)
  })

  it('is deterministic for a seed and varies by seed', () => {
    expect(buildPeekPlan(7, PEEK6_CONFIG)).toEqual(buildPeekPlan(7, PEEK6_CONFIG))
    expect(buildPeekPlan(7, PEEK6_CONFIG)).not.toEqual(buildPeekPlan(8, PEEK6_CONFIG))
  })

  it('builds the two Operator zoom conditions for Stage 7', () => {
    const plan = buildPeekPlan(42, PEEK7_CONFIG)
    expect(plan.trials).toHaveLength(21)
    expect(plan.trials.filter((trial) => !trial.warmup).map((trial) => trial.zoom)).toEqual([
      ...Array(10).fill(2.5),
      ...Array(10).fill(5)
    ])
    expect(configForPeekStage('stage7')).toBe(PEEK7_CONFIG)
    expect(configForPeekStage('stage6')).toBe(PEEK6_CONFIG)
  })

  it('rejects malformed configuration', () => {
    const bad = (patch: Partial<PeekConfig['stage']>): PeekConfig =>
      ({ ...PEEK6_CONFIG, stage: { ...PEEK6_CONFIG.stage, ...patch } }) as PeekConfig
    expect(() => validatePeekConfig(bad({ conditions: [] }))).toThrow(/conditions/)
    expect(() => validatePeekConfig(bad({ conditions: [PEEK6_CONFIG.stage.conditions[0]!, PEEK6_CONFIG.stage.conditions[0]!] }))).toThrow(
      /distinct/
    )
    expect(() => validatePeekConfig(bad({ offsetsDeg: [] }))).toThrow(/offsetsDeg/)
    expect(() => validatePeekConfig(bad({ offsetsDeg: [10, 10] }))).toThrow(/distinct/)
    expect(() => validatePeekConfig(bad({ offsetsDeg: [FRONT_FACING_OFFSET_LIMIT_DEG] }))).toThrow(/forward spawn cone/)
    expect(() => validatePeekConfig(bad({ peekDelayMinMs: 900, peekDelayMaxMs: 100 }))).toThrow(/must not precede/)
    expect(() => validatePeekConfig(bad({ trialsPerCondition: 0 }))).toThrow(/trialsPerCondition/)
    expect(() => validatePeekConfig(bad({ targetScale: 3 }))).toThrow(/targetScale/)
    expect(() => validatePeekConfig(bad({ id: 'stage7', conditions: [{ key: 'x', label: 'x', weapon: 'Phantom' }] }))).toThrow(
      /zoom/
    )
    expect(() => validatePeekConfig(bad({ conditions: [{ key: 'x', label: 'x', weapon: 'NotAWeapon' }] }))).toThrow(/unknown weapon/)
    expect(() => validatePeekConfig({ ...PEEK6_CONFIG, blockCapSeconds: 1 })).toThrow(/blockCapSeconds/)
  })
})

describe('peek session', () => {
  it('captures one shot, flick metrics and a stopped tag', () => {
    const session = new PeekSession({ seed: 99, config: PEEK6_CONFIG })
    const active = session.beginTrial(1000)
    expect(active).not.toBeNull()
    if (active === null) return
    session.sample(active.appearTMs - 1, 50, 0)
    session.sample(active.appearTMs + 20, 0, active.spec.spawnPitchDeg)
    session.sample(active.appearTMs + 120, active.spec.targetYawOffsetDeg / 2, active.spec.spawnPitchDeg)
    const record = session.shot(
      active.appearTMs + 200,
      {
        yawDeg: active.spec.targetYawOffsetDeg,
        pitchDeg: active.spec.spawnPitchDeg,
        hit: true,
        headshot: true,
        bodyshot: false
      },
      { stopped: true, playerSpeedMps: 0, scoped: false, scopeReady: false, scopeHeldMs: 0 },
      SENSOR
    )
    expect(record).not.toBeNull()
    if (record === null) return
    expect(record.metrics).not.toBeNull()
    expect(record.metrics?.hit).toBe(true)
    expect(record.metrics?.headshot).toBe(true)
    expect(record.metrics?.reactionTimeMs).toBe(120)
    expect(record.stoppedAtShot).toBe(true)
    expect(record.spec.weapon).toBe('Phantom')
    expect(session.phase).toBe('block-result') // the single warm-up trial is its own block
    expect(session.completedTrials).toBe(1)
  })

  it('ends the trial at the response window with a timeout record', () => {
    const session = new PeekSession({ seed: 5, config: PEEK6_CONFIG })
    const active = session.beginTrial(0)
    if (active === null) throw new Error('expected trial')
    expect(session.sweep(active.endTMs - 1, SENSOR)).toBeNull()
    const record = session.sweep(active.endTMs, SENSOR)
    expect(record?.timedOut).toBe(true)
    expect(record?.metrics).toBeNull()
    expect(session.phase).toBe('block-result')
  })

  it('advances to a block card after the warm-up and resumes', () => {
    const session = new PeekSession({ seed: 5, config: PEEK6_CONFIG })
    const active = session.beginTrial(0)
    if (active === null) throw new Error('expected trial')
    expect(shotAt(session, active.appearTMs + 100, active.spec.targetYawOffsetDeg)).toBe(true)
    expect(session.phase).toBe('block-result')
    const block = session.lastBlockSummary()
    expect(block?.blockIndex).toBe(0)
    expect(block?.hits).toBe(1)
    expect(() => session.beginTrial(2000)).toThrow(/acknowledge/)
    session.acknowledgeBlock()
    expect(session.phase).toBe('aiming')
    expect(session.beginTrial(3000)?.spec.blockIndex).toBe(1)
  })

  it('records scoped state and aggregates per weapon', () => {
    const session = new PeekSession({ seed: 5, config: PEEK7_CONFIG })
    const active = session.beginTrial(0)
    if (active === null) throw new Error('expected trial')
    const record = session.shot(
      active.appearTMs + 400,
      {
        yawDeg: active.spec.targetYawOffsetDeg,
        pitchDeg: active.spec.spawnPitchDeg,
        hit: true,
        headshot: true,
        bodyshot: false
      },
      { stopped: true, playerSpeedMps: 0, scoped: true, scopeReady: true, scopeHeldMs: 400 },
      SENSOR
    )
    expect(record?.scoped).toBe(true)
    expect(record?.scopeReady).toBe(true)
    expect(record?.scopeHeldMs).toBe(400)
    session.acknowledgeBlock()
    const next = session.beginTrial(2000)
    if (next !== null) {
      session.sample(next.appearTMs + 10, 0, next.spec.spawnPitchDeg)
      session.sample(next.appearTMs + 80, next.spec.targetYawOffsetDeg, next.spec.spawnPitchDeg)
      session.shot(
        next.appearTMs + 120,
        {
          yawDeg: next.spec.targetYawOffsetDeg,
          pitchDeg: next.spec.spawnPitchDeg,
          hit: true,
          headshot: false,
          bodyshot: true
        },
        { stopped: false, playerSpeedMps: 6, scoped: true, scopeReady: true, scopeHeldMs: 120 },
        SENSOR
      )
    }
    const summaries = session.conditionSummaries()
    expect(summaries[0]?.conditionKey).toBe('operator-2.5')
    expect(summaries[0]?.valid).toBe(2)
    expect(summaries[0]?.hits).toBe(2)
    expect(summaries[0]?.headshots).toBe(1)
    expect(summaries[0]?.stoppedShotPct).toBe(50)
    expect(summaries[0]?.scopedReadyPct).toBe(100)
  })

  it('round-trips a paused snapshot and rejects a mismatched config', () => {
    const session = new PeekSession({ seed: 11, config: PEEK6_CONFIG })
    const active = session.beginTrial(0)
    if (active === null) throw new Error('expected trial')
    shotAt(session, active.appearTMs + 100, active.spec.targetYawOffsetDeg)
    session.acknowledgeBlock()
    const next = session.beginTrial(2000)
    if (next === null) throw new Error('expected next trial')
    session.sample(next.appearTMs + 20, 0, next.spec.spawnPitchDeg)
    session.sample(next.appearTMs + 80, next.spec.targetYawOffsetDeg / 2, next.spec.spawnPitchDeg)
    session.shot(
      next.appearTMs + 100,
      {
        yawDeg: next.spec.targetYawOffsetDeg,
        pitchDeg: next.spec.spawnPitchDeg,
        hit: false,
        headshot: false,
        bodyshot: false
      },
      { stopped: false, playerSpeedMps: 3, scoped: false, scopeReady: false, scopeHeldMs: 0 },
      SENSOR
    )
    session.pause()
    const snapshot = session.snapshot()
    expect(snapshot.paused).toBe(true)
    const restored = PeekSession.fromSnapshot(snapshot as PeekSessionSnapshot, PEEK6_CONFIG)
    expect(restored.isPaused).toBe(true)
    expect(restored.completedTrials).toBe(2)
    restored.resume()
    expect(restored.phase).toBe('aiming')
    expect(() => PeekSession.fromSnapshot(snapshot, PEEK7_CONFIG)).toThrow()
  })

  it('caps the session and refuses another trial', () => {
    const session = new PeekSession({ seed: 3, config: PEEK6_CONFIG, sessionLimitMinutes: 0.01 })
    session.beginTrial(0)
    session.tick(1000)
    expect(session.sessionExpired).toBe(true)
    expect(session.sessionRemainingMs).toBe(0)
    session.pause()
    session.resume()
    expect(session.beginTrial(2000)).toBeNull()
    expect(session.phase).toBe('limit')
  })

  it('validates seeds and snapshot indexes', () => {
    expect(() => new PeekRunner({ seed: -1, config: PEEK6_CONFIG })).toThrow(/seed/)
    expect(() => new PeekRunner({ seed: 1, config: PEEK6_CONFIG, sessionLimitMinutes: 0 })).toThrow(/sessionLimitMinutes/)
    const runner = new PeekRunner({ seed: 1, config: PEEK6_CONFIG })
    expect(runner.currentTrial?.index).toBe(0)
    expect(runner.totalTrials).toBe(41)
    expect(() => runner.blockSummary(0)).toThrow(/not finished/)
    const snapshot = runner.snapshot()
    const broken = { ...snapshot, records: [{ ...snapshot.records[0]! }] } as typeof snapshot
    expect(() => PeekRunner.fromSnapshot(broken, PEEK6_CONFIG)).toThrow(/index mismatch/)
  })
})
