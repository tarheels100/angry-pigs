import { createPhysicsAdapter } from './physics/adapter.ts';
import { createEventBus } from './core/eventBus.ts';
import { createLoop } from './core/loop.ts';
import { createCamera, type CameraApi } from './camera/camera.ts';
import { createRenderer } from './render/renderer.ts';
import { registerTheme, getTheme, listThemes, type Theme } from './render/theme.ts';
import { createPlaceholderTheme } from './render/themes/placeholder.ts';
import { createTronTheme } from './render/themes/tron.ts';
import { createPixelTheme } from './render/themes/pixel.ts';
import { createPointerSource } from './input/pointer.ts';
import { createGame } from './game/game.ts';
import { createHud } from './ui/hud.ts';
import { createScreens, bestLabel } from './ui/screens.ts';
import { loadOptions, saveOptions, type Options } from './ui/options.ts';
import { createParticleSystem } from './fx/particles.ts';
import { createTrail } from './fx/trail.ts';
import { createDebris } from './fx/debris.ts';
import { createSfx } from './audio/sfx.ts';
import { createMusicEngine, type MusicEngine } from './audio/tronEngine.ts';
import { createSaveStore, memoryStore, type KeyValueStore } from './game/save.ts';
import { WORLD, WORLD_MAX, LEVELS, levelAt, loadLevel, type LevelDef } from './levels/index.ts';
import { draftFromJson, draftToJson, pieceAnchor, type Draft, type Piece } from './levels/draft.ts';
import { createEditor, TOOL_CURSORS, type EditorTool } from './ui/editor.ts';
import { createEditorOverlay } from './ui/editorOverlay.ts';
import { pigType } from './game/pigs.ts';

/**
 * Entry point and wiring: level -> physics -> game -> renderer, with pointer input
 * mapped through the camera. Presentation state lives here; the simulation never
 * reads the DOM.
 */

const canvas = document.getElementById('stage') as HTMLCanvasElement | null;
const hudEl = document.getElementById('hud') as HTMLElement | null;
const appEl = document.getElementById('app') as HTMLElement | null;

if (!canvas || !hudEl || !appEl) {
  console.error('angry-pigs: missing #stage, #hud or #app');
} else {
  // Themes are registered here; switching one is the M12 acceptance check.
  registerTheme(createTronTheme());
  registerTheme(createPlaceholderTheme());
  registerTheme(createPlaceholderTheme({ background: '#151a20', pig: '#7fd6a0', bird: '#ff8a5c' }, 'placeholder-dark'));
  // Second theme through the contract only (M12): no pipeline change was needed.
  registerTheme(createPixelTheme());

  const store = browserStore();
  // Player options (M19): persisted settings pick the theme, sound, and effects we start with.
  let options: Options = loadOptions(store);
  let theme: Theme = getTheme(listThemes().includes(options.themeId) ? options.themeId : 'tron');

  const bus = createEventBus();
  // The simulation can host editor stages up to WORLD_MAX; each level's own bounds still frame it.
  const adapter = createPhysicsAdapter({ width: WORLD_MAX.width, height: WORLD_MAX.height, gravityY: 1, frictionAir: 0.001 });
  const renderer = createRenderer(canvas, theme);
  const hud = createHud(hudEl);
  let camera: CameraApi = createCamera(renderer.viewport(), WORLD);
  /** The bounds of the level currently loaded, used to reframe when the editor closes (M29). */
  let loadedBounds = WORLD;
  /** Whether the editor holds the simulation; gameplay paths leave the camera alone while it does. */
  let editing = false;

  /** Paint one frame. Assigned once the systems exist; `refit` and the paused title screen
   * both need it, because resizing clears the canvas and a paused loop repaints nothing. */
  let repaint: (() => void) | null = null;

  function refit(): void {
    // Use the canvas's layout size (clientWidth/clientHeight) for the viewport so it matches
    // the coordinate system used by pointer events (which are relative to getBoundingClientRect()
    // but map 1:1 to the layout box). This avoids a fractional-pixel scale mismatch that caused
    // the crosshair to drift horizontally.
    const cssWidth = Math.max(canvas!.clientWidth, 1);
    const cssHeight = Math.max(canvas!.clientHeight, 1);
    renderer.resize(cssWidth, cssHeight);
    camera = createCamera(renderer.viewport(), camera.world());
    camera.setZoom(camera.fitZoom());
    camera.panTo(camera.world().width / 2, camera.world().height / 2);
    repaint?.();
  }

  refit();
  window.addEventListener('resize', refit);

  let levelIndex = 0;
  /**
   * A stage loaded from somewhere other than the editor while editing was open (M29). The next
   * time the panel opens it starts from this stage, so the panel never describes a stage the
   * canvas no longer holds.
   */
  let adoptOnOpen: LevelDef | null = null;
  /** Set when a cleared stage should advance; the timer is cleared by manual actions. */
  let advanceTimer: number | null = null;

  /** Best-result persistence (docs/adr.md D24). `localStorage` when the browser offers
   * it and tolerates a probe write; otherwise in-memory so the game still runs. */
  const save = createSaveStore(browserStore());

  function browserStore(): KeyValueStore {
    const storage = (window as unknown as { localStorage?: Storage }).localStorage;
    if (!storage) return memoryStore();
    const probe = 'angry-pigs:probe';
    try {
      storage.setItem(probe, '1');
      storage.removeItem(probe);
    } catch {
      return memoryStore();
    }
    return {
      get: (key) => storage.getItem(key),
      set: (key, value) => storage.setItem(key, value),
      remove: (key) => storage.removeItem(key),
    };
  }

  function bestLabel(record: { stars: number; score: number } | null): string {
    return record ? `best ${'★'.repeat(record.stars)} ${record.score}` : '';
  }

  function hudBest(record: { stars: number; score: number } | null): string | null {
    return record ? bestLabel(record) : null;
  }

  function levelLabel(index: number): string {
    return `stage ${index + 1}/${LEVELS.length}`;
  }

  function loadLevelIndex(index: number): void {
    gameplayCameraFocus = null;
    gameplayPanning = false;
    if (advanceTimer !== null) {
      clearTimeout(advanceTimer);
      advanceTimer = null;
    }
    levelIndex = ((index % LEVELS.length) + LEVELS.length) % LEVELS.length;
    const def = levelAt(levelIndex);
    game.loadLevel(loadLevel(def));
    hud.setLevel(levelLabel(levelIndex));
  }

  // Subscribe before constructing the game, so the first level's load event is seen.
  bus.on('levelLoaded', (e) => {
    loadedBounds = e.bounds;
    // While the editor holds the stage the author's framing is the point: a preview load must not
    // re-fit the view and throw away their zoom and pan (M29). Framing is restored when the editor
    // closes.
    if (editing) return;
    camera.setWorld(e.bounds);
    hud.setBest(hudBest(save.best(e.levelId)));
    hud.message(`${e.name} — ${e.ammo} pigs · drag to aim, release to fire`);
  });

  bus.on('levelWon', (e) => {
    gameplayCameraFocus = null;
    gameplayPanning = false;
    const best = save.record(e.levelId, { score: e.score, stars: e.stars, launches: game.rules.snapshot().launches });
    hud.setBest(hudBest(best));
    hud.message(`stage cleared: ${e.levelId} · ${e.score} · ${e.stars} stars · best ${best.score}`);
    if (levelIndex + 1 < LEVELS.length) {
      advanceTimer = window.setTimeout(() => loadLevelIndex(levelIndex + 1), 1400);
    } else {
      hud.message(`all stages cleared · ${e.score} · press R to replay`);
    }
  });

  bus.on('levelLost', (e) => hud.message(`stage failed: ${e.levelId} · press R to restart`));

  const game = createGame({ level: loadLevel(levelAt(0)), adapter, bus });
  hud.setLevel(levelLabel(0));

  // Presentation effects (M11). They subscribe to the same events the HUD does and
  // never touch the simulation.
  const particles = createParticleSystem();
  /** The flying pig's recent path, painted behind entities (M15). */
  const trail = createTrail();
  /** Fragments of destroyed blocks: they fall, pile on the ground, and fade (M16). */
  const debris = createDebris({ groundTop: game.groundTop() });
  const sfx = createSfx();
  /** Procedural stage soundtrack (M25, docs/adr.md D45): a section graph performed by the engine,
   * not a fixed loop. Silent until a pointer gesture unlocks audio, and it mixes through its own
   * output gain so the impact blips keep their levels (docs/adr.md D40, D45). */
  const music: MusicEngine = createMusicEngine({ getContext: () => sfx.unlock() });
  sfx.attach(bus);
  /** Prevents a burst of key/pointer events from queueing duplicate music starts. */
  let musicStartPending = false;

  /** Gameplay energy drives the engine: filters open and layers thicken as the round heats up. */
  const INTENSITY: Record<string, number> = {
    ready: 0.25,
    aiming: 0.35,
    in_flight: 0.7,
    settling: 0.85,
    won: 1,
    lost: 0.2,
    no_ammo: 0.45,
  };
  bus.on('phaseChanged', (e) => {
    music.setIntensity(INTENSITY[e.phase] ?? 0.5);
  });

  /** Name the stage, the music if it is running, and how to fire (M17, playtest item 2). */
  function announceTrack(levelId: string, ammo: number): void {
    const info = music.info();
    // The section is blank until the scheduler's first tick, so name just the recipe when it is.
    const track =
      options.music && info.running && info.name ? `${info.name}${info.section ? ` · ${info.section}` : ''}` : null;
    hud.message(
      `${levelId} · ${track ?? (options.music ? 'no sound' : 'music off')} · ${ammo} pigs · drag to aim, release to fire · Esc menu`,
    );
  }

  /** The stage the soundtrack is currently on; a reload of the same stage must not re-start it. */
  let musicStage: string | null = null;

  /** Start the recipe and name it only once the engine really has a graph: `start` is async,
   * so announcing at call time would read a blank stage/section (M25). A restart of the stage
   * already playing just re-announces: the music keeps running, no fade out and back in —
   * track changes happen only on real level transitions. */
  function startMusic(levelId: string, ammo: number): void {
    if (options.music && levelId === musicStage && music.info().running) {
      announceTrack(levelId, ammo);
      return;
    }
    musicStage = levelId;
    if (!options.music) {
      void music.stop();
      announceTrack(levelId, ammo);
      return;
    }
    // Resume the native context in the same event turn as the user's gesture. The engine's
    // asynchronous Tone.start() then completes the unlock instead of racing the policy check.
    sfx.unlock();
    musicStartPending = true;
    void music.start(levelId).then(() => {
      musicStartPending = false;
      announceTrack(levelId, ammo);
    });
  }

  /** Unlock audio and retry a persisted music option after the first real user gesture. */
  function unlockAudio(): void {
    sfx.unlock();
    if (options.music && !music.info().running && !musicStartPending) {
      startMusic(levelAt(levelIndex).name, game.rules.snapshot().ammoLeft);
    }
  }
  // Registered after the game is built, so the first stage is announced explicitly.
  // Narrow read-only seam for browser tests (docs/browser-testing.md); nothing in the
  // game reads it, and it exposes no setters beyond the game's own API.
  const debug = window as unknown as {
    __game?: unknown;
    /** Live camera view, read through closures: `refit` re-creates the camera on resize. */
    __camera?: {
      zoom: () => number;
      world: () => { width: number; height: number };
      worldToScreen: (p: { x: number; y: number }) => { x: number; y: number };
      screenToWorld: (p: { x: number; y: number }) => { x: number; y: number };
      /** Where the camera looks, so a pan can be asserted (M28). */
      position: () => { x: number; y: number };
      panTo: (x: number, y: number) => void;
      /** Screen displacement the renderer translates by; `shake` lets a test displace the view. */
      shakeOffset: () => { x: number; y: number };
      shake: (strength: number) => void;
    };
    /** CSS size of the canvas box, so browser tests can assert the layout fills the window. */
    __viewport?: () => { cssWidth: number; cssHeight: number };
    __trail?: unknown;
    __debris?: unknown;
    /** Live soundtrack (M25): what the engine is playing and how loud its bus is. `start` is the
     * game's own API, exposed so a test can ask for a stage id the shipped levels do not have. */
    __music?: {
      playing: () => boolean;
      info: () => { stage: string | null; name: string | null; bpm: number | null; section: string; bar: number; intensity: number };
      peak: () => number;
      contextState: () => string;
      start: (stageId: string) => Promise<void>;
    };
    /** Blasts observed since load; the browser test asserts a bomb actually detonated. */
    __explosions?: number;
    /** Where each blast happened and how far it reached, so a test can measure displacement
     * of the bodies the blast actually covered (M23).
     */
    __blasts?: Array<{ x: number; y: number; radius: number }>;
    /** Current persisted options, read as a snapshot (M19). */
    __options?: () => Options;
    /** Simulation steps taken since load; used by browser probes and tests.
     * Tells "the loop is not stepping" apart from "stepping, nothing moving". */
    __steps?: () => number;
    /** The level editor (M23). Editing is presentation, so this seam exists for browser
     * tests to drive the panel; the simulation never reads it.
     */
    __editor?: {
      isOpen: () => boolean;
      open: () => void;
      close: () => void;
      /** The active cursor mode (M26). */
      tool: () => string;
      setTool: (tool: string) => void;
      /** Run the settle window, as the settle button and `s` do. */
      settle: () => void;
      pointerDown: (point: { x: number; y: number }, mods?: { shift?: boolean; ctrl?: boolean }) => void;
      pointerMove: (point: { x: number; y: number }) => void;
      /** A move with no button held: moves the crosshair only (M29). */
      pointerHover: (point: { x: number; y: number }) => void;
      pointerUp: () => void;
      /** The selected pieces (M28), so browser tests can assert multi-select, copy, and group resize. */
      selection: () => Piece[];
      key: (key: string, mods?: { shift?: boolean; ctrl?: boolean }) => boolean;
      overlay: () => unknown;
      draft: () => Draft;
      exportJson: () => string;
    };
    /**
     * The menu overlays (M29 seam): opening and resuming them while the editor is open is what
     * decides whether the simulation stays held.
     */
    __menu?: {
      open: (kind: 'title' | 'options') => void;
      resume: () => void;
      kind: () => 'title' | 'options' | null;
    };
    /** Whether the simulation loop is stepping. `false` means the stage is held (D46, M29). */
    __running?: () => boolean;
  };

  bus.on('levelLoaded', (e) => {
    // Soundtrack wiring lives here, not in the game: the option decides whether a recipe runs at
    // all (playtest item 2). A stage the editor invented has no recipe of its own, so the engine
    // performs stage-01's (docs/music-interface.md).
    music.setIntensity(INTENSITY[game.rules.snapshot().phase] ?? 0.5);
    // startMusic skips the engine when the stage is unchanged, so a restart (same levelId)
    // does not fade the track out and back in; only a real level transition changes tracks.
    startMusic(e.levelId, e.ammo);
  });

  // Audio follows focus: when the page is hidden or the window loses focus the shared context
  // is suspended, so the soundtrack stops sounding; focus/visibility return resumes it. Resume
  // needs a user gesture in some browsers, so the pointer/key handlers' unlockAudio() remains
  // the reliable path — the focus listener is best-effort on top.
  window.addEventListener('blur', () => sfx.suspend());
  window.addEventListener('focus', () => unlockAudio());
  // Optional chaining: the headless smoke test stubs a minimal document without listeners.
  document.addEventListener?.('visibilitychange', () => {
    if (document.hidden) sfx.suspend();
    else unlockAudio();
  });

  bus.on('impact', (e) => {
    const at = game.entities.get(e.aId) ?? game.entities.get(e.bId);
    if (at) particles.spawnBurst({ x: at.x, y: at.y }, theme.palette.outline, Math.min(8, 2 + Math.round(e.energy / 60)), 180);
    camera.shake(Math.min(0.6, e.energy / 300));
    // A stinger on the next 16th, loudness following the impact (docs/music-interface.md).
    music.hit(Math.min(1, Math.max(0.2, e.energy / 300)));
  });

  bus.on('explosion', (e) => {
    // A blast gets a wider burst and a harder shake than an ordinary impact (M18).
    // The counter is exposed for browser tests: a bomb must actually detonate.
    debug.__explosions = (debug.__explosions ?? 0) + 1;
    (debug.__blasts ??= []).push({ x: e.x, y: e.y, radius: e.radius });
    particles.spawnBurst({ x: e.x, y: e.y }, theme.palette.flash, 26, e.radius * 2.2);
    camera.shake(1);
    music.hit(1);
    if (options.debris) {
      debris.spawnFrom(
        { id: 'blast', kind: 'block', shape: 'box', material: 'glass', x: e.x, y: e.y, angle: 0, vx: 0, vy: 0, sleeping: false, destroyed: true, health: 0, impactEnergy: 0, halfWidth: e.radius / 3, halfHeight: e.radius / 3 },
        8,
        e.radius,
      );
    }
  });

  bus.on('destroyed', (e) => {
    const at = game.entities.get(e.id);
    if (at) {
      particles.spawnBurst({ x: at.x, y: at.y }, theme.palette.flash, 14, 300);
      // Crumble: fragment count follows the block's size, spread follows its width.
      const span = (at.halfWidth ?? at.radius ?? 12) * 2;
      if (options.debris) debris.spawnFrom(at, Math.min(8, 3 + Math.round(span / 20)), span);
    }
    camera.shake(0.45);
  });

  bus.on('launch', () => {
    particles.spawnBurst(game.cannon.config().origin, theme.palette.pig, 10, 220);
    camera.shake(0.3);
  });

  bus.on('levelLoaded', () => {
    particles.clear();
    trail.reset();
    // A new stage starts with a clean floor; the heap belongs to the stage that made it.
    debris.clear();
  });

  // Level editor (M23). It owns a draft of pieces and hands back a LevelDef; the preview is
  // an ordinary `loadLevel`, so an edited stage goes through the same validation and physics
  // as a shipped one (docs/level-format.md). Editing is presentation: the simulation never
  // reads the DOM, and the draft is never part of a recorded run.
  const DRAFT_KEY = 'angry-pigs:draft';
  const editor = createEditor(
    {
      onPreview: (def) => {
        // A preview is an ordinary load through the loader and builders, but **unsettled**: while
        // the panel is open a piece the author put in the air stays in the air, and nothing knocks
        // another piece over (docs/adr.md D46). The loop is stopped, so the frame is drawn once.
        game.loadLevel(loadLevel(def, { allowNoTargets: true }), { settle: false });
        hud.setLevel(`edit · ${def.name}`);
        repaint?.();
      },
      onClose: (def) => {
        // Play exactly what was authored. Reloading here matters after Clear: the editor preview
        // may be targetless, and settling the previously loaded stage would resurrect old bodies.
        game.loadLevel(loadLevel(def, { allowNoTargets: true }));
        // Restore the stage label, hand the pointer back to aiming, and resume the loop.
        hud.setLevel(levelLabel(levelIndex));
        hud.message(null);
        canvas.style.cursor = '';
        // Leaving the editor reframes the stage: the pan and the zoom were authoring tools, and
        // playing wants the whole stage on screen (M29).
        camera.setWorld(loadedBounds);
        editing = false;
        loop.start();
        repaint?.();
      },
      onSettle: () => {
        // The settle button and `s`: the same window a shipped load runs, on demand. The editor
        // moves each piece to where gravity left it (docs/adr.md D46), so the live positions are
        // what it needs back.
        game.settle();
        repaint?.();
        return game.entities.all().filter((e) => !e.destroyed);
      },
      onSave: (next) => {
        store.set(DRAFT_KEY, draftToJson(next));
        hud.message('edit: draft saved');
      },
      onLoad: () => {
        const text = store.get(DRAFT_KEY);
        if (!text) return null;
        try {
          return draftFromJson(text);
        } catch (error) {
          hud.message(`edit: saved draft unreadable — ${error instanceof Error ? error.message : String(error)}`);
          return null;
        }
      },
      stageDefs: () => LEVELS,
      onMessage: (text) => hud.message(text),
      // The cursor stays a plain arrow in every tool (M27); the mode is stated by the tinted
      // pointer dot and label the overlay paints on the stage.
      onTool: (tool) => {
        canvas.style.cursor = TOOL_CURSORS[tool];
        // The loop is stopped while editing, so a tool change repaints: handles appear the moment
        // resize mode is picked (M27).
        repaint?.();
      },
      // A stage-bounds change is an explicit framing change, unlike an ordinary preview. Reframe
      // the editing camera so the new rectangle and its handles remain visible.
      onBoundsChanged: (bounds) => {
        camera.setWorld(bounds);
        repaint?.();
      },
      // Handle grab distance is measured in screen pixels, so it needs the live zoom.
      viewZoom: () => camera.zoom(),
      // The loop is stopped while editing, so the marks on the stage only move when this repaints:
      // a selection, a hover, or a drag between previews redraws the frame without rebuilding the
      // world (M29).
      onRepaint: () => repaint?.(),
    },
    appEl,
  );

  /**
   * The editor's canvas chrome (M27): selection outline, resize handles, pointer dot. Read live
   * through a closure because the camera object is re-created on every resize.
   */
  const editorOverlay = createEditorOverlay({ zoom: () => camera.zoom() });

  /**
   * Open the editor. Editing is a hold, not a play: the loop stops, so nothing moves, falls, or
   * takes damage while the author arranges pieces — the same rule overlays use (docs/adr.md D35,
   * extended to level editing in D46).
   */
  function openEditor(): void {
    // Opening the editor while a menu is on screen is allowed — the menu is dismissed by resume,
    // which returns to editing (M29). A second open does nothing.
    if (editor.isOpen()) return;
    const cameraBefore = camera.position();
    const zoomBefore = camera.zoom();
    editing = true;
    loop.stop();
    // A stage picked from the menu while editing becomes the draft (M29). Otherwise adopt the
    // level currently loaded by the game. This makes Resume -> Edit equivalent to choosing the
    // same stage from the menu before editing.
    const current = adoptOnOpen ?? game.level.def;
    editor.adoptStage(current);
    // adoptStage() clears the editor's current draft and previews the adopted level. Keep the
    // authoring camera framing from the level already on screen rather than resetting it.
    adoptOnOpen = null;
    camera.panTo(cameraBefore.x, cameraBefore.y);
    camera.setZoom(zoomBefore);
    editor.open();
    repaint?.();
  }

  /** Toggle edit mode from the HUD or the E key. */
  function toggleEditor(): void {
    if (editor.isOpen()) editor.close();
    else openEditor();
  }

  hud.onEdit(toggleEditor);

  const pointer = createPointerSource(canvas);
  /**
   * Map a canvas point to world space the way the *drawn frame* shows it. The renderer translates
   * by the shake offset, so a press has to undo it or the editor grabs a point away from the mark
   * the user aimed at (M27: the resize handles sat to the right of where the cursor was).
   */
  function editorPoint(p: { x: number; y: number }): { x: number; y: number } {
    // The renderer paints the whole world with the camera's CSS-pixel transform. Convert the
    // pointer from canvas CSS pixels to world coordinates with that exact transform; do not add
    // a second shake correction here (the renderer already includes shake in its translation).
    return camera.screenToWorld(p);
  }
  /**
   * Camera panning while editing (M28). A press with the middle or right button drags the view
   * instead of editing a piece; "button 3" is read as the right button, and the middle button is
   * accepted too because that is what some mice and trackpads send.
   */
  let panFrom: { x: number; y: number } | null = null;
  /** Gameplay pan gesture, distinct from the editor's middle/right-button pan. */
  let gameplayPanFrom: { x: number; y: number } | null = null;
  /** Manual gameplay camera position; follow(null) would otherwise recentre it every frame. */
  let gameplayCameraFocus: { x: number; y: number } | null = null;
  /** True while a manual gameplay pan owns the camera, so follow cannot overwrite it. */
  let gameplayPanning = false;
  /** Shift is a selection modifier for canvas presses, which carry no modifier state. */
  let shiftHeld = false;
  const isPanButton = (button: number): boolean => button === 1 || button === 2;
  /** Screen-space radius around the launcher/pig where a drag aims instead of panning. */
  const AIM_HIT_RADIUS_PX = 90;

  /** Whether a canvas press is close enough to the launcher/pig to begin an aim. */
  function pressStartsAim(p: { x: number; y: number }): boolean {
    const pig = game.cannon.config().origin;
    const screen = camera.worldToScreen(pig);
    return Math.hypot(p.x - screen.x, p.y - screen.y) <= AIM_HIT_RADIUS_PX;
  }

  pointer.onDown((p, button) => {
    // Audio needs a user gesture; the first press is the natural unlock point.
    unlockAudio();
    // While the editor is open a press places or selects a piece instead of aiming (M23).
    if (editor.isOpen()) {
      if (isPanButton(button)) {
        panFrom = p;
        return;
      }
      editor.pointerDown(editorPoint(p), { shift: shiftHeld });
      return;
    }
    if (pressStartsAim(p)) {
      game.beginAim();
    } else {
      gameplayPanFrom = p;
      gameplayCameraFocus = camera.position();
      gameplayPanning = true;
    }
  });
  pointer.onMove((p) => {
    if (editor.isOpen()) {
      // A pan press moves the camera by the pointer delta, in world units (M28). The loop is
      // stopped while editing, so the pan repaints immediately.
      if (panFrom) {
        const from = editorPoint(panFrom);
        const to = editorPoint(p);
        const pos = camera.position();
        camera.panTo(pos.x - (to.x - from.x), pos.y - (to.y - from.y));
        panFrom = p;
        repaint?.();
        return;
      }
      // A held press moves the selected piece; the drag commits on release (M24). The editor
      // repaints through its own onRepaint dep, so the outline and the dot follow the drag (M29).
      editor.pointerMove(editorPoint(p));
      return;
    }
    if (gameplayPanFrom) {
      // Apply only the incremental pointer delta. The previous implementation sampled the
      // already-moving camera as the next gesture base, then the follow loop interpolated
      // toward it, which made panning accelerate, drift, and oscillate.
      const dx = (p.x - gameplayPanFrom.x) / camera.zoom();
      const dy = (p.y - gameplayPanFrom.y) / camera.zoom();
      gameplayPanFrom = p;
      const focus = gameplayCameraFocus ?? camera.position();
      camera.panTo(focus.x - dx, focus.y - dy);
      gameplayCameraFocus = camera.position();
      return;
    }
    game.dragAim(camera.screenToWorld(p));
  });
  /**
   * With no button held the pointer only moves the editor's crosshair (M29). Aiming never follows
   * hover, so this reaches the editor only while it is open.
   */
  pointer.onHover((p) => {
    if (editor.isOpen() && !panFrom) editor.pointerHover(editorPoint(p));
  });
  pointer.onUp(() => {
    if (editor.isOpen()) {
      if (panFrom) {
        panFrom = null;
        return;
      }
      editor.pointerUp();
      return;
    }
    if (gameplayPanFrom) {
      gameplayPanFrom = null;
      return;
    }
    game.releaseAim();
  });
  pointer.onCancel(() => {
    if (editor.isOpen()) {
      panFrom = null;
      editor.pointerUp();
      return;
    }
    gameplayPanFrom = null;
    game.cancelAim();
  });

  // A middle-button press would start the browser's autoscroll, and a right-button press would
  // open the context menu, both of which interrupt a camera pan (M28).
  canvas.addEventListener('mousedown', (e: MouseEvent) => {
    if (editor.isOpen() && (e.button === 1 || e.button === 2)) e.preventDefault();
  });
  canvas.addEventListener('contextmenu', (e: MouseEvent) => {
    if (editor.isOpen()) e.preventDefault();
  });

  hud.onRestart(() => {
    // Restarting loads a level with its warmup window, so it has to be a decision to leave the
    // editor rather than a surprise inside it (M29).
    if (editor.isOpen()) editor.close();
    game.restart();
    hud.message(null);
  });

  // Title + options overlays (M19). DOM chrome, not canvas: the theme contract has no
  // notion of a menu. While a menu is open the loop is stopped, so an overlay can never
  // step physics (docs/adr.md D35).
  function applyOptions(next: Options): void {
    options = next;
    saveOptions(store, options);
    // An id that is no longer registered (a theme removed in a later build) falls back.
    const themeId = listThemes().includes(options.themeId) ? options.themeId : 'tron';
    theme = getTheme(themeId);
    renderer.setTheme(theme);
    sfx.setMuted(!options.sound);
    // The soundtrack is off unless the player turns it on (playtest item 2): the stage recipe
    // only runs when the option says so.
    if (options.music) {
      startMusic(levelAt(levelIndex).name, game.rules.snapshot().ammoLeft);
    } else {
      void music.stop();
      announceTrack(levelAt(levelIndex).name, game.rules.snapshot().ammoLeft);
    }
    // Turning an effect off also removes what is already on screen.
    if (!options.trail) trail.reset();
    if (!options.debris) debris.clear();
  }

  const screens = createScreens(appEl, {
    stages: () => LEVELS.map((def, index) => ({ index, name: def.name, best: save.best(def.name) })),
    themes: () => listThemes().map((id) => ({ id, name: getTheme(id).name })),
    options: () => options,
    pickStage: (index) => {
      stageFromMenu(index);
    },
    changeOptions: (next) => {
      applyOptions(next);
      screens.showOptions();
    },
    resetBest: () => {
      save.clear(LEVELS.map((def) => def.name));
      hud.setBest(null);
      hud.message('best scores forgotten');
      screens.showTitle();
    },
    // Closing the overlay hands control back to the game: the loop has to resume or the
    // round stays paused with the menu gone (playtest item 8). Overlay buttons route
    // through this callback; the keyboard path calls closeOverlay() directly.
    onClose: () => {
      hud.message(null);
      // A menu opened while the editor was open is a pause on top of a pause: resuming it returns
      // to editing, and the simulation stays held (M29).
      if (!editor.isOpen()) loop.start();
      else repaint?.();
      unlockAudio();
    },
  });

  function openOverlay(kind: 'title' | 'options'): void {
    loop.stop();
    if (kind === 'title') screens.showTitle();
    else screens.showOptions();
  }

  function closeOverlay(): void {
    screens.hide();
    // Same rule as the overlay's close callback: an open editor keeps the hold (M29).
    if (!editor.isOpen()) loop.start();
    unlockAudio();
  }

  /**
   * Choosing a stage from the menu (button or digit key) leaves the editor: the edit is committed
   * and settled, then the chosen stage is loaded and played (M29). Loading a level underneath an
   * open editor would leave the panel describing a stage the world no longer holds.
   */
  function stageFromMenu(index: number): void {
    // Editing ends first, so the picked stage settles and plays rather than waiting under a menu,
    // and the next open starts from the stage that is now on screen (M29).
    if (editor.isOpen()) editor.close();
    loadLevelIndex(index);
    adoptOnOpen = levelAt(index);
    if (screens.openKind() !== null) closeOverlay();
  }

  hud.onMenu(() => openOverlay('title'));

  window.addEventListener('wheel', (e) => {
    // Wheel zooms; aiming stays pointer-driven so zoom cannot change a pull.
    camera.zoomBy(e.deltaY > 0 ? 0.9 : 1.1);
    e.preventDefault();
    // The loop is stopped while editing (D46), so a zoom only shows up if this repaints (M28).
    if (editor.isOpen()) repaint?.();
  }, { passive: false });

  window.addEventListener('keyup', (e) => {
    shiftHeld = e.shiftKey;
  });

  window.addEventListener('keydown', (e) => {
    // A keypress is a valid gesture for resuming audio. This also retries a persisted music
    // option whose first, pre-gesture start was refused by the browser.
    unlockAudio();
    // While the editor is open its own keys take precedence (1..9 pick a piece, u or Ctrl+Z undo,
    // Ctrl+A selects the stage, d deletes the selection, [ ] nudge, , and . turn, Enter or the
    // "close and play" button leave; Escape switches to the select tool).
    const mods = { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey };
    shiftHeld = e.shiftKey;
    // A menu on screen owns the keyboard; the editor's keys only apply when no overlay is open
    // (M29), so Escape closes the menu instead of switching the editor's tool.
    if (screens.openKind() === null && editor.isOpen() && editor.key(mods.ctrl ? e.key.toLowerCase() : e.key, mods)) return;
    switch (e.key) {
      case 'e':
        toggleEditor();
        break;
      case 't': {
        const ids = listThemes();
        const next = ids[(ids.indexOf(options.themeId) + 1) % ids.length]!;
        applyOptions({ ...options, themeId: next });
        hud.message(`theme: ${theme.name}`);
        break;
      }
      case 'r':
        // Loading a level runs its warmup window, so these leave the editor rather than dropping
        // gravity on an editing session (M29).
        if (editor.isOpen()) editor.close();
        game.restart();
        hud.message(null);
        break;
      case 'n':
        if (editor.isOpen()) editor.close();
        loadLevelIndex(levelIndex + 1);
        break;
      case 'p':
        if (editor.isOpen()) editor.close();
        loadLevelIndex(levelIndex - 1);
        break;
      case 'm':
        // M for music: the soundtrack is the one effect a player wants to opt into (item 2).
        sfx.unlock();
        applyOptions({ ...options, music: !options.music });
        hud.message(options.music ? 'music: on' : 'music: off');
        break;
      case 'Escape':
        // The menu is the way out of a stage you cannot clear; Esc also closes it.
        if (screens.openKind() !== null) closeOverlay();
        else openOverlay('title');
        break;
      case 'o':
        openOverlay(screens.openKind() === 'options' ? 'title' : 'options');
        break;
      case '1':
      case '2':
      case '3':
      case '4':
      case '5':
      case '6': {
        const index = Number(e.key) - 1;
        if (index < LEVELS.length) stageFromMenu(index);
        break;
      }
      case 'F2':
        renderer.setDebug(!renderer.debugEnabled(), () => ({ fps: lastFps, steps: loop.stepsTaken(), elapsed: performance.now() / 1000 }));
        break;
    }
  });

  /** Track the projectile while it flies; return to the level centre otherwise. */
  function followTarget(): { x: number; y: number } | null {
    // A manual gameplay pan owns the camera between shots. During flight the projectile takes
    // over again so the player can still follow the pig.
    if (gameplayPanning && game.rules.snapshot().phase !== 'in_flight') {
      return camera.position();
    }
    if (game.rules.snapshot().phase !== 'in_flight') return gameplayCameraFocus;
    const pig = game.entities.byKind('pig')[0];
    return pig ? { x: pig.x, y: pig.y } : null;
  }

  let lastFps = 0;

  function drawFrame(): void {
    const frame = game.frame();
    const pigColour = theme.palette.pig;
    renderer.draw(
      {
        camera,
        phase: game.rules.snapshot().phase,
        aim: frame.aim ? { origin: frame.aim.origin, pull: frame.aim.pull, trajectory: frame.trajectory } : null,
      },
      frame.entities.all(),
      {
        // Trail and debris sit behind entities; particles and flashes sit above them.
        behind: [
          ...(options.trail ? [{ paint: (ctx: CanvasRenderingContext2D) => trail.paint(ctx, pigColour) }] : []),
          ...(options.debris ? [{ paint: (ctx: CanvasRenderingContext2D) => debris.paint(ctx, theme.palette.materials) }] : []),
        ],
        // Editor chrome is a front layer, so the outline and handles sit over the pieces they name.
        front: [particles, ...(editor.isOpen() ? [(editorOverlay.set(editor.overlay()), editorOverlay)] : [])],
      },
    );
    hud.update(game.rules.snapshot());
    // The launcher's queue names the next pig, so a bomb or cluster is not a surprise.
    hud.setNextPig(game.cannon.ammoLeft() > 0 ? pigType(game.cannon.nextAmmo() ?? 'basic').label : null);
  }

  const loop = createLoop({
    step: (dt) => {
      game.step(dt);
      camera.follow(followTarget(), dt);
      camera.update(dt);
      particles.update(dt);
      // Trail ages by fixed step, so a recorded run replays identically. Off means the
      // system is neither updated nor painted (M19).
      if (options.trail) trail.update(game.entities.all());
      if (options.debris) debris.update();
    },
    render: (dt) => {
      lastFps = dt > 0 ? 1 / dt : 0;
      drawFrame();
    },
  });
  loop.start();
  repaint = drawFrame;
  // Paint immediately: the title screen opens right after this and pauses the loop, so the
  // frozen frame has to be on the canvas already (playtest item 1).
  drawFrame();
  // Announce the first stage after the loop exists; the recipe itself starts on Tone's clock.
  startMusic(levelAt(levelIndex).name, game.rules.snapshot().ammoLeft);

  // Playtest item 1: the game opens on the title screen. This runs after the loop exists,
  // so opening the overlay really pauses it; the player dismisses the menu to play.
  openOverlay('title');

  // Narrow read-only seam for browser tests (docs/browser-testing.md); nothing in the
  // game reads it, and it exposes no setters beyond the game's own API.
  debug.__game = game;
  // The camera object is re-created on every resize (refit), so the seam reads the *live*
  // camera through closures rather than handing out the instance captured at load.
  debug.__camera = {
    zoom: () => camera.zoom(),
    world: () => camera.world(),
    worldToScreen: (p: { x: number; y: number }) => camera.worldToScreen(p),
    screenToWorld: (p: { x: number; y: number }) => camera.screenToWorld(p),
    position: () => camera.position(),
    panTo: (x: number, y: number) => camera.panTo(x, y),
    shakeOffset: () => camera.shakeOffset(),
    shake: (strength: number) => camera.shake(strength),
  };
  debug.__viewport = () => ({ cssWidth: canvas!.clientWidth, cssHeight: canvas!.clientHeight });
  // Read-only so browser tests can assert a flight leaves a trail (M15).
  debug.__trail = trail;
  // Same seam for debris heaps (M16).
  debug.__debris = debris;
  // Same seam for the stage soundtrack (M25): the HUD and tests read what is playing,
  // and `peak()` proves the scheduler is making signal rather than just claiming a track.
  debug.__music = {
    playing: () => music.info().running,
    info: () => music.info(),
    peak: () => music.peak(),
    contextState: () => music.contextState(),
    start: (stageId) => music.start(stageId),
  };
  // The editor is presentation chrome; browser tests drive it through this seam (M23).
  debug.__editor = {
    isOpen: () => editor.isOpen(),
    open: () => openEditor(),
    close: () => editor.close(),
    tool: () => editor.tool(),
    setTool: (tool) => editor.setTool(tool as EditorTool),
    settle: () => editor.settle(),
    pointerDown: (point, mods) => editor.pointerDown(point, mods),
    pointerMove: (point) => editor.pointerMove(point),
    pointerHover: (point) => editor.pointerHover(point),
    pointerUp: () => editor.pointerUp(),
    selection: () => editor.selection().map((p) => ({ ...p, x: pieceAnchor(p).x, y: pieceAnchor(p).y })),
    key: (key, mods) => editor.key(key, mods),
    overlay: () => editor.overlay(),
    draft: () => editor.draft(),
    exportJson: () => editor.exportJson(),
  };
  // Steps taken, so a browser probe can tell "not stepping" from "stepping, nothing moving".
  debug.__steps = () => loop.stepsTaken();
  // The loop's running flag, so a test can assert a menu opened while editing keeps the hold (M29).
  debug.__running = () => loop.running();
  debug.__menu = {
    open: (kind) => openOverlay(kind),
    resume: () => closeOverlay(),
    kind: () => screens.openKind(),
  };
  // Options are asserted across a reload by the browser test (M19).
  debug.__options = () => options;

  console.log(`angry-pigs: ${LEVELS.length} level(s), themes: ${listThemes().join(', ')}`);
}
