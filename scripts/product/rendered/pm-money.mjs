#!/usr/bin/env node
/*
 * Rendered check for Property management's daily money (docs/pm-daily-money.md) on synthetic data only. Starts its own
 * Vite on a free port bound to 127.0.0.1, opens property-management-preview.html at 390×844 and 1366×900 in Arabic and
 * English, and checks: Today starts with the four money figures and the money cards, each with one button and names that
 * open their records; Collections shows every status tab with its count, zero included (three tabs and «المزيد» on a
 * phone, P6.1), the account columns; in order of urgency with the late history, the four work chips, the building and
 * owner filters as removable chips, and none of it without its keys (item 1); the lease page keeps its five fixed buttons, a grey one says why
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
    return [...document.querySelectorAll('.pm-standard *')].filter((node) => !node.closest('.standard-list-controls__quick-mask, .standard-list-controls__filters-mask'))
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
  const statuses = ar ? ['متأخر', 'هذا الأسبوع', 'مدفوع جزئياً', 'وعد بالسداد', 'بانتظار التحقق', 'مسدد حتى اليوم', 'الكل'] : ['Late', 'This week', 'Partly paid', 'Promise to pay', 'Awaiting verification', 'Paid to date', 'All'];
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
    // Back to All for the checks below.
    await views.locator('.standard-list-controls__view--more').click();
    await settle(page, label);
    await page.locator('.standard-list-controls__views--sheet .standard-list-controls__view').filter({ hasText: ar ? 'الكل' : 'All' }).click();
    await settle(page, label);
  } else {
    for (const status of statuses) check(shown.some((value) => value.includes(status)), `${label}: Collections has no "${status}" tab`);
    check(shown.some((value) => /(^|\D)0$/.test(value.trim())), `${label}: no zero-count tab is shown`);
  }
  check(await page.locator('.standard-list-controls__view--zero').count() > 0, `${label}: a zero tab is not marked`);
  check(await text(ar ? 'آخر دفعة' : 'Last payment').isVisible() || phone, `${label}: Collections has no last payment column`);
  await noSidewaysScroll(page, `${label} Collections`);
  // Item 1: Collections in order of urgency. The promise that is due comes first, the late history shows under the late
  // amount, the four work chips are the only filter, and the building and owner pickers replace the By building view.
  check(await page.getByRole('radio', { name: ar ? 'حسب المبنى' : 'By building' }).count() === 0, `${label}: the By building view is still offered`);
  const firstRow = (await page.locator('[data-standard-row]').first().innerText()).replace(/\s+/g, ' ');
  check(firstRow.includes('مستأجر ج'), `${label}: the lease with a promise due should come first, first row is "${firstRow.slice(0, 120)}"`);
  check(firstRow.includes(ar ? 'وعد بالسداد يحلّ اليوم' : 'Promise to pay due today'), `${label}: the first row does not say why it is first: "${firstRow.slice(0, 160)}"`);
  check(await page.locator('.pm-money__history').first().isVisible(), `${label}: no "late on N of M" line`);
  const chips = ar ? ['وعد حلّ موعده', 'بلا متابعة', 'تأخير يتجاوز 30 يوماً', 'متكرر التأخر'] : ['Promise date reached', 'No follow-up', 'Over 30 days late', 'Often late'];
  for (const chip of chips) check(await page.getByRole('button', { name: chip, exact: true }).count() === 1, `${label}: no "${chip}" chip`);
  const results = async () => Number(((await page.locator('.standard-list-controls__count').first().innerText()).match(/\d+/) ?? ['-1'])[0]);
  const before = await results();
  await page.getByRole('button', { name: chips[0], exact: true }).click();
  await settle(page, label);
  check(await results() === 1, `${label}: the promise-due chip should leave one lease, leaves ${await results()} of ${before}`);
  await page.getByRole('button', { name: chips[0], exact: true }).click();
  await settle(page, label);
  check(await results() === before, `${label}: turning the chip off did not bring the list back`);
  await page.getByRole('button', { name: ar ? 'المبنى والمالك' : 'Building and owner' }).click();
  await settle(page, label);
  check(await page.getByRole('radio', { name: new RegExp(ar ? '^مالك ب' : '^مالك ب') }).count() === 1, `${label}: the owner picker does not list the owners`);
  await page.getByRole('radio', { name: new RegExp(ar ? '^برج النرجس' : '^Narjis Tower') }).click();
  await settle(page, label);
  await page.getByRole('button', { name: ar ? /عرض النتائج/ : /Show results/ }).click();
  await settle(page, label);
  const buildingChip = page.locator('.standard-list-controls__active-chip').filter({ hasText: ar ? 'برج النرجس' : 'Narjis Tower' });
  check(await buildingChip.count() === 1, `${label}: the chosen building is not shown as a removable chip`);
  check(await results() === 2, `${label}: the building filter should leave the two Narjis Tower leases, leaves ${await results()}`);
  check(new URL(page.url()).searchParams.get('pm-rent-x-building') === 'b1', `${label}: the building filter is not kept in the address`);
  await buildingChip.getByRole('button').click();
  await settle(page, label);
  check(await results() === before, `${label}: removing the building chip did not bring the list back`);
  await noSidewaysScroll(page, `${label} Collections filters`);
  // A column sort replaces the urgency order until the person goes back to it.
  if (!phone) {
    // Sort by a column whose first row is not the urgency leader, so the check fails if the column order outlives the
    // restore (RV-QC-1: the list kept DataList's own sort after «Order by urgency» cleared the address).
    const firstRow = async () => (await page.locator('[data-standard-row]').first().innerText()).split('\n')[0];
    const leader = await firstRow();
    const nextDue = page.getByRole('button', { name: ar ? 'ترتيب حسب الاستحقاق القادم' : 'Sort by Next due', exact: true }).first();
    await nextDue.click();
    await settle(page, label);
    if (await firstRow() === leader) { await nextDue.click(); await settle(page, label); }
    check(await firstRow() !== leader, `${label}: sorting by Next due did not change the first row, so the restore cannot be checked`);
    const back = page.getByRole('button', { name: ar ? 'الترتيب حسب الأولوية' : 'Order by urgency', exact: true });
    check(await back.count() === 1, `${label}: no way back to the urgency order after a column sort`);
    await back.click();
    await settle(page, label);
    check(!new URL(page.url()).searchParams.get('pm-rent-sort'), `${label}: going back to the urgency order kept the column sort`);
    check(await firstRow() === leader, `${label}: the urgency order did not come back: "${await firstRow()}" first instead of "${leader}"`);
    check((await page.locator('[data-standard-row]').first().innerText()).includes('مستأجر ج'), `${label}: the urgency leader is not مستأجر ج`);
  }
  // Without pm.rent.urgency and pm.rent.by_owner the list is as before: no chips, no history line, no owner picker.
  await open('section=rent&urgency=0');
  check(await page.getByRole('button', { name: chips[0], exact: true }).count() === 0, `${label}: chips shown without pm.rent.urgency`);
  check(await page.locator('.pm-money__history').count() === 0, `${label}: the history line shown without pm.rent.urgency`);
  await page.getByRole('button', { name: ar ? 'المبنى' : 'Building', exact: true }).click();
  await settle(page, label);
  check(await page.getByRole('radio', { name: /^مالك ب/ }).count() === 0, `${label}: the owner picker shown without pm.rent.by_owner`);
  await page.keyboard.press('Escape');
  await settle(page, label);
  // An old By building address lands on the accounts list.
  await open('section=rent&pm-rent-view=buildings');
  check(await page.locator('[data-standard-row]').count() >= 3, `${label}: an old By building link does not open the accounts list`);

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
  check(await text(ar ? 'موعد المتابعة التالية' : 'Next follow-up on').first().isVisible(), `${label}: Log contact has no next follow-up day`);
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
