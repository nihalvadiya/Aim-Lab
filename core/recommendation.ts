/**
 * The `Recommendation` output contract (PART B 8.7, PART C E2/E3/E15/E18).
 *
 * B8.7: `{ dpi, sens, edpi, exactCm360, requestedCm360, roundingDeltaCm,
 * scopedMult, scopeModel, confidence, evidenceMetrics, limitations,
 * nextSteps }`. E2 adds a second multiplier field, `adsMult` (ADS Sensitivity
 * Multiplier is a separate setting from the Scoped Sensitivity Multiplier).
 *
 * B8.5/B9.3 ("Never recommend a sensitivity that has not passed the blind
 * A/B validation"): `buildRecommendation` can only ever return a non-null
 * `recommendation` when the base-sensitivity update is `'ok'` AND the Stage 9
 * gate (`core/ab.ts` `evaluateAbGate`) reports `supported`. Every other case
 * returns `recommendation: null` plus `nextSteps` naming what to run next —
 * the solver's honest "inconclusive" (B8.5) rather than a guess.
 *
 * E8 ("sessions recorded with OS-adjusted input are excluded from
 * recommendations") is enforced here too, defensively: a caller that passes
 * `inputModeAdjusted: true` gets `recommendation: null` regardless of how
 * strong the underlying numbers look.
 *
 * ADS/Scoped multipliers (E2/E3): this milestone does not yet wire a
 * dedicated AB-validated candidate for either multiplier (no screen measures
 * scoped/ADS gain yet), so `adsMult`/`scopedMult` default to the player's
 * CURRENT values unless the caller supplies a computed `MultiplierUpdate`
 * (B8.4's separate per-pool solver) for one; an unsupplied or not-recommended
 * update is recorded as a limitation, never silently assumed (A.1 non-negotiable 5).
 *
 * Pure module: no DOM, no I/O, no dates.
 */
import { AB_CONFIG, type AbGateResult } from './ab'
import { edpi as edpiOf, type ScopeModel } from './sensitivity'
import type { MultiplierUpdate, SolverUpdate } from './solver'

export type RecommendationConfidence = 'high' | 'medium' | 'low'

export interface EvidenceMetric {
  readonly metricId: string
  readonly text: string
}

/** B8.7 output contract, plus E2's `adsMult`. */
export interface Recommendation {
  readonly dpi: number
  readonly sens: number
  readonly edpi: number
  readonly exactCm360: number
  readonly requestedCm360: number
  readonly roundingDeltaCm: number
  readonly adsMult: number
  readonly scopedMult: number
  readonly scopeModel: ScopeModel | null
  readonly confidence: RecommendationConfidence
  readonly evidenceMetrics: readonly EvidenceMetric[]
  readonly limitations: readonly string[]
  readonly nextSteps: readonly string[]
}

export type RecommendationStatus =
  | 'ok'
  | 'adjusted-input'
  | 'needs-ab-validation'
  | 'insufficient-data'
  | 'no-significant-gain'
  | 'asymmetric'
  | 'out-of-range'

export interface RecommendationResult {
  readonly status: RecommendationStatus
  readonly recommendation: Recommendation | null
  readonly limitations: readonly string[]
  readonly nextSteps: readonly string[]
}

export interface BuildRecommendationInput {
  readonly dpi: number
  readonly baseUpdate: SolverUpdate
  readonly abGate: AbGateResult
  readonly currentAdsMult: number
  readonly currentScopedMult: number
  /** True when this session's input was OS-adjusted, not raw (E8). */
  readonly inputModeAdjusted: boolean
  /** B8.4 ADS-pool multiplier update, when one has been measured; null/absent keeps the current value. */
  readonly adsUpdate?: MultiplierUpdate | null
  /** B8.4 Scoped-pool multiplier update, when one has been measured; null/absent keeps the current value. */
  readonly scopedUpdate?: MultiplierUpdate | null
  /** The Scope Calibration Wizard's fitted model (B1.5/E3), when calibration is complete. */
  readonly scopeModel?: ScopeModel | null
  readonly unverifiedWeapons?: readonly string[]
  /** E18: core input-math constants could not be re-verified online in this build. */
  readonly coreConstantsUnverified?: boolean
}

function assertFinitePositive(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${name} must be a positive finite number`)
}

function multiplierFor(current: number, update: MultiplierUpdate | null | undefined, limitations: string[], label: string): number {
  if (update === null || update === undefined) {
    limitations.push(`${label} multiplier was not re-measured this session; the current value is carried forward unchanged.`)
    return current
  }
  if (!update.recommended || update.candidateMultiplier === null) {
    limitations.push(`${label} multiplier update is '${update.status}'; the current value is carried forward unchanged.`)
    return current
  }
  return update.candidateMultiplier
}

/**
 * Build the final `Recommendation`, or explain why one cannot be produced
 * yet. `limitations`/`nextSteps` are always populated (even when the
 * recommendation is null), so the caller — the LLM analyst from M10 onward,
 * or this milestone's UI — always has something honest to show.
 */
export function buildRecommendation(input: BuildRecommendationInput): RecommendationResult {
  assertFinitePositive(input.dpi, 'dpi')
  assertFinitePositive(input.currentAdsMult, 'currentAdsMult')
  assertFinitePositive(input.currentScopedMult, 'currentScopedMult')
  const limitations: string[] = [...(input.unverifiedWeapons ?? []).map((w) => `${w} weapon data is unverified; results that depend on it are flagged.`)]
  if (input.coreConstantsUnverified === true) {
    limitations.push('Core input-math constants could not be re-verified from the internet in this build (E18); confidence is capped at medium.')
  }

  if (input.inputModeAdjusted) {
    return {
      status: 'adjusted-input',
      recommendation: null,
      limitations: [...limitations, 'This session used OS-adjusted input, not raw pointer input (E8); it is excluded from sensitivity recommendations.'],
      nextSteps: ['Resolve raw input (unadjusted pointer lock) and re-run Stage 1 before validating a candidate.']
    }
  }

  if (input.baseUpdate.status !== 'ok') {
    const nextSteps = [
      input.baseUpdate.status === 'insufficient-data'
        ? 'Run more Stage 1 trials: the pooled gain fit needs more valid trials per direction.'
        : input.baseUpdate.status === 'no-significant-gain'
          ? 'No scale error was found; there is no sensitivity change to validate.'
          : input.baseUpdate.status === 'asymmetric'
            ? 'Left and right gains differ significantly (E6); fix technique asymmetry before changing sensitivity.'
            : 'The candidate sensitivity falls outside the sensitivity field range at this DPI; change DPI and re-run Stage 1.'
    ]
    return { status: input.baseUpdate.status, recommendation: null, limitations, nextSteps }
  }

  if (!input.abGate.supported) {
    const nextSteps =
      input.abGate.reason === 'insufficient-data'
        ? [`Run more Stage 9 blocks: at least ${AB_CONFIG.minBlocksForCi} completed blocks per condition are needed for a confidence interval (have ${input.abGate.candidateN} candidate / ${input.abGate.baselineN} baseline).`]
        : input.abGate.reason === 'baseline-better'
          ? ['The current baseline sensitivity scored significantly better than the candidate in the blind A/B test; keep the baseline and reconsider the candidate (re-run the deterministic solver, PART B 8.3).']
          : ['Run more Stage 9 blind A/B blocks; the composite difference between candidate and baseline is not yet statistically significant.']
    return { status: 'needs-ab-validation', recommendation: null, limitations, nextSteps }
  }

  const rounded = input.baseUpdate.rounded
  if (rounded === null) throw new RangeError('an "ok" base update must carry a rounded sensitivity')
  const adsMult = multiplierFor(input.currentAdsMult, input.adsUpdate, limitations, 'ADS')
  const scopedMult = multiplierFor(input.currentScopedMult, input.scopedUpdate, limitations, 'Scoped')
  const scopeModel = input.scopeModel ?? null
  if (scopeModel === null) {
    limitations.push('Scope Calibration Wizard has not been completed; the Scoped/ADS multiplier model is unknown (B1.5).')
  }

  const evidenceMetrics: EvidenceMetric[] = [
    { metricId: 'solver.pooled.gain', text: `pooled gain ${(input.baseUpdate.gain ?? 0).toFixed(4)} (damping ${input.baseUpdate.damping})` },
    {
      metricId: 'ab.gate',
      text: `blind A/B: candidate mean composite ${(input.abGate.candidateMean ?? 0).toFixed(3)} (n=${input.abGate.candidateN} blocks) vs baseline ${(input.abGate.baselineMean ?? 0).toFixed(3)} (n=${input.abGate.baselineN} blocks), 95% CI of the difference [${input.abGate.ci95?.[0].toFixed(3) ?? '—'}, ${input.abGate.ci95?.[1].toFixed(3) ?? '—'}]`
    },
    { metricId: 'rounding.deltaPercent', text: `rounding error ${rounded.deltaPercent.toFixed(3)}% at ${input.dpi} DPI` }
  ]

  const confidence: RecommendationConfidence = limitations.length === 0 ? 'high' : 'medium'

  const recommendation: Recommendation = {
    dpi: input.dpi,
    sens: rounded.sens,
    edpi: edpiOf(input.dpi, rounded.sens),
    exactCm360: rounded.exactCm,
    requestedCm360: rounded.requestedCm,
    roundingDeltaCm: rounded.deltaCm,
    adsMult,
    scopedMult,
    scopeModel,
    confidence,
    evidenceMetrics,
    limitations,
    nextSteps: ['Enter the recommended DPI and sensitivity in Valorant, then run the Practice Range real-game confirmation (E15).']
  }
  return { status: 'ok', recommendation, limitations, nextSteps: recommendation.nextSteps }
}
