import React, { useEffect, useRef, useState } from 'react'
import type { InputMode } from '../../../src/input/types'
import { DEFAULT_CROSSHAIR, validateCrosshair, type CrosshairConfig } from '../../../core/crosshair'
import type { DistancePreset } from '../../../core/hitboxes'
import type { MovementProfileId } from '../../../src/sim/movement'
import Stage0Flow from './screens/stage0/Stage0Flow'
import CrosshairEditor from './screens/CrosshairEditor'
import StageFlow from './screens/StageFlow'
import TrackingFlow from './screens/TrackingFlow'
import SwitchingFlow from './screens/SwitchingFlow'
import PeekFlow from './screens/PeekFlow'
import SprayFlow from './screens/SprayFlow'
import AbFlow from './screens/AbFlow'
import { mountTrainingViewport, type ViewportHandle } from './viewport'

type View =
  | 'home'
  | 'stage0'
  | 'stages'
  | 'tracking'
  | 'stage4'
  | 'switching'
  | 'stage6'
  | 'stage7'
  | 'stage8'
  | 'stage9'
  | 'viewport'
  | 'crosshair'

const MOVEMENT_PROFILES: readonly MovementProfileId[] = [
  'stationary',
  'linear-strafe',
  'strafe-stop',
  'random-dir',
  'peek-stop',
  'jiggle-peek'
]

/**
 * App shell. Home offers the primary actions (B10.4.1): Stage 0
 * calibration, the training viewport and the crosshair editor. The
 * viewport itself is imperative (PART B 2) — React renders its container
 * and the select controls only; crosshair config changes are pushed to it
 * through the handle.
 */
export default function App(): React.ReactElement {
  const [view, setView] = useState<View>('home')
  const containerRef = useRef<HTMLDivElement | null>(null)
  const viewportRef = useRef<ViewportHandle | null>(null)
  const [mounted, setMounted] = useState(false)
  const [inputMode, setInputMode] = useState<InputMode>('unknown')
  const [storageNote, setStorageNote] = useState<string | null>(null)
  const [weaponNote, setWeaponNote] = useState<string | null>(null)
  const [crosshair, setCrosshair] = useState<CrosshairConfig>(DEFAULT_CROSSHAIR)
  const [distance, setDistance] = useState<DistancePreset>('mid')
  const [profile, setProfile] = useState<MovementProfileId>('stationary')

  useEffect(() => {
    if (view === 'home') {
      void window.aimlab.getStorageMode().then((m) => {
        setStorageNote(m.fallbackReason ?? `Storage: ${m.storageMode}`)
      })
      // Phase 0 item 7: the main process re-checks the weapon data at startup
      // (non-blocking) and this is the visible "data age" indicator.
      void window.aimlab
        .getWeaponDataStatus()
        .then((r) => {
          const days = `${r.status.ageDays} day${r.status.ageDays === 1 ? '' : 's'} old`
          const base = `Weapon data: patch ${r.status.patch}, verified ${r.status.verifiedAt} (${days})`
          if (r.error !== null) {
            setWeaponNote(`${base} — automatic live re-check failed (${r.error}); stored data is in use`)
          } else if (r.needsReview) {
            setWeaponNote(`${base} — live source differs in ${r.diffs.length} value(s); manual review recommended`)
          } else if (r.fetched) {
            setWeaponNote(`${base} — re-verified against the live weapon data, no differences`)
          } else {
            setWeaponNote(base)
          }
        })
        .catch(() => {
          setWeaponNote('Weapon data: status unavailable')
        })
    }
    return () => {
      viewportRef.current?.dispose()
      viewportRef.current = null
      setMounted(false)
    }
  }, [view])

  function startViewport(): void {
    const container = containerRef.current
    if (!container || viewportRef.current !== null) return
    const viewport = mountTrainingViewport(container)
    viewport.setCrosshair(crosshair)
    viewport.setDistancePreset(distance)
    viewport.setMovementProfile(profile)
    viewportRef.current = viewport
    setMounted(true)
    // Pointer lock must be requested from a user gesture (E8): this click.
    void viewport.enterRawLock().then(() => setInputMode(viewport.getInputMode()))
  }

  function changeCrosshair(config: CrosshairConfig): void {
    try {
      validateCrosshair(config)
    } catch {
      // Invalid mid-edit configs are shown by the editor; do not push them.
      return
    }
    setCrosshair(config)
    viewportRef.current?.setCrosshair(config)
  }

  if (view === 'stage0') {
    return (
      <main className="app">
        <button type="button" onClick={() => setView('home')}>
          ← Home
        </button>
        <Stage0Flow />
      </main>
    )
  }

  if (view === 'stages') {
    return (
      <main className="app">
        <StageFlow onExit={() => setView('home')} />
      </main>
    )
  }

  if (view === 'tracking') {
    return (
      <main className="app">
        <TrackingFlow stage="stage3" onExit={() => setView('home')} />
      </main>
    )
  }

  if (view === 'stage4') {
    return (
      <main className="app">
        <TrackingFlow stage="stage4" onExit={() => setView('home')} />
      </main>
    )
  }

  if (view === 'switching') {
    return (
      <main className="app">
        <SwitchingFlow onExit={() => setView('home')} />
      </main>
    )
  }

  if (view === 'stage6' || view === 'stage7') {
    return (
      <main className="app">
        <PeekFlow stage={view} onExit={() => setView('home')} />
      </main>
    )
  }

  if (view === 'stage8') {
    return (
      <main className="app">
        <SprayFlow onExit={() => setView('home')} />
      </main>
    )
  }

  if (view === 'stage9') {
    return (
      <main className="app">
        <AbFlow onExit={() => setView('home')} />
      </main>
    )
  }

  if (view === 'crosshair') {
    return (
      <main className="app">
        <button type="button" onClick={() => setView('home')}>
          ← Home
        </button>
        <CrosshairEditor config={crosshair} onChange={changeCrosshair} />
      </main>
    )
  }

  if (view === 'viewport') {
    return (
      <main className="app">
        <div className="viewport-bar">
          <button
            type="button"
            onClick={() => {
              setView('home')
            }}
          >
            Exit viewport
          </button>
          <label>
            distance{' '}
            <select
              value={distance}
              onChange={(e) => {
                const preset = e.target.value as DistancePreset
                setDistance(preset)
                viewportRef.current?.setDistancePreset(preset)
              }}
            >
              <option value="close">close</option>
              <option value="mid">mid</option>
              <option value="far">far</option>
            </select>
          </label>
          <label>
            movement{' '}
            <select
              value={profile}
              onChange={(e) => {
                const p = e.target.value as MovementProfileId
                setProfile(p)
                viewportRef.current?.setMovementProfile(p)
              }}
            >
              {MOVEMENT_PROFILES.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>
          <button type="button" onClick={() => setView('crosshair')}>
            Crosshair
          </button>
          <span className="status">
            inputMode: {inputMode}
            {inputMode === 'adjusted' ? ' — excluded from recommendations' : ''}
          </span>
        </div>
        <div ref={containerRef} className="viewport-slot" />
        {!mounted && (
          <button type="button" onClick={startViewport}>
            Enter training viewport
          </button>
        )}
      </main>
    )
  }

  return (
    <main className="app">
      <h1>AimLab-V</h1>
      <p className="status">Sensitivity finder and aim diagnostic. {storageNote ?? ''}</p>
      {weaponNote !== null && <p className="status">{weaponNote}</p>}
      <div className="home-actions">
        <button type="button" onClick={() => setView('stage0')}>
          Stage 0 — Hardware and calibration
        </button>
        <button type="button" onClick={() => setView('stages')}>
          Stages 1–2 — flick measurement
        </button>
        <button type="button" onClick={() => setView('tracking')}>
          Stage 3 — linear tracking
        </button>
        <button type="button" onClick={() => setView('stage4')}>
          Stage 4 — strafe-stop tracking
        </button>
        <button type="button" onClick={() => setView('switching')}>
          Stage 5 — target switching
        </button>
        <button type="button" onClick={() => setView('stage6')}>
          Stage 6 — peek flick
        </button>
        <button type="button" onClick={() => setView('stage7')}>
          Stage 7 — scoped flick (calibration required)
        </button>
        <button type="button" onClick={() => setView('stage8')}>
          Stage 8 — spray transfer (gated: no verified pattern)
        </button>
        <button type="button" onClick={() => setView('stage9')}>
          Stage 9 — blind A/B validation
        </button>
        <button type="button" onClick={() => setView('viewport')}>
          Training viewport
        </button>
        <button type="button" onClick={() => setView('crosshair')}>
          Crosshair editor
        </button>
      </div>
    </main>
  )
}
