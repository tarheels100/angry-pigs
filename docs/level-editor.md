# Level editor (M23, reorganized in M24)

An in-app editor for building a stage out of the existing blocks. It is not a second level
format: a draft expands through `src/levels/pieces.ts` into a `LevelDef`, which goes through the
same loader, validation, and physics a shipped stage uses (docs/level-format.md).

## Opening it

- Press `E`, or the **edit** button in the HUD.
- `E` or `Escape` again closes it and hands the pointer back to aiming.

While the panel is open a press on the stage **places** the armed piece at the pressed point, or
**selects and grabs** the piece under the pointer. Holding the press and moving **drags** the
grabbed piece; releasing settles it. Aiming is suspended; the round is previewed live through
`game.loadLevel()`, so what you see is what the physics will do.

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

The selected piece gets its own section, grouped into **move buttons**, **Size & material**, and
**Placement**:

- **Drag it** on the stage. A held press grabs the piece and the pointer moves it; one drag is one
  undo step.
- **left / right / up / down** step it 10 units. `up` is how you stack a piece on another one.
- **Size & material** steppers: width, height, counts, material.
- **Placement**: `centre height` / `base height` / `perch height`, and `rotate` for turnable kinds.
- `[` and `]` nudge it sideways; `,` and `.` turn it 15°; `d` deletes; `u` undoes (20 deep);
  `Enter` closes and plays.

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
  about the anchor), footprints, `movePiece`, `clampToDraft`, validation, JSON round-trip.
  Testable headless (`tests/draft.test.ts`).
- `src/ui/editor.ts` — the DOM panel, grouped into labelled sections with tooltips. It owns no
  simulation and no level data; its only route to the game is `onPreview(def)` →
  `game.loadLevel(loadLevel(def))` (`tests/editor.test.ts` drives it with a fake DOM). Previews
  during a drag are throttled so a 60 Hz pointer stream does not rebuild the world every frame.
- `src/main.ts` — wiring: the `E` key, the HUD button, pointer routing while open (press grabs,
  move drags, release settles), store-backed save/load, and the `window.__editor` seam the browser
  test uses.
