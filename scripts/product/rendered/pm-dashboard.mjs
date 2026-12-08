#!/usr/bin/env node
/*
 * Rendered check for Property management's Dashboard «لوحة المؤشرات» (docs/pm-dashboard.md) on synthetic data only.
 * Starts its own Vite on a free port bound to 127.0.0.1 and opens pm-dashboard-preview.html, which renders the real
 * DashboardPage inside the app's frame (972 px of content at 1366, the side menu open), at 390×844 and 1366×900 in
 * Arabic and English. It checks:
 * - the one-row header with the period switch, the key figures four to a row on a computer and two on a phone (P13.S3),
 *   each opening its place;
 * - every section's card with its charts, each chart a named figure with a screen-reader table (A2), cards two to a row
 *   at 972 px and one on a phone, month labels that never overlap;
 * - the period switch and the building filter ask the database again with the new values;
 * - loading, failed then retry, empty, no access (no section), rent off (money sections say so), and a section left out
 *   by the database is hidden, never shown as zero;
 * - no sideways scroll, 44 px taps on a phone, no request to another origin. Exits 1 on failure.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const PREVIEW = '/pm-dashboard-preview.html';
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
  throw new Error('Vite did not serve the dashboard preview within 30 seconds');
}

/** Nothing on the page is wider than the screen. The charts' screen-reader tables are clipped to 1 px, so the page's
 * own scroll width covers them and their unclipped boxes are left out. */
async function noSidewaysScroll(page, label) {
  const wide = await page.evaluate(() => {
    const limit = document.documentElement.clientWidth;
    const boxes = [...document.querySelectorAll('.pm-dashboard *')].filter((node) => !node.closest('.standard-visually-hidden')).map((node) => node.getBoundingClientRect()).filter((box) => box.width > 0);
    return Math.max(document.documentElement.scrollWidth - limit, boxes.reduce((most, box) => Math.max(most, box.right - limit, -box.left), 0));
  });
  check(wide <= 1, `${label}: content is wider than the screen by ${Math.round(wide)}px`);
}
async function tapSizes(page, label) {
  const small = await page.locator('.pm-dashboard button:visible, .pm-dashboard a[href]:visible, .pm-dashboard [role="tab"]:visible').evaluateAll((nodes) => nodes
    .filter((node) => !node.closest('.standard-visually-hidden'))
    .map((node) => ({ name: (node.getAttribute('aria-label') || node.textContent || '').trim().slice(0, 30), box: node.getBoundingClientRect() }))
    .filter(({ box }) => box.width > 0 && (box.height < 44 || box.width < 44)).map(({ name, box }) => `${name} (${Math.round(box.width)}×${Math.round(box.height)})`));
  check(small.length === 0, `${label}: taps under 44px: ${small.join(', ')}`);
}
/** How many items share the first row of a set of boxes. */
const firstRow = (locator) => locator.evaluateAll((nodes) => { const tops = nodes.map((node) => Math.round(node.getBoundingClientRect().top)); return tops.filter((top) => Math.abs(top - tops[0]) < 4).length; });
/** Month labels under a chart that are shown never overlap. */
async function ticksApart(page, label) {
  const overlaps = await page.locator('.standard-chart__columns').evaluateAll((rows) => rows.flatMap((row) => {
    const boxes = [...row.querySelectorAll('.standard-chart__tick')].filter((tick) => getComputedStyle(tick).visibility !== 'hidden' && tick.textContent?.trim())
      .map((tick) => { const range = document.createRange(); range.selectNodeContents(tick); return range.getBoundingClientRect(); })
      .sort((a, b) => a.left - b.left);
    return boxes.slice(1).filter((box, index) => box.left < boxes[index].right - 1).map(() => row.closest('figure')?.getAttribute('aria-label') ?? '?');
  }));
  check(overlaps.length === 0, `${label}: month labels overlap in ${[...new Set(overlaps)].join(', ')}`);
}

/** Key-figure labels and hints are whole, never cut with an ellipsis (UI-DB-1). */
async function figuresWhole(page, label) {
  const cut = await page.locator('.pm-dashboard .standard-key-figure__label, .pm-dashboard .standard-key-figure__hint').evaluateAll((nodes) =>
    nodes.filter((node) => node.scrollWidth > node.clientWidth + 1).map((node) => node.textContent.trim()));
  check(cut.length === 0, `${label}: key-figure text cut: ${cut.join(' | ')}`);
}
/** Chart labels stay whole and inside their chart: bar labels are never cut, and month labels never spill past the
 * chart's edges (RV-DB-2, RV-DB-3). */
async function chartTextWhole(page, label) {
  const found = await page.evaluate(() => {
    const out = [];
    for (const node of document.querySelectorAll('.pm-dashboard .standard-chart__bar-label')) if (node.scrollWidth > node.clientWidth + 1) out.push(`cut «${node.textContent.trim()}»`);
    for (const node of document.querySelectorAll('.pm-dashboard .standard-chart__tick')) {
      if (getComputedStyle(node).visibility === 'hidden') continue;
      const chart = node.closest('figure').getBoundingClientRect(), text = document.createRange();
      text.selectNodeContents(node);
      const box = text.getBoundingClientRect();
      if (box.width > 0 && (box.left < chart.left - 1 || box.right > chart.right + 1)) out.push(`spills «${node.textContent.trim()}»`);
    }
    return out;
  });
  check(found.length === 0, `${label}: chart text not whole: ${found.slice(0, 5).join(', ')}`);
}
/** Cards fill their rows: a row holds two cards or one full-width card, never one half card beside a hole (UI-DB-2). */
async function noHoles(page, label) {
  const holes = await page.evaluate(() => {
    const grid = document.querySelector('.pm-dashboard__grid');
    if (!grid) return [];
    const width = grid.getBoundingClientRect().width;
    const rows = new Map();
    for (const node of grid.querySelectorAll(':scope > section.pm-standard__card')) {
      const box = node.getBoundingClientRect();
      const top = Math.round(box.top);
      rows.set(top, [...(rows.get(top) ?? []), { title: node.querySelector('h2')?.textContent ?? '?', width: box.width }]);
    }
    return [...rows.values()].filter((row) => row.length === 1 && row[0].width < width - 2).map((row) => row[0].title);
  });
  check(holes.length === 0, `${label}: half cards beside a hole: ${holes.join(', ')}`);
}
/** Every column and line chart shows a period's values without a hover, and the arrow keys pick another (UI-DB-3). */
async function readouts(page, label, ar) {
  const missing = await page.locator('.pm-dashboard figure.standard-chart--columns, .pm-dashboard figure.standard-chart--line').evaluateAll((nodes) =>
    nodes.filter((node) => { const line = node.querySelector('.standard-chart__readout'); return !line || !line.textContent.trim() || line.getBoundingClientRect().height === 0; }).map((node) => node.getAttribute('aria-label')));
  check(missing.length === 0, `${label}: charts with no readout: ${missing.join(', ')}`);
  const plot = page.locator('.pm-dashboard .standard-chart__plot[role="slider"]').first();
  const before = { now: await plot.getAttribute('aria-valuenow'), max: await plot.getAttribute('aria-valuemax'), text: await plot.getAttribute('aria-valuetext') };
  check(before.now === before.max, `${label}: the readout does not start on the latest period (${before.now} of ${before.max})`);
  await plot.focus();
  await page.keyboard.press(ar ? 'ArrowRight' : 'ArrowLeft');
  const after = { now: await plot.getAttribute('aria-valuenow'), text: await plot.getAttribute('aria-valuetext') };
  const shown = await plot.evaluate((node) => node.closest('figure').querySelector('.standard-chart__readout').textContent.trim());
  check(Number(after.now) === Number(before.now) - 1 && after.text !== before.text, `${label}: the earlier-period key did not move the readout (${JSON.stringify(after)})`);
  check(shown === after.text, `${label}: the readout line «${shown}» differs from what a screen reader hears «${after.text}»`);
}

async function run(browser, origin, width, height, lang) {
  const ar = lang === 'ar';
  const phone = width < 768;
  const label = `${lang} ${width}×${height}`;
  const t = (arText, enText) => (ar ? arText : enText);
  const { page, context } = await openSteadyPage(browser, { viewport: { width, height }, locale: ar ? 'ar-SA' : 'en-US' });
  const foreign = [];
  page.on('request', (request) => { const url = new URL(request.url()); if (url.origin !== origin && !url.protocol.startsWith('data') && !url.protocol.startsWith('blob')) foreign.push(url.href); });
  const consoleErrors = [];
  page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text().slice(0, 120)); });
  const open = async (query = '') => { await page.goto(`${origin}${PREVIEW}?lang=${lang}${query ? '&' + query : ''}`); await page.waitForLoadState('networkidle'); await settle(page, label); };
  const card = (title) => page.locator('section.pm-standard__card:visible', { has: page.getByRole('heading', { name: title, exact: true }) });
  const state = (status) => page.locator(`.standard-screen-state[data-status="${status}"]`).first();
  const calls = () => page.evaluate(() => window.pmDashboardCalls.map((call) => ({ ...call })));

  // Everything shown.
  await open();
  check(await page.getByRole('heading', { level: 1, name: t('لوحة المؤشرات', 'Dashboard') }).isVisible(), `${label}: no Dashboard title`);
  const figures = page.locator('.pm-dashboard .standard-key-figure');
  check(await figures.count() === 4, `${label}: expected four key figures, found ${await figures.count()}`);
  const perRow = await firstRow(figures);
  check(perRow === (phone ? 2 : 4), `${label}: key figures ${perRow} to a row, expected ${phone ? 2 : 4}`);
  for (const [name, place] of [[t('نسبة الإشغال', 'Occupancy'), 'properties'], [t('عقود سارية', 'Active leases'), 'leasing'], [t('تحصيل الشهر', 'Month collected'), 'rent'], [t('صيانة مفتوحة', 'Open repairs'), 'maintenance']]) {
    const box = figures.filter({ hasText: name }).first();
    check(await box.count() === 1, `${label}: no «${name}» figure`);
    const href = await box.evaluate((node) => node.closest('a')?.getAttribute('href') ?? node.querySelector('a')?.getAttribute('href') ?? node.getAttribute('href'));
    check(href === `/property-management/${place}`, `${label}: «${name}» opens ${href}, expected ${place}`);
  }
  const titles = [t('المحفظة', 'Portfolio'), t('التأجير', 'Leasing'), t('عقود جديدة شهرياً', 'New leases per month'),
    t('التحصيل الشهري', 'Collections by month'), t('أعلى المتأخرين', 'Most late tenants'), t('الإيجار المتأخر حسب العمر', 'Late rent by age'), t('أموال الملاك', 'Owner money'),
    t('الصيانة المفتوحة', 'Open repairs'), t('الإنفاق على الصيانة', 'Repair spend'), t('الاتفاقيات والأوراق', 'Agreements and papers')];
  for (const title of titles) check(await card(title).count() === 1, `${label}: no «${title}» card`);
  await figuresWhole(page, label);
  await chartTextWhole(page, label);
  if (!phone) await noHoles(page, label);
  await readouts(page, label, ar);
  const charts = page.locator('.pm-dashboard figure.standard-chart');
  const chartCount = await charts.count();
  check(chartCount >= 12, `${label}: only ${chartCount} charts`);
  const unnamed = await charts.evaluateAll((nodes) => nodes.filter((node) => !node.getAttribute('aria-label') || !node.querySelector('.standard-visually-hidden table')).length);
  check(unnamed === 0, `${label}: ${unnamed} charts without a name or a screen-reader table`);
  const cards = page.locator('.pm-dashboard__grid > section.pm-standard__card');
  const tops = await cards.evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().top)));
  const cardsPerRow = Math.max(...[...new Set(tops)].map((top) => tops.filter((value) => value === top).length));
  check(cardsPerRow === (phone ? 1 : 2), `${label}: at most ${cardsPerRow} cards to a row, expected ${phone ? 1 : 2}`);
  check(!(await page.getByText(t('متوقفة حتى يعتمد المحاسب القواعد.', 'until the accountant approves the rules'), { exact: false }).isVisible()), `${label}: the rent-off line shows while rent is on`);
  await ticksApart(page, label);
  await noSidewaysScroll(page, label);
  if (phone) await tapSizes(page, label);
  const late = card(t('أعلى المتأخرين', 'Most late tenants'));
  check(await late.locator('[data-row-key]').count() > 0, `${label}: the most late tenants list is empty`);

  // The period switch and the building filter read again with the new values.
  await page.getByRole('tab', { name: t('3 أشهر', '3 months'), exact: true }).click();
  await settle(page, label);
  await page.waitForFunction(() => document.querySelector('.standard-chart__columns')?.querySelectorAll('.standard-chart__tick').length === 3, null, { timeout: 5000 }).catch(() => undefined);
  check((await calls()).at(-1)?.months === 3, `${label}: the period switch did not read three months`);
  const ticks = await page.locator('.standard-chart__columns').first().locator('.standard-chart__tick').count();
  check(ticks === 3, `${label}: three months show ${ticks} month labels`);
  const building = page.locator('[data-picker-trigger]', { has: page.locator('.standard-picker-trigger__label', { hasText: t('المبنى', 'Building') }) }).first();
  await building.click();
  await page.getByRole('option', { name: t('برج النخيل', 'Palm Tower') }).first().click();
  await page.waitForFunction(() => window.pmDashboardCalls.at(-1)?.building === 'b1', null, { timeout: 5000 }).catch(() => undefined);
  await settle(page, label);
  const last = (await calls()).at(-1);
  check(last?.building === 'b1' && last?.months === 3, `${label}: the building filter read ${JSON.stringify(last)}`);
  check(await page.locator('.pm-dashboard__filters').isVisible(), `${label}: the filters went away with a building chosen`);
  const scopeLine = page.locator('.pm-dashboard__quiet', { hasText: t('أموال الملاك تُحسب لكل مالك', 'Owner money is kept per owner') });
  check(await scopeLine.first().waitFor({ timeout: 5000 }).then(() => true, () => false), `${label}: owner money does not say it is the owners' whole totals under a building filter`);
  // The period and the building stay in the address, so a refresh keeps them.
  const address = new URL(page.url());
  check(address.searchParams.get('period') === '3' && address.searchParams.get('building') === 'b1', `${label}: the address does not keep the filters (${address.search})`);
  await page.reload(); await page.waitForLoadState('networkidle'); await settle(page, label);
  const kept = (await calls()).at(-1);
  check(kept?.building === 'b1' && kept?.months === 3, `${label}: a refresh lost the filters ${JSON.stringify(kept)}`);

  // A section the database leaves out is hidden, never shown as zero.
  await open('only=portfolio,maintenance');
  check(await figures.count() === 2, `${label}: two sections show ${await figures.count()} figures`);
  for (const gone of [t('التأجير', 'Leasing'), t('التحصيل الشهري', 'Collections by month'), t('أموال الملاك', 'Owner money'), t('الاتفاقيات والأوراق', 'Agreements and papers')]) {
    check(await card(gone).count() === 0, `${label}: «${gone}» shows without its key`);
  }
  check(await card(t('الإنفاق على الصيانة', 'Repair spend')).count() === 0, `${label}: repair spend shows without Finance`);
  if (!phone) await noHoles(page, `${label} two sections`);

  // Rent off: the money sections say so instead of zeros.
  await open('rent=off');
  check(await page.getByText(t('متوقفة حتى يعتمد المحاسب القواعد.', 'until the accountant approves the rules'), { exact: false }).first().isVisible(), `${label}: rent off has no stopped line`);
  check(await card(t('التحصيل الشهري', 'Collections by month')).count() === 0, `${label}: collections charts show while rent is off`);
  check(await figures.filter({ hasText: t('تحصيل الشهر', 'Month collected') }).count() === 0, `${label}: the collection figure shows while rent is off`);

  // The states.
  await open('only=none');
  check(await state('no-access').isVisible(), `${label}: no section shows no no-access state`);
  check(await page.locator('.pm-dashboard__filters').count() === 0, `${label}: filters show with no access`);
  await open('status=empty');
  check(await state('empty').isVisible(), `${label}: nothing yet shows no empty state`);
  await open('status=failed');
  check(await state('failed').isVisible(), `${label}: a failed read shows no failure state`);
  await page.evaluate(() => window.pmDashboardRecover());
  await state('failed').getByRole('button').first().click();
  await figures.first().waitFor({ timeout: 5000 }).catch(() => undefined);
  await settle(page, label);
  check(await figures.count() === 4, `${label}: retry did not bring the figures back`);
  await page.goto(`${origin}${PREVIEW}?lang=${lang}&status=loading`);
  await page.waitForLoadState('domcontentloaded');
  await state('loading').waitFor({ timeout: 5000 }).catch(() => check(false, `${label}: no loading state`));
  await noSidewaysScroll(page, `${label} loading`);

  check(foreign.length === 0, `${label}: requests to another origin: ${foreign.slice(0, 3).join(', ')}`);
  const loops = consoleErrors.filter((text) => /Maximum update depth|Warning:/.test(text));
  check(loops.length === 0, `${label}: React warnings: ${loops.slice(0, 2).join(' | ')}`);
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
if (failures.length) { console.error(`pm-dashboard rendered check failed:\n- ${failures.join('\n- ')}`); process.exit(1); }
console.log('pm-dashboard rendered check passed: figures, section cards and charts, period and building filters, hidden sections, rent off and every state in ar/en at 390 and 1366 inside the app frame.');
