import { createEventBus } from '../src/core/eventBus.ts';
import { createGame } from '../src/game/game.ts';
import { LEVELS, loadLevel } from '../src/levels/index.ts';
import { createPhysicsAdapter } from '../src/physics/adapter.ts';

/** Replay a measured M35 plan and report exactly which bodies each shot destroys.
 * Usage: node scratch/m35-replay.ts 6 90:-15,90:-20  (level index is zero-based)
 */
const levelIndex = Number(process.argv[2] ?? 6);
const shots = (process.argv[3] ?? '90:-15').split(',').map((shot) => {
  const [pull, deg] = shot.split(':').map(Number);
  return { pull: pull!, deg: deg! };
});
const loaded = loadLevel(LEVELS[levelIndex]!);
const original = new Map(loaded.bodies.map((body) => [body.id, { x: body.x, y: body.y }]));
const bus = createEventBus();
const game = createGame({
  level: loaded,
  adapter: createPhysicsAdapter({ width: 2200, height: 900, gravityY: 1, frictionAir: 0.001 }),
  bus,
});
let step = 0;
let shot = 0;
bus.on('destroyed', (event) => {
  const at = original.get(event.id);
  console.log(`  destroyed shot=${shot} step=${step} ${event.id} authored=${at?.x},${at?.y} cause=${event.cause}`);
});
for (const plan of shots) {
  shot++;
  const rad = plan.deg * Math.PI / 180;
  game.beginAim();
  game.dragAim({ x: loaded.cannonOrigin.x - plan.pull * Math.cos(rad), y: loaded.cannonOrigin.y - plan.pull * Math.sin(rad) });
  game.releaseAim();
  console.log(`shot ${shot}: ${plan.pull}@${plan.deg}`);
  for (let i = 0; i < 300 && game.rules.snapshot().phase === 'in_flight'; i++, step++) game.step(1 / 60);
  for (let i = 0; i < 150 && game.rules.snapshot().phase === 'settling'; i++, step++) game.step(1 / 60);
  console.log(`  phase=${game.rules.snapshot().phase} birds=${game.entities.byKind('bird').map((b) => `${b.id}@${Math.round(b.x)},${Math.round(b.y)}`).join(' ')}`);
}
for (let i = 0; i < 600 && ['in_flight', 'settling'].includes(game.rules.snapshot().phase); i++, step++) game.step(1 / 60);
console.log(`final phase=${game.rules.snapshot().phase} score=${game.rules.snapshot().score} stars=${game.rules.snapshot().stars}`);
