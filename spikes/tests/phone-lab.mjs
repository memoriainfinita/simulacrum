import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { RESULTS } from './lib.mjs';

const ADB = process.env.ADB || 'adb';
const PKG = 'org.chromium.webapk.a5910dca2466f1947_v2';
const SCALE = 1080 / 367;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...a) => execFileSync(ADB, a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
const sh = (cmd) => adb('shell', cmd);
const LAB = join(RESULTS, 'phone', 'pwa-lab.json');
const run = { steps: [] };

const fg = () => {
  const t = sh('dumpsys activity activities');
  const i = t.indexOf('topResumedActivity');
  if (i < 0) return '';
  const head = t.slice(Math.max(0, i - 700), i + 260);
  const line = (head.split('\n').find((l) => l.includes('topResumedActivity')) || '').trim().slice(0, 160);
  const mine = head.includes('webapk.a5910dca2466f1947_v2') && line.includes('SameTaskWebApkActivity');
  return (mine ? 'MIA ' : 'OTRA ') + line;
};
const inPwa = () => fg().startsWith('MIA');
const labLines = () => (existsSync(LAB) ? JSON.parse(readFileSync(LAB, 'utf8')).lines : []);
let seen = 0;
const newLines = () => { const l = labLines(); const n = l.slice(seen); seen = l.length; return n; };
let launchN = 0;
const launch = () => {
  launchN++;
  sh(`am start -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d 'http://localhost:5180/pwa/index.html?pwa=1&run=${Date.now()}_${launchN}' -n ${PKG}/org.chromium.webapk.shell_apk.h2o.H2OTransparentLauncherActivity`);
};
const css = (x, y) => [Math.round(x * SCALE), Math.round(y * SCALE)];
const kbd = () => /mInputShown=true|mIsInputViewShown=true/.test(sh("dumpsys input_method | grep -E 'mInputShown|mIsInputViewShown'"));
function step(name, extra = {}) {
  const s = { name, fg: fg().replace(/.*\{[^ ]+ [^ ]+ /, ''), inPwa: inPwa(), ...extra };
  s.log = newLines();
  run.steps.push(s);
  console.log(JSON.stringify(s));
  writeFileSync(join(RESULTS, 'lab-run.json'), JSON.stringify(run, null, 2));
  return s;
}
async function tapCss(x, y) {
  if (!inPwa()) throw new Error('la PWA no esta en primer plano, no toco: ' + fg());
  const [px, py] = css(x, y);
  sh(`input tap ${px} ${py}`);
}

mkdirSync(join(RESULTS, 'phone'), { recursive: true });
run.screenOffTimeoutMs = sh('settings get system screen_off_timeout').trim();
run.model = sh('getprop ro.product.model').trim();

// 0. fresh start
try { writeFileSync(LAB, JSON.stringify({ lines: [] })); } catch {}
seen = 0;
launch();
await sleep(4000);
step('arranque');
{
  const png = execFileSync(ADB, ['exec-out', 'screencap', '-p'], { maxBuffer: 20e6 });
  writeFileSync(join(RESULTS, 'phone', 'lab-start.png'), png);
}

// 1. keyboard
await tapCss(183, 66); await sleep(1500);
step('teclado inputmode=none', { keyboardShown: kbd() });
await tapCss(183, 600); await sleep(800);
await tapCss(183, 128); await sleep(1500);
step('teclado normal', { keyboardShown: kbd() });
await tapCss(183, 600); await sleep(800);
step('teclado cerrado', { keyboardShown: kbd() });

// 2. back trap (the tap above already armed it)
for (let i = 1; i <= 3; i++) {
  sh('input keyevent KEYCODE_BACK');
  await sleep(1300);
  step(`volver x${i}`);
  if (!inPwa()) { launch(); await sleep(3000); step('relanzada tras volver'); }
}

// 3. system edge gestures (no screenshots: the notification shade could show private content)
if (inPwa()) {
  sh('input swipe 540 4 540 900 250'); await sleep(1500);
  step('deslizar desde borde superior');
  sh('cmd statusbar collapse'); await sleep(1200);
  step('tras cerrar la sombra');
}
if (!inPwa()) { launch(); await sleep(3000); step('relanzada'); }
if (inPwa()) {
  sh('input swipe 540 2398 540 2000 250'); await sleep(1500);
  step('deslizar desde borde inferior');
}
if (!inPwa()) { launch(); await sleep(3000); step('relanzada'); }
if (inPwa()) {
  sh('input swipe 3 1200 700 1200 250'); await sleep(1500);
  step('deslizar desde borde izquierdo');
}
if (!inPwa()) { launch(); await sleep(3000); step('relanzada'); }

// 4. home and return
sh('input keyevent KEYCODE_HOME'); await sleep(1500);
step('inicio');
launch(); await sleep(3500);
step('vuelta desde inicio');

// 5. download
await tapCss(183, 190); await sleep(3500);
step('descarga', { fileOnPhone: sh('ls -la /sdcard/Download/ 2>&1 | grep -i simulacrum-lab').trim() });

// 6. audio, silent
if (inPwa()) { await tapCss(183, 252); await sleep(8000); step('audio mudo'); }

// 7. fps
if (inPwa()) { await tapCss(183, 314); await sleep(4000); step('fps'); }

// 8. wake lock
run.wake = [];
if (inPwa()) {
  await tapCss(183, 376); await sleep(1500);
  step('wake lock pedido');
  for (let i = 0; i < 4; i++) {
    await sleep(15000);
    const p = sh('dumpsys power');
    run.wake.push({ afterSec: (i + 1) * 15, wakefulness: (p.match(/mWakefulness=(\w+)/) || [])[1], webapkLock: /WAKE_LOCK.*webapk/i.test(p) || p.includes(PKG), fg: inPwa() });
  }
  await sleep(10000);
  step('wake lock +60 s');
}
console.log(JSON.stringify(run.wake));
writeFileSync(join(RESULTS, 'lab-run.json'), JSON.stringify(run, null, 2));
console.log('listo');
