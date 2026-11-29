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
  await page.keyboard.press('9');
  const perch = await screenOf(page, { x: 1200, y: 840 });
  await page.mouse.click(perch.x, perch.y);
  await page.keyboard.press('1');
  const at = await screenOf(page, { x: 900, y: 780 });
  await page.mouse.click(at.x, at.y);
  console.log('placed', await page.evaluate(() => window.__editor.draft().pieces.map((p) => [p.kind, p.x, p.y])));
  await page.keyboard.press('v');
  console.log('tool', await page.evaluate(() => window.__editor.tool()));
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  const lifted = await screenOf(page, { x: 900, y: 600 });
  await page.mouse.move(lifted.x, lifted.y, { steps: 6 });
  console.log('mid drag', await page.evaluate(() => window.__editor.draft().pieces.filter((p)=>p.kind==='block').map((p) => [p.x, p.y])));
  await page.mouse.up();
  console.log('final', await page.evaluate(() => window.__editor.draft().pieces.filter((p)=>p.kind==='block').map((p) => [p.x, p.y])));
  console.log('hud', await page.evaluate(() => document.querySelector('.hud-line')?.textContent ?? document.body.textContent.slice(0,80)));
});
