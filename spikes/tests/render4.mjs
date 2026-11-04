import { chromium } from 'playwright-core';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RESULTS, save, BASE } from './lib.mjs';

const OUT = join(RESULTS, 'render4');
mkdirSync(OUT, { recursive: true });
const BOXES = {
  b1_iframe_otro_origen: [15, 20, 160, 160], b2_iframe_con_canvas_dentro: [185, 20, 160, 160],
  b3_video_en_reproduccion: [15, 210, 160, 160], b4_img_otro_origen_sin_cors: [185, 210, 160, 160],
  b5_img_otro_origen_con_cors: [15, 400, 160, 160], b6_video_otro_origen_sin_cors: [185, 400, 160, 160],
};
function ssimCrop(ref, cand, x, y, w, h) {
  const f = `[0:v]crop=${w}:${h}:${x}:${y}[a];[1:v]crop=${w}:${h}:${x}:${y}[b];[a][b]ssim`;
  const r = spawnSync('ffmpeg', ['-hide_banner', '-i', ref, '-i', cand, '-lavfi', f, '-f', 'null', '-'], { encoding: 'utf8' });
  const m = String(r.stderr).match(/All:([0-9.]+)/);
  return m ? Number(m[1]) : null;
}

const out = {};
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio', '--enable-blink-features=CanvasDrawElement', '--enable-features=CanvasDrawElement'] });
try {
  const ctx = await browser.newContext({ viewport: { width: 800, height: 900 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 200)); });
  await page.goto(`${BASE}/pages/render4.html`);
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
  out.info = await page.evaluate(() => api.info());
  out.ready = await page.evaluate(() => api.ready());
  out.play = await page.evaluate(() => api.play());
  const refBefore = join(OUT, 'ref-before.png');
  const refAfter = join(OUT, 'ref-after.png');
  await page.locator('#refwrap').screenshot({ path: refBefore });
  const a = await page.evaluate(() => api.snapA());
  await page.locator('#refwrap').screenshot({ path: refAfter });
  out.times = a.t;
  if (a.png) {
    const aFile = join(OUT, 'A.png');
    writeFileSync(aFile, Buffer.from(a.png.split(',')[1], 'base64'));
    out.boxes = {};
    for (const [name, [x, y, w, h]] of Object.entries(BOXES)) {
      const s1 = ssimCrop(refBefore, aFile, x * 2, y * 2, w * 2, h * 2);
      const s2 = ssimCrop(refAfter, aFile, x * 2, y * 2, w * 2, h * 2);
      out.boxes[name] = { antes: s1, despues: s2 };
    }
  } else out.error = a.error;
  out.errors = errors;
  console.log(JSON.stringify(out, null, 1));
} catch (e) {
  out.error = String(e).slice(0, 400);
  console.log(out.error);
} finally {
  await browser.close();
}
save('render4.json', out);
