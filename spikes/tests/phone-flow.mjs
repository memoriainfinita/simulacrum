import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { RESULTS, save } from './lib.mjs';

const ADB = process.env.ADB || 'D:\\Android\\Sdk\\platform-tools\\adb.exe';
const PHONE = join(RESULTS, 'phone');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...a) => spawnSync(ADB, a, { encoding: 'utf8' });

const RUNS = process.env.RUNS ? JSON.parse(process.env.RUNS) : [
  { n: 300, lod: 0, mini: 1, vis: 0 }, { n: 300, lod: 1, mini: 1, vis: 1 },
  { n: 1000, lod: 0, mini: 1, vis: 0 }, { n: 1000, lod: 1, mini: 1, vis: 1 },
  { n: 2000, lod: 1, mini: 1, vis: 1 },
];
const out = { runs: [] };
adb('reverse', 'tcp:5180', 'tcp:5180');
for (const [i, run] of RUNS.entries()) {
  const id = `${run.n}-l${run.lod}-v${run.vis}`;
  const file = join(PHONE, `phone-flow4-${id}.json`);
  rmSync(file, { force: true });
  const url = `http://localhost:5180/dist-flow/pages/flow3.html?n=${run.n}&lod=${run.lod}&mini=${run.mini}&vis=${run.vis}&auto=1&run=${id}&t=${Date.now()}`;
  adb('shell', `am start -a android.intent.action.VIEW -d '${url}' com.android.chrome`);
  const t0 = Date.now();
  while (!existsSync(file) && Date.now() - t0 < 120000) await sleep(1500);
  if (!existsSync(file)) { console.log(id, 'sin resultado'); out.runs.push({ id, timeout: true }); continue; }
  await sleep(300);
  const r = JSON.parse(readFileSync(file, 'utf8'));
  out.runs.push(r);
  console.log(JSON.stringify(r));
  await sleep(1500);
}
adb('shell', 'input keyevent KEYCODE_HOME');
save('phone-flow4.json', out);
