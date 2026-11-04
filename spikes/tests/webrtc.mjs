import { launch, save, BASE } from './lib.mjs';

const pct = (a, p) => {
  const s = a.slice().sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const sd = (a) => Math.sqrt(mean(a.map((v) => (v - mean(a)) ** 2)));
const r3 = (v) => Math.round(v * 1000) / 1000;

async function pair(nameA, nameB, base) {
  const res = { a: nameA, b: nameB, base };
  const bA = await launch(nameA);
  const bB = nameB === nameA ? bA : await launch(nameB);
  try {
    const pa = await (await bA.newContext()).newPage();
    const pb = await (await bB.newContext()).newPage();
    await pa.goto(`${base}/pages/webrtc.html`);
    await pb.goto(`${base}/pages/webrtc.html`);
    res.infoA = await pa.evaluate(() => api.info());
    res.infoB = await pb.evaluate(() => api.info());
    if (!res.infoA.hasRTC || !res.infoB.hasRTC) { res.error = 'RTCPeerConnection missing'; return res; }

    const t0 = Date.now();
    const offer = await pa.evaluate(() => api.makeOffer());
    const answer = await pb.evaluate((s) => api.acceptOffer(s), offer);
    await pa.evaluate((s) => api.acceptAnswer(s), answer);
    await Promise.all([pa.evaluate(() => api.opened()), pb.evaluate(() => api.opened())]);
    res.pairMs = Date.now() - t0;
    res.sdpBytes = { offer: offer.length, answer: answer.length };
    res.candidatesA = (await pa.evaluate(() => api.candidates())).map((c) => c.split(' ').slice(4, 8).join(' ').replace(/[0-9a-f-]{36}/, '<uuid>'));
    res.candidatesB = (await pb.evaluate(() => api.candidates())).map((c) => c.split(' ').slice(4, 8).join(' ').replace(/[0-9a-f-]{36}/, '<uuid>'));
    res.resolutionMs = { a: r3(await pa.evaluate(() => api.resolution())), b: r3(await pb.evaluate(() => api.resolution())) };

    const samples = await pa.evaluate(() => api.pingMany(200));
    const rows = samples.map((s) => ({
      rtt: s.t3 - s.t0 - (s.t2 - s.t1),
      theta: ((s.t1 - s.t0) + (s.t2 - s.t3)) / 2,
    }));
    const rtts = rows.map((r) => r.rtt);
    res.rttMs = { min: r3(Math.min(...rtts)), median: r3(pct(rtts, 50)), p95: r3(pct(rtts, 95)), max: r3(Math.max(...rtts)) };
    const best = rows.slice().sort((x, y) => x.rtt - y.rtt).slice(0, 20).map((r) => r.theta);
    res.thetaMs = { fromBest20: r3(mean(best)), sd: r3(sd(best)), all: { mean: r3(mean(rows.map((r) => r.theta))), sd: r3(sd(rows.map((r) => r.theta))) } };
    // real offset between the two browsers on this machine is 0, so thetaMs is the estimation error

    const sched = await pa.evaluate(([n, th]) => api.scheduleMany(n, th), [60, mean(best)]);
    const skew = sched.map((r) => r.skew);
    res.fireSkewMs = { mean: r3(mean(skew)), sd: r3(sd(skew)), absP95: r3(pct(skew.map(Math.abs), 95)), absMax: r3(Math.max(...skew.map(Math.abs))) };
    res.localFireErrMs = { mean: r3(mean(sched.map((r) => r.localErr))), max: r3(Math.max(...sched.map((r) => r.localErr))) };
    res.ok = true;
  } catch (e) {
    res.error = String(e).slice(0, 500);
  } finally {
    await bA.close();
    if (bB !== bA) await bB.close();
  }
  return res;
}

const lan = process.env.LAN_BASE;
const plan = [
  ['chrome', 'chrome', BASE],
  ['firefox', 'firefox', BASE],
  ['chrome', 'firefox', BASE],
];
if (lan) plan.push(['chrome', 'chrome', lan]);
const out = [];
for (const [a, b, base] of plan) {
  const r = await pair(a, b, base);
  console.log(JSON.stringify(r));
  out.push(r);
}
save('webrtc.json', out);
