import { createPhysicsAdapter } from '../src/physics/adapter.ts';
import { createEventBus } from '../src/core/eventBus.ts';
import { createGame } from '../src/game/game.ts';
import { loadLevel, WORLD } from '../src/levels/index.ts';
import { GROUND_TOP } from '../src/levels/pieces.ts';
import { draftToLevelDef, emptyDraft, type Piece } from '../src/levels/draft.ts';

/**
 * Do the M29 size maxima settle without tunnelling or exploding? (docs/pushes/M29 … step 7.)
 * Each case authors the largest legal body in the air, then runs the settle window the editor's
 * "settle" button uses, and reports where it ended up and whether anything stayed finite.
 *
 *   node scratch/big-size-probe.ts
 */
// The caps in src/levels/draft.ts, spelled here because they are module-private.
const BLOCK_MAX = 1200;
const STAGE_HEIGHT = WORLD.height;
const SPAN_MAX = WORLD.width;
const VERTICAL_MAX = GROUND_TOP - 60;

function run(label: string, pieces: Piece[], steps: number): void {
  console.log(describe(label, pieces, steps));
}

function describe(label: string, pieces: Piece[], steps: number): string {
  const loaded = loadLevel(draftToLevelDef({ ...emptyDraft('big size probe'), pieces }));
  const adapter = createPhysicsAdapter({ width: loaded.def.bounds.width, height: loaded.def.bounds.height, gravityY: 1, frictionAir: 0.001 });
  const game = createGame({ level: loaded, adapter, bus: createEventBus() });
  game.loadLevel(loaded, { settle: false });
  game.settle(steps);
  const snap = adapter.snapshot();
  const big = snap.filter((e) => (e.halfWidth ?? 0) * 2 >= 400);
  const birds = snap.filter((e) => e.kind === 'bird');
  const worst = snap.find((e) => !Number.isFinite(e.x) || !Number.isFinite(e.y));
  const sunk = big.map((e) => `${e.kind} ${Math.round((e.halfWidth ?? 0) * 2)}x${Math.round((e.halfHeight ?? 0) * 2)} at y ${Math.round(e.y)}`);
  return `${label} (${steps} steps): ${sunk.join(', ')}; pigs standing ${birds.filter((b) => !b.destroyed).length}/${birds.length}; ${worst ? 'NON-FINITE BODY' : 'all positions finite'}`;
}

const base: Piece[] = [
  { id: 'ground', kind: 'static', x: 1100, y: GROUND_TOP + 20, w: SPAN_MAX, h: 40, type: 'ground' },
  { id: 'bird', kind: 'bird', x: 1100, y: GROUND_TOP - 16, r: 16, variant: 'worker', facing: 'right' },
];

// A block at the width cap and the centred-height cap, dropped from the top of the frame.
run('block 1200x900 dropped', [...base, { id: 'slab', kind: 'block', x: 1100, y: 300, w: BLOCK_MAX, h: STAGE_HEIGHT, material: 'metal' }], 200);

// A beam at the width cap resting on two columns at the tallest height that stands on the floor.
run(
  'beam 1200x20 on 40x780 columns',
  [
    ...base,
    { id: 'leg1', kind: 'block', x: 520, y: GROUND_TOP - VERTICAL_MAX / 2, w: 40, h: VERTICAL_MAX, material: 'wood' },
    { id: 'leg2', kind: 'block', x: 1680, y: GROUND_TOP - VERTICAL_MAX / 2, w: 40, h: VERTICAL_MAX, material: 'wood' },
    { id: 'beam', kind: 'block', x: 1100, y: GROUND_TOP - VERTICAL_MAX, w: BLOCK_MAX, h: 20, material: 'wood' },
  ],
  240,
);

// A beam at the span maximum, authored in the air, with a bird underneath it.
run(
  'beam 2200x30 in the air',
  [...base, { id: 'deck', kind: 'block', x: 1100, y: 420, w: SPAN_MAX, h: 30, material: 'glass' }],
  240,
);
