/**
 * Stage session tests (PART B 6/7/8 + C E7/E11/E16).
 *
 * The session controller is driven entirely by explicit timestamps, so every
 * test simulates a mouse path the same way a real player would produce one:
 * reaction, a ballistic move to the target, then a click. Metrics themselves
 * are covered by tests/core/flick.spec.ts — these tests assert the session
 * wiring: capture, timeout, block gating, pause, cap and resume.
 */
import { describe, expect, it } from 'vitest'
import { STAGES_CONFIG, stageSpawnPitchDeg } from '../../core/stages'
import { StageSession, type StageSessionSnapshot, type TrialSensorVerdict } from '../../src/sim/stageSession'
import type { StageTrialRecord } from '../../src/sim/stageRunner'

const SEED = 1509
const TIMEOUT_MS = STAGES_CONFIG.pacing.trialTimeoutSeconds * 1000
const beforeHoldMs = 100

interface TrialPath {
  readonly reactMs?: number
  readonly moveMs?: number
  readonly clickYawOffsetDeg?: number
  readonly clickPitchOffsetDeg?: number
  readonly sensor?: TrialSensorVerdict
}

/** Simulate one aimed trial and return its record. */
function playTrial(session: StageSession, spawnTMs: number, path: TrialPath = {}): StageTrialRecord {
  const active = session.beginTrial(spawnTMs)
  if (active === null) throw new Error('session time limit reached during the test')
  const react = path.reactMs ?? 200
  const moveMs = path.moveMs ?? 100
  const steps = 10
  for (let i = 1; i <= steps; i++) {
    const f = i / steps
    session.sample(
      spawnTMs + react + (moveMs * i) / steps,
      active.targetYawOffsetDeg * f,
      active.targetPitchOffsetDeg * f
    )
  }
  return session.click(
    spawnTMs + react + moveMs + 20,
    active.targetYawOffsetDeg + (path.clickYawOffsetDeg ?? 0),
    active.targetPitchOffsetDeg + (path.clickPitchOffsetDeg ?? 0),
    { hit: true, headshot: true, bodyshot: false },
    path.sensor ?? { peakIps: 100, sensorExceedsGuard: false }
  )
}

/** Play trials back-to-back with a generous 2 s pacing until `count` records exist. */
function playTrials(session: StageSession, count: number, startTMs = 0): StageTrialRecord[] {
  const records: StageTrialRecord[] = []
  for (let i = 0; i < count; i++) records.push(playTrial(session, startTMs + i * 2000))
  return records
}

describe('StageSession construction', () => {
  it('validates the stage list, seed and session limit', () => {
    expect(() => new StageSession({ stages: [], seed: SEED })).toThrow(/at least one stage/)
    expect(() => new StageSession({ stages: ['stage1', 'stage1'], seed: SEED })).toThrow(/twice/)
    expect(() => new StageSession({ stages: ['stage1'], seed: -1 })).toThrow(/unsigned 32-bit/)
    expect(() => new StageSession({ stages: ['stage1'], seed: SEED, sessionLimitMinutes: 0 })).toThrow(/sessionLimit/)
    expect(() => new StageSession({ stages: ['stage1'], seed: 1 })).not.toThrow()
  })

  it('starts ready with the first stage current', () => {
    const session = new StageSession({ stages: ['warmup', 'stage1'], seed: SEED })
    expect(session.phase).toBe('ready')
    expect(session.currentStageId).toBe('warmup')
    expect(session.scoredStageId).toBe('stage1')
    expect(session.progress()).toEqual({ completedTrials: 0, totalTrials: 12 + 240, complete: false })
    expect(session.conditionSummary()).toBeNull()
  })
})

describe('trial capture and metrics', () => {
  it('derives metrics from the recorded samples', () => {
    const session = new StageSession({ stages: ['stage1'], seed: SEED })
    const record = playTrial(session, 1000)
    expect(record.index).toBe(0)
    expect(record.exclusion).toBeNull()
    expect(record.metrics).not.toBeNull()
    const metrics = record.metrics!
    expect(metrics.intendedAngleDeg).toBe(record.spec.targetYawOffsetDeg)
    expect(metrics.timeToClickMs).toBeCloseTo(320, 6)
    // Onset is the first sample whose backward-looking speed clears 20 deg/s.
    // The fixture ramps linearly in 10 ms steps starting 200 ms after spawn,
    // and the spawn snapshot sits at spawn time, so the first ramp sample
    // averages the whole reaction interval (0.1 x offset / 0.21 s). For the
    // smaller Stage 1 buckets that is just under 20 deg/s and onset lands one
    // sample later; a large bucket clears it immediately. Both are correct
    // wiring — what this test must pin is that onset is found within one
    // sample of movement start, not which bucket the seeded shuffle picks.
    expect(metrics.reactionTimeMs).toBeGreaterThanOrEqual(210)
    expect(metrics.reactionTimeMs).toBeLessThanOrEqual(220)
    expect(metrics.ballisticErrorDeg).toBeCloseTo(0, 6)
    expect(metrics.endpointErrorDegX).toBeCloseTo(0, 6)
    expect(metrics.hit).toBe(true)
    expect(metrics.headshot).toBe(true)
    expect(metrics.movementObserved).toBe(true)
    expect(record.peakIps).toBe(100)
  })

  it('reports endpoint error separately from ballistic error', () => {
    const session = new StageSession({ stages: ['stage1'], seed: SEED })
    const active = session.beginTrial(0)!
    const spec = active.spec
    // Move, arrive exactly on the target, hold still for 50 ms (a sustained
    // stop), then click half a head-radius to the right of centre.
    for (let i = 1; i <= 6; i++) {
      const f = i / 6
      session.sample((beforeHoldMs * i) / 6, active.targetYawOffsetDeg * f, active.targetPitchOffsetDeg * f)
    }
    for (let i = 1; i <= 5; i++) {
      session.sample(beforeHoldMs + 10 * i, active.targetYawOffsetDeg, active.targetPitchOffsetDeg)
    }
    const clickTMs = beforeHoldMs + 60
    const record = session.click(
      clickTMs,
      active.targetYawOffsetDeg + spec.targetRadiusDeg * 0.5,
      active.targetPitchOffsetDeg,
      { hit: true, headshot: true, bodyshot: false },
      { peakIps: 10, sensorExceedsGuard: false }
    )
    expect(record.metrics?.ballisticErrorDeg).toBeCloseTo(0, 6)
    expect(record.metrics?.endpointErrorRadiiX).toBeCloseTo(0.5, 6)
  })

  it('keeps the rendered head grounded while jittering the spawn view', () => {
    const session = new StageSession({ stages: ['stage2'], seed: SEED })
    const active = session.beginTrial(0)!
    // 1.55 m head centre at scale 0.75, 1.65 m eye, 40 m away. The plan's
    // pitch jitter moves the SPAWN crosshair, not the body, so the target's
    // elevation relative to spawn (spawn + targetOffset) is exactly the
    // grounded head pitch and the body never leaves the floor.
    const groundPitch = stageSpawnPitchDeg(40, 1)
    expect(active.spawnYawDeg).toBe(0)
    expect(active.targetPitchOffsetDeg).toBe(-active.spec.targetPitchOffsetDeg)
    expect(Math.abs(active.targetPitchOffsetDeg)).toBeLessThanOrEqual(0.2)
    expect(active.spawnPitchDeg + active.targetPitchOffsetDeg).toBeCloseTo(groundPitch, 12)
    expect(active.spawnPitchDeg).toBeCloseTo(groundPitch + active.spec.targetPitchOffsetDeg, 12)
    expect(active.spawnPitchDeg).toBeLessThan(0)
  })

  it('records a sensor-saturated trial as excluded', () => {
    const session = new StageSession({ stages: ['stage1'], seed: SEED })
    const record = playTrial(session, 0, { sensor: { peakIps: 250, sensorExceedsGuard: true } })
    expect(record.exclusion).toBe('sensor-saturation')
  })

  it('ignores samples outside a trial and before the spawn', () => {
    const session = new StageSession({ stages: ['stage1'], seed: SEED })
    session.sample(0, 5, 0)
    const active = session.beginTrial(1000)!
    session.sample(900, 5, 0) // captured before the trial began
    session.sample(1010, active.spawnYawDeg, active.spawnPitchDeg)
    const record = session.click(
      1300,
      active.spawnYawDeg + active.targetYawOffsetDeg,
      active.spawnPitchDeg + active.targetPitchOffsetDeg,
      { hit: true, headshot: false, bodyshot: true },
      { peakIps: 10, sensorExceedsGuard: false }
    )
    expect(record.metrics?.reactionTimeMs).not.toBeNull()
    expect(record.metrics?.bodyshot).toBe(true)
    // One recorded sample: the 1010 one.
    expect(record.metrics?.timeToFirstArrivalMs).not.toBeNull()
  })

  it('rejects regressing sample timestamps and clicks without a trial', () => {
    const session = new StageSession({ stages: ['stage1'], seed: SEED })
    expect(() => session.click(0, 0, 0, { hit: false, headshot: false, bodyshot: false }, { peakIps: 0, sensorExceedsGuard: false })).toThrow(
      /no active trial/
    )
    expect(() => session.timeout()).toThrow(/no active trial/)
    session.beginTrial(1000)
    session.sample(1100, 0, 0)
    expect(() => session.sample(1050, 0, 0)).toThrow(/regress/)
  })
})

describe('timeouts (E11 no-response)', () => {
  it('expires exactly at the configured timeout and records no-response', () => {
    const session = new StageSession({ stages: ['stage1'], seed: SEED })
    session.beginTrial(0)
    expect(session.sweep(TIMEOUT_MS - 1)).toBeNull()
    const record = session.sweep(TIMEOUT_MS)
    expect(record?.exclusion).toBe('no-response')
    expect(record?.metrics).toBeNull()
    expect(record?.timeToClickMs).toBeNull()
    expect(session.activeTrial).toBeNull()
    expect(session.currentRunner.completedTrials).toBe(1)
    expect(session.phase).toBe('aiming')
  })

  it('does nothing when no trial is active', () => {
    const session = new StageSession({ stages: ['stage1'], seed: SEED })
    expect(session.sweep(10_000)).toBeNull()
  })
})

describe('block gating (B6: numbers only after the block)', () => {
  it('stops at the block boundary until acknowledged', () => {
    const session = new StageSession({ stages: ['stage1'], seed: SEED })
    playTrials(session, STAGES_CONFIG.pacing.blockCapSeconds / STAGES_CONFIG.pacing.trialSeconds)
    expect(session.phase).toBe('block-result')
    expect(session.lastBlockSummary()?.trials).toBe(60)
    expect(() => session.beginTrial(200_000)).toThrow(/acknowledge/)
    session.acknowledgeBlock()
    expect(session.phase).toBe('aiming')
    expect(session.lastBlockSummary()).toBeNull()
    expect(session.beginTrial(200_000)?.spec.index).toBe(60)
  })

  it('rejects an acknowledgement when no block is waiting', () => {
    const session = new StageSession({ stages: ['stage1'], seed: SEED })
    expect(() => session.acknowledgeBlock()).toThrow(/no block result/)
  })

  it('shows the warm-up block card and hands over to the scored stage', () => {
    const session = new StageSession({ stages: ['warmup', 'stage1'], seed: SEED })
    playTrials(session, 12)
    expect(session.phase).toBe('block-result')
    expect(session.currentStageId).toBe('warmup')
    const summary = session.lastBlockSummary()
    expect(summary?.trials).toBe(12)
    session.acknowledgeBlock()
    expect(session.phase).toBe('aiming')
    expect(session.currentStageId).toBe('stage1')
    expect(session.currentRunner.completedTrials).toBe(0)
    expect(session.currentRunner.records).toHaveLength(0)
    expect(session.beginTrial(30_000)?.spec.index).toBe(0)
  })

  it('completes the session after the last block of the last stage', () => {
    const session = new StageSession({ stages: ['warmup'], seed: SEED })
    playTrials(session, 12)
    expect(session.phase).toBe('block-result')
    session.acknowledgeBlock()
    expect(session.phase).toBe('complete')
    expect(session.progress().complete).toBe(true)
    expect(() => session.beginTrial(100_000)).toThrow(/complete/)
    expect(session.lastBlockSummary()).toBeNull()
  })
})

describe('pause and resume', () => {
  it('aborts an active trial and replays the same spec on resume', () => {
    const session = new StageSession({ stages: ['stage1'], seed: SEED })
    const first = session.beginTrial(0)!
    session.sample(100, 1, 0)
    session.pause()
    expect(session.phase).toBe('paused')
    expect(session.isPaused).toBe(true)
    expect(session.activeTrial).toBeNull()
    expect(() => session.beginTrial(200)).toThrow(/paused/)
    expect(() => session.click(300, 0, 0, { hit: false, headshot: false, bodyshot: false }, { peakIps: 0, sensorExceedsGuard: false })).toThrow(
      /paused/
    )
    // The paused clock does not move, and neither does the current run.
    session.tick(1000)
    expect(session.elapsedMs).toBe(0)
    session.resume()
    expect(session.phase).toBe('aiming')
    const replay = session.beginTrial(400)!
    expect(replay.spec.index).toBe(first.spec.index)
    expect(session.currentRunner.completedTrials).toBe(0)
  })

  it('keeps a block card pending across a pause', () => {
    const session = new StageSession({ stages: ['warmup'], seed: SEED })
    playTrials(session, 12)
    expect(session.phase).toBe('block-result')
    session.pause()
    expect(session.phase).toBe('paused')
    session.resume()
    expect(session.phase).toBe('block-result')
    expect(session.lastBlockSummary()?.trials).toBe(12)
  })

  it('ignores pause after the session is complete', () => {
    const session = new StageSession({ stages: ['warmup'], seed: SEED })
    playTrials(session, 12)
    session.acknowledgeBlock()
    session.pause()
    expect(session.phase).toBe('complete')
  })
})

describe('session clock and the cap (E7/E16)', () => {
  it('counts session time across stages, clamped per tick', () => {
    const session = new StageSession({ stages: ['warmup', 'stage1'], seed: SEED })
    for (let i = 0; i < 15; i++) session.tick(60_000)
    expect(session.elapsedMs).toBe(15 * 60_000)
    session.tick(60_000_000)
    expect(session.elapsedMs).toBe(16 * 60_000)
    expect(session.sessionRemainingMs).toBe(9 * 60_000)
    expect(() => session.tick(-1)).toThrow(/non-negative finite/)
  })

  it('stops starting trials at the cap and reports the limit phase', () => {
    const session = new StageSession({ stages: ['stage1'], seed: SEED, sessionLimitMinutes: 0.01 })
    session.tick(600)
    expect(session.sessionExpired).toBe(true)
    expect(session.beginTrial(1000)).toBeNull()
    expect(session.phase).toBe('limit')
    expect(() => session.beginTrial(2000)).toThrow(/time limit/)
    session.tick(1000)
    expect(session.elapsedMs).toBe(1600)
  })

  it('does not tick a paused or complete session', () => {
    const session = new StageSession({ stages: ['warmup'], seed: SEED })
    session.pause()
    session.tick(1000)
    expect(session.elapsedMs).toBe(0)
    session.resume()
    playTrials(session, 12)
    session.acknowledgeBlock()
    session.tick(1000)
    expect(session.elapsedMs).toBe(0)
  })
})

describe('scored summary and solver inputs', () => {
  it('has no scored summary during the warm-up', () => {
    const session = new StageSession({ stages: ['warmup', 'stage1'], seed: SEED })
    playTrials(session, 12)
    expect(session.conditionSummary()).toBeNull()
  })

  it('summarises the scored stage after a full block', () => {
    const session = new StageSession({ stages: ['stage1'], seed: SEED })
    playTrials(session, 60)
    const summary = session.conditionSummary()
    expect(summary).not.toBeNull()
    expect(summary?.trials).toBe(60)
    expect(summary?.hits).toBe(60)
    expect(summary?.gains.pooled.n).toBe(60)
    expect(summary?.composite).not.toBeNull()
  })
})

describe('snapshot and resume (B2)', () => {
  it('round-trips a mid-session snapshot without changing the next trial', () => {
    const session = new StageSession({ stages: ['warmup', 'stage1'], seed: SEED })
    playTrials(session, 5)
    session.tick(9000)
    const snapshot = session.snapshot()
    const restored = StageSession.fromSnapshot(JSON.parse(JSON.stringify(snapshot)) as StageSessionSnapshot)
    expect(restored.phase).toBe(session.phase)
    expect(restored.elapsedMs).toBe(9000)
    expect(restored.progress()).toEqual(session.progress())
    expect(restored.activeTrial).toBeNull()
    expect(restored.currentRunner.records).toEqual(session.currentRunner.records)
    const next = restored.beginTrial(10_000)
    expect(next?.spec).toEqual(session.beginTrial(10_000)?.spec)
  })

  it('restores a paused session as paused', () => {
    const session = new StageSession({ stages: ['stage1'], seed: SEED })
    playTrials(session, 2)
    session.pause()
    const restored = StageSession.fromSnapshot(session.snapshot())
    expect(restored.phase).toBe('paused')
    restored.resume()
    expect(restored.phase).toBe('aiming')
    expect(restored.beginTrial(5000)?.spec.index).toBe(2)
  })

  it('refuses a mid-trial snapshot', () => {
    const session = new StageSession({ stages: ['stage1'], seed: SEED })
    session.beginTrial(0)
    expect(() => session.snapshot()).toThrow(/mid-trial/)
  })

  it('rejects tampered session snapshots', () => {
    const session = new StageSession({ stages: ['warmup', 'stage1'], seed: SEED })
    playTrials(session, 2)
    const snapshot = session.snapshot()
    expect(() => StageSession.fromSnapshot({ ...snapshot, version: 2 as never })).toThrow(/version/)
    expect(() => StageSession.fromSnapshot({ ...snapshot, stageIds: [] })).toThrow(/no stages/)
    expect(() => StageSession.fromSnapshot({ ...snapshot, runnerIndex: 5 })).toThrow(/runnerIndex/)
    expect(() => StageSession.fromSnapshot({ ...snapshot, sessionElapsedMs: -1 })).toThrow(/sessionElapsedMs/)
    expect(() =>
      StageSession.fromSnapshot({ ...snapshot, runners: [snapshot.runners[1]!, snapshot.runners[0]!] })
    ).toThrow(/does not match its stage/)
    expect(() => StageSession.fromSnapshot({ ...snapshot, runners: [snapshot.runners[0]!] })).toThrow(/runner count/)
  })

  it('restores the scored stage summary identically', () => {
    const session = new StageSession({ stages: ['stage1'], seed: SEED })
    playTrials(session, 60)
    const restored = StageSession.fromSnapshot(session.snapshot())
    expect(restored.conditionSummary()).toEqual(session.conditionSummary())
    expect(restored.phase).toBe('block-result')
    restored.acknowledgeBlock()
    expect(restored.beginTrial(120_000)?.spec.index).toBe(60)
  })
})
