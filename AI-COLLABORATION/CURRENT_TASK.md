# Current Task

**Task ID: M13-T01**
**Baseline: branch `master`, HEAD `ca2055d25481a4e13638f3ff39baa99c938d81fa`.** Working tree carries M10-M12 (uncommitted; M12 complete, Nemotron NEM-003 clean, gate 960 passing + 4 skipped / 66 files / `core/**` 100%). Nothing committed.

## Assignment

Build **Milestone 13 — polish, performance profiling, acceptance run**, per PART B 16 item 13 and section 15 ("Testing and acceptance"). Per `docs/REQUIREMENTS_TRACE.md` row 13, `todo`. This is the last build-order milestone — "acceptance run" means closing every remaining gap this project's own records have accumulated, not just a fixed list, so this task starts with a full fresh audit rather than trusting the trace's existing `todo`/`partial` labels.

## Audit finding (done BEFORE writing scope, not from memory)

Re-checked every remaining `todo`/`partial` row in `docs/REQUIREMENTS_TRACE.md` against real code. Most are **stale, already done, mislabeled** — not M13 work:
- B0.1 (LLM never does math), B2 "SciPy goldens" (`tests/core/stats.spec.ts`), B6.10 "Stage 10 verdict" (`VerdictFlow.tsx`, built in M11), E11 (n≥30/exclusions/CI — `core/bias.ts`, built in M7), E13 (spread fields separate from the label — `core/bias.ts`), E16 (±8% injection recovery test, E5 worked example, E7 25-min budget check, A.3 audit, `tools/input-rate/` — ALL already exist and pass) are all **done**, just never had their row updated when the real work landed in earlier milestones. Fixing these rows is part of this task's scope (truth-telling, not new code).
- B0.6 and B14 are meta-rows pointing at other rows; set to reflect the real sub-row states once this task's real items land.

**Real gaps, verified missing by grep/read, not assumed:**
1. 12.4: hit-feedback audio does not exist at all; the flash is 120 ms, spec says 60 ms.
2. 12.5: no tracer/hit-marker toggles exist.
3. B2: Stage 5 switching still uses 3 reusable bot groups, not `InstancedMesh` (flagged for M13 since M11).
4. E14/B2.2: no dedicated latency self-test/guidance screen — only the existing viewport HUD line.
5. E9: no "locked axis" setting — `core/sensitivity.ts` always derives vFov from a locked hFov with no inverse or toggle.
6. E15: Verdict doesn't state exact-vs-approximate in so many words, and there is no "real-game confirmation" step (log Practice Range results, compare to the simulator's prediction).
7. Section 14 item 15: no per-weapon "sens consistency" report, even though Stage 6's `PeekConditionSummary` (per weapon: Phantom/Vandal/Spectre/Ghost) already has everything needed to build one honestly.
8. B10.5 "variety": no backdrop/target-profile randomization, no personal-best markers.
9. B10.5: the 10 s start-to-first-trial budget was never measured.
10. Section 15: no visual-regression artifacts at 1920×1080/2560×1440; no keyboard-only walkthrough was done (only a focus-ring *style* exists).
11. `docs/VERIFICATION_REPORT.md` needs a final acceptance-run entry.

## Scope — M13-T01

1. **Hit-feedback audio (12.4):** WebAudio, pre-decoded buffers (no streaming), distinct headshot/bodyshot/miss cues (synthesized tones — no licensed/ripped game audio exists to use, and none is fabricated as if it were Valorant's own), adjustable volume + mute, persisted. Fix the flash to 60 ms.
2. **Tracer/hit-marker toggles (12.5):** two Settings toggles; tracer draws a brief line from a fixed hip origin to the hit point (cosmetic, analytic hit result is already computed first — toggle never affects scoring); hit-marker is a brief crosshair flash distinct from the existing bot-flash.
3. **Real `InstancedMesh` for Stage 5's bots (B2):** replace the 3 reusable bot groups with one `InstancedMesh` (still zero-allocation per frame — confirm against the existing zero-alloc test).
4. **Latency self-test + guidance screen (E14/B2.2):** a dedicated screen reusing `FrameStats`/`EventToFrameStats` already built, explaining the "software timing only" honesty caveat, with the refresh/FPS/frame/input-rate numbers the HUD already computes.
5. **FOV locked-axis setting (E9):** `hFovFromVFov` (inverse of the existing `vFovFromHFov`) in `core/sensitivity.ts`, a `fovLockedAxis: 'horizontal' | 'vertical'` setting (default `'horizontal'`, matching current behaviour — changing the default needs real Phase-0 evidence this project does not have), surfaced next to the existing "FOV behaviour unverified" flag. cm/360 math is provably unaffected (E9's own text) — a test pins that.
6. **Real-game confirmation (E15):** Verdict states plainly which parts are exact (input math) and which are approximate (hit/recoil/movement) — not just implied by field names. A small confirmation form (trials, hits, headshots, optional notes) persisted via a new store table (parallel to `stage_runs`/`solver_runs`, not localStorage — this is real log data, not a UI preference), compared against the simulator's predicted headshot rate from the same session's `conditionSummary`.
7. **Per-weapon sensitivity consistency report (section 14 item 15):** reconstruct the latest Stage 6 `PeekRunner` snapshot via the existing `conditionSummaries()`, compare accuracy/bias across Phantom/Vandal/Spectre/Ghost, flag any weapon that diverges beyond a stated threshold. Honest about needing a completed Stage 6 run; says so plainly if none exists, never invents a report from stages that don't carry per-weapon data.
8. **Variety (B10.5):** a small set of matte, non-decorative backdrop colour presets (10.1-compliant) randomized per session — cosmetic only, never touches scored physics (B0.4); personal-best markers computed from existing stored history (no new "best" state to keep in sync), shown on the block card for settle time and bias magnitude.
9. **Measured start-to-first-trial timing (B10.5):** instrument Home→first-trial and report it, honestly, rather than asserting an unmeasured number.
10. **Visual-regression baseline + accessibility walkthrough (section 15):** capture every screen at 1920×1080 and 2560×1440 via the now-working real-app driver (`tools/drive-app.mjs`, from the M12 preload-bug fix) into `tests/visual/baseline/` as the acceptance record; a real keyboard-only pass (Tab/Enter/Space, no mouse) through the main screens, verified in the running app, fixing anything unreachable. **Not building:** an automated pixel-diff/CI step — that is new tooling (e.g. a diff library) this task does not need to add to answer section 15's actual question ("does it render right at both sizes"), and is recorded as future work, not silently dropped.
11. **Trace hygiene:** fix every stale row found above to its real state; update `docs/VERIFICATION_REPORT.md` with a final acceptance-run entry (gate numbers, audit result, the measured timing, the visual-regression baseline, what remains honestly undone).
12. Full gate green; every new piece verified in the real running Electron app (not just unit tests) before this is called done, per the user's explicit standard this session.

## Explicitly NOT in M13-T01

- Rive/Lottie motion graphics (no real assets, same call as M11).
- The trial-replay crosshair-vs-target path (needs a persisted-path schema change, its own task).
- Automated visual-regression pixel-diffing in CI (see item 10).
- Any change to Riot/game facts — this milestone is app polish, not new Phase-0 verification.

## For Nemotron

Please independently verify the "stale row" audit above against the real files (don't take my word that e.g. E11/E13/E16 are already done) before syncing. Challenge in particular: whether synthesized (non-Valorant) audio tones honestly satisfy 12.4's "distinct sound" requirement without pretending to be the game's own audio; whether the real-game confirmation feature (item 6) is proportionate scope for this task; and whether skipping automated visual-diff tooling (item 10) is the right call versus actually adding it.

## History

| Task ID | Revision | Summary | Status |
|---|---|---|---|
| M13-T01 | first (current) | Milestone 13 — polish, profiling, acceptance run | IN PROGRESS |
| M12-T02 | first | Milestone 12 provenance fix + full visual verification | COMPLETE |

---

# Prior task (M12-T01) — kept below for reference

**Task ID: M12-T01**
**Baseline: branch `master`, HEAD `ca2055d25481a4e13638f3ff39baa99c938d81fa`.** Working tree carries M10 and M11 (uncommitted; M11 sanity pass done, gate 878 passing + 4 skipped / 62 files / `core/**` 100%). Nothing committed. Pre-existing untracked `.tmp-gate-test` unrelated.

**Status: COMPLETE.** Nemotron's independent review posted `REVIEWED — CLEAN` (NEM-003) for `M12-T02`, with one real observation (B0.5 provenance) that has since been fixed and ACCEPTED in `DECISIONS.md`. The app was then launched for real (the earlier "sandboxed terminal" claim was wrong — see `docs/CHANGELOG.md` 2026-11-19) and every part of M12's visual surface was checked: all 5 weapons, an animated skin, a skin with an extra part, all 3 lighting presets, both preview modes, all 3 viewmodel settings measured live in the training viewport. Final gate re-run fresh: lint/typecheck clean, 960 passing + 4 skipped across 66 files, `core/**` 100%, build clean, `docs/PROMPT.md` hash unchanged. Full detail in `docs/CHANGELOG.md`'s 2026-11-19 entries and `docs/REQUIREMENTS_TRACE.md` (B0.4, B0.5, B11, B.16). Nothing committed.

## Assignment

Start **Milestone 12 — skins system with original skins and the physics-isolation test**, per `docs/valorant-aim-lab-master-prompt-v2.md` section 11, B0.4 ("cosmetics never change physics + test"), and PART B 16 item 12. Per `docs/REQUIREMENTS_TRACE.md` B11 and B0.4 (`todo`), B.16 M12 (`todo`). This also closes the two pieces M11 honestly left open on the Weapons screen: the rotation viewer and the skin picker (no weapon geometry exists yet).

**Verified starting state:** no `skins/` directory, no weapon geometry anywhere in `src/`, no viewmodel in the training viewport, no audio. `weapons.json` has 8 weapons (Phantom, Vandal, Warden, Spectre, Ghost, Operator, Marshal, Outlaw); the spec names five for skins.

## Ambiguity to resolve (A.1.4), flagged for Nemotron

Spec line 327 reads: "Copy or recreate Riot Games' skin artwork, names, or models.eg: Primodium, Kuronami, Singularity, Phaseguard etc (at least 6 per weapon ...)". As written it is garbled — it appears to have lost a "Do not" — and it contradicts both the build-order line ("Skins system with **original** skins") and B11 in the trace ("≥6 **original** designs per weapon ×5"). **Conservative reading: do not copy or recreate Riot's artwork, names or models; the examples are Riot skin names and are NOT used.** Every skin and every weapon mesh here is original and procedural. Please challenge if you read it differently.

## Scope — M12-T01

1. **Skin schema + validator, `core/skins.ts`** (coverage-gated 100%): `skins/<weapon>/<skinId>.json` = id, name, weapon, material slots (albedo, metalness, roughness, emissive per slot), palette, optional animated material parameters, optional alternate mesh parts. The schema is **closed**: any unknown key — in particular any physics-like field (damage, fireRate, hitbox, zoom, recoil, accuracy, magazine, reload...) — is rejected, so a skin file physically cannot carry physics.
2. **30 original skins:** 6 each for Phantom, Vandal, Spectre, Ghost, Operator, original names/palettes, none using Riot skin names.
3. **Original procedural weapon geometry** (`core/weaponModels.ts` pure part data; boxes/cylinders with slot assignments, consistent scale, matte-first per 12.1) — one per skinned weapon. Skin-independent and physics-independent.
4. **Physics-isolation test (blocking):** `effectivePhysics(weapon, skinId)` from `weapons.json` + hitboxes + timing + zoom, hashed for every (weapon, skin) pair; assert all skins of the same weapon give identical hashes, hitboxes, fire timing and zoom values. Plus tests that the validator rejects physics keys and that the file set on disk is exactly the 30 expected skins, all valid.
5. **Rotation viewer + skin picker** in `WeaponsFlow.tsx`: free orbit, lighting presets, "in-scene" preview (the viewport's backdrop and eye-height framing), per-weapon skin selection persisted per device.
6. **Viewmodel visibility setting** (full / reduced / hidden) in Settings, persisted; the training viewport shows the selected weapon+skin as a viewmodel (reduced = smaller and translucent, hidden = absent). The viewmodel is a render-only object: hit detection is analytic (`src/rt/*`) and never reads the scene, and a test pins that the viewmodel mode is not an input to it.
7. Docs: `docs/REQUIREMENTS_TRACE.md` (B0.4, B11, B.16 M12, Weapons rows) and `docs/CHANGELOG.md`, only once implemented and the gate is green.

## Explicitly NOT in M12-T01

- Hit-feedback audio / 60 ms flash / tracer toggles (section 12.4-12.5) and the other M13 items from the M11 not-built list.
- Skins for Warden, Marshal, Outlaw (the spec names five weapons).
- Any copy of Riot artwork, names or models.

## Acceptance criteria

- Items 1-6 implemented; the physics-isolation test is blocking and green; full gate green (lint, typecheck, `npm run test:coverage` with `core/**` at 100/100/100/100, build); `docs/PROMPT.md` hash unchanged; docs updated to match reality, including honestly that visual output is unverified without a running app.

## For Nemotron

Please read this file, `PROJECT_STATE.md`, `SONNET_LOG.md`, `DECISIONS.md` (note NEM-002), section 11 of the spec and the repo, then append `SYNCED`/`BLOCKED`/`NEEDS CLARIFICATION` to `NEMOTRON_REVIEW.md`. Read the files themselves this time rather than relying on the trace. Challenge in particular: the conservative reading of the garbled spec line; whether a closed skin schema plus an input-independence test is a real physics-isolation guarantee or only a nominal one; and viewmodel placement relative to the no-allocation render loop.

## History

| Task ID | Revision | Summary | Status |
|---|---|---|---|
| M12-T01 | first (current) | Milestone 12 skins + physics-isolation test | COMPLETE (Claude's side) — review requested |
| M11-T02 | first | Sanity check on M11-T01 | COMPLETE |

---

# Prior task (M11-T02) — kept below for reference

**Task ID: M11-T02**
**Baseline: branch `master`, HEAD `ca2055d25481a4e13638f3ff39baa99c938d81fa`.** Working tree carries M10-T01 and M11-T01 (both uncommitted). Nothing committed. Pre-existing untracked `.tmp-gate-test` unrelated.

## Assignment

User asked for a **sanity check on Milestone 11**: re-read the spec fresh (not from memory), re-run the real gate (no fabricated numbers), and verify nothing in M11-T01 was done wrong, missed, or forgotten. Fix only what is 100% required and valid; if nothing is wrong, say so instead of inventing work. Review task, not new implementation.

## Scope — M11-T02

1. Claude re-reads `docs/valorant-aim-lab-master-prompt-v2.md` section 10 (10.1-10.5), section 13, 12.5-12.6, and `docs/REQUIREMENTS_TRACE.md` B.12 plus every row that M11 touched, then checks each clause against the actual files under `src/renderer/src/**`, `src/shared/**`, `core/color.ts`, `src/main/{store,index}.ts`, `src/preload/index.ts`, `src/analyst/tools.ts` (`diffSummaries`) and `src/renderer/src/viewport.ts` (`setEnemyColor`).
2. Claude re-runs lint, typecheck, `npm run test:coverage`, `npm run build` via PowerShell and reports real output.
3. Nemotron independently reviews the same checkpoint and posts `SYNCED` then `REVIEWED — CLEAN` or `REVIEWED — FINDINGS` for `M11-T02` (this also discharges the `REVIEW REQUESTED` still pending from M11-T01).
4. Findings are dispositioned per `RULES.md` step 5; fixes only for findings that are real and required, not for the documented not-built list (path replay, rotation viewer/skin picker, Rive/Lottie, B10.5 variety, dedicated latency screen, InstancedMesh, live GUI check).

## For Nemotron

Please independently verify M11-T01 rather than assume it is correct because it says `COMPLETE`. Read section 10/13/12.6 fresh, the real files, and the trace's B.12 rows, then post `SYNCED`/`BLOCKED`/`NEEDS CLARIFICATION` and your findings (or a clean bill). In particular challenge whether the not-built list is complete and honest, and whether anything the spec requires is neither built nor listed.

## History

| Task ID | Revision | Summary | Status |
|---|---|---|---|
| M11-T02 | first (current) | Sanity check on M11-T01 | COMPLETE — Claude found and fixed real gaps; Nemotron's NEM-002 clean bill REJECTED in DECISIONS.md |
| M11-T01 | first | Milestone 11 UI system | COMPLETE (review discharged by NEM-002, which missed the gaps) |

---

# Prior task (M11-T01) — kept below for reference

**Task ID: M11-T01**
**Baseline: branch `master`, HEAD `ca2055d25481a4e13638f3ff39baa99c938d81fa`.** Working tree carries M10-T01
(uncommitted, reviewed clean in M10-T02: NEM-001 ACCEPTED) plus the collaboration-loop fix
(`RULES.md` steps 6-7, `scripts/check-test-shell.cjs`). Nothing committed. Pre-existing untracked
`.tmp-gate-test` unrelated, leave alone.

**Status: COMPLETE (Claude's side).** Gate verified: lint/typecheck clean, 867 passing + 4 skipped across 60 files, `core/**` 100%, build clean, `docs/PROMPT.md` SHA-256 unchanged. Full file list, ambiguity resolutions and the explicit NOT-BUILT list (trial path replay, rotation viewer/skin picker, Rive/Lottie, B10.5 variety, dedicated latency screen, InstancedMesh, any live GUI check) are in `docs/CHANGELOG.md` ("Milestone 11 complete") and `docs/REQUIREMENTS_TRACE.md` B.12.

**IMPLEMENTATION COMPLETE — REVIEW REQUESTED** (`RULES.md` step 6). Please review the working tree against section 10/13 and append `REVIEWED — CLEAN` or `REVIEWED — FINDINGS` to `NEMOTRON_REVIEW.md` tagged `M11-T01`. Worth your particular scrutiny: that the not-built list is honest and complete; that `diffSummaries` (extracted from `tools.ts`) did not change `compare_sessions` behaviour; and that the viewport `setEnemyColor`/`enemyHex` change touched only cold paths.

## Assignment

Start **Milestone 11 — UI system, all screens, motion graphics, colour calibration**, per
`docs/valorant-aim-lab-master-prompt-v2.md` section 10 (B10.1-B10.5, the UI design system), section 13
(motion graphics), section 12.5-12.6 (hit feedback toggles, colour calibration cross-ref), and PART B 16
item 11. Per `docs/REQUIREMENTS_TRACE.md` B.12 (B10.1-B10.5 all `todo`/`partial`) and B.16, M11 is `todo`
and M10 is the last `complete` milestone. Per E19, delivered as one milestone, not split with M12 (skins).

**Current state this milestone starts from** (verified by reading the actual files, not assumed): `App.tsx`
is a flat developer menu (one button per stage, no Home/Verdict/Settings/History/Analysis/Weapons screens);
`tokens.css` already has the exact B10.3 colour tokens and the three B10.2 font-family declarations, but no
loaded font files (system font fallback only), no type scale, no contrast verification, no high-contrast/
reduced-saturation mode, no colour calibration tool; Stage 0/1-2/3/5/6/7/8/9 screens are functional but have
no flick scatter plot, no charts, no design pass; M10's `analyst:*` IPC has zero UI caller anywhere in the
renderer; there is no Settings, Verdict, Analysis, History, or Weapons&skins screen at all.

## Scope — M11-T01

1. **Design tokens (B10.1-B10.3):** finish `tokens.css` — the 12/14/16/20/28/44px type scale with tabular
   figures, line-height 1.4 body / 1.1 headings, contrast ≥7:1 body / ≥4.5:1 secondary (verified by a new
   pure, tested `core/colour.ts` contrast-ratio function — reusing the project's established pattern of
   putting verifiable math in `core/` even for UI-adjacent features, per `core/display.ts`/`core/hitboxes.ts`
   precedent); load Barlow Condensed/IBM Plex Sans/JetBrains Mono as local font files (new dependency:
   `@fontsource/*` packages — open-license, bundled offline, no CDN fetch, consistent with the app's
   offline-first posture) rather than system-font fallback; high-contrast and reduced-saturation theme
   variants; the one monitor-gamma check image in setup (reuse an existing or generate a minimal test
   pattern — flagged below if no verified source image exists).
2. **App shell rebuild (B10.4 #1 Home):** replace the flat button menu with the specified Home screen (last
   verdict at a glance, "Resume"/"New assessment" as the only two primary actions, system health strip:
   polling Hz/FPS/raw input status) plus real navigation to the new screens below. Existing stage screens
   keep their routes; this is additive, not a rewrite of the stage runners.
3. **Settings screen (B10.4 #9):** the first UI consumer of M10's `analyst:*` IPC — API key input (write-only,
   never displays the stored key), model choice, running cost counter + monthly cap editor, offline/live
   indicator; plus hardware/display/crosshair/colour settings (linking to the existing Stage 0 profile and
   `CrosshairEditor`, not duplicating their logic) and data export/delete.
4. **Verdict screen (B10.4 #6, Stage 10 per section 6's table):** renders `AnalystOutput` (M10's schema) and
   `Recommendation` as specified — DPI/sens/cm/360/scoped multiplier with copy buttons, confidence/evidence/
   limitations/next steps, a restrained verdict-reveal animation (section 13).
5. **Analysis view (B10.4 #5):** direction bias chart (L vs R), gain-error-vs-distance regression plot,
   tracking time-on-target timeline, trial replay scrubber. Hand-rolled SVG (no new charting dependency —
   data volumes are small, requirements are specific/custom with the shape+text colour redundancy rule from
   10.3, which a generic chart library would fight); chart data-shaping functions are pure and tested.
6. **Block result card (B10.4 #4):** add the flick scatter plot (endpoint error in target-radius units,
   circle for the head) to the existing block-result display in `StageFlow.tsx`, reusing the scatter
   component built for (5).
7. **History screen (B10.4 #8):** sessions list, trend lines for key metrics, compare two sessions (reuses
   M10's `compare_sessions` tool math via the existing IPC, does not reimplement it).
8. **Weapons & skins screen (B10.4 #7):** per-weapon spec panel with verified/unverified badge and a
   rotation viewer; the skin picker half is blocked on M12 (skins system does not exist yet) and is built as
   an honest "skins arrive in a later milestone" placeholder, not faked.
9. **Interaction rules (B10.5):** audit against the 11 listed rules; most (pause/Esc, skip, autosave, crash
   recovery) are already true at the stage-runner level and need only be confirmed, not rebuilt; new work is
   the 10s-to-first-trial budget on the new Home screen, keyboard-first reachability audit across the new
   screens, and the "Reduce motion" setting (ties into 10).
10. **Motion graphics (section 13):** UI micro-motion via CSS/WAAPI (120-220ms, ease-out in/ease-in out,
    transform/opacity only) on the new screens; a "Reduce motion" setting that disables it and also honours
    the OS `prefers-reduced-motion` media query. **Ambiguity flagged below:** Rive/Lottie-authored motion
    graphics (onboarding, stage transitions, CPI-audit ruler animation, verdict reveal, loading states) are
    NOT implemented with real Rive/Lottie assets this task — there is no existing animated asset and
    fabricating one would be inventing content the spec never verified. The verdict reveal and loading
    states are instead built with the same CSS/WAAPI motion (numbers counting in with tabular figures, the
    cm/360 line drawing in, <1.2s, skippable — the *behavior* 13 specifies, via a technique already allowed
    by the same section, not a Rive file).
11. **Colour calibration tool (10.3/12.6):** the tool screen — user supplies an in-game screenshot, selects
    the enemy outline, the app samples and stores exact colour values, checks contrast against the chosen
    backdrop/crosshair colour, warns below 3:1. The colour-sampling and contrast-check math is pure and
    tested in `core/colour.ts`; the screenshot/selection UI is the renderer part.
12. Tests: new pure logic (contrast ratios, colour sampling, chart data-shaping, trend/compare math reused
    from M10) gets direct unit tests in `tests/core/*` or `tests/renderer/*` as appropriate, matching every
    prior milestone's precedent of testing logic, not JSX. No new testing framework is added for component
    rendering — no milestone to date has component-rendered tests (all 54 existing test files are
    core/sim/main logic only), and introducing one is out of scope for a UI-content milestone.
13. Update `docs/REQUIREMENTS_TRACE.md` (B.12 B10.1-B10.5, B.16 M11 row, and every other row this trace
    already tagged "→ M11") and `docs/CHANGELOG.md` once implementation + gate are green.

## Explicitly deferred — NOT in M11-T01

- Skin picker content and the skins system itself (M12) — Weapons & skins screen ships the spec-panel half
  only, with an honest placeholder for skins.
- Visual regression pixel-snapshot testing (section 15's "snapshots of every screen at 1920×1080/2560×1440")
  — this reads as the M13 "polish, profiling, acceptance run" step, not the UI-content milestone; M11 still
  satisfies section 15's *accessibility checks* (contrast, keyboard-only, reduced-motion), just not pixel
  snapshots.
- A measured scoped-multiplier candidate, cross-session `updatesSoFar` counter, stages 3-8 wired into the
  analyst tool layer — pre-existing, already-documented gaps from earlier milestones, unrelated to UI.
- Rive/Lottie-authored motion graphics content (see point 10) — CSS/WAAPI covers the specified *behavior*;
  real animated assets are future work if the user wants to commission/author them.

## For Nemotron

Please independently read section 10 (B10.1-B10.5), section 13, and `docs/REQUIREMENTS_TRACE.md`'s B.12
rows plus every "→ M11" tagged row elsewhere in the trace, against the actual repo state (not the trace's
claims) before posting `SYNCED`/`BLOCKED`/`NEEDS CLARIFICATION`. Flag now if you disagree with: adding
`@fontsource/*` as a new dependency for offline-bundled fonts (point 1); the CSS/WAAPI-only motion-graphics
call over fabricating Rive/Lottie assets (point 10); deferring visual-regression pixel snapshots to M13
while still doing accessibility checks now (deferred section); not adding a React component-testing
framework, consistent with every prior milestone's precedent (point 12); or the Weapons&skins
skin-picker-as-placeholder split with M12 (point 8).

## History

| Task ID | Revision | Summary | Status |
|---|---|---|---|
| M11-T01 | first (current) | Milestone 11 — UI design system, 9 screens, motion graphics, colour calibration | COMPLETE (Claude's side) — review requested |

---

# Prior task (M10-T02) — kept below for reference

**Task ID: M10-T02**
**Baseline: branch `master`, HEAD `ca2055d25481a4e13638f3ff39baa99c938d81fa`.** Working tree:
M10-T01's implementation (`src/analyst/**`, `src/main/{keychain,anthropicClient,analystDataSource,
costState}.ts`, diffs in `src/main/index.ts`/`src/preload/index.ts`/`src/sim/stageRunner.ts`/
`tsconfig.node.json`, tests), plus the just-added collaboration-loop fix (`AI-COLLABORATION/RULES.md`
steps 6-7, `scripts/check-test-shell.cjs` wired as `pretest`/`pretest:coverage` in `package.json`). Nothing
committed. Pre-existing untracked `.tmp-gate-test` unrelated, leave alone.

## Assignment

User asked for a **sanity check on Milestone 10** — re-read the spec fresh (not from memory, to rule out
context loss across the session), re-run the real gate commands (no fabricated numbers), and independently
verify nothing in the M10-T01 scope was done wrong, missed, or forgotten. Fix only what is 100% required
and valid; if nothing is wrong, say so plainly instead of inventing busywork. This is a **review task, not
a new implementation** — scope is verification, not new features.

## Scope — M10-T02

1. Claude re-reads `docs/valorant-aim-lab-master-prompt-v2.md` section 9 (B9.1-B9.5), the PART C B2 LLM row,
   and E17 fresh, plus `docs/REQUIREMENTS_TRACE.md`'s B.11/B2/B1.3 rows, and cross-checks every clause
   against the actual files in `src/analyst/**`/`src/main/{keychain,anthropicClient,analystDataSource,
   costState}.ts` — not against memory of the prior implementation session.
2. Claude re-runs (via PowerShell, native `C:\AimCorrector` path per the documented environment note):
   `npm run lint`, `npm run typecheck`, `npm run test:coverage`, `npm run build` — and reports the real
   output, not a recollection of the M10-T01 numbers.
3. Nemotron independently reviews the same checkpoint against the same spec sections and either confirms
   clean or raises findings with evidence, per `RULES.md` steps 2-3 and 7 (this is the post-implementation
   review that was still pending from M10-T01).
4. Any finding either side raises is dispositioned per `RULES.md` step 5 (`ACCEPTED`/`REJECTED`/`DEFERRED`/
   `INVESTIGATING`/`FIXED`) in `DECISIONS.md` before this task is marked complete. Fixes happen only for
   findings that are both real and required — not for style preferences or already-documented/deferred
   gaps (e.g. stages 3-8 not wired into tools, M11 UI, is already a known, intentional gap).

## For Nemotron

Please independently re-verify the M10-T01 checkpoint (do not assume it is correct because it says
`COMPLETE`): read `docs/valorant-aim-lab-master-prompt-v2.md` section 9 + PART C B2 + E17 fresh, the actual
files under `src/analyst/**` and `src/main/{keychain,anthropicClient,analystDataSource,costState}.ts`, and
`docs/REQUIREMENTS_TRACE.md`'s B.11/B2/B1.3 rows, then post a `SYNCED`/`BLOCKED`/`NEEDS CLARIFICATION` entry
to `NEMOTRON_REVIEW.md` for this task, followed by your own findings (or a clean bill) once you've reviewed
the code itself — this is the review the earlier `REVIEW REQUESTED` announcement was asking for.

## History

| Task ID | Revision | Summary | Status |
|---|---|---|---|
| M10-T02 | first (current) | Sanity check on M10-T01 — independent re-verification against the spec, real gate re-run, Nemotron post-implementation review | COMPLETE — both sides REVIEWED CLEAN (NEM-001 ACCEPTED) |
| M10-T01 | first (current) | Milestone 10 LLM analyst — tools/schema/prompt/corrections/offline+live analyst/keychain/cost cap/IPC, logic layer only | COMPLETE |

---

# Prior task (M10-T01) — kept below for reference

**Task ID: M10-T01**
**Baseline: branch `master`, HEAD `ca2055d25481a4e13638f3ff39baa99c938d81fa`** ("Milestone 9 sanity-check
corrections: candidate staleness and resume drift."). Working tree otherwise clean except the
pre-existing untracked `.tmp-gate-test` (unrelated, leave alone) and this `AI-COLLABORATION/` directory.

**Status: COMPLETE.** All 12 scope items implemented, gate verified green (lint/typecheck/
794 passing+3 skipped/54 files/`core/**` 100%/build). Full detail in `docs/CHANGELOG.md` ("Milestone 10
complete"), `docs/REQUIREMENTS_TRACE.md`, and `SONNET_LOG.md`'s matching entry. Nothing committed — the
working tree itself is the checkpoint for Nemotron's review. Awaiting the user's next assignment (Milestone
11, or Nemotron's review findings on this one) before starting a new task.

**IMPLEMENTATION COMPLETE — REVIEW REQUESTED** (per `RULES.md` step 6, added 2026-11-18). Please review the
M10-T01 checkpoint described above and append a `REVIEWED — CLEAN` or `REVIEWED — FINDINGS` entry to
`NEMOTRON_REVIEW.md` tagged `M10-T01`, per `RULES.md` step 7.

## Assignment

Start **Milestone 10 — LLM analyst**, per `docs/valorant-aim-lab-master-prompt-v2.md` section 9 (B9.1–B9.5),
section 8.7's `Recommendation` contract (already built, M9), PART C item B2 (Anthropic API / keychain / model
choice / tool calling / JSON-schema-constrained output), and PART D E17 (cost controls, offline-first,
never-fail-a-session-on-key-problems). Per `docs/REQUIREMENTS_TRACE.md` B.16, M10 row is `todo`; M9 is the
last `complete` milestone. Per E19, this is one milestone, delivered as one reviewable pass — not split
with M11 (UI).

## Scope — in for M10-T01

1. **Tool registry (B9.2)** — `src/analyst/tools.ts`: the 10 named deterministic tools
   (`get_session_summary`, `get_stage_metrics`, `get_directional_bias`, `run_solver_update`, `compute_sens`,
   `best_dpi_candidates`, `get_weapon_spec`, `get_hardware_profile`, `get_trial_replay`, `compare_sessions`),
   each a thin, pure adapter over existing `core/*` functions (`core/bias.ts`, `core/solver.ts`,
   `core/sensitivity.ts`, `core/weapons.ts`, `core/stage0.ts`) and the existing store records
   (`src/shared/runRecords.ts`, `src/main/store.ts`). Tools never compute arithmetic themselves — they call
   existing tested core functions and reshape the result — per the master prompt's "deterministic math is
   never done by the LLM" rule and "no number in the output that is absent from tool results."
2. **Output schema (B9.4)** — `src/analyst/schema.ts`: the exact constrained-JSON contract from section 9.4
   (`headline`, `findings[]`, `diagnosis[]`, `corrections[]`, `recommendation: Recommendation|null`,
   `requestedData[]`), reusing the M9 `Recommendation` type from `core/recommendation.ts` unchanged. Includes
   a runtime validator (no new dependency — hand-written guard, mirroring the style of
   `core/weapons.ts`'s `validateWeaponsConfig`).
3. **System prompt (B9.3 / B7)** — `src/analyst/prompt.ts`: section 9.3's system prompt reproduced
   **verbatim**, plus a pure function that appends the player profile. Terminology must match section 7
   exactly (overflick/underflick, scale error vs offset error, axis drift, lag, over-correction, left-/right-
   flick bias) — no synonyms invented.
4. **Corrections mapping (B9.5)** — `src/analyst/corrections.ts`: the deterministic finding→correction table
   from section 9.5 (each entry: `action`, `why`, `howToPractice`, `expectedEffect`), used by both the
   offline analyst and as the menu the live LLM is constrained to draw from.
5. **Offline rules-based analyst (B2 "Offline mode", E17)** — `src/analyst/offlineAnalyst.ts`: emits the
   *exact same* schema as the LLM path using only tool outputs + the corrections table, no network call. This
   is the default and must work with zero API key configured.
6. **Live Anthropic analyst (B2, E17)** — `src/analyst/anthropicAnalyst.ts`: `@anthropic-ai/sdk` tool-calling
   loop, model setting defaulting to a Sonnet-class model with an Opus-class option for the final verdict
   only, final output constrained to the schema from (2) and validated before it ever reaches the UI. Runs
   **only in the main process** (Node/Electron) — the API key never crosses into the renderer. Sends only
   compact computed summaries (tool results), never raw per-event streams; calls once per completed
   block/stage and once for the final verdict, not per trial; identical requests (same tool-result payload +
   prompt revision) are cache-hit from an in-memory LRU, not re-sent.
7. **Key storage (E17 "store the key only in the OS keychain")** — `src/main/keychain.ts`: wrap Electron's
   built-in `safeStorage` (no new dependency — it's already in Electron; backed by DPAPI on Windows,
   Keychain on macOS, libsecret on Linux) to encrypt the key at rest in a small file in the userData
   directory, decrypt only in-memory in the main process. Never written to the SQLite DB, logs, or exports.
   IPC surface in `src/main/index.ts` / `src/preload/index.ts`: `analyst:setKey`, `analyst:hasKey` (boolean
   only, never returns the key material to the renderer), `analyst:clearKey`.
8. **Cost tracking + cap (E17)** — `src/analyst/costTracker.ts`: pure token/cost accounting (input + output
   tokens × published per-model rates, stored as plain numbers so the math is auditable) plus a user-set
   monthly cap; once the running total crosses the cap, `anthropicAnalyst` must refuse to call the API and
   the caller falls back to the offline analyst with a visible reason string — never silently.
9. **Never-fail-a-session guarantee (E17)** — any Anthropic call failure (missing key, 401/invalid key, 429,
   network error, cap reached) must resolve to the offline analyst's output plus a reason, never throw out
   to the UI and never block the session.
10. **B1.3 tie-in** — when `get_weapon_spec`/`get_session_summary` tool output includes a weapon flagged
    `unverified`, both the offline analyst and the live prompt's constrained output must surface that as a
    `finding`/`limitation` whenever that weapon influenced the result, per the existing "Unverified weapon
    data" rule.
11. Tests: `tests/analyst/*.spec.ts` covering tools (pure adapters, no live network), schema validation
    (accepts the exact shape, rejects malformed/extra-field payloads), prompt verbatim text + terminology,
    corrections table completeness against section 9.5's listed cases, offline analyst end-to-end against
    fixture tool outputs, cost tracker cap behaviour, keychain wrapper with `safeStorage` mocked. Live
    Anthropic network calls are never exercised in the test suite (no real API key in CI) — the tool-calling
    loop is tested against a mocked SDK client.
12. Update `docs/REQUIREMENTS_TRACE.md` B.11 (B9.1–B9.5) and B.16 (M10 row) to `done`/`complete` with the
    real file list, and `docs/CHANGELOG.md`, once implementation + tests + full gate are green.

## Explicitly deferred — NOT in M10-T01 (belongs to M11 "UI design pass" per the M9 trace note)

- Any renderer screen/component: no Verdict-screen rendering of the schema, no Settings-panel UI for the
  API key input, model choice, or the cost counter display. M10 ships the data/IPC/logic layer only; M11
  wires it into the screens listed in section 10.4 (#6 Verdict screen, #9 Settings). `analyst:hasKey` /
  `analyst:setKey` / cost-counter IPC are built now so M11 has something real to call.
- No change to Stage 1–9 runners, solver, or `Recommendation` construction — M10 only *reads* their output
  via tools, per B9.2.

## Acceptance criteria

- All items in Scope §1–11 implemented and covered by tests.
- Full gate green: `npm run lint`, `npm run typecheck`, `npm run test:coverage` (core/** must stay
  100/100/100/100; `src/analyst/**` is not core/** so no coverage gate applies there, but every pure function
  must have at least one direct test), `npm run build`.
- No secret (API key) ever appears in a committed file, log output, or test fixture.
- `docs/REQUIREMENTS_TRACE.md` and `docs/CHANGELOG.md` updated to match reality.

## For Nemotron

Please read this file, `PROJECT_STATE.md`, `SONNET_LOG.md`, `DECISIONS.md`, and verify against the actual
repo/HEAD — then append a `SYNCED` / `BLOCKED` / `NEEDS CLARIFICATION` entry to `NEMOTRON_REVIEW.md` per
`RULES.md` step 2. In particular, flag now if you disagree with: the main-process-only placement of the live
API call (point 6), the "Electron `safeStorage`, no new dependency" choice for key storage (point 7) over
adding `keytar`, or the M10/M11 scope split (deferred section above).

## History

| Task ID | Revision | Summary | Status |
|---|---|---|---|
| M10-T01 | first (current) | Milestone 10 LLM analyst — tools/schema/prompt/corrections/offline+live analyst/keychain/cost cap/IPC, logic layer only | COMPLETE |
