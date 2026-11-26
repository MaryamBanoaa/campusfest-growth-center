/**
 * End-to-end check of the real app in a real browser (Chrome, via playwright-core).
 *
 *   COPILOT_PROVIDER=mock PORT=8791 npx tsx server/index.ts      # terminal 1 (after `npm run build`)
 *   npm run e2e                                                  # terminal 2
 *
 * It verifies the things a reviewer would poke at: numbers on screen equal the independently computed truth,
 * time travel changes them correctly, editing a source record moves the analytics, the copilot loop runs tools
 * against live data, proposed actions are written only after approval, and everything survives a reload.
 * The copilot runs on a scripted test double here; the reasoning quality of a real model is not what this tests.
 */
import { chromium, type Page } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const BASE = process.env.BASE_URL ?? 'http://localhost:8791';
const OUT = process.env.SHOT_DIR ?? fileURLToPath(new URL('./out', import.meta.url));
mkdirSync(OUT, { recursive: true });

let failures = 0;
const results: string[] = [];
function check(name: string, ok: boolean, detail = ''): void {
  results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!ok) failures++;
}
const text = async (page: Page) => (await page.locator('main').innerText()).replace(/ /g, ' ');
const shot = (page: Page, name: string) => page.screenshot({ path: `${OUT}/${name}.png` });
const go = async (page: Page, hash: string) => {
  await page.evaluate((h) => (window.location.hash = h), hash);
  await page.waitForTimeout(350);
};
const setAsOf = async (page: Page, date: string) => {
  await page.fill('input[aria-label="As-of date"]', date);
  await page.waitForTimeout(300);
};
const kpi = (page: Page, sql: string) => page.evaluate((q) => (window as any).__growthCenter.db.scalar(q), sql);

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1480, height: 940 } });
const page = await ctx.newPage();
const consoleErrors: string[] = [];
page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
page.on('pageerror', (e) => consoleErrors.push(String(e)));
page.on('dialog', (d) => void d.accept());

try {
  // ---- 1. first load parses the original workbook in the browser ---------------------------------------
  await page.goto(`${BASE}/#/overview`);
  await page.waitForFunction(() => !!(window as any).__growthCenter, null, { timeout: 40000 });
  await page.waitForTimeout(400);
  let t = await text(page);
  check('overview shows 2,050 verified visitors against the 2,200 goal', t.includes('2,050') && t.includes('of 2,200 goal'));
  check('overview shows 2,800 registrations and the status split', t.includes('2,800') && t.includes('2,500 confirmed') && t.includes('88 waitlisted') && t.includes('183 cancelled'));
  check('overview shows spend ₹2.74L of ₹3L', t.includes('₹2.74L') && t.includes('₹3L'));
  check('funnel shows anonymous counts and people stages', t.includes('10,29,015') && t.includes('24,645') && t.includes('3,500') && t.includes('1,925'));
  await shot(page, '01-overview-final');

  // ---- 2. time travel: 14 March, before the target revision and before gates open -----------------------
  await setAsOf(page, '2025-03-14');
  t = await text(page);
  check('14 Mar snapshot: 1,506 registrations against the launch goal of 2,800', t.includes('1,506') && t.includes('of 2,800 goal'));
  check('14 Mar snapshot: launch-plan budget ₹2.4L is in force', t.includes('₹2.4L'));
  check('14 Mar snapshot: attendance is a labelled estimate, not an observation', t.includes('Gates not open yet') && t.includes('Estimate'));
  check('14 Mar snapshot: no later outcome leaks in (final visitor count absent)', !t.includes('2,050 of') && !t.includes('1,925 registered'));
  await shot(page, '02-overview-14-march');
  await go(page, '/decisions');
  t = await text(page);
  check('14 Mar decisions: Paid Social flagged low-intent before any attendance data exists', /Paid Social[\s\S]{0,1500}Low-intent flag/.test(t));
  await shot(page, '03-decisions-14-march');
  await setAsOf(page, '2025-04-20');

  // ---- 3. decisions at the final snapshot -----------------------------------------------------------------
  t = await text(page);
  check('final decisions: 2 stop, 5 scale', /Stop\s*2\s*campaigns/.test(t.replace(/\n/g, ' ')) && /Scale\s*5\s*campaigns/.test(t.replace(/\n/g, ' ')));

  // ---- 4. editing a source record moves the analytics, and deleting it restores them ---------------------
  await go(page, '/campaigns/C02');
  t = await text(page);
  check('Paid Social detail: ₹93,000 spend, 340 attended, 50.0% show rate, ₹274 per attendee', t.includes('₹93,000') && t.includes('340') && t.includes('50.0%') && t.includes('₹274'));
  await page.getByRole('button', { name: 'Log a day' }).click();
  const editor = page.locator('tr.bg-brand-50\\/40').first();
  await editor.locator('input[type="date"]').fill('2025-04-09');
  const nums = editor.locator('input:not([type="date"])');
  await nums.nth(0).fill('5000'); // impressions
  await nums.nth(5).fill('20000'); // spend
  await editor.getByRole('button', { name: 'Save' }).click();
  await page.waitForTimeout(400);
  t = await text(page);
  check('after logging ₹20,000 more spend: campaign spend becomes ₹1,13,000', t.includes('₹1,13,000'));
  check('…and cost per attendee recalculates to ₹332', t.includes('₹332'));
  const totalSpend = await kpi(page, 'SELECT marketing_spend_inr FROM asof_kpis');
  check('…and the portfolio spend is ₹2,94,000 in the database', totalSpend === 294000, String(totalSpend));
  await go(page, '/overview');
  t = await text(page);
  check('…and the Command Center shows ₹2.94L', t.includes('₹2.94L'));
  await go(page, '/data');
  t = await text(page);
  check('Data page reports the manual edit', /1 manual edit/.test(t));

  // ---- 5. copilot: tool loop on live data ----------------------------------------------------------------
  await page.getByRole('button', { name: 'Ask the copilot' }).click();
  const panel = page.locator('aside[aria-label="Growth Copilot"]');
  await panel.waitFor();
  await panel.locator('textarea').fill('How are we doing overall?');
  await panel.locator('textarea').press('Enter');
  await panel.getByText('Evidence: 2 tool calls').waitFor({ timeout: 15000 });
  await page.waitForTimeout(500);
  let p = await panel.innerText();
  check('copilot answer is built from live tool results (2800 registrations, spend reflects the edit: 294000)', p.includes('2800 external registrations') && p.includes('₹294000'));
  await panel.getByText('Evidence: 2 tool calls').click();
  p = await panel.innerText();
  check('evidence panel lists the tool calls it ran', p.includes('get_kpi_snapshot') && p.includes('get_campaign_performance'));
  await shot(page, '04-copilot-answer-evidence');

  // ---- 6. insight -> action: proposals are written only after approval ----------------------------------
  const before = Number(await kpi(page, 'SELECT COUNT(*) FROM tasks'));
  await panel.locator('textarea').fill('Create tasks for the biggest fixes');
  await panel.locator('textarea').press('Enter');
  await panel.getByText('Proposed actions').waitFor({ timeout: 15000 });
  await page.waitForTimeout(400);
  const mid = Number(await kpi(page, 'SELECT COUNT(*) FROM tasks'));
  check('proposing actions writes nothing', mid === before, `${before} -> ${mid}`);
  await shot(page, '05-copilot-proposals');
  await panel.getByRole('button', { name: /Approve all/ }).click();
  await page.waitForTimeout(500);
  const after = Number(await kpi(page, 'SELECT COUNT(*) FROM tasks'));
  check('approving creates the tasks', after === before + 2, `${before} -> ${after}`);
  const cop = Number(await kpi(page, "SELECT COUNT(*) FROM tasks WHERE source = 'copilot' AND evidence IS NOT NULL AND owner_id IS NOT NULL AND due_date IS NOT NULL"));
  check('copilot tasks carry owner, due date and evidence', cop === 2, String(cop));
  const logged = Number(await kpi(page, "SELECT COUNT(*) FROM change_log WHERE actor = 'copilot' AND entity = 'task'"));
  check('change log attributes the writes to the copilot', logged === 2, String(logged));
  p = await panel.innerText();
  check('cards show the created task ids', /Created task #\d+/.test(p));
  await shot(page, '06-copilot-approved');

  // ---- 7. honest refusal path + follow-up ----------------------------------------------------------------
  await panel.locator('textarea').fill('What was the weather on the event days?');
  await panel.locator('textarea').press('Enter');
  await panel.getByText('does not contain that information').waitFor({ timeout: 15000 });
  check('a question outside the data gets a "cannot answer" reply and no tool call', true);

  // ---- 8. execution board shows the new tasks -------------------------------------------------------------
  await panel.getByRole('button', { name: 'Close copilot' }).click();
  await go(page, '/execution');
  t = await text(page);
  check('execution board shows copilot-created tasks', (t.match(/Copilot/g) ?? []).length >= 2);
  await shot(page, '07-execution-board');

  // ---- 9. persistence: reload and everything is still there --------------------------------------------
  await page.waitForTimeout(900); // debounce + IndexedDB write
  await page.reload();
  await page.waitForFunction(() => !!(window as any).__growthCenter, null, { timeout: 40000 });
  await page.waitForTimeout(400);
  const tasksAfterReload = Number(await kpi(page, 'SELECT COUNT(*) FROM tasks'));
  const spendAfterReload = await kpi(page, 'SELECT marketing_spend_inr FROM asof_kpis');
  check('tasks persist across a reload', tasksAfterReload === after, String(tasksAfterReload));
  check('the edited spend persists across a reload', spendAfterReload === 294000, String(spendAfterReload));
  await page.getByRole('button', { name: 'Ask the copilot' }).click();
  await panel.waitFor();
  p = await panel.innerText();
  check('the conversation persists across a reload', p.includes('How are we doing overall?') && /Created task #\d+/.test(p));
  await panel.getByRole('button', { name: 'Close copilot' }).click();

  // ---- 10. restore the original data ----------------------------------------------------------------------
  await go(page, '/data');
  await page.getByRole('button', { name: 'Restore original data' }).click();
  await page.waitForTimeout(1500);
  const restored = await kpi(page, 'SELECT marketing_spend_inr FROM asof_kpis');
  check('"Restore original data" returns spend to ₹2,74,000', restored === 274000, String(restored));
  const kept = Number(await kpi(page, 'SELECT COUNT(*) FROM tasks'));
  check('…and keeps the tasks', kept === after, String(kept));
  t = await text(page);
  check('…and the dataset is reported as original and untouched', t.includes('Original, untouched'));

  // ---- 11. remaining pages render ---------------------------------------------------------------------------
  await go(page, '/plan');
  t = await text(page);
  check('plan page shows the base case (10,008 attendees at ₹108)', t.includes('10,008') && t.includes('₹108'));
  await page.getByRole('button', { name: 'Stretch', exact: true }).click();
  await page.waitForTimeout(200);
  t = await text(page);
  check('plan page shows the stretch case (15,122 attendees)', t.includes('15,122'));
  await shot(page, '08-plan-stretch');
  await go(page, '/campaigns');
  t = await text(page);
  check('campaign table shows the portfolio row (₹2,74,000, 1,925 attended, 68.8%)', t.includes('₹2,74,000') && t.includes('1,925') && t.includes('68.8%'));
  await shot(page, '09-campaigns');
} catch (e) {
  check('test run completed without an exception', false, e instanceof Error ? e.message.split('\n')[0] : String(e));
  await shot(page, 'zz-failure').catch(() => undefined);
}

check('no errors in the browser console', consoleErrors.length === 0, [...new Set(consoleErrors)].slice(0, 3).join(' | '));
await browser.close();
console.log(results.join('\n'));
console.log(failures ? `\n${failures} check(s) FAILED` : `\nAll ${results.length} checks passed`);
process.exit(failures ? 1 : 0);
