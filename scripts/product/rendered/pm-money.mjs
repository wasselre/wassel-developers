#!/usr/bin/env node
/*
 * Rendered check for Property management's daily money (docs/pm-daily-money.md) on synthetic data only. Starts its own
 * Vite on a free port bound to 127.0.0.1, opens property-management-preview.html at 390×844 and 1366×900 in Arabic and
 * English, and checks: Today starts with the four money figures and the money cards, each with one button and names that
 * open their records; Collections shows every status tab with its count, zero included (three tabs and «المزيد» on a
 * phone, P6.1) beside four key-figure boxes that filter it (P13.S3.4), the account columns with units in their headers;
 * in order of urgency with the late history, the work chips, the building and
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
import { appFontsLoaded, withAppFonts } from '../app-fonts.mjs';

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

/**
 * RV-P13D-1: at 1366 the app's side menu and margins leave the page 972 px, which this preview does not draw. Pad the
 * page to that room, then every list must fit its card with rows of 56-64 px (P13.S5.1); the 7 Dec deployed check
 * found 1298 px tables in a 972 px room on TEST.
 */
async function fitsAppRoom(page, label) {
  await page.addStyleTag({ content: 'body { padding-inline: 300px 20px !important; }' });
  await page.waitForTimeout(150);
  const lists = await page.evaluate(() => [...document.querySelectorAll('.standard-data-list__table')].filter((table) => table.offsetParent).map((table) => ({
    name: table.closest('.pm-standard__card')?.querySelector('h2')?.textContent?.trim() || 'main list', width: table.scrollWidth, room: table.parentElement.clientWidth,
    tallest: Math.max(0, ...[...table.querySelectorAll('tbody tr')].map((row) => row.getBoundingClientRect().height)) })));
  check(lists.length > 0, `${label}: no list to measure in the app's room`);
  for (const list of lists) {
    check(list.width <= list.room + 1, `${label}: in the app's 972 px room «${list.name}» is ${list.width}px wide in ${list.room}px (RV-P13D-1)`);
    check(list.tallest <= 64.5, `${label}: in the app's 972 px room a «${list.name}» row is ${Math.round(list.tallest)}px tall, over 64px (P13.S5.1)`);
  }
}

async function run(browser, origin, width, height, lang) {
  const ar = lang === 'ar';
  const phone = width < 768;
  const label = `${lang} ${width}×${height}`;
  const { page, context } = await openSteadyPage(browser, { viewport: { width, height }, locale: ar ? 'ar-SA' : 'en-US' });
  // Rows and cards are measured in the app's own font, which draws the riyal symbol, never in the machine's (app-fonts.mjs).
  await withAppFonts(context);
  const foreign = [];
  page.on('request', (request) => { const url = new URL(request.url()); if (url.origin !== origin && !url.protocol.startsWith('data') && !url.protocol.startsWith('blob')) foreign.push(url.href); });
  const open = async (query) => { await page.goto(`${origin}${PREVIEW}?lang=${lang}&rent=1&${query}`); await page.waitForLoadState('networkidle'); await appFontsLoaded(page, label); await settle(page, label); };
  const text = (value) => page.getByText(value, { exact: false }).first();

  // Today: money first.
  await open('section=today');
  const figures = page.getByRole('group', { name: ar ? 'أرقام المال' : 'Money figures', exact: true });
  check(await figures.isVisible(), `${label}: Today has no money figures`);
  check((await figures.locator('.standard-key-figure').count()) === 4, `${label}: Today does not show four money figures`);
  const firstCard = await page.locator('.pm-standard__card h2').first().textContent();
  check(firstCard?.includes(ar ? 'إيجار متأخر' : 'Late rent'), `${label}: the first card on Today is "${firstCard}", not late rent`);
  for (const button of ar ? ['حصّل الآن', 'تحقّق الآن', 'افتح التسويات'] : ['Collect now', 'Verify now', 'Open payouts']) check(await text(button).isVisible(), `${label}: Today has no "${button}" button`);
  const tenantLink = page.locator('.pm-money__link').first();
  check((await tenantLink.getAttribute('href'))?.includes('pm-people-x-record='), `${label}: the late tenant's name does not open their record`);
  await noSidewaysScroll(page, `${label} Today`);
  if (phone) await tapSizes(page, `${label} Today`, '.pm-money__link');

  // Collections (P13): one header row, four key-figure boxes that are the list's filters, the other statuses as views
  // with their counts, zero included (three views and «المزيد» on a phone, P6.1).
  await open('section=rent');
  const header = page.locator('.standard-page-top');
  check(await header.getByRole('heading', { name: ar ? 'التحصيل' : 'Collections' }).isVisible(), `${label}: Collections has no title in its header row`);
  check(await header.getByRole('tab', { name: ar ? 'العقود والتحصيل' : 'Leases and collections' }).getAttribute('aria-selected') === 'true', `${label}: the view switch is not in the header row`);
  check(await header.getByRole('button', { name: ar ? 'تحديث' : 'Refresh' }).isVisible(), `${label}: no refresh icon in the header row`);
  check(await header.getByRole('button', { name: new RegExp(ar ? 'التحصيل' : 'Collections') }).count() >= 1, `${label}: the page explanation is not behind an ⓘ beside the title`);
  if (!phone) {
    const rows = await header.evaluate((node) => { const tops = new Set([...node.querySelectorAll('h1, [role=tab], button')].map((child) => Math.round(child.getBoundingClientRect().top / 8))); return tops.size; });
    check(rows <= 2, `${label}: the Collections header is not one row`);
  }
  const boxes = page.locator('.pm-money__boxes .standard-key-figure');
  check(await boxes.count() === 4, `${label}: Collections does not show four key-figure boxes, shows ${await boxes.count()}`);
  const boxLabels = (await boxes.allTextContents()).join(' | ');
  for (const words of ar ? ['متأخر (ر.س)', 'مستحق الشهر (ر.س)', 'بانتظار التحقق', 'وعود حلّ موعدها'] : ['Late (SAR)', 'Due in month (SAR)', 'Awaiting verification', 'Promises due']) check(boxLabels.includes(words), `${label}: no "${words}" box: ${boxLabels}`);
  check(!/(ريال|ر\.س)\s*$|SAR/.test((await boxes.first().locator('.standard-key-figure__value').textContent()) ?? ''), `${label}: the late box repeats the unit after its value (P13.S3.3)`);
  const statuses = ar ? ['هذا الأسبوع', 'مدفوع جزئياً', 'وعد بالسداد', 'مسدد حتى اليوم', 'الكل'] : ['This week', 'Partly paid', 'Promise to pay', 'Paid to date', 'All'];
  const views = page.locator('.standard-list-controls__views').first();
  const shown = await views.locator('.standard-list-controls__view').allTextContents();
  // The boxes' statuses are not offered again as views (P13.S3.4).
  for (const boxed of ar ? ['متأخر', 'بانتظار التحقق'] : ['Late', 'Awaiting verification']) check(!shown.some((value) => value.replace(/\d+/g, '').trim() === boxed), `${label}: "${boxed}" is both a box and a view`);
  if (phone) {
    check(shown.length === 4 && shown[3]?.includes(ar ? 'المزيد' : 'More'), `${label}: Collections on a phone should show three views and More, shows ${JSON.stringify(shown)}`);
    await views.locator('.standard-list-controls__view--more').click();
    await settle(page, label);
    const sheet = await page.locator('.standard-list-controls__views--sheet .standard-list-controls__view').allTextContents();
    check(sheet.length === 2, `${label}: the More sheet should hold the other two views, holds ${JSON.stringify(sheet)}`);
    await page.locator('.standard-list-controls__views--sheet .standard-list-controls__view').filter({ hasText: ar ? 'مسدد حتى اليوم' : 'Paid to date' }).click();
    await settle(page, label);
    check(new URL(page.url()).searchParams.get('pm-rent-x-status') === 'paid', `${label}: choosing a view from More did not select it (${page.url()})`);
    const row = await views.locator('.standard-list-controls__view').allTextContents();
    check(row[2]?.includes(ar ? 'مسدد حتى اليوم' : 'Paid to date'), `${label}: the view chosen from More is not shown in the row: ${JSON.stringify(row)}`);
    // Back to All for the checks below.
    await views.locator('.standard-list-controls__view--more').click();
    await settle(page, label);
    await page.locator('.standard-list-controls__views--sheet .standard-list-controls__view').filter({ hasText: ar ? 'الكل' : 'All' }).click();
    await settle(page, label);
  } else {
    for (const status of statuses) check(shown.some((value) => value.includes(status)), `${label}: Collections has no "${status}" view`);
    check(shown.some((value) => /(^|\D)0$/.test(value.trim())), `${label}: no zero-count view is shown`);
  }
  check(await page.locator('.standard-list-controls__view--zero').count() > 0, `${label}: a zero view is not marked`);
  check(await text(ar ? 'آخر دفعة' : 'Last payment').isVisible() || phone, `${label}: Collections has no last payment column`);
  if (!phone) {
    const headers = (await page.locator('.standard-data-list th').allTextContents()).join(' | ');
    for (const words of ar ? ['المتأخر (ر.س)', 'هذا الشهر (ر.س)'] : ['Late (SAR)', 'This month (SAR)']) check(headers.includes(words), `${label}: no "${words}" column header: ${headers}`);
    // RV-P13D-1: «مرات التأخر» names the late cell's second line, so the header stays short at the app's 972 px.
    const lateCells = (await page.locator('.standard-data-list').first().locator('tbody td .pm-money__sub').allTextContents()).join(' | ');
    check(lateCells.includes(ar ? 'مرات التأخر' : 'Times late'), `${label}: no late cell names «${ar ? 'مرات التأخر' : 'Times late'}»: ${lateCells.slice(0, 200)}`);
    const tallest = await page.locator('.standard-data-list').first().locator('tbody tr').evaluateAll((rows) => Math.max(...rows.map((row) => row.getBoundingClientRect().height)));
    // P13.S5.1: rows were 175–203 px before P13. Two short lines per cell measure 64–78 px in Arabic; English reasons are
    // longer words and may take a third line in the tenant cell (99 px measured on 7 Dec 2026).
    const most = ar ? 80 : 100;
    check(tallest <= most, `${label}: a Collections row is ${Math.round(tallest)}px tall, over ${most}px (P13.S5.1)`);
  }
  await noSidewaysScroll(page, `${label} Collections`);
  if (phone) {
    // UI-P13M-15: a phone card names its late count («مرات التأخر 1 من 3»), never a bare «1 من 3».
    const cards = (await page.locator('.standard-data-list__card').allTextContents()).join(' | ');
    check(cards.includes(ar ? 'مرات التأخر' : 'Times late'), `${label}: no Collections card names «${ar ? 'مرات التأخر' : 'Times late'}»: ${cards.slice(0, 200)}`);
    // RV-QC-PC-1 (P13.S9.4): a Collections card is two or three lines. The amount stands alone; the late count is a fact
    // («مرات التأخر» above), and this month and the last payment are on the lease page the card opens.
    const cardLines = () => page.locator('.standard-data-list').first().locator('.standard-data-list__card').evaluateAll((cards) => cards.map((card) => {
      // Count the text's own line boxes, so a sentence that wraps counts as two lines.
      const tops = [];
      const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const parent = node.parentElement;
        if (!node.textContent.trim() || !parent?.offsetParent || parent.closest('.pm-money__sr, .standard-visually-hidden')) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const rect of range.getClientRects()) if (rect.width > 1 && rect.height > 1) tops.push(rect.top);
      }
      const lines = [];
      for (const top of tops.sort((a, b) => a - b)) if (!lines.length || top - lines[lines.length - 1] > 8) lines.push(top);
      return { lines: lines.length, amountOnly: !card.querySelector('.standard-data-list__card-number .pm-money__sub') };
    }));
    const cardRows = await cardLines();
    check(cardRows.length > 0 && cardRows.every((card) => card.lines <= 3), `${label}: a Collections card takes more than three lines: ${JSON.stringify(cardRows)} (RV-QC-PC-1)`);
    check(cardRows.every((card) => card.amountOnly), `${label}: the late count is still under a card's amount (RV-QC-PC-1)`);
    // RV-QC19-2: on a card that is not late, the status and late count share a line and TEST's longer place shows whole on
    // the next; a lease with no due payments yet shows no late count at all.
    await page.evaluate(() => { for (const place of document.querySelectorAll('.standard-data-list__card .pm-money__place')) place.textContent = 'مكتب 501 · Dahiya Business Centre 10'; });
    const calm = await page.locator('.standard-data-list').first().locator('.standard-data-list__card:not(:has(.standard-data-list__late-reason))').evaluateAll((cards) => cards.map((card) => {
      const place = card.querySelector('.pm-money__place')?.closest('.standard-data-list__card-fact'), times = card.querySelector('.pm-money__history')?.closest('.standard-data-list__card-fact'), value = place?.querySelector('strong');
      return { cut: !value || value.scrollWidth > value.clientWidth + 1, placeBelow: !!times && place.getBoundingClientRect().top > times.getBoundingClientRect().top + 8 };
    }));
    check(calm.length > 0 && calm.every((card) => !card.cut && card.placeBelow), `${label}: a Collections card that is not late cuts its unit or splits its late count from its status: ${JSON.stringify(calm)} (RV-QC19-2)`);
    const emptyShown = await page.locator('.standard-data-list__card-fact:has(> strong:empty)').evaluateAll((facts) => facts.filter((fact) => fact.getBoundingClientRect().width > 0).length);
    check(emptyShown === 0, `${label}: ${emptyShown} empty fact(s) still take room on a Collections card (RV-QC19-2)`);
    // RV-QC18-1: TEST's long places and reasons («مكتب 501 · Dahiya Business Centre 10», a promise date in words) must not
    // push a card past three lines; the unit and a long reason end in «…».
    await page.evaluate(() => {
      for (const fact of document.querySelectorAll('.standard-data-list__card .standard-data-list__card-fact')) if (/^(الوحدة|Unit)$/.test(fact.firstElementChild?.textContent?.trim() ?? '')) { const value = fact.querySelector('strong'); const target = value.querySelector('.pm-money__place') ?? value; target.textContent = 'مكتب 501 · Dahiya Business Centre 10 · Al Yasmin Residential Tower B'; }
      for (const reason of document.querySelectorAll('.standard-data-list__card .standard-data-list__late-reason')) reason.textContent = 'Promise to pay was due Wednesday 25 November · 34 days late · payment awaiting verification';
    });
    const longRows = await cardLines();
    check(longRows.every((card) => card.lines <= 3), `${label}: with long places and reasons a Collections card takes more than three lines: ${JSON.stringify(longRows)} (RV-QC18-1)`);
    await open('section=rent');
  }
  {
    // RV-D87-2 / RV-D87-4 (F5): opening a lease from Collections adds a history entry, so the browser's or phone's back
    // returns to Collections, not the page before it; «إغلاق» goes back the same way and puts focus on that lease's row.
    const lease = () => page.evaluate(() => new URLSearchParams(location.search).get('pm-rent-x-lease'));
    await page.evaluate(() => history.replaceState({ ...(history.state ?? {}), collectionsList: true }, ''));
    const before = await page.evaluate(() => history.length);
    const opener = page.locator('.standard-data-list').first().locator(phone ? '.standard-data-list__card-open' : '.standard-data-list__row-open').first();
    const row = await opener.evaluate((node) => node.closest('[data-standard-row]')?.getAttribute('data-standard-row') ?? null);
    await opener.click();
    await settle(page, label);
    const opened = { length: await page.evaluate(() => history.length), lease: await lease() };
    check(opened.length === before + 1 && !!opened.lease, `${label}: opening a lease from Collections does not add a history entry (${JSON.stringify({ before, ...opened })}), so back leaves Collections (RV-D87-2)`);
    await page.goBack();
    await settle(page, label);
    const back = { lease: await lease(), list: await page.evaluate(() => history.state?.collectionsList === true && !!document.querySelector('.standard-data-list')) };
    check(!back.lease && back.list, `${label}: back from a lease opened in Collections does not return to the Collections list: ${JSON.stringify(back)} (RV-D87-2)`);
    if (back.list && !back.lease) {
      await opener.click();
      await settle(page, label);
      await page.getByRole('button', { name: ar ? 'إغلاق' : 'Close', exact: true }).first().click();
      await settle(page, label);
      await page.waitForTimeout(300);
      const closed = await page.evaluate(() => ({ list: history.state?.collectionsList === true, row: document.activeElement?.closest('[data-standard-row]')?.getAttribute('data-standard-row') ?? null, focus: document.activeElement?.className ?? '' }));
      check(closed.list && !(await lease()), `${label}: «${ar ? 'إغلاق' : 'Close'}» on a lease opened from Collections does not return to the list's own history entry: ${JSON.stringify(closed)} (RV-D87-2)`);
      check(closed.row === row, `${label}: after «${ar ? 'إغلاق' : 'Close'}» focus is on ${JSON.stringify(closed)}, not lease row ${row} (RV-D87-4)`);
    }
    await open('section=rent');
  }
  if (!phone) {
    await fitsAppRoom(page, `${label} Collections`);
    // RV-P13Q2-1: the place cell takes all the room the other columns leave, with no fixed cap: a short name with its
    // number shows whole, and a longer one is cut only at its cell's edge (the old 12ch cap stopped ~15 px short).
    const places = '.standard-data-list__table .pm-money__stack > .pm-money__link + .pm-money__link';
    await page.evaluate((selector) => { for (const link of document.querySelectorAll(selector)) link.textContent = 'Narjis Tower 10'; }, places);
    const cut = await page.locator(places).evaluateAll((links) => links.filter((link) => link.scrollWidth > link.clientWidth + 1).length);
    check(cut === 0, `${label}: ${cut} short building name(s) with their number are cut (RV-P13Q2-1)`);
    await page.evaluate((selector) => { for (const link of document.querySelectorAll(selector)) link.textContent = 'Dahiya Business Centre 10'; }, places);
    const short = await page.locator(places).evaluateAll((links) => links.filter((link) => { const cell = link.closest('td'); const pad = parseFloat(getComputedStyle(cell).paddingInlineStart) + parseFloat(getComputedStyle(cell).paddingInlineEnd); return link.scrollWidth > link.clientWidth + 1 && link.getBoundingClientRect().width < cell.getBoundingClientRect().width - pad - 2; }).length);
    check(short === 0, `${label}: ${short} cut building name(s) stop before their cell's edge, so a fixed cap is back (RV-P13Q2-1)`);
    // RV-P13Q-1: a long tenant name (Arabic in the English list) must not widen the list or wrap its row.
    await page.evaluate(() => { for (const cell of document.querySelectorAll('.standard-data-list__table .pm-money__clip')) cell.textContent = 'مؤسسة عبدالرحمن بن محمد بن عبدالعزيز التجارية للمقاولات'; for (const link of document.querySelectorAll('.standard-data-list__table .pm-money__stack > .pm-money__link')) link.textContent = 'Al Yasmin Residential Tower B - Unit 1204'; });
    await fitsAppRoom(page, `${label} Collections with long names`);
    await open('section=rent');
  }
  // Item 1: Collections in order of urgency. The promise that is due comes first, the late history has its own column
  // (its sentence on hover), three work chips sit on the filter row with the promise-due box above it, and the building
  // and owner pickers replace the By building view.
  check(await page.getByRole('radio', { name: ar ? 'حسب المبنى' : 'By building' }).count() === 0, `${label}: the By building view is still offered`);
  const firstRow = (await page.locator('[data-standard-row]').first().innerText()).replace(/\s+/g, ' ');
  check(firstRow.includes('مستأجر ج'), `${label}: the lease with a promise due should come first, first row is "${firstRow.slice(0, 120)}"`);
  check(firstRow.includes(ar ? 'وعد بالسداد يحلّ اليوم' : 'Promise to pay due today'), `${label}: the first row does not say why it is first: "${firstRow.slice(0, 160)}"`);
  check(await page.locator('.pm-money__history').first().isVisible(), `${label}: no late-history cell`);
  check(/\S/.test((await page.locator('.pm-money__history').first().getAttribute('title')) ?? ''), `${label}: the late-history cell has no full sentence on hover`);
  const chips = ar ? ['بلا متابعة', 'تأخير يتجاوز 30 يوماً', 'متكرر التأخر'] : ['No follow-up', 'Over 30 days late', 'Often late'];
  // UI-P13M-7: the three follow-up chips are in the «تصفية أخرى» sheet, so the computer's filter row stays short; a chosen
  // one comes back to the row as a removable chip.
  const moreFiltersButton = page.getByRole('button', { name: ar ? 'تصفية أخرى' : 'More filters' });
  for (const chip of chips) check(await page.locator('.standard-list-controls__filters').getByRole('button', { name: chip, exact: true }).count() === 0, `${label}: "${chip}" is still in the filter row`);
  await moreFiltersButton.click();
  await settle(page, label);
  for (const chip of chips) check(await page.getByRole('button', { name: chip, exact: true }).count() === 1, `${label}: no "${chip}" chip in the filter sheet`);
  await page.getByRole('button', { name: chips[2], exact: true }).click();
  await page.getByRole('button', { name: ar ? /عرض النتائج/ : /Show results/ }).click();
  await settle(page, label);
  const followChip = page.locator('.standard-list-controls__active-chip').filter({ hasText: chips[2] });
  check(await followChip.count() === 1, `${label}: the chosen follow-up chip is not shown as a removable chip in the row`);
  await followChip.getByRole('button').first().click();
  await settle(page, label);
  check(await page.locator('.standard-list-controls__active-chip').filter({ hasText: chips[2] }).count() === 0, `${label}: removing the follow-up chip did not clear it`);
  check(await page.getByRole('button', { name: ar ? 'وعد حلّ موعده' : 'Promise date reached', exact: true }).count() === 0, `${label}: the promise-due chip is offered beside its box`);
  const results = async () => Number(((await page.locator('.standard-list-controls__count').first().textContent()) ?? '').match(/\d+/)?.[0] ?? '-1');
  const rowCount = async () => page.locator('.standard-data-list').first().locator('[data-standard-row]').count();
  const before = await results();
  const promiseBox = boxes.filter({ hasText: ar ? 'وعود حلّ موعدها' : 'Promises due' });
  await promiseBox.click();
  await settle(page, label);
  check(await promiseBox.getAttribute('aria-pressed') === 'true', `${label}: the pressed promise box does not show as selected`);
  check(await rowCount() === 1, `${label}: the promise box should leave one lease, leaves ${await rowCount()} of ${before}`);
  await promiseBox.click();
  await settle(page, label);
  check(await results() === before, `${label}: turning the promise box off did not bring the list back`);
  const lateBox = boxes.filter({ hasText: ar ? 'متأخر (ر.س)' : 'Late (SAR)' });
  await lateBox.click();
  await settle(page, label);
  check(new URL(page.url()).searchParams.get('pm-rent-x-status') === 'late', `${label}: the late box does not filter the list to late leases (${page.url()})`);
  check(await rowCount() === 2 && await page.locator('.standard-list-controls__count').first().isVisible(), `${label}: the late box should leave the two late leases with the count in view, leaves ${await rowCount()}`);
  await lateBox.click();
  await settle(page, label);
  check(await results() === before, `${label}: turning the late box off did not bring the list back`);
  await moreFiltersButton.click();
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
    // Sort by Last payment: in the preview its first click puts مستأجر ت (paid longest ago) strictly before the urgency
    // leader مستأجر ج, so the check fails if DataList's own column sort outlives the restore (RV-QC-1). Next due ties for
    // the two late rows and could not tell the difference (RV-QC-2).
    const firstRow = async () => (await page.locator('[data-standard-row]').first().innerText()).split('\n')[0];
    const leader = await firstRow();
    await page.getByRole('button', { name: ar ? 'ترتيب حسب آخر دفعة' : 'Sort by Last payment', exact: true }).first().click();
    await settle(page, label);
    check(await firstRow() !== leader, `${label}: sorting by Last payment did not change the first row, so the restore cannot be checked`);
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
  check(await page.getByRole('button', { name: ar ? 'وعد حلّ موعده' : 'Promise date reached', exact: true }).count() === 0, `${label}: the promise-due chip shown without pm.rent.urgency`);
  check(await page.locator('.pm-money__boxes .standard-key-figure').filter({ hasText: ar ? 'وعود حلّ موعدها' : 'Promises due' }).getAttribute('aria-pressed') === null, `${label}: the promise box filters without pm.rent.urgency`);
  await page.getByRole('button', { name: ar ? 'المبنى' : 'Building', exact: true }).click();
  await settle(page, label);
  check(await page.getByRole('radio', { name: /^مالك ب/ }).count() === 0, `${label}: the owner picker shown without pm.rent.by_owner`);
  await page.keyboard.press('Escape');
  await settle(page, label);
  // An old By building address lands on the accounts list.
  await open('section=rent&pm-rent-view=buildings');
  check(await page.locator('[data-standard-row]').count() >= 3, `${label}: an old By building link does not open the accounts list`);

  // The lease page (P13.S1.2, K1): «تسجيل دفعة» is the main button, Refresh is the header icon and the six other lease actions are in
  // «إجراءات أخرى»; the set never changes by stage, and a grey one says why. Four boxes carry the balance (P13.S3).
  await open('section=rent&pm-rent-x-lease=l2');
  const record = page.getByRole('button', { name: ar ? 'تسجيل دفعة' : 'Record payment', exact: true }).and(page.locator('[data-tone="main"]:visible'));
  check(await record.count() === 1, `${label}: the lease page has no «تسجيل دفعة» main button`);
  const leaseBoxes = page.locator('.standard-task-page:visible .standard-key-figure');
  check(await leaseBoxes.count() === 4, `${label}: the lease page shows ${await leaseBoxes.count()} boxes, not four`);
  const more = page.getByRole('button', { name: ar ? 'إجراءات أخرى' : 'More actions', exact: true }).last();
  await more.click();
  await settle(page, label);
  const items = page.getByRole('menuitem');
  const itemNames = (await items.allTextContents()).join(' | ');
  for (const words of ar ? ['وعد بالسداد', 'تسجيل تواصل', 'نص تذكير', 'استخدام الرصيد الدائن', 'إنشاء أو تحديث جدول الإيجار', 'اعتراض'] : ['Promise to pay', 'Log contact', 'Reminder text', 'Use credit balance', 'Make or update the rent schedule', 'Dispute']) check(itemNames.includes(words), `${label}: «إجراءات أخرى» has no "${words}": ${itemNames}`);
  check(await items.count() === 6, `${label}: «إجراءات أخرى» has ${await items.count()} items, not six`);
  // P13.S1.2: Refresh is the header's quiet icon (TaskPage refresh), no longer a menu item.
  check(!(await items.allTextContents()).some((name) => name.trim() === (ar ? 'تحديث' : 'Refresh')), `${label}: Refresh is still in «إجراءات أخرى»: ${itemNames}`);
  check(await page.locator('.standard-task-page:visible .standard-task-page__refresh').count() === 1, `${label}: the lease page has no refresh icon in its header`);
  check(await text(ar ? 'لا يوجد رصيد دائن لهذا المستأجر.' : 'This tenant has no credit balance.').isVisible(), `${label}: the grey credit item does not say why`);
  await page.keyboard.press('Escape');
  await settle(page, label);
  check(await page.locator('.pm-money__log').isVisible(), `${label}: no follow-up log`);
  if (phone) await tapSizes(page, `${label} lease`, '.standard-frame__bottom button');
  await noSidewaysScroll(page, `${label} lease`);
  if (!phone) {
    await fitsAppRoom(page, `${label} lease`);
    // The finance overview's owner balances card is 608 px in the app's room (RV-P13D-1).
    await open('section=finance');
    await fitsAppRoom(page, `${label} Property finance`);
    // RV-P13Q16-2: a finance list shows its count once («النتائج» above it), never again as «المجموع» under it.
    await open('section=finance&pm-finance-view=owners');
    const footer = (await page.locator('.standard-data-list:visible').first().innerText()).replace(/\s+/g, ' ');
    check(await page.locator('.standard-list-controls__count:visible').count() >= 1, `${label}: the owners list has no «النتائج» count`);
    check(!footer.includes(ar ? 'المجموع' : 'Total:'), `${label}: the owners list repeats its count as «المجموع» (RV-P13Q16-2)`);
    // UI-P13R8-1: this preview's lease has no promises, so measure a lease that has an open promise and dispute.
    await page.goto(`${origin}/design-standard-property-preview.html?screen=rent&lang=${lang}&pm-rent-x-lease=rent-lease-1`, { waitUntil: 'networkidle' });
    await page.locator('.standard-task-page__kind').getByText(ar ? 'تحصيل العقد' : 'Lease collections', { exact: true }).waitFor();
    await page.locator('.pm-standard__card').filter({ has: page.getByRole('heading', { name: ar ? 'الوعود' : 'Promises', exact: true }) }).locator('.standard-data-list__table').waitFor();
    await page.locator('.pm-standard__card').filter({ has: page.getByRole('heading', { name: ar ? 'الاعتراضات' : 'Disputes', exact: true }) }).locator('.standard-data-list__table').waitFor();
    // UI-P13R11-1: the preview's notes are short; measure with a realistic long note, reason and resolution.
    await page.evaluate(() => { for (const cell of document.querySelectorAll('.pm-money__clip')) cell.textContent = 'SYNTHETIC '.repeat(12) + 'long note that runs well past its column'; });
    await fitsAppRoom(page, `${label} lease promises`);
    await open('section=rent&pm-rent-x-lease=l2');
  }

  // Recording a payment shows where it goes before saving.
  await record.click();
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
  await page.getByRole('button', { name: ar ? 'إجراءات أخرى' : 'More actions', exact: true }).last().click();
  await page.getByRole('menuitem', { name: ar ? 'تسجيل تواصل' : 'Log contact', exact: true }).click();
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
