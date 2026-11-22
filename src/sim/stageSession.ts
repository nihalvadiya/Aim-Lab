/**
 * Stage session controller (PART B 6/B7/B8 + C E7/E11/E16).
 *
 * One session is the warm-up block followed by the scored condition(s), in
 * the fixed order the spec requires. This module owns:
 * - trial capture: the sample stream of the current trial, the spawn/click
 *   snapshots, and the `deriveFlickMetrics` call that turns them into the
 *   metric set the solver consumes (the viewport only feeds samples and shots);
 * - the trial timing gates: timeout (E11 `no-response`), the block boundary
 *   ("numbers only after the block"), and the session cap (E7/E16);
 * - pause/resume where a mid-trial pause ABORTS the trial rather than
 *   recording a partial one — the same spec is replayed on resume;
 * - a resumable snapshot at trial boundaries.
 *
 * Time is explicit (`beginTrial(t)`, `sample(t, …)`, `click(t, …)`,
 * `sweep(t)`, `tick(delta)`) so the whole controller is deterministic in
 * tests. No DOM, no I/O, no dates.
 */
import {
  deriveFlickMetrics,
  type FlickTrialMetrics,
  type SampleWindow,
  type ShotOutcome
} from '../../core/flick'
import { STAGES_CONFIG, stageSpawnPitchDeg } from '../../core/stages'
import {
  StageRunner,
  type BlockSummary,
  type ConditionSummary,
  type RunStageId,
  type StageRunSnapshot,
  type StageTrialRecord,
  type StageTrialSpec
} from './stageRunner'

export type SessionPhase = 'ready' | 'aiming' | 'block-result' | 'complete' | 'paused' | 'limit'

/** One trial as the viewport needs it: where the target goes and when it expires. */
export interface ActiveTrial {
  readonly spec: StageTrialSpec
  readonly spawnTMs: number
  /** The spawn orientation the target offset is measured from (crosshair reset). */
  readonly spawnYawDeg: number
  readonly spawnPitchDeg: number
  /** Signed target yaw offset from the spawn view (+ right). */
  readonly targetYawOffsetDeg: number
  /** Signed target pitch offset from the spawn view (+ up). */
  readonly targetPitchOffsetDeg: number
  /** The trial is a `no-response` timeout from this timestamp on. */
  readonly timeoutTMs: number
}

/** The SensorGuard verdict for one trial (B5.4). */
export interface TrialSensorVerdict {
  readonly peakIps: number
  readonly sensorExceedsGuard: boolean
}

export interface StageSessionOptions {
  /** Fixed order; the warm-up always comes first in a real session. */
  readonly stages: readonly RunStageId[]
  readonly seed: number
  readonly sessionLimitMinutes?: number
}

export interface StageSessionProgress {
  readonly completedTrials: number
  readonly totalTrials: number
  readonly complete: boolean
}

export interface StageSessionSnapshot {
  readonly version: 1
  readonly stageIds: readonly RunStageId[]
  readonly seed: number
  readonly sessionLimitMinutes: number
  readonly runnerIndex: number
  readonly sessionElapsedMs: number
  readonly paused: boolean
  readonly phase: Exclude<SessionPhase, 'paused'>
  readonly runners: readonly StageRunSnapshot[]
}

const SNAPSHOT_VERSION = 1
const INITIAL_SAMPLE_CAPACITY = 512
/** ~26 s at 5000 Hz; a trial times out long before this, so it is a bug guard. */
const MAX_TRIAL_SAMPLES = 131_072
const MAX_TICK_MS = 60_000

/**
 * Growable per-trial sample capture. Allocation happens only when the trial
 * outgrows the buffer (doubling), never per sample, and the same arrays are
 * handed to `deriveFlickMetrics` without copying.
 */
/** Exported for reuse by Stage 9's AB session (src/sim/abRunner.ts), which needs the same growable sample capture. */
export class TrialRecorder {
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
      if (this.n >= MAX_TRIAL_SAMPLES) {
        throw new RangeError('trial sample count exceeded the capture capacity')
      }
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

/**
 * One session: ordered stage runs plus the current trial. `phase` is the
 * single source of truth for what the UI may do next.
 */
export class StageSession {
  readonly seed: number
  readonly sessionLimitMinutes: number
  private readonly runners: StageRunner[]
  private readonly stageIds: readonly RunStageId[]
  private readonly recorder = new TrialRecorder()
  private readonly sessionLimitMs: number
  private runnerIndexState = 0
  private phaseState: SessionPhase = 'ready'
  private phaseBeforePause: Exclude<SessionPhase, 'paused'> = 'ready'
  private activeState: ActiveTrial | null = null
  private elapsed = 0
  private lastSampleT = 0

  constructor(options: StageSessionOptions) {
    if (options.stages.length === 0) throw new RangeError('a session needs at least one stage')
    const seen = new Set<RunStageId>()
    for (const id of options.stages) {
      if (seen.has(id)) throw new RangeError(`stage "${id}" appears twice in one session`)
      seen.add(id)
    }
    if (!Number.isInteger(options.seed) || options.seed < 0 || options.seed > 0xffff_ffff) {
      throw new RangeError('seed must be an unsigned 32-bit integer')
    }
    this.seed = options.seed
    this.stageIds = [...options.stages]
    this.sessionLimitMinutes = options.sessionLimitMinutes ?? STAGES_CONFIG.pacing.sessionCapMinutes
    if (!Number.isFinite(this.sessionLimitMinutes) || this.sessionLimitMinutes <= 0) {
      throw new RangeError('sessionLimitMinutes must be a positive finite number')
    }
    this.sessionLimitMs = this.sessionLimitMinutes * 60_000
    this.runners = this.stageIds.map(
      (stageId) => new StageRunner({ stageId, seed: this.seed, sessionLimitMinutes: this.sessionLimitMinutes })
    )
  }

  /** Restore a serialised session. Every runner snapshot is revalidated. */
  static fromSnapshot(snapshot: StageSessionSnapshot): StageSession {
    if (snapshot.version !== SNAPSHOT_VERSION) throw new RangeError('unsupported session snapshot version')
    if (!Array.isArray(snapshot.stageIds) || snapshot.stageIds.length === 0) {
      throw new RangeError('session snapshot has no stages')
    }
    if (snapshot.runners.length !== snapshot.stageIds.length) {
      throw new RangeError('session snapshot runner count does not match its stage list')
    }
    if (!Number.isInteger(snapshot.runnerIndex) || snapshot.runnerIndex < 0 || snapshot.runnerIndex >= snapshot.runners.length) {
      throw new RangeError('session snapshot runnerIndex is out of range')
    }
    if (!Number.isFinite(snapshot.sessionElapsedMs) || snapshot.sessionElapsedMs < 0) {
      throw new RangeError('session snapshot sessionElapsedMs must be a non-negative finite number')
    }
    const session = new StageSession({
      stages: snapshot.stageIds,
      seed: snapshot.seed,
      sessionLimitMinutes: snapshot.sessionLimitMinutes
    })
    for (let i = 0; i < snapshot.runners.length; i++) {
      const runSnapshot = snapshot.runners[i] as StageRunSnapshot
      if (runSnapshot.stageId !== snapshot.stageIds[i]) {
        throw new RangeError(`session snapshot runner ${i} does not match its stage`)
      }
      // A snapshot taken while paused must not resurrect a paused RE-run.
      session.runners[i] = StageRunner.fromSnapshot({ ...runSnapshot, paused: false })
    }
    session.runnerIndexState = snapshot.runnerIndex
    session.elapsed = snapshot.sessionElapsedMs
    session.phaseState = snapshot.phase
    if (snapshot.paused) session.pause()
    return session
  }

  get phase(): SessionPhase {
    return this.phaseState
  }

  get stageIdsInSession(): readonly RunStageId[] {
    return this.stageIds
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

  get runnerIndex(): number {
    return this.runnerIndexState
  }

  get currentRunner(): StageRunner {
    return this.runners[this.runnerIndexState] as StageRunner
  }

  get currentStageId(): RunStageId {
    return this.currentRunner.stageId
  }

  /** The scored stage (the last runner), which is what the solver reports on. */
  get scoredStageId(): RunStageId {
    return this.runners[this.runners.length - 1]?.stageId as RunStageId
  }

  get activeTrial(): ActiveTrial | null {
    return this.activeState
  }

  /** Running progress across every stage in the session. */
  progress(): StageSessionProgress {
    let completed = 0
    let total = 0
    let complete = true
    for (const runner of this.runners) {
      completed += runner.completedTrials
      total += runner.totalTrials
      if (!runner.isComplete) complete = false
    }
    return { completedTrials: completed, totalTrials: total, complete }
  }

  /** Scored-stage summary for the solver panel (null during the warm-up). */
  conditionSummary(): ConditionSummary | null {
    const scored = this.runners[this.runners.length - 1]
    if (scored === undefined || scored.stageId === 'warmup' || scored.completedTrials === 0) return null
    return scored.conditionSummary()
  }

  /**
   * The block card the UI must show before the next trial (B6 feedback rule):
   * the most recently finished block of the current run.
   */
  lastBlockSummary(): BlockSummary | null {
    if (this.phaseState !== 'block-result') return null
    const runner = this.currentRunner
    let finished = -1
    for (const block of runner.plan.blocks) {
      if (block.firstTrialIndex + block.trialCount <= runner.completedTrials) finished = block.index
    }
    if (finished < 0) return null
    return runner.blockSummary(finished)
  }

  /**
   * Start the next trial: resets the crosshair to spawn, arms sample capture,
   * and returns where the target must appear. Returns null when the session
   * time limit is reached (phase becomes 'limit').
   */
  beginTrial(tMs: number): ActiveTrial | null {
    assertFinite(tMs, 'tMs')
    this.assertInteractive()
    if (this.activeState !== null) throw new Error('a trial is already active')
    if (this.currentRunner.isComplete) throw new Error('the current stage is complete; acknowledge the block first')
    if (this.sessionExpired || this.currentRunner.sessionExpired) {
      this.phaseState = 'limit'
      return null
    }
    const spec = this.currentRunner.beginTrial()
    this.recorder.reset()
    this.lastSampleT = tMs
    // The rendered head is grounded, so its true elevation is the spawn pitch.
    // The plan's "small random pitch offset" is applied to the *spawn* view
    // instead of the target: the crosshair starts that much above/below the
    // head, while the body itself stays exactly on the floor. The recorded
    // target offset is therefore the negative of the plan's jitter; their sum
    // (the target's elevation relative to spawn) is unchanged, so every metric
    // is bit-identical to the old convention.
    const jitterDeg = spec.targetPitchOffsetDeg
    const active: ActiveTrial = {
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

  /**
   * Feed one applied input sample. Samples outside a trial, and samples with
   * a timestamp before the spawn (a coalesced batch that was captured before
   * the trial began), are ignored — recording them would corrupt the trial.
   */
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

  /** End the current trial on a click and derive its metrics. */
  click(tMs: number, yawDeg: number, pitchDeg: number, shot: ShotOutcome, sensor: TrialSensorVerdict): StageTrialRecord {
    assertFinite(tMs, 'tMs')
    assertFinite(yawDeg, 'yawDeg')
    assertFinite(pitchDeg, 'pitchDeg')
    assertTrialSensor(sensor)
    this.assertInteractive()
    const active = this.activeState
    if (active === null) throw new Error('no active trial to complete')
    if (tMs < active.spawnTMs) throw new RangeError('clickTMs must not precede the trial spawn')
    const spec = active.spec
    const metrics: FlickTrialMetrics = deriveFlickMetrics({
      samples: this.recorder.window(),
      // deriveFlickMetrics also reads the samples array length, which is the
      // recorder's current capacity; `count` gates how much of it is used.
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
      config: this.currentRunner.plan.analysis
    })
    const record = this.currentRunner.completeTrial({
      metrics,
      peakIps: sensor.peakIps,
      sensorExceedsGuard: sensor.sensorExceedsGuard
    })
    this.afterTrial(record)
    return record
  }

  /**
   * End the current trial as a `no-response` timeout. Called by `sweep` when
   * the trial clock expires; exposed for an explicit abort in tests/UI.
   */
  timeout(sensor: TrialSensorVerdict = { peakIps: 0, sensorExceedsGuard: false }): StageTrialRecord {
    assertTrialSensor(sensor)
    this.assertInteractive()
    const active = this.activeState
    if (active === null) throw new Error('no active trial to time out')
    const record = this.currentRunner.timeoutTrial({
      peakIps: sensor.peakIps,
      sensorExceedsGuard: sensor.sensorExceedsGuard
    })
    this.afterTrial(record)
    return record
  }

  /** Timeout check: call from the render loop with the current timestamp. */
  sweep(tMs: number): StageTrialRecord | null {
    assertFinite(tMs, 'tMs')
    const active = this.activeState
    if (active === null || this.phaseState === 'paused') return null
    if (tMs < active.timeoutTMs) return null
    return this.timeout()
  }

  /**
   * Acknowledge the block result card (B6). Advances to the next stage when
   * the finished block also finished its run.
   */
  acknowledgeBlock(): void {
    if (this.phaseState !== 'block-result') throw new Error('no block result to acknowledge')
    const runner = this.currentRunner
    if (!runner.isComplete) {
      this.phaseState = 'aiming'
      return
    }
    if (this.runnerIndexState + 1 < this.runners.length) {
      this.runnerIndexState++
      this.phaseState = 'aiming'
      return
    }
    this.phaseState = 'complete'
  }

  /**
   * Pause the session clock. An active trial is ABORTED (not recorded): the
   * same spec is replayed after resume, so a pause can never produce a
   * half-measured trial.
   */
  pause(): void {
    if (this.phaseState === 'complete' || this.phaseState === 'limit') return
    this.activeState = null
    this.recorder.reset()
    if (this.phaseState !== 'paused') {
      this.phaseBeforePause = this.phaseState
      this.phaseState = 'paused'
    }
    this.currentRunner.pause()
  }

  resume(): void {
    if (this.phaseState !== 'paused') return
    this.currentRunner.resume()
    this.phaseState = this.phaseBeforePause
  }

  /**
   * Advance the session clock. Paused and finished sessions do not move;
   * a suspended window cannot consume the whole budget in one tick.
   */
  tick(deltaMs: number): void {
    assertFinite(deltaMs, 'deltaMs')
    if (deltaMs < 0) throw new RangeError('deltaMs must be a non-negative finite number')
    if (this.phaseState === 'paused' || this.phaseState === 'complete') return
    const delta = Math.min(deltaMs, MAX_TICK_MS)
    this.elapsed += delta
    if (this.phaseState !== 'limit') this.currentRunner.tick(delta)
  }

  /** Resumable snapshot. Only taken between trials (no partial trial is stored). */
  snapshot(): StageSessionSnapshot {
    if (this.activeState !== null) {
      throw new Error('snapshotting mid-trial is not supported; finish or abort the trial first')
    }
    const paused = this.phaseState === 'paused'
    const phase: Exclude<SessionPhase, 'paused'> =
      this.phaseState === 'paused' ? this.phaseBeforePause : this.phaseState
    return {
      version: SNAPSHOT_VERSION,
      stageIds: this.stageIds,
      seed: this.seed,
      sessionLimitMinutes: this.sessionLimitMinutes,
      runnerIndex: this.runnerIndexState,
      sessionElapsedMs: this.elapsed,
      paused,
      phase,
      runners: this.runners.map((runner) => ({ ...runner.snapshot(), paused: false }))
    }
  }

  private assertInteractive(): void {
    if (this.phaseState === 'paused') throw new Error('the session is paused')
    if (this.phaseState === 'complete') throw new Error('the session is complete')
    if (this.phaseState === 'block-result') {
      throw new Error('acknowledge the block result before starting the next trial')
    }
    if (this.phaseState === 'limit') throw new Error('the session time limit has been reached')
  }

  private afterTrial(record: StageTrialRecord): void {
    this.activeState = null
    this.recorder.reset()
    const runner = this.currentRunner
    const block = runner.plan.blocks[record.spec.blockIndex]
    if (block === undefined) throw new RangeError(`trial ${record.index} references an unknown block`)
    this.phaseState = record.spec.blockTrialIndex === block.trialCount - 1 ? 'block-result' : 'aiming'
  }
}

function assertTrialSensor(sensor: TrialSensorVerdict): void {
  if (!Number.isFinite(sensor.peakIps) || sensor.peakIps < 0) {
    throw new RangeError('sensor.peakIps must be a non-negative finite number')
  }
  if (typeof sensor.sensorExceedsGuard !== 'boolean') {
    throw new RangeError('sensor.sensorExceedsGuard must be a boolean')
  }
}
