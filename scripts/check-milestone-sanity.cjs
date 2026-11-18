#!/usr/bin/env node
/**
 * Non-interactive milestone sanity-flatness check.
 * Not part of nominated work; helper only.
 */
const { execSync } = require('child_process')
const fs = require('fs')

const FAIL = (m) => { console.log('FAIL:', m); process.exit(1) }
const OK = (m) => console.log('OK:', m)

try { execSync('git diff --quiet', { stdio: 'ignore' }) } catch { FAIL('working tree not clean; commit or stash first') }

const prompt = fs.readFileSync('docs/PROMPT.md', 'utf8')
const hash = execSync('sha256sum docs/PROMPT.md').toString().split(/\s+/)[0]
const expected = fs.readFileSync('docs/PROMPT.sha256', 'utf8').trim().split(/\s+/)[0]
if (hash !== expected) FAIL(`PROMPT sha256 mismatch: ${hash} vs ${expected}`)
OK('PROMPT sha256 match')

try { execSync('npm run lint', { stdio: 'pipe' }) } catch (e) { FAIL(`lint: ${e.stdout?.toString?.().trim() ?? e.message}`) }
OK('lint')
try { execSync('npm run typecheck', { stdio: 'pipe' }) } catch (e) { FAIL(`typecheck: ${e.stdout?.toString?.().trim() ?? e.message}`) }
OK('typecheck')
try { fs.writeFileSync('.tmp-gate-test', '1') ; execSync('npm test -- --run', { stdio: 'pipe', timeout: 60_000 }) } catch (e) { FAIL(`test: ${e.stdout?.toString?.().trim() ?? e.message}`) }
OK('tests')
try { execSync('npm run build', { stdio: 'pipe', timeout: 120_000 }) } catch (e) { FAIL(`build: ${e.stdout?.toString?.().trim() ?? e.message}`) }
OK('build')

const changelog = fs.readFileSync('docs/CHANGELOG.md', 'utf8')
if (!/Milestone 8/.test(changelog)) FAIL('CHANGELOG missing Milestone 8 entry')
if (!/SHA-256 check/.test(changelog)) FAIL('CHANGELOG missing prompt sha256 line')
const trace = fs.readFileSync('docs/REQUIREMENTS_TRACE.md', 'utf8')
if (!/B6\.5.*done/.test(trace)) FAIL('trace B6.5 not done')
if (!/B6\.6.*done/.test(trace)) FAIL('trace B6.6 not done')
if (!/B6\.7.*done/.test(trace)) FAIL('trace B6.7 not done')
if (!/B6\.8.*done/.test(trace)) FAIL('trace B6.8 not done')

try { execSync('node scripts/check-trace-unmapped.js', { stdio: 'pipe', timeout: 30_000 }) } catch (e) { FAIL(`trace unmapped check: ${e.stdout?.toString?.().trim() ?? e.message}`) }
OK('trace unmapped check')

console.log('ALL CLEAR')
