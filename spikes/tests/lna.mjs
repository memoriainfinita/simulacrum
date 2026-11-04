import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { save, SPIKES } from './lib.mjs';

const ADB = process.env.ADB || 'adb';
const LAN = process.env.LAN || 'http://192.168.1.34:5180';
const LOCAL = 'http://localhost:5180';
const PUBLIC = 'https://example.com/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const post = (k, body) => fetch(`${LOCAL}/mbox/${k}`, { method: 'POST', body });
const del = (k) => fetch(`${LOCAL}/mbox/${k}`, { method: 'DELETE' });
const webrtcSrc = readFileSync(join(SPIKES, 'pages', 'webrtc.html'), 'utf8').match(/<script>([\s\S]*?)<\/script>/)[1];

let phoneRun = 0;
function openOnPhone() {
  phoneRun++;
  execFileSync(ADB, ['shell', `am start -a android.intent.action.VIEW -d 'http://localhost:5180/pages/webrtc.html?role=answerer&run=${Date.now()}_${phoneRun}' --es com.android.browser.application_id simulacrum-lna com.android.chrome`], { stdio: 'ignore' });
}

const variants = [
  { name: 'sin-permiso', args: [], grant: null },
  { name: 'permiso-local-network-access', args: [], grant: ['local-network-access'] },
  { name: 'permiso-local-network', args: [], grant: ['local-network'] },
  { name: 'control-funcion-desactivada', args: ['--disable-features=LocalNetworkAccessChecks'], grant: null },
];

const out = { chromeLabel: 'Chrome estable del PC', variants: [] };
for (const v of variants) {
  const res = { name: v.name, args: v.args };
  let browser;
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio', ...v.args] });
    res.version = browser.version();
    const ctx = await browser.newContext();
    if (v.grant) {
      try { await ctx.grantPermissions(v.grant, { origin: 'https://example.com' }); res.grantOk = true; }
      catch (e) { res.grantOk = false; res.grantError = String(e).split('\n')[0].slice(0, 200); }
    }
    const page = await ctx.newPage();
    await page.goto(PUBLIC, { waitUntil: 'domcontentloaded', timeout: 30000 });
    res.origin = await page.evaluate(() => location.origin);
    res.secure = await page.evaluate(() => isSecureContext);

    // fetch tests from the public origin
    res.fetch = {};
    for (const [label, url] of [['lan', `${LAN}/pwa/sw.js`], ['loopback', `${LOCAL}/pwa/sw.js`]]) {
      res.fetch[label] = await page.evaluate(async (u) => {
        const t = performance.now();
        try { const r = await fetch(u, { mode: 'no-cors', cache: 'no-store' }); return { ok: true, type: r.type, ms: Math.round(performance.now() - t) }; }
        catch (e) { return { ok: false, error: String(e).slice(0, 120), ms: Math.round(performance.now() - t) }; }
      }, url);
    }

    // webrtc from the public origin to the phone
    await page.addScriptTag({ content: webrtcSrc });
    await del('offer'); await del('answer');
    const offer = await page.evaluate(() => api.makeOffer());
    await post('offer', offer);
    openOnPhone();
    let answer = null;
    for (let i = 0; i < 60 && !answer; i++) {
      const r = await fetch(`${LOCAL}/mbox/answer`);
      if (r.status === 200) answer = await r.text(); else await sleep(500);
    }
    if (!answer) { res.webrtc = { ok: false, error: 'el movil no devolvio respuesta en 30 s' }; }
    else {
      await page.evaluate((s) => api.acceptAnswer(s), answer);
      const t0 = Date.now();
      try {
        await page.evaluate(() => api.opened());
        res.webrtc = { ok: true, openMs: Date.now() - t0, pair: await page.evaluate(() => api.stats()) };
        const s = await page.evaluate(() => api.pingMany(20));
        res.webrtc.rttMedianMs = Math.round(s.map((x) => x.t3 - x.t0 - (x.t2 - x.t1)).sort((a, b) => a - b)[10] * 10) / 10;
      } catch (e) {
        res.webrtc = { ok: false, error: String(e).slice(0, 150), waitedMs: Date.now() - t0 };
      }
    }
  } catch (e) {
    res.error = String(e).slice(0, 300);
  } finally {
    if (browser) await browser.close();
  }
  console.log(JSON.stringify(res));
  out.variants.push(res);
  await sleep(1500);
}
save('lna.json', out);
