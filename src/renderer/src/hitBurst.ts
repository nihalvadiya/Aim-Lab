/**
 * Hit burst: the Range's one authored motion moment. On a confirmed hit the
 * target breaks into a short spray of shards and a shock ring expands from
 * its centre — mint for a body hit, amber for a precision (core) hit.
 *
 * Cosmetic and post-hoc: it is triggered only AFTER the analytic classifier
 * has scored the shot, never changes any scored value, and is enabled only in
 * free play. Measurement stages keep it off so nothing animates while the next
 * trial is being aimed (10.4 #3).
 *
 * Every position is a closed-form function of the time since the hit
 * (p = p0 + v·t + ½·g·t²), evaluated into preallocated buffers: no allocation
 * per frame, identical output for identical timestamps.
 */
import * as THREE from 'three'

const SHARDS = 40
const DURATION_MS = 460
const RING_MS = 280

export interface HitBurst {
  trigger(x: number, y: number, z: number, halfExtentM: number, precision: boolean, nowMs: number): void
  update(nowMs: number, camera: THREE.Camera): void
  dispose(): void
}

function makeShardTexture(): THREE.CanvasTexture {
  const size = 64
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (ctx !== null) {
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
    g.addColorStop(0, 'rgba(255,255,255,1)')
    g.addColorStop(0.35, 'rgba(255,255,255,0.75)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, size, size)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

export function createHitBurst(scene: THREE.Scene, colors: { hit: number; precision: number }): HitBurst {
  // Unit velocity directions: a golden-spiral hemisphere biased upward and
  // toward the camera (+z), so the spray reads from the shooter's seat.
  const dir = new Float32Array(SHARDS * 3)
  const speed = new Float32Array(SHARDS)
  const golden = Math.PI * (3 - Math.sqrt(5))
  for (let i = 0; i < SHARDS; i++) {
    const yv = 1 - (i / (SHARDS - 1)) * 1.3
    const r = Math.sqrt(Math.max(0, 1 - yv * yv))
    const th = golden * i
    const dx = Math.cos(th) * r
    const dz = Math.sin(th) * r * 0.6 + 0.4
    const len = Math.hypot(dx, yv, dz) || 1
    dir[i * 3] = dx / len
    dir[i * 3 + 1] = yv / len
    dir[i * 3 + 2] = dz / len
    speed[i] = 0.55 + ((i * 7919) % 97) / 97 // deterministic 0.55–1.55
  }

  const positions = new Float32Array(SHARDS * 3)
  const geometry = new THREE.BufferGeometry()
  const attribute = new THREE.BufferAttribute(positions, 3)
  geometry.setAttribute('position', attribute)
  const texture = makeShardTexture()
  const material = new THREE.PointsMaterial({
    map: texture,
    size: 0.05,
    sizeAttenuation: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    color: colors.hit
  })
  const points = new THREE.Points(geometry, material)
  points.frustumCulled = false
  points.visible = false

  const ringGeometry = new THREE.RingGeometry(0.9, 1, 48)
  const ringMaterial = new THREE.MeshBasicMaterial({
    color: colors.hit,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    toneMapped: false
  })
  const ring = new THREE.Mesh(ringGeometry, ringMaterial)
  ring.visible = false
  scene.add(points, ring)

  let startMs = -1
  let originX = 0
  let originY = 0
  let originZ = 0
  let scale = 1

  return {
    trigger(x, y, z, halfExtentM, precision, nowMs) {
      startMs = nowMs
      originX = x
      originY = y
      originZ = z
      // Scale the whole effect with the target so a far head and a near one
      // burst by the same apparent amount.
      scale = Math.max(0.04, halfExtentM)
      const color = precision ? colors.precision : colors.hit
      material.color.setHex(color)
      ringMaterial.color.setHex(color)
      material.size = scale * 0.42
      points.visible = true
      ring.visible = true
    },
    update(nowMs, camera) {
      if (startMs < 0) return
      const t = nowMs - startMs
      if (t >= DURATION_MS || t < 0) {
        startMs = -1
        points.visible = false
        ring.visible = false
        return
      }
      const ts = t / 1000
      const v = scale * 22 // m/s per unit speed, relative to target size
      const g = -scale * 60
      for (let i = 0; i < SHARDS; i++) {
        const s = (speed[i] as number) * v
        positions[i * 3] = originX + (dir[i * 3] as number) * s * ts
        positions[i * 3 + 1] = originY + (dir[i * 3 + 1] as number) * s * ts + 0.5 * g * ts * ts
        positions[i * 3 + 2] = originZ + (dir[i * 3 + 2] as number) * s * ts
      }
      attribute.needsUpdate = true
      const k = t / DURATION_MS
      material.opacity = (1 - k) * (1 - k)

      if (t < RING_MS) {
        const kr = t / RING_MS
        const ease = 1 - Math.pow(1 - kr, 3)
        ring.position.set(originX, originY, originZ)
        ring.quaternion.copy(camera.quaternion)
        ring.scale.setScalar(scale * (1.1 + ease * 2.6))
        ringMaterial.opacity = 0.85 * (1 - kr)
      } else {
        ring.visible = false
      }
    },
    dispose() {
      scene.remove(points, ring)
      geometry.dispose()
      material.dispose()
      texture.dispose()
      ringGeometry.dispose()
      ringMaterial.dispose()
    }
  }
}
