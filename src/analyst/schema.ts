/**
 * The LLM analyst's constrained output contract (PART B 9.4): "Use
 * constrained JSON: `{ headline, findings[{metricId, text, severity}],
 * diagnosis[{cause, type, evidence}], corrections[{action, why,
 * howToPractice, expectedEffect}], recommendation: Recommendation|null,
 * requestedData[{stage, trials, reason}] }`. The UI renders this schema; it
 * never renders raw LLM prose outside it."
 *
 * `recommendation` reuses M9's `Recommendation` type (`core/recommendation.ts`)
 * unchanged — this milestone adds no new fields to that contract.
 *
 * `severity` and `diagnosis.type`'s literal sets are not spelled out
 * verbatim in the master prompt; `type` IS given verbatim
 * ("sensitivity|technique|hardware|fatigue|data") and is reproduced exactly.
 * `severity` is this module's own minimal, documented choice (`info` /
 * `notice` / `warning`) — flagged to Nemotron/the user as an interpretation,
 * not a spec quote.
 *
 * Both analysts (offline, section `offlineAnalyst.ts`, and live, section
 * `anthropicAnalyst.ts`) must produce output this module accepts;
 * `validateAnalystOutput` is the one gate both paths — and the untrusted
 * live-model JSON in particular — pass through before anything downstream
 * (UI, persistence) ever sees it.
 */
import { validateRecommendation } from './recommendationGuard'
import type { Recommendation } from '../../core/recommendation'

export type DiagnosisType = 'sensitivity' | 'technique' | 'hardware' | 'fatigue' | 'data'
export const DIAGNOSIS_TYPES: readonly DiagnosisType[] = ['sensitivity', 'technique', 'hardware', 'fatigue', 'data']

export type FindingSeverity = 'info' | 'notice' | 'warning'
export const FINDING_SEVERITIES: readonly FindingSeverity[] = ['info', 'notice', 'warning']

export interface AnalystFinding {
  readonly metricId: string
  readonly text: string
  readonly severity: FindingSeverity
}

export interface AnalystDiagnosis {
  readonly cause: string
  readonly type: DiagnosisType
  readonly evidence: string
}

export interface AnalystCorrection {
  readonly action: string
  readonly why: string
  readonly howToPractice: string
  readonly expectedEffect: string
}

export interface RequestedData {
  readonly stage: string
  readonly trials: number
  readonly reason: string
}

export interface AnalystOutput {
  readonly headline: string
  readonly findings: readonly AnalystFinding[]
  readonly diagnosis: readonly AnalystDiagnosis[]
  readonly corrections: readonly AnalystCorrection[]
  readonly recommendation: Recommendation | null
  readonly requestedData: readonly RequestedData[]
}

const TOP_LEVEL_KEYS = new Set(['headline', 'findings', 'diagnosis', 'corrections', 'recommendation', 'requestedData'])

function fail(message: string): never {
  throw new RangeError(`invalid analyst output: ${message}`)
}

function assertNonEmptyString(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.length === 0) fail(`${path} must be a non-empty string`)
  return value as string
}

function assertFiniteNumber(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${path} must be a finite number`)
  return value as number
}

function assertOneOf<T extends string>(value: unknown, allowed: readonly T[], path: string): T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    fail(`${path} must be one of ${allowed.join('|')}, got ${JSON.stringify(value)}`)
  }
  return value as T
}

function assertArray(value: unknown, path: string): readonly unknown[] {
  if (!Array.isArray(value)) fail(`${path} must be an array`)
  return value as readonly unknown[]
}

function assertRecord(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) fail(`${path} must be an object`)
  return value as Record<string, unknown>
}

function validateFinding(value: unknown, path: string): AnalystFinding {
  const v = assertRecord(value, path)
  return {
    metricId: assertNonEmptyString(v.metricId, `${path}.metricId`),
    text: assertNonEmptyString(v.text, `${path}.text`),
    severity: assertOneOf(v.severity, FINDING_SEVERITIES, `${path}.severity`)
  }
}

function validateDiagnosis(value: unknown, path: string): AnalystDiagnosis {
  const v = assertRecord(value, path)
  return {
    cause: assertNonEmptyString(v.cause, `${path}.cause`),
    type: assertOneOf(v.type, DIAGNOSIS_TYPES, `${path}.type`),
    evidence: assertNonEmptyString(v.evidence, `${path}.evidence`)
  }
}

function validateCorrection(value: unknown, path: string): AnalystCorrection {
  const v = assertRecord(value, path)
  return {
    action: assertNonEmptyString(v.action, `${path}.action`),
    why: assertNonEmptyString(v.why, `${path}.why`),
    howToPractice: assertNonEmptyString(v.howToPractice, `${path}.howToPractice`),
    expectedEffect: assertNonEmptyString(v.expectedEffect, `${path}.expectedEffect`)
  }
}

function validateRequestedData(value: unknown, path: string): RequestedData {
  const v = assertRecord(value, path)
  const trials = assertFiniteNumber(v.trials, `${path}.trials`)
  if (!Number.isInteger(trials) || trials < 0) fail(`${path}.trials must be a non-negative integer`)
  return {
    stage: assertNonEmptyString(v.stage, `${path}.stage`),
    trials,
    reason: assertNonEmptyString(v.reason, `${path}.reason`)
  }
}

/**
 * Validate an untrusted value (typically the live model's constrained JSON
 * output, or the offline analyst's own constructed object as a self-check)
 * against the B9.4 schema. Throws `RangeError` with a specific path on the
 * first violation — never silently coerces or drops a field. Unknown
 * top-level keys are rejected too: the UI renders this schema and nothing
 * else, so an extra key is a sign the model drifted from the contract.
 */
export function validateAnalystOutput(value: unknown): AnalystOutput {
  const v = assertRecord(value, 'output')
  for (const key of Object.keys(v)) {
    if (!TOP_LEVEL_KEYS.has(key)) fail(`unexpected top-level key "${key}"`)
  }
  const headline = assertNonEmptyString(v.headline, 'output.headline')
  const findings = assertArray(v.findings, 'output.findings').map((f, i) => validateFinding(f, `output.findings[${i}]`))
  const diagnosis = assertArray(v.diagnosis, 'output.diagnosis').map((d, i) => validateDiagnosis(d, `output.diagnosis[${i}]`))
  const corrections = assertArray(v.corrections, 'output.corrections').map((c, i) => validateCorrection(c, `output.corrections[${i}]`))
  const requestedData = assertArray(v.requestedData, 'output.requestedData').map((r, i) => validateRequestedData(r, `output.requestedData[${i}]`))
  const recommendation = v.recommendation === null ? null : validateRecommendation(v.recommendation, 'output.recommendation')
  return { headline, findings, diagnosis, corrections, recommendation, requestedData }
}
