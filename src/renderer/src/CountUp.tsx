import React, { useEffect, useState } from 'react'
import { COUNT_IN_MS, countUpValue } from '../../shared/motion'

function motionReduced(): boolean {
  return document.documentElement.getAttribute('data-motion') === 'reduced' || window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** A number that counts into place (tabular figures via the `numeral` class). Clicking skips to the final value; reduced motion shows it immediately. */
export default function CountUp({ value, decimals, suffix = '' }: { value: number; decimals: number; suffix?: string }): React.ReactElement {
  const [shown, setShown] = useState(() => (motionReduced() ? value : 0))
  const [skipped, setSkipped] = useState(false)

  useEffect(() => {
    if (skipped || motionReduced()) {
      setShown(value)
      return
    }
    const start = performance.now()
    let raf = 0
    const tick = (now: number): void => {
      setShown(countUpValue(value, now - start))
      if (now - start < COUNT_IN_MS) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [value, skipped])

  return (
    <span className="numeral" onClick={() => setSkipped(true)} title="Click to skip the animation">
      {shown.toFixed(decimals)}
      {suffix}
    </span>
  )
}
