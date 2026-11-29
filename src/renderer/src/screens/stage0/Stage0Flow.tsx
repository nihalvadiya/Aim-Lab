/**
 * Stage 0 calibration flow (PART B 3; screen spec B10.4.2: vertical
 * stepper, one task per screen, pass/fail state, "why this matters" line).
 *
 * Functional implementation for Milestone 4; the full design pass (B10)
 * lands at the UI milestone. Uses only the B10.3 tokens.
 *
 * Decision (recorded in docs/CHANGELOG.md): the CPI-audit capture runs
 * inside raw pointer lock (`unadjustedMovement: true`) so the counts are
 * the mouse's raw output — capturing under OS-adjusted input would measure
 * Windows pointer scaling, not the sensor, defeating the audit. If raw
 * input is unavailable the capture is refused (E8: never silently adjusted
 * for a measurement the audit exists to verify).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import GammaCheck from '../../GammaCheck'
import { countsFromDeltas, summarizeCpiAudit, type CpiAuditResult } from '../../../../../core/cpi'
import { expectedTickSeparationCm, pxPerCmFromMonitor, verifyViewportFov, type ViewportFovVerification } from '../../../../../core/display'
import {
  DEATHADDER_ESSENTIAL_DEFAULTS,
  buildStage0Completion,
  checklistComplete,
  confirmAutoItem,
  initialWindowsChecklist,
  validateHardwareProfile,
  type HardwareProfile,
  type Stage0Completion,
  type WindowsChecklistItem
} from '../../../../../core/stage0'
import { angleToPixels, H_FOV_DEG, vFovFromHFov } from '../../../../../core/sensitivity'

const STEP_TITLES = ['Hardware profile', 'CPI audit', 'Windows checklist', 'Display calibration', 'DPI lock'] as const

interface StepProps {
  onValid: () => void
  valid: boolean
}

function Why({ children }: { children: React.ReactNode }): React.ReactElement {
  return <p className="why">Why this matters: {children}</p>
}

function Verdict({ pass, children }: { pass: boolean; children: React.ReactNode }): React.ReactElement {
  return (
    <p className={pass ? 'verdict pass' : 'verdict fail'}>
      {pass ? 'PASS' : 'FAIL'} — {children}
    </p>
  )
}

// --- Step 1: hardware profile -------------------------------------------------

interface ProfileStepProps extends StepProps {
  profile: HardwareProfile
  setProfile: (p: HardwareProfile) => void
}

function num(value: string): number {
  return Number(value)
}

function ProfileStep({ profile, setProfile, onValid, valid }: ProfileStepProps): React.ReactElement {
  // The defaults are already valid — mark the step valid on mount so the
  // user can proceed without touching every field.
  useEffect(() => {
    try {
      validateHardwareProfile(profile)
      onValid()
    } catch {
      /* pre-filled defaults are expected to validate */
    }
  }, [])

  function set<K extends keyof HardwareProfile>(key: K, value: HardwareProfile[K]): void {
    const next = { ...profile, [key]: value }
    setProfile(next)
    try {
      validateHardwareProfile(next)
      onValid()
    } catch {
      /* invalid — parent clears validity via setProfile */
    }
  }

  function setMouse(key: 'nominalDpi' | 'pollingHz', value: number): void {
    let next = { ...profile, mouse: { ...profile.mouse, [key]: value } }
    // B3.1 has a single DPI field and B3.5 locks exactly that DPI: the
    // nominal DPI the CPI audit checks against IS the DPI the assessment
    // runs at. Keep the two representations of the one fact in sync.
    if (key === 'nominalDpi') next = { ...next, dpi: value }
    setProfile(next)
    try {
      validateHardwareProfile(next)
      onValid()
    } catch {
      /* invalid */
    }
  }

  return (
    <div>
      <h2>Hardware profile</h2>
      <Why>a wrong DPI or refresh rate poisons every downstream calculation.</Why>
      <fieldset>
        <legend>Mouse — pre-filled from verified data (source: Razer, verified 2026-11-17)</legend>
        <label>
          Model <input value={profile.mouse.model} readOnly />
        </label>
        <label>
          DPI (200–6400, integer){' '}
          <input
            type="number"
            min={200}
            max={6400}
            step={1}
            value={profile.mouse.nominalDpi}
            onChange={(e) => setMouse('nominalDpi', Math.trunc(num(e.target.value)))}
          />{' '}
          <span className="note">whether Synapse exposes every integer step is unverified — confirm the DPI Synapse actually shows (B1.2)</span>
        </label>
        <label>
          Polling rate (Hz){' '}
          <input type="number" min={100} max={8000} value={profile.mouse.pollingHz} onChange={(e) => setMouse('pollingHz', num(e.target.value))} />
        </label>
        <label>
          Sensor model <input value="unconfirmed" readOnly /> <span className="note">no logic depends on it</span>
        </label>
      </fieldset>
      <fieldset>
        <legend>Setup</legend>
        <label>
          Mouse pad size (cm){' '}
          <input
            type="number"
            value={profile.mousePadSizeCm ?? ''}
            onChange={(e) => set('mousePadSizeCm', e.target.value === '' ? null : num(e.target.value))}
          />
        </label>
        <label>
          Pad surface <input value={profile.mousePadSurface ?? ''} onChange={(e) => set('mousePadSurface', e.target.value || null)} />
        </label>
        <label>
          Grip style <input value={profile.gripStyle ?? ''} onChange={(e) => set('gripStyle', e.target.value || null)} />
        </label>
        <label>
          Monitor resolution{' '}
          <input
            type="number"
            value={profile.monitorResolutionWidthPx}
            onChange={(e) => set('monitorResolutionWidthPx', Math.trunc(num(e.target.value)))}
          />
          ×
          <input
            type="number"
            value={profile.monitorResolutionHeightPx}
            onChange={(e) => set('monitorResolutionHeightPx', Math.trunc(num(e.target.value)))}
          />
        </label>
        <label>
          Refresh rate (Hz) <input type="number" value={profile.monitorRefreshHz} onChange={(e) => set('monitorRefreshHz', num(e.target.value))} />
        </label>
        <label>
          Diagonal (inches) <input type="number" step={0.5} value={profile.monitorDiagonalInches} onChange={(e) => set('monitorDiagonalInches', num(e.target.value))} />
        </label>
        <label>
          Aspect ratio <input value={profile.aspectRatio} onChange={(e) => set('aspectRatio', e.target.value)} />
        </label>
        <label>
          Valorant runs{' '}
          <select value={profile.displayMode} onChange={(e) => set('displayMode', e.target.value as HardwareProfile['displayMode'])}>
            <option value="letterboxed">letterboxed</option>
            <option value="stretched">stretched</option>
          </select>
        </label>
      </fieldset>
      <fieldset>
        <legend>Current Valorant settings (for the “what changed” comparison later)</legend>
        <label>
          Current sensitivity{' '}
          <input type="number" step={0.001} value={profile.currentValorantSens} onChange={(e) => set('currentValorantSens', num(e.target.value))} />{' '}
          <span className="note">3-decimal limit — one-time note (B1.5): confirm the value in your Valorant client</span>
        </label>
        <label>
          ADS multiplier <input type="number" step={0.001} value={profile.currentAdsMult} onChange={(e) => set('currentAdsMult', num(e.target.value))} />
        </label>
        <label>
          Scoped multiplier <input type="number" step={0.001} value={profile.currentScopedMult} onChange={(e) => set('currentScopedMult', num(e.target.value))} />
        </label>
      </fieldset>
      {!valid && <Verdict pass={false}>fill every field above; DPI must be an integer 200–6400, sens at most 3 decimals</Verdict>}
    </div>
  )
}

// --- Step 2: CPI audit --------------------------------------------------------

interface CpiStepProps extends StepProps {
  profile: HardwareProfile
  audit: CpiAuditResult | null
  setAudit: (a: CpiAuditResult | null) => void
}

interface TrialDraft {
  counts: number
  cm: number | null
}

function CpiStep({ profile, audit, setAudit, onValid, valid }: CpiStepProps): React.ReactElement {
  const captureRef = useRef<{
    raf: number
    onMove: (e: Event) => void
    dx: number[]
    dy: number[]
  } | null>(null)
  const [capturing, setCapturing] = useState(false)
  const [liveCounts, setLiveCounts] = useState(0)
  const [trials, setTrials] = useState<TrialDraft[]>([])
  const [cmInput, setCmInput] = useState('20')
  const [rawWarning, setRawWarning] = useState<string | null>(null)

  const stopCapture = useCallback(() => {
    const cap = captureRef.current
    if (cap === null) return
    cancelAnimationFrame(cap.raf)
    document.removeEventListener('pointermove', cap.onMove)
    if (document.pointerLockElement !== null) document.exitPointerLock()
    const counts = countsFromDeltas(cap.dx, cap.dy, cap.dx.length)
    setCapturing(false)
    setLiveCounts(counts)
    setTrials((prev) => [...prev, { counts, cm: null }])
    captureRef.current = null
  }, [])

  const startCapture = useCallback(async () => {
    setRawWarning(null)
    try {
      await document.body.requestPointerLock({ unadjustedMovement: true })
    } catch (err) {
      setRawWarning(
        err instanceof DOMException && err.name === 'NotSupportedError'
          ? 'Raw input unavailable — the CPI audit needs the mouse’s true counts. Follow the Windows checklist (next step), then retry.'
          : 'Pointer lock failed; click Start again.'
      )
      return
    }
    const dx: number[] = []
    const dy: number[] = []
    const onMove = (e: Event): void => {
      const ev = e as PointerEvent
      const coalesced = ev.getCoalescedEvents()
      for (const c of coalesced) {
        dx.push(c.movementX)
        dy.push(c.movementY)
      }
      if (coalesced.length === 0) {
        dx.push(ev.movementX)
        dy.push(ev.movementY)
      }
    }
    document.addEventListener('pointermove', onMove)
    captureRef.current = { raf: 0, onMove, dx, dy }
    setCapturing(true)
    setLiveCounts(0)
  }, [])

  useEffect(() => {
    if (!capturing) return
    const cap = captureRef.current
    if (cap === null) return
    const tick = (): void => {
      setLiveCounts(countsFromDeltas(cap.dx, cap.dy, cap.dx.length))
      cap.raf = requestAnimationFrame(tick)
    }
    cap.raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(cap.raf)
    }
  }, [capturing])

  function finishTrial(): void {
    const pending = trials.find((t) => t.cm === null)
    if (pending === undefined) return
    const cm = num(cmInput)
    const next = trials.map((t) => (t === pending ? { ...t, cm } : t))
    setTrials(next)
    const done = next.filter((t) => t.cm !== null) as Array<{ counts: number; cm: number }>
    const result = summarizeCpiAudit(done, profile.mouse.nominalDpi)
    setAudit(result)
    if (done.length >= 3) onValid()
  }

  const canFinish = trials.some((t) => t.cm === null)

  return (
    <div>
      <h2>CPI audit</h2>
      <Why>manufacturers’ DPI is nominal; the audit replaces it with the sensor’s real counts-per-inch when it deviates more than 2%.</Why>
      <p className="note">
        Procedure: move the mouse against a physical ruler by the exact distance you enter below (e.g. 20 cm), then click to stop. Capture runs under
        raw pointer lock so OS pointer scaling cannot distort the counts. Repeat three times.
      </p>
      {rawWarning !== null && <Verdict pass={false}>{rawWarning}</Verdict>}
      {!capturing ? (
        <button type="button" onClick={() => void startCapture()}>
          Start capture {trials.length > 0 ? `(trial ${trials.filter((t) => t.cm !== null).length + 1})` : ''}
        </button>
      ) : (
        <button type="button" onClick={stopCapture}>
          Stop capture — {liveCounts} counts so far
        </button>
      )}
      <ol>
        {trials.map((t, i) => (
          <li key={i}>
            {t.counts} counts
            {t.cm === null ? (
              <>
                {' '}
                over <input type="number" step={0.1} value={cmInput} onChange={(e) => setCmInput(e.target.value)} /> cm{' '}
                <button type="button" onClick={finishTrial} disabled={!canFinish}>
                  Record
                </button>
              </>
            ) : (
              ` over ${t.cm} cm → ${t.counts / (t.cm / 2.54)} cpi`
            )}
          </li>
        ))}
      </ol>
      {audit !== null && (
        <div>
          <p>
            mean {audit.meanCpi.toFixed(1)} cpi, spread {audit.spreadCpi.toFixed(1)}, deviation {audit.deviationPercent.toFixed(2)}% vs nominal{' '}
            {profile.mouse.nominalDpi}
          </p>
          <Verdict pass={audit.useMeasuredCpi}>
            {audit.useMeasuredCpi
              ? `deviation exceeds 2% — all calculations will use the measured CPI (${audit.meanCpi.toFixed(1)})`
              : 'within tolerance — calculations keep the nominal DPI'}
          </Verdict>
        </div>
      )}
      {!valid && <Verdict pass={false}>record three trials to complete this step</Verdict>}
    </div>
  )
}

// --- Step 3: Windows checklist -------------------------------------------------

interface ChecklistStepProps extends StepProps {
  items: WindowsChecklistItem[]
  setItems: (items: WindowsChecklistItem[]) => void
}

function ChecklistStep({ items, setItems, onValid, valid }: ChecklistStepProps): React.ReactElement {
  function verifyRawInput(): void {
    void document.body.requestPointerLock({ unadjustedMovement: true }).then(
      () => {
        document.exitPointerLock()
        setItems(confirmAutoItem(items, 'raw-input-confirmed', 'unadjustedMovement pointer lock granted'))
        onValid()
      },
      () => {
        setItems(confirmAutoItem(items, 'raw-input-confirmed', 'not verifiable here — confirm manually'))
        onValid()
      }
    )
  }

  return (
    <div>
      <h2>Windows checklist</h2>
      <Why>OS pointer scaling must be neutralized or every measurement carries a hidden multiplier.</Why>
      <ul>
        {items.map((item) => (
          <li key={item.id}>
            <label>
              <input
                type="checkbox"
                checked={item.confirmed}
                disabled={item.mode === 'auto'}
                onChange={(e) => {
                  const next = items.map((i) => (i.id === item.id ? { ...i, confirmed: e.target.checked } : i))
                  setItems(next)
                  if (next.every((i) => i.confirmed)) onValid()
                }}
              />{' '}
              {item.label}
              {item.mode === 'auto' && item.autoEvidence !== null && <span className="note"> — verified: {item.autoEvidence}</span>}
            </label>
          </li>
        ))}
      </ul>
      <button type="button" onClick={verifyRawInput}>
        Verify raw input now (attempts raw pointer lock)
      </button>
      {!valid && <Verdict pass={false}>confirm every item — or run the raw-input verification above</Verdict>}
    </div>
  )
}

// --- Step 4: display calibration ----------------------------------------------

interface DisplayStepProps extends StepProps {
  profile: HardwareProfile
  verification: ViewportFovVerification | null
  setVerification: (v: ViewportFovVerification | null) => void
}

function DisplayStep({ profile, verification, setVerification, onValid, valid }: DisplayStepProps): React.ReactElement {
  const [pxPerCm, setPxPerCm] = useState<number | null>(null)
  const [measured, setMeasured] = useState('')
  const rulerRef = useRef<HTMLDivElement | null>(null)
  const rulerWidth = 600
  // Each tick sits at its exact projected position for i° — the tan
  // projection is superlinear, so equal spacings would accumulate error.
  const tickPositions = useMemo(() => {
    const ppc = pxPerCm
    if (ppc === null) return null
    return Array.from({ length: 21 }, (_, i) => angleToPixels(i, rulerWidth, H_FOV_DEG))
  }, [pxPerCm])

  function computePxPerCm(): void {
    const ppc = pxPerCmFromMonitor(profile.monitorResolutionWidthPx, profile.monitorResolutionHeightPx, profile.monitorDiagonalInches)
    setPxPerCm(ppc)
  }

  function checkMeasured(): void {
    const positions = tickPositions
    if (pxPerCm === null || positions === null) return
    // The user measures the spacing of the two centre ticks (0°→1°).
    const expectedCm = expectedTickSeparationCm(1, rulerWidth, H_FOV_DEG, pxPerCm)
    const v = verifyViewportFov(num(measured), expectedCm)
    setVerification(v)
    if (v.fovVerified) onValid()
  }

  const vFov = vFovFromHFov(H_FOV_DEG, profile.monitorResolutionWidthPx / profile.monitorResolutionHeightPx)
  // E9 (adds to B3.4): FOV behaviour at non-16:9 is unverified — show the
  // same visible flag the viewport HUD shows (±1% around 16:9).
  const aspect = profile.monitorResolutionWidthPx / profile.monitorResolutionHeightPx
  const fovUnverified = Math.abs(aspect - 16 / 9) / (16 / 9) > 0.01

  return (
    <div>
      <h2>Display calibration</h2>
      <Why>the app draws angles onto your screen; this checks the rendered angular scale really is 103° horizontal.</Why>
      <p>
        Aspect {profile.aspectRatio}, {profile.displayMode}. vFOV from 103° hFOV: <strong>{vFov.toFixed(2)}°</strong>
      </p>
      {fovUnverified && (
        <p className="verdict fail">WARN — FOV behaviour unverified at this aspect ratio (E9): the vFOV above assumes the verified 16:9 behaviour; cm/360 is unaffected</p>
      )}
      <button type="button" onClick={computePxPerCm} disabled={pxPerCm !== null}>
        {pxPerCm === null ? 'Compute screen scale from resolution + diagonal' : `screen scale: ${pxPerCm.toFixed(2)} px/cm`}
      </button>
      {tickPositions !== null && (
        <>
          <p className="note">Measure the distance between the two centre ticks (0° and 1°) with a ruler, on screen, and enter it in cm.</p>
          <div ref={rulerRef} style={{ position: 'relative', width: rulerWidth, height: 60, border: '1px solid var(--line)', background: 'var(--ink-800)' }}>
            {tickPositions.map((px, i) => (
              <div
                key={i}
                style={{
                  position: 'absolute',
                  left: `${px}px`,
                  top: 0,
                  width: 1,
                  height: i % 5 === 0 ? 40 : 20,
                  background: 'var(--accent)'
                }}
              />
            ))}
          </div>
          <label>
            Measured tick spacing (cm) <input type="number" step={0.01} value={measured} onChange={(e) => setMeasured(e.target.value)} />
          </label>{' '}
          <button type="button" onClick={checkMeasured} disabled={measured === ''}>
            Verify
          </button>
          {verification !== null && (
            <Verdict pass={verification.fovVerified}>
              measured {verification.measuredCm.toFixed(2)} cm vs expected {verification.expectedCm.toFixed(2)} cm ({verification.deviationPercent.toFixed(2)}%
              off) — {verification.fovVerified ? 'the viewport matches the assumed FOV' : 'check browser/OS zoom, resolution or diagonal and retry'}
            </Verdict>
          )}
        </>
      )}
      <GammaCheck />
      {!valid && <Verdict pass={false}>run the verification above; it passes within 2% of the expected spacing</Verdict>}
    </div>
  )
}

// --- Step 5: DPI lock ----------------------------------------------------------

interface LockStepProps {
  profile: HardwareProfile
  checklist: WindowsChecklistItem[]
  audit: CpiAuditResult | null
  displayCalibrationPassed: boolean
  onComplete: (completion: Stage0Completion) => void
  storageNote: string | null
}

function LockStep({ profile, checklist, audit, displayCalibrationPassed, onComplete, storageNote }: LockStepProps): React.ReactElement {
  const completion = useMemo(() => buildStage0Completion(profile, checklist, audit, displayCalibrationPassed), [profile, checklist, audit, displayCalibrationPassed])
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)

  async function finish(): Promise<void> {
    setSaving(true)
    try {
      await window.aimlab.saveStage0(completion)
      setSaved(true)
      onComplete(completion)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div>
      <h2>DPI lock</h2>
      <Why>the solver searches cm/360 (DPI-independent) and converts to your DPI only at the end; a mid-assessment DPI change invalidates the session.</Why>
      <p>
        DPI <strong>{profile.dpi}</strong> locks for the whole assessment.{' '}
        {audit !== null && audit.useMeasuredCpi && (
          <>
            Measured CPI <strong>{audit.meanCpi.toFixed(1)}</strong> replaces it in all calculations (deviation {audit.deviationPercent.toFixed(2)}%).
          </>
        )}
      </p>
      {storageNote !== null && <p className="note">{storageNote}</p>}
      <button type="button" onClick={() => void finish()} disabled={saving}>
        {saved ? 'Stage 0 saved' : saving ? 'Saving…' : 'Finish Stage 0 and lock DPI'}
      </button>
    </div>
  )
}

// --- the stepper ----------------------------------------------------------------

export default function Stage0Flow(): React.ReactElement {
  const [step, setStep] = useState(0)
  const [profile, setProfile] = useState<HardwareProfile>({
    mouse: { ...DEATHADDER_ESSENTIAL_DEFAULTS },
    dpi: 800,
    mousePadSizeCm: null,
    mousePadSurface: null,
    gripStyle: null,
    monitorResolutionWidthPx: 1920,
    monitorResolutionHeightPx: 1080,
    monitorRefreshHz: 144,
    monitorDiagonalInches: 24,
    aspectRatio: '16:9',
    displayMode: 'letterboxed',
    currentValorantSens: 0.35,
    currentAdsMult: 1,
    currentScopedMult: 1
  })
  const [stepValid, setStepValid] = useState<boolean[]>([false, false, false, false])
  const [audit, setAudit] = useState<CpiAuditResult | null>(null)
  const [checklist, setChecklist] = useState<WindowsChecklistItem[]>(initialWindowsChecklist())
  const [verification, setVerification] = useState<ViewportFovVerification | null>(null)
  const [completed, setCompleted] = useState<Stage0Completion | null>(null)
  const [storageNote, setStorageNote] = useState<string | null>(null)

  useEffect(() => {
    void window.aimlab.getStorageMode().then((m) => {
      setStorageNote(m.fallbackReason ?? `Storage: ${m.storageMode}`)
    })
    void window.aimlab.loadStage0().then((r) => {
      if (r.payload !== null) setStorageNote((prev) => `${prev ?? ''} · previous Stage 0 record loaded`)
    })
  }, [])

  function markValid(index: number): void {
    setStepValid((prev) => {
      const next = [...prev]
      next[index] = true
      return next
    })
  }

  return (
    <div className="stage0">
      <ol className="stepper">
        {STEP_TITLES.map((title, i) => (
          <li key={title} className={i === step ? 'current' : i < step ? 'done' : ''}>
            <button
              type="button"
              onClick={() => setStep(i)}
              disabled={i > 0 && !stepValid.slice(0, i).every(Boolean)}
            >
              {i + 1}. {title}
              {i < stepValid.length && stepValid[i] ? ' ✓' : ''}
            </button>
          </li>
        ))}
      </ol>
      {step === 0 && (
        <ProfileStep
          profile={profile}
          setProfile={(p) => {
            setProfile(p)
            setStepValid((prev) => [false, ...prev.slice(1)])
          }}
          valid={stepValid[0] ?? false}
          onValid={() => markValid(0)}
        />
      )}
      {step === 1 && <CpiStep profile={profile} audit={audit} setAudit={setAudit} valid={stepValid[1] ?? false} onValid={() => markValid(1)} />}
      {step === 2 && (
        <ChecklistStep
          items={checklist}
          setItems={(items) => {
            setChecklist(items)
            if (!checklistComplete(items)) setStepValid((prev) => [prev[0] ?? false, prev[1] ?? false, false, prev[3] ?? false])
          }}
          valid={stepValid[2] ?? false}
          onValid={() => markValid(2)}
        />
      )}
      {step === 3 && (
        <DisplayStep
          profile={profile}
          verification={verification}
          setVerification={setVerification}
          valid={stepValid[3] ?? false}
          onValid={() => markValid(3)}
        />
      )}
      {step === 4 && (
        <LockStep
          profile={profile}
          checklist={checklist}
          audit={audit}
          displayCalibrationPassed={verification?.fovVerified ?? false}
          storageNote={storageNote}
          onComplete={(c) => setCompleted(c)}
        />
      )}
      <div className="step-nav">
        <button type="button" onClick={() => setStep((s) => Math.max(0, s - 1))} disabled={step === 0}>
          Back
        </button>
        <button
          type="button"
          onClick={() => setStep((s) => Math.min(STEP_TITLES.length - 1, s + 1))}
          disabled={step < stepValid.length && !stepValid[step]}
        >
          Next
        </button>
      </div>
      {completed !== null && (
        <p className="status">
          Stage 0 complete. DPI {completed.profile.dpi} locked; effective CPI {completed.effectiveCpi.toFixed(1)}; checklist{' '}
          {completed.checklist.filter((c) => c.confirmed).length}/{completed.checklist.length} confirmed.
        </p>
      )}
    </div>
  )
}
