import React, { useEffect, useState } from 'react'
import { motion } from 'motion/react'
import type { RecommendationResult } from '../../../../core/recommendation'
import type { StageRunIndexEntry } from '../../../shared/runRecords'
import { findLatestRecommendation } from '../analystData'
import CountUp from '../CountUp'
import HealthStrip from '../HealthStrip'
import { VIEW_FOR_STAGE_ID, type View } from '../views'

interface ResumeTarget {
  readonly view: View
  readonly stageId: string
}

interface PipelineStep {
  readonly view: View
  readonly name: string
  readonly tag: string
  readonly note: string
  /** Stored `stageId`s whose runs count toward this step's progress. */
  readonly stageIds: readonly string[]
}

/**
 * The assessment in the order the solver wants it. Each row reads its status
 * from the stored runs, so Home shows where the player actually is instead of
 * a static menu that repeats the sidebar.
 */
const PIPELINE: readonly PipelineStep[] = [
  { view: 'stage0', name: 'Calibration', tag: 'Stage 0 · setup', note: 'Lock DPI, confirm raw input, prove the display scale.', stageIds: [] },
  { view: 'stages', name: 'Flick', tag: 'Stages 1–2', note: 'Static ladder 5°–30° and 1°–6° micro-adjust, measured in blocks.', stageIds: ['stage1', 'stage2'] },
  { view: 'tracking', name: 'Tracking', tag: 'Stage 3', note: 'Hold the crosshair on a strafing target across speeds and distances.', stageIds: ['stage3'] },
  { view: 'stage4', name: 'Strafe-stop', tag: 'Stage 4', note: 'Track through counter-strafe stops; reversal handling and lag.', stageIds: ['stage4'] },
  { view: 'switching', name: 'Switching', tag: 'Stage 5', note: 'Clear three bots in sequence; transfer cost and re-acquisition.', stageIds: ['stage5'] },
  { view: 'stage6', name: 'Peek', tag: 'Stage 6', note: 'A/D strafe, stop, flick to a delayed head-height peek.', stageIds: ['stage6'] },
  { view: 'stage7', name: 'Scoped peek', tag: 'Stage 7', note: 'Scoped flicks with scope-in timing (needs scope calibration).', stageIds: ['stage7'] },
  { view: 'trackfit', name: 'Track fit', tag: 'Tracking · 40 s', note: 'Stay on a target moving in every direction; finds the sens that keeps you on it longest.', stageIds: ['trackfit'] },
  { view: 'stage9', name: 'Blind A/B', tag: 'Stage 9 · gate', note: 'Candidate vs baseline, blind. The verdict is issued from here.', stageIds: ['stage9'] }
]

/** Display label for the resume CTA; the stored id is `stage4`, not `Stage 4`. */
const STAGE_RESUME_LABEL: Readonly<Record<string, string>> = {
  stage1: 'Stage 1',
  stage2: 'Stage 2',
  stage3: 'Stage 3',
  stage4: 'Stage 4',
  stage5: 'Stage 5',
  stage6: 'Stage 6',
  stage7: 'Stage 7',
  stage9: 'Stage 9'
}

type StepStatus =
  | { readonly kind: 'idle' }
  | { readonly kind: 'live'; readonly done: number; readonly total: number }
  | { readonly kind: 'done' }

function statusFor(step: PipelineStep, runs: readonly StageRunIndexEntry[], hasProfile: boolean | null): StepStatus {
  if (step.view === 'stage0') return hasProfile === true ? { kind: 'done' } : { kind: 'idle' }
  const mine = runs.filter((r) => step.stageIds.includes(r.stageId))
  if (mine.some((r) => r.complete)) return { kind: 'done' }
  const latest = [...mine].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))[0]
  if (latest !== undefined && latest.completedTrials > 0) {
    return { kind: 'live', done: latest.completedTrials, total: latest.totalTrials }
  }
  return { kind: 'idle' }
}

function StepState({ status }: { status: StepStatus }): React.ReactElement {
  if (status.kind === 'done') {
    return <span className="pipeline-state is-done">✓ Complete</span>
  }
  if (status.kind === 'live') {
    const pct = status.total > 0 ? Math.min(100, (status.done / status.total) * 100) : 0
    return (
      <span className="pipeline-state is-live">
        In progress · {status.done}/{status.total}
        <span className="pipeline-bar" aria-hidden="true">
          <i style={{ width: `${pct}%` }} />
        </span>
      </span>
    )
  }
  return <span className="pipeline-state">Not started</span>
}

/**
 * Home / session start (B10.4 #1). The Range is the primary action because it
 * is the one thing a player can do in ten seconds; the measurement path sits
 * directly under it with live progress, and every tool stays in the sidebar.
 */
export default function HomeScreen({
  storageNote,
  weaponNote,
  onNavigate
}: {
  storageNote: string | null
  weaponNote: string | null
  onNavigate: (view: View) => void
}): React.ReactElement {
  const [verdict, setVerdict] = useState<RecommendationResult | null>(null)
  const [runs, setRuns] = useState<readonly StageRunIndexEntry[]>([])
  const [hasProfile, setHasProfile] = useState<boolean | null>(null)

  useEffect(() => {
    void findLatestRecommendation().then(setVerdict)
    void window.aimlab.loadStage0().then((s) => setHasProfile(s.payload !== null))
    void window.aimlab.listStageRuns().then(setRuns)
  }, [])

  const resume: ResumeTarget | null = (() => {
    const target = [...runs]
      .filter((r) => !r.complete && VIEW_FOR_STAGE_ID[r.stageId] !== undefined)
      .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))[0]
    const view = target === undefined ? undefined : VIEW_FOR_STAGE_ID[target.stageId]
    return target === undefined || view === undefined ? null : { view, stageId: target.stageId }
  })()

  const rec = verdict?.recommendation ?? null
  const completed = PIPELINE.filter((step) => statusFor(step, runs, hasProfile).kind === 'done').length

  return (
    <div className="page page--wide">
      <header className="home-hero">
        <div className="home-hero-copy">
          <span className="home-eyebrow">Sensitivity lab</span>
          <h1 className="home-title">
            Find the sensitivity that fits your hand<span>.</span>
          </h1>
          <p className="home-lede">
            Every number is measured from your own trials and every recommendation is traceable to them. Warm up in
            the Range, then run the assessment that produces a verdict you can verify in-game.
          </p>
          <div className="home-cta-row">
            <button type="button" className="home-primary" onClick={() => onNavigate('finder')}>
              Find my sensitivity
            </button>
            <button type="button" className="home-secondary" onClick={() => onNavigate('range')}>
              Enter the Range
            </button>
            {resume !== null ? (
              <button type="button" className="home-secondary" onClick={() => onNavigate(resume.view)}>
                Resume {STAGE_RESUME_LABEL[resume.stageId] ?? resume.stageId}
              </button>
            ) : (
              <button
                type="button"
                className="home-secondary"
                onClick={() => onNavigate(hasProfile === false ? 'stage0' : 'stages')}
              >
                {hasProfile === false ? 'Calibrate first' : 'New assessment'}
              </button>
            )}
          </div>
        </div>

        <aside className="home-verdict" aria-label="Current sensitivity">
          <span className="home-eyebrow">Current verdict</span>
          {rec !== null ? (
            <>
              <strong className="numeral home-verdict-sens">
                <CountUp value={rec.sens} decimals={3} />
              </strong>
              <span className="home-verdict-unit">in-game sensitivity</span>
              <div className="home-verdict-grid">
                <div>
                  <span>DPI</span>
                  <strong>{rec.dpi}</strong>
                </div>
                <div>
                  <span>cm/360</span>
                  <strong>{rec.exactCm360.toFixed(2)}</strong>
                </div>
                <div>
                  <span>Confidence</span>
                  <strong>{rec.confidence}</strong>
                </div>
              </div>
              <button type="button" className="link" onClick={() => onNavigate('verdict')}>
                Open the full verdict →
              </button>
            </>
          ) : (
            <>
              <strong className="home-verdict-empty">No verdict yet</strong>
              <span className="home-verdict-line">
                Complete the assessment below. A recommendation is only issued after the blind A/B gate.
              </span>
              <div className="home-verdict-grid">
                <div>
                  <span>Steps done</span>
                  <strong>
                    {completed}/{PIPELINE.length}
                  </strong>
                </div>
                <div>
                  <span>Profile</span>
                  <strong>{hasProfile === true ? 'Set' : 'Missing'}</strong>
                </div>
                <div>
                  <span>Runs</span>
                  <strong>{runs.length}</strong>
                </div>
              </div>
            </>
          )}
        </aside>
      </header>

      <section className="home-section">
        <div className="home-section-head">
          <h2>Assessment</h2>
          <p>Run in order. Numbers appear between blocks, never mid-trial.</p>
        </div>
        <ol className="pipeline">
          {PIPELINE.map((step, i) => (
            <motion.li
              key={step.view}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.32, delay: Math.min(i, 8) * 0.035, ease: [0.16, 1, 0.3, 1] }}
            >
              <button type="button" className="pipeline-row" onClick={() => onNavigate(step.view)}>
                <span className="pipeline-index">{String(i).padStart(2, '0')}</span>
                <span className="pipeline-name">
                  <strong>{step.name}</strong>
                  <span>{step.tag}</span>
                </span>
                <span className="pipeline-note">{step.note}</span>
                <StepState status={statusFor(step, runs, hasProfile)} />
                <span className="pipeline-go" aria-hidden="true">
                  →
                </span>
              </button>
            </motion.li>
          ))}
        </ol>
      </section>

      <footer className="home-system">
        <HealthStrip />
        {storageNote !== null && <p className="status metric">{storageNote}</p>}
        {weaponNote !== null && <p className="status metric">{weaponNote}</p>}
      </footer>
    </div>
  )
}
