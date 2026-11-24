/** Verdict-reveal count-in (section 13: numbers count into place, under 1.2 s, skippable). */
export const COUNT_IN_MS = 900

/** Value shown `elapsedMs` into an ease-out count from 0 to `target`; exactly `target` once the duration is over. */
export function countUpValue(target: number, elapsedMs: number, durationMs = COUNT_IN_MS): number {
  if (elapsedMs >= durationMs) return target
  if (elapsedMs <= 0) return 0
  const t = elapsedMs / durationMs
  return target * (1 - (1 - t) ** 3)
}
