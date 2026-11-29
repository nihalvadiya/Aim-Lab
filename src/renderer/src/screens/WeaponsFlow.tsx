import React, { useState } from 'react'
import { WEAPONS_CONFIG, type WeaponSpec } from '../../../../core/weapons'
import WeaponPreview from '../WeaponPreview'
import { isSkinnedWeapon } from '../skinRegistry'

function show(value: number | null, unit = ''): string {
  return value === null ? 'not published' : `${value}${unit}`
}

/** Badge is always glyph + words (B10.3: never colour alone). */
function Badge({ weapon }: { weapon: WeaponSpec }): React.ReactElement {
  return weapon.unverified.length === 0 ? (
    <span className="signal hit">✓ verified</span>
  ) : (
    <span className="signal over">Unverified weapon data: {weapon.unverified.join(', ')}</span>
  )
}

/**
 * Weapons & skins (B10.4 #7): per-weapon spec panel with the verified /
 * unverified badge (B1.3), plus the rotation viewer and skin picker for the
 * five skinned weapons (section 11, Milestone 12). The meshes are our own
 * procedural shapes.
 */
export default function WeaponsFlow(): React.ReactElement {
  const [name, setName] = useState(WEAPONS_CONFIG.weapons[0]?.name ?? '')
  const weapon = WEAPONS_CONFIG.weapons.find((w) => w.name === name)

  return (
    <div className="page page--wide">
      <div className="page-head">
        <div>
          <span className="page-eyebrow">Tune</span>
          <h1>Weapons &amp; skins</h1>
          <p>Specs, provenance and original cosmetics. Skins never change weapon physics.</p>
        </div>
      </div>
      <label>
        Weapon{' '}
        <select value={name} onChange={(e) => setName(e.target.value)}>
          {WEAPONS_CONFIG.weapons.map((w) => (
            <option key={w.name} value={w.name}>
              {w.name}
            </option>
          ))}
        </select>
      </label>

      {weapon !== undefined && (
        <>
          <section className="stage-panel">
            <h2>{weapon.name}</h2>
            <p>
              <Badge weapon={weapon} />
            </p>
            <p className="status">
              Patch {weapon.patch}, verified {weapon.verifiedAt}.
            </p>
            <table className="tracking-table">
              <tbody>
                <tr>
                  <th>Fire mode</th>
                  <td>{weapon.fireMode}</td>
                </tr>
                <tr>
                  <th>Fire rate</th>
                  <td>{weapon.fireRateRps} rounds/s</td>
                </tr>
                <tr>
                  <th>Fire rate zoomed</th>
                  <td>{show(weapon.adsFireRateRps, ' rounds/s')}</td>
                </tr>
                <tr>
                  <th>Magazine</th>
                  <td>{weapon.magazine} rounds</td>
                </tr>
                <tr>
                  <th>Reload</th>
                  <td>{weapon.reloadSeconds} s</td>
                </tr>
                <tr>
                  <th>Equip</th>
                  <td>{weapon.equipSeconds} s</td>
                </tr>
                <tr>
                  <th>First-shot accuracy</th>
                  <td>{weapon.firstShotAccuracyDeg}°</td>
                </tr>
                <tr>
                  <th>First-shot accuracy zoomed</th>
                  <td>{show(weapon.adsFirstShotAccuracyDeg, '°')}</td>
                </tr>
                <tr>
                  <th>Zoom</th>
                  <td>{weapon.zoom.levels.length === 0 ? 'none' : `${weapon.zoom.type}, ${weapon.zoom.levels.join(' / ')}×`}</td>
                </tr>
                <tr>
                  <th>Wall penetration</th>
                  <td>{weapon.wallPenetration}</td>
                </tr>
                <tr>
                  <th>Cost</th>
                  <td>{weapon.cost}</td>
                </tr>
              </tbody>
            </table>
          </section>

          <section className="stage-panel">
            <h2>Damage by range</h2>
            <table className="tracking-table">
              <thead>
                <tr>
                  <th>Range (m)</th>
                  <th>Head</th>
                  <th>Body</th>
                  <th>Leg</th>
                </tr>
              </thead>
              <tbody>
                {weapon.damageRanges.map((r) => (
                  <tr key={r.rangeStartMeters}>
                    <td>
                      {r.rangeStartMeters}–{r.rangeEndMeters}
                    </td>
                    <td>{r.head}</td>
                    <td>{r.body}</td>
                    <td>{r.leg}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className="stage-panel">
            <h2>Preview and skins</h2>
            {isSkinnedWeapon(weapon.name) ? (
              <WeaponPreview weapon={weapon.name} />
            ) : (
              <p className="status">{weapon.name} has no skins. Skins exist for Phantom, Vandal, Spectre, Ghost and Operator.</p>
            )}
          </section>
        </>
      )}
    </div>
  )
}
