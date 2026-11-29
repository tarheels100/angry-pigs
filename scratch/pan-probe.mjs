import { withPage, artifactPath, screenOf } from '../tests/browser/harness.mjs';
async function open(page, url) {
  await page.goto(url);
  await page.waitForFunction(() => typeof window.__game !== 'undefined');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => (document.querySelector('.overlay')?.dataset.overlay ?? '') === '');
}
await withPage(async (page) => {
  await open(page, artifactPath());
  await page.keyboard.press('e');
  await page.waitForFunction(() => window.__editor.isOpen(), null, { timeout: 2000 });
  await page.keyboard.press('1');
  for (const x of [700, 860, 1020]) { const at = await screenOf(page, { x, y: 600 }); await page.mouse.click(at.x, at.y); }
  await page.keyboard.press('Escape');
  await page.mouse.click((await screenOf(page, { x: 700, y: 600 })).x, (await screenOf(page, { x: 700, y: 600 })).y);
  await page.keyboard.down('Shift');
  await page.mouse.click((await screenOf(page, { x: 860, y: 600 })).x, (await screenOf(page, { x: 860, y: 600 })).y);
  await page.mouse.click((await screenOf(page, { x: 1020, y: 600 })).x, (await screenOf(page, { x: 1020, y: 600 })).y);
  await page.keyboard.up('Shift');
  console.log('sel', JSON.stringify(await page.evaluate(() => window.__editor.selection().map((p) => ({ x: p.x, y: p.y, w: p.w })))));
  await page.keyboard.press('v');
  const grab = await screenOf(page, { x: 1020, y: 600 });
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  const lifted = await screenOf(page, { x: 1080, y: 560 });
  console.log('lifted', lifted);
  await page.mouse.move(lifted.x, lifted.y, { steps: 5 });
  await page.mouse.up();
  console.log('after move', JSON.stringify(await page.evaluate(() => window.__editor.selection().map((p) => ({ x: p.x, y: p.y })))));
  await page.keyboard.press('g');
  const first = await page.evaluate(() => window.__editor.selection()[0]);
  console.log('first', JSON.stringify(first));
  const edge = await screenOf(page, { x: first.x + first.w / 2, y: first.y });
  console.log('edge', edge);
  await page.mouse.move(edge.x, edge.y);
  await page.mouse.down();
  const pulled = await screenOf(page, { x: first.x + first.w / 2 + 60, y: first.y });
  console.log('pulled', pulled);
  await page.mouse.move(pulled.x, pulled.y, { steps: 5 });
  await page.mouse.up();
  console.log('widths', JSON.stringify(await page.evaluate(() => window.__editor.selection().map((p) => p.w))));
});
