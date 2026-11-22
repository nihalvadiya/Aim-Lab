/**
 * Stage run planning and state-machine tests (PART B 6 trial design rules,
 * B7/B8, C E7/E11/E16).
 *
 * The plan tests assert the spec's structural rules directly: 240 scored
 * trials, 90-second blocks, left/right and near/far counterbalanced per
 * block, no repeated target position, seeded reproducibility, and a separate
 * 12-trial unscored warm-up. The runner tests cover the E11 exclusions, block
 * gating, the session cap, pause/resume, snapshots and the solver inputs.
 */
import { describe, expect, it } from 'vitest'
import type { FlickTrialMetrics } from '../../core/flick'
import {
  StageRunner,
  buildStagePlan,
  type StagePlan,
  type StageTrialRecord,
  type StageTrialSpec
} from '../../src/sim/stageRunner'

const SEED = 1509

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

function signedKey(spec: StageTrialSpec): string {
  return `${spec.direction}:${spec.offsetDeg}`
}

function play(runner: StageRunner, gain = 0, patch: Partial<FlickTrialMetrics> = {}): StageTrialRecord {
  const spec = runner.beginTrial()
  const error = gain === 0 ? 0 : gain * spec.offsetDeg
  return runner.completeTrial({
    metrics: metrics({
      intendedAngleDeg: spec.targetYawOffsetDeg,
      ballisticErrorDeg: error,
      ...patch
    }),
    peakIps: 100,
    sensorExceedsGuard: false
  })
}

function playWithErrorRadii(runner: StageRunner, radii: number, patch: Partial<FlickTrialMetrics> = {}): void {
  const spec = runner.beginTrial()
  runner.completeTrial({
    metrics: metrics({ ballisticErrorDeg: radii * spec.targetRadiusDeg, ...patch }),
    peakIps: 100,
    sensorExceedsGuard: false
  })
}

function assertNoConsecutiveRepeat(plan: StagePlan): void {
  for (let i = 1; i < plan.trials.length; i++) {
    expect(signedKey(plan.trials[i] as StageTrialSpec)).not.toBe(signedKey(plan.trials[i - 1] as StageTrialSpec))
  }
}

function cellCounts(plan: StagePlan, blockIndex: number): Map<string, number> {
  const counts = new Map<string, number>()
  for (const spec of plan.trials.filter((t) => t.blockIndex === blockIndex)) {
    const key = signedKey(spec)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return counts
}

describe('buildStagePlan (B6 trial design rules, E7)', () => {
  it('builds the Stage 1 schedule the spec fixes', () => {
    const plan = buildStagePlan('stage1', SEED)
    expect(plan.warmup).toBe(false)
    expect(plan.trials).toHaveLength(240)
    expect(plan.blocks.map((b) => b.trialCount)).toEqual([60, 60, 60, 60])
    expect(plan.estimatedSeconds).toBe(360)
    expect(plan.analysis.stopSpeedDegPerSec).toBe(15)
    expect(plan.trials[0]?.distanceM).toBe(25)
    expect(plan.trials[0]?.targetScale).toBe(1)
    expect(plan.trials[0]?.targetRadiusDeg).toBeCloseTo((Math.atan(0.15 / 25) * 180) / Math.PI, 12)
  })

  it('builds the Stage 2 schedule the spec fixes', () => {
    const plan = buildStagePlan('stage2', SEED)
    expect(plan.trials).toHaveLength(240)
    expect(plan.blocks.map((b) => b.trialCount)).toEqual([60, 60, 60, 60])
    expect(plan.trials[0]?.distanceM).toBe(40)
    expect(plan.trials[0]?.targetScale).toBe(1)
    expect(plan.trials[0]?.targetRadiusDeg).toBeCloseTo((Math.atan(0.15 / 40) * 180) / Math.PI, 12)
    expect(plan.analysis.onsetSpeedDegPerSec).toBe(5)
  })

  it('builds one unscored 12-trial warm-up block', () => {
    const plan = buildStagePlan('warmup', SEED)
    expect(plan.warmup).toBe(true)
    expect(plan.trials).toHaveLength(12)
    expect(plan.blocks).toHaveLength(1)
    expect(plan.blocks[0]?.trialCount).toBe(12)
    expect(plan.estimatedSeconds).toBe(18)
    for (const trial of plan.trials) expect(trial.warmup).toBe(true)
    const keys = new Set(plan.trials.map(signedKey))
    expect(keys.size).toBe(12)
  })

  it('counterbalances left/right and every offset in every block', () => {
    for (const stageId of ['stage1', 'stage2'] as const) {
      const plan = buildStagePlan(stageId, SEED)
      for (const block of plan.blocks) {
        const counts = cellCounts(plan, block.index)
        expect(counts.size).toBe(12)
        for (const count of counts.values()) expect(count).toBe(5)
        let left = 0
        for (const spec of plan.trials.filter((t) => t.blockIndex === block.index)) {
          if (spec.direction === 'left') left++
        }
        expect(left).toBe(30)
      }
    }
  })

  it('never repeats the same signed target position, including block edges', () => {
    for (const stageId of ['stage1', 'stage2', 'warmup'] as const) {
      assertNoConsecutiveRepeat(buildStagePlan(stageId, SEED))
    }
    for (let seed = 0; seed < 20; seed++) {
      assertNoConsecutiveRepeat(buildStagePlan('stage1', seed))
    }
  })

  it('keeps the pitch jitter inside the stage bound', () => {
    const stage1 = buildStagePlan('stage1', SEED)
    for (const trial of stage1.trials) expect(Math.abs(trial.targetPitchOffsetDeg)).toBeLessThanOrEqual(0.5)
    const stage2 = buildStagePlan('stage2', SEED)
    for (const trial of stage2.trials) expect(Math.abs(trial.targetPitchOffsetDeg)).toBeLessThanOrEqual(0.2)
    // Jitter actually varies rather than collapsing to zero.
    expect(new Set(stage1.trials.map((t) => t.targetPitchOffsetDeg)).size).toBeGreaterThan(10)
  })

  it('signs the target offset by direction', () => {
    const plan = buildStagePlan('stage1', SEED)
    for (const trial of plan.trials) {
      expect(Math.abs(trial.targetYawOffsetDeg)).toBe(trial.offsetDeg)
      expect(Math.sign(trial.targetYawOffsetDeg)).toBe(trial.direction === 'right' ? 1 : -1)
    }
  })

  it('is deterministic per seed and varies across seeds', () => {
    expect(buildStagePlan('stage1', SEED)).toEqual(buildStagePlan('stage1', SEED))
    const order = (seed: number): string[] =>
      buildStagePlan('stage1', seed).trials.map((t) => `${t.direction}:${t.offsetDeg}`)
    expect(order(SEED)).not.toEqual(order(SEED + 1))
    // Jitter is seeded too, so the entire specification matches.
    expect(buildStagePlan('stage1', SEED).trials.map((t) => t.targetPitchOffsetDeg)).toEqual(
      buildStagePlan('stage1', SEED).trials.map((t) => t.targetPitchOffsetDeg)
    )
  })

  it('numbers trials contiguously and attributes blocks correctly', () => {
    const plan = buildStagePlan('stage1', SEED)
    plan.trials.forEach((trial, i) => {
      expect(trial.index).toBe(i)
      const block = plan.blocks[trial.blockIndex] as { firstTrialIndex: number; trialCount: number }
      expect(trial.blockTrialIndex).toBe(i - block.firstTrialIndex)
      expect(block.trialCount).toBe(60)
    })
  })

  it('validates the seed and stage id', () => {
    expect(() => buildStagePlan('stage1', -1)).toThrow(/unsigned 32-bit/)
    expect(() => buildStagePlan('stage1', 1.5)).toThrow(/unsigned 32-bit/)
    expect(() => buildStagePlan('stage1', 0x1_0000_0000)).toThrow(/unsigned 32-bit/)
    expect(() => buildStagePlan('stage3' as never, SEED)).toThrow(/unknown stage/)
  })
})

describe('StageRunner exclusions and progress (E11)', () => {
  it('records a clean trial and advances', () => {
    const runner = new StageRunner({ stageId: 'stage1', seed: SEED })
    expect(runner.completedTrials).toBe(0)
    expect(runner.currentTrial?.index).toBe(0)
    const record = play(runner, 0.05)
    expect(runner.completedTrials).toBe(1)
    expect(record.index).toBe(0)
    expect(record.exclusion).toBeNull()
    expect(record.metrics).not.toBeNull()
    expect(record.timeToClickMs).toBe(300)
    expect(record.peakIps).toBe(100)
    expect(runner.records).toHaveLength(1)
  })

  it('excludes a sensor-saturated trial', () => {
    const runner = new StageRunner({ stageId: 'stage1', seed: SEED })
    const spec = runner.beginTrial()
    const record = runner.completeTrial({
      metrics: metrics({ ballisticErrorDeg: 0.01 }),
      peakIps: 200,
      sensorExceedsGuard: true
    })
    expect(record.spec.index).toBe(spec.index)
    expect(record.exclusion).toBe('sensor-saturation')
  })

  it('excludes a mis-click before any movement inside 100 ms', () => {
    const runner = new StageRunner({ stageId: 'stage1', seed: SEED })
    play(runner, 0, { timeToClickMs: 100, movementObserved: false })
    expect(runner.records[0]?.exclusion).toBe('mis-click')
    play(runner, 0, { timeToClickMs: 101, movementObserved: false })
    expect(runner.records[1]?.exclusion).toBeNull()
    play(runner, 0, { timeToClickMs: 80, movementObserved: true })
    expect(runner.records[2]?.exclusion).toBeNull()
  })

  it('lets sensor saturation win over a simultaneous mis-click', () => {
    const runner = new StageRunner({ stageId: 'stage1', seed: SEED })
    const spec = runner.beginTrial()
    const record = runner.completeTrial({
      metrics: metrics({ timeToClickMs: 50, movementObserved: false }),
      peakIps: 300,
      sensorExceedsGuard: true
    })
    expect(record.spec.index).toBe(spec.index)
    expect(record.exclusion).toBe('sensor-saturation')
  })

  it('records a no-response timeout', () => {
    const runner = new StageRunner({ stageId: 'stage1', seed: SEED })
    const record = runner.timeoutTrial()
    expect(record.exclusion).toBe('no-response')
    expect(record.metrics).toBeNull()
    expect(record.timeToClickMs).toBeNull()
    expect(runner.completedTrials).toBe(1)
  })

  it('refuses a completion without a current trial', () => {
    const runner = new StageRunner({ stageId: 'warmup', seed: SEED })
    for (let i = 0; i < 12; i++) play(runner)
    expect(runner.isComplete).toBe(true)
    expect(() => play(runner)).toThrow(/complete/)
    expect(() => runner.timeoutTrial()).toThrow(/complete/)
  })

  it('validates submitted numbers', () => {
    const runner = new StageRunner({ stageId: 'warmup', seed: SEED })
    expect(() =>
      runner.completeTrial({ metrics: metrics({ timeToClickMs: -1 }), peakIps: 10, sensorExceedsGuard: false })
    ).toThrow(/timeToClickMs/)
    expect(() =>
      runner.completeTrial({ metrics: metrics(), peakIps: -1, sensorExceedsGuard: false })
    ).toThrow(/peakIps/)
    expect(() => runner.timeoutTrial({ peakIps: Number.NaN, sensorExceedsGuard: false })).toThrow(/peakIps/)
  })
})

describe('block gating and summaries (B6)', () => {
  it('refuses block feedback before the block is finished', () => {
    const runner = new StageRunner({ stageId: 'stage1', seed: SEED })
    for (let i = 0; i < 59; i++) play(runner)
    expect(() => runner.blockSummary(0)).toThrow(/not finished/)
    play(runner)
    const summary = runner.blockSummary(0)
    expect(summary.blockIndex).toBe(0)
    expect(summary.trials).toBe(60)
    expect(summary.valid).toBe(60)
    expect(summary.hits).toBe(60)
    expect(summary.hitRate).toBe(1)
    expect(summary.headshotRate).toBe(1)
    expect(summary.bias.left.n).toBe(30)
    expect(summary.bias.right.n).toBe(30)
    expect(summary.exclusions).toEqual({
      'sensor-saturation': 0,
      fatigue: 0,
      'mis-click': 0,
      'no-response': 0,
      invalid: 0
    })
  })

  it('counts exclusions inside the block summary', () => {
    const runner = new StageRunner({ stageId: 'stage1', seed: SEED })
    play(runner, 0, { timeToClickMs: 80, movementObserved: false })
    runner.timeoutTrial()
    const spec = runner.beginTrial()
    runner.completeTrial({ metrics: metrics({ ballisticErrorDeg: 0.01 }), peakIps: 250, sensorExceedsGuard: true })
    expect(spec.index).toBe(2)
    for (let i = 3; i < 60; i++) play(runner)
    const summary = runner.blockSummary(0)
    expect(summary.valid).toBe(57)
    expect(summary.exclusions['mis-click']).toBe(1)
    expect(summary.exclusions['no-response']).toBe(1)
    expect(summary.exclusions['sensor-saturation']).toBe(1)
  })

  it('rejects an unknown block index', () => {
    const runner = new StageRunner({ stageId: 'warmup', seed: SEED })
    for (let i = 0; i < 12; i++) play(runner)
    expect(() => runner.blockSummary(5)).toThrow(/unknown block/)
  })
})

describe('session clock, pause and the 25-minute cap (E7/E16)', () => {
  it('advances only while running and clamps a suspended tick', () => {
    const runner = new StageRunner({ stageId: 'stage1', seed: SEED })
    runner.tick(1000)
    expect(runner.elapsedMs).toBe(1000)
    runner.pause()
    runner.tick(5000)
    expect(runner.elapsedMs).toBe(1000)
    expect(() => runner.beginTrial()).toThrow(/paused/)
    runner.resume()
    runner.tick(700_000)
    expect(runner.elapsedMs).toBe(61_000)
    expect(() => runner.tick(-1)).toThrow(/non-negative finite/)
    expect(() => runner.tick(Number.NaN)).toThrow(/non-negative finite/)
  })

  it('enforces a custom session limit', () => {
    const runner = new StageRunner({ stageId: 'stage1', seed: SEED, sessionLimitMinutes: 0.1 })
    expect(runner.sessionRemainingMs).toBe(6000)
    runner.tick(6000)
    expect(runner.sessionExpired).toBe(true)
    expect(runner.sessionRemainingMs).toBe(0)
    expect(() => runner.beginTrial()).toThrow(/time limit/)
  })

  it('stops ticking once the run is complete', () => {
    const runner = new StageRunner({ stageId: 'warmup', seed: SEED })
    for (let i = 0; i < 12; i++) play(runner)
    runner.tick(1000)
    expect(runner.elapsedMs).toBe(0)
  })

  it('validates the session limit', () => {
    expect(() => new StageRunner({ stageId: 'stage1', seed: SEED, sessionLimitMinutes: 0 })).toThrow(/sessionLimit/)
    expect(() => new StageRunner({ stageId: 'stage1', seed: SEED, sessionLimitMinutes: Number.NaN })).toThrow(
      /sessionLimit/
    )
  })
})

describe('solver inputs (B7/B8)', () => {
  it('recovers a synthetic gain from a full condition', () => {
    const runner = new StageRunner({ stageId: 'stage1', seed: SEED })
    while (!runner.isComplete) play(runner, 0.05)
    expect(runner.completedTrials).toBe(240)
    const gains = runner.gains()
    expect(gains.pooled.n).toBe(240)
    expect(gains.pooled.slope).toBeCloseTo(0.05, 12)
    expect(gains.pooled.reliable).toBe(true)
    expect(gains.pooled.overflick).toBe(true)
    expect(gains.asymmetry).toBe('symmetric')
    expect(runner.solverReady()).toBe(true)
  })

  it('pools the mapped trial metrics into the E13 bias model', () => {
    const runner = new StageRunner({ stageId: 'stage1', seed: SEED })
    while (!runner.isComplete) play(runner, 0.02)
    const bias = runner.biasSummary()
    expect(bias.totalValid).toBe(240)
    expect(bias.left.n).toBe(120)
    expect(bias.right.n).toBe(120)
    expect(bias.left.meanErrorRadii).toBeGreaterThan(0)
    expect(bias.left.reliable).toBe(true)
    expect(bias.right.reliable).toBe(true)
  })

  it('reports a composite and a full condition summary', () => {
    const runner = new StageRunner({ stageId: 'stage1', seed: SEED })
    while (!runner.isComplete) play(runner, 0.05, { timeToClickMs: 400, submovementCount: 1 })
    const summary = runner.conditionSummary()
    expect(summary.trials).toBe(240)
    expect(summary.hits).toBe(240)
    expect(summary.headshotRate).toBe(1)
    expect(summary.valid).toBeGreaterThanOrEqual(220)
    expect(summary.composite).not.toBeNull()
    expect(summary.gains.pooled.reliable).toBe(true)
    expect(summary.fatigue.evaluated).toBe(true)
    expect(runner.composite()?.n).toBe(summary.valid)
  })

  it('discounts late-session trials when variance rises (B6)', () => {
    const runner = new StageRunner({ stageId: 'stage1', seed: SEED })
    for (let i = 0; i < 20; i++) playWithErrorRadii(runner, i % 2 === 0 ? 0.001 : -0.001)
    for (let i = 0; i < 20; i++) playWithErrorRadii(runner, i % 2 === 0 ? 0.4 : -0.4)
    const fatigue = runner.fatigue()
    expect(fatigue.evaluated).toBe(true)
    expect(fatigue.degraded).toBe(true)
    expect(fatigue.discountedIndices).toHaveLength(20)
    const summary = runner.conditionSummary()
    expect(summary.exclusions.fatigue).toBe(20)
    expect(summary.valid).toBe(20)
    expect(summary.bias.left.n + summary.bias.right.n).toBe(20)
  })
})

describe('snapshot and resume (B2)', () => {
  it('round-trips mid-run state and finishes identically', () => {
    const runner = new StageRunner({ stageId: 'stage1', seed: SEED })
    runner.tick(4000)
    play(runner, 0.03)
    play(runner, 0.03)
    runner.pause()
    const snapshot = runner.snapshot()
    const restored = StageRunner.fromSnapshot(JSON.parse(JSON.stringify(snapshot)) as typeof snapshot)
    expect(restored.completedTrials).toBe(2)
    expect(restored.elapsedMs).toBe(4000)
    expect(restored.isPaused).toBe(true)
    expect(restored.plan).toEqual(runner.plan)
    expect(restored.records).toEqual(runner.records)
    expect(restored.currentTrial).toEqual(runner.currentTrial)
    restored.resume()
    runner.resume()
    play(restored, 0.03)
    play(runner, 0.03)
    expect(restored.records).toEqual(runner.records)
    expect(restored.gains()).toEqual(runner.gains())
  })

  it('resumes a completed run', () => {
    const runner = new StageRunner({ stageId: 'warmup', seed: SEED })
    for (let i = 0; i < 12; i++) play(runner)
    const restored = StageRunner.fromSnapshot(runner.snapshot())
    expect(restored.isComplete).toBe(true)
    expect(restored.completedTrials).toBe(12)
  })

  it('rejects a tampered snapshot', () => {
    const runner = new StageRunner({ stageId: 'warmup', seed: SEED })
    play(runner)
    const snapshot = runner.snapshot()
    const first = snapshot.records[0] as (typeof snapshot.records)[number]
    expect(() => StageRunner.fromSnapshot({ ...snapshot, version: 2 as never })).toThrow(/version/)
    expect(() => StageRunner.fromSnapshot({ ...snapshot, elapsedMs: -1 })).toThrow(/elapsedMs/)
    const badRecord = { ...first, index: 9 }
    expect(() => StageRunner.fromSnapshot({ ...snapshot, records: [badRecord] })).toThrow(/index/)
    expect(() =>
      StageRunner.fromSnapshot({ ...snapshot, records: [{ ...first, exclusion: 'nope' as never }] })
    ).toThrow(/unknown exclusion/)
    expect(() => StageRunner.fromSnapshot({ ...snapshot, plan: { ...snapshot.plan, seed: 7 } })).toThrow(/plan/)
    const many = Array.from({ length: 13 }, (_, i) => ({ ...first, index: i }))
    expect(() => StageRunner.fromSnapshot({ ...snapshot, records: many })).toThrow(/more records/)
  })
})
