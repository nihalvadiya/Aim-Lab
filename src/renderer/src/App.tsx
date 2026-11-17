import React, { useEffect, useRef, useState } from 'react'
import type { InputMode } from '../../../src/input/types'
import Stage0Flow from './screens/stage0/Stage0Flow'
import { mountTrainingViewport, type ViewportHandle } from './viewport'

type View = 'home' | 'stage0' | 'viewport'

/**
 * App shell. Home offers the two primary actions (B10.4.1): Stage 0
 * calibration and the training viewport. The viewport itself is imperative
 * (PART B 2) — React renders its container only.
 */
export default function App(): React.ReactElement {
  const [view, setView] = useState<View>('home')
  const containerRef = useRef<HTMLDivElement | null>(null)
  const viewportRef = useRef<ViewportHandle | null>(null)
  const [mounted, setMounted] = useState(false)
  const [inputMode, setInputMode] = useState<InputMode>('unknown')
  const [storageNote, setStorageNote] = useState<string | null>(null)

  useEffect(() => {
    if (view === 'home') {
      void window.aimlab.getStorageMode().then((m) => {
        setStorageNote(m.fallbackReason ?? `Storage: ${m.storageMode}`)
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
    viewportRef.current = viewport
    setMounted(true)
    // Pointer lock must be requested from a user gesture (E8): this click.
    void viewport.enterRawLock().then(() => setInputMode(viewport.getInputMode()))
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
      <div className="home-actions">
        <button type="button" onClick={() => setView('stage0')}>
          Stage 0 — Hardware and calibration
        </button>
        <button type="button" onClick={() => setView('viewport')}>
          Training viewport (milestone 3)
        </button>
      </div>
    </main>
  )
}
