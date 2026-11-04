import { launch, save } from './lib.mjs';

const BASE = process.env.BASE || 'http://localhost:5180';
const BROWSERS = (process.env.BROWSERS || 'chrome,firefox').split(',');
const RENDERERS = (process.env.RENDERERS || 'always,onlyWhenVisible').split(',');

const snap = (page) => page.evaluate(() => {
  const s = window.__stats;
  const v = window.__video;
  const f = window.__frame;
  let t0 = null;
  try { t0 = f && f.contentWindow ? f.contentWindow.__t0 : null; } catch { t0 = 'err'; }
  return {
    inits: { ...s.inits }, disposes: { ...s.disposes }, mounts: { ...s.mounts },
    videoLoads: s.videoLoads, frameLoads: s.frameLoads, frameT0: t0,
    videoTime: v ? Math.round(v.currentTime * 1000) / 1000 : null,
    videoPaused: v ? v.paused : null,
    counters: [...document.querySelectorAll('.counter')].map((e) => e.textContent),
    groups: window.__api.groups.map((g) => g.panels.map((p) => p.id)),
  };
});

// A panel was rebuilt when any identity counter moved or the iframe got a new time origin.
function rebuilt(a, b) {
  const out = [];
  for (const k of ['inits', 'disposes', 'mounts']) {
    for (const id of new Set([...Object.keys(a[k]), ...Object.keys(b[k])])) {
      if ((a[k][id] || 0) !== (b[k][id] || 0)) out.push(`${k}.${id} ${a[k][id] || 0}->${b[k][id] || 0}`);
    }
  }
  if (a.videoLoads !== b.videoLoads) out.push(`videoLoads ${a.videoLoads}->${b.videoLoads}`);
  if (a.frameLoads !== b.frameLoads) out.push(`frameLoads ${a.frameLoads}->${b.frameLoads}`);
  if (a.frameT0 !== b.frameT0) out.push('frameT0 changed');
  return out;
}

async function drag(page, srcLocator, x, y) {
  const box = await srcLocator.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 10, box.y + box.height / 2 + 10, { steps: 4 });
  await page.mouse.move(x, y, { steps: 15 });
  await page.mouse.up();
}

const results = [];
for (const bname of BROWSERS) {
  const browser = await launch(bname);
  for (const renderer of RENDERERS) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
    await page.goto(`${BASE}/dist-flow/pages/dock.html?renderer=${renderer}${process.env.DND ? '&dnd=' + process.env.DND : ''}`);
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 15000 });
    await page.waitForTimeout(1500);

    const steps = [];
    let prev = await snap(page);
    const run = async (name, fn) => {
      let error = null;
      try { await fn(); } catch (e) { error = String(e).slice(0, 300); }
      await page.waitForTimeout(700);
      const cur = await snap(page);
      steps.push({ step: name, rebuilt: rebuilt(prev, cur), error, videoAdvanced: cur.videoTime !== prev.videoTime, videoPaused: cur.videoPaused, groups: cur.groups });
      prev = cur;
    };

    await run('tab-click', async () => {
      await page.getByText('Video', { exact: true }).first().click();
      await page.waitForTimeout(300);
      await page.getByText('Contador', { exact: true }).first().click();
    });
    await run('moveTo-api', () => page.evaluate(() => {
      const api = window.__api;
      api.getPanel('v1').api.moveTo({ group: api.getPanel('f1').group, position: 'center' });
    }));
    await run('drag-mouse', async () => {
      const target = await page.evaluate(() => {
        const r = window.__api.getPanel('c2').group.element.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      });
      await drag(page, page.getByText('Video', { exact: true }).first(), target.x, target.y);
      const moved = await page.evaluate(() => window.__api.getPanel('v1').group.panels.some((p) => p.id === 'c2'));
      if (!moved) throw new Error('drag did not move v1 into the c2 group');
    });
    await run('float', () => page.evaluate(() => {
      const api = window.__api;
      api.addFloatingGroup(api.getPanel('v1'));
    }));
    let json = null;
    await run('toJSON', async () => { json = await page.evaluate(() => JSON.stringify(window.__api.toJSON())); });
    await run('fromJSON-reuse', () => page.evaluate((j) => window.__api.fromJSON(JSON.parse(j), { reuseExistingPanels: true }), json));
    await run('fromJSON-plain', () => page.evaluate((j) => window.__api.fromJSON(JSON.parse(j)), json));

    let popup = null;
    await run('popout', async () => {
      const waitPage = ctx.waitForEvent('page', { timeout: 8000 }).then((p) => { popup = p; }).catch(() => {});
      const ok = await page.evaluate(() => window.__api.addPopoutGroup(window.__api.getPanel('f1')));
      await waitPage;
      if (!ok) throw new Error('addPopoutGroup returned false');
    });
    const popoutInfo = popup ? await popup.evaluate(() => ({ iframes: document.querySelectorAll('iframe').length, url: location.pathname })).catch((e) => String(e)) : 'no popup page';

    results.push({ browser: bname, renderer, steps, popoutInfo, errors: [...new Set(errors)].slice(0, 5), jsonBytes: json ? json.length : null });
    await ctx.close();
  }
  await browser.close();
}

for (const r of results) {
  console.log(`\n=== ${r.browser} / ${r.renderer}`);
  for (const s of r.steps) console.log(`${s.step.padEnd(16)} rebuilt=${s.rebuilt.length ? s.rebuilt.join('; ') : 'no'}${s.error ? '  ERROR ' + s.error : ''}`);
  console.log('popout:', JSON.stringify(r.popoutInfo), 'errors:', r.errors.length ? r.errors.join(' | ') : 'none');
}
save('dock.json', results);
