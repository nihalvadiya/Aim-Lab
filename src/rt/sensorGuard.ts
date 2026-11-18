/**
 * Sensor-limit guard (PART B 5.4): compute the peak instantaneous physical
 * mouse speed in inches per second from raw counts and the effective CPI.
 * If it exceeds 80% of the 220 IPS limit (176 IPS), the sensor may be
 * saturating: show a gentle warning, and EXCLUDE the affected trials from
 * the sensitivity solver (they corrupt the error estimate) — the trial
 * verdict API here returns that verdict; the trial structure itself lands
 * with the stage runner (Milestone 7), which reports how many trials were
 * excluded.
 *
 * "Instantaneous" is measured over a 50 ms sliding window (at 1000 Hz that
 * is ~50 samples — long enough to smooth per-event quantisation, short
 * enough to catch a real flick's peak). Zero-allocation: a preallocated
 * Float64Array ring holds (tMs, counts) pairs.
 */
import { SENSOR_IPS_GUARD } from '../../core/sensitivity'

/** The guard threshold: 80% of the sensor's 220 IPS limit (176 IPS). */
export const SENSOR_GUARD_IPS = SENSOR_IPS_GUARD

/** Sliding window for the instantaneous-speed estimate. */
const WINDOW_MS = 50
/** Ring capacity: 128 samples ≈ 128 ms at 1000 Hz, well above the window. */
const RING_CAPACITY = 128

export interface SensorTrialVerdict {
  /** Peak instantaneous speed observed during the trial (IPS). */
  readonly peakIps: number
  /** The guard threshold (80% of the 220 IPS limit). */
  readonly guardIps: number
  /** True when peakIps strictly exceeds the guard — trial must be excluded. */
  readonly exceedsGuard: boolean
}

export class SensorGuard {
  private readonly ringT = new Float64Array(RING_CAPACITY)
  private readonly ringCounts = new Float64Array(RING_CAPACITY)
  private ringHead = 0
  private ringSize = 0
  private cpi = 800
  private trialPeak = 0
  private sessionPeak = 0

  /** The effective CPI all calculations use (Stage 0 audit result). */
  setCpi(cpi: number): void {
    if (!Number.isFinite(cpi) || cpi <= 0) {
      throw new RangeError('cpi must be a positive finite number')
    }
    this.cpi = cpi
  }

  /**
   * Feed one input sample. `counts` is the per-event path length
   * hypot(dx, dy) (the same counting rule as the CPI audit),
   * `tMs` the event timestamp (monotonic, e.g. event.timeStamp).
   * Events older than the newest seen timestamp are ignored (they would
   * corrupt the sliding window).
   */
  addSample(tMs: number, counts: number): void {
    if (!Number.isFinite(tMs) || tMs < 0) {
      throw new RangeError('tMs must be a non-negative finite number')
    }
    if (!Number.isFinite(counts) || counts < 0) {
      throw new RangeError('counts must be a non-negative finite number')
    }
    if (this.ringSize > 0) {
      const lastIdx = (this.ringHead - 1 + RING_CAPACITY) % RING_CAPACITY
      const lastT = this.ringT[lastIdx]
      if (lastT !== undefined && tMs < lastT) {
        return
      }
    }
    this.ringT[this.ringHead] = tMs
    this.ringCounts[this.ringHead] = counts
    this.ringHead = (this.ringHead + 1) % RING_CAPACITY
    if (this.ringSize < RING_CAPACITY) this.ringSize++

    // Sliding-window speed: total counts in (t − WINDOW_MS … t] divided by
    // the window span. Requires at least ~5 ms of history to be meaningful.
    const newest = tMs
    let oldest = newest
    let sum = 0
    for (let i = 0; i < this.ringSize; i++) {
      const idx = (this.ringHead - 1 - i + RING_CAPACITY) % RING_CAPACITY
      const t = this.ringT[idx]
      const c = this.ringCounts[idx]
      if (t === undefined || c === undefined) break
      if (newest - t > WINDOW_MS) break
      sum += c
      oldest = t
    }
    const spanMs = newest - oldest
    if (spanMs < 5) return
    const ips = (sum / spanMs / this.cpi) * 1000
    if (ips > this.trialPeak) this.trialPeak = ips
    if (ips > this.sessionPeak) this.sessionPeak = ips
  }

  /**
   * Start a trial window: clears the trial peak so movement between trials
   * (repositioning, the mouse moving to the play area) is not attributed to
   * the next trial. The session window keeps accumulating.
   */
  beginTrial(): void {
    this.trialPeak = 0
  }

  /**
   * End the current trial: returns its verdict and starts a fresh trial
   * window. Trials with `exceedsGuard` must be excluded from the solver
   * and counted (B5.4).
   */
  endTrial(): SensorTrialVerdict {
    const verdict: SensorTrialVerdict = {
      peakIps: this.trialPeak,
      guardIps: SENSOR_GUARD_IPS,
      exceedsGuard: this.trialPeak > SENSOR_GUARD_IPS
    }
    this.trialPeak = 0
    return verdict
  }

  /** The session-wide peak (HUD gentle warning). */
  peakIps(): number {
    return this.sessionPeak
  }

  /** Reset everything (new session). */
  reset(): void {
    this.ringHead = 0
    this.ringSize = 0
    this.trialPeak = 0
    this.sessionPeak = 0
  }
}
