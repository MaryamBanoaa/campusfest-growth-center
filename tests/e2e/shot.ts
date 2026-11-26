// Dev helper: screenshot one or more routes of a running build.
// usage: tsx tests/e2e/shot.ts <baseUrl> <outDir> <route[@asOf]>...   e.g. /overview@2025-03-14
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';

const [, , base, outDir, ...routes] = process.argv;
mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errors: string[] = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(`${base}/#/overview`);
await page.waitForFunction(() => !!(window as any).__growthCenter, null, { timeout: 30000 });
for (const r of routes) {
  const [route, asOf] = r.split('@');
  if (asOf) {
    await page.fill('input[aria-label="As-of date"]', asOf);
    await page.waitForTimeout(150);
  }
  await page.evaluate((h) => (window.location.hash = h), route);
  await page.waitForTimeout(500);
  const name = (route.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') || 'root') + (asOf ? `_${asOf}` : '');
  await page.screenshot({ path: `${outDir}/${name}.png`, fullPage: false });
  // full-height capture of the scrolling main pane
  const h = await page.evaluate(() => document.querySelector('main')?.scrollHeight ?? 900);
  await page.setViewportSize({ width: 1440, height: Math.min(4200, Math.max(900, h + 80)) });
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${outDir}/${name}_full.png`, fullPage: false });
  await page.setViewportSize({ width: 1440, height: 900 });
  console.log('shot', name, 'main height', h);
}
if (errors.length) console.log('CONSOLE ERRORS:\n' + [...new Set(errors)].join('\n'));
else console.log('no console errors');
await browser.close();
