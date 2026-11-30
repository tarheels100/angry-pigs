# Push plan: M32 — editor preview refresh and pointer alignment

- **Work mode:** `autonomous:`
- **Finish line:** the editor crosshair aligns with the mouse at every horizontal canvas position, and **Load saved** immediately replaces the rendered preview so the loaded draft is editable; regression coverage and documentation are green; work is committed and pushed.
- **Scope boundary:** editor model/UI, editor pointer/render wiring, related tests/docs. No gameplay or shipped-stage rebalance.

## Goal and acceptance criteria

1. The editor crosshair is drawn at the mouse pointer, with the mapping correct across the full canvas width—not merely near its centre.
2. The horizontal error does not vary with distance from the stage's left edge.
3. Loading a saved draft immediately replaces the loaded game/preview, not just the editor's piece list.
4. A loaded draft is selectable and editable before closing and reopening the editor.
5. Headless, browser, and determinism gates pass.

## Ordered steps

- [x] Record the push contract and reproduce the two editor paths.
- [x] Measure the pointer-to-crosshair mapping at multiple horizontal positions.
- [x] Correct the pointer/render coordinate contract.
- [x] Make Load saved preview the loaded draft immediately.
- [x] Add headless and browser regression coverage.
- [x] Update editor, ADR, and tuning documentation.
- [x] Run `npm run check`, `npm run test:browser`, and `npm run check:determinism`.
- [x] Commit the completed work and push it.

## Gates

- [x] `npm run check`
- [x] `npm run test:browser`
- [x] `npm run check:determinism`

## Resume state

- Branch: `main`
- Starting HEAD: `489f9c7`
- Last green gate: M31 closeout (233 headless tests, 41 browser tests, 144 determinism combinations with 0 mismatches)
- Key findings:
  - The canvas is CSS-sized independently of its backing store; pointer coordinates are CSS pixels relative to `getBoundingClientRect()`, while renderer transforms use `renderer.viewport()` CSS dimensions plus camera shake.
  - `editorPoint()` currently subtracts camera shake before calling `camera.screenToWorld()`, while the editor overlay is painted inside the same shaken renderer transform. This can invert the correction and create a position-dependent offset.
  - **Load saved** assigns the draft and calls `render()` only. It never calls `preview()`, so the running game keeps the old level until another preview load occurs.

## Running log

- 2026-11-27 — Plan created before code changes; repository clean at `489f9c7`.
- 2026-11-27 — Root cause confirmed: hover clamped the crosshair to the draft bounds. With the view panned, the crosshair stuck to the stage's left edge and its horizontal error grew with distance from that edge. Hover now preserves the raw pointer position.
- 2026-11-27 — **Load saved** now previews the saved `LevelDef` immediately, clears active gesture state, and reframes when the saved bounds differ. Browser coverage verifies both the rendered stage and immediate selectability.
- 2026-11-27 — Browser alignment coverage pans the stage left edge into the canvas and samples the crosshair at five horizontal positions, including outside the stage rectangle.
- 2026-11-27 — Gates green: `npm run check` (235 headless tests), `npm run test:browser` (43 browser tests), and `npm run check:determinism` (144 combinations, 0 mismatches).
- 2026-11-27 — Committed as `93fb346` and pushed `main` to `origin/main`.

## Closing outcome

- The editor crosshair uses the raw hover position and remains aligned with the mouse across the canvas, including beyond the stage's left and right edges.
- **Load saved** immediately previews the saved draft and leaves its objects selectable/editable.
- Gates: `npm run check` green; `npm run test:browser` green (43/43); `npm run check:determinism` green (144 combinations, 0 mismatches).
- Final commit: `93fb346` (`M32: align editor pointer and refresh saved drafts`).
- Deferred: none.
