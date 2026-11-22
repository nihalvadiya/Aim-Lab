/**
 * Stage 9 blind A/B validation run (PART B 6 Stage 9, B8.5/B8.6, C E10).
 *
 * `buildAbPlan` is pure planning, parallel to `buildStagePlan` in
 * `stageRunner.ts`: it reuses the SAME no-repeat block ordering (`orderBlock`,
 * exported from `stageRunner.ts`) so the global "never repeat the same
 * target position twice in a row" rule (B6) holds across the whole
 * presentation sequence, not just within one condition — the shared
 * `previousKey` is threaded through block by block regardless of which
 * condition (candidate/baseline) a block belongs to. Which condition each
 * block measures (`role`) is tracked on every trial and block, but the blind
 * presentation label (`'A'|'B'`, bound to the two roles by one coin flip per
 * plan) is the only thing a screen may show the player before the run ends
 * (B6: "the user cannot see which is which").
 *
 * `AbRunner` is the state machine, combining what `StageRunner` and
 * `StageSession` split across two classes for Stage 1-2: there is only one
 * physical run here (a single merged trial sequence), so one class owns both
 * the trial/block bookkeeping and the per-trial sample capture. Fatigue
 * discounting (E7/B6) is Stage 1/2-specific (a single long session); Stage
 * 9's blocks are short validation blocks, so no fatigue pass runs here.
 *
 * Pure except for the thin sample-capture buffer (no DOM, no DB); time is
 * explicit (`tick`, `beginTrial(t)`, `sample(t, ...)`, `click(t, ...)`) so
 * the whole thing is deterministic under test.
 */
import { deriveFlickMetrics, type FlickTrialMetrics, type ShotOutcome } from '../../core/flick'
import { AB_CONFIG, abDistanceM, abTargetRadiusDeg, evaluateAbGate, type AbGateResult } from '../../core/ab'
import {
  EXCLUSION_REASONS,
  countExclusions,
  summarizeBias,
  type BiasSummary,
  type BiasTrial,
  type ExclusionCounts,
  type ExclusionReason
} from '../../core/bias'
import {
  compositeMetrics,
  isUsableSolverTrial,
  type CompositeMetrics,
  type SolverTrial
} from '../../core/solver'
import { mulberry32 } from '../../core/stats'
import { STAGES_CONFIG, stageSpawnPitchDeg } from '../../core/stages'
import { cellKey, orderBlock, type CellToken } from './stageRunner'
import { TrialRecorder } from './stageSession'

export type AbConditionRole = 'candidate' | 'baseline'
export type AbLabel = 'A' | 'B'
export const AB_ROLES: readonly AbConditionRole[] = ['candidate', 'baseline']

export interface AbTrialSpec {
  readonly index: number
  readonly presentationBlockIndex: number
  readonly blockTrialIndex: number
  readonly role: AbConditionRole
  readonly label: AbLabel
  readonly direction: 'left' | 'right'
  readonly offsetDeg: number
  /** Signed target yaw offset from the spawn view (+ right). */
  readonly targetYawOffsetDeg: number
  readonly targetPitchOffsetDeg: number
  readonly distanceM: number
  readonly targetScale: number
  readonly targetRadiusDeg: number
}

export interface AbBlockSpec {
  readonly index: number
  readonly role: AbConditionRole
  readonly label: AbLabel
  readonly firstTrialIndex: number
  readonly trialCount: number
  readonly estimatedSeconds: number
}

export interface AbPlan {
  readonly seed: number
  readonly labelForRole: Readonly<Record<AbConditionRole, AbLabel>>
  readonly trials: readonly AbTrialSpec[]
  readonly blocks: readonly AbBlockSpec[]
  readonly estimatedSeconds: number
}

function assertSeed(seed: number): void {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffff_ffff) {
    throw new RangeError('seed must be an unsigned 32-bit integer')
  }
}

/**
 * Build the deterministic presentation plan: a coin flip binds the two roles
 * to the blind labels, then `blocksPerCondition` pairs are each ordered
 * (candidate-first or baseline-first) by another coin flip, which guarantees
 * exactly `blocksPerCondition` blocks of each role somewhere in the sequence
 * (B6 counterbalancing) while keeping the actual order unpredictable.
 */
export function buildAbPlan(seed: number): AbPlan {
  assertSeed(seed)
  const config = AB_CONFIG
  const rng = mulberry32(seed)
  const labelForRole: Record<AbConditionRole, AbLabel> =
    rng() < 0.5 ? { candidate: 'A', baseline: 'B' } : { candidate: 'B', baseline: 'A' }
  const roleOrder: AbConditionRole[] = []
  for (let i = 0; i < config.blocksPerCondition; i++) {
    const pair: readonly AbConditionRole[] = rng() < 0.5 ? ['candidate', 'baseline'] : ['baseline', 'candidate']
    roleOrder.push(...pair)
  }
  const cells: CellToken[] = []
  for (const direction of ['left', 'right'] as const) {
    for (const offsetDeg of config.flick.offsetsDeg) cells.push({ direction, offsetDeg })
  }
  const distanceM = abDistanceM()
  const targetRadiusDeg = abTargetRadiusDeg()

  const trials: AbTrialSpec[] = []
  const blocks: AbBlockSpec[] = []
  let previousKey: string | null = null
  let index = 0
  for (let b = 0; b < roleOrder.length; b++) {
    const role = roleOrder[b] as AbConditionRole
    const label = labelForRole[role]
    const tokens = orderBlock(cells, config.flick.trialsPerDirectionPerBucketPerBlock, previousKey, rng)
    previousKey = cellKey(tokens[tokens.length - 1] as CellToken)
    const firstTrialIndex = index
    for (let t = 0; t < tokens.length; t++) {
      const token = tokens[t] as CellToken
      const pitch = (rng() * 2 - 1) * config.flick.pitchJitterDeg
      trials.push({
        index,
        presentationBlockIndex: b,
        blockTrialIndex: t,
        role,
        label,
        direction: token.direction,
        offsetDeg: token.offsetDeg,
        targetYawOffsetDeg: token.direction === 'right' ? token.offsetDeg : -token.offsetDeg,
        targetPitchOffsetDeg: pitch,
        distanceM,
        targetScale: config.flick.targetScale,
        targetRadiusDeg
      })
      index++
    }
    blocks.push({
      index: b,
      role,
      label,
      firstTrialIndex,
      trialCount: tokens.length,
      estimatedSeconds: tokens.length * STAGES_CONFIG.pacing.trialSeconds
    })
  }
  return { seed, labelForRole, trials, blocks, estimatedSeconds: trials.length * STAGES_CONFIG.pacing.trialSeconds }
}

export interface AbTrialRecord {
  readonly index: number
  readonly spec: AbTrialSpec
  readonly metrics: FlickTrialMetrics | null
  readonly exclusion: ExclusionReason | null
  readonly peakIps: number
  readonly timeToClickMs: number | null
}

export type AbSessionPhase = 'ready' | 'aiming' | 'block-result' | 'complete' | 'paused' | 'limit'

/** One trial as the viewport needs it: where the target goes and when it expires. */
export interface AbActiveTrial {
  readonly spec: AbTrialSpec
  readonly spawnTMs: number
  readonly spawnYawDeg: number
  readonly spawnPitchDeg: number
  readonly targetYawOffsetDeg: number
  readonly targetPitchOffsetDeg: number
  readonly timeoutTMs: number
}

export interface AbSensorVerdict {
  readonly peakIps: number
  readonly sensorExceedsGuard: boolean
}

/** Per-role diagnostic summary (all of that role's trials pooled, no fatigue pass). */
export interface AbRoleSummary {
  readonly role: AbConditionRole
  readonly label: AbLabel
  readonly trials: number
  readonly valid: number
  readonly exclusions: ExclusionCounts
  readonly bias: BiasSummary
  readonly composite: CompositeMetrics | null
  /** One composite score per completed block of this role (the B8.5 gate's input). */
  readonly blockComposites: readonly number[]
}

export interface AbResult {
  readonly candidate: AbRoleSummary
  readonly baseline: AbRoleSummary
  readonly gate: AbGateResult
}

export interface AbBlockCard {
  readonly presentationBlockIndex: number
  readonly label: AbLabel
  readonly trials: number
  readonly valid: number
  readonly hits: number
  readonly headshotRate: number
  readonly meanAbsBallisticErrorRadii: number
  readonly exclusions: ExclusionCounts
}

export interface AbRunSnapshot {
  readonly version: 1
  readonly plan: AbPlan
  readonly sessionLimitMinutes: number
  readonly records: readonly AbTrialRecord[]
  readonly elapsedMs: number
  readonly paused: boolean
  readonly phase: Exclude<AbSessionPhase, 'paused'>
}

const SNAPSHOT_VERSION = 1
const MAX_TICK_MS = 60_000

function assertFinite(value: number, name: string): void {
  if (!Number.isFinite(value)) throw new RangeError(`${name} must be a finite number`)
}

function recordToBias(record: AbTrialRecord): BiasTrial {
  const m = record.metrics
  return {
    direction: record.spec.direction,
    intendedAngleDeg: record.spec.offsetDeg,
    ballisticErrorDeg: m === null ? 0 : m.ballisticErrorDeg,
    targetRadiusDeg: record.spec.targetRadiusDeg,
    endpointErrorDegY: m === null ? 0 : m.endpointErrorDegY,
    exclusion: record.exclusion
  }
}

function recordToSolver(record: AbTrialRecord): SolverTrial {
  const m = record.metrics
  return {
    ...recordToBias(record),
    headshot: m === null ? false : m.headshot,
    submovementCount: m === null ? 0 : m.submovementCount,
    timeToClickMs: m === null ? 0 : m.timeToClickMs
  }
}

/**
 * One blind A/B run: the whole presentation sequence (both conditions, every
 * block), the sample capture for the trial in progress, and the final
 * unblinded analysis (`result()`), which is the only place `role` is used —
 * every method a running screen calls (`currentLabel`, `lastBlockCard`)
 * returns the blind label only.
 */
export class AbRunner {
  readonly plan: AbPlan
  private readonly recordsInternal: AbTrialRecord[] = []
  private readonly sessionLimitMs: number
  private readonly recorder = new TrialRecorder()
  private nextIndex = 0
  private elapsed = 0
  private lastSampleT = 0
  private phaseState: AbSessionPhase = 'ready'
  private phaseBeforePause: Exclude<AbSessionPhase, 'paused'> = 'ready'
  private activeState: AbActiveTrial | null = null

  constructor(seed: number, sessionLimitMinutes = STAGES_CONFIG.pacing.sessionCapMinutes) {
    if (!Number.isFinite(sessionLimitMinutes) || sessionLimitMinutes <= 0) {
      throw new RangeError('sessionLimitMinutes must be a positive finite number')
    }
    this.plan = buildAbPlan(seed)
    this.sessionLimitMs = sessionLimitMinutes * 60_000
  }

  static fromSnapshot(snapshot: AbRunSnapshot): AbRunner {
    if (snapshot.version !== SNAPSHOT_VERSION) throw new RangeError('unsupported AB snapshot version')
    const runner = new AbRunner(snapshot.plan.seed, snapshot.sessionLimitMinutes)
    if (JSON.stringify(runner.plan) !== JSON.stringify(snapshot.plan)) {
      throw new RangeError('snapshot plan does not match the current AB configuration')
    }
    if (!Number.isFinite(snapshot.elapsedMs) || snapshot.elapsedMs < 0) {
      throw new RangeError('snapshot elapsedMs must be a non-negative finite number')
    }
    if (snapshot.records.length > snapshot.plan.trials.length) {
      throw new RangeError('snapshot has more records than planned trials')
    }
    for (let i = 0; i < snapshot.records.length; i++) {
      const record = snapshot.records[i] as AbTrialRecord
      if (record.index !== i || record.spec.index !== i) throw new RangeError(`snapshot record ${i} index mismatch`)
      if (record.exclusion !== null && !EXCLUSION_REASONS.includes(record.exclusion)) {
        throw new RangeError(`snapshot record ${i} has an unknown exclusion`)
      }
    }
    runner.recordsInternal.push(...snapshot.records)
    runner.nextIndex = snapshot.records.length
    runner.elapsed = snapshot.elapsedMs
    runner.phaseState = snapshot.phase
    if (snapshot.paused) runner.pause()
    return runner
  }

  get phase(): AbSessionPhase {
    return this.phaseState
  }

  get isPaused(): boolean {
    return this.phaseState === 'paused'
  }

  get records(): readonly AbTrialRecord[] {
    return this.recordsInternal
  }

  get completedTrials(): number {
    return this.nextIndex
  }

  get totalTrials(): number {
    return this.plan.trials.length
  }

  get isComplete(): boolean {
    return this.nextIndex >= this.plan.trials.length
  }

  get elapsedMs(): number {
    return this.elapsed
  }

  get sessionRemainingMs(): number {
    return Math.max(0, this.sessionLimitMs - this.elapsed)
  }

  get sessionExpired(): boolean {
    return this.elapsed >= this.sessionLimitMs
  }

  get activeTrial(): AbActiveTrial | null {
    return this.activeState
  }

  /** The blind label of the trial about to play, or the last played one once complete. */
  get currentLabel(): AbLabel {
    const trial = this.currentTrial ?? this.plan.trials[this.plan.trials.length - 1]
    return (trial as AbTrialSpec).label
  }

  get currentTrial(): AbTrialSpec | null {
    return this.isComplete ? null : (this.plan.trials[this.nextIndex] as AbTrialSpec)
  }

  get currentBlockIndex(): number {
    return Math.min(this.plan.blocks.length - 1, (this.currentTrial?.presentationBlockIndex ?? this.plan.blocks.length - 1) as number)
  }

  tick(deltaMs: number): void {
    assertFinite(deltaMs, 'deltaMs')
    if (deltaMs < 0) throw new RangeError('deltaMs must be a non-negative finite number')
    if (this.phaseState === 'paused' || this.isComplete) return
    this.elapsed += Math.min(deltaMs, MAX_TICK_MS)
  }

  pause(): void {
    this.activeState = null
    this.recorder.reset()
    if (this.phaseState !== 'paused') {
      this.phaseBeforePause = this.phaseState
      this.phaseState = 'paused'
    }
  }

  resume(): void {
    if (this.phaseState !== 'paused') return
    this.phaseState = this.phaseBeforePause
  }

  private assertInteractive(): void {
    if (this.phaseState === 'paused') throw new Error('the run is paused')
    if (this.phaseState === 'complete') throw new Error('the run is complete')
    if (this.phaseState === 'block-result') throw new Error('acknowledge the block result before starting the next trial')
    if (this.phaseState === 'limit') throw new Error('the session time limit has been reached')
  }

  /** Start the next trial; null when the session time limit is reached. */
  beginTrial(tMs: number): AbActiveTrial | null {
    assertFinite(tMs, 'tMs')
    this.assertInteractive()
    if (this.activeState !== null) throw new Error('a trial is already active')
    if (this.isComplete) throw new Error('the AB run is complete')
    if (this.sessionExpired) {
      this.phaseState = 'limit'
      return null
    }
    const spec = this.plan.trials[this.nextIndex] as AbTrialSpec
    this.recorder.reset()
    this.lastSampleT = tMs
    // Same grounded convention as StageSession: jitter the spawn view, keep
    // the body on the floor, and record the complementary target offset.
    const jitterDeg = spec.targetPitchOffsetDeg
    const active: AbActiveTrial = {
      spec,
      spawnTMs: tMs,
      spawnYawDeg: 0,
      spawnPitchDeg: stageSpawnPitchDeg(spec.distanceM, spec.targetScale) + jitterDeg,
      targetYawOffsetDeg: spec.targetYawOffsetDeg,
      targetPitchOffsetDeg: -jitterDeg,
      timeoutTMs: tMs + STAGES_CONFIG.pacing.trialTimeoutSeconds * 1000
    }
    this.activeState = active
    this.phaseState = 'aiming'
    return active
  }

  sample(tMs: number, yawDeg: number, pitchDeg: number): void {
    const active = this.activeState
    if (active === null) return
    assertFinite(tMs, 'tMs')
    assertFinite(yawDeg, 'yawDeg')
    assertFinite(pitchDeg, 'pitchDeg')
    if (tMs < active.spawnTMs) return
    if (tMs < this.lastSampleT) throw new RangeError('sample timestamps must not regress within a trial')
    this.lastSampleT = tMs
    this.recorder.push(tMs, yawDeg, pitchDeg)
  }

  click(tMs: number, yawDeg: number, pitchDeg: number, shot: ShotOutcome, sensor: AbSensorVerdict): AbTrialRecord {
    assertFinite(tMs, 'tMs')
    assertFinite(yawDeg, 'yawDeg')
    assertFinite(pitchDeg, 'pitchDeg')
    this.assertInteractive()
    const active = this.activeState
    if (active === null) throw new Error('no active trial to complete')
    if (tMs < active.spawnTMs) throw new RangeError('clickTMs must not precede the trial spawn')
    const spec = active.spec
    const metrics: FlickTrialMetrics = deriveFlickMetrics({
      samples: this.recorder.window(),
      spawnTMs: active.spawnTMs,
      clickTMs: tMs,
      spawnYawDeg: active.spawnYawDeg,
      spawnPitchDeg: active.spawnPitchDeg,
      clickYawDeg: yawDeg,
      clickPitchDeg: pitchDeg,
      targetYawOffsetDeg: active.targetYawOffsetDeg,
      targetPitchOffsetDeg: active.targetPitchOffsetDeg,
      targetRadiusDeg: spec.targetRadiusDeg,
      direction: spec.direction,
      shot,
      config: STAGES_CONFIG.analysis.stage1
    })
    if (!Number.isFinite(sensor.peakIps) || sensor.peakIps < 0) {
      throw new RangeError('sensor.peakIps must be a non-negative finite number')
    }
    let exclusion: ExclusionReason | null = null
    if (sensor.sensorExceedsGuard) {
      exclusion = 'sensor-saturation'
    } else if (metrics.timeToClickMs <= STAGES_CONFIG.pacing.misClickWindowMs && !metrics.movementObserved) {
      exclusion = 'mis-click'
    }
    const record: AbTrialRecord = {
      index: spec.index,
      spec,
      metrics,
      exclusion,
      peakIps: sensor.peakIps,
      timeToClickMs: metrics.timeToClickMs
    }
    this.afterTrial(record)
    return record
  }

  timeout(sensor: AbSensorVerdict = { peakIps: 0, sensorExceedsGuard: false }): AbTrialRecord {
    this.assertInteractive()
    const active = this.activeState
    if (active === null) throw new Error('no active trial to time out')
    if (!Number.isFinite(sensor.peakIps) || sensor.peakIps < 0) {
      throw new RangeError('sensor.peakIps must be a non-negative finite number')
    }
    const record: AbTrialRecord = {
      index: active.spec.index,
      spec: active.spec,
      metrics: null,
      exclusion: 'no-response',
      peakIps: sensor.peakIps,
      timeToClickMs: null
    }
    this.afterTrial(record)
    return record
  }

  /** Timeout check: call from the render loop with the current timestamp. */
  sweep(tMs: number): AbTrialRecord | null {
    assertFinite(tMs, 'tMs')
    const active = this.activeState
    if (active === null || this.phaseState === 'paused') return null
    if (tMs < active.timeoutTMs) return null
    return this.timeout()
  }

  private afterTrial(record: AbTrialRecord): void {
    this.recordsInternal.push(record)
    this.nextIndex++
    this.activeState = null
    this.recorder.reset()
    const block = this.plan.blocks[record.spec.presentationBlockIndex]
    if (block === undefined) throw new RangeError(`trial ${record.index} references an unknown block`)
    const blockEnd = block.firstTrialIndex + block.trialCount
    if (this.nextIndex >= blockEnd) {
      this.phaseState = this.isComplete ? 'complete' : 'block-result'
    } else {
      this.phaseState = 'aiming'
    }
  }

  /** Acknowledge the block result card (B6): advance past a finished block. */
  acknowledgeBlock(): void {
    if (this.phaseState !== 'block-result') throw new Error('no block result to acknowledge')
    this.phaseState = this.isComplete ? 'complete' : 'aiming'
  }

  /** The blind block card for the most recently finished block (no role shown). */
  lastBlockCard(): AbBlockCard | null {
    if (this.phaseState !== 'block-result' && this.phaseState !== 'complete') return null
    let finished = -1
    for (const block of this.plan.blocks) {
      if (block.firstTrialIndex + block.trialCount <= this.nextIndex) finished = block.index
    }
    if (finished < 0) return null
    const block = this.plan.blocks[finished] as AbBlockSpec
    const records = this.recordsInternal.slice(block.firstTrialIndex, block.firstTrialIndex + block.trialCount)
    const trials = records.map(recordToSolver)
    const usable = trials.filter(isUsableSolverTrial)
    const metrics = records.map((r) => r.metrics).filter((m): m is FlickTrialMetrics => m !== null)
    const hits = metrics.filter((m) => m.hit).length
    return {
      presentationBlockIndex: block.index,
      label: block.label,
      trials: records.length,
      valid: usable.length,
      hits,
      headshotRate: metrics.length === 0 ? 0 : metrics.filter((m) => m.headshot).length / metrics.length,
      meanAbsBallisticErrorRadii:
        usable.length === 0
          ? 0
          : usable.reduce((sum, t) => sum + Math.abs(t.ballisticErrorDeg) / t.targetRadiusDeg, 0) / usable.length,
      exclusions: countExclusions(trials)
    }
  }

  progress(): { completedTrials: number; totalTrials: number; complete: boolean } {
    return { completedTrials: this.completedTrials, totalTrials: this.totalTrials, complete: this.isComplete }
  }

  /** Per-role diagnostic summary over every completed trial of that role. */
  roleSummary(role: AbConditionRole): AbRoleSummary {
    const roleRecords = this.recordsInternal.filter((r) => r.spec.role === role)
    const trials = roleRecords.map(recordToSolver)
    const usable = trials.filter(isUsableSolverTrial)
    const composite = compositeMetrics(trials, STAGES_CONFIG.solver.weights, STAGES_CONFIG.solver.normalization)
    const blockComposites: number[] = []
    for (const block of this.plan.blocks) {
      if (block.role !== role) continue
      if (block.firstTrialIndex + block.trialCount > this.nextIndex) continue
      const blockTrials = this.recordsInternal
        .slice(block.firstTrialIndex, block.firstTrialIndex + block.trialCount)
        .map(recordToSolver)
      const blockComposite = compositeMetrics(blockTrials, STAGES_CONFIG.solver.weights, STAGES_CONFIG.solver.normalization)
      if (blockComposite !== null) blockComposites.push(blockComposite.composite)
    }
    return {
      role,
      label: this.plan.labelForRole[role],
      trials: roleRecords.length,
      valid: usable.length,
      exclusions: countExclusions(trials),
      bias: summarizeBias(trials, STAGES_CONFIG.bias, STAGES_CONFIG.solver.minValidPerDirection),
      composite,
      blockComposites
    }
  }

  /** Full unblinded B8.5 result; only sensible once every block has run. */
  result(): AbResult {
    const candidate = this.roleSummary('candidate')
    const baseline = this.roleSummary('baseline')
    const gate = evaluateAbGate(candidate.blockComposites, baseline.blockComposites, AB_CONFIG.minBlocksForCi)
    return { candidate, baseline, gate }
  }

  snapshot(): AbRunSnapshot {
    if (this.activeState !== null) {
      throw new Error('snapshotting mid-trial is not supported; finish or abort the trial first')
    }
    const paused = this.phaseState === 'paused'
    const phase: Exclude<AbSessionPhase, 'paused'> = this.phaseState === 'paused' ? this.phaseBeforePause : this.phaseState
    return {
      version: SNAPSHOT_VERSION,
      plan: this.plan,
      sessionLimitMinutes: this.sessionLimitMs / 60_000,
      records: this.recordsInternal.map((r) => r),
      elapsedMs: this.elapsed,
      paused,
      phase
    }
  }
}

export { emptyExclusionCounts } from '../../core/bias'
