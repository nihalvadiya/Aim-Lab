import React, { useEffect, useState } from 'react'
import { MotionConfig, motion } from 'motion/react'
import { DEFAULT_CROSSHAIR, crosshairColor, validateCrosshair, type CrosshairConfig } from '../../../core/crosshair'
import Stage0Flow from './screens/stage0/Stage0Flow'
import RangeFlow from './screens/RangeFlow'
import CrosshairEditor from './screens/CrosshairEditor'
import StageFlow from './screens/StageFlow'
import TrackingFlow from './screens/TrackingFlow'
import SwitchingFlow from './screens/SwitchingFlow'
import PeekFlow from './screens/PeekFlow'
import TrackingFitFlow from './screens/TrackingFitFlow'
import FinderFlow from './screens/FinderFlow'
import AbFlow from './screens/AbFlow'
import SettingsFlow from './screens/SettingsFlow'
import VerdictFlow from './screens/VerdictFlow'
import HomeScreen from './screens/HomeScreen'
import HistoryFlow from './screens/HistoryFlow'
import AnalysisFlow from './screens/AnalysisFlow'
import WeaponsFlow from './screens/WeaponsFlow'
import ColorCalibrationFlow from './screens/ColorCalibrationFlow'
import AngularSizeFlow from './screens/AngularSizeFlow'
import RangeBackdrop from './RangeBackdrop'
import { applyUiPrefs, loadUiPrefs } from './uiPrefs'
import type { View } from './views'

interface NavEntry {
  readonly view: View
  readonly label: string
  /** Short stage reference shown at the row's right edge (S1–2, S3 …). */
  readonly key?: string
}

interface NavGroup {
  readonly label: string
  readonly items: readonly NavEntry[]
}

/**
 * Navigation is grouped by what the player is doing — train, assess, review,
 * tune — and assessment rows carry their stage reference as a quiet key
 * instead of a "— stage N" suffix, so the labels read as tasks.
 */
const NAV_GROUPS: readonly NavGroup[] = [
  {
    label: 'Train',
    items: [
      { view: 'home', label: 'Home' },
      { view: 'range', label: 'The Range' }
    ]
  },
  {
    label: 'Assess',
    items: [
      { view: 'finder', label: 'Find my sensitivity' },
      { view: 'stage0', label: 'Calibration', key: 'S0' },
      { view: 'stages', label: 'Flick', key: 'S1–2' },
      { view: 'tracking', label: 'Tracking', key: 'S3' },
      { view: 'stage4', label: 'Strafe-stop', key: 'S4' },
      { view: 'switching', label: 'Switching', key: 'S5' },
      { view: 'stage6', label: 'Peek', key: 'S6' },
      { view: 'stage7', label: 'Scoped peek', key: 'S7' },
      { view: 'trackfit', label: 'Track fit', key: 'FIT' },
      { view: 'stage9', label: 'Blind A/B', key: 'S9' }
    ]
  },
  {
    label: 'Review',
    items: [
      { view: 'verdict', label: 'Verdict' },
      { view: 'analysis', label: 'Analysis' },
      { view: 'history', label: 'History' }
    ]
  },
  {
    label: 'Tune',
    items: [
      { view: 'weapons', label: 'Weapons & skins' },
      { view: 'crosshair', label: 'Crosshair' },
      { view: 'colors', label: 'Enemy colour' },
      { view: 'angular', label: 'Angular size' },
      { view: 'settings', label: 'Settings' }
    ]
  }
]

/** 16px line icons — one stroke language, one glyph per task, no emoji. */
function NavIcon({ view }: { view: View }): React.ReactElement {
  const common = { viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': true } as const
  switch (view) {
    case 'finder':
      return (
        <svg {...common}>
          <circle cx="8" cy="8" r="6" />
          <path d="m5.4 8.2 1.8 1.8 3.6-3.8" />
        </svg>
      )
    case 'home':
      return (
        <svg {...common}>
          <path d="M2.5 7 8 2.5 13.5 7v6.5h-3.5V10H6v3.5H2.5Z" />
        </svg>
      )
    case 'range':
      return (
        <svg {...common}>
          <circle cx="8" cy="8" r="5.5" />
          <circle cx="8" cy="8" r="2.2" />
          <path d="M8 1v2M8 13v2M1 8h2M13 8h2" />
        </svg>
      )
    case 'stage0':
      return (
        <svg {...common}>
          <rect x="4.5" y="1.5" width="7" height="13" rx="3.5" />
          <path d="M8 1.5v4M4.5 6h7" />
        </svg>
      )
    case 'stages':
      return (
        <svg {...common}>
          <circle cx="11.5" cy="4.5" r="2" />
          <path d="M2 13.5 9.6 6" />
          <path d="M2 10v3.5h3.5" />
        </svg>
      )
    case 'tracking':
      return (
        <svg {...common}>
          <path d="M1.5 8c1.6-4 3.3-4 5 0s3.3 4 5 0c.6-1.4 1.3-2.3 3-2.6" />
        </svg>
      )
    case 'stage4':
      return (
        <svg {...common}>
          <path d="M1.5 9h4.5M10 9h4.5" />
          <path d="M8 4.5v9" />
          <path d="M4 6.5 6 9 4 11.5M12 6.5 10 9l2 2.5" />
        </svg>
      )
    case 'switching':
      return (
        <svg {...common}>
          <circle cx="3" cy="8" r="1.6" />
          <circle cx="8" cy="4" r="1.6" />
          <circle cx="13" cy="9.5" r="1.6" />
          <path d="M4.4 7 6.6 5.1M9.5 4.9l2.2 3.4" />
        </svg>
      )
    case 'stage6':
      return (
        <svg {...common}>
          <path d="M2 14.5V2h5v12.5" />
          <circle cx="11.5" cy="6" r="2" />
          <path d="M9.5 14.5c0-2.2.9-3.5 2-3.5s2 1.3 2 3.5" />
        </svg>
      )
    case 'stage7':
      return (
        <svg {...common}>
          <circle cx="8" cy="8" r="6" />
          <path d="M8 2v12M2 8h12" />
          <circle cx="8" cy="8" r="2.5" />
        </svg>
      )
    case 'trackfit':
      return (
        <svg {...common}>
          <path d="M3 2v12M8 2v12M13 2v12" />
          <path d="M1.5 10h3M6.5 5h3M11.5 8h3" />
        </svg>
      )
    case 'stage9':
      return (
        <svg {...common}>
          <rect x="1.5" y="3" width="5.5" height="10" rx="1" />
          <rect x="9" y="3" width="5.5" height="10" rx="1" />
          <path d="M4.25 6.5v3M11.75 8h0" />
        </svg>
      )
    case 'verdict':
      return (
        <svg {...common}>
          <path d="M3 8.5 6.5 12 13 4.5" />
        </svg>
      )
    case 'analysis':
      return (
        <svg {...common}>
          <path d="M2 13.5V2.5M2 13.5h12" />
          <path d="M4.6 10.8 7 7.6l2.4 1.8 3.2-4.6" />
        </svg>
      )
    case 'history':
      return (
        <svg {...common}>
          <path d="M2.2 8a5.8 5.8 0 1 0 1.7-4.1" />
          <path d="M2 2v2.6h2.6M8 5v3l2 1.4" />
        </svg>
      )
    case 'weapons':
      return (
        <svg {...common}>
          <path d="M1.5 6.5h11l1.5 1.5H8.5l-1 3.5H4.5l.8-3.5H1.5Z" />
          <path d="M9 8v2" />
        </svg>
      )
    case 'crosshair':
      return (
        <svg {...common}>
          <path d="M8 1.5v4M8 10.5v4M1.5 8h4M10.5 8h4" />
          <circle cx="8" cy="8" r=".6" />
        </svg>
      )
    case 'colors':
      return (
        <svg {...common}>
          <path d="M8 1.8c3 3.6 4.6 5.7 4.6 7.8a4.6 4.6 0 1 1-9.2 0c0-2.1 1.6-4.2 4.6-7.8Z" />
        </svg>
      )
    case 'angular':
      return (
        <svg {...common}>
          <path d="M2 13.5 13 3M2 13.5h11.5" />
          <path d="M7.5 13.5a5.5 5.5 0 0 0-1.6-3.9" />
        </svg>
      )
    case 'settings':
      return (
        <svg {...common}>
          <path d="M2 4.5h7M12 4.5h2M2 11.5h2M7 11.5h7" />
          <circle cx="10.5" cy="4.5" r="1.6" />
          <circle cx="5.5" cy="11.5" r="1.6" />
        </svg>
      )
    default:
      return (
        <svg {...common}>
          <rect x="2.5" y="2.5" width="11" height="11" rx="2" />
        </svg>
      )
  }
}

function BrandMark(): React.ReactElement {
  return (
    <svg className="shell-brand-mark" viewBox="0 0 28 28" width="28" height="28" aria-hidden="true">
      <circle cx="14" cy="14" r="9" fill="none" stroke="var(--text-1)" strokeWidth="1.5" />
      <path d="M14 1.5v6M14 20.5v6M1.5 14h6M20.5 14h6" stroke="var(--text-1)" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="14" cy="14" r="2.4" fill="var(--accent)" />
    </svg>
  )
}

function ShellNav({ view, onNavigate }: { view: View; onNavigate: (view: View) => void }): React.ReactElement {
  return (
    <aside className="shell-nav">
      <div className="shell-brand">
        <BrandMark />
        <div className="shell-brand-text">
          <span className="shell-brand-name">
            AimLab<em>·V</em>
          </span>
          <span className="shell-brand-sub">Sensitivity lab</span>
        </div>
      </div>
      <nav aria-label="Primary">
        {NAV_GROUPS.map((group) => (
          <div className="nav-group" key={group.label}>
            <span className="nav-group-label">{group.label}</span>
            {group.items.map((item) => (
              <button
                key={item.view}
                type="button"
                className={`nav-item${view === item.view ? ' is-active' : ''}`}
                aria-current={view === item.view ? 'page' : undefined}
                onClick={() => onNavigate(item.view)}
              >
                {view === item.view && (
                  // One marker that travels between rows: navigation reads as
                  // moving a pointer, not as two unrelated highlights.
                  <motion.span
                    layoutId="nav-marker"
                    className="nav-marker"
                    transition={{ type: 'spring', stiffness: 520, damping: 40, mass: 0.6 }}
                  />
                )}
                <NavIcon view={item.view} />
                <span className="nav-label">{item.label}</span>
                {item.key !== undefined && <span className="nav-key">{item.key}</span>}
              </button>
            ))}
          </div>
        ))}
      </nav>
      <div className="shell-foot">
        <span className="shell-foot-dot" aria-hidden="true" />
        <span>Local profile · v0.1.0</span>
      </div>
    </aside>
  )
}

/**
 * App shell. Home and the tool/review screens render inside a persistent
 * navigation shell; the Range and the stage runners are immersive and own the
 * whole window. The training viewport itself remains imperative (PART B 2):
 * each immersive screen renders its container and the viewport owns the canvas.
 */
export default function App(): React.ReactElement {
  const [view, setView] = useState<View>('home')
  const [storageNote, setStorageNote] = useState<string | null>(null)
  const [weaponNote, setWeaponNote] = useState<string | null>(null)
  const [crosshair, setCrosshair] = useState<CrosshairConfig>(DEFAULT_CROSSHAIR)

  // B10.3/B13 display preferences apply once at startup, regardless of
  // which screen first renders — not just when Settings is opened.
  useEffect(() => {
    applyUiPrefs(loadUiPrefs())
  }, [])

  useEffect(() => {
    if (view !== 'home') return
    void window.aimlab.getStorageMode().then((m) => {
      setStorageNote(m.fallbackReason ?? `Storage: ${m.storageMode}`)
    })
    // Phase 0 item 7: the main process re-checks the weapon data at startup
    // (non-blocking) and this is the visible "data age" indicator.
    void window.aimlab
      .getWeaponDataStatus()
      .then((r) => {
        const days = `${r.status.ageDays} day${r.status.ageDays === 1 ? '' : 's'} old`
        const base = `Weapon data: patch ${r.status.patch}, verified ${r.status.verifiedAt} (${days})`
        if (r.error !== null) {
          setWeaponNote(`${base} — automatic live re-check failed (${r.error}); stored data is in use`)
        } else if (r.needsReview) {
          setWeaponNote(`${base} — live source differs in ${r.diffs.length} value(s); manual review recommended`)
        } else if (r.fetched) {
          setWeaponNote(`${base} — re-verified against the live weapon data, no differences`)
        } else {
          setWeaponNote(base)
        }
      })
      .catch(() => {
        setWeaponNote('Weapon data: status unavailable')
      })
  }, [view])

  function changeCrosshair(config: CrosshairConfig): void {
    try {
      validateCrosshair(config)
    } catch {
      // Invalid mid-edit configs are shown by the editor; do not push them.
      return
    }
    setCrosshair(config)
  }

  const home = (): void => setView('home')

  // Immersive screens own the whole window.
  let immersive: React.ReactElement | null = null
  if (view === 'range') immersive = <RangeFlow crosshair={crosshair} onExit={home} />
  else if (view === 'stages') immersive = <StageFlow onExit={home} />
  else if (view === 'tracking') immersive = <TrackingFlow stage="stage3" onExit={home} />
  else if (view === 'stage4') immersive = <TrackingFlow stage="stage4" onExit={home} />
  else if (view === 'switching') immersive = <SwitchingFlow onExit={home} />
  else if (view === 'stage6' || view === 'stage7') immersive = <PeekFlow stage={view} onExit={home} />
  else if (view === 'trackfit') immersive = <TrackingFitFlow onExit={() => setView('finder')} onOpenFinder={() => setView('finder')} />
  else if (view === 'stage9') immersive = <AbFlow onExit={home} />
  // Motion honours both the OS setting and the in-app Reduce motion toggle.
  const reducedMotion = loadUiPrefs().reducedMotion ? 'always' : 'user'

  if (immersive !== null) {
    // The Range and Track fit render their own live scene behind their cards;
    // every other stage gets the shared 3D hall behind its intro.
    const backdrop = view !== 'range' && view !== 'trackfit'
    return (
      <MotionConfig reducedMotion={reducedMotion}>
        <main className="app app--immersive" key={view}>
          {backdrop && <RangeBackdrop />}
          {immersive}
        </main>
      </MotionConfig>
    )
  }

  let content: React.ReactElement
  if (view === 'stage0') {
    content = (
      <div className="page stage0">
        <div className="page-head">
          <div>
            <span className="page-eyebrow">Assess · Stage 0</span>
            <h1>Calibration</h1>
            <p>Lock DPI, verify raw input and prove the display scale before any measurement counts.</p>
          </div>
        </div>
        <Stage0Flow />
      </div>
    )
  } else if (view === 'settings') {
    content = (
      <SettingsFlow
        onOpenCrosshair={() => setView('crosshair')}
        onOpenColors={() => setView('colors')}
        onOpenHardware={() => setView('stage0')}
      />
    )
  } else if (view === 'finder') {
    content = <FinderFlow onNavigate={setView} />
  } else if (view === 'verdict') {
    content = <VerdictFlow />
  } else if (view === 'history') {
    content = <HistoryFlow />
  } else if (view === 'analysis') {
    content = <AnalysisFlow />
  } else if (view === 'weapons') {
    content = <WeaponsFlow />
  } else if (view === 'angular') {
    content = <AngularSizeFlow />
  } else if (view === 'colors') {
    content = <ColorCalibrationFlow crosshairHex={crosshairColor(crosshair)} />
  } else if (view === 'crosshair') {
    content = (
      <div className="page">
        <div className="page-head">
          <div>
            <span className="page-eyebrow">Tune</span>
            <h1>Crosshair</h1>
            <p>A fixed screen-centre element. Changes apply to the Range and every stage immediately.</p>
          </div>
        </div>
        <CrosshairEditor config={crosshair} onChange={changeCrosshair} />
      </div>
    )
  } else {
    content = <HomeScreen storageNote={storageNote} weaponNote={weaponNote} onNavigate={setView} />
  }

  return (
    <MotionConfig reducedMotion={reducedMotion}>
    <div className="shell">
      <ShellNav view={view} onNavigate={setView} />
      {/* Keyed by view so each page scrolls to the top and plays its entrance. */}
      <div className="shell-main" key={view}>
        {content}
      </div>
    </div>
    </MotionConfig>
  )
}
