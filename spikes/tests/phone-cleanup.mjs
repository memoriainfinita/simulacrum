import { spawnSync } from 'node:child_process';
import { chromium } from 'playwright-core';

const ADB = process.env.ADB || 'D:\\Android\\Sdk\\platform-tools\\adb.exe';
const adb = (...a) => spawnSync(ADB, a, { encoding: 'utf8' });
const MINE = (u) => u.startsWith('http://localhost:5180/dist-flow/pages/dock.html') || u.startsWith('chrome-error://');

adb('forward', 'tcp:9222', 'localabstract:chrome_devtools_remote');
let closed = 0;
let left = 0;
try {
  const phone = await chromium.connectOverCDP('http://localhost:9222');
  for (const c of phone.contexts()) {
    for (const p of c.pages()) {
      if (MINE(p.url())) { await p.close().catch(() => {}); closed += 1; } else left += 1;
    }
  }
  await phone.close().catch(() => {});
} finally {
  adb('shell', 'input keyevent KEYCODE_HOME');
  adb('forward', '--remove', 'tcp:9222');
}
console.log(JSON.stringify({ closed, left }));
