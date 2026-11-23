import { describe, expect, it } from 'vitest'
import { buildJsonExport, buildTrialsCsv } from '../../src/shared/exportData'
import type { StageRunRecord } from '../../src/shared/runRecords'

function run(id: string, snapshot: unknown): StageRunRecord {
  return { id, stageId: 'stage1', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', completedTrials: 1, totalTrials: 1, complete: true, snapshot }
}

describe('buildJsonExport', () => {
  it('serialises the full bundle as pretty JSON', () => {
    const json = buildJsonExport({ exportedAt: '2026-11-18T00:00:00.000Z', stage0: { profile: { dpi: 800 } }, stageRuns: [], solverRuns: [] })
    expect(JSON.parse(json)).toEqual({ exportedAt: '2026-11-18T00:00:00.000Z', stage0: { profile: { dpi: 800 } }, stageRuns: [], solverRuns: [] })
  })
})

describe('buildTrialsCsv', () => {
  it('flattens StageRunner-shaped snapshots one level deep into dot-notation columns', () => {
    const csv = buildTrialsCsv([
      run('r1', { version: 1, records: [{ index: 0, spec: { distanceM: 10 }, metrics: { ballisticErrorDeg: 1.5 }, exclusion: null, peakIps: 50, timeToClickMs: 300 }] })
    ])
    const [header, row] = csv.split('\n')
    expect(header).toBe('runId,stageId,index,spec.distanceM,metrics.ballisticErrorDeg,exclusion,peakIps,timeToClickMs')
    expect(row).toBe('r1,stage1,0,10,1.5,,50,300')
  })

  it('unions columns across differently-shaped rows without crashing', () => {
    const csv = buildTrialsCsv([
      run('r1', { records: [{ index: 0, a: 1 }] }),
      run('r2', { records: [{ index: 0, b: 2 }] })
    ])
    const lines = csv.split('\n')
    expect(lines[0]).toBe('runId,stageId,index,a,b')
    expect(lines[1]).toBe('r1,stage1,0,1,')
    expect(lines[2]).toBe('r2,stage1,0,,2')
  })

  it('quotes a value containing a comma', () => {
    const csv = buildTrialsCsv([run('r1', { records: [{ note: 'a, b' }] })])
    expect(csv.split('\n')[1]).toBe('r1,stage1,"a, b"')
  })

  it('skips snapshots that are not StageRunner-shaped (no records array)', () => {
    expect(buildTrialsCsv([run('r1', { somethingElse: true })])).toBe('')
  })

  it('skips a non-object snapshot', () => {
    expect(buildTrialsCsv([run('r1', null)])).toBe('')
  })

  it('returns empty string for no runs at all', () => {
    expect(buildTrialsCsv([])).toBe('')
  })
})
