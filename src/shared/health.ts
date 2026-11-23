/** Events per second over the trailing `windowMs` ending at `nowMs` (the Home health strip's FPS and mouse-event rate). */
export function ratePerSecond(timestampsMs: readonly number[], nowMs: number, windowMs = 1000): number {
  if (windowMs <= 0) throw new RangeError('windowMs must be positive')
  let count = 0
  for (const t of timestampsMs) {
    if (t > nowMs - windowMs && t <= nowMs) count++
  }
  return (count * 1000) / windowMs
}
