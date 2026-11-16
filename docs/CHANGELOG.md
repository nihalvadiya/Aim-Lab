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
