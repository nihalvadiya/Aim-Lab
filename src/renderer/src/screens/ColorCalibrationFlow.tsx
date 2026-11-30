import React, { useRef, useState } from 'react'
import { averageRegion, checkContrast, parseHexColor, toHexColor } from '../../../../core/color'
import { DESIGN_TOKENS } from '../../../shared/designTokens'
import { DEFAULT_ENEMY_HEX, ENEMY_PRESETS, loadEnemyHex, saveEnemyHex } from '../enemyColor'

const MAX_CANVAS_WIDTH = 720
const MIN_CONTRAST = 3

interface Rect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

function ContrastLine({ label, enemyHex, otherHex }: { label: string; enemyHex: string; otherHex: string }): React.ReactElement {
  const check = checkContrast(parseHexColor(enemyHex), parseHexColor(otherHex), MIN_CONTRAST)
  return (
    <li className={check.belowThreshold ? 'finding warning' : 'finding info'}>
      {check.belowThreshold ? '▲ Low contrast' : '✓ Contrast ok'}: enemy colour against {label} is {check.ratio.toFixed(2)}:1
      {check.belowThreshold ? ` — below ${MIN_CONTRAST}:1, enemies may be hard to see` : ''}.
    </li>
  )
}

/**
 * Colour calibration tool (B10.3 / 12.6): load an in-game screenshot, drag a
 * rectangle over the enemy outline, and the app stores the average colour of
 * that region as the enemy colour the viewport draws. It then checks that
 * colour's contrast against the backdrop and the crosshair, warning below 3:1.
 */
export default function ColorCalibrationFlow({ crosshairHex }: { crosshairHex: string }): React.ReactElement {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const dragStart = useRef<{ x: number; y: number } | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [rect, setRect] = useState<Rect | null>(null)
  const [sampled, setSampled] = useState<string | null>(null)
  const [enemyHex, setEnemyHex] = useState(() => loadEnemyHex())
  const [status, setStatus] = useState<string | null>(null)
  const [backdropHex, setBackdropHex] = useState<string>(DESIGN_TOKENS['ink-950'])

  function loadFile(file: File): void {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      const canvas = canvasRef.current
      const ctx = canvas?.getContext('2d', { willReadFrequently: true })
      if (canvas === null || canvas === undefined || ctx === null || ctx === undefined) return
      const scale = Math.min(1, MAX_CANVAS_WIDTH / img.width)
      canvas.width = Math.round(img.width * scale)
      canvas.height = Math.round(img.height * scale)
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      URL.revokeObjectURL(url)
      setLoaded(true)
      setRect(null)
      setSampled(null)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      setStatus('That file could not be read as an image.')
    }
    img.src = url
  }

  function point(e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } {
    const box = e.currentTarget.getBoundingClientRect()
    return { x: ((e.clientX - box.left) / box.width) * e.currentTarget.width, y: ((e.clientY - box.top) / box.height) * e.currentTarget.height }
  }

  function finishSelection(end: { x: number; y: number }): void {
    const start = dragStart.current
    dragStart.current = null
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d', { willReadFrequently: true })
    if (start === null || canvas === null || canvas === undefined || ctx === null || ctx === undefined) return
    const selection: Rect = { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), width: Math.abs(end.x - start.x), height: Math.abs(end.y - start.y) }
    if (selection.width < 1 || selection.height < 1) return
    setRect(selection)
    try {
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height)
      setSampled(toHexColor(averageRegion(data.data, canvas.width, canvas.height, selection)))
      setStatus(null)
    } catch (err) {
      setSampled(null)
      setStatus(err instanceof Error ? err.message : String(err))
    }
  }

  function useColor(hex: string): void {
    saveEnemyHex(hex)
    setEnemyHex(hex)
    setStatus('Saved. The training viewport uses this colour from the next time it opens.')
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="page-eyebrow">Tune · colour</span>
          <h1>Enemy colour</h1>
        </div>
      </div>
      <p className="status">
        Load a screenshot from the game, then drag a rectangle over an enemy outline. The average colour of that rectangle becomes your enemy colour.
      </p>

      <section className="stage-panel">
        <label>
          Screenshot{' '}
          <input
            type="file"
            accept="image/*"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file !== undefined) loadFile(file)
            }}
          />
        </label>
        <canvas
          ref={canvasRef}
          style={{ display: loaded ? 'block' : 'none', maxWidth: '100%', marginTop: 12, cursor: 'crosshair', border: '1px solid var(--line)' }}
          onPointerDown={(e) => {
            dragStart.current = point(e)
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerUp={(e) => finishSelection(point(e))}
        />
        {rect !== null && (
          <p className="status metric">
            Selected {Math.round(rect.width)}×{Math.round(rect.height)} px at ({Math.round(rect.x)}, {Math.round(rect.y)}).
          </p>
        )}
        {sampled !== null && (
          <div className="home-actions">
            <span className="metric">Sampled {sampled}</span>
            <span style={{ display: 'inline-block', width: 32, height: 16, background: sampled, border: '1px solid var(--line)' }} aria-hidden="true" />
            <button type="button" onClick={() => useColor(sampled)}>
              Use as enemy colour
            </button>
          </div>
        )}
      </section>

      <section className="stage-panel">
        <h2>Current enemy colour</h2>
        <p className="metric">
          {enemyHex}{' '}
          <span style={{ display: 'inline-block', width: 32, height: 16, background: enemyHex, border: '1px solid var(--line)' }} aria-hidden="true" />
        </p>
        <label>
          Starting point{' '}
          <select value="" onChange={(e) => e.target.value !== '' && useColor(e.target.value)}>
            <option value="">choose a preset</option>
            {ENEMY_PRESETS.map((p) => (
              <option key={p.hex} value={p.hex}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <button type="button" onClick={() => useColor(DEFAULT_ENEMY_HEX)}>
          Reset to approximate default
        </button>
        <label>
          Backdrop colour{' '}
          <input type="color" value={backdropHex} onChange={(e) => setBackdropHex(e.target.value)} />
        </label>
        <ul>
          <ContrastLine label={`the backdrop (${backdropHex})`} enemyHex={enemyHex} otherHex={backdropHex} />
          <ContrastLine label={`your crosshair (${crosshairHex})`} enemyHex={enemyHex} otherHex={crosshairHex} />
        </ul>
        {status !== null && <p className="status">{status}</p>}
      </section>
    </div>
  )
}
