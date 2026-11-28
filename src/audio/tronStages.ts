// src/audio/tronStages.ts
//
// The compositions. Each stage is a small "recipe" the engine performs: a key and mode, two
// four-bar chord progressions (A/B), a pool of bass patterns and arp shapes, and a section graph.
// The engine walks the graph with a seeded PRNG, so a stage is reproducible but never plays the
// same bar-for-bar loop: sections are 8-24 bars, the arp shapes (9-15 steps) drift against the
// 16-step bar, lead phrases mutate, and A/B progressions alternate by chance.
//
// Degrees are 1-based scale degrees; each chord is stacked thirds in the mode (so degree 6 in
// A aeolian is F major7, degree 2 in F phrygian is Gb major7, etc.).

import type { SectionDef, StageDef } from './tronEngine.ts';
import { Scale } from 'tonal';

type Sections = Record<string, SectionDef>;

// ── section templates ──

/** Standard arc: ambient intro -> build -> drive, with breakdowns and a broken-beat bridge. */
const STD: Sections = {
  intro: {
    bars: 8, filter: 0.35,
    layers: { pad: 0.9, ping: 0.7, arp: 0.45, hats: 0.35 },
    next: [['build', 1]],
  },
  build: {
    bars: 8, filter: 0.6, fill: true, riser: true, kick: 'four',
    layers: { pad: 0.8, arp: 0.7, kick: 0.8, hats: 0.6, bass: 0.65, ping: 0.4 },
    next: [['drive', 1]],
  },
  drive: {
    bars: 16, filter: 0.85, fill: true, kick: 'four',
    layers: { kick: 1, clap: 1, hats: 1, bass: 1, arp: 0.8, pad: 0.55, lead: 0.85, ping: 0.3 },
    next: [['bridge', 0.5], ['breakdown', 0.3], ['drive2', 0.2]],
  },
  bridge: {
    bars: 8, filter: 0.7, kick: 'broken',
    layers: { kick: 0.9, hats: 0.8, bass: 1, arp: 0.9, pad: 0.4, ping: 0.5 },
    next: [['drive2', 1]],
  },
  breakdown: {
    bars: 8, filter: 0.5, riser: true, kick: 'half',
    layers: { pad: 1, arp: 0.55, lead: 0.9, ping: 0.7, bass: 0.35, kick: 0.5 },
    next: [['drive2', 1]],
  },
  drive2: {
    bars: 16, filter: 1, fill: true, kick: 'four',
    layers: { kick: 1, clap: 1, hats: 1, bass: 1, arp: 1, pad: 0.5, lead: 1, ping: 0.4 },
    next: [['bridge', 0.3], ['breakdown', 0.4], ['drive', 0.3]],
  },
};

/** Harder arc: short intro, long drives. */
const HARD: Sections = {
  ...STD,
  intro: {
    ...STD.intro!, bars: 4, kick: 'four',
    layers: { pad: 0.8, arp: 0.6, hats: 0.5, kick: 0.6 },
  },
  drive: { ...STD.drive!, bars: 24 },
};

/** Epic arc: long cinematic intro and a key lift (+2 semitones) on the second drive. */
const EPIC: Sections = {
  ...STD,
  intro: { ...STD.intro!, bars: 16 },
  breakdown: { ...STD.breakdown!, bars: 12 },
  drive2: { ...STD.drive2!, transpose: 2 },
};

// ── the stages ──

export const STAGES: Record<string, StageDef> = {
  // Warm-up lap. Calm and glassy, A aeolian: i-VI-III-VII, then i-iv-VI-v.
  'stage-01': {
    id: 'stage-01', name: 'Grid Entry', seed: 101, bpm: 112, root: 'A', mode: 'aeolian', swing: 0,
    progs: { A: [1, 6, 3, 7], B: [1, 4, 6, 5] },
    bassPatterns: [0, 1], arpShapes: [0, 1, 2],
    sections: STD, start: 'intro',
  },

  // The chase. E dorian's raised 6th gives the bright, forward-leaning Daft-ish lift.
  'stage-02': {
    id: 'stage-02', name: 'Light Cycle', seed: 202, bpm: 124, root: 'E', mode: 'dorian', swing: 0.04,
    progs: { A: [1, 4, 7, 1], B: [1, 1, 4, 7] },
    bassPatterns: [1, 2], arpShapes: [2, 3, 5],
    sections: STD, start: 'intro',
  },

  // The arena. Heroic C aeolian, anthemic lead over a rolling pedal bass; long drives.
  'stage-03': {
    id: 'stage-03', name: 'Disc Arena', seed: 303, bpm: 118, root: 'C', mode: 'aeolian', swing: 0,
    progs: { A: [1, 6, 3, 7], B: [1, 7, 6, 7] },
    bassPatterns: [2, 4], arpShapes: [0, 4, 5],
    sections: HARD, start: 'intro',
  },

  // Menace. F phrygian: the flat 2 (Gb) hangs over everything. Syncopated bass, harder swing-free grid.
  'stage-04': {
    id: 'stage-04', name: 'Recognizer', seed: 404, bpm: 128, root: 'F', mode: 'phrygian', swing: 0,
    progs: { A: [1, 2, 1, 7], B: [1, 6, 7, 1] },
    bassPatterns: [3, 4], arpShapes: [3, 4, 1],
    sections: HARD, start: 'intro',
  },

  // Redline. B aeolian, fastest tempo, pedal-16th bass, dense arps.
  'stage-05': {
    id: 'stage-05', name: 'Overclock', seed: 505, bpm: 136, root: 'B', mode: 'aeolian', swing: 0.03,
    progs: { A: [1, 6, 7, 1], B: [1, 4, 6, 7] },
    bassPatterns: [4, 2], arpShapes: [2, 5, 3],
    sections: HARD, start: 'intro',
  },

  // Finale. C lydian: the raised 4th opens the sky. Long intro, key lift on the second drive.
  'stage-06': {
    id: 'stage-06', name: 'End of Line', seed: 606, bpm: 120, root: 'C', mode: 'lydian', swing: 0,
    progs: { A: [1, 5, 6, 4], B: [1, 2, 5, 1] },
    bassPatterns: [1, 2, 0], arpShapes: [0, 2, 4],
    sections: EPIC, start: 'intro',
  },
};

// ── validation (import from tests; returns a list of problems, empty when fine) ──

export function validateStage(def: StageDef): string[] {
  const errs: string[] = [];
  const say = (m: string) => errs.push(`${def.id}: ${m}`);
  if (!def.id) say('missing id');
  if (!(def.bpm >= 60 && def.bpm <= 180)) say(`bpm ${def.bpm} outside 60..180`);
  if (Scale.get(`${def.root} ${def.mode}`).empty) say(`unknown scale "${def.root} ${def.mode}"`);
  if (!(def.swing >= 0 && def.swing <= 0.2)) say('swing outside 0..0.2');
  for (const key of ['A', 'B'] as const) {
    const p = def.progs[key];
    if (!p.length) say(`prog ${key} empty`);
    for (const d of p) if (!Number.isInteger(d) || d < 1 || d > 7) say(`prog ${key} has degree ${d} outside 1..7`);
  }
  if (!def.sections[def.start]) say(`start section "${def.start}" missing`);
  for (const [name, sec] of Object.entries(def.sections)) {
    if (!Number.isInteger(sec.bars) || sec.bars < 2) say(`section ${name}: bars must be an integer >= 2`);
    if (!sec.next.length) say(`section ${name}: no successors`);
    for (const [n, w] of sec.next) {
      if (!def.sections[n]) say(`section ${name}: successor "${n}" does not exist`);
      if (!(w > 0)) say(`section ${name}: successor "${n}" weight must be > 0`);
    }
    for (const [layer, v] of Object.entries(sec.layers)) {
      if (!(v >= 0 && v <= 1)) say(`section ${name}: layer ${layer} level ${v} outside 0..1`);
    }
  }
  return errs;
}
