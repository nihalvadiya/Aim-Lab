# A.3 calculation audit report

- Independent implementation: `tests/audit/fixedpoint.ts` (exact fixed-point BigInt rational math at scale 1e18; tan/atan via continued fractions).
- App implementation under audit: `core/sensitivity.ts` (IEEE-754 doubles).
- Tolerance: relative error <= 1e-9 on every pure-math function (A.3).
- Cases: 10,000 randomized (mulberry32 seed 0x5eed, deterministic) + A.3 edge cases (DPI 200 and 6400, sens 0.001 and 10, all six zoom levels, FOV aspect 16:9 / 16:10 / 4:3, angles at the half-way and near-vertical edges).

## Maximum observed relative error per function

| Function | Max relative error | Worst case |
|---|---|---|
| cmPer360 | 5.542e-16 | #486 dpi=5000 sens=4.347 mult=1.383 zoom=5 aspect=16/9 angle=-58.076400 |
| sensFromCm | 5.094e-16 | #4122 dpi=5050 sens=5.2307 mult=1.411 zoom=2.5 aspect=4/3 angle=66.877646 |
| edpi | 3.087e-16 | #6165 dpi=5471 sens=8.615977 mult=0.827 zoom=5 aspect=4/3 angle=-37.085829 |
| degPerCount | 3.811e-16 | #3467 dpi=3878 sens=4.161794 mult=1.337 zoom=3.5 aspect=16/9 angle=-23.463197 |
| round.sens | 0.000e+0 | #0 dpi=4602 sens=9.1363 mult=0.908 zoom=2.5 aspect=16/10 angle=79.463330 |
| round.exactCm | 5.542e-16 | #486 dpi=5000 sens=4.347 mult=1.383 zoom=5 aspect=16/9 angle=-58.076400 |
| round.requestedCm | 5.542e-16 | #486 dpi=5000 sens=4.347 mult=1.383 zoom=5 aspect=16/9 angle=-58.076400 |
| scoped.A | 6.348e-15 | #7032 dpi=3034 sens=0.000794 mult=0.803 zoom=2.5 aspect=4/3 angle=51.748047 |
| scoped.B | 4.826e-16 | #8791 dpi=6256 sens=8.9463 mult=1.102 zoom=3.5 aspect=4/3 angle=-9.578868 |
| scoped.C | 5.040e-16 | #5894 dpi=3018 sens=7.5471 mult=1.112 zoom=1.15 aspect=16/10 angle=69.607551 |
| vFov | 1.640e-16 | #5 dpi=2067 sens=4.387664 mult=0.981 zoom=1.5 aspect=4/3 angle=77.101026 |
| angleToPixels | 3.958e-15 | #6985 dpi=2883 sens=9.231 mult=1.436 zoom=5 aspect=4/3 angle=-0.037884 |
| pixelToAngle | 3.658e-15 | #901 dpi=6382 sens=1.3893 mult=1.599 zoom=2.5 aspect=16/9 angle=-0.043634 |
| keepScopedFeel | 2.115e-16 | zoom=1.15 0.350000/1.200000 -> 0.400000 |
| edge.cmPer360 | 1.114e-16 | edge dpi=200 sens=0.001 mult=0.600 zoom=1.15 |
| edge.scoped.A | 5.503e-14 | edge dpi=200 sens=0.001 mult=0.600 zoom=3.5 |
| edge.scoped.B | 1.613e-16 | edge dpi=200 sens=0.001 mult=0.600 zoom=1.15 |
| edge.angleToPixels | 5.987e-15 | angle=-89 |
| edge.pixelToAngle | 0.000e+0 | angle=-89 |
| edge.vFov.16x9 | 0.000e+0 | aspect 16/9 |
| edge.vFov.16x10 | 0.000e+0 | aspect 16/10 |
| edge.vFov.4x3 | 1.640e-16 | aspect 4/3 |

**Overall maximum observed relative error: 5.503e-14** against a tolerance of 1.0e-9.

Verdict: this file is rewritten on every test run; the suite asserts every comparison is at or below tolerance, so a committed report alongside a green run is a PASS record. All pure formulas are gated at relative error <= 1e-9. The rounding-derivative pairs (`round.deltaCm`, `round.deltaPercent`) are differences of near-equal cm values, so they are gated at relative 1e-9 OR cancellation-aware absolute 1e-13 x requestedCm, whichever is looser (see CHANGELOG for the ambiguity resolution).

Note: two implementation bugs were found and fixed by this audit during Milestone 2 - `pixelToAngle` divided by tan(hFov/2) instead of multiplying (caught by the inverse round-trip), and the audit's own first atan continued fraction had shifted numerators (caught by the randomized sweep).
