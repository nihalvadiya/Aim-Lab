/**
 * Rotation viewer for the Weapons screen (section 11): free orbit with
 * pointer drag and wheel zoom, three lighting presets, and an "in-scene"
 * preview that puts the weapon where the training viewport's viewmodel sits,
 * under the same camera FOV and backdrop colour. Owns its own WebGL context;
 * never shares a frame or a canvas with the training viewport.
 *
 * Animated skins are driven here (and only here — no animation runs in the
 * training viewport, section 10.4 #3).
 */
import * as THREE from 'three'
import { animatedMaterial, MATERIAL_SLOTS, type Skin, type SkinnedWeapon } from '../../../core/skins'
import { framingDistance, modelBounds, orbitPosition, VIEWMODEL_POSITION, VIEWMODEL_SCALE, WEAPON_MODELS } from '../../../core/weaponModels'
import { H_FOV_DEG, vFovFromHFov } from '../../../core/sensitivity'
import { buildWeaponView, type WeaponView } from './weaponView'
import { createSkinEnvironment } from './skinEnvironment'

export type LightingPreset = 'studio' | 'flat' | 'rim'
export const LIGHTING_PRESETS: readonly LightingPreset[] = ['studio', 'flat', 'rim']
export type PreviewMode = 'turntable' | 'in-scene'

export interface ViewerContent {
  readonly weapon: SkinnedWeapon
  readonly skin: Skin
  readonly lighting: LightingPreset
  readonly preview: PreviewMode
}

export interface WeaponViewer {
  setContent(content: ViewerContent): void
  dispose(): void
}

/** How strongly the studio environment reflects, per lighting preset (metallic skins need it to read at all). */
const ENV_INTENSITY: Readonly<Record<LightingPreset, number>> = { studio: 0.55, flat: 0.9, rim: 0.3 }
const TURNTABLE_VFOV_DEG = 35
const IN_SCENE_ASPECT = 16 / 9

function lightsFor(preset: LightingPreset): THREE.Light[] {
  if (preset === 'flat') return [new THREE.AmbientLight(0xffffff, 1.1), new THREE.HemisphereLight(0xffffff, 0x666666, 0.6)]
  if (preset === 'rim') {
    const back = new THREE.DirectionalLight(0xf0e2c8, 2.2)
    back.position.set(-1.5, 1.2, -2)
    const low = new THREE.DirectionalLight(0xffffff, 0.35)
    low.position.set(1, 0.5, 2)
    return [new THREE.AmbientLight(0xffffff, 0.12), back, low]
  }
  const key = new THREE.DirectionalLight(0xffffff, 1.7)
  key.position.set(2, 3, 2.5)
  const fill = new THREE.DirectionalLight(0xe8ddc9, 0.55)
  fill.position.set(-2, 1, 1.5)
  return [new THREE.AmbientLight(0xffffff, 0.35), key, fill]
}

export function mountWeaponViewer(host: HTMLElement): WeaponViewer {
  const canvas = document.createElement('canvas')
  canvas.style.width = '100%'
  canvas.style.height = '100%'
  canvas.style.display = 'block'
  canvas.style.touchAction = 'none'
  canvas.style.cursor = 'grab'
  host.appendChild(canvas)

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(TURNTABLE_VFOV_DEG, 1, 0.05, 50)
  scene.add(camera)
  const environment = createSkinEnvironment(renderer)

  let content: ViewerContent | null = null
  let view: WeaponView | null = null
  let lights: THREE.Light[] = []
  let floor: THREE.Mesh | null = null
  let yawDeg = 35
  let pitchDeg = 12
  let zoom = 1
  let target: [number, number, number] = [0, 0, 0]
  let baseDistance = 1
  let dragging: { x: number; y: number } | null = null
  let raf = 0
  const started = performance.now()

  function clearContent(): void {
    // Detach before disposing: a disposed-but-attached group still renders, which left the
    // previous weapon sitting in the scene (a giant block at the camera in the in-scene view).
    view?.group.removeFromParent()
    view?.dispose()
    view = null
    for (const l of lights) scene.remove(l)
    lights = []
    if (floor !== null) {
      scene.remove(floor)
      floor.geometry.dispose()
      ;(floor.material as THREE.Material).dispose()
      floor = null
    }
    camera.clear()
  }

  function applyContent(next: ViewerContent): void {
    clearContent()
    content = next
    view = buildWeaponView(next.weapon, next.skin)
    lights = lightsFor(next.lighting)
    for (const l of lights) scene.add(l)
    environment.apply(scene, ENV_INTENSITY[next.lighting])

    if (next.preview === 'in-scene') {
      // Same backdrop colour, camera FOV and camera-space placement as the viewport's viewmodel.
      scene.background = new THREE.Color(0x0e0f11)
      camera.fov = vFovFromHFov(H_FOV_DEG, IN_SCENE_ASPECT)
      camera.position.set(0, 0, 0)
      camera.rotation.set(0, 0, 0)
      view.group.position.set(VIEWMODEL_POSITION[0], VIEWMODEL_POSITION[1], VIEWMODEL_POSITION[2])
      view.group.scale.setScalar(VIEWMODEL_SCALE)
      camera.add(view.group)
      floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshBasicMaterial({ color: 0x272019 }))
      floor.rotation.x = -Math.PI / 2
      floor.position.y = -1.65
      scene.add(floor)
    } else {
      scene.background = new THREE.Color(0x121316)
      camera.fov = TURNTABLE_VFOV_DEG
      const bounds = modelBounds(WEAPON_MODELS[next.weapon])
      target = [bounds.center[0], bounds.center[1], bounds.center[2]]
      // The bounding sphere is deliberately generous and the weapon is a long, flat shape in a wide
      // frame, so frame tighter than "sphere just fits" (margin 1.15) or it reads as a speck.
      baseDistance = framingDistance(bounds.radius, TURNTABLE_VFOV_DEG, 0.7)
      scene.add(view.group)
    }
    camera.updateProjectionMatrix()
    resize()
  }

  function resize(): void {
    const w = Math.max(host.clientWidth, 1)
    const h = Math.max(host.clientHeight, 1)
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
  }

  function frame(now: number): void {
    raf = requestAnimationFrame(frame)
    if (content === null || view === null) return
    if (content.skin.animations !== undefined && content.skin.animations.length > 0) {
      const t = (now - started) / 1000
      for (const slot of MATERIAL_SLOTS) view.setMaterial(slot, animatedMaterial(content.skin.materials[slot], content.skin.animations, slot, t))
    }
    if (content.preview === 'turntable') {
      const p = orbitPosition(target, baseDistance * zoom, yawDeg, pitchDeg)
      camera.position.set(p[0], p[1], p[2])
      camera.lookAt(target[0], target[1], target[2])
    }
    renderer.render(scene, camera)
  }

  const onDown = (e: PointerEvent): void => {
    dragging = { x: e.clientX, y: e.clientY }
    canvas.setPointerCapture(e.pointerId)
    canvas.style.cursor = 'grabbing'
  }
  const onMove = (e: PointerEvent): void => {
    if (dragging === null || content?.preview !== 'turntable') return
    yawDeg -= (e.clientX - dragging.x) * 0.5
    pitchDeg += (e.clientY - dragging.y) * 0.5
    dragging = { x: e.clientX, y: e.clientY }
  }
  const onUp = (e: PointerEvent): void => {
    dragging = null
    canvas.style.cursor = 'grab'
    if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId)
  }
  const onWheel = (e: WheelEvent): void => {
    if (content?.preview !== 'turntable') return
    e.preventDefault()
    zoom = Math.max(0.5, Math.min(2, zoom * (e.deltaY > 0 ? 1.08 : 0.92)))
  }
  canvas.addEventListener('pointerdown', onDown)
  canvas.addEventListener('pointermove', onMove)
  canvas.addEventListener('pointerup', onUp)
  canvas.addEventListener('wheel', onWheel, { passive: false })
  const observer = new ResizeObserver(resize)
  observer.observe(host)
  raf = requestAnimationFrame(frame)

  return {
    setContent: applyContent,
    dispose() {
      cancelAnimationFrame(raf)
      observer.disconnect()
      canvas.removeEventListener('pointerdown', onDown)
      canvas.removeEventListener('pointermove', onMove)
      canvas.removeEventListener('pointerup', onUp)
      canvas.removeEventListener('wheel', onWheel)
      clearContent()
      environment.dispose()
      renderer.dispose()
      host.removeChild(canvas)
    }
  }
}
