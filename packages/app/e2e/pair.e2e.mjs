// SPDX-License-Identifier: GPL-3.0-or-later
// Pairing (board F, block 12): a central (the editor) and a device that joins,
// in two browsers of this PC, over WebRTC without servers. The offer goes in
// the join address, the answer is pasted back; both see each other with
// their names, roles and round trip. Same browser and crossed (Chrome and
// Firefox). Wrong codes are refused with their reason. In Chrome, the QR is
// also read through a fake camera that shows the central's offer. Needs the
// dev server.
//   node packages/app/e2e/pair.e2e.mjs [chrome-chrome|firefox-firefox|chrome-firefox|firefox-chrome|camera|assign|send|solo|operator ...]
import { chromium, firefox } from 'playwright-core';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import encodeQR from 'qr';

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
  page.on('console', (m) => m.type() === 'error' && errors.push(`${who}: ${m.text()}`));
}

/** The central: the editor with the example, and the pairing dialog open. */
async function openCentral(browser, errors) {
  const page = await (await browser.newContext({ locale: 'es-ES' })).newPage();
  watch(page, errors, 'central');
  await page.goto(`${BASE}?editor&mute`);
  await page.waitForFunction(() => globalThis.simEditor?.dock.value && document.querySelector('.dv-tab') !== null, null, { timeout: 20000 });
  await page.getByRole('button', { name: 'Proyecto', exact: true }).click();
  await page.locator('.sim-project-menu').getByRole('button', { name: 'Emparejar dispositivos…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Emparejar dispositivos' });
  await dialog.locator('.sim-pair-offer output[data-code]').waitFor({ timeout: 10000 });
  return { page, dialog };
}

const offerOf = async (dialog) => dialog.locator('.sim-pair-offer output').getAttribute('data-code');

async function answerBack(central, joiner, role) {
  const code = await joiner.locator('.sim-join-answer output[data-code]').getAttribute('data-code', { timeout: 10000 });
  assert.match(code, /^1a[A-Za-z0-9_-]+$/, 'an answer code');
  await central.dialog.getByLabel('Código del dispositivo').fill(code);
  await central.dialog.getByRole('button', { name: 'Conectar' }).click();
  const row = central.dialog.locator('.sim-peer[data-state="open"]').filter({ hasText: role });
  await row.locator('.sim-mono').filter({ hasText: / ms$/ }).waitFor({ timeout: 20000 });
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
    await central.dialog.locator('.sim-peer[data-state="open"] .sim-peer-plays', { hasText: 'Portátil de Marta' }).waitFor({ timeout: 10000 });
    const checks = await joiner.locator('.sim-check-row').evaluateAll((rows) => rows.map((r) => `${r.dataset.check}:${r.dataset.state}`));
    assert.deepEqual(
      checks.map((c) => c.split(':')[0]),
      ['fullscreen', 'inputLock', 'noSleep', 'fit', 'sound', 'storage', 'calibration', 'offline', 'installed'],
    );
    // Firefox has no Keyboard Lock.
    assert.ok(checks.includes(joinerName === 'firefox' ? 'inputLock:na' : 'inputLock:todo'), checks.join(' '));
    step('device chosen, PC checks', { checks: checks.join(' ') });

    // 2. A new offer is on screen at once; another device pastes it in Inicio and joins as operator.
    await central.dialog.locator('.sim-pair-offer output[data-code]').filter({ hasNotText: offer }).waitFor({ timeout: 10000 });
    const second = await offerOf(central.dialog);
    assert.notEqual(second, offer, 'a fresh offer for the next device');
    const other = await (await b.newContext({ locale: 'es-ES' })).newPage();
    watch(other, errors, 'operator');
    await other.goto(BASE);
    const card = other.locator('.sim-join-card');
    await card.getByLabel('Código de la oferta').fill(`${BASE}?join#${second}`);
    await card.getByLabel('Código de la oferta').press('Tab');
    await card.getByRole('button', { name: 'Como operador' }).click();
    await other.waitForURL(/\?join&as=operator/);
    const op = await answerBack(central, other, 'operador');
    step('Inicio: offer pasted, joined as operator', { row: op.row });
    assert.equal(await central.dialog.locator('.sim-peer[data-state="open"]').count(), 2, 'two devices in the list');

    // 3. Wrong codes, with their reasons: the offer itself as an answer, and text that is not a code.
    const third = await offerOf(central.dialog);
    await central.dialog.getByLabel('Código del dispositivo').fill(third);
    await central.dialog.getByRole('button', { name: 'Conectar' }).click();
    await central.dialog.getByRole('alert').filter({ hasText: 'Es una oferta, no una respuesta' }).waitFor();
    await central.dialog.getByLabel('Código del dispositivo').fill('hola');
    await central.dialog.getByRole('button', { name: 'Conectar' }).click();
    await central.dialog.getByRole('alert').filter({ hasText: 'no es de simulacrum' }).waitFor();
    const wrong = await (await b.newContext({ locale: 'es-ES' })).newPage();
    await wrong.goto(`${BASE}?join&as=actor#${first.code}`);
    await wrong.getByRole('alert').filter({ hasText: 'Es una respuesta' }).waitFor();
    step('wrong codes refused with their reason');

    // 4. The device that joined loses the central when its page closes.
    assert.deepEqual(errors, [], 'no errors while paired');
    await central.page.close();
    await joiner.getByRole('alert').filter({ hasText: 'Se perdió la conexión' }).waitFor({ timeout: 30000 });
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
  const before = await central.dialog.locator('.sim-peer[data-state="open"]').count();
  await central.dialog.getByLabel('Código del dispositivo').fill(code);
  await central.dialog.getByRole('button', { name: 'Conectar' }).click();
  await central.page.waitForFunction((n) => document.querySelectorAll('.sim-peer[data-state="open"]').length > n, before, { timeout: 20000 });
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
    assert.equal(await a.locator('[data-check="calibration"] button').isDisabled(), true, 'calibration comes later');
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
    await central.dialog.locator('.sim-peer-plays', { hasText: 'Móvil de Ana' }).waitFor({ timeout: 10000 });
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
    await central.dialog.locator('.sim-peer[data-state="open"] .sim-peer-plays', { hasText: 'Móvil de Ana' }).waitFor({ timeout: 10000 });
    assert.equal(await central.dialog.locator('.sim-peer-plays').count(), 1);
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
 * "Enviar a dispositivos" (L) and the active scene (BB) in Chrome: two actors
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
    await central.page.locator('.sim-project-menu').getByRole('button', { name: 'Enviar a dispositivos…' }).click();
    const dialog = central.page.getByRole('dialog', { name: 'Enviar a dispositivos' });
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
    await laptop.getByRole('button', { name: 'Entrar en simulación' }).click();
    await laptop.waitForFunction(() => globalThis.simHost?.ctx.device.id === 'dev-laptop', null, { timeout: 20000 });
    step('both entered scene 1');

    // A new scene with the phone only: before it is sent, activating warns.
    await central.page.locator('.sim-scene-button').click();
    await central.page.getByRole('button', { name: 'Nueva escena' }).click();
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
    const sendTwo = central.page.getByRole('dialog', { name: 'Enviar a dispositivos' });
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
    const central = await openCentral(browser, errors);
    const phone = await joinAsActor(browser, central, errors, 'phone');
    await toReady(phone, 'Móvil de Ana');
    await central.page.keyboard.press('Escape');
    const c = central.page;

    await c.getByRole('button', { name: 'Proyecto', exact: true }).click();
    await c.locator('.sim-project-menu').getByRole('button', { name: 'Enviar a dispositivos…' }).click();
    const dialog = c.getByRole('dialog', { name: 'Enviar a dispositivos' });
    await dialog.locator('.sim-send-row').first().waitFor();
    await dialog.getByRole('button', { name: 'Enviar a todos' }).click();
    await c.waitForFunction(() => document.querySelector('.sim-send-row[data-device="dev-phone"]')?.dataset.chip === 'current', null, { timeout: 60000 });
    await dialog.getByRole('button', { name: 'Cerrar' }).click();
    await c.locator('.sim-scene-button').click();
    await c.locator('.sim-active-row[data-scene="scene-1"]').getByRole('button', { name: 'Activar' }).click();
    // The laptop is not there: it keeps simulating in its preview.
    await c.getByRole('alertdialog').getByRole('button', { name: 'Activar igualmente' }).click();
    await c.locator('.sim-active-row[data-scene="scene-1"][data-active]').waitFor();
    await c.keyboard.press('Escape');
    await c.getByRole('button', { name: 'Paneles' }).click();
    await c.getByRole('dialog').getByRole('radio', { name: 'Operador' }).check();
    await c.keyboard.press('Escape');
    const panel = c.locator('.sim-operator');
    const phoneRow = panel.locator('.sim-op-row[data-device="dev-phone"]');
    await phoneRow.filter({ hasText: 'Conectado · Listo' }).waitFor({ timeout: 10000 });
    assert.match(await panel.locator('.sim-op-row[data-device="dev-laptop"]').innerText(), /Sin conexión · Sigue su flujo/);
    step('panel: phone ready, laptop not connected');

    // Activar from the panel: the phone enters, its preview becomes its replica.
    await phoneRow.click();
    await panel.locator('[data-detail="dev-phone"]').getByRole('button', { name: 'Entrar en simulación' }).click();
    await phone.waitForFunction(() => globalThis.simHost?.frame.value != null, null, { timeout: 20000 });
    await phoneRow.filter({ hasText: 'En simulación · Bloqueo' }).waitFor({ timeout: 10000 });
    await c.locator('.sim-preview[data-preview="dev-phone"][data-live]').waitFor({ timeout: 10000 });
    assert.match(await phoneRow.locator('[data-latency]').innerText(), /^\d+ ms$/);
    step('entered from the panel; replica in the stage');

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
    await detail.locator('[data-variable="v-count"]').fill('7');
    await detail.locator('[data-variable="v-count"]').press('Enter');
    await phone.waitForFunction(() => globalThis.simHost.state.vars.values['v-count'] === 7, null, { timeout: 3000 });
    const laptopCount = await c.evaluate(() => globalThis.simEditor.ctx.rehearsal.hosts.value.get('dev-laptop').state.vars.values['v-count']);
    assert.equal(laptopCount, 7, 'the preview of the laptop too');
    step('Colgar and intentos = 7 reached the phone');

    // Parar, then Reiniciar and Iniciar: a new attempt.
    await bar.getByRole('button', { name: 'Parar', exact: true }).click();
    await phone.waitForFunction(() => !globalThis.simHost.state.clock.running, null, { timeout: 3000 });
    const [stoppedD, stoppedC] = await Promise.all([deviceSceneUs(phone), c.evaluate(() => globalThis.simEditor.ctx.rehearsal.sceneNow())]);
    step('paused, device minus central (ms)', Math.round((stoppedD - stoppedC) / 1000));
    assert.ok(Math.abs(stoppedD - stoppedC) < 150_000);
    // The phone's log reaches the central before the attempt ends (it writes every 2 s).
    await c.waitForTimeout(2500);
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
        return text ? { headers: text.split('\n').filter((l) => l.includes('"mode"')).length, first: JSON.parse(text.split('\n')[0]) } : null;
      },
      [run1],
    );
    assert.ok(header, 'the phone log is stored');
    assert.equal(header.first.mode, 'simulation', 'marked Dispositivo');
    assert.equal(header.headers, 1, 'one header');
    step('the phone log of attempt', run1);

    // Salir: back to Listo; its preview simulates it again.
    await detail.getByRole('button', { name: 'Salir de la simulación' }).click();
    await phone.getByRole('button', { name: 'Entrar en simulación' }).waitFor({ timeout: 10000 });
    await c.waitForFunction(() => !document.querySelector('.sim-preview[data-preview="dev-phone"][data-live]'), null, { timeout: 5000 });
    await phoneRow.filter({ hasText: 'Conectado · Listo' }).waitFor({ timeout: 5000 });
    step('left from the panel: back to Listo');
    assert.deepEqual(errors, []);
    console.log('  operator: no errors');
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
    await page.goto(`${BASE}?editor&mute`);
    await page.waitForFunction(() => globalThis.simEditor?.dock.value, null, { timeout: 20000 });
    const id = await page.evaluate(() => globalThis.simEditor.store.project.value.id);
    await page.goto(BASE);
    await page.locator('.sim-card-menu-button').first().click();
    await page.getByRole('menuitem', { name: 'Reproducir aquí…' }).click();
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

const runs = process.argv.slice(2);
const all = ['chrome-chrome', 'firefox-firefox', 'chrome-firefox', 'firefox-chrome', 'camera', 'assign', 'send', 'solo', 'operator'];
let failed = false;
for (const run of runs.length ? runs : all) {
  console.log(run);
  try {
    if (run === 'camera') await camera();
    else if (run === 'assign') await assign();
    else if (run === 'send') await send();
    else if (run === 'solo') await solo();
    else if (run === 'operator') await operator();
    else await pair(...run.split('-'));
  } catch (e) {
    failed = true;
    console.error(`  ${run}: FAILED`, e);
  }
}
process.exit(failed ? 1 : 0);
