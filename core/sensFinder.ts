/**
 * Sensitivity finder: turns the measured evidence into a short list of fully
 * computed setting OPTIONS and a rule-based PICK.
 *
 * This is the boundary that makes a weak LLM safe. Every number a player could
 * type into Valorant — DPI, in-game sensitivity, cm/360, rounding error, the
 * percent change — is computed here, deterministically. The analyst model's
 * job is to choose ONE option id by the numbered rules below and explain it;
 * the app then shows the chosen option's numbers from this module, never
 * numbers parsed out of model text. The same rules (R1–R6) are written out for
 * the model in src/analyst/sensitivity-analyst.md, and `pick` is what the app
 * uses on its own when no model is configured or the model's answer fails
 * validation.
 *
 * Evidence sources:
 * - Track fit (2D tracking, core/trackingFit.ts): the gain that keeps the
 *   crosshair on a moving target longest.
 * - Flick solver (Stage 1, core/solver.ts): the pooled flick gain.
 * - Validated (Stage 9 blind A/B, core/recommendation.ts): a setting that
 *   already won a blind comparison.
 *
 * Pure module: no DOM, no I/O, no dates.
 */
import { cmPer360, settingForCm360 } from './sensitivity'

export type FinderConfidence = 'high' | 'medium' | 'low'

export interface FinderTrackFit {
  readonly gain: number
  readonly confidence: FinderConfidence
  readonly direction: 'raise' | 'lower' | 'keep'
  readonly timeOnTargetPct: number
  readonly bestTimeOnTargetPct: number
  readonly horizontalGain: number
  readonly verticalGain: number
  readonly reactionLagMs: number | null
  readonly sampleCount: number
}

export interface FinderFlick {
  /** The solver's recommendation flag (significant pooled gain, in range). */
  readonly recommended: boolean
  readonly candidateCm360: number | null
}

export interface FinderValidated {
  readonly dpi: number
  readonly sens: number
  readonly confidence: FinderConfidence
}

export interface FinderInput {
  readonly dpi: number
  readonly currentSens: number
  readonly trackFit: FinderTrackFit | null
  readonly flick: FinderFlick | null
  readonly validated: FinderValidated | null
}

export type FinderOptionId = 'keep' | 'trackfit' | 'trackfit-step' | 'flick' | 'blend' | 'validated'

export interface FinderOption {
  readonly id: FinderOptionId
  readonly label: string
  readonly dpi: number
  /** The value to enter in Valorant (3 decimals). */
  readonly sens: number
  /** cm/360 this exact setting produces. */
  readonly cm360: number
  /** Change in effective sensitivity vs current, %: + = faster, − = slower. */
  readonly changePct: number
  readonly roundingErrorPct: number
  /** One sentence: where this option comes from. */
  readonly basis: string
}

export type FinderRuleId = 'R1' | 'R2' | 'R3a' | 'R3b' | 'R3c' | 'R4' | 'R5'

export interface FinderPlan {
  readonly ready: boolean
  readonly currentCm360: number
  readonly options: readonly FinderOption[]
  readonly pick: FinderOptionId
  readonly rule: FinderRuleId | null
  readonly confidence: FinderConfidence
  readonly validated: boolean
  /** Track fit and flick both present but more than AGREE_PCT apart. */
  readonly sourcesDisagree: boolean
  readonly nextSteps: readonly string[]
}

/** Two estimates closer than this (% of cm/360) are treated as agreeing. */
export const FINDER_AGREE_PCT = 15
/** Changes larger than this are taken in a halfway step first (adaptation). */
export const FINDER_MAX_STEP_PCT = 20

function assertPositive(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${name} must be a positive finite number`)
}

function option(
  id: FinderOptionId,
  label: string,
  targetCm360: number,
  input: FinderInput,
  currentCm360: number,
  basis: string
): FinderOption {
  const s = settingForCm360(targetCm360, input.dpi)
  return {
    id,
    label,
    dpi: s.dpi,
    sens: s.sens,
    cm360: s.exactCm360,
    changePct: (currentCm360 / s.exactCm360 - 1) * 100,
    roundingErrorPct: s.roundingErrorPct,
    basis
  }
}

/** Percent difference between two cm/360 values, relative to the first. */
function pctApart(a: number, b: number): number {
  return (Math.abs(a - b) / a) * 100
}

export function buildFinderPlan(input: FinderInput): FinderPlan {
  if (!Number.isInteger(input.dpi)) throw new RangeError('dpi must be an integer')
  assertPositive(input.dpi, 'dpi')
  assertPositive(input.currentSens, 'currentSens')
  const currentCm360 = cmPer360(input.dpi, input.currentSens)
  const options: FinderOption[] = []
  const add = (o: FinderOption): FinderOption => {
    options.push(o)
    return o
  }

  add({
    id: 'keep',
    label: 'Keep your current setting',
    dpi: input.dpi,
    sens: input.currentSens,
    cm360: currentCm360,
    changePct: 0,
    roundingErrorPct: 0,
    basis: 'Your current DPI and in-game sensitivity, unchanged.'
  })

  const fit = input.trackFit
  const trackCm = fit === null ? null : currentCm360 / fit.gain
  if (fit !== null && trackCm !== null) {
    assertPositive(fit.gain, 'trackFit.gain')
    add(
      option(
        'trackfit',
        'Track fit estimate',
        trackCm,
        input,
        currentCm360,
        `The sensitivity that kept your crosshair on the moving target longest (gain ×${fit.gain.toFixed(2)}).`
      )
    )
    if (pctApart(currentCm360, trackCm) > FINDER_MAX_STEP_PCT) {
      add(
        option(
          'trackfit-step',
          'Halfway step toward the track fit',
          Math.sqrt(currentCm360 * trackCm),
          input,
          currentCm360,
          'Half of the track-fit change (geometric midpoint), so your hand can adapt before the full move.'
        )
      )
    }
  }

  const flickCm = input.flick !== null && input.flick.recommended ? input.flick.candidateCm360 : null
  if (flickCm !== null) {
    assertPositive(flickCm, 'flick.candidateCm360')
    add(option('flick', 'Flick solver estimate', flickCm, input, currentCm360, 'The Stage 1 flick ladder’s pooled gain.'))
  }

  const sourcesDisagree = trackCm !== null && flickCm !== null && pctApart(trackCm, flickCm) > FINDER_AGREE_PCT
  if (trackCm !== null && flickCm !== null && !sourcesDisagree) {
    add(
      option(
        'blend',
        'Blend of tracking and flicking',
        Math.sqrt(trackCm * flickCm),
        input,
        currentCm360,
        'The geometric mean of the track-fit and flick estimates, which agree within 15%.'
      )
    )
  }

  if (input.validated !== null) {
    assertPositive(input.validated.sens, 'validated.sens')
    if (!Number.isInteger(input.validated.dpi)) throw new RangeError('validated.dpi must be an integer')
    assertPositive(input.validated.dpi, 'validated.dpi')
    const cm = cmPer360(input.validated.dpi, input.validated.sens)
    add({
      id: 'validated',
      label: 'Blind A/B winner',
      dpi: input.validated.dpi,
      sens: input.validated.sens,
      cm360: cm,
      changePct: (currentCm360 / cm - 1) * 100,
      roundingErrorPct: 0,
      basis: 'A setting that already beat your old one in the blind A/B test (Stage 9).'
    })
  }

  const confirm = 'Confirm the new setting with the Blind A/B test (Stage 9) before treating it as final.'
  const plan = (
    pick: FinderOptionId,
    rule: FinderRuleId | null,
    confidence: FinderConfidence,
    nextSteps: string[],
    ready = true
  ): FinderPlan => ({
    ready,
    currentCm360,
    options,
    pick,
    rule,
    confidence,
    validated: pick === 'validated',
    sourcesDisagree,
    nextSteps
  })

  // R1 — a blind-validated setting always wins.
  if (input.validated !== null) return plan('validated', 'R1', input.validated.confidence, ['Play a few matches on it; re-test in a month or after a hardware change.'])

  // R2 — tracking and flicking agree: take the blend.
  if (fit !== null && flickCm !== null && !sourcesDisagree) {
    return plan('blend', 'R2', fit.confidence === 'high' ? 'high' : 'medium', [confirm])
  }

  // R3 — a usable track fit (medium or high confidence).
  if (fit !== null && fit.confidence !== 'low') {
    const capped: FinderConfidence = sourcesDisagree ? 'medium' : fit.confidence
    const disagreeStep = sourcesDisagree
      ? ['Your flick and tracking estimates disagree by more than 15%; run the Flick stage again on the new setting.']
      : []
    if (fit.direction === 'keep') return plan('keep', 'R3a', capped, [...disagreeStep, 'Your sensitivity already fits your tracking; train consistency.'])
    if (options.some((o) => o.id === 'trackfit-step')) {
      return plan('trackfit-step', 'R3b', 'medium', [...disagreeStep, 'Play on the halfway setting for a few days, then run Track fit again.', confirm])
    }
    return plan('trackfit', 'R3c', capped, [...disagreeStep, confirm])
  }

  // R4 — no usable track fit, but the flick solver has a candidate.
  if (flickCm !== null) return plan('flick', 'R4', 'medium', ['Run Track fit to cross-check this with tracking.', confirm])

  // R5 — only a low-confidence track fit: do not move yet.
  if (fit !== null) {
    return plan('keep', 'R5', 'low', [
      'Run Track fit again and stay on the target as steadily as you can; the result was too flat to trust.',
      'Run the Flick stage for a second, independent estimate.'
    ])
  }

  // Nothing measured yet.
  return plan('keep', null, 'low', ['Complete Calibration, then run Track fit (about 40 seconds).'], false)
}
