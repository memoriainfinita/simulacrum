import { chromium } from 'playwright-core';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RESULTS, save, BASE } from './lib.mjs';

const OUT = join(RESULTS, 'codecs');
mkdirSync(OUT, { recursive: true });
function probe(file) {
  try {
    const j = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', file], { encoding: 'utf8' }));
    const s = j.streams[0];
    return { codec: s.codec_name, profile: s.profile, pix: s.pix_fmt, w: s.width, h: s.height, frames: s.nb_frames };
  } catch (e) { return { error: String(e.stderr || e.message).slice(0, 200) }; }
}
function frameSsim(file, ref) {
  const png = file + '.f30.png';
  const r0 = spawnSync('ffmpeg', ['-hide_banner', '-y', '-i', file, '-vf', 'select=eq(n\\,30)', '-vsync', '0', '-frames:v', '1', png], { encoding: 'utf8' });
  const r = spawnSync('ffmpeg', ['-hide_banner', '-i', png, '-i', ref, '-lavfi', 'ssim', '-f', 'null', '-'], { encoding: 'utf8' });
  const m = String(r.stderr).match(/All:([0-9.]+)/);
  return m ? Number(m[1]) : null;
}

const out = { jobs: [] };
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] });
try {
  const page = await (await browser.newContext()).newPage();
  page.on('pageerror', (e) => console.log('pageerror', String(e).slice(0, 200)));
  await page.goto(`${BASE}/pages/codecs.html`);
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
  out.info = await page.evaluate(() => api.info());
  out.support = await page.evaluate(() => api.support());
  console.log(JSON.stringify(out.support));
  const ref = join(OUT, 'ref30.png');
  const snap = await page.evaluate(() => api.snap(30 / 60));
  writeFileSync(ref, Buffer.from(snap.split(',')[1], 'base64'));
  for (const codec of ['avc', 'vp8', 'vp9', 'av1', 'hevc']) {
    if (!out.support[codec].mediabunny && !out.support[codec].webcodecs) { out.jobs.push({ codec, skipped: 'sin soporte' }); continue; }
    const r = await page.evaluate((c) => api.encode(c, 120, 60), codec);
    const { b64, ...rest } = r;
    if (b64) {
      const file = join(OUT, `out-${codec}.${r.ext}`);
      writeFileSync(file, Buffer.from(b64, 'base64'));
      rest.probe = probe(file);
      rest.ssimFrame30 = frameSsim(file, ref);
    }
    out.jobs.push(rest);
    console.log(JSON.stringify(rest));
  }
} finally {
  await browser.close();
}
save('codecs.json', out);
