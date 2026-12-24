// SPDX-License-Identifier: GPL-3.0-or-later
// The actor's device services on a real Android phone, in its Chrome: the
// battery as the browser reads it against the system's, the screen kept on
// (also after leaving Chrome and coming back), the orientation lock against
// a rotation forced by the system, and what the screen's cutouts leave to the
// stage in portrait and landscape. Over the cable (adb reverse) and CDP; real
// taps through adb, the rest from the page. In silence (`?mute`).
// While CDP is attached, Chrome keeps the screen on by itself (seen on the
// Xiaomi, Chrome 158, 2026-12-06), so whether the page keeps it on is read
// from the system with CDP detached; the test connects again afterwards.
// Taps are made with CDP detached too: a full screen entered with it attached
// keeps the room of Chrome's bars.
// The system's rotation settings are put back as they were, also on failure.
// Needs the dev server, adb with input allowed, and the phone unlocked.
//   node packages/app/e2e/device.phone.mjs
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { isError } from './console.mjs';

const ADB = process.env.ADB || 'adb';
const PORT = Number(process.env.SIM_PORT ?? 5181);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...a) => spawnSync(ADB, a, { encoding: 'utf8' }).stdout.trim();
const step = (label, data) => console.log(`  ${label}${data === undefined ? '' : ' ' + JSON.stringify(data)}`);
/** Polls on a timer: requestAnimationFrame, Playwright's default, does not run in a hidden page. */
const poll = { timeout: 8000, polling: 200 };

/** The window that keeps the screen on, as the system sees it. */
const holdScreen = () => adb('shell', 'dumpsys window').match(/mHoldScreenWindow=(.*)/)?.[1].trim() ?? '?';
const keepsOn = () => /chrome/i.test(holdScreen());

/** Battery as Android reports it. */
function systemBattery() {
  const out = adb('shell', 'dumpsys battery');
  const get = (k) => out.match(new RegExp(`^\\s*${k}: (.*)$`, 'm'))?.[1].trim();
  const plugged = ['AC powered', 'USB powered', 'Wireless powered', 'Dock powered'].some((k) => get(k) === 'true');
  return { level: Number(get('level')) / Number(get('scale') ?? 100), plugged, status: Number(get('status')) };
}

const rotation = { auto: adb('shell', 'settings get system accelerometer_rotation'), user: adb('shell', 'settings get system user_rotation') };
const restoreRotation = () => {
  adb('shell', `settings put system user_rotation ${rotation.user}`);
  adb('shell', `settings put system accelerometer_rotation ${rotation.auto}`);
};

adb('forward', 'tcp:9222', 'localabstract:chrome_devtools_remote');
adb('reverse', `tcp:${PORT}`, `tcp:${PORT}`);
const url = `http://localhost:${PORT}/?example=marta&actor&mute&t=${Date.now()}`;
adb('shell', `am start -a android.intent.action.VIEW -d '${url}' com.android.chrome`);

/** What the page sees: services, orientation, viewport, insets and where the device's screen falls. */
const look = (page) =>
  page.evaluate(() => {
    const probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;visibility:hidden;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
    document.body.append(probe);
    const cs = getComputedStyle(probe);
    const insets = { top: parseFloat(cs.paddingTop), right: parseFloat(cs.paddingRight), bottom: parseFloat(cs.paddingBottom), left: parseFloat(cs.paddingLeft) };
    probe.remove();
    const r = document.querySelector('[data-device]')?.getBoundingClientRect();
    const s = globalThis.simServices;
    return {
      services: { ...s.status.value },
      sentinel: s.wake ? { released: s.wake.released } : null,
      visibility: document.visibilityState,
      fullscreen: document.fullscreenElement !== null,
      orientation: screen.orientation.type,
      viewport: { w: innerWidth, h: innerHeight },
      screen: { w: screen.width, h: screen.height },
      insets,
      screenRect: r ? { x: Math.round(r.x * 10) / 10, y: Math.round(r.y * 10) / 10, w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10 } : null,
    };
  });

/** How much of the device's screen falls under each inset, in CSS px. */
const underInsets = (v) => ({
  top: Math.max(0, v.insets.top - v.screenRect.y),
  bottom: Math.max(0, v.screenRect.y + v.screenRect.h - (v.viewport.h - v.insets.bottom)),
  left: Math.max(0, v.insets.left - v.screenRect.x),
  right: Math.max(0, v.screenRect.x + v.screenRect.w - (v.viewport.w - v.insets.right)),
});

/** The page covers the whole screen: no browser bars left (1-2 px of rounding). */
const fillsScreen = (v) => {
  const [long, short] = [Math.max(v.screen.w, v.screen.h), Math.min(v.screen.w, v.screen.h)];
  const landscape = v.viewport.w > v.viewport.h;
  return Math.abs(v.viewport.w - (landscape ? long : short)) <= 2 && Math.abs(v.viewport.h - (landscape ? short : long)) <= 2;
};

/** A real tap, a user gesture for the page; at half the short side on both axes, on screen in either orientation. */
function tapMiddle() {
  const [w, h] = adb('shell', 'wm size').match(/(\d+)x(\d+)/).slice(1).map(Number);
  const c = Math.round(Math.min(w, h) / 2);
  adb('shell', `input tap ${c} ${c}`);
}

/** Turns the system to landscape for 2 s, as a turned phone would, and reads the page meanwhile. */
async function rotatedBySystem(page) {
  adb('shell', 'settings put system accelerometer_rotation 0');
  adb('shell', 'settings put system user_rotation 1');
  await sleep(2000);
  const v = await look(page);
  restoreRotation();
  await sleep(1500);
  return v;
}

const errors = [];
let phone = null;

/** Attaches over CDP and finds the actor's tab. */
async function attach() {
  for (let i = 0; i < 8 && !phone; i++) {
    try {
      phone = await chromium.connectOverCDP('http://localhost:9222');
    } catch {
      await sleep(2000);
    }
  }
  assert.ok(phone, 'connected to the phone');
  let page = null;
  for (let t0 = Date.now(); Date.now() - t0 < 20000 && !page; await sleep(500)) {
    for (const c of phone.contexts()) for (const p of c.pages()) if (p.url().startsWith(url)) page = p;
  }
  assert.ok(page, 'actor tab found on the phone');
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => isError(m) && errors.push(m.text()));
  return page;
}

/** Detaches, so the system's view of the screen is the page's alone. The tab stays open. */
async function detach() {
  await phone?.close().catch(() => {});
  phone = null;
  await sleep(1500);
}

let failed = false;
try {
  step('rotation settings before', rotation);
  await sleep(2500);
  let page = await attach();
  await page.waitForFunction(() => globalThis.simHost && globalThis.simServices && document.querySelector('[data-device]'), null, { ...poll, timeout: 20000 });
  step('actor on the phone', await page.evaluate(() => navigator.userAgent.match(/Chrome\/[\d.]+/)?.[0]));

  // Battery: the page's reading is the system's, exactly.
  const battery = await page.evaluate(async () => {
    if (!navigator.getBattery) return null;
    const b = await navigator.getBattery();
    return { level: b.level, charging: b.charging, chargingTime: b.chargingTime, dischargingTime: b.dischargingTime };
  });
  const sys = systemBattery();
  step('battery', { page: battery, system: sys });
  assert.ok(battery, 'getBattery in Chrome for Android');
  assert.equal(battery.level, sys.level, 'same level as the system');
  assert.equal(battery.charging, sys.plugged, 'charging as the system says it is plugged');

  // One real tap: full screen, screen on and orientation, all at once.
  const before = await look(page);
  assert.deepEqual([before.services.fullscreen, before.services.wakeLock, before.services.orientation], [false, false, false], 'nothing asked before the tap');
  await detach();
  step('before the tap, CDP detached', { hold: holdScreen() });
  assert.equal(keepsOn(), false, 'nothing of Chrome keeps the screen on before the tap');
  tapMiddle();
  await sleep(2500);
  step('after the tap, CDP detached', { hold: holdScreen() });
  assert.equal(keepsOn(), true, 'the page keeps the screen on');
  page = await attach();
  await page.waitForFunction(() => {
    const s = globalThis.simServices.status.value;
    return s.fullscreen && s.wakeLock && s.orientation;
  }, null, poll);
  const entered = await look(page);
  step('after the tap', entered);
  assert.equal(entered.orientation, 'portrait-primary', 'locked in portrait');
  assert.ok(fillsScreen(entered), 'full screen covers the whole screen');
  step('portrait: device screen under the insets (CSS px)', underInsets(entered));

  // Orientation lock against the system: force landscape while locked in portrait.
  const forced = await rotatedBySystem(page);
  step('system rotated to landscape while locked', { orientation: forced.orientation, viewport: forced.viewport });
  assert.equal(forced.orientation, 'portrait-primary', 'the lock holds against the system rotation');

  // Leave Chrome and come back: the lock is dropped while hidden and taken again on return.
  await detach();
  adb('shell', 'input keyevent KEYCODE_HOME');
  await sleep(2500);
  step('hidden, CDP detached', { hold: holdScreen() });
  assert.equal(keepsOn(), false, 'nothing of Chrome keeps the screen on while hidden');
  // The page itself is not read while hidden: Chrome freezes a background tab, and CDP gets no answer.
  // Not `monkey`: even with one event it may turn the display and leave auto-rotate on.
  adb('shell', 'am start -n com.android.chrome/com.google.android.apps.chrome.Main');
  await sleep(3000);
  step('back, CDP detached', { hold: holdScreen() });
  assert.equal(keepsOn(), true, 'the page keeps the screen on again, without a tap');
  page = await attach();
  await page.waitForFunction(() => document.visibilityState === 'visible' && globalThis.simServices.wake && !globalThis.simServices.wake.released, null, poll);
  const back = await look(page);
  step('back', { visibility: back.visibility, services: back.services, sentinel: back.sentinel, fullscreen: back.fullscreen, orientation: back.orientation, viewport: back.viewport });

  // Whatever was lost with the page hidden, the next touch asks for it again. Tapped with CDP
  // detached: with it attached, Chrome 158 reports full screen but keeps its bars' room (366 × 675).
  await detach();
  tapMiddle();
  await sleep(2500);
  page = await attach();
  await page.waitForFunction(() => {
    const s = globalThis.simServices.status.value;
    return document.fullscreenElement !== null && s.wakeLock && s.orientation;
  }, null, poll);
  await sleep(1000);
  const again = await look(page);
  step('after a second tap', { services: again.services, fullscreen: again.fullscreen, orientation: again.orientation, viewport: again.viewport });
  assert.ok(fillsScreen(again), 'full screen again after coming back');
  const forcedAgain = await rotatedBySystem(page);
  step('system rotated to landscape after coming back', { orientation: forcedAgain.orientation, viewport: forcedAgain.viewport });
  assert.equal(forcedAgain.orientation, 'portrait-primary', 'locked again after coming back');

  // Control: without the lock the same setting turns the page, so the checks above mean something.
  adb('shell', 'settings put system accelerometer_rotation 0');
  adb('shell', 'settings put system user_rotation 1');
  await page.evaluate(() => screen.orientation.unlock());
  await page.waitForFunction(() => screen.orientation.type.startsWith('landscape'), null, poll);
  const unlocked = await look(page);
  step('unlocked: follows the system', { orientation: unlocked.orientation, viewport: unlocked.viewport });
  restoreRotation();

  // Safe areas, landscape: the browser's own lock, since the example has no landscape phone.
  await page.evaluate(() => screen.orientation.lock('landscape'));
  await page.waitForFunction(() => screen.orientation.type.startsWith('landscape'), null, poll);
  await sleep(1000);
  const land = await look(page);
  step('landscape', { orientation: land.orientation, viewport: land.viewport, insets: land.insets, screenRect: land.screenRect });
  assert.ok(fillsScreen(land), 'full screen covers the whole screen in landscape');
  step('landscape: device screen under the insets (CSS px)', underInsets(land));

  assert.deepEqual(errors, [], 'no errors in the console');
  step('device services: ok');
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  restoreRotation();
  step('rotation settings after', { auto: adb('shell', 'settings get system accelerometer_rotation'), user: adb('shell', 'settings get system user_rotation') });
  try {
    phone ??= await chromium.connectOverCDP('http://localhost:9222');
    for (const c of phone.contexts()) for (const p of c.pages()) if (p.url().startsWith(url)) await p.close().catch(() => {});
  } catch {}
  await phone?.close().catch(() => {});
  adb('forward', '--remove', 'tcp:9222');
  adb('reverse', '--remove', `tcp:${PORT}`);
}
process.exit(failed ? 1 : 0);
