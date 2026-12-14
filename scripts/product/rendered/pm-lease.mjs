#!/usr/bin/env node
/*
 * Rendered check for prototype 3 (lease, tenant and owner): the lease page's fixed stage strip and header, the rent
 * schedule inside the lease, the tenant and owner pages on one person record, and the leasing request from a vacant
 * unit. Starts its own Vite on a free 127.0.0.1 port, opens design-standard-pm-lease-preview.html (synthetic data, no
 * backend) at 390×844 and 1366×900 in Arabic and English, and checks: one main button, tap sizes (44 on a phone, 40 on
 * a computer), no sideways scroll, contrast and text size, no cut-off chips or buttons, no browser dropdown or date box,
 * Latin digits, no request to another origin, /api or /rest; the five stages always shown with one current; the
 * schedule in date order with days late; the role tab surviving a reload; the request sent exactly once; and the
 * loading, failed, empty, no-access and rent-off states. PM_LEASE_PHONE_WIDTH changes the phone width. Exits 1 on failure.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { freePort, openSteadyPage, settle } from '../check-design-rendered.mjs';
/** A sample IBAN built from parts, so the source holds no account number (check-neutral). */
const SAMPLE_IBAN = ['SA03', '8000', '0000', '6080', '1016', '7519'].join('');


const root = fileURLToPath(new URL('../../..', import.meta.url));
const PREVIEW = '/design-standard-pm-lease-preview.html';
const SOURCE = '/src/dev/pmLeasePreview.tsx';
const PHONE = Number(process.env.PM_LEASE_PHONE_WIDTH || process.env.DESIGN_PHONE_WIDTH || 390);
const isPhone = (width) => width < 768;

function browserExecutable() {
  const configured = process.env.DESIGN_BROWSER_EXE || process.env.REVIEW_BROWSER_EXE;
  if (configured) return configured;
  return [
    chromium.executablePath(),
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge',
    '/usr/bin/google-chrome',
  ].find((candidate) => candidate && existsSync(candidate)) || null;
}

async function servesPreview(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
    return response.ok && (await response.text()).includes(SOURCE);
  } catch {
    return false;
  }
}

async function startServer() {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--config', 'src/dev/screens/property/vite.config.mjs', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    { cwd: root, stdio: 'ignore', env: { ...process.env, FORCE_COLOR: '0' } });
  let spawnError = null;
  child.once('error', (error) => { spawnError = error; });
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (spawnError) { child.kill('SIGTERM'); throw spawnError; }
    if (child.exitCode !== null) throw new Error(`Vite exited with code ${child.exitCode}`);
    if (await servesPreview(`${origin}${PREVIEW}`)) return { child, origin };
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  child.kill('SIGTERM');
  throw new Error('Vite did not serve the lease preview within 30 seconds');
}

async function open(page, origin, width, query) {
  await page.setViewportSize({ width, height: isPhone(width) ? 844 : 900 });
  await page.goto(`${origin}${PREVIEW}?${query}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
}

/** Waits until no screen shows its loading shapes (the sample answers in 60 ms). */
async function ready(page) {
  await page.waitForFunction(() => ![...document.querySelectorAll('.standard-screen-state')].some((s) => s.getAttribute('data-status') === 'loading'), null, { timeout: 10000 });
}

/** One main button, tap sizes, no sideways scroll, contrast, text size, cut-off text, native controls and digits. */
async function checkBasics(page, label, width, expectedMain) {
  await settle(page, label);
  const phone = isPhone(width);
  const mainCount = await page.locator('button[data-tone="main"]:visible').count();
  if (mainCount !== expectedMain) throw new Error(`${label}: one-main-button found ${mainCount}, expected ${expectedMain}`);
  const controls = await page.locator('button, a[href], [role="radio"], [role="tab"]').evaluateAll((elements) => elements.flatMap((element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    if (style.display === 'none' || style.visibility === 'hidden' || rect.width === 0 || rect.height === 0) return [];
    return [{ label: element.getAttribute('aria-label') || element.textContent?.trim().slice(0, 40) || element.tagName, width: rect.width, height: rect.height }];
  }));
  const small = controls.filter((c) => c.width < (phone ? 44 : 0) || c.height < (phone ? 44 : 40));
  if (small.length) throw new Error(`${label}: tap-size ${small.slice(0, 6).map((c) => `${c.label} ${Math.round(c.width)}x${Math.round(c.height)}`).join(', ')}`);
  const overflow = await page.evaluate(() => ({ page: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), viewport: window.innerWidth }));
  if (overflow.page > overflow.viewport) throw new Error(`${label}: no-sideways-scroll ${overflow.page} > ${overflow.viewport}`);
  const contrast = await page.evaluate(() => {
    const parse = (value) => { const n = value.match(/[\d.]+/g)?.map(Number) || []; return { r: n[0] || 0, g: n[1] || 0, b: n[2] || 0, a: n.length > 3 ? n[3] : 1 }; };
    const over = (f, b) => ({ r: f.r * f.a + b.r * (1 - f.a), g: f.g * f.a + b.g * (1 - f.a), b: f.b * f.a + b.b * (1 - f.a), a: 1 });
    const lum = ({ r, g, b }) => { const c = (v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b); };
    const visible = (element) => { for (let e = element; e; e = e.parentElement) { const s = getComputedStyle(e); if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false; } return true; };
    const backgroundFor = (element) => {
      const layers = [];
      for (let e = element; e; e = e.parentElement) layers.push(parse(getComputedStyle(e).backgroundColor));
      let background = { r: 255, g: 255, b: 255, a: 1 };
      for (const layer of layers.reverse()) if (layer.a > 0) background = over(layer, background);
      return background;
    };
    const scope = document.querySelector('.standard-overlay__surface') || document.body;
    const failures = [];
    let checked = 0;
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.nodeValue?.trim();
      const element = node.parentElement;
      if (!text || !element || !visible(element) || element.closest('script, style, noscript')) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const style = getComputedStyle(element);
      let opacity = 1;
      for (let e = element; e; e = e.parentElement) opacity *= Number(getComputedStyle(e).opacity);
      const background = backgroundFor(element);
      const fg = parse(style.color);
      fg.a *= opacity;
      const ratio = (Math.max(lum(over(fg, background)), lum(background)) + 0.05) / (Math.min(lum(over(fg, background)), lum(background)) + 0.05);
      const size = parseFloat(style.fontSize);
      const weight = Number(style.fontWeight) || 400;
      const required = size >= 24 || (size >= 18.66 && weight >= 700) ? 3 : 4.5;
      checked += 1;
      if (size < 13) failures.push({ text: text.slice(0, 40), size });
      if (ratio + 0.001 < required) failures.push({ text: text.slice(0, 40), ratio: ratio.toFixed(2), required });
    }
    return { checked, failures };
  });
  if (contrast.failures.length) throw new Error(`${label}: contrast or size ${JSON.stringify(contrast.failures.slice(0, 5))}`);
  const cut = await page.locator('.standard-status-chip, .standard-button, .standard-stage-strip__step, .pm-lease__title').evaluateAll((elements) => elements
    .filter((element) => {
      const rect = element.getBoundingClientRect();
      if (rect.width === 0) return false;
      const cell = element.parentElement?.closest('td, th, .standard-data-list__card-fact, .standard-data-list__card-chip, .standard-data-list__card, .standard-stage-strip, .standard-overlay__surface');
      const outer = cell?.getBoundingClientRect();
      return element.scrollWidth > element.clientWidth + 1 || (outer && (rect.left < outer.left - 1 || rect.right > outer.right + 1));
    })
    .map((element) => element.textContent.trim().slice(0, 40)));
  if (cut.length) throw new Error(`${label}: cut-off text ${[...new Set(cut)].slice(0, 5).join(' | ')}`);
  if (await page.locator('select, input[type="date"], input[type="datetime-local"], input[type="time"]').count()) throw new Error(`${label}: a browser dropdown or date box is on the screen`);
  if (/[٠-٩۰-۹]/.test(await page.locator('body').textContent())) throw new Error(`${label}: Arabic-Indic digits on screen`);
  return `one-main-button (${expectedMain}), tap-size (${controls.length}), no-sideways-scroll (${overflow.page}/${overflow.viewport}), contrast (${contrast.checked})`;
}

const calls = (page, name) => page.evaluate((n) => window.pmLeaseCalls.filter((c) => c.name === n), name);
const words = (lang) => (en, ar) => (lang === 'ar' ? ar : en);

/** Change 3 and 5 on an active lease: five stages, one current, fixed header, schedule in date order with days late. */
async function checkActiveLease(page, origin, width, lang) {
  const t = words(lang), label = `pm-lease-active-${width}-${lang}`;
  await open(page, origin, width, `view=lease&id=la&lang=${lang}`);
  await ready(page);
  const steps = page.locator('.standard-stage-strip__step');
  if (await steps.count() !== 5) throw new Error(`${label}: expected 5 stages, found ${await steps.count()}`);
  if (await page.locator('.standard-stage-strip__step--current').count() !== 1) throw new Error(`${label}: expected exactly one current stage`);
  if (await page.locator('.standard-stage-strip__step--done').count() !== 2) throw new Error(`${label}: an active lease has draft and approval done`);
  const current = await page.locator('.standard-stage-strip__step--current').textContent();
  if (!current.includes(t('Active', 'ساري'))) throw new Error(`${label}: current stage is not Active: ${current}`);
  // Later stages say what they wait for and offer no usable button.
  const later = page.locator('.standard-stage-strip__step--later');
  for (let i = 0; i < await later.count(); i += 1) {
    const reason = (await later.nth(i).locator('.standard-button__reason').first().textContent().catch(() => '')) || '';
    if (!reason.trim()) throw new Error(`${label}: a later stage does not say what it waits for`);
    if (await later.nth(i).locator('button.standard-button:not([aria-disabled="true"]):not([disabled])').count()) throw new Error(`${label}: a later stage has a usable button`);
  }
  // P13.S1 (owner approved 7 Dec 2026): one header row. The lease number is the title with its kind beside it; the edit is
  // the one secondary button (on a phone the first item of «إجراءات أخرى» in the bottom bar, P13.S9.2); change history,
  // ending the lease and Refresh are in «إجراءات أخرى». Every one of them is still offered (P13.S8.1).
  const header = page.locator('.standard-task-page__header--row');
  if (!(await header.getByRole('heading', { name: 'L-SYN-1', exact: true }).count())) throw new Error(`${label}: the lease number is not the title`);
  if (!(await header.locator('.standard-task-page__kind').filter({ hasText: t('Lease', 'عقد إيجار') }).count())) throw new Error(`${label}: the kind label is missing beside the title`);
  const menuTrigger = page.getByRole('button', { name: t('More actions', 'إجراءات أخرى'), exact: true }).filter({ visible: true });
  if ((await menuTrigger.count()) !== 1) throw new Error(`${label}: expected one «${t('More actions', 'إجراءات أخرى')}» menu, found ${await menuTrigger.count()}`);
  if (!isPhone(width)) {
    if (!(await header.getByRole('button', { name: t('Amend (new version)', 'تعديل العقد (نسخة جديدة)'), exact: true }).count())) throw new Error(`${label}: header is missing the edit`);
    if ((await header.getByRole('button', { name: t('Record payment', 'تسجيل دفعة'), exact: true }).count()) !== 1) throw new Error(`${label}: header is missing «Record payment»`);
  }
  await menuTrigger.click();
  const wanted = [t('Change history', 'سجل التغييرات'), t('Terminate the lease', 'فسخ العقد'), t('Refresh', 'تحديث'), ...(isPhone(width) ? [t('Amend (new version)', 'تعديل العقد (نسخة جديدة)')] : [])];
  for (const name of wanted) {
    if (!(await page.getByRole('menuitem', { name, exact: true }).filter({ visible: true }).count())) throw new Error(`${label}: «${t('More actions', 'إجراءات أخرى')}» is missing «${name}»`);
  }
  await page.keyboard.press('Escape');
  await page.getByRole('menuitem').filter({ visible: true }).first().waitFor({ state: 'hidden', timeout: 5000 }).catch(() => undefined);
  // P13.F3 / P13.S2.1: no crumb row repeats the place; the unit is named once, in «The unit now», as a quiet button with
  // a visible shape that opens it (owner rule 8, UI-P13-9), never a plain link.
  if (await page.getByRole('navigation', { name: t('Breadcrumb', 'المسار') }).count()) throw new Error(`${label}: a crumb row repeats the place`);
  if (await page.getByRole('link', { name: /101/ }).count()) throw new Error(`${label}: the unit is a plain link`);
  const unitOpeners = page.getByRole('region', { name: t('The unit now', 'الوحدة الآن'), exact: true }).getByRole('button', { name: /101/ });
  if ((await unitOpeners.count()) !== 1) throw new Error(`${label}: the unit is named ${await unitOpeners.count()} times as a button, expected once`);
  const unitFill = await unitOpeners.evaluate((el) => getComputedStyle(el).backgroundColor);
  if (/rgba\(0, 0, 0, 0\)|transparent/.test(unitFill)) throw new Error(`${label}: the unit's button has no visible shape at rest`);
  // P13.S3: the schedule's four figures are key-figure boxes, read from the schedule (P13.S3.5).
  const figures = page.getByRole('group', { name: t('Lease figures', 'أرقام العقد'), exact: true });
  if ((await figures.locator('.standard-key-figure').count()) !== 4) throw new Error(`${label}: expected four key-figure boxes`);
  for (const value of ['96,000.00', '11,000.00', '13,000.00']) if (!(await figures.getByText(value, { exact: true }).count())) throw new Error(`${label}: key figure ${value} missing`);
  if (!(await figures.getByText(new RegExp(t('To verify', 'بانتظار المحاسب'))).count())) throw new Error(`${label}: the amount waiting for the accountant is missing`);
  // P13.K1 (UI-P13-1, BW-P13-1): MAIN (about two thirds) is the compact stages box first, then the version terms and
  // Ejar; SIDE (about a third) holds people, the unit, versions, inspections, papers and history. From 1200 px they sit
  // side by side, tops aligned; below, MAIN comes first (P13.S9.1).
  const layout = await page.evaluate(() => {
    const main = document.querySelector('.pm-lease__main'), side = document.querySelector('.pm-lease__side');
    if (!main || !side) return null;
    const box = (el) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
    const stages = document.querySelector('.standard-stage-strip-frame--compact');
    const schedule = document.querySelector('.pm-lease__schedule');
    const terms = [...main.querySelectorAll('h2, h3')].some((h) => /Current version|النسخة الحالية/.test(h.textContent));
    const s = schedule && schedule.getBoundingClientRect(), m = main.getBoundingClientRect(), d = side.getBoundingClientRect();
    const twoColumns = window.innerWidth >= 1200;
    return { main: box(main), side: box(side), stagesFirst: !!stages && main.firstElementChild?.contains(stages), stages: stages && box(main.firstElementChild),
      // Owner decision 8 Dec ("Full width below"; an exception to K1 for this schedule only): from 1200 px the schedule
      // runs full width under both columns; below 1200 px it follows the main content, before the side.
      scheduleBelow: !!s && !main.contains(schedule) && !side.contains(schedule) && (twoColumns
        ? s.top >= Math.max(m.bottom, d.bottom) - 1 && s.width >= m.width + d.width - 1
        : s.top >= m.bottom - 1 && s.bottom <= d.top + 1),
      termsInMain: terms };
  });
  if (!layout) throw new Error(`${label}: the record has no main and side columns`);
  if (!layout.stagesFirst) throw new Error(`${label}: the compact stages box is not the first box of the main column`);
  if (!layout.scheduleBelow) throw new Error(`${label}: the rent schedule is not full width below the two columns (below the main content on a narrow screen)`);
  if (!layout.termsInMain) throw new Error(`${label}: the version terms are not under the stages box in the main column`);
  if (width >= 1200) {
    const ratio = layout.main.w / layout.side.w;
    if (Math.abs(layout.main.y - layout.side.y) > 2 || Math.abs(layout.main.x - layout.side.x) < 100 || ratio < 1.6 || ratio > 2.4) throw new Error(`${label}: main and side are not two thirds and a third side by side ${JSON.stringify(layout)}`);
    if (Math.abs(layout.stages.y - layout.side.y) > 2) throw new Error(`${label}: the stages box (its card) does not open the main column at the top ${JSON.stringify(layout)}`);
  } else if (!(layout.stages.y < layout.side.y && layout.main.y < layout.side.y)) throw new Error(`${label}: on a phone the side column comes before the main content ${JSON.stringify(layout)}`);
  console.log(`measure ${label}: main ${Math.round(layout.main.w)}x@${Math.round(layout.main.x)},${Math.round(layout.main.y)} side ${Math.round(layout.side.w)}@${Math.round(layout.side.x)},${Math.round(layout.side.y)} stages top ${Math.round(layout.stages.y)}`);
  // The schedule: every period, in date order, with the late one saying how late.
  const schedule = page.getByRole('region', { name: t('Rent schedule', 'جدول الدفعات'), exact: true });
  await schedule.scrollIntoViewIfNeeded();
  if (!(await schedule.getByText(t('Total: 12', 'المجموع: 12')).count())) throw new Error(`${label}: the schedule does not show all 12 dues`);
  const lateChip = schedule.locator('.standard-status-chip__late').first();
  const lateText = (await lateChip.textContent()) || '';
  if (!(lang === 'ar' ? /متأخرة \d+ (أيام|يوماً)|متأخرة يوم/ : /\d+ days? late/).test(lateText)) throw new Error(`${label}: the late due does not say its days late: «${lateText}»`);
  await checkBasics(page, label, width, 1);
  // The schedule's table scrolls inside its card: no row button and no main button leaves the screen (P10.3, F7).
  const outside = await page.evaluate(() => [...document.querySelectorAll('.pm-lease__schedule button, button[data-tone="main"]')]
    .filter((el) => el.getClientRects().length).map((el) => el.getBoundingClientRect())
    .filter((r) => r.left < -1 || r.right > window.innerWidth + 1).length);
  if (outside) throw new Error(`${label}: ${outside} schedule or main buttons are off the screen`);
  // A row button must also be inside its table's own scrolling box, not hidden past its edge (RV-QC-02). The preview has
  // no app side menu, so the check narrows the page to the room the app leaves at 1366 (about 972 px; the record opens
  // inside the workspace, not over the side menu).
  const clipped = await page.evaluate(() => {
    const card = document.getElementById('root');
    if (window.innerWidth >= 1200 && card) card.style.maxWidth = '972px';
    const n = [...document.querySelectorAll('.pm-lease__schedule .standard-data-list__table-scroll button')].filter((el) => {
      const box = el.closest('.standard-data-list__table-scroll').getBoundingClientRect(), r = el.getBoundingClientRect();
      return r.left < box.left - 1 || r.right > box.right + 1;
    }).length;
    if (card) card.style.maxWidth = '';
    return n;
  });
  if (clipped) throw new Error(`${label}: ${clipped} payment buttons are hidden past the schedule table's edge`);
  // UI-P13-2, P13.S5.1: every period is one row of 56–64 px on a computer. Owner decision 8 Dec ("Full width below", an
  // exception to K1 for this schedule only): the schedule runs full width under the two columns. The amounts carry their
  // unit in the column header (P13.S3.3, UI-P13-5). Measured at the room the record has in the app at 1366 (about 972 px
  // beside the side menu), where every row button must also sit inside the table's own box.
  if (!isPhone(width)) {
    const rows = await page.evaluate(() => {
      const columns = document.getElementById('root');
      if (columns) columns.style.maxWidth = '972px';
      const inside = [...document.querySelectorAll('.pm-lease__schedule .standard-data-list__table-scroll button')].filter((el) => {
        const box = el.closest('.standard-data-list__table-scroll').getBoundingClientRect(), r = el.getBoundingClientRect();
        return r.left < box.left - 1 || r.right > box.right + 1;
      }).length;
      const main = Math.round(document.querySelector('.pm-lease__schedule').getBoundingClientRect().width);
      const below = document.querySelector('.pm-lease__columns').getBoundingClientRect().bottom <= document.querySelector('.pm-lease__schedule').getBoundingClientRect().top + 1;
      const scroll = document.querySelector('.pm-lease__schedule .standard-data-list__table-scroll');
      const heights = [...document.querySelectorAll('.pm-lease__schedule .standard-data-list__table-scroll tbody tr')].filter((r) => r.getClientRects().length).map((r) => Math.round(r.getBoundingClientRect().height));
      const sideways = scroll ? scroll.scrollWidth > scroll.clientWidth + 1 : true;
      // UI-P13-1 recheck (owner rule 16): the two columns end near each other, so no wide blank area sits beside the side
      // column and the schedule starts soon after.
      const uneven = Math.round(Math.abs(document.querySelector('.pm-lease__main').getBoundingClientRect().bottom - document.querySelector('.pm-lease__side').getBoundingClientRect().bottom));
      const result = { uneven, below, heights, sideways, inside, main, heads: [...document.querySelectorAll('.pm-lease__schedule th')].map((th) => th.textContent) };
      if (columns) columns.style.maxWidth = '';
      return result;
    });
    if (rows.main > 972) throw new Error(`${label}: the measure did not narrow the record to the app's width at 1366 (${rows.main} px)`);
    if (!rows.below) throw new Error(`${label}: the schedule is not full width below the two columns`);
    if (rows.uneven > 200) throw new Error(`${label}: the main and side columns end ${rows.uneven} px apart at the app's width at 1366 (a blank area beside the taller one)`);
    if (rows.inside) throw new Error(`${label}: ${rows.inside} payment buttons are past the schedule table's edge at the app's width at 1366`);
    if (rows.sideways) throw new Error(`${label}: the schedule's table scrolls sideways at the app's width at 1366`);
    if (!rows.heights.length) throw new Error(`${label}: the schedule shows no rows to measure`);
    const off = rows.heights.filter((h) => h < 56 || h > 64);
    if (off.length) throw new Error(`${label}: schedule rows are not 56–64 px: ${JSON.stringify(rows.heights)}`);
    if (!rows.heads.some((h) => h.includes(t('Amount (SAR)', 'المبلغ (ر.س)')))) throw new Error(`${label}: the amount column does not carry its unit: ${JSON.stringify(rows.heads)}`);
    const unitInCells = await page.evaluate(() => [...document.querySelectorAll('.pm-lease__schedule td')].filter((td) => /ريال|ر\.س|SAR/.test(td.textContent)).length);
    if (unitInCells) throw new Error(`${label}: ${unitInCells} schedule cells repeat the currency`);
    console.log(`measure ${label}: columns end ${rows.uneven} px apart; schedule ${rows.main} px; schedule row heights ${Math.min(...rows.heights)}–${Math.max(...rows.heights)} px over ${rows.heights.length} rows`);
  }
  // Record links are never underlined (B1.2, owner 6 Dec); on the lease record nothing that opens another record is plain
  // words: each is a quiet button with its visible fill (owner rule 8, UI-P13-9).
  const underlined = await page.evaluate(() => [...document.querySelectorAll('.pm-record-link, .pm-lease a')].filter((el) => getComputedStyle(el).textDecorationLine.includes('underline')).length);
  if (underlined) throw new Error(`${label}: ${underlined} record links are underlined`);
  // (A whole row or card of the shared DataList that opens its record is the list's own piece, not a plain link.)
  const plainOpeners = await page.evaluate(() => [...document.querySelectorAll('.pm-lease .pm-record-link, .pm-lease a[href]')].filter((a) => !a.closest('.standard-data-list')).map((a) => a.className + ':' + a.textContent.slice(0, 40)));
  if (plainOpeners.length) throw new Error(`${label}: record links on the lease are plain text, not quiet buttons: ${JSON.stringify(plainOpeners)}`);
  // On a running lease the one main button is recording a payment, never ending the lease.
  const mainText = (await page.locator('button[data-tone="main"]:visible').first().textContent()) || '';
  if (!mainText.includes(t('Record payment', 'تسجيل دفعة'))) throw new Error(`${label}: the main button is «${mainText}», expected Record payment`);
  if (await page.locator('.standard-task-page__header button[data-tone="danger"]').count()) throw new Error(`${label}: a red ending button sits in the header (P1.3)`);
  // Record payment opens the Rent section's own receipt task, then closes back to the lease.
  await schedule.getByRole('button', { name: t('Record payment', 'تسجيل دفعة'), exact: true }).first().click();
  await page.locator('.standard-overlay__surface:visible, [role="dialog"]:visible').first().waitFor({ state: 'visible', timeout: 5000 });
  console.log(`ok PM-LEASE-ACTIVE ${label}`);
}

/** A draft lease: draft is current, the rest wait, and the schedule waits for approval. */
async function checkDraftLease(page, origin, width, lang) {
  const t = words(lang), label = `pm-lease-draft-${width}-${lang}`;
  await open(page, origin, width, `view=lease&id=ld&lang=${lang}`);
  await ready(page);
  if (await page.locator('.standard-stage-strip__step').count() !== 5) throw new Error(`${label}: expected 5 stages`);
  const current = await page.locator('.standard-stage-strip__step--current').textContent();
  if (!current.includes(t('Draft', 'مسودة'))) throw new Error(`${label}: current stage is not Draft`);
  // P13.S4.5 (UI-P13-6): what is not there yet is one quiet line each, not an empty card.
  for (const line of [t('Rent schedule: it appears once the lease is approved.', 'جدول الدفعات: يظهر بعد اعتماد العقد.'), t('Current version: there is no approved version yet.', 'النسخة الحالية: لا توجد نسخة معتمدة بعد.')]) {
    const empty = page.locator('.standard-empty-line').filter({ hasText: line });
    if ((await empty.count()) !== 1) throw new Error(`${label}: «${line}» is not one quiet line`);
  }
  if (await page.getByRole('region', { name: t('Rent schedule', 'جدول الدفعات'), exact: true }).count()) throw new Error(`${label}: an empty schedule card shows on a draft`);
  await checkBasics(page, label, width, 1);
  console.log(`ok PM-LEASE-DRAFT ${label}`);
  // A lease waiting for approval, seen without the approval key: the long reason wraps; the stage's facts stay readable (RV-QC-01).
  await open(page, origin, width, `view=lease&id=lw&deny=pm.leases.approve&lang=${lang}`);
  await ready(page);
  const facts = await page.locator('.standard-stage-strip__step--current .standard-stage-strip__status').boundingBox();
  if (!facts || facts.width < 150 || facts.height > 80) throw new Error(`${label}: the waiting stage's facts are squeezed (${JSON.stringify(facts)})`);
  // P13.S4.6: the stages are one compact box in the side column, a row per stage, so the current stage's height is its
  // commands stacked, not a squeezed column. What RV-QC-01 guards is the squeeze itself: every reason under a command of
  // the waiting stage keeps a readable width and at most three lines.
  const reasons = await page.locator('.standard-stage-strip__step--current .standard-button__reason').evaluateAll((elements) => elements
    .map((element) => ({ width: element.getBoundingClientRect().width, lines: Math.round(element.getBoundingClientRect().height / (parseFloat(getComputedStyle(element).lineHeight) || 22)) })));
  if (!reasons.length) throw new Error(`${label}: the waiting stage shows no reason`);
  // A reason that fits on one line is as wide as its words, so a short one is narrow without being squeezed (GitHub's
  // fonts draw two at 135 px, one line each); a squeezed reason is one that wraps while under 150 px, or runs past three lines.
  const squeezed = reasons.filter((r) => (r.lines > 1 && r.width < 150) || r.lines > 3);
  if (squeezed.length) throw new Error(`${label}: the waiting stage's reasons are squeezed ${JSON.stringify(squeezed)}`);
  await checkBasics(page, `${label}-waiting`, width, 0);
}

/** Change 6: the role tabs follow the person's roles and permissions and survive a reload. */
async function checkPerson(page, origin, width, lang) {
  const t = words(lang), label = `pm-lease-person-${width}-${lang}`;
  await open(page, origin, width, `view=person&id=pt&lang=${lang}`);
  await ready(page);
  const tabs = page.getByRole('tablist', { name: t('Person pages', 'صفحات الشخص') }).getByRole('tab');
  if (await tabs.count() !== 2) throw new Error(`${label}: a tenant should have Person and As tenant tabs, found ${await tabs.count()}`);
  await page.getByRole('tab', { name: t('As tenant', 'كمستأجر'), exact: true }).click();
  await ready(page);
  if (new URL(page.url()).searchParams.get('pm-people-x-role') !== 'tenant') throw new Error(`${label}: the tenant tab is not in the address`);
  const lease = page.getByRole('link', { name: /L-SYN-1/ }).first();
  if (!((await lease.getAttribute('href')) || '').includes('pm-leasing-x-record=la')) throw new Error(`${label}: the lease name is not a link to the lease`);
  await checkBasics(page, `${label}-tenant`, width, 1);
  await page.reload({ waitUntil: 'networkidle' });
  await ready(page);
  if (await page.getByRole('tab', { name: t('As tenant', 'كمستأجر'), exact: true }).getAttribute('aria-selected') !== 'true') throw new Error(`${label}: the tenant tab did not survive a reload`);
  // Someone with both roles sees both pages; the owner page links to the owner's balances in Finance.
  await open(page, origin, width, `view=person&id=pb&lang=${lang}&role=owner`);
  await ready(page);
  if (await page.getByRole('tablist', { name: t('Person pages', 'صفحات الشخص') }).getByRole('tab').count() !== 3) throw new Error(`${label}: owner and tenant should have three tabs`);
  // Owner rule 8 / UI-P13-9: the way to the owner's balances is a real (secondary) button in the payouts card head.
  const balances = page.getByRole('button', { name: t('Owner balances in Finance', 'أرصدة الملاك في المالية'), exact: true });
  if (!(await balances.count())) throw new Error(`${label}: owner page has no way to owner balances`);
  await checkBasics(page, `${label}-owner`, width, 1);
  // In the app at 1366 the page has about 972 px beside the side menu: the owner's tables fit it whole, no column hidden
  // past a table's edge (coordinator, 8 Dec).
  if (!isPhone(width)) {
    const hidden = await page.evaluate(() => new Promise((done) => { const root = document.getElementById('root'); root.style.maxWidth = '972px';
      requestAnimationFrame(() => requestAnimationFrame(() => { const out = [...document.querySelectorAll('.standard-data-list__table-scroll')].filter((sc) => sc.scrollWidth > sc.clientWidth + 1).map((sc) => `${sc.scrollWidth}/${sc.clientWidth}`); root.style.maxWidth = ''; done(out); })); }));
    if (hidden.length) throw new Error(`${label}: owner tables scroll sideways at the app's width: ${JSON.stringify(hidden)}`);
  }
  // It opens the same place the link did: Finance's owner balances on this owner.
  await balances.first().click();
  await page.waitForFunction(() => { const at = new URL(document.body.dataset.previewLocation || '/', 'http://x'); return at.pathname.endsWith('/finance') && at.searchParams.get('pm-finance-view') === 'owners' && at.searchParams.get('pm-finance-x-record') === 'pb'; });
  // Without the tenant page permission the tab is not offered.
  await open(page, origin, width, `view=person&id=pb&lang=${lang}&deny=pm.parties.tenant_page`);
  await ready(page);
  if (await page.getByRole('tab', { name: t('As tenant', 'كمستأجر'), exact: true }).count()) throw new Error(`${label}: the tenant tab shows without its permission`);
  console.log(`ok PM-LEASE-PERSON ${label}`);
}

/** Change 7: four steps from a vacant unit, the request sent exactly once, and a unit that is not vacant refused. */
async function checkVacant(page, origin, width, lang) {
  const t = words(lang), label = `pm-lease-vacant-${width}-${lang}`;
  const main = () => page.locator('button[data-tone="main"]:visible');
  await open(page, origin, width, `view=vacant&unit=u2&lang=${lang}`);
  await ready(page);
  await checkBasics(page, `${label}-1`, width, 1);
  await main().click();
  if (await main().getAttribute('aria-disabled') !== 'true' && !(await page.getByText(t('Choose the tenant.', 'اختر المستأجر.')).count())) throw new Error(`${label}: Next does not wait for the tenant`);
  await page.locator('.standard-search-picker__trigger, button:has-text("' + t('Search with at least two characters', 'ابحث بحرفين على الأقل') + '")').first().click();
  await page.getByRole('combobox').fill('SY');
  await page.getByRole('option', { name: /مستأجر تجريبي SYNTHETIC/ }).click();
  await checkBasics(page, `${label}-2`, width, 1);
  await main().click();
  const endText = await page.getByText(new RegExp(t('Ends', 'ينتهي') + ':')).first().textContent();
  if (!/2027/.test(endText)) throw new Error(`${label}: the end day is not shown: ${endText}`);
  await checkBasics(page, `${label}-3`, width, 1);
  await main().click();
  await checkBasics(page, `${label}-4`, width, 1);
  await main().click();
  await page.getByText(t('The leasing request is sent', 'أُرسل طلب التأجير')).waitFor({ state: 'visible', timeout: 5000 });
  if (!(await page.getByRole('button', { name: t('Open leasing applications', 'فتح طلبات التأجير'), exact: true }).count())) throw new Error(`${label}: the sent page does not say where its button goes`);
  const sent = await calls(page, 'requestFromUnit');
  if (sent.length !== 1) throw new Error(`${label}: expected the request sent once, sent ${sent.length}`);
  const payload = sent[0].args[0];
  if (payload.pm_unit_id !== 'u2' || payload.party_id !== 'pt' || payload.annual_rent !== '90000' || payload.payment_cycle !== 'quarterly' || payload.months !== '12') throw new Error(`${label}: wrong request ${JSON.stringify(payload)}`);
  await checkBasics(page, `${label}-sent`, width, 1);
  // A unit that is not vacant cannot start a request.
  await open(page, origin, width, `view=vacant&unit=u3&lang=${lang}`);
  await ready(page);
  if (!(await page.getByRole('alert').filter({ hasText: t('The unit is not vacant', 'الوحدة ليست شاغرة') }).count())) throw new Error(`${label}: a unit that is not vacant is not refused`);
  if (await main().getAttribute('aria-disabled') !== 'true') throw new Error(`${label}: Next is usable on a unit that is not vacant`);
  if (await page.getByRole('textbox', { name: t('Yearly rent', 'الإيجار السنوي') }).count()) throw new Error(`${label}: rent fields shown for a unit that cannot start a request`);
  if (!(await page.getByRole('button', { name: t('Choose a vacant unit', 'اختيار وحدة شاغرة'), exact: true }).count())) throw new Error(`${label}: no way to choose a vacant unit instead`);
  // An unknown or hidden unit opens the same form with no unit chosen; choosing a vacant unit goes on with it.
  await open(page, origin, width, `view=vacant&unit=zz&lang=${lang}`);
  await ready(page);
  await page.getByText(t('The unit asked for could not be opened', 'تعذر فتح الوحدة المطلوبة'), { exact: false }).waitFor({ state: 'visible', timeout: 5000 });
  if (await main().getAttribute('aria-disabled') !== 'true') throw new Error(`${label}: Next is usable with no unit chosen`);
  await checkBasics(page, `${label}-no-unit`, width, 1);
  await page.locator('button:has-text("' + t('Search by unit or building', 'ابحث برقم الوحدة أو المبنى') + '")').first().click();
  await page.getByRole('combobox').fill('102');
  await page.getByRole('option', { name: /102/ }).click();
  await main().click();
  await ready(page);
  if (!(await page.getByRole('link', { name: /برج تجريبي · 102/ }).count())) throw new Error(`${label}: the chosen unit did not open the form`);
  console.log(`ok PM-LEASE-VACANT ${label}`);
}

/**
 * P13.K4: the wizard's step back sits beside the main button, in the save bar on a computer and as a visible button in
 * the bottom bar on a phone (TaskPage's secondary button on a form page), one tap away, never inside «إجراءات أخرى».
 */
async function stepBack(page, width, name, step) {
  if (!isPhone(width)) {
    await page.locator('.standard-task-page__save-bar').getByRole('button', { name }).click();
  } else {
    const bar = page.locator('.standard-frame__bottom');
    if (await bar.getByRole('button', { name: /^(إجراءات أخرى|More actions)$/ }).count()) {
      await bar.getByRole('button', { name: /^(إجراءات أخرى|More actions)$/ }).click();
      const inMenu = await page.getByRole('menuitem', { name }).count();
      await page.keyboard.press('Escape');
      if (inMenu) throw new Error(`the step back ${name} is inside «إجراءات أخرى» on a phone, not a visible button`);
    }
    await bar.getByRole('button', { name }).click();
  }
  // The step row marks the step it went back to.
  await page.locator('.standard-task-page__steps [aria-current="step"]').filter({ hasText: step }).waitFor();
}

/** The states: failed, loading, empty, no access and rent switched off. */
/** One-task lease creation (owner, 6 Dec 2026): tenant, building, unit, details, review; created once, approved in the same save. */
async function checkCreate(page, origin, width, lang) {
  const t = words(lang), label = `pm-lease-create-${width}-${lang}`;
  const main = () => page.locator('button[data-tone="main"]:visible');
  await open(page, origin, width, `view=create&lang=${lang}`);
  await ready(page);
  await checkBasics(page, `${label}-tenant`, width, 1);
  if (await main().getAttribute('aria-disabled') !== 'true') throw new Error(`${label}: Next does not wait for the tenant`);
  await page.locator('[data-picker-trigger]:visible').first().click();
  await page.getByRole('combobox').fill('SY');
  await page.getByRole('option', { name: /مستأجر تجريبي SYNTHETIC/ }).waitFor();
  if (!(await page.getByRole('button', { name: new RegExp(t('Add', 'إضافة') + '.*SY') }).count())) throw new Error(`${label}: no way to add a tenant in place`);
  await page.getByRole('option', { name: /مستأجر تجريبي SYNTHETIC/ }).click();
  await main().click();
  await checkBasics(page, `${label}-building`, width, 1);
  await page.locator('[data-picker-trigger]:visible').first().click();
  const full = page.getByRole('option', { name: new RegExp(t('Full block', 'مبنى ممتلئ')) });
  if (await full.count() && await full.first().isEnabled()) throw new Error(`${label}: a building with no available unit can be chosen`);
  await page.getByRole('option', { name: new RegExp(t('SYNTHETIC Tower', 'برج تجريبي')) }).first().click();
  await main().click();
  await page.locator('[data-picker-trigger]:visible').first().waitFor();
  await page.locator('[data-picker-trigger]:visible').first().click();
  if (await page.getByRole('option', { name: /103/ }).count()) throw new Error(`${label}: a unit that is not available is offered`);
  await page.getByRole('option', { name: /102/ }).first().click();
  await checkBasics(page, `${label}-unit`, width, 1);
  await main().click();
  await page.getByText(new RegExp(t('Each payment', 'كل دفعة'))).first().waitFor();
  const endText = await page.getByText(new RegExp(t('Ends', 'ينتهي') + ':')).first().textContent();
  if (!/2027/.test(endText)) throw new Error(`${label}: the end day is not shown: ${endText}`);
  await checkBasics(page, `${label}-details`, width, 1);
  // P13.K4: the five steps stay, as one compact row naming the step on screen.
  const stepRow = page.locator('.standard-task-page__steps');
  if (await stepRow.locator('li').count() !== 5) throw new Error(`${label}: the step row does not list the five steps`);
  if (!new RegExp(t('Details', 'التفاصيل')).test(await stepRow.locator('[aria-current="step"]').textContent())) throw new Error(`${label}: the step row does not mark the details step`);
  if (!isPhone(width)) {
    // The save bar holds the main button and the named step back side by side (pm-rules UI-2/BW-1).
    const bar = page.locator('.standard-task-page__save-bar');
    if (await bar.locator('button[data-tone="main"]').count() !== 1 || !(await bar.getByRole('button', { name: new RegExp(t('Back to: Unit', 'رجوع إلى: الوحدة')) }).count())) throw new Error(`${label}: the save bar does not hold Next and the step back`);
  }
  // Back is a step back that keeps what was chosen, not a close (UI-R1-01); the header still closes.
  await stepBack(page, width, new RegExp(t('Back to: Unit', 'رجوع إلى: الوحدة')), t('Unit', 'الوحدة'));
  await page.locator('[data-picker-trigger]:visible').first().waitFor();
  if (!/102/.test(await page.locator('[data-picker-trigger]:visible').first().textContent())) throw new Error(`${label}: Back lost the chosen unit`);
  if ((await calls(page, 'close')).length) throw new Error(`${label}: Back closed the task`);
  await main().click();
  await page.getByText(new RegExp(t('Each payment', 'كل دفعة'))).first().waitFor();
  await main().click();
  await checkBasics(page, `${label}-review`, width, 1);
  await main().click();
  await page.waitForFunction(() => window.pmLeaseCalls.some((c) => c.name === 'openLease'), null, { timeout: 5000 });
  const sent = await calls(page, 'createLease');
  if (sent.length !== 1) throw new Error(`${label}: expected one create, sent ${sent.length}`);
  const p = sent[0].args[0];
  if (p.pm_unit_id !== 'u2' || p.party_id !== 'pt' || p.annual_rent !== '90000' || p.payment_cycle !== 'quarterly' || !/^2027-/.test(p.ends_on)) throw new Error(`${label}: wrong lease ${JSON.stringify(p)}`);
  if ((await calls(page, 'leasingAction')).length || (await calls(page, 'requestFromUnit')).length) throw new Error(`${label}: an enquiry or application was made`);
  if ((await calls(page, 'openLease'))[0]?.args[0] !== 'new-1') throw new Error(`${label}: the new lease record does not open`);
  // From a vacant unit, with the reply lost and no approval key: three steps, saved once, waiting for approval.
  await open(page, origin, width, `view=create&unit=u2&lost=1&deny=pm.leases.approve&lang=${lang}`);
  await ready(page);
  await page.locator('[data-picker-trigger]:visible').first().click();
  await page.getByRole('combobox').fill('SY');
  await page.getByRole('option', { name: /مستأجر تجريبي SYNTHETIC/ }).click();
  for (let i = 0; i < 3; i++) await main().click();
  await page.waitForFunction(() => window.pmLeaseCalls.some((c) => c.name === 'openLease'), null, { timeout: 5000 });
  if ((await calls(page, 'createLease')).length !== 1) throw new Error(`${label}: a lost reply sent the lease twice`);
  if ((await calls(page, 'openLease'))[0]?.args[0] !== 'new-1') throw new Error(`${label}: the lease saved before the lost reply does not open`);
  // Without the key the task says so.
  await open(page, origin, width, `view=create&deny=pm.leasing.create_lease&fail=options&lang=${lang}`);
  await page.waitForTimeout(300);
  await checkBasics(page, `${label}-failed`, width, 0);
  console.log(`ok PM-LEASE-CREATE-1 ${width}-${lang}: tenant (add in place), building with counts, available units only, details with end day and payment, created once and its record opened; from a unit, a lost reply saved once and the same lease opened`);
}

/**
 * PM-LEASE-MOVEOUT-1: move-out in one task (migration 20261208660000). From an active lease, «تسليم الوحدة» opens one task
 * whose steps are only those still to do: the end day and reason (the kind said in a line), the keys back, the move-out
 * inspection (one damaged item sent to maintenance with a deduction and a photo), the deposit with its refund, a review
 * and one save; the outcome then returns to the lease, read again. A resumed lease (terminated, moved out) shows only the
 * inspection and the deposit, names what is already done, and a lost reply retried with the same key repeats nothing.
 */
async function checkMoveOut(page, origin, width, lang) {
  const t = words(lang), label = `pm-lease-moveout-${width}-${lang}`;
  const main = () => page.locator('button[data-tone="main"]:visible');
  // The current stage's «تسليم الوحدة»; later stages show it grey with what they wait for.
  const handBack = () => page.locator('.standard-stage-strip__step--current').getByRole('button', { name: t('Hand back the unit', 'تسليم الوحدة'), exact: true }).filter({ visible: true });
  const steps = page.locator('.standard-task-page__steps li');
  const at = (name) => page.locator('.standard-task-page__steps [aria-current="step"]').filter({ hasText: name }).waitFor({ timeout: 5000 });
  const condition = async (item, value) => page.getByRole('radiogroup', { name: `${t('Condition', 'الحالة')} · ${item}`, exact: true }).getByRole('radio', { name: value, exact: true }).click();
  await open(page, origin, width, `view=lease&id=la&lang=${lang}`);
  await ready(page);
  if ((await handBack().count()) !== 1) throw new Error(`${label}: the active lease does not offer «${t('Hand back the unit', 'تسليم الوحدة')}» once`);
  // Round 1, fix 8: «تسليم الوحدة» is the stage command; the single-step end is under «إجراءات أخرى».
  const endWord = t('End the lease', 'انتهاء العقد');
  if (await page.locator('.standard-stage-strip').getByRole('button', { name: endWord, exact: true }).count()) throw new Error(`${label}: the single-step end is still on the stages`);
  await page.getByRole('button', { name: t('More actions', 'إجراءات أخرى'), exact: true }).filter({ visible: true }).first().click();
  if (!(await page.getByRole('menuitem', { name: endWord, exact: true }).filter({ visible: true }).count())) throw new Error(`${label}: «${endWord}» is not under More actions`);
  await page.keyboard.press('Escape');
  await handBack().click();
  await steps.first().waitFor({ timeout: 5000 });
  const names = await steps.allTextContents();
  if (names.length !== 5) throw new Error(`${label}: expected end, keys, inspection, deposit and review, found ${JSON.stringify(names)}`);
  // 1. End: the day defaults to today; the kind is said in a line; the reason is required.
  if (await main().getAttribute('aria-disabled') !== 'true') throw new Error(`${label}: Next does not wait for the reason`);
  await page.getByText(t('Early termination', 'إنهاء مبكر'), { exact: false }).first().waitFor({ timeout: 5000 });
  await page.getByRole('textbox', { name: new RegExp(t('Reason', 'السبب')) }).first().fill('SYNTHETIC leaving early');
  await checkBasics(page, `${label}-end`, width, 1);
  await main().click();
  // 2. Keys back. UI-MO-16: focus moved to the new step's card title.
  await at(t('Keys', 'المفاتيح'));
  await page.waitForFunction((name) => document.activeElement?.tagName === 'H2' && document.activeElement.textContent?.trim() === name, t('Keys', 'المفاتيح'), { timeout: 5000 })
    .catch(async () => { throw new Error(`${label}: focus did not move to the keys card title (on ${await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 120))})`); });
  await page.getByText(t('We have the keys back', 'استلمنا المفاتيح'), { exact: true }).click();
  await page.getByRole('textbox', { name: new RegExp(t('Number of keys', 'عدد المفاتيح')) }).fill('2');
  await checkBasics(page, `${label}-keys`, width, 1);
  await main().click();
  // 3. Inspection: the kitchen is damaged, sent to maintenance with a deduction and its photo; the meter has its reading.
  await at(t('Inspection', 'الفحص'));
  const kitchen = t('Kitchen', 'المطبخ'), meter = t('Electricity meter', 'عداد الكهرباء');
  await condition(t('Doors and locks', 'الأبواب والأقفال'), t('Good', 'جيدة'));
  await condition(meter, t('Good', 'جيدة'));
  await page.getByRole('textbox', { name: `${t('Reading', 'القراءة')} · ${meter}` }).fill('04512');
  await condition(kitchen, t('Damaged', 'متضررة'));
  const kitchenRow = page.getByRole('region', { name: kitchen, exact: true });
  // UI-MO-13/14: a required photo is said in words; the note waits behind a quiet button.
  await kitchenRow.locator('.pm-move-out__need').getByText(t('Photo required', 'صورة مطلوبة'), { exact: true }).waitFor({ timeout: 5000 });
  if (await kitchenRow.getByRole('textbox', { name: new RegExp(`^${t('Note', 'ملاحظة')} · `) }).count()) throw new Error(`${label}: the item note is open before it is asked for`);
  await kitchenRow.getByRole('button', { name: `${t('Add a note: ', 'إضافة ملاحظة: ')}${kitchen}`, exact: true }).click();
  await kitchenRow.getByRole('textbox', { name: new RegExp(`^${t('Note', 'ملاحظة')} · `) }).fill('SYNTHETIC cupboard door broken');
  await kitchenRow.getByText(t('Send to maintenance', 'إرسال للصيانة'), { exact: true }).click();
  const title = await kitchenRow.getByRole('textbox', { name: new RegExp(t('Repair title', 'عنوان طلب الصيانة')) }).inputValue();
  if (!title.includes(kitchen)) throw new Error(`${label}: the repair title does not default to the item: «${title}»`);
  await kitchenRow.getByRole('textbox', { name: new RegExp(t('Kept from the deposit', 'خصم من التأمين')) }).fill('1200');
  await kitchenRow.locator('input[type="file"]').first().setInputFiles({ name: 'kitchen.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('SYNTHETIC') });
  await kitchenRow.getByText('kitchen.jpg').first().waitFor({ timeout: 5000 });
  await page.waitForFunction(() => !document.querySelector('.standard-upload-progress, [role="progressbar"]'), null, { timeout: 5000 }).catch(() => undefined);
  const repairOutcome = page.getByRole('radiogroup', { name: t('What the unit needs next', 'ما تحتاجه الوحدة بعد الفحص'), exact: true }).getByRole('radio', { name: t('Needs repair', 'تحتاج صيانة'), exact: true });
  if (await repairOutcome.getAttribute('aria-checked') !== 'true') throw new Error(`${label}: the outcome is not suggested as repair when an item goes to maintenance`);
  // BW-MO-4: while an item goes to maintenance, Ready and Cleaning are shut, with the reason in a line.
  const outcomes = page.getByRole('radiogroup', { name: t('What the unit needs next', 'ما تحتاجه الوحدة بعد الفحص'), exact: true });
  for (const name of [t('Ready to let', 'جاهزة للتأجير'), t('Needs cleaning', 'تحتاج تنظيفاً')]) if (!(await outcomes.getByRole('radio', { name, exact: true }).isDisabled())) throw new Error(`${label}: «${name}» is open while an item goes to maintenance`);
  await page.getByText(t('Ready and Cleaning open when nothing is sent', '«جاهزة» و«تنظيف» تُتاح حين لا يُرسل شيء'), { exact: false }).first().waitFor({ timeout: 5000 });
  await checkBasics(page, `${label}-inspection`, width, 1);
  if (await main().getAttribute('aria-disabled') === 'true') throw new Error(`${label}: the inspection still waits: ${await page.locator('.standard-button__reason').allTextContents()}`);
  await main().click();
  // 4. Deposit: held 5,000, the kitchen's 1,200 kept with its photo, 3,800 back; approval stays on Collections.
  await at(t('Deposit', 'التأمين'));
  for (const value of ['5,000', '1,200', '3,800']) if (!(await page.locator('.pm-move-out__sums').getByText(new RegExp(value)).count())) throw new Error(`${label}: the deposit does not show ${value}`);
  await page.getByText(t('Approval and payment stay with a second person in Collections.', 'الاعتماد والدفع يبقيان لشخص آخر في التحصيل.')).waitFor();
  await checkBasics(page, `${label}-deposit`, width, 1);
  await main().click();
  // 5. Review, then one save.
  await at(t('Review', 'المراجعة'));
  await checkBasics(page, `${label}-review`, width, 1);
  if (!(await main().textContent()).includes(t('Hand back the unit', 'تسليم الوحدة'))) throw new Error(`${label}: the save is not «${t('Hand back the unit', 'تسليم الوحدة')}»`);
  await main().click();
  await page.getByText(t('The unit is handed back', 'سُلّمت الوحدة'), { exact: true }).waitFor({ timeout: 5000 });
  const sent = await calls(page, 'moveOut');
  if (sent.length !== 1) throw new Error(`${label}: expected one save, sent ${sent.length}`);
  const p = sent[0].args[0];
  if (p.end?.kind !== 'terminate' || p.end.reason !== 'SYNTHETIC leaving early' || !p.keys?.returned || p.keys.count !== 2) throw new Error(`${label}: wrong end or keys ${JSON.stringify(p)}`);
  if (p.inspection?.results?.kitchen?.note !== 'SYNTHETIC cupboard door broken') throw new Error(`${label}: the item note was not sent ${JSON.stringify(p.inspection?.results)}`);
  if (p.inspection?.outcome !== 'repair' || p.inspection.repairs?.[0]?.item_key !== 'kitchen' || p.inspection.photos?.[0]?.item_key !== 'kitchen' || p.inspection.results?.meter?.reading !== '04512') throw new Error(`${label}: wrong inspection ${JSON.stringify(p.inspection)}`);
  const d = p.deposit?.deductions?.[0];
  if (!d || d.item_key !== 'kitchen' || d.amount !== '1200' || !d.evidence?.length) throw new Error(`${label}: wrong deposit ${JSON.stringify(p.deposit)}`);
  if (!(await page.getByText(new RegExp(t('repair request\\(s\\) opened', 'فُتح 1 طلب صيانة'))).count())) throw new Error(`${label}: the outcome does not name the repair opened`);
  if (!(await page.getByRole('button', { name: `${t('Open the repair: ', 'فتح طلب الصيانة: ')}${kitchen}`, exact: true }).count())) throw new Error(`${label}: the outcome does not open the repair by its item`);
  if (!(await page.getByText(new RegExp(t('waiting for a second person', 'تنتظر اعتماد شخص آخر'))).count())) throw new Error(`${label}: the outcome does not say the deposit waits for approval`);
  await checkBasics(page, `${label}-outcome`, width, 1);
  const reads = (await calls(page, 'lease')).length;
  await main().click();
  await page.waitForFunction((n) => window.pmLeaseCalls.filter((c) => c.name === 'lease').length > n, reads, { timeout: 5000 });
  await ready(page);
  await page.locator('.standard-stage-strip').waitFor({ timeout: 5000 });
  if (await handBack().count()) throw new Error(`${label}: the lease still offers the move-out after it was done`);
  // A resumed move-out: ended and moved out, so only the inspection and the deposit; a lost reply retried repeats nothing.
  await open(page, origin, width, `view=lease&id=lm&lost=1&lang=${lang}`);
  await ready(page);
  if (await handBack().getAttribute('data-tone') !== 'main') throw new Error(`${label}-resumed: «${t('Hand back the unit', 'تسليم الوحدة')}» is not the ended lease's main command`);
  await handBack().click();
  await steps.first().waitFor({ timeout: 5000 });
  const resumed = await steps.allTextContents();
  if (resumed.length !== 3 || !resumed[0].includes(t('Inspection', 'الفحص')) || !resumed[1].includes(t('Deposit', 'التأمين'))) throw new Error(`${label}-resumed: expected inspection, deposit and review, found ${JSON.stringify(resumed)}`);
  await page.getByText(new RegExp(t('Already done', 'تم مسبقاً'))).first().waitFor();
  await condition(t('Doors and locks', 'الأبواب والأقفال'), t('Good', 'جيدة'));
  await condition(kitchen, t('Not applicable', 'لا ينطبق'));
  await condition(meter, t('Good', 'جيدة'));
  await page.getByRole('textbox', { name: `${t('Reading', 'القراءة')} · ${meter}` }).fill('7');
  await checkBasics(page, `${label}-resumed-inspection`, width, 1);
  await main().click();
  await at(t('Deposit', 'التأمين'));
  if (!(await page.locator('.pm-move-out__sums').getByText(/5,000/).count())) throw new Error(`${label}-resumed: the whole deposit is not refunded with no deduction`);
  await main().click();
  await at(t('Review', 'المراجعة'));
  await main().click();
  await page.locator('.standard-failure-in-view').first().waitFor({ timeout: 5000 });
  await checkBasics(page, `${label}-resumed-failed`, width, 1);
  await page.locator('.standard-failure-in-view').getByRole('button', { name: t('Try again', 'إعادة المحاولة') }).click();
  await page.getByText(t('This move-out was already saved; nothing was repeated.', 'كان هذا التسليم محفوظاً من قبل؛ لم يتكرر شيء.')).waitFor({ timeout: 5000 });
  const again = await calls(page, 'moveOut');
  if (again.length !== 2 || again[0].args[0].request_key !== again[1].args[0].request_key) throw new Error(`${label}-resumed: the retry did not reuse the request key`);
  if (again[0].args[0].end || again[0].args[0].keys) throw new Error(`${label}-resumed: steps already done were sent again`);
  await checkMoveOutPartial(page, origin, width, lang);
  console.log(`ok PM-LEASE-MOVEOUT-1 ${width}-${lang}: from an active lease, end (kind in a line), keys, inspection with a damaged item sent to maintenance with a deduction and photo, deposit refund 3,800, saved once, outcome, back to the lease; resumed lease shows only inspection and deposit, a lost reply retried repeats nothing`);
}

/**
 * PM-LEASE-MOVEIN-1: move-in in one task (migration 20261208680000). On an approved lease with its Ejar number,
 * «استلام الوحدة» is the main command and the single start, move-in inspection and move-in steps are under «إجراءات أخرى».
 * The task's steps are start, the move-in inspection (conditions, a required photo, a meter reading), the keys and a
 * review, saved once; what is still unpaid is shown read only with a way to Collections and never blocks. A person
 * holding only the start saves it with «حفظ ما يخصّك» and is told who finishes, each step with its permission; a lost reply
 * retried with the same key repeats nothing. Round 1: the inspector records the key count; the review shows the readings
 * and notes; the money note shows on the first step and the review only; a renewal says so on the keys step; a later stage
 * shows «استلام الوحدة» greyed. On the lease page «استلام الوحدة» is greyed with its reason when there is no Ejar number
 * (typing it is main beside it) or the start is more than 30 days away. Inside the task a missing Ejar number points to
 * typing it (or says who does), and after it is typed the task opens again where it was; another tenant still in the unit
 * names that lease (one tap away when this person may open it) and only the start is saved.
 */
async function checkMoveIn(page, origin, width, lang) {
  const t = words(lang), label = `pm-lease-movein-${width}-${lang}`, title = t('Receive the unit', 'استلام الوحدة');
  const main = () => page.locator('button[data-tone="main"]:visible');
  const receive = () => page.locator('.standard-stage-strip__step--current').getByRole('button', { name: title, exact: true }).filter({ visible: true });
  const steps = page.locator('.standard-task-page__steps li');
  const at = (name) => page.locator('.standard-task-page__steps [aria-current="step"]').filter({ hasText: name }).waitFor({ timeout: 5000 });
  const condition = async (item, value) => page.getByRole('radiogroup', { name: `${t('Condition', 'الحالة')} · ${item}`, exact: true }).getByRole('radio', { name: value, exact: true }).click();
  const kitchen = t('Kitchen', 'المطبخ'), meter = t('Electricity meter', 'عداد الكهرباء'), doors = t('Doors and locks', 'الأبواب والأقفال');
  // 1. The whole move-in, with money due shown and never blocking.
  await open(page, origin, width, `view=lease&id=le&due=1&continues=1&lang=${lang}`);
  await ready(page);
  if ((await receive().count()) !== 1 || (await receive().getAttribute('data-tone')) !== 'main') throw new Error(`${label}: «${title}» is not the approved lease's main command`);
  // RV-MI-3: the later «ساري» stage shows «استلام الوحدة» greyed with what it waits for (constant view).
  const laterReceive = page.locator('.standard-stage-strip__step').nth(2).getByRole('button', { name: title, exact: true });
  if ((await laterReceive.count()) !== 1 || !(await laterReceive.isDisabled())) throw new Error(`${label}: a later stage does not show «${title}» greyed (${await laterReceive.count()})`);
  await page.locator('.standard-stage-strip').getByText(t('Received at the stage above.', 'يُستلم من المرحلة السابقة أعلاه.'), { exact: true }).first().waitFor({ timeout: 5000 });
  const startWord = t('Start the lease', 'بدء العقد');
  if (await page.locator('.standard-stage-strip').getByRole('button', { name: startWord, exact: true }).count()) throw new Error(`${label}: the single-step start is still on the stages`);
  await checkBasics(page, `${label}-lease`, width, 1);
  await page.getByRole('button', { name: t('More actions', 'إجراءات أخرى'), exact: true }).filter({ visible: true }).first().click();
  for (const single of [startWord, t('Move-in inspection', 'فحص الاستلام'), t('Record the move-in', 'تسجيل السكن')])
    if (!(await page.getByRole('menuitem', { name: single, exact: true }).filter({ visible: true }).count())) throw new Error(`${label}: «${single}» is not under More actions`);
  await page.keyboard.press('Escape');
  await receive().click();
  await steps.first().waitFor({ timeout: 5000 });
  const names = await steps.allTextContents();
  if (names.length !== 4) throw new Error(`${label}: expected start, inspection, keys and review, found ${JSON.stringify(names)}`);
  // The money note: both amounts and the way to Collections, and Next is not held by it.
  const note = page.locator('.pm-move-in__money');
  await note.waitFor({ timeout: 5000 });
  for (const value of ['8,000', '5,000']) if (!(await note.getByText(new RegExp(value)).count())) throw new Error(`${label}: the money note does not show ${value}`);
  if (!(await note.getByRole('button', { name: t('Open Collections for this lease', 'فتح التحصيل لهذا العقد'), exact: true }).count())) throw new Error(`${label}: the money note has no way to Collections`);
  if (await main().getAttribute('aria-disabled') === 'true') throw new Error(`${label}: the start waits: ${await page.locator('.standard-button__reason').allTextContents()}`);
  await page.getByText('EJ-SYN-88').first().waitFor({ timeout: 5000 });
  await checkBasics(page, `${label}-start`, width, 1);
  await main().click();
  await at(t('Move-in inspection', 'فحص الاستلام'));
  await condition(doors, t('Good', 'جيدة'));
  await condition(meter, t('Good', 'جيدة'));
  await page.getByRole('textbox', { name: `${t('Reading', 'القراءة')} · ${meter}` }).fill('01234');
  await condition(kitchen, t('Good', 'جيدة'));
  if (await main().getAttribute('aria-disabled') !== 'true') throw new Error(`${label}: Next does not wait for the kitchen's required photo`);
  const kitchenRow = page.getByRole('region', { name: kitchen, exact: true });
  await kitchenRow.locator('.pm-move-out__need').getByText(t('Photo required', 'صورة مطلوبة'), { exact: true }).waitFor({ timeout: 5000 });
  await kitchenRow.locator('input[type="file"]').first().setInputFiles({ name: 'kitchen-in.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('SYNTHETIC') });
  await kitchenRow.getByText('kitchen-in.jpg').first().waitFor({ timeout: 5000 });
  await page.waitForFunction(() => !document.querySelector('.standard-upload-progress, [role="progressbar"]'), null, { timeout: 5000 }).catch(() => undefined);
  await page.getByRole('textbox', { name: new RegExp(t('Inspection notes', 'ملاحظات الفحص')) }).fill('SYNTHETIC clean on arrival');
  // BW-MI-5: the inspector records the key count; the money note was said on the first step and is not repeated here.
  await page.getByRole('textbox', { name: new RegExp(t('Number of keys', 'عدد المفاتيح')) }).fill('2');
  if (await page.locator('.pm-move-in__money').count()) throw new Error(`${label}: the money note repeats on the inspection step`);
  await checkBasics(page, `${label}-inspection`, width, 1);
  if (await main().getAttribute('aria-disabled') === 'true') throw new Error(`${label}: the inspection still waits: ${await page.locator('.standard-button__reason').allTextContents()}`);
  await main().click();
  await at(t('Keys', 'المفاتيح'));
  await page.waitForFunction((name) => document.activeElement?.tagName === 'H2' && document.activeElement.textContent?.trim() === name, t('Keys', 'المفاتيح'), { timeout: 5000 })
    .catch(async () => { throw new Error(`${label}: focus did not move to the keys card title (on ${await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 120))})`); });
  if (await main().getAttribute('aria-disabled') !== 'true') throw new Error(`${label}: Next does not wait for the keys tick`);
  await page.getByText(t('The keys are handed over', 'سُلّمت المفاتيح'), { exact: true }).click();
  if (await page.getByRole('textbox', { name: new RegExp(t('Number of keys', 'عدد المفاتيح')) }).count()) throw new Error(`${label}: the keys step still asks for the key count`);
  // A renewal: said on the keys step, blocking nothing.
  await page.getByText(new RegExp(t('The same tenant continues from lease L-SYN-0', 'المستأجر نفسه مستمر من عقد L-SYN-0'))).first().waitFor({ timeout: 5000 });
  await checkBasics(page, `${label}-keys`, width, 1);
  await main().click();
  await at(t('Review', 'المراجعة'));
  // UI-MI-5: the review shows each reading (item: value), the key count and the notes; the money note again.
  const review = page.locator('.pm-lease-create__review');
  for (const [term, value] of [[meter, '01234'], [t('Number of keys', 'عدد المفاتيح'), '2'], [t('Inspection notes', 'ملاحظات الفحص'), 'SYNTHETIC clean on arrival']]) {
    const fact = review.locator('.pm-lease-create__facts > div').filter({ has: page.locator('dt', { hasText: term }) });
    if (!(await fact.count()) || !(await fact.first().locator('dd').textContent())?.includes(value)) throw new Error(`${label}: the review does not show ${term}: ${value}`);
  }
  await page.locator('.pm-move-in__money').waitFor({ timeout: 5000 });
  await checkBasics(page, `${label}-review`, width, 1);
  if ((await main().textContent())?.trim() !== title) throw new Error(`${label}: the save is «${await main().textContent()}»`);
  await main().click();
  await page.getByText(t('The unit is received', 'استُلمت الوحدة'), { exact: true }).waitFor({ timeout: 5000 });
  const sent = await calls(page, 'moveIn');
  if (sent.length !== 1) throw new Error(`${label}: expected one save, sent ${sent.length}`);
  const p = sent[0].args[0];
  if (!p.start || !p.keys?.handed || p.keys.count !== undefined || p.inspection?.keys_count !== 2 || p.inspection?.notes !== 'SYNTHETIC clean on arrival' || p.inspection.results?.meter?.reading !== '01234'
    || p.inspection.photos?.[0]?.item_key !== 'kitchen' || !p.request_key) throw new Error(`${label}: wrong payload ${JSON.stringify(p)}`);
  await checkBasics(page, `${label}-outcome`, width, 1);
  const reads = (await calls(page, 'lease')).length;
  await main().click();
  await page.waitForFunction((n) => window.pmLeaseCalls.filter((c) => c.name === 'lease').length > n, reads, { timeout: 5000 });
  await ready(page);
  await page.locator('.standard-stage-strip').waitFor({ timeout: 5000 });
  if (await page.locator('.standard-stage-strip').getByRole('button', { name: title, exact: true }).count()) throw new Error(`${label}: the lease still offers the move-in after it was done`);
  // The way to Collections opens that lease there.
  await open(page, origin, width, `view=lease&id=le&due=1&lang=${lang}`);
  await ready(page);
  await receive().click();
  await page.locator('.pm-move-in__money').getByRole('button', { name: t('Open Collections for this lease', 'فتح التحصيل لهذا العقد'), exact: true }).click();
  await page.waitForFunction(() => /\/property-management\/rent\?pm-rent-x-lease=le/.test(document.body.dataset.previewLocation ?? ''), null, { timeout: 5000 })
    .catch(async () => { throw new Error(`${label}: the money note does not open Collections for the lease (at ${await page.evaluate(() => document.body.dataset.previewLocation)})`); });
  // Without the rent view, no amounts and no note.
  await open(page, origin, width, `view=lease&id=le&due=1&deny=pm.rent.view&lang=${lang}`);
  await ready(page);
  await receive().click();
  await steps.first().waitFor({ timeout: 5000 });
  if (await page.locator('.pm-move-in__money').count()) throw new Error(`${label}: the amounts show without the rent view`);
  // 2. Partial: holding the start only, it is saved with «حفظ ما يخصّك»; a lost reply retried with the same key repeats nothing.
  await open(page, origin, width, `view=lease&id=le&deny=pm.inspections.manage&lost=1&lang=${lang}`);
  await ready(page);
  await receive().click();
  await page.getByText('EJ-SYN-88').first().waitFor({ timeout: 5000 });
  if (await steps.count()) throw new Error(`${label}-partial: one step shows a step row`);
  if ((await main().textContent())?.trim() !== t('Save your part', 'حفظ ما يخصّك')) throw new Error(`${label}-partial: the save is «${await main().textContent()}»`);
  // UI-MI-3: every step left, each with its own permission.
  await page.locator('.pm-move-out__rest').getByText(t('Still to do: the move-in inspection (Manage inspections), then the keys (Manage leasing).', 'الباقي: فحص الاستلام («إدارة الفحوصات»)، ثم تسليم المفاتيح («إدارة التأجير»).'), { exact: true }).waitFor({ timeout: 5000 });
  await checkBasics(page, `${label}-partial`, width, 1);
  await main().click();
  await page.locator('.standard-failure-in-view').first().waitFor({ timeout: 5000 });
  await checkBasics(page, `${label}-partial-failed`, width, 1);
  await page.locator('.standard-failure-in-view').getByRole('button', { name: t('Try again', 'إعادة المحاولة') }).click();
  await page.getByText(t('Your part is saved', 'حُفظ ما يخصّك'), { exact: true }).waitFor({ timeout: 5000 });
  await page.getByText(t('This move-in was already saved; nothing was repeated.', 'كان هذا الاستلام محفوظاً من قبل؛ لم يتكرر شيء.')).waitFor({ timeout: 5000 });
  await page.locator('.pm-move-out__outcome').getByText(new RegExp(t('Still to do: the move-in inspection', 'الباقي: فحص الاستلام'))).waitFor({ timeout: 5000 });
  const twice = await calls(page, 'moveIn');
  if (twice.length !== 2 || twice[0].args[0].request_key !== twice[1].args[0].request_key) throw new Error(`${label}-partial: the retry did not reuse the request key`);
  if (!twice[0].args[0].start || twice[0].args[0].inspection || twice[0].args[0].keys) throw new Error(`${label}-partial: expected only the start, sent ${JSON.stringify(twice[0].args[0])}`);
  await checkBasics(page, `${label}-partial-outcome`, width, 1);
  // 3. The lease page greys «استلام الوحدة» with its reason (UI-MI-1). No Ejar number: typing it is main beside it.
  const greyed = async (name, reason) => {
    if ((await receive().count()) !== 1 || !(await receive().isDisabled())) throw new Error(`${label}-${name}: «${title}» is not greyed on the lease page`);
    const shown = await page.locator('.standard-stage-strip__step--current .standard-button__reason').allTextContents();
    if (!shown.some((text) => reason.test(text))) throw new Error(`${label}-${name}: the greyed «${title}» does not say ${reason} (${JSON.stringify(shown)})`);
  };
  const typeEjar = page.getByRole('button', { name: t('Type the Ejar number', 'إدخال رقم إيجار'), exact: true }).filter({ visible: true });
  await open(page, origin, width, `view=lease&id=lp&lang=${lang}`);
  await ready(page);
  await greyed('no-ejar', new RegExp(t('Waits for the Ejar number to be typed', 'ينتظر إدخال رقم إيجار')));
  const stageEjar = page.locator('.standard-stage-strip__step--current').getByRole('button', { name: t('Type the Ejar number', 'إدخال رقم إيجار'), exact: true });
  if ((await stageEjar.getAttribute('data-tone')) !== 'main' || await stageEjar.isDisabled()) throw new Error(`${label}-no-ejar: «${t('Type the Ejar number', 'إدخال رقم إيجار')}» is not the usable main command beside it`);
  await checkBasics(page, `${label}-no-ejar-lease`, width, 1);
  // Too early: the lease starts in 45 days; it says from when.
  await open(page, origin, width, `view=lease&id=lt&lang=${lang}`);
  await ready(page);
  await greyed('too-early', new RegExp(t('Can be received from .*, 30 days before the lease starts', 'يمكن استلام الوحدة ابتداءً من .*، قبل بدء العقد بـ30 يوماً')));
  await checkBasics(page, `${label}-too-early`, width, 0);
  // Inside the task (its read has no Ejar number yet): it points to typing it, titled by that step (UI-MI-2); after the
  // number is saved the task opens again where it was (UI-MI-4).
  await open(page, origin, width, `view=lease&id=le&ejar=late&lang=${lang}`);
  await ready(page);
  await receive().click();
  await typeEjar.first().waitFor({ timeout: 5000 });
  await page.getByText(new RegExp(t('cannot start before its Ejar contract number', 'لا يبدأ العقد قبل إدخال رقم عقد إيجار'))).first().waitFor({ timeout: 5000 });
  const cardTitles = await page.locator('.pm-standard__card h2').allTextContents();
  if (cardTitles.some((text) => text.trim() === title) || !cardTitles.some((text) => text.trim() === startWord)) throw new Error(`${label}-no-ejar: the card is titled ${JSON.stringify(cardTitles)}`);
  await checkBasics(page, `${label}-no-ejar`, width, 0);
  await typeEjar.first().click();
  const ejarBox = page.locator('.standard-overlay__surface').getByRole('textbox', { name: t('The contract number as Ejar shows it', 'رقم العقد كما يظهر في إيجار'), exact: true });
  await ejarBox.waitFor({ timeout: 5000 });
  await ejarBox.fill('EJ-SYN-90');
  await page.locator('.standard-overlay__surface button[data-tone="main"]').click();
  await steps.first().waitFor({ timeout: 10000 })
    .catch(async () => { throw new Error(`${label}: the task did not open again after the Ejar number was saved (${JSON.stringify((await calls(page, 'leasingAction')).map((c) => c.args))})`); });
  await at(startWord);
  await page.getByText('EJ-SYN-90').first().waitFor({ timeout: 5000 });
  if ((await calls(page, 'leasingAction')).length !== 1) throw new Error(`${label}: the Ejar number was not saved exactly once`);
  await checkBasics(page, `${label}-after-ejar`, width, 1);
  // Without the Ejar key, it says who types it and offers no button.
  await open(page, origin, width, `view=lease&id=le&ejar=late&deny=pm.ejar.record&lang=${lang}`);
  await ready(page);
  await receive().click();
  await page.getByText(new RegExp(t('Record the Ejar number', 'تسجيل رقم إيجار'))).first().waitFor({ timeout: 5000 });
  if (await typeEjar.count()) throw new Error(`${label}: «${t('Type the Ejar number', 'إدخال رقم إيجار')}» is offered without its permission`);
  // Another tenant still in the unit (BW-MI-3/4): that lease is named, with a way to it; only the start is this person's part.
  await open(page, origin, width, `view=lease&id=le&occupied=1&lang=${lang}`);
  await ready(page);
  await receive().click();
  await page.getByText('EJ-SYN-88').first().waitFor({ timeout: 5000 });
  if (await steps.count()) throw new Error(`${label}-occupied: expected the start alone, found ${JSON.stringify(await steps.allTextContents())}`);
  if ((await main().textContent())?.trim() !== t('Save your part', 'حفظ ما يخصّك')) throw new Error(`${label}-occupied: the save is «${await main().textContent()}»`);
  await page.getByText(new RegExp(t('Lease L-SYN-1 \\(.*\\) is still living in the unit; record its move-out first', 'عقد L-SYN-1 \\(.*\\) ما زال ساكناً في الوحدة؛ سجّل خروجه أولاً'))).first().waitFor({ timeout: 5000 });
  await page.locator('.pm-move-out__rest').getByText(new RegExp(t('the move-in inspection \\(Manage inspections\\), then the keys \\(Manage leasing\\), once the tenant of lease L-SYN-1 has moved out', 'فحص الاستلام \\(«إدارة الفحوصات»\\)، ثم تسليم المفاتيح \\(«إدارة التأجير»\\)، بعد تسجيل خروج مستأجر العقد L-SYN-1'))).waitFor({ timeout: 5000 });
  await checkBasics(page, `${label}-occupied`, width, 1);
  await main().click();
  await page.getByText(t('Your part is saved', 'حُفظ ما يخصّك'), { exact: true }).waitFor({ timeout: 5000 });
  const occupiedSave = (await calls(page, 'moveIn')).at(-1)?.args[0];
  if (!occupiedSave?.start || occupiedSave.inspection || occupiedSave.keys) throw new Error(`${label}-occupied: expected only the start, sent ${JSON.stringify(occupiedSave)}`);
  await open(page, origin, width, `view=lease&id=le&occupied=1&lang=${lang}`);
  await ready(page);
  await receive().click();
  await page.getByRole('button', { name: t('Open the lease L-SYN-1', 'فتح العقد L-SYN-1'), exact: true }).click();
  await page.waitForFunction(() => /\/property-management\/leasing\?pm-leasing-x-record=la/.test(document.body.dataset.previewLocation ?? ''), null, { timeout: 5000 })
    .catch(async () => { throw new Error(`${label}-occupied: «${t('Open the lease', 'فتح العقد')}» does not open lease L-SYN-1 (at ${await page.evaluate(() => document.body.dataset.previewLocation)})`); });
  // A lease this person may not open: named, without the button.
  await open(page, origin, width, `view=lease&id=le&occupied=hidden&lang=${lang}`);
  await ready(page);
  await receive().click();
  await page.getByText(new RegExp('L-SYN-1')).first().waitFor({ timeout: 5000 });
  if (await page.getByRole('button', { name: t('Open the lease', 'فتح العقد'), exact: true }).count() || await page.getByRole('button', { name: t('Open the lease L-SYN-1', 'فتح العقد L-SYN-1'), exact: true }).count())
    throw new Error(`${label}-occupied: a lease this person may not open is offered`);
  // The task's read failing: the failed state with a retry.
  await open(page, origin, width, `view=lease&id=le&fail=movein_options&lang=${lang}`);
  await ready(page);
  await receive().click();
  await page.locator('.standard-screen-state[data-status="failed"]').first().waitFor({ timeout: 5000 });
  await checkBasics(page, `${label}-read-failed`, width, 0);
  console.log(`ok PM-LEASE-MOVEIN-1 ${width}-${lang}: main on the approved lease with single steps under More actions; start, inspection with photo and reading, keys, review, saved once and back to the lease; money due shown read only with Collections; start-only saved with «${t('Save your part', 'حفظ ما يخصّك')}», a lost reply retried repeats nothing; greyed with its reason for no Ejar (typing it main beside it) and too early; key count on the inspection, readings in the review; reopened after the Ejar number; the occupying lease named with the inspection waiting; a failed read said plainly`);
}

/** PM-LEASE-CANCEL-DUES-1 (UI-CD-4): a cancelled lease keeps its schedule in view; its paid due says it waits for refund review,
 * its unpaid one is cancelled, and «تسجيل دفعة» is grey with «العقد ملغى». */
async function checkCancelledLease(page, origin, width, lang) {
  const t = words(lang), label = `pm-lease-cancelled-${width}-${lang}`;
  await open(page, origin, width, `view=lease&id=lx&lang=${lang}`);
  await ready(page);
  const schedule = page.locator('.pm-lease__schedule');
  await schedule.getByText(t('Waiting for refund review', 'بانتظار مراجعة الاسترداد'), { exact: true }).first().waitFor({ timeout: 5000 });
  await schedule.getByText(t('Cancelled', 'ملغى'), { exact: true }).first().waitFor({ timeout: 5000 });
  const record = schedule.getByRole('button', { name: t('Record payment', 'تسجيل دفعة'), exact: true });
  if (await record.getAttribute('aria-disabled') !== 'true') throw new Error(`${label}: «${t('Record payment', 'تسجيل دفعة')}» is usable on a cancelled lease`);
  if (!(await schedule.locator('.standard-button__reason').getByText(t('The lease is cancelled.', 'العقد ملغى.'), { exact: true }).count())) throw new Error(`${label}: the grey «${t('Record payment', 'تسجيل دفعة')}» does not say the lease is cancelled`);
  await checkBasics(page, label, width, 0);
  console.log(`ok PM-LEASE-CANCEL-DUES-1 ${width}-${lang}: a cancelled lease's paid due waits for refund review, the unpaid one is cancelled, and recording a payment is grey with why`);
}

/** PM-LEASE-MOVEOUT-1, partial (round 1, fix 3): without the end key «تسليم الوحدة» is greyed with who must act; holding
 * only the end key, the task saves the end with «حفظ ما يخصّك», says who finishes the rest, and the outcome says so too. */
async function checkMoveOutPartial(page, origin, width, lang) {
  const t = words(lang), label = `pm-lease-moveout-partial-${width}-${lang}`;
  const main = () => page.locator('button[data-tone="main"]:visible');
  // The current stage's «تسليم الوحدة»; later stages show it grey with what they wait for.
  const handBack = () => page.locator('.standard-stage-strip__step--current').getByRole('button', { name: t('Hand back the unit', 'تسليم الوحدة'), exact: true }).filter({ visible: true });
  await open(page, origin, width, `view=lease&id=la&deny=pm.leases.approve&lang=${lang}`);
  await ready(page);
  if (await handBack().getAttribute('aria-disabled') !== 'true') throw new Error(`${label}: «${t('Hand back the unit', 'تسليم الوحدة')}» is usable without the end key`);
  const why = await page.locator('.standard-stage-strip .standard-button__reason').allTextContents();
  if (!why.some((text) => text.includes(t('Approve leases', 'اعتماد العقود')))) throw new Error(`${label}: the greyed button does not say who must act: ${JSON.stringify(why)}`);
  await checkBasics(page, `${label}-greyed`, width, 1);
  await open(page, origin, width, `view=lease&id=la&deny=pm.leasing.manage,pm.inspections.manage&lang=${lang}`);
  await ready(page);
  await handBack().click();
  await page.getByRole('textbox', { name: new RegExp(t('Reason', 'السبب')) }).first().waitFor({ timeout: 5000 });
  if (await page.locator('.standard-task-page__steps li').count()) throw new Error(`${label}: one step shows a step row`);
  if ((await main().textContent())?.trim() !== t('Save your part', 'حفظ ما يخصّك')) throw new Error(`${label}: the save is «${await main().textContent()}»`);
  await page.locator('.pm-move-out__rest').getByText(new RegExp(t('Manage leasing', 'إدارة التأجير'))).waitFor({ timeout: 5000 });
  await page.getByRole('textbox', { name: new RegExp(t('Reason', 'السبب')) }).first().fill('SYNTHETIC partial end');
  await checkBasics(page, `${label}-end`, width, 1);
  await main().click();
  await page.getByText(t('Your part is saved', 'حُفظ ما يخصّك'), { exact: true }).waitFor({ timeout: 5000 });
  const sent = (await calls(page, 'moveOut')).at(-1)?.args[0];
  if (!sent?.end || sent.keys || sent.inspection || sent.deposit) throw new Error(`${label}: expected only the end, sent ${JSON.stringify(sent)}`);
  await page.locator('.pm-move-out__outcome').getByText(new RegExp(t('Still to do: taking the keys back', 'الباقي: استلام المفاتيح'))).waitFor({ timeout: 5000 });
  await checkBasics(page, `${label}-outcome`, width, 1);
  console.log(`ok PM-LEASE-MOVEOUT-1 partial ${width}-${lang}: greyed with who must act without the end key; with the end key only, saved the end with «${t('Save your part', 'حفظ ما يخصّك')}» and named the rest`);
}

/** PM-LEASE-RENEW-1: «تجديد العقد» (migration 20261208920000) from the lease's More actions: the same tenant from the day after,
 * the current rent with its line, the deposit staying, one save with one key, a lost reply answered as already saved; a lease
 * that cannot be renewed says why with no save; without the key the action is absent; without approval it waits. */
/** UI-PL-5 / UI-PL-1: on the Leasing page, opening the renewal from its lease changes the lease shown (RN-1), and Back
 * returns to the lease it was opened from, then to the list (owner rule 14). */
async function checkLeaseToLease(page, origin, width, lang) {
  const t = words(lang), label = `pm-lease-chain-${width}-${lang}`;
  const shown = async (number) => {
    await page.getByRole('heading', { name: number, exact: true }).first().waitFor({ timeout: 5000 });
    await ready(page);
  };
  const back = () => page.locator('.standard-task-page').getByRole('button', { name: t('Close', 'إغلاق'), exact: true }).filter({ visible: true }).first();
  await open(page, origin, width, `view=leasing&lang=${lang}`);
  await shown('L-SYN-1');
  await page.getByRole('button', { name: 'L-SYN-10', exact: true }).filter({ visible: true }).first().click();
  await shown('L-SYN-10');
  if (await page.getByRole('heading', { name: 'L-SYN-1', exact: true }).count()) throw new Error(`${label}: the first lease is still shown after opening its renewal`);
  await page.getByRole('button', { name: 'L-SYN-1', exact: true }).filter({ visible: true }).first().waitFor({ timeout: 5000 });
  await checkBasics(page, `${label}-renewal`, width, Number(await page.locator('button[data-tone="main"]:visible').count()));
  // UI-REV-1: the header's first button names the lease it goes back to.
  const backTo = page.locator('.standard-task-page').getByRole('button', { name: t('Back to lease L-SYN-1', 'رجوع إلى العقد L-SYN-1'), exact: true }).filter({ visible: true }).first();
  await backTo.waitFor({ timeout: 5000 });
  if (await back().count()) throw new Error(`${label}: the renewal still offers «Close» although it goes back to L-SYN-1`);
  await backTo.click();
  await shown('L-SYN-1');
  // Back on the lease opened from the list, the button is Close again.
  await back().waitFor({ timeout: 5000 });
  await back().click();
  await page.waitForFunction(() => !new URLSearchParams(window.location.search).get('pm-leasing-x-record'), null, { timeout: 5000 });
  if (await page.getByRole('heading', { name: 'L-SYN-1', exact: true }).count()) throw new Error(`${label}: Close on the first lease did not return to the list`);
  console.log(`ok PM-LEASE-CHAIN-1 ${width}-${lang}: the Leasing page opens the renewal from its lease and shows it; «Back to lease L-SYN-1» returns to it, then Close returns to the list`);
}

async function checkRenew(page, origin, width, lang) {
  const t = words(lang), label = `pm-lease-renew-${width}-${lang}`, title = t('Renew the lease', 'تجديد العقد');
  const main = () => page.locator('button[data-tone="main"]:visible');
  const menu = () => page.getByRole('button', { name: t('More actions', 'إجراءات أخرى'), exact: true }).filter({ visible: true });
  const openRenew = async (query) => {
    await open(page, origin, width, `view=lease&id=la&lang=${lang}${query}`);
    await ready(page);
    await menu().click();
    await page.getByRole('menuitem', { name: title, exact: true }).filter({ visible: true }).click();
    await page.getByRole('heading', { name: title, exact: true }).first().waitFor({ timeout: 5000 });
  };
  await openRenew('');
  await page.getByText(t('The current lease', 'العقد الحالي'), { exact: true }).waitFor({ timeout: 5000 });
  const rent = page.getByRole('textbox', { name: new RegExp('^' + t('Yearly rent', 'الإيجار السنوي')) });
  if ((await rent.inputValue()).replace(/[^\d]/g, '') !== '96000') throw new Error(`${label}: the rent does not start from the current one: ${await rent.inputValue()}`);
  await page.locator('[data-renew-deposit]').getByText(new RegExp(t('is not collected again', 'لا يُحصَّل من جديد'))).waitFor();
  await page.getByText(t('The renewal is approved in the same save.', 'يُعتمد التجديد في نفس الحفظ.'), { exact: true }).waitFor();
  await page.getByRole('radio', { name: t('2 years', 'سنتان'), exact: true }).click();
  await checkBasics(page, `${label}-form`, width, 1);
  if ((await main().textContent())?.trim() !== title) throw new Error(`${label}: the save is «${await main().textContent()}»`);
  await main().click();
  await page.getByText(t('The lease is renewed', 'جُدِّد العقد'), { exact: true }).waitFor({ timeout: 5000 });
  let sent = (await calls(page, 'renew')).filter((c) => c.args.length);
  if (sent.length !== 1 || sent[0].args[0].lease_id !== 'la' || !sent[0].args[0].request_key || !/^\d{4}-\d{2}-\d{2}$/.test(sent[0].args[0].ends_on) || sent[0].args[0].annual_rent.replace(/[^\d]/g, '') !== '96000')
    throw new Error(`${label}: wrong renewal sent ${JSON.stringify(sent)}`);
  await page.getByRole('button', { name: t('Open the renewal', 'فتح التجديد'), exact: true }).waitFor();
  // Focus lands on what was done (UI-RN-6), which says what is still to do (BW-RN-1).
  if (await page.evaluate(() => document.activeElement === document.body)) throw new Error(`${label}: focus was lost after the save`);
  await page.getByText(new RegExp(t('Still to do: ', 'الباقي: '))).first().waitFor();
  await checkBasics(page, `${label}-done`, width, 1);

  // A lost reply: the retry sends the same key and is answered as already saved.
  await openRenew('&lost=1');
  await main().click();
  await page.locator('.standard-failure-banner').first().waitFor({ timeout: 5000 });
  await page.getByRole('button', { name: t('Try again', 'إعادة المحاولة'), exact: true }).first().click();
  await page.getByText(t('This renewal was already saved; nothing was repeated.', 'كان هذا التجديد محفوظاً من قبل؛ لم يتكرر شيء.'), { exact: true }).waitFor({ timeout: 5000 });
  sent = (await calls(page, 'renew')).filter((c) => c.args.length);
  if (sent.length !== 2 || sent[0].args[0].request_key !== sent[1].args[0].request_key) throw new Error(`${label}: the retry did not keep its key ${JSON.stringify(sent)}`);

  // Cannot be renewed: says why, naming the lease, and offers no save.
  await openRenew('&renew=renewed');
  await page.locator('[data-renew-blocked]').getByText(new RegExp('L-SYN-9')).waitFor({ timeout: 5000 });
  if (await main().count()) throw new Error(`${label}: a lease already renewed offers a save`);
  await page.getByRole('button', { name: t('Open the lease', 'فتح العقد') + ' L-SYN-9', exact: true }).waitFor();
  await checkBasics(page, `${label}-blocked`, width, 0);

  // Without approval it waits; without the key the action is absent.
  await openRenew('&deny=pm.leases.approve');
  // The Ejar number is recorded only with approval in the same save: not asked of someone who cannot approve (UI-RN-1).
  if (await page.getByRole('textbox', { name: new RegExp(t('Ejar number', 'رقم إيجار')) }).count()) throw new Error(`${label}: the Ejar number is asked without approval`);
  await page.getByText(t('The renewal is created and waits for someone who can approve leases.', 'يُنشأ التجديد وينتظر اعتماد من يملك صلاحية اعتماد العقود.'), { exact: true }).waitFor();
  await main().click();
  await page.getByText(t('The renewal is created and waits for approval', 'أُنشئ التجديد وينتظر الاعتماد'), { exact: true }).waitFor({ timeout: 5000 });
  await open(page, origin, width, `view=lease&id=la&deny=pm.leases.renew&lang=${lang}`);
  await ready(page);
  await menu().click();
  if (await page.getByRole('menuitem', { name: title, exact: true }).filter({ visible: true }).count()) throw new Error(`${label}: «${title}» is offered without pm.leases.renew`);
  await page.keyboard.press('Escape');
  console.log(`ok PM-LEASE-RENEW-1 ${width}-${lang}: renew from More actions with the current rent and the deposit staying; one key across a lost reply; a renewed lease says why with no save; waits without approval; absent without the key`);
}

// Asking rent (owner decision #3): a unit's asking rent is the starting yearly rent, ahead of its last lease's, says where it
// came from, and is what is sent unless the person changes it; in «إنشاء عقد» from a unit and in the request from a vacant unit.
/** PM-LEASE-CEILING-1: the rent rule (migration 20261208620000): the lease forms start at the limit and say so, the line inside
 * the yearly rent's hint above it, and the Settings card. */
async function checkRentCeiling(page, origin, width, lang) {
  const t = words(lang), label = `pm-lease-ceiling-${width}-${lang}`;
  const main = () => page.locator('button[data-tone="main"]:visible');
  const note = () => page.locator('.standard-field__hint .pm-lease-ceiling:visible');
  const rentBox = () => page.getByRole('textbox', { name: t('Yearly rent', 'الإيجار السنوي') });
  const type = async (amount) => { await rentBox().fill(''); await rentBox().pressSequentially(amount); await page.waitForTimeout(100); };
  const expectNote = async (where, last, tail) => {
    await note().first().waitFor({ state: 'visible', timeout: 5000 });
    const text = (await note().first().textContent()) ?? '';
    if (!text.includes(last) || !text.endsWith(tail)) throw new Error(`${label}-${where}: the rent rule line reads "${text}"`);
    // Read with the rent: the field's description includes the line (UI-RC-3).
    const described = await rentBox().evaluate((el) => (el.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' '));
    if (!described.includes(text)) throw new Error(`${label}-${where}: the line is not part of the rent field's description`);
  };
  const warnTail = t('check the amount before approval.', 'راجع المبلغ قبل الاعتماد.'), refuseTail = t('the lease will not be approved at this rent.', 'لن يُعتمد العقد بهذا الإيجار.');
  for (const mode of ['warn', 'refuse']) {
    await open(page, origin, width, `view=create&unit=u9&ceiling=${mode}&lang=${lang}`);
    await ready(page);
    await page.locator('[data-picker-trigger]:visible').first().click();
    await page.getByRole('combobox').fill('SY');
    await page.getByRole('option', { name: /مستأجر تجريبي SYNTHETIC/ }).click();
    await main().click();
    // The asking rent 130,000 is above the last lease's 120,000: the form starts at 120,000 and says why (UI-RC-4).
    if (await rentBox().inputValue() !== '120,000') throw new Error(`${label}-create-${mode}: the rent starts at ${await rentBox().inputValue()}`);
    await page.getByText(new RegExp(t('the asking rent SAR\\s130,000\\.00 is above it', 'الإيجار المطلوب .*130,000.* أعلى منه'))).first().waitFor({ state: 'visible', timeout: 5000 });
    if (await note().count()) throw new Error(`${label}-create-${mode}: a line at the limit`);
    await type('130000');
    await expectNote(`create-${mode}`, '120,000', mode === 'refuse' ? refuseTail : warnTail);
    await checkBasics(page, `${label}-create-${mode}`, width, 1);
    await type('120000');
    if (await note().count()) throw new Error(`${label}-create-${mode}: the line stays at the last lease rent`);
  }
  await open(page, origin, width, `view=vacant&unit=u2&asking=1&ceiling=warn&lang=${lang}`);
  await ready(page);
  if (await rentBox().inputValue() !== '90,000') throw new Error(`${label}-vacant: the rent starts at ${await rentBox().inputValue()}`);
  await type('95000');
  await expectNote('vacant', '90,000', warnTail);
  await checkBasics(page, `${label}-vacant`, width, 1);
  // A building with no city written: warned, never refused, and asked for its city (BW-RC-3).
  await open(page, origin, width, `view=vacant&unit=u2&ceiling=refuse&city=unknown&lang=${lang}`);
  await ready(page);
  await type('95000');
  await expectNote('city', '90,000', t('Write the building’s city.', 'اكتب مدينة المبنى.'));
  // Settings → Rent rule: two labelled choices, warn by default; the ⓘ cites the regulation; Save stays, greyed until a change.
  await open(page, origin, width, `view=ceiling&lang=${lang}`);
  await ready(page);
  const modeLabel = t('When rent is above the last lease', 'عند إيجار أعلى من آخر عقد'), scopeLabel = t('Where it applies', 'أين تنطبق');
  for (const text of [modeLabel, scopeLabel]) await page.locator('.pm-lease-rule__label', { hasText: text }).waitFor({ state: 'visible', timeout: 5000 });
  const mode = page.getByRole('radiogroup', { name: modeLabel });
  if (await mode.getByRole('radio', { name: t('Warn', 'تنبيه') }).getAttribute('aria-checked') !== 'true') throw new Error(`${label}: warn is not the default`);
  const saveButton = page.getByRole('button', { name: t('Save the rule', 'حفظ القاعدة') });
  await saveButton.waitFor({ state: 'visible', timeout: 5000 });
  await checkBasics(page, `${label}-card`, width, 0);
  await page.getByRole('button', { name: t('About Rent rule', 'شرح قاعدة الإيجار') }).click();
  await page.getByText(t(/25 September 2025 for five years/, /25 سبتمبر 2025 لمدة خمس سنوات/)).first().waitFor({ state: 'visible', timeout: 5000 });
  await page.keyboard.press('Escape');
  await mode.getByRole('radio', { name: t('Refuse approval', 'منع الاعتماد') }).click();
  await checkBasics(page, `${label}-card-changed`, width, 0);
  await saveButton.click();
  await page.waitForFunction(() => window.pmLeaseCalls.some((c) => c.name === 'saveRentCeiling'), null, { timeout: 5000 });
  await page.getByRole('button', { name: t('Discard change', 'إلغاء التغيير') }).waitFor({ state: 'visible', timeout: 5000 });
  const saved = await calls(page, 'saveRentCeiling');
  const sent = saved[0]?.args[0];
  if (saved.length !== 1 || sent.mode !== 'refuse' || sent.scope !== 'riyadh' || sent.expected?.mode !== 'warn') throw new Error(`${label}: the save sent ${JSON.stringify(saved.map((c) => c.args[0]))}`);
  // Someone else changed it first: the card says so and offers to read it again, which shows their choice.
  await open(page, origin, width, `view=ceiling&stale=1&lang=${lang}`);
  await ready(page);
  await page.getByRole('radiogroup', { name: modeLabel }).getByRole('radio', { name: t('Off', 'إيقاف') }).click();
  await page.getByRole('button', { name: t('Save the rule', 'حفظ القاعدة') }).click();
  await page.getByText(t('The rule changed since you opened the page; read it again, then choose.', 'تغيّرت القاعدة منذ فتحت الصفحة؛ اقرأها من جديد ثم اختر.')).waitFor({ state: 'visible', timeout: 5000 });
  await checkBasics(page, `${label}-stale`, width, 0);
  await page.getByRole('button', { name: t('Read the rule again', 'قراءة القاعدة من جديد') }).click();
  await page.waitForFunction((name) => document.querySelector(`[role="radio"][aria-checked="true"]`)?.textContent === name, t('Refuse approval', 'منع الاعتماد'), { timeout: 5000 });
  console.log(`ok PM-LEASE-CEILING-1 ${width}-${lang}: the forms start at the last lease rent when the asking rent is above it and say why; above it the line sits in the rent's hint (warn, refuse, no city); Settings → Rent rule has labelled choices, warn by default, the regulation behind its ⓘ, one save with what it read, and reads again after someone else's change`);
}

async function checkAskingRent(page, origin, width, lang) {
  const t = words(lang), label = `pm-lease-asking-${width}-${lang}`;
  const main = () => page.locator('button[data-tone="main"]:visible');
  // The asking rent's source, with the latest lease's rent beside it (BW-1): 130,000 asked, 120,000 last; 95,000 and 90,000.
  const hintFor = (last) => new RegExp(t(`^From the unit’s asking rent; latest lease SAR\\s${last}\\.00; you can change it\\.$`, `^من الإيجار المطلوب للوحدة؛ إيجار آخر عقد .*${last}.*؛ يمكنك تغييره\\.$`));
  await open(page, origin, width, `view=create&unit=u9&lang=${lang}`);
  await ready(page);
  await page.locator('[data-picker-trigger]:visible').first().click();
  await page.getByRole('combobox').fill('SY');
  await page.getByRole('option', { name: /مستأجر تجريبي SYNTHETIC/ }).click();
  await main().click();
  await page.getByText(hintFor('120,000')).first().waitFor({ state: 'visible', timeout: 5000 });
  await checkBasics(page, `${label}-create`, width, 1);
  // Typed one key at a time, a five-digit amount stays one number (UI-ASK-2), and the form keeps working.
  const rent = page.getByRole('textbox', { name: t('Yearly rent', 'الإيجار السنوي') });
  await rent.fill('');
  await rent.pressSequentially('131000');
  if (await rent.inputValue() !== '131,000') throw new Error(`${label}: typed key by key the rent reads ${await rent.inputValue()}`);
  await rent.fill('');
  await rent.pressSequentially('130000');
  await page.getByText(hintFor('120,000')).first().waitFor({ state: 'visible', timeout: 5000 });
  await main().click();
  await main().click();
  await page.waitForFunction(() => window.pmLeaseCalls.some((c) => c.name === 'openLease'), null, { timeout: 5000 });
  const sent = await calls(page, 'createLease');
  if (sent.length !== 1 || sent[0].args[0].annual_rent !== '130000') throw new Error(`${label}: the asking rent was not the starting value ${JSON.stringify(sent.map((c) => c.args[0]))}`);
  // The request from a vacant unit asks for the rent in its first step, beside the unit.
  await open(page, origin, width, `view=vacant&unit=u2&asking=1&lang=${lang}`);
  await ready(page);
  await page.getByText(hintFor('90,000')).first().waitFor({ state: 'visible', timeout: 5000 });
  await checkBasics(page, `${label}-vacant`, width, 1);
  await main().click();
  await page.locator('.standard-search-picker__trigger, button:has-text("' + t('Search with at least two characters', 'ابحث بحرفين على الأقل') + '")').first().click();
  await page.getByRole('combobox').fill('SY');
  await page.getByRole('option', { name: /مستأجر تجريبي SYNTHETIC/ }).click();
  await main().click();
  await main().click();
  await main().click();
  await page.getByText(t('The leasing request is sent', 'أُرسل طلب التأجير')).waitFor({ state: 'visible', timeout: 5000 });
  const request = await calls(page, 'requestFromUnit');
  if (request.length !== 1 || request[0].args[0].annual_rent !== '95000') throw new Error(`${label}: the request did not start from the asking rent ${JSON.stringify(request.map((c) => c.args[0]))}`);
  console.log(`ok PM-LEASE-ASKING-1 ${width}-${lang}: the asking rent is the starting rent, ahead of the last lease's, with its source said, in the lease wizard and the request from a vacant unit`);
}

// The next tenant (owner decision #4): a unit still let, whose lease ends within the window, is offered with the day it
// is free; choosing it sets the start to that day, and the lease is sent with that start.
async function checkNextTenant(page, origin, width, lang) {
  const t = words(lang), label = `pm-lease-next-${width}-${lang}`;
  const main = () => page.locator('button[data-tone="main"]:visible');
  const tenant = async () => {
    await page.locator('[data-picker-trigger]:visible').first().click();
    await page.getByRole('combobox').fill('SY');
    await page.getByRole('option', { name: /مستأجر تجريبي SYNTHETIC/ }).click();
    await main().click();
  };
  await open(page, origin, width, `view=create&lang=${lang}`);
  await ready(page);
  await tenant();
  await page.locator('[data-picker-trigger]:visible').first().click();
  const tower = page.getByRole('option', { name: new RegExp(t('SYNTHETIC Tower', 'برج تجريبي')) }).first();
  if (!new RegExp(t('1 freeing soon', '1 تفرغ قريباً')).test(await tower.textContent())) throw new Error(`${label}: the building does not count its unit freeing soon: ${await tower.textContent()}`);
  await tower.click();
  await main().click();
  await page.locator('[data-picker-trigger]:visible').first().waitFor();
  await page.locator('[data-picker-trigger]:visible').first().click();
  const next = page.getByRole('option', { name: /105/ }).first();
  await next.waitFor();
  if (!new RegExp(t('Free on', 'تفرغ في')).test(await next.textContent())) throw new Error(`${label}: the freeing unit does not say when it is free: ${await next.textContent()}`);
  await next.click();
  await checkBasics(page, `${label}-unit`, width, 1);
  await main().click();
  await page.getByText(new RegExp(t('Next tenant: the unit is free on', 'عقد المستأجر التالي: الوحدة تفرغ في'))).first().waitFor();
  await checkBasics(page, `${label}-details`, width, 1);
  await main().click();
  await main().click();
  await page.waitForFunction(() => window.pmLeaseCalls.some((c) => c.name === 'openLease'), null, { timeout: 5000 });
  const sent = await calls(page, 'createLease');
  if (sent.length !== 1 || sent[0].args[0].pm_unit_id !== 'u5' || sent[0].args[0].starts_on !== '2027-01-16') throw new Error(`${label}: wrong next lease ${JSON.stringify(sent.map((c) => c.args[0]))}`);
  if (sent[0].args[0].annual_rent !== '84000') throw new Error(`${label}: the last rent was not the starting value`);
  // From the let unit's page: the start is the day it is free, with no unit step.
  await open(page, origin, width, `view=create&unit=u5&lang=${lang}`);
  await ready(page);
  await tenant();
  await page.getByText(new RegExp(t('Next tenant: the unit is free on', 'عقد المستأجر التالي: الوحدة تفرغ في'))).first().waitFor();
  await main().click();
  await main().click();
  await page.waitForFunction(() => window.pmLeaseCalls.some((c) => c.name === 'openLease'), null, { timeout: 5000 });
  const fromUnit = await calls(page, 'createLease');
  if (fromUnit.length !== 1 || fromUnit[0].args[0].starts_on !== '2027-01-16') throw new Error(`${label}: from the unit the start is not the free day ${JSON.stringify(fromUnit.map((c) => c.args[0]))}`);
  // Choosing the freeing unit, then going back to a vacant one: its start and rent are not the old unit's (UI-NT-01).
  await open(page, origin, width, `view=create&lang=${lang}`);
  await ready(page);
  await tenant();
  await page.locator('[data-picker-trigger]:visible').first().click();
  await page.getByRole('option', { name: new RegExp(t('SYNTHETIC Tower', 'برج تجريبي')) }).first().click();
  await main().click();
  await page.locator('[data-picker-trigger]:visible').first().waitFor();
  await page.locator('[data-picker-trigger]:visible').first().click();
  await page.getByRole('option', { name: /105/ }).first().click();
  await main().click();
  await page.getByText(new RegExp(t('Next tenant: the unit is free on', 'عقد المستأجر التالي: الوحدة تفرغ في'))).first().waitFor();
  await stepBack(page, width, new RegExp(t('Back to: Unit', 'رجوع إلى: الوحدة')), t('Unit', 'الوحدة'));
  await page.locator('[data-picker-trigger]:visible').first().waitFor();
  await page.locator('[data-picker-trigger]:visible').first().click();
  await page.getByRole('option', { name: /102/ }).first().click();
  await main().click();
  await page.getByText(new RegExp(t('Each payment', 'كل دفعة'))).first().waitFor();
  if (await page.getByText(new RegExp(t('Next tenant: the unit is free on', 'عقد المستأجر التالي'))).count()) throw new Error(`${label}: the next-tenant note stayed for a vacant unit`);
  await main().click();
  await main().click();
  await page.waitForFunction(() => window.pmLeaseCalls.some((c) => c.name === 'openLease'), null, { timeout: 5000 });
  const switched = (await calls(page, 'createLease'))[0]?.args[0] ?? {};
  if (switched.pm_unit_id !== 'u2' || switched.starts_on === '2027-01-16' || switched.annual_rent !== '90000') throw new Error(`${label}: the old unit's start or rent stayed after switching units ${JSON.stringify(switched)}`);
  console.log(`ok PM-LEASE-NEXT-1 ${width}-${lang}: a unit freeing within the window is counted, offered with its free day, starts that day, and is sent once; from the unit too`);
}

async function checkStates(page, origin, width, lang) {
  const t = words(lang), base = `pm-lease-state-${width}-${lang}`;
  const status = (s) => page.locator(`.standard-screen-state[data-status="${s}"]`).first();
  await open(page, origin, width, `view=lease&id=la&lang=${lang}&fail=schedule`);
  await ready(page);
  await status('failed').waitFor({ state: 'visible' });
  await checkBasics(page, `${base}-schedule-failed`, width, 0);
  await open(page, origin, width, `view=lease&id=la&lang=${lang}&slow=schedule`);
  await status('loading').waitFor({ state: 'visible' });
  await open(page, origin, width, `view=lease&id=la&lang=${lang}&rent=0`);
  await ready(page);
  if (!(await page.getByText(t('Rent is not switched on for this workspace, so there is no schedule.', 'الإيجارات غير مفعلة لهذه المساحة، فلا يظهر جدول.')).count())) throw new Error(`${base}: rent-off note missing`);
  await checkBasics(page, `${base}-rent-off`, width, 0);
  await open(page, origin, width, `view=lease&id=la&lang=${lang}&deny=pm.leases.schedule_view`);
  await ready(page);
  if (await page.getByRole('heading', { name: t('Rent schedule', 'جدول الدفعات'), exact: true }).count()) throw new Error(`${base}: the schedule shows without its permission`);
  // UI-P13-2: while recording waits (here, no permission to record), the card head's «Record payment» gives its one
  // reason and the rows repeat nothing, so every period stays one line.
  await open(page, origin, width, `view=lease&id=la&lang=${lang}&deny=pm.rent.record`);
  await ready(page);
  const waiting = page.getByRole('region', { name: t('Rent schedule', 'جدول الدفعات'), exact: true });
  await waiting.waitFor({ state: 'visible' });
  const recordButtons = waiting.getByRole('button', { name: t('Record payment', 'تسجيل دفعة'), exact: true });
  if ((await recordButtons.count()) !== 1) throw new Error(`${base}: expected one waiting «${t('Record payment', 'تسجيل دفعة')}» in the schedule, found ${await recordButtons.count()}`);
  if (await waiting.locator('tbody button, .standard-data-list__card button').count()) throw new Error(`${base}: schedule rows repeat a waiting button`);
  if (!(await waiting.getByText(t('Needs the permission to record payments.', 'يحتاج صلاحية تسجيل المقبوضات.')).count())) throw new Error(`${base}: the waiting button gives no reason`);
  await checkBasics(page, `${base}-record-waits`, width, 0);
  await open(page, origin, width, `view=person&id=pt&lang=${lang}&role=tenant&fail=tenant`);
  await ready(page);
  await status('failed').waitFor({ state: 'visible' });
  await checkBasics(page, `${base}-tenant-failed`, width, 1);
  await open(page, origin, width, `view=person&id=pt&lang=${lang}&role=tenant&empty=1`);
  await ready(page);
  await checkBasics(page, `${base}-tenant-empty`, width, 1);
  await open(page, origin, width, `view=vacant&unit=u2&lang=${lang}&fail=prefill`);
  await ready(page);
  await status('failed').waitFor({ state: 'visible' });
  await checkBasics(page, `${base}-vacant-failed`, width, 0);
  console.log(`ok PM-LEASE-STATES ${base}`);
}

/**
 * «تجهيز العقد لإيجار» (Ejar-ready, 14 Dec): the lease's «إيجار» card says what is missing and opens one task; a wrong
 * IBAN is refused before anything is sent; one save sends the building, the owner's IBAN and the tenant's birth date
 * together; the task then shows only what is left; without the key the card shows nothing of it.
 */
async function checkEjarReady(page, origin, width, lang) {
  const t = words(lang), label = `pm-lease-ejar-ready-${width}-${lang}`, title = t('Make the lease Ejar-ready', 'تجهيز العقد لإيجار');
  const main = () => page.locator('button[data-tone="main"]:visible');
  await open(page, origin, width, `view=lease&id=lp&lang=${lang}&deny=pm.ejar.readiness&ejar=ready`);
  await ready(page);
  if (await page.getByRole('button', { name: title, exact: true }).count()) throw new Error(`${label}: the task is offered without pm.ejar.readiness`);
  await open(page, origin, width, `view=lease&id=lp&lang=${lang}&ejar=ready`);
  await ready(page);
  await page.getByText(new RegExp(t('4 Ejar details missing', 'ينقص العقد 4 من بيانات إيجار'))).waitFor({ timeout: 5000 });
  await page.getByRole('button', { name: title, exact: true }).filter({ visible: true }).click();
  await page.getByRole('heading', { name: new RegExp('^' + title) }).first().waitFor({ timeout: 5000 });
  await ready(page);
  await page.getByText(t('Completed elsewhere', 'يُستكمل في مكان آخر'), { exact: true }).waitFor();
  await checkBasics(page, `${label}-form`, width, 1);
  const box = (name) => page.getByRole('textbox', { name: new RegExp('^' + name) }).filter({ visible: true }).first();
  await box(t('Property number', 'رقم العقار')).fill('1234');
  await box(t('IBAN', 'رقم الآيبان')).fill('SA12');
  await box(t('Account holder', 'اسم صاحب الحساب')).fill('SYNTHETIC Owner');
  await box(t('Date of birth', 'تاريخ الميلاد')).fill('1990-01-01');
  await main().click();
  // UI-1: a wrong IBAN is refused under its own box, which takes the focus, in view on a phone too.
  const ibanBox = box(t('IBAN', 'رقم الآيبان'));
  await page.waitForFunction(() => document.activeElement?.getAttribute('dir') === 'ltr' && document.activeElement?.getAttribute('maxlength') === '34', null, { timeout: 5000 })
    .catch(() => { throw new Error(`${label}: the refused IBAN box did not take the focus`); });
  if (!(await ibanBox.getAttribute('aria-invalid'))) throw new Error(`${label}: the IBAN box is not marked refused`);
  if (!(await ibanBox.isVisible()) || !(await ibanBox.evaluate((el) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })))
    throw new Error(`${label}: the refused IBAN box is out of view`);
  if ((await calls(page, 'ejarReadySave')).length) throw new Error(`${label}: a wrong IBAN was sent`);
  await box(t('IBAN', 'رقم الآيبان')).fill(SAMPLE_IBAN);
  await main().click();
  await page.getByText(new RegExp(t('lacks 2 Ejar details', 'ينقص العقد 2'))).waitFor({ timeout: 5000 });
  const sent = (await calls(page, 'ejarReadySave')).map((c) => c.args[0]);
  if (sent.length !== 1 || sent[0].lease_id !== 'lp' || !sent[0].request_key || sent[0].building?.ejar_property_number !== '1234'
    || sent[0].ibans?.[0]?.iban_number !== SAMPLE_IBAN || sent[0].parties?.[0]?.birth_date !== '1990-01-01')
    throw new Error(`${label}: wrong save sent ${JSON.stringify(sent)}`);
  // What is left: the unit's type here, the office in Settings.
  await box(t('IBAN', 'رقم الآيبان')).waitFor({ state: 'detached', timeout: 5000 }).catch(() => { throw new Error(`${label}: the IBAN is still asked for after the save`); });
  await ready(page);
  await checkBasics(page, `${label}-saved`, width, 1);
  // BW-1 (B): without a part's key, the task names who can complete it, and nothing of that part is offered.
  await open(page, origin, width, `view=lease&id=lp&lang=${lang}&ejar=ready&deny=pm.properties.manage,pm.parties.identity`);
  await ready(page);
  await page.getByRole('button', { name: title, exact: true }).filter({ visible: true }).click();
  await ready(page);
  await page.getByText(t('Who can complete it: Office manager (QA).', 'يكمله: مدير المكتب (تجربة).'), { exact: true }).first().waitFor({ timeout: 5000 });
  await page.getByText(t('Who can complete it: Accountant (QA).', 'يكمله: المحاسب (تجربة).'), { exact: true }).first().waitFor();
  if (await box(t('Property number', 'رقم العقار')).count()) throw new Error(`${label}: the building is offered without the properties key`);
  if (await box(t('IBAN', 'رقم الآيبان')).count()) throw new Error(`${label}: the IBAN is offered without the identity key`);
  // Daily polish (14 Dec): with every part someone else's, nothing here can be filled in, so «حفظ وتجهيز العقد» is not offered.
  if (await page.getByRole('button', { name: t('Save and get the lease ready', 'حفظ وتجهيز العقد'), exact: true }).count()) throw new Error(`${label}: the save is offered with nothing to fill in`);
  // The title keeps the lease number whole (U+2068…U+2069 around it, a string's <bdi>).
  const heading = await page.getByRole('heading', { name: new RegExp('L-SYN-3') }).first().textContent();
  if (!heading?.includes('\u2068L-SYN-3\u2069')) throw new Error(`${label}: the title does not isolate the lease number: ${JSON.stringify(heading)}`);
  await checkBasics(page, `${label}-handoff`, width, 0);
  console.log(`ok PM-LEASE-EJAR-READY-1 ${width}-${lang}: fill and save, refusals at their field, who completes what the person cannot; no save when nothing can be filled in; the title keeps the lease number whole`);
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED pm-lease rendered checks: no installed Chromium or Edge browser found';
    if (process.env.CI) throw new Error(message);
    console.log(message);
    return;
  }
  let child = null;
  let browser = null;
  try {
    const server = await startServer();
    child = server.child;
    browser = await chromium.launch({ executablePath, headless: true });
    const { page } = await openSteadyPage(browser);
    const outside = [];
    page.on('request', (request) => {
      const target = new URL(request.url());
      if (!['http:', 'https:'].includes(target.protocol)) return;
      if (target.origin !== server.origin || target.pathname.startsWith('/api/') || target.pathname.startsWith('/rest/')) outside.push(request.url());
    });
    // React warnings (a link inside a link, a duplicate key) and page errors fail the check.
    const warnings = [];
    page.on('console', (message) => { if (['error', 'warning'].includes(message.type()) && !/favicon\.ico|Failed to load resource/.test(message.text())) warnings.push(message.text().slice(0, 200)); });
    page.on('pageerror', (error) => warnings.push(String(error).slice(0, 200)));
    for (const width of [PHONE, 1366]) {
      for (const lang of ['ar', 'en']) {
        if (process.argv.includes('--renew-only')) { await checkRenew(page, server.origin, width, lang); continue; }
        if (process.argv.includes('--ejar-ready-only')) { await checkEjarReady(page, server.origin, width, lang); continue; }
        if (process.argv.includes('--chain-only')) { await checkLeaseToLease(page, server.origin, width, lang); continue; }
        await checkActiveLease(page, server.origin, width, lang);
        await checkDraftLease(page, server.origin, width, lang);
        await checkPerson(page, server.origin, width, lang);
        await checkVacant(page, server.origin, width, lang);
        await checkCreate(page, server.origin, width, lang);
        await checkMoveOut(page, server.origin, width, lang);
        await checkMoveIn(page, server.origin, width, lang);
        await checkCancelledLease(page, server.origin, width, lang);
        await checkNextTenant(page, server.origin, width, lang);
        await checkAskingRent(page, server.origin, width, lang);
        await checkRentCeiling(page, server.origin, width, lang);
        await checkStates(page, server.origin, width, lang);
        await checkRenew(page, server.origin, width, lang);
        await checkLeaseToLease(page, server.origin, width, lang);
        await checkEjarReady(page, server.origin, width, lang);
      }
    }
    // The preview's deliberate failures are SYNTHETIC; anything else is a defect.
    const real = warnings.filter((w) => !/SYNTHETIC|React Router Future Flag/.test(w));
    if (real.length) throw new Error(`console warnings or errors: ${[...new Set(real)].slice(0, 5).join(' | ')}`);
    if (outside.length) throw new Error(`requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
    console.log('ok pm-lease preview: no request to another origin, /api or /rest');
    console.log('pm-lease rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(`FAIL pm-lease rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
