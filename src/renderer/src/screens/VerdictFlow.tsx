import React, { useState } from 'react'
import type { OfflineAnalystInput } from '../../../analyst/offlineAnalyst'
import type { AnalystOutput } from '../../../analyst/schema'
import type { AnalyzeResult } from '../../../analyst/runAnalyst'
import type { KnowledgeLevel, PlayerProfile } from '../../../analyst/prompt'
import { gatherOfflineInput } from '../analystData'
import { loadPreferredModel } from '../analystPrefs'
import CountUp from '../CountUp'
import { describeSetupChange, type CurrentSetup } from '../../../shared/setupChange'

/** The player's current setup from Stage 0, or null when Stage 0 was never completed. */
async function loadCurrentSetup(): Promise<CurrentSetup | null> {
  const stored = await window.aimlab.loadStage0()
  const p = stored.payload as { effectiveCpi?: unknown; profile?: { currentValorantSens?: unknown } } | null
  const dpi = p?.effectiveCpi
  const sens = p?.profile?.currentValorantSens
  return typeof dpi === 'number' && dpi > 0 && typeof sens === 'number' && sens > 0 ? { dpi, sens } : null
}

function buildInitialSummary(input: OfflineAnalystInput): string {
  const composite = input.conditionSummary?.composite
  const compositeText = composite === null || composite === undefined ? 'not yet measured' : composite.toFixed(3)
  const recText = input.recommendationResult === null ? 'no Stage 9 result recorded yet' : `Stage 9 status: ${input.recommendationResult.status}`
  return `Most recent flick stage: ${input.stageId}. Composite metric: ${compositeText}. ${recText}.`
}

const KNOWLEDGE_LEVELS: readonly KnowledgeLevel[] = ['beginner', 'intermediate', 'advanced']

/**
 * Verdict screen (B10.4 #6, section 6's Stage 10). Renders M10's
 * `AnalystOutput` schema — the recommendation block (DPI/sens/cm360/scoped
 * multiplier with copy buttons, confidence/evidence/limitations/next steps)
 * plus the findings/diagnosis/corrections/requestedData around it. "The UI
 * renders this schema; it never renders raw LLM prose outside it" (B9.4).
 */
export default function VerdictFlow(): React.ReactElement {
  const [goals, setGoals] = useState('Find my best sensitivity')
  const [knowledgeLevel, setKnowledgeLevel] = useState<KnowledgeLevel>('intermediate')
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<AnalyzeResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const [current, setCurrent] = useState<CurrentSetup | null>(null)

  async function runAnalysis(): Promise<void> {
    setLoading(true)
    setError(null)
    try {
      const offlineInput = await gatherOfflineInput()
      const profile: PlayerProfile = { goals: goals.trim().length > 0 ? goals.trim() : 'Find my best sensitivity', knowledgeLevel }
      const analyzed = await window.aimlab.analyze({
        profile,
        initialSummary: buildInitialSummary(offlineInput),
        offlineInput,
        model: loadPreferredModel()
      })
      setCurrent(await loadCurrentSetup())
      setResult(analyzed)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }

  function copy(label: string, value: string): void {
    void navigator.clipboard.writeText(value).then(() => setCopied(label))
  }

  const output: AnalystOutput | null = result?.output ?? null
  const rec = output?.recommendation ?? null

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="page-eyebrow">Review</span>
          <h1>Verdict</h1>
          <p>One recommendation, every number traceable to recorded trials. Copy values straight into the game.</p>
        </div>
      </div>

      {result === null && (
        <section className="stage-panel">
          <h2>Build the verdict</h2>
          <p className="status">
            The analyst reads every recorded run and writes one recommendation. The math is done on-device; the goal and
            level only shape how it is explained.
          </p>
          <div className="verdict-intake" style={{ marginTop: 18 }}>
            <label>
              Your goal
              <input type="text" value={goals} onChange={(e) => setGoals(e.target.value)} />
            </label>
            <label>
              Experience level
              <select value={knowledgeLevel} onChange={(e) => setKnowledgeLevel(e.target.value as KnowledgeLevel)}>
                {KNOWLEDGE_LEVELS.map((lvl) => (
                  <option key={lvl} value={lvl}>
                    {lvl}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className="primary" onClick={() => void runAnalysis()} disabled={loading}>
              {loading ? 'Analyzing…' : 'Run analysis'}
            </button>
          </div>
          {error !== null && <p className="status signal miss">{error}</p>}
        </section>
      )}

      {output !== null && (
        <section className="stage-panel motion-fade-in">
          <p className="status">
            Analyst: {result?.source === 'live' ? 'live' : 'offline'}
            {result?.fallbackReason !== null && result?.fallbackReason !== undefined ? ` — ${result.fallbackReason}` : ''}
          </p>
          <h2>{output.headline}</h2>

          {rec !== null && (
            <div className="verdict-block">
              <div className="verdict-values">
                <button type="button" className="verdict-value" onClick={() => copy('dpi', String(rec.dpi))}>
                  <CountUp value={rec.dpi} decimals={0} />
                  <span className="status">DPI</span>
                </button>
                <button type="button" className="verdict-value" onClick={() => copy('sens', String(rec.sens))}>
                  <CountUp value={rec.sens} decimals={3} />
                  <span className="status">sensitivity</span>
                </button>
                <button type="button" className="verdict-value" onClick={() => copy('cm360', rec.exactCm360.toFixed(3))}>
                  <CountUp value={rec.exactCm360} decimals={2} />
                  <span className="draw-in" aria-hidden="true" />
                  <span className="status">cm/360</span>
                </button>
                <button type="button" className="verdict-value" onClick={() => copy('scoped', String(rec.scopedMult))}>
                  <CountUp value={rec.scopedMult} decimals={2} suffix="×" />
                  <span className="status">scoped multiplier</span>
                </button>
              </div>
              {copied !== null && <p className="status">Copied {copied}.</p>}
              <p className="status">
                {current === null ? 'Complete Stage 0 to compare against your current setup.' : describeSetupChange(current, rec).text}
              </p>
              <p className="status">
                Confidence: <strong>{rec.confidence}</strong> — rounding error {rec.roundingDeltaCm.toFixed(4)} cm/360
              </p>
              {rec.evidenceMetrics.length > 0 && (
                <ul>
                  {rec.evidenceMetrics.map((m) => (
                    <li key={m.metricId} className="status">
                      {m.text}
                    </li>
                  ))}
                </ul>
              )}
              {rec.limitations.length > 0 && (
                <>
                  <h3>Limitations</h3>
                  <ul>
                    {rec.limitations.map((l, i) => (
                      <li key={i} className="status">
                        {l}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {rec.nextSteps.length > 0 && (
                <>
                  <h3>Next steps</h3>
                  <ul>
                    {rec.nextSteps.map((s, i) => (
                      <li key={i} className="status">
                        {s}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}
          {rec === null && <p className="status">No validated recommendation yet — see findings and requested data below.</p>}

          {output.findings.length > 0 && (
            <>
              <h3>Findings</h3>
              <ul>
                {output.findings.map((f) => (
                  <li key={f.metricId} className={`finding ${f.severity}`}>
                    {f.text}
                  </li>
                ))}
              </ul>
            </>
          )}

          {output.diagnosis.length > 0 && (
            <>
              <h3>Diagnosis</h3>
              <ul>
                {output.diagnosis.map((d, i) => (
                  <li key={i} className="status">
                    <strong>{d.cause}</strong> ({d.type}) — {d.evidence}
                  </li>
                ))}
              </ul>
            </>
          )}

          {output.corrections.length > 0 && (
            <>
              <h3>Corrections</h3>
              <ul>
                {output.corrections.map((c, i) => (
                  <li key={i} className="status">
                    <strong>{c.action}</strong>: {c.why} — {c.howToPractice} ({c.expectedEffect})
                  </li>
                ))}
              </ul>
            </>
          )}

          {output.requestedData.length > 0 && (
            <>
              <h3>Needs more data</h3>
              <ul>
                {output.requestedData.map((r, i) => (
                  <li key={i} className="status">
                    {r.stage}: {r.trials} more trials — {r.reason}
                  </li>
                ))}
              </ul>
            </>
          )}

          <div className="home-actions">
            <button type="button" onClick={() => setResult(null)}>
              Run again
            </button>
          </div>
        </section>
      )}
    </div>
  )
}
