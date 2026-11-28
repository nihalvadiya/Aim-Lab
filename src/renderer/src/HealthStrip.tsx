import React, { useEffect, useState } from 'react'
import { ratePerSecond } from '../../shared/health'

interface Reading {
  readonly fps: number
  /** Null until the mouse has moved within the last second. */
  readonly mouseEvents: number | null
}

/**
 * Home system strip (B10.4 #1: "polling Hz, FPS, raw input status"). FPS is
 * measured live from animation frames and the mouse rate from pointer events
 * (coalesced ones included, so a 1000 Hz mouse is not undercounted to the
 * frame rate). Software measurements only (E14). Raw-input status cannot be
 * read without a pointer-lock request, which needs a click inside a training
 * session, so the strip says that instead of guessing.
 */
export default function HealthStrip(): React.ReactElement {
  const [reading, setReading] = useState<Reading>({ fps: 0, mouseEvents: null })

  useEffect(() => {
    const frames: number[] = []
    const moves: number[] = []
    let raf = 0
    const onFrame = (now: number): void => {
      frames.push(now)
      if (frames.length > 600) frames.splice(0, frames.length - 600)
      raf = requestAnimationFrame(onFrame)
    }
    const onMove = (e: PointerEvent): void => {
      const events = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : []
      if (events.length === 0) moves.push(e.timeStamp)
      else for (const c of events) moves.push(c.timeStamp)
      if (moves.length > 4000) moves.splice(0, moves.length - 4000)
    }
    raf = requestAnimationFrame(onFrame)
    window.addEventListener('pointermove', onMove)
    const timer = window.setInterval(() => {
      const now = performance.now()
      const recent = ratePerSecond(moves, now)
      setReading({ fps: ratePerSecond(frames, now), mouseEvents: recent > 0 ? recent : null })
    }, 500)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('pointermove', onMove)
      window.clearInterval(timer)
    }
  }, [])

  return (
    <p className="status metric">
      Display {reading.fps.toFixed(0)} frames/s · Mouse{' '}
      {reading.mouseEvents === null ? 'move the mouse to measure' : `${reading.mouseEvents.toFixed(0)} events/s`} · Raw input confirmed when a training session
      starts. Software measurements only.
    </p>
  )
}
