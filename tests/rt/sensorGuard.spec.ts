/**
 * PART B 5.4 tests: the sensor-limit guard — 50 ms sliding-window speed
 * estimate, the strictly-greater 176 IPS verdict, trial boundaries and
 * input validation.
 */
import { describe, expect, it } from 'vitest'
import { SENSOR_GUARD_IPS, SensorGuard } from '../../src/rt/sensorGuard'

describe('SensorGuard', () => {
  it('uses the 80%-of-220-IPS guard constant', () => {
    expect(SENSOR_GUARD_IPS).toBe(176)
  })

  it('ignores windows shorter than 5 ms', () => {
    const g = new SensorGuard()
    g.setCpi(800)
    g.addSample(0, 1000)
    g.addSample(1, 1000)
    g.addSample(3, 1000)
    expect(g.peakIps()).toBe(0)
    expect(g.endTrial().exceedsGuard).toBe(false)
  })

  it('computes the sliding-window speed over exactly 50 ms', () => {
    // cpi = 500 → ips = (sum/spanMs)/500*1000. A burst of 4400 counts
    // within a 50 ms window is exactly 176 IPS in real arithmetic.
    const g = new SensorGuard()
    g.setCpi(500)
    for (let t = 0; t <= 59; t++) g.addSample(t, 0) // 60 ms of silence
    for (let t = 60; t <= 109; t++) g.addSample(t, 86) // 50 samples = 4300
    g.addSample(110, 100) // 51st sample inside the window; sum = 4400
    const v = g.endTrial()
    expect(v.peakIps).toBeCloseTo(176, 6)
    expect(v.guardIps).toBe(176)
  })

  it('does NOT exclude a trial whose peak stays below the guard', () => {
    const g = new SensorGuard()
    g.setCpi(500)
    for (let t = 0; t <= 59; t++) g.addSample(t, 0)
    for (let t = 60; t <= 109; t++) g.addSample(t, 86) // 4300 counts
    g.addSample(110, 90) // sum 4390/50 ms → 175.6 IPS, below 176
    const v = g.endTrial()
    expect(v.peakIps).toBeLessThan(176)
    expect(v.exceedsGuard).toBe(false)
  })

  it('flags a trial whose peak strictly exceeds the guard', () => {
    const g = new SensorGuard()
    g.setCpi(500)
    for (let t = 0; t <= 59; t++) g.addSample(t, 0)
    for (let t = 60; t <= 110; t++) g.addSample(t, 88) // sum 4500/50 ms → 180 IPS
    const v = g.endTrial()
    expect(v.peakIps).toBeGreaterThan(176)
    expect(v.exceedsGuard).toBe(true)
  })

  it('drops samples older than the newest timestamp', () => {
    const g = new SensorGuard()
    g.setCpi(500)
    for (let t = 0; t <= 59; t++) g.addSample(t, 0)
    for (let t = 60; t <= 110; t++) g.addSample(t, 88)
    const before = g.peakIps()
    g.addSample(50, 1_000_000) // stale: must be ignored
    expect(g.peakIps()).toBe(before)
  })

  it('keeps the trial peak and session peak separate', () => {
    const g = new SensorGuard()
    g.setCpi(500)
    for (let t = 0; t <= 59; t++) g.addSample(t, 0)
    for (let t = 60; t <= 110; t++) g.addSample(t, 88)
    expect(g.endTrial().peakIps).toBeGreaterThan(176)
    // New trial: fresh window, zero peak.
    const second = g.endTrial()
    expect(second.peakIps).toBe(0)
    expect(second.exceedsGuard).toBe(false)
    // Session peak survives across trials.
    expect(g.peakIps()).toBeGreaterThan(176)
  })

  it('reset clears everything', () => {
    const g = new SensorGuard()
    g.setCpi(500)
    for (let t = 0; t <= 110; t++) g.addSample(t, 88)
    g.reset()
    expect(g.peakIps()).toBe(0)
    expect(g.endTrial().peakIps).toBe(0)
  })

  it('validates its inputs', () => {
    const g = new SensorGuard()
    expect(() => g.setCpi(0)).toThrow(RangeError)
    expect(() => g.setCpi(-800)).toThrow(RangeError)
    expect(() => g.setCpi(Number.NaN)).toThrow(RangeError)
    expect(() => g.addSample(-1, 1)).toThrow(RangeError)
    expect(() => g.addSample(Number.NaN, 1)).toThrow(RangeError)
    expect(() => g.addSample(0, -1)).toThrow(RangeError)
    expect(() => g.addSample(0, Number.NaN)).toThrow(RangeError)
    expect(() => g.addSample(0, Number.POSITIVE_INFINITY)).toThrow(RangeError)
  })
})
