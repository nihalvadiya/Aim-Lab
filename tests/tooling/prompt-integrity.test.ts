import { createHash } from 'node:crypto'
import { accessSync, readFileSync, constants as fsConstants } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

// PART A.1.1: docs/PROMPT.md is immutable; its SHA-256 is stored in
// docs/PROMPT.sha256 and checked before every milestone. This test makes the
// A.1 rule a CI blocking test, so the prompt can never drift silently.

const repoRoot = path.resolve(__dirname, '..', '..')
const promptPath = path.join(repoRoot, 'docs', 'PROMPT.md')
const hashFilePath = path.join(repoRoot, 'docs', 'PROMPT.sha256')

describe('prompt integrity (A.1.1)', () => {
  it('docs/PROMPT.md matches the stored SHA-256', () => {
    const file = readFileSync(promptPath)
    const actual = createHash('sha256').update(file).digest('hex').toUpperCase()
    const stored = readFileSync(hashFilePath, 'utf-8').trim().split(/\s+/)[0]
    expect(stored, 'docs/PROMPT.sha256 must contain the hash').toBeTruthy()
    expect(actual).toBe(stored)
  })

  it('docs/PROMPT.md is not writable (read-only attribute)', () => {
    if (process.platform !== 'win32') return // read-only flag is a Windows concept
    let writable = false
    try {
      accessSync(promptPath, fsConstants.W_OK)
      writable = true
    } catch {
      writable = false
    }
    expect(writable).toBe(false)
  })
})
