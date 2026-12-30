// SPDX-License-Identifier: GPL-3.0-or-later
// Pairing (board F, block 12): a central (the editor) and a device that joins,
// in two browsers of this PC, over WebRTC without servers. The offer goes in
// the join address, the answer is pasted back; both see each other with
// their names, roles and round trip. Same browser and crossed (Chrome and
// Firefox). Wrong codes are refused with their reason. In Chrome, the QR is
// also read through a fake camera that shows the central's offer. Needs the
// dev server.
//   node packages/app/e2e/pair.e2e.mjs [chrome-chrome|firefox-firefox|chrome-firefox|firefox-chrome|camera|assign|send|solo|operator|survive|remote|takeover[-clean|-cascade|-firefox]|repair|nocamera|resize-chrome|resize-firefox|notice-contacted|notice-gone|notice-isolated|notice-retry|rejoin-chrome|rejoin-firefox|rejoin-fallback|rejoin-takeover|cutout|wakelock ...]
import { chromium, firefox } from 'playwright-core';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import encodeQR from 'qr';
import { isError } from './console.mjs';

const BASE = process.env.SIM_URL ?? 'http://localhost:5181/';

function firefoxPath() {
  if (process.env.FIREFOX_PATH) return process.env.FIREFOX_PATH;
  const root = join(process.env.LOCALAPPDATA ?? '', 'ms-playwright');
  if (!existsSync(root)) return undefined;
  const dir = readdirSync(root).filter((d) => d.startsWith('firefox-')).sort().pop();
  return dir ? join(root, dir, 'firefox', 'firefox.exe') : undefined;
}

const launch = {
  chrome: (args = []) => chromium.launch({ channel: 'chrome', args: ['--mute-audio', ...args] }),
  firefox: () => firefox.launch({ executablePath: firefoxPath(), firefoxUserPrefs: { 'media.volume_scale': '0.0' } }),
};

const step = (label, data) => console.log(`  ${label}${data === undefined ? '' : ' ' + JSON.stringify(data)}`);

function watch(page, errors, who) {
  page.on('pageerror', (e) => errors.push(`${who}: ${e}`));
  page.on('console', (m) => isError(m) && errors.push(`${who}: ${m.text()}`));
}

/** The central: the editor with the example, and the pairing dialog open. */
async function openCentral(browser, errors) {
  const page = await (await browser.newContext({ locale: 'es-ES' })).newPage();
  watch(page, errors, 'central');
  await page.goto(`${BASE}?example=marta&editor&mute`);
  await page.waitForFunction(() => globalThis.simEditor?.dock.value && document.querySelector('.dv-tab') !== null, null, { timeout: 20000 });
  await page.getByRole('button', { name: 'Proyecto', exact: true }).click();
  await page.locator('.sim-project-menu').getByRole('button', { name: 'Dispositivos…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dispositivos' });
  await dialog.locator('.sim-pair-offer output[data-code]').waitFor({ timeout: 10000 });
  return { page, dialog };
}

/** Every peer linked in the Dispositivos dialog: the devices of the scene that are not offline, those choosing, the operators. */
const LINKED = '.sim-send-row:not([data-step="offline"]), [data-choosing], [data-operator-peer]';

const offerOf = async (dialog) => dialog.locator('.sim-pair-offer output').getAttribute('data-code');

async function answerBack(central, joiner, role) {
  const code = await joiner.locator('.sim-join-answer output[data-code]').getAttribute('data-code', { timeout: 10000 });
  assert.match(code, /^1a[A-Za-z0-9_-]+$/, 'an answer code');
  await central.dialog.getByRole('textbox', { name: 'Código del dispositivo' }).fill(code);
  await central.dialog.getByRole('button', { name: 'Conectar' }).click();
  // A new actor is listed as choosing its device; an operator, as operator (2026-12-28: one row per device, the rest below).
  const row = central.dialog.locator(role === 'actor' ? '[data-choosing]' : '[data-operator-peer]').last();
  await row.waitFor({ timeout: 20000 });
  await joiner.locator('[data-connected] .sim-join-status').filter({ hasText: /Conectado con .+ ms/ }).waitFor({ timeout: 10000 });
  return { code, row: (await row.innerText()).replace(/\s+/g, ' ') };
}

async function pair(centralName, joinerName) {
  const errors = [];
  const a = await launch[centralName]();
  const b = centralName === joinerName ? a : await launch[joinerName]();
  try {
    const central = await openCentral(a, errors);
    // 1. The offer in the address, as the system's camera would open it; as actor.
    const offer = await offerOf(central.dialog);
    assert.match(offer, /^1o[A-Za-z0-9_-]+$/, 'an offer code');
    const joiner = await (await b.newContext({ locale: 'es-ES' })).newPage();
    watch(joiner, errors, 'joiner');
    await joiner.goto(`${BASE}?join&as=actor#${offer}`);
    const first = await answerBack(central, joiner, 'actor');
    assert.ok(!(await joiner.evaluate(() => location.hash)), 'the used offer leaves the address');
    step(`${centralName} → ${joinerName}: offer in the address, answer pasted, actor paired`, { offer: offer.length, answer: first.code.length, row: first.row });

    // AX: the actor says which device of the scene it is; then the checks of a PC (N2).
    await choose(joiner, 'Portátil de Marta');
    await central.dialog.locator('.sim-send-row[data-device="dev-laptop"]:not([data-step="offline"])').waitFor({ timeout: 10000 });
    const checks = await joiner.locator('.sim-check-row').evaluateAll((rows) => rows.map((r) => `${r.dataset.check}:${r.dataset.state}`));
    assert.deepEqual(
      checks.map((c) => c.split(':')[0]),
      ['fullscreen', 'inputLock', 'noSleep', 'fit', 'sound', 'storage', 'calibration', 'offline', 'installed'],
    );
    // Firefox has no Keyboard Lock.
    assert.ok(checks.includes(joinerName === 'firefox' ? 'inputLock:na' : 'inputLock:todo'), checks.join(' '));
    // On Windows the Windows key still opens Start (2026-12-23): Chrome's row says so.
    if (joinerName !== 'firefox' && process.platform === 'win32') {
      assert.match(await joiner.locator('.sim-check-row[data-check="inputLock"]').getAttribute('title'), /tecla Windows|Windows key/);
    }
    step('device chosen, PC checks', { checks: checks.join(' ') });

    // 2. A new offer is on screen at once; another device pastes it in Inicio and joins as operator.
    await central.dialog.locator('.sim-pair-offer output[data-code]').filter({ hasNotText: offer }).waitFor({ timeout: 10000 });
    const second = await offerOf(central.dialog);
    assert.notEqual(second, offer, 'a fresh offer for the next device');
    const other = await (await b.newContext({ locale: 'es-ES' })).newPage();
    watch(other, errors, 'operator');
    await other.goto(`${BASE}?example=marta`);
    const card = other.locator('.sim-join-card');
    await card.getByLabel('Código del central').fill(`${BASE}?join#${second}`);
    await card.getByLabel('Código del central').press('Tab');
    await card.getByRole('radio', { name: /^Operador/ }).check();
    await card.getByRole('button', { name: 'Unirse', exact: true }).click();
    await other.waitForURL(/\?join&as=operator/);
    const op = await answerBack(central, other, 'operador');
    step('Inicio: offer pasted, joined as operator', { row: op.row });
    assert.equal(await central.dialog.locator(LINKED).count(), 2, 'two devices in the list');

    // 3. Wrong codes, with their reasons: the offer itself as an answer, and text that is not a code.
    const third = await offerOf(central.dialog);
    await central.dialog.getByRole('textbox', { name: 'Código del dispositivo' }).fill(third);
    await central.dialog.getByRole('button', { name: 'Conectar' }).click();
    await central.dialog.getByRole('alert').filter({ hasText: 'Es una oferta, no una respuesta' }).waitFor();
    await central.dialog.getByRole('textbox', { name: 'Código del dispositivo' }).fill('hola');
    await central.dialog.getByRole('button', { name: 'Conectar' }).click();
    await central.dialog.getByRole('alert').filter({ hasText: 'no es de simulacrum' }).waitFor();
    const wrong = await (await b.newContext({ locale: 'es-ES' })).newPage();
    await wrong.goto(`${BASE}?join&as=actor#${first.code}`);
    await wrong.getByRole('alert').filter({ hasText: 'Es una respuesta' }).waitFor();
    step('wrong codes refused with their reason');

    // 4. The device that joined loses the central when its page closes, and stays (board AV).
    assert.deepEqual(errors, [], 'no errors while paired');
    await central.page.close();
    await joiner.getByRole('alert').filter({ hasText: 'El dispositivo central no responde' }).waitFor({ timeout: 30000 });
    step('the joined device sees the central go');
    // Firefox reports the lost link in its console with this line of its own; anything else is a fault.
    assert.deepEqual(errors.filter((e) => !/WebRTC: ICE failed, add a STUN server/.test(e)), []);
    console.log(`  ${centralName} → ${joinerName}: no errors`);
  } finally {
    await a.close();
    if (b !== a) await b.close();
  }
}

/** "¿Qué dispositivo eres?": picks one and goes on to the checks. */
async function choose(joiner, name) {
  await joiner.locator('.sim-choices').waitFor({ timeout: 10000 });
  await joiner.locator('.sim-choice', { hasText: name }).click();
  await joiner.getByRole('button', { name: 'Siguiente' }).click();
  await joiner.locator('.sim-checks').waitFor({ timeout: 10000 });
}

/** A device that joins the central as actor, through a fresh offer pasted in its address. */
async function joinAsActor(browser, central, errors, who) {
  const offer = await offerOf(central.dialog);
  const page = await (await browser.newContext({ locale: 'es-ES' })).newPage();
  watch(page, errors, who);
  await page.goto(`${BASE}?join&as=actor&mute#${offer}`);
  const code = await page.locator('.sim-join-answer output[data-code]').getAttribute('data-code', { timeout: 10000 });
  const before = await central.dialog.locator(LINKED).count();
  await central.dialog.getByRole('textbox', { name: 'Código del dispositivo' }).fill(code);
  await central.dialog.getByRole('button', { name: 'Conectar' }).click();
  await central.page.waitForFunction(([n, q]) => document.querySelectorAll(q).length > n, [before, LINKED], { timeout: 20000 });
  await page.locator('[data-connected] .sim-join-status').filter({ hasText: / ms/ }).waitFor({ timeout: 10000 });
  // The next device needs the next offer.
  await central.dialog.locator('.sim-pair-offer output[data-code]').filter({ hasNotText: offer }).waitFor({ timeout: 10000 });
  return page;
}

/**
 * Assigning devices (AX) and Preparar (N, AS) in Chrome: one actor takes the
 * phone and walks to "Listo"; a second one cannot take it while the first is
 * linked; once the first has gone, the second replaces it.
 */
async function assign() {
  const errors = [];
  const browser = await launch.chrome();
  try {
    const central = await openCentral(browser, errors);
    const a = await joinAsActor(browser, central, errors, 'actor A');
    await a.locator('.sim-choices').waitFor({ timeout: 10000 }).catch(async (e) => {
      step('DEBUG A', await a.evaluate(() => document.querySelector('main')?.innerText.slice(0, 300)));
      step('DEBUG central', await central.page.evaluate(() => document.querySelector('.sim-pair')?.innerText.slice(0, 500)));
      throw e;
    });
    assert.deepEqual(await a.locator('.sim-choice').evaluateAll((l) => l.map((x) => `${x.dataset.device}:${x.dataset.state}`)), ['dev-phone:free', 'dev-laptop:free']);
    await a.locator('.sim-choice', { hasText: 'Móvil de Ana' }).click();
    // A PC browser choosing a phone is told, without being stopped.
    await a.getByRole('note').filter({ hasText: 'Este navegador parece un PC; Móvil de Ana es un móvil' }).waitFor();
    await a.getByRole('button', { name: 'Siguiente' }).click();
    await a.locator('.sim-checks').waitFor({ timeout: 10000 });
    assert.deepEqual(await a.locator('.sim-check-row').evaluateAll((l) => l.map((x) => x.dataset.check)), ['installed', 'fullscreen', 'wakeLock', 'fit', 'orientation', 'sound', 'storage', 'calibration', 'offline']);
    await a.locator('[data-check="sound"]').getByRole('button', { name: 'Probar' }).click();
    await a.locator('[data-check="sound"][data-state="ok"]').waitFor();
    // Calibration (AK) is optional here and opens from its row.
    assert.equal(await a.locator('[data-check="calibration"][data-state="todo"] .sim-pill').textContent(), 'opcional');
    await a.locator('[data-check="calibration"]').getByRole('button', { name: 'Calibrar' }).click();
    await a.locator('.sim-calibration[data-calibration-step="1"]').waitFor();
    await a.locator('.sim-calibration').getByRole('button', { name: 'Cerrar' }).click();
    await a.locator('.sim-calibration').waitFor({ state: 'detached' });
    assert.equal(await a.locator('.sim-prep-head p').innerText(), 'Móvil de Ana · paso 2 de 4');
    await a.getByRole('button', { name: 'Siguiente' }).click();
    await a.getByRole('heading', { name: 'Antes de rodar' }).waitFor();
    const before = await a.locator('[data-before]').evaluateAll((l) => l.map((x) => x.dataset.before));
    assert.deepEqual(before.slice(0, 4), ['dnd', 'notifications', 'brightness', 'alarms']);
    await a.getByLabel('Modo no molestar activado').check();
    await a.getByRole('button', { name: 'Siguiente' }).click();
    await a.getByRole('heading', { name: 'Móvil de Ana' }).waitFor();
    assert.equal(await a.getByRole('button', { name: 'Entrar en simulación' }).isDisabled(), true, 'waits for the scene');
    // Back keeps what was marked.
    await a.getByRole('button', { name: 'Atrás' }).click();
    assert.equal(await a.getByLabel('Modo no molestar activado').isChecked(), true);
    await central.dialog.locator('.sim-send-row[data-device="dev-phone"]:not([data-step="offline"])').waitFor({ timeout: 10000 });
    step('actor A: phone chosen, checks, before shooting, ready');

    const b = await joinAsActor(browser, central, errors, 'actor B');
    await b.locator('.sim-choice[data-device="dev-phone"][data-state="taken"]').waitFor({ timeout: 10000 });
    assert.equal(await b.locator('.sim-choice[data-device="dev-phone"] input').isDisabled(), true, 'a linked device keeps its own');
    assert.equal(await b.locator('.sim-choice[data-device="dev-laptop"] input').isChecked(), true, 'the free one is offered');
    step('actor B: the phone is taken while A is linked');

    // A goes; B sees the phone held by a device that does not answer, and replaces it.
    const t0 = Date.now();
    await a.close();
    await b.locator('.sim-choice[data-device="dev-phone"][data-state="lost"]').waitFor({ timeout: 20000 });
    step('A gone, its phone shown as not answering', { ms: Date.now() - t0 });
    await b.locator('.sim-choice[data-device="dev-phone"]').click();
    await b.getByRole('button', { name: 'Siguiente' }).click();
    const dialog = b.getByRole('dialog', { name: 'Sustituir Móvil de Ana' });
    await dialog.getByRole('button', { name: 'Sustituir' }).click();
    await b.locator('.sim-checks').waitFor({ timeout: 10000 });
    await central.dialog.locator('.sim-send-row[data-device="dev-phone"]:not([data-step="offline"])').waitFor({ timeout: 10000 });
    assert.equal(await central.dialog.locator('[data-choosing]').count(), 0, 'B plays the phone; nobody left choosing');
    step('B replaces the phone');
    assert.deepEqual(errors, []);
    console.log('  assign: no errors');
  } finally {
    await browser.close();
  }
}

/** An actor that chooses a device and walks Preparar to "Listo". */
async function toReady(page, name) {
  await choose(page, name);
  await page.locator('[data-check="sound"]').getByRole('button', { name: 'Probar' }).click();
  await page.getByRole('button', { name: 'Siguiente' }).click();
  await page.getByRole('heading', { name: 'Antes de rodar' }).waitFor();
  await page.getByRole('button', { name: 'Siguiente' }).click();
  await page.getByRole('heading', { name }).waitFor();
}

const chips = (page) => page.locator('.sim-send-row').evaluateAll((l) => l.map((x) => `${x.dataset.device}:${x.dataset.chip}`));

/**
 * Sending from "Dispositivos" (L, F1) and the active scene (BB) in Chrome: two actors
 * get their part of the scene with its media, then only what changed; the
 * active scene lets them enter; a scene without the PC sends it to rest; with
 * the clock running nothing is sent.
 */
async function send() {
  const errors = [];
  const browser = await launch.chrome();
  try {
    const central = await openCentral(browser, errors);
    const phone = await joinAsActor(browser, central, errors, 'phone');
    await toReady(phone, 'Móvil de Ana');
    const laptop = await joinAsActor(browser, central, errors, 'laptop');
    await toReady(laptop, 'Portátil de Marta');
    assert.equal(await phone.getByRole('button', { name: 'Entrar en simulación' }).isDisabled(), true, 'no active scene yet');
    await central.page.keyboard.press('Escape');

    // Send the scene to both.
    await central.page.getByRole('button', { name: 'Proyecto', exact: true }).click();
    await central.page.locator('.sim-project-menu').getByRole('button', { name: 'Dispositivos…' }).click();
    const dialog = central.page.getByRole('dialog', { name: 'Dispositivos' });
    await dialog.locator('.sim-send-row').first().waitFor();
    assert.deepEqual(await chips(dialog), ['dev-phone:missing', 'dev-laptop:missing']);
    const counts = await dialog.locator('.sim-send-name small').allInnerTexts();
    step('rows', counts);
    const t0 = Date.now();
    await dialog.getByRole('button', { name: 'Enviar a todos' }).click();
    await central.page.waitForFunction(() => [...document.querySelectorAll('.sim-send-row')].every((r) => r.dataset.chip === 'current'), null, { timeout: 60000 });
    const needs = await phone.evaluate(() => globalThis.simNeeds);
    step('sent to both', { ms: Date.now() - t0, phoneFiles: needs[0].length });
    assert.ok(needs[0].includes('scenes/scene-1.json') && needs[0].some((p) => p.startsWith('assets/')), 'the scene and its media');
    assert.ok(needs[0].some((p) => /^subsets\/[0-9a-f]{16}\.ttf$/.test(p)), 'the emoji font, cut');

    // Again, only what changed: nothing.
    await dialog.getByRole('button', { name: 'Enviar a todos' }).click();
    await phone.waitForFunction(() => globalThis.simNeeds.length === 2, null, { timeout: 20000 });
    assert.deepEqual(await phone.evaluate(() => globalThis.simNeeds[1]), [], 'nothing travels again');
    // Everything, unticked.
    await dialog.getByLabel('Enviar solo lo que cambió').uncheck();
    await dialog.getByRole('button', { name: 'Enviar a todos' }).click();
    await phone.waitForFunction(() => globalThis.simNeeds.length === 3, null, { timeout: 20000 });
    assert.equal((await phone.evaluate(() => globalThis.simNeeds[2])).length, needs[0].length, 'all again');
    await central.page.waitForFunction(() => [...document.querySelectorAll('.sim-send-row')].every((r) => r.dataset.chip === 'current'), null, { timeout: 60000 });
    step('changed only, then everything');
    await dialog.getByRole('button', { name: 'Cerrar' }).click();

    // Activate it from the scene menu: the devices may enter.
    await central.page.locator('.sim-scene-button').click();
    const row = central.page.locator('.sim-active-row[data-scene="scene-1"]');
    assert.match(await row.innerText(), /enviada a 2 de 2/);
    await row.getByRole('button', { name: 'Activar' }).click();
    await central.page.locator('.sim-active-row[data-scene="scene-1"][data-active]').waitFor();
    await central.page.keyboard.press('Escape');
    const enter = phone.getByRole('button', { name: 'Entrar en simulación' });
    await phone.waitForFunction(() => !document.querySelector('.sim-prep-enter')?.disabled, null, { timeout: 10000 });
    await enter.click();
    await phone.waitForFunction(() => globalThis.simHost?.frame.value != null, null, { timeout: 20000 });
    const played = await phone.evaluate(() => ({ scene: globalThis.simHost.ctx.scene.id, device: globalThis.simHost.ctx.device.id }));
    assert.deepEqual(played, { scene: 'scene-1', device: 'dev-phone' });
    // The phone draws with the pack fonts; the heavy ones only as the cuts it was sent, never whole.
    await phone.waitForFunction(() => [...document.fonts].some((f) => f.family.startsWith('sim-') && f.status === 'loaded'), null, { timeout: 10000 });
    const wholeFonts = await phone.evaluate(() => performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /\/fonts\/(noto-sans-(jp|sc|kr)|noto-color-emoji)\//.test(n)));
    assert.deepEqual(wholeFonts, [], 'no whole Chinese, Japanese, Korean or emoji font fetched by the phone');
    step('the phone draws with the pack fonts, the heavy ones cut');
    await laptop.getByRole('button', { name: 'Entrar en simulación' }).click();
    await laptop.waitForFunction(() => globalThis.simHost?.ctx.device.id === 'dev-laptop', null, { timeout: 20000 });
    step('both entered scene 1');

    // A new scene with the phone only: before it is sent, activating warns.
    // Leaving the active scene with the devices in it: told first; Cancelar keeps it.
    await central.page.locator('.sim-scene-button').click();
    await central.page.getByRole('button', { name: 'Nueva escena' }).click();
    const leave = central.page.getByRole('alertdialog', { name: 'Aparatos en simulación' });
    assert.equal(await leave.locator('p').innerText(), 'Hay 2 aparatos en simulación: volverán a 00:00.');
    await leave.getByRole('button', { name: 'Cancelar' }).click();
    assert.equal(await central.page.getByRole('dialog', { name: 'Nueva escena' }).count(), 0);
    await central.page.getByRole('button', { name: 'Nueva escena' }).click();
    await leave.getByRole('button', { name: 'Abrir igualmente' }).click();
    step('leaving the active scene with 2 devices in it: told, Cancelar, Abrir igualmente');
    const create = central.page.getByRole('dialog', { name: 'Nueva escena' });
    await create.locator('.sim-flow-row[data-device="dev-laptop"] input[type="checkbox"]').uncheck();
    await create.getByLabel('Flujo de Móvil de Ana').selectOption({ label: 'Copiar de Escena 1' });
    await create.getByRole('button', { name: 'Crear escena' }).click();
    await central.page.locator('.sim-scene-button').click();
    const second = central.page.locator('.sim-active-row').nth(1);
    const sceneId = await second.getAttribute('data-scene');
    await second.getByRole('button', { name: 'Activar' }).click();
    await central.page.getByRole('alertdialog').filter({ hasText: 'Móvil de Ana no tiene Escena 2.' }).waitFor();
    await central.page.getByRole('alertdialog').getByRole('button', { name: 'Enviar ahora' }).click();
    const sendTwo = central.page.getByRole('dialog', { name: 'Dispositivos' });
    await sendTwo.locator('.sim-send-row').first().waitFor();
    assert.deepEqual(await chips(sendTwo), ['dev-phone:missing']);
    await sendTwo.getByRole('button', { name: 'Enviar a todos' }).click();
    await central.page.waitForFunction(() => document.querySelector('.sim-send-row')?.dataset.chip === 'current', null, { timeout: 60000 });
    assert.deepEqual(await phone.evaluate(() => globalThis.simNeeds.at(-1)), [`scenes/${sceneId}.json`], 'the media were there already');
    await sendTwo.getByRole('button', { name: 'Cerrar' }).click();
    await central.page.locator('.sim-scene-button').click();
    await central.page.locator(`.sim-active-row[data-scene="${sceneId}"]`).getByRole('button', { name: 'Activar' }).click();
    await central.page.keyboard.press('Escape');
    await phone.waitForFunction((id) => globalThis.simHost?.ctx.scene.id === id, sceneId, { timeout: 20000 });
    await laptop.locator('[data-idle]').waitFor({ timeout: 10000 }).catch(async (e) => {
      step('laptop debug', await laptop.evaluate(() => ({ html: document.body.innerHTML.slice(0, 400), scene: globalThis.simHost?.ctx.scene.id, running: globalThis.simHost?.frame.value?.state.clock.running })));
      throw e;
    });
    step('scene 2 active: the phone plays it, the laptop rests', { rest: await laptop.locator('[data-idle]').getAttribute('data-idle') });

    // The rest screen's hidden gesture: with the central there, only Salir.
    const gesture = await central.page.evaluate(() => globalThis.simEditor.store.project.peek().devices.find((d) => d.id === 'dev-laptop').simulation.hiddenGesture);
    const holdCorner = async () => {
      const { width, height } = laptop.viewportSize();
      const x = gesture.corner.endsWith('Left') ? 4 : width - 4;
      const y = gesture.corner.startsWith('top') ? 4 : height - 4;
      await laptop.mouse.move(x, y);
      await laptop.mouse.down();
      await laptop.waitForTimeout(gesture.holdUs / 1000 + 300);
      await laptop.mouse.up();
      return laptop.getByRole('dialog', { name: 'Menú del actor' });
    };
    const menu = await holdCorner();
    assert.deepEqual(await menu.getByRole('button').allInnerTexts().then((l) => l.map((x) => x.split('\n')[0])), ['Salir', 'Volver']);
    await menu.getByRole('button', { name: 'Volver' }).click();
    // Its link drops: Reemparejar, and it comes back as the same device, still resting.
    const laptopId = await laptop.evaluate(() => localStorage.getItem('simulacrum-instance'));
    await laptop.evaluate(() => globalThis.simActor.central.current.value.link.close());
    await laptop.waitForFunction(() => globalThis.simActor.central.current.value === null, null, { timeout: 5000 });
    await (await holdCorner()).getByRole('button', { name: /^Reemparejar/ }).click();
    const pairing = await reopenPairing(central.page);
    const overlay = laptop.locator('[data-repair]');
    await overlay.getByLabel('Código del central').fill(await offerOf(pairing.dialog));
    await overlay.getByLabel('Código del central').press('Tab');
    await pairing.dialog.getByRole('textbox', { name: 'Código del dispositivo' }).fill(await overlay.locator('output[data-code]').getAttribute('data-code', { timeout: 10000 }));
    await pairing.dialog.getByRole('button', { name: 'Conectar' }).click();
    await laptop.waitForFunction(() => globalThis.simActor.central.current.value?.open.value === true, null, { timeout: 15000 });
    await overlay.waitFor({ state: 'detached', timeout: 5000 });
    await central.page.waitForFunction((id) => globalThis.simEditor.net.peers.value.some((p) => p.open.value && p.remote.value?.instanceId === id), laptopId, { timeout: 10000 });
    assert.equal(await laptop.locator('[data-idle]').count(), 1, 'still resting');
    await central.page.keyboard.press('Escape');
    step('rest: hidden gesture with Salir; Reemparejar once its link dropped, back as the same device');

    // With the rehearsal clock running, the central sends nothing and keeps its scene.
    await central.page.evaluate(() => globalThis.simEditor.ctx.rehearsal.start());
    await central.page.waitForFunction(() => globalThis.simEditor.ctx.rehearsal.clock.value.running, null, { timeout: 5000 });
    await central.page.locator('.sim-scene-button').click();
    await central.page.locator('.sim-active-scene').getByText('Reloj en marcha. Páralo para enviar cambios o cambiar de escena.').waitFor();
    assert.equal(await central.page.locator('.sim-active-row[data-scene="scene-1"]').getByRole('button', { name: 'Activar' }).isDisabled(), true);
    assert.equal(await central.page.locator('.sim-active-row[data-scene="scene-1"]').getByRole('button', { name: 'Enviar' }).isDisabled(), true);
    step('clock running: send and activate held');
    assert.deepEqual(errors, []);
    console.log('  send: no errors');
  } finally {
    await browser.close();
  }
}

/** Scene time on a joined device now, in µs, by its own clock and offset. */
const deviceSceneUs = (page) =>
  page.evaluate(() => {
    const h = globalThis.simHost;
    const c = h.state.clock;
    return c.running ? c.baseUs + (h.centralNow() - c.anchorUs) : c.baseUs;
  });

/**
 * One clock and the operator (E, block 12 part 4) in Chrome: the phone joins
 * and the laptop does not, so the laptop's preview keeps simulating. From the
 * Operador panel the phone enters; Iniciar, Parar and Reiniciar reach it, on
 * the central's time; Disparar and a variable reach it; its preview is its
 * replica; its log arrives marked Dispositivo; Salir takes it back to Listo.
 */
async function operator() {
  const errors = [];
  const browser = await launch.chrome();
  try {
    const { c, phone } = await sceneForPhone(browser, errors);
    const panel = c.locator('.sim-operator');
    const phoneRow = panel.locator('.sim-op-row[data-device="dev-phone"]');
    await phoneRow.filter({ hasText: 'Conectado · listo para entrar' }).waitFor({ timeout: 10000 });
    assert.match(await panel.locator('.sim-op-row[data-device="dev-laptop"]').innerText(), /Sin conectar · se simula en el editor/);
    step('panel: phone ready, laptop not connected');
    await operatorRun(c, phone, panel, phoneRow, errors);
  } finally {
    await browser.close();
  }
}

/** The central in the Operador layout with scene 1 sent and active, and the phone on Listo. */
async function sceneForPhone(browser, errors, phoneBrowser = browser) {
  const central = await openCentral(browser, errors);
  const phone = await joinAsActor(phoneBrowser, central, errors, 'phone');
  await toReady(phone, 'Móvil de Ana');
  await central.page.keyboard.press('Escape');
  const c = central.page;
  {
    await c.getByRole('button', { name: 'Proyecto', exact: true }).click();
    await c.locator('.sim-project-menu').getByRole('button', { name: 'Dispositivos…' }).click();
    const dialog = c.getByRole('dialog', { name: 'Dispositivos' });
    await dialog.locator('.sim-send-row').first().waitFor();
    await dialog.getByRole('button', { name: 'Enviar a todos' }).click();
    await c.waitForFunction(() => document.querySelector('.sim-send-row[data-device="dev-phone"]')?.dataset.chip === 'current', null, { timeout: 60000 });
    await dialog.getByRole('button', { name: 'Cerrar' }).click();
    await c.locator('.sim-scene-button').click();
    await c.locator('.sim-active-row[data-scene="scene-1"]').getByRole('button', { name: 'Activar' }).click();
    // The laptop is not there: it keeps simulating in its preview, and activating asks nothing for it (F5, 2026-12-28).
    await c.locator('.sim-active-row[data-scene="scene-1"][data-active]').waitFor();
    await c.keyboard.press('Escape');
    await c.getByRole('button', { name: 'Paneles' }).click();
    await c.getByRole('dialog').getByRole('radio', { name: 'Operador' }).check();
    await c.keyboard.press('Escape');
  }
  return { central, c, phone };
}

/** The intermittent failure of the operator test (state.md TODO): where the panel's variable stopped. */
async function dumpVariableTrace(c, phone, detail) {
  const central = await c.evaluate(() => ({
    trace: (globalThis.simTrace ?? []).filter((e) => e.tag.startsWith('panel.') || e.tag.startsWith('central.')),
    run: globalThis.simEditor.ctx.rehearsal.point().run,
    notices: globalThis.simEditor.live.devices?.peek()['dev-phone']?.notices?.slice(-10) ?? null,
    focused: document.activeElement?.getAttribute('data-variable') ?? document.activeElement?.tagName ?? null,
  }));
  const field = await c.locator('.sim-operator .sim-op-vars [data-variable="v-count"]').first().inputValue().catch((e) => `unreadable: ${e.message}`);
  const device = await phone.evaluate(() => {
    const s = globalThis.simHost.state;
    return { trace: globalThis.simTrace ?? [], run: s.run, started: s.started, value: s.vars.values['v-count'], ops: s.vars.ops['v-count'] };
  });
  console.log('VARIABLE TRACE', JSON.stringify({ field, central, device }, null, 1));
}

async function operatorRun(c, phone, panel, phoneRow, errors) {
  {

    // Activar from the panel: the phone enters, its preview becomes its replica.
    await phoneRow.click();
    await panel.locator('[data-detail="dev-phone"]').getByRole('button', { name: 'Entrar en simulación' }).click();
    await phone.waitForFunction(() => globalThis.simHost?.frame.value != null, null, { timeout: 20000 });
    await phoneRow.filter({ hasText: 'En simulación · Bloqueo' }).waitFor({ timeout: 10000 });
    await c.locator('.sim-preview[data-preview="dev-phone"][data-live]').waitFor({ timeout: 10000 });
    assert.match(await phoneRow.locator('[data-latency]').innerText(), /^\d+ ms$/);
    step('entered from the panel; replica in the stage');

    // The delay allowed to the messages is the central's (Ajustes), and the log says which it was.
    await c.evaluate(async () => {
      const { settings } = await import('/src/settings.ts');
      settings.value = { ...settings.value, lateDropMs: 5000 };
    });

    // Iniciar: the same scene time on both, from the slate on.
    const bar = c.locator('.sim-tl-bar');
    await bar.getByRole('button', { name: 'Iniciar', exact: true }).click();
    await phone.waitForFunction(() => globalThis.simHost.state.clock.running, null, { timeout: 5000 });
    const run1 = await phone.evaluate(() => globalThis.simHost.state.run);
    assert.equal(run1, await c.evaluate(() => globalThis.simEditor.ctx.rehearsal.point().run), 'the attempt the central records');
    await c.waitForFunction(() => globalThis.simEditor.ctx.rehearsal.sceneNow() > 1_000_000, null, { timeout: 5000 });
    const gaps = [];
    for (let i = 0; i < 3; i++) {
      const [d, e] = await Promise.all([deviceSceneUs(phone), c.evaluate(() => globalThis.simEditor.ctx.rehearsal.sceneNow())]);
      gaps.push(Math.round((d - e) / 1000));
    }
    step('scene clock, device minus central (ms)', gaps);
    assert.ok(gaps.every((g) => Math.abs(g) < 150), 'one clock');
    await phone.waitForFunction(() => globalThis.simHost.state.screen.id === 's-call', null, { timeout: 6000 });
    await c.waitForFunction(() => globalThis.simEditor.live.replicas.value.get('dev-phone')?.state.screen.id === 's-call', null, { timeout: 3000 });
    await phoneRow.filter({ hasText: 'En simulación · Llamada' }).waitFor({ timeout: 3000 });
    step('the call rings on the phone and in its replica');

    // Disparar and a variable from the panel.
    const detail = panel.locator('[data-detail="dev-phone"]');
    await detail.locator('[data-command="cmd-hangup"]').click();
    await phone.waitForFunction(() => globalThis.simHost.state.screen.id === 's-lock', null, { timeout: 3000 });
    await panel.locator('.sim-op-vars [data-variable="v-count"]').fill('7');
    await panel.locator('.sim-op-vars [data-variable="v-count"]').press('Enter');
    try {
      await phone.waitForFunction(() => globalThis.simHost.state.vars.values['v-count'] === 7, null, { timeout: 3000 });
    } catch (err) {
      await dumpVariableTrace(c, phone, detail).catch((e) => console.log('VARIABLE TRACE unavailable:', e.message));
      throw err;
    }
    const laptopCount = await c.evaluate(() => globalThis.simEditor.ctx.rehearsal.hosts.value.get('dev-laptop').state.vars.values['v-count']);
    assert.equal(laptopCount, 7, 'the preview of the laptop too');
    step('Colgar and intentos = 7 reached the phone');

    // Parar, then Reiniciar and Iniciar: a new attempt.
    await bar.getByRole('button', { name: 'Parar', exact: true }).click();
    await phone.waitForFunction(() => !globalThis.simHost.state.clock.running, null, { timeout: 3000 });
    const [stoppedD, stoppedC] = await Promise.all([deviceSceneUs(phone), c.evaluate(() => globalThis.simEditor.ctx.rehearsal.sceneNow())]);
    step('paused, device minus central (ms)', Math.round((stoppedD - stoppedC) / 1000));
    assert.ok(Math.abs(stoppedD - stoppedC) < 150_000);
    // At once: what the phone's log still held arrives after the attempt ended.
    await bar.getByRole('button', { name: 'Reiniciar', exact: true }).click();
    await phone.waitForFunction(() => globalThis.simHost.state.screen.id === 's-lock' && globalThis.simHost.state.vars.values['v-count'] === 0, null, { timeout: 3000 });
    await bar.getByRole('button', { name: 'Iniciar', exact: true }).click();
    await phone.waitForFunction((r) => globalThis.simHost.state.run === r + 1 && globalThis.simHost.state.clock.running, run1, { timeout: 5000 });
    step('Reiniciar and Iniciar: attempt', run1 + 1);
    await bar.getByRole('button', { name: 'Parar', exact: true }).click();

    // The first attempt's log of the phone, kept here with the device's mark.
    const header = await c.evaluate(
      async ([run]) => {
        const { readStoredLog } = await import('/src/ports/storage.ts');
        const text = await readStoredLog(globalThis.simEditor.store.project.peek().id, 'take-1', run, 'dev-phone');
        return text ? { headers: text.split('\n').filter((l) => l.includes('"mode"')).length, first: JSON.parse(text.split('\n')[0]), last: JSON.parse(text.trim().split('\n').at(-1)) } : null;
      },
      [run1],
    );
    assert.ok(header, 'the phone log is stored');
    assert.equal(header.first.mode, 'simulation', 'marked Dispositivo');
    assert.equal(header.headers, 1, 'one header');
    assert.equal(header.first.lateUs, 5_000_000, 'the delay set on the central');
    assert.equal(header.last.command?.kind, 'pause', `the log reaches its Parar: ${JSON.stringify(header.last)}`);
    step('the phone log of attempt', run1);

    // Salir: back to Listo; its preview simulates it again.
    await detail.getByRole('button', { name: 'Salir de la simulación' }).click();
    await phone.getByRole('button', { name: 'Entrar en simulación' }).waitFor({ timeout: 10000 });
    await c.waitForFunction(() => !document.querySelector('.sim-preview[data-preview="dev-phone"][data-live]'), null, { timeout: 5000 });
    await phoneRow.filter({ hasText: 'Conectado · listo para entrar' }).waitFor({ timeout: 5000 });
    step('left from the panel: back to Listo');
    assert.deepEqual(errors, []);
    console.log('  operator: no errors');
  }
}

const instanceOf = (page) => page.evaluate(() => localStorage.getItem('simulacrum-instance'));

/** Waits for a direct link (board AV) from the device on this page to that instance, with its clock estimate. */
async function linked(page, global, id) {
  await page.waitForFunction(([g, i]) => globalThis[g].mesh.links.value.get(i)?.estimate.value != null, [global, id], { timeout: 20000 });
}

/** Opens Emparejar on the central again, for the next device. */
async function reopenPairing(c) {
  await c.getByRole('button', { name: 'Proyecto', exact: true }).click();
  await c.locator('.sim-project-menu').getByRole('button', { name: 'Dispositivos…' }).click();
  const dialog = c.getByRole('dialog', { name: 'Dispositivos' });
  await dialog.locator('.sim-pair-offer output[data-code]').waitFor({ timeout: 10000 });
  return { page: c, dialog };
}

/** A device that joins as operator and gets the project. */
async function joinAsOperator(browser, central, errors, who, context = null) {
  const offer = await offerOf(central.dialog);
  const page = await (context ?? (await browser.newContext({ locale: 'es-ES' }))).newPage();
  watch(page, errors, who);
  await page.goto(`${BASE}?join&as=operator&mute#${offer}`);
  const code = await page.locator('.sim-join-answer output[data-code]').getAttribute('data-code', { timeout: 10000 });
  await central.dialog.getByRole('textbox', { name: 'Código del dispositivo' }).fill(code);
  await central.dialog.getByRole('button', { name: 'Conectar' }).click();
  await page.locator('[data-operator] .sim-operator').waitFor({ timeout: 30000 });
  await central.dialog.locator('.sim-pair-offer output[data-code]').filter({ hasNotText: offer }).waitFor({ timeout: 10000 });
  return page;
}

/**
 * An operator on another device (E, R, AV): it gets the project and drives
 * the scene through the central: Entrar, Iniciar, Disparar, a variable, Parar.
 */
async function remote() {
  const errors = [];
  const browser = await launch.chrome();
  try {
    const { c, phone } = await sceneForPhone(browser, errors);
    const pairing = await reopenPairing(c);
    const op = await joinAsOperator(browser, pairing, errors, 'operator');
    const op2 = await joinAsOperator(browser, pairing, errors, 'operator 2');
    await c.keyboard.press('Escape');
    const panel = op.locator('.sim-operator');
    const row = panel.locator('.sim-op-row[data-device="dev-phone"]');
    await row.filter({ hasText: 'Conectado · listo para entrar' }).waitFor({ timeout: 10000 });
    assert.equal(await panel.locator('.sim-op-scene').inputValue(), 'scene-1');
    step('operator: project received, phone ready');
    // Its own link with the phone, opened through the central.
    const [phoneId, opId] = await Promise.all([instanceOf(phone), instanceOf(op)]);
    await linked(op, 'simOperator', phoneId);
    await linked(phone, 'simActor', opId);
    step('direct link operator–phone');
    // The second operator links with the phone and with the operator paired before it, not the other way round.
    const op2Id = await instanceOf(op2);
    await linked(op2, 'simOperator', phoneId);
    await linked(op2, 'simOperator', opId);
    await linked(op, 'simOperator', op2Id);
    assert.deepEqual(await op.evaluate(() => globalThis.simOperator.order.value), [opId, op2Id]);
    step('direct links operator 2–phone and operator 2–operator; succession order');
    await op2.context().close();

    await row.click();
    const detail = panel.locator('[data-detail="dev-phone"]');
    await detail.getByRole('button', { name: 'Entrar en simulación' }).click();
    await phone.waitForFunction(() => globalThis.simHost?.frame.value != null, null, { timeout: 20000 });
    await row.filter({ hasText: 'En simulación' }).waitFor({ timeout: 10000 });
    await op.locator('.sim-op-clock').getByRole('button', { name: 'Iniciar', exact: true }).click();
    await phone.waitForFunction(() => globalThis.simHost.state.clock.running, null, { timeout: 5000 });
    await c.waitForFunction(() => globalThis.simEditor.ctx.rehearsal.clock.value.running, null, { timeout: 5000 });
    const [o, e] = await Promise.all([op.evaluate(() => globalThis.simOperator.sceneNow()), c.evaluate(() => globalThis.simEditor.ctx.rehearsal.sceneNow())]);
    step('operator minus central scene time (ms)', Math.round((o - e) / 1000));
    assert.ok(Math.abs(o - e) < 150_000);
    await phone.waitForFunction(() => globalThis.simHost.state.screen.id === 's-call', null, { timeout: 8000 });
    await row.filter({ hasText: 'En simulación · Llamada' }).waitFor({ timeout: 3000 });
    await detail.locator('[data-command="cmd-hangup"]').click();
    await phone.waitForFunction(() => globalThis.simHost.state.screen.id === 's-lock', null, { timeout: 3000 });
    await panel.locator('.sim-op-vars [data-variable="v-count"]').fill('5');
    await panel.locator('.sim-op-vars [data-variable="v-count"]').press('Enter');
    await phone.waitForFunction(() => globalThis.simHost.state.vars.values['v-count'] === 5, null, { timeout: 3000 });
    await op.waitForFunction(() => document.querySelector('[data-variable="v-count"]')?.value === '5', null, { timeout: 3000 });
    await op.locator('.sim-op-clock').getByRole('button', { name: 'Parar', exact: true }).click();
    await phone.waitForFunction(() => !globalThis.simHost.state.clock.running, null, { timeout: 3000 });
    step('Entrar, Iniciar, Colgar, intentos = 5 and Parar from the operator');

    // The take's planned length beside the operator's clock, in amber once past it (boards E, R; 2026-12-23).
    const withLength = (us) =>
      op.evaluate((d) => {
        const o = globalThis.simOperator;
        const st = o.state.value;
        const p = o.project.value;
        o.project.value = { ...p, scenes: p.scenes.map((sc) => (sc.id !== st.sceneId ? sc : { ...sc, takes: sc.takes.map((tk) => (tk.id === st.takeId ? { ...tk, durationUs: d } : tk)) })) };
      }, us);
    const opTime = op.locator('.sim-op-time');
    await withLength(3_600_000_000);
    await opTime.filter({ hasText: '/ 60:00' }).waitFor({ timeout: 3000 });
    assert.equal(await opTime.getAttribute('data-over'), null);
    await withLength(1_000_000);
    await op.locator('.sim-op-time[data-over]').waitFor({ timeout: 3000 });
    assert.match(await opTime.getAttribute('title'), /duración prevista/);
    step('the planned length beside the clock, the time past it marked');
    assert.deepEqual(errors, []);
    console.log('  remote: no errors');
  } finally {
    await browser.close();
  }
}

/**
 * Board AV: the central goes with the phone playing. The first operator
 * paired sees "Tomar el control", the second waits for it; the first takes
 * control and becomes the central in its page; the phone follows it at the
 * same scene time and run, and a variable set there reaches it. The old
 * central comes back as operator with the new version, told so, and what it
 * had not sent is kept as a copy.
 *  - clean: nothing unsent, and the new central edits before the old one
 *    comes back: no copy, and it gets the new version.
 *  - cascade: the first operator goes with the central; the second takes control.
 *  - firefox: all of it in Firefox.
 */
async function takeover(variant = 'unsent') {
  const errors = [];
  const browser = variant === 'firefox' ? await launch.firefox() : await launch.chrome();
  const label = variant === 'unsent' ? 'takeover' : `takeover-${variant}`;
  try {
    const { c, phone } = await sceneForPhone(browser, errors);
    const pairing = await reopenPairing(c);
    const op1 = await joinAsOperator(browser, pairing, errors, 'operator 1');
    const op2 = await joinAsOperator(browser, pairing, errors, 'operator 2');
    await c.keyboard.press('Escape');
    const [phoneId, op1Id, op2Id] = await Promise.all([instanceOf(phone), instanceOf(op1), instanceOf(op2)]);
    await linked(op1, 'simOperator', phoneId);
    await linked(op2, 'simOperator', phoneId);
    await linked(op2, 'simOperator', op1Id);
    await phonePlaying(c, phone);
    // The operators have the phone in the simulation before the central goes.
    await op1.locator('.sim-op-row[data-device="dev-phone"]').filter({ hasText: 'En simulación' }).waitFor({ timeout: 10000 });
    // The old central sends as the operator too: the new one must not repeat its numbers.
    await c.evaluate(() => globalThis.simEditor.live.setVariable('v-count', 3));
    await phone.waitForFunction(() => globalThis.simHost.state.vars.values['v-count'] === 3, null, { timeout: 5000 });
    await phone.waitForTimeout(1000);
    const run = await phone.evaluate(() => globalThis.simHost.state.run);
    const before = await deviceSceneUs(phone);
    const rename = (page, suffix) =>
      page.evaluate((s) => {
        const { store } = globalThis.simEditor;
        const p = store.project.peek();
        const name = `${p.name} (${s})`;
        store.apply({ status: 'ok', change: { project: { ...p, name }, patches: [{ op: 'set', path: ['name'], value: name }], inverse: [{ op: 'set', path: ['name'], value: p.name }], label: { code: 'rename', params: { name } } } });
        return name;
      }, suffix);
    // A change the operators never get: the central goes before it is sent.
    const renamed = variant === 'clean' ? null : await rename(c, 'sin enviar');
    await c.waitForTimeout(900);
    const oldContext = c.context();
    await c.close();
    if (variant === 'cascade') await op1.context().close();
    step(renamed ? 'central gone with an unsent change' : 'central gone');

    const next = variant === 'cascade' ? op2 : op1;
    const nextId = variant === 'cascade' ? op2Id : op1Id;
    await next.locator('[data-takeover]').waitFor({ timeout: 25000 });
    if (variant !== 'cascade') {
      await op2.locator('[data-waiting-for]').waitFor({ timeout: 25000 });
      assert.equal(await op2.locator('[data-takeover]').count(), 0);
      step('operator 1: Tomar el control; operator 2: Esperando a…');
    } else step('operator 1 gone too: operator 2 sees Tomar el control');

    await next.locator('[data-takeover]').getByRole('button', { name: 'Tomar el control' }).click();
    await next.waitForFunction(() => globalThis.simEditor?.dock.value, null, { timeout: 40000 });
    assert.match(next.url(), /\?editor&project=/);
    await phone.waitForFunction((id) => globalThis.simActor.central.current.value?.remote.value?.instanceId === id, nextId, { timeout: 25000 });
    if (variant !== 'cascade') {
      await op2.waitForFunction((id) => globalThis.simOperator.central.current.value?.remote.value?.instanceId === id, op1Id, { timeout: 25000 });
      await op2.locator('[data-new-central]').waitFor({ timeout: 10000 });
    }
    step('the new central is in place and the others follow it');

    const [d, e, state] = await Promise.all([
      deviceSceneUs(phone),
      next.evaluate(() => globalThis.simEditor.ctx.rehearsal.sceneNow()),
      phone.evaluate(() => ({ run: globalThis.simHost.state.run, running: globalThis.simHost.state.clock.running })),
    ]);
    step('phone minus new central scene time (ms)', Math.round((d - e) / 1000));
    assert.ok(Math.abs(d - e) < 150_000);
    assert.ok(d > before, 'not back at 00:00');
    assert.deepEqual(state, { run, running: true });
    await next.evaluate(() => globalThis.simEditor.live.setVariable('v-count', 7));
    await phone.waitForFunction(() => globalThis.simHost.state.vars.values['v-count'] === 7, null, { timeout: 5000 });
    // It opens with the operator's view, the phone in the simulation.
    await next.locator('.sim-op-row[data-device="dev-phone"]').filter({ hasText: 'En simulación' }).waitFor({ timeout: 10000 });
    await next.locator('.sim-preview[data-preview="dev-phone"][data-live]').waitFor({ timeout: 10000 });
    step('same scene time and run; a variable from the new central reaches the phone; Operador view');

    if (variant === 'unsent' || variant === 'clean' || variant === 'firefox') {
      // The new central edits before the old one comes back: that version is the one it gets.
      const current = variant === 'clean' ? await rename(next, 'nuevo central') : null;
      if (current) await next.waitForTimeout(2500);
      // The old central comes back as operator, in the same browser.
      const again = await reopenPairing(next);
      const old = await joinAsOperator(browser, again, errors, 'old central', oldContext);
      await next.keyboard.press('Escape');
      await old.locator('[data-new-central]').filter({ hasText: 'Este dispositivo pasa a operador' }).waitFor({ timeout: 20000 });
      const copied = old.getByRole('alertdialog', { name: 'Tenías cambios sin enviar' });
      if (renamed) {
        await copied.waitFor({ timeout: 20000 });
        assert.match(await copied.innerText(), new RegExp(`«${renamed.replace(/[()]/g, '\\$&')}`));
        step('old central back as operator; its unsent change kept as a copy');
      } else {
        await old.waitForFunction((name) => globalThis.simOperator.project.value?.name === name, current, { timeout: 20000 });
        await old.waitForTimeout(1000);
        assert.equal(await copied.count(), 0);
        step('old central back as operator with the new version; no copy');
      }
    }
    assert.deepEqual(errors.filter((x) => !x.startsWith('central') && !(variant === 'cascade' && x.startsWith('operator 1'))), []);
    console.log(`  ${label}: no errors`);
  } finally {
    await browser.close();
  }
}

/** The link drops, as when the wifi cuts out. */
async function cut(phone) {
  await phone.evaluate(() => globalThis.simActor.central.current.value.link.close());
  await phone.waitForFunction(() => globalThis.simActor.central.current.value === null, null, { timeout: 5000 });
}

/** Reemparejar on the central, and on the phone from its hidden menu. */
async function backOn(c, phone) {
  const centralId = await instanceOf(c);
  const panel = c.locator('.sim-operator');
  const detail = panel.locator('[data-detail="dev-phone"]');
  if ((await detail.count()) === 0) await panel.locator('.sim-op-row[data-device="dev-phone"]').click();
  await detail.getByRole('button', { name: 'Reemparejar' }).click({ timeout: 20000 });
  const dialog = c.getByRole('dialog', { name: 'Reemparejar Móvil de Ana' });
  assert.match(await dialog.innerText(), /Sigue en .+\. Al leer este código vuelve a la red como el mismo dispositivo\./);
  const offer = await offerOf(dialog);
  step('central: Reemparejar Móvil de Ana with its code');

  // The hidden gesture: hold the corner.
  const box = await phone.locator('[data-device]').boundingBox();
  await phone.mouse.move(box.x + box.width - 8, box.y + 8);
  await phone.mouse.down();
  await phone.waitForTimeout(2300);
  await phone.mouse.up();
  await phone.getByRole('dialog').getByRole('button', { name: /^Reemparejar/ }).click();
  const overlay = phone.locator('[data-repair]');
  await overlay.getByLabel('Código del central').fill(offer);
  await overlay.getByLabel('Código del central').press('Tab');
  const answer = await overlay.locator('output[data-code]').getAttribute('data-code', { timeout: 10000 });
  await dialog.getByRole('textbox', { name: 'Código del dispositivo' }).fill(answer);
  await dialog.getByRole('button', { name: 'Conectar' }).click();
  await phone.waitForFunction((id) => globalThis.simActor.central.current.value?.remote.value?.instanceId === id, centralId, { timeout: 15000 });
  await overlay.waitFor({ state: 'detached', timeout: 5000 });
  step('phone: code read from its menu; back on the network');
  return detail;
}

/**
 * Reemparejar (boards AV, AW): the phone's link drops with the scene
 * playing. The central offers its code from the operator's panel; the phone
 * reads it from its hidden menu, over the simulation, which goes on; once
 * the central reads the answer the phone is back as the same device, in the
 * same attempt, and what the central sends reaches it again.
 */
async function rePair() {
  const errors = [];
  const browser = await launch.chrome();
  try {
    const { c, phone } = await sceneForPhone(browser, errors);
    await phonePlaying(c, phone);
    const run = await phone.evaluate(() => globalThis.simHost.state.run);
    await phone.evaluate(() => (globalThis.simMark = globalThis.simHost.state.origin.centralUs));
    await cut(phone);
    const detail = await backOn(c, phone);

    const state = await phone.evaluate(() => ({ run: globalThis.simHost.state.run, running: globalThis.simHost.state.clock.running }));
    assert.deepEqual(state, { run, running: true });
    await c.waitForFunction(() => globalThis.simEditor.live.live.value.has('dev-phone'), null, { timeout: 10000 });
    await c.evaluate(() => globalThis.simEditor.live.setVariable('v-count', 9));
    await phone.waitForFunction(() => globalThis.simHost.state.vars.values['v-count'] === 9, null, { timeout: 5000 });
    const [d, e] = await Promise.all([deviceSceneUs(phone), c.evaluate(() => globalThis.simEditor.ctx.rehearsal.sceneNow())]);
    step('same attempt, same scene time (ms), a variable reaches it', Math.round((d - e) / 1000));
    assert.ok(Math.abs(d - e) < 150_000);
    assert.equal(await phone.evaluate(() => globalThis.simHost.state.origin.centralUs === globalThis.simMark), true, 'it was where the scene is: nothing touched it');

    // Board AW: a message the phone dropped for arriving late, sent again from the panel.
    // The laptop's preview sends it, as its button does.
    await c.evaluate(() => {
      const { rehearsal } = globalThis.simEditor.ctx;
      const envelope = { messageId: 'msg-arrived', from: 'dev-laptop', to: 'dev-phone', sentAtUs: Math.round(performance.now() * 1000), seq: 9000, run: rehearsal.point().run };
      rehearsal.bus.out({ type: 'message', envelope }, 'dev-laptop');
    });
    await c.waitForFunction(() => globalThis.simEditor.live.envelopes.has('dev-phone:msg-arrived'), null, { timeout: 5000 });
    await phone.evaluate(() => {
      globalThis.simGot = [];
      globalThis.simActor.central.onMessage((m) => m.type === 'message' && globalThis.simGot.push(m.envelope));
      globalThis.simActor.central.send({ type: 'notice', deviceId: 'dev-phone', code: 'messageDropped', params: { messageId: 'msg-arrived', delayUs: 31_000_000, reason: 'late' } });
    });
    const dropped = detail.locator('[data-dropped="msg-arrived"]');
    await dropped.waitFor({ timeout: 5000 });
    assert.match(await dropped.innerText(), /Marta ha llegado llegó a Móvil de Ana con 31 s de retraso y se descartó\./);
    await dropped.getByRole('button', { name: 'Enviar ahora' }).click();
    await phone.waitForFunction(() => globalThis.simGot.some((e) => e.messageId === 'msg-arrived' && e.from === 'operator'), null, { timeout: 5000 });
    step('dropped message named, Enviar ahora reaches the phone');

    // A transfer that ends while the scene plays does not start it again: the next Reiniciar brings what came.
    await phone.evaluate(() => {
      globalThis.simPlaying = globalThis.simHost;
      const a = globalThis.simActor;
      const running = a.clockRunning.value;
      a.clockRunning.value = false;
      void a.push({ type: 'push', transferId: 't-late', projectId: a.roster.value.projectId, sceneIds: [], files: [], changedOnly: true });
      a.clockRunning.value = running;
    });
    await phone.waitForTimeout(800);
    assert.equal(await phone.evaluate(() => globalThis.simPlaying === globalThis.simHost), true, 'the scene goes on');
    step('a transfer that ends while the scene plays leaves it alone');

    // Cut again, and the central stops the scene meanwhile: the phone goes on by itself, and back on the
    // network it stands where the scene does, with what was done on it (2026-12-30).
    const gap = async () => {
      const [x, y] = await Promise.all([deviceSceneUs(phone), c.evaluate(() => globalThis.simEditor.ctx.rehearsal.sceneNow())]);
      return Math.round((x - y) / 1000);
    };
    const running = (on) => phone.waitForFunction((r) => globalThis.simHost.state.clock.running === r, on, { timeout: 5000 });
    const bar = c.locator('.sim-tl-bar');
    await phone.evaluate(() => globalThis.simHost.input({ type: 'scroll', elementId: 'e-conv', offset: 77 }));
    const scrolled = () => phone.evaluate(() => Object.values(globalThis.simHost.state.screenStates).some((s) => s.scroll['e-conv'] === 77));
    assert.equal(await scrolled(), true);
    await phone.waitForTimeout(400);
    await cut(phone);
    await bar.getByRole('button', { name: 'Parar', exact: true }).click();
    await phone.waitForTimeout(1000);
    assert.equal(await phone.evaluate(() => globalThis.simHost.state.clock.running), true, 'without the central it goes on');
    await backOn(c, phone);
    await running(false);
    const still = await gap();
    assert.ok(Math.abs(still) < 150, `stopped where the scene is: ${still} ms`);
    assert.equal(await scrolled(), true, 'its own state kept');
    // The call at 3 s adds one: what the phone had, carried to where the scene stopped, says the same as the laptop's preview.
    const counted = await phone.evaluate(() => globalThis.simHost.state.vars.values['v-count']);
    assert.equal(counted, await c.evaluate(() => globalThis.simEditor.ctx.rehearsal.hosts.value.get('dev-laptop').state.vars.values['v-count']), 'its variables too');
    await bar.getByRole('button', { name: 'Iniciar', exact: true }).click();
    await running(true);
    const going = await gap();
    assert.ok(Math.abs(going) < 150, `one clock again: ${going} ms`);
    step('scene stopped while the phone was cut off: back in step with its own state (ms)', { still, going, counted });

    // The other way: started while it was cut off.
    await bar.getByRole('button', { name: 'Parar', exact: true }).click();
    await running(false);
    await phone.waitForTimeout(400);
    // Something was on its way: with the link gone it is no longer coming.
    await phone.evaluate(() => {
      const a = globalThis.simActor;
      globalThis.simPlaying = globalThis.simHost;
      void a.push({ type: 'push', transferId: 't-cut', projectId: a.roster.value.projectId, sceneIds: [], files: [{ path: 'assets/never.bin', hash: 'h', bytes: 10 }], changedOnly: true });
    });
    await phone.waitForFunction(() => globalThis.simActor.receiving.value !== null, null, { timeout: 5000 });
    await cut(phone);
    await phone.waitForFunction(() => globalThis.simActor.receiving.value === null, null, { timeout: 5000 });
    assert.equal(await phone.evaluate(() => globalThis.simPlaying === globalThis.simHost), true, 'the scene it plays is not started again');
    await bar.getByRole('button', { name: 'Iniciar', exact: true }).click();
    await backOn(c, phone);
    await running(true);
    const joined = await gap();
    assert.ok(Math.abs(joined) < 150, `started meanwhile: ${joined} ms`);
    assert.equal(await scrolled(), true, 'its own state kept');
    step('scene started while the phone was cut off, a transfer dropped with the link: in step (ms)', joined);

    await phone.evaluate(() => (globalThis.simPlaying = globalThis.simHost));
    await bar.getByRole('button', { name: 'Parar', exact: true }).click();
    await running(false);
    assert.equal(await phone.evaluate(() => globalThis.simPlaying === globalThis.simHost), true, 'stopped halfway, still the same');
    await bar.getByRole('button', { name: 'Reiniciar', exact: true }).click();
    await phone.waitForFunction(() => globalThis.simHost !== globalThis.simPlaying && globalThis.simHost?.frame.value, null, { timeout: 5000 });
    await bar.getByRole('button', { name: 'Iniciar', exact: true }).click();
    await running(true);
    // Past the slate: the central's scene time stays at 0 during it.
    await c.waitForFunction(() => globalThis.simEditor.ctx.rehearsal.sceneNow() > 300_000, null, { timeout: 5000 });
    const anew = await gap();
    assert.ok(Math.abs(anew) < 150, `one clock with what came: ${anew} ms`);
    step('Reiniciar brings what arrived while it played (ms)', anew);
    assert.deepEqual(errors, []);
    console.log('  repair: no errors');
  } finally {
    await browser.close();
  }
}

/**
 * Coming back after leaving the page (design of 2026-12-22): the playing phone
 * reloads. With a Chrome central it comes back on the standby connection
 * without a QR, as the same device, into the same attempt, with what was done
 * on it (a scroll). With a Firefox central, whose standby does not hold, the
 * central opens Reemparejar and the phone reads its code.
 */
async function rejoin(variant) {
  const errors = [];
  const browser = variant === 'fallback' ? await launch.firefox() : await launch.chrome();
  const other = variant === 'firefox' ? await launch.firefox() : null;
  try {
    const { c, phone } = await sceneForPhone(browser, errors, other ?? browser);
    await phonePlaying(c, phone);
    const run = await phone.evaluate(() => globalThis.simHost.state.run);
    if (variant !== 'fallback') {
      // The standby is ready: its answer is in.
      await c.waitForFunction(() => globalThis.simEditor.net.reserves.ready.value.size === 1, null, { timeout: 15000 });
      step('central: standby connection ready for the phone');
    } else {
      // A Firefox central keeps no standby and tells the phone.
      await phone.waitForTimeout(2000);
    }
    await phone.evaluate(() => globalThis.simHost.input({ type: 'scroll', elementId: 'e-conv', offset: 4321 }));
    // The replica carries it to the central (every 100 ms).
    await phone.waitForTimeout(600);
    await phone.goto(`${BASE}?join&as=actor&mute`);
    if (variant === 'fallback') {
      await phone.locator('[data-rejoin-repair]').waitFor({ timeout: 10000 });
      const dialog = c.getByRole('dialog', { name: 'Reemparejar Móvil de Ana' });
      await dialog.waitFor({ timeout: 10000 });
      step('phone: Volver a la escena asks for the code; central: Reemparejar opened on its own');
      const offer = await offerOf(dialog);
      await phone.getByLabel('Código del central').fill(offer);
      await phone.getByLabel('Código del central').press('Tab');
      const answer = await phone.locator('.sim-join-answer output[data-code]').getAttribute('data-code', { timeout: 10000 });
      await dialog.getByRole('textbox', { name: 'Código del dispositivo' }).fill(answer);
      await dialog.getByRole('button', { name: 'Conectar' }).click();
    } else {
      // On the standby, never through the code: Volver a la escena, or already linked (Firefox links at once).
      await phone.locator('[data-rejoining], [data-connected]').first().waitFor({ timeout: 5000 });
      assert.equal(await phone.locator('[data-rejoin-repair]').count(), 0);
      step('phone: reopened on Volver a la escena');
    }
    // The same device again, straight to Listo: one large Volver, the tap that asks for full screen and sound.
    const volver = phone.locator('.sim-prep-enter[data-returning]');
    await volver.waitFor({ timeout: 20000 });
    assert.equal(await phone.locator('.sim-checks').count(), 0);
    await volver.click({ timeout: 20000 });
    await phone.waitForFunction(() => globalThis.simHost?.state.clock.running, null, { timeout: 20000 });
    const back = await phone.evaluate(() => ({ run: globalThis.simHost.state.run, scrolled: JSON.stringify(globalThis.simHost.state).includes('"e-conv":4321') }));
    assert.deepEqual(back, { run, scrolled: true });
    const [d, e] = await Promise.all([deviceSceneUs(phone), c.evaluate(() => globalThis.simEditor.ctx.rehearsal.sceneNow())]);
    step('back in the same attempt with its own state, scene time (ms)', Math.round((d - e) / 1000));
    assert.ok(Math.abs(d - e) < 150_000);
    if (variant !== 'fallback') {
      // Used once, renewed: a new standby for the next time.
      await c.waitForFunction(() => globalThis.simEditor.net.reserves.ready.value.size === 1, null, { timeout: 15000 });
      assert.equal(await c.getByRole('dialog', { name: 'Reemparejar Móvil de Ana' }).count(), 0);
      step('central: a new standby, no Reemparejar dialog');
    }
    // "Salir" is leaving on purpose: reopening goes to Inicio.
    await phone.evaluate(() => globalThis.simActor.report('ready'));
    await phone.waitForTimeout(300);
    await phone.goto(`${BASE}?join&as=actor&mute`);
    await phone.locator('.sim-join-body').first().waitFor({ timeout: 10000 });
    assert.equal(await phone.locator('[data-rejoining], [data-rejoin-repair]').count(), 0);
    step('out of the simulation: nothing to come back to');
    assert.deepEqual(errors, []);
    console.log(`  rejoin-${variant}: no errors`);
  } finally {
    await browser.close();
    await other?.close();
  }
}

/**
 * After a takeover the new central keeps its own standby for the actor: the
 * phone reloads and comes back to it without a QR.
 */
async function rejoinAfterTakeover() {
  const errors = [];
  const browser = await launch.chrome();
  try {
    const { c, phone } = await sceneForPhone(browser, errors);
    const pairing = await reopenPairing(c);
    const op = await joinAsOperator(browser, pairing, errors, 'operator');
    await c.keyboard.press('Escape');
    const [phoneId, opId] = await Promise.all([instanceOf(phone), instanceOf(op)]);
    await linked(op, 'simOperator', phoneId);
    await phonePlaying(c, phone);
    await op.locator('.sim-op-row[data-device="dev-phone"]').filter({ hasText: 'En simulación' }).waitFor({ timeout: 10000 });
    const run = await phone.evaluate(() => globalThis.simHost.state.run);
    await c.close();
    await op.locator('[data-takeover]').getByRole('button', { name: 'Tomar el control' }).click({ timeout: 25000 });
    await op.waitForFunction(() => globalThis.simEditor?.dock.value, null, { timeout: 40000 });
    await phone.waitForFunction((id) => globalThis.simActor.central.current.value?.remote.value?.instanceId === id, opId, { timeout: 25000 });
    await op.waitForFunction(() => globalThis.simEditor.net.reserves.ready.value.size === 1, null, { timeout: 15000 });
    step('the new central keeps a standby for the phone');
    await phone.evaluate(() => globalThis.simHost.input({ type: 'scroll', elementId: 'e-conv', offset: 4321 }));
    await phone.waitForTimeout(600);
    await phone.goto(`${BASE}?join&as=actor&mute`);
    await phone.locator('[data-rejoining], [data-connected]').first().waitFor({ timeout: 5000 });
    await phone.locator('.sim-prep-enter[data-returning]').click({ timeout: 20000 });
    await phone.waitForFunction(() => globalThis.simHost?.state.clock.running, null, { timeout: 20000 });
    const back = await phone.evaluate(() => ({ run: globalThis.simHost.state.run, scrolled: JSON.stringify(globalThis.simHost.state).includes('"e-conv":4321') }));
    assert.deepEqual(back, { run, scrolled: true });
    const [d, e] = await Promise.all([deviceSceneUs(phone), op.evaluate(() => globalThis.simEditor.ctx.rehearsal.sceneNow())]);
    step('back to the new central without a QR, same attempt, scene time (ms)', Math.round((d - e) / 1000));
    assert.ok(Math.abs(d - e) < 150_000);
    assert.deepEqual(errors, []);
    console.log('  rejoin-takeover: no errors');
  } finally {
    await browser.close();
  }
}

/**
 * The camera's cutout (decision of 2026-12-21): the phone measures what its
 * real hole covers on entering the simulation (here a stand-in for the
 * Xiaomi's 36 px), keeps its status bar's content below it, and the central
 * keeps the measure with the device and marks it in the preview.
 */
async function cutout() {
  const errors = [];
  const browser = await launch.chrome();
  try {
    const { c, phone } = await sceneForPhone(browser, errors);
    await phone.evaluate(() => (globalThis.simTestInsets = { top: 36, right: 0, bottom: 0, left: 0 }));
    await phonePlaying(c, phone);
    const bar = await phone.locator('[data-system="statusBar"]').evaluate((el) => {
      const s = getComputedStyle(el);
      // In the profile's own pixels: the stage is scaled to the window.
      return { pad: Number.parseFloat(s.paddingTop), contentTop: el.firstElementChild.offsetTop };
    });
    const hole = await c.waitForFunction(() => globalThis.simEditor.store.project.value.devices.find((d) => d.id === 'dev-phone').cutout, null, { timeout: 10000 }).then((h) => h.jsonValue());
    assert.ok(hole.top > 36 && hole.right === 0 && hole.bottom === 0, JSON.stringify(hole));
    assert.ok(Math.abs(bar.pad - hole.top) < 0.5 && bar.contentTop >= hole.top - 0.5, JSON.stringify(bar));
    step('phone: status bar content below the hole (profile px)', hole.top);
    await c.locator('.sim-preview[data-preview="dev-phone"] [data-cutout] > div').first().waitFor({ timeout: 10000 });
    step('central: the measure kept with the device, marked in the preview');
    // A larger hole (as on turning the device): measured again and sent; the clock on Bloqueo (y 120) falls under it.
    await phone.evaluate(() => {
      globalThis.simTestInsets = { top: 150, right: 0, bottom: 0, left: 0 };
      dispatchEvent(new Event('resize'));
    });
    await c.waitForFunction(() => globalThis.simEditor.store.project.value.devices.find((d) => d.id === 'dev-phone').cutout?.top > 150, null, { timeout: 10000 });
    // The screen panel warns of what falls under it.
    await c.getByRole('button', { name: 'Paneles' }).click();
    await c.getByRole('dialog').getByRole('radio', { name: 'Escena' }).check();
    await c.keyboard.press('Escape');
    await c.getByRole('tab', { name: 'Pantalla' }).click();
    const warn = c.locator('[data-under-cutout]');
    await warn.waitFor({ timeout: 10000 });
    assert.match(await warn.innerText(), /^Un elemento cae bajo el hueco de la cámara de Móvil de Ana\. /);
    step('screen panel:', await warn.innerText());
    assert.deepEqual(errors, []);
    console.log('  cutout: no errors');
  } finally {
    await browser.close();
  }
}

/** Counts the page's Wake Lock requests and the locks it still holds. */
const spyWakeLock = () => {
  const wl = navigator.wakeLock;
  globalThis.simWake = { asked: 0, held: 0 };
  if (!wl) return;
  const request = wl.request.bind(wl);
  wl.request = async (type) => {
    globalThis.simWake.asked++;
    const s = await request(type);
    globalThis.simWake.held++;
    s.addEventListener('release', () => globalThis.simWake.held--);
    return s;
  };
};

/**
 * The central's and the operators' screens stay on (spec, 2026-11-08): the
 * central asks for the Wake Lock once a device is linked and lets it go when
 * none is; an operator, while it follows the scene (board AW).
 */
async function wakeLock() {
  const errors = [];
  const browser = await launch.chrome();
  try {
    const central = await openCentral(browser, errors);
    await central.page.evaluate(spyWakeLock);
    assert.equal(await central.page.evaluate(() => globalThis.simWake.asked), 0);
    const context = await browser.newContext({ locale: 'es-ES' });
    await context.addInitScript(spyWakeLock);
    const op = await joinAsOperator(browser, central, errors, 'operator', context);
    await central.page.waitForFunction(() => globalThis.simWake.held === 1, null, { timeout: 10000 });
    await op.waitForFunction(() => globalThis.simWake.held === 1, null, { timeout: 10000 });
    step('central and operator hold the Wake Lock');
    await op.close();
    await central.page.waitForFunction(() => globalThis.simWake.held === 0, null, { timeout: 30000 });
    step('no device linked: the central lets it go');
    assert.deepEqual(errors, []);
    console.log('  wakelock: no errors');
  } finally {
    await browser.close();
  }
}

/** A pairing code's SDP with every candidate moved to TEST-NET (192.0.2.x), where nothing answers: a network that keeps the devices apart. */
function isolate(code, last) {
  const sdp = inflateRawSync(Buffer.from(code.slice(2), 'base64url')).toString('utf8');
  const moved = sdp.replace(/^(a=candidate:\S+ \d+ \S+ \d+ )(\S+)/gm, `$1192.0.2.${last}`).replace(/^c=IN IP4 .*/gm, `c=IN IP4 192.0.2.${last}`);
  return code.slice(0, 2) + deflateRawSync(Buffer.from(moved, 'utf8')).toString('base64url');
}

/**
 * Pairing notices (design of 2026-12-22): each says only what ICE showed, and
 * none blames the wifi.
 *   contacted: Chrome both sides; the joining device sees the central has seen
 *     it, the central sees the contact; the device gives up, its answer goes in
 *     late, and the central says a device reached it but the link did not open.
 *   gone: Chrome both sides; the central's page closes while the answer waits,
 *     and the device drops its answer: "El central ya no espera esta respuesta".
 *   isolated: Chrome central, Firefox joining; candidates moved where nothing
 *     answers. Both sides end in the neutral notice.
 *   retry: Firefox both sides; the device gives up on its own within seconds
 *     (neutral), "Nueva respuesta" answers the same offer again, and that
 *     answer, read at once, links.
 */
async function notices(variant) {
  const errors = [];
  const [centralName, joinerName] = { contacted: ['chrome', 'chrome'], gone: ['chrome', 'chrome'], isolated: ['chrome', 'firefox'], retry: ['firefox', 'firefox'] }[variant];
  const a = await launch[centralName]();
  const b = centralName === joinerName ? a : await launch[joinerName]();
  const noWifiBlame = async (locator) => assert.doesNotMatch(await locator.innerText(), /wifi|aisl/i, 'no notice blames the wifi');
  try {
    const central = await openCentral(a, errors);
    const offer = await offerOf(central.dialog);
    const joiner = await (await b.newContext({ locale: 'es-ES' })).newPage();
    watch(joiner, errors, 'joiner');
    await joiner.goto(`${BASE}?join&as=actor&mute#${variant === 'isolated' ? isolate(offer, 1) : offer}`);
    const answer = await joiner.locator('.sim-join-answer output[data-code]').getAttribute('data-code', { timeout: 10000 });
    await joiner.locator('[data-waiting]').filter({ hasText: /Esperando a que el central lea la respuesta · 0:0\d/ }).waitFor({ timeout: 5000 });

    if (variant === 'contacted') {
      await joiner.locator('[data-seen]').filter({ hasText: 'El central te ha visto' }).waitFor({ timeout: 10000 });
      await central.dialog.locator('[data-contact]').filter({ hasText: 'Un dispositivo ha contactado con el central' }).waitFor({ timeout: 10000 });
      step('waiting: the device has been seen, the central has been contacted');
      await joiner.getByRole('button', { name: 'Cancelar' }).click();
      await central.dialog.getByRole('textbox', { name: 'Código del dispositivo' }).fill(answer);
      await central.dialog.getByRole('button', { name: 'Conectar' }).click();
      const problem = central.dialog.locator('[data-problem="contacted"]');
      await problem.waitFor({ timeout: 25000 });
      await noWifiBlame(problem);
      assert.match(await problem.innerText(), /llegó a contactar con el central, pero el enlace no se abrió/);
      assert.equal(await central.dialog.getByRole('textbox', { name: 'Código del dispositivo' }).inputValue(), '', 'the spent answer leaves the field');
      assert.equal(await problem.getByRole('button').count(), 1, 'only Entendido');
      await problem.getByRole('button', { name: 'Entendido' }).click();
      await problem.waitFor({ state: 'detached' });
      step('late answer: the central was contacted, the link did not open');
    } else if (variant === 'gone') {
      await joiner.locator('[data-seen]').filter({ hasText: 'El central te ha visto' }).waitFor({ timeout: 10000 });
      await central.page.close();
      const problem = joiner.locator('[data-problem="centralGone"]');
      await problem.waitFor({ timeout: 30000 });
      assert.equal(await joiner.locator('.sim-join-answer').count(), 0, 'the dead answer leaves the screen');
      assert.equal(await problem.getByRole('button', { name: 'Nueva respuesta' }).count(), 0, 'no new answer to a closed offer');
      await noWifiBlame(problem);
      await problem.getByRole('button', { name: 'Leer otro código' }).click();
      await joiner.getByLabel('Código del central').waitFor();
      step('the central went: the device drops its answer and asks for another code');
    } else if (variant === 'isolated') {
      await central.dialog.getByRole('textbox', { name: 'Código del dispositivo' }).fill(isolate(answer, 2));
      await central.dialog.getByRole('button', { name: 'Conectar' }).click();
      const atCentral = central.dialog.locator('[data-problem="unreachable"]');
      const atJoiner = joiner.locator('[data-problem="unreachable"]');
      await atCentral.waitFor({ timeout: 25000 });
      await noWifiBlame(atCentral);
      await atJoiner.waitFor({ timeout: 30000 });
      await noWifiBlame(atJoiner);
      assert.equal(await joiner.locator('[data-seen]').count(), 0, 'never seen');
      step('isolated: neutral notice on both sides');
    } else {
      const problem = joiner.locator('[data-problem="unreachable"]');
      await problem.waitFor({ timeout: 30000 });
      await noWifiBlame(problem);
      assert.equal(await joiner.locator('.sim-join-answer').count(), 0, 'the dead answer leaves the screen');
      step('Firefox gave up on its own: neutral notice');
      await problem.getByRole('button', { name: 'Nueva respuesta' }).click();
      const again = await joiner.locator('.sim-join-answer output[data-code]').getAttribute('data-code', { timeout: 10000 });
      assert.notEqual(again, answer, 'a new answer');
      await answerBack(central, joiner, 'actor');
      step('Nueva respuesta to the same offer links');
    }
    assert.deepEqual(errors.filter((e) => !/WebRTC: ICE failed, add a STUN server/.test(e)), []);
    console.log(`  notice-${variant}: no errors`);
  } finally {
    await a.close();
    if (b !== a) await b.close();
  }
}

/** Board AW: a central without a camera says so when asked to read, and offers to paste. */
async function noCamera() {
  const errors = [];
  const browser = await launch.chrome();
  try {
    const central = await openCentral(browser, errors);
    // What a device without a camera answers; this PC's own webcam or prompt stays out of it.
    await central.page.evaluate(() => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('No camera', 'NotFoundError'));
    });
    await central.dialog.getByRole('button', { name: 'Leer con cámara' }).click();
    const problem = central.dialog.getByRole('alertdialog', { name: 'Este dispositivo no tiene cámara' });
    await problem.waitFor({ timeout: 10000 });
    assert.match(await problem.innerText(), /Usa uno con cámara o pega el código/);
    await problem.getByRole('button', { name: 'Entendido' }).click();
    await problem.waitFor({ state: 'detached' });
    step('no camera: told, Pegar código or Entendido');
    assert.deepEqual(errors, []);
    console.log('  nocamera: no errors');
  } finally {
    await browser.close();
  }
}

/** The phone enters from the central's panel and its clock runs. */
async function phonePlaying(c, phone) {
  const panel = c.locator('.sim-operator');
  await panel.locator('.sim-op-row[data-device="dev-phone"]').filter({ hasText: 'Conectado · listo para entrar' }).waitFor({ timeout: 10000 });
  await panel.locator('.sim-op-row[data-device="dev-phone"]').click();
  await panel.locator('[data-detail="dev-phone"]').getByRole('button', { name: 'Entrar en simulación' }).click();
  await phone.waitForFunction(() => globalThis.simHost?.frame.value != null, null, { timeout: 20000 });
  await c.locator('.sim-tl-bar').getByRole('button', { name: 'Iniciar', exact: true }).click();
  await phone.waitForFunction(() => globalThis.simHost.state.clock.running, null, { timeout: 5000 });
}

/**
 * Board AV: the central goes and the actor keeps its flow. Its clock goes on
 * past the 10 s of silence that close the link, the page says the central
 * does not answer, and nothing restarts.
 */
async function survive() {
  const errors = [];
  const browser = await launch.chrome();
  try {
    const { c, phone } = await sceneForPhone(browser, errors);
    await phonePlaying(c, phone);
    const draws = await phone.evaluate(() => globalThis.simHost.draws);
    const before = await deviceSceneUs(phone);
    await c.close();
    await phone.locator('[data-lost]').waitFor({ state: 'attached', timeout: 20000 });
    await phone.waitForTimeout(2000);
    const after = await deviceSceneUs(phone);
    const still = await phone.evaluate((d) => ({ running: globalThis.simHost.state.clock.running, drawing: globalThis.simHost.draws > d }), draws);
    step('scene time before and after losing the central (s)', [Math.round(before / 1e6), Math.round(after / 1e6)]);
    assert.ok(after - before > 12_000_000, 'the clock went on');
    assert.deepEqual(still, { running: true, drawing: true });
    assert.deepEqual(errors.filter((e) => !e.startsWith('central')), []);
    console.log('  survive: no errors');
  } finally {
    await browser.close();
  }
}

/**
 * "Un solo aparato, sin operador" (BB): from Inicio's card, the scene and the
 * device chosen here, Preparar, and on entering the clock runs by itself.
 */
async function solo() {
  const errors = [];
  const browser = await launch.chrome();
  try {
    const page = await (await browser.newContext({ locale: 'es-ES' })).newPage();
    watch(page, errors, 'solo');
    // The editor keeps a copy of the example in this browser.
    await page.goto(`${BASE}?example=marta&editor&mute`);
    await page.waitForFunction(() => globalThis.simEditor?.dock.value, null, { timeout: 20000 });
    const id = await page.evaluate(() => globalThis.simEditor.store.project.value.id);
    await page.goto(`${BASE}?example=marta`);
    // Playing it here is on the card itself (B4, 2026-12-28).
    await page.locator('.sim-card-play').first().click();
    await page.waitForURL(new RegExp(`\\?play&project=${id}$`));
    await page.goto(`${page.url()}&mute`);
    await page.getByRole('heading', { name: 'Reproducir en este dispositivo' }).waitFor({ timeout: 20000 });
    assert.deepEqual(await page.getByLabel('Escena').locator('option').allInnerTexts(), ['Escena 1']);
    await toReady(page, 'Portátil de Marta');
    await page.getByRole('button', { name: 'Entrar en simulación' }).click();
    await page.waitForFunction(() => globalThis.simHost?.frame.value?.state.clock.running === true, null, { timeout: 20000 });
    step('solo: laptop entered, clock running by itself', await page.evaluate(() => ({ scene: globalThis.simHost.ctx.scene.id, device: globalThis.simHost.ctx.device.id })));
    assert.deepEqual(errors, []);
    console.log('  solo: no errors');
  } finally {
    await browser.close();
  }
}

/** A Y4M video of one still frame: the QR, black on white, centred. */
function qrVideo(text, path) {
  const bits = encodeQR(text, 'raw', { ecc: 'medium', border: 4 });
  const W = 640;
  const H = 480;
  const scale = Math.floor(440 / bits.length);
  const size = bits.length * scale;
  const ox = (W - size) >> 1;
  const oy = (H - size) >> 1;
  const y = Buffer.alloc(W * H, 235);
  for (let r = 0; r < size; r++)
    for (let c = 0; c < size; c++) if (bits[Math.floor(r / scale)][Math.floor(c / scale)]) y[(oy + r) * W + ox + c] = 16;
  const uv = Buffer.alloc((W * H) / 2, 128);
  const frame = Buffer.concat([Buffer.from('FRAME\n'), y, uv]);
  writeFileSync(path, Buffer.concat([Buffer.from(`YUV4MPEG2 W${W} H${H} F30:1 Ip A1:1 C420jpeg\n`), frame, frame]));
}

async function camera() {
  const errors = [];
  const dir = mkdtempSync(join(tmpdir(), 'sim-qr-'));
  const a = await launch.chrome();
  let b = null;
  try {
    const central = await openCentral(a, errors);
    const offer = await offerOf(central.dialog);
    const video = join(dir, 'offer.y4m');
    qrVideo(`${BASE}?join#${offer}`, video);
    b = await launch.chrome(['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-video-capture=${video}`]);
    const ctx = await b.newContext({ locale: 'es-ES', permissions: ['camera'] });
    const joiner = await ctx.newPage();
    watch(joiner, errors, 'joiner');
    await joiner.goto(`${BASE}?join`);
    await joiner.getByRole('button', { name: 'Leer QR' }).click();
    // The QR read, the role still to choose.
    await joiner.getByRole('button', { name: 'Como actor' }).click({ timeout: 20000 });
    const r = await answerBack(central, joiner, 'actor');
    step('camera: the offer QR read from a fake camera, actor paired', { row: r.row });
    assert.deepEqual(errors, []);
    console.log('  camera: no errors');
  } finally {
    await a.close();
    if (b) await b.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Dialogs opened from a menu that exists in one layout only (Proyecto on the PC,
 * Más on a phone, "+ Dispositivo") outlive a resize across the 768 px line,
 * with what is typed in them; Más closes when an item is picked; focus goes
 * back to the way in that the layout shown now has.
 */
async function resize(name) {
  const browser = await launch[name]();
  const errors = [];
  try {
    const page = await (await browser.newContext({ locale: 'es-ES', viewport: { width: 1280, height: 800 } })).newPage();
    watch(page, errors, 'editor');
    await page.goto(`${BASE}?example=marta&editor&mute`);
    await page.waitForFunction(() => globalThis.simEditor?.dock.value && document.querySelector('.dv-tab') !== null, null, { timeout: 20000 });
    // Each waits until the editor has redrawn in that layout, not only until the window has its size.
    const wide = () => page.setViewportSize({ width: 1280, height: 800 }).then(() => page.locator('.sim-phone').waitFor({ state: 'detached', timeout: 5000 }));
    const narrow = () => page.setViewportSize({ width: 400, height: 800 }).then(() => page.locator('.sim-phone').waitFor({ timeout: 5000 }));
    const focusedEntry = (text) =>
      page
        .waitForFunction((x) => document.activeElement?.hasAttribute('data-project-entry') && document.activeElement.textContent === x, text, { timeout: 2000 })
        .then(() => text, () => page.evaluate(() => document.activeElement?.outerHTML.slice(0, 80) ?? null));

    // Emparejar from Proyecto, half an answer typed, across the line and back.
    await page.getByRole('button', { name: 'Proyecto', exact: true }).click();
    await page.locator('.sim-project-menu').getByRole('button', { name: 'Dispositivos…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Dispositivos' });
    const offer = await dialog.locator('.sim-pair-offer output[data-code]').getAttribute('data-code', { timeout: 10000 });
    const field = dialog.getByRole('textbox', { name: 'Código del dispositivo' });
    await field.fill('1aHALF');
    for (const [label, go] of [['phone', narrow], ['wide', wide]]) {
      await go();
      assert.ok(await dialog.isVisible(), `dialog open (${label})`);
      assert.equal(await dialog.locator('.sim-pair-offer output[data-code]').getAttribute('data-code'), offer, `same offer (${label})`);
      assert.equal(await field.inputValue(), '1aHALF', `answer kept (${label})`);
    }
    await dialog.getByRole('button', { name: 'Cerrar', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    assert.equal(await focusedEntry('Proyecto'), 'Proyecto', 'focus back on Proyecto');
    step('Emparejar outlives PC → phone → PC with its offer and the half-typed answer; focus back on Proyecto', { offer: offer.length });

    // Opened on the phone, from Más: Más closes; the dialog survives to the wide layout and back; focus on Más.
    await narrow();
    await page.locator('.sim-phone-nav').getByRole('button', { name: 'Más' }).click();
    await page.locator('.sim-more').getByRole('menuitem', { name: 'Dispositivos…' }).click();
    await dialog.waitFor();
    assert.equal(await page.locator('.sim-more').count(), 0, 'Más closed behind the dialog');
    await field.fill('1aPHONE');
    await wide();
    assert.ok(await dialog.isVisible(), 'dialog open (wide)');
    await narrow();
    assert.equal(await field.inputValue(), '1aPHONE', 'answer kept from the phone layout');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    assert.equal(await focusedEntry('Más'), 'Más', 'focus back on Más');
    step('from Más: Más closes, the dialog outlives phone → PC → phone; focus back on Más');

    // "+ Dispositivo" exists in the wide layout only; its dialog stays, and focus falls back to the scene menu.
    await wide();
    await page.locator('.sim-add-device-button').click();
    const add = page.getByRole('dialog', { name: 'Añadir dispositivo' });
    const name = add.getByRole('textbox').first();
    await name.fill('Tableta de prueba');
    await narrow();
    assert.ok(await add.isVisible(), 'add device open (phone)');
    assert.equal(await name.inputValue(), 'Tableta de prueba', 'device name kept');
    await page.keyboard.press('Escape');
    await add.waitFor({ state: 'detached' });
    await page.waitForFunction(() => document.activeElement?.classList.contains('sim-scene-button'), null, { timeout: 2000 });
    step('+ Dispositivo outlives PC → phone; focus falls back to the scene menu');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}

const runs = process.argv.slice(2);
const all = ['chrome-chrome', 'firefox-firefox', 'chrome-firefox', 'firefox-chrome', 'camera', 'assign', 'send', 'solo', 'operator', 'survive', 'remote', 'takeover', 'takeover-clean', 'takeover-cascade', 'takeover-firefox', 'repair', 'nocamera', 'resize-chrome', 'resize-firefox', 'notice-contacted', 'notice-gone', 'notice-isolated', 'notice-retry', 'rejoin-chrome', 'rejoin-firefox', 'rejoin-fallback', 'rejoin-takeover', 'cutout', 'wakelock'];
let failed = false;
for (const run of runs.length ? runs : all) {
  console.log(run);
  try {
    if (run === 'camera') await camera();
    else if (run === 'assign') await assign();
    else if (run === 'send') await send();
    else if (run === 'solo') await solo();
    else if (run === 'operator') await operator();
    else if (run === 'survive') await survive();
    else if (run === 'remote') await remote();
    else if (run.startsWith('takeover')) await takeover(run.split('-')[1]);
    else if (run === 'repair') await rePair();
    else if (run === 'nocamera') await noCamera();
    else if (run.startsWith('resize')) await resize(run.split('-')[1]);
    else if (run.startsWith('notice')) await notices(run.split('-')[1]);
    else if (run === 'rejoin-takeover') await rejoinAfterTakeover();
    else if (run === 'cutout') await cutout();
    else if (run === 'wakelock') await wakeLock();
    else if (run.startsWith('rejoin')) await rejoin(run.split('-')[1]);
    else await pair(...run.split('-'));
  } catch (e) {
    failed = true;
    console.error(`  ${run}: FAILED`, e);
  }
}
process.exit(failed ? 1 : 0);
