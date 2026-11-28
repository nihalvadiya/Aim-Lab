import { useEffect, useRef, useState } from 'react'
import {
  CROSSHAIR_COLOR_PRESETS,
  CROSSHAIR_LENGTH_MAX,
  CROSSHAIR_OFFSET_MAX,
  CROSSHAIR_THICKNESS_MAX,
  DEFAULT_CROSSHAIR,
  validateCrosshair,
  type CrosshairColorPreset,
  type CrosshairConfig,
  type CrosshairLine
} from '../../../../core/crosshair'
import { mountCrosshairView, type CrosshairView } from '../crosshair-view'

/**
 * Crosshair editor (PART B 5.1): Valorant's parameter list — inner lines,
 * outer lines, centre dot, outlines, gaps (offsets), thickness, opacity,
 * colour presets plus custom hex. The live preview renders through the
 * same crosshair view as the training viewport, and the crosshair never
 * moves relative to the preview's centre.
 */
export default function CrosshairEditor({
  config,
  onChange
}: {
  config: CrosshairConfig
  onChange(config: CrosshairConfig): void
}): React.ReactElement {
  const previewRef = useRef<HTMLDivElement | null>(null)
  const viewRef = useRef<CrosshairView | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Draft text for the custom-hex input. Invalid intermediate hex strings
  // (every proper prefix of a valid hex is invalid) are rejected by the
  // parent and never reach `config`, so the input must be controlled by
  // this draft — otherwise it would snap back on every keystroke and
  // typed hex entry would be impossible.
  const [hexDraft, setHexDraft] = useState('')

  useEffect(() => {
    const el = previewRef.current
    if (!el) return
    const view = mountCrosshairView(el)
    viewRef.current = view
    return () => {
      view.dispose()
      viewRef.current = null
    }
  }, [])

  useEffect(() => {
    try {
      validateCrosshair(config)
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
    viewRef.current?.update(config)
    // Sync the draft from accepted config changes; keep the user's text
    // while a rejected (invalid) edit is in progress.
    setHexDraft(config.colorPreset === 'custom' ? config.colorHex : '')
  }, [config])

  function patch(partial: Partial<CrosshairConfig>): void {
    onChange({ ...config, ...partial })
  }

  function patchLine(which: 'inner' | 'outer', partial: Partial<CrosshairLine>): void {
    patch({ [which]: { ...config[which], ...partial } })
  }

  function numberInput(
    label: string,
    value: number,
    max: number,
    onInput: (v: number) => void
  ): React.ReactElement {
    return (
      <label>
        <span>
          {label} <span className="note">0–{max}</span>
        </span>
        <input
          type="number"
          min={0}
          max={max}
          step={1}
          value={value}
          onChange={(e) => onInput(Number(e.target.value))}
        />
      </label>
    )
  }

  return (
    <section className="crosshair-editor">
      <div className="crosshair-preview" ref={previewRef} />
      <div className="editor-controls">
        <fieldset>
          <legend>Colour</legend>
          {(Object.entries(CROSSHAIR_COLOR_PRESETS) as Array<[CrosshairColorPreset, string]>).map(
            ([preset, hex]) => (
              <label key={preset}>
                <input
                  type="radio"
                  name="crosshair-color"
                  checked={config.colorPreset === preset}
                  onChange={() => patch({ colorPreset: preset })}
                />
                <span className="swatch" style={{ background: hex }} aria-hidden />
                {preset}
              </label>
            )
          )}
          <label>
            <input
              type="radio"
              name="crosshair-color"
              checked={config.colorPreset === 'custom'}
              onChange={() => patch({ colorPreset: 'custom', colorHex: config.colorHex || '#FFFFFF' })}
            />
            custom{' '}
            <input
              type="text"
              value={hexDraft}
              placeholder="#RRGGBB"
              onChange={(e) => {
                setHexDraft(e.target.value)
                patch({ colorPreset: 'custom', colorHex: e.target.value })
              }}
            />
          </label>
        </fieldset>
        <fieldset>
          <legend>Opacity</legend>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={config.opacity}
            onChange={(e) => patch({ opacity: Number(e.target.value) })}
          />
        </fieldset>
        {(['inner', 'outer'] as const).map((which) => (
          <fieldset key={which}>
            <legend>{which} lines</legend>
            <label>
              <input
                type="checkbox"
                checked={config[which].enabled}
                onChange={(e) => patchLine(which, { enabled: e.target.checked })}
              />{' '}
              enabled
            </label>
            {numberInput('length', config[which].length, CROSSHAIR_LENGTH_MAX, (v) =>
              patchLine(which, { length: v })
            )}
            {numberInput('thickness', config[which].thickness, CROSSHAIR_THICKNESS_MAX, (v) =>
              patchLine(which, { thickness: v })
            )}
            {numberInput('offset (gap)', config[which].offset, CROSSHAIR_OFFSET_MAX, (v) =>
              patchLine(which, { offset: v })
            )}
          </fieldset>
        ))}
        <fieldset>
          <legend>Centre dot</legend>
          <label>
            <input
              type="checkbox"
              checked={config.dot.enabled}
              onChange={(e) => patch({ dot: { ...config.dot, enabled: e.target.checked } })}
            />{' '}
            enabled
          </label>
          {numberInput('thickness', config.dot.thickness, CROSSHAIR_THICKNESS_MAX, (v) =>
            patch({ dot: { ...config.dot, thickness: v } })
          )}
        </fieldset>
        <fieldset>
          <legend>Outline</legend>
          <label>
            <input
              type="checkbox"
              checked={config.outline.enabled}
              onChange={(e) => patch({ outline: { ...config.outline, enabled: e.target.checked } })}
            />{' '}
            enabled
          </label>
          {numberInput('thickness', config.outline.thickness, CROSSHAIR_THICKNESS_MAX, (v) =>
            patch({ outline: { ...config.outline, thickness: v } })
          )}
        </fieldset>
        <button type="button" onClick={() => onChange(DEFAULT_CROSSHAIR)}>
          Reset to default
        </button>
      </div>
      {error !== null && <p className="status">Invalid: {error}</p>}
    </section>
  )
}
