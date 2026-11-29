import { createPhysicsAdapter } from '../src/physics/adapter.ts';
import { createEventBus } from '../src/core/eventBus.ts';
import { createGame } from '../src/game/game.ts';
import { loadLevel } from '../src/levels/index.ts';
import { GROUND_TOP } from '../src/levels/pieces.ts';
import { draftToLevelDef, emptyDraft, type Piece } from '../src/levels/draft.ts';

/**
 * Does the settle window rest a tilted beam flat? (M27 question 4.) Physics stores angles in
 * radians and the level format stores degrees, so this prints the body angle back in degrees.
 *
 *   npx esbuild scratch/settle-tilt-probe.ts --bundle --platform=node --format=cjs --outfile=scratch/settle-tilt-probe.cjs
 *   node scratch/settle-tilt-probe.cjs
 */
// Legs stand on the ground (GROUND_TOP 840); the beam rests on their tops; the bird perches on the beam.
const legs: Piece[] = [
  { id: 'leg1', kind: 'block', x: 560, y: GROUND_TOP - 50, w: 24, h: 100, material: 'wood' },
  { id: 'leg2', kind: 'block', x: 760, y: GROUND_TOP - 50, w: 24, h: 100, material: 'wood' },
  { id: 'beam', kind: 'block', x: 660, y: GROUND_TOP - 110, w: 220, h: 20, material: 'wood', angle: 4 },
  { id: 'bird', kind: 'bird', x: 660, y: GROUND_TOP - 120, r: 16, variant: 'worker', facing: 'right' },
];

function run(turn: number, steps: number): string {
  const pieces = [...emptyDraft('tilt probe').pieces, ...legs.map((p) => (p.id === 'beam' ? { ...p, angle: turn } : p))];
  const loaded = loadLevel(draftToLevelDef({ ...emptyDraft('tilt probe'), pieces }));
  const adapter = createPhysicsAdapter({ width: loaded.def.bounds.width, height: loaded.def.bounds.height, gravityY: 1, frictionAir: 0.001 });
  const game = createGame({ level: loaded, adapter, bus: createEventBus() });
  game.loadLevel(loaded, { settle: false });
  game.settle(steps);
  const beam = adapter.snapshot().find((e) => e.kind === 'block' && (e.halfWidth ?? 0) > 60)!;
  const bird = adapter.snapshot().find((e) => e.kind === 'bird')!;
  return `authored ${turn}° → beam ${((beam.angle * 180) / Math.PI).toFixed(1)}° at y ${beam.y.toFixed(0)}, bird at y ${bird.y.toFixed(0)} after ${steps} steps`;
}

for (const turn of [0, 2, 4, 8, 15, 30]) {
  for (const steps of [200, 400]) {
    console.log(run(turn, steps));
  }
}
