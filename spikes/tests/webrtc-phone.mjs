import { execFileSync } from 'node:child_process';
import { launch, save, BASE } from './lib.mjs';

const ADB = process.env.ADB || 'adb';
const pct = (a, p) => { const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]; };
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const sd = (a) => Math.sqrt(mean(a.map((v) => (v - mean(a)) ** 2)));
const r3 = (v) => Math.round(v * 1000) / 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const post = (k, body) => fetch(`${BASE}/mbox/${k}`, { method: 'POST', body });
const del = (k) => fetch(`${BASE}/mbox/${k}`, { method: 'DELETE' });

const res = { base: BASE };
await del('offer'); await del('answer');
const browser = await launch('chrome');
try {
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${BASE}/pages/webrtc.html`);
  const offer = await page.evaluate(() => api.makeOffer());
  res.offerCandidates = (await page.evaluate(() => api.candidates())).map((c) => c.split(' ').slice(4, 8).join(' ').replace(/[0-9a-f-]{36}/, '<uuid>'));
  await post('offer', offer);
  const t0 = Date.now();
  // open the answerer page on the phone
  execFileSync(ADB, ['shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', 'http://localhost:5180/pages/webrtc.html?role=answerer', 'com.android.chrome'], { stdio: 'ignore' });
  let answer = null;
  for (let i = 0; i < 120 && !answer; i++) {
    const r = await fetch(`${BASE}/mbox/answer`);
    if (r.status === 200) answer = await r.text(); else await sleep(500);
  }
  if (!answer) throw new Error('no answer from phone within 60 s');
  await page.evaluate((s) => api.acceptAnswer(s), answer);
  let opened = true;
  try { await page.evaluate(() => api.opened()); } catch (e) { opened = false; res.openError = String(e).slice(0, 200); }
  res.opened = opened;
  res.pairMs = Date.now() - t0;
  if (opened) {
    res.selectedPair = await page.evaluate(() => api.stats());
    const samples = await page.evaluate(() => api.pingMany(300));
    const rows = samples.map((s) => ({ rtt: s.t3 - s.t0 - (s.t2 - s.t1), theta: ((s.t1 - s.t0) + (s.t2 - s.t3)) / 2 }));
    const rtts = rows.map((r) => r.rtt);
    res.rttMs = { min: r3(Math.min(...rtts)), median: r3(pct(rtts, 50)), p95: r3(pct(rtts, 95)), p99: r3(pct(rtts, 99)), max: r3(Math.max(...rtts)) };
    const best = rows.slice().sort((x, y) => x.rtt - y.rtt).slice(0, 30).map((r) => r.theta);
    const thetaAll = rows.map((r) => r.theta);
    res.thetaMs = { fromBest30: r3(mean(best)), sdBest30: r3(sd(best)), allMean: r3(mean(thetaAll)), allSd: r3(sd(thetaAll)), min: r3(Math.min(...thetaAll)), max: r3(Math.max(...thetaAll)) };
    // stability over time: theta of the best sample in each third
    const third = Math.floor(rows.length / 3);
    res.thetaDriftMs = [0, 1, 2].map((i) => { const seg = rows.slice(i * third, (i + 1) * third).sort((x, y) => x.rtt - y.rtt)[0]; return r3(seg.theta); });
    const sched = await page.evaluate(([n, th]) => api.scheduleMany(n, th), [40, mean(best)]);
    const skew = sched.map((r) => r.skew);
    res.fireSkewMs = { mean: r3(mean(skew)), sd: r3(sd(skew)), absP95: r3(pct(skew.map(Math.abs), 95)), absMax: r3(Math.max(...skew.map(Math.abs))) };
    res.remoteFireErrMs = { mean: r3(mean(sched.map((r) => r.remoteErr))), max: r3(Math.max(...sched.map((r) => r.remoteErr))) };
    res.ok = true;
  }
} catch (e) {
  res.ok = false;
  res.error = String(e).slice(0, 500);
} finally {
  await browser.close();
}
console.log(JSON.stringify(res, null, 1));
save('webrtc-phone.json', res);
