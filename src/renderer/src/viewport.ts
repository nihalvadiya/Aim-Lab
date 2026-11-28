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
  distancePresetM,
  type DistancePreset
} from '../../../core/hitboxes'
import { DEFAULT_CROSSHAIR, type CrosshairConfig } from '../../../core/crosshair'
import { placeMountedTarget, targetCenterHeightM } from '../../../core/placement'
import {
  targetAngularDiameterDeg,
  targetHalfExtentM,
  type TargetShape
} from '../../../core/targets'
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
import { colorToInt, parseHexColor } from '../../../core/color'
import { loadEnemyHex } from './enemyColor'
import { loadRenderPrefs } from './renderPrefs'
import { buildWeaponView, type WeaponView } from './weaponView'
import { buildRangeEnvironment } from './rangeEnvironment'
import { fitTargetXM, fitTargetYM, type FitPath } from '../../../core/trackingFit'
import { createHitBurst } from './hitBurst'
import { createSkinEnvironment, type SkinEnvironment } from './skinEnvironment'
import { defaultSkin, findSkin } from './skinRegistry'
import { loadSelectedSkinId, loadViewmodelPrefs } from './skinPrefs'
import {
  VIEWMODEL_POSITION,
  VIEWMODEL_ROLL_DEG,
  VIEWMODEL_SCALE,
  VIEWMODEL_YAW_DEG,
  viewmodelPlacement
} from '../../../core/weaponModels'

const HUD_UPDATE_MS = 250
const POLLING_WARN_HZ = 800
/**
 * Sensitivity used before Stage 0 has been read. 1.0 is the raw "degrees per
 * 0.07°" unit and feels wildly faster than any normal Valorant sensitivity;
 * 0.35 is the app's documented Valorant-like fallback (same as the Range).
 */
const DEFAULT_SENS = 0.35

const HITMARKER_COLORS = {
  hit: '#5ad19a',
  head: '#eab055',
  miss: '#f06b6b'
} as const

/** Soft elliptical contact shadow that anchors a target to the floor. */
function makeContactShadowTexture(): THREE.CanvasTexture {
  const size = 128
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (ctx !== null) {
    const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
    gradient.addColorStop(0, 'rgba(0,0,0,0.62)')
    gradient.addColorStop(0.55, 'rgba(0,0,0,0.26)')
    gradient.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, size, size)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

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
  /** Stage target scale, multiplied by the global scale factor. */
  readonly targetScale: number
  /** Solid primitive to render (sphere or box). Defaults to a sphere. */
  readonly targetShape?: TargetShape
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
  /** Solid primitive to render (sphere or box). Defaults to a sphere. */
  readonly targetShape?: TargetShape
  readonly startTMs: number
  readonly endTMs: number
  /**
   * Track fit: a 2D Lissajous path (left/right AND up/down). When present the
   * target is positioned by core/trackingFit's fitTargetXM/fitTargetYM — the
   * exact functions the fit scores against — and `motion` is ignored.
   */
  readonly fitPath?: FitPath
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
  /** Solid primitive to render (sphere or box). Defaults to a sphere. */
  readonly targetShape?: TargetShape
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
  /** Show/hide the diagnostic stats overlay (dedicated flows draw their own HUD). */
  setHudVisible(visible: boolean): void
  /** Free-play hit burst on confirmed hits (cosmetic; default off). */
  setHitEffects(enabled: boolean): void
  /** Select a target distance preset (B5.2: close/mid/far). */
  setDistancePreset(preset: DistancePreset): void
  /** Select a movement profile (B5.2). */
  setMovementProfile(profile: MovementProfileId): void
  /** Apply the calibrated enemy colour (B10.3 tool), as 0xRRGGBB. */
  setEnemyColor(hex: number): void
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
  const context = canvas.getContext('webgl2', { desynchronized: true, antialias: loadRenderPrefs().msaa })
  const renderer = new THREE.WebGLRenderer({ canvas, context: context ?? undefined })
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0x0e0f11)
  const camera = new THREE.PerspectiveCamera(70.53, 1, 0.1, 1000)
  camera.rotation.order = 'YXZ'
  // The stage frame puts the eye at 1.65 m above the floor; free-play uses
  // the same eye height so the bot's feet are on the floor in both modes.
  camera.position.set(0, EYE_HEIGHT_M, 0)

  // Viewmodel (section 11). Render-only and static: built once at mount from the saved
  // preference, parented to the camera so it needs no per-frame work, never animated here
  // (10.4 #3: no animation during active trials). Hit detection is analytic (src/rt) and never
  // reads the scene, so this cannot affect it; a source-guard test pins that nothing on the
  // hit/sim path imports this code. Other scene materials are unlit, so the lights below
  // only ever shade the viewmodel.
  scene.add(camera)
  // The training hall (lights, PBR surfaces, fog, environment map) is one
  // shared module so the live viewport and the menu backdrop are the same
  // world. Render-only: the analytic hit path never reads the scene.
  const environment = buildRangeEnvironment(scene, renderer)
  // Free-play hit burst (opt-in via setHitEffects; measurement stages keep it off).
  const hitBurst = createHitBurst(scene, { hit: 0x5ad19a, precision: 0xeab055 })
  let hitEffects = false

  let viewmodel: WeaponView | null = null
  let viewmodelEnvironment: SkinEnvironment | null = null
  const viewmodelPrefs = loadViewmodelPrefs()
  const viewmodelSpot = viewmodelPlacement(viewmodelPrefs.mode)
  if (viewmodelSpot.visible) {
    // Built once here, never touched per frame; lets metallic skins reflect something.
    viewmodelEnvironment = createSkinEnvironment(renderer)
    viewmodelEnvironment.apply(scene, 0.45)
    const skin = findSkin(viewmodelPrefs.weapon, loadSelectedSkinId(viewmodelPrefs.weapon) ?? '') ?? defaultSkin(viewmodelPrefs.weapon)
    viewmodel = buildWeaponView(viewmodelPrefs.weapon, skin)
    viewmodel.group.position.set(VIEWMODEL_POSITION[0], VIEWMODEL_POSITION[1], VIEWMODEL_POSITION[2])
    viewmodel.group.scale.setScalar(VIEWMODEL_SCALE * viewmodelSpot.scale)
    // A held rifle is never perfectly parallel to the view: a few degrees of
    // inward yaw and roll let the receiver and handguard read as separate
    // planes instead of one flat slab, without moving the muzzle across the
    // crosshair.
    viewmodel.group.rotation.set(
      (1 * Math.PI) / 180,
      (VIEWMODEL_YAW_DEG * Math.PI) / 180,
      (VIEWMODEL_ROLL_DEG * Math.PI) / 180
    )
    if (viewmodelSpot.opacity < 1) viewmodel.setOpacity(viewmodelSpot.opacity)
    camera.add(viewmodel.group)
  }

  // --- loop state ---
  const state = new OrientationState()
  const buffer = new OrientationRingBuffer(8192)
  const frames = new FrameStats()
  const eventToFrame = new EventToFrameStats()
  const loop = new InputLoop(state, buffer, DEFAULT_SENS)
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
  // Enemy base colour: the player's calibrated value (B10.3 tool), else the approximate red.
  let enemyHex = colorToInt(parseHexColor(loadEnemyHex()))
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
  const combatShotTarget: ShotTarget = {
    shape: 'sphere',
    centerXM: 0,
    centerYM: 0,
    centerZM: -distanceM,
    halfExtentM: targetHalfExtentM(1)
  }
  let baseFovDeg = 70.53
  const stageShotTarget: ShotTarget = {
    shape: 'sphere',
    centerXM: 0,
    centerYM: 0,
    centerZM: -distanceM,
    halfExtentM: targetHalfExtentM(1)
  }
  // B5.1 crosshair as a fixed screen-centre HUD element. Always start from
  // the editable default: without an initial update() every line keeps a
  // zero size and the crosshair is invisible (the measurement stages do not
  // pass a config of their own). App/Range override it with the user's
  // editor config where they own one.
  const crosshairView: CrosshairView = mountCrosshairView(container)
  crosshairView.update(DEFAULT_CROSSHAIR)

  // The same fallback-then-Stage-0 rule the free-play views use, applied here
  // so every stage screen (tracking, switching, peeking, A/B) aims at the
  // player's real sensitivity instead of the raw 1.0 default. A caller that
  // sets its own sensitivity (Stage 9 swaps baseline/candidate per block)
  // must win: the load resolves asynchronously and would otherwise overwrite
  // a blind A/B condition mid-run.
  let sensExplicitlySet = false
  void window.aimlab
    .loadStage0()
    .then((result) => {
      const payload = result.payload as { profile?: { currentValorantSens?: unknown } } | null
      const value = payload?.profile?.currentValorantSens
      if (!sensExplicitlySet && typeof value === 'number' && Number.isFinite(value) && value > 0) loop.sens = value
    })
    .catch(() => undefined)

  // --- hitmarker (DOM overlay) ---------------------------------------------
  // A hit flashes a bright X, a headshot a gold X, a miss a red centre dot.
  // It is timestamp/animation driven, never per-frame work.
  const hitmarker = document.createElement('div')
  hitmarker.style.position = 'absolute'
  hitmarker.style.left = '50%'
  hitmarker.style.top = '50%'
  hitmarker.style.width = '0'
  hitmarker.style.height = '0'
  hitmarker.style.pointerEvents = 'none'
  hitmarker.style.zIndex = '0'
  hitmarker.style.opacity = '0'
  hitmarker.style.transform = 'translate(-50%, -50%)'
  const hitmarkerLineA = document.createElement('div')
  const hitmarkerLineB = document.createElement('div')
  for (const line of [hitmarkerLineA, hitmarkerLineB]) {
    line.style.position = 'absolute'
    line.style.left = '-13px'
    line.style.top = '-1px'
    line.style.width = '26px'
    line.style.height = '2px'
    line.style.borderRadius = '1px'
    hitmarker.appendChild(line)
  }
  hitmarkerLineA.style.transform = 'rotate(45deg)'
  hitmarkerLineB.style.transform = 'rotate(-45deg)'
  const hitmarkerDot = document.createElement('div')
  hitmarkerDot.style.position = 'absolute'
  hitmarkerDot.style.left = '-3px'
  hitmarkerDot.style.top = '-3px'
  hitmarkerDot.style.width = '6px'
  hitmarkerDot.style.height = '6px'
  hitmarkerDot.style.borderRadius = '50%'
  hitmarker.appendChild(hitmarkerDot)
  let hitmarkerAnimation: Animation | null = null

  function flashHitmarker(kind: 'hit' | 'head' | 'miss'): void {
    const color = HITMARKER_COLORS[kind]
    const miss = kind === 'miss'
    hitmarkerLineA.style.display = miss ? 'none' : 'block'
    hitmarkerLineB.style.display = miss ? 'none' : 'block'
    hitmarkerDot.style.display = miss ? 'block' : 'none'
    hitmarkerLineA.style.background = color
    hitmarkerLineB.style.background = color
    hitmarkerDot.style.background = color
    hitmarkerAnimation?.cancel()
    hitmarkerAnimation = hitmarker.animate(
      [
        { opacity: 1, transform: 'translate(-50%, -50%) scale(1.25)' },
        { opacity: 0, transform: 'translate(-50%, -50%) scale(0.85)' }
      ],
      { duration: miss ? 130 : 190, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' }
    )
  }

  // Soft lens vignette: focuses the eye on the centre without touching input.
  const vignette = document.createElement('div')
  vignette.style.position = 'absolute'
  vignette.style.inset = '0'
  vignette.style.pointerEvents = 'none'
  vignette.style.zIndex = '0'
  vignette.style.background =
    'radial-gradient(ellipse at center, rgba(0,0,0,0) 42%, rgba(6,7,8,0.45) 100%)'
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

  // Target-owned GPU resources (geometry, shadow texture), freed on dispose.
  const rangeDisposables: Array<{ dispose(): void }> = []

  const contactShadowTexture = makeContactShadowTexture()
  rangeDisposables.push(contactShadowTexture)

  // --- targets (B5.2): one solid primitive per target, at head height ---
  // Unit geometry: sphere radius 1, box half-edge 1. The group's origin is the
  // stand's foot on the floor; layoutTarget() scales the body by the target's
  // half-extent R and lifts its centre to targetCenterHeightM() — the exact
  // height `placeMountedTarget` and the shot classifier use (B15 correctness).
  // A slim, non-scoring stand runs from the floor to the body so nothing floats.
  const targetSphereGeo = new THREE.SphereGeometry(1, 40, 26)
  const targetBoxGeo = new THREE.BoxGeometry(2, 2, 2)
  // One solid body per target: no secondary core marker. The precision core is
  // a scoring region, not a painted ring — drawing it read as a doughnut on a
  // sphere and a dot on a cube, which made both primitives look unfinished.
  const targetShadowMat = new THREE.MeshBasicMaterial({
    map: contactShadowTexture,
    transparent: true,
    opacity: 0.55,
    depthWrite: false
  })
  const targetShadowGeo = new THREE.PlaneGeometry(1, 1)
  // Stand: brushed graphite post + a low base plate. Cosmetic only.
  const standMat = new THREE.MeshStandardMaterial({ color: 0x2b2e34, roughness: 0.38, metalness: 0.65 })
  const standGeo = new THREE.CylinderGeometry(1, 1, 1, 12)
  const baseGeo = new THREE.CylinderGeometry(1, 1.15, 1, 24)
  rangeDisposables.push(targetSphereGeo, targetBoxGeo, targetShadowMat, targetShadowGeo, standMat, standGeo, baseGeo)
  const STAND_RADIUS_M = 0.011
  const BASE_RADIUS_M = 0.085
  const BASE_HEIGHT_M = 0.014

  interface TargetView {
    readonly group: THREE.Group
    readonly sphere: THREE.Mesh
    readonly box: THREE.Mesh
    readonly stand: THREE.Mesh
    readonly shadow: THREE.Mesh
  }

  function makeTarget(bodyMaterial: THREE.MeshStandardMaterial): TargetView {
    const sphere = new THREE.Mesh(targetSphereGeo, bodyMaterial)
    const box = new THREE.Mesh(targetBoxGeo, bodyMaterial)
    const stand = new THREE.Mesh(standGeo, standMat)
    const base = new THREE.Mesh(baseGeo, standMat)
    base.scale.set(BASE_RADIUS_M, BASE_HEIGHT_M, BASE_RADIUS_M)
    base.position.y = BASE_HEIGHT_M / 2
    // Contact shadow: a soft ellipse on the floor around the stand's foot.
    const shadow = new THREE.Mesh(targetShadowGeo, targetShadowMat)
    shadow.rotation.x = -Math.PI / 2
    shadow.position.y = 0.004
    shadow.scale.setScalar(0.42)
    const group = new THREE.Group()
    group.add(shadow, base, stand, sphere, box)
    group.visible = false
    scene.add(group)
    return { group, sphere, box, stand, shadow }
  }

  /**
   * Size the body and its stand for a half-extent R. The body centre goes to
   * targetCenterHeightM() — the same value placeMountedTarget() reports — so
   * the drawn target and the analytic hit volume coincide; the stand fills the
   * gap from the floor to the body's underside. Cold path (per spawn).
   */
  function layoutTarget(view: TargetView, halfExtentM: number, centerOffsetYM = 0): void {
    const centerY = targetCenterHeightM() + centerOffsetYM
    view.sphere.scale.setScalar(halfExtentM)
    view.sphere.position.y = centerY
    view.box.scale.setScalar(halfExtentM)
    view.box.position.y = centerY
    const standH = Math.max(0, centerY - halfExtentM)
    view.stand.scale.set(STAND_RADIUS_M, standH, STAND_RADIUS_M)
    view.stand.position.y = standH / 2
  }

  /** Show the single solid primitive selected for this trial. */
  function applyTargetShape(view: TargetView, shape: TargetShape): void {
    view.sphere.visible = shape === 'sphere'
    view.box.visible = shape === 'box'
  }

  // Targets are the only thing the eye must track. A solid, flat-shaded body
  // with no emissive lift: at these ranges (10–40 m) the fill stays legible
  // against the fog without turning into a glowing object that fights the
  // palette. The contact shadow anchors it to the floor.
  function makeBotMaterial(): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({
      color: enemyHex,
      roughness: 0.55,
      metalness: 0.02
    })
  }
  const botBodyMat = makeBotMaterial()
  const combatBotMaterials = [botBodyMat, makeBotMaterial(), makeBotMaterial()]
  // Stage 5–8 engagements show up to three targets. Each owns its material so
  // only the active target can be highlighted.
  const combatTargets = combatBotMaterials.map((material) => makeTarget(material))
  const combatBots = combatTargets.map((view) => view.group)
  const botView = combatTargets[0] as TargetView
  const bot = botView.group
  applyTargetShape(botView, 'sphere')

  function tintBot(material: THREE.MeshStandardMaterial, hex: number): void {
    material.color.setHex(hex)
  }


  // --- debug HUD (design tokens applied at the UI milestone) ---
  const hud = document.createElement('pre')
  hud.style.position = 'absolute'
  hud.style.top = '8px'
  hud.style.left = '8px'
  hud.style.margin = '0'
  hud.style.font = '11px "JetBrains Mono", monospace'
  hud.style.color = '#a4a7ae'
  hud.style.pointerEvents = 'none'
  hud.style.whiteSpace = 'pre'
  hud.style.zIndex = '2'

  // E9: the FOV model is only verified at 16:9, and the warning must stay
  // visible even when the diagnostic HUD is hidden in a played flow. A small
  // fixed badge carries it independently of the HUD.
  const aspectBadge = document.createElement('div')
  aspectBadge.textContent = 'FOV model unverified at this aspect ratio (E9)'
  aspectBadge.style.position = 'absolute'
  // Anchored clear of the played-mode HUD: the top-left corner belongs to the
  // Range brand pill, so the diagnostic sits above the bottom rail instead.
  aspectBadge.style.bottom = '132px'
  aspectBadge.style.left = '28px'
  aspectBadge.style.display = 'none'
  aspectBadge.style.padding = '3px 9px'
  aspectBadge.style.background = 'rgba(12, 13, 15, 0.8)'
  aspectBadge.style.border = '1px solid rgba(234, 176, 85, 0.5)'
  aspectBadge.style.borderRadius = '3px'
  aspectBadge.style.color = '#eab055'
  aspectBadge.style.font = '11px "IBM Plex Sans", system-ui, sans-serif'
  aspectBadge.style.pointerEvents = 'none'
  aspectBadge.style.zIndex = '3'
  container.appendChild(aspectBadge)

  // --- blocking panel holder (filled only on NotSupportedError, E8) ---
  const panel = document.createElement('div')
  panel.style.position = 'absolute'
  panel.style.inset = '0'
  panel.style.display = 'none'
  panel.style.alignItems = 'center'
  panel.style.justifyContent = 'center'
  panel.style.background = 'rgba(12, 13, 15, 0.95)'
  panel.style.zIndex = '3'

  let inputMode: InputMode = 'unknown'
  let running = false
  let lastFrameT = 0
  let lastHudT = 0
  let locked = false
  let hudVisible = true
  let rafId = 0
  // E9: FOV behaviour at non-16:9 aspects is unverified; the flag must be
  // visible while the viewport runs at such an aspect.
  let aspectIsVerified169 = true

  function showRawInputWarning(afterAck: () => void): void {
    panel.textContent = ''
    const box = document.createElement('div')
    box.style.font = '13px monospace'
    box.style.color = '#ececee'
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
      // Cosmetic, after scoring: the burst reads the classified result, never feeds it.
      if (hitEffects && shotResult.hit) {
        hitBurst.trigger(
          stageShotTarget.centerXM,
          stageShotTarget.centerYM + EYE_HEIGHT_M,
          stageShotTarget.centerZM,
          stageShotTarget.halfExtentM,
          shotResult.headshot,
          performance.now()
        )
      }
      shotFlashUntil = performance.now() + 60
      tintBot(botBodyMat, 0xd9a441)
      flashHitmarker(shotResult.headshot ? 'head' : shotResult.hit ? 'hit' : 'miss')
      stageHooks?.onShot(shot, shotResult)
      return
    }
    classifyShot(shot, motion.xM, distanceM, shotResult)
    flashHitmarker(shotResult.headshot ? 'head' : shotResult.hit ? 'hit' : 'miss')
    lastShotSummary = shotResult.hit
      ? `${shotResult.part} hit  errX ${shotResult.errorDegX.toFixed(3)}° (${shotResult.errorHeadRadiiX.toFixed(2)} r)  errY ${shotResult.errorDegY.toFixed(3)}° (${shotResult.errorHeadRadiiY.toFixed(2)} r)`
      : `miss  errX ${shotResult.errorDegX.toFixed(3)}° (${shotResult.errorHeadRadiiX.toFixed(2)} r)  errY ${shotResult.errorDegY.toFixed(3)}° (${shotResult.errorHeadRadiiY.toFixed(2)} r)`
    shotFlashUntil = performance.now() + 60
    tintBot(botBodyMat, 0xd9a441)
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
        applyTargetShape(combatTargets[i] as TargetView, target.targetShape ?? 'sphere')
        layoutTarget(combatTargets[i] as TargetView, coords.halfExtentM)
        // The group origin is the ground contact point: the lowest point stays
        // on y = 0 at every scale, so a peek/strafe target can never hover.
        combatBot.position.set(coords.x, 0, coords.z)
        combatBot.visible = true
        const material = combatBotMaterials[i]
        if (material !== undefined) tintBot(material, target.id === combatActiveId ? 0xd9a441 : enemyHex)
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
      const path = trackingTrial.fitPath
      const x =
        path !== undefined
          ? fitTargetXM(elapsed, path)
          : trackingPositionM(elapsed, trackingTrial.speedMps, trackingTrial.halfWidthM, trackingTrial.motion)
      bot.position.set(x, 0, -trackingTrial.distanceM)
      layoutTarget(
        botView,
        targetHalfExtentM(trackingTrial.targetScale),
        path !== undefined ? fitTargetYM(elapsed, path) : 0
      )
      bot.visible = true
    } else if (stageTrial === null) {
      // Free-play target motion is deterministic and allocation-free; advance
      // then place. In stage mode the target is static and already placed.
      motion.advanceTo(now)
      applyTargetShape(botView, 'sphere')
      layoutTarget(botView, targetHalfExtentM(1))
      bot.position.set(motion.xM, 0, -distanceM)
    }
    if (shotFlashUntil !== 0 && now >= shotFlashUntil) {
      shotFlashUntil = 0
      tintBot(botBodyMat, enemyHex)
    }
    environment.update(now)
    hitBurst.update(now, camera)
    renderer.render(scene, camera)
    if (lastFrameT !== 0) frames.recordFrame(now - lastFrameT)
    lastFrameT = now

    if (hudVisible && now - lastHudT >= HUD_UPDATE_MS) {
      lastHudT = now
      const refresh = frames.size > 0 ? frames.refreshHzEstimate() : 0
      const eps = loop.observedEventsPerSecond
      const lines = [
        `refresh ~${refresh.toFixed(0)} Hz   FPS ${frames.size > 0 ? frames.meanFps().toFixed(0) : '—'}`,
        `frame p50 ${frames.size > 0 ? frames.percentileMs(0.5).toFixed(2) : '—'} ms   p99 ${frames.size > 0 ? frames.percentileMs(0.99).toFixed(2) : '—'} ms`,
        `input ${eps.toFixed(0)} events/s${eps > 0 && eps < POLLING_WARN_HZ ? '  WARN < 800 Hz' : ''}`,
        `input→frame p50 ${eventToFrame.size > 0 ? eventToFrame.percentileMs(0.5).toFixed(2) : '—'} ms (software latency only)`,
        `inputMode ${inputMode}`,
        `distance ${distanceM.toFixed(1)} m   target ⌀ ${targetAngularDiameterDeg(targetHalfExtentM(1), distanceM).toFixed(3)}°`,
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
  // Only supply positioning when the host left it static. Writing
  // `position: relative` unconditionally used to override a host's
  // `position: absolute; inset: 0` — the Range canvas then kept its intrinsic
  // height (640 px in a 900 px window) and the scene was clipped instead of
  // filling the screen.
  if (window.getComputedStyle(container).position === 'static') container.style.position = 'relative'
  container.appendChild(canvas)
  container.appendChild(vignette)
  container.appendChild(hitmarker)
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
    aspectBadge.style.display = aspectIsVerified169 ? 'none' : 'block'
  }
  resize()
  const resizeObserver = new ResizeObserver(resize)
  resizeObserver.observe(container)

  /**
   * Place a combat target on the floor. The centre is derived from the
   * grounded geometry (`placeMountedTarget`) rather than from an
   * independently supplied pitch, so a scaled target can never float or sink.
   * `playerX` shifts the target laterally for the Stage 6 strafe.
   */
  function combatCoords(target: CombatTargetView): {
    x: number
    z: number
    centerRelY: number
    halfExtentM: number
  } {
    const placement = placeMountedTarget({
      yawDeg: target.yawOffsetDeg,
      distanceM: target.distanceM,
      targetScale: target.scale
    })
    return {
      x: placement.centerRelXM - playerX,
      z: placement.centerRelZM,
      centerRelY: placement.centerRelYM,
      halfExtentM: placement.halfExtentM
    }
  }

  function combatTargetVisible(target: CombatTargetView, now: number): boolean {
    if (combatTrial === null || combatHitIds.has(target.id)) return false
    return now >= combatTrial.startTMs + (target.appearDelayMs ?? 0)
  }

  /** Advance the simplified lateral strafe to `now` (Stage 6 stop timing). */
  function advancePlayer(now: number): void {
    // Called from both the rAF clock and mouse-event timestamps. An event can
    // be stamped before the frame that already integrated past it; rewinding
    // `playerLastMs` to it made the next frame integrate that interval twice
    // (the strafe drifted farther and stopped later than the stop model says).
    // The clock only moves forward; an older stamp reads the current state.
    if (playerLastMs !== 0 && now <= playerLastMs) return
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
    combatShotTarget.shape = target.targetShape ?? 'sphere'
    combatShotTarget.centerXM = coords.x
    combatShotTarget.centerYM = coords.centerRelY
    combatShotTarget.centerZM = coords.z
    combatShotTarget.halfExtentM = coords.halfExtentM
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
    shotFlashUntil = performance.now() + 60
    flashHitmarker(shotResult.headshot ? 'head' : shotResult.hit ? 'hit' : 'miss')
    const activeIndex = Math.max(0, trial.targets.findIndex((target) => target.id === combatActiveId))
    combatBotMaterials[activeIndex]?.color.setHex(0xd9a441)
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
    // NOTE: `targetPitchDeg` is validated but deliberately NOT used as an
    // independent placement input. A grounded target's centre height is fixed
    // by its half-extent, so feeding a free pitch through `distance * tan(pitch)`
    // either lifted it off the floor or pushed the whole volume below the
    // opaque floor plane (invisible and unshootable). The grounded geometry is
    // the single source of truth; the plan's pitch jitter lives in the spawn
    // angle instead (StageSession / RangeFlow), so the crosshair starts offset
    // while the target stays exactly on the floor.
    if (!Number.isFinite(trial.spawnYawDeg) || !Number.isFinite(trial.spawnPitchDeg)) {
      throw new RangeError('stage spawn angles must be finite numbers')
    }
    if (!Number.isFinite(trial.distanceM) || trial.distanceM <= 0) {
      throw new RangeError('stage trial distance must be a positive finite number')
    }
    if (!Number.isFinite(trial.targetScale) || trial.targetScale <= 0) {
      throw new RangeError('stage target scale must be a positive finite number')
    }
    const placement = placeMountedTarget({
      yawDeg: trial.targetYawDeg,
      distanceM: trial.distanceM,
      targetScale: trial.targetScale
    })
    stageShotTarget.shape = trial.targetShape ?? 'sphere'
    stageShotTarget.centerXM = placement.centerRelXM
    stageShotTarget.centerYM = placement.centerRelYM
    stageShotTarget.centerZM = placement.centerRelZM
    stageShotTarget.halfExtentM = placement.halfExtentM
    applyTargetShape(botView, stageShotTarget.shape)
    layoutTarget(botView, placement.halfExtentM)
    bot.position.set(placement.centerRelXM, 0, placement.centerRelZM)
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
      hitmarkerAnimation?.cancel()
      hitmarker.remove()
      vignette.remove()
      for (const disposable of rangeDisposables) disposable.dispose()
      viewmodel?.dispose()
      viewmodelEnvironment?.dispose()
      environment.dispose()
      hitBurst.dispose()
      renderer.dispose()
      canvas.remove()
      hud.remove()
      aspectBadge.remove()
      panel.remove()
    },
    getInputMode(): InputMode {
      return inputMode
    },
    setSens(sens: number): void {
      sensExplicitlySet = true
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
    setHitEffects(enabled: boolean): void {
      hitEffects = enabled
    },
    setHudVisible(visible: boolean): void {
      hudVisible = visible
      hud.style.display = visible ? 'block' : 'none'
    },
    setDistancePreset(preset: DistancePreset): void {
      distanceM = distancePresetM(preset)
    },
    setEnemyColor(hex: number): void {
      if (!Number.isInteger(hex) || hex < 0 || hex > 0xffffff) throw new RangeError('enemy colour must be 0xRRGGBB')
      enemyHex = hex
      for (const m of combatBotMaterials) tintBot(m, hex)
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
        layoutTarget(botView, targetHalfExtentM(1))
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
      applyTargetShape(botView, trial.targetShape ?? 'sphere')
      layoutTarget(botView, targetHalfExtentM(trial.targetScale))
      bot.position.set(
        trial.fitPath !== undefined
          ? fitTargetXM(0, trial.fitPath)
          : trackingPositionM(0, trial.speedMps, trial.halfWidthM, trial.motion),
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
