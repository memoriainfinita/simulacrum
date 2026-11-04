import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RESULTS, save } from './lib.mjs';

const ADB = process.env.ADB || 'D:\\Android\\Sdk\\platform-tools\\adb.exe';
const PKG = process.env.PKG || 'org.mozilla.firefox';
const PHONE = join(RESULTS, 'phone');
const SHOTS = join(RESULTS, 'phone-ff');
mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...a) => spawnSync(ADB, a, { encoding: 'utf8' });
const NAME = `phone-ff-fs-${PKG.split('.').pop()}`;
const file = join(PHONE, `${NAME}.json`);
const read = () => JSON.parse(readFileSync(file, 'utf8'));
const last = (tag) => { try { return read().log.filter((l) => l.tag === tag).pop(); } catch { return null; } };
async function waitFor(pred, ms) { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (pred()) return true; } catch {} await sleep(500); } return false; }
function shot(name) { const r = spawnSync(ADB, ['exec-out', 'screencap', '-p'], { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 }); if (r.stdout && r.stdout.length) writeFileSync(join(SHOTS, `${PKG.split('.').pop()}-${name}.png`), r.stdout); }

adb('reverse', 'tcp:5180', 'tcp:5180');
rmSync(file, { force: true });
const out = { pkg: PKG, steps: [] };
const mark = (step, extra = {}) => {
  let state = null;
  try { const l = read().log; state = l[l.length - 1]; } catch {}
  const rec = { step, ...extra, state };
  out.steps.push(rec);
  console.log(JSON.stringify(rec));
};
const url = `http://localhost:5180/pages/ff-fs.html?name=${NAME}&t=${Date.now()}`;
adb('shell', `am start -a android.intent.action.VIEW -d '${url}' ${PKG}`);
if (!(await waitFor(() => existsSync(file) && read().log.some((l) => l.tag === 'ready'), 45000))) { console.log('la página no abrió'); process.exit(1); }
await sleep(1500);
mark('listo');
shot('0-listo');

adb('shell', 'input tap 540 1200');
await waitFor(() => last('enter-ok') || last('enter-error ' ) || read().log.some((l) => /enter-error/.test(l.tag)), 8000);
await sleep(2500);
mark('tras-tocar');
shot('1-pantalla-completa');

adb('shell', 'input swipe 540 5 540 700 300');
await sleep(2500);
mark('tras-deslizar-arriba');
shot('2-tras-deslizar-arriba');

adb('shell', 'input swipe 540 2395 540 1700 300');
await sleep(2500);
mark('tras-deslizar-abajo');
shot('3-tras-deslizar-abajo');

adb('shell', 'input swipe 3 1200 600 1200 300');
await sleep(2500);
mark('tras-deslizar-lateral');
shot('4-tras-deslizar-lateral');

adb('shell', 'input keyevent KEYCODE_BACK');
await sleep(2500);
mark('tras-volver');
shot('5-tras-volver');

adb('shell', 'input keyevent KEYCODE_HOME');
await sleep(1500);
save(`${NAME}.json`, out);
