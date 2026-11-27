/**
 * Regression test: the main process must load the preload file electron-vite
 * actually emits. With "type": "module" that is `index.mjs`; main pointed at
 * `index.js`, so the preload (and the whole `window.aimlab` IPC bridge) never
 * loaded in the built app from Milestone 4 until this was found by running it.
 */
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(__dirname, '..', '..')

describe('main process preload path', () => {
  it('names the file extension electron-vite emits for this package type', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as { type?: string }
    const main = fs.readFileSync(path.join(ROOT, 'src', 'main', 'index.ts'), 'utf8')
    const match = /preload:\s*path\.join\(\s*here\s*,\s*'\.\.\/preload\/index(\.[a-z]+)'\s*\)/.exec(main)
    expect(match, 'could not find the preload path in src/main/index.ts').not.toBeNull()
    expect(match![1]).toBe(pkg.type === 'module' ? '.mjs' : '.js')
  })
})
