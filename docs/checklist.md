# Verification checklist

Work top to bottom. Every step is either a command or a manual action with an
expected result. Record findings where each step says, so the next milestone has
measurements instead of guesses.

Status legend: `[ ]` not run, `[x]` run and passing, `[~]` run and found a problem,
`[/]` couldn't test or chose not to.

## 0. Baseline gate

- [x] `npm run check` — typecheck, 159 headless tests, build in one command.
      **Expected:** all pass, `dist/index.html` written (~450 KB inline with Tone bundled, one `<script>`).
- [x] `npm run test:browser` — builds the artifact and drives it in headless Chromium.
      **Expected:** 29 pass. CI runs this and `npm run check:determinism` as one browser
      job, and `deploy` waits for it (`docs/adr.md` D22).

## 1. Browser-only checks

Covered by `tests/browser/game.browser.mjs` unless marked manual. Serve with
`npm run dev` (one process: esbuild watch + static server), reload manually after edits.

- [x] **Offline artifact.** Browser test loads `dist/index.html` over `file://`.
      **Result:** canvas renders, HUD shows the stage, and the only loads are the artifact itself
      plus Tone's blob audio worker — no http, zero console errors. A second test boots the
      artifact over http with every request that is not the page aborted, and the stage still
      plays (D6, D40). Levels are embedded.
- [x] **Drag gesture.** Press → drag → release in a real browser.
      **Result:** a press alone fires nothing and spends no ammo; a drag past
      `MIN_DRAG` produces a pull and a trajectory preview; release launches the pig and
      spends one ammo (`launches: 1`, `ammoLeft: 3`).
- [x] **Resize during a drag.** Press, drag, resize the viewport, drag on, release.
      **Result:** the gesture survives the camera rebuild and still fires; the pull is
      re-derived in screen space, so it does not snap into a bogus shot.
- [x] **High-DPR display.** Browser context with `deviceScaleFactor: 2`.
      **Result:** `canvas.width === clientWidth * 2`, and the picture is protected by the
      camera rather than by a 16:9 CSS box: horizontal world lines stay horizontal, world
      lengths map uniformly, and the zoom equals the viewport fit (D36). Pointer mapping is
      in CSS pixels via `getBoundingClientRect`, so guide and pig line up.
- [x] **Whole level visible at every window size.** 1280x720 zoom 0.738; 420x800 portrait
      zoom 0.2475 with the launcher on screen; 1920x1080 zoom 1.138. The zoom floor is the
      fit, so nothing is cropped (playtest item 7).
- [x] **Theme swap paints different pixels.** Pixel-sampled at `(0,0)` via
      `getImageData`: each `t` press changes the RGB, and the theme is Tron by default.
      Cycling mid-flight is safe — themes read entity state only.
- [x] **Destroyed entities are not painted.** Destroyed bodies leave the snapshot (D17);
      a fading display extra flashes for `FLASH_STEPS` and then disappears. Verified in
      `tests/game.test.ts` (headless) and by theme tests.
- [x] **Debug overlay (F2).** Renders entity bounds + ids and fps/steps/elapsed counters
      in screen space; off by default (`tests/fx.test.ts`).
- [x] **The launcher repaints while aiming.** Pixel-sampled around the cannon: rest, drag,
      and post-shot each paint different pixels, so the barrel tilt, spring compression, and
      recoil flash are real (D28). Headless counterparts: `tests/themes.test.ts`.
- [x] **Motion trail.** `window.__trail.points()` is empty before a shot, non-empty
      mid-flight, and empty again after restart. Trail points age by step, so a recorded
      run replays identically (M15).
- [x] **Debris heap.** `window.__debris.fragments()` is empty before a shot, non-empty
      after a block is destroyed, never below `game.groundTop()`, and empty after restart
      (M16). Fragments pile upward per ground bucket and fade while at rest
      (`tests/fx.test.ts`).
- [x] **Generated soundtrack.** `window.__music.flavour()` starts with the stage, names the
      track in the HUD, and emits notes as the simulation advances; the next stage gets a
      different name and tempo, and a restart replays the same flavour (M17). Headless:
      `tests/audio.test.ts` asserts a seed replays the same sequence and mute silences
      output without forgetting the track.
- [x] **The HUD names the pig in the chamber.** On Stage 03 the `next-pig` stat reads
      `next basic`, then `next cluster` after one shot, then `next bomb`; firing the cluster
      puts several pigs in the registry at once (M18). Headless: `tests/hud.test.ts`,
      `tests/pigs.test.ts`.
- [x] **A bomb detonates against structure.** Stage 02 opens with a bomb; the measured
      winning aim (`window.__game` drag at pull 63, 18° up) produces `window.__explosions >= 1`.
      A soft landing on the ground produces none (D34). Headless: `tests/pigs.test.ts` and
      `tests/physics.test.ts` assert blast falloff, push, and that a destroyed body is not
      flung again.
- [x] **Title screen lists stages with best scores and starts the picked one.** The HUD
      `menu` button (or `Esc`) opens the overlay; three stage buttons read
      `play stage-01 · no record yet` on a fresh browser; picking stage 3 loads it
      (`level` stat `stage 3/3`, ammo 5) and closes the overlay (M19, D35).
- [x] **Options survive a reload.** `O` opens the options panel; cycling theme changes
      `window.__options().themeId`; a reload reads the same value back from
      `localStorage['angry-pigs:options']` and goes straight back to play, not the menu.
      Turning trail and debris off records nothing (`__trail.points()` and
      `__debris.fragments()` stay empty after a shot), and `forget best scores` clears the
      stage records so the title screen reads `no record yet` again.
- [x] **An open menu pauses the simulation.** With the overlay open, `launches` and step
      counts do not advance, and closing it resumes the loop. Headless counterpart:
      `tests/smoke.test.ts` asserts no further frames are queued while paused.
- [x] **Tab hidden, then resumed.** Hide the tab for ~10s during flight.
      **Result:** pigs resume in place — the loop discards surplus time (M5).
- [x] **Watch workflow.** Verified: start `npm run dev`, edit a source line, the rebuilt
      bundle is served (`sha256` of `dist/main.js` changes, the edited string appears in
      the served file). Reload is manual by design — no HMR.
      **Gotcha:** a comment-only edit does not change the bundle, so the hash stays put;
      that is expected, not a broken watcher.
- [~] **Touch.** Tap gestures are covered in Chromium (`hasTouch` contexts):
      `tests/browser/game.browser.mjs` asserts a canvas tap spends no ammo (a tap is a
      press, not a shot — D14) and a tap on the HUD restart button restarts the stage.
      Gesture-cancel/capture paths are covered headlessly by `tests/pointer.test.ts`.
      **Still manual:** a real finger drag (touch move + pointer capture) cannot be
      emulated; verify aim-by-drag on a device.
- [x] **Pages deploy.** Published by the workflow on push to `main`.
      Verified: `https://tarheels100.github.io/angry-pigs/` returns 200, served bytes are
      sha256-identical to `dist/index.html`, one inline `<script>`, no absolute URLs, no
      `fetch(`. Live playtest (drag + fire) still yours to do.

## 2. Gameplay and simulation evaluation

Re-run `scratch/sweep-probe.ts` (greedy bot over pulls × angles) before and after each
tuning change; `scratch/greedy-probe.ts` proves clearability within authored ammo.

- [x] **Crush vs shatter.** Deaths now carry a `cause`: `impact` (the pig hit it),
      `crush` (debris hit it), `fall` (it hit the ground or a wall). Attribution comes
      from the last collision partner (`src/game/game.ts`), asserted in
      `tests/game.test.ts`: a +20° full pull on Stage 01 kills one bird by `impact` and
      one by `fall`. Blocks die by `impact`/`crush` as well.
      **Open:** scoring does not use the cause yet (docs/tuning.md).
- [x] **Pigs nudging ground birds.** Contact energy below the material threshold spends
      no health; a slow roll does not kill a target (`tests/physics.test.ts`).
- [x] **Settle timeout honesty.** When the window expires, `adapter.freezeAll()` zeroes
      velocity and sleeps everything (D16), so `settled` means visually stopped before
      scoring reads it. Sweep timeouts: 97 (stage-01), 131 (stage-02), 84 (stage-03).
- [x] **A level starts settled and undamaged.** `settleWarmup()` simulates 90 steps with
      damage suppressed before control is handed over (D27); a headless test asserts every
      block and bird begins at full health and resting. Notes complained objects fell a
      little on the first drawn frame and started partly damaged.
- [x] **A second shot does not wait for the settle timeout.** `rules.launch()` accepts
      `aiming` and `settling` (D26); a test fires during `settling` and asserts the shot
      launches, counts, and costs ammo.
- [x] **Materials are distinguishable.** Tron draws grain, speckle, a metal double wall
      and glass sheen; Pixel draws plank joints, brick courses, a metal band and
      translucent glass. `tests/themes.test.ts` asserts the recipes differ per material,
      and every palette covers `wood`.
- [x] **Entities read as characters.** A pig paints ears, snout, eyes, and a type mark per
      `variant`; a bird paints a wing, beak, and comb; the launcher tilts with `aimAngle`
      and compresses with `pull`; scenery props paint as trees and ridges. Asserted per
      theme in `tests/themes.test.ts`, and the death flash keeps only the body outline.
- [x] **Pig types change behaviour, not materials.** The registry (`src/game/pigs.ts`) drives
      radius, mass, damage multiplier, pigs-per-shot, and the blast recipe; every pig is still
      the `light` material (D33). Asserted in `tests/pigs.test.ts`: a cluster costs one ammo
      slot and spawns three staggered pigs carrying the `cluster` hint; a heavy pig's measured
      impact energy exceeds a basic pig's from the same aim; an unknown ammo id is a load error.
      Blast damage is converted once (`damage * DAMAGE_SCALE`), so a bomb clears glass and
      chips wood rather than erasing a wood column.
- [x] **Scenery cannot change outcomes.** `scenery` items are validated and loaded as
      display extras, never bodies (`tests/levels.test.ts`, D29).
- [x] **Effects stay out of the simulation.** Trail, debris, particles, and shake are
      presentation: `npm run check:determinism` steps the game without any of them and
      reports 0 mismatches, so art work cannot drift gameplay (D30, D31).
- [x] **Best results persist.** Browser test clears Stage 01, reloads the page, and
      asserts `localStorage['angry-pigs:best:stage-01']` holds the record and the HUD
      shows `best ★★★ 3500` with the stage restarted fresh (D24).
- [x] **The roster escalates and the finale mixes materials.** Pressing `6` loads
      `stage 6/6` with five birds, five pigs and glass + wood + metal blocks present
      (M20). Single-shot win counts fall 75 → 19 → 10 → 12 → 8 → 4 across the six stages
      (docs/tuning.md), and the greedy bot needs 1 → 2 → 2 → 2 → 2 → 4 pigs.
- [x] **Stage 06 is not clearable by one lucky bomb.** The blast radius (130 units,
  falling to zero) reaches the near glass perch and tower but stops short of the wood
  tower, so the wood bird needs the heavy pig and the pedestals need the cluster
  (docs/level-format.md rule 9).
- [x] **Options persist, and corrupt settings cannot break the game.**
      `src/ui/options.ts` reads one JSON key (`angry-pigs:options`) field by field: a wrong
      type falls back to that field's default, and a blocked or corrupt store yields the
      defaults rather than throwing (`tests/options.test.ts`). An unknown theme id is stored
      as-is and falls back to tron only where the theme is looked up, so a theme removed in
      a later build still boots (D35).
- [x] **The game opens on the title screen, paused.** Playtest item 1: opening the game used
      to show the menu with the simulation running behind it. The overlay is now opened after
      the loop starts and `loop.stop()` is real; closing it resumes (`screens.onClose` /
      `closeOverlay`). Browser test asserts the panel is open on load and `window.__steps()`
      is 0 behind it, then that a stage pick resumes.
- [x] **Music is off by default.** Playtest item 2: the generated soundtrack is a persisted
      option defaulting to off (`src/ui/options.ts`), and the scheduler only runs while it is
      on. Sound effects stay on. The HUD shows `music off`.
- [x] **Rubble stops hovering.** Playtest item 7: Matter does not wake a body whose support
      was removed. `wakeNear` now also wakes the bodies it was resting on
      (`wakeSupportChain`, `wakeUnsupported` in `src/physics/matterAdapter.ts`), and the game
      keeps stepping after a round ends (damage suppressed) until the world sleeps, so debris
      lands instead of hanging. `scratch/hover-probe.ts` asserts a beam on two columns drops
      by about its own height after one column is removed.
- [x] **Pigs read as pigs, birds as birds.** Playtest item 3: pigs are drawn with ears, snout,
      eyes, nostrils, legs, tail, and a per-type mark (diamond, cross, fuse ring, twin dots);
      birds are egg-bodied with a wing, tail fan, beak, and comb. Tests assert the extra
      geometry and that the pig palette differs from the bird palette.
- [x] **The launcher stands on a plinth.** Playtest item 4: every level ships a `plinth`
      scenery prop and `cannon.y = 700`, so the carriage lands on the masonry cap
      (`docs/level-format.md` rule 10). A browser test asserts launcher pixels at the pivot.
- [x] **Determinism (cross-runtime).** `npm run check:determinism` bundles
      `scratch/sweep-entry.ts` twice — ESM for node, IIFE for chromium — and runs the
      same 144 combos (3 pulls × 8 angles × all six stages) by stepping the game directly.
      **Result:** 0 mismatches; 6 wins, 6 combos hit the settle timeout. The entry
      records no timing, so there is nothing legitimate that can differ.
      Cross-machine drift would show up as a mismatch in CI, which runs this on Linux.
- [x] **Score.** Targets pay 1000; a clear pays 500 per unused pig (D23), so a
      one-shot Stage 01 clear scores 3500 vs 3000 for a two-shot clear.
- [x] **Partial destruction.** Damage per impact is `0.3 * energy / threshold`
      (`DAMAGE_SCALE`), so the sweep reports blocks gone 0–3 with partially damaged
      survivors instead of binary 0-or-3. Tron and Pixel both render partial damage from
      `health`/`healthMax`.

### Resolved (was deferred to milestone 11)

- [x] **White silhouettes linger where things died.** Fixed by D17: destroyed bodies
      leave `snapshot()`, and the game flashes their last state as a display extra that
      fades over `FLASH_STEPS = 10`. Particles, shake, and audio landed in M11.

## 3. Baseline data to tune against

Single-shot sweep, pull 20…`maxPull` step 5, angle −40°…+40° step 2.5°, 495
combinations per stage (`scratch/sweep-probe.ts <index>`):

| stage | wins | one-shot clears | birds killed | blocks fully gone | blocks untouched | partially damaged | settle timeouts |
| --- | --- | --- | --- | --- | --- | --- | --- |
| stage-01 | 75 | 75 | 425/990 | 0–3 | 336 | 252 | 97 |
| stage-02 | 19 | 19 | 265/990 | 0–3 | 266 | 344 | 131 |
| stage-03 | 10 | 10 | 150/990 | 0–2 | 407 | 198 | 84 |

Stage 01 reference shots (measured): a flat full pull shatters the columns and drops the
beam bird (`fall`); a +20° pull clears both birds in one shot (three stars); a −70° pull
misses everything and proves the lose path. Peak impact energies for the flat shot: pig
vs column 75.4, pig vs ground 53.9, pig vs second column 24.4, debris hits 1–15.

Clearability with the structure-aware bot (`scratch/greedy-probe.ts`, mirrored in
`tests/levels.test.ts`): stage 01 in 1 pig, stages 02–05 in 2, stage 06 in 4 — all inside
the authored ammo, which is typed (`bomb` opens stages 02, 05 and 06; `cluster` is stage
03's second shot and stage 06's third). The bot aims at the support holding a bird up and
never repeats a shot that killed nothing. The single-shot sweep still measures the
**first** shot, so its counts are unchanged by later typed ammo.

- Preview cost: `simulateTrajectory` is ~0.07 ms per call (120 steps, 7 bodies), so
  recomputing per pointermove is free at this scale. Re-measure before adding 100+ bodies.
- Level design rule discovered in the sweeps: nothing critical may be sheltered under
  stone (docs/level-format.md, docs/physics.md gotcha 12).

## 4. Contracts and CI gaps (all closed)

- [x] **Shot count and stars.** `RulesSnapshot.launches` plus `stars`, derived by
      `starsFor(launches, targetsTotal)` (D19). Kept in rules, not the HUD.
- [x] **Camera refit on level switch.** `levelLoaded` carries bounds; the camera
      re-frames zoom and centre, and follows the projectile during flight (D20).
- [x] **`PointerSource.dispose()`.** Detaches listeners and releases pointer capture;
      a second dispose is a no-op (test asserts listener state).
- [x] **Entity id namespace.** Display extras cannot shadow a live physics id and
      duplicate extras are rejected (`tests/entities.test.ts`).
- [x] **`npm run check`** script (`typecheck && test && build`), plus
      `.github/workflows/deploy.yml` running it, running the browser job, and publishing
      `dist/` so the gate is enforced rather than remembered. Uses Actions'
      `GITHUB_TOKEN`; no PAT committed.
- [x] **Artifact assertion test.** `tests/artifact.test.ts` rebuilds the artifact and
      rejects absolute URLs, root-absolute paths, and runtime `fetch`.
      **Gotcha found at M18:** inlining used `String.replace(tag, bundle)`, and JavaScript
      treats `$&`, `$'` and "$`" inside a replacement string as special patterns. Minified
      matter-js contains `$&`, so the entry tag and surrounding html were spliced *into* the
      middle of the bundle. `build-html.js` now splits and joins instead of replacing.

## 5. Where to record results

- Tuning constants and measured values: `docs/tuning.md`
- Physics behaviour and gotchas: `docs/physics.md`
- Anything decided rather than measured: `docs/adr.md`
- Theme contract and available themes: `docs/theme-contract.md`
- How browser checks are run: `docs/browser-testing.md`

## 6. Level protection (M21, D38)

- [x] `scratch/shield-probe.ts` — loads every registered level and audits the rules.
      **Result:** all six stages: birds shielded (roof + screen wall), props clear of gameplay,
      no interpenetration.
- [x] `scratch/roof-reach-report.ts` — measures every pull/angle pair and asks whether a pig
      **descends** onto the roof above a bird.
      **Result:** every bird UNREACHABLE by a descending shot from the launcher; birds die by
      collapse or crush, not by a direct arc through the roof.
- [x] `scratch/greedy-probe.ts` — greedy bot with reach-table aiming.
      **Result:** stage-01 1 pig, stage-02 2, stage-03 2, stage-04 3, stage-05 3, stage-06 4, all
      within authored ammo.
- [x] `scratch/warmup-report.ts` — drift and damage after the load warmup.
      **Result:** 0 bodies arrive damaged, drift under 3 units at 200 warmup steps.

## 7. Soundtrack (M22, D40)

- [x] Headless: the same stage composes the same track; six stages compose six tracks; every
      note is a real pitch inside the loop; music stays silent with no context or a suspended one.
- [x] Browser: turning music on starts a track named `key scale tempo` in the HUD, the track
      changes when the stage changes, and turning it off stops the transport.
- [/] Listening judgement. Headless Chromium has no audio output to hear, so the sound design
      itself is a human check; it stays deferred to the real sound-design pass.

## 8. Blast, glass, authored tracks, editor (M23, D41–D43)

- [x] Blast shove measured: `scratch/blast-probe.ts` — survivors of a stage-02 detonation move up
      to 141 units (mean 53), peak 5.53 units/step vs a full-pull pig at ~27. Before M23: 0 units.
      `IMPULSE_SCALE` 2; 2.5 and 3 shove harder but break node/chromium determinism (docs/tuning.md).
- [x] Browser: a bomb that detonates on the structure band leaves bodies standing *and* displaced
      (`a blast shoves surviving bodies away from the bomb`).
- [x] Glass softer: `health` 4 → 3, `damageThreshold` 4 → 2.5. Sweep re-run per stage; no stage
      became unwinnable, winning plans re-derived (docs/tuning.md).
- [x] Authored-track seam: `src/audio/tracks.ts` registry, validated on registration by field name;
      `trackFor` prefers the authored spec, falls back to the generator. Headless test asserts a
      rejected spec names the field; browser test asserts the HUD names the authored track.
      Handoff document: `docs/music-interface.md`.
- [x] Level editor: draft model (`src/levels/draft.ts`) + DOM panel (`src/ui/editor.ts`), opened
      with `E` / the HUD button. Headless: expansion, footprint, validation, JSON round-trip,
      pointer place/select/delete/undo/export. Browser: places pieces and exports JSON that
      `validateLevel` accepts, including an authored bird. Docs: `docs/level-editor.md`.
- [ ] Listening judgement for the authored track still needs a human ear; headless Chromium has no
      audio output.

## 9. Free placement, drag, rotate, organized editor (M24, D44)

- [x] Anchor model: every piece carries `y` (centre for block/ball/prop/static, base line for a
      structure, perch for a bird). Expansion lifts by `anchor.y - GROUND_TOP` and rotates about the
      anchor, so `src/levels/pieces.ts` is unchanged and an omitted anchor is the ground.
- [x] Drag: a press grabs a piece, holding and moving drags it (clamped to the stage bounds),
      release settles; one undo entry per gesture; previews throttled at 60 ms. Headless
      (`tests/editor.test.ts`) and browser (real mouse events) both check the new height.
- [x] Resize and rotate: per-kind steppers including height, and `rotate` for turnable kinds; `,`
      and `.` turn 15°; the exported objects carry `angle`. Statics and scenery cannot rotate.
- [x] Panel grouped into labelled sections with a hint line each, and a hover tooltip on every
      control; the HUD's edit button carries one too.
- [x] Gates: `npm run check` green (191 headless tests), `npm run check:determinism` 144 combos,
      0 mismatches. Browser editor test green; three music tests are broken by an uncommitted
      authored-track rewrite outside M24 (docs/pushes/M24-free-placement-and-editor-ui.md).

## 10. Stage-recipe music engine (M25, D45)

- [x] Engine adapted: `src/audio/tronEngine.ts` is a factory (`createMusicEngine`) rather than a
      module singleton, binds the AudioContext the pointer gesture unlocked (D40), and mixes into
      its own output gain plus compressor and limiter — `Tone.getDestination().volume` is never
      written, so sound effects keep their levels (D32). The two-voice player is deleted:
      `composition.ts`, `tracks.ts`, `trackLibrary.ts`, `playback.ts` (D45 closes §7 and §8's
      authored-track item).
- [x] Six stage recipes in `src/audio/tronStages.ts`, every one validated by `validateStage`: graph
      reaches a drive from `start`, degrees inside 1..7, layer levels 0..1, `bars >= 2`, successors
      exist, pattern/arp pool indices in range. Headless test asserts a bad recipe names the field.
- [x] Gameplay drives it through the bus (D18): intensity from `phaseChanged` (ready .25, aiming
      .35, flight .7, settling .85, won 1), the quantised stinger on `impact` and on a blast, and a
      recipe per stage with `stage-01` performed for a stage the editor invented.
- [x] Browser: turning music on produces real signal on the music bus (`peak() > 0.001`), the
      section walk advances, a shot lifts intensity, picking stage 5 switches the recipe, `m`
      stops it, and `info().error` stays null.
- [x] Gates: `npm run check` green (191 headless tests), `npm run check:determinism` 144 combos /
      0 mismatches, `npm run test:browser` 33/33 (run twice).
- [ ] Listening judgement for the six recipes still needs a human ear; headless Chromium has no
      audio output.

## 11. Editor holds the stage, settles on demand, explicit tools (M26, D46)

- [x] Editing is a hold: the loop stops while the panel is open and previews load with
      `{ settle: false }`, so a piece put in the air stays there and a pile being built cannot
      topple under the pointer. Shipped loads keep the warmup (default `settle: true`).
- [x] `game.settle(steps)` runs the same window a shipped load runs, on demand; the button and `s`
      call it, and the draft takes the settled positions back (`pieceBodyMap` + `settleDraft`) as
      one undo step. Sizes and angles stay authored.
- [x] Four canvas modes with tooltips and keys: place `q`, move `v`, resize `g`, delete `x`; the
      canvas cursor shows the mode; picking a palette piece switches to place.
- [x] Edge-drag resize (`grabEdge`, 18-unit reach) into the piece's own size field, clamped to the
      stepper limits: opposite edge fixed for centre pieces, radius for ball/bird, growth about the
      centre for structures. A turned piece refuses it with a message.
- [x] Closing resumes the loop, restores the cursor, and settles, so leaving the editor hands back a
      playable stage.
- [x] Gates: `npm run check` green (207 headless tests), `npm run check:determinism` 144 combos /
      0 mismatches, `npm run test:browser` 34/34.
- [x] Feel check: the first human pass was the M27 feedback list (rotation, hitboxes, handles,
      layout, cursor, undo); the fixes are in the M27 section below.

## M27 — turning, hitboxes, resize handles, editor layout

- [x] Angle units stated and converted: levels store **degrees**, matter-js takes **radians**;
      `objectBody` converts. Measured with `scratch/settle-tilt-probe.ts`: a beam authored at 4°
      reached the body as 859.4° before the fix and rests at 3.6° after it.
- [x] `Shift+,` / `Shift+.` quarter-turn (90°), `,` `.` step 15°, `⊥ straighten`; the exported JSON
      keeps `"angle": 90`.
- [x] Hit test reads the piece's own frame (`pieceLocalPoint`): a press inside a turned bar selects
      it, a press in the empty corner of its projected bounding box does not.
- [x] A turned piece resizes along its own axes; the old refusal is gone.
- [x] Resize mode paints a handle on each own edge (`resizeHandles`), reach measured in screen
      pixels (`HANDLE_PX = 14`), so the square you see is the square that grabs.
- [x] Canvas overlay (`src/ui/editorOverlay.ts`): selection outline in the tool's tint, handle
      squares, pointer dot. Measured: 393 cyan outline pixels, 635 amber handle pixels.
- [x] Cursor is a plain arrow for every tool; the tint of the pointer dot carries the mode.
- [x] Layout: pieces and parameter sections scroll inside fixed heights, the arrows are a d-pad,
      steppers are `label − +` rows, the turn controls sit in a fixed box, and conditional buttons
      (delete) live in their own section below so nothing shifts when you select.
- [x] `Ctrl+Z` undoes, next to `u`; palette includes `ball` so digit slots line up with the buttons.
- [x] Gates: `npm run check` green (214 headless tests), `npm run test:browser` 35/35, `npm run
      check:determinism` 144 combos / 0 mismatches.
- [x] M27 follow-up: piece rows keep their height in the scrolling list (`flex-shrink: 0`, asserted
      ≥ 24px and unclipped in the browser test), and editor presses undo the renderer's shake offset
      so the grab lands on the painted handle rather than up to 9px left of the cursor.
- [ ] Sound design still needs a human ear (M25); the editor's feel has now had one pass.

## M28 — group selection, duplicate, selection popup, camera while editing (D48)

- [x] Size limits widened in `src/levels/draft.ts`: `SIZE_MIN = 4`; block width/height to 600, beam
      length 900, bridge span 2400, wall and scenery 1600, platform 2400. Fields stay positive, so an
      expanded body is never degenerate. Measured in `tests/editor.test.ts` and browser test 36: a
      block dragged past 200 wide, stepper reaching 600.
- [x] Selection is a set: select tool (`Escape`), Shift+press toggles a piece, `Ctrl+A` takes the whole
      draft, a press on empty stage clears it and places nothing.
- [x] Group gestures: move drags every selected piece by the same offset (`translatePieces`), resize
      adds the dragged amount to each piece's own field (`resizeByDelta`), delete removes the whole
      selection. Measured in browser test 36: three columns moved +60/−40 together, one edge pull
      added 60 to all three widths.
- [x] Drag is measured from the press-time draft (`dragSnapshot`), not accumulated. Before the fix a
      piece pressed at y=780 and dragged to y=600 landed at y=330 (the deltas stacked); it now lands
      at 600.
- [x] Duplicate tool (`c`) and popup copy button: copies the selection onto the pointer keeping the
      offsets around the group's mean anchor, and the copies become the selection. Sizes, materials and
      angles carry.
- [x] Selection controls moved to the `.editor-selection` popup: top right, auto height, no scroll,
      shown only when the selection is non-empty. Asserted in the browser: `overflow: visible`,
      `scrollHeight <= clientHeight`, fits inside the stage, and the main panel's width and button
      positions do not change.
- [x] `Escape` switches to select instead of closing; `Enter` and the **close and play** button close.
      The four existing editor browser tests moved to `Enter`.
- [x] Camera while editing: wheel zoom repaints immediately (loop stopped); middle (button 1) and right
      (button 2) drag pan the view, with autoscroll and the context menu suppressed. A pan press does
      not edit the draft. Measured: pan moved the camera > 20 units with the piece count unchanged,
      wheel raised zoom.
- [x] Overlay outlines every selected piece, not one.
- [x] Gates: `npm run check` green (224 headless tests), `npm run test:browser` 36/36, `npm run
      check:determinism` 144 combos / 0 mismatches.

## M29 — outlines and crosshair follow the pointer, camera and hold survive the menu (D49)

- [x] The editor **requests a frame** whenever its own state changes (`onRepaint` in `EditorDeps`):
      selection, hover, drag preview, undo. Reported bug: everything stayed highlighted after opening a
      shipped stage, and the highlight did not follow the selection — the panel had changed, the canvas
      had not. Asserted headless (repaint count rises on select and clear) and in browser test 39: cyan
      outline pixels at the selected piece, zero at the unselected one, zero after clearing.
- [x] The **crosshair follows the cursor**: `PointerSource.onHover` fires on pointer moves with no
      button held, and the editor feeds it to the pointer dot and repaints. Aiming still ignores hover.
      Browser test 39 asserts the dot lands within 40 world units of the hovered point.
- [x] **Camera framing persists while editing**: `levelLoaded` skips `setWorld`/`fitZoom` while the
      editor is open and restores the framing once on close. Browser test 39 zooms, pans, then drags a
      piece and asserts zoom and camera position are unchanged.
- [x] **Menu over editing keeps the hold**: `closeOverlay()` starts the loop only when the editor is
      closed; overlay keys win over editor keys (`Escape` closes the menu, digits pick a stage); picking
      a stage closes editing before loading. Browser test 39 asserts `running() === false` after resume,
      no simulation step advanced, and the placed block's anchor did not move.
- [x] Reopening the panel **adopts the stage on screen** after a menu stage pick (`adoptStage`), so the
      piece list matches the canvas. Browser test 39 asserts the draft name is `stage-04` after picking 4.
- [x] **One material decision for a group**: the popup's shared row sets the material field of every
      selected piece that has one. Asserted headless and in browser test 39 on an adopted shipped stage
      (`Ctrl+A`, one `stone` press, every material field reads `stone`).
- [x] **Digit keys follow `PIECE_KINDS`** (1 block … 9 bird, 10 scenery, 11 static) and every palette
      button prints its key. Before M29 the keys followed the palette grouping, so `3` armed a ball.
- [x] **Size caps raised, and bounded by the frame**: width to 1200 (block) and 2200 (span, scenery);
      centred height to 900; floor-standing legs, piers, and screen to 780. Measured with
      `scratch/big-size-probe.ts`: a 1200x900 slab settles at y 374; the roof beam of a 780-tall
      shelter settles at y 50 (at 840 it settled at y −10, off-frame); a 2200-wide deck settles at
      y 825 with the pig under it standing.
- [x] Gates: `npm run check` green (228 headless tests), `npm run test:browser` 39/39, `npm run
      check:determinism` 144 combos / 0 mismatches.
