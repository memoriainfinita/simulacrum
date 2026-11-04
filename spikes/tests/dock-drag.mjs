import { launch, RESULTS } from './lib.mjs';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.env.BASE || 'http://localhost:5180';
const DND = process.env.DND || 'pointer';
const out = join(RESULTS, 'dock-drag');
mkdirSync(out, { recursive: true });

const browser = await launch(process.env.BROWSER || 'chrome');
const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
await page.goto(`${BASE}/dist-flow/pages/dock.html?renderer=always&dnd=${DND}`);
await page.waitForFunction(() => window.__ready === true);
await page.waitForTimeout(1000);

const info = await page.evaluate(() => {
  const tabs = [...document.querySelectorAll('[class*="tab"]')].filter((e) => e.textContent.trim() === 'Video').map((e) => ({ cls: e.className, draggable: e.draggable, r: e.getBoundingClientRect().toJSON() }));
  const g = window.__api.getPanel('c2').group.element.getBoundingClientRect().toJSON();
  return { tabs, c2group: g };
});
console.log(JSON.stringify(info, null, 1));

const t = info.tabs[0].r;
const sx = t.x + t.width / 2, sy = t.y + t.height / 2;
const tx = info.c2group.x + info.c2group.width / 2, ty = info.c2group.y + info.c2group.height / 2;
await page.mouse.move(sx, sy);
await page.mouse.down();
await page.mouse.move(sx + 12, sy + 12, { steps: 5 });
await page.mouse.move(tx, ty, { steps: 20 });
await page.waitForTimeout(300);
await page.screenshot({ path: join(out, `${DND}-mid.png`) });
console.log('under target:', await page.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return e ? e.className : null; }, [tx, ty]));
await page.mouse.up();
await page.waitForTimeout(500);
console.log('groups after:', JSON.stringify(await page.evaluate(() => window.__api.groups.map((g) => g.panels.map((p) => p.id)))));
await page.screenshot({ path: join(out, `${DND}-after.png`) });
await browser.close();
