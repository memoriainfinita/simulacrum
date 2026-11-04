import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { RESULTS, save } from './lib.mjs';

const ADB = process.env.ADB || 'D:\\Android\\Sdk\\platform-tools\\adb.exe';
const PHONE = join(RESULTS, 'phone');
const OBSERVE_MS = Number(process.env.OBSERVE_MS || 90000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...a) => spawnSync(ADB, a, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const sh = (c) => (adb('shell', c).stdout || '').trim();

const timeout = Number(sh('settings get system screen_off_timeout'));
console.log('screen_off_timeout (ms):', timeout);
if (!(timeout > 0 && timeout <= 30000)) { console.log('abortado: el tiempo de apagado debe ser de 30 s o menos'); process.exit(2); }
const wakefulness = () => (sh('dumpsys power').match(/mWakefulness=(\w+)/) || [])[1] || '?';
const wakeLocks = () => sh('dumpsys power').split('\n').filter((l) => /SCREEN_BRIGHT_WAKE_LOCK|FULL_WAKE_LOCK|SCREEN_DIM_WAKE_LOCK/.test(l)).map((l) => l.trim().slice(0, 160)).slice(0, 4);
if (wakefulness() !== 'Awake') { console.log('abortado: la pantalla no está despierta'); process.exit(2); }
adb('reverse', 'tcp:5180', 'tcp:5180');

const out = { timeoutMs: timeout, runs: [] };
for (const wl of [1, 0]) {
  const name = `phone-wake-${wl ? 'con' : 'sin'}`;
  const file = join(PHONE, `${name}.json`);
  rmSync(file, { force: true });
  const url = `http://localhost:5180/pages/wake.html?wl=${wl}&name=${name}&t=${Date.now()}`;
  adb('shell', `am start -a android.intent.action.VIEW -d '${url}' com.android.chrome`);
  const t0 = Date.now();
  while (!existsSync(file) && Date.now() - t0 < 30000) await sleep(500);
  if (!existsSync(file)) { console.log(name, 'la página no arrancó'); out.runs.push({ name, error: 'no arrancó' }); continue; }
  const samples = [];
  const start = Date.now();
  while (Date.now() - start < OBSERVE_MS) {
    await sleep(5000);
    let beat = null;
    try { const j = JSON.parse(readFileSync(file, 'utf8')); beat = { now: j.now, beats: j.beats, vis: j.vis, held: j.held }; } catch {}
    samples.push({ s: Math.round((Date.now() - start) / 1000), wake: wakefulness(), beats: beat && beat.beats, vis: beat && beat.vis, held: beat && beat.held });
    if (wl === 0 && samples[samples.length - 1].wake !== 'Awake') { await sleep(5000); samples.push({ s: Math.round((Date.now() - start) / 1000), wake: wakefulness() }); break; }
  }
  const final = JSON.parse(readFileSync(file, 'utf8'));
  const rec = { name, wl, observedS: Math.round((Date.now() - start) / 1000), wakeLocksAlFinal: wakeLocks(), events: final.events, samples };
  out.runs.push(rec);
  console.log(JSON.stringify(rec));
}
adb('reverse', '--remove', 'tcp:5180');
save('phone-wake.json', out);
