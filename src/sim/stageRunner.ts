/**
 * Stage 1-2 run planning and execution (PART B 6 "trial design rules",
 * B7, C E7/E11/E16, B8).
 *
 * Two layers:
 * - `buildStagePlan` is PURE planning: it turns a stage definition into the
 *   exact ordered list of trials and ~90-second blocks. Every design rule
 *   from B6 is structural, not advisory:
 *   * randomised order inside each block (seeded, reproducible);
 *   * left/right counterbalanced inside every block;
 *   * near/far counterbalanced: repeats of each (offset, direction) cell are
 *     spread evenly over the blocks, so a 4 x 60 s block plan holds five
 *     trials of every cell in every block;
 *   * the same signed target position never appears twice in a row, including
 *     across a block boundary;
 *   * small random pitch jitter per trial;
 *   * the warm-up block is separate and unscored.
 * - `StageRunner` is the state machine that consumes measured trials. It
 *   applies the E11 exclusions the trial itself can prove (sensor saturation,
 *   mis-click, no response), keeps block boundaries for the "feedback only
 *   after the block" rule, counts the session against the 25-minute cap,
 *   supports pause/resume, serialises to a resumable snapshot, and exposes
 *   the bias, fatigue and solver inputs (B7/B8).
 *
 * The runner never invents a metric: `deriveFlickMetrics` runs in the
 * renderer (it owns the sample streams) and its result is submitted here.
 * Pure module beyond the plan builder: no DOM, no I/O, no dates.
 */
import {
  EXCLUSION_REASONS,
  analyzeFatigue,
  applyFatigueDiscount,
  countExclusions,
  emptyExclusionCounts,
  summarizeBias,
  type BiasSummary,
  type BiasTrial,
  type ExclusionCounts,
  type ExclusionReason,
  type FatigueResult
} from '../../core/bias'
import type { FlickTrialMetrics } from '../../core/flick'
import {
  compositeMetrics,
  fitGains,
  isUsableSolverTrial,
  type CompositeMetrics,
  type GainFit,
  type SolverTrial
} from '../../core/solver'
import { mulberry32 } from '../../core/stats'
import {
  STAGES_CONFIG,
  analysisConfigFor,
  blockTrialCount,
  stageDefinition,
  stageDistanceM,
  stageTargetRadiusDeg,
  warmupDefinition,
  warmupDistanceM,
  warmupTargetRadiusDeg,
  type FlickAnalysisConfig,
  type StageId
} from '../../core/stages'

export type RunStageId = StageId | 'warmup'

export interface StageTrialSpec {
  /** Global index in the run (0-based). */
  readonly index: number
  readonly blockIndex: number
  /** Index inside its block (0-based). */
  readonly blockTrialIndex: number
  readonly stageId: RunStageId
  readonly warmup: boolean
  readonly direction: 'left' | 'right'
  /** Unsigned offset magnitude in degrees. */
  readonly offsetDeg: number
  /** Signed target yaw offset from the spawn orientation (+ right). */
  readonly targetYawOffsetDeg: number
  /** Pitch offset from the spawn orientation (+ up). */
  readonly targetPitchOffsetDeg: number
  readonly distanceM: number
  readonly targetScale: number
  /** Angular head radius at this distance and scale (degrees). */
  readonly targetRadiusDeg: number
}

export interface StageBlockSpec {
  readonly index: number
  readonly firstTrialIndex: number
  readonly trialCount: number
  /** Active seconds at the configured pacing. */
  readonly estimatedSeconds: number
}

export interface StagePlan {
  readonly stageId: RunStageId
  readonly warmup: boolean
  readonly seed: number
  readonly trials: readonly StageTrialSpec[]
  readonly blocks: readonly StageBlockSpec[]
  /** Active seconds at the configured pacing (blocks plus any remainder). */
  readonly estimatedSeconds: number
  readonly analysis: FlickAnalysisConfig
}

/** One measured trial submitted by the viewport. */
export interface TrialSubmission {
  readonly metrics: FlickTrialMetrics
  /** Peak sensor speed seen during the trial (B5.4). */
  readonly peakIps: number
  /** The SensorGuard verdict for the trial. */
  readonly sensorExceedsGuard: boolean
}

/** A trial that produced no click before the timeout. */
export interface TimeoutSubmission {
  readonly peakIps: number
  readonly sensorExceedsGuard: boolean
}

export interface StageTrialRecord {
  readonly index: number
  readonly spec: StageTrialSpec
  /** Null when the trial timed out (no metrics exist). */
  readonly metrics: FlickTrialMetrics | null
  /** E11 exclusion recorded by the runner; null = candidate for the fit. */
  readonly exclusion: ExclusionReason | null
  readonly peakIps: number
  /** Time from spawn to the click; null on a timeout. */
  readonly timeToClickMs: number | null
}

export interface StageRunOptions {
  readonly stageId: RunStageId
  readonly seed: number
  /** Overrides the configured default (25 minutes). */
  readonly sessionLimitMinutes?: number
}

export interface CellToken {
  direction: 'left' | 'right'
  offsetDeg: number
}

export function cellKey(token: CellToken): string {
  return `${token.direction}:${token.offsetDeg}`
}

function definitionFor(stageId: RunStageId): {
  offsetsDeg: readonly number[]
  trialsPerDirectionPerBucket: number
  pitchJitterDeg: number
  distanceM: number
  targetScale: number
  targetRadiusDeg: number
} {
  if (stageId === 'warmup') {
    const w = warmupDefinition()
    return {
      offsetsDeg: w.offsetsDeg,
      trialsPerDirectionPerBucket: w.trialsPerDirectionPerBucket,
      pitchJitterDeg: w.pitchJitterDeg,
      distanceM: warmupDistanceM(),
      targetScale: w.targetScale,
      targetRadiusDeg: warmupTargetRadiusDeg()
    }
  }
  // stageDefinition throws for an unknown id; the warm-up branch above has
  // already narrowed `stageId` to StageId.
  const stage = stageDefinition(stageId)
  return {
    offsetsDeg: stage.offsetsDeg,
    trialsPerDirectionPerBucket: stage.trialsPerDirectionPerBucket,
    pitchJitterDeg: stage.pitchJitterDeg,
    distanceM: stageDistanceM(stage.id),
    targetScale: stage.targetScale,
    targetRadiusDeg: stageTargetRadiusDeg(stage.id)
  }
}

/**
 * Order a block from a FIXED multiset of cells so that no cell directly
 * follows itself, and the block's first cell differs from `previousKey`
 * (the last cell of the previous block).
 *
 * A shuffle-then-repair approach cannot guarantee this: a swap that fixes one
 * adjacency can create another one later in the block. Constructing the order
 * greedily does guarantee it. At every step the candidate with the largest
 * remaining count is placed (ties broken uniformly with the seeded rng), and
 * the cell that just played is excluded. Placing the largest remaining count
 * is what prevents the "only the forbidden cell is left" dead end: while a
 * valid arrangement exists, some cell has count <= ceil(remaining/2), so the
 * run cannot be forced into a corner. For the balanced blocks this builder
 * produces (12 cells x 5 repeats) the bound is never close.
 *
 * This is structural, not cosmetic — "never repeat the same target position
 * twice in a row" is a B6 trial-design rule, so a plan that violates it is a
 * build error rather than a shuffled accident.
 */
/** Exported for reuse by Stage 9's blind A/B plan (src/sim/abRunner.ts), which needs the same no-repeat ordering across two interleaved conditions. */
export function orderBlock(
  cells: readonly CellToken[],
  repetitions: number,
  previousKey: string | null,
  rng: () => number
): CellToken[] {
  const keys: string[] = []
  const tokenByKey = new Map<string, CellToken>()
  const remaining = new Map<string, number>()
  for (const cell of cells) {
    const key = cellKey(cell)
    tokenByKey.set(key, cell)
    remaining.set(key, repetitions)
    keys.push(key)
  }
  const total = keys.length * repetitions
  const ordered: CellToken[] = []
  let previous = previousKey
  for (let placed = 0; placed < total; placed++) {
    let best: string | null = null
    let bestCount = 0
    let ties = 0
    for (const key of keys) {
      const count = remaining.get(key) ?? 0
      if (count === 0 || key === previous) continue
      if (count > bestCount) {
        best = key
        bestCount = count
        ties = 1
      } else if (count === bestCount) {
        // Reservoir sampling over the tied maxima keeps the order random
        // without ever preferring a cell for a reason the plan does not
        // state.
        ties++
        if (rng() * ties < 1) best = key
      }
    }
    if (best === null) {
      throw new RangeError('stage plan cannot satisfy the no-repeat rule with these trial counts')
    }
    ordered.push(tokenByKey.get(best) as CellToken)
    remaining.set(best, (remaining.get(best) as number) - 1)
    previous = best
  }
  return ordered
}

function assertSeed(seed: number): void {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffff_ffff) {
    throw new RangeError('seed must be an unsigned 32-bit integer')
  }
}

/**
 * Build the deterministic trial order and block plan for one stage pass.
 * The same `(stageId, seed)` always produces the same plan.
 */
export function buildStagePlan(stageId: RunStageId, seed: number): StagePlan {
  assertSeed(seed)
  const definition = definitionFor(stageId)
  const rng = mulberry32(seed)
  const cells: Array<'left' | 'right'> = ['left', 'right']
  const totalPerCell = definition.trialsPerDirectionPerBucket
  const totalTrials = definition.offsetsDeg.length * cells.length * totalPerCell
  const capacity = blockTrialCount()
  const blockCount = Math.max(1, Math.ceil(totalTrials / capacity))
  const basePerBlock = Math.floor(totalPerCell / blockCount)
  const extraBlocks = totalPerCell % blockCount

  const blocks: CellToken[][] = []
  const allCells: CellToken[] = []
  for (const direction of cells) {
    for (const offsetDeg of definition.offsetsDeg) allCells.push({ direction, offsetDeg })
  }
  let previousKey: string | null = null
  for (let b = 0; b < blockCount; b++) {
    const repetitions = basePerBlock + (b < extraBlocks ? 1 : 0)
    if (repetitions === 0) continue
    const tokens = orderBlock(allCells, repetitions, previousKey, rng)
    previousKey = cellKey(tokens[tokens.length - 1] as CellToken)
    blocks.push(tokens)
  }
  if (blocks.length === 0) throw new RangeError('stage plan produced no blocks')

  const trials: StageTrialSpec[] = []
  const blockSpecs: StageBlockSpec[] = []
  let index = 0
  for (let b = 0; b < blocks.length; b++) {
    const tokens = blocks[b] as CellToken[]
    const firstTrialIndex = index
    for (let t = 0; t < tokens.length; t++) {
      const token = tokens[t] as CellToken
      // Uniform pitch jitter in [-jitter, +jitter], drawn in final order so
      // the plan is reproducible without depending on shuffling internals.
      const pitch = (rng() * 2 - 1) * definition.pitchJitterDeg
      trials.push({
        index,
        blockIndex: b,
        blockTrialIndex: t,
        stageId,
        warmup: stageId === 'warmup',
        direction: token.direction,
        offsetDeg: token.offsetDeg,
        targetYawOffsetDeg: token.direction === 'right' ? token.offsetDeg : -token.offsetDeg,
        targetPitchOffsetDeg: pitch,
        distanceM: definition.distanceM,
        targetScale: definition.targetScale,
        targetRadiusDeg: definition.targetRadiusDeg
      })
      index++
    }
    blockSpecs.push({
      index: b,
      firstTrialIndex,
      trialCount: tokens.length,
      estimatedSeconds: tokens.length * STAGES_CONFIG.pacing.trialSeconds
    })
  }

  return {
    stageId,
    warmup: stageId === 'warmup',
    seed,
    trials,
    blocks: blockSpecs,
    estimatedSeconds: trials.length * STAGES_CONFIG.pacing.trialSeconds,
    analysis: analysisConfigFor(stageId === 'warmup' ? 'stage1' : stageId)
  }
}

export interface StageAggregate {
  readonly trials: number
  readonly valid: number
  readonly exclusions: ExclusionCounts
  readonly hits: number
  readonly headshots: number
  readonly hitRate: number
  readonly headshotRate: number
  readonly meanAbsBallisticErrorRadii: number
  readonly meanTimeToClickMs: number
  readonly meanSubmovementCount: number
  readonly meanReactionTimeMs: number | null
  readonly bias: BiasSummary
  readonly composite: number | null
}

export interface BlockSummary extends StageAggregate {
  readonly blockIndex: number
}

export interface ConditionSummary extends StageAggregate {
  readonly gains: GainFit
  readonly fatigue: FatigueResult
}

function meanOrZero(values: readonly number[]): number {
  if (values.length === 0) return 0
  let sum = 0
  for (const value of values) sum += value
  return sum / values.length
}

/** Exported for `src/analyst/tools.ts` (`get_directional_bias`): the same
 * record→trial mapping the runner itself uses internally, so the analyst's
 * ad hoc per-direction/per-distance pooling can never drift from it. */
export function recordToBias(record: StageTrialRecord): BiasTrial {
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

function recordToSolver(record: StageTrialRecord, exclusion: ExclusionReason | null): SolverTrial {
  const m = record.metrics
  return {
    ...recordToBias(record),
    exclusion,
    headshot: m === null ? false : m.headshot,
    submovementCount: m === null ? 0 : m.submovementCount,
    timeToClickMs: m === null ? 0 : m.timeToClickMs
  }
}

function aggregate(records: readonly StageTrialRecord[], trials: readonly SolverTrial[]): StageAggregate {
  if (records.length !== trials.length) {
    throw new RangeError('aggregate requires one solver trial per record')
  }
  const usableIndices: number[] = []
  for (let i = 0; i < trials.length; i++) {
    if (isUsableSolverTrial(trials[i] as SolverTrial)) usableIndices.push(i)
  }
  const usableMetrics = usableIndices
    .map((i) => (records[i] as StageTrialRecord).metrics)
    .filter((m): m is FlickTrialMetrics => m !== null)
  const usableRecords = usableIndices.map((i) => records[i] as StageTrialRecord)
  const hits = usableMetrics.filter((m) => m.hit).length
  const headshots = usableMetrics.filter((m) => m.headshot).length
  const reactionTimes = usableMetrics
    .map((m) => m.reactionTimeMs)
    .filter((value): value is number => value !== null)
  const composite = compositeMetrics(trials, STAGES_CONFIG.solver.weights, STAGES_CONFIG.solver.normalization)
  return {
    trials: records.length,
    valid: usableIndices.length,
    exclusions: countExclusions(trials),
    hits,
    headshots,
    hitRate: usableMetrics.length === 0 ? 0 : hits / usableMetrics.length,
    headshotRate: usableMetrics.length === 0 ? 0 : headshots / usableMetrics.length,
    meanAbsBallisticErrorRadii: meanOrZero(
      usableMetrics.map((m, i) => Math.abs(m.ballisticErrorDeg) / (usableRecords[i] as StageTrialRecord).spec.targetRadiusDeg)
    ),
    meanTimeToClickMs: meanOrZero(usableMetrics.map((m) => m.timeToClickMs)),
    meanSubmovementCount: meanOrZero(usableMetrics.map((m) => m.submovementCount)),
    meanReactionTimeMs: reactionTimes.length === 0 ? null : meanOrZero(reactionTimes),
    bias: summarizeBias(trials, STAGES_CONFIG.bias, STAGES_CONFIG.solver.minValidPerDirection),
    composite: composite === null ? null : composite.composite
  }
}

export interface StageRunSnapshot {
  readonly version: 1
  readonly stageId: RunStageId
  readonly seed: number
  readonly sessionLimitMinutes: number
  readonly plan: StagePlan
  readonly records: readonly StageTrialRecord[]
  readonly elapsedMs: number
  readonly paused: boolean
}

const SNAPSHOT_VERSION = 1
/** Defensive clamp for a single clock tick (UI frame delta / interval). */
const MAX_TICK_MS = 60_000

/**
 * State machine for one stage condition (one pass at one sensitivity).
 * Time is driven by explicit `tick` calls so the state machine is fully
 * deterministic under test; the renderer feeds it real deltas.
 */
export class StageRunner {
  readonly plan: StagePlan
  private readonly recordsInternal: StageTrialRecord[] = []
  private readonly sessionLimitMs: number
  private nextIndex = 0
  private elapsed = 0
  private pausedState = false

  constructor(options: StageRunOptions) {
    assertSeed(options.seed)
    const limitMinutes = options.sessionLimitMinutes ?? STAGES_CONFIG.pacing.sessionCapMinutes
    if (!Number.isFinite(limitMinutes) || limitMinutes <= 0) {
      throw new RangeError('sessionLimitMinutes must be a positive finite number')
    }
    this.plan = buildStagePlan(options.stageId, options.seed)
    this.sessionLimitMs = limitMinutes * 60_000
  }

  /** Restore a serialised run. The plan is revalidated before use. */
  static fromSnapshot(snapshot: StageRunSnapshot): StageRunner {
    if (snapshot.version !== SNAPSHOT_VERSION) throw new RangeError('unsupported snapshot version')
    const runner = new StageRunner({
      stageId: snapshot.stageId,
      seed: snapshot.seed,
      sessionLimitMinutes: snapshot.sessionLimitMinutes
    })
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
      const record = snapshot.records[i] as StageTrialRecord
      if (record.index !== i) throw new RangeError(`snapshot record ${i} has index ${record.index}`)
      if (record.spec.index !== i) throw new RangeError(`snapshot record ${i} spec index mismatch`)
      if (record.exclusion !== null && !EXCLUSION_REASONS.includes(record.exclusion)) {
        throw new RangeError(`snapshot record ${i} has an unknown exclusion`)
      }
    }
    runner.recordsInternal.push(...snapshot.records)
    runner.nextIndex = snapshot.records.length
    runner.elapsed = snapshot.elapsedMs
    runner.pausedState = snapshot.paused
    return runner
  }

  get stageId(): RunStageId {
    return this.plan.stageId
  }

  get records(): readonly StageTrialRecord[] {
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

  /** The trial waiting to be played, or null when the run is complete. */
  get currentTrial(): StageTrialSpec | null {
    return this.isComplete ? null : (this.plan.trials[this.nextIndex] as StageTrialSpec)
  }

  get currentBlockIndex(): number {
    return Math.min(this.plan.blocks.length - 1, (this.currentTrial?.blockIndex ?? this.plan.blocks.length - 1) as number)
  }

  /**
   * Advance the session clock. Called by the renderer with real deltas; while
   * paused or complete the clock does not move. The clamp keeps a suspended
   * tab from consuming the whole budget in one tick.
   */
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

  /**
   * Mark the current trial as started. Refuses when the run is complete,
   * paused, or the session cap has been reached (E7/E16 fatigue guard).
   */
  beginTrial(): StageTrialSpec {
    if (this.pausedState) throw new Error('cannot begin a trial while the run is paused')
    if (this.isComplete) throw new Error('stage run is complete')
    if (this.sessionExpired) throw new Error('session time limit reached; take a break and continue in a new session')
    return this.plan.trials[this.nextIndex] as StageTrialSpec
  }

  /** Complete the current trial with measured metrics. */
  completeTrial(submission: TrialSubmission): StageTrialRecord {
    if (this.pausedState) throw new Error('cannot complete a trial while the run is paused')
    const spec = this.requireCurrentTrial()
    const m = submission.metrics
    if (!Number.isFinite(submission.peakIps) || submission.peakIps < 0) {
      throw new RangeError('peakIps must be a non-negative finite number')
    }
    if (!Number.isFinite(m.timeToClickMs) || m.timeToClickMs < 0) {
      throw new RangeError('metrics.timeToClickMs must be a non-negative finite number')
    }
    let exclusion: ExclusionReason | null = null
    if (submission.sensorExceedsGuard) {
      exclusion = 'sensor-saturation'
    } else if (m.timeToClickMs <= STAGES_CONFIG.pacing.misClickWindowMs && !m.movementObserved) {
      // E11: a click before any movement inside the 100 ms window is a
      // mis-click, not a sensitivity measurement.
      exclusion = 'mis-click'
    }
    const record: StageTrialRecord = {
      index: spec.index,
      spec,
      metrics: m,
      exclusion,
      peakIps: submission.peakIps,
      timeToClickMs: m.timeToClickMs
    }
    this.recordsInternal.push(record)
    this.nextIndex++
    return record
  }

  /** Complete the current trial as a no-response timeout (E11 exclusion). */
  timeoutTrial(submission: TimeoutSubmission = { peakIps: 0, sensorExceedsGuard: false }): StageTrialRecord {
    if (this.pausedState) throw new Error('cannot complete a trial while the run is paused')
    const spec = this.requireCurrentTrial()
    if (!Number.isFinite(submission.peakIps) || submission.peakIps < 0) {
      throw new RangeError('peakIps must be a non-negative finite number')
    }
    const record: StageTrialRecord = {
      index: spec.index,
      spec,
      metrics: null,
      exclusion: 'no-response',
      peakIps: submission.peakIps,
      timeToClickMs: null
    }
    this.recordsInternal.push(record)
    this.nextIndex++
    return record
  }

  private requireCurrentTrial(): StageTrialSpec {
    if (this.isComplete) throw new Error('stage run is complete')
    const spec = this.plan.trials[this.nextIndex]
    if (spec === undefined) throw new Error('stage run is complete')
    return spec
  }

  /**
   * Per-block feedback (B6: numbers only after the block). Requires every
   * trial of the block to be finished.
   */
  blockSummary(blockIndex: number): BlockSummary {
    const block = this.plan.blocks[blockIndex]
    if (block === undefined) throw new RangeError(`unknown block ${blockIndex}`)
    const end = block.firstTrialIndex + block.trialCount
    if (this.nextIndex < end) {
      throw new Error(`block ${blockIndex} is not finished yet (${this.nextIndex - block.firstTrialIndex}/${block.trialCount})`)
    }
    const records = this.recordsInternal.slice(block.firstTrialIndex, end)
    const trials = records.map((record) => recordToSolver(record, record.exclusion))
    return { blockIndex, ...aggregate(records, trials) }
  }

  /** Chronological bias records (exclusions as recorded, no fatigue pass). */
  biasTrials(): BiasTrial[] {
    return this.recordsInternal.map(recordToBias)
  }

  /** B6 fatigue guard over the trials recorded so far. */
  fatigue(): FatigueResult {
    return analyzeFatigue(this.biasTrials(), STAGES_CONFIG.fatigue)
  }

  /**
   * Solver input: chronological trials with fatigue-discounted late trials
   * marked, so every consumer (bias, gains, composite) sees the same
   * exclusion record (E11).
   */
  solverTrials(): SolverTrial[] {
    const discounted = applyFatigueDiscount(this.biasTrials(), this.fatigue())
    return this.recordsInternal.map((record, i) =>
      recordToSolver(record, discounted[i]?.exclusion ?? record.exclusion)
    )
  }

  /** Directional bias over the fatigue-adjusted trial set (E11/E13). */
  biasSummary(): BiasSummary {
    return summarizeBias(this.solverTrials(), STAGES_CONFIG.bias, STAGES_CONFIG.solver.minValidPerDirection)
  }

  /** Gain fits over the fatigue-adjusted trial set (B8.1). */
  gains(): GainFit {
    return fitGains(this.solverTrials(), STAGES_CONFIG.solver)
  }

  /** The run composite over the fatigue-adjusted trial set (B8.3). */
  composite(): CompositeMetrics | null {
    return compositeMetrics(this.solverTrials(), STAGES_CONFIG.solver.weights, STAGES_CONFIG.solver.normalization)
  }

  /** True once both directions have the E11 minimum of usable trials. */
  solverReady(): boolean {
    const summary = this.biasSummary()
    return (
      summary.left.n >= STAGES_CONFIG.solver.minValidPerDirection &&
      summary.right.n >= STAGES_CONFIG.solver.minValidPerDirection
    )
  }

  /** Whole-run summary plus gain fits and fatigue diagnostics. */
  conditionSummary(): ConditionSummary {
    const discounted = applyFatigueDiscount(this.biasTrials(), this.fatigue())
    const solverTrials = this.recordsInternal.map((record, i) =>
      recordToSolver(record, discounted[i]?.exclusion ?? record.exclusion)
    )
    const aggregateResult = aggregate(this.recordsInternal, solverTrials)
    return {
      ...aggregateResult,
      gains: fitGains(solverTrials, STAGES_CONFIG.solver),
      fatigue: this.fatigue()
    }
  }

  /** Resumable snapshot (B2 persistence). */
  snapshot(): StageRunSnapshot {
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

/** Empty exclusion counts helper re-exported for UI consumers. */
export { emptyExclusionCounts }
export type { BiasSummary, CompositeMetrics, ExclusionCounts, ExclusionReason, FatigueResult, GainFit }
