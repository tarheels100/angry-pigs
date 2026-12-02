# Design decision log

Decisions are only changed by adding a superseding entry, never by editing history.

## D1 — Physics engine: Matter.js behind a `PhysicsAdapter`
**Decision.** Use matter-js 0.20 as the rigid-body engine; all access goes through
the `PhysicsAdapter` interface in `src/physics/adapter.ts`.
**Why.** Rigid bodies, friction/restitution, sleeping and collision events cover the
physics requirements without hand-writing a solver. The adapter keeps Rapier or a
custom engine swappable and keeps core/game testable in Node.
**Rejected.** Writing our own solver (months of work, easy to get wrong); Rapier
(wasm payload complicates the single-file artifact); cannon-es (heavier API than needed).
**Status.** Validated by the M3 spike — see docs/physics.md for measured behaviour.

## D2 — Language and build: TypeScript + esbuild + zero-dep dev server
**Decision.** TypeScript sources bundled by esbuild. Dev = `node server.js`
(zero-dependency `node:http` static server) plus `npm run watch`. Release =
`npm run build`, which inlines the bundle into a single self-contained
`dist/index.html`.
**Why.** esbuild rebuilds in ~8ms, and the same tool covers dev watch and release
minification. A hand-written static server keeps the toolchain tiny. HMR adds little
for a canvas game that repaints the whole scene every frame.
**Rejected.** Vite (dev server + bundler we don't need, extra config and dependency
tree); plain JS with JSDoc (weakens the compile-checked layer contracts).
**Deviation from README.** `typescript` and `@types/node` are dev dependencies for
`npm run typecheck` (esbuild strips types without checking them). README D2/M1
correspondingly list esbuild + typescript + @types/node.

## D3 — Entities: registry + behaviour modules, not a full ECS
**Decision.** Small entity registry keyed by id, with behaviour as plain modules.
**Why.** Dozens of bodies per level; an ECS adds indirection with no benefit.
**Rejected.** ECS frameworks (eventea, bitECS) — premature for this object count.

## D4 — Rendering: Canvas 2D, single canvas + DOM HUD
**Decision.** Canvas 2D for the stage; DOM overlay for HUD text.
**Why.** Glow/bloom compositing is achievable with 2D composite operations; DOM is
cheaper than canvas-drawn UI for HUD.
**Rejected.** WebGL (deferred as an optimisation), a UI framework, rendering HUD in canvas.

## D5 — Themes are data + draw recipes
**Decision.** A theme supplies a palette, per-entity-type draw recipes, and an
optional asset set. Entities expose semantic state only.
**Why.** Swapping visual style becomes swapping a manifest, satisfying the
modularity requirement. Validated in M12 by shipping a second theme.
**Rejected.** Style constants scattered in renderer code; theme-specific fields on
entity state.

## D6 — Levels are data, compiled into the bundle
**Decision.** JSON level files in `src/levels/`, imported and bundled at build time.
**Why.** Levels are content, enabling a later level editor. No runtime fetch means
GitHub Pages and offline-from-disk behave identically.
**Rejected.** Runtime `fetch()` of level JSON (breaks offline), levels as code
(levels would need recompiles per tweak).

## D7 — Assets: procedural first
**Decision.** Geometry drawn procedurally; audio synthesized with WebAudio. No
binary assets until the Tron theme needs them.
**Why.** Tron style is geometric, and an asset-free repo keeps the single-file
artifact and offline path trivial.
**Rejected.** Pre-baked sprite sheets and audio files (adds fetches and asset tooling).

## D8 — Testing: `node --test`, no test framework
**Decision.** Node's built-in test runner on TS sources via native type stripping;
headless replay harness for physics scenarios.
**Why.** Node 22 runs `.ts` directly, so tests need no build step; deterministic
fixed-timestep simulation lets us assert outcomes without a browser.
**Rejected.** Vitest (extra dependency and config for no gain here).

## D9 — Import specifiers carry `.ts` extensions
**Decision.** `import { x } from './types.ts'`.
**Why.** Node's ESM loader requires extensions for direct TS execution; esbuild
resolves them when bundling. tsconfig sets `allowImportingTsExtensions` with `noEmit`.
**Rejected.** Extensionless specifiers (break `node --test`).

## D10 — Damage model: HP-based, any collision above a threshold
**Decision.** Objects and birds carry health from their material; every collision
whose impact energy exceeds the material's `damageThreshold` removes health, and an
entity at 0 health is destroyed. Objects are not one-shot.
**Why.** Supports knockable towers (a glass block survives a glancing hit and shatters
on a solid one) and makes structure collapse a legitimate way to kill birds.
**Rejected.** One-hit destruction (no tower feel, no material differentiation on
impact); HP tied to entity type instead of material (materials would stop mattering).

## D11 — Birds die from falls and collapse, not only direct hits
**Decision.** A bird takes damage from any collision above its threshold, including
landing after a fall or being crushed by a collapsing tower.
**Why.** Consequence of D10; the damage rule is energy-threshold, not "who hit me".
**Rejected.** Direct-hit-only death — it makes tall towers pointless and reads as
arbitrary to the player.

## D12 — Aim constraint: free drag, capped pull, no downward plunge
**Decision.** Pointer drag sets a pull vector from the cannon origin, clamped to
`maxPull`. Launch velocity = `-pull * powerScale` (slingshot direction). The launch
angle is clamped to ±75° from horizontal so a pig cannot be fired into the ground.
**Why.** Free drag is the familiar Angry Birds interaction; the pull cap bounds
power and the angle clamp removes the degenerate "shoot at the floor" case.
**Rejected.** Fixed angle range (too rigid for aiming), unconstrained angle
(wasted ammo on self-inflicted ground hits).

## D13 — Fixed world units, letterboxed canvas
**Decision.** World is 1600x900 units; the canvas is CSS-sized to the window and the
camera fits `bounds`, preserving aspect. Pointer coordinates are mapped back through
the camera so touch and mouse aim identically at any window size.
**Why.** Levels and tuning constants stay readable in world units, independent of
viewport size.
**Rejected.** World sized to the window (levels would change with browser size).

## D14 — First release scope: 8–12 stages
**Decision.** Ship 8–12 levels, increasing complexity.
**Why.** Enough variety to prove the level system and material model without making
level authoring the bulk of the work.
**Rejected.** One level (can't evaluate tuning), 20+ levels (content outruns tuning).

## D15 — Pig consumption rules (from M3 spike)
**Decision.** A pig is removed when any of these is true: it leaves the level bounds,
its speed stays below 1.2 for 45 consecutive steps, or the settle timeout expires.
Removed pigs stop colliding and stop counting toward the settle check.
**Why.** Matter models no rolling resistance, so a pig that lands on flat ground rolls
forever and never sleeps. Without an explicit consumption rule the world would never
settle and the phase machine (M8) would hang. Pigs flying past the stage edge also need
removing, or they fall forever.
**Rejected.** Raising pig friction (stops pigs ~400 units, too short for a 1600-unit
stage); relying on sleeping alone (never happens on flat ground).

## D16 — Settle timeout freezes the world
**Decision.** When a round's settle window expires instead of bodies sleeping, the game
calls `adapter.freezeAll()` (zero velocity + sleeping) before deciding win/lose.
**Why.** Measurements showed ~10 of 51 Stage 01 combinations ending at the 240-step cap
with pigs still visibly moving. Scoring on a state the player can see is not moving is
a lie; "settled" must mean at rest.
**Rejected.** Scoring on the timeout as-is (ghost motion at the win banner); removing
the cap (a stuck world would hang the phase machine).

## D17 — Destroyed bodies leave the snapshot; flashes are display extras
**Decision.** A destroyed body is removed from the physics world and from
`snapshot()`. The game keeps its last state as a short-lived display extra
(`FLASH_STEPS = 10`) carrying `fade`, so themes can flash it and then it disappears.
**Why.** Corpses in the snapshot produced permanent white silhouettes wherever things
died, because the placeholder theme paints `destroyed` in the flash colour. Rendering
must be driven by a lifetime, not by stale state (docs/checklist.md).
**Rejected.** Keeping corpses in the snapshot (permanent artifacts); deleting them
instantly (no visible feedback for a kill).

## D18 — Playwright as a dev dependency for browser tests
**Decision.** `playwright` is a dev-only dependency; `npm run test:browser` runs
real-browser tests separately from the dependency-free `npm test`.
**Why.** Pointer capture, DPR mapping, resize during a drag, `file://` loading and
theme pixels cannot be proven by a fake canvas. Headless Chromium gives assertions
instead of manual visual checks.
**Rejected.** Hand-written CDP client (zero deps, ~150 lines of plumbing to maintain);
staying manual (every input claim stays unverified across machines). This deviates from
D2's "esbuild is the only dev tool": build tooling stays single, test tooling is added.

## D19 — Stars derived from shots used
**Decision.** `starsFor(launches, targetsTotal)`: 3 stars if `launches <= max(1,
ceil(targetsTotal/2))`, 2 if `launches <= targetsTotal`, else 1. `stars` is part of the
rules snapshot, meaningful only when phase is `won`.
**Why.** From the Stage 01 sweep, clearing both targets in one shot happened in 4 of 51
pull combinations after retuning — one-shot clears are rare, so they should be worth
the top tier. The rule scales with target count instead of hardcoding Stage 01.
**Rejected.** Score-based stars (score is a constant per target today, so it encodes
nothing about skill); hand-picked thresholds.

## D21 — Presentation effects subscribe to events
**Decision.** Particles, camera shake, and sound live in the presentation layer
(`src/fx/`, `src/audio/`, camera) and are driven only by `GameEvents`. The game and
physics layers emit events and know nothing about effects.
**Why.** M11 must not leak into simulation: a theme or an effect change has to stay a
presentation-only diff, and headless tests must keep asserting physics without a canvas
or an audio context. Events already carry what effects need (position, energy, cause).
**Rejected.** A "effects" object inside `GameRules` (coupling, and rules would need
canvas/audio types); deriving effects by polling entity state (misses one-shot events
like `destroyed`).
**Notes.** Audio is procedural WebAudio oscillators — no asset files, so the artifact
stays a single HTML file. The `AudioContext` is created on the first pointer press
because browsers reject audio before a gesture, and `M` mutes without unsubscribing.

## D22 — Browser tests run against the built artifact
**Decision.** `npm run test:browser` builds `dist/` and drives `dist/index.html` in
headless Chromium over both `file://` and `http://`. The dev server listens on port 0
(an OS-assigned ephemeral port) and is closed in an `after()` hook. CI runs it as a
separate job, and `deploy` waits for both `build` and `browser`.
**Why.** What ships is the artifact, not `src/`. Offline `file://` loading, request
counts, DPR backing-store size, pointer capture across a resize, and painted pixels can
only be observed in a real browser, and asserting them against the source bundle would
prove the wrong thing.
**Rejected.** Fixed test ports (collide with a leftover listener and tempt process
killing); running browser tests inside `npm run check` (adds Chromium startup to every
local iteration).

## D23 — Unused pigs pay a bonus on a clear
**Decision.** On a win, `score += ammoLeft * 500` (`src/game/rules.ts`). Stars stay
derived from shots used (D19); the bonus only affects score.
**Why.** Without a bonus, a one-shot clear and a three-shot clear score identically, so
the HUD number encodes nothing about efficiency. The bonus is a game-layer rule, so it
cannot leak into physics or presentation.
**Rejected.** Baking the bonus into stars (stars already encode efficiency, and two
mechanisms would fight); multiplying target score by a per-level constant (unexplained
per stage).

## D24 — Best results persist in localStorage
**Decision.** `src/game/save.ts` keeps the best `score`/`stars`/`launches` per stage in
`localStorage` behind a `KeyValueStore` interface; `src/main.ts` supplies a
`localStorage` adapter when one exists and probes a write first, otherwise an in-memory
store. Corrupt or blocked storage is treated as "no record".
**Why.** Pages has no server (docs/deployment.md), and the deployment constraint says
persistence is `localStorage`. Injecting the store keeps headless tests deterministic and
keeps the artifact fetch-free. A record is kept only when it is strictly better: higher
score, then more stars, then fewer shots.
**Rejected.** Saving every attempt (unbounded growth for no benefit); a JSON file or
IndexedDB (needs a build step or async plumbing for one number per stage); persisting in
the rules object (rules are rebuilt on restart and must not read browser state).

## D25 — Rolling resistance covers birds as well as pigs
**Decision.** `src/physics/matterAdapter.ts` applies `ROLLING_DAMPING` (×0.98 per step)
to any body of kind `pig` or `bird` that is in ground contact, tracked by
`collisionActive`/`collisionEnd`.
**Why.** D15 fixed the pig case, but the same defect existed for birds: a bird knocked
onto the ground rolled for 240 steps (327 units) without ever sleeping, so those rounds
ended only at the settle timeout (D16) rather than at rest. Measured after the change:
sleeps at step 134 after 109 units (`scratch/bird-roll-probe.ts`). Targets must not be
consumed the way pigs are, so damping is the fix, not a rest rule.
**Rejected.** Applying damping to blocks (a toppled beam should slide as debris);
raising bird friction (Matter takes `max(frictionA, frictionB)`, so it would change how
birds rest on beams, not just how they roll); consuming settled birds like pigs (a bird
is a target, not ammo).

## D26 — A shot is legal while debris is settling
**Decision.** `rules.launch()` accepts `aiming` and `settling`; `game.releaseAim()` refuses
`in_flight`, `won`, `lost`, and `ready`, and refuses when ammo is spent.
**Why.** Launch was accepted only from `aiming`, so a player (or the aiming bot) who fired
again while debris was still coming to rest had the gesture accepted by the cannon and the
shot silently swallowed until the 240-step settle timeout expired. Playtests read that as
"the cannon stopped responding". Firing into a settling pile is the intended Angry Birds
rhythm.
**Rejected.** Auto-waiting for the settle timeout before accepting a shot (a dead interface
either way); letting a shot fire during flight (two pigs at once makes attribution and
camera follow ambiguous); making `launch()` return a boolean (rules already expose phase).

## D27 — A level settles before the player gets control
**Decision.** `game.settleWarmup()` steps the world `SETTLE_WARMUP_STEPS` (90) times with
damage suppressed, before `levelLoaded` and after `restart()`. Suppression is a flag in the
game layer, not a physics-engine option.
**Why.** Bodies authored a pixel apart collide in the first steps; that settling spent
health and moved stacks, so a level appeared to "fall slightly on first draw" and started
partly damaged, which muddied the baseline for every shot. 90 steps is enough for Matter's
60-step sleep threshold to bring authored stacks to rest (docs/physics.md gotcha 14).
**Rejected.** Placing bodies with exact contact (Matter still nudges them); disabling sleep
during load (more movement, not less); suppressing damage inside the adapter (damage maths
belongs to the game layer); freezing bodies at load (a frozen world reads as settled and
stops collapse when the first pig lands).

## D28 — The launcher is drawn from aim state on a display extra
**Decision.** The cannon stays a display-only entity (D12). The game writes `pull`,
`aimAngle`, and `recoil` onto its `EntityState`; themes turn those into a tilting barrel,
a compressing spring, and a muzzle flash that decays `RECOIL_DECAY` per step. The waiting
pig is drawn part-way down the barrel, `LOAD_DEPTH` of the pull back along the launch
direction.
**Why.** "Cannon tilts, spring compresses" is a look, and the only honest source for it is
the aim state the game already computes. Passing it as state keeps the theme a data-driven
recipe (docs/theme-contract.md) instead of a theme that reaches into `Cannon`.
**Rejected.** Drawing the cannon from the pointer position (a press without a drag would
tilt the barrel); making the cannon a physics body (it would collide with the pig it just
launched); storing a barrel angle in the game layer (the aim already carries the direction).

## D29 — Scenery is art, never a body
**Decision.** `LevelDef.scenery` holds props (`tree`, `ridge`) validated by the loader and
added as display extras. They are painted in the `behind` layer and collide with nothing.
**Why.** Background props should not change outcomes. A prop that is a body would alter
collisions, sleep behaviour, and sweeps, and the determinism gate would drift with art work.
**Rejected.** Static bodies marked non-colliding via collision filters (still participate in
sleep/wake bookkeeping); drawing props inside `paintBackground` (the background is screen
space, so props would not scale or pan with the camera).

## D30 — Presentation layers name their depth
**Decision.** `Renderer.draw(frame, entities, { behind, front })`. Trail and debris paint in
`behind`; particles and flashes in `front`. Draw order is background → behind → entities →
overlay → front, and it belongs to the renderer, not the theme.
**Why.** A trail or a debris heap must sit under the game objects, and a theme must not be
able to reorder it: layering is pipeline behaviour, appearance stays in the theme.
**Rejected.** An unsorted `fx` array (order became an accident of wiring); painting debris in
`paintEntity` (entities are drawn per body, and debris is not a body).


## D31 — Debris is a presentation heap, not a physics pile
**Decision.** A destroyed block spawns fragments in `src/fx/debris.ts`: they fall under a
local gravity constant, land on the level's `groundTop`, pile upward per ground bucket,
and fade after `fadeSteps` at rest. They paint in the `behind` layer using material
colours and never collide with anything.
**Why.** "Fragments pile into heaps" is a look. Real bodies would need a second body set,
would push live blocks around, and would make every sweep outcome depend on how many
fragments a theme wants. Keeping them presentation-side keeps the determinism gate about
the simulation (docs/checklist.md §2).
**Rejected.** Static bodies added per fragment (pollutes the snapshot and win/lose entity
counts); Matter debris with collision filters (still consumes solver time and can wake
live bodies via `wakeNear`); fading fragments instantly (no heap, which is the point of M16).


## D32 — The soundtrack is generated, and shares one audio context
**Decision.** `src/audio/music.ts` derives a track from the level id: a stable hash picks
tempo (92–125 bpm), waveform, scale, and root, and a seeded PRNG writes the note sequence.
Notes are scheduled on **simulated** time (`loop.stepsTaken()`) in the same context the
impact sounds use.
**Why.** Shipping audio would break D6 (one self-contained file, offline). Generating it
means every stage gets its own flavour for free as content grows, and the same seed replays
the same track. Simulated time keeps the music aligned with the game and lets headless tests
assert the sequence without an AudioContext.
**Rejected.** Bundling audio files (artifact size, and a new asset pipeline); scheduling on
wall-clock time (a backgrounded tab drifts the track out of sync with the simulation); a
second AudioContext (browsers cap contexts, and sfx already owns one unlocked by the first
gesture).
**Consequence.** The WebAudio surface in `src/audio/sfx.ts` became the shared contract
(`ParamLike`, `GainNodeLike`, `OscillatorNodeLike`) with ramp methods optional, so a test
fake can implement less than the browser does. `unlock()` returns the context so the
soundtrack can reuse it.

## D33 — Pig types are data in the game layer, not physics concepts
**Decision.** `src/game/pigs.ts` is a registry of pig types (`basic`, `heavy`, `bomb`,
`cluster`). A level's ammo list is a list of these ids, validated at load. The spec's
*physical* fields (`radius`, `massScale`) go into `BodyInit`, so the adapter keeps only
the generic body contract; its *gameplay* fields (`damageMultiplier`, `count`/`spread`,
`explosion`) are read by the game layer, which calls `adapter.explode()`.
**Why.** M18 asks for pigs that behave differently. Expressing that as data keeps the
physics adapter engine-neutral (D1, D10): Matter never learns what a bomb is, and a future
engine swap does not need to. Levels stay declarative, and themes already style pigs from
the `variant` hint the registry stamps (docs/theme-contract.md).
**Rejected.** Giving each pig type its own body type or material (materials describe what
a thing is made of, not what it does — `docs/physics.md`); implementing blast damage inside
the Matter adapter (it would be an engine-specific behaviour and would bypass the damage
conversion the game layer owns).

## D34 — A bomb detonates against structure, and the blast uses the impact conversion
**Decision.** A bomb pig detonates only when it hits a block or a bird with impact energy
above `explosion.threshold`. Landing on ground or a wall is not a detonation. The blast is
issued through `adapter.explode()` with `damage * DAMAGE_SCALE` and `impulse * IMPULSE_SCALE`,
so the authored recipe is a roughness number like an impact, not literal health.
**Why.** "Solid hit" must mean *something breakable*, otherwise a bomb that lands softly on
the floor erases the stage, and a stage becomes a coin flip about where the pig settles.
Scaling by the same constants as impact damage (D15, tuning) keeps one conversion surface:
`bomb.damage 14` becomes 4.2 health at the centre, which clears glass (0.5–2.4 hp) and chips
wood (6 hp) without deleting a wood column outright.
**Rejected.** Detonating on any collision (including ground: it made soft landings a win);
detonating on a timer or on the first contact after launch (a timer makes the shot's outcome
independent of where it lands, which is the whole point of aiming); applying blast damage in
normalized `energy/threshold` units (there is no impact energy at a blast — the centre is a
chosen point, not a collision).

## D35 — Menus are DOM chrome, and an open menu pauses the loop
**Decision.** The title screen and options screen are DOM overlays (`src/ui/screens.ts`)
inside `#app`, not canvas art, and options are persisted through the same `KeyValueStore`
the best results use (D24). While an overlay is open `src/main.ts` stops the loop
(`loop.stop()`), and closing it restarts the loop.
**Why.** The theme contract (docs/theme-contract.md) is about *entity and background art*;
a menu is a list of buttons with text, which no theme should have to draw, and a theme swap
must not change what a menu looks like. Pausing is the honest way to keep a menu from being
a gameplay surface: the overlay covers the canvas so pointer input cannot aim, but stopping
the loop also means steps, the soundtrack scheduler, and score cannot advance behind a menu
that looks like it did.
**Rejected:** drawing the menu through the theme pipeline (it would push UI state into the
contract and make every theme implement a menu); leaving the loop running while a menu is
open (steps and music would advance during a pause, which is exactly the bug D32 avoided by
scheduling on simulated time); a separate settings module with its own storage (two storage
surfaces would drift).

## D35 (extension) — the title screen is what you land on

Playtest item 1: "opening the game always takes you into the menu but unpaused". Two fixes
in `src/main.ts`:

- The title overlay is opened **after** `loop.start()`, via a `openOverlay()` helper that
  stops the loop. Opening it before the loop existed made the pause a no-op, and the panel
  then looked like a menu that did not pause anything.
- `screens.onClose` and `closeOverlay()` both call `loop.start()`. Resuming from the panel's
  own resume button previously did nothing, so the round stayed frozen until a reload.

The product decision: the game opens on the stage list, not straight into stage 01. That is
what makes best scores and stage picking visible at once, and it is the moment a player
expects to choose. `window.__steps()` (the `loop.stepsTaken()` seam) is asserted at 0 behind
the panel, so "menu pauses simulation" is a tested claim rather than a hope.

Browser tests that act on a live round dismiss the overlay inside `open()`; the title-screen
tests navigate directly and assert the panel state.

## D32 (extension) — music ships off

Playtest items 1 and 2: the burst at level load and the track itself were both unwanted.
`music` became a persisted option defaulting to **false** (`src/ui/options.ts`), and
`src/main.ts` only ticks the scheduler while it is on. The generated track stays in the
bundle — the module, its tests, and the options row remain, so revisiting the soundtrack is
a toggle rather than a rebuild. Sound effects keep their default of on, because an impact
blip is feedback, not ambience.

## D36 — the canvas box is CSS-owned; the camera owns framing

**Date:** playtest after M20 · **Status:** accepted

`renderer.resize()` sets the backing store only (`canvas.width/height = css * dpr`). It used
to write inline `style.width/height`, which froze the canvas at the size the page loaded with:
resizing or a portrait window left the stage at its original box while the camera reframed,
and the level looked wrong and cropped. CSS now decides the box (`width: 100%`,
`height: calc(100vh - 56px)`); the camera fits `bounds` inside whatever box it gets, so there
is no 16:9 constraint to preserve.

The zoom floor became `min(0.5, fitZoom())`. A hard 0.5 floor exceeded the fit for a narrow
window (fit ~0.25) and pushed the launcher off screen — the "too zoomed in" report. Fitting
the whole level outranks a minimum zoom; manual zoom-out stops at the fit.

`window.__camera` is closures over the live camera plus `window.__viewport()`, because
`refit()` re-creates the camera on resize and the old seam handed out a frozen instance.
Consequences: the DPR browser test asserts the camera invariant (uniform zoom, level fits)
instead of a CSS aspect ratio; and any future layout change is a CSS edit, not a renderer
change.

## D37 — stages scale up through reusable pieces, not hand-placed blocks

**Date:** playtest after M20 · **Status:** accepted

The stages read as too small and hand-authored coordinates had drifted into the structures.
`src/levels/pieces.ts` added builders (`standing`, `stackUp`, `hut`, `platform`, `tower`,
`barrierWall`, `bridge`, `pedestal`) that place everything relative to `GROUND_TOP`, so a
level is written as "a hut here, a tower there" and geometry cannot overlap by accident. The
world widened from 1600 to 2200 units so three zones fit with clear failure modes between
them; `powerScale` went 0.22 → 0.3 to keep the pigs reachable across that distance.

Scenery grew with the world: props are now roughly 5x larger and sit **under and behind** the
playfield, where a projectile cannot pass through them. That is what makes them scenery rather
than obstacles (docs/level-format.md rule 7). A `plinth` prop kind grounds the launcher, which
otherwise read as a floating muzzle.

Consequences: levels are short to write and safe to audit; `barrierWall` no longer staggers
half-blocks, because a cantilevered narrow wall topples during the load warmup and arrives
already damaged — masonry joints are theme art, not physics.

## D38 — level rules are enforced by measurement, not by review

**Date:** playtest after M20 · **Status:** accepted

"Every bird is sheltered", "nothing critical under stone", "props clear of gameplay" and
"no interpenetration" are now checked by `scratch/shield-probe.ts`, which loads every registered
level and fails on any violation. Reachability is measured by `scratch/reachTable.ts`, which
simulates every pull/angle pair and records whether a pig's path **descends** onto a roof, and
`scratch/roof-reach-report.ts` pairs that with each bird's shelter.

The point is a negative result: a shot that flies *over* a roof does not kill the bird under it.
The earlier probes counted those as lethal because they sampled only the endpoint. The greedy
bot now aims at shelter roofs and only fires when the measured path descends onto one, which
makes the bot's plan a real difficulty measurement instead of an optimistic guess.

Consequence: stage difficulty is quoted as "pigs the greedy bot needs" plus "shots that hit the
shelter roof", both reproducible from the repo.

## D39 — a bird names its silhouette; the theme draws it

**Date:** playtest after M20 · **Status:** accepted

Birds were three identical discs with an outline. `LevelObject.variant` (and `BodyInit.variant`)
carry a presentation hint — `runner`, `worker`, `broody` — that the physics adapter rides along
into `EntityState`, and each theme keeps a shape table keyed by it: a runner is long and low
with one comb spike, a broody bird is round and tall with four. Themes fall back to `worker` for
an unknown variant, so adding a bird kind is level data plus one shape entry, never a pipeline
change.

Consequences: the simulation never reads `variant` (it is not in any scoring or collision path),
and the theme contract gains a documented vocabulary (docs/theme-contract.md). Pig art already
used the same mechanism for pig type ids.

## D40 — the soundtrack is composed with Tonal and played by Tone.js

**Date:** M22 · **Status:** accepted, supersedes D32's scheduling

The M17 track was two oscillator blips per eighth note: no harmony, no rhythm, and a note
backlog when enabled mid-round. The soundtrack is now split in two:

- `src/audio/composition.ts` (game layer, pure, no audio): the stage name seeds a tempo, a
  scale, a four-chord progression, and a melody built from the chord tones of each bar. Tonal
  supplies pitch grammar, so notes are real note names in a key rather than random Hz.
- `src/audio/playback.ts` (presentation layer): Tone.js synths on Tone's transport, looping the
  composed bar. Tone owns the clock, which is what kills the backlog — a track starts where the
  transport is, so a paused menu cannot queue elapsed notes.

Music still defaults to off (D32 stands as the shipping decision) and stays silent until the
pointer gesture unlocks audio. The artifact gate no longer forbids the string `fetch(` in the
bundle: Tone ships an unused notation loader, and dead code is not a dependency. The real
guarantee is the browser test that boots the artifact with every network request aborted
(`tests/browser/game.browser.mjs`), which is what D6 actually promises.

Consequence: the bundle grew to ~450 KB minified, still one file, and headless tests cover the
composition while the browser covers playback.

## D41 — a blast shoves bodies by mass, and the shove is capped for determinism

**Date:** M23 · **Status:** accepted

The bomb "chipped health and left the heap standing where it was": `explode` added a fixed
velocity to everything inside the radius, so a stone block and a glass pane moved the same tiny
amount, and the push ran *after* damage, so bodies about to die absorbed it.

`explode` (`src/physics/matterAdapter.ts`) now:

- wakes each body first, then applies the push, then applies damage — a survivor moves;
- scales the push by `REFERENCE_SHOVE_MASS / body.mass`, clamped to 0.35..1.2, so light bodies
  fly and heavy ones still move instead of ignoring the blast;
- tilts the push upward (`LIFT`) and adds angular velocity proportional to the outward direction
  (`SPIN`), so a heap pops and tumbles rather than sliding as one neat line. No RNG.

`IMPULSE_SCALE` in `src/game/game.ts` was **2**, not higher (superseded by D54: with the radius
measured to the nearest body surface, 2 breaks determinism, so it is 1.5). At 2.5 and 3 the heap is chaotic
enough that last-ulp float differences between the node and chromium V8 builds flip sleep and
settle transitions, and `check:determinism` reports mismatches. The measurement is in
docs/tuning.md: scale 2 moves survivors up to 141 units (mean 53, peak 5.5 units/step against a
full-pull pig at ~27) and keeps node and chromium identical.

Consequence: rounds that take a blast settle slower (the sweep's settle timeouts go 8/144 →
14/144), and every recorded winning plan was re-derived against the new physics.

## D42 — authored tracks plug in through a registry, not through playback

**Date:** M23 · **Status:** accepted

D40 made the soundtrack *generated* from the stage name, which is a placeholder sound design. A
real composition has to be writable as data without touching the player, so `src/audio/tracks.ts`
adds one seam: `trackFor(levelId)` returns a registered authored `TrackSpec` or falls back to
`composeTrack(levelId)`.

- Authored tracks live in `src/audio/trackLibrary.ts` as plain data. `installAuthoredTracks()` is
  called once from `src/main.ts`.
- `registerTrack` validates before storing and throws with a field-qualified message, the same
  convention the level loader uses: a track that cannot be played is refused at the seam instead
  of going quiet mid-round.
- Keys are level **names**, because that is what `music.start()` receives and what the generator
  hashes.
- `TrackSpec` gained optional voice parameters (`leadGain`, `bassGain`, `leadNote`, `bassNote`)
  and a rest convention: `melody` is one entry per eighth-note slot, `0` is a rest that keeps its
  slot, so rhythm is authored rather than implied.

D6/D7 stand: no audio assets, one bundled file, one audio context, silent before the gesture,
music off by default. `docs/music-interface.md` is the handoff document for whoever writes tracks.

Consequence: `MusicPlayer.spec()` exposes the scheduled spec (authored or generated) so the HUD
and browser tests can tell which one is playing; `stop()` clears it.

## D43 — the level editor edits pieces, and pieces expand through the builders

**Date:** M23 · **Status:** accepted

A level editor could have been a coordinate grid over `LevelObject`s, which would put hand-placed
blocks back into levels — the thing rule 11 (docs/level-format.md) exists to prevent. Instead the
editor's model is a **draft**: a list of *pieces*, each one a call into `src/levels/pieces.ts`
(`hut`, `tower`, `platform`, `bridge`, `barrierWall`, `stackUp`, `bird`, …).

- `src/levels/draft.ts` is the model, headless and testable: `draftToLevelDef` expands a draft, and
  the existing `validateLevel` / `loadLevel` are the only path to the game, so an edited stage is
  the same kind of data a shipped stage is.
- `src/ui/editor.ts` is DOM chrome with no simulation and no level state; its only route to the
  game is `onPreview(def)` → `game.loadLevel(loadLevel(def))`.
- Importing a shipped stage yields its expanded objects, so re-exporting reproduces the level
  literally rather than recovering the builder call that made it.
- Solvability stays the probes' job (D38): the panel reports legality (loader errors plus
  overlap, scenery-over-playfield, missing ground/plinth warnings), never "this is winnable".

Consequence: the editor is shipped in the artifact, opened with `E` or the HUD button, and drafts
persist to `localStorage`. Editing never enters a recorded run — the simulation does not read the
DOM. `docs/level-editor.md` documents the palette and the export.

## D44 — a piece has an anchor, not a floor

**Date:** M24 · **Status:** accepted

D43 left pieces floor-bound: builders author from `GROUND_TOP`, so the editor could only move a
piece sideways, and stacking was a parameter (`stackUp`) rather than something you could do by
hand. M24 makes a piece's position free by giving every piece in `src/levels/draft.ts` an
**anchor**.

- The anchor is the **centre** for a block, ball, prop, and static slab; the **base line** for a
  structure; the **perch surface** for a bird. That is what a pointer press means: a rectangle
  lands centred under the cursor, a shelter stands on the line under the cursor.
- Expansion lifts a base piece by `anchor.y - GROUND_TOP` and rotates every body it produced about
  the anchor. `src/levels/pieces.ts` stays untouched: the builders still author from the ground and
  the draft is what lifts and turns their output.
- Rotation is degrees written into `LevelObject.angle` (docs/level-format.md), so physics gains no
  new concept. Statics and scenery cannot rotate, because the level format gives them no angle.
- An omitted anchor means the ground, so a draft with no height edits expands exactly as an M23
  draft did and re-exporting a shipped stage still reproduces it.
- Dragging is one gesture, not one edit per pointer move: grabbing pushes a single undo entry,
  moves update the draft without history, the preview reloads on a 60 ms throttle, and release
  settles. Ground and wall statics move from the piece list, never by a canvas press — the ground
  slab spans the stage and would swallow every press.

Consequence: stacking, floating structures, and tilted shelters are editable in the panel
(`docs/level-editor.md`), and the exported JSON is the same contract a shipped level file holds.

## D45 — the soundtrack is a stage recipe performed by an engine

**Date:** M25 · **Status:** accepted (supersedes D40's two-voice player and D42's authored-track registry)

D40/D42 gave a stage a `TrackSpec`: two voices, one fixed four-bar loop, one progression. The
composing agent reported that interface as too restrictive for a track that has to run through a
whole stage — it could not get drums, pads, polyphony, echo, or any arrangement beyond repeating
the same loop. M25 replaces the data shape with a **recipe** and adds an engine that performs it.

- A recipe (`StageDef`, `src/audio/tronStages.ts`) is a key, two chord progressions, a bass-pattern
  and arp-shape pool, and a **graph of sections** with weighted successors. The engine walks the
  graph on Tone's transport with a seeded PRNG (`mulberry32`), so a stage is reproducible bar for
  bar yet never replays one fixed loop. Patterns are 9–16 steps against a 16-step bar, so they
  drift out of phase rather than realigning every bar.
- Authoring stays data. `src/audio/tronStages.ts` is the file a composer writes; `validateStage`
  returns problems by field name and the headless tests run it over every shipped recipe.
  `docs/music-interface.md` is the complete contract.
- **Replace, not extend.** `composition.ts`, `tracks.ts`, `trackLibrary.ts`, and `playback.ts` are
  deleted. Keeping a looping `Part` *and* a section walk would mean two clocks, two mix contracts,
  and two HUD labels for one soundtrack; the authored specs become recipes that perform themselves.
- D40's gesture contract is kept: music is silent until the audio context is running, and the
  engine binds the context the pointer gesture already unlocked (`MusicEngineOptions.getContext`),
  so one gesture covers sound effects and music. It never writes `Tone.getDestination().volume`
  (D32): the engine owns its own output gain, compressor, and limiter, so game blips keep their
  levels.
- Gameplay reaches the engine through the event bus only (D18): `setIntensity` follows
  `phaseChanged`, and `hit()` fires a quantised stinger on `impact` and on an explosion. The
  presentation never reads game state.
- A stage id with no recipe performs `stage-01`'s, so an editor-exported stage still gets music.
- `start()` is async and fire-and-forget from the game; a failure is recorded in `info().error`
  rather than thrown, and a headless run with no audio context is a silent no-op.

Consequence: the HUD line reads `recipe · section`, the browser seam exposes `playing()`, `info()`,
`peak()`, `contextState()`, and `start()`, and browser tests assert *signal* (output peak) and
*movement* (the section walk advancing) instead of a track name. Listening judgement still needs a
human ear (docs/checklist.md §7).

## D46 — editing holds the simulation; settle is an explicit action

**Date:** M26 · **Status:** accepted

M24 made anchors free, but the editor still loaded every preview through the ordinary path, which
runs the settle warmup (`SETTLE_WARMUP_STEPS`, docs/tuning.md). So a piece put in the air fell
before the author saw it, and a pile being built toppled under the pointer. M26 makes editing a
**hold** instead of a live round, and makes gravity an action the author takes:

- **The loop stops while the panel is open**, the same rule menus already follow (D35). No new
  physics concept: nothing steps, so nothing moves. `freezeAll()` was rejected — the adapter wakes
  unsupported bodies, so sleeping is not a hold.
- **A preview loads without the warmup**: `loadLevel(level, { settle: false })` (D46 keeps the
  default `settle: true`, so shipped loads and determinism are unchanged).
- **`game.settle(steps)` runs the same window on demand.** Settle is not a different simulation;
  it is what play does to the arrangement, damage paused as on load.
- **Settle writes the result back into the draft.** Positions come back from the live bodies
  (`EditorDeps.onSettle()` → `entities.all()`), attributed to pieces by `pieceBodyMap`, which
  reproduces the loader's id scheme. A centre piece takes its body's settled centre; a structure or
  bird takes the lowest body's bottom as its base line. Sizes and angles stay authored, and the
  settle is one undo step. Without this, pressing a piece after settling would grab the position you
  typed, not the position you can see.
- **A canvas press is decided by a tool, not by geometry.** `place`, `move`, `resize`, `delete`
  (`q v g x`). The old behaviour — press grabs whatever is under the pointer, otherwise places —
  made a press in a pile ambiguous, and gave no way to resize at all. Resize drags an edge into the
  piece's own size field, clamped to the same limits the steppers use. (Superseded in part by D47:
  the grab is in the piece's own frame, the reach is screen pixels, and a turned piece is resizable.)
- **Closing resumes the loop and settles**, so leaving the editor hands back a playable stage.

Consequence: air placement is real (a floating block stays floating until settle), the editor has
four explicit modes, and `window.__editor` gained `tool()`, `setTool()`, `settle()`, `pointerMove()`,
`pointerUp()`. Browser tests assert the loop does not step while editing, that a piece stays where
it was put, that settle moves it, and that each mode does its own thing (docs/browser-testing.md).

## D47 (M27) — angles are degrees in the level, radians in physics; selection reads the piece, not its box

The editor's rotation felt broken: a piece turned by 15° spun far past that, and settle never laid a
tilted bar flat. The cause was a unit mismatch, not the editor: `LevelObject.angle` is authored in
**degrees** (readable in a level file, and what the panel shows), while `Body.setAngle` takes
**radians**. `objectBody` passed degrees straight through, so a 15° turn reached matter-js as 859°.

- **The loader converts.** `src/levels/index.ts` turns degrees into radians on the way in; the level
  format and the editor stay in degrees. `core/types.ts` and `physics/adapter.ts` now say which unit
  each angle field is in, because the name alone lied.
- **Hit test and resize use the piece's own frame.** `pieceLocalPoint` rotates the pointer into the
  piece, so a press inside a turned bar selects it and a press in the empty corner of its projected
  bounding box does not. `grabEdge` and `resizePiece` work in that frame too, so a turned piece
  resizes along its own axes — the earlier refusal (D46) was only because the maths was axis-aligned.
- **Handle reach is screen pixels.** `HANDLE_PX = 14` and `resizeHandles()` place a square on each
  own edge; the overlay paints them, and the press that grabs is the square you can see. `pieceAt`
  takes a `slack` so screen rounding and the outer half of a painted square still grab.
- **The stage marks the edit.** `src/ui/editorOverlay.ts` draws the selection outline in the tool's
  tint, the handle squares in resize mode, and a pointer dot. The cursor stays a plain arrow: the
  exotic per-tool CSS cursors were hard to see on the dark stage.
- **Conditional buttons sit in their own section**, and the pieces and parameters sections scroll
  inside fixed heights, so selecting something no longer moves the panel around.
- **`Ctrl+Z` is undo**, next to `u`.
- **Editor presses undo the shake offset; camera mapping stays shake-free.** The renderer translates
  the frame by `shakeOffset()`, so a press mapped through plain `screenToWorld` lands up to 9 screen
  pixels off the mark the user aimed at — horizontal edges of a handle went missing while vertical
  ones grabbed (the offset is smaller on y). `editorPoint()` in `src/main.ts` subtracts the offset
  before mapping; aiming keeps the unshifted mapping so a shake cannot bend the aim.

Consequence: turning does what the UI says, settle lays a turned bar flat (measured: a beam authored
at 4° rests at 3.6°), hitboxes match what is drawn, rotated pieces resize, and `window.__editor`
gained `overlay()`. Browser test 35 asserts the outline and handles are actually painted, that a
painted handle is the draggable one, and that `Ctrl+Z` undoes a quarter turn.

## D48 (M28) — selection is a set; its controls float in a popup; `Escape` is a tool key, not a close key

Four asks came in at once: bigger size limits, select/duplicate tools, selection controls that do not
move the panel, and camera control while editing. They share one cause — the editor was built around
*one* selected piece and around the panel being the only UI.

- **Selection is a set.** `selectedIds: string[]` replaces `selectedId`. Shift+press toggles a piece,
  `Ctrl+A` takes the whole draft, a press on empty stage in select mode clears it. Group gestures come
  from the set: `translatePieces` (same offset for all), `resizeByDelta` (the same amount added to each
  piece's own field, measured from the piece you grabbed), `duplicatePieces` (copies at the pointer,
  preserving offsets around the group's mean anchor), and delete removing all of them.
- **A drag is absolute, not incremental.** The gesture records the draft it started from
  (`dragSnapshot`) and each pointer move rebuilds from that snapshot. Before this, every move event
  added its own delta to the current position, so a drag overshot by the sum of the deltas — a piece
  pressed at y=780 and dragged to y=600 ended at y=330. This is also what makes a group drag
  idempotent.
- **`Escape` selects; closing is deliberate.** `Escape` switches to the select tool instead of closing,
  so a key pressed mid-arrangement cannot throw the work away. `Enter` and the **close and play** button
  in the Draft section are the way out. The select tool places nothing: a press on empty stage clears
  the selection rather than dropping a piece there.
- **Selection controls live in a popup, not the panel.** `.editor-selection` is a separate element
  appended next to the panel, absolutely anchored to the top right, auto-height, and never scrolling
  (`max-height: none; overflow: visible`, overriding the base panel). It renders only when the selection
  is non-empty. The main panel's children are fixed, so the launcher, ammo, and report buttons never
  shift when a selection changes — the M27 fix of splitting conditional buttons was not enough, because
  the conditional block still sat inside the scrolling panel.
- **The camera needs its own input path while the loop is stopped.** `PointerSource` now reports the
  button index, and `src/main.ts` routes button 1 (middle) and button 2 (right) to a view pan when the
  editor is open; both suppress the browser's autoscroll and context menu. The wheel zooms and triggers
  an explicit repaint, since nothing else draws a frame while editing. A pan press never edits a piece.
- **Size limits widened.** `SIZE_MIN = 4`; block 600, beam 900, bridge span 2400, wall and scenery 1600,
  platform 2400 (`src/levels/draft.ts`). Fields stay positive, so an expanded body is never degenerate;
  `clampToDraft` keeps the piece inside the stage bounds. The limits are reached by edge dragging as
  well as by the steppers.

Consequence: a stage can be built by dragging a group rather than one piece at a time, a big piece is
reachable, and the panel stops rearranging under the user. Gates: 224 headless tests, 36 browser tests
(new test 36 asserts multi-select, group move/resize, duplicate offsets, popup fit, pan, wheel zoom),
144 determinism combos with 0 mismatches. See `docs/pushes/M28-editor-selection-and-camera.md`.

## D49 (M29) — editing owns the frame: repaint on state change, camera and hold survive menus

Five reports came in at once: a shipped stage looked "everything highlighted" and the highlight did
not follow the selection; the crosshair sat somewhere other than where the pointer was; zooming or
panning and then moving a piece reset the view; opening the menu while editing and pressing Resume
let physics run, so arranged pieces fell and broke; and a selected group had no shared material
control. All five came from the same fact as D46: **while the editor is open nothing runs** — no loop,
no scheduler, no camera update — so every thing the screen shows has to be re-drawn on demand, and
every path that resumes has to know who is in charge.

- **Repaint is the editor's responsibility.** `EditorDeps` gained `onRepaint`, called whenever the
  editor's own state changes (selection, hover, drag preview, undo). The panel updating its DOM is not
  enough: the outline and the pointer dot live on the canvas, and the last repaint's state is exactly
  what stays on screen. Stale outlines were not a rendering bug — they were a missing repaint.
- **Hover is a separate gesture.** `PointerSource.onHover` fires on pointer moves with no button held.
  Aiming still ignores hover (M6: the aim follows the drag, not the mouse), but the editor feeds hover
  into its pointer dot and repaints, so the crosshair is where the cursor is.
- **`levelLoaded` reframes only outside editing.** A preview is an ordinary load, so the camera's
  re-fit ran on every placement and threw the author's zoom away. `src/main.ts` keeps an `editing`
  flag: while it is set the load handler records the bounds but does not touch zoom or position; on
  close the framing is restored once.
- **Resume returns to whoever was interrupted.** `closeOverlay()` starts the loop only when the editor
  is closed; a menu opened over editing is dismissed back into the held stage. Overlay keys take
  precedence over editor keys, so `Escape` closes the menu rather than switching the editor's tool,
  and a digit picks a stage instead of picking a palette piece. Picking a stage from the menu ends
  editing first — that stage settles and plays — and the next `open` adopts it, so the panel never
  describes a stage the canvas no longer holds (`adoptStage`). Restart and next-stage keys close the
  editor before loading, for the same reason.
- **A group gets one material decision.** The popup adds a shared row that sets the material field of
  every selected piece that has one (block/stack/ball material, hut legs/roof/screen, tower roof,
  platform legs/beam, bridge piers/deck). It appears only when at least two pieces are selected, since
  a single piece already has its own field in the popup.
- **Vertical caps stop at the frame.** Widths run to the stage width (2200); a centred piece caps at
  `STAGE_HEIGHT` (900); a piece standing on the floor caps its legs, piers, and screen at
  `VERTICAL_MAX = GROUND_TOP - 60` (780). Measured with `scratch/big-size-probe.ts`: an 840-tall
  column's roof beam settled at y −10, outside the frame, while the 780 cap settles it at y 50. See
  `docs/tuning.md`.

Consequence: the editor is a stopped world with an explicit redraw contract, and the menu and the
editor are two holders of the same pause rather than two things that both start the loop. Gates: 228
headless tests, 39 browser tests (new test 39 asserts outline follows selection, no stale outline,
crosshair follows hover, camera keeps zoom/pan through a move drag, menu → resume leaves the stage
held, and one material press sets the group), 144 determinism combos with 0 mismatches. See
`docs/pushes/M29-editor-highlight-crosshair-camera-and-menu.md`.

## D50 (M30) — the editor clears the world it previews; the stage foundation outlives the pieces

Five reports exposed one incomplete editor contract. Clear changed the piece list but not the
running world; Close and Play settled the old loaded stage instead of the final draft; the ground
ended exactly at the camera frame; authoring dimensions stopped at 2200 x 900; duplicate copied on
press but could not be dragged; and every new bird looked identical.

- **The preview follows the draft, even while incomplete.** `loadLevel` has an explicit
  `allowNoTargets` option for editor previews and Close and Play. Shipped-level validation still
  requires a target. Clear therefore removes the old bodies immediately instead of leaving the
  previous stage visible behind an empty editor.
- **Close and Play loads the final draft.** The editor hands its final `LevelDef` to the close
  callback, and the game loads that exact definition. It no longer settles whichever level happened
  to be loaded before the editor opened.
- **Ground and plinth are foundations.** The draft can be genuinely empty; expansion adds an
  implicit ground shelf and launcher plinth when needed. Ground statics are widened to 36000 units
  by the loader, so a 2200-unit camera frame never reveals an end and a knocked body keeps meeting
  the floor.
- **Authoring is larger than the gameplay frame.** `WORLD_MAX` is 12000 x 3000 while the shipped
  gameplay frame remains 2200 x 900. Width, height, radius, span, and repeated-piece limits expand
  accordingly; the loader remains the final geometry check.
- **Duplicate is one gesture.** Mouse-down creates the copies and starts their drag state; held
  pointer movement translates the group; mouse-up commits it.
- **A new bird is varied.** Editor placement chooses one of `runner`, `worker`, or `broody` and
  either facing direction at random, then freezes that choice in the draft.

Consequence: editor state and the visible/simulated world agree at every point in the workflow,
including incomplete drafts. See `docs/pushes/M30-editor-stage-foundations.md`.

## D51 (M31) — stage bounds are an editable, visible part of the draft

M30 expanded the supported stage dimensions but left `Draft.bounds` without an editor mutation
path. M31 makes the bounds explicit and editable instead of leaving authors to edit exported JSON.

- **The Draft section shows and changes dimensions.** The current size and 12000 × 3000 maximum are
  visible; width and height buttons make 400/300-unit jumps.
- **The canvas shows the stage rectangle.** A dashed bounding box states exactly what the level
  bounds contain. Resize mode adds right, bottom, and bottom-right handles, so bounds are adjusted
  directly on the stage.
- **Resizing preserves the composition.** The rectangle's top-left stays at world (0, 0). Increasing
  height moves the ground, launcher, and every authored piece down by the same amount, keeping the
  floor's bottom margin and every relative position while adding usable space above the layout.
  Increasing width leaves content in place and recentres the ground shelf.
- **Bounds changes reframe explicitly.** Ordinary previews preserve the author's camera framing
  (D49), but a stage-dimension change is an explicit framing operation and updates the editing
  camera to the new rectangle.

Consequence: stage length and height are first-class editor controls, with both precise buttons
and direct manipulation. See `docs/pushes/M31-editor-stage-dimension-controls.md`.

## D52 (M32) — the editor pointer is unclamped and Load saved is a preview load

Two editor inconsistencies shared one rule: the rendered world must describe the draft the user is
editing.

- **The hover pointer is not a draft coordinate.** The crosshair is a cursor annotation, not an
  authorable object. `pointerHover` previously clamped its position to the stage bounds. With a
  panned view, that made the crosshair stick to the stage's left edge; the farther the cursor was
  from that edge, the larger the apparent horizontal offset. Hover now keeps the raw pointer world
  position. Placement, movement, and resize continue to clamp where bounds are semantically relevant.
- **Load saved previews the saved draft.** The action now replaces the draft, clears gesture state,
  previews the resulting `LevelDef` immediately, and reframes when the saved bounds differ. The
  rendered stage and the piece list therefore change together, and the loaded objects are selectable
  without a Close and Play round trip.

Consequence: editor chrome always describes the pointer and stage the user can see and edit. See
`docs/pushes/M32-editor-preview-and-pointer-alignment.md`.

## D53 (M33) — editor entry/exit is a toggle; gameplay drags are aim-or-pan

The remaining editor reports exposed two lifecycle gaps and one input ambiguity.

- **Opening the editor adopts the loaded level.** `openEditor` now takes the level definition held
  by the game, not only a stage selected through the menu. Resume → Edit and Stage 1 → Edit therefore
  produce the same populated piece list.
- **Edit mode has explicit exits.** The HUD edit button toggles, `E` toggles, and the editor panel has
  an `×` button. All exits play the current draft through the same final load path.
- **The renderer uses the true backing/CSS scale.** `window.devicePixelRatio` is not necessarily the
  exact ratio after the canvas backing size is rounded to integer device pixels. Using the nominal DPR
  produced a horizontal scale error proportional to x: the crosshair drifted farther right, and a
  window resize could coincidentally remove it. The renderer now derives scaleX/scaleY from the actual
  backing and CSS dimensions.
- **Gameplay left-drag is aim-or-pan.** A press within 90 CSS pixels of the launcher/pig starts the
  existing aim gesture. A press elsewhere starts camera panning and spends no ammo. Manual panning
  remains the camera focus until a level load or win resets it.

Consequence: editor entry and exit are symmetric, the cursor annotation is pixel-accurate, and
exploring the stage no longer accidentally fires the launcher. See
`docs/pushes/M33-editor-entry-exit-and-game-panning.md`.

## D54 (M34) — the blast radius is measured to the nearest part of a body

**Status:** accepted

Playtest: a bomb on top of a long glass bar broke the bar but left the wooden supports standing.
The blast measured falloff from the blast centre to each body's *centre*, so a tall support's
centre sat outside the 130-unit radius and the body was skipped entirely (`dist > radius`),
while the thin bar's centre was at the blast and took the full damage.

`explode` (`src/physics/matterAdapter.ts`) now measures the radius to the nearest surface of the
body — `circleRadius` for round bodies, the (rotated) bounds box for boxes — and keeps the push
direction centre-to-centre. Falloff is still linear, now from that nearest surface: a body whose
nearest edge is at the radius takes nothing; a blast centre inside a body reads distance 0.

Because the nearest surface is always closer than the centre, the same impulse now shoves more
bodies harder, and at `IMPULSE_SCALE` 2 the wider blast pushed `check:determinism` to 4 mismatches
(settle-step counts flipping between the node and chromium V8 builds, the D41 failure mode).
`IMPULSE_SCALE` is therefore **1.5** (1.6 already mismatches; 1.5 is clean at 0/144). Measured in
docs/tuning.md: `scratch/bomb-top-probe.ts` (glass bar on three wood posts, blast on the bar top)
now damages the centre post 12.4 → 8.9 hp where it previously took nothing, and
`scratch/blast-probe.ts` survivors move up to 204 units (mean 105, peak 6.66 units/step). All six
stages remain clearable; winning plans were re-derived with `scratch/greedy-probe.ts`.
