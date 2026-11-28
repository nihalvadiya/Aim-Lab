/**
 * Crosshair renderer (PART B 5.1). Draws a CrosshairConfig as absolutely
 * positioned DOM elements pinned to the screen centre — the crosshair
 * NEVER moves relative to the screen centre. Shared by the training
 * viewport HUD and the crosshair editor's live preview so both show
 * exactly the same rendering.
 *
 * Elements are built once at mount and restyled on update() — no
 * allocation in steady state.
 */
import { crosshairColor, type CrosshairConfig } from '../../../core/crosshair'

const OUTLINE_COLOR = '#000000'

function makeLine(): HTMLDivElement {
  const el = document.createElement('div')
  el.style.position = 'absolute'
  el.style.left = '0'
  el.style.top = '0'
  el.style.background = 'transparent'
  return el
}

export interface CrosshairView {
  /** The root element (position it at the screen centre in the parent). */
  readonly el: HTMLElement
  /** Restyle all elements for `config`. */
  update(config: CrosshairConfig): void
  dispose(): void
}

export function mountCrosshairView(parent: HTMLElement): CrosshairView {
  const el = document.createElement('div')
  el.style.position = 'absolute'
  el.style.left = '50%'
  el.style.top = '50%'
  el.style.width = '0'
  el.style.height = '0'
  el.style.pointerEvents = 'none'
  el.style.zIndex = '1'

  // 4 lines per set: top, bottom, left, right.
  const inner = [makeLine(), makeLine(), makeLine(), makeLine()] as const
  const outer = [makeLine(), makeLine(), makeLine(), makeLine()] as const
  const dot = document.createElement('div')
  dot.style.position = 'absolute'
  dot.style.left = '0'
  dot.style.top = '0'
  for (const line of [...inner, ...outer, dot]) el.appendChild(line)

  function styleLine(
    line: HTMLDivElement,
    vertical: boolean,
    positive: boolean,
    length: number,
    thickness: number,
    offset: number,
    color: string,
    outlineThickness: number
  ): void {
    // Outline pads the line outward on every side.
    const thicknessPx = thickness + 2 * outlineThickness
    const lengthPx = length + 2 * outlineThickness
    line.style.background = color
    line.style.borderRadius = '1px'
    // A solid contrast outline does the readability work; no coloured halo, so
    // the mark stays a crisp crosshair instead of a glowing artefact.
    line.style.boxShadow = outlineThickness > 0 ? `0 0 0 ${outlineThickness}px ${OUTLINE_COLOR}` : ''
    // Vertical lines are thin and tall; horizontal lines are wide and short.
    // (An earlier version sized both as vertical bars, which made the
    // crosshair render as four parallel strips.)
    if (vertical) {
      line.style.width = `${thicknessPx}px`
      line.style.height = `${lengthPx}px`
      // Centre on the origin, then shift so the inner edge sits at `offset`.
      line.style.transform = `translate(${-thicknessPx / 2}px, ${positive ? offset : -offset - lengthPx}px)`
    } else {
      line.style.width = `${lengthPx}px`
      line.style.height = `${thicknessPx}px`
      line.style.transform = `translate(${positive ? offset : -offset - lengthPx}px, ${-thicknessPx / 2}px)`
    }
  }

  function hide(line: HTMLDivElement): void {
    line.style.display = 'none'
  }

  const view: CrosshairView = {
    el,
    update(config: CrosshairConfig): void {
      const color = crosshairColor(config)
      const ot = config.outline.enabled ? config.outline.thickness : 0
      el.style.opacity = String(config.opacity)
      const sets = [
        [inner, config.inner],
        [outer, config.outer]
      ] as const
      for (const [lines, cfg] of sets) {
        const on = cfg.enabled && cfg.thickness > 0 && cfg.length > 0
        if (!on) {
          for (const line of lines) hide(line)
          continue
        }
        styleLine(lines[0], true, false, cfg.length, cfg.thickness, cfg.offset, color, ot)
        styleLine(lines[1], true, true, cfg.length, cfg.thickness, cfg.offset, color, ot)
        styleLine(lines[2], false, false, cfg.length, cfg.thickness, cfg.offset, color, ot)
        styleLine(lines[3], false, true, cfg.length, cfg.thickness, cfg.offset, color, ot)
      }
      const dotOn = config.dot.enabled && config.dot.thickness > 0
      if (!dotOn) {
        hide(dot)
      } else {
        const size = config.dot.thickness + 2 * ot
        dot.style.width = `${size}px`
        dot.style.height = `${size}px`
        dot.style.background = color
        dot.style.borderRadius = '50%'
        dot.style.boxShadow =
          (ot > 0 ? `0 0 0 ${ot}px ${OUTLINE_COLOR}, ` : '') + `0 0 5px ${color}`
        dot.style.transform = `translate(${-size / 2}px, ${-size / 2}px)`
      }
    },
    dispose(): void {
      el.remove()
    }
  }
  parent.appendChild(el)
  return view
}
