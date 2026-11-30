# Push plan: M33 — editor lifecycle and gameplay panning

- **Work mode:** `autonomous:`
- **Finish line:** the editor crosshair is exactly aligned with the mouse under the affected DPR/layout conditions; opening the editor adopts the currently loaded level; edit mode can be exited from the HUD button, `E`, or a panel close button; gameplay drags away from the launcher pan the camera while only launcher-near presses aim; all gates are green; work is committed and pushed.
- **Scope boundary:** editor lifecycle/overlay/input wiring, gameplay pointer routing, camera behaviour, related tests/docs. No shipped-stage rebalance or gameplay rules changes.

## Goal and acceptance criteria

1. The editor crosshair is painted at the mouse position, with zero systematic horizontal error across the canvas and at non-integer/high DPR.
2. Opening the editor after the title-screen Resume path adopts the loaded first stage, matching the explicit “click stage 1” path.
3. The HUD edit button toggles edit mode; `E` closes an open editor; an `×` button closes the editor panel.
4. A gameplay press near the launcher/pig starts an aim gesture.
5. A gameplay press away from the launcher starts a camera pan and does not spend ammo.
6. Headless, browser, and determinism gates pass.

## Ordered steps

- [x] Record the push contract and inspect editor lifecycle, pointer routing, camera transforms, and HUD controls.
- [x] Measure the actual painted crosshair at multiple x positions and DPRs.
- [x] Correct the pointer/render alignment contract and restore stage-bound clamping for authored coordinates.
- [x] Make editor opening adopt the currently loaded level.
- [x] Add edit-mode toggle/close entry points.
- [x] Route gameplay input between launcher aiming and camera panning.
- [x] Add headless and browser regression coverage.
- [x] Update editor, gameplay, ADR, and tuning documentation.
- [x] Run `npm run check`, `npm run test:browser`, and `npm run check:determinism`.
- [x] Commit the completed work and push it.

## Gates

- [x] `npm run check`
- [x] `npm run test:browser`
- [x] `npm run check:determinism`

## Resume state

- Branch: `main`
- Starting HEAD: `bd4a5ac`
- Last green gate: M32 closeout (235 headless tests, 43 browser tests, 144 determinism combinations with 0 mismatches)
- Key findings:
  - The M32 browser assertion compared camera coordinates, not the actual painted pixels; it could pass while the visible crosshair was displaced.
  - `pointerHover` must remain raw for the cursor annotation, while authored placements retain their own stage-bound clamping.
  - `openEditor()` adopts a stage only through `adoptOnOpen`; the title-screen Resume path leaves that unset, so the editor starts from its empty initial draft.
  - `E` and the HUD edit button only open; neither toggles/closes. The panel has no close control.
  - Every gameplay left press currently calls `game.beginAim()`, so dragging anywhere aims and releases a shot.
  - Camera `follow(null, dt)` recentres every frame, so gameplay panning needs an explicit manual-pan state.

## Running log

- 2026-11-27 — Plan created before code changes; repository clean at `bd4a5ac`.
- 2026-11-27 — Pixel-level probing found the renderer used nominal DPR rather than the rounded backing-store's actual scale. The error was proportional to canvas x, exactly matching the report. The renderer now uses actual backing/CSS ratios.
- 2026-11-27 — Editor opening adopts `game.level.def`; `E`, the HUD edit button, and a new panel `×` exit edit mode through the final-draft load path.
- 2026-11-27 — Gameplay presses within 90 CSS px of the launcher/pig aim; presses elsewhere pan the camera without spending ammo. Manual pan focus survives the camera follow loop and resets on level load/win.
- 2026-11-27 — Browser coverage verifies Resume → Edit populates the first stage, all three exit paths work, the painted crosshair is aligned, and an away-from-launcher drag pans without firing.
- 2026-11-27 — Gates green: `npm run check` (236 headless tests), `npm run test:browser` (45 browser tests), and `npm run check:determinism` (144 combinations, 0 mismatches).
- 2026-11-27 — Committed as `841b84f` and pushed `main` to `origin/main`.

## Closing outcome

- The editor crosshair uses the renderer's actual backing/CSS scale and no longer drifts toward the canvas's right edge.
- Resume → Edit adopts the loaded first stage and shows its pieces.
- Edit mode exits through the HUD toggle, `E`, or the panel `×`.
- Gameplay aiming is limited to the launcher/pig area; elsewhere dragging pans without firing.
- Gates: `npm run check` green; `npm run test:browser` green (45/45); `npm run check:determinism` green (144 combinations, 0 mismatches).
- Final commit: `841b84f` (`M33: fix editor lifecycle alignment and gameplay panning`).
- Deferred: none.
