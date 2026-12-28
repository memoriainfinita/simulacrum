// SPDX-License-Identifier: GPL-3.0-or-later
// Browser test of the built-in example, "This Is Not a Test", played whole in
// the editor's previews: Leo and Maya text each other, Leo calls, the operator
// takes the network down and sounds the alert, and Maya's call back finds no
// service. In Chrome and Firefox, silent. Needs the dev server
// (pnpm --dir packages/app dev).
//   node packages/app/e2e/example.e2e.mjs [chrome|firefox ...]
import { chromium, firefox } from 'playwright-core';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { isError } from './console.mjs';

const BASE = process.env.SIM_URL ?? 'http://localhost:5181/';
// With EXAMPLE_SHOTS=<folder>, the Stage at each step, to look at the scene.
const SHOTS = process.env.EXAMPLE_SHOTS;
const EDITOR = `${BASE}?editor&mute`;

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

const ready = (page) => page.waitForFunction(() => globalThis.simEditor?.dock.value && globalThis.simEditor.previews.size === 3, null, { timeout: 15000 });
const screenOf = (page, id) => page.evaluate((d) => globalThis.simEditor.previews.get(d).state.screen.id, id);
const popupOf = (page, id) => page.evaluate((d) => globalThis.simEditor.previews.get(d).state.popup?.id ?? null, id);
const varOf = (page, id, v) => page.evaluate(([d, x]) => globalThis.simEditor.previews.get(d).state.vars.values[x], [id, v]);
const waitScreen = (page, id, screen, timeout = 8000) =>
  page.waitForFunction(([d, s]) => globalThis.simEditor.previews.get(d).state.screen.id === s, [id, screen], { timeout });
// The messages a preview's conversation shows, in order.
const shown = (page, id) => page.locator(`[data-preview="${id}"] [role="log"]`).first().evaluate((el) => [...el.querySelectorAll('[style*="pre-wrap"]')].map((n) => n.textContent).filter((x) => x && !x.includes('•••')));

/** Types the actor's next line in a phone's chat: any key writes the script; Enter sends it. */
async function typeLine(page, id, length) {
  await page.locator(`[data-preview="${id}"] [data-composer]`).click();
  await page.keyboard.type('x'.repeat(length), { delay: 5 });
  await page.keyboard.press('Enter');
}

async function run(name) {
  const browser = await BROWSERS[name]();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US', deviceScaleFactor: SHOTS ? 3 : 1 });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => isError(m) && errors.push(m.text()));
  let n = 0;
  const step = async (label) => {
    console.log(`  ${name}: ${label}`);
    if (!SHOTS) return;
    const at = String(++n).padStart(2, '0');
    for (const d of ['dev-maya', 'dev-leo']) await page.locator(`[data-preview="${d}"] [data-device]`).screenshot({ path: join(SHOTS, `${name}-${at}-${d}.png`) });
    await page.locator('[data-preview="dev-tv"] [data-device]').screenshot({ path: join(SHOTS, `${name}-${at}-dev-tv.png`), scale: 'css' });
  };
  const bar = page.locator('.sim-tl-bar');
  try {
    await page.goto(EDITOR);
    await ready(page);
    assert.equal(await page.evaluate(() => globalThis.simEditor.store.project.value.name), 'This Is Not a Test');
    assert.equal(await screenOf(page, 'dev-maya'), 's-maya-lock');
    assert.equal(await screenOf(page, 'dev-leo'), 's-leo-chat');
    assert.equal(await screenOf(page, 'dev-tv'), 's-tv-show');
    await step('the example opens: Maya locked, Leo in the chat, the TV on');

    // With no device connected the Operator panel rehearses the open scene in the editor (2026-12-28): nothing to activate.
    await page.getByRole('button', { name: 'Panels', exact: true }).click();
    await page.getByRole('dialog').getByRole('radio', { name: 'Operator' }).check();
    await page.keyboard.press('Escape');
    await page.locator('.sim-operator[data-mode="rehearsal"]').waitFor({ timeout: 5000 });
    await page.locator('.sim-op-vars').getByLabel('network up').waitFor({ timeout: 5000 });
    await step('the Operator panel rehearses the open scene: its switches, with no device connected');

    await bar.getByRole('button', { name: 'Start', exact: true }).click();
    // Start from 00:00 builds the previews again for the attempt: type once they run.
    await page.waitForFunction(() => { const r = globalThis.simEditor.ctx.rehearsal; return !r.atStart.value && r.clock.value.running; }, null, { timeout: 5000 });
    // And once the page has drawn them: until then a touch would reach the previews being replaced.
    await page.waitForTimeout(500);
    await typeLine(page, 'dev-leo', 'You up?'.length);
    const note = page.locator('[data-preview="dev-maya"] [data-target="notification"]');
    await note.waitFor({ timeout: 5000 });
    await note.click();
    await waitScreen(page, 'dev-maya', 's-maya-chat');
    await page.waitForFunction(() => document.querySelector('[data-preview="dev-maya"] [role="log"]')?.textContent.includes('You up?'), null, { timeout: 5000 });
    await step('Leo texts; the notification on Maya’s lock screen opens the chat');

    await typeLine(page, 'dev-maya', 'Yeah, why?'.length);
    await page.waitForFunction(() => document.querySelector('[data-preview="dev-leo"] [role="log"]')?.textContent.includes('Yeah, why?'), null, { timeout: 6000 });
    await typeLine(page, 'dev-leo', 'Turn on the news.'.length);
    await typeLine(page, 'dev-leo', 'Any channel. Now.'.length);
    await page.waitForFunction(() => document.querySelector('[data-preview="dev-maya"] [role="log"]')?.textContent.includes('Any channel. Now.'), null, { timeout: 6000 });
    await typeLine(page, 'dev-maya', "What's going on? You're scaring me".length);
    await page.waitForFunction(() => document.querySelector('[data-preview="dev-leo"] [role="log"]')?.textContent.includes('scaring me'), null, { timeout: 6000 });
    assert.deepEqual(await shown(page, 'dev-maya'), ['You up?', 'Yeah, why?', 'Turn on the news.', 'Any channel. Now.', "What's going on? You're scaring me"]);
    await step('the chat goes back and forth between the two phones, line by line');

    await page.locator('[data-preview="dev-leo"]').getByText('Call', { exact: true }).click();
    await waitScreen(page, 'dev-leo', 's-leo-calling');
    await waitScreen(page, 'dev-maya', 's-maya-incoming');
    await page.locator('[data-preview="dev-maya"]').getByText('Accept', { exact: true }).click();
    await waitScreen(page, 'dev-maya', 's-maya-oncall');
    await waitScreen(page, 'dev-leo', 's-leo-oncall');
    await step('Leo calls; Maya answers; both phones in the call');

    await page.locator('.sim-op-vars').getByLabel('network up').click();
    await waitScreen(page, 'dev-maya', 's-maya-failed');
    await waitScreen(page, 'dev-leo', 's-leo-failed');
    assert.equal(await varOf(page, 'dev-maya', 'system:signal'), 0, 'no signal on Maya’s phone');
    assert.equal(await varOf(page, 'dev-leo', 'system:signal'), 0, 'no signal on Leo’s phone');
    await step('the operator takes the network down: the call fails on both, no signal');

    await page.locator('.sim-op-vars').getByLabel('emergency alert').click();
    await page.waitForFunction(() => globalThis.simEditor.previews.get('dev-maya').state.popup?.id === 's-maya-alert', null, { timeout: 5000 });
    await waitScreen(page, 'dev-tv', 's-tv-bars');
    await waitScreen(page, 'dev-tv', 's-tv-emergency', 10000);
    await step('the alert: over Maya’s phone, and the TV cuts to bars, then the broadcast');

    await page.locator('[data-preview="dev-maya"]').getByText('OK', { exact: true }).click();
    assert.equal(await popupOf(page, 'dev-maya'), null);
    // "Call failed" stays until touched.
    assert.equal(await screenOf(page, 'dev-maya'), 's-maya-failed');
    await page.locator('[data-preview="dev-maya"] [data-element="e-maya-failed-call"]').click();
    await waitScreen(page, 'dev-maya', 's-maya-chat');
    await page.locator('[data-preview="dev-maya"]').getByText('Call', { exact: true }).click();
    await waitScreen(page, 'dev-maya', 's-maya-noservice');
    assert.notEqual(await screenOf(page, 'dev-leo'), 's-leo-incoming', 'nothing reaches Leo');
    await step('Maya calls back: no service');

    // The alert insert starts with the network already down.
    await page.evaluate(() => {
      const r = globalThis.simEditor.ctx.rehearsal;
      r.activeTakes.value = { ...r.activeTakes.value, 'scene-1': 'take-2' };
    });
    await bar.getByRole('button', { name: 'Restart', exact: true }).click();
    await page.waitForFunction(() => globalThis.simEditor.previews.get('dev-maya').state.takeId === 'take-2', null, { timeout: 5000 });
    assert.equal(await screenOf(page, 'dev-maya'), 's-maya-lock');
    assert.equal(await varOf(page, 'dev-maya', 'system:signal'), 0, 'the insert starts with no signal');
    assert.equal(await varOf(page, 'dev-maya', 'v-network'), false);
    await step('Alert insert: the lock screen, already without signal');

    assert.deepEqual(errors, []);
    await step('no errors');
  } finally {
    await browser.close();
  }
}

/**
 * Watch the demo (2026-12-28): from Home, the example's recorded attempt plays
 * back by itself in the operator's view, to the emergency broadcast; at its end
 * the notice offers to watch it again or rehearse, which leaves it at 00:00.
 */
async function demo(name) {
  const browser = await BROWSERS[name]();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => isError(m) && errors.push(m.text()));
  try {
    await page.goto(`${BASE}?mute`);
    await page.locator('.sim-example-card').getByRole('button', { name: 'Watch the demo' }).click();
    await page.waitForURL(/\?editor&project=p-[^&]+$/, { timeout: 30000 });
    await ready(page);
    const notice = page.locator('.sim-demo-notice');
    await notice.and(page.locator('[data-demo="playing"]')).waitFor({ timeout: 10000 });
    assert.match(await notice.innerText(), /^Demo: a recorded rehearsal of the scene/);
    assert.equal(await page.locator('.sim-layout-switch [data-layout="operator"]').getAttribute('aria-pressed'), 'true');
    // The previews are built for the attempt first: a moment, longer in Firefox.
    await page.waitForFunction(() => globalThis.simEditor.ctx.rehearsal.replaying.value !== null, null, { timeout: 10000 });
    assert.deepEqual(await page.evaluate(() => globalThis.simEditor.ctx.rehearsal.replaying.value), { takeId: 'take-1', run: 1 });
    console.log(`  ${name}: demo plays by itself, in the operator's view`);
    // The operator's switches, as recorded: the alert comes on at about 0:40 of the attempt.
    await waitScreen(page, 'dev-tv', 's-tv-emergency', 60000);
    assert.equal(await page.locator('.sim-op-vars [data-variable="v-alert"]').isChecked(), true);
    console.log(`  ${name}: demo reaches the emergency broadcast, the alert switch on in the panel`);
    await notice.and(page.locator('[data-demo="ended"]')).waitFor({ timeout: 30000 });
    await notice.getByRole('button', { name: 'Watch again' }).click();
    await notice.and(page.locator('[data-demo="playing"]')).waitFor({ timeout: 10000 });
    await waitScreen(page, 'dev-tv', 's-tv-show', 10000);
    console.log(`  ${name}: demo ended, watched again from the start`);
    await notice.getByRole('button', { name: 'Rehearse' }).click();
    await notice.waitFor({ state: 'detached', timeout: 5000 });
    await page.waitForFunction(() => globalThis.simEditor.ctx.rehearsal.atStart.value && globalThis.simEditor.ctx.rehearsal.replaying.value === null, null, { timeout: 5000 });
    console.log(`  ${name}: Rehearse leaves it at 00:00, the notice gone`);
    assert.deepEqual(errors, []);
    console.log(`  ${name}: demo no errors`);
  } finally {
    await browser.close();
  }
}

const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(BROWSERS);
let failed = false;
for (const name of names) {
  console.log(name);
  try {
    if (!process.env.ONLY_DEMO) await run(name);
    await demo(name);
  } catch (e) {
    failed = true;
    console.error(`  ${name}: FAILED`, e);
  }
}
process.exit(failed ? 1 : 0);
