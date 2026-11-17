/**
 * PART B 15 blocking test — zero-allocation loops (B2): no heap growth in a
 * 60-second synthetic run of input + render.
 *
 * The run drives the real loop cores (input event application → orientation
 * state → ring buffer, frame-stat recording, late-latch copies, hit-snapshot
 * capture) continuously for 60 wall-clock seconds using preallocated objects
 * and then compares forced-GC heap snapshots. Rendering happens in the real
 * app with three.js; this synthetic run exercises the allocation-relevant
 * logic paths of input + render bookkeeping, which is what the zero-alloc
 * rule governs (three's assembled scene objects are reused in place by
 * design, verified at the scene milestone — M5 adds the other per-frame
 * loop cores: bot motion advance, shot classification and the sensor
 * guard, which run inside the same frame loop).
 *
 * GC is enabled at runtime via the v8 flag injection trick — vitest runs
 * tests in forked child processes, so the flag applies to this isolate.
 */
import v8 from 'node:v8'
import vm from 'node:vm'
import { describe, expect, it } from 'vitest'
import { InputLoop } from '../../src/input/input-loop'
import { OrientationState } from '../../src/input/orientation'
import { OrientationRingBuffer } from '../../src/input/ring-buffer'
import { EventToFrameStats, FrameStats } from '../../src/render/frame-stats'
import { resolveShotAtEvent } from '../../src/rt/hit'
import { SensorGuard } from '../../src/rt/sensorGuard'
import { BotMotion } from '../../src/sim/movement'
import { classifyShot, createShotResult } from '../../src/sim/target'

const RUN_MS = 60_000
const TOLERANCE_BYTES = 2_000_000

interface RawSample {
  timeStamp: number
  movementX: number
  movementY: number
}

describe('zero-allocation loop test (B15 blocking)', () => {
  it(
    `shows no heap growth over a ${RUN_MS / 1000}-second synthetic input+render run`,
    () => {
      v8.setFlagsFromString('--expose_gc')
      const gc: () => void = vm.runInNewContext('gc') as () => void

      // --- setup: real modules, preallocated packet objects ---
      const state = new OrientationState()
      const buffer = new OrientationRingBuffer(4096)
      const loop = new InputLoop(state, buffer, 0.35)
      const frames = new FrameStats()
      const eventToFrame = new EventToFrameStats()
      const shot = { t: 0, yawDeg: 0, pitchDeg: 0, dirX: 0, dirY: 0, dirZ: 0 }
      const snapshot = { t: 0, yawDeg: 0, pitchDeg: 0 }
      const pose = { yawDeg: 0, pitchDeg: 0 } // late-latch target (camera seed)
      const raw: RawSample = { timeStamp: 0, movementX: 0, movementY: 0 }
      // M5 scene-loop bookkeeping cores (all preallocated).
      const motion = new BotMotion('random-dir')
      const result = createShotResult()
      const guard = new SensorGuard()
      guard.setCpi(800)

      // --- warm-up: let JIT compile and fill the frame ring ---
      let t = 0
      let framePhase = 0
      const warmEnd = performance.now() + 2_000
      while (performance.now() < warmEnd) {
        raw.timeStamp = t++
        raw.movementX = framePhase
        raw.movementY = -framePhase
        loop.handleEvent(raw)
        eventToFrame.noteInputEvent(raw.timeStamp)
        framePhase++
        if (framePhase % 4 === 0) {
          frames.recordFrame(1000 / 240)
          pose.yawDeg = state.yawDeg
          pose.pitchDeg = state.pitchDeg
          eventToFrame.noteFrameRead(raw.timeStamp)
          // M5 per-frame loop cores: motion, classification, sensor guard.
          motion.advanceTo(raw.timeStamp)
          classifyShot(shot, motion.xM, 25, result)
          guard.addSample(raw.timeStamp, Math.hypot(raw.movementX, raw.movementY))
        }
        if (framePhase % 120 === 0) {
          snapshot.t = raw.timeStamp
          snapshot.yawDeg = state.yawDeg
          snapshot.pitchDeg = state.pitchDeg
          resolveShotAtEvent(snapshot, shot)
          guard.endTrial()
        }
      }
      gc()

      const baseline = process.memoryUsage().heapUsed

      // --- the 60-second run ---
      const end = performance.now() + RUN_MS
      while (performance.now() < end) {
        raw.timeStamp = t++
        raw.movementX = framePhase % 64
        raw.movementY = -(framePhase % 32)
        loop.handleEvent(raw)
        eventToFrame.noteInputEvent(raw.timeStamp)
        framePhase++
        if (framePhase % 4 === 0) {
          frames.recordFrame(1000 / 240 + (framePhase % 5 === 0 ? 3 : 0))
          pose.yawDeg = state.yawDeg
          pose.pitchDeg = state.pitchDeg
          eventToFrame.noteFrameRead(raw.timeStamp)
          motion.advanceTo(raw.timeStamp)
          classifyShot(shot, motion.xM, 25, result)
          guard.addSample(raw.timeStamp, Math.hypot(raw.movementX, raw.movementY))
        }
        if (framePhase % 120 === 0) {
          snapshot.t = raw.timeStamp
          snapshot.yawDeg = state.yawDeg
          snapshot.pitchDeg = state.pitchDeg
          resolveShotAtEvent(snapshot, shot)
          guard.endTrial()
        }
      }

      gc()
      const after = process.memoryUsage().heapUsed
      const growth = after - baseline

      expect(
        growth,
        `heap grew by ${(growth / 1024).toFixed(0)} KiB over ${RUN_MS / 1000}s ` +
          `(baseline ${(baseline / 1e6).toFixed(1)} MB → after ${(after / 1e6).toFixed(1)} MB) — ` +
          'an allocation inside the input/render loops would show as sustained growth'
      ).toBeLessThanOrEqual(TOLERANCE_BYTES)

      // The loop really ran: ring wrapped at capacity, frames recorded,
      // motion advanced within bounds, the classifier produced real errors.
      expect(buffer.totalAppended).toBeGreaterThan(100_000)
      expect(frames.size).toBe(256)
      expect(pose.yawDeg).not.toBe(0)
      expect(Number.isFinite(motion.xM)).toBe(true)
      expect(Math.abs(motion.xM)).toBeLessThanOrEqual(4.001)
      expect(Number.isFinite(result.errorDegX)).toBe(true)
    },
    120_000
  )
})
