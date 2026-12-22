// Measures candidate-pair stats in four pairing scenarios, per browser.
// node tests/ice-stats.mjs <central>[-<joining>] <ok|never|late|isolated>
// central/joining: chrome or firefox. isolated rewrites the candidates to TEST-NET (192.0.2.x).
import { chromium, firefox } from 'playwright-core';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const [browserName, scenario] = process.argv.slice(2);
function firefoxPath() {
  const root = join(process.env.LOCALAPPDATA ?? '', 'ms-playwright');
  const dir = readdirSync(root).filter((d) => d.startsWith('firefox-')).sort().pop();
  return join(root, dir, 'firefox', 'firefox.exe');
}
const launch = (n) => n === 'chrome'
  ? chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
  : firefox.launch({ executablePath: firefoxPath(), firefoxUserPrefs: { 'media.volume_scale': '0.0' } });
const [nO, nA = nO] = browserName.split('-');
const bO = await launch(nO);
const bA = nA === nO ? bO : await launch(nA);

const setup = () => {
  window.pc = new RTCPeerConnection({ iceServers: [] });
  pc.createDataChannel('control', { negotiated: true, id: 0 });
  window.t0 = performance.now();
  window.events = [];
  for (const ev of ['iceconnectionstatechange', 'connectionstatechange'])
    pc.addEventListener(ev, () => events.push(`${((performance.now() - t0) / 1000).toFixed(1)}s ice=${pc.iceConnectionState} conn=${pc.connectionState}`));
  window.gathered = () => new Promise((r) => {
    if (pc.iceGatheringState === 'complete') return r();
    const t = setTimeout(r, 4000);
    pc.addEventListener('icegatheringstatechange', () => pc.iceGatheringState === 'complete' && (clearTimeout(t), r()));
  });
  window.stats = async () => {
    const out = [];
    (await pc.getStats()).forEach((s) => {
      if (s.type === 'candidate-pair') out.push(`${s.state} rqS=${s.requestsSent} rqR=${s.requestsReceived} rsS=${s.responsesSent} rsR=${s.responsesReceived}`);
    });
    return `${((performance.now() - t0) / 1000).toFixed(1)}s ice=${pc.iceConnectionState} pairs=[${out.join(' | ')}]`;
  };
};

const ctxO = await bO.newContext();
const ctxA = await bA.newContext();
const O = await ctxO.newPage();
const A = await ctxA.newPage();
await O.evaluate(setup);
await A.evaluate(setup);

const offer = await O.evaluate(async () => {
  await pc.setLocalDescription(await pc.createOffer());
  await gathered();
  return pc.localDescription.sdp;
});
const isolate = (sdp, last) => sdp.replace(/^(a=candidate:\S+ \d+ \S+ \d+ )(\S+)/gm, `$1192.0.2.${last}`).replace(/^c=IN IP4 .*/gm, `c=IN IP4 192.0.2.${last}`);
const offerForA = scenario === 'isolated' ? isolate(offer, 1) : offer;
const answer = await A.evaluate(async (sdp) => {
  await pc.setRemoteDescription({ type: 'offer', sdp });
  await pc.setLocalDescription(await pc.createAnswer());
  await gathered();
  return pc.localDescription.sdp;
}, offerForA);
const answerForO = scenario === 'isolated' ? isolate(answer, 2) : answer;
console.log(`${browserName} ${scenario}: offer candidates`, (offer.match(/a=candidate:.*/g) ?? []).map((c) => c.split(' ').slice(4, 5).join()).join(','));

const paste = () => O.evaluate((sdp) => pc.setRemoteDescription({ type: 'answer', sdp }), answerForO);
if (scenario === 'ok' || scenario === 'isolated') await paste();

const end = Date.now() + 26000;
let pasted = scenario !== 'late' ? true : false;
const start = Date.now();
while (Date.now() < end) {
  await new Promise((r) => setTimeout(r, 2000));
  if (!pasted && Date.now() - start > 14000) {
    await paste();
    pasted = true;
    console.log('  -- answer pasted into O');
  }
  console.log('  O', await O.evaluate(() => stats()));
  console.log('  A', await A.evaluate(() => stats()));
}
console.log('  O events', await O.evaluate(() => events));
console.log('  A events', await A.evaluate(() => events));
await bO.close();
if (bA !== bO) await bA.close();
