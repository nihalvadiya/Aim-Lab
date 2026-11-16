# VERIFICATION REPORT — Phase 0 (PART A.2)

- **Retrieval date for all items:** 2026-11-17
- **Current Valorant patch at retrieval:** **13.10** (patch notes published 2026-11-10, `playvalorant.com/en-us/news/game-updates/valorant-patch-notes-13-10`). valorant-api.com asset URLs reference `release-13.10`, confirming the datamine is current.
- **Method:** independent web re-verification of every claim before any application code (PART A.2). Primary sources first (Riot official pages/support/patch notes, Razer official, Chromium/MDN/W3C, Anthropic docs, valorant-api.com), each cross-checked against at least one second source where one exists. Machine-readable results: `data/verified/01-*.json` … `15-constants.json`. Verdicts: `confirmed | corrected | unresolved`. Every disagreement between sources is recorded, not hidden.
- **Programme-level caveat:** Riot has never officially published the yaw constant, sensitivity precision rules, RED/ADS scaling formula, hitbox geometry, one true 1:1 scoped-sensitivity table, or exact enemy-highlight RGB values. Everything traced to community measurement / datamine is labelled as such and carries `unverified` provenance where the design requires Riot-grade authority. This is handled by the prompt's own mechanisms (provenance flags, calibration wizards, Phase 0 item 15 simulation), not by inventing numbers.

## Gate decision (A.2)

Items 1–3 are **confirmed** (yaw 0.07°/count; the four formulas; 103° hFOV at 16:9). No verified fact contradicts the core math; the unresolved sub-items (vertical axis symmetry; non-16:9 locked axis) do not affect cm/360 correctness, which depends only on counts, yaw and sensitivity. **No `docs/BLOCKER.md` is required. Build proceeds**, carrying every `corrected` value into the data files and every `unresolved` value into the UI as an `unverified` flag.

---

## Item 1 — Valorant yaw (0.07°/count)

| Claim | Verdict | Found |
|---|---|---|
| Yaw = 0.07°/count at sens 1.0 | **confirmed** | data/verified/01-yaw.json: universal across mouse-sensitivity.com, AimHub, SensitivityMatch, MouseTester.io, Gear Geeks, WinroGames ("Verified", checked 2026-09-22), SensLab, UltimateMove; beta-era r/VALORANT post records devs stating the conversion and KovaaK's UE4 scale (0.07) matching Valorant exactly |
| Same value for the vertical (pitch) axis | **unresolved** | No source, official or community, explicitly states vertical = horizontal. Circumstantial support: no separate vertical sensitivity setting exists in-game; every converter assumes a single symmetric yaw. Default: symmetric; flagged unverified |
| Unchanged in current patch | **confirmed** | All yaw-reference pages checked Sept–Oct 2026 list 0.07; valorantsensconverter.com: "Riot has kept the yaw value at 0.07 since launch" |
| Provenance caveat | — | zeroutil.com and clip.dor.gg both note Riot has never officially published 0.07; retained as `unverified` provenance = "community-verified" |

Sources: mouse-sensitivity.com/n/valorant; geargeeksgaming.com/data/game-sensitivity-constants/; zeroutil.com/blog/sensitivity-conversion-yaw-constants; reddit.com/r/VALORANT/comments/fv9hj2; winrogames.com/tools/sensitivity-yaw-values; sensitivitymatch.com. Retrieved 2026-11-17.

**Action:** implement 0.07 as the constant in `core/sensitivity.ts`, provenance field `{value: 0.07, status: "community-verified", patch: "13.10", verifiedAt: "2026-11-17"}`; UI surfaces "community-verified, not Riot-published" once.

## Item 2 — Formulas and golden value

| Claim | Verdict | Found |
|---|---|---|
| cm/360 = (360×2.54)/(DPI×sens×0.07) | **confirmed** | Cross-checked in code and against independent calculators across 6 pairs; zero numeric disagreements (data/verified/02-formulas.json) |
| sens-from-cm (inverse) | **confirmed** | Verified via converter solve outputs and mouse-sensitivity.com range algebra |
| eDPI = DPI×sens | **confirmed** | dotesports, 1v9, esportnow, AimFinder; 800×0.35=280 stated identically |
| degrees_per_count = 0.07×sens | **confirmed** | Gear Geeks verbatim; AimHub "0.5 → 0.035°/count" |
| Golden: 800 DPI × 0.35 = 46.65 cm/360 | **confirmed** | clip.dor.gg prints 914.4/19.6 = 46.65 verbatim; AimFinder 46.7; AimHub (800, 0.35) 46.65 |

Calculator pair checks (formula → calculator):
- (800, 0.35) → 46.65 → 46.65 (clip.dor.gg) / 46.7 (aimfinder.pro)
- (1600, 0.4) → 20.41 → 20.4 (aimhub.gg)
- (800, 0.6) → 27.21 → 27.2 (aimhub.gg + sensitivitymatch.com, independent)
- (800, 0.3/0.4/0.5) → 54.43 / 40.82 / 32.66 → 54.4/40.8/32.7 (two independent)
- (800, 0.486) → 33.598 → 33.6 (mousetester.io)
- (400, 0.49) → 66.65 → **indirect only** (no calculator publishes this exact pair; bracketed within two independent tables' ranges) — kept in the test battery with its "indirect" label.

Sources: clip.dor.gg/en/blog/valorant-sensitivity-range; aimhub.gg; sensitivitymatch.com; mousetester.io; aimfinder.pro; mouse-sensitivity.com/n/valorant. Retrieved 2026-11-17.

**Action:** formulas implemented exactly; (400, 0.49) pair kept with the "indirect verification" note; golden test 46.65 ± 0.01 in `tests/core/`.

## Item 3 — FOV behaviour

| Claim | Verdict | Found |
|---|---|---|
| Horizontal FOV fixed 103° at 16:9 | **confirmed** | Riot game director (Ziegler) statement "103 Horizontal FoV based on the 16:9 aspect ratio" (Esports Tales, 2020); beta r/VALORANT "We've been told by the developers that the FOV will be locked at 103"; valdb.gg; valdb.gg ("Riot's game director stated the figure publicly") |
| vFOV = 2·atan(tan(103°/2)/aspect) = 70.53° at 16:9 | **confirmed** | Riot's own quote rounds it to "71"; keyboardtester.click and clip.dor.gg corroborate ~70.5° |
| Behaviour at other aspect ratios / stretched / letterboxed (which axis is locked) | **unresolved — genuine recorded conflict** | horizontal-locked camp: Esports Tales/Ziegler ("103 horizontal is equal to 87 vertical with 4:3"), ultimatemove.eu, setup.gg, tier1settings.com. vertical-locked camp: fovcalculatorpro.com ("locks vertical at 70.53°, horizontal derived → 86.63° H at 4:3"), cheatservice.co, valdb.gg ("4:3 crops the sides"). Both produce ~86.6–86.7° at 4:3 — a numerical coincidence that fuels the confusion. valorant-spind.de explicitly declines to publish non-16:9 values, stating Riot has not documented the internal model. Patch 9.09 removed a windowed 4:3 stretched-FOV exploit without stating the model |

Sources: esportstales.com/valorant/how-to-increase-fps-video-settings; reddit.com/r/VALORANT/comments/fv9hj2; valdb.gg/glossary/fov; ultimatemove.eu; setup.gg; tier1settings.com; fovcalculatorpro.com; cheatservice.co; valorant-spind.de. Retrieved 2026-11-17.

**Action (conservative, per A.1.4/E9):** app angular geometry assumes 16:9-only semantics (103° H, 70.53° V); "FOV locked axis" remains a user setting with a visible "FOV behaviour unverified" flag; UI shows that this affects apparent target size only, never cm/360.

## Item 4 — Sensitivity input precision

| Claim | Verdict | Found |
|---|---|---|
| Sensitivity field accepts 3 decimals | **confirmed** (community-verified) | In-game rounds to 3 decimals on commit (0.151538 → 0.151); legacy 6-decimal `RiotUserSettings.ini` route removed (~2022), entries truncated back to 3 on relaunch; five independent Reddit threads 2020–2026 agree |
| Min/max of the field | **unresolved** | No authoritative range; weak signals only (Mobalytics "max 10"; converter sites impose their own 0.01–10). Riot's patch-10.10 "0.5 → 0.001" change is the walk/run threshold, not mouse sens. App clamps 0.001–10 conservatively and asks the user to confirm in the client (the prompt's own "confirm in your client" note) |
| ADS/Scoped multiplier precision & range | **unresolved** | Same 3-decimal field style assumed; the prompt's hypothesised "0.1–5.0" range found no corroboration — do NOT hard-code it; operate in the empirically observed band ≈ 0.6–1.6 with a free-form field and validation-by-wizard |

Sources: dotesports (patch 5.09 context), setup.gg, gear-rank, multiple r/VALORANT threads (2020–2026), Mobalytics. Retrieved 2026-11-17.

**Action:** `valorant.config.json` stores `sensDecimals: 3` (community-verified) with the one-time "confirm in your client" setup note; multipliers stored with 3 decimals, range unclamped beyond sanity (0.01–10), wizard-gated for recommendations.

## Item 5 — ADS and Scoped multipliers

| Claim | Verdict | Found |
|---|---|---|
| Two separate settings: ADS Sensitivity Multiplier (non-sniper ADS) and Scoped Sensitivity Multiplier (snipers) | **confirmed** | ADS multiplier added unannounced in patch 5.09 (Nov 2022); scoped multiplier since launch; both confirmed by Riot-adjacent guides + Reddit |
| Defaults 1.0 for both | **confirmed** | 4+ independent 2026 sources |
| Ranges (slider min/max) | **unresolved** | Not documented anywhere; see item 4 |
| Which weapons use which | **confirmed** | ADS mult: Vandal, Phantom, Bulldog, Guardian, Spectre, Stinger, Ares, Odin (+ Warden, Headhunter). Scoped mult: Operator (one value covers both zoom stages), Outlaw, Marshal only. Per-magnification multipliers are a documented 2026 feature request, not implemented |
| Exact scaling formula | **unresolved** | No Riot-documented formula. Community empirics: the multiplier sits on top of an internal FOV-derived scaling; the well-known "1:1" presets (1.15x→0.908, 1.25x→0.870, 1.5x→0.815, 2.5x→0.747, 3.5x→0.731) were re-derived numerically today and exactly reproduce the 0%-monitor-distance factor on 103° hFOV — but they are empirical presets, not proof of the engine pipeline |

Sources: dotesports.com, esports.gg, setup.gg, gear-rank (MULT guide), r/VALORANT threads; playvalorable patch 5.09 notes; support.riotgames.com taxonomy. Retrieved 2026-11-17.

**Action:** implement the pluggable ScopeModel exactly as PART B 1.5 + E3 (Model A angular-consistent, Model B pure multiplier, Model C fitted `k_zoom`), wizard decides per multiplier per zoom level; the community 1:1 presets may ship inside the wizard as "suggested starting values — non-official"; recommendations for either multiplier are blocked until their wizard passes.

## Item 6 — Zoom levels per weapon

| Zoom | Weapons | Setting | Verdict |
|---|---|---|---|
| 1.15x | Stinger, Spectre, Ares, Odin | ADS mult | **confirmed** (valorant-api datamine @13.10 + wiki) |
| 1.25x | Bulldog, Phantom, Vandal | ADS mult | **confirmed** (same) |
| 1.5x | Guardian (+ Headhunter) | ADS mult | **confirmed** |
| 2.5x | Operator first zoom | Scoped mult | **confirmed** (`DualZoom` flag + wiki) |
| 3.5x | Marshal, Outlaw | Scoped mult | **corrected** — PART B's "Marshal 2.5x" is stale: patch 2.03 (2021-04) raised Marshal 2.5x → 3.5x; current = 3.5x single stage |
| 5x | Operator second zoom | Scoped mult | **confirmed** |
| Ghost | — | — | **confirmed: no zoom/ADS at all** (`adsStats: null`, `altFireType: null`) — ADS removed from its behaviour model per E2 |

New weapon the mandate's list lacks (correction): **Warden** — rifle added patch 13.06 (Season 2026), 2x ADS zoom, fire rate unchanged (6.5/s). Added to the app's weapon DB.

ADS fire rates (datamined, rounds/s): Vandal 9.75 → 8.775; Phantom 11 → 9.9; Spectre 13.33 → 12.0; Stinger 16 → 8.47 (burst); Bulldog 10 → 6.32 (burst); Odin 12 → 15.6 (ADS faster); Marshal 1.5 → 1.2; Operator/Outlaw/Guardian unchanged. No blanket 90% rule — per-weapon table required.

Sources: valorant-api.com/v1/weapons (assets `release-13.10`); wiki.playvalorant.com weapon pages; fandom update-history (Marshal 2.03). Retrieved 2026-11-17.

**Action:** zoom table per E2/E4-verified data written into `weapons.json`; per-weapon ADS fire rate stored; Spectre/Phantom/Vandal ADS stages added to the stage plan (E2 mandate).

## Item 7 — Weapon stats (current patch 13.10)

Resolved from valorant-api.com/v1/weapons (live fetch 2026-11-17) cross-checked against wiki.playvalorant.com; full dataset in `data/verified/07-weapons.json` with per-field provenance.

| Weapon | Fire rate (rps) | Mag | Reload | Equip | Zoom | Wall pen | Run (equipped) | Damage H/B/L (bands) |
|---|---|---|---|---|---|---|---|---|
| Vandal | **9.75** (9.25 conflicts resolved as wrong) | 25 | 2.5 s | 1.0 s | 1.25x ADS | Medium | 0.80 | 0–50 m: 160/40/34 (no falloff) |
| Phantom | 11.0 | 30 | 2.5 s | 1.0 s | 1.25x ADS | Medium | 0.80 | 0–20 m: 156/39/33 → 20–50 m: 140/35/30 |
| Spectre | 13.333 | 30 | 2.25 s | 0.75 s | 1.15x ADS | Low | 0.85 | 0–15: 78/26/22 → 15–30: 66/22/19 → 30–50: 60/20/17 |
| Ghost | 6.75 (semi) | **13** (15/12 stale) | 1.5 s | 0.75 s | none | Medium | 0.85 | 0–30 m: 105/30/26 → 30–50 m: 87.5/25/21 |
| Operator | **0.6** (0.75 was 2020-era), semi | 5 | 3.7 s | 1.5 s | 2.5x + 5x | High | 0.76 | 0–50 m: 255/150/120 |
| Marshal | 1.5 (semi) | 5 | 2.5 s (0.5/bullet) | 1.25 s | 3.5x | Medium | 0.80 | 0–50: 202/101/86 |
| Outlaw | 2.75 (semi) | 2 | 3.8 s (2.3/1) | 1.25 s | 3.5x | High | 0.80 | 0–50: 238/140/119 |

Conflict resolutions recorded (winner + source): all six conflicts from PART B 1.3 + E4 resolved; details in `07-weapons.json`.

Verified extras: first-shot spread cones (degrees) — Vandal 0.25°, Phantom 0.2°, Spectre 0.4°, Ghost 0.3°, Operator 5.0°, Marshal 1.0°, Outlaw 3.5°; ADS spread 0.1575/0.11/0.25 (rifle-fact values); snipers perfectly accurate first-shot only when scoped + standing; movement penalties per weapon from wiki tables (e.g. Vandal run +6°, walk +3°, crouch-move +0.8°, air +10°; Spectre 2.5/1/0.15/10; Operator 15/10/7.5/15); landing-after-airtime +7° spread for 0.225 s (patch 1.09). Damage floats (e.g. Ghost legs 25.5) floor at the in-game displayed integer — both stored.

**Still unverified (flagged, never invented):** scope-in / zoom transition durations (valorant-api exposes no `scopeStats` timing; wiki neither); spray/recoil patterns and per-shot recoil increments (qualitative model only; "spray control" scoring stays disabled for unverified patterns per PART B 5.3); spread-recovery timing; Ghost per-state movement penalties (sidearm class exception — null); Phantom ADS max-spread cell. Operator dual zoom levels are verified (wiki text) even though transition durations are not.

**Action:** `weapons.json` written at build start (Milestone 6) from `07-weapons.json`; every field that lacks a machine-readable source ships with `unverified: true` and the app displays the badge; the LLM must state the limitation whenever such a weapon influences advice (PART B 1.3 rule).

## Item 8 — Movement

| Claim | Verdict | Found |
|---|---|---|
| Run speed 5.4 m/s with rifle equipped | **confirmed** | wiki.playvalorant weapon pages (all rifles 5.4 m/s); knife baseline ~6.75 m/s (community; 6.75 × 0.8 = 5.4 exact) |
| Walk speed 2.7–3.0 m/s | **corrected** | Riot's 2020 stop-test labels walk = 61% of run → ~3.3 m/s; wiki "walking reduces speed by 33%" → ~3.6 m/s; community band ~3.2–3.6 m/s with rifle. App uses ~3.3 m/s (`status: approximate, band 3.2–3.6`) |
| Crouch speed | **unresolved** | No numeric measurement anywhere; qualitative only ("slowest movement"). Stays parametric |
| Counter-strafe/stop timing ~100–400 ms | **confirmed (approx); exact value unresolved** | Riot's own (Excal, Phantom, 2020, approximate): counter-strafe 55 ms to walk-level accuracy / 104 ms to dead zone / 160 ms full stop; release-key 65/110/170 ms. Accuracy dead-zone = 27.5% of max speed (official patch 3.0). 2026 re-measures: ~140 ms full stop @120 FPS; counter-strafe saves ≤ ~33 ms (8–16 ms contention between tests). No weapon-dependent stop time found — stop is speed-based; only the error cone is weapon-dependent |
| Weapon run-speed multipliers | **confirmed** (datamined 2026-11-08 + wiki corroboration) | pistols/Spectre ×0.85 (Spectre ADS ×0.76), rifles ×0.80 (ADS ×0.76), Sheriff ×0.80, Marshal ×0.80 (ADS ×0.90), Odin/Ares/Operator ×0.76, Operator ADS ×0.72 vs 6.75 m/s knife base. PROVENANCE TRAP RECORDED: the public valorant-api.com /v1/weapons payload no longer exposes `shopData.weaponStats` (absent as of 2026-11-17, direct API check); multipliers rest on the 2026-11-08 read + wiki |

Sources: wiki.playvalorant.com (Vandal/Warden/Unrated/Range); boostpirate.com movement guide (2026-11-08); turbosmurfs.gg (2026-08-25); alviran.net (2026-07-17, 27.5% dead-zone); aimfinder.pro; clip.dor.gg; r/VALORANT threads; support-valorant.riotgames.com walking/running/crouching article. Retrieved 2026-11-17 (multipliers dated to their read dates as noted).

**Action:** `movement.json` = run 5.4 (verified), walk 3.3 with band (approximate), crouch parametric, stop-timing model from Riot's 55/104/160 & 65/110/170 ms tables flagged "2020-era approximate", dead-zone 27.5%, per-weapon multipliers flagged datamined. jiggle/peek profiles use the verified stop timings.

## Item 9 — Hitboxes

| Claim | Verdict | Found |
|---|---|---|
| Player head hitbox dimensions | **unresolved** | NOT officially published. Documented facts only: all agents share identical hitboxes + 100 HP (Riot dev Classick, 2020-03 via Dexerto); beta head volumes were larger and were reduced (win.gg 2020-06); head volume extends down through neck (r/VALORANT 2023); the only circulating numeric "head size" (0.34 × 0.17 m) is explicitly an assumption from a Japanese spread calculation, not a measurement |
| Practice-range bot vs player hitboxes | **unresolved** (qualitative: equivalent) | Dignitas (2023): bots "are the same height and have the same hitbox"; WowVendor (2024): "same HP and hitbox". Documented bot facts: 100 HP, heavy-armor option, target distances 5/10/20/30/50 m (Range wiki). No numeric measurement exists |
| Headshot registration | **confirmed (structure), geometry unresolved** | Separate head hit volume (head+neck); per-body-part damage with range decay (consistent with item 7 tables); hitboxes shift down when crouching; server-side registration on 128-tick with ≥1-frame decoupling from the tracer render |

Sources: dexerto.com (Classick AMA), win.gg, global-esports.news, gamepressure.com; note.com (the 0.34×0.17 assumption); wiki.playvalorant.com (Vandal, Range); dignitas.gg; wowvendor.com; valorantnews.jp hit-registration explainer. Retrieved 2026-11-17.

**Action:** exactly as the prompt mandates — parametric `hitboxes.json` with `unverified` flags, defaulting to the convention that treated the bot as agent-equivalent and to the 0.34×0.17 head assumption ONLY as a starting default flagged unverified; **Angular Size Reference tool** (compare simulated bot vs Practice Range, single scale factor) ships regardless. Illustrative angular-size check from E12 re-derived independently and matches (θ = 2·atan(r/d): 0.10 m radius → 1.146°/0.458°/0.286° at 10/25/40 m) — formula confirmed as standard.

## Item 10 — Razer DeathAdder Essential

Written as 13 claims in `data/verified/10-deathadder.json`; final spec table:

| Spec | Value | Verdict |
|---|---|---|
| Sensor | Optical, "True 6,400 DPI optical sensor" | confirmed (Razer) |
| DPI | Max 6400; factory stages 400/800/1600/3200/6400, up to 5 stages, free-form typed values via Synapse; min **200** exists as a settable stage (factory min 400); ~**100-DPI increments** reported hands-on; OTF ±50 steps; "every integer guaranteed" NOT documented | **corrected/detailed** — the app must implement DPI 200–6400 as required, and flag "confirm the DPI Synapse actually shows" in setup (as the prompt already mandates) |
| Max tracking speed | 220 IPS | confirmed (Razer); the retailer "450 IPS / no acceleration" claim is wrongly-copied 5G-Advanced marketing — rejected |
| Max acceleration | 30 G | confirmed (Razer); "35 G" review-site claim rejected |
| Polling | 1000 Hz Ultrapolling; Synapse toggle 500/1000 | confirmed |
| Buttons / weight / cable / lighting | 5 Hyperesponse / 96 g / wired USB-A 1.8 m / single-colour green (white variant: white) | confirmed ×4 |
| Sensor model | **unresolved** — Razer never publishes it; best non-Razer ID is TechPowerUp's "PixArt PAW3328 — a Razer-specific PAW3327 variant" (hedged); nothing found backing PMW3339 | stored `sensorModel: "unconfirmed"`, never branched on (as the prompt requires) |
| DPI interpolation | **unresolved** — undocumented; treat user-chosen DPI as a *requested* setting | noted; CPI audit (PART B 3.2) exists precisely for this |

Sources (Razer-first): mysupport.razer.com a_id/3718, a_id/20332, a_id/1712, a_id/1997, a_id/1814; dl.razerzone.com master-guide PDF (DeathAdderEssential-00000152-en, 2024-06-11); razer.com spec table; techpowerup.com review; techspinreview.com. Retrieved 2026-11-17.

**Action:** hardware profile pre-filled from Razer-confirmed values; sensor model field literally `"unconfirmed"`; DPI steps UI note per prompt 1.2; 220 IPS guard uses 220 (the app's saturation guard excludes >176 IPS).

## Item 11 — Browser/Electron input behaviour

Doc-level verification (`data/verified/11-browser-input-docs.json`):

| Claim | Verdict | Found |
|---|---|---|
| `requestPointerLock({unadjustedMovement:true})` returns a Promise | **confirmed** | Spec IDL `Promise<undefined> requestPointerLock(optional PointerLockOptions options = {})`; still fires pointerlockchange/pointerlockerror; MDN caveat: legacy engines return void → keep a `if (!promise)` guard |
| unadjustedMovement supported in Chromium | **confirmed** | Chrome 88 (web.dev, 2020-10); Windows/ChromeOS/macOS 10.15.1+; NOT in Firefox/WebKit |
| Failure mode | **confirmed** | Unsupported platform → promise rejected with **NotSupportedError** (plus pointerlockerror). Other rejections: NotAllowedError (no transient activation), WrongDocumentError, SecurityError (sandboxed), InvalidStateError. web.dev recipe: catch → fall back to plain requestPointerLock. Call pointer lock **before** requestFullscreen() |
| Electron permission handler | **confirmed** | `session.setPermissionRequestHandler` grants `pointerLock`; Electron default auto-approves unless a handler exists. Security advisory GHSA-x562-297c-g43g (2026-10-15) — frame-attribution fix; electron@45.3.3 is past all patched lines |
| `pointerrawupdate` support | **corrected** | Shipped **Chrome 77** (Chrome Platform Status), caniuse Chrome 77–160 / Edge 79+; Firefox partial 140, Safari ✗. Since Chromium ~142/143 it fires **only in secure contexts** |
| `getCoalescedEvents` support | **confirmed** | Chrome 58+ (caniuse), Firefox 59+, Safari 18.2+ |
| mousemove under pointer lock is rAF-aligned | **confirmed** | Chrome Platform Status entry states Chromium coalesces/delivers per frame with possibly ~half-frame latency; per-OS-sample data requires pointerrawupdate + getCoalescedEvents |
| Electron stable | **confirmed** | electron@45.3.3 (npm latest), Chromium 156.0.8078.48, Node 24.22.0 → pointerrawupdate flows through webContents; renderer must load as a secure context |

**Runtime measurement (the "small measurement page", E16):** page committed at `tools/input-rate/index.html` (self-contained; counts mousemove, pointerrawupdate and coalesced expansion over a 5 s pointer-locked window and prints events/s + a verdict ≥800 Hz).

**Measurement result in THIS environment: `unresolved` — an automated agent cannot move a real 1000 Hz mouse; the page requires a human move in a pointer-locked window.** Doc-level finding makes the engineering decision safe regardless: Chromium per-frame mousemove cannot deliver 1000 Hz samples, so the input pipeline is implemented to consume `pointerrawupdate` first, expanding `getCoalescedEvents()` and applying every sample **in order** to the orientation state (correct under either delivery mode, per E8); the HUD displays the measured events/s and warns below 800 Hz; the page is run as part of Stage 0 on first launch and its result is recorded in the session.

## Item 12 — Enemy highlight colours

| Claim | Verdict | Found |
|---|---|---|
| Four options: Red (default), Purple (Tritanopia), Yellow (Deuteranopia), Yellow (Protanopia), under Settings → General → Accessibility | **confirmed** | dotesports, esports.gg, bo3.gg, thespike.gg, esports.net, talkesport + an academic accessibility paper (all citing Riot screenshots); Riot's support FAQ covers the taxonomy without enumerating colours |
| Exact in-game RGB values | **unresolved** | Riot publishes none. Only numeric data: an UnknownCheats thread (2024-06-30) with HSV/RGB *range bounds* (e.g. purple ≈ RGB(101,255,208)–(184,254,219); yellow ≈ RGB(255,140,24)–(254,169,84)) — approximate bounds of detection-search regions, explicitly NOT the outline colours |

**Action (as the prompt mandates):** ship approximate defaults flagged `approximate`; the **Colour Calibration tool** samples the real outline from a user-supplied screenshot and stores exact values; contrast check against backdrop + crosshair ≥ 3:1.

## Item 13 — Anthropic API

| Claim | Verdict | Found |
|---|---|---|
| Current model identifiers | **corrected** | docs.anthropic.com now lives at platform.claude.com/docs; current lineup (Models overview): **`claude-sonnet-5-5`** (Sonnet-class, $2/$10 per MTok) and **`claude-opus-5-5`** (Opus-class, $4/$20); also claude-fable-5-2, claude-haiku-5-5. 1M context / 128K output; dateless IDs are themselves pinned snapshots. `claude-sonnet-4-5-…` in the mandate's era is outdated (200K context) |
| Tool-use syntax | **confirmed** | `tools[] = {name, description, input_schema(JSON Schema), input_examples?}`; response `tool_use {id, name, input}`; results as user `tool_result {tool_use_id, content, is_error}`, first and immediately following. NOTE: `tool_choice: any|tool` now 400s on the 5.5 models — use `auto` + strict tools |
| Structured output | **confirmed (GA)** | `output_config: { format: { type: "json_schema", schema } }` GA on all models/platforms; `strict: true` tool use; subset rules (every object `additionalProperties:false`, no length/numeric constraints, no recursion); legacy `output_format` deprecated; grammar cached 24 h |
| SDK | **confirmed** | `@anthropic-ai/sdk` latest 1.9.0 (npm), peer zod ^3.25 */

Sources: platform.claude.com/docs (models overview, /tool-use/define-tools, /tool-use/handle-tool-calls, /build-with-claude/structured-outputs); registry.npmjs.org. Retrieved 2026-11-17.

**Action:** LLM layer targets `claude-sonnet-5-5` default, `claude-opus-5-5` for final verdicts (both user-selectable per E17 cost control); output schema via GA structured outputs; tool schema per confirmed syntax; `@anthropic-ai/sdk@1.9.0`.

## Item 14 — Library versions (npm `latest`, 2026-11-17)

| Package | Version | Compat notes |
|---|---|---|
| electron | **45.3.3** | node ≥22.12; Chromium 156 / Node 24.22; past GHSA fix lines |
| three | **0.187.0** (r187) | dependency-free, standalone in renderer |
| typescript | **7.0.2** | npm `latest` is the new native (Go) TS 7 line; **choice recorded: pin the current 5.x line** unless CI proves TS7 compat with the build tooling — conservative reading per A.1.4 |
| vite | **8.3.8** | node ^20.19.0 \|\| ≥22.12; rolldown-based |
| react | **19.3.1** | with react-dom 19.3.1 |
| better-sqlite3 | **13.2.0** | node ≥22; native addon → rebuild against Electron with @electron/rebuild 4.2.1 |
| @electron/rebuild | **4.2.1** | electron-rebuild@3.2.9 deprecated — use @electron/rebuild |
| electron-vite | **6.0.0** | peers vite ^6 \|\| ^7 \|\| ^8 → Vite 8 compatible |
| @anthropic-ai/sdk | **1.9.0** | peer zod ^3.25 \|\| ^4 |
| keychain | **Electron `safeStorage`** (built-in) | keytar confirmed ARCHIVED (atom/node-keytar, npm stuck 7.9.0). safeStorage = DPAPI/Keychain/Secret-Service backed, zero native packaging; docs verified at electronjs.org/docs/latest/api/safe-storage. Traps: call only after app `ready`; `encryptString/decryptString` sync were removed in Electron 46 → use the async variants. Fallback candidate `@napi-rs/keyring` 2.1.2 if secrets must outlive app-data deletion |

Sources: registry.npmjs.org/<pkg>/latest for each; electronjs.org docs + blog + GHSA; atom/node-keytar repository. Retrieved 2026-11-17.

**Action:** pin exactly these at Milestone 1 (TS5 line noted as the conservative choice, changelog entry); better-sqlite3 rebuilt per Electron upgrade; key storage via safeStorage (E17 compliant: never in files/logs/DB/exports).

## Item 15 — Constants are starting defaults (validated by simulation later)

Compiled into `data/verified/15-constants.json`: every constant in PART B and PART C (trial counts ≥40→E7-amended ≥20 per direction/bucket, n≥30 rule, stage offsets, bracket ±15%, damping 0.5, convergence 1.5%, 1.5 s pacing, 90 s blocks, 25 min session, 80%−of-220 IPS guard, 2% CPI rule, 100 ms mis-click window, E13 0.15/0.5-radius thresholds, 60 ms flash, 1.2 s reveal, 120–220 ms micro-motion) is recorded as `default — pending simulation`. Simulation validation happens when the solver exists (PART B 16 step 7); any change lands in `docs/CHANGELOG.md`; the prompt text is never edited.

---

## Verdict summary

| Item | Verdict | Key carry-forward |
|---|---|---|
| 1 yaw | confirmed (community-verified) | 0.07°/count constant, provenance flag |
| 2 formulas | confirmed | implement; golden 46.65; indirect-only pair labelled |
| 3 FOV | confirmed at 16:9; non-16:9 unresolved (recorded conflict) | 16:9-only angular semantics; FOV-mode setting + unverified flag |
| 4 precision | confirmed (3 decimals); ranges unresolved | `valorant.config.json`; client-confirmation note |
| 5 ADS/Scoped | two settings confirmed; formula unresolved | ScopeModel A/B/C + wizard gates |
| 6 zoom levels | confirmed/corrected (Marshal 3.5x; Ghost none; +Warden 13.06) | zoom table; ADS stages added |
| 7 weapons | corrected against 13.10 datamine; timing/patterns unverified | `07-weapons.json` → weapons.json; badges |
| 8 movement | run 5.4 confirmed; walk corrected ~3.3; stop timing Riot-2020-approx | movement.json with provenance |
| 9 hitboxes | unresolved geometry (as expected) | parametric + Angular Size Reference tool |
| 10 DeathAdder | confirmed per Razer; sensor model unresolved | hardware profile; "confirm DPI in Synapse" note |
| 11 input | doc-confirmed; runtime rate unresolved (needs human) | pointerrawupdate+coalesced in-order; page committed; Stage 0 run |
| 12 colours | options confirmed; RGB unresolved | calibration tool + approximate defaults |
| 13 Anthropic | corrected model IDs | claude-sonnet-5-5 / claude-opus-5-5; GA structured outputs |
| 14 versions | confirmed latest; TS7 choice recorded | pins at Milestone 1; safeStorage over keytar |
| 15 constants | starting defaults pending simulation | inventory; changelog discipline |

Unresolved items carried into the UI as `unverified` flags: vertical yaw symmetry; non-16:9 locked axis; sensitivity field min/max; multiplier slider ranges; scaling formula (wizard-gated); scope-in durations; recoil patterns; Ghost movement penalties; hitbox geometry + bot size; sensor model; DPI interpolation; input rate (until Stage 0 run); enemy colour RGBs; all item-15 constants until simulation.
