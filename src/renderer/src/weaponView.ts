/**
 * Builds a three.js object from the original procedural weapon model
 * (`core/weaponModels.ts`) wearing a skin. The rotation viewer and the
 * training viewport's viewmodel both come through here, so they share one
 * material pipeline (section 11). Render-only: nothing here is read by hit
 * detection, which is analytic and never touches the scene.
 */
import * as THREE from 'three'
import { MATERIAL_SLOTS, type MaterialSlot, type ModelPart, type Skin, type SkinMaterial, type SkinnedWeapon } from '../../../core/skins'
import { WEAPON_MODELS } from '../../../core/weaponModels'

export interface WeaponView {
  readonly group: THREE.Group
  /** Sets one slot's material (the viewer calls this per frame for animated skins). */
  setMaterial(slot: MaterialSlot, material: SkinMaterial): void
  /** 1 = opaque; below 1 makes every slot translucent (the "reduced" viewmodel). */
  setOpacity(opacity: number): void
  dispose(): void
}

export function applySkinMaterial(target: THREE.MeshStandardMaterial, m: SkinMaterial): void {
  target.color.set(m.albedo)
  target.metalness = m.metalness
  target.roughness = m.roughness
  target.emissive.set(m.emissive)
}

function geometryFor(part: ModelPart): THREE.BufferGeometry {
  if (part.shape === 'box') return new THREE.BoxGeometry(part.size[0], part.size[1], part.size[2])
  const geometry = new THREE.CylinderGeometry(part.size[0], part.size[0], part.size[1], 20)
  // three's cylinders run along y; the weapon's barrel axis is z.
  if (part.axis !== 'y') geometry.rotateX(Math.PI / 2)
  return geometry
}

export function buildWeaponView(weapon: SkinnedWeapon, skin: Skin): WeaponView {
  const materials = {} as Record<MaterialSlot, THREE.MeshStandardMaterial>
  for (const slot of MATERIAL_SLOTS) {
    const material = new THREE.MeshStandardMaterial()
    applySkinMaterial(material, skin.materials[slot])
    materials[slot] = material
  }
  const group = new THREE.Group()
  const geometries: THREE.BufferGeometry[] = []
  for (const part of [...WEAPON_MODELS[weapon], ...(skin.extraParts ?? [])]) {
    const geometry = geometryFor(part)
    geometries.push(geometry)
    const mesh = new THREE.Mesh(geometry, materials[part.slot])
    mesh.position.set(part.position[0], part.position[1], part.position[2])
    if (part.rotationDeg !== undefined) {
      const k = Math.PI / 180
      mesh.rotation.set(part.rotationDeg[0] * k, part.rotationDeg[1] * k, part.rotationDeg[2] * k)
    }
    group.add(mesh)
  }
  return {
    group,
    setMaterial(slot, material) {
      applySkinMaterial(materials[slot], material)
    },
    setOpacity(opacity) {
      for (const slot of MATERIAL_SLOTS) {
        materials[slot].transparent = opacity < 1
        materials[slot].opacity = opacity
        materials[slot].needsUpdate = true
      }
    },
    dispose() {
      for (const g of geometries) g.dispose()
      for (const slot of MATERIAL_SLOTS) materials[slot].dispose()
    }
  }
}
