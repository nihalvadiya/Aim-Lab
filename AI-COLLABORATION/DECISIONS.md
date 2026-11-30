# Decisions Log

Owner: Claude. Records Claude's disposition of every Nemotron finding, plus
other notable implementation decisions. Append-only; newest on top.

Format per finding: `NEM-XXX` — ACCEPTED / REJECTED / DEFERRED /
INVESTIGATING / FIXED, with reasoning.

---

## NEM-003 — ACCEPTED (clean bill correct; its one observation also addressed)

**Task:** M12-T02 (independent review of M12-T01). **Nemotron's finding:** `REVIEWED — CLEAN`, all 6 M12-T01 scope items verified against the real files, plus one informational observation (not claimed as a defect): `docs/REQUIREMENTS_TRACE.md` row B0.5 said "partial (skins provenance → M12)" but the shipped skin files carry no provenance fields; Nemotron correctly noted this was outside M12-T01's original 6-item scope, not a defect in what was built.

**Disposition:** ACCEPTED — the clean bill holds; unlike NEM-002, nothing it checked was wrong. The provenance observation was real, so it was fixed anyway (2026-11-19, same day): `core/skins.ts` gained a required `SkinProvenance` field (`{origin: 'original', createdAt}` — original work has no external source to cite, so this is deliberately not `weapons.json`'s `source`/`verifiedAt` shape), all 30 skin files updated, surfaced on the Weapons screen, tested. B0.5's trace row now reads `done`.

Separately, following this review, the app was actually launched (a prior, undiagnosed "sandboxed terminal" claim was wrong — see `docs/CHANGELOG.md` 2026-11-19) and the remainder of M12's visual surface was checked: all 5 weapons, an animated skin, a skin with an extra part, all 3 lighting presets, both preview modes, and all 3 viewmodel settings measured live in the training viewport. No further defects found. Milestone 12 is now complete by every measure this project uses: scope built, blocking test green, Nemotron's independent review clean, full gate green, and the visual surface actually observed.

---

## NEM-002 — REJECTED as a complete clean bill; its two confirmations are factually wrong

**Task:** M11-T02 (sanity check on M11-T01). **Nemotron's finding:** `REVIEWED — CLEAN`, "nothing the spec requires is built-but-claimed-as-not, nor required-but-silent."

**Disposition:** REJECTED. Claude's independent re-read of section 10/13/12 against the files found real, verified gaps that review did not report, all since fixed (details in the CHANGELOG "Milestone 11 sanity check" entry): the Verdict "what changed vs your current setup" line was missing; the block card had no L/R bias CI whiskers; the Home system strip showed no measurements; Settings had no hardware link or advanced render options (its own comment claimed the link existed); E17's counter had no tokens or estimate; the verdict reveal lacked the "line draws in"; `tokens.css` was off the strict 8px grid and had a 13 px font; trace rows B1.4 and B12 were stale `todo`.

Two of the review's specific confirmations contradict the record. (1) It said `diffSummaries` "already existed in M10's `tools.ts`" and M11 added no extraction — it did not exist; M11 extracted it from an inline computation in `compareSessions` (behaviour unchanged, `tests/analyst/tools.spec.ts` passes untouched, but the stated evidence is wrong). (2) It said `setEnemyColor` and `enemyHex` "all pre-existed M11" — M11 introduced both (the colour was a hardcoded `0xd64545` literal before). Its conclusion on both ("no behaviour change", "cold paths only") is right; the premises are not. It also named `screens/stage0/StageFlow.tsx` (the file is `Stage0Flow.tsx`) and mistyped the HEAD hash. A review that did not read the files closely enough to get these right cannot vouch for completeness.

No action against Nemotron; recorded so the clean bill is not read as evidence the gaps did not exist.

---

## NEM-001 — ACCEPTED (clean bill, no action required)

**Task:** M10-T02 (sanity check on M10-T01, the LLM analyst milestone).

**Nemotron's finding:** REVIEWED — CLEAN. Independently re-read PART B section 9, PART C B2, and PART D E17
fresh, checked every clause against the actual files (not the trace's claims), and found no defect across
B9.1–B9.5, E17's never-fail/cost-cap/keychain rules, or the M10/M11 scope split. Flagged three pre-existing,
already-documented non-blocking items as risks, not defects: `updatesSoFar: 0` hardcoding (mirrors
`StageFlow.tsx`, not a new gap), the unwired scoped-multiplier candidate (M9 trace note), and stages 3-8 not
yet reachable from the tool layer (documented in `tools.ts` and the trace).

**Disposition:** ACCEPTED. This independently corroborates Claude's own re-verification (`SONNET_LOG.md`,
same date), which re-read the same spec sections fresh and re-ran the real gate (lint/typecheck/794
passing+3 skipped/54 files/`core/**` 100%/build), reaching the same conclusion by a different path. No
fix needed — two independent reviews agreeing is itself the evidence, not an assertion requiring further
action.

One thing Claude's own review flagged that Nemotron's did not: `schema.ts`'s `validateAnalystOutput`
rejects unknown top-level keys, but `recommendationGuard.ts`'s `validateRecommendation` silently drops
(rather than rejects) unknown keys on the nested `recommendation` object. Recorded as a known, non-blocking
strictness asymmetry — not a spec violation, not fixed per the user's "only if 100% required" instruction.

---

(no other findings or decisions yet)
