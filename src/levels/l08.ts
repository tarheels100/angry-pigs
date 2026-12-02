import type { LevelDef } from './index.ts';
import { GROUND_TOP, barrierWall, bird, tower } from './pieces.ts';

/**
 * Stage 08 — Glass Meridian: a stepped skyline with a broad central high-rise.
 *
 * Three independent towers present different support materials and heights. The centre keep
 * uses three columns per storey, so its birds sit in the gaps rather than inside a column.
 * Its upper occupied floor is 552 units above the ground; dropping that floor is the puzzle,
 * not sniping an exposed target.
 */
export const LEVEL_08: LevelDef = {
  name: 'stage-08',
  bounds: { width: 2200, height: 900 },
  cannon: { x: 120, y: 700, maxPull: 90, powerScale: 0.3, ammo: ['bomb', 'heavy', 'cluster', 'heavy', 'basic'] },
  statics: [{ type: 'ground', x: 1100, y: 860, w: 2200, h: 40 }],
  objects: [
    // Left tower: occupied surfaces at y=676 and 522; roof at y=378.
    ...tower(1420, {
      width: 140, legs: 2, legHeight: 140,
      storeys: [
        { material: 'glass', columns: 2, height: 130 },
        { material: 'wood', columns: 2, height: 120 },
      ],
    }),
    // Firebreaks preserve three independent puzzles when a tower becomes a debris heap.
    ...barrierWall(1555, { courseW: 30, courseH: 65, courses: 4, material: 'stone' }),
    // Centre high-rise: occupied surfaces at y=636, 452, and 288; roof at y=144.
    ...tower(1730, {
      width: 210, legs: 3, legHeight: 180,
      storeys: [
        { material: 'wood', columns: 3, height: 160 },
        { material: 'glass', columns: 3, height: 140 },
        { material: 'wood', columns: 3, height: 120 },
      ],
    }),
    ...barrierWall(1905, { courseW: 30, courseH: 65, courses: 4, material: 'stone' }),
    // Right tower: occupied surfaces at y=656 and 492; roof at y=358.
    ...tower(2040, {
      width: 140, legs: 2, legHeight: 160,
      storeys: [
        { material: 'glass', columns: 2, height: 140 },
        { material: 'wood', columns: 2, height: 110 },
      ],
    }),
  ],
  targets: [
    bird(1420, 20, GROUND_TOP, 'worker'),
    bird(1420, 20, 676, 'runner', 'left'),
    bird(1675, 20, GROUND_TOP, 'broody'),
    bird(1785, 20, 636, 'worker', 'left'),
    bird(1675, 20, 452, 'runner'),
    bird(1785, 20, 288, 'broody', 'left'),
    bird(2040, 20, 656, 'worker'),
    bird(2040, 20, 492, 'runner', 'left'),
  ],
  scenery: [
    { kind: 'plinth', x: 120, y: 798, w: 150, h: 84 },
    { kind: 'tree', x: 720, y: 570, w: 120, h: 540 },
    { kind: 'ridge', x: 1050, y: 805, w: 700, h: 70 },
  ],
};
