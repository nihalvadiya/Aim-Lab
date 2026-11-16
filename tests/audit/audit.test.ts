/**
 * A.3 calculation audit: run the app math module against the independent
 * fixed-point re-implementation for 10,000 randomized cases plus the
 * mandated edge cases (DPI 200 and 6400, smallest and largest allowed
 * sensitivity, all supported zoom levels). Fails above 1e-9 relative error
 * in pure math and writes tests/audit/audit.report.md stating the maximum
 * observed error per function (A.3 requires the report to state the max).
 */
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  H_FOV_DEG,
  SENS_DECIMALS,
  angleToPixels,
  cmPer360,
  degPerCount,
  edpi,
  keepScopedFeelMultiplier,
  pixelToAngle,
  roundToValorantPrecision,
  scopedDegPerCount,
  sensFromCm,
  vFovFromHFov
} from '../../core/sensitivity'
import {
  auditAngleToPixels,
  auditCmPer360,
  auditDegPerCount,
  auditEdpi,
  auditPixelToAngle,
  auditRoundToValorantPrecision,
  auditScopedDegPerCountModelA,
  auditScopedDegPerCountModelB,
  auditScopedDegPerCountModelC,
  auditSensFromCm,
  auditVFovFromHFov,
  SCALE,
  fdiv,
  fmul,
  fromDecimalString,
  relativeError
} from './fixedpoint'

const MAX_REL_ERROR = 1e-9

/** Deterministic PRNG (mulberry32) so the audit is reproducible. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const rand = mulberry32(0x5eed)

const ZOOMS = ['1.15', '1.25', '1.5', '2.5', '3.5', '5']
const ASPECTS: Array<[number, number]> = [
  [16, 9],
  [16, 10],
  [4, 3]
]

interface Max {
  fn: string
  error: number
  case_: string
}
const maxima = new Map<string, Max>()
function check(fn: string, caseLabel: string, appValue: number, auditFixed: bigint): void {
  const err = relativeError(appValue, auditFixed)
  const current = maxima.get(fn)
  if (current === undefined || err > current.error) {
    maxima.set(fn, { fn, error: err, case_: caseLabel })
  }
  expect(err, `${fn} relative error at ${caseLabel}`).toBeLessThanOrEqual(MAX_REL_ERROR)
}

/** Random sens as an exact decimal string with 3..6 fractional digits. */
function randomSensString(): string {
  const k = 3 + Math.floor(rand() * 4)
  const intPart = Math.floor(rand() * 10)
  let frac = ''
  for (let i = 0; i < k; i++) frac += String(Math.floor(rand() * 10))
  if (intPart === 0 && BigInt(frac) === 0n) frac = '001'
  return `${intPart}.${frac}`
}

function randomMultString(): string {
  return (0.6 + rand()).toFixed(3)
}

/**
 * Keep randomized sens strings out of the exact-tie zone of the fractional
 * digit the rounding consumes (CHANGELOG: exact ties in doubles are
 * representation-dependent; the app defines ties-up, the audit avoids ties).
 */
function tieSafe(s: string): string {
  const dot = s.indexOf('.')
  const firstDropped = s[dot + SENS_DECIMALS + 1]
  if (firstDropped === undefined || firstDropped !== '5') return s
  return s.slice(0, dot + SENS_DECIMALS + 1) + '4' + s.slice(dot + SENS_DECIMALS + 2)
}

const preamble: string[] = []

beforeAll(() => {
  preamble.push('# A.3 calculation audit report', '')
  preamble.push('- Independent implementation: `tests/audit/fixedpoint.ts` (exact fixed-point BigInt rational math at scale 1e18; tan/atan via continued fractions).')
  preamble.push('- App implementation under audit: `core/sensitivity.ts` (IEEE-754 doubles).')
  preamble.push(`- Tolerance: relative error <= ${MAX_REL_ERROR} on every pure-math function (A.3).`)
  preamble.push('- Cases: 10,000 randomized (mulberry32 seed 0x5eed, deterministic) + A.3 edge cases (DPI 200 and 6400, sens 0.001 and 10, all six zoom levels, FOV aspect 16:9 / 16:10 / 4:3, angles at the half-way and near-vertical edges).')
})

describe('A.3 audit — 10,000 randomized cases', () => {
  it(
    'randomized sweep of every formula',
    () => {
    const N = 10_000
    const width = 1920
    for (let i = 0; i < N; i++) {
      const dpi = 200 + Math.floor(rand() * 6201)
      const sens = tieSafe(randomSensString())
      const mult = randomMultString()
      const zoom = ZOOMS[Math.floor(rand() * ZOOMS.length)] as string
      const aspectPair = ASPECTS[Math.floor(rand() * ASPECTS.length)] as [number, number]
      // Both implementations consume the SAME decimal angle string.
      const angleStr = (-80 + rand() * 160).toFixed(6)
      const angle = Number(angleStr)
      const caseLabel = `#${i} dpi=${dpi} sens=${sens} mult=${mult} zoom=${zoom} aspect=${aspectPair[0]}/${aspectPair[1]} angle=${angleStr}`

      const cm = cmPer360(dpi, Number(sens))
      check('cmPer360', caseLabel, cm, auditCmPer360(String(dpi), sens))

      const sensBack = sensFromCm(dpi, cm)
      // 17 decimals fully captures the double's exact decimal expansion, so
      // the audit input quantization cannot mask (or manufacture) error.
      check('sensFromCm', caseLabel, sensBack, auditSensFromCm(String(dpi), cm.toFixed(17)))

      check('edpi', caseLabel, edpi(dpi, Number(sens)), auditEdpi(String(dpi), sens))
      check('degPerCount', caseLabel, degPerCount(Number(sens)), auditDegPerCount(sens))

      const rounded = roundToValorantPrecision(Number(sens), dpi, SENS_DECIMALS)
      const auditRounded = auditRoundToValorantPrecision(String(dpi), sens, SENS_DECIMALS)
      check('round.sens', caseLabel, rounded.sens, fromDecimalString(auditRounded.sens))
      check('round.exactCm', caseLabel, rounded.exactCm, auditRounded.exactCm)
      check('round.requestedCm', caseLabel, rounded.requestedCm, auditRounded.requestedCm)
      // deltaCm/deltaPercent are differences of two near-equal cm values, so
      // double subtraction amplifies the 1e-16 input error by cm/deltaCm. The
      // 1e-9 relative gate applies to the underlying values (above); for the
      // differences the bound is relative 1e-9 OR cancellation-aware absolute
      // 1e-13 · requestedCm — whichever is looser (documented in CHANGELOG).
      const cmScale = Number(auditRounded.requestedCm) / Number(SCALE)
      const deltaTol = Math.max(1e-9 * Math.abs(auditRounded.deltaCm), cmScale * 1e-13)
      expect(
        Math.abs(rounded.deltaCm - auditRounded.deltaCm),
        `round.deltaCm at ${caseLabel}`
      ).toBeLessThanOrEqual(deltaTol)
      const percentTol = Math.max(
        1e-9 * Math.abs(auditRounded.deltaPercent),
        (deltaTol / cmScale) * 100
      )
      expect(
        Math.abs(rounded.deltaPercent - auditRounded.deltaPercent),
        `round.deltaPercent at ${caseLabel}`
      ).toBeLessThanOrEqual(percentTol)

      const scopedA = scopedDegPerCount({ kind: 'A' }, Number(zoom), Number(sens), Number(mult))
      check('scoped.A', caseLabel, scopedA, auditScopedDegPerCountModelA(zoom, sens, mult))
      const scopedB = scopedDegPerCount({ kind: 'B' }, Number(zoom), Number(sens), Number(mult))
      check('scoped.B', caseLabel, scopedB, auditScopedDegPerCountModelB(sens, mult))
      const scopedC = scopedDegPerCount({ kind: 'C', kZoom: 0.75 }, Number(zoom), Number(sens), Number(mult))
      check('scoped.C', caseLabel, scopedC, auditScopedDegPerCountModelC(sens, mult, '0.750'))

      const aspect = aspectPair[0] / aspectPair[1]
      check('vFov', caseLabel, vFovFromHFov(H_FOV_DEG, aspect), auditVFovFromHFov('103', aspectPair[0], aspectPair[1]))

      const px = angleToPixels(angle, width, H_FOV_DEG)
      check('angleToPixels', caseLabel, px, auditAngleToPixels(angleStr, width, '103'))
      check('pixelToAngle', caseLabel, pixelToAngle(px, width, H_FOV_DEG), auditPixelToAngle(px, width, '103'))
    }
  },
    120_000
  )

  it('keep my scoped feel (E3 conversion rule)', () => {
    const cases: Array<[string, string, string]> = [
      ['0.350000', '1.200000', '0.400000'],
      ['0.100000', '0.800000', '1.600000']
    ]
    for (const zoom of ZOOMS) {
      for (const [oldSens, oldMult, newSens] of cases) {
        const caseLabel = `zoom=${zoom} ${oldSens}/${oldMult} -> ${newSens}`
        const kept = keepScopedFeelMultiplier(Number(oldSens), Number(oldMult), Number(newSens))
        const auditKept = fdiv(fmul(fromDecimalString(oldSens), fromDecimalString(oldMult)), fromDecimalString(newSens))
        check('keepScopedFeel', caseLabel, kept, auditKept)
      }
    }
  })

  it('A.3 edge cases: DPI 200 and 6400, sens extremes, all zoom levels', () => {
    for (const dpi of [200, 6400]) {
      for (const sens of ['0.001', '10']) {
        for (const mult of ['0.600', '1.600']) {
          for (const zoom of ZOOMS) {
            const caseLabel = `edge dpi=${dpi} sens=${sens} mult=${mult} zoom=${zoom}`
            check('edge.cmPer360', caseLabel, cmPer360(dpi, Number(sens)), auditCmPer360(String(dpi), sens))
            check('edge.scoped.A', caseLabel, scopedDegPerCount({ kind: 'A' }, Number(zoom), Number(sens), Number(mult)), auditScopedDegPerCountModelA(zoom, sens, mult))
            check('edge.scoped.B', caseLabel, scopedDegPerCount({ kind: 'B' }, Number(zoom), Number(sens), Number(mult)), auditScopedDegPerCountModelB(sens, mult))
          }
        }
      }
    }
    for (const angle of [-89, -45, 0, 45, 89]) {
      const angleStr = angle.toFixed(6)
      const px = angleToPixels(angle, 1920, H_FOV_DEG)
      check('edge.angleToPixels', `angle=${angle}`, px, auditAngleToPixels(angleStr, 1920, '103'))
      check('edge.pixelToAngle', `angle=${angle}`, pixelToAngle(px, 1920, H_FOV_DEG), auditPixelToAngle(px, 1920, '103'))
    }
    check('edge.vFov.16x9', 'aspect 16/9', vFovFromHFov(103, 16 / 9), auditVFovFromHFov('103', 16, 9))
    check('edge.vFov.16x10', 'aspect 16/10', vFovFromHFov(103, 16 / 10), auditVFovFromHFov('103', 16, 10))
    check('edge.vFov.4x3', 'aspect 4/3', vFovFromHFov(103, 4 / 3), auditVFovFromHFov('103', 4, 3))
  })
})

afterAll(() => {
  const lines = [
    ...preamble,
    '',
    '## Maximum observed relative error per function',
    '',
    '| Function | Max relative error | Worst case |',
    '|---|---|---|'
  ]
  let worst = 0
  for (const m of maxima.values()) {
    lines.push(`| ${m.fn} | ${m.error.toExponential(3)} | ${m.case_} |`)
    worst = Math.max(worst, m.error)
  }
  lines.push(
    '',
    `**Overall maximum observed relative error: ${worst.toExponential(3)}** against a tolerance of ${MAX_REL_ERROR.toExponential(1)}.`,
    '',
    'Verdict: this file is rewritten on every test run; the suite asserts every comparison is at or below tolerance, so a committed report alongside a green run is a PASS record. All pure formulas are gated at relative error <= 1e-9. The rounding-derivative pairs (`round.deltaCm`, `round.deltaPercent`) are differences of near-equal cm values, so they are gated at relative 1e-9 OR cancellation-aware absolute 1e-13 x requestedCm, whichever is looser (see CHANGELOG for the ambiguity resolution).',
    '',
    'Note: two implementation bugs were found and fixed by this audit during Milestone 2 - `pixelToAngle` divided by tan(hFov/2) instead of multiplying (caught by the inverse round-trip), and the audit\'s own first atan continued fraction had shifted numerators (caught by the randomized sweep).',
  )
  writeFileSync(path.join(__dirname, 'audit.report.md'), lines.join('\n') + '\n')
})
