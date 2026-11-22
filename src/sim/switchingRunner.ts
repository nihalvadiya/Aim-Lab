/**
 * Stage 5 target switching: plan, run state and session capture (PART B 6
 * Stage 5, E7 pacing, B2 resumable snapshots).
 *
 * A trial presents three bots at spread yaw angles. All are visible; only the
 * active one is highlighted. A hit advances the active target immediately, so
 * the player must re-flick; a trial ends when all targets are hit or the
 * trial limit expires. The metrics (transfer cost, re-acquisition, hits and
 * headshots) live in `core/switching.ts`.
 *
 * Timing and capture follow the other stage sessions: samples are raw input
 * events, a trial ends at its scheduled limit, pause aborts the trial, and a
 * snapshot is only taken at a trial boundary.
 */
import stage5Json from '../../stage5.json'
import { targetAngularRadiusDeg, targetHalfExtentM } from '../../core/targets'
import { FRONT_FACING_OFFSET_LIMIT_DEG, stageSpawnPitchDeg } from '../../core/stages'
import { mulberry32 } from '../../core/stats'
import { computeSwitchingMetrics, type SwitchTargetOutcome, type SwitchingMetrics } from '../../core/switching'
import type { ShotOutcome } from '../../core/flick'
import type { SampleWindow } from '../../core/flick'

export interface SwitchingStageDefinition {
  readonly id: 'stage5'
  readonly name: string
  readonly targetCount: number
  readonly distanceM: number
  readonly targetScale: number
  readonly anglePoolDeg: readonly number[]
  readonly pitchJitterDeg: number
  readonly trialLimitMs: number
  readonly scoredTrials: number
  readonly blocks: number
  readonly warmupTrials: number
  readonly interTrialMs: number
}

export interface SwitchingConfig {
  readonly provenance: { readonly status: string; readonly verifiedAt: string; readonly patch: string; readonly note: string }
  readonly stage: SwitchingStageDefinition
  readonly blockCapSeconds: number
  readonly sessionCapMinutes: number
}

function assertPositive(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${name} must be a positive finite number`)
}

function assertNonNegative(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0) throw new RangeError(`${name} must be a non-negative finite number`)
}

function assertPositiveInteger(value: number, name: string): void {
  if (!Number.isInteger(value) || value < 1) throw new RangeError(`${name} must be a positive integer`)
}

export function validateSwitchingConfig(c: SwitchingConfig): SwitchingConfig {
  const s = c.stage
  if (s.id !== 'stage5') throw new RangeError('stage.id must be stage5')
  if (!Number.isInteger(s.targetCount) || s.targetCount < 2 || s.targetCount > 3) {
    throw new RangeError('stage.targetCount must be 2 or 3')
  }
  assertPositive(s.distanceM, 'stage.distanceM')
  if (!Number.isFinite(s.targetScale) || s.targetScale < 0.5 || s.targetScale > 2) {
    throw new RangeError('stage.targetScale must be in 0.5-2')
  }
  if (!Array.isArray(s.anglePoolDeg) || s.anglePoolDeg.length < s.targetCount) {
    throw new RangeError('stage.anglePoolDeg needs at least targetCount values')
  }
  const seen = new Set<number>()
  for (const angle of s.anglePoolDeg) {
    if (!Number.isFinite(angle) || angle === 0) throw new RangeError('stage.anglePoolDeg entries must be non-zero finite numbers')
    if (Math.abs(angle) >= FRONT_FACING_OFFSET_LIMIT_DEG) {
      throw new RangeError('stage.anglePoolDeg entries must stay inside the forward spawn cone')
    }
    if (seen.has(angle)) throw new RangeError('stage.anglePoolDeg entries must be distinct')
    seen.add(angle)
  }
  assertNonNegative(s.pitchJitterDeg, 'stage.pitchJitterDeg')
  assertPositive(s.trialLimitMs, 'stage.trialLimitMs')
  assertPositiveInteger(s.scoredTrials, 'stage.scoredTrials')
  assertPositiveInteger(s.blocks, 'stage.blocks')
  if (s.scoredTrials % s.blocks !== 0) throw new RangeError('stage.scoredTrials must divide evenly by stage.blocks')
  assertPositiveInteger(s.warmupTrials, 'stage.warmupTrials')
  assertNonNegative(s.interTrialMs, 'stage.interTrialMs')
  assertPositive(c.blockCapSeconds, 'blockCapSeconds')
  assertPositive(c.sessionCapMinutes, 'sessionCapMinutes')
  const trialsPerBlock = s.scoredTrials / s.blocks
  if ((trialsPerBlock * s.trialLimitMs) / 1000 > c.blockCapSeconds) {
    throw new RangeError('a switching block exceeds blockCapSeconds')
  }
  return c
}

export const SWITCHING_CONFIG: SwitchingConfig = validateSwitchingConfig(stage5Json as unknown as SwitchingConfig)

export interface SwitchingTargetSpec {
  readonly id: number
  readonly yawOffsetDeg: number
  readonly pitchOffsetDeg: number
  readonly distanceM: number
  readonly scale: number
  readonly radiusDeg: number
}

export interface SwitchingTrialSpec {
  readonly index: number
  readonly blockIndex: number
  readonly blockTrialIndex: number
  readonly warmup: boolean
  readonly targets: readonly SwitchingTargetSpec[]
  readonly spawnYawDeg: number
  readonly spawnPitchDeg: number
  readonly trialLimitMs: number
}

export interface SwitchingBlockSpec {
  readonly index: number
  readonly firstTrialIndex: number
  readonly trialCount: number
}

export interface SwitchingPlan {
  readonly seed: number
  readonly trials: readonly SwitchingTrialSpec[]
  readonly blocks: readonly SwitchingBlockSpec[]
  readonly estimatedSeconds: number
}

function shuffle<T>(values: T[], rng: () => number): T[] {
  for (let i = values.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    const tmp = values[i] as T
    values[i] = values[j] as T
    values[j] = tmp
  }
  return values
}

function pickAngles(config: SwitchingConfig, rng: () => number, previous: string | null): { angles: number[]; signature: string } {
  const stage = config.stage
  for (let attempt = 0; attempt < 32; attempt++) {
    const pool = shuffle([...stage.anglePoolDeg], rng)
    const angles = pool.slice(0, stage.targetCount)
    if (angles.every((angle) => angle > 0) || angles.every((angle) => angle < 0)) continue
    const signature = [...angles].sort((a, b) => a - b).join(',')
    if (signature === previous) continue
    return { angles, signature }
  }
  // The shipped pool has both signs and more entries than targets, so the
  // loop always finds a fresh set; this is a configuration bug.
  throw new RangeError('cannot build a distinct target set from stage.anglePoolDeg')
}

export function buildSwitchingPlan(seed: number, config: SwitchingConfig = SWITCHING_CONFIG): SwitchingPlan {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffff_ffff) {
    throw new RangeError('seed must be an unsigned 32-bit integer')
  }
  const rng = mulberry32(seed)
  const stage = config.stage
  const basePitch = stageSpawnPitchDeg(stage.distanceM, stage.targetScale)
  const trials: SwitchingTrialSpec[] = []
  const blocks: SwitchingBlockSpec[] = []
  let index = 0
  let previousSignature: string | null = null

  const makeTrial = (blockIndex: number, blockTrialIndex: number, warmup: boolean): SwitchingTrialSpec => {
    const picked = pickAngles(config, rng, previousSignature)
    previousSignature = picked.signature
    const activationOrder = shuffle([...Array(stage.targetCount).keys()], rng)
    const targets = activationOrder.map((slot, targetIndex) => {
      const yawOffsetDeg = picked.angles[slot] as number
      const pitchOffsetDeg =
        basePitch + (rng() * 2 - 1) * stage.pitchJitterDeg
      const radiusDeg = targetAngularRadiusDeg(
        targetHalfExtentM(stage.targetScale),
        stage.distanceM
      )
      return {
        id: targetIndex,
        yawOffsetDeg,
        pitchOffsetDeg,
        distanceM: stage.distanceM,
        scale: stage.targetScale,
        radiusDeg
      }
    })
    return {
      index,
      blockIndex,
      blockTrialIndex,
      warmup,
      targets,
      spawnYawDeg: 0,
      spawnPitchDeg: basePitch,
      trialLimitMs: stage.trialLimitMs
    }
  }

  const warmupStart = index
  for (let w = 0; w < stage.warmupTrials; w++) {
    trials.push(makeTrial(0, w, true))
    index++
  }
  blocks.push({ index: 0, firstTrialIndex: warmupStart, trialCount: stage.warmupTrials })

  const perBlock = stage.scoredTrials / stage.blocks
  for (let b = 0; b < stage.blocks; b++) {
    const blockIndex = blocks.length
    const firstTrialIndex = index
    for (let t = 0; t < perBlock; t++) {
      trials.push(makeTrial(blockIndex, t, false))
      index++
    }
    blocks.push({ index: blockIndex, firstTrialIndex, trialCount: perBlock })
  }

  return {
    seed,
    trials,
    blocks,
    estimatedSeconds: (trials.length * stage.trialLimitMs) / 1000
  }
}

export interface SwitchingAggregate {
  readonly trials: number
  readonly targets: number
  readonly hits: number
  readonly headshots: number
  readonly hitRatePct: number
  readonly headshotRatePct: number
  readonly meanCompletionMs: number | null
  readonly meanInitialAcquisitionMs: number | null
  readonly meanTransferMs: number | null
  readonly meanReacquisitionMs: number | null
  readonly sensorWarnings: number
}

export interface SwitchingBlockSummary extends SwitchingAggregate {
  readonly blockIndex: number
}

export interface SwitchingTrialRecord {
  readonly index: number
  readonly spec: SwitchingTrialSpec
  readonly metrics: SwitchingMetrics
  readonly timedOut: boolean
  readonly peakIps: number
  readonly sensorExceedsGuard: boolean
}

export interface SwitchingRunSnapshot {
  readonly version: 1
  readonly seed: number
  readonly sessionLimitMinutes: number
  readonly plan: SwitchingPlan
  readonly records: readonly SwitchingTrialRecord[]
  readonly elapsedMs: number
  readonly paused: boolean
}

const SNAPSHOT_VERSION = 1
const MAX_TICK_MS = 60_000

function meanOrNull(values: readonly number[]): number | null {
  if (values.length === 0) return null
  let sum = 0
  for (const value of values) sum += value
  return sum / values.length
}

function aggregate(records: readonly SwitchingTrialRecord[]): SwitchingAggregate {
  const targets = records.reduce((sum, record) => sum + record.metrics.targetCount, 0)
  const hits = records.reduce((sum, record) => sum + record.metrics.hits, 0)
  const headshots = records.reduce((sum, record) => sum + record.metrics.headshots, 0)
  return {
    trials: records.length,
    targets,
    hits,
    headshots,
    hitRatePct: targets === 0 ? 0 : (hits / targets) * 100,
    headshotRatePct: targets === 0 ? 0 : (headshots / targets) * 100,
    meanCompletionMs: meanOrNull(
      records.flatMap((record) => (record.metrics.completionTimeMs === null ? [] : [record.metrics.completionTimeMs]))
    ),
    meanInitialAcquisitionMs: meanOrNull(
      records.flatMap((record) =>
        record.metrics.initialAcquisitionMs === null ? [] : [record.metrics.initialAcquisitionMs]
      )
    ),
    meanTransferMs: meanOrNull(
      records.flatMap((record) => (record.metrics.meanTransferMs === null ? [] : [record.metrics.meanTransferMs]))
    ),
    meanReacquisitionMs: meanOrNull(
      records.flatMap((record) =>
        record.metrics.meanReacquisitionMs === null ? [] : [record.metrics.meanReacquisitionMs]
      )
    ),
    sensorWarnings: records.filter((record) => record.sensorExceedsGuard).length
  }
}

export interface SwitchingRunOptions {
  readonly seed: number
  readonly sessionLimitMinutes?: number
  readonly config?: SwitchingConfig
}

export class SwitchingRunner {
  readonly plan: SwitchingPlan
  readonly config: SwitchingConfig
  private readonly recordsInternal: SwitchingTrialRecord[] = []
  private readonly sessionLimitMs: number
  private nextIndex = 0
  private elapsed = 0
  private pausedState = false

  constructor(options: SwitchingRunOptions) {
    this.config = options.config ?? SWITCHING_CONFIG
    this.plan = buildSwitchingPlan(options.seed, this.config)
    const limitMinutes = options.sessionLimitMinutes ?? this.config.sessionCapMinutes
    if (!Number.isFinite(limitMinutes) || limitMinutes <= 0) {
      throw new RangeError('sessionLimitMinutes must be a positive finite number')
    }
    this.sessionLimitMs = limitMinutes * 60_000
  }

  static fromSnapshot(snapshot: SwitchingRunSnapshot, config: SwitchingConfig = SWITCHING_CONFIG): SwitchingRunner {
    if (snapshot.version !== SNAPSHOT_VERSION) throw new RangeError('unsupported snapshot version')
    const runner = new SwitchingRunner({ seed: snapshot.seed, sessionLimitMinutes: snapshot.sessionLimitMinutes, config })
    if (JSON.stringify(runner.plan) !== JSON.stringify(snapshot.plan)) {
      throw new RangeError('snapshot plan does not match the current configuration')
    }
    if (!Number.isFinite(snapshot.elapsedMs) || snapshot.elapsedMs < 0) {
      throw new RangeError('snapshot elapsedMs must be a non-negative finite number')
    }
    if (snapshot.records.length > snapshot.plan.trials.length) {
      throw new RangeError('snapshot has more records than planned trials')
    }
    for (let i = 0; i < snapshot.records.length; i++) {
      const record = snapshot.records[i] as SwitchingTrialRecord
      if (record.index !== i) throw new RangeError(`snapshot record ${i} has index ${record.index}`)
      if (record.spec.index !== i) throw new RangeError(`snapshot record ${i} spec index mismatch`)
    }
    runner.recordsInternal.push(...snapshot.records)
    runner.nextIndex = snapshot.records.length
    runner.elapsed = snapshot.elapsedMs
    runner.pausedState = snapshot.paused
    return runner
  }

  get records(): readonly SwitchingTrialRecord[] {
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

  get isPaused(): boolean {
    return this.pausedState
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

  get currentTrial(): SwitchingTrialSpec | null {
    return this.isComplete ? null : (this.plan.trials[this.nextIndex] as SwitchingTrialSpec)
  }

  tick(deltaMs: number): void {
    if (!Number.isFinite(deltaMs) || deltaMs < 0) throw new RangeError('deltaMs must be a non-negative finite number')
    if (this.pausedState || this.isComplete) return
    this.elapsed += Math.min(deltaMs, MAX_TICK_MS)
  }

  pause(): void {
    this.pausedState = true
  }

  resume(): void {
    this.pausedState = false
  }

  beginTrial(): SwitchingTrialSpec {
    if (this.pausedState) throw new Error('cannot begin a trial while paused')
    if (this.isComplete) throw new Error('switching run is complete')
    if (this.sessionExpired) throw new Error('session time limit reached; continue in a new session')
    return this.plan.trials[this.nextIndex] as SwitchingTrialSpec
  }

  completeTrial(
    metrics: SwitchingMetrics,
    sensor: { peakIps: number; sensorExceedsGuard: boolean },
    timedOut: boolean
  ): SwitchingTrialRecord {
    if (this.pausedState) throw new Error('cannot complete a trial while paused')
    if (this.isComplete) throw new Error('switching run is complete')
    const spec = this.plan.trials[this.nextIndex] as SwitchingTrialSpec
    if (!Number.isFinite(sensor.peakIps) || sensor.peakIps < 0) throw new RangeError('peakIps must be non-negative')
    if (typeof sensor.sensorExceedsGuard !== 'boolean') throw new RangeError('sensorExceedsGuard must be a boolean')
    const record: SwitchingTrialRecord = {
      index: spec.index,
      spec,
      metrics,
      timedOut,
      peakIps: sensor.peakIps,
      sensorExceedsGuard: sensor.sensorExceedsGuard
    }
    this.recordsInternal.push(record)
    this.nextIndex++
    return record
  }

  blockSummary(blockIndex: number): SwitchingBlockSummary {
    const block = this.plan.blocks[blockIndex]
    if (block === undefined) throw new RangeError(`unknown block ${blockIndex}`)
    const end = block.firstTrialIndex + block.trialCount
    if (this.nextIndex < end) throw new Error(`block ${blockIndex} is not finished yet`)
    return {
      blockIndex,
      ...aggregate(this.recordsInternal.slice(block.firstTrialIndex, end))
    }
  }

  overallSummary(): SwitchingAggregate {
    return aggregate(this.recordsInternal)
  }

  snapshot(): SwitchingRunSnapshot {
    return {
      version: SNAPSHOT_VERSION,
      seed: this.plan.seed,
      sessionLimitMinutes: this.sessionLimitMs / 60_000,
      plan: this.plan,
      records: this.recordsInternal.map((record) => record),
      elapsedMs: this.elapsed,
      paused: this.pausedState
    }
  }
}

export type SwitchingPhase = 'ready' | 'aiming' | 'block-result' | 'complete' | 'paused' | 'limit'

interface MutableOutcome {
  activatedAtMs: number
  hitAtMs: number | null
  headshot: boolean
}

export interface ActiveSwitchingTrial {
  readonly spec: SwitchingTrialSpec
  readonly startTMs: number
  readonly endTMs: number
  readonly activeIndex: number
}

export interface SwitchingSessionSnapshot {
  readonly version: 1
  readonly seed: number
  readonly sessionLimitMinutes: number
  readonly sessionElapsedMs: number
  readonly paused: boolean
  readonly phase: Exclude<SwitchingPhase, 'paused'>
  readonly runner: SwitchingRunSnapshot
}

const INITIAL_SAMPLE_CAPACITY = 512
const MAX_TRIAL_SAMPLES = 131_072

class TrialRecorder {
  private t = new Float64Array(INITIAL_SAMPLE_CAPACITY)
  private yaw = new Float64Array(INITIAL_SAMPLE_CAPACITY)
  private pitch = new Float64Array(INITIAL_SAMPLE_CAPACITY)
  private n = 0

  reset(): void {
    this.n = 0
  }

  push(tMs: number, yawDeg: number, pitchDeg: number): void {
    if (this.n === this.t.length) {
      if (this.n >= MAX_TRIAL_SAMPLES) throw new RangeError('switching trial exceeded the capture capacity')
      const capacity = Math.min(this.t.length * 2, MAX_TRIAL_SAMPLES)
      const t = new Float64Array(capacity)
      const yaw = new Float64Array(capacity)
      const pitch = new Float64Array(capacity)
      t.set(this.t)
      yaw.set(this.yaw)
      pitch.set(this.pitch)
      this.t = t
      this.yaw = yaw
      this.pitch = pitch
    }
    this.t[this.n] = tMs
    this.yaw[this.n] = yawDeg
    this.pitch[this.n] = pitchDeg
    this.n++
  }

  window(): SampleWindow {
    return { count: this.n, tMs: this.t, yawDeg: this.yaw, pitchDeg: this.pitch }
  }
}

function assertFinite(value: number, name: string): void {
  if (!Number.isFinite(value)) throw new RangeError(`${name} must be a finite number`)
}

export class SwitchingSession {
  readonly seed: number
  readonly sessionLimitMinutes: number
  readonly config: SwitchingConfig
  private runner: SwitchingRunner
  private readonly sessionLimitMs: number
  private readonly recorder = new TrialRecorder()
  private phaseState: SwitchingPhase = 'ready'
  private phaseBeforePause: Exclude<SwitchingPhase, 'paused'> = 'ready'
  private activeState: ActiveSwitchingTrial | null = null
  private outcomes: MutableOutcome[] = []
  private elapsed = 0
  private lastSampleT = 0

  constructor(options: { seed: number; sessionLimitMinutes?: number; config?: SwitchingConfig }) {
    this.seed = options.seed
    this.config = options.config ?? SWITCHING_CONFIG
    this.runner = new SwitchingRunner({
      seed: options.seed,
      sessionLimitMinutes: options.sessionLimitMinutes,
      config: this.config
    })
    this.sessionLimitMinutes = options.sessionLimitMinutes ?? this.config.sessionCapMinutes
    if (!Number.isFinite(this.sessionLimitMinutes) || this.sessionLimitMinutes <= 0) {
      throw new RangeError('sessionLimitMinutes must be a positive finite number')
    }
    this.sessionLimitMs = this.sessionLimitMinutes * 60_000
  }

  static fromSnapshot(snapshot: SwitchingSessionSnapshot, config: SwitchingConfig = SWITCHING_CONFIG): SwitchingSession {
    if (snapshot.version !== SNAPSHOT_VERSION) throw new RangeError('unsupported session snapshot version')
    if (!Number.isFinite(snapshot.sessionElapsedMs) || snapshot.sessionElapsedMs < 0) {
      throw new RangeError('session snapshot sessionElapsedMs must be non-negative')
    }
    const session = new SwitchingSession({
      seed: snapshot.seed,
      sessionLimitMinutes: snapshot.sessionLimitMinutes,
      config
    })
    session.runner = SwitchingRunner.fromSnapshot({ ...snapshot.runner, paused: false }, config)
    session.elapsed = snapshot.sessionElapsedMs
    session.phaseState = snapshot.phase
    if (snapshot.paused) session.pause()
    return session
  }

  get phase(): SwitchingPhase {
    return this.phaseState
  }

  get activeTrial(): ActiveSwitchingTrial | null {
    return this.activeState
  }

  get isPaused(): boolean {
    return this.phaseState === 'paused'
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

  get completedTrials(): number {
    return this.runner.completedTrials
  }

  get totalTrials(): number {
    return this.runner.totalTrials
  }

  progress(): { completedTrials: number; totalTrials: number; complete: boolean } {
    return {
      completedTrials: this.runner.completedTrials,
      totalTrials: this.runner.totalTrials,
      complete: this.runner.isComplete
    }
  }

  overallSummary(): SwitchingAggregate {
    return this.runner.overallSummary()
  }

  lastBlockSummary(): SwitchingBlockSummary | null {
    if (this.phaseState !== 'block-result') return null
    let finished = -1
    for (const block of this.runner.plan.blocks) {
      if (block.firstTrialIndex + block.trialCount <= this.runner.completedTrials) finished = block.index
    }
    return finished < 0 ? null : this.runner.blockSummary(finished)
  }

  beginTrial(tMs: number): ActiveSwitchingTrial | null {
    assertFinite(tMs, 'tMs')
    if (this.phaseState === 'paused') throw new Error('the session is paused')
    if (this.phaseState === 'complete') throw new Error('the session is complete')
    if (this.phaseState === 'block-result') throw new Error('acknowledge the block result first')
    if (this.phaseState === 'limit') throw new Error('the session time limit has been reached')
    if (this.activeState !== null) throw new Error('a switching trial is already active')
    if (this.sessionExpired) {
      this.phaseState = 'limit'
      return null
    }
    const spec = this.runner.beginTrial()
    this.recorder.reset()
    this.outcomes = spec.targets.map((_, index) => ({
      activatedAtMs: index === 0 ? tMs : Number.POSITIVE_INFINITY,
      hitAtMs: null,
      headshot: false
    }))
    this.lastSampleT = tMs
    const active: ActiveSwitchingTrial = {
      spec,
      startTMs: tMs,
      endTMs: tMs + spec.trialLimitMs,
      activeIndex: 0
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
    if (tMs < active.startTMs || tMs > active.endTMs) return
    if (tMs < this.lastSampleT) throw new RangeError('sample timestamps must not regress within a trial')
    this.lastSampleT = tMs
    this.recorder.push(tMs, yawDeg, pitchDeg)
  }

  trialDue(tMs: number): boolean {
    assertFinite(tMs, 'tMs')
    return this.activeState !== null && tMs >= this.activeState.endTMs
  }

  /** A shot at the active target. Returns the record when the trial completes. */
  shot(
    tMs: number,
    targetIndex: number,
    result: ShotOutcome,
    sensor: { peakIps: number; sensorExceedsGuard: boolean }
  ): SwitchingTrialRecord | null {
    assertFinite(tMs, 'tMs')
    const active = this.activeState
    if (active === null) return null
    if (tMs < active.startTMs || tMs > active.endTMs) return null
    if (targetIndex !== active.activeIndex) return null
    if (!result.hit) return null
    const outcome = this.outcomes[active.activeIndex]
    if (outcome === undefined) return null
    outcome.hitAtMs = tMs
    outcome.headshot = result.headshot
    const nextIndex = active.activeIndex + 1
    if (nextIndex < this.outcomes.length) {
      ;(this.outcomes[nextIndex] as MutableOutcome).activatedAtMs = tMs
      this.activeState = { ...active, activeIndex: nextIndex }
      return null
    }
    return this.finalize(tMs, sensor, false)
  }

  sweep(tMs: number, sensor: { peakIps: number; sensorExceedsGuard: boolean }): SwitchingTrialRecord | null {
    assertFinite(tMs, 'tMs')
    if (this.phaseState !== 'aiming' || this.activeState === null) return null
    if (tMs < this.activeState.endTMs) return null
    return this.finalize(this.activeState.endTMs, sensor, true)
  }

  private finalize(atMs: number, sensor: { peakIps: number; sensorExceedsGuard: boolean }, timedOut: boolean): SwitchingTrialRecord {
    const active = this.activeState
    if (active === null) throw new Error('no active switching trial')
    const outcomes: SwitchTargetOutcome[] = this.outcomes.map((outcome) => ({
      activatedAtMs: Number.isFinite(outcome.activatedAtMs) ? outcome.activatedAtMs : active.endTMs,
      hitAtMs: outcome.hitAtMs,
      headshot: outcome.headshot
    }))
    const metrics = computeSwitchingMetrics({
      samples: this.recorder.window(),
      spawnTMs: active.startTMs,
      endTMs: atMs,
      targets: active.spec.targets,
      outcomes
    })
    const record = this.runner.completeTrial(metrics, sensor, timedOut)
    this.activeState = null
    this.recorder.reset()
    this.outcomes = []
    const block = this.runner.plan.blocks[record.spec.blockIndex]
    if (block === undefined) throw new RangeError(`trial ${record.index} references an unknown block`)
    this.phaseState = record.spec.blockTrialIndex === block.trialCount - 1 ? 'block-result' : 'aiming'
    return record
  }

  pause(): void {
    if (this.phaseState === 'complete' || this.phaseState === 'limit') return
    this.activeState = null
    this.recorder.reset()
    this.outcomes = []
    if (this.phaseState !== 'paused') {
      this.phaseBeforePause = this.phaseState
      this.phaseState = 'paused'
    }
    this.runner.pause()
  }

  resume(): void {
    if (this.phaseState !== 'paused') return
    this.runner.resume()
    this.phaseState = this.phaseBeforePause
  }

  tick(deltaMs: number): void {
    assertFinite(deltaMs, 'deltaMs')
    if (deltaMs < 0) throw new RangeError('deltaMs must be a non-negative finite number')
    if (this.phaseState === 'paused' || this.phaseState === 'complete') return
    this.elapsed += Math.min(deltaMs, MAX_TICK_MS)
    if (this.phaseState !== 'limit') this.runner.tick(Math.min(deltaMs, MAX_TICK_MS))
  }

  acknowledgeBlock(): void {
    if (this.phaseState !== 'block-result') throw new Error('no block result to acknowledge')
    this.phaseState = this.runner.isComplete ? 'complete' : 'aiming'
  }

  snapshot(): SwitchingSessionSnapshot {
    if (this.activeState !== null) throw new Error('snapshotting mid-trial is not supported')
    const paused = this.phaseState === 'paused'
    const phase: Exclude<SwitchingPhase, 'paused'> =
      this.phaseState === 'paused' ? this.phaseBeforePause : this.phaseState
    return {
      version: SNAPSHOT_VERSION,
      seed: this.seed,
      sessionLimitMinutes: this.sessionLimitMinutes,
      sessionElapsedMs: this.elapsed,
      paused,
      phase,
      runner: { ...this.runner.snapshot(), paused: false }
    }
  }
}
