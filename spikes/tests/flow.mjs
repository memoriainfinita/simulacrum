import { launch, save, BASE } from './lib.mjs';

const out = {};
for (const name of ['chrome', 'firefox']) {
  const r = { errors: [] };
  let browser;
  try {
    browser = await launch(name);
    const page = await (await browser.newContext({ viewport: { width: 1000, height: 600 } })).newPage();
    page.on('pageerror', (e) => r.errors.push('pageerror: ' + String(e).slice(0, 300)));
    page.on('console', (m) => { if (m.type() === 'error') r.errors.push('console: ' + m.text().slice(0, 300)); });
    page.on('response', (resp) => { if (resp.status() >= 400) r.errors.push(`http ${resp.status()}: ${resp.url()}`); });
    await page.goto(`${BASE}/dist-flow/pages/flow.html`);
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 20000 });
    await page.waitForSelector('.react-flow__node');
    r.nodes = await page.locator('.react-flow__node').count();
    r.edges = await page.locator('.react-flow__edge').count();

    // live thumbnail changes over time
    const t1 = await page.locator('[data-thumb="a"]').innerText();
    await page.waitForTimeout(600);
    const t2 = await page.locator('[data-thumb="a"]').innerText();
    r.thumbLive = t1 !== t2;

    // drag node b
    const before = await page.evaluate(() => window.__flow.nodes.find((n) => n.id === 'b').position);
    const box = await page.locator('.react-flow__node[data-id="b"]').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 80, box.y + 70, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(150);
    const after = await page.evaluate(() => window.__flow.nodes.find((n) => n.id === 'b').position);
    r.drag = { before, after, moved: after.x !== before.x || after.y !== before.y };

    // connect a -> c by dragging from a's source handle to c's target handle
    const hs = await page.locator('.react-flow__node[data-id="a"] .react-flow__handle.source').boundingBox();
    const ht = await page.locator('.react-flow__node[data-id="c"] .react-flow__handle.target').boundingBox();
    const edgesBefore = await page.evaluate(() => window.__flow.edges.length);
    await page.mouse.move(hs.x + hs.width / 2, hs.y + hs.height / 2);
    await page.mouse.down();
    await page.mouse.move(ht.x + ht.width / 2, ht.y + ht.height / 2, { steps: 12 });
    await page.mouse.up();
    await page.waitForTimeout(150);
    const edgesAfter = await page.evaluate(() => window.__flow.edges.length);
    r.connect = { edgesBefore, edgesAfter, created: edgesAfter === edgesBefore + 1 };
    r.ok = r.nodes === 3 && r.edges === 2 && r.thumbLive && r.drag.moved && r.connect.created;
  } catch (e) {
    r.ok = false;
    r.error = String(e).slice(0, 500);
  } finally {
    if (browser) await browser.close();
  }
  out[name] = r;
}
console.log(JSON.stringify(out, null, 1));
save('flow.json', out);
