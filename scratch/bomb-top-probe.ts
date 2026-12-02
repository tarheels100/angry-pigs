import { createPhysicsAdapter } from '../src/physics/adapter.ts';
import { loadLevel, type LevelDef } from '../src/levels/index.ts';
import { GROUND_TOP, bird } from '../src/levels/pieces.ts';

/**
 * Direct blast probe: detonate a bomb exactly on TOP of a long horizontal glass bar
 * carried by three vertical wooden bars; measure what happens to each body.
 *   npx esbuild scratch/bomb-top-probe.ts --bundle --platform=node --format=cjs --outfile=scratch/bomb-top-probe.cjs && node scratch/bomb-top-probe.cjs
 */
const DT = 1 / 60;

const LEVEL: LevelDef = {
  name: 'bomb-top-probe',
  bounds: { width: 2200, height: 900 },
  cannon: { x: 120, y: 700, maxPull: 90, powerScale: 0.3, ammo: ['basic'] },
  statics: [{ type: 'ground', x: 1100, y: 860, w: 2200, h: 40 }],
  objects: [
    { type: 'block', material: 'wood', x: 760, y: GROUND_TOP - 110, w: 30, h: 220 },
    { type: 'block', material: 'wood', x: 920, y: GROUND_TOP - 110, w: 30, h: 220 },
    { type: 'block', material: 'wood', x: 1080, y: GROUND_TOP - 110, w: 30, h: 220 },
    { type: 'block', material: 'glass', x: 920, y: GROUND_TOP - 220 - 12, w: 500, h: 24 },
  ],
  targets: [bird(1500, 20, GROUND_TOP)],
};

const loaded = loadLevel(LEVEL);
const adapter = createPhysicsAdapter({ width: 2200, height: 900, gravityY: 1, frictionAir: 0.001 });
for (const body of loaded.bodies) adapter.addBody(body);
for (let i = 0; i < 240; i++) adapter.step(DT);

const start = new Map<string, { x: number; y: number }>();
for (const e of adapter.snapshot()) {
  if (e.kind === 'block' || e.kind === 'bird') start.set(e.id, { x: e.x, y: e.y });
}
const glass = adapter.snapshot().find((e) => e.material === 'glass')!;
console.log(`glass bar centre before blast: x=${glass.x.toFixed(1)} y=${glass.y.toFixed(1)} hp=${glass.health.toFixed(1)}/${glass.healthMax!.toFixed(1)}`);
for (const e of adapter.snapshot()) console.log(`  ${e.id} ${e.material} @${e.x.toFixed(1)},${e.y.toFixed(1)} mass~? hp=${e.health?.toFixed(1)}/${e.healthMax?.toFixed(1)}`);

// Bomb spec (pigs.ts) with game scales IMPULSE_SCALE=2, DAMAGE_SCALE=0.3.
adapter.explode({ x: glass.x, y: glass.y - 12 }, { radius: 130, impulse: 9 * 2, damage: 14 * 0.3 });

let peak = new Map<string, number>();
for (let i = 0; i < 180; i++) {
  adapter.step(DT);
  for (const e of adapter.snapshot()) {
    const sp = Math.hypot(e.vx ?? 0, e.vy ?? 0);
    if (sp > (peak.get(e.id) ?? 0)) peak.set(e.id, sp);
  }
}

const after = adapter.snapshot();
for (const [id, s0] of start) {
  const e = after.find((x) => x.id === id);
  if (!e) {
    console.log(`${id} DESTROYED by the blast`);
    continue;
  }
  const moved = Math.hypot(e.x - s0.x, e.y - s0.y);
  console.log(`${e.id} ${e.material} hp=${e.health.toFixed(1)}/${e.healthMax!.toFixed(1)} moved=${moved.toFixed(1)} peakSpeed=${(peak.get(id) ?? 0).toFixed(2)}`);
}
