import { spawnSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import { save } from './lib.mjs';

const ADB = process.env.ADB || 'D:\\Android\\Sdk\\platform-tools\\adb.exe';
const DND = process.env.DND || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...a) => spawnSync(ADB, a, { encoding: 'utf8' });
const PREFIX = 'http://localhost:5180/dist-flow/pages/dock.html';

const snap = (page) => page.evaluate(() => {
  const s = window.__stats;
  const v = window.__video;
  return {
    inits: { ...s.inits }, disposes: { ...s.disposes }, mounts: { ...s.mounts },
    videoLoads: s.videoLoads, frameLoads: s.frameLoads,
    videoTime: v ? Math.round(v.currentTime * 1000) / 1000 : null, videoPaused: v ? v.paused : null,
    groups: window.__api.groups.map((g) => g.panels.map((p) => p.id)),
    rects: window.__api.groups.map((g) => { const r = g.element.getBoundingClientRect(); return { id: g.panels.map((p) => p.id).join('+'), x: r.x, y: r.y, w: r.width, h: r.height }; }),
  };
});
function rebuilt(a, b) {
  const out = [];
  for (const k of ['inits', 'disposes', 'mounts']) for (const id of new Set([...Object.keys(a[k]), ...Object.keys(b[k])])) if ((a[k][id] || 0) !== (b[k][id] || 0)) out.push(`${k}.${id}`);
  if (a.videoLoads !== b.videoLoads) out.push('videoLoads');
  if (a.frameLoads !== b.frameLoads) out.push('frameLoads');
  return out;
}

adb('forward', 'tcp:9222', 'localabstract:chrome_devtools_remote');
adb('reverse', 'tcp:5180', 'tcp:5180');
const url = `${PREFIX}?renderer=always${DND ? '&dnd=' + DND : ''}&t=${Date.now()}`;
adb('shell', `am start -a android.intent.action.VIEW -d '${url}' com.android.chrome`);

const out = { dnd: DND || 'auto', steps: [] };
const rec = (name, data) => { out.steps.push({ name, ...data }); console.log(JSON.stringify({ name, ...data })); };
let phone;
try {
  await sleep(3000);
  for (let i = 0; i < 8 && !phone; i++) {
    try { phone = await chromium.connectOverCDP('http://localhost:9222'); } catch (e) { out.connectRetry = String(e).slice(0, 80); await sleep(2000); }
  }
  if (!phone) throw new Error('could not connect over CDP: ' + out.connectRetry);
  out.phoneVersion = phone.version();
  let page = null;
  for (let t0 = Date.now(); Date.now() - t0 < 20000 && !page; await sleep(500)) {
    for (const c of phone.contexts()) for (const p of c.pages()) if (p.url() === url) page = p;
  }
  if (!page) {
    const urls = phone.contexts().flatMap((c) => c.pages().map((p) => p.url().slice(0, 90)));
    throw new Error('page not found on phone; tabs seen: ' + JSON.stringify(urls.slice(0, 12)) + ` (${urls.length})`);
  }
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 15000 });
  await sleep(1500);
  out.viewport = await page.evaluate(() => ({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio, ua: navigator.userAgent.slice(0, 80), touch: navigator.maxTouchPoints }));
  console.log(JSON.stringify(out.viewport));

  const cdp = await page.context().newCDPSession(page);
  const touch = async (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const tap = async (x, y) => { await touch('touchStart', x, y); await sleep(60); await touch('touchEnd', x, y); };
  const drag = async (x0, y0, x1, y1, hold = 0, steps = 20) => {
    await touch('touchStart', x0, y0);
    if (hold) await sleep(hold);
    for (let i = 1; i <= steps; i++) { await touch('touchMove', x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps); await sleep(16); }
    await sleep(150);
    await touch('touchEnd', x1, y1);
  };
  const tabRect = (label) => page.evaluate((l) => {
    const e = [...document.querySelectorAll('.dv-tab')].find((t) => t.textContent.trim() === l);
    if (!e) return null;
    const r = e.getBoundingClientRect();
    return { x: r.x + 18, y: r.y + r.height / 2, w: r.width };
  }, label);
  const groupCenter = (id) => page.evaluate((i) => { const r = window.__api.getPanel(i).group.element.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, id);

  let prev = await snap(page);
  rec('estado inicial', { groups: prev.groups, rects: prev.rects });
  rec('tab-html', { html: await page.evaluate(() => { const e = [...document.querySelectorAll('.dv-tab')].find((t) => t.textContent.trim() === 'Video'); return e ? e.outerHTML.slice(0, 700) : null; }) });
  if (process.env.HIDE_CLOSE === '1') {
    await page.evaluate(() => { const s = document.createElement('style'); s.textContent = '.dv-tab svg{display:none!important}'; document.head.append(s); });
    await sleep(300);
    prev = await snap(page);
    rec('close-hidden', { rects: prev.rects });
  }

  // 1. Tocar una pestaña (con registro de los eventos que recibe la página)
  await page.evaluate(() => {
    window.__ev = [];
    for (const t of ['touchstart', 'touchmove', 'touchend', 'pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'mousedown', 'mousemove', 'mouseup', 'click', 'dragstart'])
      document.addEventListener(t, (e) => window.__ev.push(`${t}@${Math.round(e.clientX ?? (e.touches && e.touches[0] && e.touches[0].clientX) ?? -1)},${Math.round(e.clientY ?? -1)}:${String((e.target.getAttribute && e.target.getAttribute('class')) || e.target.tagName).slice(0, 30)}`), true);
  });
  const vt = await tabRect('Video');
  rec('tab-video-rect', vt);
  await tap(vt.x, vt.y);
  await sleep(500);
  let cur = await snap(page);
  const active = await page.evaluate(() => window.__api.activePanel && window.__api.activePanel.id);
  rec('tap-pestaña', { activePanel: active, rebuilt: rebuilt(prev, cur), videoPaused: cur.videoPaused, events: await page.evaluate(() => window.__ev) });
  prev = cur;

  // 2. Arrastrar la pestaña Video al grupo de Contador2, sin pulsación larga
  const vt2 = await tabRect('Video');
  const tgt = await groupCenter('c2');
  await drag(vt2.x, vt2.y, tgt.x, tgt.y, 0);
  await sleep(600);
  cur = await snap(page);
  const moved1 = cur.groups.some((g) => g.includes('v1') && g.includes('c2'));
  rec('arrastre-sin-pulsacion', { moved: moved1, groups: cur.groups, rebuilt: rebuilt(prev, cur) });
  prev = cur;

  // 3. Si no se movió, repetir con pulsación larga de 500 ms
  if (!moved1) {
    const vt3 = await tabRect('Video');
    const tgt3 = await groupCenter('c2');
    await drag(vt3.x, vt3.y, tgt3.x, tgt3.y, 500);
    await sleep(600);
    cur = await snap(page);
    const moved2 = cur.groups.some((g) => g.includes('v1') && g.includes('c2'));
    rec('arrastre-pulsacion-larga', { moved: moved2, groups: cur.groups, rebuilt: rebuilt(prev, cur) });
    prev = cur;
  }

  // 4. Redimensionar con el tirador entre grupos. A un cuarto de su altura: a media altura se cruza
  // con el tirador horizontal de la columna derecha y el dedo caería en ese (así falló hasta el 2026-11-26).
  const sash = await page.evaluate(() => {
    const e = [...document.querySelectorAll('.dv-sash')].map((s) => { const r = s.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 4, w: r.width, h: r.height }; }).filter((r) => r.h > r.w).sort((a, b) => b.h - a.h)[0];
    return e || null;
  });
  if (sash) {
    const before = (await snap(page)).rects;
    await page.evaluate(() => { window.__ev = []; });
    await drag(sash.x, sash.y, sash.x + 60, sash.y, 0, 12);
    await sleep(500);
    cur = await snap(page);
    const evs = await page.evaluate(() => window.__ev);
    const counts = {};
    for (const e of evs) { const k = e.split('@')[0]; counts[k] = (counts[k] || 0) + 1; }
    rec('tirador-vertical', { sash, widthBefore: before.map((r) => Math.round(r.w)), widthAfter: cur.rects.map((r) => Math.round(r.w)), eventCounts: counts, firstEvents: evs.slice(0, 3), rebuilt: rebuilt(prev, cur) });
    prev = cur;
  } else {
    rec('tirador-vertical', { error: 'no sash found' });
  }

  // 5. Vídeo sigue reproduciéndose
  await sleep(1000);
  cur = await snap(page);
  rec('video-final', { videoTime: cur.videoTime, videoPaused: cur.videoPaused, videoLoads: cur.videoLoads });
} catch (e) {
  rec('error', { message: String(e).slice(0, 300) });
} finally {
  try { if (phone) await phone.close(); } catch {}
  adb('shell', 'input keyevent KEYCODE_HOME');
  adb('forward', '--remove', 'tcp:9222');
  adb('reverse', '--remove', 'tcp:5180');
}
save(`phone-dock${DND ? '-' + DND : ''}.json`, out);
