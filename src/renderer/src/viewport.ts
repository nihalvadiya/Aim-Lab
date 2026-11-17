/**
 * Training viewport (PART B 2, 2.1, 2.2 + PART C E8).
 *
 * This module is imperatively managed — the training viewport is NOT React
 * (PART B 2). React only renders the container element and a start control;
 * everything inside runs its own canvas, listeners and loops.
 *
 * Contents:
 * - pointer-lock entry with the E8 flow: requestPointerLock
 *   ({unadjustedMovement:true}) promise handling, NotSupportedError →
 *   blocking warning + acknowledged "OS-adjusted" fall-back that marks the
 *   session inputMode 'adjusted' (excluded from recommendations);
 * - input loop wiring on 'pointerrawupdate' with coalesced samples applied
 *   in order (Phase 0 item 11 decision); no listener-side allocation per
 *   event: one preallocated sample object is mutated per event;
 * - hit loop wiring on 'mousedown' — the analytic shot packet is produced
 *   from the orientation at the click event (intersection lands at M5);
 * - render loop: three.js WebGL2 renderer over a manually created context
 *   with the desynchronized hint (B2), late-latched camera orientation,
 *   frame-time and input→frame latency statistics;
 * - debug HUD (B2.2): refresh Hz, FPS, frame p50/p99, events/s (warn < 800),
 *   input→frame p50, p99 ≥ 50%-refresh warning — updated at 4 Hz (string
 *   formatting deliberately out of the hot path);
 * - ring-buffer batches handed to the telemetry worker at flush points (B2).
 *
 * Scene content, targets and the crosshair arrive with Milestone 5.
 */
import * as THREE from 'three'
import { H_FOV_DEG, vFovFromHFov } from '../../../core/sensitivity'
import { HITBOX_CONFIG, distancePresetM, headAngularSizeDeg, type DistancePreset } from '../../../core/hitboxes'
import type { CrosshairConfig } from '../../../core/crosshair'
import { InputLoop } from '../../../src/input/input-loop'
import { OrientationState } from '../../../src/input/orientation'
import { OrientationRingBuffer } from '../../../src/input/ring-buffer'
import type { InputMode, RawPointerEventLike } from '../../../src/input/types'
import type { OrientationBatch } from './worker/telemetry-core'
import { resolveShotAtEvent, type OrientationSnapshot, type ShotEvent } from '../../../src/rt/hit'
import { SensorGuard, SENSOR_GUARD_IPS } from '../../../src/rt/sensorGuard'
import { BotMotion, MOVEMENT_PROFILE_IDS, type MovementProfileId } from '../../../src/sim/movement'
import { classifyShot, createShotResult } from '../../../src/sim/target'
import { EventToFrameStats, FrameStats } from '../../../src/render/frame-stats'
import { mountCrosshairView, type CrosshairView } from './crosshair-view'

const HUD_UPDATE_MS = 250
const POLLING_WARN_HZ = 800

/** The PART B 2 blocking warning shown when raw input is unavailable (E8). */
export const RAW_INPUT_WARNING = [
  'Raw (unadjusted) mouse input is not available on this platform.',
  'For accurate measurements, on Windows: turn off “Enhance pointer precision”',
  'in Settings → Bluetooth & devices → Mouse → Additional mouse settings →',
  'Pointer Options, and set the pointer speed slider to 6 of 11.',
  'You can continue with OS-adjusted input, but every session recorded that',
  'way is marked adjusted and excluded from sensitivity recommendations.'
]

export interface ViewportHandle {
  dispose(): void
  getInputMode(): InputMode
  setSens(sens: number): void
  /** E8 flow entry: requests raw pointer lock, handling rejection. */
  enterRawLock(): Promise<void>
  /** Flush the ring buffer to the telemetry worker (call between blocks). */
  flushToWorker(): void
  /** Apply a crosshair config (B5.1 editor). */
  setCrosshair(config: CrosshairConfig): void
  /** Select a target distance preset (B5.2: close/mid/far). */
  setDistancePreset(preset: DistancePreset): void
  /** Select a movement profile (B5.2). */
  setMovementProfile(profile: MovementProfileId): void
}

export function mountTrainingViewport(container: HTMLElement): ViewportHandle {
  // --- canvas + renderer (three.js WebGL2 over a desynchronized context) ---
  const canvas = document.createElement('canvas')
  canvas.style.width = '100%'
  canvas.style.height = '100%'
  canvas.style.display = 'block'
  const context = canvas.getContext('webgl2', { desynchronized: true, antialias: true })
  const renderer = new THREE.WebGLRenderer({ canvas, context: context ?? undefined })
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0x0a0d12)
  const camera = new THREE.PerspectiveCamera(70.53, 1, 0.1, 1000)
  camera.rotation.order = 'YXZ'

  // --- loop state ---
  const state = new OrientationState()
  const buffer = new OrientationRingBuffer(8192)
  const frames = new FrameStats()
  const eventToFrame = new EventToFrameStats()
  const loop = new InputLoop(state, buffer, 1)
  const snapshot: OrientationSnapshot = { t: 0, yawDeg: 0, pitchDeg: 0 }
  const shot: ShotEvent = { t: 0, yawDeg: 0, pitchDeg: 0, dirX: 0, dirY: 0, dirZ: 0 }
  // B5.4 sensor guard + B5.2 target state + §7 shot result (all preallocated).
  const guard = new SensorGuard()
  const motion = new BotMotion('stationary')
  const shotResult = createShotResult()
  let distanceM = distancePresetM('mid')
  let movementProfile: MovementProfileId = 'stationary'
  let lastShotSummary = 'no shots yet'
  let shotFlashUntil = 0
  // B5.1 crosshair as a fixed screen-centre HUD element.
  const crosshairView: CrosshairView = mountCrosshairView(container)
  // Preallocated per-event holder for the DOM glue (no per-event allocation).
  const rawSample: {
    timeStamp: number
    movementX: number
    movementY: number
    coalesced?: readonly RawPointerEventLike[]
  } = {
    timeStamp: 0,
    movementX: 0,
    movementY: 0,
    coalesced: undefined
  }

  // --- telemetry worker (B2 threading: serialization + stats off-thread) ---
  const worker = new Worker(new URL('./worker/telemetry.worker.ts', import.meta.url), { type: 'module' })

  // --- scene (B5.1): neutral, high-contrast training room ---
  // Grey floor + white backdrop wall behind the bot for maximum contrast.
  const room = new THREE.Group()
  const floorMat = new THREE.MeshBasicMaterial({ color: 0x2a2e35 })
  const floor = new THREE.Mesh(new THREE.BoxGeometry(80, 0.1, 200), floorMat)
  floor.position.set(0, -0.05, -80)
  const wallMat = new THREE.MeshBasicMaterial({ color: 0xb8bec8 })
  const wall = new THREE.Mesh(new THREE.BoxGeometry(80, 12, 0.2), wallMat)
  wall.position.set(0, 6, -160)
  room.add(floor, wall)
  scene.add(room)

  // --- bot (B5.2): meshes match the analytic hitboxes in hitboxes.json ---
  // Children are built at the unscaled config dimensions and the whole
  // group is uniformly scaled by `scaleFactor` about the bot origin (its
  // feet) — exactly the transform the shot classifier applies (src/sim/
  // target.ts), so the visible volume and the analytic volume agree at
  // any scale factor (B15 correctness).
  const bot = new THREE.Group()
  const botBodyMat = new THREE.MeshBasicMaterial({ color: 0xd64545 }) // approximate enemy red (B10.3 replaces it)
  const headCfg = HITBOX_CONFIG.bot.head
  const ubCfg = HITBOX_CONFIG.bot.upperBody
  const legsCfg = HITBOX_CONFIG.bot.legs
  const headMesh = new THREE.Mesh(new THREE.SphereGeometry(headCfg.radiusM, 24, 16), botBodyMat)
  headMesh.position.y = headCfg.centerYM
  const ubMesh = new THREE.Mesh(
    new THREE.BoxGeometry(ubCfg.widthM, ubCfg.yMaxM - ubCfg.yMinM, ubCfg.depthM),
    botBodyMat
  )
  ubMesh.position.y = (ubCfg.yMinM + ubCfg.yMaxM) / 2
  const legsMesh = new THREE.Mesh(
    new THREE.BoxGeometry(legsCfg.widthM, legsCfg.yMaxM - legsCfg.yMinM, legsCfg.depthM),
    botBodyMat
  )
  legsMesh.position.y = (legsCfg.yMinM + legsCfg.yMaxM) / 2
  bot.add(legsMesh, ubMesh, headMesh)
  bot.scale.setScalar(HITBOX_CONFIG.scaleFactor)
  scene.add(bot)


  // --- debug HUD (design tokens applied at the UI milestone) ---
  const hud = document.createElement('pre')
  hud.style.position = 'absolute'
  hud.style.top = '8px'
  hud.style.left = '8px'
  hud.style.margin = '0'
  hud.style.font = '12px monospace'
  hud.style.color = '#98a3b3'
  hud.style.pointerEvents = 'none'
  hud.style.whiteSpace = 'pre'
  hud.style.zIndex = '2'

  // --- blocking panel holder (filled only on NotSupportedError, E8) ---
  const panel = document.createElement('div')
  panel.style.position = 'absolute'
  panel.style.inset = '0'
  panel.style.display = 'none'
  panel.style.alignItems = 'center'
  panel.style.justifyContent = 'center'
  panel.style.background = 'rgba(10, 13, 18, 0.92)'
  panel.style.zIndex = '3'

  let inputMode: InputMode = 'unknown'
  let running = false
  let lastFrameT = 0
  let lastHudT = 0
  let locked = false
  let rafId = 0
  // E9: FOV behaviour at non-16:9 aspects is unverified; the flag must be
  // visible while the viewport runs at such an aspect.
  let aspectIsVerified169 = true

  function showRawInputWarning(afterAck: () => void): void {
    panel.textContent = ''
    const box = document.createElement('div')
    box.style.font = '13px monospace'
    box.style.color = '#e8ecf2'
    box.style.maxWidth = '560px'
    for (const line of RAW_INPUT_WARNING) {
      const p = document.createElement('div')
      p.textContent = line
      box.appendChild(p)
    }
    const adjust = document.createElement('button')
    adjust.textContent = 'Continue with OS-adjusted input (results less accurate)'
    adjust.addEventListener('click', () => {
      inputMode = 'adjusted'
      panel.style.display = 'none'
      afterAck()
    })
    const cancel = document.createElement('button')
    cancel.textContent = 'Cancel'
    cancel.addEventListener('click', () => {
      panel.style.display = 'none'
    })
    const buttons = document.createElement('div')
    buttons.style.display = 'flex'
    buttons.style.gap = '8px'
    buttons.appendChild(adjust)
    buttons.appendChild(cancel)
    box.appendChild(buttons)
    panel.appendChild(box)
    panel.style.display = 'flex'
  }

  // --- input loop wiring (pointerrawupdate, coalesced in order, E8) ---
  function onRaw(e: Event): void {
    if (!locked) return // samples outside pointer lock are not session input
    const ev = e as PointerEvent
    rawSample.timeStamp = ev.timeStamp
    rawSample.movementX = ev.movementX
    rawSample.movementY = ev.movementY
    // One browser call per event; the returned array is browser-allocated.
    const coalesced = ev.getCoalescedEvents()
    rawSample.coalesced = coalesced.length > 0 ? coalesced : undefined
    loop.handleEvent(rawSample)
    eventToFrame.noteInputEvent(ev.timeStamp)
    // Sensor guard (B5.4): feed the per-event path length (same counting
    // rule as the CPI audit), mirroring the input loop's contract — every
    // physical sample in order. When a coalesced batch is present the
    // parent is its last member: feeding it first (or at all) would
    // double-count it, and its earlier siblings would be dropped as stale.
    if (coalesced.length > 0) {
      for (const c of coalesced) {
        guard.addSample(c.timeStamp, Math.hypot(c.movementX, c.movementY))
      }
    } else {
      guard.addSample(ev.timeStamp, Math.hypot(ev.movementX, ev.movementY))
    }
  }

  // --- hit loop wiring (orientation at the click event) + classification ---
  function onDown(e: Event): void {
    if (!locked) return
    const ev = e as MouseEvent
    snapshot.t = ev.timeStamp
    snapshot.yawDeg = state.yawDeg
    snapshot.pitchDeg = state.pitchDeg
    resolveShotAtEvent(snapshot, shot)
    classifyShot(shot, motion.xM, distanceM, shotResult)
    lastShotSummary = shotResult.hit
      ? `${shotResult.part} hit  errX ${shotResult.errorDegX.toFixed(3)}° (${shotResult.errorHeadRadiiX.toFixed(2)} r)  errY ${shotResult.errorDegY.toFixed(3)}° (${shotResult.errorHeadRadiiY.toFixed(2)} r)`
      : `miss  errX ${shotResult.errorDegX.toFixed(3)}° (${shotResult.errorHeadRadiiX.toFixed(2)} r)  errY ${shotResult.errorDegY.toFixed(3)}° (${shotResult.errorHeadRadiiY.toFixed(2)} r)`
    shotFlashUntil = performance.now() + 120
    botBodyMat.color.setHex(0xffcc33)
  }

  function onKey(e: Event): void {
    const ev = e as KeyboardEvent
    if (ev.code === 'Escape' && document.pointerLockElement === canvas) document.exitPointerLock()
  }

  function onPointerlockChange(): void {
    locked = document.pointerLockElement === canvas
  }

  document.addEventListener('pointerrawupdate', onRaw)
  document.addEventListener('mousedown', onDown)
  document.addEventListener('keydown', onKey)
  document.addEventListener('pointerlockchange', onPointerlockChange)

  // --- E8 pointer-lock entry ---
  async function enterRawLock(): Promise<void> {
    try {
      await canvas.requestPointerLock({ unadjustedMovement: true })
      inputMode = 'raw'
    } catch (err) {
      const name = err instanceof DOMException ? err.name : ''
      if (name === 'NotSupportedError') {
        // Raw input unavailable: blocking warning + acknowledged fall-back.
        showRawInputWarning(() => {
          void canvas.requestPointerLock().then(
            () => {
              inputMode = 'adjusted'
            },
            () => {
              inputMode = 'unknown'
            }
          )
        })
      } else {
        inputMode = 'unknown'
      }
    }
  }

  // --- render loop (late latch at the start of the frame, B2.1) ---
  function frame(now: number): void {
    if (!running) return
    eventToFrame.noteFrameRead(now)
    camera.rotation.y = -(state.yawDeg * Math.PI) / 180 // +yaw = right
    camera.rotation.x = (state.pitchDeg * Math.PI) / 180 // +pitch = up
    // Bot motion is deterministic and allocation-free; advance then place.
    motion.advanceTo(now)
    bot.position.set(motion.xM, 0, -distanceM)
    if (shotFlashUntil !== 0 && now >= shotFlashUntil) {
      shotFlashUntil = 0
      botBodyMat.color.setHex(0xd64545)
    }
    renderer.render(scene, camera)
    if (lastFrameT !== 0) frames.recordFrame(now - lastFrameT)
    lastFrameT = now

    if (now - lastHudT >= HUD_UPDATE_MS) {
      lastHudT = now
      const refresh = frames.size > 0 ? frames.refreshHzEstimate() : 0
      const eps = loop.observedEventsPerSecond
      const lines = [
        `refresh ~${refresh.toFixed(0)} Hz   FPS ${frames.size > 0 ? frames.meanFps().toFixed(0) : '—'}`,
        `frame p50 ${frames.size > 0 ? frames.percentileMs(0.5).toFixed(2) : '—'} ms   p99 ${frames.size > 0 ? frames.percentileMs(0.99).toFixed(2) : '—'} ms`,
        `input ${eps.toFixed(0)} events/s${eps > 0 && eps < POLLING_WARN_HZ ? '  WARN < 800 Hz' : ''}`,
        `input→frame p50 ${eventToFrame.size > 0 ? eventToFrame.percentileMs(0.5).toFixed(2) : '—'} ms (software latency only)`,
        `inputMode ${inputMode}`,
        `distance ${distanceM.toFixed(1)} m   head ⌀ ${headAngularSizeDeg(distanceM).toFixed(3)}°`,
        `movement ${movementProfile}`,
        `last shot: ${lastShotSummary}`
      ]
      if (frames.size > 0 && refresh > 0 && !frames.p99WithinHalfRefresh(refresh)) {
        lines.push('WARN frame p99 above 50% of refresh interval')
      }
      if (inputMode === 'adjusted') {
        lines.push('WARN OS-adjusted input: results excluded from recommendations')
      }
      if (!aspectIsVerified169) {
        lines.push('WARN FOV behaviour unverified at this aspect ratio (E9)')
      }
      // B5.4 gentle warning: sensor may be saturating near its 220 IPS limit.
      const peak = guard.peakIps()
      if (peak > SENSOR_GUARD_IPS) {
        lines.push(
          `WARN sensor ${peak.toFixed(0)} IPS > ${SENSOR_GUARD_IPS} IPS guard — affected trials will be excluded from the solver`
        )
      }
      hud.textContent = lines.join('\n')
    }
    rafId = requestAnimationFrame(frame)
  }

  // --- mount ---
  container.style.position = 'relative'
  container.appendChild(canvas)
  container.appendChild(hud)
  container.appendChild(panel)
  running = true
  rafId = requestAnimationFrame(frame)

  function resize(): void {
    const w = container.clientWidth
    const h = container.clientHeight
    if (w === 0 || h === 0) return
    renderer.setSize(w, h, false)
    // 103° horizontal is the verified FOV; vertical derives from the aspect (E9).
    camera.fov = vFovFromHFov(H_FOV_DEG, w / h)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    aspectIsVerified169 = Math.abs(w / h - 16 / 9) < 0.01
  }
  resize()
  const resizeObserver = new ResizeObserver(resize)
  resizeObserver.observe(container)

  return {
    dispose(): void {
      running = false
      cancelAnimationFrame(rafId)
      resizeObserver.disconnect()
      document.removeEventListener('pointerrawupdate', onRaw)
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerlockchange', onPointerlockChange)
      if (document.pointerLockElement === canvas) document.exitPointerLock()
      worker.terminate()
      crosshairView.dispose()
      renderer.dispose()
      canvas.remove()
      hud.remove()
      panel.remove()
    },
    getInputMode(): InputMode {
      return inputMode
    },
    setSens(sens: number): void {
      loop.sens = sens
    },
    enterRawLock,
    flushToWorker(): void {
      const batch: OrientationBatch = { kind: 'orientation-batch', ...buffer.drain() }
      worker.postMessage(batch)
    },
    setCrosshair(config: CrosshairConfig): void {
      crosshairView.update(config)
    },
    setDistancePreset(preset: DistancePreset): void {
      distanceM = distancePresetM(preset)
    },
    setMovementProfile(profile: MovementProfileId): void {
      if (!MOVEMENT_PROFILE_IDS.includes(profile)) {
        throw new RangeError(`unknown movement profile "${String(profile)}"`)
      }
      movementProfile = profile
      motion.reconfigure(profile)
    }
  }
}

export type { OrientationBatch }
