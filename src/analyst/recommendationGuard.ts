/**
 * Runtime validator for M9's `Recommendation` object (`core/recommendation.ts`,
 * B8.7). Needed here because `validateAnalystOutput` (`schema.ts`) must
 * validate a live model's untrusted JSON, which can claim a `recommendation`
 * field — the master prompt's hard rule is "never recommend a sensitivity
 * that has not passed the blind A/B validation", so this guard checks shape,
 * not business rules (those are enforced once upstream, in `buildRecommendation`,
 * never re-derived from LLM text).
 */
import type { Recommendation, RecommendationConfidence } from '../../core/recommendation'
import type { ScopeModel } from '../../core/sensitivity'

const CONFIDENCE_LEVELS: readonly RecommendationConfidence[] = ['high', 'medium', 'low']

function fail(message: string, path: string): never {
  throw new RangeError(`invalid analyst output: ${path}: ${message}`)
}

function num(v: unknown, path: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) fail('must be a finite number', path)
  return v as number
}

function str(v: unknown, path: string): string {
  if (typeof v !== 'string') fail('must be a string', path)
  return v as string
}

function strArray(v: unknown, path: string): readonly string[] {
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) fail('must be an array of strings', path)
  return v as readonly string[]
}

function obj(v: unknown, path: string): Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) fail('must be an object', path)
  return v as Record<string, unknown>
}

function validateScopeModel(v: unknown, path: string): ScopeModel | null {
  if (v === null) return null
  const o = obj(v, path)
  if (o.kind === 'A') return { kind: 'A' }
  if (o.kind === 'B') return { kind: 'B' }
  if (o.kind === 'C') return { kind: 'C', kZoom: num(o.kZoom, `${path}.kZoom`) }
  fail('kind must be "A", "B" or "C"', `${path}.kind`)
}

function validateEvidenceMetrics(v: unknown, path: string): Recommendation['evidenceMetrics'] {
  if (!Array.isArray(v)) fail('must be an array', path)
  return v.map((item, i) => {
    const o = obj(item, `${path}[${i}]`)
    return { metricId: str(o.metricId, `${path}[${i}].metricId`), text: str(o.text, `${path}[${i}].text`) }
  })
}

export function validateRecommendation(value: unknown, path: string): Recommendation {
  const v = obj(value, path)
  const confidence = v.confidence
  if (typeof confidence !== 'string' || !CONFIDENCE_LEVELS.includes(confidence as RecommendationConfidence)) {
    fail('confidence must be "high", "medium" or "low"', `${path}.confidence`)
  }
  return {
    dpi: num(v.dpi, `${path}.dpi`),
    sens: num(v.sens, `${path}.sens`),
    edpi: num(v.edpi, `${path}.edpi`),
    exactCm360: num(v.exactCm360, `${path}.exactCm360`),
    requestedCm360: num(v.requestedCm360, `${path}.requestedCm360`),
    roundingDeltaCm: num(v.roundingDeltaCm, `${path}.roundingDeltaCm`),
    adsMult: num(v.adsMult, `${path}.adsMult`),
    scopedMult: num(v.scopedMult, `${path}.scopedMult`),
    scopeModel: validateScopeModel(v.scopeModel, `${path}.scopeModel`),
    confidence: confidence as RecommendationConfidence,
    evidenceMetrics: validateEvidenceMetrics(v.evidenceMetrics, `${path}.evidenceMetrics`),
    limitations: strArray(v.limitations, `${path}.limitations`),
    nextSteps: strArray(v.nextSteps, `${path}.nextSteps`)
  }
}
