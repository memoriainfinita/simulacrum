import { launch, save, BASE } from './lib.mjs';

const out = {};
for (const name of ['chrome', 'firefox']) {
  let browser;
  try {
    browser = await launch(name);
    const page = await browser.newPage();
    await page.goto(`${BASE}/pages/waapi.html`);
    await page.waitForFunction(() => window.__result !== null, null, { timeout: 30000 });
    out[name] = await page.evaluate(() => window.__result);
  } catch (e) {
    out[name] = { error: String(e).slice(0, 400) };
  } finally {
    if (browser) await browser.close();
  }
}
console.log(JSON.stringify(out, null, 1));
save('waapi.json', out);
