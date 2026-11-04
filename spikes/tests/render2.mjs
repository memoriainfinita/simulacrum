import { chromium } from 'playwright-core';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RESULTS, save, BASE } from './lib.mjs';

const OUT = join(RESULTS, 'render2');
mkdirSync(OUT, { recursive: true });
const BOXES = {
  b1_video: [15, 20, 160, 160], b2_fuente_y_saltos: [185, 20, 160, 160], b3_svg_filtro: [15, 210, 160, 160], b4_backdrop_filter: [185, 210, 160, 160],
  b5_sombras_y_recorte: [15, 400, 160, 160], b6_3d: [185, 400, 160, 160], b7_emoji_y_mezcla: [15, 590, 160, 160],
  b8a_canvas_anidado: [185, 590, 55, 105], b8b_canvas_con_clip_path: [275, 590, 60, 105], b8c_img_mismo_origen: [240, 700, 40, 40],
};
function ssimCrop(ref, cand, x, y, w, h) {
  const f = `[0:v]crop=${w}:${h}:${x}:${y}[a];[1:v]crop=${w}:${h}:${x}:${y}[b];[a][b]ssim`;
  const r = spawnSync('ffmpeg', ['-hide_banner', '-i', ref, '-i', cand, '-lavfi', f, '-f', 'null', '-'], { encoding: 'utf8' });
  const m = String(r.stderr).match(/All:([0-9.]+)/);
  return m ? Number(m[1]) : null;
}
function ssimFull(ref, cand) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-i', ref, '-i', cand, '-lavfi', 'ssim', '-f', 'null', '-'], { encoding: 'utf8' });
  const m = String(r.stderr).match(/All:([0-9.]+)/);
  return m ? Number(m[1]) : null;
}

const out = { times: {} };
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio', '--enable-blink-features=CanvasDrawElement', '--enable-features=CanvasDrawElement'] });
try {
  const ctx = await browser.newContext({ viewport: { width: 800, height: 900 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 200)); });
  await page.goto(`${BASE}/pages/render2.html`);
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
  out.info = await page.evaluate(() => api.info());
  out.ready = await page.evaluate(() => api.ready());
  for (const t of [0.4, 1.3]) {
    const s = await page.evaluate((tt) => api.seek(tt), t);
    const refFile = join(OUT, `ref-${t}.png`);
    await page.locator('#refwrap').screenshot({ path: refFile });
    const a = await page.evaluate(() => api.snapA());
    const r = { seek: s };
    if (a.png) {
      const aFile = join(OUT, `A-${t}.png`);
      writeFileSync(aFile, Buffer.from(a.png.split(',')[1], 'base64'));
      r.full = ssimFull(refFile, aFile);
      r.boxes = {};
      for (const [name, [x, y, w, h]] of Object.entries(BOXES)) r.boxes[name] = ssimCrop(refFile, aFile, x * 2, y * 2, w * 2, h * 2);
    } else r.error = a.error;
    out.times[t] = r;
    console.log(t, JSON.stringify(r));
  }
  out.errors = errors;
} catch (e) {
  out.error = String(e).slice(0, 400);
} finally {
  await browser.close();
}
save('render2.json', out);
