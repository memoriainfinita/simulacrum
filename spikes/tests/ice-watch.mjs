// SPDX-License-Identifier: GPL-3.0-or-later
// Do the ICE counters keep rising while the joining side waits for the central
// to take its answer, and do they stop when the central gives up?
// The answer is never set on the central. Stats are read every second for 60 s;
// at 30 s the central either closes its connection (close) or takes the answer
// of a third connection, as when it spends the offer on another device (spent).
// node tests/ice-watch.mjs <central>-<joining> <close|spent>
// central/joining: chrome or firefox. Prints one JSON line per second.
import { chromium, firefox } from 'playwright-core';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const [browsers, scenario] = process.argv.slice(2);
if (!browsers || !['close', 'spent'].includes(scenario)) {
  console.error('usage: node tests/ice-watch.mjs <central>-<joining> <close|spent>');
  process.exit(2);
}
function firefoxPath() {
  const root = join(process.env.LOCALAPPDATA ?? '', 'ms-playwright');
  const dir = readdirSync(root).filter((d) => d.startsWith('firefox-')).sort().pop();
  return join(root, dir, 'firefox', 'firefox.exe');
}
const launch = (n) =>
  n === 'chrome'
    ? chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
    : firefox.launch({ executablePath: firefoxPath(), firefoxUserPrefs: { 'media.volume_scale': '0.0' } });
const [nO, nA] = browsers.split('-');
const bO = await launch(nO);
const bA = nA === nO ? bO : await launch(nA);

const setup = () => {
  window.t0 = performance.now();
  window.make = () => {
    const pc = new RTCPeerConnection({ iceServers: [] });
    pc.createDataChannel('control', { negotiated: true, id: 0 });
    return pc;
  };
  window.pc = make();
  window.gathered = (p) =>
    new Promise((r) => {
      if (p.iceGatheringState === 'complete') return r();
      const t = setTimeout(r, 4000);
      p.addEventListener('icegatheringstatechange', () => p.iceGatheringState === 'complete' && (clearTimeout(t), r()));
    });
  window.stats = async () => {
    const t = +((performance.now() - t0) / 1000).toFixed(1);
    if (pc.signalingState === 'closed') return { t, ice: 'closed', pairs: [] };
    const pairs = [];
    (await pc.getStats()).forEach((s) => {
      if (s.type === 'candidate-pair') pairs.push({ state: s.state, rqS: s.requestsSent, rqR: s.requestsReceived, rsS: s.responsesSent, rsR: s.responsesReceived });
    });
    return { t, ice: pc.iceConnectionState, pairs };
  };
};

const O = await (await bO.newContext()).newPage();
const A = await (await bA.newContext()).newPage();
await O.evaluate(setup);
await A.evaluate(setup);

const offer = await O.evaluate(async () => {
  await pc.setLocalDescription(await pc.createOffer());
  await gathered(pc);
  return pc.localDescription.sdp;
});
await A.evaluate(async (sdp) => {
  await pc.setRemoteDescription({ type: 'offer', sdp });
  await pc.setLocalDescription(await pc.createAnswer());
  await gathered(pc);
}, offer);
// A third device that answers the same offer: its answer is the one the central takes in "spent".
const third = await A.context().newPage();
await third.evaluate(setup);
const otherAnswer = await third.evaluate(async (sdp) => {
  await pc.setRemoteDescription({ type: 'offer', sdp });
  await pc.setLocalDescription(await pc.createAnswer());
  await gathered(pc);
  const s = pc.localDescription.sdp;
  pc.close();
  return s;
}, offer);

console.log(JSON.stringify({ browsers, scenario }));
const start = Date.now();
let acted = false;
while (Date.now() - start < 60000) {
  await new Promise((r) => setTimeout(r, 1000));
  if (!acted && Date.now() - start >= 30000) {
    acted = true;
    if (scenario === 'close') await O.evaluate(() => pc.close());
    else await O.evaluate((sdp) => pc.setRemoteDescription({ type: 'answer', sdp }), otherAnswer);
    console.log(JSON.stringify({ event: scenario === 'close' ? 'central closed' : 'central took another answer' }));
  }
  const s = Math.round((Date.now() - start) / 1000);
  console.log(JSON.stringify({ s, O: await O.evaluate(() => stats()), A: await A.evaluate(() => stats()) }));
}
await bO.close();
if (bA !== bO) await bA.close();
