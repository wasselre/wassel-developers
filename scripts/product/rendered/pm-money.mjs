#!/usr/bin/env node
/*
 * Rendered check for Property management's daily money (docs/pm-daily-money.md) on synthetic data only. Starts its own
 * Vite on a free port bound to 127.0.0.1, opens property-management-preview.html at 390×844 and 1366×900 in Arabic and
 * English, and checks: Today starts with the four money figures and the money cards, each with one button and names that
 * open their records; Collections shows every status tab with its count, zero included (three tabs and «المزيد» on a
 * phone, P6.1), the account columns and "By building"; the lease page keeps its five fixed buttons, a grey one says why
 * (P1.5/W7); recording a payment shows where it goes before saving; a verified receipt offers the tenant's receipt; the
 * contact log saves once; no sideways scroll; 44 px taps on a phone; no request to another origin. Exits 1 on failure.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const PREVIEW = '/property-management-preview.html';
const failures = [];
const check = (ok, message) => { if (!ok) failures.push(message); };

function browserExecutable() {
  const configured = process.env.DESIGN_BROWSER_EXE || process.env.REVIEW_BROWSER_EXE;
  if (configured) return configured;
  return [chromium.executablePath(), '/Applications/Chromium.app/Contents/MacOS/Chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome']
    .find((candidate) => candidate && existsSync(candidate)) || null;
}
function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { const address = server.address(); server.close(() => resolve(address.port)); });
  });
}
async function startServer() {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: root, stdio: 'ignore', env: { ...process.env, FORCE_COLOR: '0' } });
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Vite exited with code ${child.exitCode}`);
    try { const response = await fetch(`${origin}${PREVIEW}`, { signal: AbortSignal.timeout(1500) }); if (response.ok) return { child, origin }; } catch { /* not yet */ }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  child.kill('SIGTERM');
  throw new Error('Vite did not serve the property management preview within 30 seconds');
}

/**
 * Nothing inside the section is wider than the screen. The shared quick-filter row bleeds 16 px to the screen edge by
 * design (ListControls.css), which the bare QA page (12 px padding, no app frame) shows as 4 px; it is left out here.
 */
async function noSidewaysScroll(page, label) {
  const wide = await page.evaluate(() => {
    const limit = document.documentElement.clientWidth;
    return [...document.querySelectorAll('.pm-standard *')].filter((node) => !node.closest('.standard-list-controls__quick-mask'))
      .map((node) => node.getBoundingClientRect()).filter((box) => box.width > 0).reduce((most, box) => Math.max(most, box.right - limit, -box.left), 0);
  });
  check(wide <= 1, `${label}: content is wider than the screen by ${Math.round(wide)}px`);
}
async function tapSizes(page, label, selector) {
  const small = await page.$$eval(selector, (nodes) => nodes.filter((node) => { const box = node.getBoundingClientRect(); return box.width > 0 && box.height > 0 && box.height < 44; }).map((node) => `${node.textContent?.trim().slice(0, 30)} (${Math.round(node.getBoundingClientRect().height)}px)`));
  check(small.length === 0, `${label}: taps under 44px: ${small.join(', ')}`);
}

async function run(browser, origin, width, height, lang) {
  const ar = lang === 'ar';
  const phone = width < 768;
  const label = `${lang} ${width}×${height}`;
  const { page, context } = await openSteadyPage(browser, { viewport: { width, height }, locale: ar ? 'ar-SA' : 'en-US' });
  const foreign = [];
  page.on('request', (request) => { const url = new URL(request.url()); if (url.origin !== origin && !url.protocol.startsWith('data') && !url.protocol.startsWith('blob')) foreign.push(url.href); });
  const open = async (query) => { await page.goto(`${origin}${PREVIEW}?lang=${lang}&rent=1&${query}`); await page.waitForLoadState('networkidle'); await settle(page, label); };
  const text = (value) => page.getByText(value, { exact: false }).first();

  // Today: money first.
  await open('section=today');
  const figures = page.locator('.pm-money__figures');
  check(await figures.isVisible(), `${label}: Today has no money figures`);
  check((await figures.locator('.pm-money__figure').count()) === 4, `${label}: Today does not show four money figures`);
  const firstCard = await page.locator('.pm-standard__card h2').first().textContent();
  check(firstCard?.includes(ar ? 'إيجار متأخر' : 'Late rent'), `${label}: the first card on Today is "${firstCard}", not late rent`);
  for (const button of ar ? ['حصّل الآن', 'تحقّق الآن', 'افتح التسويات'] : ['Collect now', 'Verify now', 'Open payouts']) check(await text(button).isVisible(), `${label}: Today has no "${button}" button`);
  const tenantLink = page.locator('.pm-money__link').first();
  check((await tenantLink.getAttribute('href'))?.includes('pm-people-x-record='), `${label}: the late tenant's name does not open their record`);
  await noSidewaysScroll(page, `${label} Today`);
  if (phone) await tapSizes(page, `${label} Today`, '.pm-money__link');

  // Collections: every status tab with its count, zero included.
  await open('section=rent');
  const statuses = ar ? ['متأخر', 'يستحق هذا الأسبوع', 'مدفوع جزئياً', 'وعد بالسداد', 'بانتظار التحقق', 'مسدد حتى اليوم', 'الكل'] : ['Late', 'Due this week', 'Partly paid', 'Promise to pay', 'Awaiting verification', 'Paid to date', 'All'];
  const views = page.locator('.standard-list-controls__views').first();
  const shown = await views.locator('.standard-list-controls__view').allTextContents();
  if (phone) {
    check(shown.length === 4 && shown[3]?.includes(ar ? 'المزيد' : 'More'), `${label}: Collections on a phone should show three tabs and More, shows ${JSON.stringify(shown)}`);
    await views.locator('.standard-list-controls__view--more').click();
    await settle(page, label);
    const sheet = await page.locator('.standard-list-controls__views--sheet .standard-list-controls__view').allTextContents();
    check(sheet.length === 4, `${label}: the More sheet should hold the other four tabs, holds ${JSON.stringify(sheet)}`);
    await page.locator('.standard-list-controls__views--sheet .standard-list-controls__view').filter({ hasText: ar ? 'مسدد حتى اليوم' : 'Paid to date' }).click();
    await settle(page, label);
    check(new URL(page.url()).searchParams.get('pm-rent-x-status') === 'paid', `${label}: choosing a tab from More did not select it (${page.url()})`);
    const row = await views.locator('.standard-list-controls__view').allTextContents();
    check(row[2]?.includes(ar ? 'مسدد حتى اليوم' : 'Paid to date'), `${label}: the tab chosen from More is not shown in the row: ${JSON.stringify(row)}`);
  } else {
    for (const status of statuses) check(shown.some((value) => value.includes(status)), `${label}: Collections has no "${status}" tab`);
    check(shown.some((value) => /(^|\D)0$/.test(value.trim())), `${label}: no zero-count tab is shown`);
  }
  check(await page.locator('.standard-list-controls__view--zero').count() > 0, `${label}: a zero tab is not marked`);
  check(await text(ar ? 'آخر دفعة' : 'Last payment').isVisible() || phone, `${label}: Collections has no last payment column`);
  await noSidewaysScroll(page, `${label} Collections`);
  await page.getByRole('radio', { name: ar ? 'حسب المبنى' : 'By building' }).click();
  await settle(page, label);
  check(await text(ar ? 'برج النرجس' : 'Narjis Tower').isVisible(), `${label}: By building does not list the building`);

  // The lease page: five fixed buttons; a grey one says why.
  await open('section=rent&pm-rent-x-lease=l2');
  const row = page.locator('.pm-money__buttons button');
  check((await row.count()) === 5, `${label}: the lease page has ${await row.count()} fixed buttons, not five`);
  check(await text(ar ? 'لا يوجد رصيد دائن لهذا المستأجر.' : 'This tenant has no credit balance.').isVisible(), `${label}: the grey credit button does not say why`);
  check(await page.locator('.pm-money__log').isVisible(), `${label}: no follow-up log`);
  if (phone) await tapSizes(page, `${label} lease`, '.pm-money__buttons button');
  await noSidewaysScroll(page, `${label} lease`);

  // Recording a payment shows where it goes before saving.
  await row.first().click();
  await settle(page, label);
  await page.getByRole('textbox', { name: ar ? 'المبلغ' : 'Amount' }).fill('20000');
  await settle(page, label);
  check(await text(ar ? 'أين ستذهب الدفعة' : 'Where the payment will go').isVisible(), `${label}: no payment preview`);
  check(await text(ar ? 'مسدد بالكامل' : 'Paid in full').isVisible(), `${label}: the preview does not show a due paid in full`);
  check(await text(ar ? 'الرصيد الدائن بعده' : 'Credit after it').isVisible(), `${label}: the preview has no credit after it`);
  await page.keyboard.press('Escape');
  await settle(page, label);

  // The contact log saves once with its request id.
  await open('section=rent&pm-rent-x-lease=l2');
  await page.locator('.pm-money__buttons button').nth(2).click();
  await settle(page, label);
  await page.getByRole('textbox', { name: ar ? 'ما الذي قيل' : 'What was said' }).fill('QA');
  await page.getByRole('button', { name: ar ? 'حفظ التواصل' : 'Save the contact' }).click();
  await settle(page, label);
  const logged = await page.evaluate(() => (window.__pmQaLog ?? []).filter((line) => String(line).startsWith('rentContactLog')).length);
  check(logged === 1, `${label}: the contact was logged ${logged} times, not once`);

  // A verified receipt offers the tenant's receipt.
  await open('section=rent&pm-rent-x-lease=l2&pm-rent-x-receipt=rc1');
  check(await text(ar ? 'سند قبض المستأجر' : 'Tenant receipt').isVisible(), `${label}: a verified receipt has no tenant receipt`);
  check(await page.getByRole('button', { name: ar ? 'طباعة أو حفظ PDF' : 'Print or save as PDF' }).isVisible(), `${label}: no print button for the tenant receipt`);

  // No access: the new keys taken away hide the money parts but keep Today working.
  await open('section=today&money=0');
  check(!(await figures.isVisible()), `${label}: Today shows money figures without pm.today.money`);
  await open('section=today&money=fail');
  check(await page.locator('.standard-screen-state[data-status="failed"]').first().isVisible(), `${label}: a failed money read shows no failure state`);

  check(foreign.length === 0, `${label}: requests to another origin: ${foreign.slice(0, 3).join(', ')}`);
  await context.close();
}

const executablePath = browserExecutable();
if (!executablePath) { console.error('No Chromium-family browser found (set DESIGN_BROWSER_EXE).'); process.exit(1); }
const { child, origin } = await startServer();
const browser = await chromium.launch({ executablePath, headless: true });
try {
  for (const [width, height] of [[390, 844], [1366, 900]]) for (const lang of ['ar', 'en']) await run(browser, origin, width, height, lang);
} finally {
  await browser.close();
  child.kill('SIGTERM');
}
if (failures.length) { console.error(`pm-money rendered check failed:\n- ${failures.join('\n- ')}`); process.exit(1); }
console.log('pm-money rendered check passed: Today money, Collections tabs and accounts, lease buttons, payment preview, contact log and tenant receipt in ar/en at 390 and 1366.');
