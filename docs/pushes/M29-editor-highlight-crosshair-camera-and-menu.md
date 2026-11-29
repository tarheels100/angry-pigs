# M29 — editor: stale highlighting, crosshair placement, camera stays put, menu during editing, group material, bigger sizes

**Mode:** `autonomous:` — fix all five reported issues, gates green, committed and pushed. No
check-ins in between.
**Finish line:** the five reported behaviours fixed and asserted by tests; `npm run check`,
`npm run test:browser`, `npm run check:determinism` green; committed and pushed.
**Scope boundary:** editor UI (`src/ui/editor.ts`, `src/ui/editorOverlay.ts`, `index.html`), draft
model (`src/levels/draft.ts`), pointer input (`src/input/pointer.ts`), wiring (`src/main.ts`),
tests (`tests/editor.test.ts`, `tests/draft.test.ts`, `tests/browser/game.browser.mjs`), docs.
No changes to gameplay physics, themes, or the music engine.

## Reported issues (from the user)

1. After opening a shipped stage, **everything is highlighted** and stays highlighted no matter what
   is selected.
2. The **crosshair** does not appear where I click, consistently.
3. Changing **zoom/pan** and then moving an item **resets the camera** to default.
4. Entering the **menu** while editing and pressing **resume** makes editing behave strangely and
   lets physics apply — placed items fall and break.
5. With **multiple objects selected** I should be able to set their **material** collectively.
6. **Increase maximum object size**, unless there is a good reason not to.

## Diagnosis (read before changing code)

- The game loop is stopped while editing (D46), so the canvas only repaints when something calls
  `repaint()`. `editor.render()` updates the DOM but never repaints the stage, so the overlay keeps
  drawing whatever the **last** repaint's selection was — stale outlines stay on screen while the
  panel says something else is selected (issues 1 and 2).
- `PointerSource` reports moves **only while a button is held** (aiming must not follow hover), so
  the pointer dot cannot follow the cursor while editing.
- `bus.on('levelLoaded')` sets camera world + `fitZoom()` and the preview path loads a level on every
  edit, so a move drag reframes the view (issue 3).
- `closeOverlay()` calls `loop.start()` unconditionally, so menu → resume restarts the simulation
  while the editor is still open: gravity and damage run against an editing session (issue 4).
- The selection popup has shared width/height rows but no shared material control (issue 5).
- Size limits from M28: `SIZE_MIN 4`, block 600, beam 900, span 2400, wall/scenery 1600,
  platform 2400 (docs/tuning.md).

## Steps

- [x] Push plan written (this file).
- [x] Repaint on editor state change: `onRepaint` dep called from render/pointer paths so outlines
      and the crosshair follow the current selection immediately.
- [x] Pointer hover while editing: `PointerSource.onHover`, main.ts feeds the editor pointer and
      repaints (throttled), so the crosshair follows the cursor.
- [x] Camera holds during editing: `levelLoaded` reframing skipped while the editor is open; framing
      restored on close.
- [x] Menu during editing keeps the hold: overlay keys take precedence over editor keys; resume does
      not start the loop while the editor is open; preview state stays authored.
- [x] Group material: shared material control in the popup, applied to every selected piece that has a
      material field.
- [x] Raise maximum sizes in `src/levels/draft.ts`, measured with a settle probe (big bodies must rest,
      not tunnel or explode); record numbers in docs/tuning.md.
- [x] Headless tests: repaint dep fires, hover pointer, shared material, raised limits.
- [x] Browser tests: outline follows selection after a click, crosshair follows hover, camera keeps
      zoom/pan through a move drag, menu → resume leaves the stage held (nothing falls).
- [x] Docs: `level-editor.md`, `adr.md` (D49), `checklist.md`, `browser-testing.md`, `tuning.md`.
- [x] Gates and push.

## Gates

`npm run check`, `npm run test:browser`, `npm run check:determinism`.

## State to resume from

Branch `main`; HEAD at start `7ed4c2c` (M28 `6b9a727` + audio merge). Last green gates before this
push: 224 headless, 38 browser, 144 determinism combos / 0 mismatches. Constants: `SIZE_MIN 4`,
`BLOCK_MAX 600`, `STRUCTURE_MAX 900`, `SPAN_MAX 2400`, `ART_MAX 1600`, `HANDLE_PX 14`,
`MULTI_STEP 20`.

## Running log

- Plan written. No code touched yet.
- **Repaint contract.** `EditorDeps.onRepaint` added; called from `render()`, the throttled drag
  preview, `pointerMove`, `pointerHover`, undo, and tool changes. Headless test asserts the repaint
  count rises when a piece is selected and again when the selection is cleared.
- **Hover gesture.** `PointerSource` gained a `hover` gesture (`onHover`) fired only when no button is
  held, wired in `src/main.ts` to `editor.pointerHover()`; aiming untouched. Browser test 39 checks the
  dot lands within 40 units of the hovered world point.
- **Camera hold.** `src/main.ts` keeps `editing`; `levelLoaded` records bounds but skips
  `setWorld`/`fitZoom` while editing, and the framing is restored on close.
- **Menu hold.** `closeOverlay()`/overlay `onClose` start the loop only when the editor is closed;
  overlay key handler runs before the editor's; `openEditor` is a no-op when already open; picking a
  stage from the menu closes editing, loads, and records `adoptOnOpen` so the next open adopts that
  stage (`editor.adoptStage`). Restart and next-stage close the editor before loading.
  First cut refused opening the editor while the title screen was up, which broke browser tests 33–37
  (the artifact opens on the title screen, and those tests press `e` underneath it); the refusal was
  dropped — editing under a menu is allowed, resume returns to editing.
- **Group material.** `sharedMaterialRow()` in the popup, shown when two or more pieces are selected;
  sets `material` / `columns` / `roof` / `screen` / `beam` / `deck` on every selected piece that has
  one, as one undo step.
- **Digit keys.** Follow `PIECE_KINDS` (1 block … 9 bird, 10 prop, 11 static); each palette button
  prints its key.
- **Size caps.** Widths: block 1200, structure parts 1200, span and scenery 2200. Heights: centred
  pieces 900 (`STAGE_HEIGHT`), floor-standing legs/piers/screen 780 (`VERTICAL_MAX = GROUND_TOP - 60`).
  Measured with `scratch/big-size-probe.ts`: block 1200x900 dropped from y 300 settles at y 374;
  beam 1200x20 on 40x780 columns settles at y 50 (at 840 tall it settled at y −10, outside the frame);
  beam 2200x30 in the air settles at y 825, pig under it standing; all bodies finite.
- **Browser test placement.** Test 39's world points sit right of the editor panel and below the
  selection popup; points over either are swallowed by the DOM chrome, which is why the first attempt
  at world (700, 420) selected nothing.
- **Gates.** `npm run check`: 228 headless tests, 0 fail, build written. `npm run test:browser`: 39/39.
  `npm run check:determinism`: 144 combos, 0 mismatches.

## Closing

All five reported behaviours are fixed and asserted:

1. Outlines follow the selection and disappear when it is cleared — the editor asks for a frame on
   every state change instead of leaving the last frame's answer on the canvas.
2. The crosshair sits under the cursor: hover is a gesture of its own, and only the editor follows it.
3. Zoom and pan persist through a move drag; the load handler reframes only outside editing.
4. Menu over editing resumes into the held stage — no loop start, no step taken, nothing falls or
   breaks. Picking a stage from the menu ends editing and adopts that stage on the next open.
5. A selected group takes one material decision from the popup's shared row.
6. Size caps raised where the stage allows, and bounded where it does not; the vertical cap is the
   frame itself (`docs/tuning.md` has the measurements).

Docs: `docs/adr.md` D49, `docs/level-editor.md` (new "Who holds the pause" and "What the screen
redraws" sections, rewritten size-limit and palette-key tables), `docs/checklist.md` (M29 section),
`docs/browser-testing.md`, `docs/tuning.md` (M29 table).

Deferred, not part of this request:

- The editor's draft on the **first** open of a session is still the saved custom draft rather than the
  shipped stage on screen; adoption currently runs only after a menu stage pick. Making every open
  adopt the loaded stage would change what the existing browser tests assert about the preview
  (`targetsTotal === 1` after placing one bird), so it needs its own decision.
- Digit-key conflict while the menu is open is resolved by precedence, but the palette buttons and menu
  digit buttons look the same; a visible "keys go to the menu" hint is not built.

## Decisions that need the user

- Menu-while-editing: chosen behaviour is **the hold survives** (resume returns to editing, loop
  stays stopped). The alternative — the menu closes the editor and settles the edit — is recorded
  here as the other reading.

## Closing

Written at the end: final outcome, gate results, what was deferred.
