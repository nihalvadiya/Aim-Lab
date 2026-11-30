# Project State — AimLab-V (AimCorrector)

Owner: Claude. Last verified: 2026-11-18 (post-M10), against repo on disk.

## What this is

`aimlab-v` — "Valorant sensitivity finder and aim diagnostic" (package.json
description). Electron + React 19 + Three.js desktop app, TypeScript strict,
Vite build (`electron-vite`), Vitest for tests, `better-sqlite3` for local
storage. Node >=20.19.

## Git baseline

- Branch: `master` (no other local/remote branches; no remote configured).
- HEAD: `ca2055d25481a4e13638f3ff39baa99c938d81fa` —
  "Milestone 9 sanity-check corrections: candidate staleness and resume drift."
  Milestone 10 (below) is implemented on disk but **not yet committed** —
  nothing is committed without the user's explicit instruction.
- Working tree: `.tmp-gate-test` (1 byte, content "1", pre-existing, not part
  of any tracked milestone work, leave it alone) plus all new/modified M10
  files (see the M10 CHANGELOG entry and `docs/REQUIREMENTS_TRACE.md` for the
  full file list) and this `AI-COLLABORATION/` directory, all untracked or
  modified pending a commit.

## Authoritative docs (pre-existing, not duplicated here)

- `docs/PROMPT.md` / `docs/valorant-aim-lab-master-prompt-v2.md` — the
  original spec ("PART A/B/C/D", item refs like B4, E8, M1–M13). Read-only
  (`PROMPT.md` is chmod 444); integrity checked via `docs/PROMPT.sha256`.
- `docs/REQUIREMENTS_TRACE.md` — per-item/per-milestone status trace. This
  is the real source of truth for "what's done" — consult it before
  claiming any feature state.
- `docs/CHANGELOG.md` — per-milestone change history + sanity-check fixes.
- `docs/VERIFICATION_REPORT.md` — verification evidence.

This `AI-COLLABORATION/` directory is a second, narrower layer on top of
those: it tracks the Claude↔Nemotron handoff/review loop, not the project
spec itself. Do not fork facts between the two — `docs/REQUIREMENTS_TRACE.md`
wins on feature status.

## Milestone status (per `docs/REQUIREMENTS_TRACE.md` B.16, as of HEAD)

| M# | Content | Status |
|---|---|---|
| 1 | repo, tooling, strict TS, CI | verified |
| 2 | `core/sensitivity.ts` + tests, 100% coverage gate | verified |
| 3 | raw input, 3-loop architecture, latency HUD | verified |
| 4 | Stage 0 calibration (CPI audit, checklist, display calib, DPI lock) | verified |
| 5 | scene, targets, hit testing, crosshair editor | verified |
| 6 | weapon data model, fetch/verify pipeline, behaviours | done |
| 7 | Stages 1–2 + solver | done |
| 8 | Stages 3–8 (tracking/switching/peek/scoped/spray) | complete |
| 9 | blind A/B + `Recommendation` object | complete |
| 10 | LLM analyst (tools, prompt, schema, offline/live analyst, keychain, cost cap — logic/IPC layer only) | **complete** |
| 11 | UI system, screens, motion, colour calibration (incl. Verdict/Settings screens for M10's output) | **complete** (not built: path replay, rotation viewer/skin picker, Rive/Lottie, B10.5 variety, latency screen; no live GUI check) |
| 12 | skins + physics-isolation test | **complete** (30 original skins + provenance for 5 weapons; Nemotron's NEM-003 review clean; fully verified in the running app 2026-11-19, which also found and fixed three bugs along the way) |
| 13 | polish, profiling, acceptance | todo |

Latest known test gate (per M12 trace entry): 960 passing + 4 skipped across
66 files; `core/**` coverage 100/100/100/100; lint/typecheck/build clean.
Re-verify before relying on this — it is a snapshot, not live.

**Environment note:** on this Windows machine, running `vitest`/`npm test`
from Git Bash's `/c/...`-mounted path corrupts Vitest's internal worker
state (`describe()` throws "Cannot read properties of undefined (reading
'config')" on every single test file, including ones untouched by any
change). Confirmed via `git stash` that this reproduces on pristine HEAD
too — it is a tooling/path-casing quirk, not a code defect. Running the
identical command from PowerShell with the native `C:\AimCorrector` path
works correctly. Run test/build commands via PowerShell on this machine.
This is now enforced, not just documented: `scripts/check-test-shell.cjs`
runs as `pretest`/`pretest:coverage` and fails fast with the PowerShell
instruction when `MSYSTEM` is set on win32, instead of leaving the cryptic
Vitest crash as the only clue.


**Launching the real app (corrected 2026-11-19):** earlier notes said Electron cannot be launched from this assistant's terminal. It can. The shell inherits `ELECTRON_RUN_AS_NODE=1` from the VS Code extension host, which turns `electron.exe` into plain Node. In PowerShell: `Remove-Item Env:ELECTRON_RUN_AS_NODE`, then `Start-Process node_modules\electron\dist\electron.exe -ArgumentList '.','--remote-debugging-port=9333'` (run `npm run build` first; the app loads `out/`). Drive it with `node --experimental-websocket tools/drive-app.mjs <outDir> '<json steps>'` (steps: `{click:"label"}`, `{js:"expr"}`, `{shot:"name"}`, `{wait:ms}`). Always wrap it in `timeout 40` (a pointer-locked viewport can stall it), and kill the app afterwards so the debug port closes. It runs against the REAL userData profile, so do not click Start in a stage or fill Stage 0 on the user's behalf.

## Key source layout (for orientation, not exhaustive)

- `core/` — pure logic (sensitivity, cpi, display, stage0, weapons, flick,
  stats, regression, bias, solver, stages, tracking, switching, spray, ab,
  recommendation, hitboxes, crosshair...). 100%-coverage-gated.
- `src/input/`, `src/rt/`, `src/render/`, `src/sim/` — input loop, ray/hit
  testing, frame stats, simulation runners (stage/switching/peek/spray/ab).
- `src/renderer/src/` — React UI, viewport, screens (Stage0Flow, StageFlow,
  AbFlow, CrosshairEditor), worker telemetry.
- `src/main/` — Electron main process, SQLite/JSON store, weapon data IPC.
- `tests/` — mirrors the above; `tests/audit/` holds the A.3 independent
  audit tests.
- Root data files: `weapons.json`, `hitboxes.json`, `movement.json`,
  `valorant.config.json`, `tracking.json`, `stage4.json`–`stage8.json`,
  `stages.json`, `ab.json` — all are tracked config/fixture data, not
  generated output.

## Open items to watch

- E3 (scoped-feel sensitivity model): math + calibration gate +
  `Recommendation.scopeModel` done; the measured scoped-multiplier candidate
  from real Stage 7 trials is still unwired (per trace).
- Milestones 11–13 are unstarted. Milestone 11 (UI) must wire the new
  `analyst:*` IPC (`hasKey`/`setKey`/`clearKey`/`costState`/`setCostCap`/
  `analyze`, all in `src/main/index.ts`/`src/preload/index.ts`) into the
  Verdict screen (renders `AnalystOutput` from `src/analyst/schema.ts`) and
  Settings (key entry, model choice, cost counter, offline/live indicator).
- M10's `src/analyst/tools.ts` only covers `StageRunner`-backed snapshots
  (stage1/stage2/warmup) for `get_stage_metrics`/`get_directional_bias`/
  `get_trial_replay`/`compare_sessions`; stages 3-8 (tracking/switching/peek/
  spray) use different runner/snapshot shapes and are not yet reachable from
  the analyst — same reason the axis-drift/tracking-lag/scoped-overflick-only
  corrections in `src/analyst/corrections.ts` can't fire automatically yet
  (not invented, left as a documented gap; see the M10 CHANGELOG entry).
- No cross-session `updatesSoFar` counter exists yet for the B8.2 damping
  schedule — `run_solver_update` mirrors the existing app behaviour
  (`StageFlow.tsx`/`AbFlow.tsx` both hardcode `updatesSoFar: 0`), it does not
  introduce a new gap.
