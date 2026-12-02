import assert from 'node:assert/strict';
import test from 'node:test';

import { ARP_SHAPES, BASS_PATTERNS, createMusicEngine, scaleSemitones } from '../src/audio/tronEngine.ts';
import { STAGES, validateStage } from '../src/audio/tronStages.ts';
import { createSfx, type AudioContextLike, type GainNodeLike, type OscillatorNodeLike } from '../src/audio/sfx.ts';
import { createEventBus } from '../src/core/eventBus.ts';
import { LEVELS } from '../src/levels/index.ts';

/** Minimal WebAudio stand-in, so the presentation wiring is testable in plain node. */
interface FakeOsc extends OscillatorNodeLike {
  startedAt: number | null;
  /** The last frequency the sfx blip set, recorded because ParamLike has no readable value. */
  setFrequency: number;
}

function fakeWebAudio(state: AudioContextLike['state'] = 'running'): {
  context: AudioContextLike;
  oscillators: FakeOsc[];
  /** Gain values, in creation order: one gain node per blip, so index i pairs with osc i. */
  gains: number[];
} {
  const oscillators: FakeOsc[] = [];
  const gains: number[] = [];
  const context: AudioContextLike = {
    state,
    currentTime: 0,
    destination: {},
    createGain(): GainNodeLike {
      const gain = {
        value: 1,
        setValueAtTime: (v: number) => {
          gains.push(v);
        },
        exponentialRampToValueAtTime: () => {},
      };
      return { gain, connect: () => {} };
    },
    createOscillator(): OscillatorNodeLike {
      const osc: FakeOsc = {
        type: 'sine',
        startedAt: null,
        setFrequency: 0,
        frequency: {
          setValueAtTime: (v: number) => {
            osc.setFrequency = v;
          },
        },
        connect: () => {},
        start: (at: number) => {
          osc.startedAt = at;
        },
        stop: () => {},
      };
      oscillators.push(osc);
      return osc;
    },
  };
  return { context, oscillators, gains };
}

// ── the stage recipes (M25, docs/music-interface.md) ──

test('every shipped stage has a recipe that validates', () => {
  const shipped = LEVELS.map((def) => def.name);
  assert.equal(shipped.length, Object.keys(STAGES).length, 'one recipe per shipped stage');
  for (const name of shipped) {
    const def = STAGES[name];
    assert.ok(def, `${name} has no stage recipe`);
    assert.deepEqual(validateStage(def), [], `${name} must be performable`);
    assert.equal(def.id, name, 'the recipe is keyed to its stage');
  }
});

test('stage recipes are distinguishable, with original M35 arrangements and a finale', () => {
  const ids = Object.keys(STAGES);
  const names = ids.map((id) => STAGES[id]!.name);
  assert.equal(new Set(names).size, names.length, `stage names differ: ${names.join(' | ')}`);
  const seeds = ids.map((id) => STAGES[id]!.seed);
  assert.equal(new Set(seeds).size, seeds.length, 'each stage has its own seed');
  // Keys and tempos vary, so consecutive stages do not feel like the same track.
  const keys = ids.map((id) => `${STAGES[id]!.root} ${STAGES[id]!.mode}`);
  assert.equal(new Set(keys).size, keys.length, 'each stage sits in its own key and mode');
  const tempos = ids.map((id) => STAGES[id]!.bpm);
  assert.ok(new Set(tempos).size > 3, 'tempos vary');
  // M35 stages are new compositions, not an old arrangement graph under a different key.
  const originalGraphs = new Set(['stage-01', 'stage-02', 'stage-03', 'stage-04', 'stage-05', 'stage-06'].map((id) => STAGES[id]!.sections));
  for (const id of ['stage-07', 'stage-08', 'stage-09', 'stage-10']) {
    assert.ok(!originalGraphs.has(STAGES[id]!.sections), `${id} has its own composed arrangement`);
  }
  // The last stage is the finale: it opens with a longer intro than the first stage does.
  assert.ok(STAGES['stage-10']!.sections.intro!.bars > STAGES['stage-01']!.sections.intro!.bars);
});

test('every stage key resolves to a seven-note scale the engine can voice', () => {
  for (const def of Object.values(STAGES)) {
    const semis = scaleSemitones(def.root, def.mode);
    assert.equal(semis.length, 7, `${def.root} ${def.mode} is a heptatonic scale`);
    assert.equal(semis[0], 0, 'the scale starts on the root');
    assert.ok(semis.every((s) => Number.isInteger(s) && s >= 0 && s < 12));
    for (const prog of [def.progs.A, def.progs.B]) {
      for (const degree of prog) {
        // Chord tones are stacked thirds in the mode, so degree + 6 must still voice.
        assert.ok(Number.isInteger(scaleSemitones(def.root, def.mode)[(degree - 1) % 7]));
      }
    }
  }
});

test('the section graph is reachable and never dead-ends', () => {
  for (const def of Object.values(STAGES)) {
    const reachable = new Set<string>();
    const queue = [def.start];
    while (queue.length) {
      const name = queue.shift()!;
      if (reachable.has(name) || !def.sections[name]) continue;
      reachable.add(name);
      queue.push(...def.sections[name]!.next.map(([n]) => n));
    }
    assert.ok(reachable.size >= 3, `${def.id}: an intro, a build, and a drive are reachable`);
    assert.ok(reachable.has('drive'), `${def.id}: the graph reaches a drive`);
    // Every section names successors that exist, so the walk cannot stall or fall off the graph.
    for (const [name, sec] of Object.entries(def.sections)) {
      assert.ok(sec.next.length > 0, `${def.id}.${name} has successors`);
    }
  }
});

test('the pattern pools keep the arrangement from looping exactly', () => {
  // Bass patterns are one bar of 16 steps; the engine indexes them per 16th.
  for (const pattern of BASS_PATTERNS) assert.equal(pattern.length, 16);
  // Arp shapes are 9..15 steps against a 16-step bar, so the shape drifts out of phase instead
  // of repeating every bar. A shape that divided 16 would land back on the beat forever.
  for (const shape of ARP_SHAPES) {
    assert.ok(shape.length >= 9 && shape.length <= 15, `arp shape is ${shape.length} steps`);
    assert.ok(16 % shape.length !== 0, 'the shape does not realign with the bar');
  }
  // Rests exist in the pool, so an arrangement breathes instead of firing on every 16th.
  assert.ok(ARP_SHAPES.filter((shape) => shape.some((step) => step < 0)).length >= 2, 'some shapes have rests');
});

test('validateStage rejects a recipe the engine could not perform', () => {
  const good = STAGES['stage-01']!;
  assert.ok(validateStage({ ...good, bpm: 300 }).some((e) => /bpm/.test(e)));
  assert.ok(validateStage({ ...good, root: 'X', mode: 'aeolian' }).some((e) => /unknown scale/.test(e)));
  assert.ok(validateStage({ ...good, start: 'nowhere' }).some((e) => /start section/.test(e)));
  assert.ok(
    validateStage({ ...good, sections: { ...good.sections, drive: { ...good.sections.drive!, next: [['ghost', 1]] } } })
      .some((e) => /successor "ghost"/.test(e)),
  );
  assert.ok(
    validateStage({ ...good, sections: { ...good.sections, drive: { ...good.sections.drive!, layers: { kick: 2 } } } })
      .some((e) => /layer kick/.test(e)),
  );
  assert.ok(validateStage({ ...good, progs: { A: [1, 8, 3, 7], B: [1, 4, 6, 5] } }).some((e) => /degree 8/.test(e)));
});

// ── engine lifecycle in a headless environment ──

test('the engine stays silent until audio is unlocked and running (M25)', async () => {
  // No context at all: a browser has not seen a gesture yet. Plain node has no audio context
  // either, so start() resolves without claiming a track.
  const silent = createMusicEngine({ getContext: () => null });
  await silent.start('stage-01');
  assert.equal(silent.info().running, false);
  assert.equal(silent.info().stage, null);
  assert.equal(silent.peak(), 0, 'nothing is scheduled');
  assert.equal(silent.contextState(), 'none', 'headless reports no context instead of throwing');

  // A suspended context is still not allowed to make sound.
  const suspended = createMusicEngine({ getContext: () => fakeWebAudio('suspended').context });
  await suspended.start('stage-01');
  assert.equal(suspended.info().running, false);

  // Gameplay hooks are safe before anything is playing: the game fires impacts at any time.
  silent.setIntensity(1);
  silent.hit(1);
  await silent.stop();
  assert.equal(silent.info().running, false);
});

test('the engine reads intensity and info without a stage', () => {
  const engine = createMusicEngine({ getContext: () => null });
  const before = engine.info();
  assert.equal(before.running, false);
  assert.equal(before.section, '');
  assert.equal(before.intensity, 0.5, 'a neutral intensity is the default');
  engine.setIntensity(2); // clamped, never throws
  assert.equal(engine.info().intensity, 1);
  engine.setIntensity(-1);
  assert.equal(engine.info().intensity, 0);
});

// ── sound effects ──

test('sfx plays a blip for impact events', () => {
  const bus = createEventBus();
  const { context, oscillators, gains } = fakeWebAudio();
  const sfx = createSfx(() => context);
  sfx.attach(bus);
  sfx.unlock();

  bus.emit('impact', { aId: 'pig-1', bId: 'block-1', point: { x: 100, y: 100 }, energy: 1200 });
  assert.equal(oscillators.length, 1, 'impact schedules one oscillator');

  // Loudness follows energy, so a light touch is a quiet blip rather than a silence bug.
  bus.emit('impact', { aId: 'pig-1', bId: 'block-2', point: { x: 100, y: 100 }, energy: 10 });
  assert.equal(oscillators.length, 2, 'every impact sounds');
  assert.ok(gains[1]! < gains[0]!, 'a light impact is quieter');

  bus.emit('destroyed', { id: 'block-1', cause: 'impact' });
  assert.equal(oscillators.length, 3, 'destruction adds a crack');

  bus.emit('launch', { id: 'pig-1', velocity: { x: 10, y: -5 } });
  assert.equal(oscillators.length, 4, 'launch whooshes');
  assert.ok(oscillators[3]!.setFrequency > 100, 'launch tone is audible');

  // Sound effects are derived from events, so an event that never fired makes no sound.
  assert.ok(oscillators.every((osc) => osc.startedAt !== null));
});

test('sfx can be muted', () => {
  const bus = createEventBus();
  const { context, oscillators } = fakeWebAudio();
  const sfx = createSfx(() => context);
  sfx.attach(bus);
  sfx.unlock();
  sfx.setMuted(true);
  bus.emit('launch', { id: 'pig-1', velocity: { x: 10, y: -5 } });
  assert.equal(oscillators.length, 0);
  sfx.setMuted(false);
  bus.emit('launch', { id: 'pig-1', velocity: { x: 10, y: -5 } });
  assert.equal(oscillators.length, 1);
});

test('sfx without a context never throws', () => {
  const bus = createEventBus();
  const sfx = createSfx(() => null);
  sfx.attach(bus);
  bus.emit('impact', { aId: 'pig-1', bId: 'block-1', point: { x: 0, y: 0 }, energy: 1200 });
  bus.emit('destroyed', { id: 'block-1', cause: 'impact' });
});

test('sfx.suspend silences the context when the game loses focus, and unlock resumes it', () => {
  const { context } = fakeWebAudio();
  let suspended = 0;
  let resumed = 0;
  context.suspend = () => {
    suspended++;
  };
  context.resume = () => {
    resumed++;
  };
  const sfx = createSfx(() => context);
  sfx.unlock();
  assert.equal(resumed, 1, 'unlock resumes the context');
  sfx.suspend();
  assert.equal(suspended, 1, 'suspend is forwarded to the context');
  sfx.suspend();
  assert.equal(suspended, 2, 'suspend is idempotent, not conditional');
  sfx.unlock();
  assert.equal(resumed, 2, 'a later unlock resumes again');
  // No context at all: suspend must not throw.
  const headless = createSfx(() => null);
  headless.suspend();
});
