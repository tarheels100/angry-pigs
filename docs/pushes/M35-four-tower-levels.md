# M35: Four long-range structure levels

## Work contract

- **Mode:** `autonomous:`
- **Finish line:** Implement four new Angry Birds-style levels with long launcher-to-target approaches, substantial/tall destructible structures, and one original music track per level; validate playability, leave all gates green, commit, and push.
- **Scope boundary:** Level content, per-level music, directly associated tests/probes, and documentation. Do not change physics or unrelated systems.
- **Branch:** `feature/m35-four-tower-levels`
- **Base / initial HEAD:** `a632ed3` (`main`, matching `origin/main` at creation)

## Goal and acceptance criteria

1. Four additional levels are registered and reachable through the normal level flow.
2. Each level has a large horizontal gap between the launcher and its targets and uses large and/or tall, varied structures rather than the close, compact layouts of early levels.
3. Structures create distinct collapse puzzles and are challenging but beatable with the supplied ammo; validate with deterministic simulation probes and record measured outcomes.
4. Every new level selects its own newly composed music track, with an intentional melody/harmony/rhythm identity rather than reusing an existing level's track.
5. Level/music contracts and regression tests cover the additions.
6. `npm run check`, `npm run test:browser`, and `npm run check:determinism` pass before the final push.

## Ordered steps

- [x] Inspect level, bird, theme, music, and test architecture; establish baseline gates.
- [x] Design four layouts and four musical identities; add content and registrations.
- [x] Add/update focused tests for level and music contracts.
- [x] Run simulation probes, tune only level content as needed, and record measured results in `docs/tuning.md`.
- [x] Run all required gates and inspect the final diff.
- [x] Commit and push the completed work; record final outcome here.

## Required gates

- `npm run check`
- `npm run test:browser`
- `npm run check:determinism`

## Open questions / decisions

- None requiring user input. Existing progression and bird systems will be preserved.

## Running log

- Created a fresh worktree in `angry-pigs-branch` from `../angry-pigs` at `main` / `a632ed3`; previous merged worktree was clean and removed. Installed dependencies with `npm ci` (47 packages audited, 0 vulnerabilities).
- Baseline `npm run check`: green (237 headless tests, build produced a 521.1 KB self-contained HTML artifact). Baseline `npm run check:determinism`: 144 Node/Chromium outcomes, 0 mismatches. Inspected level builders, validation, replay bot, stage recipe schema, and browser fixtures. No physics or interface change is needed.
- Initial level drafts added for stages 07–10: unequal twin keeps, a stepped skyline, a high causeway, and a fortified citadel. All targets begin at x=1400 or farther, with multi-storey occupied structures.
- First `scratch/greedy-probe.ts` pass found one-pig clears on stages 07 and 09 and two-pig clears on 08 and 10. `scratch/m35-replay.ts` traced the one-pig outcomes to through-shots and cross-structure debris. Added stone firebreaks / a stone annex screen to preserve independent puzzle groups without changing physics.
- After firebreaks: `scratch/shield-probe.ts` passes all ten stages (no exposed birds, prop overlap, or interpenetration); `scratch/warmup-report.ts` reports zero damaged or moving bodies after load on all ten. Greedy replay clears 07–10 in 2 pigs each. Trimmed ammo to 5 / 5 / 5 / 6 so structural efficiency matters.
- Added four procedural compositions: D mixolydian `Distant Thunder` (106 bpm), G dorian `Glass Meridian` (132), E phrygian `Broken Causeway` (114), and F# aeolian `Crown of Static` (140). Each has unique progressions, pattern pools, and its own section graph; the finale lifts a perfect fourth in `drive2`. Added long-range/tall-structure and unique-arrangement tests plus updated browser roster counts.
- Final measurements: body counts 37 / 51 / 30 / 38 (including ground), nearest-target gaps 1330 / 1300 / 1280 / 1280, heights 686 / 696 / 572 / 711. One-pig clears in the 495-shot sweep: 1 / 0 / 0 / 0. Final greedy plans all clear in 2 pigs within ammo budgets 5 / 5 / 5 / 6. Full numbers and plans are in `docs/tuning.md`; `roof-reach-report.ts` confirms the coarse descending-roof table cannot bypass the structures.
- Browser inspection captured stages 07–10 at 1600x900 in `scratch/shots/` (ignored artifacts): long empty approaches and tall structures are visible, with no page errors. Normal music startup was also probed for each recipe; peaks were 0.00516 / 0.00166 / 0.00499 / 0.00269. Added a permanent browser test that advances through normal progression and asserts each M35 stage selects the correct named/tempo recipe and produces signal.
- Required gates: `npm run check` green (238 headless tests; 528.6 KB self-contained build), `npm run test:browser` green (48/48), and `npm run check:determinism` green (240 Node/Chromium outcomes, 0 mismatches). First browser run was 47/48 because one offline-boot assertion still expected six stages; corrected that fixture and reran the complete suite green.
- Final diff inspection: only level content/registrations, music recipes, focused tests, the M35 replay probe, and associated docs changed. `git diff --check` clean; no physics, engine, UI, or provider/harness configuration changes.

## Resume state

- **Current HEAD:** `6057b53` (implementation commit; push confirmed on `origin/feature/m35-four-tower-levels`)
- **Last green gate:** `npm run check` (238 headless), `npm run test:browser` (48/48), and `npm run check:determinism` (240 outcomes, 0 mismatches), all on the final content.
- **Useful constants / measurements:** Stages 07–10 nearest-target gaps 1330 / 1300 / 1280 / 1280; heights 686 / 696 / 572 / 711; ammo 5 / 5 / 5 / 6. Winning plans and sweep numbers are in `docs/tuning.md`.

## Final outcome

Implementation and verification are complete. The roster now has ten stages; stages 07–10 provide
long-range, tall-structure collapse puzzles and four distinct procedural compositions. All
acceptance criteria and required gates passed. No physics or interface changes were needed.
Implementation commit `6057b53` was pushed to `origin/feature/m35-four-tower-levels`; this closeout
is recorded in a following documentation commit.

**Deferred / follow-up:** Human listening judgement remains subjective; automated browser coverage
proves recipe selection and audible signal but cannot judge musical taste. No other work deferred.

## D54 integration (pre-PR)

Merged `origin/main` at `b054075` before opening the PR. Resolved the sole conflict in
`tests/levels.test.ts` by keeping D54's stage 01–06 plans alongside the M35 entries. Re-ran
`scratch/greedy-probe.ts`: stages 07 and 10 needed their second shot changed to `90@-20`; stages
08 and 09 retained their plans. All ten stages still clear within ammo. Re-ran the M35 sweep and
updated `docs/tuning.md` (only stage 08's sweep numbers changed). Post-merge gates are green:
238 headless tests, 48 browser tests, and 240 determinism combinations with 0 mismatches.
