/**
 * Display calibration math (PART B 3.4).
 *
 * B3.4: "confirm aspect ratio and compute vFOV from 103° hFOV. Provide a
 * ruler overlay to verify the viewport matches the assumed FOV."
 *
 * vFOV derivation lives in core/sensitivity.ts (vFovFromHFov); the E9
 * reference values (16:9 → 70.53°, 16:10 → 76.32°, 4:3 → 86.63°) are pinned
 * by tests. This module adds the pieces the ruler-overlay verification
 * needs:
 *
 * - pxPerCm from the monitor's resolution and physical diagonal (user
 *   enters both — the OS DPI is not trustworthy for physical measurement);
 * - the expected physical on-screen separation of the ruler ticks: ticks
 *   are placed angleToPixels(1°) apart, so their physical spacing is
 *   `angleToPixels(1°) / pxPerCm` — a function of the assumed FOV, the
 *   viewport width and nothing else;
 * - the verification verdict: the user measures the tick spacing with a
 *   physical ruler and enters it. Within tolerance → the rendered angular
 *   scale matches the assumed FOV; outside → the FOV/zoom pipeline is not
 *   what the math assumes (e.g. browser zoom, OS scaling, wrong diagonal).
 *
 * Tolerance default 2% is a starting default (A.2 item 15), recorded in
 * docs/CHANGELOG.md; strict `<=` passes, mirroring the CPI-audit rule.
 */

import { angleToPixels } from './sensitivity'

/** Pixels per physical centimetre from resolution and diagonal. */
export function pxPerCmFromMonitor(widthPx: number, heightPx: number, diagonalInches: number): number {
  if (!Number.isFinite(widthPx) || widthPx <= 0 || !Number.isFinite(heightPx) || heightPx <= 0) {
    throw new RangeError('resolution must be positive finite numbers')
  }
  if (!Number.isFinite(diagonalInches) || diagonalInches <= 0) {
    throw new RangeError('diagonalInches must be a positive finite number')
  }
  const diagonalPx = Math.hypot(widthPx, heightPx)
  return diagonalPx / (diagonalInches * 2.54)
}

/**
 * Expected physical on-screen separation (cm) of ticks placed `angleDeg`
 * apart, given the viewport's pixel width, the assumed horizontal FOV and
 * the monitor's px-per-cm.
 */
export function expectedTickSeparationCm(angleDeg: number, viewportWidthPx: number, hFovDeg: number, pxPerCm: number): number {
  if (!Number.isFinite(angleDeg) || angleDeg <= 0) {
    throw new RangeError('angleDeg must be a positive finite number')
  }
  if (!Number.isFinite(pxPerCm) || pxPerCm <= 0) {
    throw new RangeError('pxPerCm must be a positive finite number')
  }
  if (!Number.isFinite(viewportWidthPx) || viewportWidthPx <= 0) {
    throw new RangeError('viewportWidthPx must be a positive finite number')
  }
  const px = angleToPixels(angleDeg, viewportWidthPx, hFovDeg)
  return px / pxPerCm
}

export interface ViewportFovVerification {
  measuredCm: number
  expectedCm: number
  deviationPercent: number
  /** True when |measured − expected| is within tolerancePercent (inclusive). */
  fovVerified: boolean
}

/**
 * Verify the physically measured tick spacing against the expected one.
 * `tolerancePercent` defaults to 2 (starting default, A.2 item 15).
 */
export function verifyViewportFov(measuredCm: number, expectedCm: number, tolerancePercent = 2): ViewportFovVerification {
  if (!Number.isFinite(measuredCm) || measuredCm <= 0) {
    throw new RangeError('measuredCm must be a positive finite number')
  }
  if (!Number.isFinite(expectedCm) || expectedCm <= 0) {
    throw new RangeError('expectedCm must be a positive finite number')
  }
  if (!Number.isFinite(tolerancePercent) || tolerancePercent < 0) {
    throw new RangeError('tolerancePercent must be a non-negative finite number')
  }
  const deviationPercent = (Math.abs(measuredCm - expectedCm) / expectedCm) * 100
  return {
    measuredCm,
    expectedCm,
    deviationPercent,
    fovVerified: deviationPercent <= tolerancePercent
  }
}
