import type { LevelDef } from './index.ts';
import { GROUND_TOP, barrierWall, bird, tower } from './pieces.ts';

/**
 * Stage 07 — Distant Thunder: two unequal keeps at the far end of a long, empty approach.
 *
 * The nearest bird is 1330 units from the launcher. Each keep has three occupied storeys;
 * breaking a lower support can therefore clear several birds in one collapse. The keeps are
 * separated by more than the 130-unit blast radius, so one explosion cannot solve both.
 */
export const LEVEL_07: LevelDef = {
  name: 'stage-07',
  bounds: { width: 2200, height: 900 },
  cannon: { x: 120, y: 700, maxPull: 90, powerScale: 0.3, ammo: ['heavy', 'bomb', 'cluster', 'basic', 'heavy'] },
  statics: [{ type: 'ground', x: 1100, y: 860, w: 2200, h: 40 }],
  objects: [
    // Left keep: occupied surfaces at y=646, 482, and 338; roof at y=204.
    ...tower(1450, {
      width: 180, legs: 2, legHeight: 170,
      storeys: [
        { material: 'glass', columns: 2, height: 140 },
        { material: 'wood', columns: 2, height: 120 },
        { material: 'glass', columns: 2, height: 110 },
      ],
    }),
    // A stone firebreak stops a low through-shot or ground debris from solving both keeps.
    ...barrierWall(1690, { courseW: 40, courseH: 70, courses: 4, material: 'stone' }),
    // Right keep: occupied surfaces at y=626, 452, and 298; roof at y=154.
    ...tower(1930, {
      width: 190, legs: 2, legHeight: 190,
      storeys: [
        { material: 'wood', columns: 2, height: 150 },
        { material: 'glass', columns: 3, height: 130 },
        { material: 'wood', columns: 2, height: 120 },
      ],
    }),
  ],
  targets: [
    bird(1450, 20, GROUND_TOP, 'runner'),
    bird(1450, 20, 646, 'worker', 'left'),
    bird(1450, 20, 482, 'broody'),
    bird(1450, 20, 338, 'runner', 'left'),
    bird(1930, 20, GROUND_TOP, 'worker'),
    bird(1877.5, 20, 626, 'broody', 'left'),
    bird(1877.5, 20, 452, 'runner'),
  ],
  scenery: [
    { kind: 'plinth', x: 120, y: 798, w: 150, h: 84 },
    { kind: 'tree', x: 600, y: 590, w: 110, h: 500 },
    { kind: 'ridge', x: 1080, y: 810, w: 600, h: 60 },
  ],
};
