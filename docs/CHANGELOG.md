# CHANGELOG — AimLab-V

Additive log. Every ambiguity resolution, every change of a starting default validated by simulation, and every event of note is appended here. Oldest first.

## 2026-11-17

- **Milestone 0 started** (Phase 0 verification per PART A.2; delivery order per PART D E19).
- **Ambiguity resolution (A.1.4):** the user instruction referenced `docs/PROMPT.md`, which did not exist. The only document present was `docs/valorant-aim-lab-master-prompt-v2.md`, whose PART A.1 mandates "Save this entire document unchanged as `docs/PROMPT.md`". Chose the reading that this file *is* the master prompt. It was copied byte-for-byte to `docs/PROMPT.md` (SHA-256 verified identical: `B208DF91F5469F68C01F145980E0CF5D30F42C8CC56CD6E12BA32CC3D9B9DC8A` for both files), marked read-only, and the hash stored in `docs/PROMPT.sha256`. No text was modified.
- `docs/PROMPT.sha256` created as specified above.
- `docs/REQUIREMENTS_TRACE.md` created with every spec item mapped at status `todo`.
- Phase 0 research began; results will land in `docs/VERIFICATION_REPORT.md` and `data/verified/*.json`.

## 2026-11-17 — Milestone 0 complete

- **Phase 0 finished.** All 15 A.2 items researched from current internet sources (retrieval date 2026-11-17; current Valorant patch 13.10, published 2026-11-10). Report: `docs/VERIFICATION_REPORT.md`. Machine-readable: `data/verified/01..15-*.json` (14 fact files + constants inventory), all JSON-validated.
- Verdicts: items 1–3 confirmed (0.07°/count — community-verified with honest provenance caveat; formulas incl. golden 46.65; FOV 103° h @16:9). Aspect-ratio FOV behaviour remains a genuine recorded conflict (handled per E9: 16:9-only semantics + unverified flag). Marshal zoom corrected to 3.5x; Ghost confirmed zoom-less; new weapon **Warden** (patch 13.06) added; current weapon datamine resolved Vandal 9.75 / Ghost mag 13 / Operator 0.6 / Phantom 0–20 m band. Walk speed corrected to ~3.3 m/s. Anthropic model IDs corrected to `claude-sonnet-5-5` / `claude-opus-5-5`. keytar confirmed archived → Electron `safeStorage` chosen. TS7-vs-TS5 conservative choice recorded (pin 5.x).
- **A.2 item 11 runtime measurement** (`tools/input-rate/index.html` committed): verdict `unresolved in this environment` — an agent cannot move a real 1000 Hz mouse. Engineering decision safe regardless per doc-level evidence: pointerrawupdate-first + getCoalescedEvents in-order processing (correct under either delivery mode, E8), live events/s HUD, Stage 0 first-launch run of the page.
- **Gate decision: PASSED.** No verified fact contradicts core math; `docs/BLOCKER.md` not created. All `corrected` values carried into data files; all `unresolved` values to be surfaced as flags in the UI.
- Phase 0 run itself satisfies the A.3 prerequisite for item 1–3 sanity; the full A.3 independent audit (10,000 randomized cases + edge cases) is scheduled with Milestone 2 (core math module).
- SHA-256 check on `docs/PROMPT.md` at gate: `B208DF91F5469F68C01F145980E0CF5D30F42C8CC56CD6E12BA32CC3D9B9DC8A` — unchanged from `docs/PROMPT.sha256`.

## 2026-11-17 — Milestone 1 complete

- **Delivered:** git repo; `package.json`; strict `tsconfig.node.json` / `tsconfig.web.json` (strict, noUncheckedIndexedAccess, noImplicitOverride, noFallthroughCasesInSwitch); eslint flat config with `@typescript-eslint/no-explicit-any: error` (PART B 2 "no any"); `vitest.config.ts`; `electron.vite.config.ts` (main/preload/renderer); minimal runnable stubs (`src/main/index.ts` incl. the E8 pointer-lock permission handler granting for own window only, `src/preload`, react renderer shell with the B10.3 colour tokens as CSS variables); `.github/workflows/ci.yml` — windows-latest, node 22: `lint → typecheck → test → build`.
- **Blocking tests live now** (19 passing): prompt integrity = A.1.1 as a CI test (SHA-256 match + read-only attribute), version pins = A.2 item 14 as a CI test (verified latest + recorded deviations + compatible tooling pins). Math goldens etc. follow with their milestones per PART B 16.
- **Gate run local results: lint OK, typecheck OK, 19/19 tests pass, `electron-vite build` bundles main (1.02 kB) / preload (0.16 kB) / renderer artifacts, electron 45.3.3 binary smoke-launched and killed cleanly.**
- **Recorded version decisions (A.1.4 conservative readings, all in the version-pins test):**
  - `typescript@5.9.3` — newest of the 5.x line; npm latest is TS 7.0.2 (the new native line); staying on 5.x until typescript-eslint ecosystem compatibility is proven.
  - `vitest@4.1.12` — npm latest (5.1.0) requires node ≥22.12; this machine runs node v20.20.2 and E19 requires the suite to run at every milestone remainder; CI (node 22) can adopt vitest 5 later.
  - `eslint@9.39.5` — npm latest is 10.15.0; pinned typescript-eslint 8.73.0 supports ^8.57 || ^9. npm itself notes 9.39.5 is EOL; revisit with the typescript-eslint upgrade as one unit.
- **Environment facts recorded:** local node is v20.20.2 — npm warns EBADENGINE for electron/@electron/get/better-sqlite3/@electron/rebuild (all declare node ≥22.12). Install completes; electron's postinstall binary download had to be completed manually (`node node_modules/electron/install.js`). CI uses node 22 to satisfy engines. better-sqlite3 is not exercised before its milestone, so the node-20/22 native gap stays on record until then.
- SHA-256 check on `docs/PROMPT.md`: PASS (`B208DF91…D9B9DC8A`, unchanged).

## 2026-11-17 — Milestone 2 complete

- **Delivered:** `core/sensitivity.ts` — every PART B 4 function: `cmPer360`, `sensFromCm`, `edpi`, `degPerCount`, `roundToValorantPrecision` (all E5 fields), `bestDpiForTarget` (E5 ranking: post-rounding error → higher sens → Synapse tier factory/hundred/other), `angleToPixels`/`pixelToAngle` (exact rectilinear projection), `vFovFromHFov`, `scopedDegPerCount` with ScopeModel A/B/C (B1.5 + E3), `keepScopedFeelMultiplier` (E3 conversion rule), `roundHalfUpDecimal` with the defined tie rule, `SYNAPSE_FACTORY_DPIS`. Constants come from root `valorant.config.json` (yaw 0.07, FOV 103, 3-decimal sens, DPI range 200–6400, 220 IPS / 80% guard = 176).
- **A.3 audit shipped:** `tests/audit/fixedpoint.ts` is a genuinely independent re-implementation — exact BigInt fixed-point arithmetic at scale 1e18 (inputs as decimal strings, never doubles), tan/atan via continued-fraction expansions, string-digit rounding. `tests/audit/audit.test.ts` runs both implementations over 10,000 deterministic randomized cases (mulberry32 seed 0x5eed) + the A.3 edge cases (DPI 200/6400, sens 0.001/10, all six zoom levels, aspects 16:9/16:10/4:3, near-vertical angles). Fails above 1e-9 relative. **Overall maximum observed relative error: 5.503e-14**; written to generated `tests/audit/audit.report.md` (states max per function).
- **Bugs the audit found and fixed:**
  - `pixelToAngle` divided by `tan(hFov/2)`; the exact inverse of `angleToPixels` requires **multiplying** (tan θ = (2px/w)·tan(H/2)). Caught by the inverse round-trip property test before the audit sweep ran.
  - The audit's own first atan continued fraction paired each denominator (2i+1) with numerator (i·x)²; Lambert's correct form pairs (2i+1) with ((i+1)·x)². Caught by the randomized sweep (errors up to 3% at x≈1); fixed and re-verified to ≤6e-16 against Math.atan.
- **Ambiguity resolution (A.1.4) — rounding tie rule:** the app defines the one rounding rule as decimal half-up (ties away from zero), computed on the canonical decimal *string* of the value (`roundHalfUpDecimal`) to dodge double-representation artifacts. The A.3 audit avoids feeding exact-tie inputs from randomized cases because an exact 5-tie is generally not representable in IEEE-754 and a double-vs-decimal disagreement there would be representation noise, not a formula error; the dedicated unit tests pin the tie behaviour on representable values instead.
- **Ambiguity resolution (A.1.4) — audit tolerance for difference quantities:** the 1e-9 relative gate applies to every pure formula directly. For `round.deltaCm` / `round.deltaPercent` (differences of two near-equal cm values), double subtraction amplifies the ~1e-16 input error by cm/Δcm, so these two pairs are gated at relative 1e-9 OR cancellation-aware absolute 1e-13·requestedCm, whichever is looser. The underlying `exactCm`/`requestedCm` remain gated at strict 1e-9 relative.
- **Audit input note:** randomized sensitivity strings are generated with 3–6 fractional decimals and the back-conversion check feeds `cm.toFixed(17)` so the audit's 18-decimal input limit cannot manufacture or mask error.
- Tooling: `vitest.config.ts` include widened to `tests/**/*.{test,spec}.ts` (re-check gap fix); `tsconfig.node.json` now includes `core/**/*` so typecheck covers the math module; the A.3 sweep test carries a 120 s explicit budget (10,000 BigInt continued-fraction cases exceed vitest's 5 s default).
- Gate run local results: **lint OK, typecheck OK, 53/53 tests pass (31 spec + 3 audit + 19 tooling), build OK.**
- SHA-256 check on `docs/PROMPT.md`: PASS (unchanged).
