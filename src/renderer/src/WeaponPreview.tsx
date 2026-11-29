import React, { useEffect, useRef, useState } from 'react'
import type { Skin, SkinnedWeapon } from '../../../core/skins'
import { mountWeaponViewer, LIGHTING_PRESETS, type LightingPreset, type PreviewMode, type WeaponViewer } from './weaponViewer'
import { defaultSkin, findSkin, skinsFor } from './skinRegistry'
import { loadSelectedSkinId, saveSelectedSkinId } from './skinPrefs'

/** Rotation viewer plus skin picker for one skinned weapon (section 11). */
export default function WeaponPreview({ weapon }: { weapon: SkinnedWeapon }): React.ReactElement {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const viewerRef = useRef<WeaponViewer | null>(null)
  const [skin, setSkin] = useState<Skin>(() => findSkin(weapon, loadSelectedSkinId(weapon) ?? '') ?? defaultSkin(weapon))
  const [lighting, setLighting] = useState<LightingPreset>('studio')
  const [preview, setPreview] = useState<PreviewMode>('turntable')

  // A different weapon: restore that weapon's own saved skin.
  useEffect(() => {
    setSkin(findSkin(weapon, loadSelectedSkinId(weapon) ?? '') ?? defaultSkin(weapon))
  }, [weapon])

  useEffect(() => {
    const host = hostRef.current
    if (host === null) return
    const viewer = mountWeaponViewer(host)
    viewerRef.current = viewer
    return () => {
      viewer.dispose()
      viewerRef.current = null
    }
  }, [])

  useEffect(() => {
    viewerRef.current?.setContent({ weapon, skin, lighting, preview })
  }, [weapon, skin, lighting, preview])

  function choose(next: Skin): void {
    setSkin(next)
    saveSelectedSkinId(weapon, next.id)
  }

  return (
    <>
      <div
        ref={hostRef}
        style={{ width: '100%', maxWidth: 720, height: 320, border: '1px solid var(--line)' }}
        role="img"
        aria-label={`${weapon}, ${skin.name} skin. Drag to rotate, scroll to zoom.`}
      />
      <p className="status">
        {skin.name} — {preview === 'turntable' ? 'drag to rotate, scroll to zoom' : 'as it sits in the training viewport (fixed view)'}
      </p>
      {/* B0.5 provenance, surfaced per section 14 item 10: every skin here is original, not sourced from the game. */}
      <p className="status">Original design, created {skin.provenance.createdAt}.</p>
      <label>
        Lighting{' '}
        <select value={lighting} onChange={(e) => setLighting(e.target.value as LightingPreset)}>
          {LIGHTING_PRESETS.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
      </label>
      <label>
        View{' '}
        <select value={preview} onChange={(e) => setPreview(e.target.value as PreviewMode)}>
          <option value="turntable">turntable</option>
          <option value="in-scene">in scene</option>
        </select>
      </label>
      <div className="home-actions" role="group" aria-label="Skins">
        {skinsFor(weapon).map((s) => (
          <button key={s.id} type="button" onClick={() => choose(s)} aria-pressed={s.id === skin.id} style={s.id === skin.id ? { borderColor: 'var(--accent)' } : undefined}>
            <span aria-hidden="true" style={{ display: 'inline-flex', marginRight: 8 }}>
              {s.palette.slice(0, 3).map((c) => (
                <span key={c} style={{ width: 8, height: 16, background: c }} />
              ))}
            </span>
            {s.name}
            {s.id === skin.id ? ' (selected)' : ''}
          </button>
        ))}
      </div>
    </>
  )
}
