import { launch, save, BASE } from './lib.mjs';

const RUNS = [
  { n: 100, live: 'css', vis: 0 }, { n: 100, live: 'css', vis: 1 },
  { n: 300, live: 'css', vis: 0 }, { n: 300, live: 'css', vis: 1 },
  { n: 1000, live: 'css', vis: 0 }, { n: 1000, live: 'css', vis: 1 },
  { n: 100, live: 'js', vis: 1 }, { n: 300, live: 'js', vis: 1 },
];
const out = { runs: [] };
const browser = await launch('chrome');
try {
  for (const run of RUNS) {
    const r = { ...run };
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(String(e).slice(0, 150)));
    try {
      const t0 = Date.now();
      await page.goto(`${BASE}/dist-flow/pages/flow2.html?n=${run.n}&live=${run.live}&vis=${run.vis}`);
      await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 });
      await page.waitForSelector('.react-flow__node', { timeout: 60000 });
      r.firstRenderMs = Date.now() - t0;
      r.domNodes = await page.locator('.react-flow__node').count();
      await page.waitForTimeout(1500);
      const m = async (label, fn) => {
        await page.evaluate(() => window.__startFrames());
        await fn();
        r[label] = await page.evaluate(() => window.__stopFrames());
      };
      await m('idle', async () => { await page.waitForTimeout(2000); });
      await m('zoom', async () => {
        await page.mouse.move(640, 400);
        for (let i = 0; i < 30; i++) { await page.mouse.wheel(0, i < 15 ? -120 : 120); await page.waitForTimeout(40); }
      });
      await m('pan', async () => {
        await page.mouse.move(300, 300);
        await page.mouse.down();
        for (let i = 0; i < 40; i++) { await page.mouse.move(300 + i * 8, 300 + i * 4); await page.waitForTimeout(25); }
        await page.mouse.up();
      });
    } catch (e) { r.error = String(e).slice(0, 200); }
    r.errors = errs;
    console.log(JSON.stringify(r));
    out.runs.push(r);
    await ctx.close();
  }
} finally {
  await browser.close();
}
save('flow2.json', out);
