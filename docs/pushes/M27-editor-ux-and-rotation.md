# M27 — editor UX: rotation, hitboxes, handles, settle, layout

**Mode:** `scoped:` — the six items in the user's feedback list.
**Finish line:** the six fixes implemented, unit + browser + determinism gates green, committed and pushed.
**Scope boundary:** editor UI, overlay, draft geometry, level loader angle conversion, tests, docs.

## Goal and acceptance criteria

1. Turning is what the UI says: `Shift+.` is a 90° quarter turn, and the level format stores degrees.
2. Hitboxes match the drawn piece: a press inside the painted shape selects it, a press outside it
   does not — for turned pieces too, whose axis-aligned bounding box is not the piece.
3. Resize mode paints a handle on each edge, and pressing one of those squares grabs that edge.
4. A turned piece can be resized, in its own frame.
5. Settle lays a tilted bar flat (physics was being fed degrees).
6. UI: sections scroll instead of reshuffling, arrows grouped as a d-pad, ± grouped with their
   parameter, mode buttons fixed with dynamic ones popping out below, tooltips everywhere.
7. `Ctrl+Z` undoes, like `u`.
8. The pointer stays a normal arrow; the active mode shows as a tinted dot on the canvas.

## Steps

- [x] Angle bug: level format is degrees; `objectBody` passed it straight to `Body.setAngle`, which
  takes radians — a 4° beam became 859°. Convert degrees→radians in the loader; state the unit in
  `core/types.ts` and `physics/adapter.ts`. Verified with `scratch/settle-tilt-probe.ts`.
- [x] Local-frame geometry: `pieceLocalPoint`, `pieceLocalFootprint`; `pieceAt`, `grabEdge`,
  `resizePiece` work in the piece's own frame, so turned pieces hit and resize correctly.
  `pieceAt` takes a `slack` (screen rounding; resize widens it by the handle reach).
- [x] Handle reach is screen pixels (`HANDLE_PX = 14`), so the painted square is exactly grabbable.
- [x] `resizeHandles(piece, zoom)` + `editor.overlay()` + `src/ui/editorOverlay.ts`: outlines the
  selected piece in the tool's tint, paints edge squares in resize mode, and shows the pointer dot.
  Drawn in the renderer's front layer so it sits above the stage.
- [x] Layout: `.editor-pieces` fixed-height scroll; `.editor-scroll` for params; d-pad for the
  arrow buttons; `− value +` rows for parameters; tool buttons always present, drag buttons pop out
  below in a separate section. Ctrl+Z wired.
- [x] Cursor: standard arrow for all tools; the mode is the tinted dot.
- [x] Tests: `editor.test.ts`, `draft.test.ts`, `game.browser.mjs` (new M27 test: painted outline,
  painted handles, handle grab, quarter turn, turned resize, Ctrl+Z, settle rests flat).
- [x] Docs: `level-editor.md`, `adr.md` (D47), `checklist.md`, `browser-testing.md`.
- [x] Gates: `npm run check`, `npm run test:browser`, `npm run check:determinism`.

## Gates

`npm run check`, `npm run test:browser`, `npm run check:determinism`.

## Running log

- **Root cause of the rotation complaint.** Level files store degrees; `objectBody` fed them to
  `Body.setAngle` (radians). `scratch/settle-tilt-probe.ts` measured it: authored 4° → simulated
  859.4°. After the conversion: authored 4° → 3.6° after settling. Also fixed a unit lie in
  `game.ts`'s warmup comment ("degrees" — the store is radians).
- **Selection/hitbox.** `pieceAt` used axis-aligned footprints; `tests/editor.test.ts` recorded the
  old behaviour ("bounding box, so a press inside it selects it even where no part of the turned bar
  is"). Replaced with local-frame inclusion. `grabEdge`/`resizePiece` now transform the pointer into
  the piece frame; resizing a turned bar extends its own edges, and the anchor slides along the
  turned axis.
- **Handle grab boundary.** Pressing exactly on the painted edge failed (screen rounding pushed the
  world point 1e-5 outside). `pieceAt` gained `slack`, default 1 world unit; resize mode passes the
  handle reach so the outer half of a painted square grabs. Measured: presses at ±14 screen px from
  a handle all report "dragging the right edge".
- **Handles not painting.** A tool change while the loop is stopped doesn't repaint the canvas;
  `onTool` now repaints. Probe (`scratch/overlay-probe.mjs`): place mode 393 cyan outline pixels,
  resize mode 635 amber handle pixels, 0 cyan.
- **Preview blocked by validation.** Placing a lone block produced "a stage needs at least one
  target bird", so `preview()` skipped the rebuild and nothing changed on canvas. The browser test
  now places a bird first.
- **Palette digit keys.** Grouped palette dropped `ball`, so digit keys and buttons disagreed; the
  Structure group now lists `ball` and its flattened order equals `PIECE_KINDS`, so 1…0 match.
- **Ctrl+Z assertion.** After undo the piece has no `angle` property at all (the pre-turn draft), so
  the test compares `undone.angle ?? 0`.
- **Panel placement.** The panel stays left-anchored, fixed width, internally scrollable; it is a
  DOM overlay, so presses that land on it never reach the canvas. Pieces under it move from the
  piece list.

### Second human pass (after `e9a1a3b`)

- **Piece rows clipped.** The pieces list is a fixed-height flex column, and flex children shrink
  below their content height, so every row was compressed and its text unreadable. `.editor-piece`
  now has `flex-shrink: 0` and `min-height: 26px`, plus `.editor-scroll > *`/`.editor-pieces > *`
  shrinking off. Browser test asserts a row's `clientHeight >= 24` and `scrollHeight <= clientHeight`.
- **Horizontal handles were hard to grab; the dot sat left of the cursor.** The renderer translates
  the whole frame by `camera.shakeOffset()` while `screenToWorld` ignores it, so editor marks and
  presses were displaced by up to 9 screen px — mostly in x (`sin(phase)`), less in y (0.6x).
  `editorPoint()` in `src/main.ts` subtracts the offset before mapping. Camera mapping stays
  shake-free on purpose, so a shake cannot bend the aim. Measured in `tests/fx.test.ts`: mapping a
  drawn point without undoing the offset lands off the mark; with it, on it. Browser test 35
  displaces the view and asserts the handle drawn under the cursor is the one grabbed.
- **Gates after the follow-up:** `npm run check` green (215 headless tests), `npm run test:browser`
  35/35, `npm run check:determinism` 144 combos / 0 mismatches.

## State for resuming

Branch `main`. Constants: `HANDLE_PX = 14`, outline tints place `#6ef3ff`, move `#ffd28a`,
resize `#ffd28a`, delete `#ff6a72`, dot radius 6px.

## Closing

**Outcome:** all six complaints fixed and measured.

| complaint | fix | measurement |
| --- | --- | --- |
| rotation off by a lot | levels store degrees, loader converts to radians | authored 4° → body 859.4° before, rests at 3.6° after (`scratch/settle-tilt-probe.ts`) |
| hitboxes too big/small | hit test and resize in the piece's own frame | browser test: press inside the painted bar selects; press in the projected corner reports "nothing here" |
| no resize handles | `resizeHandles` + overlay squares, screen-pixel reach | canvas: 393 cyan outline px in place mode, 635 amber handle px in resize mode; presses ±14 screen px from a handle all grab |
| rotated objects unresizable | edge maths transformed into the piece frame | unit test: turned block dragged 65 along its own axis, anchor slid to 900·818 |
| settle didn't rotate to rest | same angle fix; settle unchanged in behaviour | browser test: turned bar rests flat (`|sin(angle)| < 0.25`) on the ground |
| UI layout jumpy | fixed-height scroll sections, d-pad, `label − +` rows, fixed turn box, conditional buttons in their own section | editor unit tests assert the d-pad, scroll bodies, and stepper rows |
| Ctrl-Z didn't undo | `mods.ctrl` branch in the editor key handler | browser test: Ctrl+Z restores the pre-turn piece |
| cursor invisible | plain arrow everywhere + tinted pointer dot on the canvas | browser test asserts `cursor === 'default'` in every mode |

**Gates:** `npm run check` green (214 headless tests), `npm run test:browser` 35/35, `npm run
check:determinism` 144 combos / 0 mismatches.

**Deferred / follow-up:**

- The overlay draws on the renderer's front layer; a ghost preview of the piece being dragged is
  not drawn (only the outline and dot).
- Handles are edge squares; there is no rotate handle on the canvas yet — turning stays in the panel.
- Sound design still needs a human ear (M25).
- `docs/developer-notes.md` lists audio issues that are still open; they are a separate push.
