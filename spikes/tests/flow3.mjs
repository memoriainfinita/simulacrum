import { chromium } from 'playwright-core';
import { save, BASE } from './lib.mjs';

const RUNS = process.env.RUNS ? JSON.parse(process.env.RUNS) : [
  { n: 300, lod: 0, mini: 0 }, { n: 300, lod: 0, mini: 1 }, { n: 300, lod: 1, mini: 1 },
  { n: 1000, lod: 0, mini: 1 }, { n: 1000, lod: 1, mini: 1 },
  { n: 2000, lod: 1, mini: 1 },
];
// Both modes end up hardware accelerated on this PC (see results/gpu.json); the first is Chrome's default
const ALL_MODES = {
  default: ['--mute-audio'],
  gpu: ['--mute-audio', '--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11', '--enable-gpu-rasterization'],
};
const MODES = process.env.MODE ? { [process.env.MODE]: ALL_MODES[process.env.MODE] } : ALL_MODES;
const OUT_FILE = process.env.OUT_FILE || 'flow3.json';
const out = { modes: {} };
for (const [mode, args] of Object.entries(MODES)) {
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args });
  const res = { runs: [] };
  try {
    for (const run of RUNS) {
      const r = { ...run };
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      const errs = [];
      page.on('pageerror', (e) => errs.push(String(e).slice(0, 150)));
      try {
        const t0 = Date.now();
        await page.goto(`${BASE}/dist-flow/pages/flow3.html?n=${run.n}&lod=${run.lod}&mini=${run.mini}&vis=${run.vis || 0}`);
        await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 });
        await page.waitForSelector('.react-flow__node', { timeout: 60000 });
        r.firstRenderMs = Date.now() - t0;
        r.gpu = await page.evaluate(() => window.__gpu());
        r.domNodes = await page.locator('.react-flow__node').count();
        r.eventNodes = await page.locator('.react-flow__node-event').count();
        r.minimap = await page.locator('.react-flow__minimap').count();
        await page.waitForTimeout(1500);
        const zoomNow = () => page.evaluate(() => { const m = /scale\(([\d.]+)\)/.exec(document.querySelector('.react-flow__viewport').style.transform); return m ? Number(m[1]) : null; });
        r.zoomStart = await zoomNow();
        r.farNodes = await page.locator('.far').count();
        const m = async (label, fn) => {
          await page.evaluate(() => window.__startFrames());
          await fn();
          r[label] = await page.evaluate(() => window.__stopFrames());
        };
        await m('idle', async () => { await page.waitForTimeout(2000); });
        await m('zoomIn', async () => {
          await page.mouse.move(640, 400);
          for (let i = 0; i < 25; i++) { await page.mouse.wheel(0, -120); await page.waitForTimeout(40); }
        });
        r.zoomAfterIn = await zoomNow();
        r.farAfterIn = await page.locator('.far').count();
        await m('pan', async () => {
          await page.mouse.move(300, 300);
          await page.mouse.down();
          for (let i = 0; i < 40; i++) { await page.mouse.move(300 + i * 8, 300 + i * 4); await page.waitForTimeout(25); }
          await page.mouse.up();
        });
        await m('zoomOut', async () => {
          await page.mouse.move(640, 400);
          for (let i = 0; i < 40; i++) { await page.mouse.wheel(0, 120); await page.waitForTimeout(40); }
        });
        r.zoomAfterOut = await zoomNow();
        r.farAfterOut = await page.locator('.far').count();
      } catch (e) { r.error = String(e).slice(0, 200); }
      r.errors = errs;
      console.log(mode, JSON.stringify(r));
      res.runs.push(r);
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
  out.modes[mode] = res;
}
save(OUT_FILE, out);
