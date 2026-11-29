# M28 — editor: multi-select, duplicate, selection popup, camera control, size limits

**Mode:** `autonomous:` — work until all four requests are implemented, gates green, committed and
pushed. No check-ins in between.
**Finish line:** the four requests implemented; `npm run check`, `npm run test:browser`,
`npm run check:determinism` green; committed and pushed.
**Scope boundary:** editor UI (`src/ui/editor.ts`, popup panel, `index.html`), draft model
(`src/levels/draft.ts`), pointer input (`src/input/pointer.ts`), wiring (`src/main.ts`), tests
(`tests/editor.test.ts`, `tests/draft.test.ts`, `tests/pointer.test.ts`,
`tests/browser/game.browser.mjs`), docs. No changes to gameplay physics, themes, or the music engine.

## Goal and acceptance criteria

1. **Size limits widened.** A piece can be made much bigger (and much smaller) than before; sizes
   stay positive so physics stays valid.
2. **Select and duplicate tools.** Select is the default mode; `Escape` activates it instead of
   closing the editor. Clicking selects one item, shift-click adds more. Duplicate copies the current
   selection at the cursor and the copies become the selection. With several items selected, move and
   delete act on all of them, and resize adds or subtracts the same amount to each item's dimension
   along the dragged axis. Closing the editor is a button in the Draft section.
3. **Selection controls in a popup.** The selected-piece controls live in their own overlay panel at
   the top right, shown only when something is selected, sized to the vertical area it needs — no
   scrolling.
4. **Camera control while editing.** Scroll wheel zooms; mouse button 3 (middle) drag pans. The view
   repaints immediately because the loop is stopped while editing.

## Steps

- [x] Read the current editor/draft/input/wiring code and record the size limits being changed.
- [x] Draft model: widen size limits; helpers for multi-move, multi-resize-by-delta, and duplicating
      a set of pieces at a point.
- [x] Editor model: `selectedIds` set; select/duplicate tools; Escape → select; close button; every
      tool acts on the whole selection.
- [x] Selection popup: separate panel top-right, auto height, no scroll; single-piece fields when one
      is selected, shared controls when several are.
- [x] Camera: wheel zoom and middle/right-button drag pan while the editor is open; repaint on change.
- [x] `window.__editor` seam extended for the new state (selection with sizes, tool) so browser tests
      can assert; `window.__camera` gained position/zoom reads.
- [x] Headless tests: default select tool, Escape does not close, multi-select move/delete/resize,
      duplicate makes copies and re-selects, popup appears only with a selection, size limits.
- [x] Browser tests: existing editor tests updated for the new close path; new test for wheel zoom,
      right/middle-button pan, multi-select + duplicate, popup visibility and fit.
- [x] Docs: `level-editor.md`, `adr.md` (D48), `checklist.md`, `browser-testing.md`, `tuning.md`.
- [x] Gates and push.

## Gates

`npm run check`, `npm run test:browser`, `npm run check:determinism`.

## Running log

- Started. HEAD `f5ba58f` on `main`. Last green gates: M27 follow-up (`npm run check` 215 headless,
  `npm run test:browser` 35/35, determinism 144 combos / 0 mismatches).
- **Size limits** (`src/levels/draft.ts`): `SIZE_MIN = 4`, `BLOCK_MAX = 600`, `STRUCTURE_MAX = 900`,
  `SPAN_MAX = 2400`, `ART_MAX = 1600`; `PIECE_FIELDS` updated per kind. Recorded in docs/tuning.md.
- **Group helpers** (`src/levels/draft.ts`): `edgeDelta`, `resizeByDelta`, `translatePieces`,
  `duplicatePieces` (offsets around the mean anchor). `tests/draft.test.ts` gained a "group gestures"
  block, including a turned piece measured in its own frame.
- **Editor** (`src/ui/editor.ts`): `selectedIds`/`draggingIds` replace the single selection; tools
  `select`/`place`/`move`/`resize`/`delete`/`duplicate`; Escape selects, Enter and the Draft section's
  **close and play** button close; Shift+press toggles, Ctrl+A selects all; the popup element renders
  only with a non-empty selection.
- **Popup CSS** (`index.html`): `.editor-selection` overrides the base panel's `overflow: auto` and
  `max-height` with `max-height: none; overflow: visible`, so it is auto-height and never scrolls —
  the browser test asserts `overflow: visible` and `scrollHeight <= clientHeight`.
- **Pointer/wiring** (`src/input/pointer.ts`, `src/main.ts`): handlers now receive the button index;
  button 1 (middle) and 2 (right) pan the camera while editing, with autoscroll and context menu
  suppressed; the wheel zoom triggers an explicit `repaint()` because the loop is stopped; Shift is
  tracked through keydown/keyup and passed to `pointerDown`.
- **Seam**: `selection()` returns the selected pieces with their sizes (was id/kind/x/y only), so the
  browser can assert a group resize.
- **Drag bug found by a browser probe** (`scratch/browser-drag-probe3.mjs`, `scratch/pan-probe.mjs`):
  a piece pressed at world y 780 and dragged to 600 landed at **330**. Cause: each pointer move added
  its own delta to the *current* position, so deltas accumulated. Fix: the gesture keeps
  `dragSnapshot` (the draft at press time) and rebuilds from it; measured again — lands at 600, and a
  group drag lands all three pieces at +60/−40.
- **Existing browser tests** moved from `Escape` to `Enter` for closing (4 sites); M27's settle
  assertion changed to "a turned bar lies down at ~90°", which is what the physics now does.
- Docs written: `docs/level-editor.md` (new select/duplicate rows, group-selection section, camera
  section, size-limit table; the stale "a turned piece refuses a resize" line corrected),
  `docs/adr.md` D48, `docs/checklist.md` M28 section, `docs/browser-testing.md`, `docs/tuning.md`.

## State to resume from

Branch `main`; HEAD before this push `f5ba58f`. The last green gate run is the one in Gate results
below. Constants discovered: `SIZE_MIN 4`, `BLOCK_MAX 600`, `STRUCTURE_MAX 900`, `SPAN_MAX 2400`,
`ART_MAX 1600`, `HANDLE_PX 14`, `MULTI_STEP 20`.

## Gate results

- `npm run check` — typecheck clean, **224 headless tests, 0 fail**, build ok.
- `npm run test:browser` — **36/36** (test 36 is the new M28 test).
- `npm run check:determinism` — **144 combos, 0 mismatches** between node and chromium.

## Decisions that needed the user

None. Two judgment calls were made and are recorded in D48: the duplicate lands on the pointer with
offsets taken around the group's **mean anchor** (not the first piece), and both middle and right
buttons pan (right alone is not reliable on every browser without a context-menu suppression).

## Closing

**Done.** All four requests are implemented, gates green, committed and pushed.

- Deferred / not claimed: the popup's field list is per-kind, so a mixed selection of unlike kinds
  shows the shared gestures only. Group resize keeps each piece's own anchor, so spacing between
  pieces changes when a group is grown — honest, but worth a "grow about the group centre" option if
  the user wants rows to stay evenly spaced.
- Follow-up candidates: a marquee (drag-rectangle) selection in select mode; a group straighten/turn
  for the whole selection; and undo depth per group gesture is still 20. See `docs/developer-notes.md`.
