# Push plan — M24: free placement (drag, resize, rotate) and an organized editor UI

## Work mode

- **mode:** `autonomous:`
- **finish line:** the editor places pieces anywhere (not floor-bound), pieces can be dragged with
  the mouse, resized, and rotated; the panel is grouped and labelled with hover tooltips; gates
  green (`npm run check`, `npm run test:browser`); committed and pushed.
- **scope boundary:** `src/levels/draft.ts`, `src/ui/editor.ts`, `src/main.ts` (editor wiring only),
  `index.html` (editor CSS), editor tests, editor docs. No physics/game-rule changes, no shipped
  level changes, no harness/provider config.

## Goal and acceptance criteria

1. **Free placement.** A piece's anchor is `(x, y)`, not the floor. Placing at a pointer press puts
   the piece at that world point; structures can float, so stacking by hand becomes possible.
2. **Drag to reposition.** Press a piece to select it, then hold and move the mouse: the piece
   follows the pointer, clamped to the stage bounds; the preview follows (throttled), one undo
   entry per drag.
3. **Resize and rotate.** Size fields (width/height/radius) and a rotation field; rotation rotates
   the piece's expanded bodies about its anchor, and the exported `LevelDef` carries `angle`.
4. **Organized UI.** The panel is grouped into labelled sections (Place / Selected piece / Launcher
   and ammo / Draft / Report), every control has a hover tooltip saying what it does, and keyboard
   shortcuts are named in the tooltips.

Acceptance is measured by tests: a placed piece keeps the pressed height; dragging changes x and y
in the exported JSON; rotation writes `angle`; the panel has section headings and tooltips.

## Steps

- [x] Draft model: anchor `y` + `angle` on every piece; expansion lifts and rotates; footprints
      account for rotation; placement takes the pressed point; per-kind field specs (height, rotate).
- [x] Draft tests: elevation, rotation of a multi-body piece, footprint after rotation, JSON
      round-trip keeps `y`/`angle`, bounds clamping.
- [x] Editor: grouped sections with headings + tooltips; drag handling (`pointerDown`/`pointerMove`/
      `pointerUp`) with a throttled preview and a single undo entry per drag; rotate keys; position
      steppers kept for keyboard-only use.
- [x] Editor tests: drag moves a piece; rotate writes angle; sections and tooltips exist; placing on
      a press still works.
- [x] Wiring: `src/main.ts` forwards pointer move/up to the editor while it is open; debug seam
      gains `pointerMove`/`pointerUp` (they are methods on the editor object the seam exposes).
- [x] CSS: section headings, section grouping, scrollable panel, wider panel (360px).
- [x] Browser test: drag a placed piece on the canvas with real mouse events and check the export.
- [x] Docs: `docs/level-editor.md` rewritten for drag/resize/rotate; `docs/adr.md` D44;
      `docs/checklist.md` section 9. `docs/level-format.md` needed no change — `LevelObject.angle`
      was already part of the format, and the editor writes no new fields.
- [x] Gates: `npm run check`, `npm run test:browser`, `npm run check:determinism` (see results below).

## State to resume

- branch `main`, HEAD at start `95a6438`.
- last green gate run: `npm run check` at `1551431` (181 headless tests), browser 32/32.
- facts found while reading the code:
  - `LevelObject.angle` already exists and `objectBody` passes it to physics, so rotation needs no
    physics change (`src/levels/index.ts`).
  - `LevelStatic` and `SceneryItem` have **no** angle, so statics and scenery cannot rotate.
  - Builders author everything from `GROUND_TOP` (840) at the piece's x; lifting a structure is a
    translation by `anchor.y - GROUND_TOP`, so `src/levels/pieces.ts` stays untouched.
  - The loader only checks body *centres* against bounds, so a rotated structure whose corners
    reach past the edge still loads.
  - Editor DOM subset in `tests/editor.test.ts`: `createElement`, `appendChild`, `removeChild`,
    `textContent`, `className`, `style`, `value`, click listeners. Tooltips go through the real DOM
    `title` property, which the stub tolerates (plain property assignment).

## Open questions

- Should dragging a *ground/wall static* onto the canvas be allowed? Chosen: canvas presses keep
  placing (the ground is huge and would swallow every press); statics are selected and moved from
  the piece list instead. Tooltips say so.
- Preview during a drag: reload every move or throttle? Chosen: throttle at 60 ms and always
  preview on release, with one undo entry per drag.

## Running log

**Step 1 — draft model.** `src/levels/draft.ts`: `PieceBase` gained `y` and `angle`; `PieceAnchor`
semantics per kind (centre for block/ball/prop/static, base line for structures, perch for birds).
`placeBodies(objects, piece, 'base' | 'centre')` lifts and rotates; `expandPiece` passes `centre`
for block/ball and `base` for stack/hut/tower/platform/bridge/wall/bird. `pieceAnchor`,
`clampToDraft`, `movePiece` added; `defaultPiece` takes an optional anchor and keeps the old
rest-on-ground defaults when it is omitted; `pieceFootprint` projects rotated half-extents
(`hw·cos + hh·sin`); `pieceParam` reads an omitted `y` as the ground and an omitted `angle` as 0;
`draftFromDef` imports block/ball `y` and `angle` and a bird's perch as `y = body.y + r`.
`PIECE_FIELDS` gained `y`/`angle` fields with tooltips; `PIECE_LABELS.block` became `block`
(was `column`) because the palette button names a rectangle, not a column.
`src/levels/pieces.ts` was not touched.

**Step 2 — editor UI.** `src/ui/editor.ts` rewritten: six labelled sections (Place a piece,
Pieces in the stage, Selected piece, Launcher and ammo, Draft, Report), each with a hint line;
palette grouped into Structure / Targets / Backdrop; selected piece gets move buttons
(left/right/up/down, 10 units), `Size & material`, `Placement` (height + rotate), delete.
Every button carries a `title` tooltip; keys: `[` `]` nudge, `,` `.` rotate 15°, `d` delete,
`u` undo, `Enter`/`e`/`Esc` close, digits arm pieces. Drag: `pointerDown` grabs a piece and pushes
one undo entry, `pointerMove` calls `movePiece` with a `clampToDraft`ed point and previews on a
60 ms throttle, `pointerUp` previews and reports.

**Step 3 — wiring and CSS.** `src/main.ts`: `pointer.onMove`/`onUp`/`onCancel` route to
`editor.pointerMove`/`pointerUp` while the panel is open; release no longer fires a shot. HUD edit
button gained a tooltip. `index.html`: `.editor-section`, `.editor-section-title`,
`.editor-section-hint`, `.editor-group-title`; panel widened to 360px.

**Step 4 — tests.** `tests/draft.test.ts`: lifted anchor becomes the standing surface (stack base,
bird perch), rotated shelter turns as a whole, `movePiece` carries a structure, `clampToDraft`,
elevated+tilted block round-trips through the level def. `tests/editor.test.ts`: drag moves a
piece and undoes as one step (fresh placement and an existing piece), `,`/`.` rotate writes
`angle`, `[` nudges, sections and tooltips exist. `tests/browser/game.browser.mjs`: new test
presses real mouse events to lift a block from world y 780 to 600, checks the exported body height,
turns it 30°, and steps undo back through turns then to the placement.

**Gate results.**
- `npm run typecheck`: clean.
- `npm test`: 191 pass, 0 fail.
- `npm run check`: green (typecheck, 191 tests, build 469.0 KB inline).
- `npm run check:determinism`: 144 combos, 0 won, 14 settle timeouts, node vs browser 0 mismatches.
- `npm run test:browser`: 30 pass, 3 fail — all three are music tests (`the soundtrack ships off…`,
  `enabling music plays a track…`, `a hand-authored track plays on its stage`). Cause is outside
  M24, see Blocker.

## Blocker (outside the M24 boundary)

The working tree carries an **uncommitted authored-track rewrite** that M24 did not write:

- `src/audio/trackLibrary.ts` modified (five new tracks, display names like
  `Grid Entry (A minor 124)` with no ` (authored)` suffix).
- `src/tron-music/` untracked: `sonnet-response.md`, `tronEngine.ts`, `tronStages.ts` — files the
  music handoff (`docs/music-interface.md`) does not ask for; the contract is data-only.

Those three browser music tests assert a display name shaped `[A-G] <scale> <bpm>` (generated) or
ending `(authored)`, so the rename breaks them. Fixing them means either changing the naming
contract in `docs/music-interface.md` or editing that track library — both are the audio agent's
call, not an editor change. M24 left them as they are.

## Final outcome

Free placement, drag-to-move, resize, rotate, and a grouped labelled panel with tooltips are done
and green in every gate that M24 owns. HEAD before the work was `95a6438`; the M24 commit holds
`src/levels/draft.ts`, `src/ui/editor.ts`, `src/ui/hud.ts`, `src/main.ts`, `index.html`, the editor
and draft tests, the browser editor test, `docs/level-editor.md`, `docs/adr.md` D44,
`docs/checklist.md` §9, and this plan.

Deferred, for the user to decide:

1. The three failing browser music tests and the stray `src/tron-music/` files (audio work).
2. Rotating statics/scenery would need `angle` in `LevelStatic`/`SceneryItem` — a level-format
   change, deliberately not made here.
3. Dragging a piece onto another and letting the physics settle (rather than exact stacking) is the
   intended play; snapping pieces into a stable pile is not implemented.
