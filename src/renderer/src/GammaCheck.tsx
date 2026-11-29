import React from 'react'

/** sRGB value whose emitted light equals half of white at gamma 2.2: round(255 * 0.5^(1/2.2)) = 186. */
const HALF_LIGHT_GREY = 'rgb(186, 186, 186)'

/**
 * Monitor-gamma check (B10.3 "provide a monitor-gamma check image in setup").
 * A block of 1px alternating black/white lines emits exactly half the light
 * of white; the solid patch beside it is the grey a gamma-2.2 (sRGB) display
 * shows as half brightness. Viewed from a distance, with the page at 100%
 * zoom, the two should look the same. A mismatch means the display's gamma
 * differs from the 2.2 the colours assume. A visual check, not a measurement.
 */
export default function GammaCheck(): React.ReactElement {
  return (
    <div>
      <p className="note">
        Gamma check: from a few feet away at 100% zoom, the lined patch (left) and the solid patch (right) should look equally bright. If they clearly differ,
        your display gamma is not the 2.2 these colours assume.
      </p>
      <div style={{ display: 'flex', width: 160, height: 64, border: '1px solid var(--line)' }} role="img" aria-label="Gamma check: lined patch beside solid grey patch">
        <div style={{ flex: 1, background: 'repeating-linear-gradient(0deg, #000 0px, #000 1px, #fff 1px, #fff 2px)' }} />
        <div style={{ flex: 1, background: HALF_LIGHT_GREY }} />
      </div>
    </div>
  )
}
