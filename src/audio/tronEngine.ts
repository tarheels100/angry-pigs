// src/audio/tronEngine.ts
//
// Procedural, game-reactive Tron soundtrack (M25, docs/adr.md D45). Tone.js does synthesis +
// scheduling; Tonal supplies the scale tables. No audio files, no network, no Math.random (a
// seeded PRNG drives all variation), so a stage is reproducible bar-for-bar.
//
// Built by `createMusicEngine` (docs/adr.md D18 keeps audio out of the simulation): the game
// owns one engine, and tests build their own. The recipes it performs live in `tronStages.ts`.
//
// Public API:
//   await engine.start('stage-03')  // call from a user gesture (key/click) so audio unlocks
//   engine.setIntensity(0..1)       // gameplay energy: opens filters, thickens hats, brightens lead
//   engine.hit(0..1)                // impact stinger, quantised to the next 16th, pitched to the chord
//   await engine.stop()             // fade out
//   engine.info()                   // { stage, name, section, bar, intensity } for the HUD / tests
//   engine.peak()                   // output level, so a browser test can prove sound is being made
//   engine.setVolume(db)            // mix the music against game SFX
//
// Integration notes (changed from the shared draft):
//   - The engine mixes into its own output gain, never `Tone.getDestination()`, so game SFX keep
//     their own levels.
//   - `getContext` supplies the AudioContext a pointer gesture already unlocked (docs/adr.md D40),
//     so one gesture covers sound effects and music, and a paused menu never queues a burst.
//     Without a running context `start()` resolves silently instead of hanging on the gesture.
//   - Needs Tone >= 14.9 (`Tone.getTransport`) and the `tonal` package.

import * as Tone from 'tone';
import { Scale, Interval, Note } from 'tonal';
import type { AudioContextLike } from './sfx.ts';
import { STAGES } from './tronStages.ts';

/** What the engine is playing right now, for the HUD and browser tests. */
export interface MusicInfo {
  running: boolean;
  /** Stage recipe id, e.g. `stage-03`; null before the first start. */
  stage: string | null;
  /** Stage name, e.g. `Disc Arena`. */
  name: string | null;
  /** Tempo of the stage recipe in beats per minute; null before the first start. */
  bpm: number | null;
  /** Section in the stage's section graph: intro, build, drive, bridge, breakdown, drive2. */
  section: string;
  /** Bars since the current section began. */
  bar: number;
  intensity: number;
  /** Why the last start did not produce sound, if it did not. */
  error: string | null;
}

export interface MusicEngineOptions {
  /** The AudioContext a pointer gesture unlocked. Null stays silent; a suspended real
   * context is resumed by Tone.start() when a start follows a user gesture
   * (docs/adr.md D40 keeps this contract from the previous player).
   */
  getContext?: () => AudioContextLike | null;
  /** Music output level in dB; mixed low so it sits under the impact blips. */
  masterDb?: number;
}

// ───────────────────────────── types ─────────────────────────────

export type LayerName = 'kick' | 'clap' | 'hats' | 'bass' | 'arp' | 'pad' | 'lead' | 'ping';
export type KickStyle = 'four' | 'half' | 'broken';

export interface SectionDef {
  bars: number;
  /** Layer levels 0..1. A layer that is absent is silent in this section. */
  layers: Partial<Record<LayerName, number>>;
  kick?: KickStyle;
  /** Filter openness 0..1 for arp/bass brightness. */
  filter: number;
  /** Snare/clap roll and kick dropout in the last bar. */
  fill?: boolean;
  /** Noise riser across the last two bars. */
  riser?: boolean;
  /** Force a progression; otherwise chosen by the seeded PRNG. */
  prog?: 'A' | 'B';
  /** Semitone transposition for this section (key lifts). */
  transpose?: number;
  /** Weighted successors: [sectionName, weight]. */
  next: Array<[string, number]>;
}

export interface StageDef {
  id: string;
  name: string;
  seed: number;
  bpm: number;
  root: string; // "A", "Bb", "F#"
  mode: string; // any Tonal scale name: aeolian, dorian, phrygian, mixolydian, lydian, ...
  swing: number; // 0..0.2, delays odd 16ths by this fraction of a 16th
  /** Progressions as 1-based scale degrees, one chord per bar. Chords are stacked thirds in-scale. */
  progs: { A: number[]; B: number[] };
  bassPatterns: number[]; // indices into BASS_PATTERNS
  arpShapes: number[]; // indices into ARP_SHAPES
  sections: Record<string, SectionDef>;
  start: string;
}

// ───────────────────────────── pattern pools ─────────────────────────────

const _ = null;
type Step = number | null;

/** 16-step bass patterns; values are semitones above the current chord root. */
export const BASS_PATTERNS: Step[][] = [
  /* 0 offbeat   */ [_, _, 0, _, _, _, 0, _, _, _, 0, _, _, _, 0, 12],
  /* 1 rolling   */ [0, _, 0, _, 12, _, 0, _, 0, _, 0, _, 7, _, 0, _],
  /* 2 driving   */ [0, _, 0, 0, _, 0, 12, _, 0, _, 0, 0, _, 0, 7, _],
  /* 3 syncopated*/ [0, _, _, 0, _, _, 0, _, _, 0, _, _, 12, _, 7, _],
  /* 4 pedal 16s */ [0, 0, 12, 0, 0, 0, 12, 0, 0, 0, 12, 0, 0, 12, 0, 7],
];
const BASS_PEDAL: Step[] = [0, _, _, _, _, _, _, _, 0, _, _, _, _, _, _, _];

/** Arp shapes index a 12-note ladder of chord tones (4 tones x 3 octaves); -1 is a rest.
 *  Lengths are deliberately 9..15 so the shape drifts against the 16-step bar. */
export const ARP_SHAPES: number[][] = [
  /* 12 */ [0, 2, 4, 2, 5, 4, 2, 4, 7, 5, 4, 2],
  /* 10 */ [0, 3, 5, 3, 7, 5, 3, 8, 5, 3],
  /* 14 */ [0, 4, 7, 4, 9, 7, 4, 2, 5, 4, 7, 5, 4, 2],
  /* 15 */ [0, 0, 4, 4, 7, -1, 4, 2, 0, -1, 5, 5, 9, 7, 4],
  /*  9 */ [0, 4, 8, 4, 0, 4, 8, 10, 8],
  /* 13 */ [0, 2, 5, 7, 5, 2, 0, -1, 4, 7, 9, 7, 5],
];

// ───────────────────────────── mix (tune by ear) ─────────────────────────────

const MIX = {
  // Engine-local output level. Game SFX are on their own path, so this never ducks them.
  masterDb: -8,
  kick: -4, clap: -12, hatC: -24, hatO: -26, crash: -20,
  bass: -8, sub: -13, arp: -17, pad: -23, lead: -16, ping: -20,
  duckDepth: 0.55, // sidechain pump depth at full kick level
};

// ───────────────────────────── helpers ─────────────────────────────

function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hz = (midi: number): number => Tone.Frequency(midi, 'midi').toFrequency();
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export function scaleSemitones(root: string, mode: string): number[] {
  const sc = Scale.get(`${root} ${mode}`);
  if (sc.empty) throw new Error(`Unknown scale: ${root} ${mode}`);
  return sc.intervals.map((i) => Interval.semitones(i) ?? 0);
}

interface MotifNote { step: number; deg: number; len: number }

// ───────────────────────────── engine ─────────────────────────────

class TronMusicEngine {
  // graph
  private built = false;
  private out!: Tone.Volume;
  private meter!: Tone.Meter;
  private master!: Tone.Gain;
  private duck!: Tone.Gain;
  private reverbIn!: Tone.Gain;
  private delayIn!: Tone.Gain;
  private kick!: Tone.MembraneSynth;
  private clap!: Tone.NoiseSynth;
  private hatC!: Tone.NoiseSynth;
  private hatO!: Tone.NoiseSynth;
  private crash!: Tone.NoiseSynth;
  private bass!: Tone.MonoSynth;
  private sub!: Tone.Synth;
  private arp!: Tone.PolySynth;
  private arpFilter!: Tone.Filter;
  private pad!: Tone.PolySynth;
  private lead!: Tone.Synth;
  private ping!: Tone.Synth;
  private riserNoise!: Tone.Noise;
  private riserFilter!: Tone.Filter;
  private riserGain!: Tone.Gain;

  // state
  private contextFactory: (() => AudioContextLike | null) | null = null;
  /** The native context already wrapped by Tone. Re-wrapping it starts a second Tone context. */
  private boundContext: AudioContextLike | null = null;
  private outputDb = MIX.masterDb;
  private chain: Promise<void> = Promise.resolve();
  private running = false;
  /** Set when a start could not build a graph; the engine stays silent rather than throwing.
   * A headless run or a lost window is a normal outcome, not a crash. */
  private failure: string | null = null;
  private eventId: number | null = null;
  private intensity = 0.5;
  private stage!: StageDef;
  private sec: SectionDef | null = null;
  private secName = '';
  private rng: () => number = Math.random; // replaced per start(); never used unseeded
  private semis: number[] = [];
  private rootMidi = 45;
  private transpose = 0;
  private sectionStep = 0;
  private secSteps = 0;
  private sectionCount = 0;
  private prog: number[] = [1];
  private bassPat: Step[] = BASS_PATTERNS[0]!;
  private arpShape: number[] = ARP_SHAPES[0]!;
  private arpIdx = 0;
  private motif: MotifNote[] = [];
  private phrase: MotifNote[] = [];
  private curDeg = 1;
  private curBar = 0;

  // ── public API ──

  /** Bind the gesture-unlocked context. Set it before the first start; one binding is enough. */
  useContext(factory: () => AudioContextLike | null): void {
    this.contextFactory = factory;
  }

  /** Output level in dB, before the nodes exist. */
  setOutputDb(db: number): void {
    this.outputDb = db;
    if (this.built) this.out.volume.rampTo(db, 0.1);
  }

  start(stageId: string): Promise<void> {
    // The chain is fire-and-forget from the game's point of view, so a failed start is recorded
    // in `info().error` instead of escaping as an unhandled rejection.
    this.chain = this.chain
      .then(() => this._start(stageId))
      .catch((e: unknown) => {
        this.failure = e instanceof Error ? e.message : String(e);
      });
    return this.chain;
  }

  stop(fade = 0.4): Promise<void> {
    this.chain = this.chain.then(() => this._stop(fade)).catch(() => undefined);
    return this.chain;
  }

  setIntensity(v: number): void {
    this.intensity = clamp(v, 0, 1);
    if (this.running && this.sec) this.applyFilters();
  }

  /** Impact stinger. Safe to call any time; ignored when music is off. */
  hit(strength = 0.5): void {
    if (!this.running || !this.built || !this.stage) return;
    const s = clamp(strength, 0, 1);
    const sixteenth = 60 / this.stage.bpm / 4;
    const t = Math.max(Tone.getTransport().nextSubdivision('16n'), Tone.now() + 0.01);
    const base = this.rootMidi + this.transpose + 24;
    const notes = [0, 2, 4].map((k) => hz(base + this.ds(this.curDeg + k)));
    this.arp.triggerAttackRelease(notes, sixteenth * 1.5, t, 0.45 + 0.4 * s);
    this.hatO.triggerAttackRelease(0.1, t, 0.4 + 0.5 * s);
    this.pump(t, 0.6 * s);
  }

  info(): MusicInfo {
    return {
      running: this.running,
      stage: this.stage?.id ?? null,
      name: this.stage?.name ?? null,
      bpm: this.stage?.bpm ?? null,
      section: this.secName,
      bar: Math.floor(this.sectionStep / 16),
      intensity: this.intensity,
      error: this.running ? null : this.failure,
    };
  }

  /** Output level of the music bus, 0..1. Proves the scheduler is actually making signal. */
  peak(): number {
    if (!this.built) return 0;
    const value = this.meter.getValue();
    const level = Array.isArray(value) ? Math.max(...value) : value;
    return Math.max(0, level);
  }

  /** State of the audio context the engine ended up on; 'none' when nothing is bound.
   * Plain node has no audio context at all, so this reads 'none' rather than throwing.
   */
  contextState(): string {
    return this.contextStateRaw() ?? 'none';
  }

  /** Tone exposes `state` on its context; in plain node it is a stub, not a string.
   * `Tone.getContext().context` does not exist in Tone 15, so the state is read directly.
   */
  private contextStateRaw(): string | undefined {
    const state = (Tone.getContext() as unknown as { state?: unknown }).state;
    return typeof state === 'string' ? state : undefined;
  }

  /** Mix the music against game SFX, in dB. Leaves the destination volume alone. */
  setVolume(db: number): void {
    if (this.built) this.out.volume.rampTo(db, 0.1);
  }

  /** Stop and release held voices. Nodes stay allocated for the page's lifetime. */
  async dispose(): Promise<void> {
    await this._stop(0);
    if (!this.built) return;
    this.arp.releaseAll();
    this.pad.releaseAll();
    this.riserGain.gain.cancelScheduledValues(Tone.now());
    this.riserGain.gain.value = 0;
  }

  // ── lifecycle ──

  private async _start(stageId: string): Promise<void> {
    this.failure = null;
    const context = this.contextFactory?.();
    if (context && context !== this.boundContext) {
      // A closed context cannot be recovered. A suspended real context can: Tone.start()
      // resumes it when this call follows a user gesture.
      if (context.state === 'closed') return;
      if (context.state !== 'running' && !context.resume) return;
      // Bind the shared context once, before building any nodes. Calling setContext again for
      // the same native context creates a second Tone context; the old transport then keeps
      // running beside the new one and both schedulers advance the arrangement at once.
      Tone.setContext(context as unknown as Parameters<typeof Tone.setContext>[0]);
      this.boundContext = context;
    }
    await Tone.start(); // must originate from a user gesture the first time
    // Headless (plain node) has no audio context, so nothing can be scheduled: bail out silently,
    // the same way the previous player did. The browser test is where scheduling is proven.
    if (this.contextStateRaw() !== 'running') return;
    await this.ensureBuilt();
    // Keep the old arrangement audible while it fades. The next recipe starts only after the
    // old transport has stopped, so the two tracks never share the master fade.
    if (this.running) await this._stop(0.35);

    const def = STAGES[stageId] ?? STAGES['stage-01']!;
    this.stage = def;
    this.rng = mulberry32(def.seed);
    this.semis = scaleSemitones(def.root, def.mode);
    this.rootMidi = Note.midi(`${def.root}2`) ?? 45;
    this.sec = null;
    this.secName = '';
    this.sectionStep = 0;
    this.secSteps = 0;
    this.sectionCount = 0;
    this.arpIdx = 0;
    this.phrase = [];
    this.transpose = 0;

    const tr = Tone.getTransport();
    tr.cancel(0);
    tr.bpm.value = def.bpm;
    this.eventId = tr.scheduleRepeat((time) => this.tick(time), '16n', 0);

    this.master.gain.cancelScheduledValues(Tone.now());
    this.master.gain.setValueAtTime(0, Tone.now());
    this.master.gain.rampTo(1, 0.5);
    this.running = true;
    tr.start('+0.05');
  }

  private async _stop(fade: number): Promise<void> {
    if (!this.running) return;
    // Leave the scheduler running during the fade so the old track fades musically rather
    // than being cut off at the first silent 16th.
    this.master.gain.cancelScheduledValues(Tone.now());
    this.master.gain.rampTo(0, fade);
    await sleep(fade * 1000 + 40);
    this.running = false;
    const tr = Tone.getTransport();
    tr.stop();
    if (this.eventId !== null) tr.clear(this.eventId);
    tr.cancel(0);
    this.eventId = null;
    this.arp.releaseAll();
    this.pad.releaseAll();
    this.riserGain.gain.cancelScheduledValues(Tone.now());
    this.riserGain.gain.value = 0;
  }

  private async ensureBuilt(): Promise<void> {
    if (this.built) return;
    this.built = true;

    // The engine owns its output level; the destination keeps the browser default so the impact
    // blips stay where the player expects them (docs/adr.md D45).
    this.out = new Tone.Volume(this.outputDb).toDestination();
    this.meter = new Tone.Meter({ normalRange: true, smoothing: 0.2, channelCount: 1 });
    this.out.connect(this.meter);
    const limiter = new Tone.Limiter(-1).connect(this.out);
    const comp = new Tone.Compressor(-20, 3).connect(limiter);
    this.master = new Tone.Gain(0).connect(comp);

    const reverb = new Tone.Reverb({ decay: 4.5, preDelay: 0.02, wet: 1 });
    this.reverbIn = new Tone.Gain(0.6);
    this.reverbIn.connect(reverb);
    reverb.connect(this.master);
    await reverb.ready;

    const delay = new Tone.FeedbackDelay({ delayTime: '8n.', feedback: 0.38, wet: 1 });
    this.delayIn = new Tone.Gain(0.6);
    this.delayIn.connect(delay);
    delay.connect(this.master);
    delay.connect(this.reverbIn);

    const tap = (n: Tone.ToneAudioNode, bus: Tone.Gain, amt: number) => {
      const g = new Tone.Gain(amt);
      n.connect(g);
      g.connect(bus);
    };

    // sidechain bus: pad + arp pass through; kick hits dip it
    this.duck = new Tone.Gain(1).connect(this.master);
    tap(this.duck, this.reverbIn, 0.4);

    // drums
    const drumBus = new Tone.Gain(1).connect(this.master);
    this.kick = new Tone.MembraneSynth({
      pitchDecay: 0.04, octaves: 6,
      envelope: { attack: 0.001, decay: 0.35, sustain: 0, release: 0.1 },
    }).connect(drumBus);
    this.kick.volume.value = MIX.kick;

    this.clap = new Tone.NoiseSynth({
      noise: { type: 'white' },
      envelope: { attack: 0.001, decay: 0.14, sustain: 0, release: 0.05 },
    });
    const clapFilter = new Tone.Filter(1700, 'bandpass', -12);
    clapFilter.Q.value = 0.9;
    this.clap.chain(clapFilter, drumBus);
    tap(clapFilter, this.reverbIn, 0.5);
    this.clap.volume.value = MIX.clap;

    const hatFilter = () => new Tone.Filter(7500, 'highpass');
    this.hatC = new Tone.NoiseSynth({
      noise: { type: 'white' },
      envelope: { attack: 0.001, decay: 0.035, sustain: 0, release: 0.01 },
    });
    this.hatC.chain(hatFilter(), drumBus);
    this.hatC.volume.value = MIX.hatC;
    this.hatO = new Tone.NoiseSynth({
      noise: { type: 'white' },
      envelope: { attack: 0.001, decay: 0.22, sustain: 0, release: 0.08 },
    });
    this.hatO.chain(hatFilter(), drumBus);
    this.hatO.volume.value = MIX.hatO;

    this.crash = new Tone.NoiseSynth({
      noise: { type: 'white' },
      envelope: { attack: 0.002, decay: 1.4, sustain: 0, release: 0.6 },
    });
    const crashFilter = new Tone.Filter(4000, 'highpass');
    this.crash.chain(crashFilter, drumBus);
    tap(crashFilter, this.reverbIn, 0.6);
    this.crash.volume.value = MIX.crash;

    // bass (+ sub)
    const bassBus = new Tone.Gain(1).connect(this.master);
    this.bass = new Tone.MonoSynth({
      oscillator: { type: 'sawtooth' },
      filter: { Q: 3, type: 'lowpass', rolloff: -24 },
      envelope: { attack: 0.005, decay: 0.15, sustain: 0.6, release: 0.08 },
      filterEnvelope: {
        attack: 0.004, decay: 0.2, sustain: 0.2, release: 0.1, baseFrequency: 140, octaves: 3.2,
      },
    }).connect(bassBus);
    this.bass.volume.value = MIX.bass;
    this.sub = new Tone.Synth({
      oscillator: { type: 'sine' },
      envelope: { attack: 0.005, decay: 0.1, sustain: 0.8, release: 0.08 },
    }).connect(bassBus);
    this.sub.volume.value = MIX.sub;

    // arp: detuned saws -> lowpass -> chorus -> duck; dotted-8th echo
    this.arp = new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: 'fatsawtooth', count: 2, spread: 18 },
      envelope: { attack: 0.005, decay: 0.18, sustain: 0.08, release: 0.2 },
    });
    this.arp.maxPolyphony = 8;
    this.arp.volume.value = MIX.arp;
    this.arpFilter = new Tone.Filter(2500, 'lowpass', -24);
    const arpChorus = new Tone.Chorus(4, 2.5, 0.5).start();
    this.arp.chain(this.arpFilter, arpChorus, this.duck);
    tap(arpChorus, this.delayIn, 0.45);

    // pad: slow detuned saws with a drifting filter
    this.pad = new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: 'fatsawtooth', count: 2, spread: 30 },
      envelope: { attack: 1.2, decay: 0.5, sustain: 0.8, release: 2.0 },
    });
    this.pad.maxPolyphony = 10;
    this.pad.volume.value = MIX.pad;
    const padFilter = new Tone.Filter(1200, 'lowpass', -24);
    new Tone.LFO({ frequency: 0.04, min: 500, max: 2400 }).connect(padFilter.frequency).start();
    const padChorus = new Tone.Chorus(0.8, 3.5, 0.6).start();
    this.pad.chain(padFilter, padChorus, this.duck);

    // lead
    this.lead = new Tone.Synth({
      oscillator: { type: 'sawtooth' },
      envelope: { attack: 0.01, decay: 0.2, sustain: 0.5, release: 0.6 },
    });
    this.lead.volume.value = MIX.lead;
    const leadFilter = new Tone.Filter(3400, 'lowpass', -12);
    this.lead.chain(leadFilter, this.master);
    tap(leadFilter, this.delayIn, 0.4);
    tap(leadFilter, this.reverbIn, 0.35);

    // data-stream pings
    this.ping = new Tone.Synth({
      oscillator: { type: 'sine' },
      envelope: { attack: 0.002, decay: 0.12, sustain: 0, release: 0.1 },
    });
    this.ping.volume.value = MIX.ping;
    this.ping.connect(this.master);
    tap(this.ping, this.delayIn, 0.6);
    tap(this.ping, this.reverbIn, 0.5);

    // riser (noise kept running at gain 0; automated in riser())
    this.riserNoise = new Tone.Noise('pink').start();
    this.riserFilter = new Tone.Filter(250, 'bandpass');
    this.riserFilter.Q.value = 1.2;
    this.riserGain = new Tone.Gain(0);
    this.riserNoise.chain(this.riserFilter, this.riserGain, this.master);
    tap(this.riserGain, this.reverbIn, 0.5);
  }

  // ── music theory helpers ──

  /** Semitones above the key root for a 1-based scale degree (wraps octaves, any positive degree). */
  private ds(d: number): number {
    const i = d - 1;
    const oct = Math.floor(i / 7);
    return (this.semis[((i % 7) + 7) % 7] ?? 0) + 12 * oct;
  }

  private weighted(opts: Array<[string, number]>): string {
    const total = opts.reduce((a, o) => a + o[1], 0);
    let r = this.rng() * total;
    for (const [name, w] of opts) {
      r -= w;
      if (r <= 0) return name;
    }
    return opts[0]![0];
  }

  private pick<T>(arr: T[]): T {
    return arr[Math.floor(this.rng() * arr.length)] as T;
  }

  // ── section handling ──

  private enterSection(name: string, time: number): void {
    const st = this.stage;
    const sec = st.sections[name] ?? st.sections[st.start]!;
    this.sec = sec;
    this.secName = name;
    this.secSteps = sec.bars * 16;
    this.transpose = sec.transpose ?? 0;
    const key = sec.prog ?? (this.sectionCount === 0 ? 'A' : this.rng() < 0.55 ? 'A' : 'B');
    this.prog = st.progs[key];
    this.bassPat = BASS_PATTERNS[this.pick(st.bassPatterns)] ?? BASS_PATTERNS[0]!;
    this.arpShape = ARP_SHAPES[this.pick(st.arpShapes)] ?? ARP_SHAPES[0]!;
    this.motif = sec.layers.lead ? this.makeMotif() : [];
    this.phrase = [];
    this.applyFilters();
    if (this.sectionCount > 0) this.crash.triggerAttackRelease(1.2, time, 0.5);
    this.sectionCount++;
  }

  private applyFilters(): void {
    const sec = this.sec;
    if (!sec) return;
    const open = sec.filter * (0.55 + 0.45 * this.intensity);
    this.arpFilter.frequency.rampTo(500 * 2 ** (open * 4.5), 1.5); // ~500 Hz .. ~11 kHz
    this.bass.filterEnvelope.baseFrequency = 90 + 260 * open;
  }

  // ── lead motif ──

  private makeMotif(): MotifNote[] {
    const slots = [0, 3, 6, 8, 10, 12, 14, 16, 19, 22, 24, 28];
    const n = 4 + Math.floor(this.rng() * 3);
    const chosen = new Set<number>();
    if (this.rng() < 0.7) chosen.add(0);
    while (chosen.size < n) chosen.add(this.pick(slots));
    const steps = [...chosen].sort((a, b) => a - b);
    let deg = this.pick([1, 3, 5, 8]);
    const out: MotifNote[] = [];
    steps.forEach((step, i) => {
      deg = clamp(deg + this.pick([-2, -1, -1, 0, 1, 1, 2]), 1, 11);
      const next = steps[i + 1] ?? 32;
      out.push({ step, deg, len: Math.min(8, next - step) });
    });
    const last = out[out.length - 1];
    if (last) last.deg = this.pick([1, 3, 5, 8]);
    return out;
  }

  private motifVariant(strong: boolean): MotifNote[] {
    const copy = this.motif.map((m) => ({ ...m }));
    if (!copy.length) return copy;
    if (!strong || this.rng() < 0.4) {
      const m = this.pick(copy);
      m.deg = clamp(m.deg + this.pick([-2, -1, 1, 2]), 1, 11);
    }
    if (strong && copy.length > 4 && this.rng() < 0.4) copy.splice(Math.floor(this.rng() * copy.length), 1);
    return copy;
  }

  /** On strong beats, nudge the lead onto a tone of the current chord. */
  private snapToChord(deg: number, chordDeg: number): number {
    const tones = [0, 2, 4].map((k) => ((chordDeg - 1 + k) % 7) + 1);
    for (const off of [0, 1, -1, 2, -2]) {
      const d = deg + off;
      if (d >= 1 && tones.includes(((d - 1) % 7) + 1)) return d;
    }
    return deg;
  }

  // ── effects ──

  private pump(t: number, depth: number): void {
    const g = this.duck.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(1 - clamp(depth, 0, 0.9), t);
    g.linearRampToValueAtTime(1, t + 0.2);
  }

  private riser(t: number, dur: number): void {
    const g = this.riserGain.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(0.0001, t);
    g.exponentialRampToValueAtTime(0.5, t + dur);
    g.setValueAtTime(0, t + dur + 0.02);
    const f = this.riserFilter.frequency;
    f.cancelScheduledValues(t);
    f.setValueAtTime(250, t);
    f.exponentialRampToValueAtTime(9000, t + dur);
  }

  private doClap(t: number, level: number): void {
    for (let i = 0; i < 3; i++) this.clap.triggerAttackRelease(0.08, t + i * 0.011, (0.5 + 0.3 * (i === 2 ? 1 : 0.5)) * level);
  }

  // ── the 16th-note scheduler ──

  private tick(time: number): void {
    if (!this.running) return;
    if (this.sectionStep >= this.secSteps) {
      const name = this.sec ? this.weighted(this.sec.next) : this.stage.start;
      this.enterSection(name, time);
      this.sectionStep = 0;
    }
    const sec = this.sec!;
    const st = this.stage;
    const I = this.intensity;
    const s16 = this.sectionStep % 16;
    const bar = Math.floor(this.sectionStep / 16);
    const barsLeft = sec.bars - bar;
    const sixteenth = 60 / st.bpm / 4;
    const barSec = sixteenth * 16;
    const t = time + (s16 % 2 === 1 ? st.swing * sixteenth : 0);
    const L = (n: LayerName) => sec.layers[n] ?? 0;
    const fill = !!sec.fill && barsLeft === 1;

    const chordDeg = this.prog[bar % this.prog.length] ?? 1;
    this.curDeg = chordDeg;
    this.curBar = bar;
    const base = this.rootMidi + this.transpose;
    const tones = [0, 2, 4, 6].map((k) => this.ds(chordDeg + k));

    // kick + sidechain
    const kl = L('kick');
    if (kl > 0) {
      const pat = sec.kick === 'half' ? [0, 8] : sec.kick === 'broken' ? [0, 6, 8, 14] : [0, 4, 8, 12];
      let hit = pat.includes(s16);
      if (fill && s16 >= 12) hit = false;
      if (!hit && sec.kick !== 'half' && s16 === 14 && !fill && I > 0.5 && this.rng() < 0.25 * I) hit = true;
      if (hit) {
        this.kick.triggerAttackRelease(48, '16n', t, 0.9 * kl);
        this.pump(t, MIX.duckDepth * kl);
      }
    }

    // clap / snare roll
    const cl = L('clap');
    if (cl > 0) {
      if (fill && s16 >= 8) {
        if ((s16 < 12 && s16 % 2 === 0) || s16 >= 12) this.doClap(t, cl * (0.4 + 0.6 * ((s16 - 8) / 8)));
      } else if (sec.kick === 'half' ? s16 === 8 : s16 === 4 || s16 === 12) {
        this.doClap(t, cl);
      }
    }

    // hats
    const hl = L('hats');
    if (hl > 0) {
      let play = false;
      let open = false;
      if (s16 % 4 === 2) {
        play = true;
        open = s16 === 14 ? this.rng() < 0.35 : s16 === 6 && this.rng() < 0.1;
      } else if (s16 % 2 === 1) {
        play = this.rng() < 0.12 + 0.55 * I * hl;
      }
      if (play) {
        const v = ((s16 % 4 === 2 ? 0.7 : 0.35) + this.rng() * 0.15) * hl;
        (open ? this.hatO : this.hatC).triggerAttackRelease(0.03, t, v);
      }
    }

    // bass
    const bl = L('bass');
    if (bl > 0) {
      const pat = sec.kick === 'half' || !kl ? BASS_PEDAL : this.bassPat;
      const off = pat[s16];
      if (off !== null && off !== undefined) {
        const m = base + this.ds(chordDeg) + off;
        this.bass.triggerAttackRelease(hz(m), sixteenth * 0.8, t, 0.75 * bl);
        this.sub.triggerAttackRelease(hz(m), sixteenth * 0.8, t, 0.7 * bl);
      }
    }

    // arp: the shape length (9..15) drifts against the 16-step bar
    const al = L('arp');
    if (al > 0) {
      const idx = this.arpShape[this.arpIdx % this.arpShape.length] ?? -1;
      const accent = this.arpIdx % 4 === 0 ? 0.85 : 0.5;
      this.arpIdx++;
      if (idx >= 0) {
        const m = base + 12 + (tones[idx % 4] ?? 0) + 12 * Math.floor(idx / 4);
        this.arp.triggerAttackRelease(hz(m), sixteenth * 0.9, t, accent * al * (0.6 + 0.4 * I));
      }
    }

    // pad: new chord every two bars, held across both
    const pl = L('pad');
    if (pl > 0 && s16 === 0 && bar % 2 === 0) {
      const notes = tones.map((x) => hz(base + 12 + x));
      this.pad.triggerAttackRelease(notes, barSec * 2.02, time, 0.55 * pl);
    }

    // lead: phrase starts every 2 bars; first phrase of each 4 is the motif, the second is a coin flip
    const ll = L('lead');
    if (ll > 0) {
      if (s16 === 0 && bar % 2 === 0) {
        this.phrase = bar % 4 === 0 ? this.motifVariant(false) : this.rng() < 0.5 ? this.motifVariant(true) : [];
      }
      const pos = (bar % 2) * 16 + s16;
      for (const n of this.phrase) {
        if (n.step !== pos) continue;
        const deg = pos % 8 === 0 ? this.snapToChord(n.deg, chordDeg) : n.deg;
        this.lead.triggerAttackRelease(hz(base + 24 + this.ds(deg)), n.len * sixteenth * 0.95, t, 0.5 * ll * (0.6 + 0.4 * I));
      }
    }

    // pings
    const pg = L('ping');
    if (pg > 0 && this.rng() < 0.06 * pg) {
      const d = this.pick([1, 2, 3, 5, 6]) + 7 * this.pick([1, 2]);
      this.ping.triggerAttackRelease(hz(base + 24 + this.ds(d)), 0.08, t, 0.25 + 0.25 * this.rng());
    }

    // riser across the last two bars
    if (sec.riser && barsLeft === 2 && s16 === 0) this.riser(time, barSec * 2);

    this.sectionStep++;
  }
}

export interface MusicEngine {
  start(stageId: string): Promise<void>;
  stop(fade?: number): Promise<void>;
  setIntensity(v: number): void;
  hit(strength?: number): void;
  info(): MusicInfo;
  peak(): number;
  contextState(): string;
  setVolume(db: number): void;
  dispose(): Promise<void>;
}

/** Build a soundtrack engine. The game creates one; tests create their own. */
export function createMusicEngine(options: MusicEngineOptions = {}): MusicEngine {
  const engine = new TronMusicEngine();
  if (options.getContext) engine.useContext(options.getContext);
  if (options.masterDb !== undefined) engine.setOutputDb(options.masterDb);
  return engine;
}
