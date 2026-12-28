// SPDX-License-Identifier: GPL-3.0-or-later
// Browser test of the editor's dock, in Chrome and Firefox, silent. Needs the
// dev server (pnpm --dir packages/app dev).
//   node packages/app/e2e/editor.e2e.mjs [chrome|firefox ...]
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

// Groups in reading order (left to right, then top to bottom), each with its panels.
const groups = (page) =>
  page.evaluate(() =>
    globalThis.simEditor.dock.value.api.groups
      .map((g) => ({ r: g.element.getBoundingClientRect(), ids: g.panels.map((p) => p.id) }))
      .sort((a, b) => (Math.abs(a.r.left - b.r.left) > 4 ? a.r.left - b.r.left : a.r.top - b.r.top))
      .map((g) => g.ids),
  );
const ready = (page) => page.waitForFunction(() => globalThis.simEditor?.dock.value && document.querySelector('.dv-tab') !== null, null, { timeout: 10000 });
const draws = (page) => page.evaluate(() => [...globalThis.simEditor.previews.values()].map((h) => h.draws));
const tab = (page, name) => page.locator('.dv-tab', { hasText: name }).first();
const center = async (locator) => {
  const b = await locator.boundingBox();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

async function run(name) {
  const browser = await BROWSERS[name]();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'es-ES' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => isError(m) && errors.push(m.text()));
  const step = (label) => console.log(`  ${name}: ${label}`);
  try {
    // The actor does not load the dock.
    await page.goto(`${BASE}?example=marta&actor&mute`);
    await page.waitForSelector('[data-device]');
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('style')].some((s) => s.textContent.includes('.dv-tab'))), false, 'actor without dock styles');
    step('actor page without the dock');

    await page.goto(EDITOR);
    await ready(page);
    // The example's media are copied behind the drawn editor, and the previews are built again once they are in (2026-12-28).
    await page.waitForFunction(() => globalThis.simEditor.ctx.session.copying.value === null, null, { timeout: 30000 });
    assert.deepEqual(await groups(page), [['stage'], ['timeline'], ['map', 'screen', 'system'], ['inspector']]);
    assert.equal(await page.locator('.dv-tab [class*="close"], .dv-default-tab-action').count(), 0, 'no close buttons');
    await page.waitForFunction(() => globalThis.simEditor.previews.size === 2);
    await page.waitForFunction(() => document.querySelectorAll('[data-preview] [data-device]').length === 2);
    step('scene layout, two previews drawn, no close buttons');

    // A hidden preview stops drawing.
    const before = await draws(page);
    await page.waitForTimeout(500);
    const after = await draws(page);
    assert.ok(after.every((n, i) => n > before[i]), 'previews draw while shown');
    await page.getByRole('button', { name: 'Paneles' }).click();
    await page.getByRole('dialog').getByLabel('Escenario').uncheck();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    const h1 = await draws(page);
    await page.waitForTimeout(600);
    assert.deepEqual(await draws(page), h1, 'hidden: no frame drawn');
    assert.equal(await page.locator('[data-preview] [data-device]').count(), 0, 'hidden: stage unmounted');
    await page.getByRole('button', { name: 'Paneles' }).click();
    await page.getByRole('dialog').getByLabel('Escenario').check();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(600);
    assert.ok((await draws(page)).every((n, i) => n > h1[i]), 'shown again: drawing');
    step('hiding the stage panel stops its previews; showing it starts them');

    // A device's preview off.
    await page.getByRole('button', { name: 'Paneles' }).click();
    const firstDevice = await page.getByRole('dialog').locator('fieldset').nth(1).locator('label').first();
    await firstDevice.locator('input').uncheck();
    await page.keyboard.press('Escape');
    // Its device keeps running with the others (the rehearsal clock, the messages); only its tile goes.
    await page.waitForFunction(() => document.querySelectorAll('[data-preview]').length === 1);
    assert.equal(await page.evaluate(() => globalThis.simEditor.previews.size), 2, 'the hidden device still runs');
    // A frame already asked for may still land, as when the stage is hidden.
    await page.waitForTimeout(200);
    const off = await draws(page);
    await page.waitForTimeout(400);
    const offAfter = await draws(page);
    assert.equal(offAfter.filter((n, i) => n === off[i]).length, 1, 'the hidden device draws nothing');
    await page.getByRole('button', { name: 'Paneles' }).click();
    await firstDevice.locator('input').check();
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelectorAll('[data-preview]').length === 2);
    step('device preview switched off and on');

    // Panels stay alive when moved: the preview hosts are the same objects.
    await page.evaluate(() => (globalThis.__hosts = [...globalThis.simEditor.previews.values()]));

    // One device enlarged, the other in a strip; Escape brings the grid back.
    const tiles = page.locator('[data-preview]');
    const area = async (i) => {
      const b = await tiles.nth(i).boundingBox();
      return b.width * b.height;
    };
    const [a0, b0] = [await area(0), await area(1)];
    // A row: the phone and the laptop side by side, as tall as each other, each as wide as its screen asks.
    const [r0, r1] = [await tiles.nth(0).boundingBox(), await tiles.nth(1).boundingBox()];
    assert.ok(Math.abs(r0.y - r1.y) < 1 && Math.abs(r0.height - r1.height) < 1, 'row: tiles side by side, alike in height');
    assert.ok(r1.width > r0.width * 1.5, 'row: the laptop wider than the phone');
    const second = await tiles.nth(1).getAttribute('data-preview');
    await tiles.nth(1).getByRole('button', { name: /^Ampliar / }).click();
    await page.waitForFunction((id) => document.querySelector(`[data-preview="${id}"][data-enlarged]`) !== null, second);
    assert.ok((await area(1)) > (await area(0)) * 4, 'enlarged tile much larger than the strip');
    assert.equal(await tiles.nth(1).getByRole('button', { pressed: true }).count(), 1);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('[data-enlarged]') === null);
    await page.waitForFunction((id) => document.activeElement?.closest('[data-preview]')?.dataset.preview === id, second, { timeout: 2000 });
    assert.ok(Math.abs((await area(0)) - a0) < 2 && Math.abs((await area(1)) - b0) < 2, 'grid again');
    assert.ok(await page.evaluate(() => [...globalThis.simEditor.previews.values()].every((h, i) => h === globalThis.__hosts[i])), 'previews not rebuilt by enlarging');
    step('one preview enlarged and back to the grid, same hosts');
    // Drag a tab into another group with the mouse.
    const from = await center(tab(page, 'Pantalla'));
    const to = await center(page.locator('.dv-groupview').filter({ hasText: 'Inspector' }).locator('.dv-content-container'));
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 12, from.y + 12, { steps: 4 });
    await page.mouse.move(to.x, to.y, { steps: 15 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    assert.deepEqual(await groups(page), [['stage'], ['timeline'], ['map', 'system'], ['inspector', 'screen']]);
    step('tab dragged into another group');

    // Keyboard: arrows between tabs, F6 between groups, the tab's menu.
    await tab(page, 'Mapa').click();
    await tab(page, 'Mapa').focus();
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => document.activeElement?.dataset.tabPanelId === 'system', null, { timeout: 2000 });
    await page.keyboard.press('F6');
    // To the next group in reading order (top to bottom, then left to right): the timeline.
    await page.waitForFunction(() => document.activeElement?.dataset.tabPanelId === 'timeline', null, { timeout: 2000 });
    await page.keyboard.press('Shift+F6');
    await page.waitForFunction(() => ['map', 'system'].includes(document.activeElement?.dataset.tabPanelId), null, { timeout: 2000 });
    await tab(page, 'Línea de tiempo').focus();
    await page.keyboard.press('Shift+F10');
    const menu = page.getByRole('menu', { name: 'Opciones de Línea de tiempo' });
    await menu.waitFor();
    await menu.getByRole('menuitem', { name: /Mover junto a Escenario/ }).click();
    assert.deepEqual(await groups(page), [['stage', 'timeline'], ['map', 'system'], ['inspector', 'screen']]);
    await tab(page, 'Línea de tiempo').click({ button: 'right' });
    await menu.waitFor();
    await menu.getByRole('menuitem', { name: 'Mover a un grupo nuevo debajo' }).click();
    assert.deepEqual(await groups(page), [['stage'], ['timeline'], ['map', 'system'], ['inspector', 'screen']]);
    step('arrows, F6, Shift+F10 and right click menus move panels');

    // A splitter moves with the arrows.
    const sash = page.locator('.dv-sash[aria-orientation="vertical"]').first();
    const x0 = (await sash.boundingBox()).x;
    await sash.focus();
    const value = () => sash.evaluate((s) => Number(s.getAttribute('aria-valuenow')));
    const v0 = await value();
    assert.ok(v0 > 0 && v0 < 100, `the splitter says where it is (${v0})`);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    const x1 = (await sash.boundingBox()).x;
    assert.ok((await value()) > v0, 'its value follows the arrows');
    assert.ok(Math.abs(x1 - x0 - 32) <= 2, `splitter moved 32 px (${x0} -> ${x1})`);
    step('splitter moved with the keyboard');
    // Enter, then a double click, put it back where the built-in layout has it.
    await page.keyboard.press('Enter');
    await page.waitForFunction((x) => Math.abs(document.querySelector('.dv-sash[aria-orientation="vertical"]').getBoundingClientRect().x - x) <= 2, x0, { timeout: 2000 });
    assert.ok(await page.evaluate(() => document.activeElement?.classList.contains('dv-sash')), 'focus stays on the splitter');
    await page.keyboard.press('Shift+ArrowLeft');
    assert.ok(Math.abs((await sash.boundingBox()).x - x0 + 64) <= 2, 'moved 64 px with Shift');
    await sash.dblclick();
    await page.waitForFunction((x) => Math.abs(document.querySelector('.dv-sash[aria-orientation="vertical"]').getBoundingClientRect().x - x) <= 2, x0, { timeout: 2000 });
    step('splitter put back with Enter and with a double click');

    assert.ok(await page.evaluate(() => [...globalThis.simEditor.previews.values()].every((h, i) => h === globalThis.__hosts[i])), 'previews not rebuilt by moves');
    step('previews kept through every move');

    // The layout is the user's: it comes back after a reload.
    const saved = await groups(page);
    await page.waitForTimeout(700);
    await page.reload();
    await ready(page);
    assert.deepEqual(await groups(page), saved);
    step('layout kept across a reload');

    // Layouts: another built-in one, a saved one, reset.
    await page.getByRole('button', { name: 'Paneles' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('radio', { name: 'Operador' }).check();
    assert.deepEqual(await groups(page), [['stage'], ['timeline'], ['operator', 'tracking'], ['takes']]);
    await dialog.getByRole('button', { name: 'Guardar disposición actual…' }).click();
    await dialog.getByLabel('Nombre de la disposición').fill('Rodaje');
    await dialog.getByRole('button', { name: 'Guardar' }).click();
    await dialog.getByRole('radio', { name: 'Escena' }).check();
    assert.deepEqual(await groups(page), saved);
    await dialog.getByRole('button', { name: 'Restablecer' }).click();
    assert.deepEqual(await groups(page), [['stage'], ['timeline'], ['map', 'screen', 'system'], ['inspector']]);
    await dialog.getByRole('radio', { name: 'Rodaje' }).check();
    assert.deepEqual(await groups(page), [['stage'], ['timeline'], ['operator', 'tracking'], ['takes']]);
    await dialog.getByRole('button', { name: 'Borrar Rodaje' }).click();
    assert.deepEqual(await groups(page), [['stage'], ['timeline'], ['map', 'screen', 'system'], ['inspector']]);
    await page.keyboard.press('Escape');
    step('built-in, saved, reset and deleted layouts');

    // A layout dockview cannot open: the built-in one, and a notice.
    await page.evaluate(() => {
      const dock = globalThis.simEditor.dock.value;
      const real = dock.api.fromJSON.bind(dock.api);
      let first = true;
      dock.api.fromJSON = (...a) => {
        if (first) {
          first = false;
          throw new Error('broken layout');
        }
        return real(...a);
      };
      dock.load({ id: 'edit', name: '', dock: null });
    });
    await page.getByRole('status').filter({ hasText: 'no se pudo abrir' }).waitFor();
    assert.deepEqual((await groups(page))[0], ['map', 'screen', 'system']);
    step('a layout that fails to open falls back to the built-in one');

    // Hidden from its tab's menu with the keyboard: the focus goes to the tab shown in its place (NVDA, 2026-12-23).
    await tab(page, 'Mapa').focus();
    await page.keyboard.press('Shift+F10');
    await page.evaluate(() => (globalThis.__dockBefore = globalThis.simEditor.dock.value.api.toJSON()));
    const mapMenu = page.getByRole('menu', { name: 'Opciones de Mapa' });
    await mapMenu.getByRole('menuitem', { name: 'Ocultar el panel' }).focus();
    await page.keyboard.press('Enter');
    const onShownTab = (hidden) => page.waitForFunction((h) => document.activeElement?.classList.contains('dv-tab') && document.activeElement.getAttribute('aria-selected') === 'true' && document.activeElement.dataset.tabPanelId !== h, hidden, { timeout: 2000 });
    await onShownTab('map');
    // Alone in its group or not, the focus stays on a shown tab.
    await tab(page, 'Línea de tiempo').focus();
    await page.keyboard.press('Shift+F10');
    await page.getByRole('menu', { name: 'Opciones de Línea de tiempo' }).getByRole('menuitem', { name: 'Ocultar el panel' }).focus();
    await page.keyboard.press('Enter');
    await onShownTab('timeline');
    // Back to the dock as it was, for the steps that follow.
    await page.evaluate(() => {
      const d = globalThis.simEditor.dock.value;
      d.apply(globalThis.__dockBefore);
      d.refresh();
    });
    await page.waitForFunction(() => globalThis.simEditor.dock.value.shown().includes('map') && globalThis.simEditor.dock.value.shown().includes('timeline'), null, { timeout: 2000 });
    step('hiding a panel from its menu keeps the focus on a tab');

    // The map of the phone's flow: a node per screen with its thumbnail, arrows from the rules.
    const store = (fn) => page.evaluate(fn);
    const node = (id) => page.locator(`[data-screen-node="${id}"]`);
    await page.waitForFunction(() => document.querySelectorAll('[data-screen-node]').length === 4);
    await page.waitForFunction(() => document.querySelector('[data-screen-node="s-call"] .sim-still [data-screen]') !== null, null, { timeout: 5000 });
    assert.ok((await page.locator('.react-flow__edge').count()) >= 6, 'arrows drawn');
    assert.ok(await page.getByText('Cualquier pantalla').isVisible());
    assert.equal(await page.locator('[data-screen-node="s-battery"][data-overlay]').count(), 1);
    assert.equal(await page.locator('[data-screen-node="s-lock"][data-start]').count(), 1);
    assert.equal(await page.locator('.sim-map-counts').textContent(), '4 pantallas · 6 conexiones');
    step('map: nodes with thumbnails, arrows, start and overlay marked');

    // The map's zoom is said when its buttons change it (2026-12-23).
    const mapBar = page.locator('.sim-map-bar');
    assert.equal(await mapBar.locator('.sim-visually-hidden[role="status"]').textContent(), '');
    await mapBar.getByRole('button', { name: 'Acercar' }).click();
    await page.waitForFunction(() => /^\d+ %$/.test(document.querySelector('.sim-map-bar .sim-visually-hidden[role="status"]')?.textContent ?? ''), null, { timeout: 3000 });
    await mapBar.getByRole('button', { name: 'Ajustar' }).click();
    await page.waitForTimeout(300);
    step('map zoom said when its buttons change it');

    // Moving a node is one step; undo puts it back.
    const hostsBefore = await store(() => (globalThis.__mapHosts = [...globalThis.simEditor.previews.values()]).length);
    const n0 = await node('s-chat').boundingBox();
    await page.mouse.move(n0.x + n0.width / 2, n0.y + 20);
    await page.mouse.down();
    await page.mouse.move(n0.x + n0.width / 2 + 10, n0.y + 40, { steps: 4 });
    await page.mouse.move(n0.x + n0.width / 2 + 40, n0.y + 120, { steps: 10 });
    await page.mouse.up();
    await page.waitForFunction(() => globalThis.simEditor.store.history.value.done.length === 1);
    const placed = await store(() => globalThis.simEditor.store.participant.value.screens.map((s) => s.map ?? null));
    assert.ok(placed.every((m) => m !== null), 'first move saves every position');
    assert.ok(placed[2].y > 50, `chat moved down (${JSON.stringify(placed[2])})`);
    await page.waitForTimeout(600);
    assert.ok(await store(() => [...globalThis.simEditor.previews.values()].every((h, i) => h === globalThis.__mapHosts[i])), 'a move on the map leaves the previews alone');
    assert.equal(hostsBefore, 2);
    await page.locator('body').press('Control+z');
    await page.waitForFunction(() => globalThis.simEditor.store.participant.value.screens.every((s) => s.map === undefined));
    await page.waitForFunction((y) => Math.abs(document.querySelector('[data-screen-node="s-chat"]').getBoundingClientRect().y - y) < 2, n0.y);
    step('node dragged in one step and put back with Ctrl+Z');

    // A click that moves a pixel is a click, not a move.
    const bat = await node('s-battery').boundingBox();
    await page.mouse.move(bat.x + bat.width / 2, bat.y + 20);
    await page.mouse.down();
    await page.mouse.move(bat.x + bat.width / 2 + 1, bat.y + 21);
    await page.mouse.up();
    await page.waitForFunction(() => globalThis.simEditor.store.selection.value?.screenId === 's-battery');
    assert.equal(await store(() => globalThis.simEditor.store.history.value.done.length), 0, 'no step for a still click');
    assert.ok(await store(() => globalThis.simEditor.store.participant.value.screens.every((s) => s.map === undefined)));
    step('a click with a pixel of jitter selects and records nothing');

    // Duplicating (Ctrl+D and the inspector's button) leaves the other screens where they are.
    // Where React Flow draws each screen, in map coordinates.
    const boxes = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.react-flow__node')].map((e) => [e.dataset.id, e.style.transform])));
    const xs0 = await boxes();
    await node('s-call').focus();
    await page.keyboard.press('Control+d');
    await page.waitForFunction(() => document.querySelectorAll('[data-screen-node]').length === 5);
    const xs1 = await boxes();
    for (const id of ['s-lock', 's-call', 's-chat', 's-battery']) assert.equal(xs1[id], xs0[id], `${id} stays after Ctrl+D`);
    assert.equal(await store(() => globalThis.simEditor.store.history.value.done.length), 1, 'duplicate is one step');
    assert.equal(await page.evaluate(() => location.href.includes('editor')), true, 'Ctrl+D did not leave the page');
    await page.locator('body').press('Control+z');
    await page.waitForFunction(() => document.querySelectorAll('[data-screen-node]').length === 4);
    assert.ok(await store(() => globalThis.simEditor.store.participant.value.screens.every((s) => s.map === undefined)));
    await node('s-call').click();
    await page.locator('.sim-inspector').getByRole('button', { name: 'Duplicar' }).click();
    await page.waitForFunction(() => document.querySelectorAll('[data-screen-node]').length === 5);
    assert.equal((await boxes())['s-chat'], xs0['s-chat'], 'chat stays after Duplicar');
    await page.locator('body').press('Control+z');
    await page.waitForFunction(() => document.querySelectorAll('[data-screen-node]').length === 4);
    step('Ctrl+D and Duplicar copy a screen without moving the others; undo');

    // A screen other rules lead to: deleting asks first.
    await node('s-chat').click();
    await page.locator('.sim-inspector').getByRole('button', { name: 'Borrar' }).click();
    const confirm = page.getByRole('alertdialog');
    await confirm.getByText('1 regla lleva a esta pantalla y se quedará sin destino.').waitFor();
    await confirm.getByRole('button', { name: 'Enviar a la papelera' }).click();
    await page.waitForFunction(() => document.querySelectorAll('[data-screen-node]').length === 3);
    assert.equal((await boxes())['s-battery'], xs0['s-battery'], 'battery stays after deleting chat');
    await page.locator('body').press('Control+z');
    await page.waitForFunction(() => document.querySelectorAll('[data-screen-node]').length === 4);
    assert.equal(await store(() => globalThis.simEditor.store.project.value.trash.length), 0);
    assert.equal(await store(() => globalThis.simEditor.store.history.value.done.length), 0);
    step('deleting a screen rules lead to asks first; undo');

    // Focusing a node half out of view scrolls no container (the view pans, the page does not).
    for (let i = 0; i < 4; i++) await page.getByRole('button', { name: 'Acercar' }).click();
    await page.waitForTimeout(300);
    await node('s-battery').focus();
    await page.waitForTimeout(100);
    const scrolled = await page.evaluate(() => {
      const out = [];
      for (let e = document.activeElement; e; e = e.parentElement) if (e.scrollTop || e.scrollLeft) out.push(`${e.className}:${e.scrollLeft},${e.scrollTop}`);
      return out;
    });
    assert.deepEqual(scrolled, [], 'no container scrolled by the focus');
    await page.locator('.sim-map').getByRole('button', { name: 'Ajustar' }).click();
    step('focus on a node out of view scrolls nothing');

    // Keyboard: arrows move the focused node, one step per burst; Shift moves 10 px.
    await node('s-chat').focus();
    await page.waitForFunction(() => globalThis.simEditor.store.selection.value?.screenId === 's-chat');
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Shift+ArrowDown');
    await page.waitForFunction(() => {
      const s = globalThis.simEditor.store.participant.value.screens[2];
      return s.map?.x === 403 && s.map?.y === 10;
    });
    assert.equal(await store(() => globalThis.simEditor.store.history.value.done.length), 1, 'arrow presses in a burst are one step');
    step('arrows move the node 1 px, Shift 10 px, in one step');

    // N: a new screen, selected and focused; the inspector renames it in one step.
    await page.keyboard.press('n');
    await page.waitForFunction(() => document.querySelectorAll('[data-screen-node]').length === 5);
    await page.waitForFunction(() => document.activeElement?.dataset.screenNode && document.activeElement.dataset.screenNode === globalThis.simEditor.store.selection.value?.screenId);
    const nameField = page.locator('.sim-inspector').getByLabel('Nombre');
    assert.equal(await nameField.inputValue(), 'Pantalla');
    await nameField.fill('Ajustes');
    await nameField.press('Tab');
    await page.waitForFunction(() => [...document.querySelectorAll('.sim-map-name')].some((e) => e.textContent === 'Ajustes'));
    const steps = await store(() => globalThis.simEditor.store.history.value.done.map((s) => s.label.code));
    assert.deepEqual(steps, ['moveMap', 'create', 'rename']);
    assert.equal(await page.locator('[data-screen-node][data-unreachable]').count(), 1, 'the new screen is not reached yet');
    step('N creates a screen; the inspector renames it in one step');

    // The previews start again a moment after a change to the flow.
    await page.waitForFunction(() => [...globalThis.simEditor.previews.values()].some((h, i) => h !== globalThis.__mapHosts[i]), null, { timeout: 3000 });
    step('previews start again after a change to the flow');

    // Delete to the trash, then undo; the start screen cannot go.
    await page.locator('.sim-inspector').getByRole('button', { name: 'Borrar' }).click();
    await page.waitForFunction(() => document.querySelectorAll('[data-screen-node]').length === 4);
    assert.equal(await store(() => globalThis.simEditor.store.project.value.trash.length), 1);
    await page.locator('body').press('Control+z');
    await page.waitForFunction(() => document.querySelectorAll('[data-screen-node]').length === 5);
    await page.locator('.sim-map').getByRole('button', { name: 'Ajustar' }).click();
    await page.waitForTimeout(300);
    await node('s-lock').click();
    await page.locator('.sim-inspector').getByRole('button', { name: 'Borrar' }).click();
    await page.getByRole('alert').filter({ hasText: 'La pantalla de inicio no se puede borrar' }).waitFor();
    assert.equal(await page.locator('[data-screen-node]').count(), 5);
    step('delete to the trash and undo; the start screen is refused with a notice');

    // History: back to a point.
    await page.getByRole('button', { name: 'Historial' }).click();
    const history = page.getByRole('dialog', { name: 'Historial' });
    await history.locator('[data-step="2"]').getByRole('button', { name: 'Volver a este punto' }).click();
    await page.waitForFunction(() => globalThis.simEditor.store.history.value.done.length === 2);
    await page.waitForFunction(() => [...document.querySelectorAll('.sim-map-name')].some((e) => e.textContent === 'Pantalla'), null, { timeout: 2000 });
    await history.locator('[data-step="3"]').getByRole('button', { name: 'Volver a este punto' }).click();
    await page.waitForFunction(() => globalThis.simEditor.store.history.value.done.length === 3);
    await page.keyboard.press('Escape');
    step('history: back to a point and forward again');

    // Another device: its own flow.
    await page.getByRole('tab', { name: 'Portátil de Marta' }).click();
    await page.waitForFunction(() => document.querySelectorAll('[data-screen-node]').length === 1);
    assert.equal(await page.locator('[data-screen-node="s-desk"]').count(), 1);
    await page.getByRole('tab', { name: 'Móvil de Ana' }).click();
    await page.waitForFunction(() => document.querySelectorAll('[data-screen-node]').length === 5);
    step('device tabs switch the flow');

    // Everything is kept in this browser across a reload.
    await page.waitForFunction(() => globalThis.simEditor.store.saveState.value === 'saved');
    await page.reload();
    await ready(page);
    await page.waitForFunction(() => document.querySelectorAll('[data-screen-node]').length === 5);
    assert.ok(await page.locator('.sim-map-name', { hasText: 'Ajustes' }).isVisible());
    assert.equal(await store(() => globalThis.simEditor.store.participant.value.screens[2].map.x), 403);
    assert.equal(await store(() => globalThis.simEditor.store.history.value.done.length), 0, 'the history is the session');
    step('project kept across a reload');

    // Sistema (board I): the packs, a component in its states, the pack in the Inspector.
    await tab(page, 'Sistema').click();
    const sys = page.locator('[data-panel="system"]');
    await sys.getByRole('button', { name: /^Móvil oscuro/ }).click();
    await page.locator('.sim-system-inspector').getByText('Incluido · Usado en 2 dispositivos').waitFor();
    assert.equal(await page.locator('.sim-system-inspector input').count(), 0, 'a built-in pack is read only');
    await sys.getByRole('button', { name: /^Barra de estado/ }).click();
    await sys.locator('[data-component="statusBar"] [data-part]').first().waitFor();
    assert.deepEqual(await sys.getByRole('tab').allTextContents(), ['Reposo', 'Pulsado', 'Descartado'], 'no Encima on a phone component');
    await sys.getByRole('tab', { name: 'Pulsado' }).click();
    assert.equal(await sys.getByRole('tab', { name: 'Pulsado' }).getAttribute('aria-selected'), 'true');
    step('sistema: packs, a component and its states, the pack in the inspector');

    // "Duplicar para editar": a pack of the project's own, on the app's fonts, edited token by token.
    await sys.getByRole('button', { name: /^Móvil oscuro/ }).click();
    const stepsBefore = await store(() => globalThis.simEditor.store.history.value.done.length);
    await page.getByRole('button', { name: 'Duplicar para editar' }).click();
    await page.locator('.sim-system-inspector').getByText('Propio · Sin usar').waitFor();
    const copy = await store(() => globalThis.simEditor.store.project.value.systems.at(-1));
    assert.equal(copy.name, 'Móvil oscuro (copia)');
    assert.ok(copy.pack.fonts.every((f) => f.file.startsWith('app:')), 'the copy keeps the app fonts');
    assert.equal(await store(() => globalThis.simEditor.store.history.value.done.length), stepsBefore + 1);
    await sys.getByRole('button', { name: /^Barra de estado/ }).click();
    await page.waitForFunction(async () => {
      await document.fonts.ready;
      const stack = getComputedStyle(document.querySelector('[data-component="statusBar"]')).getPropertyValue('--sim-fonts');
      return [...document.fonts].some((f) => f.status === 'loaded' && stack.includes(f.family.replaceAll('"', '')));
    });
    step('duplicar: an own pack that draws with the app fonts');
    await sys.getByRole('button', { name: /^Móvil oscuro \(copia\)/ }).click();
    const accent = page.locator('.sim-system-inspector').getByRole('textbox', { name: 'Acento', exact: true });
    await accent.fill('#ff8800');
    await page.waitForFunction(() => globalThis.simEditor.store.project.value.systems.at(-1).pack.tokens.color.accent === '#ff8800');
    await page.getByRole('button', { name: 'Deshacer' }).click();
    await page.waitForFunction((was) => globalThis.simEditor.store.project.value.systems.at(-1).pack.tokens.color.accent === was, copy.pack.tokens.color.accent);
    await accent.fill('url(x)');
    assert.equal(await accent.getAttribute('aria-invalid'), 'true', 'a value that cannot go into CSS');
    await accent.press('Escape');
    step('a token edited in one step and undone; an unsafe value refused');

    // The component editor (board V): a part picked in the tree or on the drawing, a style in a state, parts added, moved and removed.
    const notification = () => store(() => globalThis.simEditor.store.project.value.systems.at(-1).pack.components.find((c) => c.role === 'notification').root);
    const insp = page.locator('.sim-component-inspector');
    await sys.getByRole('button', { name: /^Notificación/ }).click();
    await insp.locator('[data-part-row="card"]').click();
    await sys.getByRole('tab', { name: 'Pulsado' }).click();
    const background = insp.locator('[data-style="background"]');
    await background.and(page.locator('[data-changed]')).waitFor();
    await background.locator('select').selectOption('color.accent');
    assert.deepEqual((await notification()).states.pressed.background, { token: 'color.accent' }, 'a value in the pressed state');
    assert.deepEqual((await notification()).style.background, { token: 'color.surface' }, 'rest stays');
    await background.getByRole('button', { name: /volver al valor de reposo/ }).click();
    assert.equal((await notification()).states, undefined, 'taken back to rest');
    await page.getByRole('button', { name: 'Deshacer' }).click();
    await page.getByRole('button', { name: 'Deshacer' }).click();
    assert.deepEqual((await notification()).states.pressed.background, { token: 'color.pressed' });
    step('componente: a style changed in a state over rest, taken back, undone');
    await sys.getByRole('tab', { name: 'Reposo' }).click();
    await sys.locator('[data-component="notification"] [data-part="icon"]').click({ position: { x: 4, y: 4 } });
    await page.waitForFunction(() => globalThis.simEditor.store.selection.value.partId === 'icon');
    assert.equal(await sys.locator('[data-picked]').getAttribute('data-part'), 'icon', 'the part picked is outlined');
    assert.equal(await insp.locator('[data-part-row="icon"]').getAttribute('aria-current'), 'true');
    await insp.getByRole('button', { name: '+ Texto' }).click();
    const added = await store(() => globalThis.simEditor.store.selection.value.partId);
    assert.equal((await notification()).children[0].children.at(-1).id, added, 'a text inside the box picked, at its end');
    await insp.locator(`[data-part-row="${added}"]`).press('Alt+ArrowLeft');
    await page.waitForFunction((id) => globalThis.simEditor.store.project.value.systems.at(-1).pack.components.find((c) => c.role === 'notification').root.children[1]?.id === id, added);
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.partRow), added, 'the row keeps the focus');
    // Dragged by its handle onto the right of a box: into it.
    const grip = await insp.locator(`li:has([data-part-row="${added}"]) .sim-rule-drag`).boundingBox();
    const into = await insp.locator('[data-part-row="icon"]').boundingBox();
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
    await page.mouse.down();
    await page.mouse.move(into.x + into.width * 0.8, into.y + into.height / 2, { steps: 5 });
    await page.mouse.up();
    await page.waitForFunction((id) => globalThis.simEditor.store.project.value.systems.at(-1).pack.components.find((c) => c.role === 'notification').root.children[0].children.at(-1)?.id === id, added);
    await insp.locator(`[data-part-row="${added}"]`).focus();
    await page.keyboard.press('Delete');
    await page.waitForFunction((id) => !JSON.stringify(globalThis.simEditor.store.project.value.systems.at(-1).pack).includes(id), added);
    for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Deshacer' }).click();
    await insp.locator(`[data-part-row="${added}"]`).click();
    await page.getByRole('button', { name: 'Deshacer' }).click();
    assert.equal(await store(() => globalThis.simEditor.store.history.value.done.length), stepsBefore + 1, 'added, moved, dragged and removed in four steps');
    assert.equal(await store(() => globalThis.simEditor.store.selection.value.partId), undefined, 'the part undone leaves the selection');
    step('componente: a part picked on the drawing, added, moved out of its box by keys and into one by dragging, removed, undone');

    // The format grown at the end of block 13: a border on one side, written as four values.
    await insp.locator('[data-part-row="card"]').click();
    const border = insp.locator('[data-style="borderWidth"]');
    await border.locator('select').selectOption('__own');
    await border.getByRole('textbox', { name: 'Grosor del borde, valor' }).fill('0 0 1 0');
    await page.waitForFunction(() => JSON.stringify(globalThis.simEditor.store.project.value.systems.at(-1).pack.components.find((c) => c.role === 'notification').root.style.borderWidth) === '[0,0,1,0]');
    await page.getByRole('button', { name: 'Deshacer' }).click();
    await page.waitForFunction(() => globalThis.simEditor.store.project.value.systems.at(-1).pack.components.find((c) => c.role === 'notification').root.style.borderWidth === undefined);
    step('componente: a border on the bottom side only, undone');
    // A second notification, for the PC the pack now covers: two of one role, each for its types.
    await sys.getByRole('button', { name: /^Móvil oscuro \(copia\)/ }).click();
    const packInsp = page.locator('.sim-system-inspector');
    const typeStep = await store(() => globalThis.simEditor.store.history.value.done.length);
    await packInsp.getByRole('button', { name: 'PC', exact: true }).click();
    await sys.getByRole('combobox', { name: 'Añadir componente' }).selectOption('notification');
    const notifications = await store(() => globalThis.simEditor.store.project.value.systems.at(-1).pack.components.filter((c) => c.role === 'notification').map((c) => ({ id: c.id, types: c.deviceTypes })));
    assert.deepEqual(notifications, [{ id: 'notification', types: ['phone', 'tablet'] }, { id: 'notification-2', types: ['pc'] }]);
    assert.equal(await sys.locator('.sim-system-list').nth(1).getByRole('button', { name: /^Notificación/ }).count(), 2, 'both listed');
    assert.equal(await page.locator('.sim-component-inspector h2').innerText(), 'Notificación · PC', 'told apart by its types');
    for (let i = 0; i < 2; i++) await page.getByRole('button', { name: 'Deshacer' }).click();
    await page.waitForFunction((n) => globalThis.simEditor.store.history.value.done.length === n, typeStep);
    step('componente: a notification for the PC beside the phone one, undone');
    // Modo libre off: the elements of the screens take the pack's colour and typography roles only.
    await sys.getByRole('button', { name: /^Móvil oscuro \(copia\)/ }).click();
    await packInsp.getByRole('checkbox', { name: 'Modo libre' }).uncheck();
    await page.waitForFunction(() => globalThis.simEditor.store.project.value.systems.at(-1).pack.free === false);
    await page.getByRole('button', { name: 'Deshacer' }).click();
    await page.waitForFunction(() => globalThis.simEditor.store.project.value.systems.at(-1).pack.free === undefined);
    step('modo libre: switched off in one step, undone');

    // The new built-in packs, listed until the project uses them.
    assert.match(await sys.getByRole('button', { name: /^Escritorio oscuro/ }).innerText(), /Incluido · PC · Monitor/);
    assert.match(await sys.getByRole('button', { name: /^Móvil claro/ }).innerText(), /Incluido · Móvil · Tableta/);
    // Exportar paquete (board AG): a ZIP that stands alone; imported again over the copy, in a new folder, and undone.
    const copyRef = await store(() => globalThis.simEditor.store.project.value.systems.at(-1));
    await sys.getByRole('button', { name: /^Móvil oscuro \(copia\)/ }).click();
    const [zip] = await Promise.all([page.waitForEvent('download'), page.locator('.sim-system-inspector').getByRole('button', { name: 'Exportar paquete (ZIP)' }).click()]);
    assert.equal(zip.suggestedFilename(), 'Móvil oscuro (copia).zip');
    const zipPath = await zip.path();
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), sys.getByRole('button', { name: 'Importar' }).click()]);
    await chooser.setFiles(zipPath);
    const importDialog = page.getByRole('dialog', { name: 'Importar paquete' });
    await importDialog.getByText('El proyecto ya tiene un paquete propio llamado Móvil oscuro (copia)').waitFor();
    assert.equal(await importDialog.getByLabel('Importar como copia').isChecked(), true, 'a copy by default');
    await importDialog.getByLabel('Reemplazar el existente').check();
    await importDialog.getByRole('button', { name: 'Importar' }).click();
    await importDialog.waitFor({ state: 'detached' });
    const replaced = await store(() => globalThis.simEditor.store.project.value.systems.at(-1));
    assert.equal(replaced.id, copyRef.id, 'the same system');
    assert.notEqual(replaced.path, copyRef.path, 'in a folder of its own');
    assert.ok(replaced.pack.fonts.every((f) => f.file.startsWith('fonts/')), 'the fonts it carries now');
    assert.ok(await page.evaluate(async (file) => (await globalThis.simEditor.files.read(file)) !== null, `${replaced.path}/${replaced.pack.fonts[0].file}`), 'its files written');
    await page.getByRole('button', { name: 'Deshacer' }).click();
    await page.waitForFunction((path) => globalThis.simEditor.store.project.value.systems.at(-1).path === path, copyRef.path);
    step('exportar e importar: a ZIP with the whole fonts, imported over the copy in a new folder, undone');

    // Borrar paquete: to the trash, told; undone.
    await page.locator('.sim-system-inspector').getByRole('button', { name: 'Borrar paquete' }).click();
    const confirmDelete = page.getByRole('alertdialog', { name: 'Borrar paquete' });
    await confirmDelete.getByText('Móvil oscuro (copia) va a la papelera').waitFor();
    await confirmDelete.getByRole('button', { name: 'Enviar a la papelera' }).click();
    await page.waitForFunction((id) => !globalThis.simEditor.store.project.value.systems.some((s) => s.id === id) && globalThis.simEditor.store.project.value.trash.some((e) => e.kind === 'system'), copyRef.id);
    await page.getByRole('button', { name: 'Deshacer' }).click();
    await page.waitForFunction((id) => globalThis.simEditor.store.project.value.systems.some((s) => s.id === id), copyRef.id);
    assert.equal(await store(() => globalThis.simEditor.store.history.value.done.length), stepsBefore + 1);
    step('borrar paquete: to the trash, undone');
    await page.getByRole('button', { name: 'Deshacer' }).click();
    await page.waitForFunction(() => !globalThis.simEditor.store.project.value.systems.some((s) => s.name === 'Móvil oscuro (copia)'));
    await page.evaluate(() => globalThis.simEditor.store.select(null));
    await tab(page, 'Mapa').click();

    // Phone: one panel at a time, bottom bar, the inspector as a sheet.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('.sim-phone-nav').waitFor();
    assert.equal(await page.locator('.dv-dockview').count(), 0);
    await page.locator('.sim-phone-nav').getByRole('button', { name: 'Más' }).click();
    await page.getByRole('menuitemradio', { name: 'Escenario' }).click();
    await page.waitForFunction(() => document.querySelectorAll('.sim-phone-view [data-preview] [data-device]').length === 2);
    await page.getByRole('button', { name: 'Inspector' }).click();
    await page.locator('.sim-sheet [data-panel="inspector"]').waitFor();
    await page.locator('.sim-phone-nav').getByRole('button', { name: 'Mapa' }).click();
    await page.locator('.sim-phone-view [data-panel="map"]').waitFor();
    step('phone layout');
    // Selecting a screen on the map opens its inspector as a sheet.
    await page.getByRole('button', { name: 'Inspector', expanded: true }).click();
    await page.locator('.sim-sheet').waitFor({ state: 'detached' });
    await page.locator('.sim-phone-view [data-screen-node="s-call"]').click();
    await page.locator('.sim-sheet .sim-inspector').getByText('Pantalla', { exact: true }).waitFor();
    assert.equal(await page.locator('.sim-sheet').getByLabel('Nombre').inputValue(), 'Llamada');
    step('phone: a screen selected on the map opens the inspector sheet');
    // Sistema on a phone (board M3): the lists, then the component on the whole panel, and Volver.
    await page.getByRole('button', { name: 'Inspector', expanded: true }).click();
    await page.locator('.sim-phone-nav').getByRole('button', { name: 'Más' }).click();
    await page.getByRole('menuitemradio', { name: 'Sistema' }).click();
    const phoneSys = page.locator('.sim-phone-view [data-panel="system"]');
    await phoneSys.getByRole('button', { name: /^Teclado/ }).click();
    await phoneSys.locator('[data-component="keyboard"]').waitFor();
    assert.equal(await phoneSys.locator('.sim-system-lists').isVisible(), false, 'the component takes the panel');
    assert.equal(await page.locator('.sim-sheet').count(), 0, 'a component opens no sheet');
    await phoneSys.locator('[data-component="keyboard"] [data-part]').first().click({ position: { x: 2, y: 2 } });
    await page.locator('.sim-sheet .sim-component-inspector [aria-current="true"]').waitFor();
    await page.getByRole('button', { name: 'Inspector', expanded: true }).click();
    await page.locator('.sim-sheet').waitFor({ state: 'detached' });
    step('phone: a part picked on the drawing opens its sheet');
    await phoneSys.getByRole('button', { name: 'Volver' }).click();
    await phoneSys.locator('.sim-system-lists').waitFor();
    step('phone: sistema lists, a component on the whole panel, and back');
    await page.setViewportSize({ width: 1280, height: 800 });
    await ready(page);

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
