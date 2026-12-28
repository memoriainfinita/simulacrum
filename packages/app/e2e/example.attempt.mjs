// SPDX-License-Identifier: GPL-3.0-or-later
// Records the attempt the built-in example ships with (2026-12-28): the whole
// of Take 1 played in the editor's previews at a person's pace, then its logs
// written to public/example/logs/ and named in the example's take. Run it
// again whenever the example changes what it plays: the test of the example
// compares the logs' fingerprints with it. Chrome, silent. Needs the dev
// server (pnpm --dir packages/app dev).
//   node packages/app/e2e/example.attempt.mjs
import { chromium } from 'playwright-core';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const BASE = process.env.SIM_URL ?? 'http://localhost:5181/';
const LOGS = fileURLToPath(new URL('../public/example/logs/', import.meta.url));
const EXAMPLE = fileURLToPath(new URL('../src/example/this-is-not-a-test.json', import.meta.url));
const TAKE = 'take-1';

const waitScreen = (page, id, screen, timeout = 10000) =>
  page.waitForFunction(([d, s]) => globalThis.simEditor.previews.get(d).state.screen.id === s, [id, screen], { timeout });
const inLog = (page, id, text) =>
  page.waitForFunction(([d, x]) => document.querySelector(`[data-preview="${d}"] [role="log"]`)?.textContent.includes(x), [id, text], { timeout: 15000 });
const beat = (page, ms = 1400) => page.waitForTimeout(ms);

/** The actor's next line, typed at a person's pace: any key writes the script; Enter sends it. */
async function typeLine(page, id, length) {
  await page.locator(`[data-preview="${id}"] [data-composer]`).click();
  await page.keyboard.type('x'.repeat(length), { delay: 90 });
  await beat(page, 500);
  await page.keyboard.press('Enter');
}

const browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] });
try {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })).newPage();
  await page.goto(`${BASE}?editor&mute`);
  await page.waitForFunction(() => globalThis.simEditor?.dock.value && globalThis.simEditor.previews.size === 3, null, { timeout: 15000 });
  await page.evaluate((take) => {
    const r = globalThis.simEditor.ctx.rehearsal;
    r.activeTakes.value = { ...r.activeTakes.value, 'scene-1': take };
  }, TAKE);
  await page.getByRole('button', { name: 'Panels', exact: true }).click();
  await page.getByRole('dialog').getByRole('radio', { name: 'Operator' }).check();
  await page.keyboard.press('Escape');
  const record = page.getByRole('checkbox', { name: 'Record what the actor does' });
  if (!(await record.isChecked())) await record.check();

  const bar = page.locator('.sim-tl-bar');
  await bar.getByRole('button', { name: 'Start', exact: true }).click();
  await page.waitForFunction(() => { const r = globalThis.simEditor.ctx.rehearsal; return !r.atStart.value && r.clock.value.running && r.attempt.value; }, null, { timeout: 5000 });
  await beat(page, 2500);

  await typeLine(page, 'dev-leo', 'You up?'.length);
  const note = page.locator('[data-preview="dev-maya"] [data-target="notification"]');
  await note.waitFor({ timeout: 8000 });
  await beat(page);
  await note.click();
  await waitScreen(page, 'dev-maya', 's-maya-chat');
  await beat(page);
  await typeLine(page, 'dev-maya', 'Yeah, why?'.length);
  await inLog(page, 'dev-leo', 'Yeah, why?');
  await beat(page);
  await typeLine(page, 'dev-leo', 'Turn on the news.'.length);
  await beat(page, 700);
  await typeLine(page, 'dev-leo', 'Any channel. Now.'.length);
  await inLog(page, 'dev-maya', 'Any channel. Now.');
  await beat(page);
  await typeLine(page, 'dev-maya', "What's going on? You're scaring me".length);
  await inLog(page, 'dev-leo', 'scaring me');
  await beat(page, 2000);

  await page.locator('[data-preview="dev-leo"]').getByText('Call', { exact: true }).click();
  await waitScreen(page, 'dev-maya', 's-maya-incoming');
  await beat(page, 3000);
  await page.locator('[data-preview="dev-maya"]').getByText('Accept', { exact: true }).click();
  await waitScreen(page, 'dev-leo', 's-leo-oncall');
  await beat(page, 4000);

  await page.locator('.sim-op-vars').getByLabel('network up').click();
  await waitScreen(page, 'dev-maya', 's-maya-failed');
  await beat(page, 3000);
  await page.locator('.sim-op-vars').getByLabel('emergency alert').click();
  await waitScreen(page, 'dev-tv', 's-tv-emergency', 15000);
  await beat(page, 4000);
  await page.locator('[data-preview="dev-maya"]').getByText('OK', { exact: true }).click();
  await beat(page);
  await page.locator('[data-preview="dev-maya"] [data-element="e-maya-failed-call"]').click();
  await waitScreen(page, 'dev-maya', 's-maya-chat');
  await beat(page);
  await page.locator('[data-preview="dev-maya"]').getByText('Call', { exact: true }).click();
  await waitScreen(page, 'dev-maya', 's-maya-noservice');
  await beat(page, 3000);

  // Restart closes the attempt; its logs are then whole in this browser.
  await bar.getByRole('button', { name: 'Restart', exact: true }).click();
  await page.waitForFunction(() => globalThis.simEditor.ctx.rehearsal.attempt.value === null, null, { timeout: 5000 });
  await beat(page, 1000);
  const files = await page.evaluate(async (take) => {
    const id = globalThis.simEditor.store.project.value.id;
    const root = await navigator.storage.getDirectory();
    const dir = await (await root.getDirectoryHandle('projects')).getDirectoryHandle(id).then((d) => d.getDirectoryHandle('logs'));
    const out = [];
    for await (const [name, handle] of dir.entries()) {
      if (handle.kind === 'file' && name.startsWith(`${take}.`)) out.push({ name, text: await (await handle.getFile()).text() });
    }
    return out;
  }, TAKE);
  const runs = [...new Set(files.map((f) => Number(f.name.split('.')[1])))].sort((a, b) => a - b);
  const last = files.filter((f) => Number(f.name.split('.')[1]) === runs.at(-1));
  if (last.length === 0) throw new Error('no logs recorded');

  // Shipped as run 1, whatever run it was here.
  rmSync(LOGS, { recursive: true, force: true });
  mkdirSync(LOGS, { recursive: true });
  const recordings = [];
  for (const f of last) {
    const deviceId = f.name.slice(`${TAKE}.`.length).replace(/^\d+\./, '').replace(/\.jsonl$/, '');
    const name = `${TAKE}.1.${deviceId}.jsonl`;
    writeFileSync(LOGS + name, f.text.replace(/\r\n/g, '\n'));
    recordings.push({ deviceId, file: `logs/${name}` });
  }
  recordings.sort((a, b) => (a.deviceId < b.deviceId ? -1 : 1));
  const text = readFileSync(EXAMPLE, 'utf8');
  const example = JSON.parse(text);
  example.scenes[0].takes.find((t) => t.id === TAKE).recordings = recordings;
  writeFileSync(EXAMPLE, JSON.stringify(example, null, text.match(/^\{\r?\n(\s+)/)?.[1] ?? 1) + '\n');
  console.log(`recorded ${recordings.length} logs:`, readdirSync(LOGS).join(', '));
} finally {
  await browser.close();
}
