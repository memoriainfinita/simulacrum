// SPDX-License-Identifier: GPL-3.0-or-later
// Pairing (board F, block 12): a central (the editor) and a device that joins,
// in two browsers of this PC, over WebRTC without servers. The offer goes in
// the join address, the answer is pasted back; both see each other with
// their names, roles and round trip. Same browser and crossed (Chrome and
// Firefox). Wrong codes are refused with their reason. In Chrome, the QR is
// also read through a fake camera that shows the central's offer. Needs the
// dev server.
//   node packages/app/e2e/pair.e2e.mjs [chrome-chrome|firefox-firefox|chrome-firefox|firefox-chrome|camera ...]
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
const all = ['chrome-chrome', 'firefox-firefox', 'chrome-firefox', 'firefox-chrome', 'camera'];
let failed = false;
for (const run of runs.length ? runs : all) {
  console.log(run);
  try {
    if (run === 'camera') await camera();
    else await pair(...run.split('-'));
  } catch (e) {
    failed = true;
    console.error(`  ${run}: FAILED`, e);
  }
}
process.exit(failed ? 1 : 0);
