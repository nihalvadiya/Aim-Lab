import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

// PART A.2 item 14: library versions are pinned from verified current-stable
// values (docs/VERIFICATION_REPORT.md, data/verified/14-versions.json,
// retrieved 2026-11-17). Deviations from npm "latest" are recorded decisions
// in docs/CHANGELOG.md; this test blocks any silent version drift.

const repoRoot = path.resolve(__dirname, '..', '..')
const pkg = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf-8')) as {
  dependencies: Record<string, string>
  devDependencies: Record<string, string>
}

// Verified latest-stable pins (2026-11-17).
const verified: Record<string, string> = {
  electron: '45.3.3',
  three: '0.187.0',
  vite: '8.3.8',
  react: '19.3.1',
  'react-dom': '19.3.1',
  'better-sqlite3': '13.2.0',
  '@anthropic-ai/sdk': '1.9.0',
  '@electron/rebuild': '4.2.1',
  'electron-vite': '6.0.0'
}

// Recorded deviations from npm `latest` (docs/CHANGELOG.md, 2026-11-17):
// - typescript: 5.9.3 is the newest 5.x line; npm latest (7.0.2) is the new
//   native TS 7 line. Conservative reading (A.1.4) pins 5.x until the build
//   tooling (typescript-eslint ecosystem) is proven compatible.
// - vitest: 4.1.12; vitest 5.1.0 requires node >=22.12 and the milestone
//   suite must run on this machine (node 20.20.2). CI may move to 5.x when
//   the local node mismatch is resolved.
// - eslint: 9.39.5 (maintenance line); eslint 10 is latest but the pinned
//   typescript-eslint 8.73.0 declares support for eslint ^8.57 || ^9.
const deviations: Record<string, string> = {
  typescript: '5.9.3',
  vitest: '4.1.12',
  eslint: '9.39.5'
}

// Tooling support packages pinned to versions compatible with the set above
// (verified via npm registry peer/engines metadata, 2026-11-17).
// @vitest/coverage-v8 must match the vitest version exactly (vitest rejects
// mismatched coverage providers), so it follows the vitest deviation pin.
const tooling: Record<string, string> = {
  'typescript-eslint': '8.73.0',
  '@vitejs/plugin-react': '6.3.0',
  '@types/node': '20.19.41',
  '@types/react': '19.3.0',
  '@types/react-dom': '19.3.0',
  '@vitest/coverage-v8': '4.1.12'
}

function pinOf(name: string): string {
  const all = { ...pkg.dependencies, ...pkg.devDependencies }
  const pin = all[name]
  if (pin === undefined) throw new Error(`package.json has no entry for ${name}`)
  return pin
}

describe('version pins (A.2 item 14)', () => {
  for (const [name, expected] of Object.entries(verified)) {
    it(`pins ${name} at the verified stable version`, () => {
      expect(pinOf(name)).toBe(expected)
    })
  }
  for (const [name, expected] of Object.entries(deviations)) {
    it(`pins ${name} at the recorded deviation version`, () => {
      expect(pinOf(name)).toBe(expected)
    })
  }
  for (const [name, expected] of Object.entries(tooling)) {
    it(`pins ${name} at the compatible tooling version`, () => {
      expect(pinOf(name)).toBe(expected)
    })
  }
})
