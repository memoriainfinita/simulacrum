// SPDX-License-Identifier: GPL-3.0-or-later
// Pairing a real Android phone with this PC (block 12): the editor in Chrome
// on the PC is the central; the phone's Chrome opens the join address (as the
// system's camera would) over adb, answers, and the answer is pasted back. The
// pages come over the cable (adb reverse, so the phone's page is a secure
// localhost); the WebRTC link goes over the Wi-Fi, PC to phone. Then the phone
// goes through Preparar with touches (AX, N, AS): it takes "Móvil de Ana",
// is granted full screen, wake lock and orientation, tests the sound (muted),
// and reaches "Listo". It enters its part; the Operador panel drives it on
// one clock (part 4); two operators on the PC link with it through the
// central, the central goes and the first takes control; the phone follows,
// pairs again from its hidden menu and sees the last central go (part 5).
// Needs the dev server, adb, the phone unlocked on the same Wi-Fi as the PC,
// Chrome open.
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
const deviceSceneUs = (page) =>
  page.evaluate(() => {
    const h = globalThis.simHost;
    const c = h.state.clock;
    return c.running ? c.baseUs + (h.centralNow() - c.anchorUs) : c.baseUs;
  });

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
  await central.goto(`${BASE}?example=marta&editor&mute`);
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
  // Block 13: the pack fonts reach the phone; the heavy ones only as the cuts it was sent, never whole.
  assert.ok(files?.some((p) => /^subsets\/[0-9a-f]{16}\.ttf$/.test(p)), 'a cut font sent');
  await page.waitForFunction(() => [...document.fonts].some((f) => f.family.startsWith('sim-') && f.status === 'loaded'), null, { timeout: 10000 });
  const fonts = await page.evaluate(() => ({
    loaded: [...document.fonts].filter((f) => f.family.startsWith('sim-') && f.status === 'loaded').length,
    whole: performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /\/fonts\/(noto-sans-(jp|sc|kr)|noto-color-emoji)\//.test(n)),
  }));
  assert.deepEqual(fonts.whole, [], 'no whole Chinese, Japanese, Korean or emoji font fetched by the phone');
  step('pack fonts on the phone, the heavy ones cut', { subsets: files.filter((p) => p.startsWith('subsets/')), loaded: fonts.loaded });
  step('the phone plays its part', await page.evaluate(() => ({ scene: globalThis.simHost.ctx.scene.id, device: globalThis.simHost.ctx.device.id, idle: document.querySelector('[data-idle],[data-slate]')?.getAttribute('data-idle') ?? null, fullscreen: document.fullscreenElement !== null })));

  // Part 4: one clock and the Operador panel, over the Wi-Fi.
  await central.getByRole('button', { name: 'Paneles' }).click();
  await central.getByRole('dialog').getByRole('radio', { name: 'Operador' }).check();
  await central.keyboard.press('Escape');
  const panel = central.locator('.sim-operator');
  const phoneRow = panel.locator('.sim-op-row[data-device="dev-phone"]');
  await phoneRow.filter({ hasText: 'En simulación' }).waitFor({ timeout: 10000 });
  await central.locator('.sim-preview[data-preview="dev-phone"][data-live]').waitFor({ timeout: 10000 });
  const bar = central.locator('.sim-tl-bar');
  await bar.getByRole('button', { name: 'Iniciar', exact: true }).click();
  await page.waitForFunction(() => globalThis.simHost.state.clock.running, null, { timeout: 5000 });
  await central.waitForFunction(() => globalThis.simEditor.ctx.rehearsal.sceneNow() > 1_000_000, null, { timeout: 5000 });
  const gaps = [];
  for (let i = 0; i < 5; i++) {
    const [d, e] = await Promise.all([deviceSceneUs(page), central.evaluate(() => globalThis.simEditor.ctx.rehearsal.sceneNow())]);
    gaps.push(Math.round((d - e) / 1000));
    await sleep(300);
  }
  step('Iniciar: scene clock, phone minus central (ms)', gaps);
  assert.ok(gaps.every((g) => Math.abs(g) < 150), 'one clock');
  await page.waitForFunction(() => globalThis.simHost.state.screen.id === 's-call', null, { timeout: 8000 });
  await central.waitForFunction(() => globalThis.simEditor.live.replicas.value.get('dev-phone')?.state.screen.id === 's-call', null, { timeout: 3000 });
  await phoneRow.click();
  const detail = panel.locator('[data-detail="dev-phone"]');
  await detail.locator('[data-command="cmd-hangup"]').click();
  await page.waitForFunction(() => globalThis.simHost.state.screen.id === 's-lock', null, { timeout: 3000 });
  await detail.locator('[data-variable="v-count"]').fill('7');
  await detail.locator('[data-variable="v-count"]').press('Enter');
  await page.waitForFunction(() => globalThis.simHost.state.vars.values['v-count'] === 7, null, { timeout: 3000 });
  step('the call rings on the phone and in its replica; Colgar and intentos = 7 reach it', {
    row: (await phoneRow.innerText()).replace(/\s+/g, ' '),
    latency: await phoneRow.locator('[data-latency]').innerText(),
  });

  // Block 14 over the Wi-Fi: live temperature and tracking, the slate on demand, a calibration asked from the central.
  const range = detail.locator('.sim-op-image input[type=range]');
  await range.focus();
  for (let i = 0; i < 5; i++) await central.keyboard.press('ArrowLeft');
  await page.waitForFunction(() => globalThis.simHost.shoot.value.colorTemperatureK === 6000 && document.querySelector('[data-shoot-temperature]') !== null, null, { timeout: 5000 }).catch(async (e) => {
    // Which side it stopped on: the slider on the central, or what the phone holds.
    console.log('  temperature diagnosis', {
      slider: await range.inputValue().catch(() => null),
      kelvin: await detail.locator('[data-kelvin]').innerText().catch(() => null),
      phone: await page.evaluate(() => ({ shoot: globalThis.simHost.shoot.value, layer: document.querySelector('[data-shoot-temperature]') !== null })),
    });
    throw e;
  });
  await detail.locator('[data-kelvin]').filter({ hasText: '6000 K' }).waitFor({ timeout: 5000 });
  await detail.getByLabel('Modo tracking').check();
  await page.waitForFunction(() => globalThis.simHost.shoot.value.tracking === true, null, { timeout: 5000 });
  await detail.getByRole('button', { name: 'Mostrar claqueta' }).click();
  await page.waitForFunction(() => document.querySelector('[data-slate]') !== null, null, { timeout: 5000 });
  await page.waitForFunction(() => document.querySelector('[data-slate]') === null, null, { timeout: 5000 });
  step('temperature, tracking and the slate reach the phone', await page.evaluate(() => globalThis.simHost.shoot.value));
  await detail.getByRole('button', { name: 'Calibrar' }).click();
  const calib = page.locator('.sim-calibration');
  await calib.waitFor({ timeout: 5000 });
  await calib.locator('[data-measure]').click();
  await calib.locator('[data-frames]').waitFor({ timeout: 15000 });
  for (let i = 0; i < 3; i++) await calib.getByRole('button', { name: /^(Siguiente|Next)$/ }).click();
  await calib.locator('[data-save-profile]').click();
  await central.waitForFunction(() => globalThis.simEditor.store.project.value.devices.find((d) => d.id === 'dev-phone').calibration !== undefined, null, { timeout: 8000 });
  const cal = await central.evaluate(() => globalThis.simEditor.store.project.value.devices.find((d) => d.id === 'dev-phone').calibration);
  assert.equal(cal.screen.type, 'phone');
  step('calibration asked from the central, measured on the phone, saved into the project', { screen: cal.screen, frames: cal.frames });
  // Saving the profile applies its correction at once: the live 6000 K gives way to the profile's.
  await page.waitForFunction((k) => globalThis.simHost.shoot.value.colorTemperatureK === k, cal.colorTemperatureK, { timeout: 5000 });
  await detail.locator('[data-kelvin]').filter({ hasText: `${cal.colorTemperatureK} K` }).waitFor({ timeout: 5000 });
  await calib.getByRole('button', { name: /^(Cerrar|Close)$/ }).click();
  await detail.getByLabel('Modo tracking').uncheck();
  await page.waitForFunction(() => !globalThis.simHost.shoot.value.tracking, null, { timeout: 5000 });
  step('the saved profile sets the image on the phone and on the central; tracking off', await page.evaluate(() => globalThis.simHost.shoot.value));

  // Part 5: two operators on the PC; each opens its own link with the phone, through the central.
  const instanceOf = (p) => p.evaluate(() => localStorage.getItem('simulacrum-instance'));
  const linked = (p, global, id) => p.waitForFunction(([g, i]) => globalThis[g].mesh.links.value.get(i)?.estimate.value != null, [global, id], { timeout: 30000 });
  const joinOperator = async (who) => {
    await central.getByRole('button', { name: 'Proyecto', exact: true }).click();
    await central.locator('.sim-project-menu').getByRole('button', { name: 'Emparejar dispositivos…' }).click();
    const code = await dialog.locator('.sim-pair-offer output[data-code]').getAttribute('data-code', { timeout: 10000 });
    const op = await (await pc.newContext({ locale: 'es-ES' })).newPage();
    op.on('pageerror', (e) => errors.push(`${who}: ${e}`));
    await op.goto(`${BASE}?join&as=operator&mute#${code}`);
    const reply = await op.locator('.sim-join-answer output[data-code]').getAttribute('data-code', { timeout: 10000 });
    await dialog.getByLabel('Código del dispositivo').fill(reply);
    await dialog.getByRole('button', { name: 'Conectar' }).click();
    await op.locator('[data-operator] .sim-operator').waitFor({ timeout: 30000 });
    await dialog.locator('.sim-pair-offer output[data-code]').filter({ hasNotText: code }).waitFor({ timeout: 10000 });
    await central.keyboard.press('Escape');
    return op;
  };
  const op1 = await joinOperator('operator 1');
  const op2 = await joinOperator('operator 2');
  const [phoneId, op1Id] = await Promise.all([instanceOf(page), instanceOf(op1)]);
  const tLink = Date.now();
  await linked(op1, 'simOperator', phoneId);
  await linked(op2, 'simOperator', phoneId);
  await linked(page, 'simActor', op1Id);
  const meshRtt = await op1.evaluate((id) => Math.round(globalThis.simOperator.mesh.links.value.get(id).estimate.value.rttUs / 1000), phoneId);
  step('direct links operator 1–phone and operator 2–phone over the Wi-Fi', { ms: Date.now() - tLink, rttMs: meshRtt });

  // The central goes with the phone playing; operator 1 takes control.
  const run = await page.evaluate(() => globalThis.simHost.state.run);
  const before = await deviceSceneUs(page);
  await central.close();
  const tGone = Date.now();
  await op1.locator('[data-takeover]').waitFor({ timeout: 40000 });
  await op2.locator('[data-waiting-for]').waitFor({ timeout: 40000 });
  step('central gone: operator 1 Tomar el control, operator 2 waiting', { ms: Date.now() - tGone });
  await op1.locator('[data-takeover]').getByRole('button', { name: 'Tomar el control' }).click();
  await op1.waitForFunction(() => globalThis.simEditor?.dock.value, null, { timeout: 40000 });
  await page.waitForFunction((id) => globalThis.simActor.central.current.value?.remote.value?.instanceId === id, op1Id, { timeout: 25000 });
  const [d1, e1, st] = await Promise.all([
    deviceSceneUs(page),
    op1.evaluate(() => globalThis.simEditor.ctx.rehearsal.sceneNow()),
    page.evaluate(() => ({ run: globalThis.simHost.state.run, running: globalThis.simHost.state.clock.running })),
  ]);
  step('the phone follows the new central', { gapMs: Math.round((d1 - e1) / 1000), ...st });
  assert.ok(Math.abs(d1 - e1) < 150_000);
  assert.ok(d1 > before, 'not back at 00:00');
  assert.deepEqual(st, { run, running: true });
  // The old central already sent as the operator (intentos = 7): the new one's numbers must not repeat its.
  await op1.evaluate(() => globalThis.simEditor.live.setVariable('v-count', 8));
  await page.waitForFunction(() => globalThis.simHost.state.vars.values['v-count'] === 8, null, { timeout: 5000 });
  await op2.locator('[data-new-central]').waitFor({ timeout: 10000 });
  step('a variable from the new central reaches the phone; operator 2 told');
  await op2.context().close();

  // Reemparejar: the phone's link drops; the new central offers its code; the phone reads it from its hidden menu.
  await page.evaluate(() => globalThis.simActor.central.current.value.link.close());
  await page.waitForFunction(() => globalThis.simActor.central.current.value === null, null, { timeout: 5000 });
  const panel1 = op1.locator('.sim-operator');
  await panel1.locator('.sim-op-row[data-device="dev-phone"]').click();
  await panel1.locator('[data-detail="dev-phone"]').getByRole('button', { name: 'Reemparejar' }).click({ timeout: 30000 });
  const re = op1.getByRole('dialog', { name: 'Reemparejar Móvil de Ana' });
  const reOffer = await re.locator('.sim-pair-offer output[data-code]').getAttribute('data-code', { timeout: 10000 });
  const box = await page.locator('[data-device]').boundingBox();
  await touch('touchStart', box.x + box.width - 8, box.y + 8);
  await sleep(2300);
  await touch('touchEnd', box.x + box.width - 8, box.y + 8);
  await tap(page.getByRole('dialog').getByRole('button', { name: /^(Reemparejar|Pair again)/ }));
  const overlay = page.locator('[data-repair]');
  await overlay.getByLabel(/^(Código de la oferta|Offer code)$/).fill(reOffer);
  await overlay.getByLabel(/^(Código de la oferta|Offer code)$/).press('Tab');
  const reAnswer = await overlay.locator('output[data-code]').getAttribute('data-code', { timeout: 15000 });
  await re.getByLabel('Código del dispositivo').fill(reAnswer);
  await re.getByRole('button', { name: 'Conectar' }).click();
  await page.waitForFunction((id) => globalThis.simActor.central.current.value?.remote.value?.instanceId === id, op1Id, { timeout: 20000 });
  await overlay.waitFor({ state: 'detached', timeout: 5000 });
  await op1.waitForFunction(() => globalThis.simEditor.live.live.value.has('dev-phone'), null, { timeout: 10000 });
  await op1.evaluate(() => globalThis.simEditor.live.setVariable('v-count', 9));
  await page.waitForFunction(() => globalThis.simHost.state.vars.values['v-count'] === 9, null, { timeout: 5000 });
  const [d2, e2] = await Promise.all([deviceSceneUs(page), op1.evaluate(() => globalThis.simEditor.ctx.rehearsal.sceneNow())]);
  assert.equal(await page.evaluate(() => globalThis.simHost.state.run), run);
  step('Reemparejar from the hidden menu: back as the same device, same attempt', { gapMs: Math.round((d2 - e2) / 1000) });
  assert.ok(Math.abs(d2 - e2) < 150_000);

  await op1.close();
  const t1 = Date.now();
  await page.getByRole('alert').filter({ hasText: /El dispositivo central no responde|central device does not answer/ }).waitFor({ timeout: 45000 });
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
