// Dev helper: capture each slide in two halves at native resolution for proofreading.
import { chromium } from 'playwright-core';
import { fileURLToPath } from 'node:url';
const out = process.argv[2];
const html = fileURLToPath(new URL('../slides/Growth-Strategy.html', import.meta.url));
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
await page.goto(`file://${html}`);
for (let i = 0; i < 3; i++) {
  await page.evaluate((n) => window.scrollTo(0, n * 900), i);
  for (const [name, x] of [['L', 0], ['R', 800]] as const) await page.screenshot({ path: `${out}/s${i + 1}${name}.png`, clip: { x, y: 0, width: 800, height: 900 } });
}
await browser.close();
