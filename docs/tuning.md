# Tuning log

Every gameplay/physics constant needs a reason here. Change the constant and this
file together.

| Constant | Value | Where | Reason |
| --- | --- | --- | --- |
| `FIXED_DT` | 1/60 s | `src/core/loop.ts` | Deterministic steps at 60 Hz; headless tests assert by step count. |
| Matter delta | `1000/60` ms | adapter `step()` | matter-js takes milliseconds; passing seconds freezes the world (M3 spike). |
| gravity Y | 1.0 (scale 0.001) | Matter world default | Spike: ~0.26 units/step² acceleration, 117 units of fall in 30 steps. Readable arcs at 1600x900 world units. |
| air friction | 0.001 | body option | Slight damping so pigs don't drift forever; still ballistic (1562 units at v=(22,-11)). |
| pig friction / static friction | 0.02 / 0.02 | `MATERIALS.light` | Matter takes `max(frictionA, frictionB)`; a grabby pig on the ground stops in ~400 units. At 0.02 a pig rolls 961 units. |
| ground friction / static | 0.5 / 0.5 | `MATERIALS.ground` | Enough to hold stacked objects, not enough to stop a rolling pig. |
| glass static friction | 0.05 | `MATERIALS.glass` | At 0.6 towers slide as one block; at 0.5-0.6 a struck column stays upright. 0.05 tips a column (1.93 rad). |
| sleep threshold | 60 steps per body | `body.sleepThreshold` | A body must be near-still ~1 s before sleeping; measured settle at step 92 for a dropped box. |
| settle timeout | 240 steps (4 s) | settle detection | Fallback so a jittering body can't block the phase machine forever. |
| cannon `maxPull` | 90 world units | level data | Pull distance cap; bounds launch power. |
| cannon `powerScale` | 0.22 | level data | Full pull (90) → launch speed ~19.8. Measured landing distance at 45°: speed 12 → 1228 units, 14 → 1582, 16 → 1977, 22 → 3419. 19.8 makes a flat shot from y=480 touch ground around x=1250, so a 1600-unit stage is reachable without overshoot. 0.14 (speed 12.6) was too weak: no aim angle reached a target (scratch/slice-probe.ts). |
| pig removal | speed < 1.2 for 45 steps, out of bounds, or 240 steps in flight | game (D15) | Pigs are consumed, not damaged; the dwell guard stops a pig nudging along forever. |
| `MIN_DRAG` | 12 world units | game | A release must drag at least this far from the cannon to fire; a plain click cancels and spends no ammo (src/input/pointer.ts owns the gesture). |
| `wakeNear` margin | 40 world units | adapter | When a body is destroyed or removed, dynamic bodies whose bounds overlap it (expanded by this margin) are woken. Matter does not wake a body whose support disappears, so a beam with no leg floats (docs/physics.md gotcha 11). |
| rolling resistance | ×0.98 per step while grounded, for pigs **and birds** | adapter (`ROLLING_DAMPING`) | Matter has no rolling resistance, so a body on flat ground rolls forever and never sleeps. Raised from 0.94 because 0.94 stopped pigs too abruptly (playtest complaint). Measured: a bird pushed along the ground at speed 8 slept at step 134 after 109 units; before the bird was included it was still awake at step 240 after 327 units. Tests assert a pig launched at speed 12 rolls more than 120 units in 90 steps and that a rolling bird sleeps inside the settle window. |
| ground friction | kinetic 0.3, static 0.5 | `MATERIALS` | Matter takes `max(frictionA, frictionB)`, so the ground value governs pig and bird rolling as well. Lower kinetic friction lets bodies roll; static friction stays high so stacks hold. |
| `DAMAGE_SCALE` | 0.3 | game (`applySliceDamage`) | Damage per impact is `0.3 * energy / threshold`. Playtest said damage per impact was too high: at scale 1 a single hit erased a block and destruction was binary (0 or 3). Lowered again from 0.35 in M14 so structures survive several hits and topple instead of evaporating. |
| load warmup | 90 steps with damage suppressed | game (`settleWarmup`, D27) | Authored stacks used to fall a little on the first drawn frame and that settling chipped health, so levels started partly damaged. The world is simulated before the player gets control, and impacts spend no health during the window. |
| second shot during settling | allowed (`rules.launch()` accepts `aiming` or `settling`) | rules (D26) | Launch used to be accepted only from `aiming`, so firing again while debris was still settling was silently swallowed until the settle timeout expired. The bot and a real player both shoot without waiting. |
| `FLASH_STEPS` | 10 steps | game | A destroyed entity flashes for 10 steps as a fading display extra, then disappears (D17). |
| settle-timeout freeze | `adapter.freezeAll()` when the window expires | game (D16) | "Settled" must mean visually stopped; ~10 of 51 Stage 01 combinations end at the 240-step cap rather than in genuine sleep. |
| stars | 3 if shots ≤ ceil(targets/2), 2 if shots ≤ targets, else 1 | rules (D19) | Derived from the Stage 01 sweep: 4 of 51 pull combinations clear both targets in one shot. |
| `SCORE_PER_TARGET` | 1000 | rules | One number per bird; nothing else pays target score. |
| `AMMO_BONUS` | 500 per unused pig, on a win only | rules (D23) | Without it a one-shot clear and a three-shot clear score the same. Stars still come from shots used. |
| best-result key | `angry-pigs:best:<levelId>` in `localStorage` | save (D24) | Keeps score/stars/launches per stage; corrupt or blocked storage reads as "no record". |
| impact energy formula | `\|relV · normal\| * min(massA, massB)` | adapter | Measured peak ~84 for a speed-22 pig, ~49 for speed 18. Kept on `min(mass)` so a pig hitting a heavy wall does not score the wall's mass as damage. |
| glass damageThreshold | 4 | `MATERIALS` | Raised from 3 in M14: playtest complaint was that glass erased on almost any contact. A direct pig hit (~40–50 energy) still shatters a column; a rolling graze (~8) chips it instead. |
| wood density / friction / health | 0.0011 / 0.35 / 6, threshold 5 | `MATERIALS.wood` | New material (M14). Tougher than glass, weaker than stone; friction high enough that a plank holds a stack rather than sliding. Used for stage 03 tower legs. |
| stone damageThreshold | 9 | `MATERIALS` | A full-speed pig removes ~5 health; stone survives roughly three solid hits. |
| feather damageThreshold | 1.0 | `MATERIALS` | Birds are fragile: any real hit kills; a gentle nudge does not. Lowered from 1.4 so a bird dropped from a perch (~120 units) dies, which is what stage 02 and 03 kills depend on. |
| health area scaling | `area/3200`, clamped 0.35–3 | `healthFor()` | Large blocks take more hits; clamp stops huge walls becoming immortal. Divisor lowered from 4000 in M14 (blocks ~1.25× tougher), so a tower takes several hits and topples rather than vanishing. Perches are kept thin (beams 16 units tall) so a beam is still breakable. |
| camera fit | `min(view/extent)` per axis, no padding | camera `fitZoom` | Zoom at load shows the whole level (D20, D36). The zoom floor is `min(0.5, fit)`, so a portrait window still shows the launcher (playtest item 7). |
| canvas box | CSS-owned: `width: 100%`, `height: calc(100vh - 56px)` | `index.html`, `renderer.resize` | The renderer sets only the backing store; inline styles froze the stage at load size (D36). |
| background field | Tron `GRID` 220 px; Pixel cell `BLOCK * 5` = 80 px | themes | Playtest item 8 asked for >=5x; a fine grid reads as noise against a 1600-unit world. |
| scenery prop scale | trees 170-210 x 680-720; ridges 1200-1300 x 240-260 | levels (art only, D29) | ~5x the M15 props. Centres sit at `groundTop - h/2`, so bases stay on the ground. |
| `FOLLOW_RATE` | 6 units/s toward the projectile | camera `follow` | Fast enough to keep a flying pig on screen, slow enough that the camera never jitters. |
| `SHAKE_PIXELS` / `SHAKE_DECAY` | 9 px, 7/s | camera `shake` | Screen-space shake, capped at ±10 px and decayed to zero within a second; it never moves world coordinates, so physics is unaffected. |
| `SPRING_FULL` | 90 world units | cannon spring look | Pull at which the barrel spring reads as fully compressed (D28). Matches `maxPull`, so a max drag looks maxed. |
| `LOAD_DEPTH` / `RECOIL_DECAY` | 0.2 / 0.05 per step | cannon display extra | The waiting pig is drawn half-way down the barrel against the pull; the muzzle flash decays (D28). Presentation only. |
| trail `maxAge` / `maxPoints` / `minSpeed` | 24 steps / 40 points / speed 2 | motion trail (M15) | Ages out by step, so a trail never lingers after the pig lands; resting pigs leave no trail. |
| debris `gravity` / `fadeSteps` / `maxFragments` | 0.35 / 90 steps / 120 | fragment fall, fade window, cap (M16) | A heap fades within ~1.5 s; the cap bounds a big collapse. |
| music tempo range | 92–125 bpm, picked by level hash | generated soundtrack (M17) | Superseded by M25: each stage recipe states its own bpm (98–124). |
| music note gains | 0.08 downbeat, 0.045–0.075 arp | relative loudness (M17) | Superseded by M25: per-layer `MIX` volumes and section `layers` (docs/music-interface.md). |
| debris `PILE_DAMPING` / `REST_SPEED` / `rollDamping` | 0.45 / speed 1 / 0.92 | landing friction and rest threshold (M16) | Debris stops fast rather than rolling across the stage. |
| particle life | 0.24–0.59 s, gravity 1400/s², cap 220 | `src/fx/particles.ts` | Debris reads as a burst and clears before the next shot. Deterministic seed, so a burst draws identically in two runs. |
| sfx envelopes | 0.08–0.4 s blips, gain 0.12–0.26 | `src/audio/sfx.ts` | Procedural oscillators, no assets (the artifact stays one file). Impact loudness scales with energy, capped at 1. |
| `DEBUG` overlay | F2 toggles bounds, ids, fps/steps | renderer | Dev diagnostics drawn in screen space after the camera transform (docs/checklist.md §1). |

## Stage sweeps (scratch/sweep-probe.ts, greedy-probe.ts)


Single-shot sweep, pull 20…`maxPull` step 5, angle −40°…+40° step 2.5° (495
combinations per stage). Re-measured after M20 (six stages; stage 04 has a two-storey
tower and a wood pedestal, stage 05 a two-trunk platform, stage 06 a metal shield):

| stage | wins | one-shot clears | birds killed | blocks fully gone | blocks untouched | partially damaged | settle timeouts |
| --- | --- | --- | --- | --- | --- | --- | --- |
| stage-01 | 75 | 75 | 425/990 | 0–3 | 336 | 252 | 97 |
| stage-02 | 19 | 19 | 265/990 | 0–3 | 266 | 344 | 131 |
| stage-03 | 10 | 10 | 150/990 | 0–2 | 407 | 198 | 84 |
| stage-04 | 12 | 13 | 323/1485 | 0–7 | 274 | 220 | 118 |
| stage-05 | 8 | 8 | 151/990 | 0–2 | 422 | 190 | 55 |
| stage-06 | 4 | 4 | 263/2475 | 0–3 | 362 | 432 | 50 |

Wins require at least one bird to die; a win is not necessarily a one-shot clear.
`scratch/greedy-probe.ts` and `tests/levels.test.ts` aim at the structure holding a bird
up, not at the bird itself — that is how a player clears a pedestal — and never repeat a
shot that killed nothing. With that bot: stage 01 clears in 1 pig, stages 02–05 in 2,
stage 06 in 4, all inside the authored ammo. `scratch/m20-probe.ts` is the same bot with
coarser angles, used to quote blast counts and stars per stage.

**Difficulty order holds:** single-shot wins fall 75 → 19 → 10 → 12 → 8 → 4, and pigs
needed to clear rise 1 → 2 → 2 → 2 → 2 → 4. Stage 04 wins more often than stage 03 because
one good arc takes its whole tower down; its pedestal is wood and needs two shots, which
is why the greedy bot still needs two pigs there.

**Level design rules (docs/level-format.md):** nothing critical may sit under stone, and a
bird must die by a *fall* or a *direct hit*, not by a graze. A bird riding a beam needs
either a breakable beam (thin glass) or a support whose failure drops it far enough to
kill (≥ ~120 units). Stone health at `area/3200` far exceeds any pig impact energy at
`DAMAGE_SCALE 0.3`, so a bird sheltered by a stone roof is unkillable
(docs/physics.md gotcha 12).

## Stage 01 reference shots (measured, scratch/sweep-probe.ts)

Two full-pull shots clear the stage — exactly what `tests/game.test.ts` asserts:

| aim (degrees, +y is down) | result |
| --- | --- |
| 0° (flat) | pig reaches the glass tower; columns shatter, the beam survives partially; the bird on the beam is crushed by the collapse |
| +20° (slightly down) | clears both birds in one shot — a three-star shot |
| −70° (nearly straight up) | misses everything; burns one pig — used to prove the lose path |

Measured peak impact energies for the flat full-pull shot (`scratch/impact-probe.ts`):
pig vs `block-1` 75.4, pig vs ground 53.9, pig vs `block-2` 24.4, ground vs falling
`block-3` 15.1, ground vs `bird-2` 7.2, debris grazes 1–5. With `DAMAGE_SCALE 0.3` the
75.4 hit spends ~7.5 glass health (destroys a 4.5 hp column) while the 24.4 hit leaves a
second column partially damaged — partial damage rather than binary destruction.

Birds are deliberately fragile: a feather bird is `health 2 × areaScale 0.35 = 0.7` with
threshold 1, so a 7.2-energy fall kills it while a 1.5 debris graze does not. That is a
starting point, not a tuned curve.

## Open tuning questions (resolve in the tuning pass)

- Pig damage model: pigs currently ignore damage entirely (D15); decide whether a pig
  takes damage from heavy hits instead.
- Stage 02–06 win rates (19, 10, 12, 8, 4 of 495 single-shot) are low by design — most
  birds need structural collapse. If playtests feel unfair, retune beam health or glass
  thresholds rather than adding more ammo.
- Wood is now used in stages 03–06 (tower legs, platforms, pedestals); metal appears once,
  as an unbreakable shield in stage 06. Whether metal should ever be breakable — a
  heavier pig, or a bigger blast recipe — is still undecided.

## Pig types (M18, src/game/pigs.ts)

Ammo lists are pig type ids, validated at load (`pig` is an alias for `basic`). Physical
fields reach the adapter through `BodyInit`; gameplay fields are read by the game layer
(docs/adr.md D33).

| type | radius | massScale | damage multiplier | pigs per shot | extra |
| --- | --- | --- | --- | --- | --- |
| basic | 18 | 1.0 | 1.0 | 1 | — |
| heavy | 26 | 2.2 | 1.6 | 1 | knocks columns down; survives a graze |
| bomb | 20 | 1.2 | 1.0 | 1 | blast: radius 130, impulse 9, damage 14, threshold 40 |
| cluster | 12 | 0.8 | 0.8 | 3 | fan of 0.06 rad between pigs, same launch speed |

Conversion, measured rather than assumed:

- Impact damage is normalized: `0.3 * energy * multiplier / material.threshold`, so a
  multiplier changes a hit's cost proportionally (a heavy pig at the same aim spends ~1.6×).
- Blast damage is **health points**, converted once: `damage * DAMAGE_SCALE` = 4.2 hp at the
  nearest surface of a body, falling to 0 at radius 130 (D54); impulse is `9 * IMPULSE_SCALE`
  = 13.5 velocity at the centre. That clears glass (0.5–2.4 hp) and chips wood (6 hp) without
  erasing a wood column.
- Detonation needs a hit against a block or bird with raw impact energy ≥ 40 (docs/adr.md
  D34). Measured on stage 02 with the winning aim: peak impact 54.6, one blast, pedestal gone.

Sweep numbers above still hold because the sweep measures the *first* shot only. Greedy
bot with typed ammo: 1 / 2 / 2 / 2 / 2 / 4 pigs (docs/tuning.md sweeps section).

## Playtest pass: launcher on a plinth (item 4)

The cannon floated in mid-air. The launcher is now built on masonry:

| item | value |
| --- | --- |
| cannon origin | `y = 700` in every level (was 480) |
| plinth prop | `{ kind: "plinth", x: 120, y: 798, w: 150, h: 84 }` — scenery, never a body |
| carriage bottom | pivot + 56 world units, landing on the plinth cap |
| `LOAD_DEPTH` | 0.2 — a 90-unit pull seats the pig 18 units inside the barrel (0.5 put the pig past the muzzle) |
| `SPRING_FULL` | 90 units, coil drawn along the barrel axis |

Measured aims after the move (pull 90, stage-01, fixed step at 60 Hz, `scratch/aim-search.ts`):

| aim | outcome |
| --- | --- |
| `deg = -20` | reaches the tower legs, tips the storey, kills the beam bird; the open bird survives |
| `deg = 0` | one-shot clear — lands at x≈705 and rolls into the tower |
| `deg = 10` | kills the open bird only |
| `deg = -25` | kills the beam bird only |
| `deg = -70` | hits nothing; the round is lost |

Test aims moved with the origin: `game.test.ts` two-shot sequence is now `-20` then `10`,
the one-shot clear is `0`, the bird-death attribution shot is `0`, and the browser `WIN` is
`{ pull: 90, deg: 0 }`. A bomb on a flat full pull detonates later than it did from mid-air
(the pig lands short and rolls), so `pigs.test.ts` runs 240 steps instead of 160.

Sweep after the move (144 combos, six stages): 6 won, 6 hit the settle timeout, and
`npm run check:determinism` reports 144 node outcomes vs 144 chromium outcomes, 0 mismatches.
The sweep grid aims from the cannon origin, so it re-measures itself at the new height.

## Playtest pass: art, menu, audio defaults (items 1-3, 7, 8)

| change | value | item |
| --- | --- | --- |
| pig silhouette | body + ears + snout + eyes + nostrils + legs + tail | 3 |
| pig type hues | basic `#ff7a9c`, heavy `#e0627d`, bomb `#ff5f43`, cluster `#ffcf7a` | 3 |
| bird silhouette | egg body (rx 1.3 × ry), wing, tail fan, beak, comb | 3 |
| tree prop height | 120–140 units, about 4x a bird's 32-unit diameter | 8 |
| music option default | `false`; sound stays on | 2 |
| soundtrack scheduler | runs only while `options.music` is true | 1 |
| title screen on load | opened after the loop exists, so pausing it is real | 1 |
| step seam | `window.__steps()` reports `loop.stepsTaken()` | 8 check |
| menu resume | `screens.onClose` and `closeOverlay()` both call `loop.start()` | 8 |
| post-round settling | game keeps stepping with damage suppressed until bodies sleep | 7 |

Browser tests dismiss the title screen inside `open()`; the title-screen tests navigate
directly and assert `__steps() === 0` behind the panel. Gates at the end of the pass: 155
headless tests, 27 browser tests, `npm run check` green, determinism 144/0 mismatch.

## M21 — scale, scenery, bird art, soundtrack

| constant | value | where | reason / measurement |
| --- | --- | --- | --- |
| world bounds | 2200 x 900 | every level | three zones per stage with room for a barrier wall; height unchanged so vertical framing stays readable |
| `powerScale` | 0.3 | level `cannon` | 0.22 could not reach the third zone at 2200 wide; measured landing distances below |
| `SETTLE_WARMUP_STEPS` | 200 | `src/game/game.ts` | taller stages (up to 6 courses) needed more than 90 steps to arrive at rest (docs/physics.md gotcha 14) |
| bird shapes | runner / worker / broody | themes | silhouette proportions, see `BIRD_SHAPES` in each theme; presentation only (D39) |
| soundtrack | 92–125 bpm, 4 chords, 4 bars | `src/audio/composition.ts` | Superseded by M25 (D45): the file is deleted; stages are recipes in `src/audio/tronStages.ts`. |
| voice volumes | lead −16 dB, bass −22 dB | `src/audio/playback.ts` | Superseded by M25: the engine's own `MIX` block, listed below. |
| artifact size | ~450 KB minified | `dist/index.html` | Tone bundled; still one self-contained file |

Measured landing distance at full pull (`scratch/landing-report.ts`, gravity 1, `frictionAir`
0.001, `powerScale` 0.3, origin x=120, ground top 840):

| aim | speed | lands at x |
| --- | --- | --- |
| 10° | 27 | 1467 |
| 0° | 27 | 944 |
| -20° | 27 | 448 |
| -35° | 27 | 340 |
| 30° / 45° | 27 | leaves the world before touching ground |

So a flat-to-slightly-down arc is what lands in the middle zone, and a shallow upward arc is
what reaches the far zone. Steep arcs exit the world and waste a pig, which is why the greedy
bot's plans sit between -10° and -35° and why barrier walls in front of a shelter matter.

Difficulty after the re-author (`scratch/greedy-probe.ts`, reach-table aiming, win = all birds
dead and the world at rest):

| stage | bodies | pigs the greedy bot needs | shots that descend onto a shelter roof |
| --- | --- | --- | --- |
| stage-01 | 27 | 1 | 191 |
| stage-02 | 32 | 2 | 248 |
| stage-03 | 29 | 2 | 154 |
| stage-04 | 27 | 3 | 240 |
| stage-05 | 22 | 3 | 219 |
| stage-06 | 31 | 4 | 243 |

The "descend onto roof" count is what a player can actually hit with a direct arc; the bot's pig
count includes shots that kill by collapse or crush. `scratch/roof-reach-report.ts` shows every
bird sheltered, none reachable by a descending shot from the launcher (D38).

## M23 — blast shove, glass softness

**Blast (`scratch/blast-probe.ts`).** One bomb dropped onto stage-02's shelter from the measured
opener; the probe measures how far bodies that *survive* the blast move from their authored
position, and the peak speed in the 40 steps after detonation. A full-pull pig flies at ~27
units/step, so a survivor at 5 units/step is visibly flying, not settling.

| `IMPULSE_SCALE` (`src/game/game.ts`) | survivors | max moved | mean moved | peak speed | determinism |
| --- | --- | --- | --- | --- | --- |
| 0.02 (before M23) | 6 | 0 units | 0 units | 0.06/step | clean |
| 1.5 | 6 | 137 units | 53 units | 4.10/step | clean |
| 2 | 6 | 141 units | 53 units | 5.53/step | clean |
| 2.5 | 4 | 252 units | 142 units | 5.12/step | **5 mismatches, node vs chromium** |
| 3 | 4 | 202 units | 110 units | 8.00/step | **5 mismatches, node vs chromium** |

The push is mass-aware (`REFERENCE_SHOVE_MASS / body.mass`, clamped 0.35..1.2), applied before
damage, tilted upward by `LIFT` 0.4 and spun by `SPIN` 0.06 (`src/physics/matterAdapter.ts`).
Above 2 the heap becomes chaotic enough that last-ulp float differences between V8 builds flip
sleep/settle transitions, which is what `check:determinism` reports; 2 is therefore the shipped
value. Settle timeouts in the sweep rose from 8/144 to 14/144 — a shoved heap takes longer to come
to rest, which is the intended behaviour, and no combo changed its outcome.

**Glass (`src/physics/materials.ts`).** `health` 4 → 3, `damageThreshold` 4 → 2.5. M13 raised both
because glass erased on almost any contact; M23 lands between the two: a pane still takes two hits
from a basic pig, but a beam it lands on cracks rather than surviving. `scratch/sweep-probe.ts`
after the change (single-shot combos, pull 20..90, angle -40..40):

| stage | kills | blocks gone max | combos with no damage | combos with partial damage |
| --- | --- | --- | --- | --- |
| stage-01 | 144/1485 | 4 | 348 | 449 |
| stage-02 | 332/1980 | 10 | 196 | 416 |
| stage-03 | 689/1980 | 12 | 71 | 472 |
| stage-04 | 412/1980 | 9 | 296 | 442 |
| stage-05 | 353/2475 | 14 | 140 | 357 |
| stage-06 | 157/2475 | 17 | 265 | 437 |

**Winning plans after M23 (`scratch/greedy-probe.ts`).** Re-derived; the softer glass and the
shove moved the arcs, so `tests/levels.test.ts` and the browser `PLANS` mirror these:

| stage | pigs used | plan |
| --- | --- | --- |
| stage-01 | 2/4 | 75@-20, 90@-10 |
| stage-02 | 3/4 | 63@-10, 90@-25, 90@5 |
| stage-03 | 2/4 | 75@-20, 63@-45 |
| stage-04 | 2/5 | 90@-5, 75@-45 |
| stage-05 | 3/5 | 75@-25, 90@0, 90@-10 |
| stage-06 | 3/5 | 75@-40, 90@-35, 90@-25 |

Baseline before M23 was 2, 2, 2, 3, 3, 3 pigs; stage-02 costs one more pig now that its shelter
survives the first blast, and stage-04 costs one fewer because glass gives way. No stage became
unwinnable.

**D54 re-measurement (blast radius to the nearest body surface, M34).** With the falloff measured
to the nearest surface instead of the centre, the same impulse shoves more bodies harder, and
`IMPULSE_SCALE` 2 broke `check:determinism` (4/144 mismatches, settle-step counts flipping between
V8 builds — the D41 failure mode). 1.6 still mismatches (1/144); **1.5 is clean (0/144)** and is
the shipped value. `scratch/bomb-top-probe.ts` (500×24 glass bar on three 30×220 wood posts, blast
on the bar top): the centre post now takes 12.4 → 8.9 hp (previously untouched, centre distance
134 > radius 130), the glass bar 9.0 → 4.8 hp; posts 145+ units away at their nearest edge are
still out of reach. `scratch/blast-probe.ts` at 1.5: survivors move max 204 units (mean 105,
peak 6.66 units/step). Winning plans re-derived with `scratch/greedy-probe.ts`:

| stage | pigs used | plan |
| --- | --- | --- |
| stage-01 | 2/4 | 75@-20, 90@-10 |
| stage-02 | 3/4 | 75@-5, 90@-10, 75@-20 |
| stage-03 | 2/4 | 90@-15, 90@-10 |
| stage-04 | 2/5 | 90@-25, 90@-20 |
| stage-05 | 3/5 | 63@-35, 90@0, 90@-10 |
| stage-06 | 2/5 | 90@-25, 90@-15 |

## M25 — stage-recipe engine (docs/adr.md D45)

| constant | value | where | reason / measurement |
| --- | --- | --- | --- |
| recipe tempo | 112–136 bpm, written per recipe | `src/audio/tronStages.ts` | each stage names its own pace instead of a hash-derived range (stage-01 112 … stage-05 136) |
| 16th grid | `60 / bpm / 4` s per slot | `src/audio/tronEngine.ts` | one slot per 16th is what makes patterns addressable; at 112 bpm a bar is 2.14 s |
| engine output | −8 dB own `Tone.Volume`, then compressor + limiter | `MIX` in `tronEngine.ts` | the destination stays at −14 dB for game blips (D32); the engine owns its own bus |
| voice volumes | kick −4, clap −12, hats −24/−26, crash −20, bass −8, sub −13, arp −17, pad −23, lead −16, ping −20 dB | `MIX` | drums forward of the harmony; the pad sits under everything |
| intensity map | ready .25, aiming .35, flight .7, settling .85, won 1, lost .2, no-ammo .45 | `INTENSITY` in `src/main.ts` | gameplay reads as energy without the engine knowing the game (D18) |
| stinger gain | `0.16 + 0.18 × clamp(energy/300, 0, 1)` | `hit()` in `tronEngine.ts` | quantised to the next 16th and pitched to the current chord, so an impact lands inside the music |
| measured music-bus peak | ~0.007 in an intro section; browser asserts > 0.001 | `scratch` probe + `tests/browser/game.browser.mjs` | proves signal reaches the engine's own bus, not just that a flag is set |
| arp shape lengths | 9–16 steps against a 16-step bar | `ARP_SHAPES` | an 8-step shape realigns every bar; these drift out of phase |

The M21 rows above for `composition.ts` and `playback.ts` are kept as history; those modules are
deleted (D45).


## M28 — editor size limits and group gestures (docs/adr.md D48)

These are editor/model limits, not simulation constants: they change what a draft can hold, and the
loader still validates the expanded bodies (`tests/levels.test.ts` covers shipped stages unchanged).

| constant | value | where | reason / measurement |
| --- | --- | --- | --- |
| shared floor | `SIZE_MIN = 4` | `src/levels/draft.ts` | every size field stays positive, so an expanded body is never degenerate |
| block width / height | 4 … **600** (was 4 … 160) | `PIECE_FIELDS.block` | a single piece wide enough to be a wall; browser test 36 reaches > 200 by dragging one edge |
| ball, bird radius | 4 … 200 | `PIECE_FIELDS.ball` / `.bird` | a big target or a big rolling ball |
| stack / tower count | 1 … 12 | `PIECE_FIELDS.stack` / `.tower` | taller piles; block height inside them stays 4 … 200 |
| shelter parts | column 4 … 120, lintel 4 … 240, roof 16 … 320, screen 10 … 240 | `PIECE_FIELDS.shelter` | the four parts scale together about the base line |
| beam length / leg height | 20 … **900** / 20 … 400 | `PIECE_FIELDS.beam` | a deck long enough to bridge a gap |
| bridge deck length | 60 … **2400** | `PIECE_FIELDS.bridge` | the longest field in the model; `clampToDraft` keeps the span inside the stage bounds |
| wall width / height | 10 … **1600** / 8 … 200 | `PIECE_FIELDS.wall` | a barrier wall that fills a frontage |
| platform, scenery | 20 … 2400 / 20 … 1600 | `PIECE_FIELDS.platform` / `.scenery` | ground slabs and backdrops can span the stage |
| drag measurement | press at world y 780, drag to 600 → anchor lands at 600 | `dragSnapshot` in `src/ui/editor.ts` | before the fix the same drag landed at 330, because each pointer move added its own delta to the current position instead of rebuilding from the press-time draft |
| group resize | three 30-wide blocks, one edge pulled 60 → all three 90 | `resizeByDelta` + browser test 36 | "the resize amount applies to all" measured, not assumed |
| duplicate offsets | copies land at pointer with the original spacing kept | `duplicatePieces` | offsets are taken around the group's mean anchor, so a row of columns copies as a row |


## M35 — four long-range, multi-storey levels

Stages 07–10 put every target at least 1280 world units from the launcher and use occupied
structures 572–711 units tall. Stone firebreaks between structure groups stop a low through-shot
or ground debris from solving the whole stage at once; they are obstacles, never target roofs.
`scratch/warmup-report.ts` reports zero damaged or moving bodies after load, and
`scratch/shield-probe.ts` reports no exposed birds, prop overlap, or interpenetration on all ten
stages.

| stage | bodies (incl. ground) | birds / ammo | nearest target gap | tallest structure | greedy clear |
| --- | --- | --- | --- | --- | --- |
| stage-07 | 37 | 7 / 5 | 1330 | 686 | 2 pigs: 75@-40, 90@-20 |
| stage-08 | 51 | 8 / 5 | 1300 | 696 | 2 pigs: 90@-35, 90@-20 |
| stage-09 | 30 | 6 / 5 | 1280 | 572 | 2 pigs: 90@-5, 75@-30 |
| stage-10 | 38 | 9 / 6 | 1280 | 711 | 2 pigs: 90@-35, 90@-20 |

Single-shot sweeps (`scratch/sweep-probe.ts`, 495 combinations per stage, pull 20…90 and angle
−40°…40°) show that the long-range collapses are precise rather than automatic. Stages 08–10 have
no one-pig clear; stage 07 has exactly one. `scratch/greedy-probe.ts` finds the two-pig plans above,
and `tests/levels.test.ts` replays them within the authored ammo.

| stage | one-pig clears | birds killed | max blocks gone | no block destroyed | partially damaged | settle timeouts |
| --- | --- | --- | --- | --- | --- | --- |
| stage-07 | 1 | 817/3465 | 22 | 291 | 250 | 64 |
| stage-08 | 0 | 390/3960 | 14 | 290 | 251 | 62 |
| stage-09 | 0 | 105/2970 | 7 | 450 | 242 | 22 |
| stage-10 | 0 | 259/4455 | 16 | 402 | 282 | 88 |

The initial drafts had one-pig clears on stages 07 and 09. `scratch/m35-replay.ts` attributed those
to through-shots and cross-structure debris; the firebreaks reduced stage 07 to 1/495 one-pig clears
and stage 09 to 0/495 without changing any physics constant. After merging D54, all plans and
sweeps were re-measured: stages 07 and 10 needed a new second arc (90@-20), stages 08 and 09 kept
their plans, and the stage-08 sweep changed to the row above. Every stage still clears in two pigs.

Each new stage has a separate recipe and section graph in `src/audio/tronStages.ts`: `Distant
Thunder` (D mixolydian, 106 bpm), `Glass Meridian` (G dorian, 132), `Broken Causeway` (E phrygian,
114), and `Crown of Static` (F# aeolian, 140, with a perfect-fourth final-drive lift). Browser
playback through normal stage progression produced music-bus peaks 0.00516 / 0.00166 / 0.00499 /
0.00269 respectively, with no page errors; automated coverage also asserts each stage selects the
right named recipe and makes signal.

## M33 — editor lifecycle and gameplay aim-or-pan (docs/adr.md D53)

| measurement | value | source | purpose |
| --- | --- | --- | --- |
| launcher aim hit radius | 90 CSS px | `AIM_HIT_RADIUS_PX` | presses near the queued pig aim; presses elsewhere pan |
| editor exit paths | 3 | HUD toggle, `E`, panel `×` | every exit plays the current draft |
| renderer scale | actual backing width / CSS width | `createRenderer.draw` | eliminates x-proportional crosshair drift from rounded device pixels |
| adopted editor stage | currently loaded `game.level.def` | `openEditor` | Resume → Edit and Stage 1 → Edit show the same pieces |

## M32 — editor pointer alignment and saved-draft preview (docs/adr.md D52)

| measurement | value | source | purpose |
| --- | --- | --- | --- |
| hover coordinate clamp | none | `pointerHover` in `src/ui/editor.ts` | the crosshair stays on the mouse at every canvas x, including outside the stage rectangle |
| browser alignment samples | 450, 520, 760, 1040, 1240 px | browser test | verifies the drawn crosshair is within 1 px of the cursor across the canvas |
| saved-draft preview delay | 0 frames | **Load saved** action | the live stage changes in the same action as the piece list |

## M31 — editable stage dimensions (docs/adr.md D51)

| measurement | value | source | purpose |
| --- | --- | --- | --- |
| minimum editor stage | 2200 × 900 | `STAGE_BOUNDS_MIN` | preserves the normal shipped frame and its composition |
| maximum editor stage | 12000 × 3000 | `WORLD_MAX` | greatly expanded length and height limits |
| button step | width 400 / height 300 | editor Draft section | reliable, repeatable dimension changes |
| stage handles | right / bottom / corner | `stageBoundsHandles()` | direct bounds resizing with the resize tool |
| height resize movement | all content and launcher move by the same delta | `resizeDraftBounds()` | preserves relative composition while adding vertical space above the fixed (0, 0) top-left corner |

## M30 — editor stage foundations and expanded authoring limits (docs/adr.md D50)

| measurement | value | source | purpose |
| --- | --- | --- | --- |
| normal camera frame | 2200 x 900 | `WORLD` | shipped-stage framing remains unchanged |
| maximum editor stage | **12000 x 3000** | `WORLD_MAX` | greatly expanded length and height limits |
| ground shelf width | **36000** units | `GROUND_WIDTH` | more than 16 normal stage widths; its ends are far outside the camera and bodies keep meeting the floor |
| block / structure width | **6000** | `PIECE_FIELDS` | a large beam or wall can be authored in one piece |
| block / scenery height | **3000** | `PIECE_FIELDS` | tall structures can be authored in a larger declared stage |
| ball / bird radius | **1000** | `PIECE_FIELDS` | large targets and rolling balls |
| bridge / platform span | **36000** | `PIECE_FIELDS` | a full-width deck or beam |

The gameplay world and shipped stages remain 2200 x 900, so existing aiming, camera framing, and
clearability sweeps are unchanged. The loader now widens every ground static to 36000 units, and
editor stages may declare up to 12000 x 3000; body-centre validation still applies to each declared
stage. Gate results: 231 headless tests, 40 browser tests, and 144 determinism combinations with 0
mismatches.

## M29 — size caps, and what the stage itself bounds (docs/adr.md D49)

M29 raised the authoring caps again and then measured where a body can actually live. The stage is
2200 x 900 (`WORLD`), the ground surface sits at `GROUND_TOP = 840`, and `loadLevel()` rejects a body
whose centre is outside the bounds, so a height cap above the frame is not usable.

| constant | value | where | reason / measurement |
| --- | --- | --- | --- |
| block width | 4 … **1200** (was 600) | `PIECE_FIELDS.block.w` | wide enough to be a wall in one piece; a 1200-wide metal slab dropped from y 300 settles at y 374 (scratch/big-size-probe.ts) |
| block height | 4 … **900** (`STAGE_HEIGHT`, was 1200) | `PIECE_FIELDS.block.h` | a 1200-tall block cannot fit the frame at all; the 900 slab settles at y 374, resting on the ground |
| structure widths | 20 … **1200** (`STRUCTURE_MAX`) | hut/tower `width` | horizontal parts keep the 1200 cap |
| leg, pier, screen heights | 20 … **780** (`VERTICAL_MAX = GROUND_TOP - 60`, was 1200) | `PIECE_FIELDS.*.height`, `legHeight`, `screenHeight` | a floor-standing structure at 840 tall put its roof beam at y −10 after settling (off-frame); with 60 units of headroom the same beam settles at y 50 |
| beam / deck span | 20 … **2200** (`SPAN_MAX = WORLD.width`) | platform/bridge `span` | a deck as wide as the stage settles at y 825 and the pig under it survives |
| scenery width | 10 … **2200** (`ART_MAX`) | `PIECE_FIELDS.prop.w` | backdrop art can fill the frame horizontally |
| scenery height | 10 … **900** (`STAGE_HEIGHT`, was 2200) | `PIECE_FIELDS.prop.h` | scenery above the frame is invisible; art is not exempt from the bounds |
| ball / bird radius | 3 … 300 / 4 … 160 | `PIECE_FIELDS.ball.r` / `.bird.r` | diameter stays inside the frame |
| shared material measurement | three pieces selected, one `stone` press → every material field reads `stone` | `sharedMaterialRow` in `src/ui/editor.ts` | asserted headless and in browser test 39 on an adopted shipped stage |

The probe cases are `block 1200x900 dropped`, `beam 1200x20 on 40x780 columns`, and
`beam 2200x30 in the air`: all bodies finite, all pigs standing, nothing tunnelled through the floor.
