/**
 * Image-based lighting for skins. Without an environment, a metallic
 * material only shows the few highlights from direct lights and reads as
 * near-black, so metallic finishes need something to reflect. A small
 * studio-room environment is generated once per renderer (cold path) and
 * assigned to the scene; it only affects `MeshStandardMaterial`, i.e. the
 * weapon — the viewport's bots and floor are unlit `MeshBasicMaterial`.
 */
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'

export interface SkinEnvironment {
  apply(scene: THREE.Scene, intensity: number): void
  dispose(): void
}

export function createSkinEnvironment(renderer: THREE.WebGLRenderer): SkinEnvironment {
  const pmrem = new THREE.PMREMGenerator(renderer)
  const room = new RoomEnvironment()
  const target = pmrem.fromScene(room, 0.04)
  room.dispose()
  return {
    apply(scene, intensity) {
      scene.environment = target.texture
      scene.environmentIntensity = intensity
    },
    dispose() {
      target.dispose()
      pmrem.dispose()
    }
  }
}
