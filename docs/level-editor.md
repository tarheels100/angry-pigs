# Level editor (M23, reorganized in M24, tool modes and settle in M26, selection/camera in M28)

An in-app editor for building a stage out of the existing blocks. It is not a second level
format: a draft expands through `src/levels/pieces.ts` into a `LevelDef`, which goes through the
same loader, validation, and physics a shipped stage uses (docs/level-format.md).

## Opening it

- Press `E`, or the **edit** button in the HUD, to enter the editor. While the editor is open, `E`, the
HUD edit button, **close and play**, or the **×** button at the panel's top-right exits edit mode and
plays the current draft.
- `Enter`, or the **close and play** button in the Draft section, closes it and hands the pointer back
  to aiming. `Escape` no longer closes the panel — it switches to the **select** tool, so a key pressed
  in the middle of arranging something does not throw the work away.

While the panel is open the stage is **held**: the game loop is stopped and every preview loads
without the settle warmup (docs/adr.md D46), so nothing falls, topples, or knocks a neighbour over
while you are arranging it. Aiming is suspended; the round is previewed live through
`game.loadLevel()`, so what you see is the arrangement you authored.

A press on the stage does whatever the **active tool** says — select, place, move, resize, delete,
or duplicate. The Tool section names the mode and the tinted pointer dot shows it, so a press is never
a guess about what you meant.

| tool | key | a press on the stage does |
| --- | --- | --- |
| select | `Escape` | presses toggle pieces in and out of the selection (Shift adds); a press on empty stage clears it. Nothing is placed |
| place | `q` | puts the armed piece down at the pressed point (an existing piece is not grabbed) |
| move | `v` | grabs the piece under the pointer; holding and moving drags it — **every selected piece moves by the same offset** — release commits one undo step |
| resize | `g` | a press **on an edge square** of a piece drags that edge; the same amount is added to every other selected piece; a press in the middle only selects. The stage rectangle also has right, bottom, and corner handles that resize the level bounds |
| delete | `x` | removes the piece under the pointer, or the whole selection if there is one |
| duplicate | `c` | mouse-down copies the selection onto the pressed point, keeping the offsets between pieces; hold and move to reposition the copies; mouse-up commits them |

Picking a piece from the palette arms it **and** switches to place mode. Closing the panel resumes
the loop and runs the settle window, so leaving the editor plays a settled stage.

## Selecting several pieces at once

Selection is a **set**, not one piece (`selectedIds` in `src/ui/editor.ts`):

- a press in select mode toggles one piece;
- **Shift+press** adds or removes a piece without dropping the rest;
- **Ctrl+A** takes every piece in the draft;
- a press on empty stage in select mode clears the selection.

The group gestures follow from that set: a move drag translates every selected piece by the same
offset (`translatePieces`), a resize drag adds the dragged amount to each piece's own dimension
along the dragged axis (`resizeByDelta`, measured from the piece you grabbed), and delete removes
them all. A drag is measured against the draft as it was when the press happened, so repeated
pointer moves land the group at one place instead of stacking every delta.

**Duplicate** (`c`, or the copy button in the popup) puts a copy of each selected piece at the pressed
point, preserving the offsets between them around the group's mean anchor; the copies are the new
selection. On the canvas, mouse-down creates them and the held pointer drags the group to its final
position; mouse-up commits it. Copying carries the piece's size, material, and angle.

The controls for the selection live in a **popup** at the top right (`.editor-selection`), not in the
main panel. It appears only while something is selected, takes only the height its content needs, and
does not scroll — those controls are never pushed out of view. With one piece it shows that piece's own
fields; with several it shows the shared gestures (nudge pad, resize, copy, delete) and a count. The
main panel keeps its exact layout at all times, so buttons you use often do not move when a selection
changes.

## Moving the view while editing

The editor stops the loop, so the camera needs its own input path (`src/main.ts`):

- **scroll wheel** zooms the view and repaints immediately;
- **middle button** (button 1) or **right button** drag pans the view; a pan press never edits a piece,
  and the browser's autoscroll and context menu are suppressed for it.

Zoom and pan change only the view. They do not touch the draft, and a piece is still grabbed by its
own drawn shape, so a press means the same thing at any zoom.

**The view is not re-framed while editing.** A preview is an ordinary level load, and the load handler
normally re-fits the camera to the level; while the panel is open that re-fit is skipped, so zooming
or panning and then moving a piece keeps the framing you chose. The framing is restored once, when the
editor closes.

## Who holds the pause: the menu and the editor

The editor and the menu both hold the same simulation, and resuming goes back to whoever was
interrupted (docs/adr.md D49):

- Opening the **menu** over editing does not start the loop. **Resume** dismisses the menu and returns
  to editing with the stage still held, so pieces you placed in the air stay in the air — they do not
  fall or break.
- Keys go to the menu first while it is open: `Escape` closes the menu, and digits pick a stage rather
  than arming a palette piece.
- Picking a stage from the menu **ends editing** — that stage settles and plays — and the next time the
  panel opens it adopts that stage (`adoptStage`), so the panel never lists pieces the canvas no longer
  holds. Restart and next-stage do the same: editing closes, then the level loads.
- `E` on the HUD or keyboard opens the panel; a second press while it is already open does nothing.

## What the screen redraws

Nothing runs while editing, so the canvas only changes when something asks for a frame. The editor
requests one whenever its own state changes — selection, hover, a drag preview, an undo — which is
what makes outlines and the pointer dot follow what you just did instead of showing the last frame's
answer.

The pointer dot tracks the **cursor**, not a held button: `PointerSource.onHover` reports moves with
no button held and the editor repaints them. The crosshair is a cursor annotation and keeps the raw
hover position; authored placements and drags still clamp to the stage where bounds are semantic.
The renderer uses the canvas backing-store's actual scale, so the dot stays on the mouse even when
the device-pixel ratio is fractional. Aiming still ignores hover — the aim follows a drag, never the
mouse — so the crosshair on the stage and the aim line are different things on purpose.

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

In resize mode a press within reach of an edge square of a piece grabs that edge, and dragging it
changes the piece's own size field, clamped to the per-kind limits below. The press that grabs is the
square you can see, and the drag is read in the **piece's own frame**, so a turned piece resizes along
its own axes rather than the screen's:

| piece | dragging an edge changes |
| --- | --- |
| block, wall slab, platform, scenery | width (left/right) or height (top/bottom); the **opposite edge stays put**, so the centre slides |
| ball, bird | radius — the drag distance from the anchor |
| stack, shelter, tower, beam, bridge, barrier wall | the shape grows by **how far the edge moved**, about its centre; the base line does not move |

### Stage dimensions

The Draft section shows the current stage size and the supported maximum (**12000 × 3000**). Four
buttons make reliable jumps: **width −/+** changes length by 400 units and **height −/+** changes
height by 300 units.

The stage rectangle is also drawn on the canvas. In resize mode (`g`) it has three handles: the
right edge changes width, the bottom edge changes height, and the bottom-right corner changes both.
The minimum is the normal 2200 × 900 frame. Increasing height moves the ground, launcher, and all
existing content downward together, preserving their composition; increasing width leaves content
in place and recentres the ground shelf under the wider stage. Each change is one undo step.

The rectangle's **top-left corner is fixed at world (0, 0)**. Height therefore adds usable space
above the existing composition as the floor moves down; the launcher and pieces move with it so
the authored layout remains intact. Width adds space on the right.

### Size limits

The limits are wide enough to build a real stage out of single pieces, and every field stays positive
so physics stays valid (`SIZE_MIN` is the shared floor in `src/levels/draft.ts`). Editor stages may
declare up to 12000 x 3000 (`WORLD_MAX`), while the normal gameplay frame remains 2200 x 900. Widths
and heights are therefore much larger than the camera frame; `loadLevel()` still checks that every
body centre is inside the declared stage bounds (`scratch/big-size-probe.ts`, `docs/tuning.md`):

| field | min | max |
| --- | --- | --- |
| block width | 4 | 6000 |
| block height | 4 | 3000 (`WORLD_MAX.height`) |
| ball radius | 3 | 1000 |
| bird radius | 4 | 1000 |
| stack / tower count | 1 | 60 / 40 | block height 4..1000, storey height 10..1500 |
| shelter inside width | 20 | 6000 | leg height and screen height 20..2940 |
| tower width | 20 | 6000 | leg height 20..2940 |
| platform / bridge span | 20 / 40 | 36000 | leg and pier height 20..2940 |
| wall course | 4 | 1500 each | 1..60 courses, 1..24 columns |
| scenery width | 10 | 36000 | height 10..3000 |
| static slab width / height | 20 | 36000 / 3000 |

A piece standing on the floor can use up to **2940** (`VERTICAL_MAX`, `WORLD_MAX.height - 60`) for its
legs, piers, and screen. This is an authoring limit for a larger declared stage; the normal 900-unit
camera frame still pans and zooms while editing.

Both steppers and edge drags reach the limits; the drag path is what makes a 6000-wide block or a
full-width deck practical, since typing a value into a field is slow.

## What the stage shows about the edit

The panel cannot mark anything on the stage, so M27 adds a thin overlay layer
(`src/ui/editorOverlay.ts`) drawn after the world and before the HUD:

- a dashed **stage bounding box**, showing the exact area included by the level bounds;
- an **outline** around every selected piece, in the active tool's tint, sized to the piece as drawn;
- **handle squares** on each edge of the selected pieces in resize mode — the press that grabs is the
  square you can see;
- **stage resize handles** on the right, bottom, and bottom-right of the bounding box in resize mode;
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
| 5 | platform | a beam on N supports |
| 6 | bridge | a deck across a span with piers under it |
| 7 | wall | a stacked barrier wall |
| 8 | ball | a circle, centred on the pressed point |
| 9 | bird | a target bird — silhouette and facing included |
| 10 | scenery | tree, ridge, plinth; never carries the level (rule 7) |
| 11 | platform (static) | immovable ground or wall slab |

The digit keys follow `PIECE_KINDS` order (`src/levels/draft.ts`), **not** the order the palette is
grouped in, and every palette button prints its own key so the shortcut you read is the shortcut that
works. Before M29 the keys followed the grouping, so pressing `3` armed a ball while the panel said
shelter.

A new draft starts with the ground and the launcher's plinth. **Clear** empties the authored piece list;
ground and plinth are stage foundations and remain available implicitly. The first thing a blank
stage needs is then a bird and some structure.

## Editing pieces

The popup holds the controls for the selection. With one piece it is grouped into **arrows**,
**Size & material**, **Placement**, and **Turn**:

- **Drag it** on the stage, in move mode. A held press grabs the piece and the pointer moves it;
  one drag is one undo step.
- **Arrows** — a d-pad, so they read as directions: `↑` lifts 10 units (how you stack a piece on
  another), `←`/`→` nudge sideways (`[ ]`), `↓` lowers it. With several pieces selected every nudge
  moves the whole group.
- **Size & material** — `label − +` rows: one button pair per parameter, the label naming the value
  it changes (width, height, counts, material). With several pieces selected a `− +` row applies the
  same amount to each piece's own field.
- **Material for the whole group** — with two or more pieces selected the popup adds one row of
  material buttons that sets the material of **every** selected piece that has one: block/stack/ball
  material, shelter legs/roof/screen, tower roof, platform legs/beam, bridge piers/deck. One press
  retunes a whole arrangement; pieces with no material field are left alone.
- **Placement**: `centre height` / `base height` / `perch height`, and `rotate` for turnable kinds.
- **Turn** — `⟲ ⟳` step 15° (`,` `.`), `Shift+, Shift+.` quarter-turn 90°, `⊥ straighten`.
- **Copy** duplicates the selection onto the pointer; on the canvas the copies remain draggable until
  mouse-up. **Delete** removes it. Delete also sits in the
  main panel's own section below everything else, so a selection never pushes the launcher or report
  down.
- `[` and `]` nudge sideways; `d` deletes; `u` or `Ctrl+Z` undoes (20 deep); `Escape` selects; `Enter`
  closes and plays; `s` settles; `q v g x c` pick the tools.

**Angles are degrees in the level format, radians in physics.** The loader converts
(`src/levels/index.ts`). Before M27 the conversion was missing, so a bar typed at 15° reached
matter-js as 859° and spun nowhere near the angle the UI claimed.

Every control carries a hover tooltip saying what it does and what the value means, and each
section has a hint line under its heading.

Ammo is edited from its own section: add `basic`, `heavy`, `bomb`, `cluster`, remove the last, and
step the launcher's max pull.

## Saving, loading, exporting

- **save** writes the draft to `localStorage` (`angry-pigs:draft`); **load saved** reads it back and
  immediately previews it, so the rendered stage and the editable draft change together.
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
  about the anchor), footprints, `movePiece`, `grabEdge`/`resizePiece`, `edgeDelta`/`resizeByDelta`,
  `translatePieces`/`duplicatePieces` (group gestures), `pieceLocalPoint` (hit-testing in a turned
  piece's own frame), `clampToDraft`, `pieceBodyMap`/`settleDraft`, validation, JSON round-trip.
  Testable headless (`tests/draft.test.ts`).
- `src/ui/editor.ts` — the DOM panel, grouped into labelled sections with tooltips. It owns no
  simulation and no level data; its only route to the game is `onPreview(def)` →
  `game.loadLevel(loadLevel(def))` (`tests/editor.test.ts` drives it with a fake DOM). Previews
  during a drag are throttled so a 60 Hz pointer stream does not rebuild the world every frame.
- `src/main.ts` — wiring: the `E` key, the HUD button, the stopped loop while editing, pointer
  routing while open (the tool decides what a press does, and button 1/2 route to a camera pan),
  preview loads with `{ settle: false }`, `onSettle` (run the warmup and read the live positions back),
  resume + settle on close, wheel zoom and pan repaints while the loop is stopped, the tinted cursor
  dot per tool, and the `window.__editor` seam the browser test uses.
