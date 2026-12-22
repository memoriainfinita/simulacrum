// SPDX-License-Identifier: GPL-3.0-or-later
// Can a device whose page reloads link again with the central without any
// code carried between them? Everything is settled beforehand while they are
// "linked": the device keeps an RTCCertificate in IndexedDB and fixed ICE
// credentials; the central keeps a standby connection whose remote answer is
// the one the device will make after reloading.
// Checks, in order:
//   1. a stored certificate gives the same fingerprint after a reload
//   2. setLocalDescription with munged ice-ufrag/ice-pwd: refused, ignored or taken
//   3. after `wait` seconds, the reloaded device links to the standby connection
//   4. the standby connection's state while it waits
// node tests/rejoin.mjs <central>-<device> [wait=60] [keep|strip] [munge|nomunge]
//   keep/strip: the pre-made answer keeps or drops its candidates (stale after the reload)
//   nomunge: control, the reloaded device answers with fresh credentials
import { chromium, firefox } from 'playwright-core';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const [browsers = 'chrome-chrome', waitArg = '60', candidates = 'keep', munging = 'munge'] = process.argv.slice(2);
const WAIT = Number(waitArg) * 1000;
function firefoxPath() {
  const root = join(process.env.LOCALAPPDATA ?? '', 'ms-playwright');
  const dir = readdirSync(root).filter((d) => d.startsWith('firefox-')).sort().pop();
  return join(root, dir, 'firefox', 'firefox.exe');
}
const launch = (n) =>
  n === 'chrome'
    ? chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
    : firefox.launch({ executablePath: firefoxPath(), firefoxUserPrefs: { 'media.volume_scale': '0.0' } });
const [nC, nD] = browsers.split('-');
const bC = await launch(nC);
const bD = nD === nC ? bC : await launch(nD);
const log = (o) => console.log(JSON.stringify(o));
log({ browsers, wait: WAIT / 1000, candidates, munging, versions: { central: bC.version(), device: bD.version() } });

/** A page on an origin of its own, served by the test (storage survives reloads within the context). */
async function page(browser, origin) {
  const ctx = await browser.newContext();
  await ctx.route(`${origin}/**`, (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>rejoin</title>' }));
  const p = await ctx.newPage();
  await p.goto(`${origin}/`);
  return p;
}

const helpers = () => {
  window.t0 = performance.now();
  window.sec = () => +((performance.now() - t0) / 1000).toFixed(1);
  window.db = () =>
    new Promise((res, rej) => {
      const r = indexedDB.open('rejoin', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  window.put = async (k, v) => {
    const d = await db();
    await new Promise((res, rej) => {
      const tx = d.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(v, k);
      tx.oncomplete = res;
      tx.onerror = () => rej(tx.error);
    });
  };
  window.get = async (k) => {
    const d = await db();
    return new Promise((res, rej) => {
      const r = d.transaction('kv').objectStore('kv').get(k);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  };
  window.gathered = (pc) =>
    new Promise((r) => {
      if (pc.iceGatheringState === 'complete') return r();
      const t = setTimeout(r, 4000);
      pc.addEventListener('icegatheringstatechange', () => pc.iceGatheringState === 'complete' && (clearTimeout(t), r()));
    });
  window.make = (certificates) => {
    const pc = new RTCPeerConnection(certificates ? { iceServers: [], certificates } : { iceServers: [] });
    window.channel = pc.createDataChannel('control', { negotiated: true, id: 0 });
    window.events = [];
    for (const ev of ['iceconnectionstatechange', 'connectionstatechange']) pc.addEventListener(ev, () => events.push(`${sec()}s ice=${pc.iceConnectionState} conn=${pc.connectionState}`));
    channel.onopen = () => events.push(`${sec()}s channel open`);
    return pc;
  };
  window.munge = (sdp, ufrag, pwd) => sdp.replace(/^a=ice-ufrag:.*$/m, `a=ice-ufrag:${ufrag}`).replace(/^a=ice-pwd:.*$/m, `a=ice-pwd:${pwd}`);
  window.creds = (sdp) => ({ ufrag: /^a=ice-ufrag:(.*)$/m.exec(sdp)?.[1]?.trim(), pwd: /^a=ice-pwd:(.*)$/m.exec(sdp)?.[1]?.trim() });
  window.fingerprint = (sdp) => /^a=fingerprint:(.*)$/m.exec(sdp)?.[1]?.trim();
};

const C = await page(bC, 'http://localhost:5197');
const D = await page(bD, 'http://localhost:5198');
await C.evaluate(helpers);
await D.evaluate(helpers);

// The central's standby connection and its offer.
const offer = await C.evaluate(async () => {
  window.pc = make();
  await pc.setLocalDescription(await pc.createOffer());
  await gathered(pc);
  return pc.localDescription.sdp;
});

// While "linked": the device keeps a certificate, the offer and fixed credentials, and makes the answer it will make again.
const before = await D.evaluate(
  async ({ offer, candidates }) => {
    const cert = await RTCPeerConnection.generateCertificate({ name: 'ECDSA', namedCurve: 'P-256' });
    const ufrag = 'simRejoin' + Math.random().toString(36).slice(2, 8);
    const pwd = 'simRejoinPwd' + Math.random().toString(36).slice(2, 14) + 'xxxxxxxx';
    await put('cert', cert);
    await put('offer', offer);
    await put('creds', { ufrag, pwd });
    const pc = make([cert]);
    // Without the offer's candidates this rehearsal cannot reach the central (it would start a DTLS handshake there and leave it hanging).
    await pc.setRemoteDescription({ type: 'offer', sdp: offer.replace(/^a=candidate:.*\r?\n/gm, '') });
    const answer = await pc.createAnswer();
    const munged = munge(answer.sdp, ufrag, pwd);
    let mungeResult;
    try {
      await pc.setLocalDescription({ type: 'answer', sdp: munged });
      await gathered(pc);
      const got = creds(pc.localDescription.sdp);
      mungeResult = got.ufrag === ufrag && got.pwd === pwd ? 'taken' : `ignored (local has ${got.ufrag})`;
    } catch (e) {
      mungeResult = `refused: ${e.name}: ${e.message}`;
      await pc.setLocalDescription(answer);
      await gathered(pc);
    }
    let sdp = pc.localDescription.sdp;
    if (mungeResult !== 'taken') sdp = munge(sdp, ufrag, pwd);
    if (candidates === 'strip') sdp = sdp.replace(/^a=candidate:.*\r?\n/gm, '');
    pc.close();
    return { fingerprints: cert.getFingerprints(), sdpFingerprint: fingerprint(sdp), mungeResult, answer: sdp };
  },
  { offer, candidates },
);
log({ step: 'before reload', fingerprints: before.fingerprints, sdpFingerprint: before.sdpFingerprint, munge: before.mungeResult });

await C.evaluate(async (sdp) => {
  await pc.setRemoteDescription({ type: 'answer', sdp });
  events.push(`${sec()}s answer set`);
}, before.answer);

const standby = [];
const until = Date.now() + WAIT;
while (Date.now() < until) {
  await new Promise((r) => setTimeout(r, Math.min(10000, Math.max(0, until - Date.now()))));
  standby.push(await C.evaluate(() => `${sec()}s ice=${pc.iceConnectionState} conn=${pc.connectionState}`));
}
log({ step: 'standby while waiting', standby });

// The page reloads: everything in memory is gone.
await D.reload();
await D.evaluate(helpers);
const after = await D.evaluate(async (munging) => {
  const cert = await get('cert');
  const offer = await get('offer');
  const { ufrag, pwd } = await get('creds');
  const out = { certKept: cert instanceof RTCCertificate, fingerprints: cert?.getFingerprints?.() };
  window.pc = make([cert]);
  await pc.setRemoteDescription({ type: 'offer', sdp: offer });
  const answer = await pc.createAnswer();
  try {
    await pc.setLocalDescription(munging === 'munge' ? { type: 'answer', sdp: munge(answer.sdp, ufrag, pwd) } : answer);
    out.sld = 'ok';
  } catch (e) {
    out.sld = `refused: ${e.name}: ${e.message}`;
    await pc.setLocalDescription(answer);
  }
  out.localCreds = creds(pc.localDescription.sdp);
  out.sdpFingerprint = fingerprint(pc.localDescription.sdp);
  return out;
}, munging);
log({ step: 'after reload', ...after, sameFingerprint: JSON.stringify(after.fingerprints) === JSON.stringify(before.fingerprints) });

const end = Date.now() + 30000;
let opened = false;
while (Date.now() < end && !opened) {
  await new Promise((r) => setTimeout(r, 1000));
  opened = (await C.evaluate(() => channel.readyState)) === 'open' && (await D.evaluate(() => channel.readyState)) === 'open';
}
if (opened) {
  await D.evaluate(() => channel.send('hello from the reloaded device'));
  await new Promise((r) => setTimeout(r, 500));
}
log({ step: 'result', linked: opened, central: await C.evaluate(() => events), device: await D.evaluate(() => events) });
await bC.close();
if (bD !== bC) await bD.close();
