# Push plan: M31 — editor stage-dimension controls

- **Work mode:** `scoped:`
- **Finish line:** the level editor exposes working stage-width and stage-height controls; expanding a draft updates its bounds, ground foundation, existing content, preview, and camera framing; regression coverage and documentation are green. The work is committed and pushed.
- **Scope boundary:** draft model, editor UI/wiring, related tests and documentation. No shipped-stage rebalance or unrelated editor redesign.

## Goal and acceptance criteria

1. The editor visibly reports the current stage dimensions and the supported maximum.
2. The Draft section provides width and height controls, and the resize tool exposes the level bounding box with interactive right/bottom/corner handles.
3. Width and height can be expanded from the editor up to 12,000 x 3,000.
4. Expanding height moves the ground, launcher, and existing content together so the authored composition remains intact.
5. Expanding width recenters the ground shelf without moving authored content.
6. The live preview and camera framing reflect the new bounds immediately.
7. Headless, browser, and determinism gates pass.

## Ordered steps

- [x] Record the push contract before implementation.
- [x] Add a draft-model helper for expanding stage dimensions and repositioning foundations/content.
- [x] Add width and height controls to the editor Draft section.
- [x] Draw the level bounding box and support interactive stage resizing with the resize tool.
- [x] Reframe the camera when the dimensions change.
- [x] Add headless and browser regression coverage.
- [x] Update editor, level-format, ADR, and tuning documentation.
- [x] Run `npm run check`, `npm run test:browser`, and `npm run check:determinism`.
- [x] Commit the completed work and push it.

## Gates

- [x] `npm run check`
- [x] `npm run test:browser`
- [x] `npm run check:determinism`

## Resume state

- Branch: `main`
- Starting HEAD: `fce6b63`
- Last green gate: M30 closeout (`npm run check`, 40 browser tests, 144 determinism combinations with 0 mismatches)
- Key findings:
  - `WORLD_MAX` already permits 12,000 x 3,000, but `Draft.bounds` has no editor mutation path.
  - The ground is a foundation at y 860 (surface y 840); increasing the declared height without moving it would leave most of the new bounds below the floor.
  - Preview loads already publish `LevelDef.bounds`, but the editing camera deliberately preserves its framing; an explicit dimension change needs a distinct reframe path.
  - Follow-up design: make the stage bounds visible in the editor and let resize-mode edge/corner handles resize them, alongside explicit dimension buttons for reliable large jumps.

## Running log

- 2026-11-27 — Plan created before implementation; repository clean at `fce6b63`.
- 2026-11-27 — Added `resizeDraftBounds`: height changes translate the launcher, ground, and all pieces together; width changes recentre the ground shelf. The editor now reports dimensions, offers width/height buttons, paints the stage rectangle, and exposes right/bottom/corner resize handles.
- 2026-11-27 — Headless regression covers model composition preservation and button/handle editing; browser regression confirms a real pointer drag changes both the draft and live preview bounds.
- 2026-11-27 — Gates green: `npm run check` (233 headless tests), `npm run test:browser` (41 browser tests), and `npm run check:determinism` (144 combinations, 0 mismatches).
- 2026-11-27 — Committed as `8c1394c` and pushed `main` to `origin/main`.

## Closing outcome

- The editor now shows the stage bounding box and supports both dimension buttons and direct resize-mode manipulation.
- Stage bounds range from 2200 x 900 to 12000 x 3000; resizing preserves the authored composition and updates the live preview and camera.
- Gates: `npm run check` green; `npm run test:browser` green (41/41); `npm run check:determinism` green (144 combinations, 0 mismatches).
- Final commit: `8c1394c` (`M31: add editor stage dimension controls`).
- Deferred: none.
