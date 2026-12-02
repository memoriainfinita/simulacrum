// SPDX-License-Identifier: GPL-3.0-or-later
// Pairing (board F, block 12): a central (the editor) and a device that joins,
// in two browsers of this PC, over WebRTC without servers. The offer goes in
// the join address, the answer is pasted back; both see each other with
// their names, roles and round trip. Same browser and crossed (Chrome and
// Firefox). Wrong codes are refused with their reason. In Chrome, the QR is
// also read through a fake camera that shows the central's offer. Needs the
// dev server.
//   node packages/app/e2e/pair.e2e.mjs [chrome-chrome|firefox-firefox|chrome-firefox|firefox-chrome|camera|assign ...]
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
    await a.locator('.sim-choices').waitFor({ timeout: 10000 });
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
const all = ['chrome-chrome', 'firefox-firefox', 'chrome-firefox', 'firefox-chrome', 'camera', 'assign'];
let failed = false;
for (const run of runs.length ? runs : all) {
  console.log(run);
  try {
    if (run === 'camera') await camera();
    else if (run === 'assign') await assign();
    else await pair(...run.split('-'));
  } catch (e) {
    failed = true;
    console.error(`  ${run}: FAILED`, e);
  }
}
process.exit(failed ? 1 : 0);
