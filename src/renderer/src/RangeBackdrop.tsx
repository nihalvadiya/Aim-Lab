import React, { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { colorToInt, parseHexColor } from '../../../core/color'
import { EYE_HEIGHT_M } from '../../../core/hitboxes'
import { placeMountedTarget } from '../../../core/placement'
import { H_FOV_DEG, vFovFromHFov } from '../../../core/sensitivity'
import { loadEnemyHex } from './enemyColor'
import { buildRangeEnvironment } from './rangeEnvironment'

/** Head-sized targets at the real stage distances: the menu shows true scale. */
const SHOWCASE = [
  { yawDeg: -9, distanceM: 25 },
  { yawDeg: 6, distanceM: 15 },
  { yawDeg: 15, distanceM: 40 }
] as const

const FRAME_MS = 1000 / 30
const SWAY_PERIOD_MS = 42_000

function prefersReducedMotion(): boolean {
  return (
    document.documentElement.dataset.motion === 'reduced' ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

/**
 * Live 3D backdrop behind stage intros and session pages: the same training
 * hall the stages are played in, rendered by the engine rather than painted
 * with CSS. It renders only while an intro/page is on screen (a session's own
 * viewport takes over during play), only while the window is visible, at
 * 30 fps, and as a single still frame under reduced motion.
 */
export default function RangeBackdrop(): React.ReactElement {
  const hostRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const host = hostRef.current
    const root = host?.parentElement
    if (!host || !root) return

    const canvas = document.createElement('canvas')
    host.appendChild(canvas)
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5))
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 400)
    camera.rotation.order = 'YXZ'
    camera.position.set(0, EYE_HEIGHT_M, 0)
    const environment = buildRangeEnvironment(scene, renderer)

    const targetGeo = new THREE.SphereGeometry(1, 32, 20)
    const targetMat = new THREE.MeshStandardMaterial({
      color: colorToInt(parseHexColor(loadEnemyHex())),
      roughness: 0.55,
      metalness: 0.02
    })
    // Same mounting as the live viewport: body at head height on a slim stand.
    const standGeo = new THREE.CylinderGeometry(0.011, 0.011, 1, 12)
    const standMat = new THREE.MeshStandardMaterial({ color: 0x2b2e34, roughness: 0.38, metalness: 0.65 })
    for (const spot of SHOWCASE) {
      const p = placeMountedTarget({ yawDeg: spot.yawDeg, distanceM: spot.distanceM, targetScale: 1 })
      const mesh = new THREE.Mesh(targetGeo, targetMat)
      mesh.scale.setScalar(p.halfExtentM)
      mesh.position.set(p.centerRelXM, p.centerWorldYM, p.centerRelZM)
      const stand = new THREE.Mesh(standGeo, standMat)
      stand.scale.y = p.bottomWorldYM
      stand.position.set(p.centerRelXM, p.bottomWorldYM / 2, p.centerRelZM)
      scene.add(mesh, stand)
    }

    let raf = 0
    let last = 0
    let active = false
    const t0 = performance.now()

    function draw(now: number): void {
      // A slow, sub-perceptual survey of the hall: yaw sway and a gentle dolly.
      const phase = ((now - t0) / SWAY_PERIOD_MS) * Math.PI * 2
      camera.rotation.y = (Math.sin(phase) * 5 * Math.PI) / 180
      camera.rotation.x = ((-2.2 + Math.sin(phase * 0.5) * 0.6) * Math.PI) / 180
      camera.position.z = -1.2 + Math.cos(phase) * 1.2
      environment.update(now)
      renderer.render(scene, camera)
    }

    function loop(now: number): void {
      raf = requestAnimationFrame(loop)
      if (now - last < FRAME_MS) return
      last = now
      draw(now)
    }

    function resize(): void {
      const w = host!.clientWidth
      const h = host!.clientHeight
      if (w === 0 || h === 0) return
      renderer.setSize(w, h, false)
      camera.aspect = w / h
      camera.fov = vFovFromHFov(H_FOV_DEG * 0.86, w / h)
      camera.updateProjectionMatrix()
      if (active && prefersReducedMotion()) draw(t0)
    }

    function sync(): void {
      // Render only while an intro card or standalone stage page is showing.
      const wanted = !document.hidden && root!.querySelector('.stage-intro, .stage-page') !== null
      if (wanted === active) return
      active = wanted
      host!.style.visibility = active ? 'visible' : 'hidden'
      cancelAnimationFrame(raf)
      if (!active) return
      if (prefersReducedMotion()) draw(t0)
      else raf = requestAnimationFrame(loop)
    }

    const observer = new MutationObserver(sync)
    observer.observe(root, { childList: true, subtree: true })
    const resizeObserver = new ResizeObserver(resize)
    resizeObserver.observe(host)
    document.addEventListener('visibilitychange', sync)
    resize()
    sync()

    return () => {
      cancelAnimationFrame(raf)
      observer.disconnect()
      resizeObserver.disconnect()
      document.removeEventListener('visibilitychange', sync)
      environment.dispose()
      targetGeo.dispose()
      targetMat.dispose()
      standGeo.dispose()
      standMat.dispose()
      renderer.dispose()
      canvas.remove()
    }
  }, [])

  return <div ref={hostRef} className="range-backdrop" aria-hidden="true" />
}
