import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { save, SPIKES, RESULTS } from './lib.mjs';

const ADB = process.env.ADB || 'D:\\Android\\Sdk\\platform-tools\\adb.exe';
const LAN = process.env.LAN || 'http://192.168.1.34:5180';
const LOCAL = 'http://localhost:5180';
const SHOTS = join(RESULTS, 'lna-phone');
mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...a) => spawnSync(ADB, a, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const webrtcSrc = readFileSync(join(SPIKES, 'pages', 'webrtc.html'), 'utf8').match(/<script>([\s\S]*?)<\/script>/)[1];

function shot(name) {
  const r = spawnSync(ADB, ['exec-out', 'screencap', '-p'], { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 });
  if (r.stdout && r.stdout.length) writeFileSync(join(SHOTS, `${name}.png`), r.stdout);
}
function uiTexts() {
  adb('shell', 'rm -f /sdcard/ui.xml');
  adb('shell', 'uiautomator dump /sdcard/ui.xml');
  const xml = adb('exec-out', 'cat /sdcard/ui.xml').stdout || '';
  const nodes = [];
  for (const m of xml.matchAll(/<node [^>]*?text="([^"]*)"[^>]*?content-desc="([^"]*)"[^>]*?bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g)) {
    const label = (m[1] || m[2]).trim();
    if (label) nodes.push({ label, x: Math.round((+m[3] + +m[5]) / 2), y: Math.round((+m[4] + +m[6]) / 2) });
  }
  return nodes;
}
function openUrl(url) {
  adb('shell', `am start -a android.intent.action.VIEW -d '${url}' com.android.chrome`);
}
async function attach(browser, prefix, ms = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    for (const c of browser.contexts()) for (const p of c.pages()) if (p.url().startsWith(prefix)) return p;
    await sleep(500);
  }
  return null;
}
const fetchProbe = (page, url, abortMs) => page.evaluate(async ([u, ms]) => {
  const t = performance.now();
  const ac = new AbortController();
  const to = setTimeout(() => ac.abort(), ms);
  try { const r = await fetch(u, { mode: 'no-cors', cache: 'no-store', signal: ac.signal }); clearTimeout(to); return { ok: true, type: r.type, ms: Math.round(performance.now() - t) }; }
  catch (e) { clearTimeout(to); return { ok: false, error: String(e).slice(0, 140), ms: Math.round(performance.now() - t) }; }
}, [url, abortMs]);

const out = { steps: [] };
const rec = (name, data) => { out.steps.push({ name, ...data }); console.log(JSON.stringify({ name, ...data })); };

adb('forward', 'tcp:9222', 'localabstract:chrome_devtools_remote');
adb('reverse', 'tcp:5180', 'tcp:5180');
const pcBrowser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] });
const pcPage = await (await pcBrowser.newContext()).newPage();
await pcPage.goto(`${LOCAL}/pages/webrtc.html`);
let phone;
try {
  phone = await chromium.connectOverCDP('http://localhost:9222');
  out.phoneVersion = phone.version();
  console.log('móvil conectado por CDP, versión', out.phoneVersion);

  // A. control: from a local-origin page on the phone, is the PC reachable over wifi?
  openUrl(`${LOCAL}/pwa/index.html?c=${Date.now()}`);
  const ctrl = await attach(phone, `${LOCAL}/pwa/`);
  if (!ctrl) rec('A-control', { error: 'no encontré la pestaña local' });
  else rec('A-control-lan-desde-origen-local', { lan: await fetchProbe(ctrl, `${LAN}/pwa/sw.js`, 8000) });

  // B. WebRTC from a real public origin on the phone to the PC, no permission granted
  openUrl(`https://example.com/?r=${Date.now()}`);
  const pub = await attach(phone, 'https://example.com');
  if (!pub) { rec('B', { error: 'no encontré la pestaña pública' }); throw new Error('sin pestaña pública'); }
  const consoleMsgs = [];
  pub.on('console', (m) => consoleMsgs.push(`${m.type()}: ${m.text().slice(0, 200)}`));
  await sleep(1500);
  rec('B-origen', { origin: await pub.evaluate(() => location.origin), secure: await pub.evaluate(() => isSecureContext) });
  await pub.addScriptTag({ content: webrtcSrc });
  const offer = await pcPage.evaluate(() => api.makeOffer());
  const answer = await pub.evaluate((s) => api.acceptOffer(s), offer);
  await pcPage.evaluate((s) => api.acceptAnswer(s), answer);
  const t0 = Date.now();
  try {
    await pcPage.evaluate(() => api.opened());
    const openMs = Date.now() - t0;
    const pair = await pcPage.evaluate(() => api.stats());
    const rtts = (await pcPage.evaluate(() => api.pingMany(30))).map((x) => x.t3 - x.t0 - (x.t2 - x.t1)).sort((a, b) => a - b);
    rec('B-webrtc-sin-permiso', { ok: true, openMs, pair, phoneCandidates: await pub.evaluate(() => api.candidates()), rttMinMs: +rtts[0].toFixed(1), rttMedianMs: +rtts[15].toFixed(1) });
  } catch (e) {
    rec('B-webrtc-sin-permiso', { ok: false, error: String(e).slice(0, 150), waitedMs: Date.now() - t0, phoneCandidates: await pub.evaluate(() => api.candidates()) });
  }
  shot('B-despues-webrtc');
  rec('B-pantalla', { textos: uiTexts().map((n) => n.label).slice(0, 25) });

  // C. fetch from the public origin to the LAN and to loopback: watch for a permission prompt
  const pendingLan = fetchProbe(pub, `${LAN}/pwa/sw.js`, 15000);
  const pendingLoop = fetchProbe(pub, `${LOCAL}/pwa/sw.js`, 15000);
  await sleep(3000);
  shot('C-durante-fetch');
  const during = uiTexts();
  rec('C-pantalla-durante-fetch', { textos: during.map((n) => n.label).slice(0, 30) });
  const lan1 = await pendingLan;
  const loop1 = await pendingLoop;
  rec('C-fetch-sin-permiso', { lan: lan1, loopback: loop1 });
  rec('C-consola', { mensajes: consoleMsgs.slice(-15) });
  shot('C-despues-fetch');
} catch (e) {
  rec('error', { error: String(e).slice(0, 300) });
} finally {
  try { if (phone) await phone.close(); } catch {}
  await pcBrowser.close();
  adb('shell', 'input keyevent KEYCODE_HOME');
  adb('forward', '--remove', 'tcp:9222');
  adb('reverse', '--remove', 'tcp:5180');
}
save('lna-phone.json', out);
