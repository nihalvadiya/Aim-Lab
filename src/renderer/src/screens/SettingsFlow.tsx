import React, { useEffect, useState } from 'react'
import { DEFAULT_MODEL_RATES, estimatedUsdPerAnalysis, type AnalystModelId, type CostTrackerState } from '../../../analyst/costTracker'
import { buildJsonExport, buildTrialsCsv } from '../../../shared/exportData'
import { loadUiPrefs, saveUiPrefs, applyUiPrefs, type UiPrefs } from '../uiPrefs'
import {
  FINDER_MODEL_SUGGESTIONS,
  loadFinderModel,
  loadPreferredModel,
  saveFinderModel,
  savePreferredModel
} from '../analystPrefs'
import { loadRenderPrefs, saveRenderPrefs, type RenderPrefs } from '../renderPrefs'
import { loadViewmodelPrefs, saveViewmodelPrefs, type ViewmodelPrefs } from '../skinPrefs'
import { SKINNED_WEAPONS, type SkinnedWeapon } from '../../../../core/skins'
import { VIEWMODEL_MODES, type ViewmodelMode } from '../../../../core/weaponModels'

const MODEL_OPTIONS: ReadonlyArray<{ id: AnalystModelId; label: string }> = [
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (default)' },
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (final verdict)' }
]

function downloadTextFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

/**
 * Settings screen (B10.4 #9): API key / model / cost cap (the first UI
 * caller of M10's `analyst:*` IPC), data export/delete, and the display
 * preferences from B10.3/B13 (high-contrast, reduced-saturation, reduce
 * motion). Hardware/display/crosshair settings stay on their own existing
 * screens (Stage 0, the crosshair editor) — linked here, not duplicated.
 */
export default function SettingsFlow({
  onOpenCrosshair,
  onOpenColors,
  onOpenHardware
}: {
  onOpenCrosshair: () => void
  onOpenColors: () => void
  onOpenHardware: () => void
}): React.ReactElement {
  const [hasKey, setHasKey] = useState<boolean | null>(null)
  const [keyInput, setKeyInput] = useState('')
  const [keyStatus, setKeyStatus] = useState<string | null>(null)
  const [model, setModel] = useState<AnalystModelId>(() => loadPreferredModel())
  const [costState, setCostState] = useState<CostTrackerState | null>(null)
  const [capInput, setCapInput] = useState('')
  const [prefs, setPrefs] = useState<UiPrefs>(() => loadUiPrefs())
  const [dataStatus, setDataStatus] = useState<string | null>(null)
  const [renderPrefs, setRenderPrefs] = useState<RenderPrefs>(() => loadRenderPrefs())
  const [viewmodel, setViewmodel] = useState<ViewmodelPrefs>(() => loadViewmodelPrefs())
  const [hasFinderKey, setHasFinderKey] = useState<boolean | null>(null)
  const [finderKeyInput, setFinderKeyInput] = useState('')
  const [finderModel, setFinderModel] = useState<string>(() => loadFinderModel())
  const [finderStatus, setFinderStatus] = useState<string | null>(null)

  useEffect(() => {
    void window.aimlab.hasFinderKey().then(setHasFinderKey)
  }, [])

  function saveFinderKey(): void {
    const trimmed = finderKeyInput.trim()
    if (trimmed.length === 0) {
      setFinderStatus('Paste your OpenRouter key first.')
      return
    }
    void window.aimlab
      .setFinderKey(trimmed)
      .then(() => {
        setFinderKeyInput('')
        setFinderStatus('Key saved in the system keychain.')
        return window.aimlab.hasFinderKey()
      })
      .then(setHasFinderKey)
      .catch((err: unknown) => setFinderStatus(`Could not save the key: ${err instanceof Error ? err.message : String(err)}`))
  }

  function clearFinderKey(): void {
    void window.aimlab
      .clearFinderKey()
      .then(() => {
        setFinderStatus('Key cleared. The on-device rules will answer.')
        return window.aimlab.hasFinderKey()
      })
      .then(setHasFinderKey)
  }

  function changeFinderModel(value: string): void {
    setFinderModel(value)
    if (/^[\w.\-/:]{1,120}$/.test(value.trim())) {
      saveFinderModel(value)
      setFinderStatus(null)
    } else {
      setFinderStatus('A model id looks like provider/model-name:free.')
    }
  }

  useEffect(() => {
    void window.aimlab.hasAnalystKey().then(setHasKey)
    void window.aimlab.getAnalystCostState().then((s) => {
      setCostState(s)
      setCapInput(String(s.capUsd))
    })
  }, [])

  useEffect(() => {
    applyUiPrefs(prefs)
    saveUiPrefs(prefs)
  }, [prefs])

  function saveKey(): void {
    const trimmed = keyInput.trim()
    if (trimmed.length === 0) {
      setKeyStatus('Enter a key before saving.')
      return
    }
    void window.aimlab
      .setAnalystKey(trimmed)
      .then(() => {
        setKeyInput('')
        setKeyStatus('Key saved.')
        return window.aimlab.hasAnalystKey()
      })
      .then(setHasKey)
      .catch((err: unknown) => {
        setKeyStatus(`Could not save the key: ${err instanceof Error ? err.message : String(err)}`)
      })
  }

  function clearKey(): void {
    void window.aimlab
      .clearAnalystKey()
      .then(() => {
        setKeyStatus('Key cleared. The offline analyst will be used.')
        return window.aimlab.hasAnalystKey()
      })
      .then(setHasKey)
  }

  function saveCap(): void {
    const capUsd = Number(capInput)
    if (!Number.isFinite(capUsd) || capUsd < 0) {
      setKeyStatus('Monthly cap must be a non-negative number.')
      return
    }
    void window.aimlab.setAnalystCostCap(capUsd).then(setCostState)
  }

  async function exportData(format: 'json' | 'csv'): Promise<void> {
    setDataStatus('Preparing export...')
    const [stage0, stageRuns, solverRuns] = await Promise.all([
      window.aimlab.loadStage0(),
      window.aimlab.listStageRuns().then((entries) => Promise.all(entries.map((e) => window.aimlab.loadStageRun(e.id)))),
      window.aimlab.listSolverRuns().then((entries) => Promise.all(entries.map((e) => window.aimlab.loadSolverRun(e.id))))
    ])
    const runs = stageRuns.filter((r): r is NonNullable<typeof r> => r !== null)
    const solves = solverRuns.filter((r): r is NonNullable<typeof r> => r !== null)
    if (format === 'json') {
      downloadTextFile(
        `aimlab-export-${Date.now()}.json`,
        buildJsonExport({ exportedAt: new Date().toISOString(), stage0: stage0.payload, stageRuns: runs, solverRuns: solves }),
        'application/json'
      )
    } else {
      downloadTextFile(`aimlab-trials-${Date.now()}.csv`, buildTrialsCsv(runs), 'text/csv')
    }
    setDataStatus('Export downloaded.')
  }

  function deleteAllData(): void {
    if (!window.confirm('Delete all stored data? This removes every saved stage run, solver result and your hardware profile. This cannot be undone.')) {
      return
    }
    void window.aimlab.deleteAllData().then(() => {
      setDataStatus('All stored data deleted.')
    })
  }

  const estimate = costState === null ? null : estimatedUsdPerAnalysis(costState)

  return (
    <div className="page settings">
      <div className="page-head">
        <div>
          <span className="page-eyebrow">Tune</span>
          <h1>Settings</h1>
          <p>Analyst, display, rendering and stored data. Everything is kept on this machine.</p>
        </div>
      </div>

      <section className="settings-section">
        <div className="settings-section-head">
          <h2>Sensitivity analyst · OpenRouter</h2>
          <p>{hasFinderKey === null ? 'Checking key…' : hasFinderKey ? 'Key stored' : 'No key — on-device rules answer'}</p>
        </div>
        <div className="setting-row">
          <div className="setting-copy">
            <strong>OpenRouter API key</strong>
            <p>
              Free at openrouter.ai → Keys. Used by "Find my sensitivity" to write the explanation. Stored in the system
              keychain; only your computed results are sent, never raw aim data.
            </p>
          </div>
          <div className="setting-control">
            <input
              type="password"
              aria-label="OpenRouter API key"
              value={finderKeyInput}
              onChange={(e) => setFinderKeyInput(e.target.value)}
              placeholder={hasFinderKey === true ? '•••••••• stored' : 'sk-or-…'}
              autoComplete="off"
            />
            <button type="button" className="primary" onClick={saveFinderKey}>
              Save
            </button>
            <button type="button" className="ghost" onClick={clearFinderKey} disabled={hasFinderKey !== true}>
              Clear
            </button>
          </div>
        </div>
        <div className="setting-row">
          <div className="setting-copy">
            <strong>Model</strong>
            <p>Any OpenRouter model id. Free models change; pick one below or type another. The app checks every number it writes either way.</p>
          </div>
          <div className="setting-control">
            <input
              type="text"
              list="finder-models"
              aria-label="OpenRouter model id"
              value={finderModel}
              onChange={(e) => changeFinderModel(e.target.value)}
              style={{ minWidth: 280 }}
            />
            <datalist id="finder-models">
              {FINDER_MODEL_SUGGESTIONS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </datalist>
          </div>
        </div>
        {finderStatus !== null && <p className="setting-feedback">{finderStatus}</p>}
      </section>

      <section className="settings-section">
        <div className="settings-section-head">
          <h2>Verdict analyst · Anthropic</h2>
          <p>{hasKey === null ? 'Checking key…' : hasKey ? 'Live analyst available' : 'Offline analyst in use'}</p>
        </div>
        <div className="setting-row">
          <div className="setting-copy">
            <strong>Anthropic API key</strong>
            <p>
              Stored in the system keychain. Without a key the on-device analyst writes the read-out; the math is
              identical either way.
            </p>
          </div>
          <div className="setting-control">
            <input
              type="password"
              aria-label="API key"
              value={keyInput}
              onChange={(e) => setKeyInput(e.target.value)}
              placeholder={hasKey === true ? '•••••••• stored' : 'sk-ant-…'}
              autoComplete="off"
            />
            <button type="button" className="primary" onClick={saveKey}>
              Save
            </button>
            <button type="button" className="ghost" onClick={clearKey} disabled={hasKey !== true}>
              Clear
            </button>
          </div>
        </div>
        <div className="setting-row">
          <div className="setting-copy">
            <strong>Model</strong>
            <p>Sonnet for everyday read-outs; Opus for the final verdict.</p>
          </div>
          <div className="setting-control">
            <select
              aria-label="Model"
              value={model}
              onChange={(e) => {
                const next = e.target.value as AnalystModelId
                setModel(next)
                savePreferredModel(next)
              }}
            >
              {MODEL_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="setting-row">
          <div className="setting-copy">
            <strong>Monthly cost cap</strong>
            <p>
              Live analyses stop at this amount in USD.{' '}
              {estimate === null
                ? `Rates are $${DEFAULT_MODEL_RATES[model].inputPerMillionUsd} in / $${DEFAULT_MODEL_RATES[model].outputPerMillionUsd} out per million tokens (starting defaults, not re-verified).`
                : `About $${estimate.toFixed(3)} per analysis, the average of this month's ${costState?.analyses ?? 0}.`}
            </p>
          </div>
          <div className="setting-control">
            <input
              type="number"
              aria-label="Monthly cost cap in USD"
              min="0"
              step="0.5"
              value={capInput}
              onChange={(e) => setCapInput(e.target.value)}
            />
            <button type="button" onClick={saveCap}>
              Save cap
            </button>
          </div>
        </div>
        {costState !== null && (
          <div className="setting-meter">
            <div>
              <span>Spent · {costState.monthKey}</span>
              <strong>
                ${costState.spentUsd.toFixed(2)} / ${costState.capUsd.toFixed(2)}
              </strong>
            </div>
            <div>
              <span>Tokens in / out</span>
              <strong>
                {costState.inputTokens.toLocaleString()} / {costState.outputTokens.toLocaleString()}
              </strong>
            </div>
            <div>
              <span>Analyses this month</span>
              <strong>{costState.analyses}</strong>
            </div>
          </div>
        )}
        {keyStatus !== null && <p className="setting-feedback">{keyStatus}</p>}
      </section>

      <section className="settings-section">
        <div className="settings-section-head">
          <h2>Display</h2>
          <p>Applies immediately</p>
        </div>
        <div className="setting-row">
          <div className="setting-copy">
            <strong>High-contrast mode</strong>
            <p>Pure-black surfaces and brighter secondary text.</p>
          </div>
          <div className="setting-control">
            <input
              type="checkbox"
              role="switch"
              aria-label="High-contrast mode"
              checked={prefs.theme === 'high-contrast'}
              onChange={(e) => setPrefs({ ...prefs, theme: e.target.checked ? 'high-contrast' : 'default' })}
            />
          </div>
        </div>
        <div className="setting-row">
          <div className="setting-copy">
            <strong>Reduced-saturation signals</strong>
            <p>Softer hit / over / under / miss colours. Every signal also keeps its shape and word.</p>
          </div>
          <div className="setting-control">
            <input
              type="checkbox"
              role="switch"
              aria-label="Reduced-saturation signal colours"
              checked={prefs.reducedSaturation}
              onChange={(e) => setPrefs({ ...prefs, reducedSaturation: e.target.checked })}
            />
          </div>
        </div>
        <div className="setting-row">
          <div className="setting-copy">
            <strong>Reduce motion</strong>
            <p>Removes interface transitions. Gameplay timing is never animated.</p>
          </div>
          <div className="setting-control">
            <input
              type="checkbox"
              role="switch"
              aria-label="Reduce motion"
              checked={prefs.reducedMotion}
              onChange={(e) => setPrefs({ ...prefs, reducedMotion: e.target.checked })}
            />
          </div>
        </div>
        <div className="setting-row">
          <div className="setting-copy">
            <strong>Related screens</strong>
            <p>Hardware, crosshair and enemy colour have their own screens.</p>
          </div>
          <div className="setting-control">
            <button type="button" className="ghost" onClick={onOpenHardware}>
              Calibration
            </button>
            <button type="button" className="ghost" onClick={onOpenCrosshair}>
              Crosshair
            </button>
            <button type="button" className="ghost" onClick={onOpenColors}>
              Enemy colour
            </button>
          </div>
        </div>
      </section>

      <section className="settings-section">
        <div className="settings-section-head">
          <h2>Rendering</h2>
          <p>Applies the next time a training screen opens</p>
        </div>
        <div className="setting-row">
          <div className="setting-copy">
            <strong>Anti-aliasing (MSAA)</strong>
            <p>Smoother target edges. The sample count is the browser&apos;s choice.</p>
          </div>
          <div className="setting-control">
            <input
              type="checkbox"
              role="switch"
              aria-label="Anti-aliasing (MSAA)"
              checked={renderPrefs.msaa}
              onChange={(e) => {
                const next = { msaa: e.target.checked }
                setRenderPrefs(next)
                saveRenderPrefs(next)
              }}
            />
          </div>
        </div>
        <div className="setting-row">
          <div className="setting-copy">
            <strong>Viewmodel</strong>
            <p>
              Reduced is smaller and translucent; hidden removes it. Drawn only — it never affects hit detection. The
              skin comes from Weapons &amp; skins.
            </p>
          </div>
          <div className="setting-control">
            <select
              aria-label="Viewmodel visibility"
              style={{ minWidth: 130 }}
              value={viewmodel.mode}
              onChange={(e) => {
                const next = { ...viewmodel, mode: e.target.value as ViewmodelMode }
                setViewmodel(next)
                saveViewmodelPrefs(next)
              }}
            >
              {VIEWMODEL_MODES.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
            <select
              aria-label="Weapon shown"
              style={{ minWidth: 130 }}
              value={viewmodel.weapon}
              onChange={(e) => {
                const next = { ...viewmodel, weapon: e.target.value as SkinnedWeapon }
                setViewmodel(next)
                saveViewmodelPrefs(next)
              }}
            >
              {SKINNED_WEAPONS.map((w) => (
                <option key={w} value={w}>
                  {w}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      <section className="settings-section">
        <div className="settings-section-head">
          <h2>Data</h2>
          <p>Stored locally</p>
        </div>
        <div className="setting-row">
          <div className="setting-copy">
            <strong>Export</strong>
            <p>Everything as JSON, or one CSV row per recorded trial.</p>
          </div>
          <div className="setting-control">
            <button type="button" onClick={() => void exportData('json')}>
              Export JSON
            </button>
            <button type="button" onClick={() => void exportData('csv')}>
              Export trials CSV
            </button>
          </div>
        </div>
        <div className="setting-row">
          <div className="setting-copy">
            <strong>Delete all data</strong>
            <p>Removes every saved run, solver result and the hardware profile. Cannot be undone.</p>
          </div>
          <div className="setting-control">
            <button type="button" className="danger" onClick={deleteAllData}>
              Delete everything
            </button>
          </div>
        </div>
        {dataStatus !== null && <p className="setting-feedback">{dataStatus}</p>}
      </section>
    </div>
  )
}

