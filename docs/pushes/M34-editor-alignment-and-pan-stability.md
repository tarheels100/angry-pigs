# Push plan: M34 — exact editor alignment and stable gameplay panning

- **Work mode:** `autonomous:`
- **Finish line:** the editor crosshair is exactly aligned with the mouse under fractional CSS sizes and device-pixel ratios; gameplay camera panning is one-to-one, immediate, stable, and never fires the launcher; all gates are green; work is committed and pushed.
- **Scope boundary:** renderer/viewport sizing, camera pointer routing, editor/input tests, related docs. No gameplay rules or shipped-stage changes.

## Goal and acceptance criteria

1. The editor crosshair and mouse occupy the same CSS pixel at every horizontal position, including fractional canvas widths and high/fractional DPRs.
2. The horizontal error does not change direction when the renderer scale correction is applied.
3. A gameplay drag away from the launcher pans exactly with the pointer, one screen pixel for one screen pixel.
4. Panning does not drift, accelerate, oscillate, or get overwritten by the camera-follow loop.
5. A gameplay drag near the launcher still aims and fires normally.
6. Headless, browser, and determinism gates pass.

## Ordered steps

- [x] Record the push contract and inspect renderer CSS sizing, DPR rounding, and camera follow/pan behaviour.
- [ ] Measure fractional CSS viewport dimensions and backing/CSS ratios.
- [ ] Make renderer, camera, and pointer input share one exact CSS viewport geometry.
- [ ] Replace follow-driven gameplay panning with incremental one-to-one camera panning.
- [ ] Prevent the camera-follow loop from overriding manual panning.
- [ ] Add browser regression coverage for alignment and pan stability at multiple sizes/DPRs.
- [ ] Update ADR, editor/gameplay docs, tuning, and push records.
- [ ] Run `npm run check`, `npm run test:browser`, and `npm run check:determinism`.
- [ ] Commit the completed work and push it.

## Gates

- [ ] `npm run check`
- [ ] `npm run test:browser`
- [ ] `npm run check:determinism`

## Resume state

- Branch: `main`
- Starting HEAD: `5a89dc3`
- Last green gate: M33 closeout (236 headless tests, 45 browser tests, 144 determinism combinations with 0 mismatches)
- Key findings:
  - The renderer used `canvas.clientWidth/clientHeight` (integer-rounded layout dimensions), while pointer events use `getBoundingClientRect()` (fractional CSS dimensions). At fractional sizes the camera centre and pointer origin disagreed.
  - M33 changed the backing scale to actual backing/CSS, correcting the old nominal-DPR error but introducing the opposite small error because the viewport width was still rounded before that ratio was calculated.
  - Gameplay panning was implemented through a follow target. Each pointer event sampled the camera's already-moving position as its new base, and the follow loop then interpolated toward that base, causing drift, acceleration, and oscillation.
  - The camera follow loop also owns projectile tracking and must not overwrite a manual gameplay pan.

## Running log

- 2026-11-27 — Plan created before code changes; repository clean at `5a89dc3`.
