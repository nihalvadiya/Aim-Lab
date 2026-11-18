/**
 * Stage 9 blind A/B runner tests (PART B 6 Stage 9, B8.5/B8.6, C E10).
 *
 * Mirrors the StageSession test style: trials are driven with explicit
 * timestamps and a simulated mouse path (reaction, ballistic move, click),
 * so metrics come from the real `deriveFlickMetrics` pipeline, not a
 * hand-built object. The "candidate" role is given an accurate flick path
 * (near-zero ballistic error, headshots) and the "baseline" role an
 * overshooting path (poor ballistic error, more misses) so the whole
 * pipeline — plan, play-through, per-role composites, B8.5 gate — can be
 * exercised end to end.
 */
import { describe, expect, it } from 'vitest'
import { AB_CONFIG } from '../../core/ab'
import { AbRunner, buildAbPlan, type AbActiveTrial, type AbPlan, type AbTrialSpec } from '../../src/sim/abRunner'

const SEED = 1509
const BLOCKS_TOTAL = AB_CONFIG.blocksPerCondition * 2
const TRIALS_PER_BLOCK = AB_CONFIG.flick.offsetsDeg.length * 2 * AB_CONFIG.flick.trialsPerDirectionPerBucketPerBlock
const TRIALS_TOTAL = BLOCKS_TOTAL * TRIALS_PER_BLOCK

function cellKeyOf(spec: AbTrialSpec): string {
  return `${spec.direction}:${spec.offsetDeg}`
}

/** Drive one trial to completion with a straight-line flick that overshoots by `overshootFactor`. */
function playTrial(runner: AbRunner, spawnTMs: number, overshootFactor: number, headshot: boolean): void {
  const active = runner.beginTrial(spawnTMs) as AbActiveTrial
  const endYaw = active.targetYawOffsetDeg * overshootFactor
  const endPitch = active.targetPitchOffsetDeg * overshootFactor
  const steps = 10
  for (let i = 1; i <= steps; i++) {
    const f = i / steps
    runner.sample(spawnTMs + 200 + 8 * i, endYaw * f, endPitch * f)
  }
  // A short hold at the overshot position so the velocity-profile analysis
  // resolves a ballistic end point there, then click exactly on it.
  for (let i = 1; i <= 5; i++) runner.sample(spawnTMs + 280 + 10 * i, endYaw, endPitch)
  runner.click(spawnTMs + 340, endYaw, endPitch, { hit: true, headshot, bodyshot: !headshot }, { peakIps: 100, sensorExceedsGuard: false })
}

/** Play the whole run: good flicks (overshoot 1.0, headshots) on candidate blocks, bad ones on baseline blocks. */
function playWholeRun(runner: AbRunner): void {
  let t = 0
  while (!runner.isComplete) {
    if (runner.phase === 'block-result') {
      runner.acknowledgeBlock()
      continue
    }
    const spec = runner.currentTrial as AbTrialSpec
    const overshoot = spec.role === 'candidate' ? 1.0 : 1.6
    const headshot = spec.role === 'candidate'
    playTrial(runner, t, overshoot, headshot)
    t += 2000
  }
}

describe('buildAbPlan', () => {
  it('is deterministic for a given seed', () => {
    expect(buildAbPlan(SEED)).toEqual(buildAbPlan(SEED))
  })

  it('differs for a different seed', () => {
    expect(buildAbPlan(SEED)).not.toEqual(buildAbPlan(SEED + 1))
  })

  it('produces exactly blocksPerCondition blocks of each role', () => {
    const plan = buildAbPlan(SEED)
    const candidateBlocks = plan.blocks.filter((b) => b.role === 'candidate')
    const baselineBlocks = plan.blocks.filter((b) => b.role === 'baseline')
    expect(candidateBlocks.length).toBe(AB_CONFIG.blocksPerCondition)
    expect(baselineBlocks.length).toBe(AB_CONFIG.blocksPerCondition)
    expect(plan.blocks.length).toBe(BLOCKS_TOTAL)
    expect(plan.trials.length).toBe(TRIALS_TOTAL)
  })

  it('binds exactly one blind label to each role, and every trial/block label matches its role', () => {
    const plan = buildAbPlan(SEED)
    const labels = new Set(Object.values(plan.labelForRole))
    expect(labels).toEqual(new Set(['A', 'B']))
    expect(plan.labelForRole.candidate).not.toBe(plan.labelForRole.baseline)
    for (const trial of plan.trials) expect(trial.label).toBe(plan.labelForRole[trial.role])
    for (const block of plan.blocks) expect(block.label).toBe(plan.labelForRole[block.role])
  })

  it('never repeats the same target position twice in a row, across block/role boundaries (B6)', () => {
    const plan = buildAbPlan(SEED)
    for (let i = 1; i < plan.trials.length; i++) {
      expect(cellKeyOf(plan.trials[i] as AbTrialSpec)).not.toBe(cellKeyOf(plan.trials[i - 1] as AbTrialSpec))
    }
  })

  it('rejects a bad seed', () => {
    expect(() => buildAbPlan(-1)).toThrow(RangeError)
    expect(() => buildAbPlan(1.5)).toThrow(RangeError)
  })
})

describe('AbRunner lifecycle', () => {
  it('starts ready and tracks progress to completion', () => {
    const runner = new AbRunner(SEED)
    expect(runner.phase).toBe('ready')
    expect(runner.totalTrials).toBe(TRIALS_TOTAL)
    playWholeRun(runner)
    expect(runner.phase).toBe('complete')
    expect(runner.progress()).toEqual({ completedTrials: TRIALS_TOTAL, totalTrials: TRIALS_TOTAL, complete: true })
  })

  it('surfaces a block-result phase at every block boundary with a blind card', () => {
    const runner = new AbRunner(SEED)
    for (let i = 0; i < TRIALS_PER_BLOCK; i++) playTrial(runner, i * 2000, 1, true)
    expect(runner.phase).toBe('block-result')
    const card = runner.lastBlockCard()
    expect(card).not.toBeNull()
    expect(card?.trials).toBe(TRIALS_PER_BLOCK)
    expect(card?.valid).toBe(TRIALS_PER_BLOCK)
    expect(['A', 'B']).toContain(card?.label)
    // The blind card structurally carries no role field at all.
    expect(Object.keys(card as object)).not.toContain('role')
    expect(() => runner.beginTrial(100000)).toThrow(/acknowledge/)
    runner.acknowledgeBlock()
    expect(runner.phase).toBe('aiming')
  })

  it('records a no-response exclusion on timeout', () => {
    const runner = new AbRunner(SEED)
    runner.beginTrial(0)
    const record = runner.timeout({ peakIps: 0, sensorExceedsGuard: false })
    expect(record.exclusion).toBe('no-response')
    expect(record.metrics).toBeNull()
  })

  it('sweep() times out an overdue trial and is a no-op otherwise', () => {
    const runner = new AbRunner(SEED)
    const active = runner.beginTrial(0) as AbActiveTrial
    expect(runner.sweep(100)).toBeNull()
    const timedOut = runner.sweep(active.timeoutTMs + 1)
    expect(timedOut?.exclusion).toBe('no-response')
  })

  it('pause aborts the active trial and resume replays the same spec; snapshot round-trips', () => {
    const runner = new AbRunner(SEED)
    const specBefore = runner.beginTrial(0) as AbActiveTrial
    runner.sample(100, 1, 0)
    runner.pause()
    expect(runner.phase).toBe('paused')
    expect(runner.activeTrial).toBeNull()
    runner.resume()
    expect(runner.phase).toBe('aiming')
    expect(runner.currentTrial?.index).toBe(specBefore.spec.index)

    playTrial(runner, 0, 1, true)
    const snapshot = runner.snapshot()
    const restored = AbRunner.fromSnapshot(snapshot)
    expect(restored.completedTrials).toBe(runner.completedTrials)
    expect(restored.records).toEqual(runner.records)
  })

  it('rejects a snapshot for a different AB configuration', () => {
    const runner = new AbRunner(SEED)
    playTrial(runner, 0, 1, true)
    const snapshot = runner.snapshot()
    const corrupt = { ...snapshot, plan: { ...snapshot.plan, seed: snapshot.plan.seed + 1 } as AbPlan }
    expect(() => AbRunner.fromSnapshot(corrupt)).toThrow(/does not match/)
  })

  it('enters the limit phase once the session cap is reached', () => {
    const runner = new AbRunner(SEED, 1 / 60_000) // ~1 ms cap
    playTrial(runner, 0, 1, true)
    runner.tick(10)
    expect(runner.beginTrial(1)).toBeNull()
    expect(runner.phase).toBe('limit')
  })
})

describe('B8.5 end-to-end: candidate beats baseline', () => {
  it('reports a supported gate when candidate flicks are clearly better', () => {
    const runner = new AbRunner(SEED)
    playWholeRun(runner)
    const result = runner.result()
    expect(result.candidate.composite?.composite).toBeLessThan(result.baseline.composite?.composite ?? Number.POSITIVE_INFINITY)
    expect(result.gate.supported).toBe(true)
    expect(result.gate.reason).toBe('supported')
    expect(result.candidate.blockComposites.length).toBe(AB_CONFIG.blocksPerCondition)
    expect(result.baseline.blockComposites.length).toBe(AB_CONFIG.blocksPerCondition)
  })
})
