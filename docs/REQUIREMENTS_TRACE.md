# REQUIREMENTS TRACE — AimLab-V

Maps every numbered section, sub-point, metric, stage, screen, test and feature of `docs/PROMPT.md` (PART B + PART C + PART D + PART A process items) to the file(s) and test(s) that implement it. Status: `todo | done | verified`. Rule (A.1.3): at every milestone this trace must show zero unmapped items. Nothing may be dropped silently.

Status legend: `todo` = not started, `done` = implemented, `verified` = implemented and covered by a passing test/verification.

Current evaluation at milestone: **Milestone 2 — complete** (`core/sensitivity.ts` + unit/property tests + A.3 independent audit). Waiting on user "continue" for Milestone 3 (raw input + three loops + latency HUD).

## A. PART A process gates (these gate the build; not files in the app)

| Ref | Item | Implementing files / tests | Status |
|---|---|---|---|
| A.1.1 | PROMPT.md unchanged, read-only, SHA-256 stored; hash recomputed before every milestone | `docs/PROMPT.md`, `docs/PROMPT.sha256`, automated as blocking test `tests/tooling/prompt-integrity.test.ts` (hash + read-only) run in CI | verified |
| A.1.2 | New knowledge only in VERIFICATION_REPORT / CHANGELOG / verified data; additive | `docs/VERIFICATION_REPORT.md`, `docs/CHANGELOG.md`, `data/verified/*.json` (14 JSON files + 15-constants) | done |
| A.1.3 | This trace; re-read full prompt each milestone; zero unmapped items | `docs/REQUIREMENTS_TRACE.md` (this file) | done |
| A.1.4 | Ambiguities → conservative reading, recorded in CHANGELOG, no user questions | `docs/CHANGELOG.md` | done |
| A.2 | Phase 0 verification, all 15 items, report + data/verified verdicts; gate before app code; 30-day data-age refresh | `docs/VERIFICATION_REPORT.md` (all 15 verdicted, gate decision recorded), `data/verified/*.json`; item 11 runtime measurement unresolved→Stage 0 run; 30-day refresh ships as app code (Milestone 6) | done |
| A.2 gate | BLOCKER.md only if items 1–3 contradict core math | `docs/BLOCKER.md` — not needed unless triggered | (not triggered) |
| A.3 | Independent audit re-implementation, 10,000 randomized cases + edge cases, ≤1e-9 relative error | `tests/audit/fixedpoint.ts` (BigInt fixed-point 1e18-scale, tan/atan via continued fractions), `tests/audit/audit.test.ts` (10,000-case sweep + A.3 edge cases, 120s budget), generated `tests/audit/audit.report.md` (states max observed error: 5.503e-14 overall) | verified |
| A.4 | Precedence: A > C (named items) > B | enforced throughout | verified |

## B.1 PART B section 0 — role, mission, non-negotiables

| Ref | Item | Implementing files / tests | Status |
|---|---|---|---|
| B0.1 | Non-neg 1: deterministic math never by LLM | `src/analyst/*`, LLM contract tests (B15) | todo |
| B0.2 | Non-neg 2: exact sens math + rounding error reported | `core/sensitivity.ts`, `roundToValorantPrecision` (Milestone 2, verified); verdict UI later | partial |
| B0.3 | Non-neg 3: latency discipline (three loops) | `src/rt/*` (planned) | todo |
| B0.4 | Non-neg 4: cosmetics never change physics + test | `skins/*`, physics-isolation test | todo |
| B0.5 | Non-neg 5: provenance fields (source/patch/verifiedAt, unverified) | `data/verified/*`, provenance types | todo |
| B0.6 | Non-nig 6 (E1-corrected): UI priority, see sections 10, 12, 13 | sections below | todo |

## B.2 PART B 1.1–1.5 — verified facts / conflicts / open items

| Ref | Item | Implementing files / tests | Status |
|---|---|---|---|
| B1.1 | yaw 0.07°/count, formulas (cm/360, sens-from-cm, eDPI, deg/count), golden 800×0.35=46.65 | `core/sensitivity.ts` + goldens test (Milestone 2); `data/verified/` | verified |
| B1.1 (E2) | FOV 103° h@16:9; vFOV derivation; aspect-ratio behaviour (E9) | `core/fov.ts` (planned); Phase 0 item 3 | todo |
| B1.1+E2 | two multipliers: ADS mult + Scoped mult (both in Recommendation) | `core/scoping.ts`, `Recommendation` type | todo |
| B1.2 | DeathAdder Essential facts + conflict handling (sensor unknown, DPI 200–6400, 220 IPS warning) | setup screen, sensor-guard, hardware profile | todo |
| B1.3 | weapon seed data with conflicts to resolve at build time | `data/verified/weapons.json` (Phase 0 item 7) | todo |
| B1.4 | enemy highlight colours, approximate defaults flagged, calibration tool | colour calibration tool (10.3/12.6) | todo |
| B1.5 | ScopeModel A/B(+E3 Model C), Scope Calibration Wizard, blocked scoped recommendations | `core/scoping.ts`, wizard screen | todo |
| B1.5 | sens field precision assumption (3 decimals, from `valorant.config.json`, confirm note) | `valorant.config.json` + `core/sensitivity.ts` (SENS_DECIMALS), spec asserts constants | partial (setup-screen note later) |
| B1.5 | parametric `hitboxes.json` + Angular Size Reference tool | `hitboxes.json`, tool screen | todo |

## B.3 PART B 2 — tech stack & architecture

| Ref | Item | Implementing files / tests | Status |
|---|---|---|---|
| B2 | Electron + flags behind setting; TS strict/no-any; React for UI chrome only; training viewport not React | repo scaffold: `package.json` (electron 45.3.3 pinned, smoke-launched OK), `tsconfig.*.json` (strict + noUncheckedIndexedAccess), `eslint.config.mjs` (`no-explicit-any` error), `src/main`, `src/preload`, `src/renderer` | done |
| B2 | Three.js WebGL2, desynchronized, instanced, zero allocations in frame/input loops | `three@0.187.0` pinned; `src/render/*` at Milestone 3/5, zero-alloc test (B15) | todo |
| B2 | pointer lock unadjustedMovement:true; blocking warning + Windows checklist if unsupported (+E8 promise/permission handling) | permission handler scaffolded in `src/main/index.ts` (pointerLock only); full input pipeline at Milestone 3 | partial → todo |
| B2 | Web Worker for telemetry/stats/persistence; render never waits | `src/worker/*` | todo |
| B2 | better-sqlite3 storage, export CSV/JSON, local-only | `better-sqlite3@13.2.0` pinned (not exercised until Milestone 6/11); `src/main/store.ts` | todo |
| B2 | stats validated vs SciPy goldens | stats tests | todo |
| B2 | LLM: Anthropic API, key in keychain (E17 cost controls), Sonnet default / Opus option, tool calling, JSON-schema-constrained output; corrected IDs per Phase 0 item 13 (`claude-sonnet-5-5` default / `claude-opus-5-5` verdict) | `@anthropic-ai/sdk@1.9.0` pinned; `src/analyst/*` at Milestone 10 | todo |
| B2 | offline rules-based analyst, same schema | `src/analyst/offline.ts` | todo |

## B.4 PART B 2.1–2.2 — three loops, latency

| Ref | Item | Implementing files / tests | Status |
|---|---|---|---|
| B2.1 | input loop: yaw/pitch update, ring buffer, event timeStamp (+E8 pointerrawupdate/coalesced choice, ordering) | `src/input/*`, replay test | todo |
| B2.1 | hit loop in click handler, analytic, orientation at event | `src/rt/hit.ts` | todo |
| B2.1 | render loop late-latch, debug HUD frame p50/p99 | `src/render/*` | todo |
| B2.2 | latency budget: <0.5ms input; p99 <50% refresh; HUD shows refresh, FPS, frame times, observed events/s, warn <800 Hz (+E14 honest scope) | `src/debug/hud.ts` | todo |
| B2.2 | latency self-test screen (software only, E14 wording) | latency screen | todo |

## B.5 PART B 3 — Stage 0 calibration

| Ref | Item | Implementing files / tests | Status |
|---|---|---|---|
| B3.1 | hardware profile form | setup screen | todo |
| B3.2 | CPI audit: measured counts, mean/spread, >2% deviation rule | CPI audit screen + `core/cpi.ts` | todo |
| B3.3 | Windows checklist manual checkboxes | setup screen | todo |
| B3.4 | display calibration, vFOV, ruler overlay | setup screen | todo |
| B3.5 | constant-DPI rule: DPI locked per assessment; solver works in cm/360 | session manager | todo |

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
| B5.1 | scene: neutral then optional backdrops; 103° FOV; crosshair editor, fixed crosshair | `src/sim/scene.ts`, crosshair editor | todo |
| B5.2 | bot hitboxes (hitboxes.json), distance presets w/ angular size HUD (E12 formula), movement profiles (6 kinds) | `hitboxes.json`, `data/verified/movement.json` | todo |
| B5.3 | weapons.json full behaviour model per weapon, staged rules for unverified recoil | `weapons.json`, `src/sim/weapon.ts` | todo |
| B5.4 | sensor-limit guard: 80% of 220 IPS warning + trial exclusion + count | `src/rt/sensorGuard.ts` | todo |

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
| B7 | full per-trial metric set (intendedAngle … hit/headshot/bodyshot/miss) | `src/metrics/*` | todo |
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
| B10.4 | 9 screens, each fully specified | `src/ui/screens/*` | todo |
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
| B15 | math goldens; input determinism replay; hit-test correctness; zero-alloc loop test; physics isolation; stats goldens + solver recovery ±2% (+E6 per-side); LLM contract tests; accessibility checks; visual regression 1920×1080 & 2560×1440 | math goldens done: `tests/core/sensitivity.spec.ts` (800×0.35→46.65, round-trip, eDPI invariance, per-DPI rounding delta 200–6400, monotonicity); the rest at their milestones | partial |
| B15 | definition of done: all tests pass; resumable assessment (E7 replaces ≤35min); verdict with exact cm/360; unverified visibly flagged | acceptance run | todo |
| E16 | E3 zoom ref values; E5 worked example; E6 injected ±8% each side; E7 time-budget ≤25min check; A.3 audit; E8 input-rate page under `tools/input-rate/` + result in report | `tests/*`, `tools/input-rate/` | todo |

## B.16 PART B 16 — build order milestones 1–13

| M# | Content | Status |
|---|---|---|
| 1 | repo, tooling, strict TS, CI with blocking tests | verified — git repo, pinned deps, strict tsconfigs, eslint no-any, vitest 4.1.12, `.github/workflows/ci.yml` (lint+typecheck+test+build, windows-latest, node 22); blocking tests live: prompt integrity (A.1.1), version pins (A.2 item 14); `electron-vite build` emits all three bundles; electron binary smoke-launched |
| 2 | core/sensitivity.ts + tests | verified — `core/sensitivity.ts` (all B4 functions + roundHalfUpDecimal tie rule + keepScopedFeelMultiplier + ScopeModel A/B/C + SYNAPSE_FACTORY_DPIS), `tests/core/sensitivity.spec.ts` (33 tests incl. monotonicity + tie-forced E5 ranking), `tests/audit/` (A.3 audit), 100% statements/branches/functions/lines coverage gate on `core/**` via `npm run test:coverage` in CI; re-check corrections in CHANGELOG; constants from `valorant.config.json`; tsconfig.node.json includes `core/**/*` |
| 3 | raw input + three loops + latency HUD | todo |
| 4 | Stage 0 calibration | todo |
| 5 | scene, targets, hit testing, crosshair editor | todo |
| 6 | weapon data model, fetch/verify pipeline, behaviours | todo |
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
| E2 | two multipliers; corrected zoom table; ADS stages required; Ghost zoom unresolved → verify | scoping module, Phase 0 item 6 | todo |
| E3 | Model A with zoomFov=103/zoom, ref values, Model C, per-zoom wizard; "keep my scoped feel" conversion rule | `core/sensitivity.ts` (ScopeModel A/B/C + keepScopedFeelMultiplier) + spec (all six E3 ref values to 4 decimals; wizard UI at Milestone 9) | partial (math verified; wizard later) |
| E4 | updated seed values; conflicts to resolve (fire rates, magazine, band edges) | Phase 0 item 7 | todo |
| E5 | rounding vs quantization limits; DPI ranking order; worked example | `core/sensitivity.ts` + spec (E5 worked example exact, ranking order test) | verified (math; UI later) |
| E6 | flickDir/eAlong definitions; solver formula verified; per-direction gains; damping | solver + tests | todo |
| E7 | Stage 1 ≥20/dir/bucket; pooled n≥30 across buckets; resumable sessions; 1.5s pacing default | stage runner | todo |
| E8 | pointer-lock promise/permission/NotSupported handling; pointerrawupdate/coalesced decision; event ordering; timeStamp | input pipeline, `tools/input-rate/` | todo |
| E9 | non-16:9 FOV unverified; locked-axis setting; vFOV references; cm/360 unaffected note | `core/fov.ts`, setting | todo |
| E10 | Stage 9 purpose wording | stage text | verified |
| E11 | n≥30 definition, exclusions, CI in tool results | metrics + analyst tools | todo |
| E12 | angular size formula + reference values | math tests, hitboxes | todo |
| E13 | bias labels/thresholds; spread separate from bias | metrics UI | todo |
| E14 | latency honesty + guidance panel | latency screen | todo |
| E15 | exact vs approximate statement; real-game confirmation step | verdict screen | todo |
| E16 | added blocking tests | `tests/core/sensitivity.spec.ts`, `tests/audit/audit.test.ts` (both run in CI via `vitest.config.ts` include `tests/**/*.{test,spec}.ts`); E3/E5/A.3 sub-items verified this milestone | partial (remaining E16 items at later milestones) |

## D. PART D items

| Ref | Item | Implementing files / tests | Status |
|---|---|---|---|
| E17 | offline analyst default; fallback on key errors; compact payloads; cost counter + cap; key only in keychain | analyst, settings | todo |
| E18 | no-internet protocol (BLOCKER.md, unverified flags, build what is verifiable, auto re-run Phase 0) | not triggered — web access available | verified |
| E19 | milestone-by-milestone delivery; full test suite + SHA-256 check + trace update at each milestone; wait for "continue" | process | verified |

## Unmapped items check

Running total of unmapped items at last check: **0** (all PART A/B/C/D items referenced above; per-item implement detail accrued as milestones land).
