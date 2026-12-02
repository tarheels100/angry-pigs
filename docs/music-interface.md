# Music interface — writing a stage recipe for Angry Pigs

**This document is complete.** You do not need to read any other file in the repo to write music
that plays in the game. Everything you need — the file to edit, the exact data shape, the pitch
model, the rhythm model, the loudness model, the rules the game enforces, and the commands that
check your work — is here.

The M22/M23 interface (`TrackSpec`, `composition.ts`, `tracks.ts`, `trackLibrary.ts`,
`playback.ts`) is retired (docs/adr.md D45). A fixed four-bar, two-voice loop was too narrow for a
track that has to run through a whole stage, so the soundtrack is now a **recipe the engine
performs**: a key, two chord progressions, pattern pools, and a graph of sections. The engine walks
the graph on Tone's transport with a seeded PRNG, so a stage is reproducible bar-for-bar but never
replays the same arrangement.

## The short version

A recipe is a plain TypeScript object of type `StageDef`. You add it to the `STAGES` map in
`src/audio/tronStages.ts`. Nothing else changes: the game already starts the recipe for the loaded
stage, the player already opts music on with `m`, and validation already runs in the headless tests.

There are no audio files, no recordings, no new dependencies. Synthesis and scheduling are
installed; a recipe is a set of instructions, not a sound.

```ts
// src/audio/tronStages.ts — the only file a composer touches
import type { SectionDef, StageDef } from './tronEngine.ts';

// `STD` (the intro/build/drive/breakdown/drive2 graph) is already declared in this file;
// reuse it or write your own section map.
export const STAGES: Record<string, StageDef> = {
  'stage-03': {
    id: 'stage-03', name: 'Disc Arena', seed: 303, bpm: 118, root: 'C', mode: 'aeolian', swing: 0,
    progs: { A: [1, 6, 3, 7], B: [1, 7, 6, 7] },
    bassPatterns: [2, 4], arpShapes: [0, 4, 5],
    sections: STD, start: 'intro',
  },
  // your stages go here
};
```

If `STAGES` already has entries, keep them and add yours. Do not change the engine, the imports, or
any other file.

## The data shape, in full

```ts
export interface StageDef {
  id: string;        // stage name, e.g. "stage-03" — the key the game looks up
  name: string;      // display name shown in the HUD
  seed: number;      // drives the PRNG: same seed, same performance
  bpm: number;       // 60..180
  root: string;      // note letter, optionally with an accidental: "A", "Bb", "F#"
  mode: string;      // any Tonal scale name: aeolian, dorian, phrygian, lydian, mixolydian, ...
  swing: number;     // 0..0.2; delays odd 16ths by this fraction of a 16th
  progs: { A: number[]; B: number[] };  // one chord per bar, 1-based scale degrees
  bassPatterns: number[];               // indices into BASS_PATTERNS
  arpShapes: number[];                  // indices into ARP_SHAPES
  sections: Record<string, SectionDef>; // the arrangement graph
  start: string;                        // section name the stage opens on
}

export interface SectionDef {
  bars: number;                            // >= 2 whole bars
  layers: Partial<Record<'kick' | 'clap' | 'hats' | 'bass' | 'arp' | 'pad' | 'lead' | 'ping', number>>;
  kick?: 'four' | 'half' | 'broken';       // 0/4/8/12, 0/8, 0/6/8/14
  filter: number;                          // 0..1 openness for arp and bass
  fill?: boolean;                          // clap roll + kick dropout in the last bar
  riser?: boolean;                         // noise riser across the last two bars
  prog?: 'A' | 'B';                        // force a progression instead of choosing by chance
  transpose?: number;                      // semitone key lift for this section
  next: Array<[string, number]>;           // weighted successors: [sectionName, weight]
}
```

Keys are the ten shipped stage names, exactly as strings: `stage-01` … `stage-10`. A key no stage
uses is never heard — allowed, not an error. The in-app level editor can produce stages with other
names; those perform `stage-01`'s recipe, so give a new recipe a name a player can actually load.

## Layer levels

`layers` is the mix for a section: 0 means the layer is silent, 1 means full. A layer absent from a
section is simply not played there.

| layer | what it is | velocity source |
| --- | --- | --- |
| `kick` | membrane kick, four/half/broken pattern | `0.9 × level`, plus a chance extra hit when intensity is high |
| `clap` | bandpassed noise clap; rolls in a `fill` section | `level`, rising through the roll |
| `hats` | closed and open noise hats | accent on the offbeat, plus intensity-gated extra 8ths |
| `bass` | filtered saw bass + sine sub, one 16th at a time | `0.75 × bl` / `0.7 × bl` |
| `arp` | detuned-saw polyphony through a lowpass, chorus, and a dotted-8th echo | `accent × level × (0.6 + 0.4 × intensity)` |
| `pad` | slow detuned saws with a drifting filter, a new chord every two bars | `0.55 × level` |
| `lead` | saw lead through a lowpass and echo, phrases every two bars | `0.5 × level × (0.6 + 0.4 × intensity)` |
| `ping` | sparse high sine pings | `0.25..0.5`, chance-gated by `level` |

A section that sets only `pad`, `ping`, `arp`, `hats` is atmosphere; one that sets `kick`, `clap`,
`bass`, `lead` is a drive. That is how intro/breakdown sections stay calm and drives stay forward.

## Pitch model

Degrees are **scale degrees**, not semitones and not MIDI. Degree 1 is the root; a degree past 7
wraps an octave higher, so degree 8 is the root one octave up. The engine wraps arbitrarily, so a
degree up to 11 is safe (the lead motif generator stays inside 1..11).

The chord under a bar is built from the progression degree: its tones are degrees `d, d+2, d+4,
d+6` — stacked thirds in the mode, so degree 6 in A aeolian is an F major-seventh chord.

Voicing is fixed per layer, measured from MIDI of `<root>2`:

| layer | pitch |
| --- | --- |
| bass | `root + transpose + ds(chordDegree) + patternOffset` (offsets 0, 7, 12 above the chord root) |
| pad | `root + transpose + 12 + ds(chordDegree + k)` for k in 0,2,4,6 |
| arp | `root + transpose + 12 + tone[idx % 4] + 12 × floor(idx / 4)` — a 12-note ladder of chord tones |
| lead | `root + transpose + 24 + ds(degree)`, snapped to a chord tone on strong beats |
| ping | `root + transpose + 24 + ds(degree)` |
| stinger (`hit`) | `root + transpose + 24 + ds(currentDegree + 0/2/4)` |

`ds()` is the scale's semitone table with octave wrapping, so everything stays in the key.

## Rhythm model

The engine schedules one event slot per **16th note** (`60 / bpm / 4` seconds), and every section
lasts `bars × 16` slots. Nothing loops as a fixed bar:

- Bass patterns are 16-step arrays of semitone offsets above the chord root, or `null` for a rest.
  Pool: `BASS_PATTERNS` 0 offbeat, 1 rolling, 2 driving, 3 syncopated, 4 pedal 16s. A section with
  no kick, or a half-time kick, uses the sparse pedal pattern.
- Arp shapes index the chord-tone ladder; `-1` is a rest. Shapes are **9 to 15 steps long against a
  16-step bar**, so the shape drifts out of phase with the bar instead of realigning every bar.
  Pool: `ARP_SHAPES` entries 0..5 (12, 10, 14, 15, 9, 13 steps).
- The pad changes chord every two bars and holds across both.
- The lead plays a phrase every two bars: the first phrase of each four bars is the section's
  generated motif, the next is a coin flip between a mutated motif and silence. Motif notes are
  `{ step, deg, len }` against a 32-slot two-bar grid.
- Hats are chance-driven, weighted by `hats` level and intensity; an open hat lands on the 14th step
  more often than the 6th.
- `swing` delays odd 16ths; `fill` rolls the clap and drops the kick in the section's last bar;
  `riser` sweeps a bandpass noise up over the last two bars; a crash lands on every section entry
  after the first.
- A new section is chosen from `next` by weight, so the order changes between plays of the same
  seed, and the A/B progression alternates by chance unless `prog` pins it.

## Loudness

Synthesizer volumes live in the `MIX` block at the top of `src/audio/tronEngine.ts`; a recipe
changes levels through `layers`, not by adding notes. Current values (dB):

| bus | level |
| --- | --- |
| engine output | −8 (its own `Tone.Volume`, through a compressor and limiter) |
| kick −4 · clap −12 · hats −24/−26 · crash −20 | drums, on their own bus |
| bass −8 · sub −13 | bass bus |
| arp −17 · pad −23 · lead −16 · ping −20 | melodic buses |
| sidechain duck | 0.55 depth at full kick, applied to the pad and arp bus |

The engine never writes `Tone.getDestination().volume`, so the game's impact blips keep their own
levels (docs/adr.md D45). Reverb (decay 4.5 s) and a dotted-8th feedback delay are shared sends;
each node's send amount is set in `ensureBuilt()`.

`music.setVolume(db)` re-mixes the whole soundtrack against the SFX without touching anything else.

## What the game does with your recipe

For understanding, not for editing: at stage load the game calls `music.start(levelId)`, which
performs your recipe on Tone's transport from wherever the transport is now. Music stays off until
the player turns it on, and silent until a pointer gesture unlocks the audio context. The HUD line
shows `Recipe name · section`. Gameplay feeds the engine through the event bus:

- `setIntensity` follows the round: `ready` 0.25, `aiming` 0.35, `in_flight` 0.7, `settling` 0.85,
  `won` 1, `lost` 0.2, `no_ammo` 0.45. Intensity opens the arp/bass filter, thickens hats, and
  brightens the lead.
- `hit(strength)` fires an impact stinger quantised to the next 16th, pitched to the current chord;
  impacts pass energy/300 and blasts pass 1.
- `stop()` fades out over 0.4 s and clears the transport.

## Rules the game enforces

Every recipe is validated in the headless tests through `validateStage(def)`, which returns a list
of problems (empty when fine). The rules:

| field | rule | why |
| --- | --- | --- |
| `id` | non-empty | it is the lookup key |
| `bpm` | 60..180 | outside that the grid reads as a drone or a race |
| `root` + `mode` | resolves to a non-empty Tonal scale | the pitch model needs seven offsets |
| `swing` | 0..0.2 | more than that is not a groove, it is a shuffle past the grid |
| `progs.A`, `progs.B` | non-empty, every degree an integer 1..7 | chords are stacked thirds in the mode |
| `start` | a section that exists | the stage must open somewhere |
| `sections[*].bars` | whole number ≥ 2 | a section shorter than that cannot hold a phrase |
| `sections[*].next` | non-empty; every successor exists; weight > 0 | the walk must never dead-end |
| `sections[*].layers` | every level 0..1 | velocity range |

A complete, valid recipe:

```ts
'stage-07': {
  id: 'stage-07', name: 'Terminal', seed: 707, bpm: 122, root: 'G', mode: 'mixolydian', swing: 0.02,
  progs: { A: [1, 4, 5, 1], B: [1, 7, 4, 5] },
  bassPatterns: [1, 2], arpShapes: [0, 2],
  sections: {
    intro: { bars: 8, filter: 0.3, layers: { pad: 0.9, ping: 0.6, arp: 0.4, hats: 0.3 }, next: [['build', 1]] },
    build: { bars: 8, filter: 0.6, kick: 'four', riser: true, fill: true,
             layers: { pad: 0.7, arp: 0.7, kick: 0.8, hats: 0.6, bass: 0.6 }, next: [['drive', 1]] },
    drive: { bars: 16, filter: 0.85, kick: 'four', fill: true,
             layers: { kick: 1, clap: 1, hats: 1, bass: 1, arp: 0.8, pad: 0.5, lead: 0.85 },
             next: [['breakdown', 0.4], ['drive2', 0.6]] },
    breakdown: { bars: 8, filter: 0.5, kick: 'half', riser: true,
                 layers: { pad: 1, arp: 0.55, lead: 0.9, ping: 0.7, kick: 0.5 }, next: [['drive2', 1]] },
    drive2: { bars: 16, filter: 1, kick: 'four', fill: true, transpose: 2,
              layers: { kick: 1, clap: 1, hats: 1, bass: 1, arp: 1, pad: 0.5, lead: 1 },
              next: [['drive', 1]] },
  },
  start: 'intro',
},
```

## Things you must not do

- **No audio files.** The game ships as one self-contained HTML file; a sample, a recording, or any
  network request breaks that.
- **No new dependencies.** Tonal and Tone.js are already installed. Do not add a library, a synth
  preset, or a MIDI pipeline.
- **No `Math.random()`.** The engine uses a seeded PRNG so a stage performs identically every visit.
  Randomness in a recipe would break that and the browser tests.
- **Do not write the destination volume.** The engine owns its output gain; `Tone.getDestination()`
  is the game's own mix. Mixing through the destination would duck the impact blips.
- **Do not touch playback, game, level, or UI code.** `src/audio/tronEngine.ts`, `src/main.ts`, and
  `src/levels/*` are not yours to edit. If a voice is missing (a third melodic line, a different
  drum), say so in your report — that needs a new synthesizer plus a browser test that proves it
  sounds.
- **Do not fight the browser's audio policy.** Music is off by default and silent until a gesture;
  a recipe cannot force sound, and nothing should try.

## Checking your work

Run these from the repo root:

```bash
node --test tests/audio.test.ts   # fast: every recipe validates, graphs reach a drive, pools stay legal
npm run check                     # typecheck + all headless tests + build
npm run build                     # produces dist/index.html, the one-file artifact
npm run test:browser              # chromium loads dist/index.html; asserts the engine makes signal,
                                  # the section graph advances, and the option stops it
```

To hear it (this needs a human ear; the automated tests cannot judge sound design):

1. `npm run build`, then open `dist/index.html` in a browser.
2. Press `Escape` to dismiss the title screen, then `m` to turn music on.
3. The HUD shows `recipe · section`; `N` advances stages and each stage performs its own recipe.
4. In the console, `window.__music.info()` reports `{ running, stage, name, bpm, section, bar,
   intensity, error }`, and `window.__music.peak()` reports the output level of the music bus.
   `window.__music.start('stage-05')` switches recipes. That is how you confirm your recipe is the
   one performing, rather than the `stage-01` fallback.

## Pre-flight checklist for a new recipe

- [ ] `id` is a real stage name (`stage-01`..`stage-10`) or a name a player can actually load
- [ ] `root` + `mode` is a scale Tonal knows; `bpm` inside 60..180; `swing` inside 0..0.2
- [ ] both progressions are integers 1..7 and non-empty
- [ ] `start` names a section; every `next` successor exists and has weight > 0
- [ ] every section has whole `bars >= 2` and layer levels 0..1
- [ ] at least one section is a drive (kick + bass + hats, which the tests assert) and at least one
      is atmosphere (no kick, no bass)
- [ ] `node --test tests/audio.test.ts` passes, then `npm run check` passes
- [ ] listened once in the browser, and `window.__music.info().stage` shows your id

## Appendix: which file does what

You only ever edit the first one. The rest is listed so an error message tells you where to look.

| file | responsibility | you touch it? |
| --- | --- | --- |
| `src/audio/tronStages.ts` | your recipes, as `StageDef` data, plus `validateStage` | yes |
| `src/audio/tronEngine.ts` | synthesis, the section walk, pattern pools, `MIX`, the public API | no |
| `src/audio/sfx.ts` | the gesture-unlocked AudioContext the engine binds to | no |
| `src/main.ts` | starts a recipe per stage, `m` toggle, HUD label, intensity map, impact stinger | no |
| `tests/audio.test.ts` | validates every shipped recipe and the silent-without-a-gesture contract | no |
| `tests/browser/game.browser.mjs` | proves the engine makes audible signal, advances sections, follows the stage | no |
