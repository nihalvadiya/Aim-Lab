import { describe, expect, it } from 'vitest'
import { TRACKFIT_SNAPSHOT_VERSION, parseTrackFitSnapshot, trackFitForSetup, type TrackFitSnapshot } from '../../src/shared/trackFitRecord'

const snapshot: TrackFitSnapshot = {
  version: TRACKFIT_SNAPSHOT_VERSION,
  dpi: 800,
  sens: 0.35,
  fit: {
    gain: 1.1,
    confidence: 'high',
    direction: 'raise',
    timeOnTargetPct: 40,
    bestTimeOnTargetPct: 50,
    horizontalGain: 1.1,
    verticalGain: 1.05,
    reactionLagMs: null,
    sampleCount: 9000
  }
}

describe('parseTrackFitSnapshot', () => {
  it('round-trips a valid snapshot', () => {
    expect(parseTrackFitSnapshot(JSON.parse(JSON.stringify(snapshot)))).toEqual(snapshot)
  })

  it('rejects anything malformed', () => {
    expect(parseTrackFitSnapshot(null)).toBeNull()
    expect(parseTrackFitSnapshot({ ...snapshot, version: 'old' })).toBeNull()
    expect(parseTrackFitSnapshot({ ...snapshot, sens: 0 })).toBeNull()
    expect(parseTrackFitSnapshot({ ...snapshot, dpi: -1 })).toBeNull()
    expect(parseTrackFitSnapshot({ ...snapshot, fit: null })).toBeNull()
    expect(parseTrackFitSnapshot({ ...snapshot, fit: { ...snapshot.fit, gain: 0 } })).toBeNull()
    expect(parseTrackFitSnapshot({ ...snapshot, fit: { ...snapshot.fit, confidence: 'sure' } })).toBeNull()
    expect(parseTrackFitSnapshot({ ...snapshot, fit: { ...snapshot.fit, direction: 'up' } })).toBeNull()
    expect(parseTrackFitSnapshot({ ...snapshot, fit: { ...snapshot.fit, reactionLagMs: 'x' } })).toBeNull()
    expect(parseTrackFitSnapshot({ ...snapshot, fit: { ...snapshot.fit, reactionLagMs: 120 } })).not.toBeNull()
  })
})

describe('trackFitForSetup', () => {
  it('applies the fit to the setup it was measured at, and only that', () => {
    expect(trackFitForSetup(snapshot, 800, 0.35)).toBe(snapshot.fit)
    // Same cm/360 at a different DPI is the same feel: still valid.
    expect(trackFitForSetup(snapshot, 1600, 0.175)).toBe(snapshot.fit)
    // A changed sensitivity makes the gain meaningless: stale.
    expect(trackFitForSetup(snapshot, 800, 0.4)).toBeNull()
  })
})
