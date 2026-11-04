import { chromium } from 'playwright-core';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RESULTS, save, BASE } from './lib.mjs';

const OUT = join(RESULTS, 'determinism');
mkdirSync(OUT, { recursive: true });
const sha = (b) => createHash('sha256').update(b).digest('hex').slice(0, 16);

const runs = [];
for (let run = 0; run < 3; run++) {
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio', '--enable-blink-features=CanvasDrawElement', '--enable-features=CanvasDrawElement'] });
  const ctx = await browser.newContext({ viewport: { width: 800, height: 900 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/pages/render.html`);
  await page.waitForFunction(() => window.__ready === true);
  // PNG of one frame, drawn in different order each run to check order independence
  const order = run === 1 ? [1.6, 0.3, 0.9] : [0.3, 0.9, 1.6];
  const pngs = {};
  for (const t of order) {
    const d = await page.evaluate((tt) => api.snap('A', tt), t);
    pngs[t] = sha(Buffer.from(d.split(',')[1], 'base64'));
  }
  const e = await page.evaluate(() => api.encode('A', 120, 60));
  const file = join(OUT, `A-run${run}.mp4`);
  writeFileSync(file, Buffer.from(e.b64, 'base64'));
  let frameHash = '';
  try {
    frameHash = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'hash', '-hash', 'sha256', '-'], { encoding: 'utf8' }).trim();
  } catch (err) { frameHash = String(err.stdout || err.message).trim(); }
  runs.push({ run, order, pngs, decodedHash: frameHash, fileHash: sha(Buffer.from(e.b64, 'base64')), totalMs: Math.round(e.totalMs) });
  await browser.close();
}
console.log(JSON.stringify(runs, null, 1));
save('determinism.json', runs);
