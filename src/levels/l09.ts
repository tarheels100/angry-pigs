import type { LevelDef } from './index.ts';
import { GROUND_TOP, bird, bridge, standing, tower } from './pieces.ts';

/**
 * Stage 09 — Broken Causeway: two tall gatehouses and a high, fragile span.
 *
 * The glass deck is carried 360 units above two birds. Its two slender piers are tempting
 * targets, while the gatehouses need separate collapses. Nothing occupies the first 1280
 * units after the launcher, making every shot a genuinely long-range arc.
 */
export const LEVEL_09: LevelDef = {
  name: 'stage-09',
  bounds: { width: 2200, height: 900 },
  cannon: { x: 120, y: 700, maxPull: 90, powerScale: 0.3, ammo: ['cluster', 'heavy', 'bomb', 'basic', 'heavy'] },
  statics: [{ type: 'ground', x: 1100, y: 860, w: 2200, h: 40 }],
  objects: [
    // West gatehouse: occupied surfaces at y=636 and 462; roof at y=308.
    ...tower(1400, {
      width: 150, legs: 2, legHeight: 180,
      storeys: [
        { material: 'wood', columns: 2, height: 150 },
        { material: 'glass', columns: 2, height: 130 },
      ],
    }),
    // Low firebreaks stop rolling debris without closing the high arcs onto the deck.
    standing(1525, 'stone', 30, 180),
    // The causeway: deck underside y=480, with two birds on the ground beneath it.
    ...bridge(1560, 1880, { height: 360, piers: 2, material: 'wood', deck: 'glass' }),
    standing(1910, 'stone', 30, 180),
    // East gatehouse: occupied surfaces at y=616 and 432; roof at y=268.
    ...tower(2020, {
      width: 150, legs: 2, legHeight: 200,
      storeys: [
        { material: 'glass', columns: 2, height: 160 },
        { material: 'wood', columns: 2, height: 140 },
      ],
    }),
  ],
  targets: [
    bird(1400, 20, GROUND_TOP, 'runner'),
    bird(1400, 20, 636, 'worker', 'left'),
    bird(1650, 20, GROUND_TOP, 'broody'),
    bird(1780, 20, GROUND_TOP, 'runner', 'left'),
    bird(2020, 20, GROUND_TOP, 'worker'),
    bird(2020, 20, 616, 'broody', 'left'),
  ],
  scenery: [
    { kind: 'plinth', x: 120, y: 798, w: 150, h: 84 },
    { kind: 'tree', x: 640, y: 560, w: 130, h: 560 },
    { kind: 'ridge', x: 1050, y: 810, w: 620, h: 60 },
  ],
};
