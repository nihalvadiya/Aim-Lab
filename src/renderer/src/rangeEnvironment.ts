/**
 * The training hall: the one 3D environment shared by the live viewport (Range,
 * every stage) and the menu backdrop behind stage intros.
 *
 * Design intent: an indoor precision range, not a neon void. A long graphite
 * hall with a sealed-concrete floor (1 m tiles, 5 m lane marks), acoustic wall
 * panels, ceiling light runs receding into exponential fog, and a single
 * low-intensity lime base line on each wall as the leading line. Everything is
 * physically lit (MeshStandard + a small studio environment map) with ACES tone
 * mapping, but kept deliberately low-contrast so a head-sized target (~0.5°)
 * is the brightest, most saturated thing on screen.
 *
 * Render-only. Nothing here is read by the analytic hit path (src/rt), which
 * the physics-isolation source guard enforces. All textures are generated once
 * on a canvas at build time; the only per-frame work is the dust drift, which
 * mutates a preallocated buffer.
 */
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'

export interface RangeEnvironment {
  /** Advance ambient animation (dust). Allocation-free. */
  update(nowMs: number): void
  dispose(): void
}

export interface RangeEnvironmentOptions {
  /** Ambient dust motes (default true). */
  readonly motes?: boolean
}

const HALL = {
  halfWidthM: 15,
  heightM: 8,
  nearZ: 12,
  farZ: -190
} as const

const COLORS = {
  fog: 0x14161a,
  floor: '#1b1d21',
  floorSeam: '#121316',
  floorLane: '#2a2d33',
  wall: '#1f2226',
  wallSeam: '#0e0f11',
  ceiling: 0x17191d,
  lamp: 0xe6eaef,
  accent: 0x8fb33a,
  marking: 'rgba(214, 219, 226, 0.5)'
} as const

/** Deterministic PRNG so the generated textures are identical every launch. */
function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function canvasTexture(
  size: number,
  draw: (ctx: CanvasRenderingContext2D, size: number) => void,
  renderer: THREE.WebGLRenderer
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (ctx !== null) draw(ctx, size)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.RepeatWrapping
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy()
  texture.generateMipmaps = true
  texture.minFilter = THREE.LinearMipmapLinearFilter
  return texture
}

/** Fine aggregate speckle: the difference between "concrete" and "flat fill". */
function speckle(ctx: CanvasRenderingContext2D, size: number, seed: number, count: number, alpha: number): void {
  const r = rng(seed)
  for (let i = 0; i < count; i++) {
    const light = r() > 0.5
    ctx.fillStyle = light ? `rgba(255,255,255,${alpha * r()})` : `rgba(0,0,0,${alpha * 1.6 * r()})`
    const s = r() < 0.92 ? 1 : 2
    ctx.fillRect(Math.floor(r() * size), Math.floor(r() * size), s, s)
  }
}

/** One texture tile = 4 m × 4 m of floor: four 1 m tiles per side. */
function makeFloorTexture(renderer: THREE.WebGLRenderer): THREE.CanvasTexture {
  return canvasTexture(
    1024,
    (ctx, size) => {
      ctx.fillStyle = COLORS.floor
      ctx.fillRect(0, 0, size, size)
      // Per-tile tonal variation, the way poured slabs never match exactly.
      const r = rng(17)
      const tile = size / 4
      for (let y = 0; y < 4; y++) {
        for (let x = 0; x < 4; x++) {
          ctx.fillStyle = `rgba(255,255,255,${0.008 + r() * 0.018})`
          ctx.fillRect(x * tile, y * tile, tile, tile)
        }
      }
      speckle(ctx, size, 91, 26000, 0.07)
      // Seams: a dark groove with a 1 px highlight on one edge (reads as depth).
      ctx.fillStyle = COLORS.floorSeam
      for (let i = 0; i <= 4; i++) {
        ctx.fillRect(i * tile - 1.5, 0, 3, size)
        ctx.fillRect(0, i * tile - 1.5, size, 3)
      }
      ctx.fillStyle = 'rgba(255,255,255,0.035)'
      for (let i = 0; i <= 4; i++) {
        ctx.fillRect(i * tile + 1.5, 0, 1, size)
        ctx.fillRect(0, i * tile + 1.5, size, 1)
      }
    },
    renderer
  )
}

/** One texture tile = 2.4 m wide × 8 m tall: two acoustic panels, three bands. */
function makeWallTexture(renderer: THREE.WebGLRenderer): THREE.CanvasTexture {
  return canvasTexture(
    1024,
    (ctx, size) => {
      const g = ctx.createLinearGradient(0, 0, 0, size)
      g.addColorStop(0, '#191b1f')
      g.addColorStop(0.55, COLORS.wall)
      g.addColorStop(1, '#23262b')
      ctx.fillStyle = g
      ctx.fillRect(0, 0, size, size)
      speckle(ctx, size, 33, 9000, 0.05)
      // Fine perforation rows on the acoustic band (middle third).
      ctx.fillStyle = 'rgba(0,0,0,0.22)'
      for (let y = size * 0.36; y < size * 0.7; y += 9) {
        for (let x = 6; x < size; x += 9) ctx.fillRect(x, y, 2, 2)
      }
      // Panel seams (vertical) and band joints (horizontal).
      ctx.fillStyle = COLORS.wallSeam
      for (const x of [0, size / 2, size]) ctx.fillRect(x - 2, 0, 4, size)
      for (const y of [size * 0.34, size * 0.72]) ctx.fillRect(0, y - 2, size, 4)
      ctx.fillStyle = 'rgba(255,255,255,0.03)'
      for (const x of [0, size / 2]) ctx.fillRect(x + 2, 0, 1, size)
    },
    renderer
  )
}

/** Floor distance numerals, painted like range markings. */
function makeMarkingTexture(text: string, renderer: THREE.WebGLRenderer): THREE.CanvasTexture {
  const texture = canvasTexture(
    256,
    (ctx, size) => {
      ctx.clearRect(0, 0, size, size)
      ctx.fillStyle = COLORS.marking
      ctx.font = `600 ${Math.round(size * 0.5)}px "Barlow Condensed", "Arial Narrow", sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(text, size / 2, size / 2)
    },
    renderer
  )
  texture.wrapS = THREE.ClampToEdgeWrapping
  texture.wrapT = THREE.ClampToEdgeWrapping
  return texture
}

function makeMoteTexture(): THREE.CanvasTexture {
  const size = 64
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (ctx !== null) {
    const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
    gradient.addColorStop(0, 'rgba(255,255,255,0.9)')
    gradient.addColorStop(0.4, 'rgba(255,255,255,0.3)')
    gradient.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, size, size)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

export function buildRangeEnvironment(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  options: RangeEnvironmentOptions = {}
): RangeEnvironment {
  const disposables: Array<{ dispose(): void }> = []
  const added: THREE.Object3D[] = []
  const add = (...objects: THREE.Object3D[]): void => {
    for (const o of objects) {
      scene.add(o)
      added.push(o)
    }
  }

  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.12
  renderer.outputColorSpace = THREE.SRGBColorSpace

  scene.background = new THREE.Color(COLORS.fog)
  scene.fog = new THREE.FogExp2(COLORS.fog, 0.0092)

  // Image-based fill: a tiny studio environment gives the sealed floor and the
  // panels a believable sheen instead of the dead look of unlit fills.
  const pmrem = new THREE.PMREMGenerator(renderer)
  const room = new RoomEnvironment()
  const envTarget = pmrem.fromScene(room, 0.04)
  room.dispose()
  pmrem.dispose()
  disposables.push(envTarget)
  scene.environment = envTarget.texture
  scene.environmentIntensity = 0.45

  // Lighting: a cool overhead key (the ceiling runs), hemisphere fill, and a
  // faint back rim so targets read as solid volumes against the fog.
  const hemi = new THREE.HemisphereLight(0xe2e6ec, 0x16181b, 0.95)
  const key = new THREE.DirectionalLight(0xf2f4f7, 1.0)
  key.position.set(-4, 14, 6)
  const rim = new THREE.DirectionalLight(0x9aa4b0, 0.22)
  rim.position.set(6, 5, -20)
  const washL = new THREE.DirectionalLight(0xdfe4ea, 0.42)
  washL.position.set(8, 6, 2)
  const washR = new THREE.DirectionalLight(0xdfe4ea, 0.42)
  washR.position.set(-8, 6, 2)
  add(hemi, key, rim, washL, washR)

  const lengthM = HALL.nearZ - HALL.farZ
  const midZ = (HALL.nearZ + HALL.farZ) / 2

  // --- floor ---------------------------------------------------------------
  const floorTex = makeFloorTexture(renderer)
  floorTex.repeat.set((HALL.halfWidthM * 2) / 4, lengthM / 4)
  const floorMat = new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.62, metalness: 0 })
  const floorGeo = new THREE.PlaneGeometry(HALL.halfWidthM * 2, lengthM)
  const floor = new THREE.Mesh(floorGeo, floorMat)
  floor.rotation.x = -Math.PI / 2
  floor.position.set(0, 0, midZ)
  add(floor)
  disposables.push(floorTex, floorMat, floorGeo)

  // Lane marks: two painted edge lines and a cross line every 5 m.
  const paintMat = new THREE.MeshStandardMaterial({ color: COLORS.floorLane, roughness: 0.5, metalness: 0 })
  const edgeGeo = new THREE.PlaneGeometry(0.08, lengthM)
  const crossGeo = new THREE.PlaneGeometry(8.6, 0.05)
  disposables.push(paintMat, edgeGeo, crossGeo)
  for (const x of [-4.3, 4.3]) {
    const edge = new THREE.Mesh(edgeGeo, paintMat)
    edge.rotation.x = -Math.PI / 2
    edge.position.set(x, 0.002, midZ)
    add(edge)
  }
  for (let d = 5; d <= 120; d += 5) {
    const cross = new THREE.Mesh(crossGeo, paintMat)
    cross.rotation.x = -Math.PI / 2
    cross.position.set(0, 0.002, -d)
    cross.scale.x = d % 10 === 0 ? 1 : 0.25
    add(cross)
  }
  const markingGeo = new THREE.PlaneGeometry(1.6, 1.6)
  disposables.push(markingGeo)
  for (let d = 10; d <= 60; d += 10) {
    const tex = makeMarkingTexture(String(d), renderer)
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false })
    const mark = new THREE.Mesh(markingGeo, mat)
    mark.rotation.x = -Math.PI / 2
    mark.position.set(-5.4, 0.003, -d)
    add(mark)
    disposables.push(tex, mat)
  }

  // --- walls ---------------------------------------------------------------
  const wallTex = makeWallTexture(renderer)
  wallTex.repeat.set(lengthM / 2.4, 1)
  const wallMat = new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.9, metalness: 0 })
  const wallGeo = new THREE.PlaneGeometry(lengthM, HALL.heightM)
  disposables.push(wallTex, wallMat, wallGeo)
  for (const side of [-1, 1] as const) {
    const wall = new THREE.Mesh(wallGeo, wallMat)
    wall.rotation.y = side === -1 ? Math.PI / 2 : -Math.PI / 2
    wall.position.set(side * HALL.halfWidthM, HALL.heightM / 2, midZ)
    add(wall)
  }

  // The one accent: a low lime base light along each wall — the leading line.
  const accentMat = new THREE.MeshBasicMaterial({ color: COLORS.accent })
  const accentGeo = new THREE.BoxGeometry(0.04, 0.035, lengthM)
  disposables.push(accentMat, accentGeo)
  for (const side of [-1, 1] as const) {
    const strip = new THREE.Mesh(accentGeo, accentMat)
    strip.position.set(side * (HALL.halfWidthM - 0.03), 0.22, midZ)
    add(strip)
  }

  // Back wall closes the hall inside the fog.
  const backMat = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.95 })
  const backGeo = new THREE.PlaneGeometry(HALL.halfWidthM * 2, HALL.heightM)
  const back = new THREE.Mesh(backGeo, backMat)
  back.position.set(0, HALL.heightM / 2, HALL.farZ)
  add(back)
  disposables.push(backMat, backGeo)

  // --- ceiling + light runs --------------------------------------------------
  const ceilMat = new THREE.MeshStandardMaterial({ color: COLORS.ceiling, roughness: 1 })
  const ceilGeo = new THREE.PlaneGeometry(HALL.halfWidthM * 2, lengthM)
  const ceiling = new THREE.Mesh(ceilGeo, ceilMat)
  ceiling.rotation.x = Math.PI / 2
  ceiling.position.set(0, HALL.heightM, midZ)
  add(ceiling)
  disposables.push(ceilMat, ceilGeo)

  // Linear fixtures: three runs of 3.2 m bars every 6 m, one instanced draw.
  // Unlit and un-tonemapped so they read as emitters and set the hall's scale.
  const lampMat = new THREE.MeshBasicMaterial({ color: COLORS.lamp, toneMapped: false })
  const lampGeo = new THREE.BoxGeometry(0.22, 0.05, 3.2)
  const runs = [-6.5, 0, 6.5]
  const perRun = Math.floor((HALL.nearZ - HALL.farZ - 10) / 6)
  const lamps = new THREE.InstancedMesh(lampGeo, lampMat, runs.length * perRun)
  const m = new THREE.Matrix4()
  let n = 0
  for (const x of runs) {
    for (let i = 0; i < perRun; i++) {
      m.makeTranslation(x, HALL.heightM - 0.04, HALL.nearZ - 6 - i * 6)
      lamps.setMatrixAt(n++, m)
    }
  }
  lamps.instanceMatrix.needsUpdate = true
  add(lamps)
  disposables.push(lampMat, lampGeo)

  // Housings: a dark rail behind each run so the bars sit in something.
  const railMat = new THREE.MeshStandardMaterial({ color: 0x0b0c0e, roughness: 0.8 })
  const railGeo = new THREE.BoxGeometry(0.42, 0.08, lengthM - 10)
  disposables.push(railMat, railGeo)
  for (const x of runs) {
    const rail = new THREE.Mesh(railGeo, railMat)
    rail.position.set(x, HALL.heightM - 0.02, midZ - 5)
    add(rail)
  }

  // --- dust ----------------------------------------------------------------
  const MOTES = options.motes === false ? 0 : 160
  const motePositions = new Float32Array(MOTES * 3)
  const moteBase = new Float32Array(MOTES * 3)
  const motePhase = new Float32Array(MOTES)
  let moteAttribute: THREE.BufferAttribute | null = null
  if (MOTES > 0) {
    const r = rng(7)
    for (let i = 0; i < MOTES; i++) {
      const x = (r() - 0.5) * HALL.halfWidthM * 1.8
      const y = 0.6 + r() * (HALL.heightM - 1.2)
      const z = 6 - r() * 90
      moteBase[i * 3] = x
      moteBase[i * 3 + 1] = y
      moteBase[i * 3 + 2] = z
      motePositions.set([x, y, z], i * 3)
      motePhase[i] = r() * Math.PI * 2
    }
    const moteGeo = new THREE.BufferGeometry()
    moteAttribute = new THREE.BufferAttribute(motePositions, 3)
    moteGeo.setAttribute('position', moteAttribute)
    const moteTex = makeMoteTexture()
    const moteMat = new THREE.PointsMaterial({
      map: moteTex,
      color: 0xd8dce2,
      size: 0.06,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.22,
      depthWrite: false
    })
    add(new THREE.Points(moteGeo, moteMat))
    disposables.push(moteGeo, moteMat, moteTex)
  }

  return {
    update(nowMs: number): void {
      if (moteAttribute === null) return
      const drift = nowMs * 0.00022
      for (let i = 0; i < MOTES; i++) {
        const phase = motePhase[i] as number
        motePositions[i * 3] = (moteBase[i * 3] as number) + Math.sin(drift * 0.6 + phase) * 0.3
        motePositions[i * 3 + 1] = (moteBase[i * 3 + 1] as number) + Math.sin(drift + phase) * 0.4
      }
      moteAttribute.needsUpdate = true
    },
    dispose(): void {
      for (const o of added) scene.remove(o)
      for (const d of disposables) d.dispose()
      lamps.dispose()
      if (scene.environment === envTarget.texture) scene.environment = null
    }
  }
}
