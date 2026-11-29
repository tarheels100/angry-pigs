# M26 — editor tools, air placement that stays put, and a settle button

## Work mode

- **Mode:** `scoped:` (no mode word). The named change is the two editor complaints: pieces
  snapping to the floor, and click ambiguity. I do those and stop; no push.
- **Finish line:** a piece placed or dragged in the air stays there while editing, `settle` runs
  gravity on demand, and the canvas has explicit cursor modes (place / move / resize / delete).
  `npm run check`, `npm run test:browser`, `npm run check:determinism` green.
- **Scope boundary:** `src/game/game.ts` (load/settle only), `src/levels/draft.ts`,
  `src/ui/editor.ts`, `src/main.ts`, `index.html` CSS, `tests/draft.test.ts`,
  `tests/editor.test.ts`, `tests/game.test.ts`, `tests/browser/game.browser.mjs`,
  `docs/level-editor.md`, `docs/adr.md`, `docs/checklist.md`, `docs/browser-testing.md`, this file.
  No physics engine changes, no level data changes, no renderer changes.

## Goal and acceptance criteria

1. **Air placement stays.** While the editor is open the simulation does not step, and a preview
   load skips the settle warmup, so a piece sits exactly where the pointer put it. Nothing knocks
   other pieces over mid-edit.
2. **Settle on demand.** A button and a key run the settle window now, so the author can see what
   gravity does to the arrangement, then keep editing from the authored positions.
3. **Modes are explicit.** A Tool section (place / move / resize / delete) with tooltips decides
   what a canvas press does; the cursor reflects the tool; picking a palette piece switches to
   place, `v` switches to grab. Pressing an existing piece in place mode still places a new piece —
   the mode says so, it is not a guess.
4. **Resize by dragging an edge.** In resize mode a press near an edge of a piece's footprint
   changes that piece's size field; the opposite edge stays where it was for centre pieces, and a
   structure grows by how far the edge is dragged.
5. **Leaving the editor plays a settled stage**: closing runs the settle window and resumes the loop.
6. Gates green, determinism unchanged (the warmup option defaults to the old behaviour).

## Steps

- [x] Push plan written (this file).
- [x] `src/game/game.ts`: `loadLevel(level, { settle })` and `settle(steps)`; warmup takes a step
      count; default behaviour unchanged.
- [x] `src/levels/draft.ts`: `grabEdge`, `resizePiece`, resize field map, clamped to `PIECE_FIELDS`;
      `pieceBodyMap` and `settleDraft` so a settle writes positions back.
- [x] `src/ui/editor.ts`: tool modes, tool buttons + tooltips, resize drag, settle action, cursor
      callback, hold/settle deps.
- [x] `src/main.ts`: stop the loop while editing, preview with `settle: false`, `onSettle`,
      resume + settle on close, cursor per tool, seam exposes `tool()`.
- [x] `index.html`: tool button styling.
- [x] Tests: draft resize/grabEdge/settleDraft, editor modes + settle, game load-without-warmup +
      settle, browser test for hold/settle/tools.
- [x] Docs: `docs/level-editor.md`, `docs/adr.md` D46, `docs/checklist.md` §11, seam line in
      `docs/browser-testing.md`.
- [x] Gates: `npm run check`, `npm run test:browser`, `npm run check:determinism`.

## Gates

`npm run check` · `npm run test:browser` · `npm run check:determinism`

## Open questions / decisions

1. **Freeze by not stepping, or by making bodies static?** Chosen: the loop stops while the panel
   is open (the same rule overlays use, D35) and the preview load skips the warmup. That keeps the
   physics layer untouched; a static-hold would make impacts and damage behave differently while
   editing.
2. **What `settle` does.** It runs the same warmup window the shipped load uses
   (`SETTLE_WARMUP_STEPS`, damage paused), so "settle" is exactly what play will do — not a
   different simulation.
3. **Resizing rotated pieces.** A rotated piece's footprint is a projection, so an edge drag would
   be a lie; resize is refused with a message for pieces with an angle. Rotate after resizing.
4. **Default tool.** `place`, because that is what the palette implies today. The Tool section and
   the cursor make the mode visible; `v` grabs.
5. **Does settle rewrite the draft?** It does (decision made while building). Reading the settled
   positions back and moving each piece to them is what keeps the canvas honest: after a settle a
   press grabs what you can see. Without it, a press would hit the position you typed, which is now
   somewhere else. One undo step reverses it.

## Running log

**Step 1 — game hold + settle API (`src/game/game.ts`).** `LoadOptions { settle?: boolean }` added;
`loadLevel` skips `warmup()` when `settle: false`, and `settle(steps = SETTLE_WARMUP_STEPS)` runs
the same window on demand. Measured in `tests/game.test.ts`: a block authored at y 400 is still at
400 after an unsettled load, and after `settle()` it rests at y 820 on the ground line 840.
Default path untouched — determinism unchanged (144 combos, 0 mismatches).

**Step 2 — resize model (`src/levels/draft.ts`).** `grabEdge(piece, point, slop = 18)` picks the
nearest footprint edge within `max(6, min(18, 0.35 * min(w, h)))`, so a press has to land on the
edge line. `resizePiece` is generic over the piece type so callers keep their variant fields:
centre pieces keep the opposite edge fixed (a 30-wide block dragged to x 950 becomes w 65 with its
anchor sliding to 917.5), ball/bird take the drag distance as radius (clamped to the field max 60),
structures grow by the drag distance about their centre (`stack` w 30 → 70 dragged 40 right), and a
piece with an angle is refused. `resizeFieldFor` names the field per kind (`w`, `h`, `r`, `span`,
`courseW`, `legHeight`).

**Step 3 — settle write-back (`src/levels/draft.ts`).** `pieceBodyMap` reproduces the loader's id
scheme (`static-i`, `block-n`/`ball-n` sharing one counter, `bird-n`) by walking pieces in the same
order `draftToLevelDef` appends bodies, so the live positions read out of `entities.all()` map back
to the pieces that produced them. `settleDraft` sets a centre piece to its body centre and a
structure/bird to the lowest body's bottom; measured: a block reported at y 820 becomes anchor 820,
a tower whose lowest body bottom is 880 becomes anchor 880, a bird at y 820 with r 20 becomes perch
840, ground slab untouched.

**Step 4 — editor UI (`src/ui/editor.ts`).** `EditorTool` = place/move/resize/delete, buttons with
keys `q v g x`, tooltips, plus a `settle [s]` button. `pointerDown` branches on the tool instead of
 guessing; palette picks switch to place. `onTool` lets presentation set the cursor.

**Step 5 — wiring (`src/main.ts`).** `openEditor()` calls `loop.stop()`; previews load
`{ settle: false }`; `onSettle` runs `game.settle()`, repaints, and returns live positions filtered
by `!destroyed`; closing calls `game.settle()`, `loop.start()`, and clears the canvas cursor.
`window.__editor` gained `tool`, `setTool`, `settle`, `pointerMove`, `pointerUp`.

**Step 6 — tests.** Headless: 207 tests green. `tests/game.test.ts` holds the unsettled load and
the on-demand settle; `tests/draft.test.ts` covers grab reach, clamping, structure growth, the
rotated refusal, `pieceBodyMap` against a real `loadLevel`, and `settleDraft`; `tests/editor.test.ts`
covers each mode and the settle as one undo step. Browser: 34/34. The new M26 test asserts the loop
does not step while editing (`__steps()` flat over 250 ms), a block placed at y 500 renders at y 500,
settle moves it to ~775 and the draft follows, resize widens it (w 30 → 70 via real mouse drag),
delete removes it, and closing resumes stepping and firing.

**Two test corrections found while running, not by guessing:**
- The M25 music test read one instant of a decaying peak meter and could read 0 between sparse
  intro events. It now samples `peak()` over ~5 s and asserts the highest reading (the sparse intro
  is audible but intermittent, so an instant read is not evidence).
- Cursor assertions: the canvas cursor is the **mode** cursor set by `setTool` (place `copy`, move
  `grab`, resize `nesw-resize`, delete `crosshair`); per-edge cursors were not implemented, so the
  test asserts the mode cursor and the drag message instead.

## State to resume from

- Branch `main`, HEAD `3d5cdd9` (M25 committed, not pushed).
- Last green gate before this push: `npm run check` green (191 headless tests), browser 33/33,
  determinism 144 combos / 0 mismatches.
- Facts found while reading: `Game.loadLevel` calls `buildLevel()` which always runs `warmup()`
  (`SETTLE_WARMUP_STEPS = 200`, docs/tuning.md), so an editor preview drops every floating piece
  before the author sees it. `PhysicsAdapter.freezeAll()` sleeps bodies but the adapter wakes
  unsupported ones (`wakeUnsupported`), so sleeping is not a hold. The overlay rule (D35) already
  stops the loop for menus, so a stopped loop while editing is an existing pattern, not new.
- Editor keys today: digits 1..9, `u`, `d`/Delete, Enter, Esc, `[ ]`, `, .`. Game keys: `e t r n p
  m o Escape 1..6 F2`. Tool keys chosen from letters the game does not use: `q` place, `v` move,
  `g` resize, `x` delete, `s` settle.

## Final outcome

All four complaints the push was asked to fix are closed, and the gates are green:

- **Air placement stays.** Loop stopped while editing + `{ settle: false }` previews. Browser test
  measures a block placed at world y 500 rendering at y 500 (within 12 units) and `__steps()` flat
  over 250 ms.
- **Settle exists as an action.** Button + `s`; runs `SETTLE_WARMUP_STEPS` with damage paused, the
  same window a shipped load runs. Measured: y 500 → ~775 resting on the ground line 840. The draft
  takes the settled positions back as one undo step.
- **Modes are explicit.** place/move/resize/delete buttons with tooltips and `q v g x`; cursor per
  mode; palette pick switches to place; closing restores the cursor and resumes the loop.
- **Resize by edge drag** works for centre pieces (opposite edge fixed), ball/bird radius, and
  structures (growth about the centre, base line held); turned pieces are refused with a message.

Gate results at close: `npm run check` green — typecheck, build, 207 headless tests; `npm run
test:browser` 34/34; `npm run check:determinism` 144 combos, 0 mismatches, deterministic across node
and chromium.

## Deferred / follow-up (not done, not asked for)

1. **Per-edge cursors** (`ew-resize` on a width edge, `ns-resize` on a height edge). The mode cursor
   is set by `setTool`; a piece-specific cursor would need the editor to own the canvas cursor.
2. **Resize reach is 18 units** regardless of piece size, so a large slab must be pressed right on
   its edge. Widening reach for big pieces is a tuning decision worth a human check.
3. **Structures grow about their centre**, so pulling the right edge also pushes the left edge out.
   A "grow one side only" variant would need the anchor to move, which conflicts with the base-line
   anchor model (D44).
4. **Settled positions are written back for single-body pieces and structures**; a multi-body prop
   takes its bodies' average centre, which loses any spread gravity gave it. Props are scenery in
   most drafts, so this is minor.
