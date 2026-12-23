// SPDX-License-Identifier: GPL-3.0-or-later
// Throughput of the "files" data channel with large videos (TODO "Probar el
// caudal del canal WebRTC con vídeos grandes"), with the app's own code:
// pairing (net/rtc.ts), chunks and back-pressure (net/fileStream.ts). Two
// browsers on this PC, so the network is the loopback: this measures what the
// browsers and the code allow, not a wifi.
//   sink null: the receiver counts the bytes; opfs: writes them to OPFS, as the app does
// Needs the dev server (pnpm --dir packages/app dev).
//   high: app (sendFiles, 1 MB high water) or a number of MB: the same chunks with that high water
// node tests/channel-throughput.mjs <sender>-<receiver> [MB=256] [null|opfs] [app|<MB>]
import { chromium, firefox } from 'playwright-core';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.env.SIM_URL ?? 'http://localhost:5181/';
const [browsers = 'chrome-chrome', mbArg = '256', sink = 'null', high = 'app'] = process.argv.slice(2);
const MB = Number(mbArg);
function firefoxPath() {
  const root = join(process.env.LOCALAPPDATA ?? '', 'ms-playwright');
  const dir = readdirSync(root).filter((d) => d.startsWith('firefox-')).sort().pop();
  return join(root, dir, 'firefox', 'firefox.exe');
}
const launch = (n) =>
  n === 'chrome'
    ? chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
    : firefox.launch({ executablePath: firefoxPath(), firefoxUserPrefs: { 'media.volume_scale': '0.0' } });
const [nS, nR] = browsers.split('-');
const bS = await launch(nS);
const bR = nR === nS ? bS : await launch(nR);
const log = (o) => console.log(JSON.stringify(o));
log({ browsers, mb: MB, sink, high, versions: { sender: bS.version(), receiver: bR.version() } });

/** A blank page on the dev server's origin, so the app's modules import as they are. */
async function page(browser) {
  const ctx = await browser.newContext();
  await ctx.route(`${BASE}spike-blank`, (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>throughput</title>' }));
  const p = await ctx.newPage();
  await p.goto(`${BASE}spike-blank`);
  return p;
}

const sender = await page(bS);
const receiver = await page(bR);
try {
  const offer = await sender.evaluate(async () => {
    const rtc = await import('/src/net/rtc.ts');
    globalThis.pending = await rtc.createOffer();
    return globalThis.pending.code;
  });
  const answer = await receiver.evaluate(async (code) => {
    const rtc = await import('/src/net/rtc.ts');
    const { decodeDescription } = await import('/src/net/pairingCode.ts');
    const d = await decodeDescription(code);
    globalThis.pending = await rtc.answerOffer(d.description);
    globalThis.linked = globalThis.pending.link;
    return globalThis.pending.code;
  }, offer);
  await sender.evaluate(async (code) => {
    const { decodeDescription } = await import('/src/net/pairingCode.ts');
    const d = await decodeDescription(code);
    globalThis.link = await globalThis.pending.accept(d.description);
  }, answer);
  await receiver.evaluate(async ({ mb, sink }) => {
    const link = await globalThis.linked;
    const { decodeChunk, FileReceiver } = await import('/src/net/fileStream.ts');
    let out;
    if (sink === 'opfs') {
      const root = await navigator.storage.getDirectory();
      out = {
        async open(path, size) {
          const h = await root.getFileHandle(`spike-${path}`, { create: true });
          const w = await h.createWritable();
          return { write: (b) => w.write(b), close: () => w.close(), abort: () => w.abort() };
        },
      };
    } else out = { open: async () => ({ write: async () => {}, close: async () => {}, abort: async () => {} }) };
    const r = new FileReceiver('t1', ['video.mp4'], out);
    link.files.addEventListener('message', (e) => {
      const c = decodeChunk(e.data);
      if (c) r.take(c.header, c.bytes);
    });
    globalThis.got = { start: 0, end: 0 };
    r.done.then(() => (globalThis.got.end = performance.now()));
    globalThis.expected = mb * 1024 * 1024;
  }, { mb: MB, sink });
  log({ step: 'linked' });
  const sent = await sender.evaluate(async ({ mb, high }) => {
    const { sendFiles, encodeChunk, CHUNK_BYTES } = await import('/src/net/fileStream.ts');
    // A video's worth of bytes that do not compress: 1 MB of noise, repeated.
    const noise = new Uint8Array(1024 * 1024);
    for (let o = 0; o < noise.length; o += 65536) crypto.getRandomValues(noise.subarray(o, o + 65536));
    const blob = new Blob(Array.from({ length: mb }, () => noise));
    const t0 = performance.now();
    let peak = 0;
    const ch = globalThis.link.files;
    if (high === 'app') await sendFiles(ch, 't1', [{ path: 'video.mp4', data: blob }], () => (peak = Math.max(peak, ch.bufferedAmount)));
    else {
      // The same chunks, waiting only past another high water (low water a quarter of it).
      const hw = Number(high) * 1024 * 1024;
      ch.bufferedAmountLowThreshold = hw / 4;
      const n = blob.size;
      for (let o = 0; o < n; o += CHUNK_BYTES) {
        if (ch.bufferedAmount > hw) await new Promise((r) => ch.addEventListener('bufferedamountlow', r, { once: true }));
        const bytes = new Uint8Array(await blob.slice(o, Math.min(n, o + CHUNK_BYTES)).arrayBuffer());
        ch.send(encodeChunk({ t: 't1', p: 'video.mp4', o, n }, bytes));
        peak = Math.max(peak, ch.bufferedAmount);
      }
      while (ch.bufferedAmount > 0) await new Promise((r) => setTimeout(r, 20));
    }
    return { ms: performance.now() - t0, peakBuffered: peak };
  }, { mb: MB, high });
  const got = await receiver.waitForFunction(() => globalThis.got.end > 0 && globalThis.got, null, { timeout: 600000 }).then((h) => h.jsonValue());
  const mbps = (MB * 8) / (sent.ms / 1000);
  log({ step: 'sent', seconds: +(sent.ms / 1000).toFixed(2), MBps: +(MB / (sent.ms / 1000)).toFixed(1), Mbps: +mbps.toFixed(0), peakBufferedKB: Math.round(sent.peakBuffered / 1024), receiverDone: got.end > 0 });
} finally {
  await bS.close();
  if (bR !== bS) await bR.close();
}
