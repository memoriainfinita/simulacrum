// SPDX-License-Identifier: GPL-3.0-or-later
// Block 15 on a real Android phone, in its Chrome: the scene sheet (with the
// screens' thumbnails) and the clean video of a short attempt recorded there,
// both through HTML-in-Canvas. Over the cable (adb reverse) and CDP: no taps
// on the screen, and no data deleted on the phone (the attempt stays in its
// storage). The downloads are caught in the page and checked there. Needs the
// dev server, adb, the phone unlocked with Chrome open, and no other tab of
// the editor on the phone (a second tab would get the project read-only).
//   node packages/app/e2e/export.phone.mjs
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { isError } from './console.mjs';

const ADB = process.env.ADB || 'adb';
const PORT = Number(process.env.SIM_PORT ?? 5181);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...a) => spawnSync(ADB, a, { encoding: 'utf8' });
const step = (label, data) => console.log(`  ${label}${data === undefined ? '' : ' ' + JSON.stringify(data)}`);

adb('forward', 'tcp:9222', 'localabstract:chrome_devtools_remote');
adb('reverse', `tcp:${PORT}`, `tcp:${PORT}`);
const url = `http://localhost:${PORT}/?example=marta&editor&mute&t=${Date.now()}`;
adb('shell', `am start -a android.intent.action.VIEW -d '${url}' com.android.chrome`);

/** Catches the next download of the page instead of letting Chrome save it on the phone. */
const catchDownloads = (page) =>
  page.evaluate(() => {
    globalThis.__file = null;
    const orig = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.download) {
        globalThis.__file = { name: this.download, href: this.href };
        return;
      }
      return orig.call(this);
    };
  });

/** The phone's Chrome may be in Spanish or English. */
const more = (page) => page.locator('.sim-phone-nav').getByRole('button', { name: /^(Más|More)$/ });

let phone;
let failed = false;
try {
  await sleep(2500);
  for (let i = 0; i < 8 && !phone; i++) {
    try {
      phone = await chromium.connectOverCDP('http://localhost:9222');
    } catch {
      await sleep(2000);
    }
  }
  assert.ok(phone, 'connected to the phone');
  let page = null;
  for (let t0 = Date.now(); Date.now() - t0 < 20000 && !page; await sleep(500)) {
    for (const c of phone.contexts()) for (const p of c.pages()) if (p.url().startsWith(url)) page = p;
  }
  assert.ok(page, 'editor tab found on the phone');
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => isError(m) && errors.push(m.text()));
  await page.waitForFunction(() => globalThis.simEditor?.previews?.size > 0, null, { timeout: 20000 });
  assert.equal(await page.evaluate(() => globalThis.simEditor.store.readOnly.value), false, 'the only editor tab: not read-only');
  const env = await page.evaluate(() => ({ chrome: navigator.userAgent.match(/Chrome\/[\d.]+/)?.[0], width: innerWidth, drawElement: 'drawElementImage' in CanvasRenderingContext2D.prototype }));
  step('editor on the phone', env);
  assert.equal(env.drawElement, true, 'HTML-in-Canvas in this Chrome');

  // The scene sheet with thumbnails.
  await more(page).click();
  await page.getByRole('menuitem', { name: /^(Hoja de escena|Scene sheet)…/ }).click();
  const dialog = page.locator('[data-sheet]');
  await dialog.waitFor({ timeout: 15000 });
  assert.ok((await dialog.locator('.sim-scenesheet-paper table').count()) >= 3, 'preview tables');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, 'no sideways scroll');
  await dialog.getByRole('checkbox', { name: /^(Miniaturas de las pantallas|Screen thumbnails)$/ }).check();
  await catchDownloads(page);
  let t0 = Date.now();
  await dialog.locator('[data-download]').click();
  await page.waitForFunction(() => globalThis.__file !== null || document.querySelector('[data-sheet] .sim-bad'), null, { timeout: 60000 });
  const pdf = await page.evaluate(async () => {
    if (!globalThis.__file) return null;
    const b = await (await fetch(globalThis.__file.href)).blob();
    const s = new TextDecoder('latin1').decode(await b.arrayBuffer());
    return { bytes: b.size, pdf: s.startsWith('%PDF-'), struct: /\/StructTreeRoot/.test(s), ua: /pdfuaid/.test(s), fonts: (s.match(/\/FontFile2/g) ?? []).length, images: (s.match(/\/Subtype \/Image/g) ?? []).length };
  });
  assert.ok(pdf, 'PDF made');
  assert.ok(pdf.pdf && pdf.struct && pdf.ua, 'tagged PDF/UA');
  assert.ok(pdf.images > 0, 'thumbnails drawn');
  step('scene sheet PDF', { ...pdf, ms: Date.now() - t0 });
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });

  // A short attempt, then its clean video in H.264 + AAC.
  await page.evaluate(async () => {
    const r = globalThis.simEditor.ctx.rehearsal;
    await r.start();
    while (r.sceneNow() < 3_600_000) await new Promise((x) => setTimeout(x, 50));
    r.pause();
  });
  await more(page).click();
  await page.getByRole('menuitem', { name: /^(Exportar vídeo limpio|Export clean video)…/ }).click();
  const view = page.locator('[data-export]');
  await view.locator('select').first().waitFor({ timeout: 20000 });
  await view.getByRole('radio', { name: /^(Otra|Other)$/ }).check({ force: true });
  const width = view.locator('input[type=number]');
  await width.fill('180');
  await width.press('Tab');
  await view.getByRole('radio', { name: '24' }).check({ force: true });
  await view.getByRole('radio', { name: /H\.264/ }).check({ force: true });
  await view.getByRole('radio', { name: 'AAC' }).check({ force: true });
  await page.waitForFunction(() => !document.querySelector('[data-export] .sim-export-actions button.sim-primary')?.disabled, null, { timeout: 20000 });
  await catchDownloads(page);
  t0 = Date.now();
  await view.locator('.sim-export-actions button.sim-primary').click();
  await page.waitForFunction(() => document.querySelector('[data-export] [data-download]') || /No se pudo|Could not/.test(document.querySelector('[data-export]')?.textContent ?? ''), null, { timeout: 180000 });
  assert.equal(await view.locator('[data-download]').count(), 1, 'export done');
  const seconds = (Date.now() - t0) / 1000;
  const frames = Number((await view.locator('.sim-export-progress-row .sim-mono').first().textContent()).match(/(\d[\d.,]*)\D+(\d[\d.,]*)/)[2].replace(/[.,]/g, ''));
  await view.locator('[data-download]').click();
  const file = await page.evaluate(async () => {
    const b = await (await fetch(globalThis.__file.href)).blob();
    return { name: globalThis.__file.name, bytes: b.size, head: new TextDecoder('latin1').decode(await b.slice(4, 8).arrayBuffer()) };
  });
  assert.equal(file.head, 'ftyp', 'an MP4');
  assert.match(file.name, /\.mp4$/);
  assert.ok(frames >= 24 * 3.5, 'the span reaches past the call at 3 s');
  step('clean video', { ...file, frames, seconds });
  await view.getByRole('button', { name: /^(Volver al editor|Back to the editor)$/ }).click();
  assert.deepEqual(errors, []);
  step('no page errors');
} catch (e) {
  failed = true;
  console.error('  FAILED', e);
} finally {
  await phone?.close().catch(() => {});
  adb('forward', '--remove', 'tcp:9222');
}
process.exit(failed ? 1 : 0);
