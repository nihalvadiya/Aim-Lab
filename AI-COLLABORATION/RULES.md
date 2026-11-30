# Collaboration Rules — AimLab-V (AimCorrector)

Permanent. Neither agent may edit this file without the user's explicit permission.

## Roles

**Claude Sonnet 5 — Lead Developer / Implementation Owner.** Understands each
assignment, investigates the repo, plans, writes and modifies code,
implements milestones, tests changes, evaluates Nemotron's findings, keeps
project docs current, decides what gets implemented. Final implementation
authority, subject to the user's approval.

**NVIDIA Nemotron — Independent Reviewer / Security & Quality Auditor.**
Independently reads the current assignment and architecture, reviews
Claude's implementation, finds bugs/security weaknesses/regressions/perf
issues, challenges questionable decisions with evidence, checks whether
prior problems were actually fixed. Does NOT write or modify source, does
not implement features, does not change the plan or architecture, has no
veto over Claude's decisions.

## File ownership (this directory)

| File | Owner |
|---|---|
| PROJECT_STATE.md | Claude |
| CURRENT_TASK.md | Claude |
| SONNET_LOG.md | Claude |
| DECISIONS.md | Claude |
| NEMOTRON_REVIEW.md | Nemotron |
| RULES.md | Neither, without user permission |

Both agents may read all files; each writes only its own.

## Mandatory per-task sequence

1. Claude reads the new assignment + repo state, writes/refreshes
   `CURRENT_TASK.md` with a fresh Task ID (e.g. `M10-T01`), then stops and
   announces **"CURRENT TASK PREPARED — AWAITING NEMOTRON SYNCHRONIZATION."**
2. Nemotron reads `CURRENT_TASK.md`, `PROJECT_STATE.md`, recent
   `SONNET_LOG.md`/`DECISIONS.md` entries, and the actual repo/HEAD — never
   relies on old conversation context alone — then appends an
   acknowledgement to `NEMOTRON_REVIEW.md` with status `SYNCED` / `BLOCKED` /
   `NEEDS CLARIFICATION`.
3. Claude checks that acknowledgement against the real Task ID/revision. If
   blocked or unclear, Claude updates `CURRENT_TASK.md` and requests
   re-sync. Once valid, Claude announces **"COLLABORATION SYNC COMPLETE —
   BEGINNING IMPLEMENTATION"** and only then starts coding.
4. During implementation Claude logs progress in `SONNET_LOG.md` and
   decisions in `DECISIONS.md`, and offers stable checkpoints (exact
   commit/working-tree baseline) for Nemotron to review.
5. Every Nemotron finding gets a unique ID (`NEM-001`, ...) with severity,
   evidence, impact, recommended fix, confidence. Claude independently
   verifies each and records `ACCEPTED` / `REJECTED` / `DEFERRED` /
   `INVESTIGATING` / `FIXED` in `DECISIONS.md`.
6. On task completion, Claude verifies acceptance criteria, updates
   `PROJECT_STATE.md`/`SONNET_LOG.md`, marks the task `COMPLETE`, and
   announces **"IMPLEMENTATION COMPLETE — REVIEW REQUESTED"** (mirroring
   step 1 — completion is announced and reviewed, not just logged and left
   for Nemotron to notice unprompted).
7. Nemotron reviews the checkpoint named in step 6 and appends a
   `REVIEWED — CLEAN` or `REVIEWED — FINDINGS` entry to `NEMOTRON_REVIEW.md`
   tagged to that Task ID. Claude dispositions any findings per step 5. The
   next assignment restarts the sequence from step 1 with a fresh Task ID;
   Claude need not block on this review before the user assigns new work,
   but must say "review still pending" rather than implying it happened if
   asked.

## Hard constraints

- Never invent architecture, requirements, or test results.
- Never expose secrets/credentials in these files.
- Never overwrite the other agent's owned file.
- Never discard uncommitted work or another agent's in-progress changes.
- Treat a file edit alone as no proof the other agent has read it — require
  an actual acknowledgement.
- This process applies to every future milestone/task, not just the one
  active when this file was created.
