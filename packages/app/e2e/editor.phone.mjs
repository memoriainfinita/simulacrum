// SPDX-License-Identifier: GPL-3.0-or-later
// The editor on a real Android phone, by touch, through its Chrome (CDP over
// adb): the phone layout at the phone's own width, then the dock at a tablet
// width forced on the same page. Silent: the previews are muted. Needs the dev
// server (pnpm --dir packages/app dev), adb, the phone unlocked with Chrome open.
//   node packages/app/e2e/editor.phone.mjs
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { isError } from './console.mjs';

const ADB = process.env.ADB || 'adb';
const PORT = Number(process.env.SIM_PORT ?? 5181);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...a) => spawnSync(ADB, a, { encoding: 'utf8' });

adb('forward', 'tcp:9222', 'localabstract:chrome_devtools_remote');
adb('reverse', `tcp:${PORT}`, `tcp:${PORT}`);
const url = `http://localhost:${PORT}/?example=marta&editor&mute&t=${Date.now()}`;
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
    // The editor adds the project it opened to the address.
    for (const c of phone.contexts()) for (const p of c.pages()) if (p.url().startsWith(url)) page = p;
  }
  assert.ok(page, 'editor tab found on the phone');
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => isError(m) && errors.push(m.text()));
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
  // The editor keeps its projects in the browser: start from a fresh copy of the example, whatever an earlier run left.
  const earlier = await page.evaluate(async () => {
    const n = (await indexedDB.databases()).some((d) => d.name === 'simulacrum');
    await (await navigator.storage.getDirectory()).removeEntry('projects', { recursive: true }).catch(() => {});
    await new Promise((resolve) => {
      const req = indexedDB.deleteDatabase('simulacrum');
      req.onsuccess = req.onerror = req.onblocked = () => resolve(null);
    });
    return n;
  });
  step('cleared earlier projects', earlier);
  await page.goto(url);
  await page.waitForFunction(() => globalThis.simEditor !== undefined, null, { timeout: 15000 });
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
  // Más scrolls on a short phone: bring the item into its view first, as a finger would.
  const inView = async (locator) => {
    await locator.scrollIntoViewIfNeeded();
    return center(locator);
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

  // The media library at the phone's width: two columns, chips, import decoded by the phone's Chrome.
  await tap(await center(nav.getByRole('button', { name: /^(Más|More)$/ })));
  await tap(await center(page.getByRole('menuitemradio', { name: /^(Medios|Media)$/ })));
  const library = page.locator('.sim-phone-view .sim-media');
  await page.waitForFunction(() => document.querySelectorAll('.sim-phone-view .sim-media [data-media]').length === 4, null, { timeout: 15000 });
  const layout = await page.evaluate(() => ({
    filters: getComputedStyle(document.querySelector('.sim-phone-view .sim-media-filters')).flexDirection,
    columns: getComputedStyle(document.querySelector('.sim-phone-view .sim-media-grid')).gridTemplateColumns.split(' ').length,
  }));
  step('phone media: the library', layout);
  assert.deepEqual(layout, { filters: 'row', columns: 2 });
  const files = await page.evaluate(async () => {
    const b64 = async (blob) => {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let s = '';
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(s);
    };
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 48;
    document.body.append(c);
    const g = c.getContext('2d');
    g.fillStyle = '#c33';
    g.fillRect(0, 0, 64, 48);
    const png = await new Promise((r) => c.toBlob(r, 'image/png'));
    // Two seconds of recording: shorter, the encoder has not started.
    const rec = new MediaRecorder(c.captureStream(30), { mimeType: 'video/webm' });
    const parts = [];
    rec.ondataavailable = (e) => e.data.size > 0 && parts.push(e.data);
    const done = new Promise((r) => (rec.onstop = r));
    rec.start();
    const t0 = performance.now();
    for (let i = 0; performance.now() - t0 < 2000; i++) {
      g.fillStyle = `hsl(${i * 36} 80% 50%)`;
      g.fillRect(0, 0, 64, 48);
      await new Promise((r) => requestAnimationFrame(r));
    }
    rec.stop();
    await done;
    c.remove();
    return { png: await b64(png), webm: await b64(new Blob(parts)) };
  });
  const wav = Buffer.alloc(44 + 16000);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + 16000, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(16000, 40);
  for (let i = 0; i < 8000; i++) wav.writeInt16LE(Math.round(Math.sin((i / 8000) * 2 * Math.PI * 440) * 3000), 44 + i * 2);
  await library.locator('input[data-import]').setInputFiles([
    { name: 'foto.png', mimeType: 'image/png', buffer: Buffer.from(files.png, 'base64') },
    { name: 'pitido.wav', mimeType: 'audio/wav', buffer: wav },
    { name: 'grabacion.webm', mimeType: 'video/webm', buffer: Buffer.from(files.webm, 'base64') },
  ]);
  await library.locator('.sim-media-report').waitFor({ timeout: 30000 });
  const report = await library.locator('.sim-media-report li').allTextContents();
  const imported = await page.evaluate(() => globalThis.simEditor.store.project.value.media.slice(4).map((m) => ({ name: m.name, kind: m.kind, w: m.width, d: m.durationUs })));
  step('phone media: imported', { report, imported });
  assert.match(report[0], /^3 (medios importados|media imported)$/);
  assert.deepEqual(imported.map((m) => m.kind), ['image', 'sound', 'video']);
  // Importing selected the last one and opened its Inspector as a sheet.
  await page.locator('.sim-sheet [data-inspector="media"]').waitFor();
  await tap(await center(page.getByRole('button', { name: 'Inspector', expanded: true })));
  await page.locator('.sim-sheet').waitFor({ state: 'detached' });
  await tap(await center(library.locator('[data-media="m-photo"]')));
  await page.locator('.sim-sheet [data-inspector="media"]').waitFor();
  assert.equal(await page.locator('.sim-sheet [data-inspector="media"] input:not([type])').inputValue(), 'Foto de Marta');
  await tap(await center(page.getByRole('button', { name: 'Inspector', expanded: true })));
  await page.locator('.sim-sheet').waitFor({ state: 'detached' });
  step('phone media: a tap on a card opens its Inspector sheet');

  // Variables by touch: a new one is selected and its sheet opens; undo takes it away.
  await tap(await center(nav.getByRole('button', { name: /^(Más|More)$/ })));
  await tap(await center(page.getByRole('menuitemradio', { name: /^Variables$/ })));
  const data = page.locator('.sim-phone-view .sim-data');
  await data.locator('[data-variable]').first().waitFor();
  const before = await data.locator('[data-variable]').count();
  await tap(await center(data.getByRole('button', { name: '+ Variable' })));
  await page.locator('.sim-sheet [data-inspector="variable"]').waitFor();
  assert.equal(await data.locator('[data-variable]').count(), before + 1);
  await tap(await center(page.getByRole('button', { name: 'Inspector', expanded: true })));
  await page.locator('.sim-sheet').waitFor({ state: 'detached' });
  await tap(await center(page.getByRole('button', { name: /^(Deshacer|Undo)$/ })));
  await page.waitForFunction((n) => document.querySelectorAll('.sim-phone-view .sim-data [data-variable]').length === n, before);
  step('phone variables: + Variable by touch opens its sheet; undo');

  // Rules by touch (block 7): two taps connect two screens, the pickers are sheets from the bottom.
  await tap(await center(nav.getByRole('button', { name: /^(Mapa|Map)$/ })));
  await page.waitForFunction(() => document.querySelectorAll('.sim-phone-view [data-screen-node]').length === 4, null, { timeout: 10000 });
  await sleep(500);
  const steps0 = await page.evaluate(() => globalThis.simEditor.store.history.value.done.length);
  const handle = page.locator('[data-screen-node="s-lock"] .sim-map-handle');
  const hb = await handle.boundingBox();
  // The dot is small at the map's zoom; a finger hits it 20 px out of the node, above and below (a 44 px target),
  // while a press on the node beside it still goes to the node.
  const hits = await page.evaluate(
    ([x, y]) => [[0, 0], [18, 0], [6, -20], [6, 20], [-20, 0]].map(([dx, dy]) => document.elementFromPoint(x + dx, y + dy)?.closest('.sim-map-handle') !== null),
    [hb.x + hb.width / 2, hb.y + hb.height / 2],
  );
  step('phone rules: handle', { dot: Math.round(hb.width), zoom: await page.locator('.sim-map-zoom').textContent(), hits });
  assert.deepEqual(hits, [true, true, true, true, false], 'the handle takes a finger out of the node; the node keeps its own');
  await tap(await center(handle));
  await page.locator('.sim-map-connecting').waitFor({ timeout: 3000 });
  await tap(await center(page.locator('[data-screen-node="s-battery"]')));
  const sheet = page.locator('.sim-picker');
  await sheet.waitFor();
  const placed = await page.evaluate(() => {
    const r = document.querySelector('.sim-picker').getBoundingClientRect();
    const o = document.querySelector('.sim-picker-option').getBoundingClientRect();
    return { bottom: Math.abs(Math.round(innerHeight - r.bottom)), width: Math.abs(Math.round(r.width - innerWidth)), option: Math.round(o.height) };
  });
  step('phone rules: event picker as a sheet', placed);
  assert.deepEqual([placed.bottom, placed.width], [0, 0], 'the picker is a sheet along the bottom');
  assert.ok(placed.option >= 44, 'options big enough for a finger');
  await tap(await center(sheet.getByRole('option', { name: /^(Pulsación larga|Long press)$/ })));
  await sheet.getByRole('heading', { name: /^(Dónde|Where)$/ }).waitFor();
  await tap(await center(sheet.getByRole('option', { name: /^(La pantalla|The screen) Bloqueo$/ })));
  await page.locator('.sim-sheet .sim-breadcrumb').waitFor();
  const connected = await page.evaluate(() => {
    const s = globalThis.simEditor.store;
    const sel = s.selection.value;
    const lock = s.participant.value.screens.find((x) => x.id === 's-lock');
    return { sel: sel.kind, label: s.history.value.done.at(-1).label.code, rule: lock.rules.find((r) => r.id === sel.ruleId) };
  });
  step('phone rules: connected by two taps, the rule open in the sheet', connected);
  assert.equal(connected.label, 'connect');
  assert.deepEqual(connected.rule.event, { type: 'longPress' });
  assert.deepEqual(connected.rule.actions, [{ type: 'goTo', screenId: 's-battery' }]);
  const addAction = page.locator('.sim-sheet').getByRole('button', { name: /^(\+ Acción|\+ Action)$/ });
  // The sheet scrolls: the button is brought into its view, as a finger would.
  await addAction.scrollIntoViewIfNeeded();
  await sleep(300);
  await tap(await center(addAction));
  await sheet.waitFor();
  const vibrate = sheet.getByRole('option', { name: /^(Vibrar|Vibrate)$/ });
  await vibrate.scrollIntoViewIfNeeded();
  await sleep(300);
  await tap(await center(vibrate));
  await sheet.waitFor({ state: 'detached' });
  assert.deepEqual(await page.evaluate(() => globalThis.simEditor.store.participant.value.screens[0].rules.at(-1).actions.map((a) => a.type)), ['goTo', 'vibrate']);
  await tap(await center(page.getByRole('button', { name: 'Inspector', expanded: true })));
  await page.locator('.sim-sheet').waitFor({ state: 'detached' });
  for (let i = 0; i < 2; i++) await tap(await center(page.getByRole('button', { name: /^(Deshacer|Undo)$/ })));
  assert.equal(await page.evaluate(() => globalThis.simEditor.store.history.value.done.length), steps0, 'both steps undone');
  step('phone rules: an action picked by finger; undone');

  // The screen editor by touch (block 8, board M1).
  const closeSheet = async () => {
    await tap(await center(page.getByRole('button', { name: 'Inspector', expanded: true })));
    await page.locator('.sim-sheet').waitFor({ state: 'detached' });
  };
  const doneSteps = () => page.evaluate(() => globalThis.simEditor.store.history.value.done.length);
  const selectedEl = () => page.evaluate(() => globalThis.simEditor.store.selection.value?.elementId ?? null);
  const elementNow = (id) => page.evaluate((id) => globalThis.simEditor.store.participant.value.screens.flatMap((s) => s.elements).find((e) => e.id === id) ?? null, id);
  const screenSteps0 = await doneSteps();
  await tap(await center(nav.getByRole('button', { name: /^(Pantalla|Screen)$/ })));
  const sp = page.locator('.sim-phone-view .sim-screen-panel');
  await sp.locator('.sim-screen-device').waitFor();
  // Bloqueo, from the menu of screens (choosing it opens its sheet).
  await sp.locator('.sim-screen-select select').selectOption('s-lock');
  await page.locator('.sim-sheet .sim-inspector').waitFor();
  await closeSheet();
  await sp.locator('[data-box="e-clock"]').waitFor();
  await sleep(400);
  const fitted = await page.evaluate(() => {
    const vp = document.querySelector('.sim-phone-view .sim-screen-viewport').getBoundingClientRect();
    const d = document.querySelector('.sim-phone-view .sim-screen-device').getBoundingClientRect();
    return { viewport: Math.round(vp.width), device: Math.round(d.width), select: getComputedStyle(document.querySelector('.sim-phone-view .sim-screen-select')).display };
  });
  step('phone screen: canvas', fitted);
  assert.ok(Math.abs(fitted.device - (fitted.viewport - 48)) <= 2, 'the screen fits the width');
  assert.notEqual(fitted.select, 'none', 'screens as a menu');

  // A tap selects and opens the sheet. The screen opens with its top in view; the canvas
  // is short on a phone, so this comes before the button added below moves the view.
  const clockVisible = await page.evaluate(() => {
    const c = document.querySelector('.sim-phone-view [data-box="e-clock"]').getBoundingClientRect();
    const v = document.querySelector('.sim-phone-view .sim-screen-viewport').getBoundingClientRect();
    return c.top >= v.top && c.bottom <= v.bottom;
  });
  assert.ok(clockVisible, 'the clock is in view when the screen opens');
  await tap(await center(sp.locator('[data-box="e-clock"]')));
  assert.equal(await selectedEl(), 'e-clock');
  await page.locator('.sim-sheet .sim-inspector').waitFor();
  await closeSheet();

  // The palette is a sheet from the bottom.
  await tap(await center(sp.getByRole('button', { name: /^(\+ Elemento|\+ Element)$/ })));
  const palette = page.locator('.sim-picker');
  await palette.waitFor();
  await tap(await center(palette.getByRole('option', { name: /^(Botón|Button)$/ })));
  await palette.waitFor({ state: 'detached' });
  const added = await selectedEl();
  assert.equal((await elementNow(added)).type, 'button');
  await page.locator('.sim-sheet .sim-inspector').waitFor();
  await closeSheet();
  step('phone screen: palette sheet adds a button, its Inspector opens');

  // A finger dragging an element moves it, one step, and opens nothing.
  let st = await doneSteps();
  const b0 = (await elementNow(added)).frame;
  const bc = await center(sp.locator(`[data-box="${added}"]`));
  await drag(bc, { x: bc.x + 50, y: bc.y - 60 });
  const b1 = (await elementNow(added)).frame;
  assert.ok(b1.x > b0.x && b1.y < b0.y, JSON.stringify([b0, b1]));
  assert.equal(await doneSteps(), st + 1, 'a move is one step');
  assert.equal(await page.locator('.sim-sheet').count(), 0, 'moving opens no sheet');
  step('phone screen: finger drag moves, one step, no sheet', { from: b0, to: b1 });

  // A tap on the added button selects it; the handles take a finger (44 px).
  await tap(await center(sp.locator(`[data-box="${added}"]`)));
  await page.locator('.sim-sheet .sim-inspector').waitFor();
  await closeSheet();
  const grab = await page.evaluate(() => {
    const h = document.querySelector('.sim-phone-view .sim-handle[data-handle="se"]');
    const b = getComputedStyle(h, '::before');
    return Math.round(h.getBoundingClientRect().width - 2 * parseFloat(b.top));
  });
  assert.ok(grab >= 44, `handle grab area ${grab}`);
  st = await doneSteps();
  const se = await center(sp.locator('.sim-handle[data-handle="se"]'));
  await drag(se, { x: se.x + 40, y: se.y + 30 });
  const b2 = (await elementNow(added)).frame;
  assert.ok(b2.w > b1.w && b2.h > b1.h && b2.x === b1.x, JSON.stringify([b1, b2]));
  assert.equal(await doneSteps(), st + 1, 'a resize is one step');
  step('phone screen: a tap selects; the 44 px handle resizes', { grab, frame: b2 });

  // Two fingers zoom.
  const zoomOf = async () => parseInt(await sp.locator('.sim-zoom output').textContent(), 10);
  const z0 = await zoomOf();
  const vpBox = await sp.locator('.sim-screen-viewport').boundingBox();
  const mid = { x: vpBox.x + vpBox.width / 2, y: vpBox.y + vpBox.height / 2 };
  const two = (type, d) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: mid.x - d, y: mid.y, id: 0 }, { x: mid.x + d, y: mid.y, id: 1 }] });
  await two('touchStart', 40);
  for (let d = 44; d <= 120; d += 4) {
    await two('touchMove', d);
    await sleep(16);
  }
  await two('touchEnd', 0);
  await sleep(300);
  const z1 = await zoomOf();
  assert.ok(z1 > z0 * 1.5, `pinch zoomed ${z0} -> ${z1}`);
  assert.equal(await doneSteps(), st + 1, 'zooming is not an edit');
  await tap(await center(sp.getByRole('button', { name: /^(Ajustar|Fit)$/ })));
  assert.equal(await zoomOf(), z0);
  step('phone screen: pinch zooms, Ajustar fits', { from: z0, to: z1 });

  // A free zone drawn by taps over the image.
  await tap(await center(sp.getByRole('button', { name: /^(Sobre imagen|Over an image)$/ })));
  await palette.waitFor();
  await tap(await center(palette.getByRole('option', { name: 'Foto de Marta' })));
  await palette.waitFor({ state: 'detached' });
  await tap(await center(sp.getByRole('button', { name: /^(Zona libre|Free zone)$/ })));
  await sp.locator('.sim-screen-tip').waitFor();
  const dv = await sp.locator('.sim-screen-device').boundingBox();
  // The visible part of the screen now (the tip moved the canvas down; on a phone it is short).
  const vp2 = await sp.locator('.sim-screen-viewport').boundingBox();
  const top = Math.max(vp2.y + 12, dv.y);
  const bottom = Math.min(vp2.y + vp2.height - 12, dv.y + dv.height);
  const at = (fx, fy) => ({ x: dv.x + dv.width * fx, y: top + (bottom - top) * fy });
  for (const p of [at(0.3, 0.2), at(0.7, 0.2), at(0.5, 0.9), at(0.3, 0.2)]) await tap(p);
  const zone = await selectedEl();
  const zoneEl = await elementNow(zone);
  assert.equal(zoneEl.type, 'touchZone');
  assert.equal(zoneEl.points.length, 3);
  await page.locator('.sim-sheet .sim-inspector').waitFor();
  await closeSheet();
  step('phone screen: a free zone drawn by taps', zoneEl.frame);

  // Back to the example.
  await page.evaluate((n) => globalThis.simEditor.store.jumpTo(n), screenSteps0);
  assert.equal(await page.evaluate(() => globalThis.simEditor.store.participant.value.screens[0].mode), 'build');
  step('phone screen: every step undone');

  // Block 9 on the phone: the top bar in one row, the scene menu and its dialogs as bottom sheets, history, the trash and the panels under Más.
  const bar = await page.evaluate(() => {
    const t = document.querySelector('.sim-topbar');
    const r = (el) => el.getBoundingClientRect();
    return {
      fits: t.scrollWidth <= t.clientWidth,
      height: Math.round(r(t).height),
      scene: Math.round(r(t.querySelector('.sim-scene-button')).width),
      tabs: [...t.querySelectorAll('.sim-device-tab')].map((b) => Math.round(r(b).width)),
      elsewhere: [...t.querySelectorAll('button')].map((b) => b.textContent.trim()).filter((s) => /^(Proyecto|Project|Historial|History|Paneles|Panels)$/.test(s)),
    };
  });
  assert.ok(bar.fits, 'the top bar fits the width');
  assert.ok(bar.height <= 50, 'the top bar is one row');
  assert.ok(bar.scene > 60 && bar.tabs.every((w) => w > 40), 'scene and device tabs readable');
  assert.deepEqual(bar.elsewhere, [], 'Proyecto, Historial and Paneles live under Más on a phone');
  step('phone top bar: one row', bar);
  const scenesBefore = await page.evaluate(() => globalThis.simEditor.store.project.value.scenes.length);
  await tap(await center(page.locator('.sim-topbar .sim-scene-button')));
  const sceneMenuEl = page.locator('.sim-scene-menu');
  await sceneMenuEl.waitFor();
  const menuSheet = await page.evaluate(() => {
    const r = document.querySelector('.sim-scene-menu').getBoundingClientRect();
    return { left: Math.round(r.left), right: Math.round(innerWidth - r.right), bottom: Math.round(innerHeight - r.bottom) };
  });
  assert.ok(menuSheet.left <= 1 && menuSheet.right <= 1 && menuSheet.bottom <= 1, 'scene menu as a bottom sheet');
  await tap(await center(sceneMenuEl.getByRole('button', { name: /^\+ (Nueva escena|New scene)$/ })));
  const dialog = page.locator('dialog[open]');
  await dialog.waitFor();
  await tap(await center(dialog.getByRole('button', { name: /^(Crear escena|Create scene)$/ })));
  await page.waitForFunction((n) => globalThis.simEditor.store.project.value.scenes.length === n + 1, scenesBefore);
  await tap(await center(page.locator('.sim-topbar').getByRole('button', { name: /^(Deshacer|Undo)$/ })));
  await page.waitForFunction((n) => globalThis.simEditor.store.project.value.scenes.length === n, scenesBefore);
  step('phone scenes: menu as a sheet, a new scene by touch, undone', menuSheet);
  await tap(await center(page.locator('.sim-phone-nav').getByRole('button', { name: /^(Más|More)$/ })));
  await tap(await inView(page.locator('.sim-more .sim-more-trash')));
  const trashDialog = page.locator('dialog[open]');
  await trashDialog.waitFor();
  await tap(await center(trashDialog.getByRole('button', { name: /^(Cerrar|Close)$/ })));
  await trashDialog.waitFor({ state: 'detached' });
  step('phone trash: opened from Más and closed by touch');
  // Historial and Paneles from Más, each a sheet along the bottom edge, closed by touch.
  const more = page.locator('.sim-phone-nav').getByRole('button', { name: /^(Más|More)$/ });
  const sheetEdges = (sel) =>
    page.evaluate((s) => {
      const r = document.querySelector(s).getBoundingClientRect();
      return [Math.round(r.left), Math.round(innerWidth - r.right), Math.round(innerHeight - r.bottom)];
    }, sel);
  for (const [item, sel] of [
    [page.locator('.sim-more .sim-more-first'), '.sim-history'],
    [page.locator('.sim-more').getByRole('menuitem', { name: /^(Paneles|Panels)$/ }), '.sim-panels-menu'],
  ]) {
    await tap(await center(more));
    await tap(await inView(item));
    const sheetEl = page.locator(sel);
    await sheetEl.waitFor();
    const edges = await sheetEdges(sel);
    assert.ok(edges.every((d) => Math.abs(d) <= 1), `${sel} along the bottom edge: ${edges}`);
    await tap(await center(sheetEl.getByRole('button', { name: /^(Cerrar|Close)$/ })));
    await sheetEl.waitFor({ state: 'detached' });
    step(`phone ${sel}: opened from Más, a sheet, closed by touch`, edges);
  }

  // Tiempo and Tomas by touch (block 10, board M2).
  const rehearsal = () =>
    page.evaluate(() => {
      const r = globalThis.simEditor.ctx.rehearsal;
      return { running: r.clock.value.running, nowUs: r.sceneNow() };
    });
  const navEl = page.locator('.sim-phone-nav');
  await tap(await center(navEl.getByRole('button', { name: /^(Tiempo|Time)$/ })));
  const tlBar = page.locator('.sim-tl-bar');
  await tlBar.waitFor();
  const barBox = await tlBar.boundingBox();
  assert.ok(barBox.y < 140, `clock at the top: ${barBox.y}`);
  await tap(await center(tlBar.getByRole('button', { name: /^(Iniciar|Start)$/ })));
  await sleep(1500);
  await tap(await center(tlBar.getByRole('button', { name: /^(Parar|Stop)$/ })));
  let r = await rehearsal();
  assert.ok(!r.running && r.nowUs > 1_000_000, `ran and paused: ${JSON.stringify(r)}`);
  await tap(await center(page.locator('.sim-tl-clockbutton')));
  await page.locator('.sim-tl-jump').waitFor();
  await page.keyboard.type('00:25');
  await page.keyboard.press('Enter');
  await sleep(500);
  r = await rehearsal();
  assert.ok(Math.abs(r.nowUs - 25_000_000) < 200_000, `jumped to 25 s: ${r.nowUs}`);
  step('phone time: Iniciar, Parar, a tap on the clock to type an instant', r);
  const chips = page.locator('.sim-tl-chips .sim-chip');
  await tap(await center(chips.nth(1)));
  assert.equal(await chips.nth(1).getAttribute('aria-pressed'), 'true');
  await tap(await center(chips.nth(0)));
  const cueEl = page.locator('.sim-tl-cue:not(.sim-tl-derived)').first();
  const cueBox = await cueEl.boundingBox();
  assert.ok(cueBox.height >= 43.5, `cue a finger high: ${cueBox.height}`);
  await tap(await center(cueEl));
  await page.locator('.sim-sheet').waitFor();
  assert.equal(await page.evaluate(() => globalThis.simEditor.store.selection.value?.kind), 'rule');
  await closeSheet();
  step('phone time: lane chips; a cue opens its rule in the sheet', { cue: Math.round(cueBox.height) });
  await tap(await center(more));
  await tap(await inView(page.locator('.sim-more').getByRole('menuitemradio', { name: /^(Tomas|Takes)$/ })));
  const takesEl = page.locator('.sim-takes');
  await takesEl.waitFor();
  const takeRows = takesEl.locator('.sim-takes-row');
  const takeCount = await takeRows.count();
  const takeSteps = await doneSteps();
  await tap(await center(takesEl.getByRole('button', { name: /^\+ (Toma|Take)$/ })));
  assert.equal(await takeRows.count(), takeCount + 1);
  assert.equal(await takeRows.last().getAttribute('aria-pressed'), 'true');
  await tap(await center(page.locator('.sim-topbar').getByRole('button', { name: /^(Deshacer|Undo)$/ })));
  assert.equal(await doneSteps(), takeSteps, 'the new take undone');
  await tap(await center(takeRows.first()));
  step('phone takes: from Más, + Toma by touch, undone', { takes: takeCount });

  // Sistema by touch (block 13, board M3): a pack, a component on the whole panel, a part's sheet, and back.
  await tap(await center(more));
  await tap(await inView(page.locator('.sim-more').getByRole('menuitemradio', { name: /^(Sistema|System)$/ })));
  const phoneSys = page.locator('.sim-phone-view [data-panel="system"]');
  await phoneSys.locator('.sim-system-lists').waitFor();
  await tap(await inView(phoneSys.getByRole('button', { name: /^Consola angular/ })));
  const packSheet = await page.locator('.sim-sheet .sim-system-inspector').waitFor({ timeout: 2000 }).then(() => true, () => false);
  if (packSheet) await closeSheet();
  await tap(await inView(phoneSys.getByRole('button', { name: /^(Teclado|Keyboard)/ })));
  const keyboard = phoneSys.locator('[data-component="keyboard"]');
  await keyboard.waitFor();
  assert.equal(await phoneSys.locator('.sim-system-lists').isVisible(), false, 'the component takes the panel');
  assert.equal(await page.locator('.sim-sheet').count(), 0, 'a component opens no sheet');
  const kb = await keyboard.boundingBox();
  await tap({ x: kb.x + 3, y: kb.y + 3 });
  await page.locator('.sim-sheet .sim-component-inspector [aria-current="true"]').waitFor();
  await closeSheet();
  await tap(await center(phoneSys.getByRole('button', { name: /^(Volver|Back)$/ })));
  await phoneSys.locator('.sim-system-lists').waitFor();
  step('phone sistema: Consola angular, its keyboard on the whole panel, a part in the sheet, and back', { packSheet, keyboard: [Math.round(kb.width), Math.round(kb.height)] });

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

  // Home on the phone (block 11): one column, a bottom bar with Home and Settings, settings a page at a time.
  const projectId = await page.evaluate(() => globalThis.simEditor.store.project.value.id);
  await page.goto(`http://localhost:${PORT}/?t=${Date.now()}`);
  await page.waitForSelector('.sim-home[data-phone] .sim-card', { timeout: 15000 });
  const homeNav = page.locator('.sim-home-nav');
  const homeItems = (await homeNav.getByRole('button').allInnerTexts()).map((s) => s.trim());
  assert.ok(homeItems.length === 2 && /^(Inicio|Home)$/.test(homeItems[0]) && /^(Ajustes|Settings)$/.test(homeItems[1]), 'bottom bar: Home and Settings');
  const cards = page.locator('.sim-card');
  const lefts = await cards.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().left)));
  assert.ok(lefts.length >= 2 && lefts.every((x) => x === lefts[0]), 'cards in one column');
  const recent = page.locator('section[aria-labelledby="sim-recent"] .sim-card');
  assert.equal(await recent.count(), 1, 'the project of this run is the only recent one');
  assert.ok((await recent.locator('a.sim-card-open').getAttribute('href')).includes(encodeURIComponent(projectId)), 'its card opens it');
  // The thumbnail is the start screen drawn, not an empty box.
  await page.waitForFunction(() => (document.querySelector('section[aria-labelledby="sim-recent"] .sim-card-thumb')?.childElementCount ?? 0) > 0, null, { timeout: 10000 });
  await tap(await center(recent.locator('.sim-card-menu-button')));
  const cardMenu = page.getByRole('menu');
  assert.equal(await cardMenu.getByRole('menuitem').count(), 6, 'Abrir, Reproducir, Duplicar, Exportar, Cambiar nombre, Eliminar');
  await page.keyboard.press('Escape');
  await cardMenu.waitFor({ state: 'detached' });
  step('phone home: one column, a thumbnail, the card menu by touch', { cards: lefts.length });
  await tap(await center(homeNav.getByRole('button').nth(1)));
  const settingsNav = page.locator('.sim-settings-nav');
  await settingsNav.waitFor();
  assert.equal(await page.locator('.sim-settings-page').count(), 0, 'the list first');
  await tap(await center(settingsNav.getByRole('button').nth(1)));
  await page.locator('#sim-settings-title').waitFor();
  assert.equal(await settingsNav.count(), 0, 'the category on its own page');
  await tap(await center(page.locator('.sim-settings-head').getByRole('button')));
  await settingsNav.waitFor();
  await tap(await center(homeNav.getByRole('button').first()));
  await page.waitForSelector('.sim-home .sim-card');
  step('phone settings: the list, a category page, back, and Home again');
  assert.deepEqual(errors, []);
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
