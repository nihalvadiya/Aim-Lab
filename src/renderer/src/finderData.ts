/**
 * Collects the sensitivity finder's evidence from stored data, through IPC.
 * Every source is optional and every failure degrades to "not available" —
 * an old run recorded on a previous stage layout simply does not count.
 */
import type { FinderFlick, FinderInput, FinderTrackFit, FinderValidated } from '../../../core/sensFinder'
import { cmPer360 } from '../../../core/sensitivity'
import { STAGES_CONFIG } from '../../../core/stages'
import { updateBaseSensitivity } from '../../../core/solver'
import { StageRunner, type StageRunSnapshot } from '../../sim/stageRunner'
import { TRACKFIT_STAGE_ID, parseTrackFitSnapshot, trackFitForSetup } from '../../shared/trackFitRecord'
import { findLatestRecommendation } from './analystData'

export interface Setup {
  readonly dpi: number
  readonly sens: number
}

/** DPI + current in-game sensitivity from the Calibration payload, or null. */
export function readSetup(payload: unknown): Setup | null {
  const p = payload as { effectiveCpi?: unknown; profile?: { currentValorantSens?: unknown; dpi?: unknown } } | null
  const sens = p?.profile?.currentValorantSens
  const dpi = p?.effectiveCpi ?? p?.profile?.dpi
  if (typeof sens !== 'number' || !Number.isFinite(sens) || sens <= 0) return null
  if (typeof dpi !== 'number' || !Number.isInteger(dpi) || dpi <= 0) return null
  return { dpi, sens }
}

export interface FinderEvidence {
  readonly setup: Setup | null
  readonly trackFit: FinderTrackFit | null
  /** A track fit exists but was measured at a different sensitivity. */
  readonly trackFitStale: boolean
  readonly flick: FinderFlick | null
  readonly validated: FinderValidated | null
}

async function latestTrackFit(setup: Setup | null): Promise<{ fit: FinderTrackFit | null; stale: boolean }> {
  const runs = (await window.aimlab.listStageRuns()).filter((r) => r.stageId === TRACKFIT_STAGE_ID && r.complete)
  const latest = runs.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))[0]
  if (latest === undefined || setup === null) return { fit: null, stale: false }
  const record = await window.aimlab.loadStageRun(latest.id)
  const snapshot = record === null ? null : parseTrackFitSnapshot(record.snapshot)
  if (snapshot === null) return { fit: null, stale: false }
  const fit = trackFitForSetup(snapshot, setup.dpi, setup.sens)
  return { fit, stale: fit === null }
}

async function latestFlick(setup: Setup | null): Promise<FinderFlick | null> {
  if (setup === null) return null
  const runs = (await window.aimlab.listStageRuns()).filter((r) => r.stageId === 'stage1')
  for (const run of runs.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))) {
    const record = await window.aimlab.loadStageRun(run.id)
    try {
      const summary = StageRunner.fromSnapshot(record?.snapshot as StageRunSnapshot).conditionSummary()
      const update = updateBaseSensitivity({
        currentCm360: cmPer360(setup.dpi, setup.sens),
        dpi: setup.dpi,
        gains: summary.gains,
        config: STAGES_CONFIG.solver,
        updatesSoFar: 0
      })
      return { recommended: update.recommended, candidateCm360: update.candidateCm360 }
    } catch {
      // Recorded on an older stage layout, or too little data: try the next one.
    }
  }
  return null
}

async function latestValidated(): Promise<FinderValidated | null> {
  const result = await findLatestRecommendation()
  const rec = result?.status === 'ok' ? result.recommendation : null
  return rec === null || rec === undefined ? null : { dpi: rec.dpi, sens: rec.sens, confidence: rec.confidence }
}

export async function gatherFinderEvidence(): Promise<FinderEvidence> {
  const stage0 = await window.aimlab.loadStage0()
  const setup = readSetup(stage0.payload)
  const [track, flick, validated] = await Promise.all([latestTrackFit(setup), latestFlick(setup), latestValidated()])
  return { setup, trackFit: track.fit, trackFitStale: track.stale, flick, validated }
}

export function finderInput(evidence: FinderEvidence): FinderInput | null {
  if (evidence.setup === null) return null
  return {
    dpi: evidence.setup.dpi,
    currentSens: evidence.setup.sens,
    trackFit: evidence.trackFit,
    flick: evidence.flick,
    validated: evidence.validated
  }
}
