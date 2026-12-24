// SPDX-License-Identifier: GPL-3.0-or-later
// Browser test of the rules editor (block 7, boards AD and AU), in Chrome and
// Firefox, silent: the rule lists of the Inspector, a rule's detail, the
// event and action pickers, connecting screens on the map by dragging, by two
// taps and by keys, and Supr on an arrow. Needs the dev server
// (pnpm --dir packages/app dev).
//   node packages/app/e2e/rules.e2e.mjs [chrome|firefox ...]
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

const ready = (page) => page.waitForFunction(() => globalThis.simEditor?.dock.value && document.querySelectorAll('[data-screen-node]').length === 4, null, { timeout: 10000 });
const project = (page) => page.evaluate(() => globalThis.simEditor.store.project.value);
const selection = (page) => page.evaluate(() => globalThis.simEditor.store.selection.value);
const lastLabel = (page) => page.evaluate(() => globalThis.simEditor.store.history.value.done.at(-1)?.label);
const phone = (p) => p.scenes[0].participants.find((x) => x.deviceId === 'dev-phone');
const screen = (p, id) => phone(p).screens.find((s) => s.id === id);
const findRule = (p, id) => {
  const part = phone(p);
  for (const s of part.screens) {
    for (const e of s.elements) for (const r of e.rules) if (r.id === id) return { rule: r, screenId: s.id, elementId: e.id };
    for (const r of s.rules) if (r.id === id) return { rule: r, screenId: s.id };
  }
  for (const r of part.rules) if (r.id === id) return { rule: r };
  return null;
};

async function center(locator) {
  const b = await locator.boundingBox();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

async function run(name) {
  const browser = await BROWSERS[name]();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'es-ES' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => isError(m) && errors.push(m.text()));
  const step = (label) => console.log(`  ${name}: ${label}`);
  const inspector = page.locator('.sim-inspector');
  const node = (id) => page.locator(`[data-screen-node="${id}"]`);
  const picker = page.locator('.sim-picker');
  const pick = async (search, option) => {
    await picker.waitFor();
    if (search !== null) await picker.getByRole('combobox').fill(search);
    await picker.getByRole('option', { name: option, exact: false }).first().click();
  };
  try {
    await page.goto(EDITOR);
    await ready(page);

    // The screen's Inspector lists its rules, each element's and the conversation's.
    await node('s-call').click();
    await inspector.getByRole('region', { name: 'Reglas de la pantalla' }).waitFor();
    assert.ok(await inspector.locator('[data-rule="r-missed"]').isVisible());
    assert.ok(await inspector.locator('[data-rule="r-accept"]').isVisible(), 'element rules listed');
    await node('s-chat').click();
    await inspector.getByRole('region', { name: 'De Conversación' }).waitFor();
    step('screen Inspector lists screen, element and conversation rules');

    // "+ Regla" on Llamada: the event picker, searched, and then where.
    await node('s-call').click();
    await inspector.getByRole('region', { name: 'Reglas de la pantalla' }).getByRole('button', { name: '+ Regla' }).click();
    await picker.getByRole('combobox').fill('pulsaci');
    assert.deepEqual(await picker.getByRole('option').allTextContents(), ['Pulsación larga']);
    await picker.getByRole('combobox').fill('');
    // A phone has no mouse events, and screen time has no place on an element but the screen.
    assert.equal(await picker.getByRole('option', { name: 'Clic', exact: true }).count(), 0);
    assert.equal(await picker.getByRole('option', { name: 'Tiempo de escena' }).count(), 0);
    await picker.getByRole('combobox').fill('toque');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    // Doble toque was the second: now where, the screen or one of its elements.
    await picker.getByRole('heading', { name: 'Dónde' }).waitFor();
    await picker.getByRole('option', { name: 'Aceptar, en Llamada' }).click();
    await inspector.locator('.sim-breadcrumb').waitFor();
    let sel = await selection(page);
    assert.equal(sel.kind, 'rule');
    const newId = sel.ruleId;
    let found = findRule(await project(page), newId);
    assert.deepEqual(found.rule, { id: newId, event: { type: 'doubleTap' }, actions: [] });
    assert.equal(found.elementId, 'e-accept');
    assert.deepEqual(await lastLabel(page), { code: 'addRule', params: { event: 'doubleTap' } });
    step('"+ Regla": event searched and chosen by keys, then where; the rule opens');

    // Actions: Ir a pantalla, its destination, a transition.
    await inspector.getByRole('button', { name: '+ Acción' }).click();
    await pick('ir a', 'Ir a pantalla');
    await inspector.getByRole('combobox', { name: 'Pantalla', exact: true }).selectOption({ label: 'Chat' });
    await inspector.getByRole('combobox', { name: 'Transición' }).selectOption({ label: 'Fundido' });
    found = findRule(await project(page), newId);
    assert.deepEqual(found.rule.actions, [{ type: 'goTo', screenId: 's-chat', transition: { type: 'fade', durationUs: 300000 } }]);
    // Choosing the destination in the Inspector draws the arrow on the map.
    assert.ok((await page.locator('.react-flow__edge.sim-map-edge-rule, .react-flow__edge.sim-map-edge-picked').count()) >= 1, 'the selected rule is lit on the map');
    step('actions: Ir a pantalla with destination and transition; the map draws it');

    // Condition: a variable compared with a value of its type.
    await inspector.getByRole('button', { name: '+ Condición' }).click();
    await inspector.getByRole('combobox', { name: 'Valor' }).selectOption({ label: 'sí' });
    found = findRule(await project(page), newId);
    assert.deepEqual(found.rule.condition, { type: 'compare', variableId: 'v-answered', op: 'eq', value: true });
    step('condition: variable, comparison and a value of its type');

    // Where: from the element to its screen, one step.
    await inspector.getByRole('combobox', { name: 'Dónde' }).selectOption({ label: 'La pantalla Llamada' });
    found = findRule(await project(page), newId);
    assert.equal(found.elementId, undefined);
    assert.equal(found.screenId, 's-call');
    assert.equal((await lastLabel(page)).code, 'moveRule');
    step('"Dónde" moves the rule in one step');

    // The event changes through the picker; its instant is typed as mm:ss and undone as one step.
    await inspector.getByRole('button', { name: /^Cambiar el evento/ }).click();
    await pick('pantalla', 'Tiempo en pantalla');
    const instant = inspector.getByRole('textbox', { name: 'Instante (mm:ss)' });
    assert.equal(await instant.inputValue(), '00:03');
    await instant.fill('00:10');
    found = findRule(await project(page), newId);
    assert.deepEqual(found.rule.event, { type: 'screenTime', atUs: 10_000_000 });
    await instant.fill('1:99');
    assert.equal(await instant.getAttribute('aria-invalid'), 'true');
    await instant.blur();
    await page.keyboard.press('Control+z');
    found = findRule(await project(page), newId);
    assert.deepEqual(found.rule.event, { type: 'screenTime', atUs: 3_000_000 });
    await page.keyboard.press('Control+y');
    step('event changed by the picker, instant typed and undone as one step');

    // Order: the new rule is second on Llamada; Alt+ArrowUp makes it first.
    await inspector.locator('.sim-breadcrumb').getByRole('button').click();
    const own = inspector.getByRole('region', { name: 'Reglas de la pantalla' });
    await own.locator(`[data-rule="${newId}"] .sim-rule-open`).focus();
    await page.keyboard.press('Alt+ArrowUp');
    assert.deepEqual(screen(await project(page), 's-call').rules.map((r) => r.id), [newId, 'r-missed']);
    assert.ok(await page.evaluate((id) => document.activeElement?.closest('[data-rule]')?.getAttribute('data-rule') === id, newId), 'the moved rule keeps the focus');
    step('rules reordered with Alt+arrows, focus kept');

    // And by dragging the grip: r-missed back above.
    const grip = await center(own.locator('[data-rule="r-missed"] .sim-rule-drag'));
    const top = await own.locator(`[data-rule="${newId}"]`).boundingBox();
    await page.mouse.move(grip.x, grip.y);
    await page.mouse.down();
    await page.mouse.move(grip.x, grip.y - 10, { steps: 3 });
    await page.mouse.move(grip.x, top.y + 4, { steps: 8 });
    await page.mouse.up();
    assert.deepEqual(screen(await project(page), 's-call').rules.map((r) => r.id), ['r-missed', newId]);
    assert.equal((await lastLabel(page)).code, 'move');
    step('rules reordered by dragging the grip');

    // A nested list: an action inside a Condicional's "Entonces".
    await own.locator(`[data-rule="${newId}"] .sim-rule-open`).click();
    await inspector.getByRole('button', { name: '+ Acción' }).last().click();
    await pick('condic', 'Condicional');
    await inspector.locator('.sim-action[data-action="1"] [role="group"][aria-label="Entonces"]').getByRole('button', { name: '+ Acción' }).click();
    await pick('volver', 'Volver');
    await inspector.locator('.sim-action[data-action="1"] [role="group"][aria-label="Si no"]').getByRole('button', { name: '+ Acción' }).click();
    await pick('vibr', 'Vibrar');
    found = findRule(await project(page), newId);
    assert.deepEqual(found.rule.actions[1], { type: 'if', condition: { type: 'compare', variableId: 'v-answered', op: 'eq', value: false }, then: [{ type: 'back' }], else: [{ type: 'vibrate', patternUs: [200000] }] });
    assert.ok(await inspector.locator('.sim-action[data-action="1.else.0"]').isVisible());
    step('actions nested in a Condicional, each in its branch');

    // A device rule on Volver says, only to inform, that a second press may leave the app.
    await page.locator('.react-flow__pane').click({ position: { x: 10, y: 10 } });
    await inspector.getByRole('region', { name: 'Reglas del dispositivo' }).getByRole('button', { name: '+ Regla' }).click();
    await pick('volver', 'Botón Volver');
    await inspector.locator('.sim-rule-info', { hasText: 'Una segunda pulsación de Volver puede salir de la app' }).waitFor();
    step('device rule on Volver shows its informative notice');

    // A broken reference is a warning on the rule and in its list.
    sel = await selection(page);
    await inspector.getByRole('button', { name: '+ Acción' }).click();
    await pick('ir a', 'Ir a pantalla');
    await page.evaluate((id) => {
      const s = globalThis.simEditor.store;
      const p = structuredClone(s.project.value);
      p.scenes[0].participants.find((x) => x.deviceId === 'dev-phone').rules.find((r) => r.id === id).actions[0].screenId = 's-gone';
      s.project.value = p;
    }, sel.ruleId);
    await inspector.locator('.sim-rule-warn', { hasText: 'Apunta a una pantalla que ya no existe' }).waitFor();
    await inspector.getByRole('button', { name: 'Quitar la regla' }).click();
    assert.equal(findRule(await project(page), sel.ruleId), null);
    step('broken reference warned; rule removed');

    // Map: drag from Bloqueo's handle to Batería baja, choose the event and where.
    const before = (await project(page)).scenes[0].participants[0].screens.flatMap((s) => s.rules).length;
    const from = await center(node('s-lock').locator('.sim-map-handle'));
    const to = await center(node('s-battery'));
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 20, from.y + 10, { steps: 4 });
    await page.mouse.move(to.x, to.y, { steps: 12 });
    await page.mouse.up();
    await picker.waitFor();
    // Escape leaves everything as it was.
    await page.keyboard.press('Escape');
    await picker.waitFor({ state: 'detached' });
    assert.equal((await project(page)).scenes[0].participants[0].screens.flatMap((s) => s.rules).length, before);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 20, from.y + 10, { steps: 4 });
    await page.mouse.move(to.x, to.y, { steps: 12 });
    await page.mouse.up();
    await pick('desliz', 'Deslizar');
    await picker.getByRole('option', { name: 'La pantalla Bloqueo' }).click();
    sel = await selection(page);
    assert.deepEqual(sel.actionPath, [0], JSON.stringify([sel, await lastLabel(page)]));
    found = findRule(await project(page), sel.ruleId);
    assert.deepEqual(found.rule, { id: sel.ruleId, event: { type: 'swipe', direction: 'up' }, actions: [{ type: 'goTo', screenId: 's-battery' }] });
    assert.equal(found.screenId, 's-lock');
    assert.deepEqual(await lastLabel(page), { code: 'connect', params: { from: 'Bloqueo', to: 'Batería baja' } });
    await page.locator('.react-flow__edge.sim-map-edge-picked').waitFor();
    step('drag between screens: event, where, one step; Escape cancels');

    // Supr on the selected arrow: the rule was only that arrow, so it goes, in one step.
    await page.locator('.sim-map').focus();
    await page.keyboard.press('Delete');
    assert.equal(findRule(await project(page), sel.ruleId), null);
    assert.equal((await lastLabel(page)).code, 'remove');
    await page.keyboard.press('Control+z');
    assert.ok(findRule(await project(page), sel.ruleId), 'undo brings it back');
    step('Supr on an arrow removes its rule when that was all of it; undo');

    // Clicking an arrow opens its rule; Supr on r-missed's arrow keeps the rest of the rule.
    await page.locator('.sim-map').focus();
    const missed = page.locator('.react-flow__edge', { hasText: '00:20 en pantalla' }).first();
    // Labels may overlap at this zoom: the click goes to this arrow's own label.
    await missed.locator('.react-flow__edge-text').first().dispatchEvent('click');
    sel = await selection(page);
    assert.equal(sel.ruleId, 'r-missed');
    await inspector.locator('.sim-action[data-selected]').waitFor();
    await page.keyboard.press('Delete');
    assert.deepEqual(findRule(await project(page), 'r-missed').rule.actions.map((a) => a.type), ['stopSound', 'notify']);
    assert.deepEqual(await lastLabel(page), { code: 'removeAction', params: { id: 'r-missed', type: 'goTo' } });
    await page.keyboard.press('Control+z');
    step('an arrow opens its rule with the action marked; Supr takes only that action');

    // Two taps: the handle, then the destination.
    await node('s-chat').locator('.sim-map-handle').click();
    await page.locator('.sim-map-connecting').waitFor();
    await node('s-lock').click();
    await pick(null, 'Al mostrarse la pantalla');
    sel = await selection(page);
    found = findRule(await project(page), sel.ruleId);
    assert.equal(found.screenId, 's-chat');
    assert.deepEqual(found.rule.actions, [{ type: 'goTo', screenId: 's-lock' }]);
    step('two taps connect: handle, then destination');

    // Keys: C on a screen, Enter on the destination.
    await node('s-battery').focus();
    await page.keyboard.press('c');
    await page.locator('.sim-map-connecting').waitFor();
    await node('s-call').focus();
    await page.keyboard.press('Enter');
    await picker.getByRole('combobox').fill('volver');
    await page.keyboard.press('Enter');
    sel = await selection(page);
    found = findRule(await project(page), sel.ruleId);
    assert.equal(found.screenId, 's-battery');
    assert.deepEqual(found.rule, { id: sel.ruleId, event: { type: 'back' }, actions: [{ type: 'goTo', screenId: 's-call' }] });
    step('keys connect: C, then Enter on the destination');

    // A badge (a rule with no arrow) opens its rule.
    // Badges are drawn from the detail zoom on.
    while (parseInt(await page.locator('.sim-map-zoom').textContent(), 10) < 45) await page.getByRole('button', { name: 'Acercar' }).click();
    await page.locator('[data-rule-badge="r-chat-ping"]').dispatchEvent('click');
    assert.equal((await selection(page)).ruleId, 'r-chat-ping');
    step('a badge opens its rule');

    // The PC: mouse and keyboard events, no touch; a key is captured with its physical key, Ctrl+Z included.
    await page.getByRole('tab', { name: 'Portátil de Marta' }).click();
    await page.locator('[data-screen-node="s-desk"]').waitFor();
    await page.locator('.react-flow__pane').click({ position: { x: 10, y: 10 } });
    await inspector.getByRole('region', { name: 'Reglas del dispositivo' }).getByRole('button', { name: '+ Regla' }).click();
    await picker.waitFor();
    const offered = await picker.getByRole('option').allTextContents();
    assert.ok(offered.includes('Clic') && offered.includes('El puntero entra') && offered.includes('Tecla'), offered.join(' | '));
    assert.ok(!offered.includes('Toque') && !offered.includes('Botón Volver'), offered.join(' | '));
    await pick('tecla', 'Tecla');
    const keyButton = inspector.getByRole('group', { name: 'Cuando' }).locator('.sim-field', { hasText: 'Tecla' }).getByRole('button');
    await keyButton.click();
    await page.keyboard.press('Control+Shift+KeyK');
    const laptopRule = async () => {
      const s = await selection(page);
      const p = await project(page);
      return p.scenes[0].participants.find((x) => x.deviceId === 'dev-laptop').rules.find((r) => r.id === s.ruleId);
    };
    assert.deepEqual((await laptopRule()).event.combo, { key: 'K', code: 'KeyK', ctrl: true, alt: false, shift: true, meta: false });
    const stepsBefore = await page.evaluate(() => globalThis.simEditor.store.history.value.done.length);
    await keyButton.click();
    await page.keyboard.press('Control+z');
    assert.deepEqual((await laptopRule()).event.combo, { key: 'z', code: 'KeyZ', ctrl: true, alt: false, shift: false, meta: false });
    assert.equal(await page.evaluate(() => globalThis.simEditor.store.history.value.done.length), stepsBefore + 1, 'Ctrl+Z was captured, not undone');
    assert.equal(await inspector.getByText('Tecla física KeyZ').count(), 1);
    step('PC: mouse and key events offered, no touch; keys captured with their physical key');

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
