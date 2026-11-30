# Push plan: M30 — editor stage foundations and gesture fixes

- **Work mode:** `autonomous:`
- **Finish line:** the reported editor defects are fixed; the editor, physics, and browser gates are green; the work is committed and pushed.
- **Scope boundary:** level/draft and editor model, level loading, editor wiring, related tests/docs. No shipped-stage rebalance or unrelated UI work.

## Goal and acceptance criteria

1. **Clear is a real clear.** Clearing the editor removes the old bodies from the preview immediately, and closing/playing loads the current draft rather than the previously loaded stage. A targetless editor draft is previewable, while shipped levels still require a target.
2. **The ground has no nearby end.** Shipped and editor ground extends well beyond the playable view; a normal camera view does not expose the ground edge, and bodies continue to collide with the extended ground.
3. **Authoring limits are much larger.** Horizontal and vertical piece/span limits expand substantially beyond the old 2200 x 900 frame without making the loader reject ordinary editor drafts.
4. **Duplicate is one continuous gesture.** Mouse-down creates the copies; holding and moving repositions the copied group; mouse-up commits the final position.
5. **A newly placed bird is varied.** Each editor placement picks one of the supported bird silhouettes and either facing direction at random.

## Ordered steps

- [x] Record the push contract and reproduce the affected paths in the existing editor/model code.
- [x] Add targetless draft preview/play support without weakening shipped-level validation.
- [x] Extend the stage ground and greatly expand authoring limits; measure the effective edge clearance.
- [x] Make duplicate create-on-down and remain draggable through mouse-up.
- [x] Randomize new editor bird silhouette and facing.
- [x] Add headless and browser regression coverage for clear, duplicate drag, bird variation, and expanded ground/limits.
- [x] Update the editor/level-format/ADR/tuning documentation.
- [x] Run `npm run check`, `npm run test:browser`, and `npm run check:determinism`.
- [x] Commit the completed work and push it.

## Gates

- [x] `npm run check`
- [x] `npm run test:browser`
- [x] `npm run check:determinism`

## Resume state

- Branch: `main`
- Starting HEAD: `67a0a46`
- Last green gate: `npm run check`, `npm run test:browser`, `npm run check:determinism` (231 headless, 40 browser, 144 determinism combinations, 0 mismatches)
- Key findings:
  - `preview()` only calls `onPreview` when `validateDraft()` has no errors. `emptyDraft()` has no bird, so Clear leaves the previous loaded level visible and playable.
  - `onClose()` settles the already-loaded level but does not load the final draft, so stale bodies survive Close and Play.
  - Duplicate creates copies on press but clears all drag state, so pointer movement cannot reposition them.
  - Ground statics are exactly 2200 units wide, matching the camera's stage edge.
  - Current authoring maxima are mostly 1200 units wide and 900 units high.

## Running log

- 2026-11-27 — Plan created before code changes. Repository was clean at `67a0a46` on `main`.
- 2026-11-27 — Fixed the stale-preview root cause: targetless editor previews now load through an explicit `allowNoTargets` loader option, and Close and Play loads the final draft definition. Clear now empties the authored piece list; ground and plinth remain implicit stage foundations.
- 2026-11-27 — Added a 36000-unit ground shelf and `WORLD_MAX = 12000 x 3000`; expanded width, height, radius, span, and repeated-piece authoring limits. The normal shipped frame remains 2200 x 900.
- 2026-11-27 — Duplicate now creates on mouse-down and keeps the copied group in drag state until mouse-up. New editor birds choose one of three silhouettes and either facing at random.
- 2026-11-27 — Headless suite: 231 tests, 231 pass. Browser suite: 40 tests, 40 pass. Determinism: 144 combinations, 0 mismatches. Documentation updated in ADR D50, level-editor, level-format, and tuning.
- 2026-11-27 — Committed as `2ccee3a` and pushed `main` to `origin/main`.

## Closing outcome

- All reported editor issues are fixed and covered by headless and browser regressions.
- Gates: `npm run check` green; `npm run test:browser` green (40/40); `npm run check:determinism` green (144 combinations, 0 mismatches).
- Final commit: `2ccee3a` (`M30: fix editor clear, ground, limits, duplicate, and birds`).
- Deferred: none.
