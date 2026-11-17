import React, { useEffect, useRef, useState } from 'react'
import type { InputMode } from '../../../src/input/types'
import { mountTrainingViewport, type ViewportHandle } from './viewport'

/**
 * Milestone 3 shell: React renders the container only — the training
 * viewport (PART B 2) is imperative and mounts itself into that container.
 * The real design system (PART B 10) arrives in Milestone 11.
 */
export default function App(): React.ReactElement {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const viewportRef = useRef<ViewportHandle | null>(null)
  const [mounted, setMounted] = useState(false)
  const [inputMode, setInputMode] = useState<InputMode>('unknown')

  useEffect(() => {
    return () => {
      viewportRef.current?.dispose()
      viewportRef.current = null
    }
  }, [])

  function start(): void {
    const container = containerRef.current
    if (!container || viewportRef.current !== null) return
    const viewport = mountTrainingViewport(container)
    viewportRef.current = viewport
    setMounted(true)
    // Pointer lock must be requested from a user gesture (E8): this click.
    void viewport.enterRawLock().then(() => setInputMode(viewport.getInputMode()))
  }

  function stop(): void {
    viewportRef.current?.dispose()
    viewportRef.current = null
    setMounted(false)
    setInputMode('unknown')
  }

  return (
    <main className="app">
      <h1>AimLab-V</h1>
      <p className="status">
        Milestone 3 — raw input, three-loop architecture, latency HUD. UI arrives in milestone 11.
        {mounted ? ` inputMode: ${inputMode}` : ''}
      </p>
      <div ref={containerRef} className="viewport-slot" />
      {!mounted ? (
        <button type="button" onClick={start}>
          Enter training viewport
        </button>
      ) : (
        <button type="button" onClick={stop}>
          Exit training viewport
        </button>
      )}
    </main>
  )
}
