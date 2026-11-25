/**
 * Corrections the system must be able to produce (PART B 9.5), one entry per
 * finding type listed verbatim in the master prompt, each with its
 * how-to-practice drill. This is the one menu both analysts draw from: the
 * offline rules-based analyst picks entries directly; the live LLM is
 * constrained to the same action text (never free-invents a correction) —
 * see `anthropicAnalyst.ts`'s tool-calling loop.
 */
import type { AnalystCorrection } from './schema'

export type CorrectionTrigger =
  | 'right-flick-overflick'
  | 'left-flick-underflick'
  | 'asymmetric-lr-bias'
  | 'axis-drift'
  | 'excessive-submovements-short-range'
  | 'tracking-lag'
  | 'scoped-overflick-only'

export const CORRECTIONS: Readonly<Record<CorrectionTrigger, AnalystCorrection>> = {
  'right-flick-overflick': {
    action: 'Reduce cm/360 speed or add deliberate deceleration before the target.',
    why: 'A consistent right-flick overflick means the crosshair passes the target in the direction of motion on right-side flicks (scale error, gain).',
    howToPractice: 'Run the Stage 1 right-side ladder and watch the right-flick bias indicator move toward "precise".',
    expectedEffect: 'Right-side ballistic error trends toward zero across repeated blocks.'
  },
  'left-flick-underflick': {
    action: 'Increase speed or commit earlier on left flicks; check mouse-pad edge or arm anchoring.',
    why: 'A consistent left-flick underflick means the crosshair stops before the target on left-side flicks (scale error, gain).',
    howToPractice: 'Check mouse-pad edge or arm anchoring, then run the Stage 1 left-side ladder.',
    expectedEffect: 'Left-side ballistic error trends toward zero across repeated blocks.'
  },
  'asymmetric-lr-bias': {
    action: 'Check mouse angle, wrist vs arm contribution, and pad position.',
    why: 'Left and right flick gains differ significantly (E6): averaging them into one sensitivity change would hide a real technique asymmetry.',
    howToPractice: 'Run the bilateral ladder (equal left/right trials) and compare the two directional biases directly.',
    expectedEffect: 'Left and right gains converge, or the asymmetry is confirmed as a technique issue rather than sensitivity.'
  },
  'axis-drift': {
    action: 'Adjust mouse angle/pad; check grip.',
    why: 'Axis drift is unintended vertical error that scales with horizontal travel — a mechanical/grip issue, not sensitivity.',
    howToPractice: 'Re-check mouse angle and pad placement, then re-run the flick ladder and watch vertical endpoint error.',
    expectedEffect: 'Vertical endpoint error stops scaling with horizontal flick distance.'
  },
  'excessive-submovements-short-range': {
    action: 'Micro-adjust drills at short range.',
    why: 'High submovement count at short range indicates over-correction rather than a single clean flick.',
    howToPractice: 'Run Stage 2 (micro-adjust) and aim to land each target in fewer corrective submovements.',
    expectedEffect: 'Mean submovement count per trial decreases at short range.'
  },
  'tracking-lag': {
    action: 'Slower, smoother tracking drills.',
    why: 'Tracking lag is a phase delay behind the moving target, distinct from flick scale/offset error.',
    howToPractice: 'Run slower tracking drills focused on smooth, continuous correction rather than snapping.',
    expectedEffect: 'Phase lag (cross-correlation delay) decreases on repeated tracking trials.'
  },
  'scoped-overflick-only': {
    action: 'Adjust the scoped multiplier after calibration.',
    why: 'An overflick that appears only while scoped/ADS, with hipfire flicks precise, points to the scoped multiplier rather than base sensitivity.',
    howToPractice: 'Complete the Scope Calibration Wizard, then re-measure scoped flicks with the fitted multiplier.',
    expectedEffect: 'Scoped ballistic error trends toward zero without changing hipfire sensitivity.'
  }
}

export function correctionFor(trigger: CorrectionTrigger): AnalystCorrection {
  return CORRECTIONS[trigger]
}
