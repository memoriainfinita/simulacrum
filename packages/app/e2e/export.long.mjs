// SPDX-License-Identifier: GPL-3.0-or-later
// A long take's clean video, by hand (not in the `e2e` script: it takes many
// minutes): records an attempt of SIM_LONG_S seconds (120 by default) in
// Chrome, silent, then exports it at the device's own resolution (or SIM_LONG_WIDTH) and 30 fps
// in each format of SIM_LONG_FORMATS (ProRes and H.264 by default), timing it
// and sampling the page's memory and the browser's storage, and decodes each
// file back. SIM_LONG_PROFILE runs it in a persistent profile, as a user's
// browser; SIM_LONG_TRACE logs failed file operations and every removal.
// Needs the dev server.
//   node packages/app/e2e/export.long.mjs
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { statSync } from 'node:fs';
import { ALL_FORMATS, EncodedPacketSink, FilePathSource, Input } from 'mediabunny';

const BASE = process.env.SIM_URL ?? 'http://localhost:5181/';
const SECONDS = Number(process.env.SIM_LONG_S ?? 120);
const FORMATS = (process.env.SIM_LONG_FORMATS ?? 'ProRes,H.264').split(',');
const CASES = {
  ProRes: { format: 'ProRes · MOV', audio: 'PCM', codec: 'prores', allKeys: true },
  'H.264': { format: 'H.264 · MP4', audio: 'AAC', codec: 'avc', allKeys: false },
};
const step = (label, data) => console.log(`  ${label}${data === undefined ? '' : ' ' + JSON.stringify(data)}`);
const mb = (bytes) => Math.round(bytes / 1048576);

async function decode(path) {
  const input = new Input({ formats: ALL_FORMATS, source: new FilePathSource(path) });
  const video = await input.getPrimaryVideoTrack();
  let packets = 0;
  let keys = 0;
  for await (const p of new EncodedPacketSink(video).packets(undefined, undefined, { metadataOnly: true })) {
    packets++;
    if (p.type === 'key') keys++;
  }
  return { codec: video.codec, width: video.codedWidth, height: video.codedHeight, duration: await video.computeDuration(), packets, keys, audio: (await input.getPrimaryAudioTrack())?.codec ?? null };
}

// SIM_LONG_PROFILE: a folder for a persistent profile, as a user's browser (the default context is like a private window).
const options = { channel: 'chrome', args: ['--mute-audio', '--enable-precise-memory-info'] };
const contextOptions = { locale: 'es-ES', acceptDownloads: true };
const profile = process.env.SIM_LONG_PROFILE;
const browser = profile ? await chromium.launchPersistentContext(profile, { ...options, ...contextOptions }) : await chromium.launch(options);
let failed = false;
try {
  const page = profile ? await browser.newPage() : await (await browser.newContext(contextOptions)).newPage();
  const errors = [];
  // Which file operation fails, and every removal, with where it came from.
  if (process.env.SIM_LONG_TRACE)
    await page.addInitScript(() => {
      const t0 = performance.now();
      const wrap = (proto, name, label) => {
        const orig = proto[name];
        if (!orig) return;
        proto[name] = function (...args) {
          if (label === 'remove') console.warn(`[trace] removeEntry ${args[0]} at ${Math.round(performance.now() - t0)} ms\n${new Error().stack}`);
          return orig.apply(this, args).catch((e) => {
            console.warn(`[trace] ${label} failed: ${e?.name} at ${Math.round(performance.now() - t0)} ms ${this.name ?? ''}`);
            throw e;
          });
        };
      };
      wrap(FileSystemWritableFileStream.prototype, 'write', 'write');
      wrap(FileSystemWritableFileStream.prototype, 'close', 'close');
      wrap(FileSystemWritableFileStream.prototype, 'abort', 'abort');
      wrap(FileSystemFileHandle.prototype, 'getFile', 'getFile');
      wrap(FileSystemFileHandle.prototype, 'createWritable', 'createWritable');
      wrap(FileSystemDirectoryHandle.prototype, 'getFileHandle', 'getFileHandle');
      wrap(FileSystemDirectoryHandle.prototype, 'removeEntry', 'remove');
    });
  page.on('console', (m) => m.type() === 'warning' && m.text().startsWith('[trace]') && console.log(`  ${m.text()}`));
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const arg = m.args()[0];
    void (arg ? arg.evaluate((e) => (e instanceof Error ? `${e.name}: ${e.message}\n${e.stack}` : String(e))).catch(() => m.text()) : Promise.resolve(m.text())).then((t) => errors.push(t));
  });
  page.on('worker', (w) => w.on('console', (m) => m.type() === 'error' && errors.push(`worker: ${m.text()}`)));
  await page.goto(`${BASE}?editor&mute`);
  await page.waitForFunction(() => globalThis.simEditor?.dock.value && globalThis.simEditor.previews.size > 0, null, { timeout: 15000 });

  const bar = page.locator('.sim-tl-bar');
  await bar.getByRole('button', { name: 'Iniciar', exact: true }).click();
  await page.waitForFunction((us) => globalThis.simEditor.ctx.rehearsal.sceneNow() > us, SECONDS * 1e6, { timeout: (SECONDS + 30) * 1000, polling: 500 });
  await bar.getByRole('button', { name: 'Parar', exact: true }).click();
  step(`attempt recorded: ${SECONDS} s`);

  await page.getByRole('button', { name: 'Proyecto', exact: true }).click();
  await page.locator('.sim-project-menu').getByRole('button', { name: 'Exportar vídeo limpio…' }).click();
  const view = page.locator('[data-export]');
  await view.getByRole('combobox', { name: 'Toma' }).waitFor();
  await view.getByRole('radio', { name: '30' }).check({ force: true });
  if (process.env.SIM_LONG_WIDTH) {
    await view.getByRole('radio', { name: 'Otra' }).check({ force: true });
    await view.getByRole('spinbutton', { name: 'Ancho' }).fill(process.env.SIM_LONG_WIDTH);
    await view.getByRole('spinbutton', { name: 'Ancho' }).press('Tab');
  }

  for (const name of FORMATS) {
    const c = CASES[name];
    await view.getByRole('radio', { name: c.format }).check({ force: true });
    await view.getByRole('radio', { name: c.audio }).check({ force: true });
    await page.waitForFunction(() => !document.querySelector('[data-export] .sim-export-actions button.sim-primary')?.disabled, null, { timeout: 10000 });
    const t0 = Date.now();
    let peakHeap = 0;
    let peakStorage = 0;
    let last = '';
    const sample = setInterval(() => {
      void page
        .evaluate(async () => ({
          heap: performance.memory?.usedJSHeapSize ?? 0,
          storage: (await navigator.storage.estimate()).usage ?? 0,
          progress: document.querySelector('[data-export] .sim-export-progress-row .sim-mono')?.textContent ?? '',
        }))
        .then((s) => {
          peakHeap = Math.max(peakHeap, s.heap);
          peakStorage = Math.max(peakStorage, s.storage);
          if (s.progress && s.progress !== last && Date.now() - t0 > 0) last = s.progress;
        })
        .catch(() => {});
    }, 2000);
    const report = setInterval(() => step(`${name} ${Math.round((Date.now() - t0) / 1000)} s`, { progress: last, heapMB: mb(peakHeap), storageMB: mb(peakStorage) }), 60000);
    await view.getByRole('button', { name: 'Exportar', exact: true }).click();
    await view.getByText(/Vídeo listo|No se pudo exportar/).first().waitFor({ timeout: 2 * 3600 * 1000 });
    clearInterval(sample);
    clearInterval(report);
    const seconds = Math.round((Date.now() - t0) / 1000);
    const ok = (await view.getByText('Vídeo listo').count()) === 1;
    if (!ok) throw new Error(`${name} failed after ${seconds} s: ${JSON.stringify(errors)}`);
    const total = Number((await view.locator('.sim-export-progress-row .sim-mono').first().textContent()).match(/de ([\d.]+)/)[1].replace(/\./g, ''));
    const [download] = await Promise.all([page.waitForEvent('download'), view.locator('[data-download]').click()]);
    const path = await download.path();
    const got = await decode(path);
    assert.equal(got.codec, c.codec);
    assert.equal(got.packets, total, 'one packet per frame');
    if (c.allKeys) assert.equal(got.keys, total, 'intra-only');
    assert.ok(Math.abs(got.duration - total / 30) < 0.1, `duration ${got.duration} for ${total} frames`);
    step(`${name} done`, { seconds, frames: total, fps: +(total / seconds).toFixed(1), fileMB: mb(statSync(path).size), size: `${got.width}×${got.height}`, audio: got.audio, peakHeapMB: mb(peakHeap), peakStorageMB: mb(peakStorage) });
    await download.delete();
  }
  assert.deepEqual(errors, []);
  step('no page errors');
} catch (e) {
  failed = true;
  console.error('  FAILED', e);
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
