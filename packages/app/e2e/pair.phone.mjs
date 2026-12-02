// SPDX-License-Identifier: GPL-3.0-or-later
// Pairing a real Android phone with this PC (block 12): the editor in Chrome
// on the PC is the central; the phone's Chrome opens the join address (as the
// system's camera would) over adb, answers, and the answer is pasted back. The
// pages come over the cable (adb reverse, so the phone's page is a secure
// localhost); the WebRTC link goes over the Wi-Fi, PC to phone. Then the phone
// goes through Preparar with touches (AX, N, AS): it takes "Móvil de Ana",
// is granted full screen, wake lock and orientation, tests the sound (muted),
// and reaches "Listo". Needs the dev
// server, adb, the phone unlocked on the same Wi-Fi as the PC, Chrome open.
//   node packages/app/e2e/pair.phone.mjs
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const ADB = process.env.ADB || 'adb';
const PORT = Number(process.env.SIM_PORT ?? 5181);
const BASE = `http://localhost:${PORT}/`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...a) => spawnSync(ADB, a, { encoding: 'utf8' });
const step = (label, data) => console.log(`  ${label}${data === undefined ? '' : ' ' + JSON.stringify(data)}`);

adb('forward', 'tcp:9222', 'localabstract:chrome_devtools_remote');
adb('reverse', `tcp:${PORT}`, `tcp:${PORT}`);

let pc;
let phone;
let failed = false;
try {
  pc = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] });
  const central = await (await pc.newContext({ locale: 'es-ES' })).newPage();
  const errors = [];
  central.on('pageerror', (e) => errors.push(`pc: ${e}`));
  await central.goto(`${BASE}?editor&mute`);
  await central.waitForFunction(() => globalThis.simEditor?.dock.value && document.querySelector('.dv-tab') !== null, null, { timeout: 20000 });
  await central.getByRole('button', { name: 'Proyecto', exact: true }).click();
  await central.locator('.sim-project-menu').getByRole('button', { name: 'Emparejar dispositivos…' }).click();
  const dialog = central.getByRole('dialog', { name: 'Emparejar dispositivos' });
  const offer = await dialog.locator('.sim-pair-offer output[data-code]').getAttribute('data-code', { timeout: 10000 });
  step('central offer', { length: offer.length });

  const marker = `t=${Date.now()}`;
  const url = `${BASE}?join&as=actor&mute&${marker}#${offer}`;
  adb('shell', `am start -a android.intent.action.VIEW -d '${url}' com.android.chrome`);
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
  for (let t0 = Date.now(); Date.now() - t0 < 20000 && !page; await sleep(500))
    for (const c of phone.contexts()) for (const p of c.pages()) if (p.url().includes(marker)) page = p;
  assert.ok(page, 'join tab found on the phone');
  page.on('pageerror', (e) => errors.push(`phone: ${e}`));
  const answer = await page.locator('.sim-join-answer output[data-code]').getAttribute('data-code', { timeout: 15000 });
  const layout = await page.evaluate(() => ({ w: innerWidth, scroll: document.documentElement.scrollWidth, qr: Math.round(document.querySelector('.sim-qr').getBoundingClientRect().width) }));
  assert.ok(layout.scroll <= layout.w, 'no sideways scroll on the phone');
  step('phone answered', { length: answer.length, ...layout });

  const t0 = Date.now();
  await dialog.getByLabel('Código del dispositivo').fill(answer);
  await dialog.getByRole('button', { name: 'Conectar' }).click();
  const row = dialog.locator('.sim-peer[data-state="open"]');
  await row.locator('.sim-mono').filter({ hasText: / ms$/ }).waitFor({ timeout: 20000 });
  const openMs = Date.now() - t0;
  await page.locator('[data-connected] .sim-join-status').filter({ hasText: / ms/ }).waitFor({ timeout: 10000 });
  await sleep(6000);
  const pcRow = (await row.innerText()).replace(/\s+/g, ' ');
  const phoneStatus = (await page.locator('[data-connected] .sim-join-status').innerText()).replace(/\s+/g, ' ');
  step('paired over the Wi-Fi', { openMs, pcRow, phoneStatus });

  // Preparar with the finger (touches through CDP, which count as user gestures on release).
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const tap = async (locator) => {
    await locator.scrollIntoViewIfNeeded();
    const b = await locator.boundingBox();
    assert.ok(b, 'element on screen');
    await touch('touchStart', b.x + b.width / 2, b.y + b.height / 2);
    await sleep(60);
    await touch('touchEnd', b.x + b.width / 2, b.y + b.height / 2);
    await sleep(400);
  };
  await page.locator('.sim-choices').waitFor({ timeout: 10000 });
  await tap(page.locator('.sim-choice', { hasText: 'Móvil de Ana' }));
  assert.equal(await page.getByRole('note').count(), 0, 'a phone choosing a phone is not warned');
  await tap(page.getByRole('button', { name: /^(Siguiente|Next)$/ }));
  await page.locator('.sim-checks').waitFor({ timeout: 10000 });
  await row.locator('.sim-peer-plays', { hasText: 'Móvil de Ana' }).waitFor({ timeout: 10000 });
  const states = () => page.locator('.sim-check-row').evaluateAll((l) => Object.fromEntries(l.map((x) => [x.dataset.check, x.dataset.state])));
  const first = await states();
  await tap(page.locator('[data-check="fullscreen"]').getByRole('button', { name: /^(Permitir|Allow)$/ }));
  await page.locator('[data-check="fullscreen"][data-state="ok"]').waitFor({ timeout: 5000 });
  await tap(page.locator('[data-check="sound"]').getByRole('button', { name: /^(Probar|Test)$/ }));
  await page.locator('[data-check="sound"][data-state="ok"]').waitFor({ timeout: 5000 });
  const after = await states();
  const fitHint = await page.locator('[data-check="fit"]').getAttribute('title');
  step('checks on the phone', { before: first, after, fitHint, screen: await page.evaluate(() => [screen.width, screen.height, innerWidth, innerHeight]) });
  assert.equal(after.wakeLock, 'ok', 'screen kept on');
  assert.equal(after.orientation, 'ok', 'orientation locked');
  await tap(page.getByRole('button', { name: /^(Siguiente|Next)$/ }));
  await page.getByRole('heading', { name: /^(Antes de rodar|Before shooting)$/ }).waitFor();
  const battery = await page.locator('[data-battery]').getAttribute('data-battery');
  await tap(page.getByLabel(/^(Modo no molestar activado|Do not disturb on)$/));
  assert.equal(await page.getByLabel(/^(Modo no molestar activado|Do not disturb on)$/).isChecked(), true);
  await tap(page.getByRole('button', { name: /^(Siguiente|Next)$/ }));
  await page.getByRole('heading', { name: 'Móvil de Ana' }).waitFor();
  const ready = await page.evaluate(() => ({ w: innerWidth, scroll: document.documentElement.scrollWidth, fullscreen: document.fullscreenElement !== null }));
  assert.ok(ready.scroll <= ready.w, 'no sideways scroll');
  step('before shooting and ready', { battery, ...ready });

  // The central sends the scene over the Wi-Fi and makes it active; the phone enters it.
  await central.keyboard.press('Escape');
  await central.getByRole('button', { name: 'Proyecto', exact: true }).click();
  await central.locator('.sim-project-menu').getByRole('button', { name: 'Enviar a dispositivos…' }).click();
  const send = central.getByRole('dialog', { name: 'Enviar a dispositivos' });
  await send.locator('.sim-send-row[data-device="dev-phone"]').waitFor();
  const tSend = Date.now();
  await send.getByRole('button', { name: 'Enviar a todos' }).click();
  await send.locator('.sim-send-row[data-device="dev-phone"][data-chip="current"]').waitFor({ timeout: 60000 });
  const files = await page.evaluate(() => globalThis.simNeeds?.[0] ?? null);
  step('scene sent to the phone', { ms: Date.now() - tSend, files: files?.length, row: await send.locator('.sim-send-row[data-device="dev-phone"] small').innerText() });
  await send.getByRole('button', { name: 'Cerrar' }).click();
  await central.locator('.sim-scene-button').click();
  await central.locator('.sim-active-row[data-scene="scene-1"]').getByRole('button', { name: 'Activar' }).click();
  // The laptop is not linked and lacks the scene: activated anyway.
  await central.getByRole('alertdialog').filter({ hasText: 'Portátil de Marta no tiene Escena 1.' }).getByRole('button', { name: 'Activar igualmente' }).click();
  await central.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.sim-prep-enter')?.disabled, null, { timeout: 10000 });
  await tap(page.getByRole('button', { name: /^(Entrar en simulación|Enter the simulation)$/ }));
  await page.waitForFunction(() => globalThis.simHost?.frame.value != null, null, { timeout: 20000 });
  step('the phone plays its part', await page.evaluate(() => ({ scene: globalThis.simHost.ctx.scene.id, device: globalThis.simHost.ctx.device.id, idle: document.querySelector('[data-idle],[data-slate]')?.getAttribute('data-idle') ?? null, fullscreen: document.fullscreenElement !== null })));

  await central.close();
  const t1 = Date.now();
  await page.getByRole('alert').filter({ hasText: /Se perdió la conexión|connection to the central device was lost/ }).waitFor({ timeout: 20000 });
  step('the phone sees the central go', { ms: Date.now() - t1 });
  assert.deepEqual(errors, []);
  step('no errors');
  await page.close();
} catch (e) {
  failed = true;
  console.error('  FAILED', e);
} finally {
  try {
    if (phone) await phone.close();
  } catch {}
  if (pc) await pc.close();
  adb('forward', '--remove', 'tcp:9222');
  adb('reverse', '--remove', `tcp:${PORT}`);
}
process.exit(failed ? 1 : 0);
