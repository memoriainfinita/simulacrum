// SPDX-License-Identifier: GPL-3.0-or-later
// Browser test of the media library and the scene's variables, messages and
// commands (block 6), in Chrome and Firefox, silent. Needs the dev server
// (pnpm --dir packages/app dev).
//   node packages/app/e2e/data.e2e.mjs [chrome|firefox ...]
import { chromium, firefox } from 'playwright-core';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isError } from './console.mjs';

const BASE = process.env.SIM_URL ?? 'http://localhost:5181/';
const EDITOR = `${BASE}?example=marta&editor&mute`;
const HERE = dirname(fileURLToPath(import.meta.url));

function firefoxPath() {
  if (process.env.FIREFOX_PATH) return process.env.FIREFOX_PATH;
  const root = join(process.env.LOCALAPPDATA ?? '', 'ms-playwright');
  if (!existsSync(root)) return undefined;
  const dir = readdirSync(root).filter((d) => d.startsWith('firefox-')).sort().pop();
  return dir ? join(root, dir, 'firefox', 'firefox.exe') : undefined;
}

const BROWSERS = {
  chrome: () => chromium.launch({ channel: 'chrome', args: ['--mute-audio'] }),
  firefox: () => firefox.launch({ executablePath: firefoxPath(), firefoxUserPrefs: { 'media.volume_scale': '0.0' } }),
};

// ---------------------------------------------------------------- files to import

/** A second of a quiet sine as 16-bit mono WAV. */
function wav() {
  const rate = 8000;
  const n = rate;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin((i / rate) * 2 * Math.PI * 440) * 3000 * (i / n)), 44 + i * 2);
  return buf;
}

/** A TrueType font that ships with Playwright (MIT), so the test needs no font of its own. */
function font() {
  const root = dirname(createRequire(join(HERE, 'x.js')).resolve('playwright-core/package.json'));
  const dir = join(root, 'lib', 'vite', 'recorder', 'assets');
  const name = readdirSync(dir).find((f) => f.endsWith('.ttf'));
  assert.ok(name, 'a ttf in playwright-core');
  return readFileSync(join(dir, name));
}

/** A PNG of one colour, drawn by the page. */
const png = (page, color, w, h) =>
  page.evaluate(
    async ([color, w, h]) => {
      const c = new OffscreenCanvas(w, h);
      const g = c.getContext('2d');
      g.fillStyle = color;
      g.fillRect(0, 0, w, h);
      const bytes = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
      return btoa(String.fromCharCode(...bytes));
    },
    [color, w, h],
  ).then((b) => Buffer.from(b, 'base64'));

/**
 * Two seconds of WebM recorded with MediaRecorder, as a browser records a
 * screen or a camera. Shorter, Chrome's encoder has not started and the file
 * is only its header.
 */
const recording = (page) =>
  page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 48;
    document.body.append(c);
    const g = c.getContext('2d');
    const rec = new MediaRecorder(c.captureStream(30), { mimeType: 'video/webm' });
    const parts = [];
    rec.ondataavailable = (e) => e.data.size > 0 && parts.push(e.data);
    const done = new Promise((r) => (rec.onstop = r));
    rec.start();
    const t0 = performance.now();
    for (let i = 0; performance.now() - t0 < 2000; i++) {
      g.fillStyle = `hsl(${i * 36} 80% 50%)`;
      g.fillRect(0, 0, 64, 48);
      await new Promise((r) => requestAnimationFrame(r));
    }
    rec.stop();
    await done;
    c.remove();
    const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }).then((b) => Buffer.from(b, 'base64'));

// ---------------------------------------------------------------- helpers

const ready = (page) => page.waitForFunction(() => globalThis.simEditor?.dock.value && document.querySelector('.dv-tab') !== null, null, { timeout: 10000 });
const tab = (page, name) => page.locator('.dv-tab', { hasText: name }).first();
const project = (page) => page.evaluate(() => globalThis.simEditor.store.project.value);
const labels = (page) => page.evaluate(() => globalThis.simEditor.store.history.value.done.map((s) => s.label.code));
const opfs = (page) =>
  page.evaluate(async () => {
    const out = [];
    const walk = async (dir, prefix) => {
      for await (const [name, h] of dir.entries()) {
        if (h.kind === 'directory') await walk(h, `${prefix}${name}/`);
        else out.push(`${prefix}${name}`);
      }
    };
    const id = globalThis.simEditor.store.project.value.id;
    const root = await navigator.storage.getDirectory();
    await walk(await (await root.getDirectoryHandle('projects')).getDirectoryHandle(id), '');
    return out.sort();
  });

/** Waits for a file of the project to be written: caches are written a moment after what they cache is drawn. */
async function written(page, path, message) {
  for (let i = 0; i < 50; i++) {
    if ((await opfs(page)).includes(path)) return;
    await page.waitForTimeout(200);
  }
  assert.fail(message);
}

async function run(name) {
  const browser = await BROWSERS[name]();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'es-ES' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => isError(m) && errors.push(m.text()));
  const step = (label) => console.log(`  ${name}: ${label}`);
  try {
    await page.goto(EDITOR);
    await ready(page);
    // The editing layout has the Media and Variables panels.
    await page.getByRole('button', { name: 'Paneles' }).click();
    await page.getByRole('dialog').getByRole('radio', { name: 'Edición' }).check();
    await page.keyboard.press('Escape');
    await tab(page, 'Medios').click();
    const media = page.locator('.sim-media');
    const card = (id) => media.locator(`[data-media="${id}"]`);
    const inspector = page.locator('.sim-inspector');

    // The example's files were copied into this browser on the first open.
    await page.waitForFunction(() => document.querySelectorAll('.sim-media [data-media]').length === 4);
    await page.waitForFunction(async () => (await globalThis.simEditor.files.list('assets')).length === 4, null, { timeout: 10000 });
    await page.waitForFunction(() => document.querySelectorAll('.sim-media .sim-waveform rect').length > 20, null, { timeout: 10000 });
    await written(page, 'cache/assets/tono.ogg.peaks', 'waveform cached');
    assert.equal(await card('m-clip').locator('.sim-media-unused').count(), 1, 'the unused video is marked');
    assert.equal(await media.locator('[data-filter="unused"] .sim-media-count').textContent(), '1');
    step('example media copied, waveforms cached, unused one marked');

    // A batch: an image, a sound, a font, a recording, a file of another format and an image that is not one.
    const red = await png(page, '#c33', 40, 30);
    const webm = await recording(page);
    await media.locator('input[data-import]').setInputFiles([
      { name: 'rojo.png', mimeType: 'image/png', buffer: red },
      { name: 'pitido.wav', mimeType: 'audio/wav', buffer: wav() },
      { name: 'letra.ttf', mimeType: 'font/ttf', buffer: font() },
      { name: 'grabacion.webm', mimeType: 'video/webm', buffer: webm },
      { name: 'notas.txt', mimeType: 'text/plain', buffer: Buffer.from('hola') },
      { name: 'roto.png', mimeType: 'image/png', buffer: Buffer.from('not a png at all') },
    ]);
    const report = media.locator('.sim-media-report');
    await report.waitFor();
    const lines = await report.locator('li').allTextContents();
    assert.equal(lines[0], '4 medios importados', lines.join(' | '));
    assert.ok(lines.includes('notas.txt: formato no admitido'), lines.join(' | '));
    assert.ok(lines.includes('roto.png: este navegador no lo puede abrir'), lines.join(' | '));
    let p = await project(page);
    const added = Object.fromEntries(p.media.slice(4).map((m) => [m.name, m]));
    assert.deepEqual(Object.keys(added).sort(), ['grabacion', 'letra', 'pitido', 'rojo']);
    assert.equal(added.rojo.kind, 'image');
    assert.deepEqual([added.rojo.width, added.rojo.height], [40, 30]);
    assert.equal(added.rojo.bytes, red.length);
    assert.match(added.rojo.hash, /^[0-9a-f]{64}$/);
    assert.equal(added.pitido.kind, 'sound');
    assert.ok(Math.abs(added.pitido.durationUs - 1_000_000) < 20_000, `wav duration ${added.pitido.durationUs}`);
    assert.equal(added.letra.kind, 'font');
    assert.equal(added.grabacion.kind, 'video');
    // A recording with no duration in its header: either the end was found, or the report says so.
    if (added.grabacion.durationUs === undefined) assert.ok(lines.includes('grabacion.webm: sin duración legible, su final no se programa'), lines.join(' | '));
    else assert.ok(added.grabacion.durationUs > 300_000, `recording duration ${added.grabacion.durationUs}`);
    assert.deepEqual(await labels(page), ['addMedia'], 'the batch is one step');
    const stored = await opfs(page);
    for (const m of Object.values(added)) assert.ok(stored.includes(m.file), `${m.file} in OPFS`);
    await written(page, `cache/${added.grabacion.file}.thumb`, 'video frame cached');
    await written(page, `cache/${added.pitido.file}.peaks`, 'waveform cached');
    // The last one added is selected and shown in the Inspector.
    await inspector.locator('[data-inspector="media"]').waitFor();
    step(`batch imported in one step, two refused (${added.grabacion.durationUs === undefined ? 'recording without duration' : 'recording duration found'})`);

    // The same picture again is not imported twice.
    await media.locator('input[data-import]').setInputFiles([{ name: 'otra vez.png', mimeType: 'image/png', buffer: red }]);
    await report.locator('li', { hasText: 'otra vez.png ya está en la biblioteca como rojo' }).waitFor();
    assert.equal((await project(page)).media.length, 8);
    assert.equal(await page.evaluate(() => globalThis.simEditor.store.selection.value?.mediaId), added.rojo.id, 'the one already there is selected');
    step('a duplicate is reported and the one there selected');

    // Filters and search.
    await media.locator('[data-filter="sound"]').click();
    assert.equal(await media.locator('[data-media]').count(), 3);
    await media.locator('[data-filter="font"]').click();
    assert.equal(await media.locator('[data-media]').count(), 1);
    await media.locator('[data-filter="unused"]').click();
    assert.equal(await media.locator('[data-media]').count(), 5);
    await media.locator('[data-filter="all"]').click();
    await media.getByRole('searchbox', { name: 'Buscar medio' }).fill('RO');
    assert.deepEqual(await media.locator('[data-media] .sim-media-name > span:first-child').allTextContents(), ['rojo']);
    await media.getByRole('searchbox', { name: 'Buscar medio' }).fill('zzz');
    await media.getByText('Ningún medio coincide').waitFor();
    await media.getByRole('searchbox', { name: 'Buscar medio' }).fill('');
    step('filters by kind and unused, search');

    // Keyboard on the grid: arrows move the selection.
    await card('m-ring').click();
    await card('m-ring').press('ArrowRight');
    await page.waitForFunction(() => globalThis.simEditor.store.selection.value?.mediaId === 'm-ping');
    await page.keyboard.press('End');
    await page.waitForFunction((id) => globalThis.simEditor.store.selection.value?.mediaId === id, added.grabacion.id);
    await page.keyboard.press('Home');
    await page.waitForFunction(() => globalThis.simEditor.store.selection.value?.mediaId === 'm-ring');
    step('arrows, Home and End across the cards');

    // Rename in the Inspector: one step; a name taken is refused.
    await card(added.rojo.id).click();
    const nameField = inspector.getByLabel('Nombre');
    await nameField.fill('fondo rojo');
    await nameField.press('Tab');
    assert.equal((await project(page)).media.find((m) => m.id === added.rojo.id).name, 'fondo rojo');
    step('a medium renamed in the Inspector');

    // Replace: a new file, the old one kept for undo.
    const blue = await png(page, '#33c', 80, 60);
    const oldFile = added.rojo.file;
    await inspector.locator('input[data-replace]').setInputFiles([{ name: 'azul.png', mimeType: 'image/png', buffer: blue }]);
    await page.waitForFunction((id) => globalThis.simEditor.store.project.value.media.find((m) => m.id === id)?.width === 80, added.rojo.id);
    p = await project(page);
    const replaced = p.media.find((m) => m.id === added.rojo.id);
    assert.notEqual(replaced.file, oldFile);
    assert.equal(replaced.name, 'fondo rojo', 'the name stays');
    assert.ok((await opfs(page)).includes(oldFile), 'old file kept');
    // A replacement of another kind is refused.
    await inspector.locator('input[data-replace]').setInputFiles([{ name: 'pitido.wav', mimeType: 'audio/wav', buffer: wav() }]);
    await page.getByText(/pitido\.wav: no es del tipo/).waitFor();
    assert.equal((await project(page)).media.find((m) => m.id === added.rojo.id).file, replaced.file);
    await page.locator('body').press('Control+z');
    await page.waitForFunction(([id, f]) => globalThis.simEditor.store.project.value.media.find((m) => m.id === id)?.file === f, [added.rojo.id, oldFile]);
    await page.locator('body').press('Control+Shift+z');
    await page.waitForFunction(([id, f]) => globalThis.simEditor.store.project.value.media.find((m) => m.id === id)?.file === f, [added.rojo.id, replaced.file]);
    step('replace keeps the name, refuses another kind, undo and redo');

    // Delete: an unused one goes straight to the trash; a used one asks.
    await card(added.letra.id).click();
    await card(added.letra.id).press('Delete');
    await page.waitForFunction(() => globalThis.simEditor.store.project.value.trash.length === 1);
    assert.equal(await page.evaluate(() => globalThis.simEditor.store.selection.value), null, 'selection dropped');
    await card('m-ring').click();
    await card('m-ring').press('Delete');
    const ask = media.getByRole('alertdialog', { name: 'Eliminar' });
    await ask.waitFor();
    assert.match(await ask.textContent(), /Tono: Se usa \d+ ve/);
    await ask.getByRole('button', { name: 'Volver' }).click();
    await page.waitForFunction(() => document.activeElement?.dataset.media === 'm-ring');
    assert.equal((await project(page)).trash.length, 1);
    await page.locator('body').press('Control+z');
    await page.waitForFunction(() => globalThis.simEditor.store.project.value.trash.length === 0);
    await card(added.letra.id).waitFor();
    step('an unused medium deleted to the trash, a used one asks first, undo');

    // ---------------------------------------------------------------- variables
    await tab(page, 'Variables').click();
    const vars = page.locator('.sim-data');
    const row = (attr, id) => vars.locator(`[${attr}="${id}"]`);
    assert.equal(await vars.locator('[data-variable]').count(), 5, 'two of the scene and three of the system');
    assert.equal(await row('data-variable', 'system:battery').locator('td').nth(1).textContent(), '12');
    await row('data-variable', 'v-answered').getByRole('button').click();
    const varForm = inspector.locator('[data-inspector="variable"]');
    await varForm.waitFor();

    // A name taken is refused with a notice; the field keeps what was typed.
    const varName = varForm.getByLabel('Nombre');
    await varName.fill('intentos');
    await page.getByRole('alert').filter({ hasText: 'Ya hay otro con el nombre intentos' }).waitFor();
    assert.equal(await varName.getAttribute('aria-invalid'), 'true');
    await varName.fill('atendida');
    await varName.press('Tab');
    await row('data-variable', 'v-answered').getByText('atendida').waitFor();
    step('a variable name already taken is refused; renamed');

    // A new variable, made an option one, with its options edited.
    await vars.getByRole('button', { name: '+ Variable' }).click();
    await varForm.getByLabel('Nombre').waitFor();
    assert.equal(await varForm.getByLabel('Nombre').inputValue(), 'variable');
    const newId = await page.evaluate(() => globalThis.simEditor.store.selection.value.id);
    await varForm.getByLabel('Tipo').selectOption({ label: 'Opción' });
    await varForm.getByRole('textbox', { name: 'Opción 1', exact: true }).waitFor();
    await varForm.getByRole('button', { name: '+ Opción' }).click();
    await varForm.getByRole('button', { name: '+ Opción' }).click();
    await varForm.getByRole('textbox', { name: 'Opción 2', exact: true }).fill('rojo');
    await varForm.getByRole('textbox', { name: 'Opción 2', exact: true }).press('Tab');
    let def = (await project(page)).scenes[0].variables.find((v) => v.id === newId);
    assert.equal(def.type, 'option');
    assert.deepEqual(def.options, ['Opción 1', 'rojo', 'opción (2)']);
    await varForm.getByLabel('Valor inicial en cada toma').selectOption('rojo');
    await varForm.getByRole('button', { name: 'Quitar la opción rojo' }).click();
    def = (await project(page)).scenes[0].variables.find((v) => v.id === newId);
    assert.deepEqual(def.options, ['Opción 1', 'opción (2)']);
    assert.equal(def.initial, 'Opción 1', 'the initial value moves to the first option left');
    await varForm.getByRole('button', { name: 'Quitar la opción opción (2)' }).click();
    assert.ok(await varForm.getByRole('button', { name: 'Quitar la opción Opción 1' }).isDisabled(), 'the last option stays');
    // Back to a number: the default value.
    await varForm.getByLabel('Tipo').selectOption({ label: 'Número' });
    def = (await project(page)).scenes[0].variables.find((v) => v.id === newId);
    assert.deepEqual([def.type, def.initial, def.options], ['number', 0, undefined]);
    step('a variable made of options, options added, renamed and removed, back to a number');

    // A used variable asks before changing its type.
    await row('data-variable', 'v-count').getByRole('button').click();
    await varForm.getByLabel('Tipo').selectOption({ label: 'Texto' });
    const typeAsk = inspector.getByRole('alertdialog', { name: 'Cambiar el tipo' });
    await typeAsk.waitFor();
    await typeAsk.getByRole('button', { name: 'Volver' }).click();
    assert.equal((await project(page)).scenes[0].variables.find((v) => v.id === 'v-count').type, 'number');
    step('a used variable asks before its type changes');

    // The battery's starting value is the scene's.
    await row('data-variable', 'system:battery').getByRole('button').click();
    const battery = inspector.locator('[data-inspector="system-variable"]').getByLabel('Valor inicial en cada toma');
    await battery.fill('80');
    await battery.press('Tab');
    assert.equal((await project(page)).scenes[0].fiction.battery, 80);
    assert.equal(await row('data-variable', 'system:battery').locator('td').nth(1).textContent(), '80');
    await battery.fill('300');
    assert.equal((await project(page)).scenes[0].fiction.battery, 80, 'out of range is not written');
    step('battery initial value written to the scene, range kept');

    // Messages: added between the two devices, sender and receiver swap rather than meet.
    await vars.getByRole('button', { name: '+ Mensaje' }).click();
    const msgForm = inspector.locator('[data-inspector="message"]');
    await msgForm.waitFor();
    const msgId = await page.evaluate(() => globalThis.simEditor.store.selection.value.id);
    let msg = (await project(page)).scenes[0].messages.find((m) => m.id === msgId);
    assert.notEqual(msg.from, msg.to);
    await msgForm.getByLabel('De').selectOption(msg.to);
    msg = (await project(page)).scenes[0].messages.find((m) => m.id === msgId);
    assert.notEqual(msg.from, msg.to, 'swapped, not to itself');
    await msgForm.getByLabel('Nombre').fill('Leído');
    await page.getByRole('alert').filter({ hasText: 'Ya hay otro con el nombre Leído' }).waitFor();
    await msgForm.getByRole('button', { name: 'Quitar' }).click();
    await page.waitForFunction((id) => !globalThis.simEditor.store.project.value.scenes[0].messages.some((m) => m.id === id), msgId);
    step('a message added, its devices swapped, a taken name refused, removed');

    // Commands: added, renamed, removed; a used one asks.
    await vars.getByRole('button', { name: '+ Orden' }).click();
    const cmdForm = inspector.locator('[data-inspector="command"]');
    await cmdForm.getByLabel('Nombre').fill('Apagar');
    await cmdForm.getByLabel('Nombre').press('Tab');
    await row('data-command', await page.evaluate(() => globalThis.simEditor.store.selection.value.id)).getByText('Apagar').waitFor();
    await cmdForm.getByRole('button', { name: 'Quitar' }).click();
    assert.equal((await project(page)).scenes[0].commands.length, 1);
    await row('data-command', 'cmd-hangup').getByRole('button').click();
    await cmdForm.getByRole('button', { name: 'Quitar' }).click();
    await inspector.getByRole('alertdialog', { name: 'Quitar' }).getByRole('button', { name: 'Volver' }).click();
    assert.equal((await project(page)).scenes[0].commands.length, 1);
    step('a command added, renamed and removed; a used one asks');

    // Everything is kept across a reload: the project, the files, the thumbnails.
    // A file nothing points to, written now, survives the sweep (another window may be importing it);
    // a cached thumbnail of a file that is gone does not.
    await page.evaluate(async () => {
      const f = globalThis.simEditor.files;
      await f.write('assets/stray-1.png', new Blob(['x']));
      await f.write('cache/assets/gone-1.png.thumb', new Blob(['x']));
    });
    await page.waitForFunction(() => globalThis.simEditor.store.saveState.value === 'saved');
    await page.reload();
    await ready(page);
    await tab(page, 'Medios').click();
    await page.waitForFunction(() => document.querySelectorAll('.sim-media [data-media]').length === 8);
    const after = await opfs(page);
    assert.ok(after.includes('assets/stray-1.png'), 'a fresh orphan is kept');
    assert.ok(!after.includes('cache/assets/gone-1.png.thumb'), 'a stale thumbnail is swept');
    await page.waitForFunction((id) => document.querySelector(`.sim-media [data-media="${id}"] img`)?.complete, added.rojo.id, { timeout: 5000 });
    assert.ok(await page.evaluate((id) => document.querySelector(`.sim-media [data-media="${id}"] img`).naturalWidth === 80, added.rojo.id), 'the replaced picture is shown');
    p = await project(page);
    assert.equal(p.media.find((m) => m.id === added.rojo.id).name, 'fondo rojo');
    assert.equal(p.scenes[0].fiction.battery, 80);
    step('project and files kept across a reload; the sweep keeps fresh files');

    // Take logs: writes that meet keep every line, in order (2026-12-29).
    const kept = await page.evaluate(async () => {
      const { logStorage, removeLogs } = await import('/src/ports/storage.ts');
      const lines = Array.from({ length: 20 }, (_, i) => `line ${i}\n`);
      await Promise.all(lines.map((l) => logStorage.appendLog('e2e-logs', 'take-x', 0, 'dev-x', l)));
      const text = await logStorage.readLog('e2e-logs', 'take-x', 0, 'dev-x');
      await removeLogs('e2e-logs', ['take-x']);
      return text === lines.join('');
    });
    assert.equal(kept, true);
    step('twenty log writes at once keep every line');

    // Narrow panel: filters become chips.
    const direction = () => page.evaluate(() => getComputedStyle(document.querySelector('.sim-media-filters')).flexDirection);
    await page.evaluate(() => (document.querySelector('.sim-media').style.width = '900px'));
    assert.equal(await direction(), 'column');
    await page.evaluate(() => (document.querySelector('.sim-media').style.width = '420px'));
    assert.equal(await direction(), 'row');
    await page.evaluate(() => (document.querySelector('.sim-media').style.width = ''));
    step('narrow library shows filters as chips');

    assert.deepEqual(errors, []);
    step('no errors');
  } finally {
    await browser.close();
  }
}

const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(BROWSERS);
let failed = false;
for (const name of names) {
  console.log(name);
  try {
    await run(name);
  } catch (e) {
    failed = true;
    console.error(`  ${name}: FAILED`, e);
  }
}
process.exit(failed ? 1 : 0);
