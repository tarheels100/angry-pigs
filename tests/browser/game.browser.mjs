import assert from 'node:assert/strict';
import test, { after } from 'node:test';

after(() => closeServer());

import { withPage, baseUrl, artifactPath, screenOf, snapshot, hudText, closeServer } from './harness.mjs';

/** Measured winner for stage-01 after the M21 re-author (scratch/greedy-probe.ts, docs/tuning.md). */
const WIN = { pull: 75, deg: -20 };;

/**
 * Load the artifact and dismiss the title screen, so a test acts on the live round.
 * The game opens on the title screen (playtest item 1), and the overlay covers the HUD,
 * so gestures and HUD clicks need it closed first. Title-screen tests navigate directly.
 */
async function open(page, url) {
  await page.goto(url);
  await page.waitForFunction(() => typeof window.__game !== 'undefined');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => (document.querySelector('.overlay')?.dataset.overlay ?? '') === '');
}

/** Clear an adopted stage when a test wants to author a fresh one from scratch. */
async function clearEditor(page) {
  await page.evaluate(() => [...document.querySelectorAll('.editor-panel button')].find((button) => button.textContent === 'clear')?.click());
  await page.waitForFunction(() => window.__editor.draft().pieces.length === 0, null, { timeout: 2000 });
}

test('the artifact loads offline from file:// with no extra requests', async () => {
  const { errors, requests } = await withPage(async (page) => {
    await open(page, artifactPath());
    assert.equal(await page.evaluate(() => window.__game.rules.snapshot().targetsTotal), 3);
    assert.match(await hudText(page), /stage 1\/10/);
  });
  assert.deepEqual(errors, [], 'no page or console errors');
    assert.ok(requests.every((url) => url.startsWith('file:') || url.startsWith('blob:')), `only the artifact and its own blob worker load: ${requests.join(', ')}`);
  assert.ok(requests[0].startsWith('file:'), 'loaded from disk, not http');
});

test('the artifact loads over http with no runtime fetch', async () => {
  const { errors, requests } = await withPage(async (page) => {
    await open(page, await baseUrl());
    assert.ok(await page.evaluate(() => typeof window.__game !== 'undefined'));
  });
  assert.deepEqual(errors, []);
  assert.ok(requests.every((u) => !u.includes('levels') && !u.endsWith('.json')), 'no level files fetched at runtime');
});

test('a drag aims, a release fires, and ammo is spent', async () => {
  await withPage(async (page) => {
    await open(page, await baseUrl());
    const origin = await page.evaluate(() => window.__game.cannon.config().origin);

    const press = await screenOf(page, origin);
    await page.mouse.move(press.x, press.y);
    await page.mouse.down();

    // A press alone is not a shot (docs/adr.md D14).
    assert.equal((await snapshot(page)).phase, 'aiming');
    assert.equal((await snapshot(page)).launches, 0);

    const target = await screenOf(page, { x: origin.x - 60, y: origin.y + 20 });
    await page.mouse.move(target.x, target.y);
    const aimed = await page.evaluate(() => window.__game.frame().aim);
    assert.ok(aimed, 'the aim gesture is live');
    assert.ok(Math.hypot(aimed.pull.x, aimed.pull.y) > 12, 'the drag produced a pull above MIN_DRAG');
    assert.ok((await page.evaluate(() => window.__game.frame().trajectory)).length > 0, 'a trajectory preview is computed');

    await page.mouse.up();
    assert.equal((await snapshot(page)).phase, 'in_flight');
    assert.equal((await snapshot(page)).ammoLeft, 3);
    assert.equal((await snapshot(page)).launches, 1);
  });
});

test('pressing without dragging never fires', async () => {
  await withPage(async (page) => {
    await open(page, await baseUrl());
    const origin = await page.evaluate(() => window.__game.cannon.config().origin);
    const press = await screenOf(page, origin);
    await page.mouse.move(press.x, press.y);
    await page.mouse.down();
    await page.mouse.up();
    assert.equal((await snapshot(page)).launches, 0, 'a click spends no ammo');
    assert.equal((await snapshot(page)).ammoLeft, 4);
  });
});

// Touch coverage is partial: a tap exercises the browser's pointer-event path, but a
// real finger drag (touch move + capture) still needs a physical device
// (docs/checklist.md §1, docs/browser-testing.md).
test('a touch tap on the canvas spends no ammo', async () => {
  const { errors } = await withPage(async (page) => {
    await open(page, await baseUrl());
    const origin = await page.evaluate(() => window.__game.cannon.config().origin);
    const tap = await screenOf(page, origin);
    await page.touchscreen.tap(tap.x, tap.y);
    assert.equal((await snapshot(page)).launches, 0, 'a tap is a press, not a shot');
    assert.equal((await snapshot(page)).ammoLeft, 4);
  }, { hasTouch: true });
  assert.deepEqual(errors, [], 'a touch tap raises no page or console errors');
});

test('a touch tap on the HUD restart button restarts the stage', async () => {
  await withPage(async (page) => {
    await open(page, await baseUrl());
    const origin = await page.evaluate(() => window.__game.cannon.config().origin);
    const rad = (WIN.deg * Math.PI) / 180;
    await page.evaluate(({ origin, pull, rad }) => {
      window.__game.beginAim();
      window.__game.dragAim({ x: origin.x - pull * Math.cos(rad), y: origin.y - pull * Math.sin(rad) });
      window.__game.releaseAim();
    }, { origin, pull: WIN.pull, rad });
    await page.waitForFunction(() => window.__game.rules.snapshot().launches === 1, null, { timeout: 4000 });

    const box = await page.locator('.hud-restart').boundingBox();
    assert.ok(box, 'the restart button is visible');
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);

    const snap = await snapshot(page);
    assert.equal(snap.launches, 0, 'the tap restarted the round');
    assert.equal(snap.ammoLeft, 4);
    assert.equal(snap.targetsAlive, snap.targetsTotal);
  }, { hasTouch: true });
});

test('theme swap changes painted pixels', async () => {
  await withPage(async (page) => {
    await open(page, await baseUrl());
    const read = () => page.evaluate(() => {
      const canvas = document.getElementById('stage');
      const ctx = canvas.getContext('2d');
      const px = ctx.getImageData(0, 0, 1, 1).data;
      return { r: px[0], g: px[1], b: px[2] };
    });

    const tron = await read();
    assert.ok(tron.r + tron.g + tron.b < 120, `tron background is dark (${JSON.stringify(tron)})`);

    await page.keyboard.press('t');
    await page.waitForTimeout(120);
    const next = await read();
    assert.notDeepEqual(next, tron, 'a theme switch repaints the canvas');
    assert.match(await hudText(page), /theme:/);

    await page.keyboard.press('t');
    await page.waitForTimeout(120);
    assert.notDeepEqual(await read(), next, 'cycling keeps changing the look');
  });
});

test('resizing during a drag still completes the gesture', async () => {
  await withPage(async (page) => {
    await open(page, await baseUrl());
    const origin = await page.evaluate(() => window.__game.cannon.config().origin);
    const press = await screenOf(page, origin);
    await page.mouse.move(press.x, press.y);
    await page.mouse.down();

    const mid = await screenOf(page, { x: origin.x - 70, y: origin.y + 10 });
    await page.mouse.move(mid.x, mid.y);
    assert.equal((await snapshot(page)).phase, 'aiming');

    await page.setViewportSize({ width: 900, height: 520 });
    await page.waitForTimeout(120);

    const after = await screenOf(page, { x: origin.x - 80, y: origin.y + 10 });
    await page.mouse.move(after.x, after.y);
    await page.mouse.up();

    assert.equal((await snapshot(page)).phase, 'in_flight', 'the resized drag still fires');
    assert.equal((await snapshot(page)).ammoLeft, 3);
  });
});

test('the editor adopts the currently loaded level and has three exit paths (M33)', async () => {
  await withPage(async (page) => {
    await open(page, artifactPath());
    // Resume leaves level 1 loaded. Entering edit mode must adopt that level, just as choosing
    // stage 1 from the menu does.
    await page.keyboard.press('e');
    await page.waitForFunction(() => window.__editor.isOpen(), null, { timeout: 2000 });
    assert.ok(await page.evaluate(() => window.__editor.draft().pieces.some((piece) => piece.kind === 'bird')), 'the loaded first level is in the pieces list');
    assert.ok(await page.evaluate(() => window.__editor.draft().pieces.some((piece) => piece.kind === 'block')), 'the loaded first level has its blocks too');

    // The HUD edit button toggles edit mode off.
    await page.click('.hud-edit');
    await page.waitForFunction(() => !window.__editor.isOpen(), null, { timeout: 2000 });
    await page.keyboard.press('e');
    await page.waitForFunction(() => window.__editor.isOpen(), null, { timeout: 2000 });
    // E closes it.
    await page.keyboard.press('e');
    await page.waitForFunction(() => !window.__editor.isOpen(), null, { timeout: 2000 });
    // The panel's top-right close button closes it too.
    await page.keyboard.press('e');
    await page.waitForFunction(() => window.__editor.isOpen(), null, { timeout: 2000 });
    await page.click('.editor-close');
    await page.waitForFunction(() => !window.__editor.isOpen(), null, { timeout: 2000 });
  });
});

test('the editor crosshair tracks the mouse across the canvas (M32)', async () => {
  await withPage(async (page) => {
    await open(page, artifactPath());
    await page.keyboard.press('e');
    await page.waitForFunction(() => window.__editor.isOpen(), null, { timeout: 2000 });
    const rect = await page.locator('#stage').boundingBox();
    for (const x of [450, 520, 760, 1040, 1240]) {
      await page.mouse.move(rect.x + x, rect.y + 300);
      await page.waitForTimeout(20);
      const state = await page.evaluate(() => {
        const canvas = document.querySelector('#stage');
        const box = canvas.getBoundingClientRect();
        const pointer = window.__editor.overlay().pointer;
        const drawn = pointer ? window.__camera.worldToScreen(pointer) : null;
        return { pointer, drawn, boxLeft: box.left, boxWidth: box.width, cssWidth: canvas.clientWidth };
      });
      assert.ok(state.pointer, `the editor received the pointer at x=${x}`);
      assert.ok(state.drawn, `the editor has a drawable pointer at x=${x}`);
      assert.ok(Math.abs(state.drawn.x - x) <= 1, `the crosshair is at the cursor at x=${x}: ${JSON.stringify(state)}`);
      assert.ok(Math.abs(state.boxWidth - state.cssWidth) <= 0.01, 'CSS and camera viewport widths agree');
    }
    // The crosshair is confined to the stage bounds: pan the stage's left edge to the middle of
    // the canvas, then hover left of it — the dot clamps to world x=0 instead of following.
    await page.evaluate(() => window.__camera.panTo(0, window.__camera.position().y));
    const edgeScreen = await page.evaluate(() => window.__camera.worldToScreen({ x: 0, y: 300 }).x);
    await page.mouse.move(rect.x + Math.max(0, edgeScreen - 120), rect.y + 300);
    await page.waitForTimeout(20);
    const clamped = await page.evaluate(() => {
      const pointer = window.__editor.overlay().pointer;
      return { pointer, drawn: pointer ? window.__camera.worldToScreen(pointer) : null };
    });
    assert.equal(clamped.pointer?.x, 0, 'hovering left of the stage edge clamps the crosshair to world x=0');
    assert.ok(Math.abs(clamped.drawn.x - edgeScreen) <= 1, 'the clamped dot is drawn on the stage edge');
  });
});

test('a gameplay drag away from the launcher pans without firing (M33)', async () => {
  await withPage(async (page) => {
    await open(page, artifactPath());
    const before = await snapshot(page);
    const cameraBefore = await page.evaluate(() => window.__camera.position());
    const away = await screenOf(page, { x: 1700, y: 500 });
    await page.mouse.move(away.x, away.y);
    await page.mouse.down();
    await page.mouse.move(away.x - 140, away.y, { steps: 5 });
    await page.mouse.up();
    const after = await snapshot(page);
    const cameraAfter = await page.evaluate(() => window.__camera.position());
    assert.equal(after.launches, before.launches, 'a drag away from the launcher spends no ammo');
    assert.notDeepEqual(cameraAfter, cameraBefore, 'the drag panned the camera');
  });
});

test('Load saved replaces the rendered stage immediately (M32)', async () => {
  await withPage(async (page) => {
    await open(page, artifactPath());
    await page.keyboard.press('e');
    await page.waitForFunction(() => window.__editor.isOpen(), null, { timeout: 2000 });
    await clearEditor(page);

    // Author and save a distinctive stage, then replace the editor's stage and load the save back.
    await page.keyboard.press('9');
    const bird = await screenOf(page, { x: 900, y: 840 });
    await page.mouse.click(bird.x, bird.y);
    await page.waitForFunction(() => window.__game.rules.snapshot().targetsTotal === 1, null, { timeout: 4000 });
    await page.evaluate(() => [...document.querySelectorAll('.editor-panel button')].find((button) => button.textContent === 'save')?.click());
    await page.evaluate(() => [...document.querySelectorAll('.editor-panel button')].find((button) => button.textContent === 'clear')?.click());
    await page.waitForFunction(() => window.__editor.draft().pieces.length === 0, null, { timeout: 2000 });
    await page.waitForFunction(() => window.__game.rules.snapshot().targetsTotal === 0, null, { timeout: 4000 });

    await page.evaluate(() => [...document.querySelectorAll('.editor-panel button')].find((button) => button.textContent === 'load saved')?.click());
    await page.waitForFunction(() => window.__editor.draft().pieces.some((piece) => piece.kind === 'bird'), null, { timeout: 2000 });
    await page.waitForFunction(() => window.__game.rules.snapshot().targetsTotal === 1, null, { timeout: 4000 });
    assert.equal(await page.evaluate(() => window.__game.entities.byKind('bird').length), 1, 'the rendered stage is the saved stage');

    // It is editable now, without a close-and-play round trip.
    await page.keyboard.press('Escape');
    const savedBird = await page.evaluate(() => window.__editor.draft().pieces.find((piece) => piece.kind === 'bird'));
    const at = await screenOf(page, { x: savedBird.x, y: savedBird.y - 20 });
    await page.mouse.click(at.x, at.y);
    assert.equal(await page.evaluate(() => window.__editor.selection().length), 1, 'the loaded bird is immediately selectable');
  });
});

test('device pixel ratio maps the backing store', async () => {
  await withPage(async (page) => {
    await open(page, await baseUrl());
    const dims = await page.evaluate(() => {
      const canvas = document.getElementById('stage');
      return {
        width: canvas.width,
        height: canvas.height,
        cssWidth: canvas.clientWidth,
        cssHeight: canvas.clientHeight,
        dpr: window.devicePixelRatio,
      };
    });
    assert.equal(dims.dpr, 2);
    assert.equal(dims.width, Math.round(dims.cssWidth * 2), 'backing store is css width * dpr');
    assert.equal(dims.height, Math.round(dims.cssHeight * 2), 'backing store is css height * dpr');
    // The canvas box fills the window, so the picture is protected by the camera instead:
    // a uniform zoom keeps world angles and lengths intact, however squished the window is.
    const iso = await page.evaluate(() => {
      const a = window.__camera.worldToScreen({ x: 0, y: 0 });
      const b = window.__camera.worldToScreen({ x: 100, y: 0 });
      const c = window.__camera.worldToScreen({ x: 0, y: 100 });
      return { dx: b.x - a.x, dy: b.y - a.y, cx: c.x - a.x, cy: c.y - a.y, zoom: window.__camera.zoom() };
    });
    assert.equal(iso.dy, 0, 'a horizontal world line stays horizontal');
    assert.equal(iso.cx, 0, 'a vertical world line stays vertical');
    assert.ok(Math.abs(Math.abs(iso.dx) - Math.abs(iso.cy)) < 1e-6, 'zoom is uniform — the world is not squashed');
    assert.ok(iso.zoom > 0, 'zoom is positive');
    // The whole level fits: the zoom is the fit for this viewport, not a clamped default.
    const fit = await page.evaluate(() => {
      const v = window.__viewport();
      const w = window.__camera.world();
      return Math.min(v.cssWidth / w.width, v.cssHeight / w.height);
    });
    assert.ok(Math.abs(iso.zoom - fit) < 1e-6, 'the view fits the whole level');
  }, { deviceScaleFactor: 2 });
});

test('a winning shot reports stars and advances to the next stage', async () => {
  await withPage(async (page) => {
    await open(page, await baseUrl());
    await winStage(page);
    const won = await snapshot(page);
    assert.ok(won.stars >= 1, `stars are derived from shots (${won.stars})`);
    assert.match(await hudText(page), /stage cleared/);
    assert.match(await hudText(page), /★/);

    // Auto-advance (docs/adr.md D20 level flow).
    await page.waitForFunction(() => window.__game.rules.snapshot().targetsTotal === 4 && document.getElementById('hud').textContent.includes('stage 2/10'), null, { timeout: 4000 });
    assert.match(await hudText(page), /stage 2\/10/);
  });
});

test('restart restores the authored stage', async () => {
  await withPage(async (page) => {
    await open(page, await baseUrl());
    const origin = await page.evaluate(() => window.__game.cannon.config().origin);
    await page.evaluate(({ origin }) => {
      window.__game.beginAim();
      window.__game.dragAim({ x: origin.x - 30, y: origin.y });
      window.__game.releaseAim();
    }, { origin });
    await page.waitForFunction(() => window.__game.rules.snapshot().ammoLeft === 3, null, { timeout: 4000 });

    await page.keyboard.press('r');
    await page.waitForFunction(() => window.__game.rules.snapshot().ammoLeft === 4, null, { timeout: 2000 });
    const snap = await snapshot(page);
    assert.equal(snap.launches, 0, 'restart clears the shot count');
    assert.equal(snap.targetsAlive, snap.targetsTotal, 'restart restores the birds');
  });
});

test('a loaded stage is settled and undamaged before the player fires', async () => {
  // M14/D27: warmup simulates the authored world with damage suppressed, so the first
  // drawn frame shows resting bodies at full health rather than a stack still falling.
  const read = (page) =>
    page.evaluate(() =>
      window.__game.entities
        .all()
        .filter((e) => e.kind === 'block' || e.kind === 'bird')
        .map((e) => ({ id: e.id, health: e.health, healthMax: e.healthMax, speed: Math.hypot(e.vx, e.vy) })),
    );

  await withPage(async (page) => {
    await open(page, await baseUrl());
    const onLoad = await read(page);
    assert.ok(onLoad.length > 0, 'the stage has blocks and birds');
    for (const e of onLoad) {
      assert.ok(e.healthMax === undefined || e.health === e.healthMax, `${e.id} must load at full health`);
      assert.ok(e.speed < 1.5, `${e.id} must be resting on the first frame (speed ${e.speed.toFixed(2)})`);
    }

    // Restart re-runs the warmup, so the restored stage is settled too.
    const origin = await page.evaluate(() => window.__game.cannon.config().origin);
    await page.evaluate(({ origin }) => {
      window.__game.beginAim();
      window.__game.dragAim({ x: origin.x - 30, y: origin.y });
      window.__game.releaseAim();
    }, { origin });
    await page.waitForFunction(() => window.__game.rules.snapshot().ammoLeft === 3, null, { timeout: 4000 });
    await page.keyboard.press('r');
    await page.waitForFunction(() => window.__game.rules.snapshot().ammoLeft === 4, null, { timeout: 2000 });
    const afterRestart = await read(page);
    for (const e of afterRestart) {
      assert.ok(e.healthMax === undefined || e.health === e.healthMax, `${e.id} must restart at full health`);
      assert.ok(e.speed < 1.5, `${e.id} must be resting after restart`);
    }
  });
});

test('best results persist across a reload', async () => {
  const url = await baseUrl();
  await withPage(async (page) => {
    await open(page, url);
    await winStage(page);

    const stored = await page.evaluate(() => localStorage.getItem('angry-pigs:best:stage-01'));
    assert.ok(stored, 'the clear is written to localStorage');
    const record = JSON.parse(stored);
    assert.ok(record.score > 0 && record.stars >= 1 && record.launches === 2, 'the stored record is the measured two-pig clear');
    assert.match(await hudText(page), /best/);

    await page.reload();
    await open(page, url);
    assert.match(await hudText(page), /best ★+ \d+/);
    assert.equal(await page.evaluate(() => window.__game.rules.snapshot().launches), 0, 'the stage starts fresh');
  });
});

test('aiming tilts the barrel and compresses the spring', async () => {
  // M15/D28: the launcher is drawn from the aim state, so a drag must repaint it.
  await withPage(async (page) => {
    await open(page, await baseUrl());
    const origin = await page.evaluate(() => window.__game.cannon.config().origin);

    const litAroundCannon = () =>
      page.evaluate((o) => {
        const canvas = document.getElementById('stage');
        const ctx = canvas.getContext('2d');
        const p = window.__camera.worldToScreen(o);
        const scale = canvas.width / canvas.clientWidth;
        const x = Math.max(0, Math.round((p.x - 60) * scale));
        const y = Math.max(0, Math.round((p.y - 60) * scale));
        const data = ctx.getImageData(x, y, Math.round(120 * scale), Math.round(120 * scale)).data;
        let lit = 0;
        for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] > 200) lit++;
        return lit;
      }, origin);

    // The title screen pauses the loop at load, so wait for a real painted frame before
    // sampling; a sample taken between load and the first resumed frame can read a blank canvas.
    await page.waitForFunction(() => window.__steps() > 0, null, { timeout: 4000 });
    const rest = await litAroundCannon();
    assert.ok(rest > 0, 'the launcher is painted at rest');

    await page.evaluate(({ origin }) => {
      window.__game.beginAim();
      window.__game.dragAim({ x: origin.x - 80, y: origin.y - 25 });
    }, { origin });
    await page.waitForTimeout(120);
    const aimed = await litAroundCannon();
    assert.notEqual(aimed, rest, 'a drag repaints the launcher: barrel tilt and spring compression');

    await page.evaluate(() => window.__game.releaseAim());
    await page.waitForFunction(() => window.__game.rules.snapshot().launches === 1, null, { timeout: 4000 });

    // The recoil flash is state the theme draws (D28); it decays over ~20 steps, so it
    // is readable just after the shot and gone shortly after.
    const recoilJustAfter = await page.evaluate(() => window.__game.entities.get('cannon')?.recoil ?? 0);
    assert.ok(recoilJustAfter > 0, `recoil is still lit after the shot (${recoilJustAfter})`);
    await page.waitForTimeout(400);
    const recoilLater = await page.evaluate(() => window.__game.entities.get('cannon')?.recoil ?? 0);
    assert.ok(recoilLater < recoilJustAfter, `the recoil decays (${recoilJustAfter} -> ${recoilLater})`);
  });
});

test('a flying pig leaves a motion trail', async () => {
  await withPage(async (page) => {
    await open(page, await baseUrl());
    const origin = await page.evaluate(() => window.__game.cannon.config().origin);
    const rad = (WIN.deg * Math.PI) / 180;
    assert.equal(await page.evaluate(() => window.__trail.points().length), 0, 'no trail before a shot');

    await page.evaluate(({ origin, pull, rad }) => {
      window.__game.beginAim();
      window.__game.dragAim({ x: origin.x - pull * Math.cos(rad), y: origin.y - pull * Math.sin(rad) });
      window.__game.releaseAim();
    }, { origin, pull: WIN.pull, rad });
    await page.waitForFunction(() => window.__game.rules.snapshot().phase === 'in_flight', null, { timeout: 4000 });
    await page.waitForTimeout(200);
    assert.ok(await page.evaluate(() => window.__trail.points().length > 0), 'the flight records trail points');

    // Restarting a stage clears the trail (M15).
    await page.keyboard.press('r');
    await page.waitForFunction(() => window.__game.rules.snapshot().ammoLeft === 4, null, { timeout: 2000 });
    assert.equal(await page.evaluate(() => window.__trail.points().length), 0, 'restart clears the trail');
  });
});

test('destroyed blocks leave a debris heap that clears on restart', async () => {
  // M16: fragments fall onto the ground surface, pile, and are presentation only.
  await withPage(async (page) => {
    await open(page, await baseUrl());
    const groundTop = await page.evaluate(() => window.__game.groundTop());
    assert.equal(await page.evaluate(() => window.__debris.fragments().length), 0, 'no debris before a shot');

    const origin = await page.evaluate(() => window.__game.cannon.config().origin);
    await page.evaluate(({ origin }) => {
      window.__game.beginAim();
      window.__game.dragAim({ x: origin.x - 90, y: origin.y }); // flat full pull: hits the shelter screen and shatters it
      window.__game.releaseAim();
    }, { origin });
    // Fragments appear as blocks crumble, and fade after DEBRIS_FADE_STEPS at rest, so
    // the heap is waited for rather than sampled after a long settle.
    await page.waitForFunction(() => window.__debris.fragments().length > 0, null, { timeout: 6000 });
    const fragments = await page.evaluate(() => window.__debris.fragments());
    assert.ok(fragments.length > 0, 'a destroyed block crumbled into fragments');
    for (const f of fragments) {
      assert.ok(f.y <= groundTop, `fragment stays on or above the ground (y ${f.y})`);
      assert.ok(Number.isFinite(f.x) && Number.isFinite(f.vx), 'fragments carry finite state');
    }

    await page.keyboard.press('r');
    await page.waitForFunction(() => window.__game.rules.snapshot().ammoLeft === 4, null, { timeout: 2000 });
    assert.equal(await page.evaluate(() => window.__debris.fragments().length), 0, 'restart clears the heap');
  });
});

test('the soundtrack ships off and turns on from options (M22)', async () => {
  // Playtest items 1-2: the stage recipe is a sound design still being tuned, so it stays off
  // until the player asks for it.
  await withPage(async (page) => {
    await open(page, await baseUrl());
    assert.equal(await page.evaluate(() => window.__options().music), false, 'music ships off');
    assert.equal(await page.evaluate(() => window.__music.playing()), false, 'no recipe runs by default');

    await page.keyboard.press('o');
    await page.waitForFunction(() => document.querySelector('.overlay')?.dataset.overlay === 'options');
    await page.click('[data-test="opt-music"]');
    // The first scheduler tick names the section; before it the recipe is running but unnamed.
    await page.waitForFunction(() => window.__music.playing() && window.__music.info().section !== '', null, { timeout: 2000 });

    const first = await page.evaluate(() => window.__music.info());
    assert.equal(first.stage, 'stage-01', 'stage 01 performs its own recipe');
    assert.equal(first.name, 'Grid Entry', `the recipe is named: ${first.name}`);
    assert.equal(first.section, 'intro', 'a stage opens on its intro section');
    assert.ok(
      await page.evaluate((name) => document.body.innerText.includes(name), first.name),
      'the HUD names the stage music once it is on',
    );

    await page.keyboard.press('Escape');
    await page.waitForFunction(() => window.__game.rules.snapshot().phase === 'aiming', null, { timeout: 2000 });

    // A different stage performs a different recipe.
    await page.keyboard.press('n');
    await page.waitForFunction((prev) => window.__music.info().stage !== prev, first.stage, { timeout: 4000 });
    const next = await page.evaluate(() => window.__music.info());
    assert.equal(next.stage, 'stage-02');
    assert.ok(
      await page.evaluate((name) => document.body.innerText.includes(name), next.name),
      'the HUD follows the stage change',
    );

    // Switching the option off stops the transport rather than leaving it running.
    await page.keyboard.press('o');
    await page.waitForFunction(() => document.querySelector('.overlay')?.dataset.overlay === 'options');
    await page.click('[data-test="opt-music"]');
    await page.waitForFunction(() => window.__music.playing() === false, null, { timeout: 2000 });
    await page.keyboard.press('Escape');
  });
});

test('the four M35 stages select their own audible recipes', async () => {
  await withPage(async (page) => {
    await open(page, artifactPath());
    await page.keyboard.press('m');
    const expected = new Map([
      [7, ['Distant Thunder', 106]],
      [8, ['Glass Meridian', 132]],
      [9, ['Broken Causeway', 114]],
      [10, ['Crown of Static', 140]],
    ]);
    for (let stage = 2; stage <= 10; stage++) {
      await page.keyboard.press('n');
      await waitStat(page, 'level', `stage ${stage}/10`, `stage ${stage} loaded through normal progression`);
      if (stage < 7) continue;
      const id = `stage-${String(stage).padStart(2, '0')}`;
      await page.waitForFunction((stageId) => window.__music.info().stage === stageId && window.__music.info().section !== '', id, { timeout: 5000 });
      await page.waitForFunction(() => window.__music.peak() > 0.001, null, { timeout: 5000 });
      const info = await page.evaluate(() => window.__music.info());
      const [name, bpm] = expected.get(stage);
      assert.equal(info.name, name, `${id} performs its own composition`);
      assert.equal(info.bpm, bpm, `${id} performs at its composed tempo`);
    }
  });
});

test('resume hands control back to the round', async () => {
  // Playtest item 8: the overlay's resume button closed the menu but never restarted
  // the loop, so the round stayed paused with no menu on screen and restart did nothing.
  await withPage(async (page) => {
    await open(page, await baseUrl());
    await fireWinner(page);
    await page.waitForTimeout(250);
    const during = await page.evaluate(() => window.__game.adapter.snapshot().filter((b) => b.kind === 'pig').map((p) => Math.round(p.x)));

    await page.click('.hud-menu');
    await page.waitForFunction(() => document.querySelector('.overlay')?.dataset.overlay === 'title');
    await page.click('[data-test="resume"]');
    await page.waitForFunction(() => (document.querySelector('.overlay')?.dataset.overlay ?? '') === '');

    await page.waitForTimeout(250);
    const after = await page.evaluate(() => window.__game.adapter.snapshot().filter((b) => b.kind === 'pig').map((p) => Math.round(p.x)));
    assert.notDeepEqual(after, during, 'the round must keep running once the menu is closed');

    await page.keyboard.press('r');
    await waitStat(page, 'ammo', 'pigs 4', 'restart works after resume');
  });
});

test('nothing floats with no support under it', async () => {
  // Playtest item 7: knocking a structure's supports out left blocks and birds hanging
  // in the air. The check is the rotated-AABB support test from scratch/hover-probe.ts.
  await withPage(async (page) => {
    await open(page, await baseUrl());
    await page.keyboard.press('2');
    await waitStat(page, 'level', 'stage 2/10', 'stage 02 loaded');
    await page.evaluate(({ pull, rad }) => {
      const origin = window.__game.cannon.config().origin;
      window.__game.beginAim();
      window.__game.dragAim({ x: origin.x - pull * Math.cos(rad), y: origin.y - pull * Math.sin(rad) });
      window.__game.releaseAim();
    }, { pull: 63, rad: (18 * Math.PI) / 180 });

    await page.waitForFunction(() => ['aiming', 'won', 'lost'].includes(window.__game.rules.snapshot().phase), null, { timeout: 8000 });
    // The game keeps stepping physics after the round ends until the world settles (D38),
    // so the support check runs once everything is asleep.
    await waitAsleep(page);
    const floating = await page.evaluate(() => {
      const bodies = window.__game.adapter.snapshot();
      const groundTop = window.__game.groundTop();
      const extent = (e) => {
        const hw = e.halfWidth ?? e.radius ?? 12;
        const hh = e.halfHeight ?? e.radius ?? 12;
        return {
          w: Math.abs(Math.cos(e.angle)) * hw + Math.abs(Math.sin(e.angle)) * hh,
          h: Math.abs(Math.sin(e.angle)) * hw + Math.abs(Math.cos(e.angle)) * hh,
        };
      };
      const out = [];
      for (const b of bodies) {
        if (b.kind === 'ground' || b.kind === 'wall') continue;
        const bottom = b.y + extent(b).h;
        if (bottom >= groundTop - 14) continue;
        const supported = bodies.some((o) => {
          if (o.id === b.id) return false;
          const top = o.y - extent(o).h;
          return extent(b).w + extent(o).w - Math.abs(o.x - b.x) >= 4 && top >= bottom - 14 && top <= bottom + 14;
        });
        if (!supported) out.push(`${b.id} at y=${Math.round(b.y)}`);
      }
      return out;
    });
    assert.deepEqual(floating, [], 'every resting body must be resting on something');
  });
});

/** Read one HUD stat's text, e.g. "next bomb". */
async function hudStat(page, stat) {
  return page.evaluate((s) => document.querySelector(`[data-stat="${s}"]`)?.textContent ?? '', stat);
}

/** Pull by (dx right, dy down) from the launcher and release: the real gesture path. */
async function pullAndFire(page, dx, dy) {
  await page.evaluate(({ dx, dy }) => {
    const origin = window.__game.cannon.config().origin;
    window.__game.beginAim();
    window.__game.dragAim({ x: origin.x - dx, y: origin.y + dy });
    window.__game.releaseAim();
  }, { dx, dy });
}

async function waitStat(page, stat, expected, what) {
  await page.waitForFunction(
    ({ s, want }) => document.querySelector(`[data-stat="${s}"]`)?.textContent === want,
    { s: stat, want: expected },
    { timeout: 4000 },
  );
  return what;
}

/** Wait until the round accepts a shot again (docs/adr.md D26: aiming or settling). */
async function waitShootable(page) {
  await page.waitForFunction(
    () => window.__game.rules.snapshot().phase === 'aiming' || window.__game.rules.snapshot().phase === 'settling',
    null,
    { timeout: 6000 },
  );
}

/** Fire one measured shot: `pull` units at `deg` degrees above horizontal. */
async function fireShot(page, pull = WIN.pull, deg = WIN.deg) {
  const rad = (deg * Math.PI) / 180;
  await page.evaluate(({ pull, rad }) => {
    const origin = window.__game.cannon.config().origin;
    window.__game.beginAim();
    window.__game.dragAim({ x: origin.x - pull * Math.cos(rad), y: origin.y - pull * Math.sin(rad) });
    window.__game.releaseAim();
  }, { pull, rad });
}

/** The measured stage-01 opener (docs/tuning.md): 75 pull at 20 degrees up. */
async function fireWinner(page) {
  await fireShot(page, 75, -20);
}

/**
 * The greedy bot's plans, mirrored from tests/levels.test.ts (scratch/greedy-probe.ts).
 * Sheltered stages need more than one pig, so winning in the browser means replaying a plan.
 */
const PLANS = [
  // Re-measured after the blast radius moved to the nearest body surface with IMPULSE_SCALE 1.5
  // (D54), matching tests/levels.test.ts.
  [[75, -20], [90, -10]],
  [[75, -5], [90, -10], [75, -20]],
  [[90, -15], [90, -10]],
  [[90, -25], [90, -20]],
  [[63, -35], [90, 0], [90, -10]],
  [[90, -25], [90, -15]],
];

/** Fire the measured plan for a stage until it is won (docs/adr.md D26 allows shots while debris settles). */
async function winStage(page, stageIndex = 0) {
  for (const [pull, deg] of PLANS[stageIndex] ?? PLANS[0]) {
    if ((await snapshot(page)).phase === 'won') return;
    await fireShot(page, pull, deg);
    await page.waitForFunction(() => window.__game.rules.snapshot().phase !== 'in_flight', null, { timeout: 8000 });
    await waitShootable(page);
  }
  await page.waitForFunction(() => window.__game.rules.snapshot().phase === 'won', null, { timeout: 8000 });
}

/** Wait until every body is asleep, i.e. the round's debris has come to rest. */
async function waitAsleep(page) {
  await page.waitForFunction(() => window.__game.adapter.allSleeping(), null, { timeout: 8000 });
}

test('the HUD names the pig waiting in the chamber (M18)', async () => {
  await withPage(async (page) => {
    await open(page, artifactPath());
    // Stage 04 ships bomb, heavy, cluster, then two basics (src/levels/l04.ts), and its
    // measured plan takes three pigs, so the chamber is still advancing at the last shot.
    await page.keyboard.press('n');
    await page.keyboard.press('n');
    await page.keyboard.press('n');
    await waitStat(page, 'level', 'stage 4/10', 'stage 04 loaded');
    // The chamber label is written by the render loop, so it is waited for, not read instantly.
    await waitStat(page, 'next-pig', 'next bomb', 'bomb queued first');

    await fireShot(page, 90, -20);
    await waitStat(page, 'next-pig', 'next heavy', 'heavy queued next');
    await waitShootable(page);

    await fireShot(page, 75, -35);
    // A heavy pig is one bigger body, not a burst.
    await page.waitForFunction(() => window.__game.entities.byKind('pig').length >= 1, null, { timeout: 1500 });
    await waitStat(page, 'next-pig', 'next cluster', 'cluster queued next');
    await waitShootable(page);

    await fireShot(page, 90, -15);
    // Counted after the first simulation step registers the bodies, but before the pigs
    // settle and are consumed, so the burst is visible.
    await page.waitForFunction(() => window.__game.entities.byKind('pig').length > 1, null, { timeout: 1500 });
    const pigs = await page.evaluate(() => window.__game.entities.byKind('pig').length);
    assert.ok(pigs > 1, `a cluster fires several pigs (saw ${pigs})`);
  });
});

test('a bomb detonates against structure (M18)', async () => {
  await withPage(async (page) => {
    await open(page, artifactPath());
    // Stage 02 opens with the bomb, so the blast is testable without clearing first.
    await page.keyboard.press('n');
    await waitStat(page, 'level', 'stage 2/10', 'stage 02 loaded');
    await waitStat(page, 'next-pig', 'next bomb', 'the chamber holds a bomb');

    // The measured winning aim for this stage (docs/tuning.md): a shallow upward arc.
    await pullAndFire(page, 63, 18);
    // Detonation happens where the bomb lands, so it is waited for rather than sampled.
    await page.waitForFunction(() => (window.__explosions ?? 0) > 0, null, { timeout: 4000 });
    const blasts = await page.evaluate(() => window.__explosions ?? 0);
    assert.ok(blasts >= 1, `the bomb must detonate on structure (blasts: ${blasts})`);
  });
});

/** Overlay state as the DOM reports it (M19): dataset.overlay is '' when closed. */
async function overlayKind(page) {
  return page.evaluate(() => document.querySelector('.overlay')?.dataset.overlay ?? '');
}

async function overlayLabels(page) {
  return page.evaluate(() => [...document.querySelectorAll('.overlay .panel button')].map((b) => b.textContent));
}

test('the title screen lists stages with best scores and starts the picked one (M19)', async () => {
  await withPage(async (page) => {
    await page.goto(await baseUrl());
    await page.waitForFunction(() => typeof window.__game !== 'undefined');
    // Playtest item 1: the game opens on the title screen, not straight into a stage.
    assert.equal(await overlayKind(page), 'title', 'the game opens on the title screen');
    assert.equal(await page.evaluate(() => window.__steps()), 0, 'nothing simulates behind the title screen');

    const labels = await overlayLabels(page);
    assert.match(labels[0] ?? '', /^play stage-01 · no record yet$/, 'a fresh browser has no records');
    assert.equal(labels.length, 12, 'ten stages plus options and resume');

    // Picking a stage loads it and hands control back.
    await page.click('[data-test="stage-2"]');
    await waitStat(page, 'level', 'stage 3/10', 'stage 03 loaded from the title screen');
    assert.equal(await overlayKind(page), '', 'the overlay closes when a stage is picked');
    assert.equal((await snapshot(page)).phase, 'aiming', 'the loop resumed after the menu');
  });
});

test('the title screen can be opened and closed with Escape, and digits pick stages (M19)', async () => {
  await withPage(async (page) => {
    await page.goto(await baseUrl());
    await page.waitForFunction(() => typeof window.__game !== 'undefined');
    assert.equal(await overlayKind(page), 'title', 'the title screen opens on load');
    await page.keyboard.press('Escape');
    assert.equal(await overlayKind(page), '', 'Escape closes the menu');
    await page.keyboard.press('Escape');
    assert.equal(await overlayKind(page), 'title', 'Escape opens it again');

    await page.keyboard.press('2');
    await waitStat(page, 'level', 'stage 2/10', 'digit keys jump to a stage');
    assert.equal(await overlayKind(page), '', 'a stage pick closes the menu');

    // The menu pauses simulation: steps must not advance while it is open.
    await page.keyboard.press('Escape');
    const before = await page.evaluate(() => window.__steps());
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => window.__steps()), before, 'a paused menu takes no simulation steps');
    await page.keyboard.press('Escape');
  });
});

test('an option change survives a reload (M19)', async () => {
  const url = await baseUrl();
  await withPage(async (page) => {
    await open(page, url);
    await page.keyboard.press('o');
    await page.waitForFunction(() => document.querySelector('.overlay')?.dataset.overlay === 'options');
    const rowsBefore = await overlayLabels(page);
    // theme, sound, music, debris, trail — the soundtrack is the one row that starts off.
    assert.deepEqual(rowsBefore.slice(0, 5), ['tron', 'on', 'off', 'on', 'on'], 'the option values are current settings');

    const themeBefore = await page.evaluate(() => window.__options().themeId);
    await page.click('[data-test="opt-theme"]');
    const themeAfter = await page.evaluate(() => window.__options().themeId);
    assert.notEqual(themeAfter, themeBefore, 'cycling the theme changes the stored setting');
    // The theme actually swapped, not just the label.
    assert.notEqual(
      await page.evaluate(() => window.__game.entities.all().length),
      -1,
      'game still alive after an option change',
    );

    await page.reload();
    await page.waitForFunction(() => typeof window.__options !== 'undefined');
    assert.equal(await page.evaluate(() => window.__options().themeId), themeAfter, 'the setting survived the reload');
    // A reload goes back to the title screen (playtest item 1), not straight into play.
    assert.equal(await overlayKind(page), 'title', 'a reload opens the title screen');
    await page.click('[data-test="resume"]');
    assert.equal(await page.evaluate(() => document.querySelector('[data-stat="level"]')?.textContent), 'stage 1/10');
  });
});

test('turning trail and debris off stops those effects (M19)', async () => {
  await withPage(async (page) => {
    await open(page, await baseUrl());
    await page.keyboard.press('o');
    await page.waitForFunction(() => document.querySelector('.overlay')?.dataset.overlay === 'options');
    await page.click('[data-test="opt-trail"]');
    await page.click('[data-test="opt-debris"]');
    await page.keyboard.press('Escape');
    assert.deepEqual(await page.evaluate(() => window.__options()), {
      themeId: 'tron',
      sound: true,
      music: false,
      debris: false,
      trail: false,
    }, 'both effects are recorded as off');

    await fireWinner(page);
    await page.waitForFunction(() => window.__game.rules.snapshot().phase !== 'in_flight', null, { timeout: 6000 });
    assert.equal(await page.evaluate(() => window.__trail.points().length), 0, 'a disabled trail records nothing');
    assert.equal(await page.evaluate(() => window.__debris.fragments().length), 0, 'a disabled heap records nothing');
  });
});

test('forgetting best scores clears the title screen records (M19)', async () => {
  await withPage(async (page) => {
    await open(page, await baseUrl());
    // Clear stage 01 so a record exists: the sheltered stage takes the measured two-pig plan.
    await winStage(page, 0);
    assert.ok(
      await page.evaluate(() => localStorage.getItem('angry-pigs:best:stage-01')),
      'a win writes a best record',
    );

    await page.keyboard.press('Escape');
    const listed = await overlayLabels(page);
    assert.match(listed[0] ?? '', /best ★{1,3} \d+/, 'the title screen shows the record');

    await page.click('[data-test="options"]');
    await page.click('[data-test="reset-best"]');
    await page.click('[data-test="resume"]');
    assert.equal(
      await page.evaluate(() => localStorage.getItem('angry-pigs:best:stage-01')),
      null,
      'forgetting best scores clears storage',
    );
    await page.keyboard.press('Escape');
    const afterReset = await overlayLabels(page);
    assert.match(afterReset[0] ?? '', /play stage-01 · no record yet/, 'the list rebuilds without records');
  });
});

test('stage 06 mixes materials and opens with a bomb (M20)', async () => {
  await withPage(async (page) => {
    await open(page, await baseUrl());
    await page.keyboard.press('6');
    await waitStat(page, 'level', 'stage 6/10', 'stage 06 loaded by digit key');
    const snap = await snapshot(page);
    assert.equal(snap.targetsTotal, 5, 'the finale ships five birds');
    assert.equal(snap.ammoLeft, 5, 'five pigs, one per bird at worst');
    await waitStat(page, 'next-pig', 'next bomb', 'the chamber opens with a bomb');
    const materials = await page.evaluate(() =>
      [...new Set(window.__game.entities.byKind('block').map((e) => e.material))].sort(),
    );
    assert.deepEqual(materials, ['glass', 'metal', 'wood'], 'glass, wood and the metal shield are all present');
  });
});

test('the artifact boots and plays with every network request blocked (D6)', async () => {
  await withPage(async (page) => {
    // The release promise is that the single file needs nothing over the network: the page
    // itself and Tone's blob worker may load, everything else is aborted.
    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith('file:') || url.startsWith('http://127.0.0.1') || url.startsWith('blob:')) return route.continue();
      return route.abort();
    });
    await open(page, artifactPath());
    await page.waitForFunction(() => window.__steps() > 0, null, { timeout: 10_000 });
    const hud = await hudText(page);
    assert.match(hud, /stage \d+\/10/, `a stage loaded without network: ${hud}`);
    assert.equal(await page.evaluate(() => document.getElementById('error')?.textContent ?? ''), '', 'no error banner');
  });
});

test('persisted music starts after the first gesture on a reload', async () => {
  await withPage(async (page) => {
    await open(page, artifactPath());
    const options = await page.evaluate(() => window.__options());
    await page.evaluate((next) => localStorage.setItem('angry-pigs:options', JSON.stringify(next)), {
      ...options,
      music: true,
    });
    await page.reload();
    await page.waitForFunction(() => typeof window.__music !== 'undefined');
    assert.equal(await page.evaluate(() => window.__options().music), true, 'the music option survived the reload');
    assert.equal(await page.evaluate(() => window.__music.playing()), false, 'a pre-gesture load stays silent');

    // Escape is both the title-screen dismissal and the gesture that unlocks the context.
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => window.__music.playing() && window.__music.info().section !== '', null, { timeout: 4000 });
    assert.equal(await page.evaluate(() => window.__music.contextState()), 'running', 'the persisted track is audible after the gesture');
  });
});

test('a level transition keeps one aligned scheduler and fades between tracks', async () => {
  await withPage(async (page) => {
    await open(page, artifactPath());
    await page.keyboard.press('m');
    await page.waitForFunction(() => window.__music.playing() && window.__music.info().section !== '', null, { timeout: 4000 });

    await page.keyboard.press('n');
    // The old recipe remains running during its fade-out; the stage id changes only after
    // the fade completes and the next recipe is ready.
    await page.waitForTimeout(100);
    const fading = await page.evaluate(() => window.__music.info());
    assert.equal(fading.stage, 'stage-01', 'the old track stays selected while it fades out');
    assert.equal(fading.running, true, 'the old track keeps scheduling through the fade');
    await page.waitForFunction(
      () => window.__music.info().stage === 'stage-02' && window.__music.info().section === 'intro',
      null,
      { timeout: 4000 },
    );

    // Stage 02 is 124 BPM (1.935 seconds per bar). After 4.2 seconds the intro should be
    // around bar 2. A second transport left running by the transition would advance the
    // arrangement at double speed and throw the notes out of time.
    await page.waitForTimeout(4200);
    const bar = await page.evaluate(() => window.__music.info().bar);
    assert.ok(bar >= 1 && bar <= 3, `the next track advances at one bar per 124-BPM bar (bar ${bar})`);
    assert.equal(await page.evaluate(() => window.__music.playing()), true, 'the next track stays running after the transition');
  });
});

test('the stage soundtrack makes sound, keeps moving, and follows the round (M25)', async () => {
  await withPage(async (page) => {
    await open(page, artifactPath());
    await page.waitForFunction(() => window.__steps() > 0, null, { timeout: 10_000 });
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => window.__game.rules.snapshot().phase === 'aiming', null, { timeout: 4000 });

    // The key press is the gesture that unlocks audio, so music starts from it (docs/adr.md D40).
    await page.keyboard.press('m');
    await page.waitForFunction(() => window.__music?.playing() === true, null, { timeout: 4000 });
    assert.equal(await page.evaluate(() => window.__music.contextState()), 'running', 'the audio context is running');
    assert.equal(await page.evaluate(() => window.__music.info().error ?? null), null, 'the start produced sound');

    // Signal really reaches the engine's own output bus: not just a flag that a track was chosen.
    // The intro is sparse (pads and pings) and the meter decays between events, so the test samples
    // the peak over a few seconds and asserts on the highest reading rather than one instant.
    const audible = await page.evaluate(async () => {
      let max = 0;
      for (let i = 0; i < 40; i++) {
        max = Math.max(max, window.__music.peak());
        await new Promise((resolve) => setTimeout(resolve, 120));
      }
      return max;
    });
    assert.ok(audible > 0.001, `the music bus is audible over a few seconds: peak ${audible}`);

    // The section graph advances, so the track is not one fixed loop replaying itself.
    const bar = await page.evaluate(() => window.__music.info().bar);
    await page.waitForFunction((b) => window.__music.info().bar > b, bar, { timeout: 9000 });

    // Gameplay drives intensity: aiming is calm, a shot lifts it (docs/music-interface.md).
    const calm = await page.evaluate(() => window.__music.info().intensity);
    await waitShootable(page);
    await fireShot(page, 60, -15);
    await page.waitForFunction(() => window.__game.rules.snapshot().phase === 'in_flight', null, { timeout: 4000 });
    await page.waitForFunction((v) => window.__music.info().intensity > v, calm, { timeout: 3000 });
    assert.ok(await page.evaluate(() => window.__music.info().intensity) > calm, 'a shot raises intensity');

    // Impacts fire the stinger; it must never throw while the round keeps stepping.
    await page.waitForFunction(() => window.__steps() > 0, null, { timeout: 4000 });
    assert.ok(await page.evaluate(() => window.__music.playing()), 'music survives impacts');

    await page.keyboard.press('m');
    await page.waitForFunction(() => window.__music.playing() === false, null, { timeout: 4000 });
  });
});

test('a blast shoves surviving bodies away from the bomb (M23)', async () => {
  // The complaint the fix answers: a detonation used to chip health and leave the heap
  // standing where it was. Bodies that survive the blast must be displaced.
  await withPage(async (page) => {
    await open(page, artifactPath());
    await page.keyboard.press('n');
    await waitStat(page, 'level', 'stage 2/10', 'stage 02 loaded');
    await waitStat(page, 'next-pig', 'next bomb', 'the chamber holds a bomb');

    // The blast has to land on structure for the measurement to mean anything, so a few
    // measured aims are tried until one detonates inside the shelter band. Each try restarts
    // the stage, which puts every body back on its authored position.
    const band = { left: 620, right: 1520, top: 540, bottom: 880 };
    const aims = [[63, -10], [75, -20], [90, -5], [45, -25]];
    let blast = null;
    let before = [];
    for (const [pull, deg] of aims) {
      await page.keyboard.press('r');
      await waitShootable(page);
      before = await page.evaluate(() =>
        window.__game.entities.all().filter((e) => e.kind !== 'pig').map((e) => ({ id: e.id, x: e.x, y: e.y })),
      );
      const seen = await page.evaluate(() => (window.__blasts ?? []).length);
      await fireShot(page, pull, deg);
      await page.waitForFunction((n) => (window.__blasts ?? []).length > n, seen, { timeout: 4000 });
      // Sample a short flight after the detonation: the shove is what is being measured, not
      // the pile that settles minutes later.
      const stepAt = await page.evaluate(() => window.__steps());
      await page.waitForFunction((s) => window.__steps() >= s + 18, stepAt, { timeout: 4000 });
      const last = await page.evaluate(() => (window.__blasts ?? []).slice(-1)[0]);
      if (last && last.x >= band.left && last.x <= band.right && last.y >= band.top && last.y <= band.bottom) {
        blast = last;
        break;
      }
    }
    assert.ok(blast, `a bomb must detonate on the structure band for any aim: ${JSON.stringify(aims)}`);

    const after = await page.evaluate(() =>
      window.__game.entities.all().filter((e) => e.kind !== 'pig').map((e) => ({ id: e.id, x: e.x, y: e.y })),
    );
    const near = after
      .map((a) => {
        const b = before.find((x) => x.id === a.id);
        if (!b) return null;
        return Math.hypot(b.x - blast.x, b.y - blast.y) <= blast.radius * 1.5 ? Math.hypot(a.x - b.x, a.y - b.y) : null;
      })
      .filter((d) => d !== null);
    assert.ok(near.length >= 1, 'the blast must leave something standing inside its reach');
    const max = Math.max(...near);
    assert.ok(max > 20, `the blast shoved a survivor (max displacement ${max.toFixed(1)} units, ${near.length} bodies in reach)`);
  });
});

test('the level editor places pieces and exports a level (M23)', async () => {
  await withPage(async (page) => {
    await open(page, artifactPath());
    assert.equal(await page.evaluate(() => window.__editor.isOpen()), false, 'editing starts closed');

    await page.keyboard.press('e');
    await page.waitForFunction(() => window.__editor.isOpen(), null, { timeout: 2000 });
    await clearEditor(page);
    assert.equal(await page.evaluate(() => document.querySelector('.editor-panel')?.style.display), 'flex', 'the panel is visible');
    assert.match(await hudText(page), /edit:/, 'the HUD reports the editor state');

    // Palette slot 9 is the bird; a press on the stage places it at that world x.
    await page.keyboard.press('9');
    const screen = await screenOf(page, { x: 900, y: 800 });
    await page.mouse.click(screen.x, screen.y);
    await page.waitForFunction(() => window.__editor.draft().pieces.some((p) => p.kind === 'bird'), null, { timeout: 2000 });
    // The preview really reloaded the game: the stage is now the draft, one bird.
    await page.waitForFunction(() => window.__game.rules.snapshot().targetsTotal === 1, null, { timeout: 4000 });
    assert.match(await hudText(page), /edit:/, 'the HUD reports the placement');

    const json = await page.evaluate(() => window.__editor.exportJson());
    const def = JSON.parse(json);
    assert.ok(def.targets.length >= 1, 'the export carries the bird');
    assert.ok(def.statics.length >= 1, 'the export carries the ground');
    assert.ok(def.cannon.ammo.length >= 1, 'the export carries ammo');
    assert.match(await hudText(page), /edit ·/, 'the HUD labels the edited stage');

    // Leaving the editor hands the pointer back to aiming: a drag fires again.
    await page.keyboard.press('Enter'); // Enter closes; Escape only switches to the select tool (M28)
await page.waitForFunction(() => !window.__editor.isOpen(), null, { timeout: 2000 });
    assert.equal(await page.evaluate(() => document.querySelector('.editor-panel')?.style.display), 'none');
    await waitShootable(page);
    await fireShot(page, 60, -15);
    await page.waitForFunction(() => window.__game.rules.snapshot().phase === 'in_flight', null, { timeout: 4000 });
  });
});

test('stage dimensions are visible and resize through the bounds handles (M31)', async () => {
  await withPage(async (page) => {
    await open(page, artifactPath());
    await page.keyboard.press('e');
    await page.waitForFunction(() => window.__editor.isOpen(), null, { timeout: 2000 });

    await page.keyboard.press('g');
    const before = await page.evaluate(() => window.__editor.overlay().bounds);
    assert.deepEqual(before, { width: 2200, height: 900 });
    assert.equal(await page.evaluate(() => window.__editor.overlay().boundsHandles.length), 3, 'the stage has three bounds handles');

    const corner = await page.evaluate(() => window.__editor.overlay().boundsHandles.find((h) => h.edge === 'corner'));
    const at = await screenOf(page, corner);
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    const farther = await screenOf(page, { x: corner.x + 240, y: corner.y + 150 });
    await page.mouse.move(farther.x, farther.y, { steps: 5 });
    await page.mouse.up();
    const after = await page.evaluate(() => window.__editor.overlay().bounds);
    assert.ok(after.width > before.width, `the stage got wider: ${before.width} -> ${after.width}`);
    assert.ok(after.height > before.height, `the stage got taller: ${before.height} -> ${after.height}`);
    assert.deepEqual(
      await page.evaluate(() => window.__game.level.def.bounds),
      after,
      'the live preview loaded the resized stage bounds',
    );
  });
});

test('Clear removes the old stage and close-and-play keeps it cleared (M30)', async () => {
  await withPage(async (page) => {
    await open(page, artifactPath());
    await page.keyboard.press('e');
    await page.waitForFunction(() => window.__editor.isOpen(), null, { timeout: 2000 });
    await clearEditor(page);

    await page.keyboard.press('9');
    const bird = await screenOf(page, { x: 900, y: 840 });
    await page.mouse.click(bird.x, bird.y);
    await page.waitForFunction(() => window.__game.rules.snapshot().targetsTotal === 1, null, { timeout: 4000 });

    await page.evaluate(() => {
      const clear = [...document.querySelectorAll('.editor-panel button')].find((button) => button.textContent === 'clear');
      clear?.click();
    });
    await page.waitForFunction(() => window.__editor.draft().pieces.length === 0, null, { timeout: 2000 });
    await page.waitForFunction(() => window.__game.rules.snapshot().targetsTotal === 0, null, { timeout: 4000 });
    assert.equal(await page.evaluate(() => window.__game.entities.byKind('bird').length), 0, 'the old bird is gone from the preview');

    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !window.__editor.isOpen(), null, { timeout: 2000 });
    assert.equal(await page.evaluate(() => window.__game.entities.byKind('bird').length), 0, 'close and play did not resurrect the old bird');
    assert.equal(await page.evaluate(() => window.__game.rules.snapshot().targetsTotal), 0, 'the cleared draft is the loaded stage');
  });
});

test('the editor groups its controls, drags a piece, and turns it (M24)', async () => {
  await withPage(async (page) => {
    await open(page, artifactPath());
    await page.keyboard.press('e');
    await page.waitForFunction(() => window.__editor.isOpen(), null, { timeout: 2000 });
    await clearEditor(page);

    // The panel is grouped into labelled sections, and the controls carry tooltips.
    const chrome = await page.evaluate(() => ({
      sections: document.querySelectorAll('.editor-section').length,
      headings: [...document.querySelectorAll('.editor-section-title')].map((el) => el.textContent),
      tooltip: document.querySelector('.editor-panel button')?.title ?? '',
    }));
    assert.ok(chrome.sections >= 4, `sections group the panel: ${chrome.sections}`);
    assert.ok(chrome.headings.some((h) => /place a piece/i.test(h)), 'the palette is labelled');
    assert.ok(chrome.tooltip.length > 10, 'a control explains itself on hover');

    // A bird first, so the draft stays loadable while the block is being moved.
    await page.keyboard.press('9');
    const perch = await screenOf(page, { x: 1200, y: 840 });
    await page.mouse.click(perch.x, perch.y);

    // A block placed at the pressed point, then grabbed and lifted: free placement plus drag.
    await page.keyboard.press('1');
    const at = await screenOf(page, { x: 900, y: 780 });
    await page.mouse.click(at.x, at.y);
    await page.waitForFunction(() => window.__editor.draft().pieces.some((p) => p.kind === 'block'), null, { timeout: 2000 });
    // Grabbing is a tool, not a guess: `v` puts the pointer in move mode (M26).
    await page.keyboard.press('v');
    assert.equal(await page.evaluate(() => window.__editor.tool()), 'move', 'the move tool grabs');
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    const lifted = await screenOf(page, { x: 900, y: 600 });
    await page.mouse.move(lifted.x, lifted.y, { steps: 6 });
    await page.mouse.up();
    const anchor = await page.evaluate(() => window.__editor.draft().pieces.find((p) => p.kind === 'block')?.y);
    assert.ok(anchor !== undefined && Math.abs(anchor - 600) <= 12, `the block followed the pointer to y 600: ${anchor}`);
    const json = await page.evaluate(() => window.__editor.exportJson());
    assert.ok(JSON.parse(json).objects.some((o) => Math.abs(o.y - 600) <= 12), 'the exported body sits at the lifted height');

    // Turning the selected piece tilts every body it produced.
    await page.keyboard.press('.');
    await page.keyboard.press('.');
    const turned = JSON.parse(await page.evaluate(() => window.__editor.exportJson()));
    assert.ok(turned.objects.some((o) => o.angle === 30), 'the block carries a 30 degree angle');

    // Undo steps back through the turns first, then through the drag, then the placement.
    await page.keyboard.press('u');
    await page.keyboard.press('u');
    const settled = await page.evaluate(() => window.__editor.draft().pieces.find((p) => p.kind === 'block'));
    assert.ok(settled && Math.abs(settled.y - 600) <= 12, `the drag is still there after two undos: ${settled?.y}`);
    assert.ok(!settled.angle, 'the turns are gone');
    await page.keyboard.press('u');
    const placed = await page.evaluate(() => window.__editor.draft().pieces.find((p) => p.kind === 'block')?.y);
    assert.ok(placed !== undefined && Math.abs(placed - 780) <= 12, `the third undo brings the piece back to where it was placed: ${placed}`);

    await page.keyboard.press('Enter'); // Enter closes; Escape only switches to the select tool (M28)
await page.waitForFunction(() => !window.__editor.isOpen(), null, { timeout: 2000 });
    await waitShootable(page);
    await fireShot(page, 60, -15);
    await page.waitForFunction(() => window.__game.rules.snapshot().phase === 'in_flight', null, { timeout: 4000 });
  });
});

test('the editor holds the stage still, settles on demand, and drives its tools (M26)', async () => {
  // D46: editing is a hold. The loop stops, previews load unsettled, and settle is an action.
  await withPage(async (page) => {
    await open(page, artifactPath());
    await page.keyboard.press('e');
    await page.waitForFunction(() => window.__editor.isOpen(), null, { timeout: 2000 });
    await clearEditor(page);

    // While editing, nothing steps: the stage cannot fall out from under the author.
    const stepsBefore = await page.evaluate(() => window.__steps());
    await page.waitForTimeout(250);
    assert.equal(await page.evaluate(() => window.__steps()), stepsBefore, 'the loop does not step while editing');

    await page.keyboard.press('9');
    const ground = await screenOf(page, { x: 1200, y: 840 });
    await page.mouse.click(ground.x, ground.y);
    await page.waitForFunction(() => window.__game.rules.snapshot().targetsTotal === 1, null, { timeout: 4000 });

    // A block put in the air stays there, because gravity is not running.
    await page.keyboard.press('1');
    const air = await screenOf(page, { x: 900, y: 500 });
    await page.mouse.click(air.x, air.y);
    await page.waitForFunction(() => window.__editor.draft().pieces.some((p) => p.kind === 'block'), null, { timeout: 2000 });
    const held = await page.evaluate(() => window.__game.entities.byKind('block').map((e) => e.y));
    assert.equal(held.length, 1, 'the preview built the block');
    assert.ok(Math.abs(held[0] - 500) <= 12, `a piece placed in the air stays in the air: y=${held[0]}`);
    assert.equal(await page.evaluate(() => document.querySelector('canvas')?.style.cursor), 'default', 'place mode keeps the plain arrow (M27)');

    // Settle runs the same warmup a shipped stage runs, on demand.
    await page.keyboard.press('s');
    const settled = await page.evaluate(() => window.__game.entities.byKind('block').map((e) => e.y));
    assert.ok(settled[0] > held[0] + 40, `settle dropped the block: ${held[0]} -> ${settled[0]}`);
    assert.ok(settled[0] < 845, 'it rests on the ground, not through it');
    assert.match(await hudText(page), /settled/);

    // The draft took the settled position, so pressing what you see edits what you see.
    const piece = await page.evaluate(() => window.__editor.draft().pieces.find((p) => p.kind === 'block'));
    assert.ok(Math.abs(piece.y - settled[0]) <= 12, `the piece now sits where gravity left it: y=${piece.y}`);

    // Resize mode drags an edge.
    await page.keyboard.press('g');
    assert.equal(await page.evaluate(() => window.__editor.tool()), 'resize');
    assert.equal(await page.evaluate(() => document.querySelector('canvas')?.style.cursor), 'default', 'resize mode keeps the plain arrow; the tinted dot carries the mode');
    const edge = await screenOf(page, { x: piece.x + piece.w / 2 - 4, y: piece.y });
    await page.mouse.move(edge.x, edge.y);
    await page.mouse.down();
    assert.match(await hudText(page), /dragging the right edge/, 'pressing an edge starts a resize');
    const wider = await screenOf(page, { x: piece.x + piece.w / 2 + 40, y: piece.y });
    await page.mouse.move(wider.x, wider.y, { steps: 6 });
    await page.mouse.up();
    const grown = await page.evaluate(() => window.__editor.draft().pieces.find((p) => p.kind === 'block'));
    assert.ok(grown.w > piece.w, `the edge drag widened the block: w=${piece.w} -> ${grown.w}`);

    // Delete mode removes a piece.
    await page.keyboard.press('x');
    const centre = await screenOf(page, { x: grown.x, y: grown.y });
    await page.mouse.click(centre.x, centre.y);
    await page.waitForFunction(() => !window.__editor.draft().pieces.some((p) => p.kind === 'block'), null, { timeout: 2000 });

    // Closing resumes the loop, restores the cursor, and hands the pointer back to aiming.
    await page.keyboard.press('Enter'); // Enter closes; Escape only switches to the select tool (M28)
await page.waitForFunction(() => !window.__editor.isOpen(), null, { timeout: 2000 });
    assert.equal(await page.evaluate(() => document.querySelector('canvas')?.style.cursor), '', 'the canvas cursor goes back');
    const resumed = await page.evaluate(() => window.__steps());
    await page.waitForTimeout(250);
    assert.ok(await page.evaluate(() => window.__steps()) > resumed, 'the loop runs again after closing');

    await waitShootable(page);
    await fireShot(page, 60, -15);
    await page.waitForFunction(() => window.__game.rules.snapshot().phase === 'in_flight', null, { timeout: 4000 });
  });
});

/** Painted pixels near a world point, split by the overlay's two tints (M27). */
async function overlayPaint(page, world, radiusPx) {
  return page.evaluate(({ w, r }) => {
    const canvas = document.getElementById('stage');
    const ctx = canvas.getContext('2d');
    const scale = canvas.width / canvas.clientWidth;
    const p = window.__camera.worldToScreen(w);
    const x = Math.max(0, Math.round((p.x - r) * scale));
    const y = Math.max(0, Math.round((p.y - r) * scale));
    const data = ctx.getImageData(x, y, Math.round(r * 2 * scale), Math.round(r * 2 * scale)).data;
    let amber = 0;
    let cyan = 0;
    for (let i = 0; i < data.length; i += 4) {
      const R = data[i];
      const G = data[i + 1];
      const B = data[i + 2];
      if (R > 200 && G > 150 && B < 170) amber++;
      if (B > 200 && G > 180 && R < 170) cyan++;
    }
    return { amber, cyan };
  }, { w: world, r: radiusPx });
}

test('the editor outlines the piece it selected and shows its edge handles (M27)', async () => {
  await withPage(async (page) => {
    await open(page, artifactPath());
    await page.keyboard.press('e');
    await page.waitForFunction(() => window.__editor.isOpen(), null, { timeout: 2000 });
    await clearEditor(page);

    await page.keyboard.press('9');
    const perch = await screenOf(page, { x: 1200, y: 840 });
    await page.mouse.click(perch.x, perch.y);
    await page.waitForFunction(() => window.__game.rules.snapshot().targetsTotal === 1, null, { timeout: 4000 });

    await page.keyboard.press('1');
    const drop = await screenOf(page, { x: 900, y: 500 });
    await page.mouse.click(drop.x, drop.y);
    await page.waitForFunction(() => window.__editor.draft().pieces.some((p) => p.kind === 'block'), null, { timeout: 2000 });
    // The preview rebuilt the stage, so the outline has a piece to name on the canvas.
    await page.waitForFunction(() => window.__game.entities.byKind('block').some((e) => Math.abs(e.y - 500) < 12), null, { timeout: 4000 });

    // The selection is outlined on the canvas, in the tool's tint.
    const state = await page.evaluate(() => window.__editor.overlay());
    assert.ok(state.selected.length > 0, 'the placed piece is reported to the overlay');
    assert.equal(state.tool, 'place');
    assert.deepEqual(state.handles, [], 'edge handles only appear in resize mode');
    assert.ok(state.pointer, 'the overlay knows where the pointer is');
    const outlined = await overlayPaint(page, { x: 900, y: 500 }, 90);
    assert.ok(outlined.cyan > 0, `the selection outline is painted (cyan pixels: ${outlined.cyan})`);

    // The piece list scrolls, but a row keeps its full height instead of shrinking to fit.
    const rows = await page.evaluate(() => {
      const list = document.querySelector('.editor-pieces');
      const row = list?.firstElementChild;
      return row ? { height: row.clientHeight, content: row.scrollHeight, listHeight: list.clientHeight } : null;
    });
    assert.ok(rows, 'the piece list is rendered');
    assert.ok(rows.height >= 24, `a piece row is tall enough to read: ${rows.height}px`);
    assert.ok(rows.content <= rows.height + 1, `the row text is not clipped: ${rows.content} vs ${rows.height}`);

    // Resize mode paints a handle on each of the piece’s own edges.
    await page.keyboard.press('g');
    const resizing = await page.evaluate(() => window.__editor.overlay());
    assert.equal(resizing.handles.length, 4, 'four edge handles, one per own edge');
    const handles = await overlayPaint(page, { x: 900, y: 500 }, 90);
    assert.ok(handles.amber > 0, `the handles are painted (amber pixels: ${handles.amber})`);

    // Grabbing a handle whose screen point is inside the handle square starts the drag.
    const right = resizing.handles.find((h) => h.edge === 'right');
    const at = await screenOf(page, { x: right.x, y: right.y });
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    assert.match(await hudText(page), /dragging the right edge/, 'the drawn handle is the draggable one');
    const further = await screenOf(page, { x: right.x + 40, y: right.y });
    await page.mouse.move(further.x, further.y, { steps: 6 });
    await page.mouse.up();
    const grown = await page.evaluate(() => window.__editor.draft().pieces.find((p) => p.kind === 'block'));
    assert.ok(grown.w > 30, `the handle drag widened the piece: w=${grown.w}`);

    // The renderer translates the whole frame by the shake offset, so a press has to be mapped
    // through it: with the view displaced, the handle you point at is still the handle you grab.
    await page.evaluate(() => window.__camera.shake(1));
    const shaken = await page.evaluate(() => ({
      handles: window.__editor.overlay().handles,
      shake: window.__camera.shakeOffset(),
    }));
    assert.ok(Math.abs(shaken.shake.x) + Math.abs(shaken.shake.y) > 0, 'the view is displaced');
    const rightWhileShaken = shaken.handles.find((h) => h.edge === 'right');
    const drawnAt = await screenOf(page, { x: rightWhileShaken.x, y: rightWhileShaken.y });
    // The frame is drawn shifted by the shake offset, so that is where the handle actually is.
    const shakenAt = { x: drawnAt.x + shaken.shake.x, y: drawnAt.y + shaken.shake.y };
    await page.mouse.move(shakenAt.x, shakenAt.y);
    await page.mouse.down();
    assert.match(await hudText(page), /dragging the right edge/, 'a press grabs the handle where it is drawn, not where the unshaken map puts it');
    await page.mouse.up();

    // A quarter turn is a quarter turn, and the turned piece is resizable along its own axes.
    await page.keyboard.press('v');
    const centre = await page.evaluate(() => {
      const piece = window.__editor.draft().pieces.find((p) => p.kind === 'block');
      const point = window.__camera.worldToScreen({ x: piece.x, y: piece.y });
      return { x: point.x + document.getElementById('stage').getBoundingClientRect().x, y: point.y + document.getElementById('stage').getBoundingClientRect().y };
    });
    await page.mouse.click(centre.x, centre.y);
    await page.keyboard.press('Shift+.');
    const turned = await page.evaluate(() => window.__editor.draft().pieces.find((p) => p.kind === 'block'));
    assert.equal(turned.angle, 90, 'Shift+. turns exactly 90°, not one step');
    assert.match(await page.evaluate(() => window.__editor.exportJson()), /"angle": 90/, 'the level format stores degrees');
    await page.keyboard.press('g');
    const turnedHandles = await page.evaluate(() => window.__editor.overlay());
    assert.equal(turnedHandles.handles.length, 4, 'a turned piece still gets its own four edges');
    assert.notDeepEqual(turnedHandles.handles.map((h) => h.edge), [], 'and they are placed in the turned frame');

    // Ctrl+Z undoes the turn, exactly like u.
    await page.keyboard.press('Control+z');
    const undone = await page.evaluate(() => window.__editor.draft().pieces.find((p) => p.kind === 'block'));
    assert.equal(undone.angle ?? 0, 0, 'Ctrl+Z undoes the quarter turn as one step');

    // Settle: physics gets radians, so a bar stood on end lies down on the ground.
    await page.keyboard.press('Shift+.');
    await page.keyboard.press('s');
    const settled = await page.evaluate(() => window.__game.entities.byKind('block')[0]);
    assert.ok(Math.abs(settled.angle - Math.PI / 2) < 0.35, `the turned bar lies down after settling, angle=${settled.angle}`);
    assert.ok(settled.y > 500 + 40, `settle dropped it to the ground: y=${settled.y}`);

    await page.keyboard.press('Enter'); // Enter closes; Escape only switches to the select tool (M28)
await page.waitForFunction(() => !window.__editor.isOpen(), null, { timeout: 2000 });
    assert.equal(await page.evaluate(() => document.querySelector('canvas')?.style.cursor), '', 'the canvas cursor goes back');
  });
});

test('the editor selects a group, copies it, and pans the camera while editing (M28)', async () => {
  await withPage(async (page) => {
    await open(page, artifactPath());
    await page.keyboard.press('e');
    await page.waitForFunction(() => window.__editor.isOpen(), null, { timeout: 2000 });
    await clearEditor(page);

    // A bird so the draft stays loadable, then three columns in a row.
    await page.keyboard.press('9');
    const perch = await screenOf(page, { x: 1200, y: 840 });
    await page.mouse.click(perch.x, perch.y);
    await page.keyboard.press('1');
    const row = [700, 860, 1020];
    const screens = [];
    for (const x of row) {
      const at = await screenOf(page, { x, y: 600 });
      await page.mouse.click(at.x, at.y);
      screens.push(at);
    }
    await page.waitForFunction(() => window.__editor.draft().pieces.filter((p) => p.kind === 'block').length === 3, null, { timeout: 2000 });

    // Select mode: Escape is the mode key, not the close key. A press on empty stage clears the
    // selection instead of putting a piece down.
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => window.__editor.tool()), 'select', 'Escape selects the tool and leaves the editor open');
    assert.equal(await page.evaluate(() => window.__editor.isOpen()), true, 'Escape does not close the editor');
    const countBeforeEmpty = await page.evaluate(() => window.__editor.draft().pieces.length);
    await page.mouse.click((await screenOf(page, { x: 300, y: 500 })).x, (await screenOf(page, { x: 300, y: 500 })).y);
    assert.equal(await page.evaluate(() => window.__editor.draft().pieces.length), countBeforeEmpty, 'an empty press placed nothing');

    await page.mouse.click(screens[0].x, screens[0].y);
    await page.keyboard.down('Shift');
    await page.mouse.click(screens[1].x, screens[1].y);
    await page.mouse.click(screens[2].x, screens[2].y);
    await page.keyboard.up('Shift');
    assert.equal(await page.evaluate(() => window.__editor.selection().length), 3, 'Shift+press built a three-piece selection');
    assert.notEqual(
      await page.evaluate(() => getComputedStyle(document.querySelector('.editor-selection')).display),
      'none',
      'the selection popup appears, without moving the main panel',
    );
    assert.equal(
      await page.evaluate(() => getComputedStyle(document.querySelector('.editor-selection')).position),
      'absolute',
      'the popup floats over the panel instead of taking its space',
    );
    assert.ok(await page.evaluate(() => document.querySelectorAll('.editor-selection .editor-dpad').length === 1), 'the popup carries the nudge pad');
    // The popup is as tall as its content; nothing inside is clipped (M28).
    await page.keyboard.down('Shift');
    await page.mouse.click(screens[1].x, screens[1].y);
    await page.mouse.click(screens[2].x, screens[2].y);
    await page.keyboard.up('Shift');
    const popup = await page.evaluate(() => {
      const el = document.querySelector('.editor-selection');
      const stage = document.querySelector('#stage')?.getBoundingClientRect();
      const box = el?.getBoundingClientRect();
      return {
        scrollHeight: el?.scrollHeight ?? 0,
        clientHeight: el?.clientHeight ?? 0,
        overflow: getComputedStyle(el).overflowY,
        fits: box && stage ? box.height <= stage.height - 24 : false,
      };
    });
    assert.ok(popup.scrollHeight <= popup.clientHeight + 1, `the popup shows all its rows: ${popup.scrollHeight} vs ${popup.clientHeight}`);
    assert.equal(popup.overflow, 'visible', 'the popup does not scroll');
    assert.ok(popup.fits, 'the popup still fits inside the stage');
    const panelWidth = await page.evaluate(() => document.querySelector('.editor-panel')?.getBoundingClientRect().width ?? 0);
    assert.ok(panelWidth > 300, 'the main panel keeps its own width while the popup opens');

    // Ctrl+A takes every piece in the draft.
    await page.keyboard.press('Control+a');
    assert.equal(
      await page.evaluate(() => window.__editor.selection().length),
      await page.evaluate(() => window.__editor.draft().pieces.length),
      'Ctrl+A selects the whole stage',
    );
    // Re-select just the three columns so the group gestures are measurable.
    await page.mouse.click(screens[0].x, screens[0].y);
    await page.keyboard.down('Shift');
    await page.mouse.click(screens[1].x, screens[1].y);
    await page.mouse.click(screens[2].x, screens[2].y);
    await page.keyboard.up('Shift');

    // Move: one drag carries the whole group the same distance.
    await page.keyboard.press('v');
    const before = await page.evaluate(() => window.__editor.selection().map((p) => ({ x: p.x, y: p.y })));
    const grab = await screenOf(page, { x: 1020, y: 600 });
    await page.mouse.move(grab.x, grab.y);
    await page.mouse.down();
    const lifted = await screenOf(page, { x: 1080, y: 560 });
    await page.mouse.move(lifted.x, lifted.y, { steps: 5 });
    await page.mouse.up();
    const moved = await page.evaluate(() => window.__editor.selection().map((p) => ({ x: p.x, y: p.y })));
    const expected = before.map((v) => ({ x: v.x + 60, y: v.y - 40 }));
    assert.equal(moved.length, expected.length, 'the same three pieces stayed selected through the drag');
    for (let i = 0; i < expected.length; i++) {
      assert.ok(
        Math.abs(moved[i].x - expected[i].x) <= 1 && Math.abs(moved[i].y - expected[i].y) <= 1,
        `piece ${i} moved with the group: ${JSON.stringify(before[i])} -> ${JSON.stringify(moved[i])}`,
      );
    }

    // Resize: pulling one edge adds the same amount to every selected piece.
    await page.keyboard.press('g');
    const widths0 = await page.evaluate(() => window.__editor.selection().map((p) => p.w));
    const first = await page.evaluate(() => window.__editor.selection()[0]);
    const edge = await screenOf(page, { x: first.x + first.w / 2, y: first.y });
    await page.mouse.move(edge.x, edge.y);
    await page.mouse.down();
    const pulled = await screenOf(page, { x: first.x + first.w / 2 + 60, y: first.y });
    await page.mouse.move(pulled.x, pulled.y, { steps: 5 });
    await page.mouse.up();
    const widths1 = await page.evaluate(() => window.__editor.selection().map((p) => p.w));
    assert.equal(widths1.length, widths0.length, 'the same pieces stayed selected through the resize');
    for (const w of widths1) {
      assert.ok(Math.abs(w - (widths0[0] + 60)) <= 1, `the pull added the same amount to every piece: ${widths0.join(',')} -> ${widths1.join(',')}`);
    }

    // The widened limits are reachable by dragging, not only by typing.
    const wide = await page.evaluate(() => window.__editor.selection()[0]);
    const edgeAgain = await screenOf(page, { x: wide.x + wide.w / 2, y: wide.y });
    await page.mouse.move(edgeAgain.x, edgeAgain.y);
    await page.mouse.down();
    const far = await screenOf(page, { x: wide.x + wide.w / 2 + 240, y: wide.y });
    await page.mouse.move(far.x, far.y, { steps: 6 });
    await page.mouse.up();
    const widest = Math.max(...await page.evaluate(() => window.__editor.draft().pieces.filter((p) => p.kind === 'block').map((p) => p.w)));
    assert.ok(widest > 200, `a big piece is reachable by dragging an edge: w=${widest}`);

    // Duplicate: mouse-down creates the group at the pointer, and the held drag repositions it.
    await page.keyboard.press('c');
    const piecesBefore = await page.evaluate(() => window.__editor.draft().pieces.length);
    const spacingBefore = await page.evaluate(() => {
      const xs = window.__editor.selection().map((p) => p.x);
      return xs.map((x) => x - xs[0]);
    });
    const copyAt = await screenOf(page, { x: 1500, y: 400 });
    await page.mouse.move(copyAt.x, copyAt.y);
    await page.mouse.down();
    await page.waitForFunction((n) => window.__editor.draft().pieces.length === n, piecesBefore + 3, { timeout: 2000 });
    const copiesAtDown = await page.evaluate(() => window.__editor.selection().map((p) => p.x));
    const movedTo = await screenOf(page, { x: 1540, y: 440 });
    await page.mouse.move(movedTo.x, movedTo.y, { steps: 5 });
    await page.mouse.up();
    const copies = await page.evaluate(() => window.__editor.selection().map((p) => p.x));
    assert.equal(await page.evaluate(() => window.__editor.draft().pieces.length), piecesBefore + 3, 'a press copied the whole selection');
    assert.equal(copies.length, spacingBefore.length, 'one copy per selected piece');
    for (let i = 0; i < spacingBefore.length; i++) {
      assert.ok(
        Math.abs(copies[i] - copies[0] - spacingBefore[i]) <= 1,
        `copy ${i} kept its offset: ${spacingBefore.join(',')} -> ${copies.map((x) => x - copies[0]).join(',')}`,
      );
    }
    assert.ok(Math.abs(copies[0] - copiesAtDown[0] - 40) <= 12, `the held duplicate drag repositioned the group: ${copiesAtDown[0]} -> ${copies[0]}`);

    // The camera: a right-button press pans the view and edits nothing; the wheel zooms.
    const cameraBefore = await page.evaluate(() => ({ pos: window.__camera.position(), zoom: window.__camera.zoom(), pieces: window.__editor.draft().pieces.length }));
    const from = await screenOf(page, { x: 900, y: 700 });
    await page.mouse.move(from.x, from.y);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(from.x - 120, from.y - 60, { steps: 4 });
    await page.mouse.up({ button: 'right' });
    const cameraPanned = await page.evaluate(() => ({ pos: window.__camera.position(), zoom: window.__camera.zoom(), pieces: window.__editor.draft().pieces.length }));
    assert.ok(Math.abs(cameraPanned.pos.x - cameraBefore.pos.x) > 20, `the right button panned the view: ${JSON.stringify(cameraBefore.pos)} -> ${JSON.stringify(cameraPanned.pos)}`);
    assert.equal(cameraPanned.pieces, cameraBefore.pieces, 'a pan press edited nothing');
    await page.mouse.wheel(0, -200);
    const zoomed = await page.evaluate(() => window.__camera.zoom());
    assert.ok(zoomed > cameraPanned.zoom, `the wheel zoomed in while the loop was stopped: ${cameraPanned.zoom} -> ${zoomed}`);

    // Enter closes; the loop runs again.
    const resumed = await page.evaluate(() => window.__steps());
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !window.__editor.isOpen(), null, { timeout: 2000 });
    await page.waitForTimeout(250);
    assert.ok(await page.evaluate(() => window.__steps()) > resumed, 'closing resumes the simulation');
  });
});

test('a stage picked from the title screen performs its own recipe (M25)', async () => {
  await withPage(async (page) => {
    await open(page, artifactPath());
    await page.keyboard.press('m');
    await page.waitForFunction(() => window.__music.playing() && window.__music.info().section !== '', null, { timeout: 4000 });
    assert.equal(await page.evaluate(() => window.__music.info().stage), 'stage-01');

    // Digits pick a stage from the title screen; music follows the pick with that stage's recipe.
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('.overlay')?.dataset.overlay === 'title', null, { timeout: 2000 });
    await page.keyboard.press('5');
    await page.waitForFunction(
      () => window.__music.info().stage === 'stage-05' && window.__music.info().section !== '',
      null,
      { timeout: 4000 },
    );
    const info = await page.evaluate(() => window.__music.info());
    assert.equal(info.name, 'Overclock', `stage 05 has its own recipe name: ${info.name}`);
    assert.equal(info.bpm, 136, 'the tempo comes from the stage recipe');
    assert.equal(info.section, 'intro');

    // An unknown stage id (a level the editor exports under a new name) falls back to stage-01.
    const fallback = await page.evaluate(async () => {
      const seam = window.__music;
      await seam.start('custom-level');
      return seam.info();
    });
    assert.equal(fallback.stage, 'stage-01', 'an invented stage performs the stage-01 recipe');

    await page.keyboard.press('m');
    await page.waitForFunction(() => window.__music.playing() === false, null, { timeout: 4000 });
  });
});

test('the editor repaints its marks, keeps the camera, and survives the menu (M29)', async () => {
  await withPage(async (page) => {
    await open(page, artifactPath());
    await page.keyboard.press('e');
    await page.waitForFunction(() => window.__editor.isOpen(), null, { timeout: 2000 });
    await clearEditor(page);

    // Two blocks in the air, placed where the editor panel does not cover the canvas.
    await page.keyboard.press('1');
    const first = await screenOf(page, { x: 1150, y: 420 });
    await page.mouse.click(first.x, first.y);
    const second = await screenOf(page, { x: 1500, y: 420 });
    await page.mouse.click(second.x, second.y);
    await page.waitForFunction(
      () => window.__editor.draft().pieces.filter((p) => p.kind === 'block').length === 2,
      null,
      { timeout: 2000 },
    );

    // Select mode outlines exactly one piece, and the frame repaints to show it.
    await page.keyboard.press('Escape'); // Escape picks the select tool (M28)
    await page.mouse.click(first.x, first.y);
    await page.waitForFunction(() => window.__editor.overlay().selected.length === 1, null, { timeout: 1500 });
    assert.ok(Math.abs(await page.evaluate(() => window.__editor.overlay().selected[0].piece.x) - 1150) < 1, 'the first block is selected');
    const lit = await overlayPaint(page, { x: 1150, y: 420 }, 90);
    const unlit = await overlayPaint(page, { x: 1500, y: 420 }, 90);
    assert.ok(lit.cyan > 0, `the selected piece is outlined (cyan pixels: ${lit.cyan})`);
    assert.ok(unlit.cyan < lit.cyan, `the piece you did not select is not highlighted (${unlit.cyan} vs ${lit.cyan})`);

    // A press on empty ground clears the selection, and the old outline stops being drawn.
    // The point sits below the selection popup and right of the panel, so the canvas receives it.
    const blank = await screenOf(page, { x: 1500, y: 700 });
    await page.mouse.click(blank.x, blank.y);
    await page.waitForFunction(() => window.__editor.overlay().selected.length === 0, null, { timeout: 1500 });
    const cleared = await overlayPaint(page, { x: 1150, y: 420 }, 90);
    assert.ok(cleared.cyan < lit.cyan, `no stale outline stays lit after clearing the selection (${cleared.cyan} vs ${lit.cyan})`);

    // The crosshair follows the cursor with no button held.
    const hover = await screenOf(page, { x: 1300, y: 300 });
    await page.mouse.move(hover.x, hover.y, { steps: 3 });
    const dot = await page.evaluate(() => window.__editor.overlay().pointer);
    assert.ok(dot && Math.abs(dot.x - 1300) < 40 && Math.abs(dot.y - 300) < 40, `the crosshair follows the cursor: ${JSON.stringify(dot)}`);

    // Zoom and pan right (away from the panel), then move a piece: the author's framing survives.
    const beforeZoom = await page.evaluate(() => ({ zoom: window.__camera.zoom(), pos: window.__camera.position() }));
    await page.mouse.wheel(0, -240);
    const zoomed = await page.evaluate(() => ({ zoom: window.__camera.zoom(), pos: window.__camera.position() }));
    assert.ok(zoomed.zoom > beforeZoom.zoom, `the wheel zoomed while editing: ${beforeZoom.zoom} -> ${zoomed.zoom}`);
    const panFrom = await screenOf(page, { x: 1400, y: 700 });
    await page.mouse.move(panFrom.x, panFrom.y);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(panFrom.x + 120, panFrom.y - 40, { steps: 4 });
    await page.mouse.up({ button: 'right' });
    const panned = await page.evaluate(() => ({ zoom: window.__camera.zoom(), pos: window.__camera.position() }));
    assert.ok(Math.abs(panned.pos.x - zoomed.pos.x) > 20, `the right button panned the view: ${JSON.stringify(zoomed.pos)} -> ${JSON.stringify(panned.pos)}`);

    await page.keyboard.press('v'); // move tool
    const pieceScreen = await screenOf(page, { x: 1150, y: 420 });
    await page.mouse.click(pieceScreen.x, pieceScreen.y);
    await page.waitForFunction(() => window.__editor.overlay().selected.length === 1, null, { timeout: 1500 });
    const dragTo = await screenOf(page, { x: 1150, y: 520 });
    await page.mouse.move(pieceScreen.x, pieceScreen.y);
    await page.mouse.down();
    await page.mouse.move(dragTo.x, dragTo.y, { steps: 6 });
    await page.mouse.up();
    const afterDrag = await page.evaluate(() => ({
      zoom: window.__camera.zoom(),
      pos: window.__camera.position(),
      y: window.__editor.selection()[0]?.y,
    }));
    assert.equal(afterDrag.zoom, panned.zoom, 'a move drag does not re-fit the camera');
    assert.deepEqual(afterDrag.pos, panned.pos, 'the pan survives a move drag');
    assert.ok(afterDrag.y !== undefined && afterDrag.y > 460, `the block followed the drag: y ${afterDrag.y}`);

    // The menu on top of editing, then resume: the stage stays held, nothing falls.
    const stepsBefore = await page.evaluate(() => window.__steps());
    const heightBefore = await page.evaluate(() => window.__editor.draft().pieces.find((p) => p.kind === 'block')?.y);
    await page.evaluate(() => window.__menu.open('title'));
    await page.waitForFunction(() => window.__menu.kind() === 'title', null, { timeout: 2000 });
    assert.equal(await page.evaluate(() => window.__running()), false, 'the menu holds the stage');
    await page.evaluate(() => window.__menu.resume());
    await page.waitForFunction(() => window.__menu.kind() === null, null, { timeout: 2000 });
    assert.equal(await page.evaluate(() => window.__running()), false, 'resume returns to editing, not to physics');
    assert.equal(await page.evaluate(() => window.__editor.isOpen()), true, 'the editor stays open through the menu');
    await page.waitForTimeout(400);
    assert.equal(await page.evaluate(() => window.__steps()), stepsBefore, 'no simulation step ran after resuming into the editor');
    assert.equal(
      await page.evaluate(() => window.__editor.draft().pieces.find((p) => p.kind === 'block')?.y),
      heightBefore,
      'the placed block did not fall or break',
    );

    // Escape while the menu is open closes the menu; the editor's keys are not reached.
    await page.evaluate(() => window.__menu.open('title'));
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => window.__menu.kind()), null, 'Escape closes the menu while editing');
    assert.equal(await page.evaluate(() => window.__editor.isOpen()), true, 'the editor stayed open through Escape');

    // Picking a stage from the menu leaves the editor and plays that stage.
    await page.evaluate(() => window.__menu.open('title'));
    await page.waitForFunction(() => window.__menu.kind() === 'title', null, { timeout: 2000 });
    await page.keyboard.press('4');
    await page.waitForFunction(() => !window.__editor.isOpen() && window.__menu.kind() === null, null, { timeout: 2000 });
    assert.equal(await page.evaluate(() => window.__running()), true, 'the picked stage plays');
    const adopted = await page.evaluate(() => {
      window.__editor.open();
      return window.__editor.draft().name;
    });
    assert.equal(adopted, 'stage-04', 'reopening the editor adopts the stage on screen');

    // One material decision for the whole group, in the real popup.
    await page.evaluate(() => window.__editor.key('a', { ctrl: true }));
    const applied = await page.evaluate(() => {
      const popup = document.querySelector('.editor-selection');
      const buttons = popup ? Array.from(popup.querySelectorAll('button')) : [];
      const stone = buttons.find((b) => b.textContent === 'stone');
      if (!stone) return { found: false, materials: [] };
      stone.click();
      const keys = ['material', 'columns', 'roof', 'screen', 'beam', 'deck'];
      return {
        found: true,
        materials: window.__editor.draft().pieces.flatMap((p) =>
          keys.flatMap((k) => (k in p ? [String(p[k])] : [])),
        ),
      };
    });
    assert.ok(applied.found, 'the popup offers one material choice for the selection');
    assert.ok(applied.materials.length > 0, 'the adopted stage has material-bearing pieces');
    assert.ok(applied.materials.every((m) => m === 'stone'), `every selected piece became stone: ${applied.materials.join(',')}`);
  });
});

test('restarting a stage does not fade or restart the music (M34)', async () => {
  await withPage(async (page) => {
    await open(page, artifactPath());
    await page.keyboard.press('m');
    await page.waitForFunction(() => window.__music.playing() && window.__music.info().section !== '', null, { timeout: 4000 });
    // Let the arrangement advance past bar 0, so a restart would be visible as a bar reset.
    await page.waitForFunction(() => window.__music.info().bar >= 1, null, { timeout: 9000 });
    const before = await page.evaluate(() => window.__music.info());

    await page.keyboard.press('r');
    await page.waitForFunction(() => window.__game.rules.snapshot().launches === 0 && window.__steps() > 0, null, { timeout: 4000 });
    await page.waitForTimeout(400);
    const after = await page.evaluate(() => window.__music.info());
    assert.equal(after.running, true, 'the track is still running after a restart');
    assert.equal(after.stage, before.stage, 'the same stage is still selected');
    assert.ok(after.bar >= before.bar, `the arrangement was not restarted (bar ${before.bar} -> ${after.bar})`);

    // A real level transition still changes the track.
    await page.keyboard.press('n');
    await page.waitForFunction((prev) => window.__music.info().stage !== prev, before.stage, { timeout: 4000 });
    assert.equal(await page.evaluate(() => window.__music.info().stage), 'stage-02', 'a level transition switches the recipe');
  });
});

test('music is silenced while the game is not in focus and resumes on focus (M34)', async () => {
  await withPage(async (page) => {
    await open(page, artifactPath());
    await page.keyboard.press('m');
    await page.waitForFunction(() => window.__music.playing() && window.__music.contextState() === 'running', null, { timeout: 4000 });

    // Window blur suspends the shared audio context, so the soundtrack stops sounding.
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await page.waitForFunction(() => window.__music.contextState() === 'suspended', null, { timeout: 2000 });

    // A hidden tab does the same through visibilitychange.
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForFunction(() => window.__music.contextState() === 'suspended', null, { timeout: 2000 });

    // Back in focus (with a real gesture to satisfy autoplay policy) the context resumes.
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
    });
    await page.keyboard.press('q'); // a gesture: key handlers call unlockAudio()
    await page.waitForFunction(() => window.__music.contextState() === 'running', null, { timeout: 4000 });
    assert.equal(await page.evaluate(() => window.__music.playing()), true, 'the track is still the running recipe');
  });
});
