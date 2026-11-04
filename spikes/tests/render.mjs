import { chromium, firefox } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { RESULTS, save, BASE } from './lib.mjs';

const OUT = join(RESULTS, 'render');
mkdirSync(OUT, { recursive: true });

function firefoxPath() {
  const base = join(process.env.LOCALAPPDATA, 'ms-playwright');
  const dir = readdirSync(base).find((d) => d.startsWith('firefox-'));
  return join(base, dir, 'firefox', 'firefox.exe');
}

function ssim(a, b) {
  try {
    const out = execFileSync('ffmpeg', ['-hide_banner', '-i', a, '-i', b, '-lavfi', 'ssim', '-f', 'null', '-'], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });
    return out;
  } catch (e) {
    const s = String(e.stderr || e.message);
    const m = s.match(/All:([0-9.]+)/);
    return m ? Number(m[1]) : s.slice(-200);
  }
}
function ssimOf(a, b) {
  let s = '';
  try {
    execFileSync('ffmpeg', ['-hide_banner', '-i', a, '-i', b, '-lavfi', 'ssim', '-f', 'null', '-'], { stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    s = String(e.stderr || '');
  }
  if (!s) {
    try {
      const r = execFileSync('ffmpeg', ['-hide_banner', '-i', a, '-i', b, '-lavfi', 'ssim', '-f', 'null', '-'], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', stdio: 'pipe' });
      s = String(r);
    } catch (e2) { s = String(e2.stderr || e2.message); }
  }
  const m = s.match(/All:([0-9.]+)/);
  return m ? Number(m[1]) : null;
}

const out = {};
const targets = [
  ['chrome', () => chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio', '--enable-blink-features=CanvasDrawElement', '--enable-features=CanvasDrawElement'] })],
  ['chrome-noflag', () => chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })],
  ['firefox', () => firefox.launch({ executablePath: firefoxPath(), headless: true, firefoxUserPrefs: { 'media.volume_scale': '0.0' } })],
];

for (const [name, launcher] of targets) {
  const r = { name };
  let browser;
  try {
    browser = await launcher();
    const ctx = await browser.newContext({ viewport: { width: 800, height: 900 }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => console.log(name, 'pageerror', String(e).slice(0, 300)));
    page.on('console', (m) => { if (m.type() === 'error') console.log(name, 'console.error', m.text().slice(0, 300)); });
    await page.goto(`${BASE}/pages/render.html`);
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
    r.info = await page.evaluate(() => api.info());

    const modes = r.info.hasA ? ['B', 'A'] : ['B'];
    r.ssim = {};
    for (const t of [0.3, 0.9, 1.6]) {
      await page.evaluate((tt) => api.seekRef(tt), t);
      await page.locator('#refwrap').screenshot({ path: join(OUT, `${name}-ref-${t}.png`) });
      for (const m of modes) {
        const data = await page.evaluate(([mm, tt]) => api.snap(mm, tt), [m, t]);
        writeFileSync(join(OUT, `${name}-${m}-${t}.png`), Buffer.from(data.split(',')[1], 'base64'));
        r.ssim[`${m}@${t}`] = ssimOf(join(OUT, `${name}-ref-${t}.png`), join(OUT, `${name}-${m}-${t}.png`));
      }
    }
    r.encode = {};
    for (const m of modes) {
      try {
        const e = await page.evaluate(([mm]) => api.encode(mm, 120, 60), [m]);
        const { b64, ...rest } = e;
        if (b64) writeFileSync(join(OUT, `${name}-${m}.${e.ext}`), Buffer.from(b64, 'base64'));
        r.encode[m] = rest;
      } catch (err) {
        r.encode[m] = { error: String(err).slice(0, 300) };
      }
    }
  } catch (e) {
    r.error = String(e).slice(0, 500);
  } finally {
    if (browser) await browser.close();
  }
  console.log(JSON.stringify(r));
  out[name] = r;
}
save('render.json', out);
