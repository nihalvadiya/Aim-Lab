/**
 * Stage 6 peek-flick and Stage 7 scoped-flick: planning, run state and session
 * capture (PART B 6 Stages 6–7, B7 flick metrics, B2 snapshots).
 *
 * Both stages are one-shot peek trials: the target is hidden for a reaction
 * delay, appears at head height, and the first shot ends the trial. Stage 6
 * varies the weapon; Stage 7 varies the Operator zoom and carries the scope
 * state/dwell supplied by the viewport. Stopped/moving tags come from the
 * viewport's simulated A/D strafe, so stop discipline is measured without
 * pretending the aim simulator has full player locomotion.
 */
import stage6Json from '../../stage6.json'
import stage7Json from '../../stage7.json'
import { targetAngularRadiusDeg, targetHalfExtentM } from '../../core/targets'
import { analysisConfigFor } from '../../core/stages'
import { FRONT_FACING_OFFSET_LIMIT_DEG, stageSpawnPitchDeg } from '../../core/stages'
import { weaponByName } from '../../core/weapons'
import { mulberry32 } from '../../core/stats'
import { deriveFlickMetrics, type FlickTrialMetrics, type SampleWindow } from '../../core/flick'

export type PeekStageId = 'stage6' | 'stage7'

export interface PeekCondition {
  readonly key: string
  readonly label: string
  readonly weapon: string
  readonly zoom?: number
}

export interface PeekStageDefinition {
  readonly id: PeekStageId
  readonly name: string
  readonly conditions: readonly PeekCondition[]
  readonly targetDistanceM: number
  readonly targetScale: number
  readonly offsetsDeg: readonly number[]
  readonly pitchJitterDeg: number
  readonly peekDelayMinMs: number
  readonly peekDelayMaxMs: number
  readonly responseWindowMs: number
  readonly scopeInMs?: number
  readonly trialsPerCondition: number
  readonly warmupTrials: number
  readonly interTrialMs: number
}

export interface PeekConfig {
  readonly provenance: { readonly status: string; readonly verifiedAt: string; readonly patch: string; readonly note: string }
  readonly stage: PeekStageDefinition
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

export function validatePeekConfig(c: PeekConfig): PeekConfig {
  const s = c.stage
  if (s.id !== 'stage6' && s.id !== 'stage7') throw new RangeError('stage.id must be stage6 or stage7')
  if (!Array.isArray(s.conditions) || s.conditions.length === 0) throw new RangeError('stage.conditions must not be empty')
  const keys = new Set<string>()
  for (const condition of s.conditions) {
    if (typeof condition.key !== 'string' || condition.key.length === 0) throw new RangeError('condition.key is required')
    if (keys.has(condition.key)) throw new RangeError('condition keys must be distinct')
    keys.add(condition.key)
    if (weaponByName(condition.weapon) === null) throw new RangeError(`unknown weapon "${condition.weapon}"`)
    if (s.id === 'stage7') {
      assertPositive(condition.zoom ?? Number.NaN, `condition ${condition.key}.zoom`)
    } else if (condition.zoom !== undefined) {
      throw new RangeError('Stage 6 conditions must not set zoom')
    }
  }
  assertPositive(s.targetDistanceM, 'stage.targetDistanceM')
  if (!Number.isFinite(s.targetScale) || s.targetScale < 0.5 || s.targetScale > 2) {
    throw new RangeError('stage.targetScale must be in 0.5-2')
  }
  if (!Array.isArray(s.offsetsDeg) || s.offsetsDeg.length === 0) throw new RangeError('stage.offsetsDeg must not be empty')
  const offsets = new Set<number>()
  for (const offset of s.offsetsDeg) {
    if (!Number.isFinite(offset) || offset <= 0) throw new RangeError('stage.offsetsDeg entries must be positive finite numbers')
    if (offset >= FRONT_FACING_OFFSET_LIMIT_DEG) {
      throw new RangeError('stage.offsetsDeg entries must stay inside the forward spawn cone')
    }
    if (offsets.has(offset)) throw new RangeError('stage.offsetsDeg entries must be distinct')
    offsets.add(offset)
  }
  assertNonNegative(s.pitchJitterDeg, 'stage.pitchJitterDeg')
  assertNonNegative(s.peekDelayMinMs, 'stage.peekDelayMinMs')
  assertNonNegative(s.peekDelayMaxMs, 'stage.peekDelayMaxMs')
  if (s.peekDelayMaxMs < s.peekDelayMinMs) throw new RangeError('stage.peekDelayMaxMs must not precede min')
  assertPositive(s.responseWindowMs, 'stage.responseWindowMs')
  if (s.scopeInMs !== undefined) assertNonNegative(s.scopeInMs, 'stage.scopeInMs')
  assertPositiveInteger(s.trialsPerCondition, 'stage.trialsPerCondition')
  assertPositiveInteger(s.warmupTrials, 'stage.warmupTrials')
  assertNonNegative(s.interTrialMs, 'stage.interTrialMs')
  assertPositive(c.blockCapSeconds, 'blockCapSeconds')
  assertPositive(c.sessionCapMinutes, 'sessionCapMinutes')
  const blockMs = s.trialsPerCondition * (s.peekDelayMaxMs + s.responseWindowMs)
  if (blockMs / 1000 > c.blockCapSeconds) throw new RangeError('a peek block exceeds blockCapSeconds')
  return c
}

export const PEEK6_CONFIG: PeekConfig = validatePeekConfig(stage6Json as unknown as PeekConfig)
export const PEEK7_CONFIG: PeekConfig = validatePeekConfig(stage7Json as unknown as PeekConfig)

export function configForPeekStage(id: PeekStageId): PeekConfig {
  return id === 'stage6' ? PEEK6_CONFIG : PEEK7_CONFIG
}

export interface PeekTrialSpec {
  readonly index: number
  readonly blockIndex: number
  readonly blockTrialIndex: number
  readonly warmup: boolean
  readonly conditionKey: string
  readonly conditionLabel: string
  readonly weapon: string
  readonly zoom: number | null
  readonly direction: 'left' | 'right'
  readonly targetYawOffsetDeg: number
  readonly targetPitchOffsetDeg: number
  readonly targetRadiusDeg: number
  readonly distanceM: number
  readonly targetScale: number
  readonly spawnYawDeg: number
  readonly spawnPitchDeg: number
  readonly peekDelayMs: number
  readonly responseWindowMs: number
  readonly scopeInMs: number
}

export interface PeekBlockSpec {
  readonly index: number
  readonly conditionKey: string
  readonly firstTrialIndex: number
  readonly trialCount: number
}

export interface PeekPlan {
  readonly stageId: PeekStageId
  readonly seed: number
  readonly trials: readonly PeekTrialSpec[]
  readonly blocks: readonly PeekBlockSpec[]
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

export function buildPeekPlan(seed: number, config: PeekConfig): PeekPlan {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffff_ffff) {
    throw new RangeError('seed must be an unsigned 32-bit integer')
  }
  const rng = mulberry32(seed)
  const stage = config.stage
  const basePitch = stageSpawnPitchDeg(stage.targetDistanceM, stage.targetScale)
  const radiusDeg = targetAngularRadiusDeg(
    targetHalfExtentM(stage.targetScale),
    stage.targetDistanceM
  )
  const trials: PeekTrialSpec[] = []
  const blocks: PeekBlockSpec[] = []
  let index = 0
  let previousSigned: number | null = null

  const makeTrial = (condition: PeekCondition, blockIndex: number, blockTrialIndex: number, warmup: boolean): PeekTrialSpec => {
    const direction = blockTrialIndex % 2 === 0 ? 'right' : 'left'
    const magnitudePool = shuffle([...stage.offsetsDeg], rng)
    let magnitude = magnitudePool[0] as number
    let signed = (direction === 'right' ? 1 : -1) * magnitude
    if (signed === previousSigned) {
      magnitude = magnitudePool[1] ?? magnitude
      signed = (direction === 'right' ? 1 : -1) * magnitude
    }
    previousSigned = signed
    const peekDelayMs = stage.peekDelayMinMs + rng() * (stage.peekDelayMaxMs - stage.peekDelayMinMs)
    const pitchJitterDeg = (rng() * 2 - 1) * stage.pitchJitterDeg
    return {
      index,
      blockIndex,
      blockTrialIndex,
      warmup,
      conditionKey: condition.key,
      conditionLabel: condition.label,
      weapon: condition.weapon,
      zoom: condition.zoom ?? null,
      direction,
      targetYawOffsetDeg: signed,
      targetPitchOffsetDeg: -pitchJitterDeg,
      targetRadiusDeg: radiusDeg,
      distanceM: stage.targetDistanceM,
      targetScale: stage.targetScale,
      spawnYawDeg: 0,
      spawnPitchDeg: basePitch + pitchJitterDeg,
      peekDelayMs,
      responseWindowMs: stage.responseWindowMs,
      scopeInMs: stage.scopeInMs ?? 0
    }
  }

  const warmupCondition = stage.conditions[0] as PeekCondition
  const warmupStart = index
  for (let w = 0; w < stage.warmupTrials; w++) {
    trials.push(makeTrial(warmupCondition, 0, w, true))
    index++
  }
  blocks.push({ index: 0, conditionKey: warmupCondition.key, firstTrialIndex: warmupStart, trialCount: stage.warmupTrials })

  for (const condition of stage.conditions) {
    const blockIndex = blocks.length
    const firstTrialIndex = index
    for (let t = 0; t < stage.trialsPerCondition; t++) {
      trials.push(makeTrial(condition, blockIndex, t, false))
      index++
    }
    blocks.push({ index: blockIndex, conditionKey: condition.key, firstTrialIndex, trialCount: stage.trialsPerCondition })
  }

  return {
    stageId: stage.id,
    seed,
    trials,
    blocks,
    estimatedSeconds: trials.reduce(
      (sum, trial) => sum + (trial.peekDelayMs + trial.responseWindowMs) / 1000,
      0
    )
  }
}

export interface PeekTrialRecord {
  readonly index: number
  readonly spec: PeekTrialSpec
  /** Null on a timeout or an unusable capture; the trial still counts. */
  readonly metrics: FlickTrialMetrics | null
  readonly timedOut: boolean
  readonly stoppedAtShot: boolean
  readonly playerSpeedMps: number
  readonly scoped: boolean
  readonly scopeReady: boolean
  readonly scopeHeldMs: number
  readonly peakIps: number
  readonly sensorExceedsGuard: boolean
}

export interface PeekAggregate {
  readonly trials: number
  readonly valid: number
  readonly timeouts: number
  readonly hits: number
  readonly headshots: number
  readonly hitRatePct: number
  readonly headshotRatePct: number
  readonly stoppedShotPct: number
  readonly scopedReadyPct: number
  readonly meanReactionMs: number | null
  readonly meanTimeToClickMs: number | null
  readonly meanAbsBallisticErrorRadii: number | null
  readonly sensorWarnings: number
}

export interface PeekBlockSummary extends PeekAggregate {
  readonly blockIndex: number
  readonly conditionKey: string
  readonly conditionLabel: string
}

export interface PeekConditionSummary extends PeekAggregate {
  readonly conditionKey: string
  readonly conditionLabel: string
}

export interface PeekRunSnapshot {
  readonly version: 1
  readonly stageId: PeekStageId
  readonly seed: number
  readonly sessionLimitMinutes: number
  readonly plan: PeekPlan
  readonly records: readonly PeekTrialRecord[]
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

function aggregate(records: readonly PeekTrialRecord[]): PeekAggregate {
  const validRecords = records.filter((record) => record.metrics !== null)
  const metrics = validRecords.map((record) => record.metrics as FlickTrialMetrics)
  const hits = metrics.filter((metric) => metric.hit).length
  const headshots = metrics.filter((metric) => metric.headshot).length
  const stopped = validRecords.filter((record) => record.stoppedAtShot).length
  const scoped = records.filter((record) => record.scoped)
  const ready = scoped.filter((record) => record.scopeReady).length
  return {
    trials: records.length,
    valid: validRecords.length,
    timeouts: records.filter((record) => record.timedOut).length,
    hits,
    headshots,
    hitRatePct: validRecords.length === 0 ? 0 : (hits / validRecords.length) * 100,
    headshotRatePct: validRecords.length === 0 ? 0 : (headshots / validRecords.length) * 100,
    stoppedShotPct: validRecords.length === 0 ? 0 : (stopped / validRecords.length) * 100,
    scopedReadyPct: scoped.length === 0 ? 100 : (ready / scoped.length) * 100,
    meanReactionMs: meanOrNull(metrics.flatMap((metric) => (metric.reactionTimeMs === null ? [] : [metric.reactionTimeMs]))),
    meanTimeToClickMs: meanOrNull(metrics.map((metric) => metric.timeToClickMs)),
    meanAbsBallisticErrorRadii: meanOrNull(
      validRecords.map((record) => Math.abs((record.metrics as FlickTrialMetrics).ballisticErrorDeg) / record.spec.targetRadiusDeg)
    ),
    sensorWarnings: records.filter((record) => record.sensorExceedsGuard).length
  }
}

export interface PeekRunOptions {
  readonly seed: number
  readonly sessionLimitMinutes?: number
  readonly config: PeekConfig
}

export class PeekRunner {
  readonly plan: PeekPlan
  readonly config: PeekConfig
  private readonly recordsInternal: PeekTrialRecord[] = []
  private readonly sessionLimitMs: number
  private nextIndex = 0
  private elapsed = 0
  private pausedState = false

  constructor(options: PeekRunOptions) {
    this.config = options.config
    this.plan = buildPeekPlan(options.seed, this.config)
    const limitMinutes = options.sessionLimitMinutes ?? this.config.sessionCapMinutes
    if (!Number.isFinite(limitMinutes) || limitMinutes <= 0) throw new RangeError('sessionLimitMinutes must be positive')
    this.sessionLimitMs = limitMinutes * 60_000
  }

  static fromSnapshot(snapshot: PeekRunSnapshot, config: PeekConfig): PeekRunner {
    if (snapshot.version !== SNAPSHOT_VERSION) throw new RangeError('unsupported snapshot version')
    const runner = new PeekRunner({ seed: snapshot.seed, sessionLimitMinutes: snapshot.sessionLimitMinutes, config })
    if (JSON.stringify(runner.plan) !== JSON.stringify(snapshot.plan)) {
      throw new RangeError('snapshot plan does not match the current configuration')
    }
    if (!Number.isFinite(snapshot.elapsedMs) || snapshot.elapsedMs < 0) throw new RangeError('invalid elapsedMs')
    if (snapshot.records.length > snapshot.plan.trials.length) throw new RangeError('too many records')
    for (let i = 0; i < snapshot.records.length; i++) {
      const record = snapshot.records[i] as PeekTrialRecord
      if (record.index !== i || record.spec.index !== i) throw new RangeError(`snapshot record ${i} index mismatch`)
    }
    runner.recordsInternal.push(...snapshot.records)
    runner.nextIndex = snapshot.records.length
    runner.elapsed = snapshot.elapsedMs
    runner.pausedState = snapshot.paused
    return runner
  }

  get records(): readonly PeekTrialRecord[] {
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
  get currentTrial(): PeekTrialSpec | null {
    return this.isComplete ? null : (this.plan.trials[this.nextIndex] as PeekTrialSpec)
  }

  tick(deltaMs: number): void {
    if (!Number.isFinite(deltaMs) || deltaMs < 0) throw new RangeError('deltaMs must be non-negative')
    if (this.pausedState || this.isComplete) return
    this.elapsed += Math.min(deltaMs, MAX_TICK_MS)
  }
  pause(): void {
    this.pausedState = true
  }
  resume(): void {
    this.pausedState = false
  }
  beginTrial(): PeekTrialSpec {
    if (this.pausedState) throw new Error('cannot begin a trial while paused')
    if (this.isComplete) throw new Error('peek run is complete')
    if (this.sessionExpired) throw new Error('session time limit reached')
    return this.plan.trials[this.nextIndex] as PeekTrialSpec
  }
  completeTrial(
    metrics: FlickTrialMetrics | null,
    meta: {
      timedOut: boolean
      stoppedAtShot: boolean
      playerSpeedMps: number
      scoped: boolean
      scopeReady: boolean
      scopeHeldMs: number
      peakIps: number
      sensorExceedsGuard: boolean
    }
  ): PeekTrialRecord {
    if (this.pausedState) throw new Error('cannot complete a trial while paused')
    if (this.isComplete) throw new Error('peek run is complete')
    const spec = this.plan.trials[this.nextIndex] as PeekTrialSpec
    if (!Number.isFinite(meta.peakIps) || meta.peakIps < 0) throw new RangeError('peakIps must be non-negative')
    const record: PeekTrialRecord = { index: spec.index, spec, metrics, ...meta }
    this.recordsInternal.push(record)
    this.nextIndex++
    return record
  }

  blockSummary(blockIndex: number): PeekBlockSummary {
    const block = this.plan.blocks[blockIndex]
    if (block === undefined) throw new RangeError(`unknown block ${blockIndex}`)
    const end = block.firstTrialIndex + block.trialCount
    if (this.nextIndex < end) throw new Error(`block ${blockIndex} is not finished yet`)
    const label = this.plan.trials[block.firstTrialIndex]?.conditionLabel ?? block.conditionKey
    return {
      blockIndex,
      conditionKey: block.conditionKey,
      conditionLabel: label,
      ...aggregate(this.recordsInternal.slice(block.firstTrialIndex, end))
    }
  }

  conditionSummaries(): PeekConditionSummary[] {
    const summaries: PeekConditionSummary[] = []
    for (const condition of this.config.stage.conditions) {
      const records = this.recordsInternal.filter((record) => record.spec.conditionKey === condition.key)
      if (records.length === 0) continue
      summaries.push({ conditionKey: condition.key, conditionLabel: condition.label, ...aggregate(records) })
    }
    return summaries
  }

  snapshot(): PeekRunSnapshot {
    return {
      version: SNAPSHOT_VERSION,
      stageId: this.plan.stageId,
      seed: this.plan.seed,
      sessionLimitMinutes: this.sessionLimitMs / 60_000,
      plan: this.plan,
      records: this.recordsInternal.map((record) => record),
      elapsedMs: this.elapsed,
      paused: this.pausedState
    }
  }
}

export type PeekPhase = 'ready' | 'aiming' | 'block-result' | 'complete' | 'paused' | 'limit'

export interface ActivePeekTrial {
  readonly spec: PeekTrialSpec
  readonly startTMs: number
  readonly appearTMs: number
  readonly endTMs: number
}

export interface PeekSessionSnapshot {
  readonly version: 1
  readonly stageId: PeekStageId
  readonly seed: number
  readonly sessionLimitMinutes: number
  readonly sessionElapsedMs: number
  readonly paused: boolean
  readonly phase: Exclude<PeekPhase, 'paused'>
  readonly runner: PeekRunSnapshot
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
      if (this.n >= MAX_TRIAL_SAMPLES) throw new RangeError('peek trial exceeded capture capacity')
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

export interface PeekShotMeta {
  readonly stopped: boolean
  readonly playerSpeedMps: number
  readonly scoped: boolean
  readonly scopeReady: boolean
  readonly scopeHeldMs: number
}

export class PeekSession {
  readonly seed: number
  readonly sessionLimitMinutes: number
  readonly config: PeekConfig
  private runner: PeekRunner
  private readonly sessionLimitMs: number
  private readonly recorder = new TrialRecorder()
  private phaseState: PeekPhase = 'ready'
  private phaseBeforePause: Exclude<PeekPhase, 'paused'> = 'ready'
  private activeState: ActivePeekTrial | null = null
  private elapsed = 0
  private lastSampleT = 0

  constructor(options: { seed: number; sessionLimitMinutes?: number; config: PeekConfig }) {
    this.seed = options.seed
    this.config = options.config
    this.runner = new PeekRunner({
      seed: options.seed,
      sessionLimitMinutes: options.sessionLimitMinutes,
      config: this.config
    })
    this.sessionLimitMinutes = options.sessionLimitMinutes ?? this.config.sessionCapMinutes
    if (!Number.isFinite(this.sessionLimitMinutes) || this.sessionLimitMinutes <= 0) {
      throw new RangeError('sessionLimitMinutes must be positive')
    }
    this.sessionLimitMs = this.sessionLimitMinutes * 60_000
  }

  static fromSnapshot(snapshot: PeekSessionSnapshot, config: PeekConfig): PeekSession {
    if (snapshot.version !== SNAPSHOT_VERSION) throw new RangeError('unsupported session snapshot version')
    if (!Number.isFinite(snapshot.sessionElapsedMs) || snapshot.sessionElapsedMs < 0) {
      throw new RangeError('sessionElapsedMs must be non-negative')
    }
    const session = new PeekSession({ seed: snapshot.seed, sessionLimitMinutes: snapshot.sessionLimitMinutes, config })
    session.runner = PeekRunner.fromSnapshot({ ...snapshot.runner, paused: false }, config)
    session.elapsed = snapshot.sessionElapsedMs
    session.phaseState = snapshot.phase
    if (snapshot.paused) session.pause()
    return session
  }

  get phase(): PeekPhase {
    return this.phaseState
  }
  get activeTrial(): ActivePeekTrial | null {
    return this.activeState
  }
  get isPaused(): boolean {
    return this.phaseState === 'paused'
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
  conditionSummaries(): PeekConditionSummary[] {
    return this.runner.conditionSummaries()
  }
  lastBlockSummary(): PeekBlockSummary | null {
    if (this.phaseState !== 'block-result') return null
    let finished = -1
    for (const block of this.runner.plan.blocks) {
      if (block.firstTrialIndex + block.trialCount <= this.runner.completedTrials) finished = block.index
    }
    return finished < 0 ? null : this.runner.blockSummary(finished)
  }

  beginTrial(tMs: number): ActivePeekTrial | null {
    assertFinite(tMs, 'tMs')
    if (this.phaseState === 'paused') throw new Error('the session is paused')
    if (this.phaseState === 'complete') throw new Error('the session is complete')
    if (this.phaseState === 'block-result') throw new Error('acknowledge the block result first')
    if (this.phaseState === 'limit') throw new Error('the session time limit has been reached')
    if (this.activeState !== null) throw new Error('a peek trial is already active')
    if (this.sessionExpired) {
      this.phaseState = 'limit'
      return null
    }
    const spec = this.runner.beginTrial()
    this.recorder.reset()
    const appearTMs = tMs + spec.peekDelayMs
    const active: ActivePeekTrial = {
      spec,
      startTMs: tMs,
      appearTMs,
      endTMs: appearTMs + spec.responseWindowMs
    }
    this.activeState = active
    this.lastSampleT = appearTMs
    this.phaseState = 'aiming'
    return active
  }

  sample(tMs: number, yawDeg: number, pitchDeg: number): void {
    const active = this.activeState
    if (active === null) return
    assertFinite(tMs, 'tMs')
    assertFinite(yawDeg, 'yawDeg')
    assertFinite(pitchDeg, 'pitchDeg')
    if (tMs < active.appearTMs || tMs > active.endTMs) return
    if (tMs < this.lastSampleT) throw new RangeError('sample timestamps must not regress')
    this.lastSampleT = tMs
    this.recorder.push(tMs, yawDeg, pitchDeg)
  }

  trialDue(tMs: number): boolean {
    assertFinite(tMs, 'tMs')
    return this.activeState !== null && tMs >= this.activeState.endTMs
  }

  shot(
    tMs: number,
    shot: { yawDeg: number; pitchDeg: number; hit: boolean; headshot: boolean; bodyshot: boolean },
    meta: PeekShotMeta,
    sensor: { peakIps: number; sensorExceedsGuard: boolean }
  ): PeekTrialRecord | null {
    assertFinite(tMs, 'tMs')
    const active = this.activeState
    if (active === null) return null
    if (tMs < active.appearTMs || tMs > active.endTMs) return null
    let metrics: FlickTrialMetrics | null = null
    try {
      metrics = deriveFlickMetrics({
        samples: this.recorder.window(),
        spawnTMs: active.appearTMs,
        clickTMs: tMs,
        spawnYawDeg: active.spec.spawnYawDeg,
        spawnPitchDeg: active.spec.spawnPitchDeg,
        clickYawDeg: shot.yawDeg,
        clickPitchDeg: shot.pitchDeg,
        targetYawOffsetDeg: active.spec.targetYawOffsetDeg,
        targetPitchOffsetDeg: active.spec.targetPitchOffsetDeg,
        targetRadiusDeg: active.spec.targetRadiusDeg,
        direction: active.spec.direction,
        shot: { hit: shot.hit, headshot: shot.headshot, bodyshot: shot.bodyshot },
        config: analysisConfigFor('stage1')
      })
    } catch {
      metrics = null
    }
    return this.finalize(tMs, metrics, false, meta, sensor)
  }

  sweep(tMs: number, sensor: { peakIps: number; sensorExceedsGuard: boolean }): PeekTrialRecord | null {
    assertFinite(tMs, 'tMs')
    if (this.phaseState !== 'aiming' || this.activeState === null) return null
    if (tMs < this.activeState.endTMs) return null
    return this.finalize(
      this.activeState.endTMs,
      null,
      true,
      { stopped: false, playerSpeedMps: 0, scoped: false, scopeReady: false, scopeHeldMs: 0 },
      sensor
    )
  }

  private finalize(
    _atMs: number,
    metrics: FlickTrialMetrics | null,
    timedOut: boolean,
    meta: PeekShotMeta,
    sensor: { peakIps: number; sensorExceedsGuard: boolean }
  ): PeekTrialRecord {
    const active = this.activeState
    if (active === null) throw new Error('no active peek trial')
    const record = this.runner.completeTrial(metrics, {
      timedOut,
      stoppedAtShot: meta.stopped,
      playerSpeedMps: meta.playerSpeedMps,
      scoped: meta.scoped,
      scopeReady: meta.scopeReady,
      scopeHeldMs: meta.scopeHeldMs,
      peakIps: sensor.peakIps,
      sensorExceedsGuard: sensor.sensorExceedsGuard
    })
    this.activeState = null
    this.recorder.reset()
    const block = this.runner.plan.blocks[record.spec.blockIndex]
    if (block === undefined) throw new RangeError(`trial ${record.index} references an unknown block`)
    this.phaseState = record.spec.blockTrialIndex === block.trialCount - 1 ? 'block-result' : 'aiming'
    return record
  }

  pause(): void {
    if (this.phaseState === 'complete' || this.phaseState === 'limit') return
    this.activeState = null
    this.recorder.reset()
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
    if (deltaMs < 0) throw new RangeError('deltaMs must be non-negative')
    if (this.phaseState === 'paused' || this.phaseState === 'complete') return
    this.elapsed += Math.min(deltaMs, MAX_TICK_MS)
    if (this.phaseState !== 'limit') this.runner.tick(Math.min(deltaMs, MAX_TICK_MS))
  }
  acknowledgeBlock(): void {
    if (this.phaseState !== 'block-result') throw new Error('no block result to acknowledge')
    this.phaseState = this.runner.isComplete ? 'complete' : 'aiming'
  }
  snapshot(): PeekSessionSnapshot {
    if (this.activeState !== null) throw new Error('snapshotting mid-trial is not supported')
    const paused = this.phaseState === 'paused'
    const phase: Exclude<PeekPhase, 'paused'> = this.phaseState === 'paused' ? this.phaseBeforePause : this.phaseState
    return {
      version: SNAPSHOT_VERSION,
      stageId: this.config.stage.id,
      seed: this.seed,
      sessionLimitMinutes: this.sessionLimitMinutes,
      sessionElapsedMs: this.elapsed,
      paused,
      phase,
      runner: { ...this.runner.snapshot(), paused: false }
    }
  }
}
