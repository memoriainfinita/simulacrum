import { launch, save, BASE } from './lib.mjs';

const out = {};
for (const name of ['chrome', 'firefox']) {
  let browser;
  try {
    browser = await launch(name);
    const page = await browser.newPage();
    page.on('pageerror', (e) => console.log(name, 'pageerror', String(e).slice(0, 200)));
    await page.goto(`${BASE}/pages/ffmpeg.html`);
    await page.waitForFunction(() => window.__result !== null, null, { timeout: 120000 });
    const r = await page.evaluate(() => window.__result);
    const enc = (r.encoders || []).filter((l) => /^\s[VAS][.F][.S][.X][.B][.D]\s/.test(l));
    const wanted = ['libx264', 'libx265', 'libvpx', 'libvpx-vp9', 'libaom', 'prores', 'prores_ks', 'mpeg4', 'libopus', 'libmp3lame', 'aac', 'libvorbis', 'flac', 'pcm_s16le', 'gif', 'png', 'mjpeg'];
    out[name] = {
      ok: r.ok,
      error: r.error,
      loadMs: r.loadMs,
      crossOriginIsolated: r.crossOriginIsolated,
      isSecureContext: r.isSecureContext,
      version: r.version,
      encodersTotal: enc.length,
      wanted: Object.fromEntries(wanted.map((w) => [w, enc.some((l) => new RegExp(`\\s${w}\\s`).test(l))])),
      videoEncoders: enc.filter((l) => /^\sV/.test(l)).map((l) => l.trim().split(/\s+/)[1]),
    };
  } catch (e) {
    out[name] = { ok: false, error: String(e).slice(0, 500) };
  } finally {
    if (browser) await browser.close();
  }
}
console.log(JSON.stringify(out, null, 1));
save('ffmpeg.json', out);
