/**
 * Generates tests/input/fixtures/determinism-stream.json.
 *
 * PART B 15 blocking test "input determinism": replaying a recorded event
 * stream must produce bit-identical orientation at every event.
 *
 * The expected values are computed with the exact operation order used by
 * src/input/orientation.ts: `(dx * sens) * 0.07` for yaw and
 * `(dy * sens) * 0.07` subtracted for pitch, clamped to ±90. If the numeric
 * pipeline in orientation.ts ever changes (order of multiplication, clamp
 * rule, constant), this generator must be updated AND the fixture
 * regenerated in the same commit — the test enforces bit-stability.
 *
 * Run: node tools/generate-determinism-fixture.mjs
 */
import { writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))

/** mulberry32 — same PRNG as the audit for reproducibility. */
function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const PITCH_LIMIT = 90
const YAW = 0.07

function simulate(sens, events) {
  let yaw = 0
  let pitch = 0
  const orientation = []
  for (const [t, dx, dy] of events) {
    yaw = yaw + dx * sens * YAW
    pitch = pitch - dy * sens * YAW
    if (pitch > PITCH_LIMIT) pitch = PITCH_LIMIT
    else if (pitch < -PITCH_LIMIT) pitch = -PITCH_LIMIT
    orientation.push([yaw, pitch])
  }
  return orientation
}

function makeCase(name, seed, sens, eventCount) {
  const rand = mulberry32(seed)
  let t = 1000
  const events = []
  for (let i = 0; i < eventCount; i++) {
    t += 1 + Math.floor(rand() * 2)
    // Integer counts; 1 in 12 events is extreme so the pitch clamp is hit.
    const extreme = rand() < 1 / 12
    const dx = extreme ? (rand() < 0.5 ? -8400 : 8400) : Math.round((rand() - 0.5) * 100)
    const dy = extreme ? (rand() < 0.5 ? -20000 : 20000) : Math.round((rand() - 0.5) * 40)
    events.push([t, dx, dy])
  }
  return { name, sens, events, orientation: simulate(sens, events) }
}

const fixture = {
  _comment:
    'Determinism fixture (PART B 15). Expected orientation values are bit-exact commitments of the (dx*sens)*0.07 accumulation in src/input/orientation.ts. Regenerate with tools/generate-determinism-fixture.mjs whenever the numeric pipeline changes.',
  cases: [
    makeCase('default-0.35', 0x5eed, 0.35, 500),
    makeCase('low-0.001', 0x51e6, 0.001, 400),
    makeCase('high-10', 0x7a11, 10, 400)
  ]
}

const outDir = path.join(here, '..', 'tests', 'input', 'fixtures')
mkdirSync(outDir, { recursive: true })
writeFileSync(path.join(outDir, 'determinism-stream.json'), JSON.stringify(fixture))
console.log(`wrote ${fixture.cases.reduce((n, c) => n + c.events.length, 0)} events across ${fixture.cases.length} cases`)
