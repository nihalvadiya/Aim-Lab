/**
 * Find my sensitivity — the guided path from "I don't know where to start" to
 * a setting to type into Valorant.
 *
 * The screen always answers three questions: where am I, what is next, and
 * what exactly happens when I press "Calculate". Steps: Calibrate (required) →
 * Track fit (required) → Flick ladder and Blind A/B (optional, they raise
 * confidence). "Calculate" sends the measured evidence to the main process,
 * which rebuilds the options with core/sensFinder.ts and asks the OpenRouter
 * analyst to pick and explain; every number shown comes from the app's math.
 */
import React, { useCallback, useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import type { FinderAnalysis } from '../../../analyst/finderAnalyst'
import { buildFinderPlan, type FinderPlan } from '../../../../core/sensFinder'
import { loadFinderModel } from '../analystPrefs'
import { finderInput, gatherFinderEvidence, type FinderEvidence } from '../finderData'
import type { View } from '../views'

type StepState = 'done' | 'todo' | 'stale' | 'optional' | 'locked'

interface Step {
  readonly n: number
  readonly title: string
  readonly time: string
  readonly what: string
  readonly state: StepState
  readonly detail: string
  readonly action: { readonly label: string; readonly view: View } | null
}

function stepsFor(e: FinderEvidence | null): Step[] {
  const calibrated = e?.setup != null
  const tracked = e?.trackFit != null
  return [
    {
      n: 1,
      title: 'Calibrate',
      time: '2 min',
      what: 'Tell the app your DPI and the sensitivity you use now. Everything is measured relative to it.',
      state: calibrated ? 'done' : 'todo',
      detail: calibrated ? `${e?.setup?.dpi} DPI · ${e?.setup?.sens.toFixed(3)} sens` : 'Required',
      action: { label: calibrated ? 'Edit' : 'Calibrate', view: 'stage0' }
    },
    {
      n: 2,
      title: 'Track fit',
      time: '40 sec',
      what: 'Keep your crosshair on a target moving in every direction. Measures how long you stay on it.',
      state: !calibrated ? 'locked' : tracked ? 'done' : e?.trackFitStale === true ? 'stale' : 'todo',
      detail: tracked
        ? `On target ${e?.trackFit?.timeOnTargetPct.toFixed(1)}% → ${e?.trackFit?.bestTimeOnTargetPct.toFixed(1)}% at best fit`
        : e?.trackFitStale === true
          ? 'Your sensitivity changed since the last run — run it again'
          : 'Required',
      action: calibrated ? { label: tracked ? 'Run again' : 'Start', view: 'trackfit' } : null
    },
    {
      n: 3,
      title: 'Flick ladder',
      time: '~12 min',
      what: 'Flick to targets 5°–30° away. A second, independent estimate; when it agrees with tracking, confidence goes up.',
      state: e?.flick != null ? 'done' : calibrated ? 'optional' : 'locked',
      detail: e?.flick != null ? (e.flick.recommended ? 'Estimate ready' : 'No clear change found') : 'Optional — raises confidence',
      action: calibrated ? { label: e?.flick != null ? 'Run again' : 'Start', view: 'stages' } : null
    },
    {
      n: 4,
      title: 'Blind A/B',
      time: '~8 min',
      what: 'Plays your old and new setting in hidden blocks. If the new one wins, the result is locked in.',
      state: e?.validated != null ? 'done' : calibrated ? 'optional' : 'locked',
      detail: e?.validated != null ? 'Validated' : 'Optional — needs a flick estimate first',
      action: calibrated ? { label: 'Open', view: 'stage9' } : null
    }
  ]
}

const STATE_LABEL: Record<StepState, string> = {
  done: '✓ Done',
  todo: 'To do',
  stale: '! Re-run',
  optional: 'Optional',
  locked: 'Locked'
}

function evidenceLines(e: FinderEvidence): string[] {
  const lines: string[] = []
  if (e.setup !== null) lines.push(`Your setup: ${e.setup.dpi} DPI at ${e.setup.sens.toFixed(3)}`)
  if (e.trackFit !== null) {
    lines.push(
      `Track fit: on target ${e.trackFit.timeOnTargetPct.toFixed(1)}% now, ${e.trackFit.bestTimeOnTargetPct.toFixed(1)}% at gain ×${e.trackFit.gain.toFixed(2)} (${e.trackFit.confidence} confidence)`
    )
  }
  if (e.flick !== null) lines.push(e.flick.recommended ? 'Flick ladder: a significant gain estimate' : 'Flick ladder: no significant change')
  if (e.validated !== null) lines.push(`Blind A/B winner: ${e.validated.dpi} DPI at ${e.validated.sens.toFixed(3)}`)
  return lines
}

export default function FinderFlow({ onNavigate }: { onNavigate: (view: View) => void }): React.ReactElement {
  const [evidence, setEvidence] = useState<FinderEvidence | null>(null)
  const [hasKey, setHasKey] = useState<boolean | null>(null)
  const [result, setResult] = useState<FinderAnalysis | null>(null)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const model = loadFinderModel()

  useEffect(() => {
    void gatherFinderEvidence().then(setEvidence).catch(() => setEvidence({ setup: null, trackFit: null, trackFitStale: false, flick: null, validated: null }))
    void window.aimlab.hasFinderKey().then(setHasKey)
  }, [])

  const input = evidence === null ? null : finderInput(evidence)
  let plan: FinderPlan | null = null
  try {
    plan = input === null ? null : buildFinderPlan(input)
  } catch {
    plan = null
  }
  const ready = plan?.ready === true && evidence?.trackFit != null
  const steps = stepsFor(evidence)
  const next = steps.find((s) => s.state === 'todo' || s.state === 'stale')

  const calculate = useCallback(async () => {
    if (input === null) return
    setRunning(true)
    setError(null)
    setResult(null)
    try {
      setResult(await window.aimlab.runFinder({ input, model }))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setRunning(false)
    }
  }, [input, model])

  function copy(label: string, value: string): void {
    void navigator.clipboard.writeText(value).then(() => {
      setCopied(label)
      window.setTimeout(() => setCopied(null), 1400)
    })
  }

  const option = result?.option ?? null

  return (
    <div className="page page--wide finder">
      <div className="page-head">
        <div>
          <span className="page-eyebrow">Sensitivity finder</span>
          <h1>Find my sensitivity</h1>
          <p>
            Two required steps, two optional ones. The app measures you and computes every possible setting; the AI analyst
            picks the one your results support and explains why. Every number is checked against the app&apos;s math
            before you see it.
          </p>
        </div>
      </div>

      <ol className="finder-steps">
        {steps.map((s, i) => (
          <motion.li
            key={s.n}
            className={`finder-step is-${s.state}`}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, delay: i * 0.05, ease: [0.16, 1, 0.3, 1] }}
          >
            <div className="finder-step-head">
              <span className="finder-step-n">{String(s.n).padStart(2, '0')}</span>
              <span className="finder-step-state">{STATE_LABEL[s.state]}</span>
            </div>
            <h3>
              {s.title} <span className="note">{s.time}</span>
            </h3>
            <p>{s.what}</p>
            <span className="finder-step-detail">{s.detail}</span>
            {s.action !== null && (
              <button
                type="button"
                className={s === next ? 'primary' : 'ghost'}
                onClick={() => onNavigate(s.action!.view)}
              >
                {s.action.label}
              </button>
            )}
          </motion.li>
        ))}
      </ol>

      <section className="finder-result">
        <AnimatePresence mode="wait">
          {evidence === null && (
            <motion.p key="loading" className="status" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              Reading your results…
            </motion.p>
          )}

          {evidence !== null && !ready && result === null && (
            <motion.div key="not-ready" className="finder-empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              <span className="page-eyebrow">What happens next</span>
              <h2>{next !== undefined ? `Next: ${next.title.toLowerCase()}` : 'Almost there'}</h2>
              <p>
                {evidence.setup === null
                  ? 'Start with Calibration so the app knows your DPI and current sensitivity.'
                  : 'Run Track fit. As soon as it is saved, this panel lets you calculate your sensitivity.'}
              </p>
              {next?.action != null && (
                <button type="button" className="primary" onClick={() => onNavigate(next.action!.view)}>
                  {next.title === 'Calibrate' ? 'Start calibration' : 'Start Track fit'}
                </button>
              )}
            </motion.div>
          )}

          {evidence !== null && ready && result === null && !running && (
            <motion.div key="ready" className="finder-ready" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
              <div>
                <span className="page-eyebrow">Ready</span>
                <h2>Calculate my sensitivity</h2>
                <p className="status">The analyst will read exactly this, plus the options the app computed from it:</p>
                <ul className="finder-evidence">
                  {evidenceLines(evidence).map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </div>
              <div className="finder-go">
                <button type="button" className="primary finder-calc" onClick={() => void calculate()}>
                  Calculate my sensitivity
                </button>
                <span className="note">
                  {hasKey === true ? `Analyst: ${model} via OpenRouter` : 'No OpenRouter key: the on-device rules will answer. Add a free key in Settings for a written explanation.'}
                </span>
              </div>
            </motion.div>
          )}

          {running && (
            <motion.div key="running" className="finder-running" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              <span className="fit-spinner" aria-hidden="true" />
              <h2>Reading your evidence</h2>
              <p className="status">{hasKey === true ? `${model} is choosing between the app's options…` : 'Applying the decision rules…'}</p>
            </motion.div>
          )}

          {error !== null && (
            <motion.p key="error" className="status signal miss" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
              {error}
            </motion.p>
          )}

          {result !== null && option !== null && (
            <motion.div key="result" className="finder-answer" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}>
              <div className="finder-answer-head">
                <span className="page-eyebrow">Your sensitivity</span>
                <span className={`fit-confidence fit-confidence--${result.writeup.confidence}`}>{result.writeup.confidence} confidence</span>
              </div>
              <h2>{result.writeup.headline}</h2>
              <div className="verdict-values">
                <button type="button" className="verdict-value" onClick={() => copy('dpi', String(option.dpi))}>
                  {option.dpi}
                  <span className="status">{copied === 'dpi' ? 'copied' : 'DPI · click to copy'}</span>
                </button>
                <button type="button" className="verdict-value" onClick={() => copy('sens', option.sens.toFixed(3))}>
                  {option.sens.toFixed(3)}
                  <span className="status">{copied === 'sens' ? 'copied' : 'in-game sens · click to copy'}</span>
                </button>
                <div className="verdict-value">
                  {option.cm360.toFixed(2)}
                  <span className="status">cm / 360°</span>
                </div>
                <div className="verdict-value">
                  {option.changePct === 0 ? '0%' : `${option.changePct > 0 ? '+' : '−'}${Math.abs(option.changePct).toFixed(1)}%`}
                  <span className="status">{option.changePct > 0 ? 'faster' : option.changePct < 0 ? 'slower' : 'no change'}</span>
                </div>
              </div>
              <p className="finder-summary">{result.writeup.summary}</p>
              <div className="finder-columns">
                <div>
                  <h3>Why</h3>
                  <ul className="finder-list">
                    {result.writeup.reasons.map((r) => (
                      <li key={r}>{r}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h3>Next</h3>
                  <ol className="finder-list finder-list--steps">
                    {result.writeup.nextSteps.map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ol>
                </div>
              </div>
              <p className="finder-source">
                {result.source === 'llm'
                  ? `Written by ${result.model ?? model} · rule ${result.writeup.rule ?? '—'} · every number checked against the app's math`
                  : `Written by the on-device rules · rule ${result.writeup.rule ?? '—'}`}
                {result.note !== null ? ` — ${result.note}` : ''}
              </p>
              <details>
                <summary>All options the app computed</summary>
                <table>
                  <thead>
                    <tr>
                      <th>Option</th>
                      <th>DPI</th>
                      <th>Sens</th>
                      <th>cm/360</th>
                      <th>Change</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.plan.options.map((o) => (
                      <tr key={o.id} className={o.id === option.id ? 'is-chosen' : undefined}>
                        <td>
                          {o.label}
                          {o.id === option.id ? ' ← chosen' : ''}
                        </td>
                        <td>{o.dpi}</td>
                        <td>{o.sens.toFixed(3)}</td>
                        <td>{o.cm360.toFixed(2)}</td>
                        <td>{`${o.changePct > 0 ? '+' : ''}${o.changePct.toFixed(1)}%`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
              <div className="home-actions">
                <button type="button" className="ghost" onClick={() => void calculate()}>
                  Calculate again
                </button>
                <button type="button" className="ghost" onClick={() => onNavigate('stage9')}>
                  Confirm with Blind A/B
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </section>

      <details className="finder-how">
        <summary>How the calculation works</summary>
        <ol>
          <li>
            <strong>Measure.</strong> Track fit records where your crosshair is ~1000 times a second while a target moves
            in every direction.
          </li>
          <li>
            <strong>Replay.</strong> The app replays your exact hand movement at 101 sensitivities, from 40% slower to 60%
            faster, and measures how long each would have kept your crosshair on the target.
          </li>
          <li>
            <strong>Compute options.</strong> From that (and your flick and blind A/B results, if you have them) the app
            computes a few concrete settings: DPI, sensitivity rounded to Valorant&apos;s 3 decimals, and cm/360.
          </li>
          <li>
            <strong>Decide.</strong> The AI analyst (a free OpenRouter model) reads a written manual and your results,
            applies numbered decision rules, picks one option and explains it. It never calculates: any number it writes
            that isn&apos;t in your data is rejected, and if it picks against the rules the app keeps the rule result.
          </li>
          <li>
            <strong>Confirm.</strong> Optional: the Blind A/B test plays old vs new without telling you which is which.
          </li>
        </ol>
      </details>
    </div>
  )
}
