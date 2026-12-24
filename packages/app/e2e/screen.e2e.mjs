// SPDX-License-Identifier: GPL-3.0-or-later
// Browser test of the screen editor (block 8, boards G, H, AZ, AN), in Chrome
// and Firefox, silent: the Pantalla panel narrow and wide, the palette (click,
// drag, media and role pickers), moving and resizing with the mouse and the
// keys, duplicate, remove, copy and paste, the order of the layers, zoom,
// "Sobre imagen" with rectangular and free zones and their destination, and
// the element Inspector (markers, style, visibility, the conversation table,
// importing text, "Al terminar"). Needs the dev server
// (pnpm --dir packages/app dev).
//   node packages/app/e2e/screen.e2e.mjs [chrome|firefox ...]
import { chromium, firefox } from 'playwright-core';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { isError } from './console.mjs';

const BASE = process.env.SIM_URL ?? 'http://localhost:5181/';
const EDITOR = `${BASE}?example=marta&editor&mute`;

function firefoxPath() {
  if (process.env.FIREFOX_PATH) return process.env.FIREFOX_PATH;
  const root = join(process.env.LOCALAPPDATA ?? '', 'ms-playwright');
  if (!existsSync(root)) return undefined;
  const dir = readdirSync(root).filter((d) => d.startsWith('firefox-')).sort().pop();
  return dir ? join(root, dir, 'firefox', 'firefox.exe') : undefined;
}

const BROWSERS = {
  chrome: () => chromium.launch({ channel: 'chrome', args: ['--mute-audio'] }),
  firefox: () => firefox.launch({ executablePath: firefoxPath(), firefoxUserPrefs: { 'media.volume_scale': '0.0' } }),
};

const ready = (page) => page.waitForFunction(() => globalThis.simEditor?.dock.value && document.querySelector('.dv-tab') !== null, null, { timeout: 10000 });
const project = (page) => page.evaluate(() => globalThis.simEditor.store.project.value);
const selection = (page) => page.evaluate(() => globalThis.simEditor.store.selection.value);
const steps = (page) => page.evaluate(() => globalThis.simEditor.store.history.value.done.length);
const lastLabel = (page) => page.evaluate(() => globalThis.simEditor.store.history.value.done.at(-1)?.label);
const phone = (p) => p.scenes[0].participants.find((x) => x.deviceId === 'dev-phone');
const screen = (p, id) => phone(p).screens.find((s) => s.id === id);
const element = async (page, screenId, id) => screen(await project(page), screenId).elements.find((e) => e.id === id);

async function center(locator) {
  const b = await locator.boundingBox();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

/** A mouse drag in small steps, as a hand does it. */
async function drag(page, from, to, opts = {}) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  if (opts.alt) await page.keyboard.down('Alt');
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
  if (opts.alt) await page.keyboard.up('Alt');
}

async function run(name) {
  const browser = await BROWSERS[name]();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'es-ES' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => isError(m) && errors.push(m.text()));
  const step = (label) => console.log(`  ${name}: ${label}`);
  const panel = page.locator('.sim-screen-panel');
  const inspector = page.locator('.sim-inspector');
  const picker = page.locator('.sim-picker');
  const box = (id) => panel.locator(`[data-box="${id}"]`);
  const selectedId = async () => (await selection(page))?.elementId;
  const elementsOf = async (screenId) => screen(await project(page), screenId).elements;
  try {
    await page.goto(EDITOR);
    await ready(page);

    // Narrow panel (the default layout puts it beside the map): screens as a menu, layers as a drawer.
    await page.getByRole('tab', { name: 'Pantalla' }).click();
    await panel.locator('.sim-screen-select select').waitFor();
    assert.equal(await panel.locator('.sim-screen-list ul').isVisible(), false);
    await panel.locator('.sim-screen-select select').selectOption('s-chat');
    assert.equal(await page.evaluate(() => globalThis.simEditor.store.openScreen.value), 's-chat');
    const toggle = panel.locator('.sim-layers-toggle');
    await toggle.click();
    await panel.locator('.sim-layers').waitFor();
    await toggle.click();
    await panel.locator('.sim-layers').waitFor({ state: 'hidden' });
    step('narrow panel: screens as a menu, layers as a drawer');

    // Wide: the panel in the big group, with the column of screens and layers.
    await page.evaluate(() => {
      const api = globalThis.simEditor.dock.value.api;
      api.getPanel('screen').api.moveTo({ group: api.getPanel('stage').group, position: 'center' });
    });
    await panel.locator('.sim-screen-list ul').waitFor();
    await panel.locator('.sim-screen-list').getByRole('button', { name: 'Bloqueo' }).click();
    await box('e-clock').waitFor();
    step('wide panel: the column of screens and layers');

    // Palette, click: the element in the middle, selected, its Inspector open.
    let before = await steps(page);
    await panel.locator('[data-palette="button"]').click();
    let id = await selectedId();
    let el = await element(page, 's-lock', id);
    assert.equal(el.type, 'button');
    assert.deepEqual(el.frame, { x: 115, y: 398, w: 160, h: 48 });
    assert.equal((await lastLabel(page)).code, 'addElement');
    assert.equal(await steps(page), before + 1);
    await inspector.getByText('Texto del botón').waitFor();
    step('palette click adds the element in the middle and opens it');

    // Mouse: moving is one step per gesture; so is resizing.
    before = await steps(page);
    const c = await center(box(id));
    await drag(page, c, { x: c.x + 40, y: c.y - 60 }, { alt: true });
    el = await element(page, 's-lock', id);
    assert.ok(el.frame.x > 115 && el.frame.y < 398, JSON.stringify(el.frame));
    assert.equal(await steps(page), before + 1, 'a move is one step');
    assert.equal((await lastLabel(page)).code, 'moveElement');
    const moved = el.frame;
    const se = await center(panel.locator('[data-handle="se"]'));
    before = await steps(page);
    await drag(page, se, { x: se.x + 30, y: se.y + 20 });
    el = await element(page, 's-lock', id);
    assert.equal(el.frame.x, moved.x);
    assert.ok(el.frame.w > moved.w && el.frame.h > moved.h, JSON.stringify(el.frame));
    assert.equal(await steps(page), before + 1, 'a resize is one step');
    assert.equal((await lastLabel(page)).code, 'resizeElement');
    step('drag moves and the handle resizes, one step each');

    // A small element is moved from inside, not resized by the handles around it.
    await panel.locator('[data-palette="shape"]').click();
    const tiny = await selectedId();
    const frameField = (label) => inspector.locator('.sim-frame-fields').getByLabel(label, { exact: true });
    for (const [label, value] of [['x', '20'], ['y', '700'], ['Ancho', '30'], ['Alto', '20']]) {
      await frameField(label).fill(value);
      await frameField(label).press('Enter');
    }
    assert.deepEqual((await element(page, 's-lock', tiny)).frame, { x: 20, y: 700, w: 30, h: 20 });
    const tc = await center(box(tiny));
    await drag(page, tc, { x: tc.x + 50, y: tc.y }, { alt: true });
    el = await element(page, 's-lock', tiny);
    assert.equal(el.frame.w, 30, 'not resized');
    assert.ok(el.frame.x > 20, JSON.stringify(el.frame));
    step('a small element moves from inside');

    // Keys on the selected element: arrows move 1 px, Shift 10, Alt resizes; the burst is one step.
    await box(id).click();
    const k0 = await element(page, 's-lock', id);
    before = await steps(page);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Shift+ArrowDown');
    await page.keyboard.press('Alt+ArrowLeft');
    el = await element(page, 's-lock', id);
    assert.deepEqual(el.frame, { x: k0.frame.x + 1, y: k0.frame.y + 10, w: k0.frame.w - 1, h: k0.frame.h });
    assert.equal(await steps(page), before + 1, 'a burst of keys is one step');
    step('arrows, Shift and Alt move and resize, one step per burst');

    // Ctrl+D duplicates beside it; Supr removes through the history (Deshacer brings it back).
    await page.keyboard.press('Control+d');
    const copy = await selectedId();
    assert.notEqual(copy, id);
    const cp = await element(page, 's-lock', copy);
    assert.equal(cp.type, 'button');
    assert.notDeepEqual(cp.frame, (await element(page, 's-lock', id)).frame);
    await page.waitForFunction((copy) => document.activeElement?.dataset.box === copy, copy);
    await page.keyboard.press('Delete');
    assert.equal(await element(page, 's-lock', copy), undefined);
    assert.equal((await lastLabel(page)).code, 'removeElement');
    await page.getByRole('button', { name: 'Deshacer' }).click();
    assert.ok(await element(page, 's-lock', copy));
    await page.getByRole('button', { name: 'Rehacer' }).click();
    assert.equal(await element(page, 's-lock', copy), undefined);
    step('Ctrl+D duplicates; Supr removes, undone and redone');

    // Order: Ctrl+[ sends it down, Ctrl+] brings it up; the layers list follows.
    await box(id).click();
    const order = async () => (await elementsOf('s-lock')).map((e) => e.id);
    const top = (await order()).indexOf(id);
    await page.keyboard.press('Control+BracketLeft');
    assert.equal((await order()).indexOf(id), top - 1);
    await page.keyboard.press('Control+BracketRight');
    assert.equal((await order()).indexOf(id), top);
    const layerRows = await panel.locator('.sim-layers li').allTextContents();
    assert.equal(layerRows.length, (await order()).length);
    step('Ctrl+[ and Ctrl+] change the order');

    // Copy and paste to another screen of the same device.
    await box(id).click();
    await page.keyboard.press('Control+c');
    await panel.locator('.sim-screen-list').getByRole('button', { name: 'Llamada' }).click();
    await panel.locator('.sim-screen-overlay').focus();
    const callBefore = (await elementsOf('s-call')).length;
    await page.keyboard.press('Control+v');
    const callAfter = await elementsOf('s-call');
    assert.equal(callAfter.length, callBefore + 1);
    const pasted = callAfter.at(-1);
    assert.equal(pasted.type, 'button');
    assert.notEqual(pasted.id, id);
    assert.equal((await lastLabel(page)).code, 'pasteElement');
    step('Ctrl+C and Ctrl+V copy to another screen');

    // Palette, drag: the element where it is dropped.
    await panel.locator('.sim-screen-list').getByRole('button', { name: 'Bloqueo' }).click();
    await box('e-clock').waitFor();
    const vp = await panel.locator('.sim-screen-viewport').boundingBox();
    const dev = await panel.locator('.sim-screen-device').boundingBox();
    const drop = { x: dev.x + dev.width * 0.5, y: dev.y + dev.height * 0.8 };
    await drag(page, await center(panel.locator('[data-palette="text"]')), drop);
    id = await selectedId();
    el = await element(page, 's-lock', id);
    assert.equal(el.type, 'text');
    const scale = dev.width / 390;
    const cy = el.frame.y + el.frame.h / 2;
    assert.ok(Math.abs(cy - (drop.y - dev.y) / scale) < 12, `dropped at ${cy}`);
    assert.ok(vp.width > 0);
    step('palette drag drops the element where it lands');

    // Image and system component: a picker asks which medium or role.
    await panel.locator('[data-palette="image"]').click();
    await picker.waitFor();
    await picker.getByRole('option', { name: 'Foto de Marta' }).click();
    el = await element(page, 's-lock', await selectedId());
    assert.equal(el.type, 'image');
    assert.ok(el.mediaId);
    await panel.locator('[data-palette="system"]').click();
    await picker.waitFor();
    const roles = await picker.getByRole('option').allTextContents();
    assert.ok(roles.some((r) => r.includes('no lo tiene')), 'roles the pack lacks are marked');
    await picker.getByRole('option', { name: 'Llamada' }).first().click();
    el = await element(page, 's-lock', await selectedId());
    assert.equal(el.type, 'system');
    assert.equal(el.role, 'call');
    assert.deepEqual(el.frame, { x: 0, y: 0, w: 390, h: 844 });
    step('image and component ask for the medium and the role');

    // Móvil draws the dialog and the app icon: placed, drawn with the pack's parts.
    for (const [role, label, part] of [['dialog', 'Diálogo', 'ok-text'], ['appIcon', 'Icono de app', 'icon']]) {
      await panel.locator('[data-palette="system"]').click();
      await picker.waitFor();
      const option = picker.getByRole('option', { name: label, exact: true });
      assert.equal(await option.getAttribute('aria-disabled'), null, `${role} offered`);
      await option.click();
      const placed = await selectedId();
      el = await element(page, 's-lock', placed);
      assert.deepEqual([el.type, el.role], ['system', role]);
      await panel.locator(`[data-element="${placed}"][data-role="${role}"] [data-part="${part}"]`).waitFor({ state: 'attached' });
    }
    step('phone: a dialog and an app icon placed, drawn by Móvil oscuro');

    // Inspector of a text: "+ Marcador" adds a marker, shown by its name.
    await panel.locator('.sim-layers').getByRole('button', { name: 'Texto · {hora}', exact: true }).click();
    assert.equal(await selectedId(), 'e-clock');
    await inspector.getByRole('button', { name: '+ Marcador' }).click();
    await picker.waitFor();
    await picker.getByRole('option', { name: /tiempo de escena/ }).click();
    el = await element(page, 's-lock', 'e-clock');
    assert.equal(el.content.filter((s) => 'marker' in s).length, 2, JSON.stringify(el.content));
    assert.ok((await panel.locator('.sim-layers').textContent()).includes('{hora}'), 'markers by their name in the layers');
    step('+ Marcador adds a marker');

    // Style: a pack role or a colour of one's own.
    await inspector.getByLabel('Fondo', { exact: true }).selectOption('color.accent');
    el = await element(page, 's-lock', 'e-clock');
    assert.equal(el.style.background, 'color.accent');
    await inspector.getByLabel('Fondo', { exact: true }).selectOption('');
    el = await element(page, 's-lock', 'e-clock');
    assert.equal(el.style?.background, undefined);
    step('style takes a pack role and goes back to the default');

    // Visible si.
    await inspector.getByRole('button', { name: '+ Condición de visibilidad' }).click();
    el = await element(page, 's-lock', 'e-clock');
    assert.ok(el.visibleWhen);
    assert.equal(await box('e-clock').getAttribute('data-conditional'), 'true');
    step('visibility condition');

    // Zoom: Ctrl+wheel and the buttons; Ajustar fits again.
    const zoomText = () => panel.locator('.sim-zoom output').textContent();
    const z0 = parseInt(await zoomText(), 10);
    await page.mouse.move(vp.x + vp.width / 2, vp.y + vp.height / 2);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -300);
    await page.keyboard.up('Control');
    await page.waitForFunction((z0) => parseInt(document.querySelector('.sim-zoom output').textContent, 10) > z0, z0);
    await panel.getByRole('button', { name: 'Ajustar' }).click();
    assert.equal(parseInt(await zoomText(), 10), z0);
    step('Ctrl+wheel zooms, Ajustar fits');

    // Sobre imagen: the background picker, then a rectangular and a free zone.
    await panel.locator('.sim-screen-list').getByRole('button', { name: 'Batería baja' }).click();
    await panel.getByRole('button', { name: 'Sobre imagen' }).click();
    await picker.waitFor();
    await picker.getByRole('option', { name: 'Foto de Marta' }).click();
    let s = screen(await project(page), 's-battery');
    assert.equal(s.mode, 'overImage');
    assert.ok(s.backgroundMediaId);
    const zonesBefore = s.elements.filter((e) => e.type === 'touchZone').length;
    await panel.getByRole('button', { name: 'Zona rectangular' }).click();
    await panel.locator('.sim-screen-tip').waitFor();
    const d2 = await panel.locator('.sim-screen-device').boundingBox();
    await drag(page, { x: d2.x + d2.width * 0.2, y: d2.y + d2.height * 0.6 }, { x: d2.x + d2.width * 0.8, y: d2.y + d2.height * 0.9 });
    const rectZone = await selectedId();
    el = await element(page, 's-battery', rectZone);
    assert.equal(el.type, 'touchZone');
    assert.equal(el.points, undefined);
    assert.ok(el.frame.w > 150 && el.frame.h > 150, JSON.stringify(el.frame));
    await panel.getByRole('button', { name: 'Zona libre' }).click();
    const pts = [
      [0.3, 0.15],
      [0.7, 0.15],
      [0.5, 0.35],
    ];
    for (const [fx, fy] of pts) await page.mouse.click(d2.x + d2.width * fx, d2.y + d2.height * fy);
    await page.mouse.click(d2.x + d2.width * 0.3, d2.y + d2.height * 0.15);
    const freeZone = await selectedId();
    el = await element(page, 's-battery', freeZone);
    assert.equal(el.type, 'touchZone');
    assert.equal(el.points.length, 3);
    s = screen(await project(page), 's-battery');
    assert.equal(s.elements.filter((e) => e.type === 'touchZone').length, zonesBefore + 2);
    step('Sobre imagen: background, rectangular zone, free zone');

    // A zone's destination is its tap rule's Ir a pantalla; its visual response.
    await inspector.getByLabel('Destino al tocarla').selectOption('s-chat');
    el = await element(page, 's-battery', freeZone);
    assert.deepEqual(el.rules.map((r) => [r.event.type, r.actions[0]]), [['tap', { type: 'goTo', screenId: 's-chat' }]]);
    await inspector.getByLabel('Destino al tocarla').selectOption('');
    el = await element(page, 's-battery', freeZone);
    assert.equal(el.rules.length, 0);
    await inspector.getByLabel('Respuesta visual').selectOption('flash');
    el = await element(page, 's-battery', freeZone);
    assert.equal(el.feedback, 'flash');
    step('zone destination and visual response');

    // Conversation (board AN): the table in the Inspector, a message, importing, "Al terminar".
    await panel.locator('.sim-screen-list').getByRole('button', { name: 'Chat' }).click();
    await panel.locator('.sim-layers').getByRole('button', { name: /Conversación/ }).click();
    assert.equal(await selectedId(), 'e-conv');
    // The canvas shows every message, not those arrived at second 0.
    await panel.locator('.sim-screen-device').getByText(/D.nde est.s/).waitFor();
    const conv = () => element(page, 's-chat', 'e-conv');
    const n0 = (await conv()).items.length;
    await inspector.getByRole('button', { name: '+ Mensaje' }).click();
    await inspector.locator('.sim-conv-detail').getByLabel('Texto', { exact: true }).fill('Ya voy');
    await inspector.locator('.sim-conv-detail').getByLabel('Texto', { exact: true }).press('Tab');
    el = await conv();
    assert.equal(el.items.length, n0 + 1);
    assert.equal(el.items.at(-1).text, 'Ya voy');
    await inspector.getByLabel('Leído').selectOption('reply');
    assert.equal((await conv()).readWhen, 'reply');
    await inspector.getByRole('button', { name: 'Importar texto' }).click();
    await inspector.locator('.sim-import textarea').fill('Ana: Llego tarde\nMarta: Te espero');
    await inspector.locator('.sim-import textarea').press('Tab');
    await inspector.locator('.sim-import-preview li').nth(1).waitFor();
    assert.deepEqual(await inspector.locator('.sim-import-preview .sim-who').allTextContents(), ['Actor', 'Marta']);
    await inspector.getByRole('button', { name: 'Añadir los mensajes' }).click();
    el = await conv();
    assert.equal(el.contact, 'Marta');
    assert.deepEqual(el.items.slice(-2).map((i) => [i.from, i.text]), [['actor', 'Llego tarde'], ['contact', 'Te espero']]);
    await inspector.getByRole('button', { name: '+ Al terminar' }).click();
    el = await conv();
    assert.ok(el.rules.some((r) => r.event.type === 'conversationEnded'));
    step('conversation: message, read rule, import with preview, Al terminar');

    assert.deepEqual(errors, []);
    step('no errors');
  } finally {
    await browser.close();
  }
}

const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(BROWSERS);
let failed = false;
for (const name of names) {
  console.log(name);
  try {
    await run(name);
  } catch (e) {
    failed = true;
    console.error(`  ${name}: FAILED`, e);
  }
}
process.exit(failed ? 1 : 0);
