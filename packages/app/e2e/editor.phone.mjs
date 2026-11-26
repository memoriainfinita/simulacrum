// SPDX-License-Identifier: GPL-3.0-or-later
// The editor on a real Android phone, by touch, through its Chrome (CDP over
// adb): the phone layout at the phone's own width, then the dock at a tablet
// width forced on the same page. Silent: the previews are muted. Needs the dev
// server (pnpm --dir packages/app dev), adb, the phone unlocked with Chrome open.
//   node packages/app/e2e/editor.phone.mjs
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const ADB = process.env.ADB || 'adb';
const PORT = Number(process.env.SIM_PORT ?? 5181);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...a) => spawnSync(ADB, a, { encoding: 'utf8' });

adb('forward', 'tcp:9222', 'localabstract:chrome_devtools_remote');
adb('reverse', `tcp:${PORT}`, `tcp:${PORT}`);
const url = `http://localhost:${PORT}/?editor&mute&t=${Date.now()}`;
adb('shell', `am start -a android.intent.action.VIEW -d '${url}' com.android.chrome`);

const step = (label, data) => console.log(`  ${label}${data === undefined ? '' : ' ' + JSON.stringify(data)}`);
let phone;
let failed = false;
try {
  await sleep(2500);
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
    for (const c of phone.contexts()) for (const p of c.pages()) if (p.url() === url) page = p;
  }
  assert.ok(page, 'editor tab found on the phone');
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  // A build installed on the phone earlier (the PWA) would answer instead of the dev server.
  const stale = await page.evaluate(async () => {
    const regs = (await navigator.serviceWorker?.getRegistrations()) ?? [];
    for (const r of regs) await r.unregister();
    for (const k of await caches.keys()) await caches.delete(k);
    return regs.length;
  });
  if (stale) {
    step('removed a service worker left on this origin', stale);
    await page.reload();
  }
  await page.waitForFunction(() => globalThis.simEditor !== undefined, null, { timeout: 15000 });
  // The editor keeps its project in the browser: start from the example, whatever an earlier run left.
  const kept = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const req = indexedDB.open('simulacrum');
        req.onsuccess = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('projects')) return (db.close(), resolve(false));
          const tx = db.transaction('projects', 'readwrite');
          tx.objectStore('projects').delete(globalThis.simEditor.store.project.value.id);
          tx.oncomplete = () => (db.close(), resolve(true));
        };
        req.onerror = () => resolve(false);
      }),
  );
  if (kept) {
    await page.reload();
    await page.waitForFunction(() => globalThis.simEditor !== undefined, null, { timeout: 15000 });
  }
  step('opened', await page.evaluate(() => ({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio, touch: navigator.maxTouchPoints })));

  const cdp = await page.context().newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const tap = async (p) => {
    await touch('touchStart', p.x, p.y);
    await sleep(60);
    await touch('touchEnd', p.x, p.y);
    await sleep(350);
  };
  const drag = async (a, b, hold = 0) => {
    await touch('touchStart', a.x, a.y);
    if (hold) await sleep(hold);
    for (let i = 1; i <= 16; i++) {
      await touch('touchMove', a.x + ((b.x - a.x) * i) / 16, a.y + ((b.y - a.y) * i) / 16);
      await sleep(16);
    }
    await sleep(150);
    await touch('touchEnd', b.x, b.y);
    await sleep(500);
  };
  const press = async (p, ms) => {
    await touch('touchStart', p.x, p.y);
    await sleep(ms);
    await touch('touchEnd', p.x, p.y);
    await sleep(400);
  };
  const center = async (locator) => {
    const b = await locator.boundingBox();
    assert.ok(b, 'element on screen');
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  const groups = () =>
    page.evaluate(() =>
      globalThis.simEditor.dock.value.api.groups
        .map((g) => ({ r: g.element.getBoundingClientRect(), ids: g.panels.map((p) => p.id) }))
        .sort((a, b) => (Math.abs(a.r.left - b.r.left) > 4 ? a.r.left - b.r.left : a.r.top - b.r.top))
        .map((g) => g.ids),
    );
  const draws = () => page.evaluate(() => [...globalThis.simEditor.previews.values()].map((h) => h.draws));

  // Phone layout, at the phone's width.
  await page.locator('.sim-phone-nav').waitFor();
  const nav = page.locator('.sim-phone-nav');
  await tap(await center(nav.getByRole('button', { name: /^(Más|More)$/ })));
  await tap(await center(page.getByRole('menuitemradio', { name: /^(Escenario|Stage)$/ })));
  await page.waitForFunction(() => document.querySelectorAll('.sim-phone-view [data-preview] [data-device]').length === 2, null, { timeout: 10000 });
  const d0 = await draws();
  await sleep(600);
  assert.ok((await draws()).every((n, i) => n > d0[i]), 'previews draw on the phone');
  step('phone: stage by the bottom bar, previews drawing');
  await tap(await center(page.locator('.sim-phone-view [data-preview]').nth(1).locator('figcaption button')));
  await page.waitForFunction(() => document.querySelector('.sim-phone-view [data-enlarged]') !== null);
  await tap(await center(page.locator('.sim-phone-view [data-preview]').nth(1).locator('figcaption button')));
  await page.waitForFunction(() => document.querySelector('.sim-phone-view [data-enlarged]') === null);
  step('phone: a preview enlarged and back by touch');
  await tap(await center(page.getByRole('button', { name: 'Inspector' })));
  await page.locator('.sim-sheet [data-panel="inspector"]').waitFor();
  await tap(await center(nav.getByRole('button', { name: /^(Mapa|Map)$/ })));
  await page.locator('.sim-phone-view [data-panel="map"]').waitFor();
  step('phone: inspector sheet, then the map');

  // The map by touch: a tap selects a screen and opens its sheet; a node dragged with the finger is one step.
  await tap(await center(page.getByRole('button', { name: 'Inspector', expanded: true })));
  await page.locator('.sim-sheet').waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.querySelectorAll('.sim-phone-view [data-screen-node]').length === 4, null, { timeout: 10000 });
  await sleep(400);
  await tap(await center(page.locator('[data-screen-node="s-call"]')));
  await page.locator('.sim-sheet .sim-inspector input:not([type])').waitFor();
  assert.equal(await page.locator('.sim-sheet .sim-inspector input:not([type])').inputValue(), 'Llamada');
  step('phone map: a tap on a screen opens its inspector sheet');
  await tap(await center(page.getByRole('button', { name: 'Inspector', expanded: true })));
  await page.locator('.sim-sheet').waitFor({ state: 'detached' });
  const chat = page.locator('[data-screen-node="s-chat"]');
  const c0 = await chat.boundingBox();
  await drag({ x: c0.x + c0.width / 2, y: c0.y + 12 }, { x: c0.x + c0.width / 2, y: c0.y + 92 });
  const moved = await page.evaluate(() => ({ steps: globalThis.simEditor.store.history.value.done.length, map: globalThis.simEditor.store.participant.value.screens[2].map ?? null }));
  step('phone map: node dragged by touch', moved);
  assert.equal(await page.locator('.sim-sheet').count(), 0, 'moving a node does not open the sheet');
  assert.equal(moved.steps, 1, 'one step');
  assert.ok(moved.map && moved.map.y > 0, 'saved lower');
  await tap(await center(page.getByRole('button', { name: /^(Deshacer|Undo)$/ })));
  await page.waitForFunction(() => globalThis.simEditor.store.participant.value.screens.every((s) => s.map === undefined));
  step('phone map: Deshacer by touch puts it back');
  await sleep(700);
  const view0 = await page.evaluate(() => document.querySelector('.sim-phone-view .react-flow__viewport').style.transform);
  const pane = await page.locator('.sim-phone-view .react-flow__pane').boundingBox();
  // A finger rests a moment before it moves; without that pause d3-zoom takes the first moves as part of a tap.
  await drag({ x: pane.x + pane.width / 2, y: pane.y + pane.height - 40 }, { x: pane.x + pane.width / 2 - 60, y: pane.y + pane.height - 90 }, 50);
  const view1 = await page.evaluate(() => document.querySelector('.sim-phone-view .react-flow__viewport').style.transform);
  assert.notEqual(view1, view0, 'the view pans with the finger');
  assert.equal(await page.evaluate(() => globalThis.simEditor.store.history.value.done.length), 0, 'panning is not an edit');
  step('phone map: the view pans with the finger, no edit');

  // The dock, at a tablet's width on the same phone and the same touch screen.
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1024, height: 640, deviceScaleFactor: 0, mobile: true });
  await page.waitForFunction(() => innerWidth === 1024 && document.querySelector('.dv-tab') !== null, null, { timeout: 10000 });
  // From the built-in scene layout, whatever an earlier run left.
  await page.evaluate(() => globalThis.simEditor.dock.value.load({ id: 'scene', name: '', dock: null }));
  await sleep(500);
  const start = await groups();
  assert.deepEqual(start, [['stage'], ['timeline'], ['map', 'screen', 'system'], ['inspector']]);
  step('dock at 1024 px', start);

  // A tap on a tab shows its panel.
  await tap(await center(page.locator('.dv-tab', { hasText: /^(Pantalla|Screen)$/ })));
  assert.equal(await page.evaluate(() => globalThis.simEditor.dock.value.api.activePanel?.id), 'screen');
  step('tap on a tab shows its panel');

  // A tab dragged by touch into another group.
  await page.evaluate(() => (globalThis.__hosts = [...globalThis.simEditor.previews.values()]));
  await drag(await center(page.locator('.dv-tab', { hasText: /^(Pantalla|Screen)$/ })), await center(page.locator('.dv-groupview').filter({ hasText: 'Inspector' }).locator('.dv-content-container')));
  const afterDrag = await groups();
  step('tab dragged by touch', afterDrag);
  assert.ok(afterDrag.some((g) => g.includes('inspector') && g.includes('screen')), 'screen moved next to the inspector');

  // A long press on a tab opens its menu; a tap on an item moves the panel.
  await press(await center(page.locator('.dv-tab', { hasText: /^(Línea de tiempo|Timeline)$/ })), 700);
  const menu = page.getByRole('menu');
  await menu.waitFor({ timeout: 3000 });
  await sleep(300);
  assert.equal(await menu.count(), 1, 'menu still open after lifting the finger');
  await tap(await center(menu.getByRole('menuitem', { name: /(Escenario|Stage)$/ })));
  const afterMenu = await groups();
  step('long press menu moved the timeline', afterMenu);
  assert.ok(afterMenu.some((g) => g.includes('stage') && g.includes('timeline')), 'timeline next to the stage');

  // A splitter dragged by touch, away from where splitters cross.
  const sash = await page.evaluate(() => {
    const r = [...document.querySelectorAll('.dv-sash')].map((s) => s.getBoundingClientRect()).filter((r) => r.height > r.width).sort((a, b) => b.height - a.height)[0];
    return { x: r.x + r.width / 2, y: r.y + r.height / 4 };
  });
  const sashX = () => page.evaluate(() => [...document.querySelectorAll('.dv-sash')].map((s) => s.getBoundingClientRect()).filter((r) => r.height > r.width).sort((a, b) => b.height - a.height)[0].x);
  const x0 = await sashX();
  await drag(sash, { x: sash.x - 80, y: sash.y });
  const x1 = await sashX();
  step('splitter dragged by touch', { from: Math.round(x0), to: Math.round(x1) });
  assert.ok(Math.abs(x1 - x0 + 80) <= 6, 'splitter followed the finger');
  // A double tap puts it back.
  const sash2 = { x: x1 + 2, y: sash.y };
  await touch('touchStart', sash2.x, sash2.y);
  await sleep(40);
  await touch('touchEnd', sash2.x, sash2.y);
  await sleep(120);
  await touch('touchStart', sash2.x, sash2.y);
  await sleep(40);
  await touch('touchEnd', sash2.x, sash2.y);
  await sleep(500);
  const x2 = await sashX();
  step('splitter double tapped', { to: Math.round(x2) });
  assert.ok(Math.abs(x2 - x0) <= 3, 'double tap put the splitter back');

  // Enlarging a preview in the dock by touch (with renderer 'always' the content sits in dockview's overlay, outside the group).
  await tap(await center(page.locator('.dv-tab', { hasText: /^(Escenario|Stage)$/ })));
  await tap(await center(page.locator('[data-preview]').first().locator('figcaption button')));
  await page.waitForFunction(() => document.querySelector('[data-enlarged]') !== null);
  await tap(await center(page.locator('[data-preview][data-enlarged]').locator('figcaption button')));
  step('dock: a preview enlarged and back by touch');

  assert.ok(await page.evaluate(() => [...globalThis.simEditor.previews.values()].every((h, i) => h === globalThis.__hosts[i])), 'previews kept through every move');
  assert.deepEqual(errors, []);
  step('previews kept, no errors');

  // Leave the user's layout as it came.
  await page.evaluate(() => {
    const d = globalThis.simEditor.dock.value;
    d.load({ id: 'scene', name: '', dock: null });
  });
  await cdp.send('Emulation.clearDeviceMetricsOverride');
} catch (e) {
  failed = true;
  console.error('  FAILED', e);
} finally {
  try {
    if (phone) await phone.close();
  } catch {}
  adb('forward', '--remove', 'tcp:9222');
  adb('reverse', '--remove', `tcp:${PORT}`);
}
process.exit(failed ? 1 : 0);
