import React, { useState } from 'react'
import { HITBOX_CONFIG, angularSizeDeg, headAngularSizeDeg } from '../../../../core/hitboxes'

/**
 * Angular Size Reference tool (B1.5 / section 14 item 9): the head's
 * angular diameter at each distance preset and at any distance you type, so
 * the bot can be matched by eye against the Practice Range. Every hitbox
 * dimension is flagged unverified in `hitboxes.json`; this tool exists
 * precisely because they could not be verified from a source.
 */
export default function AngularSizeFlow(): React.ReactElement {
  const [custom, setCustom] = useState('20')
  const customM = Number(custom)
  const headRadiusM = HITBOX_CONFIG.bot.head.radiusM * HITBOX_CONFIG.scaleFactor
  let customText: string
  try {
    customText = `${angularSizeDeg(headRadiusM, customM).toFixed(3)}°`
  } catch {
    customText = 'enter a distance greater than the head radius'
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="page-eyebrow">Tune · reference</span>
          <h1>Angular size reference</h1>
        </div>
      </div>
      <p className="status">
        ▲ Unverified: head radius {HITBOX_CONFIG.bot.head.radiusM} m × scale {HITBOX_CONFIG.scaleFactor} (status: {HITBOX_CONFIG.provenance.status}). Match the
        angular size below against the Practice Range bot at the same apparent size.
      </p>
      <section className="stage-panel">
        <table className="tracking-table">
          <thead>
            <tr>
              <th>Distance</th>
              <th>Head angular diameter</th>
            </tr>
          </thead>
          <tbody>
            {(['close', 'mid', 'far'] as const).map((preset) => (
              <tr key={preset}>
                <td>
                  {preset} ({HITBOX_CONFIG.distancePresetsM[preset]} m)
                </td>
                <td>{headAngularSizeDeg(HITBOX_CONFIG.distancePresetsM[preset]).toFixed(3)}°</td>
              </tr>
            ))}
          </tbody>
        </table>
        <label>
          Other distance (m){' '}
          <input type="number" min="1" step="1" value={custom} onChange={(e) => setCustom(e.target.value)} />
        </label>
        <p className="metric">{customText}</p>
      </section>
    </div>
  )
}
