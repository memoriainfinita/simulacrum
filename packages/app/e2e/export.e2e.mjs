// SPDX-License-Identifier: GPL-3.0-or-later
// Browser test of block 15, Exportación, silent: the scene sheet (board AR)
// as a tagged PDF in Chrome and Firefox, with screen thumbnails only in
// Chrome; the clean video (board T) of a recorded attempt in Chrome, decoded
// back to check its frames, duration and codecs, with no shoot layers drawn;
// and the clean video refused in Firefox. Needs the dev server.
//   node packages/app/e2e/export.e2e.mjs [chrome|firefox ...]
import { chromium, firefox } from 'playwright-core';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALL_FORMATS, BufferSource, EncodedPacketSink, Input } from 'mediabunny';
import { isError } from './console.mjs';

const BASE = process.env.SIM_URL ?? 'http://localhost:5181/';
const EDITOR = `${BASE}?example=marta&editor&mute`;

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

const CORE = `/@fs/${fileURLToPath(new URL('../../core/src/index.ts', import.meta.url)).replaceAll('\\', '/')}`;

const ready = (page) => page.waitForFunction(() => globalThis.simEditor?.dock.value && globalThis.simEditor.previews.size > 0, null, { timeout: 10000 });
const menu = async (page, item) => {
  await page.getByRole('button', { name: 'Proyecto', exact: true }).click();
  await page.locator('.sim-project-menu').getByRole('button', { name: item }).click();
};

/** What a tagged PDF must carry: the structure tree, marked content, language, embedded fonts. */
function checkPdf(buf, { figures }) {
  const text = buf.toString('latin1');
  assert.ok(text.startsWith('%PDF-'), 'a PDF');
  assert.match(text, /\/StructTreeRoot/, 'structure tree');
  assert.match(text, /\/MarkInfo \d+ 0 R/, 'mark info');
  assert.match(text, /\/Marked true/, 'marked');
  assert.match(text, /\/Lang \(es/, 'language');
  assert.match(text, /\/S \/Table/, 'tables tagged');
  assert.match(text, /\/S \/TH/, 'header cells');
  assert.match(text, /\/S \/H1/, 'heading');
  assert.match(text, /\/FontFile2/, 'fonts embedded');
  assert.match(text, /\/BaseFont \/[A-Z]{6}\+/, 'fonts subset');
  assert.match(text, /pdfuaid/, 'PDF/UA identification');
  if (figures) {
    assert.match(text, /\/S \/Figure/, 'thumbnails tagged as figures');
    assert.match(text, /\/Subtype \/Image/, 'thumbnails drawn');
  } else assert.doesNotMatch(text, /\/Subtype \/Image/, 'no thumbnails');
}

async function sheet(page, name, step) {
  await menu(page, 'Hoja de escena…');
  const dialog = page.locator('[data-sheet]');
  await dialog.waitFor();
  const preview = dialog.locator('.sim-scenesheet-paper');
  assert.equal(await preview.count(), 1, 'one scene');
  assert.ok((await preview.locator('table').count()) >= 3, 'tables in the preview');
  assert.ok(await preview.getByRole('columnheader', { name: 'Reloj' }).isVisible());
  const screens = dialog.getByRole('checkbox', { name: 'Miniaturas de las pantallas' });
  if (name === 'chrome') {
    assert.equal(await screens.isEnabled(), true);
    await screens.check();
  } else {
    assert.equal(await screens.isDisabled(), true, 'thumbnails need Chrome');
    assert.match((await dialog.locator('label.sim-check', { hasText: 'Miniaturas de las pantallas' }).getAttribute('title')) ?? '', /Chrome/);
  }
  step('sheet dialog: preview tables, thumbnails only in Chrome');

  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), dialog.locator('[data-download]').click()]);
  assert.match(download.suggestedFilename(), /^Hoja de escena · .+\.pdf$/);
  const buf = readFileSync(await download.path());
  checkPdf(buf, { figures: name === 'chrome' });
  step(`PDF ${Math.round(buf.length / 1024)} KB: tagged, fonts embedded and subset${name === 'chrome' ? ', thumbnails as figures' : ''}`);

  await dialog.getByRole('radio', { name: 'Todas' }).check({ force: true });
  assert.equal(await preview.count(), await page.evaluate(() => globalThis.simEditor.store.project.value.scenes.length));
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  if (name === 'chrome') await twoScenes(page, step);
}

/** A scene copied from the first has the same screens, by the same ids: each is drawn once in its own page. */
async function twoScenes(page, step) {
  const count = await page.evaluate(async (core) => {
    const { createScene } = await import(core);
    const { store } = globalThis.simEditor;
    const from = store.project.value.scenes[0];
    const spec = { id: 'scene-copy', name: 'Copia', locale: from.locale, fiction: from.fiction, flows: from.participants.map((p) => ({ deviceId: p.deviceId, from: { sceneId: from.id } })), firstScreenName: 'Inicio', copyVariablesFrom: from.id, copyMessagesFrom: from.id };
    const r = createScene(store.project.value, spec, store.ids);
    if (r.status !== 'ok') return JSON.stringify(r);
    store.apply(r);
    const ids = store.project.value.scenes.map((s) => s.participants.flatMap((p) => p.screens.map((x) => `${p.deviceId}/${x.id}`)));
    return { screens: ids.flat().length, shared: ids[0].filter((x) => ids.at(-1).includes(x)).length };
  }, CORE);
  assert.ok(count.shared > 0, `the copy shares its screens' ids: ${JSON.stringify(count)}`);
  await menu(page, 'Hoja de escena…');
  const dialog = page.locator('[data-sheet]');
  await dialog.getByRole('radio', { name: 'Todas' }).check({ force: true });
  await dialog.getByRole('checkbox', { name: 'Miniaturas de las pantallas' }).check();
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), dialog.locator('[data-download]').click()]);
  const figures = readFileSync(await download.path()).toString('latin1').match(/\/S \/Figure/g).length;
  assert.equal(figures, count.screens, 'one thumbnail per screen of each scene');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  await page.evaluate(() => globalThis.simEditor.store.undo());
  step(`all the scenes, one of them a copy: ${figures} thumbnails, none repeated`);
}

async function record(page) {
  const bar = page.locator('.sim-tl-bar');
  await bar.getByRole('button', { name: 'Iniciar', exact: true }).click();
  await page.waitForFunction(() => globalThis.simEditor.ctx.rehearsal.sceneNow() > 3_600_000, null, { timeout: 8000 });
  await bar.getByRole('button', { name: 'Parar', exact: true }).click();
}

async function decode(buf) {
  const input = new Input({ formats: ALL_FORMATS, source: new BufferSource(buf) });
  const video = await input.getPrimaryVideoTrack();
  const audio = await input.getPrimaryAudioTrack();
  let packets = 0;
  let keys = 0;
  let first = null;
  for await (const p of new EncodedPacketSink(video).packets()) {
    packets++;
    if (p.type === 'key') keys++;
    first ??= p.data;
  }
  return { codec: video.codec, width: video.codedWidth, height: video.codedHeight, duration: await video.computeDuration(), packets, keys, audio: audio?.codec ?? null, prores: video.codec === 'prores' ? proresHeader(first) : null };
}

/** What the encoder wrote in a ProRes frame's header: who made it, the size, the chroma and the colour tags. */
function proresHeader(data) {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const text = (at) => String.fromCharCode(...data.subarray(at, at + 4));
  return {
    id: text(4),
    vendor: text(12),
    width: v.getUint16(16),
    height: v.getUint16(18),
    chroma: data[20] >> 6,
    primaries: data[22],
    transfer: data[23],
    matrix: data[24],
  };
}

/** A looping video on the phone's lock screen, so the export seeks it frame by frame. */
async function addClip(page) {
  const ok = await page.evaluate(async (core) => {
    const { create } = await import(core);
    const { store } = globalThis.simEditor;
    const scene = store.scene.value;
    const phone = scene.participants.find((x) => x.screens.some((s) => s.id === 's-lock'));
    const r = create(store.project.value, { kind: 'screen', sceneId: scene.id, deviceId: phone.deviceId, screenId: 's-lock' }, 'element', {
      id: 'e-clip',
      type: 'video',
      mediaId: 'm-clip',
      loop: true,
      autoplay: true,
      frame: { x: 0, y: 200, w: 390, h: 220 },
      rules: [],
    });
    return r.status === 'ok' && store.apply(r);
  }, CORE);
  assert.equal(ok, true, 'clip placed');
}

async function video(page, name, step) {
  await addClip(page);
  await record(page);
  const view = page.locator('[data-export]');
  if (name !== 'chrome') {
    // Both ways in are marked unavailable, say why, and open nothing.
    await page.getByRole('button', { name: 'Proyecto', exact: true }).click();
    const item = page.locator('.sim-project-menu').getByRole('button', { name: 'Exportar vídeo limpio…' });
    assert.equal(await item.getAttribute('aria-disabled'), 'true');
    assert.match((await item.getAttribute('title')) ?? '', /Solo en Chrome/);
    await item.click({ force: true });
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Paneles', exact: true }).click();
    await page.getByLabel('Tomas', { exact: true }).click();
    await page.keyboard.press('Escape');
    const takes = page.locator('.sim-takes');
    await takes.waitFor();
    const button = takes.getByRole('button', { name: 'Vídeo limpio…' }).first();
    assert.equal(await button.getAttribute('aria-disabled'), 'true');
    assert.match((await button.getAttribute('title')) ?? '', /Solo en Chrome/);
    await button.click({ force: true });
    await page.waitForTimeout(500);
    assert.equal(await view.count(), 0, 'no export view outside Chrome');
    step('clean video: marked unavailable outside Chrome, in the menu and in Tomas');
    return;
  }
  await menu(page, 'Exportar vídeo limpio…');
  await view.waitFor();
  const take = view.getByRole('combobox', { name: 'Toma' });
  await take.waitFor();
  assert.match(await take.locator('option:checked').textContent(), /Intento 1/);
  await view.getByRole('radio', { name: 'Otra' }).check({ force: true });
  await view.getByRole('spinbutton', { name: 'Ancho' }).fill('180');
  await view.getByRole('spinbutton', { name: 'Ancho' }).press('Tab');
  await view.getByRole('radio', { name: '24' }).check({ force: true });

  assert.equal(await view.getByText('El flujo cambió').count(), 0, 'recorded after the clip was placed');
  const cases = [
    { format: 'H.264 · MP4', audio: 'AAC', codec: 'avc', audioCodec: 'aac', ext: 'mp4' },
    { format: 'VP9 · WebM', audio: 'Opus', codec: 'vp9', audioCodec: 'opus', ext: 'webm' },
    // ffmpeg.wasm, loaded the first time: every frame a key frame.
    { format: 'ProRes · MOV', audio: 'PCM', codec: 'prores', audioCodec: 'pcm-s16', ext: 'mov', allKeys: true },
    // The phone, with the looping clip on its lock screen: every frame waits for the clip's seek.
    { device: 'Móvil de Ana', format: 'H.264 · MP4', audio: 'AAC', codec: 'avc', audioCodec: 'aac', ext: 'mp4' },
  ];
  for (const c of cases) {
    if (c.device) await view.getByRole('combobox', { name: 'Dispositivo' }).selectOption({ label: c.device });
    await view.getByRole('radio', { name: c.format }).check({ force: true });
    await view.getByRole('radio', { name: c.audio }).check({ force: true });
    const start = view.getByRole('button', { name: 'Exportar', exact: true });
    await page.waitForFunction(() => !document.querySelector('[data-export] .sim-export-actions button.sim-primary')?.disabled, null, { timeout: 10000 });
    let shootSeen = false;
    const poll = setInterval(() => {
      void page
        .evaluate(() => document.querySelector('.sim-export-render [data-shoot], .sim-export-render [data-tracking]') !== null)
        .then((x) => (shootSeen ||= x))
        .catch(() => {});
    }, 100);
    await start.click();
    await view.getByText(/Vídeo listo|No se pudo exportar/).first().waitFor({ timeout: 180000 });
    assert.equal(await view.getByText('Vídeo listo').count(), 1, `${c.format}: export failed`);
    clearInterval(poll);
    assert.equal(shootSeen, false, 'no shoot layers in the clean video');
    const total = Number((await view.locator('.sim-export-progress-row .sim-mono').first().textContent()).match(/de ([\d.]+)/)[1].replace(/\./g, ''));
    const [download] = await Promise.all([page.waitForEvent('download'), view.locator('[data-download]').click()]);
    assert.match(download.suggestedFilename(), new RegExp(`· .+ · .+\\.${c.ext}$`));
    const got = await decode(readFileSync(await download.path()));
    assert.equal(got.codec, c.codec);
    assert.equal(got.audio, c.audioCodec);
    assert.equal(got.width, 180);
    assert.equal(got.packets, total, 'one packet per frame');
    if (c.allKeys) assert.equal(got.keys, total, 'intra-only');
    // ProRes 422 HQ from prores_ks, as Apple's, 4:2:2, tagged BT.709 (1) for primaries, transfer and matrix.
    if (got.prores) assert.deepEqual(got.prores, { id: 'icpf', vendor: 'apl0', width: 180, height: got.height, chroma: 2, primaries: 1, transfer: 1, matrix: 1 });
    assert.ok(Math.abs(got.duration - total / 24) < 0.1, `duration ${got.duration} for ${total} frames`);
    assert.ok(total >= 24 * 3.5, `the span reaches past the call at 3 s: ${total} frames, ${JSON.stringify(got)}`);
    step(`clean video ${c.device ?? 'laptop'} ${c.format} + ${c.audio}: ${got.width}×${got.height}, ${total} frames, ${got.duration.toFixed(2)} s, ${got.keys} key`);
  }
  // The browser refuses to keep the file (as a private window does with a long take): the export says so.
  await page.evaluate(() => {
    const proto = FileSystemWritableFileStream.prototype;
    globalThis.simWrite = proto.write;
    proto.write = () => Promise.reject(new DOMException('A requested file or directory could not be found', 'NotFoundError'));
  });
  await page.waitForFunction(() => !document.querySelector('[data-export] .sim-export-actions button.sim-primary')?.disabled, null, { timeout: 10000 });
  await view.getByRole('button', { name: 'Exportar', exact: true }).click();
  await view.getByText(/Vídeo listo|No se pudo exportar|no dejó guardar/).first().waitFor({ timeout: 180000 });
  assert.equal(await view.getByText(/El navegador no dejó guardar el vídeo\. En una ventana privada/).count(), 1, 'the notice, not the bare failure');
  await page.evaluate(() => (FileSystemWritableFileStream.prototype.write = globalThis.simWrite));
  step('a file the browser does not keep: the notice of the private window');
  if (process.env.SIM_SHOT) await page.screenshot({ path: process.env.SIM_SHOT });
  // The preview shows the last frame drawn: not blank.
  const lit = await page.evaluate(() => {
    const c = document.querySelector('.sim-export-preview canvas');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 30) n++;
    return n / (d.length / 4);
  });
  assert.ok(lit > 0.05, `preview drawn (${lit.toFixed(2)} lit)`);
  await view.getByRole('button', { name: 'Volver al editor' }).click();
  await view.waitFor({ state: 'detached' });
  step('back to the editor');

  // The clip cannot be read: the export goes on without its picture. A file that never comes: Cancelar ends it.
  await page.evaluate(() => {
    const { files, store } = globalThis.simEditor;
    const clip = store.project.value.media.find((m) => m.id === 'm-clip').file;
    const original = files.url;
    const broken = URL.createObjectURL(new Blob(['not a video'], { type: 'video/mp4' }));
    globalThis.simStuck = false;
    files.url = (path) => (path !== clip ? original.call(files, path) : globalThis.simStuck ? new Promise(() => {}) : Promise.resolve(broken));
  });
  for (const stuck of [false, true]) {
    await page.evaluate((x) => (globalThis.simStuck = x), stuck);
    await menu(page, 'Exportar vídeo limpio…');
    await view.waitFor();
    await view.getByRole('combobox', { name: 'Dispositivo' }).selectOption({ label: 'Móvil de Ana' });
    await view.getByRole('radio', { name: '24' }).check({ force: true });
    await page.waitForFunction(() => document.querySelector('[data-export] .sim-export-actions button.sim-primary')?.disabled === false, null, { timeout: 10000 });
    await view.getByRole('button', { name: 'Exportar', exact: true }).click();
    if (stuck) {
      await page.waitForTimeout(1500);
      await view.getByRole('button', { name: 'Cancelar', exact: true }).click();
      await view.getByRole('button', { name: 'Exportar', exact: true }).waitFor({ timeout: 5000 });
    } else await view.getByText('Vídeo listo').waitFor({ timeout: 60000 });
    await view.getByRole('button', { name: 'Volver al editor' }).click();
    await view.waitFor({ state: 'detached' });
  }
  step('a video that cannot be read does not hold the export, and Cancelar always answers');
}

async function run(name) {
  const browser = await BROWSERS[name]();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'es-ES', acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => isError(m) && errors.push(m.text()));
  const step = (label) => console.log(`  ${name}: ${label}`);
  try {
    await page.goto(EDITOR);
    await ready(page);
    await sheet(page, name, step);
    await video(page, name, step);
    assert.deepEqual(errors, []);
  } finally {
    if (errors.length) console.log(errors.join('\n'));
    await browser.close();
  }
}

const names = process.argv.slice(2).length ? process.argv.slice(2) : ['chrome', 'firefox'];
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
