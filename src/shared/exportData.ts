/**
 * Data export (B10.4 #9 Settings "data export"; B2 "export CSV/JSON,
 * local-only"). Pure data-shaping only — no file I/O, no Electron API. The
 * renderer already has every record via the existing list/load IPC, so no
 * new main-process export endpoint is needed.
 */
import type { SolverRunRecord, StageRunRecord } from './runRecords'

export interface ExportBundle {
  readonly exportedAt: string
  readonly stage0: unknown
  readonly stageRuns: readonly StageRunRecord[]
  readonly solverRuns: readonly SolverRunRecord[]
}

export function buildJsonExport(bundle: ExportBundle): string {
  return JSON.stringify(bundle, null, 2)
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** One level of dot-notation flattening (`metrics.ballisticErrorDeg`) so a
 * spreadsheet gets real columns instead of one opaque JSON blob per trial;
 * arrays stay as a single JSON-text cell (CSV has no array shape). */
function flattenObject(value: Record<string, unknown>, prefix = ''): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, v] of Object.entries(value)) {
    const flatKey = prefix === '' ? key : `${prefix}.${key}`
    if (isPlainObject(v)) {
      Object.assign(out, flattenObject(v, flatKey))
    } else {
      out[flatKey] = v
    }
  }
  return out
}

/** Union of keys across all rows, first-seen order, so differently-shaped
 * rows don't crash the export — a row missing a column leaves it blank. */
function toCsv(rows: readonly Record<string, unknown>[]): string {
  if (rows.length === 0) return ''
  const keys: string[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (!seen.has(key)) {
        seen.add(key)
        keys.push(key)
      }
    }
  }
  const escape = (value: unknown): string => {
    if (value === null || value === undefined) return ''
    const s = typeof value === 'object' ? JSON.stringify(value) : String(value)
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const lines = [keys.join(',')]
  for (const row of rows) lines.push(keys.map((k) => escape(row[k])).join(','))
  return lines.join('\n')
}

/** Only `StageRunner`-shaped snapshots (`{ records: [...] }`) have flat
 * per-trial rows to flatten; other stage shapes are skipped here, not
 * guessed at — they are still present in the full JSON export. */
function trialRowsOf(run: StageRunRecord): readonly Record<string, unknown>[] {
  if (!isPlainObject(run.snapshot)) return []
  const records = run.snapshot.records
  if (!Array.isArray(records)) return []
  return records.filter(isPlainObject).map((r) => flattenObject({ runId: run.id, stageId: run.stageId, ...r }))
}

export function buildTrialsCsv(stageRuns: readonly StageRunRecord[]): string {
  return toCsv(stageRuns.flatMap(trialRowsOf))
}
