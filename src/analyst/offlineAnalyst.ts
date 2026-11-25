/**
 * The offline rules-based analyst (PART B 2 "Offline mode", PART D E17):
 * "a rules-based analyst that emits the exact same schema, so the app is
 * fully usable without the LLM and the LLM is an upgrade, not a dependency."
 *
 * Every finding/diagnosis/correction/requestedData entry here is derived
 * from a typed field already computed by `core/*` — nothing is inferred from
 * prose, and no new statistics are invented beyond what `core/bias.ts` /
 * `core/solver.ts` already expose. Where the available data cannot support a
 * claim (e.g. axis drift, tracking lag, scoped-only overflick — none of
 * which Stage 1/2's `ConditionSummary` aggregates), this analyst stays
 * silent on that cause rather than guessing; the live analyst (`anthropicAnalyst.ts`)
 * can still reach those corrections once stages 3-8 are wired into the tool
 * layer (tracked as a follow-up, not invented here).
 */
import { STAGES_CONFIG } from '../../core/stages'
import type { RecommendationResult } from '../../core/recommendation'
import type { WeaponSpec } from '../../core/weapons'
import type { ConditionSummary } from '../sim/stageRunner'
import { correctionFor } from './corrections'
import type { AnalystCorrection, AnalystDiagnosis, AnalystFinding, AnalystOutput, RequestedData } from './schema'

export interface OfflineAnalystInput {
  readonly stageId: string
  readonly conditionSummary: Pick<ConditionSummary, 'bias' | 'gains' | 'meanSubmovementCount' | 'composite'> | null
  readonly recommendationResult: RecommendationResult | null
  /** Weapons the session's advice depends on, for the B1.3 unverified-weapon limitation. */
  readonly weaponsReferenced: readonly WeaponSpec[]
}

function headlineFor(input: OfflineAnalystInput): string {
  const result = input.recommendationResult
  if (result !== null && result.status === 'ok' && result.recommendation !== null) {
    const r = result.recommendation
    return `Recommendation ready: ${r.dpi} DPI, ${r.sens} sensitivity (${r.exactCm360.toFixed(2)} cm/360), confidence ${r.confidence}.`
  }
  if (result !== null) return `No validated recommendation yet (${result.status}).`
  if (input.conditionSummary !== null) return `Offline analysis of ${input.stageId} data; no recommendation computed this session.`
  return 'No session data available yet.'
}

function directionFindingsAndCorrections(
  stageId: string,
  summary: Pick<ConditionSummary, 'bias' | 'gains'>
): { findings: AnalystFinding[]; diagnosis: AnalystDiagnosis[]; corrections: AnalystCorrection[]; requestedData: RequestedData[] } {
  const findings: AnalystFinding[] = []
  const diagnosis: AnalystDiagnosis[] = []
  const corrections: AnalystCorrection[] = []
  const requestedData: RequestedData[] = []

  for (const direction of ['left', 'right'] as const) {
    const bias = summary.bias[direction]
    const gain = summary.gains[direction]
    const metricId = `bias.${stageId}.${direction}`
    if (bias.biasDeclared) {
      findings.push({
        metricId,
        text: `${direction}-flick bias: ${bias.label} (mean ${bias.meanErrorRadii.toFixed(3)} target radii, 95% CI [${bias.ci95Radii?.[0].toFixed(3) ?? '—'}, ${bias.ci95Radii?.[1].toFixed(3) ?? '—'}], n=${bias.n}, nExcluded=${bias.nExcluded}).`,
        severity: bias.label.startsWith('clear') ? 'warning' : 'notice'
      })
    } else {
      findings.push({
        metricId,
        text: `No reliable ${direction}-flick bias (n=${bias.n}).`,
        severity: 'info'
      })
      if (bias.additionalTrialsNeeded > 0) {
        requestedData.push({ stage: stageId, trials: bias.additionalTrialsNeeded, reason: `resolve whether a ${direction}-flick bias exists (currently n=${bias.n})` })
      }
    }

    if (gain.reliable) {
      const kind = gain.overflick ? 'overflick' : 'underflick'
      diagnosis.push({
        cause: `${direction}-flick ${kind} (scale error)`,
        type: 'sensitivity',
        evidence: `gain.${stageId}.${direction} slope=${gain.slope?.toFixed(4) ?? '—'}, 95% CI [${gain.slopeCi95?.[0].toFixed(4) ?? '—'}, ${gain.slopeCi95?.[1].toFixed(4) ?? '—'}], n=${gain.n}`
      })
      if (direction === 'right' && gain.overflick) corrections.push(correctionFor('right-flick-overflick'))
      if (direction === 'left' && gain.underflick) corrections.push(correctionFor('left-flick-underflick'))
    }
  }

  if (summary.gains.asymmetry === 'significant') {
    diagnosis.push({
      cause: 'left/right flick gain asymmetry',
      type: 'technique',
      evidence: `gain.${stageId}.asymmetry=significant (left n=${summary.gains.left.n}, right n=${summary.gains.right.n})`
    })
    corrections.push(correctionFor('asymmetric-lr-bias'))
  }

  return { findings, diagnosis, corrections, requestedData }
}

export function buildOfflineAnalystOutput(input: OfflineAnalystInput): AnalystOutput {
  const findings: AnalystFinding[] = []
  const diagnosis: AnalystDiagnosis[] = []
  const corrections: AnalystCorrection[] = []
  const requestedData: RequestedData[] = []

  if (input.conditionSummary !== null) {
    const derived = directionFindingsAndCorrections(input.stageId, input.conditionSummary)
    findings.push(...derived.findings)
    diagnosis.push(...derived.diagnosis)
    corrections.push(...derived.corrections)
    requestedData.push(...derived.requestedData)

    // B9.5 "excessive submovements at short range": reuses the same
    // normalisation divisor compositeMetrics already applies (B8.3), so the
    // threshold can never drift from the one the solver itself uses.
    if (input.stageId === 'stage2' && input.conditionSummary.meanSubmovementCount > STAGES_CONFIG.solver.normalization.submovementCount) {
      findings.push({
        metricId: `composite.${input.stageId}.meanSubmovementCount`,
        text: `Mean submovement count ${input.conditionSummary.meanSubmovementCount.toFixed(2)} exceeds the configured normalisation of ${STAGES_CONFIG.solver.normalization.submovementCount}.`,
        severity: 'notice'
      })
      diagnosis.push({
        cause: 'excessive corrective submovements at short range',
        type: 'technique',
        evidence: `composite.${input.stageId}.meanSubmovementCount=${input.conditionSummary.meanSubmovementCount.toFixed(2)}`
      })
      corrections.push(correctionFor('excessive-submovements-short-range'))
    }
  } else {
    findings.push({ metricId: `session.${input.stageId}`, text: `No stored run found for ${input.stageId}.`, severity: 'info' })
    diagnosis.push({ cause: 'no measured data yet', type: 'data', evidence: `session.${input.stageId}=missing` })
  }

  for (const weapon of input.weaponsReferenced) {
    if (weapon.unverified.length > 0) {
      findings.push({
        metricId: `weapon.${weapon.name}.unverified`,
        text: `${weapon.name} data is unverified for: ${weapon.unverified.join(', ')}. Advice involving ${weapon.name} carries that limitation.`,
        severity: 'notice'
      })
    }
  }

  if (input.recommendationResult !== null && input.recommendationResult.recommendation !== null) {
    for (const limitation of input.recommendationResult.recommendation.limitations) {
      findings.push({ metricId: 'recommendation.limitation', text: limitation, severity: 'info' })
    }
  } else if (input.recommendationResult !== null) {
    for (const nextStep of input.recommendationResult.nextSteps) {
      findings.push({ metricId: `recommendation.${input.recommendationResult.status}`, text: nextStep, severity: 'info' })
    }
  }

  return {
    headline: headlineFor(input),
    findings,
    diagnosis,
    corrections,
    recommendation: input.recommendationResult?.recommendation ?? null,
    requestedData
  }
}
