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
import {
  EYE_HEIGHT_M,
  HITBOX_CONFIG,
  distancePresetM,
  headAngularSizeDeg,
  type DistancePreset
} from '../../../core/hitboxes'
import type { CrosshairConfig } from '../../../core/crosshair'
import { trackingPositionM, type TrackingMotion } from '../../../core/tracking'
import { InputLoop } from '../../../src/input/input-loop'
import { OrientationState } from '../../../src/input/orientation'
import { OrientationRingBuffer } from '../../../src/input/ring-buffer'
import type { InputMode, RawPointerEventLike } from '../../../src/input/types'
import type { OrientationBatch } from './worker/telemetry-core'
import { resolveShotAtEvent, type OrientationSnapshot, type ShotEvent } from '../../../src/rt/hit'
import { SensorGuard, SENSOR_GUARD_IPS, type SensorTrialVerdict } from '../../../src/rt/sensorGuard'
import { BotMotion, MOVEMENT_CONFIG, MOVEMENT_PROFILE_IDS, type MovementProfileId } from '../../../src/sim/movement'
import { classifyShot, classifyShotAt, createShotResult, type ShotResult, type ShotTarget } from '../../../src/sim/target'
import { EventToFrameStats, FrameStats } from '../../../src/render/frame-stats'
import { mountCrosshairView, type CrosshairView } from './crosshair-view'

const HUD_UPDATE_MS = 250
const POLLING_WARN_HZ = 800

/**
 * One target as the viewport renders it. Coordinates are in the STAGE frame:
 * the eye at the origin, yaw 0 = straight ahead (−Z), +yaw right, +pitch up.
 * The stage frame is fixed; `targetYawDeg` is the plan's spawn-relative
 * offset because the crosshair always resets to yaw 0 at trial start.
 */
export interface StageTrialView {
  /** Absolute target yaw in the stage frame (+ right of the spawn view). */
  readonly targetYawDeg: number
  /** Absolute target pitch in the stage frame (+ up from the spawn view). */
  readonly targetPitchDeg: number
  /** The spawn orientation the crosshair resets to at trial start. */
  readonly spawnYawDeg: number
  readonly spawnPitchDeg: number
  /** Distance to the target (m). */
  readonly distanceM: number
  /** Stage target scale, multiplied by the global hitbox scale factor. */
  readonly targetScale: number
}

/**
 * Trial callbacks. The session controller owns all timing and statistics;
 * the viewport only feeds it the raw sample stream, the classified shot and
 * a per-frame clock tick.
 *
 * `onShot` receives the viewport's PREALLOCATED `ShotEvent` and `ShotResult`
 * (mutated in place): copy the fields you need (yawDeg/pitchDeg/tMs, hit
 * flags) inside the callback, never retain the objects.
 */
export interface StageTrialHooks {
  onSample(tMs: number, yawDeg: number, pitchDeg: number): void
  onShot(shot: ShotEvent, result: ShotResult): void
  /** Called every rendered frame with the frame timestamp (ms). */
  onFrame(nowMs: number): void
}

/** One Stage 3 fixed window: the bot's triangle strafe and its time bounds. */
export interface TrackingTrialView {
  readonly speedMps: number
  readonly distanceM: number
  readonly halfWidthM: number
  /** Stage 3 triangle or Stage 4 run/stop/hold/reverse (default linear). */
  readonly motion?: TrackingMotion
  readonly targetScale: number
  /** Head-centre pitch at this distance; the crosshair resets here. */
  readonly targetPitchDeg: number
  readonly startTMs: number
  readonly endTMs: number
}

export interface TrackingTrialHooks {
  onSample(tMs: number, yawDeg: number, pitchDeg: number): void
  /** Press/release transitions of the trigger, timestamped by the event. */
  onTrigger(tMs: number, held: boolean): void
  onFrame(nowMs: number): void
}

/** One visible bot in a Stage 5/6/7/8 engagement. */
export interface CombatTargetView {
  readonly id: number
  /** Yaw offset from the spawn view (+ right); player strafing shifts it. */
  readonly yawOffsetDeg: number
  readonly pitchOffsetDeg: number
  readonly distanceM: number
  readonly scale: number
  /** Stage 6/7: hidden until this much time has passed from the trial start. */
  readonly appearDelayMs?: number
}

export interface CombatTrialView {
  readonly targets: readonly CombatTargetView[]
  readonly spawnYawDeg: number
  readonly spawnPitchDeg: number
  readonly startTMs: number
  /** Stage 7: zoom applied while the right mouse button is held. */
  readonly scopedZoom?: number | null
  readonly scopeInMs?: number
  /** Stage 6: lateral speed already carried into the peek (m/s). */
  readonly initialStrafeMps?: number
}

/** Copied by the controller inside onShot; never retain the object. */
export interface CombatShotMeta {
  targetId: number | null
  activeTarget: number | null
  scoped: boolean
  scopeReady: boolean
  zoom: number | null
  /** Time since the current scope-in began; 0 when not scoped. */
  scopeHeldMs: number
  stopped: boolean
  playerSpeedMps: number
}

export interface CombatTrialHooks {
  onSample(tMs: number, yawDeg: number, pitchDeg: number): void
  onShot(shot: ShotEvent, result: ShotResult, meta: CombatShotMeta): void
  onTrigger(tMs: number, held: boolean): void
  /** Called after a hit on a switching target; `activeTarget` has advanced. */
  onTargetHit(targetId: number, tMs: number): void
  onPlayerState(tMs: number, stopped: boolean, speedMps: number): void
  onFrame(nowMs: number): void
}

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
  /**
   * Place the stage target (Stage 1/2) and reset the crosshair to the spawn
   * view. Pass null to end the trial and HIDE the bot: between trials no
   * target may be on screen, so an inter-trial click cannot be aimed at one.
   */
  setStageTrial(trial: StageTrialView | null): void
  /** Attach/clear the session controller callbacks (null on unmount). */
  setStageTrialHooks(hooks: StageTrialHooks | null): void
  /**
   * Place the Stage 3 tracking bot for one fixed window and reset the
   * crosshair to its head pitch. Pass null to hide the bot between windows.
   */
  setTrackingTrial(trial: TrackingTrialView | null): void
  setTrackingTrialHooks(hooks: TrackingTrialHooks | null): void
  /** Stage 5–8 engagement: up to three bots, optional peek and scope. */
  setCombatTrial(trial: CombatTrialView | null): void
  setCombatTrialHooks(hooks: CombatTrialHooks | null): void
  /**
   * End the current trial's sensor (B5.4) window and return its verdict.
   * Call exactly once per concluded trial (click or timeout).
   */
  takeTrialSensor(): SensorTrialVerdict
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
  // The stage frame puts the eye at 1.65 m above the floor; free-play uses
  // the same eye height so the bot's feet are on the floor in both modes.
  camera.position.set(0, EYE_HEIGHT_M, 0)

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
  // Stage mode (M7): the target currently on screen, the session callbacks,
  // and the preallocated classifier target derived from the trial.
  let stageTrial: StageTrialView | null = null
  let stageHooks: StageTrialHooks | null = null
  // Stage 3 tracking mode: active window, callbacks and trigger state.
  let trackingTrial: TrackingTrialView | null = null
  let trackingHooks: TrackingTrialHooks | null = null
  let triggerHeld = false
  // Stage 5–8 engagement state: active trial, callbacks, which targets are
  // already hit, scope state and the player's lateral strafe (Stage 6).
  let combatTrial: CombatTrialView | null = null
  let combatHooks: CombatTrialHooks | null = null
  let combatActiveId: number | null = null
  const combatHitIds = new Set<number>()
  let scopedHeld = false
  let scopeStartMs = 0
  let playerX = 0
  let playerVx = 0
  let playerLastMs = 0
  const combatKeys = { left: false, right: false }
  const combatMeta: CombatShotMeta = {
    targetId: null,
    activeTarget: null,
    scoped: false,
    scopeReady: false,
    zoom: null,
    scopeHeldMs: 0,
    stopped: true,
    playerSpeedMps: 0
  }
  const combatShotTarget = {
    headCenterXM: 0,
    headCenterYM: 0,
    headCenterZM: -distanceM,
    scale: HITBOX_CONFIG.scaleFactor
  } satisfies ShotTarget
  let baseFovDeg = 70.53
  const stageShotTarget = {
    headCenterXM: 0,
    headCenterYM: 0,
    headCenterZM: -distanceM,
    scale: HITBOX_CONFIG.scaleFactor
  } satisfies ShotTarget
  const DEG = Math.PI / 180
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
  const headCfg = HITBOX_CONFIG.bot.head
  const ubCfg = HITBOX_CONFIG.bot.upperBody
  const legsCfg = HITBOX_CONFIG.bot.legs
  function makeBot(material: THREE.Material): THREE.Group {
    const group = new THREE.Group()
    const headMesh = new THREE.Mesh(new THREE.SphereGeometry(headCfg.radiusM, 24, 16), material)
    headMesh.position.y = headCfg.centerYM
    const ubMesh = new THREE.Mesh(
      new THREE.BoxGeometry(ubCfg.widthM, ubCfg.yMaxM - ubCfg.yMinM, ubCfg.depthM),
      material
    )
    ubMesh.position.y = (ubCfg.yMinM + ubCfg.yMaxM) / 2
    const legsMesh = new THREE.Mesh(
      new THREE.BoxGeometry(legsCfg.widthM, legsCfg.yMaxM - legsCfg.yMinM, legsCfg.depthM),
      material
    )
    legsMesh.position.y = (legsCfg.yMinM + legsCfg.yMaxM) / 2
    group.add(legsMesh, ubMesh, headMesh)
    group.scale.setScalar(HITBOX_CONFIG.scaleFactor)
    group.visible = false
    scene.add(group)
    return group
  }
  const botBodyMat = new THREE.MeshBasicMaterial({ color: 0xd64545 }) // approximate enemy red (B10.3 replaces it)
  const combatBotMaterials = [
    botBodyMat,
    new THREE.MeshBasicMaterial({ color: 0xd64545 }),
    new THREE.MeshBasicMaterial({ color: 0xd64545 })
  ]
  // Stage 5–8 engagements show up to three bots. Each owns its material so
  // only the active target can be highlighted.
  const combatBots = combatBotMaterials.map((material) => makeBot(material))
  const bot = combatBots[0] as THREE.Group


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
    if (combatTrial !== null) {
      if (ev.button === 2) {
        scopedHeld = true
        scopeStartMs = ev.timeStamp
        return
      }
      if (ev.button !== 0) return
      if (!triggerHeld) {
        triggerHeld = true
        combatHooks?.onTrigger(ev.timeStamp, true)
      }
      fireCombat(ev)
      return
    }
    if (trackingTrial !== null) {
      // Stage 3: the mouse is the trigger. Only the transition is recorded;
      // the session computes the held-fire fraction from these intervals.
      if (!triggerHeld) {
        triggerHeld = true
        trackingHooks?.onTrigger(ev.timeStamp, true)
      }
      return
    }
    if (stageTrial !== null) {
      // Stage mode: classify against the exact target the plan placed, then
      // hand the trial to the session controller.
      classifyShotAt(shot, stageShotTarget, shotResult)
      shotFlashUntil = performance.now() + 120
      botBodyMat.color.setHex(0xffcc33)
      stageHooks?.onShot(shot, shotResult)
      return
    }
    classifyShot(shot, motion.xM, distanceM, shotResult)
    lastShotSummary = shotResult.hit
      ? `${shotResult.part} hit  errX ${shotResult.errorDegX.toFixed(3)}° (${shotResult.errorHeadRadiiX.toFixed(2)} r)  errY ${shotResult.errorDegY.toFixed(3)}° (${shotResult.errorHeadRadiiY.toFixed(2)} r)`
      : `miss  errX ${shotResult.errorDegX.toFixed(3)}° (${shotResult.errorHeadRadiiX.toFixed(2)} r)  errY ${shotResult.errorDegY.toFixed(3)}° (${shotResult.errorHeadRadiiY.toFixed(2)} r)`
    shotFlashUntil = performance.now() + 120
    botBodyMat.color.setHex(0xffcc33)
  }

  // Every applied sample goes to the session only while a stage trial is on
  // screen; free-play movement still updates the orientation and ring buffer.
  loop.setSampleListener((tMs, yawDeg, pitchDeg) => {
    if (stageTrial !== null) stageHooks?.onSample(tMs, yawDeg, pitchDeg)
    if (trackingTrial !== null) trackingHooks?.onSample(tMs, yawDeg, pitchDeg)
    if (combatTrial !== null) combatHooks?.onSample(tMs, yawDeg, pitchDeg)
  })

  function onUp(e: Event): void {
    const ev = e as MouseEvent
    if (combatTrial !== null) {
      if (ev.button === 2) {
        scopedHeld = false
        return
      }
      if (ev.button === 0 && triggerHeld) {
        triggerHeld = false
        combatHooks?.onTrigger(ev.timeStamp, false)
      }
      return
    }
    if (!triggerHeld) return
    triggerHeld = false
    if (trackingTrial !== null) trackingHooks?.onTrigger(ev.timeStamp, false)
  }

  function onKey(e: Event): void {
    const ev = e as KeyboardEvent
    if (combatTrial !== null) {
      if (ev.code === 'KeyA') combatKeys.left = true
      else if (ev.code === 'KeyD') combatKeys.right = true
    }
    if (ev.code === 'Escape' && document.pointerLockElement === canvas) document.exitPointerLock()
  }

  function onKeyUp(e: Event): void {
    const ev = e as KeyboardEvent
    if (ev.code === 'KeyA') combatKeys.left = false
    else if (ev.code === 'KeyD') combatKeys.right = false
  }

  function onContextMenu(e: Event): void {
    if (combatTrial !== null && document.pointerLockElement === canvas) e.preventDefault()
  }

  function onPointerlockChange(): void {
    locked = document.pointerLockElement === canvas
  }

  document.addEventListener('pointerrawupdate', onRaw)
  document.addEventListener('mousedown', onDown)
  document.addEventListener('mouseup', onUp)
  document.addEventListener('keydown', onKey)
  document.addEventListener('keyup', onKeyUp)
  document.addEventListener('contextmenu', onContextMenu)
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
    // Session clock: the controller ticks the session and sweeps the trial
    // timeout here, so all time comes from one rAF source.
    stageHooks?.onFrame(now)
    trackingHooks?.onFrame(now)
    combatHooks?.onFrame(now)
    eventToFrame.noteFrameRead(now)
    camera.rotation.y = -(state.yawDeg * Math.PI) / 180 // +yaw = right
    camera.rotation.x = (state.pitchDeg * Math.PI) / 180 // +pitch = up
    if (combatTrial !== null) {
      advancePlayer(now)
      updateCombatTarget(now)
      combatHooks?.onPlayerState(now, Math.abs(playerVx) < 0.05, Math.abs(playerVx))
      const zoom = combatTrial.scopedZoom ?? null
      const fov = scopedHeld && zoom !== null ? vFovFromHFov(H_FOV_DEG / zoom, camera.aspect) : baseFovDeg
      if (camera.fov !== fov) {
        camera.fov = fov
        camera.updateProjectionMatrix()
      }
      for (let i = 0; i < combatBots.length; i++) {
        const combatBot = combatBots[i] as THREE.Group
        const target = combatTrial.targets[i]
        if (target === undefined || !combatTargetVisible(target, now)) {
          combatBot.visible = false
          continue
        }
        const coords = combatCoords(target)
        const s = HITBOX_CONFIG.scaleFactor * target.scale
        combatBot.scale.setScalar(s)
        combatBot.position.set(
          coords.x,
          EYE_HEIGHT_M + coords.headRelY - headCfg.centerYM * s,
          coords.z
        )
        combatBot.visible = true
        combatBotMaterials[i]?.color.setHex(target.id === combatActiveId ? 0xffcc33 : 0xd64545)
      }
    } else {
      if (camera.fov !== baseFovDeg) {
        camera.fov = baseFovDeg
        camera.updateProjectionMatrix()
      }
    }
    if (trackingTrial !== null) {
      // Stage 3: the bot follows the same pure triangle wave the metrics use,
      // evaluated at the frame's timestamp (late latch).
      const elapsed = Math.max(0, now - trackingTrial.startTMs)
      const x = trackingPositionM(
        elapsed,
        trackingTrial.speedMps,
        trackingTrial.halfWidthM,
        trackingTrial.motion
      )
      bot.position.set(x, 0, -trackingTrial.distanceM)
      bot.scale.setScalar(HITBOX_CONFIG.scaleFactor * trackingTrial.targetScale)
      bot.visible = true
    } else if (stageTrial === null) {
      // Free-play bot motion is deterministic and allocation-free; advance
      // then place. In stage mode the target is static and already placed.
      motion.advanceTo(now)
      bot.position.set(motion.xM, 0, -distanceM)
    }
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
    baseFovDeg = vFovFromHFov(H_FOV_DEG, w / h)
    camera.fov = baseFovDeg
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    aspectIsVerified169 = Math.abs(w / h - 16 / 9) < 0.01
  }
  resize()
  const resizeObserver = new ResizeObserver(resize)
  resizeObserver.observe(container)

  /**
   * Place the bot at the plan's target angles. The head centre is
   * `distanceM * tan(pitch)` above the eye line and `distanceM` away on the
   * yaw heading; the bot group's origin is its feet, so it is shifted down
   * by the scaled head height. With the spawn pitch this puts the feet
   * exactly on the floor; the plan's small pitch jitter lifts the target by
   * at most a few centimetres at stage distances (the literal "small random
   * pitch offset" the spec asks for).
   */
  function combatCoords(target: CombatTargetView): { x: number; z: number; headRelY: number } {
    const yaw = target.yawOffsetDeg * DEG
    const pitch = target.pitchOffsetDeg * DEG
    return {
      x: target.distanceM * Math.sin(yaw) - playerX,
      z: -target.distanceM * Math.cos(yaw),
      headRelY: target.distanceM * Math.tan(pitch)
    }
  }

  function combatTargetVisible(target: CombatTargetView, now: number): boolean {
    if (combatTrial === null || combatHitIds.has(target.id)) return false
    return now >= combatTrial.startTMs + (target.appearDelayMs ?? 0)
  }

  /** Advance the simplified lateral strafe to `now` (Stage 6 stop timing). */
  function advancePlayer(now: number): void {
    if (playerLastMs !== 0) {
      const dt = Math.min(Math.max(0, now - playerLastMs), 50)
      const speed = MOVEMENT_CONFIG.speeds.runWithRifleMs
      const stopSeconds = MOVEMENT_CONFIG.profiles.strafeStop.stopMs / 1000
      const desiredV = ((combatKeys.right ? 1 : 0) - (combatKeys.left ? 1 : 0)) * speed
      const rate = speed / stopSeconds
      if (playerVx < desiredV) playerVx = Math.min(desiredV, playerVx + (rate * dt) / 1000)
      else if (playerVx > desiredV) playerVx = Math.max(desiredV, playerVx - (rate * dt) / 1000)
      playerX += (playerVx * dt) / 1000
      if (playerX < -20) playerX = -20
      else if (playerX > 20) playerX = 20
    }
    playerLastMs = now
  }

  function updateCombatTarget(now: number): void {
    if (combatTrial === null) return
    const target = combatTrial.targets.find((candidate) => candidate.id === combatActiveId) ?? null
    combatMeta.activeTarget = combatActiveId
    combatMeta.targetId = target === null ? null : target.id
    combatMeta.stopped = Math.abs(playerVx) < 0.05
    combatMeta.playerSpeedMps = Math.abs(playerVx)
    const zoom = combatTrial.scopedZoom ?? null
    combatMeta.scoped = scopedHeld && zoom !== null
    combatMeta.scopeReady =
      combatMeta.scoped && now - scopeStartMs >= (combatTrial.scopeInMs ?? 0)
    combatMeta.zoom = combatMeta.scoped ? zoom : null
    combatMeta.scopeHeldMs = combatMeta.scoped ? Math.max(0, now - scopeStartMs) : 0
    if (target === null) return
    const coords = combatCoords(target)
    const s = HITBOX_CONFIG.scaleFactor * target.scale
    combatShotTarget.headCenterXM = coords.x
    combatShotTarget.headCenterYM = coords.headRelY
    combatShotTarget.headCenterZM = coords.z
    combatShotTarget.scale = s
  }

  function fireCombat(ev: MouseEvent): void {
    const trial = combatTrial
    if (trial === null) return
    advancePlayer(ev.timeStamp)
    updateCombatTarget(ev.timeStamp)
    const activeTarget = trial.targets.find((target) => target.id === combatActiveId) ?? null
    if (activeTarget === null || !combatTargetVisible(activeTarget, ev.timeStamp)) {
      shotResult.hit = false
      shotResult.part = null
      shotResult.headshot = false
      shotResult.bodyshot = false
      shotResult.errorDegX = 0
      shotResult.errorDegY = 0
      shotResult.errorHeadRadiiX = 0
      shotResult.errorHeadRadiiY = 0
    } else {
      classifyShotAt(shot, combatShotTarget, shotResult)
    }
    shotFlashUntil = performance.now() + 120
    const activeIndex = Math.max(0, trial.targets.findIndex((target) => target.id === combatActiveId))
    combatBotMaterials[activeIndex]?.color.setHex(0xffcc33)
    combatHooks?.onShot(shot, shotResult, combatMeta)
    if (shotResult.hit && activeTarget !== null) {
      combatHitIds.add(activeTarget.id)
      const next = trial.targets.find((target) => !combatHitIds.has(target.id)) ?? null
      combatActiveId = next === null ? null : next.id
      combatHooks?.onTargetHit(activeTarget.id, ev.timeStamp)
    }
  }

  function placeStageTarget(trial: StageTrialView): void {
    if (!Number.isFinite(trial.targetYawDeg) || !Number.isFinite(trial.targetPitchDeg)) {
      throw new RangeError('stage trial angles must be finite numbers')
    }
    if (!Number.isFinite(trial.spawnYawDeg) || !Number.isFinite(trial.spawnPitchDeg)) {
      throw new RangeError('stage spawn angles must be finite numbers')
    }
    if (!Number.isFinite(trial.distanceM) || trial.distanceM <= 0) {
      throw new RangeError('stage trial distance must be a positive finite number')
    }
    if (!Number.isFinite(trial.targetScale) || trial.targetScale <= 0) {
      throw new RangeError('stage target scale must be a positive finite number')
    }
    const s = HITBOX_CONFIG.scaleFactor * trial.targetScale
    const yaw = trial.targetYawDeg * DEG
    const pitch = trial.targetPitchDeg * DEG
    const x = trial.distanceM * Math.sin(yaw)
    const z = -trial.distanceM * Math.cos(yaw)
    const headRelY = trial.distanceM * Math.tan(pitch)
    stageShotTarget.headCenterXM = x
    stageShotTarget.headCenterYM = headRelY
    stageShotTarget.headCenterZM = z
    stageShotTarget.scale = s
    bot.scale.setScalar(s)
    bot.position.set(x, EYE_HEIGHT_M + headRelY - headCfg.centerYM * s, z)
    // Crosshair reset: the target is defined relative to the spawn view.
    state.yawDeg = trial.spawnYawDeg
    state.pitchDeg = trial.spawnPitchDeg
  }

  return {
    dispose(): void {
      running = false
      cancelAnimationFrame(rafId)
      resizeObserver.disconnect()
      document.removeEventListener('pointerrawupdate', onRaw)
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('mouseup', onUp)
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('keyup', onKeyUp)
      document.removeEventListener('contextmenu', onContextMenu)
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
    },
    setStageTrial(trial: StageTrialView | null): void {
      if (trial === null) {
        stageTrial = null
        // Between stage trials nothing may be shootable: the target is gone
        // until the controller spawns the next one.
        if (trackingTrial === null) bot.visible = false
        bot.scale.setScalar(HITBOX_CONFIG.scaleFactor)
        return
      }
      placeStageTarget(trial)
      bot.visible = true
      stageTrial = trial
      guard.beginTrial()
    },
    setStageTrialHooks(hooks: StageTrialHooks | null): void {
      stageHooks = hooks
    },
    setTrackingTrial(trial: TrackingTrialView | null): void {
      if (trial === null) {
        trackingTrial = null
        triggerHeld = false
        bot.visible = false
        return
      }
      for (const [value, name] of [
        [trial.speedMps, 'speedMps'],
        [trial.distanceM, 'distanceM'],
        [trial.halfWidthM, 'halfWidthM'],
        [trial.targetScale, 'targetScale'],
        [trial.targetPitchDeg, 'targetPitchDeg'],
        [trial.startTMs, 'startTMs'],
        [trial.endTMs, 'endTMs']
      ] as const) {
        if (!Number.isFinite(value)) throw new RangeError(`tracking ${name} must be finite`)
      }
      if (trial.speedMps <= 0 || trial.distanceM <= 0 || trial.halfWidthM <= 0 || trial.targetScale <= 0) {
        throw new RangeError('tracking speed, distance, half-width and scale must be positive')
      }
      if (trial.endTMs <= trial.startTMs) throw new RangeError('tracking endTMs must be after startTMs')
      trackingTrial = trial
      triggerHeld = false
      bot.scale.setScalar(HITBOX_CONFIG.scaleFactor * trial.targetScale)
      bot.position.set(
        trackingPositionM(0, trial.speedMps, trial.halfWidthM, trial.motion),
        0,
        -trial.distanceM
      )
      bot.visible = true
      state.yawDeg = 0
      state.pitchDeg = trial.targetPitchDeg
      guard.beginTrial()
    },
    setTrackingTrialHooks(hooks: TrackingTrialHooks | null): void {
      trackingHooks = hooks
    },
    setCombatTrial(trial: CombatTrialView | null): void {
      if (trial === null) {
        combatTrial = null
        combatActiveId = null
        combatHitIds.clear()
        scopedHeld = false
        triggerHeld = false
        combatKeys.left = false
        combatKeys.right = false
        playerX = 0
        playerVx = 0
        playerLastMs = 0
        for (const combatBot of combatBots) combatBot.visible = false
        return
      }
      if (!Number.isFinite(trial.startTMs)) throw new RangeError('combat startTMs must be finite')
      if (!Number.isFinite(trial.spawnYawDeg) || !Number.isFinite(trial.spawnPitchDeg)) {
        throw new RangeError('combat spawn angles must be finite numbers')
      }
      if (trial.targets.length === 0 || trial.targets.length > 3) {
        throw new RangeError('combat needs one to three targets')
      }
      const ids = new Set<number>()
      for (const target of trial.targets) {
        for (const [value, name] of [
          [target.id, 'id'],
          [target.yawOffsetDeg, 'yawOffsetDeg'],
          [target.pitchOffsetDeg, 'pitchOffsetDeg'],
          [target.distanceM, 'distanceM'],
          [target.scale, 'scale'],
          [target.appearDelayMs ?? 0, 'appearDelayMs']
        ] as const) {
          if (!Number.isFinite(value)) throw new RangeError(`combat target ${name} must be finite`)
        }
        if (ids.has(target.id)) throw new RangeError('combat target ids must be unique')
        ids.add(target.id)
        if (target.distanceM <= 0 || target.scale <= 0) {
          throw new RangeError('combat target distance and scale must be positive')
        }
        if ((target.appearDelayMs ?? 0) < 0) throw new RangeError('combat appearDelayMs must be non-negative')
      }
      if (trial.scopedZoom !== undefined && trial.scopedZoom !== null) {
        if (!Number.isFinite(trial.scopedZoom) || trial.scopedZoom <= 1) {
          throw new RangeError('combat scopedZoom must be a finite number above 1')
        }
      }
      if (trial.initialStrafeMps !== undefined && !Number.isFinite(trial.initialStrafeMps)) {
        throw new RangeError('combat initialStrafeMps must be finite')
      }
      combatTrial = trial
      combatHitIds.clear()
      combatActiveId = trial.targets[0]?.id ?? null
      triggerHeld = false
      scopedHeld = false
      scopeStartMs = 0
      combatKeys.left = false
      combatKeys.right = false
      playerX = 0
      playerVx = trial.initialStrafeMps ?? 0
      playerLastMs = 0
      state.yawDeg = trial.spawnYawDeg
      state.pitchDeg = trial.spawnPitchDeg
      for (const combatBot of combatBots) combatBot.visible = false
      guard.beginTrial()
    },
    setCombatTrialHooks(hooks: CombatTrialHooks | null): void {
      combatHooks = hooks
    },
    takeTrialSensor(): SensorTrialVerdict {
      return guard.endTrial()
    }
  }
}

export type { OrientationBatch }
