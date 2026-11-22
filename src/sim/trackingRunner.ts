/**
 * Stages 3–4 tracking: plan, run state and session capture (PART B 6
 * Stages 3–4, PART B 7 per-tracking metrics, E7 pacing/cap rules).
 *
 * Structure (tracking.json / stage4.json, A.2 item 15 starting defaults):
 * - one unscored warm-up window;
 * - three distance blocks, each holding every speed twice (3 speeds x 2
 *   windows = 6 windows = 72 s, inside the 90 s block cap);
 * - every window is a fixed hold-fire window; the target path (Stage 3
 *   triangle, Stage 4 run/stop/hold/reverse) is the pure function in
 *   `core/tracking.ts`, so the rendered bot and the recorded aim error share
 *   one definition.
 *
 * The session owns timing and capture exactly like StageSession does for
 * flicks: samples are timestamped input events, trigger transitions define
 * the held-fire fraction, a window ends at its scheduled instant (not when a
 * frame happens to notice), pause aborts the running window and replays the
 * same spec, and snapshots are only taken between windows.
 *
 * Pure planning functions plus an explicit-clock state machine: no DOM, no
 * I/O, no dates.
 */
import trackingJson from '../../tracking.json'
import stage4Json from '../../stage4.json'
import { targetAngularRadiusDeg, targetHalfExtentM } from '../../core/targets'
import { FRONT_FACING_OFFSET_LIMIT_DEG, stageSpawnPitchDeg } from '../../core/stages'
import { mulberry32 } from '../../core/stats'
import {
  computeTrackingMetrics,
  type FireInterval,
  type TrackingMetrics,
  type TrackingMetricsConfig,
  type TrackingMotion
} from '../../core/tracking'

export interface TrackingStageDefinition {
  readonly id: 'stage3' | 'stage4'
  readonly name: string
  readonly speedsMps: readonly number[]
  readonly distancesM: readonly number[]
  readonly windowSeconds: number
  readonly windowsPerCondition: number
  readonly halfWidthM: number
  readonly targetScale: number
  /** Omitted = Stage 3's linear triangle. */
  readonly motion?: TrackingMotion
  readonly warmup: {
    readonly speedMps: number
    readonly distanceM: number
    readonly windowSeconds: number
  }
}

export interface TrackingConfig {
  readonly provenance: { readonly status: string; readonly verifiedAt: string; readonly patch: string; readonly note: string }
  readonly stage: TrackingStageDefinition
  readonly blockCapSeconds: number
  readonly sessionCapMinutes: number
  readonly metrics: TrackingMetricsConfig
}

function assertPositive(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${name} must be a positive finite number`)
}

function assertPositiveInteger(value: number, name: string): void {
  if (!Number.isInteger(value) || value < 1) throw new RangeError(`${name} must be a positive integer`)
}

function assertUniquePositive(values: readonly number[], name: string): void {
  if (!Array.isArray(values) || values.length !== 3) throw new RangeError(`${name} must contain exactly three values`)
  const seen = new Set<number>()
  for (const value of values) {
    assertPositive(value, `${name} entries`)
    if (seen.has(value)) throw new RangeError(`${name} entries must be distinct`)
    seen.add(value)
  }
}

/** Validate the Stage 3 configuration; returns it unchanged. */
export function validateTrackingConfig(c: TrackingConfig): TrackingConfig {
  const s = c.stage
  if (s.id !== 'stage3' && s.id !== 'stage4') throw new RangeError('stage.id must be stage3 or stage4')
  assertUniquePositive(s.speedsMps, 'stage.speedsMps')
  assertUniquePositive(s.distancesM, 'stage.distancesM')
  assertPositive(s.windowSeconds, 'stage.windowSeconds')
  assertPositiveInteger(s.windowsPerCondition, 'stage.windowsPerCondition')
  assertPositive(s.halfWidthM, 'stage.halfWidthM')
  // The strafe's widest bearing (at the nearest distance) must stay inside the
  // same forward spawn cone every other stage uses.
  const widestDeg = (Math.atan2(s.halfWidthM, Math.min(...s.distancesM)) * 180) / Math.PI
  if (widestDeg >= FRONT_FACING_OFFSET_LIMIT_DEG) {
    throw new RangeError('stage.halfWidthM sweeps the target outside the forward spawn cone at the nearest distance')
  }
  if (!Number.isFinite(s.targetScale) || s.targetScale < 0.5 || s.targetScale > 2) {
    throw new RangeError('stage.targetScale must be in 0.5-2')
  }
  if (s.motion !== undefined) {
    const kind = (s.motion as { kind: string }).kind
    if (kind === 'strafe-stop') {
      const motion = s.motion as { kind: 'strafe-stop'; stopMs: number; holdMs: number; accelMs?: number }
      assertPositive(motion.stopMs, 'stage.motion.stopMs')
      if (!Number.isFinite(motion.holdMs) || motion.holdMs < 0) {
        throw new RangeError('stage.motion.holdMs must be a non-negative finite number')
      }
      const accelMs = motion.accelMs ?? 0
      if (!Number.isFinite(accelMs) || accelMs < 0) {
        throw new RangeError('stage.motion.accelMs must be a non-negative finite number')
      }
      for (const speed of s.speedsMps) {
        if ((speed * motion.stopMs) / 2000 >= s.halfWidthM || (speed * (motion.stopMs + accelMs)) / 2000 >= 2 * s.halfWidthM) {
          throw new RangeError('stage.motion.stopMs is too long to reach the strafe bound')
        }
      }
    } else if (kind !== 'linear') {
      throw new RangeError('stage.motion.kind must be linear or strafe-stop')
    }
  }
  assertPositive(s.warmup.speedMps, 'stage.warmup.speedMps')
  assertPositive(s.warmup.distanceM, 'stage.warmup.distanceM')
  assertPositive(s.warmup.windowSeconds, 'stage.warmup.windowSeconds')
  assertPositive(c.blockCapSeconds, 'blockCapSeconds')
  assertPositive(c.sessionCapMinutes, 'sessionCapMinutes')
  const windowsPerBlock = s.speedsMps.length * s.windowsPerCondition
  if (windowsPerBlock * s.windowSeconds > c.blockCapSeconds) {
    throw new RangeError('a tracking block exceeds blockCapSeconds')
  }
  const m = c.metrics
  assertPositive(m.onTargetRadiusFactor, 'metrics.onTargetRadiusFactor')
  assertPositive(m.maxGapMs, 'metrics.maxGapMs')
  assertPositive(m.resampleHz, 'metrics.resampleHz')
  if (!Number.isFinite(m.maxLagMs) || m.maxLagMs < 0) throw new RangeError('metrics.maxLagMs must be non-negative')
  assertPositive(m.reversalWindowMs, 'metrics.reversalWindowMs')
  assertPositive(m.tremorLowHz, 'metrics.tremorLowHz')
  assertPositive(m.tremorHighHz, 'metrics.tremorHighHz')
  if (m.tremorHighHz <= m.tremorLowHz) throw new RangeError('metrics.tremorHighHz must exceed metrics.tremorLowHz')
  if (m.tremorHighHz >= m.resampleHz / 2) throw new RangeError('metrics.tremorHighHz must be below Nyquist')
  if (!Number.isFinite(m.tremorWarmupMs) || m.tremorWarmupMs < 0) {
    throw new RangeError('metrics.tremorWarmupMs must be non-negative')
  }
  return c
}

/** The parsed and validated Stage 3 configuration (root tracking.json). */
export const TRACKING_CONFIG: TrackingConfig = validateTrackingConfig(trackingJson as unknown as TrackingConfig)
/** Stage 4: same metric definitions, target motion is run/stop/hold/reverse. */
export const STRAFE_STOP_CONFIG: TrackingConfig = validateTrackingConfig(stage4Json as unknown as TrackingConfig)

export function configForStageId(id: 'stage3' | 'stage4'): TrackingConfig {
  return id === 'stage3' ? TRACKING_CONFIG : STRAFE_STOP_CONFIG
}

export type TrackingStageId = 'warmup' | 'stage3' | 'stage4'

export interface TrackingTrialSpec {
  readonly index: number
  readonly blockIndex: number
  readonly blockTrialIndex: number
  readonly stageId: TrackingStageId
  readonly warmup: boolean
  readonly speedMps: number
  readonly distanceM: number
  readonly halfWidthM: number
  readonly windowMs: number
  readonly motion: TrackingMotion
  readonly targetScale: number
  /** Angular head radius in degrees at this distance and scale. */
  readonly targetRadiusDeg: number
  /** Head-centre pitch at this distance (the crosshair's vertical reference). */
  readonly targetPitchDeg: number
}

export interface TrackingBlockSpec {
  readonly index: number
  readonly firstTrialIndex: number
  readonly trialCount: number
  readonly estimatedSeconds: number
}

export interface TrackingPlan {
  readonly seed: number
  readonly trials: readonly TrackingTrialSpec[]
  readonly blocks: readonly TrackingBlockSpec[]
  readonly estimatedSeconds: number
}

function specFor(
  index: number,
  blockIndex: number,
  blockTrialIndex: number,
  options: {
    readonly speedMps: number
    readonly distanceM: number
    readonly windowMs: number
    readonly warmup: boolean
  },
  config: TrackingConfig
): TrackingTrialSpec {
  const targetRadiusDeg = targetAngularRadiusDeg(
    targetHalfExtentM(config.stage.targetScale),
    options.distanceM
  )
  return {
    index,
    blockIndex,
    blockTrialIndex,
    stageId: options.warmup ? 'warmup' : config.stage.id,
    warmup: options.warmup,
    speedMps: options.speedMps,
    distanceM: options.distanceM,
    halfWidthM: config.stage.halfWidthM,
    windowMs: options.windowMs,
    motion: config.stage.motion ?? { kind: 'linear' },
    targetScale: config.stage.targetScale,
    targetRadiusDeg,
    targetPitchDeg: stageSpawnPitchDeg(options.distanceM, config.stage.targetScale)
  }
}

/** Seeded Fisher–Yates shuffle (in place). */
function shuffle<T>(values: T[], rng: () => number): T[] {
  for (let i = values.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    const tmp = values[i] as T
    values[i] = values[j] as T
    values[j] = tmp
  }
  return values
}

/**
 * Order one distance block (every speed twice) so the same speed never
 * follows itself. With three speeds and two repetitions a valid order always
 * exists; the greedy pick below is seeded, so a plan is reproducible.
 */
function orderBlockSpeeds(speeds: readonly number[], rng: () => number): number[] {
  const remaining: number[] = []
  for (const speed of speeds) remaining.push(speed, speed)
  const ordered: number[] = []
  let previous: number | null = null
  while (remaining.length > 0) {
    // Place the speed with the most copies left (random among ties). A purely
    // random eligible pick can corner itself with two copies of one speed and
    // no other slot between them; taking the largest count keeps the
    // invariant count <= ceil(remaining / 2), which always allows a valid
    // arrangement.
    let bestCount = -1
    let ties: number[] = []
    for (let i = 0; i < remaining.length; i++) {
      const speed = remaining[i] as number
      if (speed === previous) continue
      const count = remaining.filter((value) => value === speed).length
      if (count > bestCount) {
        bestCount = count
        ties = [i]
      } else if (count === bestCount) {
        ties.push(i)
      }
    }
    if (ties.length === 0) throw new RangeError('tracking plan cannot avoid a repeated speed')
    const pick = ties[Math.floor(rng() * ties.length)] as number
    const speed = remaining[pick] as number
    ordered.push(speed)
    remaining.splice(pick, 1)
    previous = speed
  }
  return ordered
}

/** Deterministic Stage 3 plan: warm-up window, then three distance blocks. */
export function buildTrackingPlan(seed: number, config: TrackingConfig = TRACKING_CONFIG): TrackingPlan {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffff_ffff) {
    throw new RangeError('seed must be an unsigned 32-bit integer')
  }
  const rng = mulberry32(seed)
  const stage = config.stage
  const windowMs = stage.windowSeconds * 1000
  const trials: TrackingTrialSpec[] = []
  const blocks: TrackingBlockSpec[] = []
  let index = 0

  const warmupStart = index
  trials.push(
    specFor(index++, 0, 0, {
      speedMps: stage.warmup.speedMps,
      distanceM: stage.warmup.distanceM,
      windowMs: stage.warmup.windowSeconds * 1000,
      warmup: true
    }, config)
  )
  blocks.push({ index: 0, firstTrialIndex: warmupStart, trialCount: 1, estimatedSeconds: stage.warmup.windowSeconds })

  const distances = shuffle([...stage.distancesM], rng)
  for (let b = 0; b < distances.length; b++) {
    const distanceM = distances[b] as number
    const blockIndex = blocks.length
    const firstTrialIndex = index
    const speeds = orderBlockSpeeds(stage.speedsMps, rng)
    for (let t = 0; t < speeds.length; t++) {
      trials.push(
        specFor(index++, blockIndex, t, {
          speedMps: speeds[t] as number,
          distanceM,
          windowMs,
          warmup: false
        }, config)
      )
    }
    blocks.push({
      index: blockIndex,
      firstTrialIndex,
      trialCount: speeds.length,
      estimatedSeconds: (speeds.length * windowMs) / 1000
    })
  }

  return {
    seed,
    trials,
    blocks,
    estimatedSeconds: trials.reduce((sum, trial) => sum + trial.windowMs / 1000, 0)
  }
}

/** Aggregated tracking metrics over one block or one condition. */
export interface TrackingAggregate {
  readonly windows: number
  readonly meanTimeOnTargetPct: number
  readonly meanAbsErrorDeg: number
  readonly meanRmsErrorDeg: number
  readonly meanPhaseLagMs: number | null
  readonly meanReversalOvershootDeg: number | null
  readonly meanAbsJerkDegPerSec3: number
  readonly meanTremorJitterDegPerSec: number
  readonly meanFireHeldPct: number
  readonly sensorWarnings: number
}

export interface TrackingBlockSummary extends TrackingAggregate {
  readonly blockIndex: number
}

export interface TrackingConditionSummary extends TrackingAggregate {
  readonly speedMps: number
  readonly distanceM: number
}

export interface TrackingTrialRecord {
  readonly index: number
  readonly spec: TrackingTrialSpec
  readonly metrics: TrackingMetrics
  readonly peakIps: number
  /** B5.4 flag, informational for diagnostics (no solver consumes it). */
  readonly sensorExceedsGuard: boolean
}

export interface TrackingRunSnapshot {
  readonly version: 1
  readonly seed: number
  readonly sessionLimitMinutes: number
  readonly plan: TrackingPlan
  readonly records: readonly TrackingTrialRecord[]
  readonly elapsedMs: number
  readonly paused: boolean
}

const SNAPSHOT_VERSION = 1
const MAX_TICK_MS = 60_000

function mean(values: readonly number[]): number {
  if (values.length === 0) return 0
  let sum = 0
  for (const value of values) sum += value
  return sum / values.length
}

function meanOrNull(values: readonly number[]): number | null {
  return values.length === 0 ? null : mean(values)
}

function aggregate(records: readonly TrackingTrialRecord[]): TrackingAggregate {
  return {
    windows: records.length,
    meanTimeOnTargetPct: mean(records.map((r) => r.metrics.timeOnTargetPct)),
    meanAbsErrorDeg: mean(records.map((r) => r.metrics.meanAbsErrorDeg)),
    meanRmsErrorDeg: mean(records.map((r) => r.metrics.rmsErrorDeg)),
    meanPhaseLagMs: meanOrNull(records.flatMap((r) => (r.metrics.phaseLagMs === null ? [] : [r.metrics.phaseLagMs]))),
    meanReversalOvershootDeg: meanOrNull(
      records.flatMap((r) => (r.metrics.reversalOvershootDeg === null ? [] : [r.metrics.reversalOvershootDeg]))
    ),
    meanAbsJerkDegPerSec3: mean(records.map((r) => r.metrics.meanAbsJerkDegPerSec3)),
    meanTremorJitterDegPerSec: mean(records.map((r) => r.metrics.tremorJitterDegPerSec)),
    meanFireHeldPct: mean(records.map((r) => r.metrics.fireHeldPct)),
    sensorWarnings: records.filter((r) => r.sensorExceedsGuard).length
  }
}

export interface TrackingRunOptions {
  readonly seed: number
  readonly sessionLimitMinutes?: number
  /** Stage 3 or Stage 4 configuration; defaults to Stage 3. */
  readonly config?: TrackingConfig
}

/** State machine for one Stage 3 run (warm-up plus every scored window). */
export class TrackingRunner {
  readonly plan: TrackingPlan
  readonly config: TrackingConfig
  private readonly recordsInternal: TrackingTrialRecord[] = []
  private readonly sessionLimitMs: number
  private nextIndex = 0
  private elapsed = 0
  private pausedState = false

  constructor(options: TrackingRunOptions) {
    this.config = options.config ?? TRACKING_CONFIG
    this.plan = buildTrackingPlan(options.seed, this.config)
    const limitMinutes = options.sessionLimitMinutes ?? this.config.sessionCapMinutes
    if (!Number.isFinite(limitMinutes) || limitMinutes <= 0) {
      throw new RangeError('sessionLimitMinutes must be a positive finite number')
    }
    this.sessionLimitMs = limitMinutes * 60_000
  }

  static fromSnapshot(snapshot: TrackingRunSnapshot, config: TrackingConfig = TRACKING_CONFIG): TrackingRunner {
    if (snapshot.version !== SNAPSHOT_VERSION) throw new RangeError('unsupported snapshot version')
    const runner = new TrackingRunner({
      seed: snapshot.seed,
      sessionLimitMinutes: snapshot.sessionLimitMinutes,
      config
    })
    if (JSON.stringify(runner.plan) !== JSON.stringify(snapshot.plan)) {
      throw new RangeError('snapshot plan does not match the current configuration')
    }
    if (!Number.isFinite(snapshot.elapsedMs) || snapshot.elapsedMs < 0) {
      throw new RangeError('snapshot elapsedMs must be a non-negative finite number')
    }
    if (snapshot.records.length > snapshot.plan.trials.length) {
      throw new RangeError('snapshot has more records than planned windows')
    }
    for (let i = 0; i < snapshot.records.length; i++) {
      const record = snapshot.records[i] as TrackingTrialRecord
      if (record.index !== i) throw new RangeError(`snapshot record ${i} has index ${record.index}`)
      if (record.spec.index !== i) throw new RangeError(`snapshot record ${i} spec index mismatch`)
      if (!Number.isFinite(record.peakIps) || record.peakIps < 0) {
        throw new RangeError(`snapshot record ${i} has an invalid peakIps`)
      }
    }
    runner.recordsInternal.push(...snapshot.records)
    runner.nextIndex = snapshot.records.length
    runner.elapsed = snapshot.elapsedMs
    runner.pausedState = snapshot.paused
    return runner
  }

  get records(): readonly TrackingTrialRecord[] {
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

  get currentTrial(): TrackingTrialSpec | null {
    return this.isComplete ? null : (this.plan.trials[this.nextIndex] as TrackingTrialSpec)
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

  beginWindow(): TrackingTrialSpec {
    if (this.pausedState) throw new Error('cannot begin a window while the run is paused')
    if (this.isComplete) throw new Error('tracking run is complete')
    if (this.sessionExpired) throw new Error('session time limit reached; continue in a new session')
    return this.plan.trials[this.nextIndex] as TrackingTrialSpec
  }

  completeWindow(metrics: TrackingMetrics, sensor: { peakIps: number; sensorExceedsGuard: boolean }): TrackingTrialRecord {
    if (this.pausedState) throw new Error('cannot complete a window while the run is paused')
    if (this.isComplete) throw new Error('tracking run is complete')
    const spec = this.plan.trials[this.nextIndex] as TrackingTrialSpec
    if (!Number.isFinite(sensor.peakIps) || sensor.peakIps < 0) {
      throw new RangeError('peakIps must be a non-negative finite number')
    }
    if (typeof sensor.sensorExceedsGuard !== 'boolean') {
      throw new RangeError('sensorExceedsGuard must be a boolean')
    }
    if (!Number.isFinite(metrics.durationMs) || metrics.durationMs <= 0) {
      throw new RangeError('metrics.durationMs must be a positive finite number')
    }
    const record: TrackingTrialRecord = {
      index: spec.index,
      spec,
      metrics,
      peakIps: sensor.peakIps,
      sensorExceedsGuard: sensor.sensorExceedsGuard
    }
    this.recordsInternal.push(record)
    this.nextIndex++
    return record
  }

  blockSummary(blockIndex: number): TrackingBlockSummary {
    const block = this.plan.blocks[blockIndex]
    if (block === undefined) throw new RangeError(`unknown block ${blockIndex}`)
    const end = block.firstTrialIndex + block.trialCount
    if (this.nextIndex < end) {
      throw new Error(`block ${blockIndex} is not finished yet (${this.nextIndex - block.firstTrialIndex}/${block.trialCount})`)
    }
    const records = this.recordsInternal.slice(block.firstTrialIndex, end)
    return { blockIndex, ...aggregate(records) }
  }

  /** Per speed/distance summaries over the scored windows recorded so far. */
  conditionSummaries(): TrackingConditionSummary[] {
    const summaries: TrackingConditionSummary[] = []
    for (const speedMps of this.config.stage.speedsMps) {
      for (const distanceM of this.config.stage.distancesM) {
        const records = this.recordsInternal.filter(
          (record) =>
            !record.spec.warmup && record.spec.speedMps === speedMps && record.spec.distanceM === distanceM
        )
        if (records.length === 0) continue
        summaries.push({ speedMps, distanceM, ...aggregate(records) })
      }
    }
    return summaries
  }

  snapshot(): TrackingRunSnapshot {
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

export type TrackingPhase = 'ready' | 'tracking' | 'block-result' | 'complete' | 'paused' | 'limit'

export interface ActiveTrackingWindow {
  readonly spec: TrackingTrialSpec
  readonly startTMs: number
  readonly endTMs: number
}

export interface TrackingSessionSnapshot {
  readonly version: 1
  readonly seed: number
  readonly sessionLimitMinutes: number
  readonly runnerIndex: 0
  readonly sessionElapsedMs: number
  readonly paused: boolean
  readonly phase: Exclude<TrackingPhase, 'paused'>
  readonly runner: TrackingRunSnapshot
}

const INITIAL_SAMPLE_CAPACITY = 512
const MAX_WINDOW_SAMPLES = 131_072

class WindowRecorder {
  private t = new Float64Array(INITIAL_SAMPLE_CAPACITY)
  private yaw = new Float64Array(INITIAL_SAMPLE_CAPACITY)
  private pitch = new Float64Array(INITIAL_SAMPLE_CAPACITY)
  private n = 0

  reset(): void {
    this.n = 0
  }

  get count(): number {
    return this.n
  }

  push(tMs: number, yawDeg: number, pitchDeg: number): void {
    if (this.n === this.t.length) {
      if (this.n >= MAX_WINDOW_SAMPLES) throw new RangeError('tracking window exceeded the capture capacity')
      const capacity = Math.min(this.t.length * 2, MAX_WINDOW_SAMPLES)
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

  window(): { count: number; tMs: Float64Array; yawDeg: Float64Array; pitchDeg: Float64Array } {
    return { count: this.n, tMs: this.t, yawDeg: this.yaw, pitchDeg: this.pitch }
  }
}

function assertFinite(value: number, name: string): void {
  if (!Number.isFinite(value)) throw new RangeError(`${name} must be a finite number`)
}

/**
 * One Stage 3 session: the warm-up then every scored window. The session
 * clock is explicit (`tick` with real frame deltas); a window ends at its
 * scheduled `endTMs`, independent of when a frame notices.
 */
export class TrackingSession {
  readonly seed: number
  readonly sessionLimitMinutes: number
  readonly config: TrackingConfig
  private runner: TrackingRunner
  private readonly sessionLimitMs: number
  private readonly recorder = new WindowRecorder()
  private phaseState: TrackingPhase = 'ready'
  private phaseBeforePause: Exclude<TrackingPhase, 'paused'> = 'ready'
  private activeState: ActiveTrackingWindow | null = null
  private fireIntervals: FireInterval[] = []
  private triggerStartMs: number | null = null
  private elapsed = 0
  private lastSampleT = 0

  constructor(options: { seed: number; sessionLimitMinutes?: number; config?: TrackingConfig }) {
    this.seed = options.seed
    this.config = options.config ?? TRACKING_CONFIG
    this.runner = new TrackingRunner({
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

  static fromSnapshot(
    snapshot: TrackingSessionSnapshot,
    config: TrackingConfig = TRACKING_CONFIG
  ): TrackingSession {
    if (snapshot.version !== SNAPSHOT_VERSION) throw new RangeError('unsupported session snapshot version')
    if (!Number.isFinite(snapshot.sessionElapsedMs) || snapshot.sessionElapsedMs < 0) {
      throw new RangeError('session snapshot sessionElapsedMs must be non-negative')
    }
    const session = new TrackingSession({
      seed: snapshot.seed,
      sessionLimitMinutes: snapshot.sessionLimitMinutes,
      config
    })
    session.runner = TrackingRunner.fromSnapshot({ ...snapshot.runner, paused: false }, config)
    session.elapsed = snapshot.sessionElapsedMs
    session.phaseState = snapshot.phase
    if (snapshot.paused) session.pause()
    return session
  }

  get phase(): TrackingPhase {
    return this.phaseState
  }

  get activeWindow(): ActiveTrackingWindow | null {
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

  get currentStageId(): TrackingStageId {
    return this.runner.currentTrial?.stageId ?? this.config.stage.id
  }

  progress(): { completedTrials: number; totalTrials: number; complete: boolean } {
    return {
      completedTrials: this.runner.completedTrials,
      totalTrials: this.runner.totalTrials,
      complete: this.runner.isComplete
    }
  }

  conditionSummaries(): TrackingConditionSummary[] {
    return this.runner.conditionSummaries()
  }

  lastBlockSummary(): TrackingBlockSummary | null {
    if (this.phaseState !== 'block-result') return null
    let finished = -1
    for (const block of this.runner.plan.blocks) {
      if (block.firstTrialIndex + block.trialCount <= this.runner.completedTrials) finished = block.index
    }
    return finished < 0 ? null : this.runner.blockSummary(finished)
  }

  /** Start the next fixed window; returns null only when the cap has expired. */
  beginWindow(tMs: number): ActiveTrackingWindow | null {
    assertFinite(tMs, 'tMs')
    if (this.phaseState === 'paused') throw new Error('the session is paused')
    if (this.phaseState === 'complete') throw new Error('the session is complete')
    if (this.phaseState === 'block-result') throw new Error('acknowledge the block result first')
    if (this.phaseState === 'limit') throw new Error('the session time limit has been reached')
    if (this.activeState !== null) throw new Error('a tracking window is already active')
    if (this.sessionExpired) {
      this.phaseState = 'limit'
      return null
    }
    const spec = this.runner.beginWindow()
    this.recorder.reset()
    this.fireIntervals = []
    this.triggerStartMs = null
    this.lastSampleT = tMs
    const active: ActiveTrackingWindow = { spec, startTMs: tMs, endTMs: tMs + spec.windowMs }
    this.activeState = active
    this.phaseState = 'tracking'
    return active
  }

  sample(tMs: number, yawDeg: number, pitchDeg: number): void {
    const active = this.activeState
    if (active === null) return
    assertFinite(tMs, 'tMs')
    assertFinite(yawDeg, 'yawDeg')
    assertFinite(pitchDeg, 'pitchDeg')
    if (tMs < active.startTMs || tMs > active.endTMs) return
    if (tMs < this.lastSampleT) throw new RangeError('sample timestamps must not regress within a window')
    this.lastSampleT = tMs
    this.recorder.push(tMs, yawDeg, pitchDeg)
  }

  /** Trigger transition: `held` true on press, false on release. */
  trigger(tMs: number, held: boolean): void {
    const active = this.activeState
    if (active === null) return
    assertFinite(tMs, 'tMs')
    if (tMs < active.startTMs || tMs > active.endTMs) return
    if (held) {
      if (this.triggerStartMs === null) this.triggerStartMs = tMs
      return
    }
    if (this.triggerStartMs !== null) {
      this.fireIntervals.push({ startMs: this.triggerStartMs, endMs: Math.max(this.triggerStartMs, tMs) })
      this.triggerStartMs = null
    }
  }

  /** True once the active window's scheduled end has been reached. */
  windowDue(tMs: number): boolean {
    assertFinite(tMs, 'tMs')
    return this.activeState !== null && tMs >= this.activeState.endTMs
  }

  /**
   * Finish the active window if it is due, computing every tracking metric
   * against the scheduled end instant (not the frame that noticed it).
   */
  sweep(tMs: number, sensor: { peakIps: number; sensorExceedsGuard: boolean }): TrackingTrialRecord | null {
    assertFinite(tMs, 'tMs')
    if (this.phaseState === 'paused' || this.activeState === null) return null
    if (tMs < this.activeState.endTMs) return null
    const active = this.activeState
    if (this.triggerStartMs !== null) {
      this.fireIntervals.push({ startMs: this.triggerStartMs, endMs: active.endTMs })
      this.triggerStartMs = null
    }
    const metrics = computeTrackingMetrics({
      samples: this.recorder.window(),
      condition: {
        speedMps: active.spec.speedMps,
        distanceM: active.spec.distanceM,
        motion: active.spec.motion
      },
      spawnTMs: active.startTMs,
      endTMs: active.endTMs,
      targetPitchDeg: active.spec.targetPitchDeg,
      targetRadiusDeg: active.spec.targetRadiusDeg,
      halfWidthM: active.spec.halfWidthM,
      fireIntervals: this.fireIntervals,
      config: this.config.metrics
    })
    const record = this.runner.completeWindow(metrics, sensor)
    this.activeState = null
    this.recorder.reset()
    this.fireIntervals = []
    const block = this.runner.plan.blocks[record.spec.blockIndex]
    if (block === undefined) throw new RangeError(`window ${record.index} references an unknown block`)
    this.phaseState = record.spec.blockTrialIndex === block.trialCount - 1 ? 'block-result' : 'tracking'
    return record
  }

  /** Abort the running window and play the same spec after resume. */
  pause(): void {
    if (this.phaseState === 'complete' || this.phaseState === 'limit') return
    this.activeState = null
    this.recorder.reset()
    this.fireIntervals = []
    this.triggerStartMs = null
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
    this.phaseState = this.runner.isComplete ? 'complete' : 'tracking'
  }

  /** Snapshot at a window boundary (never mid-window). */
  snapshot(): TrackingSessionSnapshot {
    if (this.activeState !== null) throw new Error('snapshotting mid-window is not supported')
    const paused = this.phaseState === 'paused'
    const phase: Exclude<TrackingPhase, 'paused'> =
      this.phaseState === 'paused' ? this.phaseBeforePause : this.phaseState
    return {
      version: SNAPSHOT_VERSION,
      seed: this.seed,
      sessionLimitMinutes: this.sessionLimitMinutes,
      runnerIndex: 0,
      sessionElapsedMs: this.elapsed,
      paused,
      phase,
      runner: { ...this.runner.snapshot(), paused: false }
    }
  }
}
