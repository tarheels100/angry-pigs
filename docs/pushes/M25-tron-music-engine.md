# M25 — procedural Tron music engine replaces the TrackSpec soundtrack

## Work mode

- **Mode:** `scoped:` (no mode word from the user). The named change is "integrate the new music
  system and its tracks into the game"; that and nothing adjacent, and no push.
- **Finish line:** the new engine is what the game plays, the old generator/registry path is gone,
  and `npm run check`, `npm run test:browser`, `npm run check:determinism` are green.
- **Scope boundary:** `src/audio/**`, `src/main.ts`, `tests/audio.test.ts`,
  `tests/browser/game.browser.mjs`, `docs/music-interface.md`, `docs/adr.md`, `docs/checklist.md`,
  `docs/tuning.md`, `docs/browser-testing.md`, `docs/developer-notes.md`, this file, and the shared
  `src/tron-music/` folder. No physics, game, render, editor, or level-data changes.

## Goal and acceptance criteria

1. `src/audio/tronEngine.ts` + `src/audio/tronStages.ts` are the shipped music system; the game
   plays them, off by default, toggled by the music option and `m`.
2. Gameplay feeds the engine: intensity follows the round phase, impacts and blasts fire the
   stinger, the HUD names the recipe and section.
3. The engine does not take over the audio destination, so game SFX keep their own levels.
4. The old path (`composition.ts`, `playback.ts`, `tracks.ts`, `trackLibrary.ts`) is deleted, and
   the uncommitted authored-track rewrite that was breaking browser tests is retired with it.
5. Headless test validates every shipped stage; browser tests prove sound is actually produced and
   moves, and that music follows the stage and the option.
6. Determinism unchanged: music is presentation, the simulation never reads it.

## Steps

- [x] Move `src/tron-music/tronEngine.ts`, `tronStages.ts` into `src/audio/` and adapt them:
      shared gesture context, own output volume (destination untouched), meter for level reads,
      typed `MusicInfo`, factory instead of module singleton, silent-with-no-context guard.
- [x] Wire `src/main.ts`: engine replaces `createMusicPlayer`; recipe start on level load; option
      toggle; intensity from phase; stinger on impact/explosion; HUD line from `info()`;
      `window.__music` seam reshaped.
- [x] Delete the retired modules and the stray `trackLibraryOld.ts`; revert the uncommitted
      `trackLibrary.ts` rewrite that broke three browser tests.
- [x] Headless tests: `validateStage` clean on all six stages, every shipped level has a stage,
      scale tables resolve, section graph reaches a drive and is cyclic, engine silent before a
      gesture, a rejected recipe names the field.
- [x] Browser tests: the three music tests rewritten for the engine (off by default, audible peak
      above silence, section walk advances, recipe follows `n` and a title-screen pick, option off
      stops the transport, intensity follows a shot, stinger safe).
- [x] Docs: `docs/music-interface.md` rewritten as the recipe contract, `docs/adr.md` D45,
      `docs/checklist.md` §10, `docs/tuning.md` M25 rows, seam description, composer note appendix.
- [x] Gates: `npm run check`, `npm run test:browser`, `npm run check:determinism`.

## Gates

`npm run check` · `npm run test:browser` · `npm run check:determinism`

## Open questions / decisions (resolved during the push)

1. **Where the code lives.** The shared folder is not a design decision (user said so), so the
   engine went to `src/audio/` next to `sfx.ts` — the presentation layer the four-layer rule puts
   music in. `sonnet-response.md` is an appendix below; the folder is removed.
2. **Delete or keep the old generator.** The composer's note says "replace, don't extend". Keeping
   both means two clocks and two contracts for one HUD line, so: delete. The authored-track registry
   (D42) is retired; stage recipes replace specs (D45).
3. **Unknown stage ids** (a level the editor exports under a new name) fall back to `stage-01`'s
   recipe, which is what the engine already does. Documented rather than changed.
4. **Mix levels cannot be judged headlessly.** The composer explicitly asked for a pass by ear; the
   gates only prove sound exists. `MIX` stays the tuning surface and `music.setVolume(db)` ducks the
   engine without touching the destination.

## State to resume from

- Branch/HEAD at start: `main`, HEAD `d30de85` (M24 committed, not pushed).
- Uncommitted at start: `src/audio/trackLibrary.ts` (composer rewrite of authored tracks, broke the
  three browser music tests), untracked `src/tron-music/` (engine, stages, response note), untracked
  `src/audio/trackLibraryOld.ts`.
- Last green gate before the work: `npm run check` green (191 headless tests), determinism 0
  mismatches, `npm run test:browser` 30 pass / 3 fail (the three music tests).
- tone `^15.1.22` (so `Tone.getTransport` exists), tonal `^6.16.0`.
- Engine facts read from the shared files: seeded `mulberry32` per stage (no `Math.random`),
  16th-step tick, section graph with weighted successors, arp shapes 9–15 steps drifting against the
  bar, A/B progressions by coin flip, sidechain duck bus, `MIX.masterDb = -8` written to the Tone
  destination (became an engine-local volume), `validateStage()` is pure.

## Running log

**Step 1 — move and adapt.** Copied the two files to `src/audio/`, deleted
`composition.ts`, `playback.ts`, `tracks.ts`, `trackLibrary.ts`, `trackLibraryOld.ts`. Adaptations
to the shared code, each with a reason:

- `music` module singleton → `createMusicEngine(options)` factory, so `src/main.ts` owns the
  instance and the seam.
- `Tone.getDestination().volume = MIX.masterDb` → an engine-local chain
  `Volume(-8) → Compressor → Limiter(-6) → Context`, so the game's destination volume (−14 dB for
  SFX, D32) is never written. `setVolume(db)` re-mixes the engine alone.
- The engine binds the AudioContext the pointer gesture already unlocked (`getContext` option →
  `Tone.setContext`), which keeps D40's one-gesture contract instead of creating a second context.
- Tone 15 differences: `Tone.getContext().context` does not exist, so `contextStateRaw()` reads
  `Tone.getContext().state`; the meter reads `meter.level`, not `.getLevel()`.
- One graph per bpm, built once (`ensureBuilt()`); the shared draft rebuilt every node and every
  effect on every `start()`. A build failure is recorded in `info().error` and retried, never
  thrown into the game.
- `start()`/`stop()` are fire-and-forget from the game, so internal failures are caught; a run with
  no audio context (headless node) is a silent no-op instead of a crash.
- Added `peak()` (meter on the engine bus) and `contextState()` for the browser tests to assert real
  signal rather than a flag.
- `hit()` guards on "never started" and on a non-running context.

**Step 2 — wiring.** `src/main.ts`: `INTENSITY` map on `phaseChanged` (ready .25, aiming .35,
flight .7, settling .85, won 1, lost .2, no-ammo .45), `hit()` on `impact` (energy/300) and on
`explosion` (1), `startMusic(id, ammo)` which starts the recipe and announces the HUD line only
after the start promise resolves (announcing at call time read a blank section — the first browser
failure), `stage-01` performed for a stage id with no recipe. Seam now
`{ playing, info, peak, contextState, start }`.

**Step 3 — tests.** `tests/audio.test.ts`: every shipped level has a recipe; six recipes validate
clean; scale tables resolve; each graph reaches a drive from `start` and every section has an
outgoing edge; unknown ids fall back to `stage-01`; an engine with no context reports `running:
false` and an empty info; a bad recipe names the field. Browser: 33 tests pass, twice.

**Step 4 — measurements** (chromium, `dist/index.html`, via `window.__music`):

| measurement | value |
| --- | --- |
| recipe for stage-01 | `stage-01` / "Grid Entry" / 112 bpm / section `intro`, `error: null` |
| music-bus peak | 0 at the first frames, ~0.007 in the intro section (test asserts > 0.001) |
| bar advance | bar 0 → 1 inside the 2.14 s a bar is at 112 bpm |
| intensity | 0.5 neutral → 0.35 on load (`aiming`) → 0.7 while a pig is in flight |
| destination | untouched by the engine; game blips keep −14 dB |
| gates | `npm run check` green (191 headless), `npm run test:browser` 33/33 (run twice), `npm run check:determinism` 144 combos, 0 mismatches |

**Step 5 — docs.** `docs/music-interface.md` rewritten as the recipe contract; D45 in `docs/adr.md`;
`docs/checklist.md` §10; `docs/tuning.md` M25 table plus superseded markers on the M17/M21 rows;
`docs/browser-testing.md` seam line; `docs/developer-notes.md` `[^audio-1]` footnote. `src/tron-music/`
removed after the move; scratch probes (`music-probe.mjs`, `music-probe2.mjs`, `repro.mjs`) deleted.

## Final outcome

The engine is the soundtrack: each stage performs its own recipe, the round's phase sets intensity,
impacts and blasts fire the stinger, and the HUD reads `recipe · section`. The `TrackSpec` path is
deleted, including the uncommitted authored-track rewrite that had been failing three browser tests.
All three gates are green: 191 headless tests, 33/33 browser tests (run twice), determinism 144
combos with 0 mismatches. Committed with this push record; not pushed.

## Deferred / follow-up

1. **Listening pass.** Headless chromium has no audio output; the mix (`MIX` block), drum weight,
   and the lead motif's passing notes need a human ear (the composer asked for exactly this).
   Start with kick/bass weight and `maxPolyphony` on a phone.
2. **Menu track and game-over sting.** The composer noted a calmer menu recipe and an end-of-round
   sting as easy additions; the engine has no menu-only recipe today (intensity 0.25/0.2 is the only
   damping).
3. **Editor stages inherit `stage-01`.** A hand-made stage performs recipe 01. Per-editor recipe
   choice or a generated recipe would be a separate decision.
4. **`angle` for statics and scenery** (left over from M24) is unrelated to music and still needs a
   level-format decision.

## Appendix: the composer's note (`src/tron-music/sonnet-response.md`, kept here after the move)

The engine and the six recipes were written by a composing agent ("Sonnet") and handed over with
this note. It is reproduced because it states what the code is and what it could not verify.

> Yes, I can write the whole system and the compositions. This is a new engine alongside your
> current `TrackSpec` interface, not an extension of it. Nothing below has been run or heard, since
> I can't play audio. The structure is solid, but the mix levels and sound design will need a pass
> by ear.
>
> What it does: a synthesized kick, clap, hats and crash; a filtered saw bass with a sine sub; a
> detuned-saw arp; a slow pad; a lead; sparse high "data-stream" pings. Everything runs through a
> shared reverb, a dotted-8th delay, and a sidechain pump that ducks the pad and arp on each kick.
> Four sources of variation keep it from looping: a graph of sections (intro → build → drive →
> bridge or breakdown → drive2) chosen by weighted chance; arp shapes 9–15 steps against a 16-step
> bar that drift out of phase; a lead motif that mutates each time it plays; A and B progressions
> that alternate unpredictably. A seeded PRNG drives all of it, so each stage is reproducible with
> no `Math.random`. Intros and breakdowns are pad, ping and arp only; drives add four-on-the-floor,
> bass, clap and lead; builds get a noise riser, a roll and a kick dropout before the drop, with a
> crash on each new section. Six stages get darker through stage 5 and open up in the finale.
>
| Stage | Name | Key and mode | BPM | Character |
| --- | --- | --- | --- | --- |
| 01 | Grid Entry | A aeolian | 112 | Calm and glassy |
| 02 | Light Cycle | E dorian | 124 | Bright, forward-leaning |
| 03 | Disc Arena | C aeolian | 118 | Heroic, long drives |
| 04 | Recognizer | F phrygian | 128 | Menacing |
| 05 | Overclock | B aeolian | 136 | Fastest, dense arps |
| 06 | End of Line | C lydian | 120 | Long intro, key lift on the second drive |

> Handover instructions: call `start('stage-03')` from a key or click handler so the browser unlocks
> audio; `stop()` fades out; `setIntensity(0..1)` is gameplay energy; `hit(0..1)` fires an impact
> stinger on the next 16th, pitched to the current chord; `info()` returns the stage and section for
> the HUD. "Replace, don't extend" — it bypasses `TrackSpec`, `trackLibrary.ts`, `tracks.ts`, and
> `playback.ts`, so the agent decides whether to delete them; `window.__music` and the `m` toggle
> should point at the new engine. It needs Tone 14.9+ and may need import and strict-mode fixes.
> `validateStage()` is pure, so a headless test can call it on every stage; a browser test can check
> the context is running and a meter reads above silence. Drive `setIntensity` from aiming (low),
> flight (medium), collapse (high), and call `hit()` on impacts; game SFX fire separately so they sit
> on top. Checks first: kick and bass weight in the `MIX` block, CPU on a phone (lower oscillator
> counts or arp polyphony), clashes in the lead motif, and that audio starts on the first gesture.

**How the integration answered that note:** replaced rather than extended (D45); seam and toggle
pointed at the engine; intensity hooked to the round's phase; `hit()` hooked to `impact` and
`explosion`; Tone 15 API fixes applied; destination volume left alone; headless validation and a
browser meter test added. The two things the note could not verify — mix levels and the first-gesture
start — are partly covered: the browser test proves the context runs and the bus makes signal, but
the sound design itself still needs a human ear.
