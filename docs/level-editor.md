# Level editor (M23, reorganized in M24, tool modes and settle in M26)

An in-app editor for building a stage out of the existing blocks. It is not a second level
format: a draft expands through `src/levels/pieces.ts` into a `LevelDef`, which goes through the
same loader, validation, and physics a shipped stage uses (docs/level-format.md).

## Opening it

- Press `E`, or the **edit** button in the HUD.
- `E` or `Escape` again closes it and hands the pointer back to aiming.

While the panel is open the stage is **held**: the game loop is stopped and every preview loads
without the settle warmup (docs/adr.md D46), so nothing falls, topples, or knocks a neighbour over
while you are arranging it. Aiming is suspended; the round is previewed live through
`game.loadLevel()`, so what you see is the arrangement you authored.

A press on the stage does whatever the **active tool** says — place, move, resize, or delete. The
Tool section names the mode and the canvas cursor shows it, so a press is never a guess about what
you meant.

| tool | key | a press on the stage does |
| --- | --- | --- |
| place | `q` | puts the armed piece down at the pressed point (an existing piece is not grabbed) |
| move | `v` | grabs the piece under the pointer; holding and moving drags it, release commits one undo step |
| resize | `g` | a press **on an edge line** of a piece drags that edge; a press in the middle only selects |
| delete | `x` | removes the piece under the pointer |

Picking a piece from the palette arms it **and** switches to place mode. Closing the panel resumes
the loop and runs the settle window, so leaving the editor plays a settled stage.

## Where a piece sits

Every piece has an **anchor**, and the anchor is free — it is wherever you pressed, not the floor.
That is what makes stacking possible (M24).

| kind | the anchor is | dragging does |
| --- | --- | --- |
| block, ball | the shape's **centre** | the rectangle or circle follows the pointer |
| stack, shelter, tower, beam, bridge, wall | the **base line** it stands on | the whole structure travels with it |
| bird | the **surface it perches on** | the bird moves to that surface |
| scenery | the art's centre | the art moves |
| platform (static) | the slab's centre | select it from the piece list; a press on the slab places instead of grabs |

An omitted anchor means the ground, which is why a draft built without any height edits reproduces
the shipped layout. A piece can also be **turned**: structures, blocks and walls carry an angle in
degrees, applied about the anchor to every body they produce, so a shelter tilts as one piece.
Statics and scenery cannot turn — `LevelStatic` and `SceneryItem` have no angle in the level
format.

## Letting gravity run: settle

Gravity does not run while the panel is open, so a piece you put in the air stays in the air. The
**settle** button (key `s`) runs the same warmup window a shipped stage runs on load
(`SETTLE_WARMUP_STEPS`, damage paused — docs/tuning.md), which is exactly what play will do to the
arrangement:

- floating pieces fall,
- piles compress under their own weight,
- a structure that cannot stand topples.

After it, each piece is moved to where gravity left it, so the next press grabs what the canvas is
showing rather than the position you typed. The settle is one undo step (`u` puts the authored
positions back). Sizes and angles are untouched — gravity changes where a piece sits, not what it is.

## Resizing by dragging an edge

In resize mode a press within 18 units of an edge of a piece's footprint grabs that edge, and
dragging it changes the piece's own size field, clamped to the same min/max the steppers use:

| piece | dragging an edge changes |
| --- | --- |
| block, wall slab, platform, scenery | width (left/right) or height (top/bottom); the **opposite edge stays put**, so the centre slides |
| ball, bird | radius — the drag distance from the anchor |
| stack, shelter, tower, beam, bridge, barrier wall | the shape grows by **how far the edge moved**, about its centre; the base line does not move |

A turned piece refuses a resize: its footprint is a projection of a tilted shape, so an edge drag
would not mean what it looks like. Press `,` or `.` to bring the angle back to 0° first.

## What the stage shows about the edit

The panel cannot mark anything on the stage, so M27 adds a thin overlay layer
(`src/ui/editorOverlay.ts`) drawn after the world and before the HUD:

- an **outline** around the selected piece, in the active tool's tint, sized to the piece as drawn;
- **handle squares** on each of the selected piece's own edges in resize mode — the press that
  grabs is the square you can see;
- a **pointer dot** in the tool's tint, so the cursor is visible on the dark stage.

The cursor itself stays a plain arrow for every tool: exotic CSS cursors (`copy`, `nesw-resize`) were
hard to see, so the tint of the dot is what tells you which tool is active.

A press is mapped through the renderer's **shake offset**. The frame is drawn shifted by that offset
while `camera.screenToWorld` deliberately is not (aiming must not bend mid-shake), so the editor
subtracts the offset before mapping: the point you press is the mark you see. Before this, the dot
and the resize grab sat up to 9 screen pixels left of the cursor, which is why the vertical edges
were easy to grab and the horizontal ones were not.

The piece list scrolls inside a fixed height, and rows keep their natural height (`flex-shrink: 0`);
in a fixed-height flex column they used to compress and clip their own text.

## The palette

The palette is grouped the way a level is built: **Structure**, **Targets**, **Backdrop**. Pick a
piece with its button or its digit key. `1`..`9` map over the kinds in order:

| key | piece | what it makes |
| --- | --- | --- |
| 1 | block | one rectangle of one material, centred on the pressed point |
| 2 | stack | a vertical pile of blocks (`blocks` counts them) |
| 3 | shelter | columns + lintel + roof + a screen wall |
| 4 | tower | legs, glass storeys, roof |
| 5 | beam + legs | a beam on N supports |
| 6 | bridge | a deck across a span with piers under it |
| 7 | barrier wall | a stacked wall in front of a shelter |
| 8 | ball | a circle, centred on the pressed point |
| 9 | bird | a target bird — silhouette and facing included |
| — | scenery | tree, ridge, plinth; never carries the level (rule 7) |
| — | platform (static) | immovable ground or wall slab |

Digit keys arm the first nine pieces; the palette buttons arm the last two, which no digit can
reach.

A new draft starts with the ground and the launcher's plinth, so the first thing a blank stage
needs is a bird and some structure.

## Editing a piece

The selected piece gets its own section, grouped into **arrows**, **Size & material**, **Placement**,
and **Turn**, and it scrolls inside a fixed height so the panel never reshuffles under you:

- **Drag it** on the stage, in move mode. A held press grabs the piece and the pointer moves it;
  one drag is one undo step.
- **Arrows** — a d-pad, so they read as directions: `↑` lifts 10 units (how you stack a piece on
  another), `←`/`→` nudge sideways (`[ ]`), `↓` lowers it.
- **Size & material** — `label − +` rows: one button pair per parameter, the label naming the value
  it changes (width, height, counts, material).
- **Placement**: `centre height` / `base height` / `perch height`, and `rotate` for turnable kinds.
- **Turn** — `⟲ ⟳` step 15° (`,` `.`), `Shift+, Shift+.` quarter-turn 90°, `⊥ straighten`.
- **Delete** lives in a separate section below everything else, so a selection never pushes the
  launcher or report down.
- `[` and `]` nudge sideways; `d` deletes; `u` or `Ctrl+Z` undoes (20 deep); `Enter` closes and
  plays; `s` settles.

**Angles are degrees in the level format, radians in physics.** The loader converts
(`src/levels/index.ts`). Before M27 the conversion was missing, so a bar typed at 15° reached
matter-js as 859° and spun nowhere near the angle the UI claimed.

Every control carries a hover tooltip saying what it does and what the value means, and each
section has a hint line under its heading.

Ammo is edited from its own section: add `basic`, `heavy`, `bomb`, `cluster`, remove the last, and
step the launcher's max pull.

## Saving, loading, exporting

- **save** writes the draft to `localStorage` (`angry-pigs:draft`); **load saved** reads it back.
- **export** puts the level JSON in the panel's read-only box — the same JSON `src/levels/lXX.ts`
  holds, so paste it into a new level file. `editor.exportJson()` returns the same text.
- **open stage-XX** loads a shipped stage as a draft. Builder structures arrive as their expanded
  blocks (a shelter becomes its four blocks), which is honest: the export reproduces the level,
  not the call that built it.

The report line under the controls is the loader's own verdict: errors are what makes the stage
unloadable, warnings are things that are allowed but usually a mistake — two structures
interpenetrating, scenery over the playfield, no plinth under the launcher, no ground.

Solvability is **not** checked in the panel. A stage is solvable when
`scratch/greedy-probe.ts` clears it (docs/adr.md D38); the editor can only tell you the data is
legal.

## Where the code lives

- `src/levels/draft.ts` — the model: pieces, anchors, per-kind fields, expansion (lift + rotate
  about the anchor), footprints, `movePiece`, `grabEdge`/`resizePiece`, `clampToDraft`,
  `pieceBodyMap`/`settleDraft`, validation, JSON round-trip. Testable headless (`tests/draft.test.ts`).
- `src/ui/editor.ts` — the DOM panel, grouped into labelled sections with tooltips. It owns no
  simulation and no level data; its only route to the game is `onPreview(def)` →
  `game.loadLevel(loadLevel(def))` (`tests/editor.test.ts` drives it with a fake DOM). Previews
  during a drag are throttled so a 60 Hz pointer stream does not rebuild the world every frame.
- `src/main.ts` — wiring: the `E` key, the HUD button, the stopped loop while editing, pointer
  routing while open (the tool decides what a press does), preview loads with `{ settle: false }`,
  `onSettle` (run the warmup and read the live positions back), resume + settle on close, the cursor
  per tool, and the `window.__editor` seam the browser test uses.
