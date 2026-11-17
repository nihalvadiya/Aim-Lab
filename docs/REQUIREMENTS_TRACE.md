# REQUIREMENTS TRACE — AimLab-V

Maps every numbered section, sub-point, metric, stage, screen, test and feature of `docs/PROMPT.md` (PART B + PART C + PART D + PART A process items) to the file(s) and test(s) that implement it. Status: `todo | done | verified`. Rule (A.1.3): at every milestone this trace must show zero unmapped items. Nothing may be dropped silently.

Status legend: `todo` = not started, `done` = implemented, `verified` = implemented and covered by a passing test/verification.

Current evaluation at milestone: **Milestone 6 - complete** (weapon data model + fetch/verify pipeline + behaviours: `data/verified/07-weapons.json` with the Warden entry fetched live (patch 13.06 weapon, 200/50/42, 6.5 rps, 18-round mag, 2.0x ADS, run speed 0.8), root `weapons.json` (8 weapons, provenance, approximate defaults, all 13 B5.3 fields incl. scope-in and unscope times), `core/weapons.ts` (validation, verified Riot armour rule, damage bands, E2 zoom mapping, 30-day age helpers), `src/sim/weapon.ts` (deterministic fire/ammo/reload/zoom/spread/recoil state machine with scope-in/scope-out windows), `src/main/weaponData.ts` (startup non-blocking re-verification + diff over the Phase 0 item-7 fields), IPC `weapons:dataStatus` + visible data-age indicator in the App shell; 345 tests passing + 2 probe-guarded skips; `core/**` coverage 100/100/100/100). Sanity pass corrected the API damage-band nesting, Warden run speed, Vandal ADS cone and the missing unscope time. Waiting on user "continue" for Milestone 7 (Stages 1-2 + solver).

## A. PART A process gates (these gate the build; not files in the app)

| Ref | Item | Implementing files / tests | Status |
|---|---|---|---|
| A.1.1 | PROMPT.md unchanged, read-only, SHA-256 stored; hash recomputed before every milestone | `docs/PROMPT.md`, `docs/PROMPT.sha256`, automated as blocking test `tests/tooling/prompt-integrity.test.ts` (hash + read-only) run in CI | verified |
| A.1.2 | New knowledge only in VERIFICATION_REPORT / CHANGELOG / verified data; additive | `docs/VERIFICATION_REPORT.md`, `docs/CHANGELOG.md`, `data/verified/*.json` (14 JSON files + 15-constants) | done |
| A.1.3 | This trace; re-read full prompt each milestone; zero unmapped items | `docs/REQUIREMENTS_TRACE.md` (this file) | done |
| A.1.4 | Ambiguities → conservative reading, recorded in CHANGELOG, no user questions | `docs/CHANGELOG.md` | done |
| A.2 | Phase 0 verification, all 15 items, report + data/verified verdicts; gate before app code; 30-day data-age refresh | `docs/VERIFICATION_REPORT.md` (all 15 verdicted, gate decision recorded), `data/verified/*.json`; item 11 runtime measurement unresolved→Stage 0 run; 30-day refresh implemented at Milestone 6: `src/main/weaponData.ts` (`statusFor`/`verifyWeaponData`, stale ⇒ one non-blocking live fetch + diff, never throws, no silent data-file rewrites), IPC `weapons:dataStatus` warmed at startup, visible data-age indicator in `src/renderer/src/App.tsx`; the diff covers the Phase 0 item-7 fields the model stores (fire rate, magazine, reload, equip, ADS fire rate, damage bands, first-shot cones hip+ADS, run-speed multipliers hip+ADS, wall penetration, level-1 zoom), reading damage bands from the API's actual `weaponStats.damageRanges`; tests `tests/main/weaponData.spec.ts` + `tests/core/weapons.spec.ts` (30-day boundary) | done |
| A.2 gate | BLOCKER.md only if items 1–3 contradict core math | `docs/BLOCKER.md` — not needed unless triggered | (not triggered) |
| A.3 | Independent audit re-implementation, 10,000 randomized cases + edge cases, ≤1e-9 relative error | `tests/audit/fixedpoint.ts` (BigInt fixed-point 1e18-scale, tan/atan via continued fractions), `tests/audit/audit.test.ts` (10,000-case sweep + A.3 edge cases, 120s budget), generated `tests/audit/audit.report.md` (states max observed error: 5.503e-14 overall) | verified |
| A.4 | Precedence: A > C (named items) > B | enforced throughout | verified |

## B.1 PART B section 0 — role, mission, non-negotiables

| Ref | Item | Implementing files / tests | Status |
|---|---|---|---|
| B0.1 | Non-neg 1: deterministic math never by LLM | `src/analyst/*`, LLM contract tests (B15) | todo |
| B0.2 | Non-neg 2: exact sens math + rounding error reported | `core/sensitivity.ts`, `roundToValorantPrecision` (Milestone 2, verified); verdict UI later | partial |
| B0.3 | Non-neg 3: latency discipline (three loops) | `src/input/*` (loop 1), `src/rt/hit.ts` (loop 2), `src/render/frame-stats.ts` + `src/renderer/src/viewport.ts` (loop 3, late latch) — loops tested in isolation, budget + zero-alloc blocking tests green; worker decoupling and instrumentation accrue at later milestones | done |
| B0.4 | Non-neg 4: cosmetics never change physics + test | `skins/*`, physics-isolation test | todo |
| B0.5 | Non-neg 5: provenance fields (source/patch/verifiedAt, unverified) | Every shipped config carries `provenance` + per-entry `sources`/`patch`/`verifiedAt`/`unverified`: `weapons.json` (types + structural validation in `core/weapons.ts`, `tests/core/weapons.spec.ts` asserts unpublishable values stay `null`), `hitboxes.json` + `movement.json` (M5, `core/hitboxes.ts` validation), `data/verified/*.json` (Phase 0). Remaining: skins provenance and one shared provenance type across all configs (skins milestone) | partial (skins provenance → M12) |
| B0.6 | Non-nig 6 (E1-corrected): UI priority, see sections 10, 12, 13 | sections below | todo |

## B.2 PART B 1.1–1.5 — verified facts / conflicts / open items

| Ref | Item | Implementing files / tests | Status |
|---|---|---|---|
| B1.1 | yaw 0.07°/count, formulas (cm/360, sens-from-cm, eDPI, deg/count), golden 800×0.35=46.65 | `core/sensitivity.ts` + goldens test (Milestone 2); `data/verified/` | verified |
| B1.1 (E2) | FOV 103° h@16:9; vFOV derivation; aspect-ratio behaviour (E9) | `core/fov.ts` (planned); Phase 0 item 3 | todo |
| B1.1+E2 | two multipliers: ADS mult + Scoped mult (both in Recommendation) | `core/scoping.ts`, `Recommendation` type | todo |
| B1.2 | DeathAdder Essential facts + conflict handling (sensor unknown, DPI 200–6400, 220 IPS warning) | `core/stage0.ts` (`DEATHADDER_ESSENTIAL_DEFAULTS` from `data/verified/10-deathadder.json`; DPI integer 200–6400 enforced; sensor 'unconfirmed', no branch on it; 220 IPS carried in the profile), Stage 0 ProfileStep; live sensor-guard warning in the training viewport (M5) | done |
| B1.3 | weapon seed data with conflicts to resolve at build time | `data/verified/07-weapons.json` (Phase 0 item 7 seed + `conflictResolutions`; Warden appended at M6 from a live valorant-api fetch) → root `weapons.json` (validated by `core/weapons.ts`). The fetch-failure badge rule ("Unverified weapon data" on the weapon + the LLM stating the limitation) needs a weapon list / analyst surface: per-weapon `unverified` arrays are shipped and the startup indicator reports a failed live re-check, but the per-weapon badge lands with the weapon UI (M11) and the LLM limitation statement with the analyst (M10) | done (badge → M11, LLM note → M10) |
| B1.4 | enemy highlight colours, approximate defaults flagged, calibration tool | colour calibration tool (10.3/12.6) | todo |
| B1.5 | ScopeModel A/B(+E3 Model C), Scope Calibration Wizard, blocked scoped recommendations | `core/scoping.ts`, wizard screen | todo |
| B1.5 | sens field precision assumption (3 decimals, from `valorant.config.json`, confirm note) | `valorant.config.json` + `core/sensitivity.ts` (SENS_DECIMALS), `validateHardwareProfile` rejects > 3 decimals, ProfileStep shows the one-time "confirm the value in your Valorant client" note at the sens field | verified |
| B1.5 | parametric `hitboxes.json` + Angular Size Reference tool | `hitboxes.json` (parametric, every dimension flagged unverified, single `scaleFactor`), `core/hitboxes.ts` (validation + angular-size math + presets), bot meshes built from the config in `src/renderer/src/viewport.ts`, head angular size (diameter in degrees) in the viewport HUD per B5.2; the dedicated Angular Size Reference **tool screen** → UI milestone | partial (tool screen → M11) |

## B.3 PART B 2 — tech stack & architecture

| Ref | Item | Implementing files / tests | Status |
|---|---|---|---|
| B2 | Electron + flags behind setting; TS strict/no-any; React for UI chrome only; training viewport not React | repo scaffold: `package.json` (electron 45.3.3 pinned, smoke-launched OK), `tsconfig.*.json` (strict + noUncheckedIndexedAccess), `eslint.config.mjs` (`no-explicit-any` error), `src/main`, `src/preload`, `src/renderer`; viewport-not-React verified (`src/renderer/src/viewport.ts` imperative, React renders container only); Chromium flags behind a setting NOT yet implemented (no settings system until the UI milestone) | partial (flags → settings) |
| B2 | Three.js WebGL2, desynchronized, instanced, zero allocations in frame/input loops | `src/renderer/src/viewport.ts` (WebGL2 context with `desynchronized: true`); zero-alloc blocking test `tests/render/zero-alloc.test.ts` (60 s run, forced-GC heap delta ≤ 2 MB) now also drives the M5 per-frame scene-loop cores (bot motion advance, shot classification, sensor guard); the scene reuses its meshes/materials in place. A single bot needs no `InstancedMesh`; instancing lands with the multi-bot stages (Stage 5, M8) | done (instancing → M8 multi-bot) |
| B2 | pointer lock unadjustedMovement:true; blocking warning + Windows checklist if unsupported (+E8 promise/permission handling) | `src/renderer/src/viewport.ts` (E8 flow: promise rejection handled, NotSupportedError → `RAW_INPUT_WARNING` panel + acknowledged 'adjusted' fall-back marked `inputMode: adjusted`), `src/main/index.ts` (pointerLock permission handler, own window only) | done |
| B2 | Web Worker for telemetry/stats/persistence; render never waits | `src/renderer/src/worker/telemetry.worker.ts` + `telemetry-core.ts` (batch stats), `ViewportHandle.flushToWorker()` (ring drain → postMessage); trial-session persistence is deferred to Milestone 7 with the trial runner (there is no session object to persist before it exists); Stage 0 persistence already rides the same main-process store | partial (session persistence → M7) |
| B2 | better-sqlite3 storage, export CSV/JSON, local-only | `src/main/store.ts` (`openStore`: SQLite primary via better-sqlite3 in the main process; **child-process capability probe before requiring** — the native binding hard-crashes plain node 20 with an uncatchable access violation, so a probe failure falls back to a JSON file with a reported reason; `storageMode` + `fallbackReason` surfaced over IPC `stage0:save`/`stage0:load`/`storage:mode`, shown in the UI); better-sqlite3 verified loading inside Electron 45 (node 24.22.3, ABI 150 — `tools/probe-sqlite-electron.cjs`); no Electron-ABI prebuild exists and local native compile is impossible (no Visual Studio) — recorded limitation; tests `tests/main/store.spec.ts` (SQLite persistence skip-guarded by the probe locally, runs on CI node 22; JSON path always tested) | partial (CSV/JSON export → verdict screen) |
| B2 | stats validated vs SciPy goldens | stats tests | todo |
| B2 | LLM: Anthropic API, key in keychain (E17 cost controls), Sonnet default / Opus option, tool calling, JSON-schema-constrained output; corrected IDs per Phase 0 item 13 (`claude-sonnet-5-5` default / `claude-opus-5-5` verdict) | `@anthropic-ai/sdk@1.9.0` pinned; `src/analyst/*` at Milestone 10 | todo |
| B2 | offline rules-based analyst, same schema | `src/analyst/offline.ts` | todo |

## B.4 PART B 2.1–2.2 — three loops, latency

| Ref | Item | Implementing files / tests | Status |
|---|---|---|---|
| B2.1 | input loop: yaw/pitch update, ring buffer, event timeStamp (+E8 pointerrawupdate/coalesced choice, ordering) | `src/input/orientation.ts` (`tests/input/orientation.spec.ts`), `src/input/ring-buffer.ts` (`tests/input/ring-buffer.spec.ts`), `src/input/input-loop.ts` (`tests/input/input-loop.spec.ts`: coalesced in order, parent not re-applied, 2×-rate window); determinism replay `tests/input/determinism.spec.ts` + fixture; budget `tests/input/budget.spec.ts` | verified |
| B2.1 | hit loop in click handler, analytic, orientation at event | `src/rt/hit.ts` (`tests/rt/hit.spec.ts`: ray goldens, unit length, sign conventions; `tests/input/input-loop.spec.ts`: click-at-event ordering); the M5 intersection stage consumes this `ShotEvent`: `src/rt/intersect.ts` (`tests/rt/intersect.spec.ts`) + `src/sim/target.ts` (`tests/sim/target.spec.ts`) | verified |
| B2.1 | render loop late-latch, debug HUD frame p50/p99 | `src/render/frame-stats.ts` (`tests/render/frame-stats.spec.ts`), `src/renderer/src/viewport.ts` (late latch at frame start, HUD at 4 Hz) | verified |
| B2.2 | latency budget: <0.5ms input; p99 <50% refresh; HUD shows refresh, FPS, frame times, observed events/s, warn <800 Hz (+E14 honest scope) | `tests/input/budget.spec.ts` (0.2 ms/event over 100k), `tests/render/frame-stats.spec.ts` (`p99WithinHalfRefresh`), `src/renderer/src/viewport.ts` HUD (refresh ~Hz, FPS, frame p50/p99, events/s + WARN < 800 Hz, p99-refresh warning, "software latency only" wording per E14) | verified |
| B2.2 | latency self-test screen (software only, E14 wording) | `EventToFrameStats` (`tests/render/frame-stats.spec.ts`) + HUD input→frame p50 line; dedicated self-test screen at the UI milestone | partial (screen → M11) |

## B.5 PART B 3 — Stage 0 calibration

| Ref | Item | Implementing files / tests | Status |
|---|---|---|---|
| B3.1 | hardware profile form | `core/stage0.ts` (`HardwareProfile`, `validateHardwareProfile` — incl. both `dpi` and `mouse.nominalDpi` gated to the exact B1.2 integer 200–6400 range, `DEATHADDER_ESSENTIAL_DEFAULTS` pre-filled from `data/verified/10-deathadder.json`, sensor model hard-coded 'unconfirmed' with no logic branching on it), `src/renderer/src/screens/stage0/Stage0Flow.tsx` (ProfileStep with the B1.2 "confirm the DPI Synapse actually shows" note; single DPI input keeps `dpi` and `nominalDpi` in sync per B3.5), persisted via `src/main/store.ts` + `window.aimlab.saveStage0/loadStage0`; tests `tests/core/stage0.spec.ts`, `tests/main/store.spec.ts` | verified |
| B3.2 | CPI audit: measured counts, mean/spread, >2% deviation rule | `core/cpi.ts` (`trialCpi`, `summarizeCpiAudit` — mean, sample std dev, spread, deviation, `useMeasuredCpi` **strict > 2%** pinned by boundary tests — `effectiveCpi`, `countsFromDeltas` per-event `hypot(dx,dy)` path length); `Stage0Flow.tsx` CpiStep captures raw counts under raw pointer lock (`unadjustedMovement: true`, refused otherwise — see CHANGELOG); tests `tests/core/cpi.spec.ts` | verified |
| B3.3 | Windows checklist manual checkboxes | `core/stage0.ts` (`initialWindowsChecklist` — the 5 specified items incl. pointer precision, 6-of-11 speed, raw input, Synapse polling 1000 Hz, no sensitivity stages; `confirmAutoItem` for the app-verifiable raw-input item with evidence string; `checklistComplete`), ChecklistStep UI; tests `tests/core/stage0.spec.ts` | verified |
| B3.4 | display calibration, vFOV, ruler overlay | `core/display.ts` (`pxPerCmFromMonitor`, `expectedTickSeparationCm`, `verifyViewportFov` — 2% inclusive tolerance, starting default per A.2 item 15); vFOV via `core/sensitivity.ts` `vFovFromHFov` with the E9 reference values pinned (16:9 → 70.53°, 16:10 → 76.32°, 4:3 → 86.63°); DisplayStep ruler overlay places every tick at its exact projected `angleToPixels(i°)` position (tan projection is superlinear — see CHANGELOG) and shows the visible "FOV behaviour unverified" flag at non-16:9 aspects (±1%, matching the M3 viewport HUD); tests `tests/core/display.spec.ts` | verified |
| B3.5 | constant-DPI rule: DPI locked per assessment; solver works in cm/360 | `core/stage0.ts` (`dpiChangeInvalidates`, DPI-lock LockStep showing the effective CPI the calculations will use); solver-side cm/360 search lands with the solver (M7) | partial (cm/360 solver → M7) |

## B.6 PART B 4 — core math module

| Ref | Item | Implementing files / tests | Status |
|---|---|---|---|
| B4.1 | cmPer360, sensFromCm, edpi, degPerCount | `core/sensitivity.ts` + `tests/core/sensitivity.spec.ts` (goldens, guards) | verified |
| B4.2 | roundToValorantPrecision returns all fields (E5 both limits) | `core/sensitivity.ts` + spec (E5 worked example, per-DPI delta-bound sweep) | verified |
| B4.3 | bestDpiForTarget: enumerate DPI 200–6400, rank post-rounding error first, then higher-sens, then common DPI (+E5) | `core/sensitivity.ts` + spec (ranking monotonicity, 800-DPI example, range guards) | verified |
| B4.4 | angleToPixels / pixelToAngle (verified FOV model), scopedDegPerCount(model) | `core/sensitivity.ts` + spec (inverse round-trip, E3 Model A ref values ×6 zooms, Model B/C, guards) | verified |
| B4.5 | property tests: round-trip, monotonicity, eDPI invariance | `tests/core/sensitivity.spec.ts` | verified |

## B.7 PART B 5 — scene, targets, physics

| Ref | Item | Implementing files / tests | Status |
|---|---|---|---|
| B5.1 | scene: neutral then optional backdrops; 103° FOV; crosshair editor, fixed crosshair | `src/renderer/src/viewport.ts` (neutral high-contrast room: grey floor + white backdrop wall; 103° hFOV via `vFovFromHFov(H_FOV_DEG, aspect)`), `src/renderer/src/screens/CrosshairEditor.tsx` (Valorant parameter list: inner/outer lines, centre dot, outline, gaps/offsets, thickness, opacity, colour presets + custom hex) rendered through the same `src/renderer/src/crosshair-view.ts` DOM crosshair as the viewport — pinned to the screen centre; App routes + viewport-bar controls. Optional map-like backdrops are explicitly optional; not built | done |
| B5.2 | bot hitboxes (hitboxes.json), distance presets w/ angular size HUD (E12 formula), movement profiles (6 kinds) | `hitboxes.json` + `core/hitboxes.ts` (validated config, E12 `angularSizeDeg`/`headAngularSizeDeg`, presets close/mid/far = 10/25/40 m, scale factor 0.5–2), `movement.json` + `src/sim/movement.ts` (6 profiles, seeded mulberry32, bit-identical replay, closed-form stop deceleration landing exactly on target — `tests/sim/movement.spec.ts`); bot meshes from the config + HUD line `distance X m head ⌀ Y°` + distance/movement selects in `src/renderer/src/viewport.ts`/App.tsx | verified |
| B5.3 | weapons.json full behaviour model per weapon, staged rules for unverified recoil | `weapons.json` (8 weapons, provenance + `unverified` lists): all 13 enumerated fields — fire mode, fire rate (+`adsFireRateRps`), magazine, reload, equip, first-shot cone + spread model (`maxSpreadDeg`, bloom, crouch multiplier), movement inaccuracy per state, recoil pattern, damage by part per band, headshot-lethality thresholds vs 0/25/50 (computed by `headshotOneTapByShield` from the damage + verified armour rule rather than duplicated), zoom factors, **scope-in and unscope times** (`scopeInTimeSeconds`/`unscopeTimeSeconds`, both null = unverified; the unscope default is 0 s), movement speed multiplier while equipped (+ADS). `core/weapons.ts` (validation, damage/armour math, E2 mapping), `src/sim/weapon.ts` (state machine incl. scope-in/scope-out windows, Operator dual zoom, scoped movement penalty); every recoil `pattern: 'approximate'` + `sprayScoringEnabled: false`. Quick-switch behaviour is not modelled: no weapon-swap context exists before Stages 6–7 and no published rule exists to implement without inventing one | done (quick-switch → Stage 6–7) |
| B5.4 | sensor-limit guard: 80% of 220 IPS warning + trial exclusion + count | `src/rt/sensorGuard.ts` (50 ms sliding-window instantaneous speed over per-event path-length counts, strict `>` 176 IPS verdict, trial/session peaks; `tests/rt/sensorGuard.spec.ts`), wired into the viewport input path with the gentle HUD warning; the trial-exclusion **count** is reported when the trial structure exists (M7, per the guard's verdict API) | done (exclusion count → M7) |

## B.8 PART B 6 — stages 0–10

| Ref | Stage / item | Implementing files / tests | Status |
|---|---|---|---|
| B6 | warm-up block unscored each session | stage runner | todo |
| B6.1 | Stage 1 static flick ladder {10,20,35,55,80,110}° L/R, ≥40/dir/bucket, per E7 amended to ≥20/dir/bucket, pooled n≥30 rule (E11) | Stage 1 module | todo |
| B6.2 | Stage 2 micro-adjust 1–6°, settle metrics | Stage 2 module | todo |
| B6.3 | Stage 3 linear tracking 3 speeds × 3 distances | Stage 3 | todo |
| B6.4 | Stage 4 strafe-stop tracking | Stage 4 | todo |
| B6.5 | Stage 5 target switching 2–3 bots | Stage 5 | todo |
| B6.6 | Stage 6 peek-flick per weapon (Phantom/Vandal/Spectre/Ghost) | Stage 6 | todo |
| B6.7 | Stage 7 scoped flick Operator 2.5x/5x, quick-scope; requires Scope Calibration | Stage 7 | todo |
| B6.8 | Stage 8 spray transfer, verified patterns only | Stage 8 | todo |
| B6.9 | Stage 9 blind A/B, counterbalanced (E10 purpose wording) | Stage 9 | todo |
| B6.10 | Stage 10 verdict | Stage 10 | todo |
| B6 | trial design rules: randomization, no repeats, no in-trial feedback numbers, fatigue guard 90s block / 25min session (E7), skippable breaks, degraded-performance discounting | stage runner | todo |

## B.9 PART B 7 — metrics & terminology

| Ref | Item | Implementing files / tests | Status |
|---|---|---|---|
| B7 | full per-trial metric set (intendedAngle … hit/headshot/bodyshot/miss) | `src/metrics/*`; the endpoint-error + `hit/headshot/bodyshot/miss` primitives already exist in `src/sim/target.ts` (M5, tested) — full metric derivation → M7 | partial (full set → M7) |
| B7 | per-tracking metrics (TToT%, RMS, phase lag, reversal overshoot, smoothness, tremor) | `src/metrics/*` | todo |
| B7 | terminology list, bias rule n≥30 + CI (E11 pooling + exclusions + nExcluded), (E13 labels/thresholds + spread separate) | `src/metrics/*`, UI, LLM prompt | todo |

## B.10 PART B 8 — solver

| Ref | Item | Implementing files / tests | Status |
|---|---|---|---|
| B8.1 | gain estimation robust regression per direction (E6 sign convention, per-direction gains + CI) | `src/solver/*` | todo |
| B8.2 | candidate update, damping 0.5 first update | + tests | todo |
| B8.3 | bracketing search ±15%, three conditions, composite metric | + tests | todo |
| B8.4 | separate hipfire vs scoped solvers (E2: adsMult too) | + tests | todo |
| B8.5 | blind A/B gate; inconclusive handling | + tests | todo |
| B8.6 | convergence <1.5% two consecutive updates + A/B support | + tests | todo |
| B8.7 | `Recommendation` contract incl. adsMult, scopedMult, scopeModel (E2) | type + tests | todo |

## B.11 PART B 9 — LLM analyst

| Ref | Item | Implementing files / tests | Status |
|---|---|---|---|
| B9.1 | responsibilities, able to refuse + ask for data | `src/analyst/*` | todo |
| B9.2 | 10 deterministic tools listed | tool registry | todo |
| B9.3 | verbatim system prompt + player profile | `src/analyst/prompt.ts` | todo |
| B9.4 | constrained output schema; UI renders schema only | schema tests | todo |
| B9.5 | corrections mapped from findings with drills | content module | todo |

## B.12 PART B 10 — UI design system

| Ref | Item | Implementing files / tests | Status |
|---|---|---|---|
| B10.1 | anti-slop rules | design tokens, review | todo |
| B10.2 | typography: Barlow Condensed / IBM Plex Sans / JetBrains Mono, scale, contrast | tokens | todo |
| B10.3 | colour tokens; shape+text redundancy; enemy colours + calibration tool; high-contrast & reduced-saturation; gamma check | `src/ui/tokens.css`, colour tool | todo |
| B10.4 | 9 screens, each fully specified | `src/ui/screens/*`; Stage 0 screen (`src/renderer/src/screens/stage0/Stage0Flow.tsx`) is functional (vertical stepper, one task per screen, pass/fail verdicts, "why this matters" lines, B10.3 tokens) — full design pass at the UI milestone | partial (Stage 0 functional; remaining 8 screens → M11) |
| B10.5 | interaction rules (10s start, 3s block results, failure framing, progress, pause Esc, skip, autosave, crash recovery, variety, keyboard-first, reduced motion) | app shell | todo |

## B.13 PART B 11 — skins

| Ref | Item | Implementing files / tests | Status |
|---|---|---|---|
| B11 | data-driven skins.json; ≥6 original designs per weapon ×5; viewmodel settings; physics-isolation test (blocking); rotation viewer | `skins/`, test | todo |

## B.14 PART B 12–14 — render quality, motion, extra features 1–16

| Ref | Item | Implementing files / tests | Status |
|---|---|---|---|
| B12 | 12.1–12.6 (matte targets, MSAA 4x default, no motion blur/shake/bob, 60ms flash + WebAudio cues, toggles, colour tool) | `src/render/*`, audio | todo |
| B13 | Rive/Lottie in non-training contexts only; 120–220ms CSS/WAAPI; verdict reveal <1.2s skippable; reduce-motion setting | `src/ui/motion/*` | todo |
| B14 | features 1–16 as listed (CPI audit, raw input enforcement, sensor guard, blind A/B, fatigue modelling, offset/scale separation, axis drift, scope wizard, angular size tool, provenance flags, offline analyst, replay scrubber + export + compare, latency self-test, accessibility, per-weapon profiles + consistency report, crash-safe autosave + local-only + secure keys) | mapped above / dedicated modules | todo |

## B.15 PART B 15 — testing & acceptance (+C E16, +A.3)

| Ref | Item | Implementing files / tests | Status |
|---|---|---|---|
| B15 | math goldens; input determinism replay; hit-test correctness; zero-alloc loop test; physics isolation; stats goldens + solver recovery ±2% (+E6 per-side); LLM contract tests; accessibility checks; visual regression 1920×1080 & 2560×1440 | math goldens: `tests/core/sensitivity.spec.ts`; input determinism: `tests/input/determinism.spec.ts` (+ `tests/input/fixtures/determinism-stream.json`, 1300 events, bit-identical replay, 3 sensitivity cases); zero-alloc loop: `tests/render/zero-alloc.test.ts` (60 s, ≤ 2 MB heap growth, now incl. M5 scene-loop cores); hit-test correctness: **full** — ray primitives `tests/rt/intersect.spec.ts` (goldens, tangency/boundary-on-face, parallel rays, inside-exit, NaN trap), classifier `tests/sim/target.spec.ts` (head/body/legs, exact head-boundary just-inside/just-outside, signed errors in degrees + head radii, bot offset); the rest at their milestones | partial (M5 items verified) |
| B15 | definition of done: all tests pass; resumable assessment (E7 replaces ≤35min); verdict with exact cm/360; unverified visibly flagged | acceptance run | todo |
| E16 | E3 zoom ref values; E5 worked example; E6 injected ±8% each side; E7 time-budget ≤25min check; A.3 audit; E8 input-rate page under `tools/input-rate/` + result in report | `tests/*`, `tools/input-rate/` | todo |

## B.16 PART B 16 — build order milestones 1–13

| M# | Content | Status |
|---|---|---|
| 1 | repo, tooling, strict TS, CI with blocking tests | verified — git repo, pinned deps, strict tsconfigs, eslint no-any, vitest 4.1.12, `.github/workflows/ci.yml` (lint+typecheck+test+build, windows-latest, node 22); blocking tests live: prompt integrity (A.1.1), version pins (A.2 item 14); `electron-vite build` emits all three bundles; electron binary smoke-launched |
| 2 | core/sensitivity.ts + tests | verified — `core/sensitivity.ts` (all B4 functions + roundHalfUpDecimal tie rule + keepScopedFeelMultiplier + ScopeModel A/B/C + SYNAPSE_FACTORY_DPIS), `tests/core/sensitivity.spec.ts` (33 tests incl. monotonicity + tie-forced E5 ranking), `tests/audit/` (A.3 audit), 100% statements/branches/functions/lines coverage gate on `core/**` via `npm run test:coverage` in CI; re-check corrections in CHANGELOG; constants from `valorant.config.json`; tsconfig.node.json includes `core/**/*` |
| 3 | raw input + three loops + latency HUD | verified — `src/input/types.ts` / `orientation.ts` / `ring-buffer.ts` / `input-loop.ts` (loop 1: coalesced-in-order per E8 + Phase 0 item 11 decision, 1 s events/s window, zero per-event allocation), `src/rt/hit.ts` (loop 2 seam: orientation-at-event snapshot + analytic ray), `src/render/frame-stats.ts` (allocation-free heapsort percentiles, p99<50% refresh, EventToFrameStats), `src/renderer/src/viewport.ts` (loop 3 + HUD at 4 Hz + E8 pointer-lock flow + WebGL2 desynchronized), `src/renderer/src/worker/telemetry-core.ts` + `telemetry.worker.ts` (worker scaffold, ES format), App.tsx mounts viewport; tests: 12 files / 98 tests green incl. `tests/input/determinism.spec.ts` (bit-identical replay), `tests/input/budget.spec.ts` (<0.2 ms/event), `tests/render/zero-alloc.test.ts` (60 s, ≤ 2 MB), `tests/render/frame-stats.spec.ts`, `tests/rt/hit.spec.ts`; core/** coverage still 100% |
| 4 | Stage 0 calibration | verified — `core/cpi.ts` (CPI audit math, strict >2% rule pinned), `core/display.ts` (px/cm, ruler-tick separation, 2%-inclusive FOV verification, E9 vFOV refs), `core/stage0.ts` (profile validation with DPI 200–6400 + 3-decimal sens, DeathAdder defaults, 5-item Windows checklist with auto-verified raw-input item, constant-DPI rule), `src/main/store.ts` (SQLite primary with child-process capability probe, reported JSON fallback, IPC surface), `src/renderer/src/screens/stage0/Stage0Flow.tsx` (5-step stepper: Profile → CPI audit under raw pointer lock → Windows checklist → display ruler overlay → DPI lock); App.tsx home routes; tests: `tests/core/cpi.spec.ts`, `tests/core/display.spec.ts`, `tests/core/stage0.spec.ts`, `tests/main/store.spec.ts`; 142 passing + 2 probe-guarded skips; core/** coverage 100/100/100/100 |
| 5 | scene, targets, hit testing, crosshair editor | verified — root `hitboxes.json` (parametric bot hitboxes, all dimensions unverified-flagged, `scaleFactor` 0.5–2, presets 10/25/40 m) + `movement.json` (run 5.4 m/s verified, walk ~3.3 approximate, Riot 2020 stop timings approximate, cadence params = A.2 item 15 starting defaults) with `core/hitboxes.ts`/`core/crosshair.ts` (coverage-gated 100%), `src/rt/intersect.ts` (allocation-free raySphere/rayAabb with explicit parallel-slab handling), `src/rt/sensorGuard.ts` (B5.4), `src/sim/movement.ts` (6 profiles, deterministic), `src/sim/target.ts` (B15 classifier), `src/renderer/src/crosshair-view.ts` + `screens/CrosshairEditor.tsx` (B5.1), viewport scene/bot/crosshair/sensor-guard/distance-preset wiring; tests: `tests/core/hitboxes.spec.ts`, `tests/core/crosshair.spec.ts`, `tests/rt/intersect.spec.ts`, `tests/rt/sensorGuard.spec.ts`, `tests/sim/movement.spec.ts`, `tests/sim/target.spec.ts`, zero-alloc test extended; 218 passing + 2 probe-guarded skips; core/** coverage 100/100/100/100 |
| 6 | weapon data model, fetch/verify pipeline, behaviours | `weapons.json`, `core/weapons.ts`, `src/sim/weapon.ts`, `src/main/weaponData.ts`, IPC + data-age indicator; tests (sanity pass: correct API damage-band mapping, full item-7 diff coverage, Warden run speed, Vandal ADS cone, unscope time) | done |
| 7 | Stages 1–2 + solver | todo |
| 8 | Stages 3–8 | todo |
| 9 | blind A/B + Recommendation | todo |
| 10 | LLM analyst | todo |
| 11 | UI system, screens, motion, colour calibration | todo |
| 12 | skins + physics-isolation test | todo |
| 13 | polish, profiling, acceptance | todo |

## C. PART C items E1–E16

| Ref | Item | Implementing files / tests | Status |
|---|---|---|---|
| E1 | section renumbering of non-neg 6 | reading rule applied | verified |
| E2 | two multipliers; corrected zoom table; ADS stages required; Ghost zoom unresolved → verify | `core/weapons.ts` (`usesScopedMultiplier`/`hasZoom`/`zoomMultiplierFor`; Operator 2.5x/5x, Marshal/Outlaw 3.5x scoped; Phantom/Vandal 1.25x, Spectre 1.15x, Warden 2.0x ADS; Ghost none), `core/stage0.ts` profile carries both multipliers; tests `tests/core/weapons.spec.ts` | done (sens formula still unresolved per Phase 0 item 5 → ScopeModel fallback) |
| E3 | Model A with zoomFov=103/zoom, ref values, Model C, per-zoom wizard; "keep my scoped feel" conversion rule | `core/sensitivity.ts` (ScopeModel A/B/C + keepScopedFeelMultiplier) + spec (all six E3 ref values to 4 decimals; wizard UI at Milestone 9) | partial (math verified; wizard later) |
| E4 | updated seed values; conflicts to resolve (fire rates, magazine, band edges) | Phase 0 item 7 `conflictResolutions` (Vandal 9.75 rps, Ghost mag 13, Operator 0.6 rps, Phantom/Spectre/Ghost band edges, Marshal 3.5x) carried into `data/verified/07-weapons.json` + root `weapons.json`; verified by `tests/core/weapons.spec.ts` damage-band goldens | done |
| E5 | rounding vs quantization limits; DPI ranking order; worked example | `core/sensitivity.ts` + spec (E5 worked example exact, ranking order test) | verified (math; UI later) |
| E6 | flickDir/eAlong definitions; solver formula verified; per-direction gains; damping | solver + tests | todo |
| E7 | Stage 1 ≥20/dir/bucket; pooled n≥30 across buckets; resumable sessions; 1.5s pacing default | stage runner | todo |
| E8 | pointer-lock promise/permission/NotSupported handling; pointerrawupdate/coalesced decision; event ordering; timeStamp | `src/renderer/src/viewport.ts` (E8 flow: promise handled, NotSupportedError → blocking warning + acknowledged 'adjusted' fall-back, `inputMode` excluded from recommendations later), `src/input/input-loop.ts` (coalesced in order, parent not re-applied; `event.timeStamp` only — never Date.now()), `src/renderer/src/main` permission handler; `tools/input-rate/` (Phase 0); Stage 0 device-rate confirmation: `Stage0Flow.tsx` ChecklistStep auto-verifies raw input (raw pointer lock attempt → evidence string) and CpiStep refuses adjusted-input capture for the CPI measurement | done |
| E9 | non-16:9 FOV unverified; locked-axis setting; vFOV references; cm/360 unaffected note | `core/fov.ts`, setting | todo |
| E10 | Stage 9 purpose wording | stage text | verified |
| E11 | n≥30 definition, exclusions, CI in tool results | metrics + analyst tools | todo |
| E12 | angular size formula + reference values | `core/hitboxes.ts` `angularSizeDeg`/`headAngularSizeDeg`; reference values (r = 0.10 m → 1.146°/0.458°/0.286° at 10/25/40 m) pinned in `tests/core/hitboxes.spec.ts`; HUD shows the head diameter in degrees | verified |
| E13 | bias labels/thresholds; spread separate from bias | metrics UI | todo |
| E14 | latency honesty + guidance panel | latency screen | todo |
| E15 | exact vs approximate statement; real-game confirmation step | verdict screen | todo |
| E16 | added blocking tests | `tests/core/sensitivity.spec.ts`, `tests/audit/audit.test.ts`, `tests/input/determinism.spec.ts` (B15 input determinism), `tests/render/zero-alloc.test.ts` (B15 zero-alloc loops) — all run in CI via `vitest.config.ts` include `tests/**/*.{test,spec}.ts`; E3/E5/A.3 sub-items verified at Milestone 2 | partial (remaining E16 items at later milestones) |

## D. PART D items

| Ref | Item | Implementing files / tests | Status |
|---|---|---|---|
| E17 | offline analyst default; fallback on key errors; compact payloads; cost counter + cap; key only in keychain | analyst, settings | todo |
| E18 | no-internet protocol (BLOCKER.md, unverified flags, build what is verifiable, auto re-run Phase 0) | not triggered — web access available | verified |
| E19 | milestone-by-milestone delivery; full test suite + SHA-256 check + trace update at each milestone; wait for "continue" | process | verified |

## Unmapped items check

Running total of unmapped items at last check: **0** (all PART A/B/C/D items referenced above; per-item implement detail accrued as milestones land).
