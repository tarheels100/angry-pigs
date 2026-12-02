import type { LevelDef } from './index.ts';
import { GROUND_TOP, barrierWall, bird, hut, tower } from './pieces.ts';

/**
 * Stage 10 — Crown of Static: a fortified citadel beyond a metal screen.
 *
 * The screen is at the target end of the long approach, so shots must stay high across the
 * whole stage and still descend onto the citadel. Glass-legged annexes flank a three-storey,
 * three-column keep. Nine birds occupy ground bays and elevated floors; the six-pig ammo
 * budget rewards bringing structures down instead of picking off single birds.
 */
export const LEVEL_10: LevelDef = {
  name: 'stage-10',
  bounds: { width: 2200, height: 900 },
  cannon: { x: 120, y: 700, maxPull: 90, powerScale: 0.3, ammo: ['heavy', 'bomb', 'cluster', 'heavy', 'bomb', 'basic'] },
  statics: [{ type: 'ground', x: 1100, y: 860, w: 2200, h: 40 }],
  objects: [
    // Indestructible screen: a trajectory obstacle, never a roof over a target.
    ...barrierWall(1240, { courseW: 50, courseH: 70, courses: 4, material: 'metal' }),
    // West annex: a low, glass-legged hut with two ground-floor birds.
    ...hut(1430, { width: 150, height: 220, columns: 'glass', screenHeight: 280 }),
    // Central keep: occupied surfaces at y=636, 452, and 283; roof at y=129.
    ...tower(1760, {
      width: 240, legs: 3, legHeight: 180,
      storeys: [
        { material: 'wood', columns: 3, height: 160 },
        { material: 'glass', columns: 3, height: 145 },
        { material: 'wood', columns: 3, height: 130 },
      ],
    }),
    // East annex: taller and farther away, with wood supports and a glass roof.
    ...hut(2070, { width: 130, height: 260, columns: 'wood', screen: 'stone', screenHeight: 360 }),
  ],
  targets: [
    bird(1400, 20, GROUND_TOP, 'worker'),
    bird(1460, 20, GROUND_TOP, 'runner', 'left'),
    bird(1700, 20, GROUND_TOP, 'broody'),
    bird(1820, 20, GROUND_TOP, 'runner', 'left'),
    bird(1700, 20, 636, 'worker'),
    bird(1820, 20, 452, 'broody', 'left'),
    bird(1700, 20, 283, 'runner'),
    bird(2040, 20, GROUND_TOP, 'worker'),
    bird(2100, 20, GROUND_TOP, 'broody', 'left'),
  ],
  scenery: [
    { kind: 'plinth', x: 120, y: 798, w: 150, h: 84 },
    { kind: 'tree', x: 620, y: 570, w: 120, h: 540 },
    { kind: 'ridge', x: 960, y: 810, w: 540, h: 60 },
  ],
};
