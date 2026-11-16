# PART A — PROCESS MANDATE (READ FIRST, OBEY THROUGHOUT)

This document has three parts. **PART A** (this part) governs how you work. **PART B** is the original master specification and is **immutable**. **PART C** is an addendum of corrections and additions found during a full audit; where PART C and PART B disagree on a specific item, PART C wins for that item only, and nothing else in PART B is overridden.

## A.1 Immutability and anti-context-rot rules (non-negotiable)
1. **Never edit, delete, summarize, reorder or "clean up" any text in PART B or PART C.** Do not shorten them, do not merge them, do not rewrite them in your own words. Save this entire document unchanged as `docs/PROMPT.md`, mark it read-only, and store its SHA-256 in `docs/PROMPT.sha256`. Before every milestone in PART B section 16, recompute the hash and abort with a clear message if it differs.
2. All new knowledge you discover goes **only** into new files: `docs/VERIFICATION_REPORT.md`, `docs/CHANGELOG.md`, `data/verified/*.json`. Changes are **additive**: append, never overwrite or remove. If a verified fact contradicts a PART B value, record it in the report and in the data file with source, URL, date and patch; do not touch the prompt.
3. **Re-read this whole document in full at the start of every milestone** (not a remembered summary of it). Maintain `docs/REQUIREMENTS_TRACE.md`: a table mapping every numbered section, sub-point, metric, stage, screen, test and feature in PART B and PART C to the file(s) and test(s) that implement it, with status `todo | done | verified`. Nothing may be dropped silently. At every milestone, the trace must show zero unmapped items.
4. Do not assume anything not stated here, and do not ignore anything that is stated here. If something is ambiguous, choose the most conservative reading, record the choice in `docs/CHANGELOG.md`, and continue. Do not ask the user questions.

## A.2 PHASE 0 — VERIFY EVERYTHING FROM THE INTERNET BEFORE WRITING ANY APPLICATION CODE
You must **independently re-verify every fact and every calculation in this document from current internet sources, using the latest data available today, before you build.** Do not trust the numbers in this document; they were gathered at one point in time from third-party sites and some conflict. Use web search/fetch tools. Prefer primary sources in this order: Riot Games official pages and patch notes, Razer official support pages, Chromium/W3C/MDN documentation, Anthropic documentation, then reputable community tools. Cross-check any figure against at least two independent sources and record disagreements instead of hiding them.

Produce `docs/VERIFICATION_REPORT.md` containing, for each item below: the claim in this document, what you found, source URL(s), retrieval date, game patch version where relevant, verdict (`confirmed | corrected | unresolved`), and the exact action taken. Also write machine-readable results to `data/verified/`.

Items you must verify (each one, no exceptions):
1. **Valorant yaw** (0.07°/count) for both horizontal and vertical axes, and that it is unchanged in the current patch.
2. **The cm/360, sens-from-cm, eDPI and degrees-per-count formulas.** Recompute them yourself in code and compare against at least two independent online calculators using several (DPI, sens) pairs, including the golden value 800 DPI × 0.35 = 46.65 cm/360.
3. **Valorant FOV behaviour:** horizontal 103° at 16:9, and exactly what Valorant does at other aspect ratios and when stretched/letterboxed (which FOV axis is locked). Resolve this, because vertical FOV derivation depends on it.
4. **In-game sensitivity input precision:** the number of decimal places the Valorant sensitivity field accepts, its minimum and maximum, and the same for the ADS and Scoped multipliers.
5. **ADS Sensitivity Multiplier and Scoped Sensitivity Multiplier:** that there are two separate settings (see PART C, E2), their ranges and defaults, which weapons use which, and the exact scaling formula Valorant applies at each zoom level. Use official Riot statements or reproducible measurements; if no authoritative formula exists, rely on the Scope Calibration Wizard described in PART B 1.5 and PART C E3 and say so in the report.
6. **Zoom levels per weapon** for Phantom, Vandal, Spectre, Ghost (does it have any zoom?), Operator, plus Marshal/Outlaw for completeness.
7. **Weapon stats in the current patch** for Phantom, Vandal, Spectre, Ghost, Operator: fire rate, magazine, reload, equip time, damage by body part and range breakpoints, first-shot accuracy and spread behaviour, movement inaccuracy, ADS fire-rate changes, scope-in times, run-speed multipliers, wall penetration. Use the official game-data endpoint (valorant-api.com) and Riot patch notes, and write the result with patch and date.
8. **Movement:** run speed, walk speed and counter-strafe/stop timing, in the current patch.
9. **Hitbox sizes** for the head and body and the practice-range bot, and how Valorant registers headshots (hit volumes, any head-level offsets). Record what is and isn't documented; if undocumented, keep the parametric file and the Angular Size Reference tool.
10. **Razer DeathAdder Essential:** DPI range and available steps in Razer Synapse, max IPS, max acceleration, polling rates, sensor model, whether any DPI settings are interpolated. Resolve the PAW3327/PMW3339 conflict if an authoritative source exists.
11. **Browser/Electron input behaviour:** `requestPointerLock({unadjustedMovement:true})` return type and error handling, permission requirements in the Electron version you pin, whether `mousemove` during pointer lock is frame-aligned, and whether `pointerrawupdate` and `getCoalescedEvents()` deliver every ~1 ms mouse sample while locked. Write and run a small measurement page that counts events per second at 1000 Hz polling and report the result. Choose the input path that actually delivers full-rate samples.
12. **Enemy highlight colours** available and their approximate values (see PART B 1.4).
13. **Anthropic API:** the current model identifiers, tool-use and structured-output syntax, and SDK usage in the documentation, before writing the LLM layer.
14. **Library versions:** pin current stable versions of Electron, Three.js, TypeScript, Vite, React, better-sqlite3 and the keychain library, and confirm they are mutually compatible.
15. **Every constant in PART B and PART C** (trial counts, thresholds, percentages) is a **starting default**, not a verified truth. Validate each by simulation (PART B section 15) and record any change in `docs/CHANGELOG.md` rather than editing this document.

**Gate:** application code may start only after the report exists and every item above has a verdict. If a verified fact contradicts the core math (items 1–3) so that the app could not give correct recommendations, stop and write a clear explanation in `docs/BLOCKER.md`; otherwise proceed, carrying every `corrected` value into the data files and every `unresolved` value into the UI as an `unverified` flag. Re-run Phase 0 verification of weapon data automatically when the app starts if the stored data is older than 30 days (non-blocking, with a visible "data age" indicator).

## A.3 Calculation audit (you must do this yourself, in code, before trusting any output)
Before building, create `tests/audit/` with an independent re-implementation of every formula in PART B and PART C, using high-precision arithmetic, and run it against the app's math module for at least 10,000 randomized (DPI, sensitivity, scoped multiplier, zoom, aspect ratio) cases plus the edge cases: DPI 200 and 6400, smallest and largest allowed sensitivity, all supported zoom levels. The build fails on any mismatch above 1e-9 relative error in pure math, and the report must state the maximum observed error.

## A.4 Precedence summary
PART A (process) > PART C (corrections, only for the items it names) > PART B (original specification). Everything in PART B that PART C does not explicitly name stays exactly as written.

---

# PART B — ORIGINAL MASTER SPECIFICATION (IMMUTABLE; DO NOT EDIT)

# MASTER BUILD PROMPT — "AIMLAB-V": Valorant Sensitivity Finder & Aim Diagnostic

> Paste everything below this line into your coding agent (Claude Code, Cursor, etc.). It is written to be executed top to bottom. Do not skip sections, do not substitute simpler alternatives, do not ask clarifying questions: every decision you need is made here. Where a fact could not be verified, the section says so and tells you exactly what to do instead of guessing.

---

## 0. ROLE AND MISSION

You are a principal engineer building a desktop aim-training and diagnostic application. Its single purpose: find the user's exact, personally optimal Valorant sensitivity, and diagnose flick, tracking and scoped-aim weaknesses with clinical precision, using a purpose-built training environment plus an LLM analyst that reasons over measured data.

The user is a Valorant player on a **Razer DeathAdder Essential** who mainly plays **Phantom, Vandal, Spectre, Ghost and Operator**. They want surgical flick accuracy (left flicks and right flicks that neither overshoot nor undershoot a head), a sensitivity recommendation they can type into Valorant with zero ambiguity, and a UI that is clean, fast and free of generic "AI-generated" styling.

### Non-negotiables (violating any of these is a failed build)
1. **Deterministic math is never done by the LLM.** All arithmetic, statistics and sensitivity conversions run in typed code. The LLM only interprets computed results and calls tools.
2. **Exactness of the sensitivity math.** The recommended in-game number must reproduce the recommended cm/360 to within the rounding Valorant allows, and the app must report that rounding error.
3. **Latency discipline.** Input handling and hit detection are independent of the render loop and never wait for a frame.
4. **Cosmetics never change physics.** Weapon skins are visual only. A test must prove hitboxes, fire rate, recoil and zoom are byte-identical across all skins.
5. **No invented facts.** Every number sourced from the game or the hardware carries `source`, `patch` and `verifiedAt` fields. Unknown values are marked `unverified` and surfaced in the UI, never silently assumed.
6. **UI quality is the priority.** Spend the largest share of effort on UI, interaction and motion. See sections 12 and 13.

---

## 1. VERIFIED FACTS, CONFLICTS, AND OPEN ITEMS

### 1.1 Valorant input math (verified from multiple independent sources)
- Valorant yaw = **0.07 degrees per mouse count at sensitivity 1.0**, fixed. Pitch uses the same value.
- `cm_per_360 = (360 × 2.54) / (DPI × sens × 0.07)`
- `sens = (360 × 2.54) / (DPI × 0.07 × cm_per_360)`
- `eDPI = DPI × sens` (only comparable inside Valorant; do not compare to other games without yaw ratio)
- `degrees_per_count = 0.07 × sens`
- Example check: 800 DPI × 0.35 = 280 eDPI → 46.65 cm/360. Use this as a unit-test golden value.
- Valorant horizontal FOV is fixed at **103°** (at 16:9). Derive vertical FOV: `vFOV = 2·atan(tan(hFOV/2) / aspect)`.
- Scoped weapons (Operator, Marshal, Outlaw) use a separate **Scoped Sensitivity Multiplier** (default 1.0). Zoom levels: Operator 2.5x and 5x; Marshal 2.5x; Phantom/Vandal alternate fire is 1.25x.

### 1.2 Razer DeathAdder Essential (Razer official specification)
- Optical sensor, **max 6400 DPI**, **220 IPS** max tracking speed, **30 G** max acceleration, **1000 Hz** polling (1 ms), 5 programmable buttons, 96 g, wired USB-A, single-colour green lighting.
- Settings (DPI, polling rate) are changed in Razer Synapse.
- **Conflicts the app must handle, not hide:**
  - Sensor model is listed as PAW3327 in one database and PMW3339 in another. Store as `sensorModel: "unconfirmed"`. Never branch logic on it.
  - One database lists minimum DPI as 100; the user specified **200–6400**. Implement the user's range exactly (integer DPI, 200 to 6400 inclusive). Whether Synapse exposes every integer step is unverified; flag it in the setup screen with a note to confirm the DPI Synapse actually shows.
  - A retailer claims 450 IPS and "no acceleration"; Razer states 220 IPS. Use **220 IPS** and warn the user if their measured peak flick speed approaches it (see 5.4).

### 1.3 Weapon seed data (UNVERIFIED against the current patch — sources disagree across patches)
Seed values found, with the conflicts you must resolve at build time by fetching the current official data (valorant-api.com weapons endpoint and Riot's patch notes), then writing the result into `weapons.json` with `patch` and `verifiedAt`:

| Weapon | Fire rate (rps) | Magazine | Head damage seen | Notes |
|---|---|---|---|---|
| Phantom | 11 (9.9 in 1.25x ADS) | 30 | 156 (close) / 140 / 124 by range | Range breakpoints reported as 0–15 m and as 0–20 m by different sources |
| Vandal | 9.25 | 25 | 156 in older sources, 160 in newer | One-shot head at all ranges in newer data |
| Spectre | ~13.33 | — | — | Full-auto SMG; verify all values |
| Ghost | 6.75 in most sources | 15 in some, 12 in others | 105 close range in older data | Sources conflict heavily; must verify |
| Operator | 0.75 | 5 | 255 | 2.5x / 5x zoom, scope-in and movement penalties must be verified |

Rule: if the fetch fails, ship the seed values flagged `unverified: true`, show an "Unverified weapon data" badge on that weapon, and have the LLM state this limitation whenever that weapon's results influence a recommendation.

### 1.4 Enemy highlight colours (verified)
Valorant offers four enemy highlight options: **Red (default), Purple (tritanopia), Yellow (deuteranopia), Yellow (protanopia)**. The exact in-game RGB values were not verified. Therefore build a **colour calibration tool** (section 12.6) that samples the real outline colour from a screenshot the user provides, and ship approximate defaults flagged `approximate`.

### 1.5 Open items you must resolve with a procedure, not a guess
- **Scoped sensitivity formula.** The exact scaling Valorant applies when scoped was not verified. Implement a pluggable `ScopeModel` interface with two selectable models:
  - Model A: effective degrees/count while scoped = `0.07 × sens × scopedMult × (tan(zoomFov/2) / tan(baseFov/2))` (angular-consistent scaling).
  - Model B: `0.07 × sens × scopedMult` (pure multiplier).
  Include a **Scope Calibration Wizard**: the user measures their actual in-game scoped distance for a known turn (instructions with a physical ruler on the mouse pad), enters it, and the app selects the model whose prediction fits within 1%, or fits a free scale factor if neither does. Persist the result. Operator recommendations are blocked until this wizard is complete.
- **Valorant decimal precision for sensitivity.** Assume the in-game field accepts up to 3 decimals, but make the app read this from a `valorant.config.json` constant and show a one-time "confirm in your client" note. All recommendations are rounded to that precision and report the resulting exact cm/360.
- **Head hitbox dimensions** are not publicly documented here. Define target hitboxes in a parametric file (`hitboxes.json`) with `unverified` flags and include the **Angular Size Reference tool**: the user can compare the simulated bot at stated distances against the Practice Range and adjust a single scale factor until it matches.

---

## 2. TECH STACK AND ARCHITECTURE (fixed)

- **Shell:** Electron (current stable) with Chromium flags `--disable-frame-rate-limit` and `--disable-gpu-vsync` available behind a setting, so the render loop can run uncapped or at refresh rate. Windows 10/11 is the primary target.
- **Language:** TypeScript (strict mode, no `any`), Vite, React for UI chrome only. **The training viewport is not React.**
- **Rendering engine:** Three.js on **WebGL2**, rendering the viewport to a single canvas. Use `desynchronized: true` context hint where supported. Instanced meshes, pre-allocated vectors, **zero allocations inside the frame and input loops** (verify with a heap-allocation test).
- **Input:** Pointer Lock with `requestPointerLock({ unadjustedMovement: true })` to receive **raw counts with no OS acceleration or pointer-speed scaling**. If unadjusted movement is unsupported, show a blocking warning and explain how to disable "Enhance pointer precision" and set Windows pointer speed to 6/11; do not proceed silently.
- **Threading:** Input timestamps and aggregation in the main thread's raw event handler; telemetry serialization, statistics and persistence in a Web Worker. Rendering never waits on the worker.
- **Storage:** local SQLite (better-sqlite3) via the main process. All data stays on the machine by default. Export to CSV and JSON.
- **Statistics:** implement in TypeScript with a tested library or hand-written, validated against reference values from SciPy (golden tests).
- **LLM:** Anthropic Claude API via the user's own API key, stored in the OS keychain (keytar). Model is a setting with a sensible default of a current Claude Sonnet-class model and an option for an Opus-class model for the final verdict. Use tool calling and JSON-schema-constrained final output.
- **Offline mode:** a rules-based analyst that emits the exact same schema, so the app is fully usable without the LLM and the LLM is an upgrade, not a dependency.

### 2.1 The three loops (this separation is mandatory)
1. **Input loop (event-driven, ~1000 Hz):** on every raw mouse event, immediately update yaw/pitch state: `yaw += dx × sens × 0.07`, `pitch -= dy × sens × 0.07` (clamp pitch). Append `{t, dx, dy, yaw, pitch}` to a preallocated ring buffer with `performance.now()` / event `timeStamp`.
2. **Hit loop (inside the click handler):** on `mousedown`, resolve the shot **analytically** (ray vs hitbox primitives) using the orientation state at that exact event, **not** the last rendered frame. Record result, error vector and timestamps. Rendering is purely a visualization of state.
3. **Render loop (rAF / uncapped):** read the latest state at the **start** of the frame (late latching), render, draw HUD. Report frame time p50/p99 in a debug HUD.

### 2.2 Latency budget and instrumentation
- Input event → state update: < 0.5 ms.
- Frame time p99 below 50% of the refresh interval; no dropped frames during trials.
- Show: refresh rate, FPS, frame-time p50/p99, input polling rate observed (events per second), and a warning if observed polling is below 800 Hz.
- Provide a **latency self-test screen** that measures event-to-frame-commit time and logs it. State clearly that this measures software latency, not photon latency.

---

## 3. HARDWARE AND SYSTEM CALIBRATION (Stage 0, mandatory before any scoring)

1. **Hardware profile form:** mouse (pre-filled DeathAdder Essential with the verified specs above), DPI (200–6400), polling rate, mouse pad size and surface type, grip style, monitor resolution, refresh rate, aspect ratio, whether Valorant runs stretched or letterboxed, current Valorant sensitivity and scoped multiplier.
2. **Counts-per-inch verification (CPI audit):** manufacturers' DPI is nominal. Procedure: user places the mouse against a physical ruler, moves a measured distance (e.g. 20 cm), the app reports raw counts received; compute the real CPI. Repeat three times, show the mean and spread. If real CPI deviates more than 2% from nominal, **all calculations use the measured CPI** and the UI says so.
3. **Windows checklist (verifiable where possible):** enhance pointer precision off, pointer speed 6/11, raw input confirmed, Synapse polling rate 1000 Hz, no Synapse "sensitivity stages" conflicts. Items the app cannot detect are shown as manual checkboxes the user must confirm.
4. **Display calibration:** confirm aspect ratio and compute vFOV from 103° hFOV. Provide a ruler overlay to verify the viewport matches the assumed FOV.
5. **Constant-DPI rule:** the app locks DPI for the whole assessment. Changing DPI mid-run invalidates the session and starts a new one. DPI is chosen at the start; the solver searches cm/360 (which is DPI-independent) and only then converts to the user's DPI and in-game sensitivity.

---

## 4. CORE MATH MODULE (build and test this first)

Create `core/sensitivity.ts` with pure functions and 100% branch coverage:
- `cmPer360(dpi, sens)`, `sensFromCm(dpi, cm)`, `edpi(dpi, sens)`, `degPerCount(sens)`
- `roundToValorantPrecision(sens)` returning `{ sens, exactCm, requestedCm, deltaCm, deltaPercent }`
- `bestDpiForTarget(cm360, dpiRange=[200,6400])`: enumerate every integer DPI, compute the sens that hits the target, round to Valorant precision, and rank by smallest cm/360 error; return the top candidates, preferring DPI values the user can set in Synapse. Explain trade-offs (higher DPI = finer counts; sensor behaviour at extreme DPI is unverified, so flag anything above 3200 as "verify smoothness on your sensor").
- `angleToPixels` and `pixelToAngle` using the verified FOV model.
- `scopedDegPerCount(model, zoom, sens, scopedMult)`.
- Property-based tests: round-tripping sens↔cm within precision; monotonicity; DPI×sens invariance at constant eDPI.

---

## 5. TRAINING SCENE, TARGETS AND PHYSICS

### 5.1 Scene
Neutral, high-contrast training room first (for clean measurement), then optional map-like backdrops (low-detail) to test visual distraction. FOV 103° horizontal. Crosshair editor matching Valorant's parameters (inner lines, outer lines, centre dot, outlines, gaps, thickness, opacity, colour presets plus custom hex). **Crosshair never moves relative to the screen centre.**

### 5.2 Targets
- Bot model with head, upper body, legs as analytic hitboxes defined in `hitboxes.json`.
- Target distances as selectable presets (close, mid, far) expressed in meters and shown as angular size (head diameter in degrees) in the HUD so results are comparable.
- Movement profiles: stationary, linear strafe (constant velocity), strafe with counter-strafe stops (Valorant's stop-and-shoot rhythm), random direction changes with reaction delay, peek-and-stop, jiggle peek.
- Movement speeds come from `movement.json` with sources and `unverified` flags. Run speed and walk speed values must be verified from current data.

### 5.3 Weapon behaviour model (per weapon, data-driven)
Each weapon in `weapons.json` defines: fire mode, fire rate, magazine, reload time, equip time, first-shot accuracy and spread model, movement inaccuracy, recoil pattern, damage by body part by range, headshot-lethality thresholds vs 0/25/50 shield, zoom factors and fire-rate-in-zoom, scope-in and unscope times, movement speed multiplier while equipped. The simulation must honour:
- **Phantom / Vandal:** full-auto, first-shot accuracy only when standing still (counter-strafe required), spread bloom while moving/firing, vertical recoil pull and horizontal drift pattern, 1.25x alt-fire.
- **Spectre:** high fire rate, lower damage, more forgiving spread, strong for movement; verify values.
- **Ghost:** semi-auto, tap timing, silenced; verify values.
- **Operator:** scoped shot, 5 rounds, long fire interval, **movement inaccuracy** (moving unscoped or scoped affects shot accuracy), scope-in delay, two zoom stages, quick-switch behaviour; flicks measured both scoped and unscoped.
Where recoil patterns are not verified, ship a clearly labelled **approximate** pattern and disable "spray control" scoring for that weapon until verified.

### 5.4 Sensor-limit guard
Compute peak instantaneous physical mouse speed in inches per second from raw counts and measured CPI. If it exceeds 80% of 220 IPS, show a gentle warning that the sensor may be saturating, and **exclude those trials** from the sensitivity solver (they corrupt the error estimate). Report how many were excluded.

---

## 6. STAGES (decided and specified)

Each stage has: purpose, trial structure, minimum valid trials, what is measured, what is concluded. Order is fixed so that early stages calibrate the later ones. A warm-up block (not scored) precedes Stage 1 in every session.

| # | Stage | Purpose | Structure |
|---|---|---|---|
| 0 | Hardware & calibration | Remove measurement error | Section 3 |
| 1 | Static flick ladder | Primary sensitivity signal | Target appears at angular offsets {10°, 20°, 35°, 55°, 80°, 110°} on both sides (L and R), randomized, small random pitch offset; head-size target; click to fire; ≥ 40 valid trials per direction per distance bucket |
| 2 | Micro-adjust & settle | Fine control near target | Target offsets {1°–6°}; small head-size targets; measures settle time and corrective submovements |
| 3 | Linear tracking | Smooth tracking | Constant-velocity strafes at 3 speeds, 3 distances; hold fire for fixed windows |
| 4 | Strafe-stop tracking | Valorant-realistic tracking | Counter-strafe patterns with stops; measures reversal handling and lag |
| 5 | Target switching | Transfer between enemies | 2–3 bots at spread angles; flick–settle–click then re-flick; measures transfer cost and re-acquisition |
| 6 | Peek-flick (corner) | Realistic engagement | Enemy appears at head height from a corner with a reaction delay; counter-strafe then shoot; per weapon (Phantom, Vandal, Spectre, Ghost) |
| 7 | Scoped flick (Operator) | Scoped sensitivity | Requires Scope Calibration; flicks at 2.5x and 5x; one-shot head requirement; scope-in timing; quick-scope variants |
| 8 | Spray transfer | Recoil management | Per weapon with verified pattern only |
| 9 | Blind A/B sensitivity validation | Kill order and practice effects | After a candidate sens is computed, run counterbalanced blocks of candidate vs baseline (the user cannot see which is which), then analyze |
| 10 | Verdict | LLM + solver output | Section 8 and 9 |

Trial design rules:
- Randomize order within blocks; counterbalance left/right and near/far across blocks.
- Never repeat the same target position twice in a row.
- Show **no feedback numbers during a trial**; show them only after the block.
- Fatigue guard: cap a block at ~90 seconds and a session at a user-set limit (default 25 minutes), with skippable break screens; flag degraded performance within a session (rising error variance) and discount late-session trials.

---

## 7. METRICS AND TERMINOLOGY

Record every input event for every trial (ring buffer flushed to the worker), then derive:

**Per flick trial**
- `intendedAngle` (signed, target centre relative to crosshair at spawn), `reactionTime`, `timeToFirstArrival` (first time within 2× target radius), `timeToClick`.
- `endpointError` at click: signed horizontal and vertical error in degrees and in **target-radius units** (so "0 = dead centre of head, ±1 = edge of head").
- `peakOvershoot` (degrees beyond the target along the flick direction), `undershoot` (final arrival short of target).
- `submovementCount` (corrective movements after the ballistic phase, from velocity-profile analysis), `ballisticError` (error at end of the first ballistic phase, before corrections — this is the sensitivity-diagnostic quantity), `settleTime`, `pathEfficiency`, `axisDrift` (vertical error vs horizontal travel, indicates mouse-angle/pad/grip skew).
- `hit`, `headshot`, `bodyshot`, `miss`.

**Per tracking trial:** time-on-target %, mean and RMS angular error, phase lag from cross-correlation, reversal overshoot, jerk-based smoothness, jitter in tremor band.

**Terminology the UI and LLM must use (consistent, correct, and never mixed):**
- **Overflick / overshoot**: crosshair passes the target in the direction of motion.
- **Underflick / undershoot**: crosshair stops before the target.
- **Left-flick bias / right-flick bias**: signed mean ballistic error for each direction with a 95% confidence interval.
- **Over-correction**: a corrective submovement larger than the remaining error.
- **Axis drift**: unintended vertical error scaling with horizontal travel.
- **Lag**: tracking phase delay behind the target.
- **Scale error (gain)**: ballistic error that grows proportionally with flick distance — sensitivity-related.
- **Offset error**: constant error regardless of distance — not sensitivity (habit, crosshair placement, grip, latency).

A bias is only declared when n ≥ 30 and the 95% CI excludes zero; otherwise the verdict is "no reliable bias" and the UI says how many more trials would resolve it.

---

## 8. THE SENSITIVITY SOLVER (deterministic, runs before the LLM)

1. **Gain estimation.** For each direction (L/R) and each distance bucket, fit `ballisticError ≈ offset + gain_error × intendedAngle` by robust regression (Huber or Theil–Sen). Pooled `gain_error > 0` with CI excluding 0 means overflick tendency (sensitivity too fast for this player's motor calibration); `< 0` means underflick (too slow). A significant `offset` with insignificant gain indicates a non-sensitivity cause.
2. **Candidate update.** `candidate_cm360 = current_cm360 × (1 + gain_error)` (sign convention documented in code and tested), damped by 0.5 for the first update to avoid oscillation. Convert with section 4 to DPI and sens and report rounding error.
3. **Bracketing search.** Run Stage 1 at the current sens, at a faster and a slower sens (±15% cm/360 by default), re-fit, and locate the sens where signed gain error crosses zero, then pick the point minimizing a composite: `headshot_rate`, `|ballisticError|`, `submovementCount`, `timeToClick`, with weights stored in config and shown to the user.
4. **Separate solvers** for: hipfire/rifles, and scoped (via the ScopeModel). Spectre/Ghost/rifle results are pooled for base sens; Operator informs scoped multiplier only. Never let one weapon's scoped data alter hipfire sens.
5. **Blind A/B validation (Stage 9).** The recommendation is confirmed only if the candidate beats baseline on the composite with CI support across counterbalanced blocks. Otherwise the solver reports "inconclusive", proposes the next experiment, and keeps the baseline.
6. **Convergence criterion.** Done when two consecutive solver updates differ by < 1.5% cm/360 and the A/B test supports the candidate.
7. **Output contract (`Recommendation` object):** `{ dpi, sens, edpi, exactCm360, requestedCm360, roundingDeltaCm, scopedMult, scopeModel, confidence: "high|medium|low", evidenceMetrics: [...], limitations: [...], nextSteps: [...] }`.

---

## 9. THE LLM ANALYST (the core of the product)

### 9.1 Responsibilities
Understand the player's declared goals and knowledge level, read the computed metrics, explain what the data shows in plain language with the correct terminology (section 7), identify causes, choose what to test next, and deliver the final sensitivity verdict with its reasoning. It must be able to say "I need more data" and name the exact stage and trial count.

### 9.2 Tools exposed to the LLM (all deterministic code)
`get_session_summary`, `get_stage_metrics(stage)`, `get_directional_bias(direction, distance)`, `run_solver_update()`, `compute_sens(dpi, cm360)`, `best_dpi_candidates(cm360)`, `get_weapon_spec(weapon)`, `get_hardware_profile()`, `get_trial_replay(id)`, `compare_sessions(a, b)`.

### 9.3 System prompt (use this verbatim, then append the player profile)
```
You are the analyst inside a Valorant aim-training application. You reason over measured data supplied by tools. You never perform arithmetic or statistics yourself: every number you state must come from a tool result, and you cite the metric id beside it. Use the application's terminology exactly: overflick, underflick, left-flick bias, right-flick bias, scale error (gain), offset error, axis drift, lag, over-correction. A bias is only a finding if the tool reports n >= 30 and a confidence interval excluding zero; otherwise say there is no reliable bias and request the specific additional trials needed. Distinguish sensitivity causes (scale error that grows with flick distance) from non-sensitivity causes (constant offset, axis drift, grip, crosshair placement, fatigue, latency). Never claim certainty beyond the confidence level in the Recommendation object. If a weapon's data is flagged unverified, say so whenever it affects advice. Never recommend a sensitivity that has not passed the blind A/B validation; if validation is missing, recommend running it. Every recommendation includes DPI, in-game sensitivity, exact cm/360 after rounding, and the rounding difference. When the player asks "why", explain with the evidence, in short plain sentences, without jargon beyond the terms above. Do not flatter. Do not invent hardware or game facts.
```

### 9.4 Output schema
Use constrained JSON: `{ headline, findings[{metricId, text, severity}], diagnosis[{cause, type: "sensitivity|technique|hardware|fatigue|data", evidence}], corrections[{action, why, howToPractice, expectedEffect}], recommendation: Recommendation|null, requestedData[{stage, trials, reason}] }`. The UI renders this schema; it never renders raw LLM prose outside it.

### 9.5 Corrections the system must be able to produce
Mapped from findings, each with a how-to-practice drill: consistent right-flick overflick → "reduce cm/360 speed or add deliberate deceleration; run Stage 1 right-side ladder"; left-flick underflick → "increase speed or commit earlier; check mouse-pad edge or arm anchoring"; asymmetric L/R bias → "check mouse angle, wrist vs arm contribution, pad position; run bilateral ladder"; axis drift → "adjust mouse angle/pad; check grip"; excessive submovements at short range → "micro-adjust drills at Stage 2"; tracking lag → "slower, smoother tracking drills"; scoped overflick only → "adjust scoped multiplier after calibration".

---

## 10. UI/UX — DESIGN SYSTEM (highest-priority section)

### 10.1 Anti-slop rules (strict)
- No purple-to-blue gradients, no glassmorphism, no glow-everywhere, no emoji, no stock "AI" iconography, no centred hero with three feature cards, no decorative blobs, no rainbow charts, no drop-shadow stacks, no rounded-card-for-everything layouts.
- Every element earns its place by carrying information or enabling action. Use a strict 8px grid, one corner radius scale (0, 2, 6), hairline borders, flat surfaces, and typography that does the hierarchy work.
- Copy is short, concrete, in sentence case. No exclamation marks, no filler ("Let's get started!"). Numbers always have units.

### 10.2 Typography
- Headings and big numerals: **Barlow Condensed** (600/700), tabular figures.
- Body/UI: **IBM Plex Sans** (400/500).
- Data and codes: **JetBrains Mono** (tabular numerals for every metric).
- Scale: 12 / 14 / 16 / 20 / 28 / 44 px. Line height 1.4 body, 1.1 headings. Contrast ≥ 7:1 for body text on surfaces, ≥ 4.5:1 for secondary.

### 10.3 Colour (Valorant is a game of colour: functional, accessible, never decorative)
| Token | Hex | Use |
|---|---|---|
| ink-950 | #0A0D12 | App background |
| ink-900 | #10151C | Panels |
| ink-800 | #171E28 | Raised elements |
| line | #232C39 | Hairlines |
| text-1 | #E8ECF2 | Primary text |
| text-2 | #98A3B3 | Secondary text |
| accent | #3DD6C6 | Primary action, focus ring |
| signal-hit | #3DDC84 | Hit, on target |
| signal-over | #FFB020 | Overflick / overshoot |
| signal-under | #4DA3FF | Underflick / undershoot |
| signal-miss | #FF4D5E | Miss, error |
- Overflick (amber) and underflick (blue) are chosen to stay distinguishable under deuteranopia and protanopia; **every colour-coded signal also carries a shape and a text label** (▲ over, ▼ under, with words), so colour is never the only channel.
- Enemy colours in the 3D viewport: Red (default), Purple, Yellow (deuteranopia), Yellow (protanopia), with the approximate defaults flagged and replaced by the **Colour Calibration tool**: user supplies an in-game screenshot, selects the outline, the app samples it and stores exact values. The tool also checks contrast of the chosen enemy colour against the selected backdrop and the user's crosshair colour, and warns if contrast ratio is below 3:1.
- Dark theme only at launch; support a high-contrast mode and a reduced-saturation mode. Provide a monitor-gamma check image in setup.

### 10.4 Screens (each fully specified in code)
1. **Home / session start:** last verdict at a glance (sens, confidence), "Resume" and "New assessment" as the only two primary actions, small system health strip (polling Hz, FPS, raw input status).
2. **Setup (Stage 0):** a vertical stepper, one task per screen, each with a clear pass/fail state and an unobtrusive "why this matters" line.
3. **Training viewport:** full-bleed canvas. HUD limited to: crosshair, trial counter, thin progress rail, optional frame-time readout. No panels, no animation during active trials.
4. **Block result card (between blocks):** a hit/miss count, a **flick scatter plot** (endpoint error in target-radius units with a circle for the head), L/R bias indicators with CI whiskers, and one-line interpretation. Dismiss with a single key.
5. **Analysis view:** direction bias chart (L vs R), gain-error vs distance regression plot, tracking time-on-target timeline, a trial replay scrubber showing the crosshair path against the target path (the most useful debugging view).
6. **Verdict screen:** the recommendation as one large block: DPI, in-game sensitivity, cm/360, scoped multiplier, with a copy button for each value and a "what changed vs your current setup" line; below, confidence, evidence list, limitations, next steps.
7. **Weapons & skins:** per-weapon preview with a rotation viewer, spec panel with a "verified / unverified" badge, skin picker.
8. **History:** sessions list, trend lines for key metrics, compare two sessions.
9. **Settings:** hardware, display, crosshair, colours, LLM key and model, data export/delete, advanced render options.

### 10.5 Interaction rules (so the user is never bored, frustrated or annoyed)
- A session start-to-first-trial time under 10 seconds for returning users; calibration is never repeated unless something changed.
- Every block ends with something useful in under 3 seconds of reading; no walls of text.
- Failure states are informative, never punishing: no red full-screen flashes, no "FAILED" language; misses are shown as data.
- Progress is always visible (stage x of 10, trials remaining, estimated minutes).
- Pause on `Esc`, resume without losing the trial; skip any stage; save automatically after every block; crash-safe recovery.
- Variety within rigor: randomized backdrops and target profiles, short blocks, periodic "personal best" markers for effort-agnostic metrics (settle time, bias magnitude), with no streak-guilt mechanics.
- Keyboard-first: all non-aim actions reachable by keyboard, with visible shortcuts.
- Honour OS reduced-motion preference.

---

## 11. WEAPON SKINS (visual only)

- Skin system is **data-driven**: `skins/<weapon>/<skinId>.json` defines material slots (albedo, metalness, roughness, emissive), palette, optional animated material parameters, and optional alternate mesh parts. The weapon's physics is defined only in `weapons.json`.
- Copy or recreate Riot Games' skin artwork, names, or models.eg: Primodium, Kuronami, Singularity, Phaseguard etc (at least 6 per weapon for Phantom, Vandal, Spectre, Ghost, Operator)
- Viewmodel and in-world weapon share the same material pipeline. A single "Viewmodel visibility" setting (full / reduced / hidden) is provided, because viewmodel bulk can occlude targets; viewmodel never affects hit detection.
- **Physics-isolation test (blocking):** hash the effective physics config for every (weapon, skin) pair and assert all skins of the same weapon produce identical hashes, identical hitboxes, identical fire timing, identical zoom values.
- Rotation viewer with free orbit, lighting presets, and an "in-scene" preview.

---

## 12. VISUAL AND RENDER QUALITY

12.1 Targets and weapon models: clean geometry, consistent scale, matte-first materials so targets read instantly. Avoid bloom and heavy post effects in the viewport; if offered, they are off by default and never active in scored stages.
12.2 Anti-aliasing: MSAA 4x default, option for off. No temporal smoothing that adds latency.
12.3 Motion blur, camera shake and view bob: off, not offered in scored stages.
12.4 Hit feedback: a 60 ms localized flash and a short, low-latency audio cue (WebAudio, pre-decoded buffers, no streaming). Headshot, bodyshot and miss each have a distinct sound; all adjustable and mutable.
12.5 Tracer/hit-marker toggles. 12.6 Colour calibration tool as specified in 10.3.

---

## 13. MOTION GRAPHICS

- **Use Rive (or Lottie) for embedded motion graphics** only in non-training contexts: onboarding, stage transitions, the CPI-audit instruction animations (showing the mouse moving along a ruler), the verdict reveal, and loading states.
- UI micro-motion via CSS/WAAPI, 120–220 ms, ease-out for entrances and ease-in for exits; transitions animate transform/opacity only.
- **No motion graphics in the training viewport or during any scored trial.** No frame of the main render loop is shared with motion assets (isolated canvases, `will-change` only where needed, paused when not visible).
- Verdict reveal: a restrained sequence (numbers count into place with tabular figures, the cm/360 line draws in), under 1.2 seconds, skippable.
- Provide a "Reduce motion" setting that disables all non-essential animation.

---

## 14. FEATURES I ADDED BEYOND THE BRIEF (kept because the product needs them to be accurate)

1. **CPI audit** with measured counts-per-inch, because nominal DPI is not exact.
2. **Raw input enforcement** (unadjusted pointer lock) and a pointer/acceleration checklist.
3. **Sensor-saturation guard** against the 220 IPS limit with trial exclusion.
4. **Blind A/B validation** to defeat practice and expectation effects.
5. **Fatigue modelling** and session caps.
6. **Offset vs scale error separation**, so non-sensitivity problems are not blamed on sensitivity.
7. **Axis-drift detection** (mouse angle/pad/grip skew).
8. **Scope Calibration Wizard** and pluggable ScopeModel (because the scoped formula was not verifiable).
9. **Angular Size Reference tool** and **Colour Calibration tool** (because hitbox dimensions and exact outline colours were not verifiable).
10. **Data provenance flags** (`verified/unverified`, patch, date) surfaced in UI.
11. **Offline rules-based analyst** with identical schema.
12. **Trial replay scrubber**, CSV/JSON export, full session history with comparison.
13. **Latency self-test and frame-time HUD.**
14. **Accessibility:** colour-blind-safe signals with shape+text redundancy, high-contrast mode, reduced motion, keyboard-first operation.
15. **Per-weapon profiles** and "sens consistency" report (does the recommended base sens hold across Phantom, Vandal, Spectre, Ghost?).
16. **Crash-safe autosave**, local-only data by default, secure key storage.

---

## 15. TESTING AND ACCEPTANCE

Blocking tests (CI fails if any fails):
- **Math goldens:** 800 DPI × 0.35 → 46.65 cm/360 (±0.01); round-trip sens↔cm; DPI×sens invariance; rounding delta reported correctly for every DPI in 200–6400.
- **Input determinism:** replaying a recorded event stream produces bit-identical orientation at every event.
- **Hit-test correctness:** analytic ray-vs-hitbox tests with edge cases at hitbox boundaries; click resolves against the orientation at the click event, not the last frame.
- **Zero-allocation loop test:** no heap growth in a 60-second synthetic run of input + render.
- **Physics isolation across skins** (section 11).
- **Statistics goldens** versus SciPy reference values; solver converges on synthetic players with known gain error (inject a known +8% overflick; solver must recover it within ±2%).
- **LLM contract tests:** output validates against the schema; no number in the output that is absent from tool results; refuses to recommend without A/B validation; correct terminology.
- **Accessibility checks:** contrast ratios, keyboard-only walkthrough, reduced-motion behaviour.
- **Visual regression** snapshots of every screen at 1920×1080 and 2560×1440.

Definition of done: all tests pass; a full assessment completes in ≤ 35 minutes; the Verdict screen outputs a Recommendation object with exact cm/360 after rounding; every unverified datum is visibly flagged.

---

## 16. BUILD ORDER

1. Repo, tooling, strict TypeScript, CI with the blocking tests.
2. `core/sensitivity.ts` and its tests.
3. Raw input + the three-loop architecture + latency HUD.
4. Stage 0 calibration (CPI audit, checklist, display).
5. Scene, targets, hit-testing, crosshair editor.
6. Weapon data model, data-fetch/verification pipeline, weapon behaviours.
7. Stages 1–2 with full metrics, then the deterministic solver.
8. Stages 3–8.
9. Blind A/B stage and Recommendation object.
10. LLM analyst (tools, prompt, schema, offline fallback).
11. UI system, all screens, motion graphics, colour calibration.
12. Skins system with original skins and the physics-isolation test.
13. Polish, performance profiling, acceptance run.

Report progress after each numbered step with what was built, what was verified, and every `unverified` datum still outstanding.

# PART C — AUDIT ADDENDUM (CORRECTIONS AND ADDITIONS; APPLIES ON TOP OF PART B)

Every item below was found during an audit of PART B: each number was recomputed in code and re-checked against current web sources. Items are numbered E1–E16. Each names the PART B location it modifies and says what is replaced or added. Nothing else in PART B is changed. All values marked "re-verify" must pass Phase 0 (A.2) before use.

## E1. Wrong section reference (PART B section 0, non-negotiable 6)
It says "See sections 12 and 13". The UI design system is **section 10**, interaction rules are **10.5**, render quality is **12**, and motion is **13**. Read it as "See sections 10, 12 and 13."

## E2. Two separate multipliers, and corrected zoom levels (replaces the zoom sentence in PART B 1.1)
Valorant has **two** relevant settings, not one: an **ADS Sensitivity Multiplier** (for scope-less zoomed weapons such as Phantom and Vandal) and a **Scoped Sensitivity Multiplier** (for sniper scopes). PART B 1.1 named only the scoped one. Implement both, each with its own value, its own wizard (E3), its own solver (PART B 8.4) and its own place in the `Recommendation` object (`adsMult`, `scopedMult`).
Zoom levels seen in the latest source (re-verify each in Phase 0):

| Zoom | Weapons | Setting |
|---|---|---|
| 1.15x | Stinger, Spectre, Ares, Odin | ADS multiplier |
| 1.25x | Bulldog, Phantom, Vandal | ADS multiplier |
| 1.5x | Guardian, Headhunter | ADS multiplier |
| 2.5x | Operator (first zoom), Tour de Force | Scoped multiplier |
| 3.5x | Marshal, Outlaw | Scoped multiplier |
| 5x | Operator (second zoom) | Scoped multiplier |

This **replaces** "Marshal 2.5x" in PART B 1.1 (the newer source says 3.5x) and adds Spectre at 1.15x. Whether Ghost has any zoom is unresolved: verify, and if none, remove ADS from its behaviour model. Because Phantom, Vandal and Spectre use the ADS multiplier, the app must offer ADS stages for them (hold-ADS tracking and ADS flicks), since the ADS multiplier cannot be recommended without measuring ADS aim.

## E3. ScopeModel refinement (extends PART B 1.5; Models A and B stay)
The latest source says the multiplier is applied **on top of Valorant's FOV-based scaling**, with zoomed FOV equal to 103° divided by the zoom factor as an angle (82.4° at 1.25x, 20.6° at 5x). That favours Model A. Use `zoomFov = 103° / zoom` (re-verify) in Model A: `scale(zoom) = tan(zoomFov/2) / tan(103°/2)`. Reference values computed for unit tests (to 4 decimals): 1.15x → 0.7894, 1.25x → 0.6964, 1.5x → 0.5433, 2.5x → 0.2990, 3.5x → 0.2089, 5x → 0.1446. For comparison, naive `1/zoom` gives 0.8696, 0.8000, 0.6667, 0.4000, 0.2857, 0.2000; the two differ substantially, so a wrong choice is a large error and the wizard must decide.
Add **Model C**: `0.07 × sens × mult × k_zoom`, with `k_zoom` fitted per zoom level from the user's measurements, used when neither A nor B fits within 1%. The wizard runs separately for the ADS multiplier and the Scoped multiplier, per zoom level, and records measured vs predicted distance. The recommendation for either multiplier is blocked until its wizard passes.
Also implement the conversion rule seen in the source for keeping scoped feel when only base sensitivity changes: `newMult = oldSens × oldMult / newSens` (verify against measurement; it holds if scoped degrees/count is proportional to `sens × mult`). Surface it as "keep my scoped feel" when the base sensitivity is changed.

## E4. Weapon seed values (updates the PART B 1.3 table; all are re-verify)
The latest page found (2026, patch not stated, values for the first range band) lists:

| Weapon | Fire rate | Magazine | Head | Body | Legs | Range band |
|---|---|---|---|---|---|---|
| Phantom | 11 | 30 | 156 | 39 | 33 | 0–20 m |
| Vandal | 9.75 | 25 | 160 | 40 | 34 | 0–50 m |
| Spectre | 13.33 | 30 | 78 | 26 | 22 | 0–15 m |
| Ghost | 6.75 | 13 | 105 | 30 | 26 | 0–30 m |
| Operator | 0.6 | 5 | 255 | 150 | 120 | 0–50 m |

Conflicts with PART B 1.3 the builder must resolve in Phase 0: Vandal fire rate 9.25 vs 9.75; Ghost magazine 15 / 12 / 13; Operator fire rate 0.75 vs 0.6; Phantom range band 0–15 m vs 0–20 m, and the falloff breakpoints for Phantom and Spectre. Fire-rate numbers must be treated as rounds per second unless the source defines otherwise. Record the resolved value, patch and date.

## E5. Sensitivity precision and angular quantization (adds to PART B section 4)
- Two different limits exist and must not be confused. **Rounding limit:** the sensitivity field has finite decimals. Worst-case relative cm/360 error from rounding to 3 decimals is `0.0005 / sens`: 0.143% at 0.35, 0.25% at 0.20, 0.50% at 0.10; at 2 decimals it is 10× worse (1.43% at 0.35). **Quantization limit:** one count rotates `0.07 × sens` degrees (0.0245° per count at 0.35). Report both on the Verdict screen.
- Therefore `bestDpiForTarget` must rank candidates by actual post-rounding cm/360 error first, then prefer candidates whose sensitivity lands higher (smaller relative rounding error), then prefer common DPI values. Worked example for tests: target 40 cm/360 at 800 DPI gives exact sens 0.40821; rounded to 3 decimals = 0.408 → 40.021 cm (+0.021 cm, +0.05%); to 2 decimals = 0.41 → 39.826 cm (−0.174 cm).
- If the verified field precision is 2 decimals or fewer, the DPI search becomes the only way to approach the target, and the UI must say so.

## E6. Solver sign convention and regression definition (clarifies PART B 8.1–8.2)
- Define `flickDir = +1` for right, `−1` for left, `mag = |intendedAngle|`.
- Define **signed ballistic error along the flick direction**: `eAlong = flickDir × (ballisticEndAngle − targetCenterAngle)`; `eAlong > 0` is overflick, `< 0` is underflick, identically for left and right. Define a separate signed `eLateral` (vertical) for axis drift.
- Fit per direction: `eAlong = offset + gain × mag` (robust regression). A pooled gain of 0.08 means the ballistic phase travels 8% farther than intended; the candidate becomes `cm360_new = cm360_old × (1 + gain)` (verified numerically: residual gain becomes exactly 1.000). Because the human adapts to the new setting, apply the 0.5 damping on the first update and iterate as in PART B 8.
- Report left and right gains separately with 95% CIs; if they differ significantly, flag technique asymmetry (do not average away a real left/right difference into one sensitivity change).

## E7. Time budget conflict (replaces the Stage 1 trial count and the definition-of-done duration)
PART B Stage 1 asks for ≥ 40 valid trials per direction per distance bucket, three sensitivity conditions in the bracketing search, and PART B 15 requires a full assessment in ≤ 35 minutes with a 25-minute session cap. That is 1440 trials at 1.5 s each = 36 minutes for Stage 1 alone. These conflict. Resolution:
- Stage 1 per condition: **≥ 20 valid trials per direction per distance bucket** (240 per condition, 720 for three conditions ≈ 18 minutes at 1.5 s/trial); the n ≥ 30 rule applies to the **pooled per-direction sample across buckets** (that is ≥ 120 per direction per condition), not to each bucket.
- The full assessment is **resumable across multiple sessions**; each session stays within the 25-minute cap. "Definition of done" in PART B 15 is replaced by: each session ≤ 25 minutes, a complete assessment spans however many sessions are needed, and progress is saved between them.
- Reaction-trial pacing (1.5 s) is a starting default to be validated in Phase 0 item 15.

## E8. Input pipeline details (adds to PART B 2 and 2.1)
- `requestPointerLock({ unadjustedMovement: true })` returns a **Promise**; handle rejection. A `NotSupportedError` means raw input is unavailable on this platform: do not silently fall back; show the blocking warning from PART B 2, offering a clearly labelled "continue with OS-adjusted input (results less accurate)" only after the user acknowledges, and mark every session recorded that way as `inputMode: adjusted`, excluded from sensitivity recommendations.
- Pointer lock requires permission in current Chromium. In Electron, install a permission request handler that grants pointer lock for the app's own window only.
- PART B 2.1's claim of an "event-driven ~1000 Hz input loop" holds only if the chosen event path delivers every sample. Chromium may align `mousemove` to frames. Use `pointerrawupdate` and `getCoalescedEvents()` if the Phase 0 measurement (A.2 item 11) shows they deliver full-rate samples; otherwise process coalesced events in order inside the handler. Whatever you choose, apply every sample in order to the orientation state and hit-test against the state at the click's position in that ordered stream. Display the measured events per second.
- Timestamps: use event `timeStamp` (monotonic, high resolution) for all derived timing, never `Date.now()`.

## E9. FOV at non-16:9 (adds to PART B 1.1, 3.4 and 10.4)
PART B states 103° horizontal "at 16:9". Behaviour at 16:10, 4:3, stretched or letterboxed is **unverified**. Reference vertical FOV for 103° horizontal: 16:9 → 70.53°, 16:10 → 76.32°, 4:3 → 86.63°. Make the "locked axis" a setting resolved in Phase 0. Until resolved, default to the user's display aspect ratio with a visible "FOV behaviour unverified" flag. FOV affects only the picture and the target's apparent size; it does not change cm/360, which depends only on counts, yaw and sensitivity.

## E10. Typo (PART B section 6, Stage 9 purpose)
"Kill order and practice effects" means "**Order and practice effects**": the purpose of the blind counterbalanced blocks is to cancel order, practice and expectation effects. It has nothing to do with kills.

## E11. Definition of the n ≥ 30 rule (clarifies PART B 7 and 9.3)
"n ≥ 30" is evaluated on the pooled valid trials per direction per condition after exclusions (sensor-saturation, fatigue-discounted, mis-clicks defined as clicks before any movement within 100 ms of spawn). Tool results must include `n`, `nExcluded`, the exclusion reasons and the CI, and the LLM must quote them.

## E12. Hit volume and angular size (adds to PART B 5.2)
The angular size of a target of radius `r` at distance `d` is `θ = 2·atan(r/d)`. Reference values for tests at a hypothetical head radius 0.10 m: d = 10 m → 1.146°, 25 m → 0.458°, 40 m → 0.286°. These are **illustrative**, not Valorant's real head size. Hitbox dimensions stay parametric and unverified until Phase 0 item 9 and the Angular Size Reference tool say otherwise.

## E13. Left/right bias thresholds, so "surgical precision" is measurable (adds to PART B 7)
Report, per direction, the **mean signed ballistic error as a percentage of intended distance** and in **target-radius units**. Define labels with the CI rule of E11 and starting thresholds (to be validated by simulation, A.2 item 15): "precise" when |mean error| < 0.15 target radii and CI includes 0; "slight overflick/underflick" for 0.15–0.5 radii; "clear overflick/underflick" above 0.5 radii. Also show the **spread** (standard deviation) separately from the **bias**: a player can be unbiased but inconsistent, and the correction differs (bias → sensitivity or technique; spread → practice, grip or fatigue).

## E14. Latency of the full chain (adds to PART B 2.2)
State on the latency screen what the app cannot measure: mouse sensor and USB polling latency, OS input stack, display scan-out and monitor response. Report only the software segments measured. Do not claim the app guarantees "zero latency". Provide a guidance panel for lowering system latency (exclusive fullscreen/borderless behaviour, GPU settings, monitor refresh rate selection), flagged "general guidance, not measured".

## E15. Valorant is the reference, not the engine (adds to PART B section 0)
The app is an independent simulator. It reproduces Valorant's **input mathematics** exactly (yaw, FOV, multipliers per E2/E3) and **approximates** hit registration, recoil and movement. The Verdict screen must state which parts are exact and which are approximate, and the blind A/B stage and the calibration wizards exist to close that gap. A final "real-game confirmation" step instructs the user to enter the recommended values in Valorant, run the Practice Range for a fixed routine, and log results back into the app for one more comparison against the simulator's prediction.

## E16. Added test requirements (extends PART B 15)
Blocking tests also include: the E3 reference values for all six zoom levels; the E5 worked rounding example; the E6 sign convention for left and right flicks with injected +8% overflick and −8% underflick on each side separately (solver must recover each within ±2%); the E7 time budget computed from configured trial counts must not exceed the 25-minute session cap; A.3 audit against an independent implementation; the E8 input-rate measurement page committed under `tools/input-rate/` with its result stored in `docs/VERIFICATION_REPORT.md`.

---
END OF DOCUMENT. Reminder: PART B above is untouched. Do not modify this file. Keep `docs/REQUIREMENTS_TRACE.md` current and re-read this document at every milestone.

---

# PART D — OPERATIONAL ADDENDUM (ADDED AFTER A SECOND AUDIT; ADDITIVE ONLY)

## E17. The LLM analyst needs an Anthropic API key, and it costs money
The analyst in PART B section 9 calls the Anthropic API with the user's own key. API usage is billed separately from any claude.ai plan, so the user must create an API key and have API credit. The app must therefore:
- Work completely without a key using the offline rules-based analyst (PART B 2, "Offline mode"), with an obvious "Analyst: offline" indicator and a one-screen explanation of how to add a key in Settings.
- Never call the API without a key, never fail a session because the key is missing, invalid or out of credit, and fall back to the offline analyst with a visible notice.
- Keep cost low: send only compact computed summaries (never raw per-event streams) to the model, call it once per completed block or stage and once for the final verdict (not per trial), cache identical requests, and show an estimated and a running token/cost counter in Settings with a user-set monthly cap that disables LLM calls when reached.
- Store the key only in the OS keychain, never in files, logs, the database or exports.

## E18. If the building agent has no internet access
PART A requires Phase 0 verification from the internet. If your tools cannot reach the web, do not invent results and do not skip the gate silently. Write `docs/BLOCKER.md` stating exactly which Phase 0 items could not be verified and why, mark every such value `unverified` in `data/verified/*.json`, build everything that does not depend on those values (the core math module, the audit tests, input pipeline, UI, skins system, offline analyst), implement the in-app calibration tools (CPI audit, Scope Calibration Wizard, Angular Size Reference, Colour Calibration) so the user can close the gaps empirically, and re-run Phase 0 automatically the first time web access is available. The math-core items (A.2 items 1–3) must still be checked against the independently recomputed audit in A.3; if they cannot be checked online, the app must show "core constants unverified" on the Verdict screen and cap `confidence` at `medium`.

## E19. Delivery order (so work is reviewable)
Work milestone by milestone as in PART B section 16. After each milestone stop, report in the format PART B section 16 requires, and wait for the user to say continue. Never combine several milestones into one pass. At the end of each milestone run the full test suite, the SHA-256 check from A.1, and update `docs/REQUIREMENTS_TRACE.md`.

---
END OF DOCUMENT (PART D is the last part).
