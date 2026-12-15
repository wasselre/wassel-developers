#!/usr/bin/env node
/*
 * Rendered check for the Marketing screens the design review flagged, on sample data only (marketing-preview.html; the
 * workspace's top bar on marketing-workspace-preview.html, every /m page inside the real MarketingShell).
 * Starts its own Vite on a free port bound to 127.0.0.1 and checks, in Arabic and English:
 *   - the workspace's top bar (الرئيسية … النتائج) at 320, 350, 360, 390 (and DESIGN_PHONE_WIDTH) and 1366 px with
 *     each of the seven sections open (Content at /m/studio and /m/content): on a phone one section picker («المحتوى ▾») whose
 *     sheet holds the seven sections and «مواد تسويقية», the strip the only segmented track and its «المزيد» the only
 *     one; on a computer all seven in a white track, 16/700 and 40 px, the open one sand with an earth ring and no
 *     earth fill but the main button (MW-TABS, MB-UI-1, MB-UI-2, MB-BW-1, MB-BW-2; P1.2, P6.3, P6.4, A4, B3.2);
 *   - Paid ads (/m/campaigns) at 390×844, 350×844 (40 px of slack for wider fonts) and 1366×900: the page never
 *     scrolls sideways and nothing is drawn past the screen, with Meta's numbers and with the notices; every header
 *     action and every tab sits inside its own row (A4, F7); the three notices are earth on sand,
 *     with shared phone segments/More and desktop underline tabs (P6, B1.3, B1.8);
 *   - the content list's dates are the Riyadh day written "الأحد 1 نوفمبر" in Latin digits (B6.1, B6.3);
 *   - Social › Accounts shows all six platforms in order, each with its route chip, without naming the partner
 *     service, and offers Connections where that is the fix;
 *   - the schedule pop-up's disabled «جدولة النشر التلقائي» has its reason written under it and tied to it (P1.5, W7);
 *   - Results (/m/results) and the workspace's Home, Projects, Rules, Readiness and Paid ads (fix-mkt-chips): earth fills only the
 *     one main button, never a chosen period or chip; the open period is the standard choice button, sand with an earth
 *     border, «آخر 90 يومًا» in Latin digits, and so is «طريقة النسبة» under the details, 44 px on a phone; no
 *     Arabic-Indic digit anywhere on the page (B1.2, B1.3, B6.1, P1.2, B3.2);
 *   - Results reads the cost report once on a fresh load: «تفاصيل كل حملة…» starts from the page's report, and only
 *     the other attribution model reads again (counted with the preview's read-order panel);
 *   - Paid ads with its campaign rows has one earth fill, the section header's main button «حملة جديدة», and no row
 *     action is earth: a row's «تشغيل» is secondary (MC-UI-1, MC-RV-2);
 *   - the redesigned pages at 820 and 1200 px beside the app's side menu: no table or list wider than its box, every button
 *     whole, no sideways scroll (marketing-tablet.mjs lists the pages);
 *   - Social › Post results refreshes synthetic automatic-publishing and Meta numbers through one action and shows
 *     their combined note, source and Riyadh as-of time in Latin digits; the workspace preview opens that same real
 *     screen with only performance.view.
 *   - a page with a way back draws its whole head every time: each is opened fresh twelve times at 820 and 1366 px, and the
 *     way back, the title and a button are there with a height, inside the screen.
 * Requests to any other origin are refused, so nothing leaves the machine. Exits 1 on failure.
 * `--results-only` runs only the Results page's checks.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { openSteadyPage, settle } from '../check-design-rendered.mjs';
import { checkTablet } from '../marketing-tablet.mjs';
import { checkTopRow } from '../marketing-top-row.mjs';
import { startMarketingPreview } from '../marketing-ui-preview.mjs';
import { fillAndDigitProblems, readFillsAndDigits } from './studio.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const PREVIEW = '/marketing-preview.html';
const SOURCE = '/src/dev/marketingPreview.tsx';
const SAND = 'rgb(232, 217, 192)';
const EARTH = 'rgb(107, 66, 38)';
const PLATFORMS = ['instagram', 'facebook', 'tiktok', 'snapchat', 'linkedin', 'x'];
const PHONE_WIDTH = Number(process.env.DESIGN_PHONE_WIDTH || 390);
const TOP_WIDTHS = [...new Set([320, 350, 360, 390, PHONE_WIDTH, 1366])].sort((a, b) => a - b);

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

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') { server.close(); reject(new Error('Could not allocate a port')); return; }
      server.close((error) => (error ? reject(error) : resolve(address.port)));
    });
  });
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
  const child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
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
  throw new Error('Vite did not serve the Marketing preview within 30 seconds');
}

async function open(page, origin, width, lang, query, hash) {
  await page.setViewportSize({ width, height: width >= 768 ? 900 : 844 });
  await page.goto(`${origin}${PREVIEW}${query}#${hash}`, { waitUntil: 'networkidle' });
  if (lang === 'en') await page.getByRole('button', { name: 'English', exact: true }).click();
  await page.evaluate(() => document.fonts.ready);
}

async function noSidewaysScroll(page, label) {
  const overflow = await page.evaluate(() => ({ page: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), viewport: window.innerWidth }));
  if (overflow.page > overflow.viewport) throw new Error(`${label}: the page scrolls sideways ${overflow.page} > ${overflow.viewport}`);
  return `${overflow.page}/${overflow.viewport}`;
}

/** Anything drawn past the screen's edge, except inside a box that scrolls or clips on its own (a wide table, P10.3). */
async function nothingClipped(page, label) {
  const clipped = await page.evaluate(() => {
    const vw = window.innerWidth;
    const scrollsItself = (element) => {
      for (let e = element.parentElement; e && e !== document.body; e = e.parentElement) {
        if (['auto', 'scroll', 'hidden', 'clip'].includes(getComputedStyle(e).overflowX)) return true;
      }
      return false;
    };
    return [...document.querySelectorAll('#root *')].flatMap((element) => {
      if (element.closest('[data-testid="preview-bar"]')) return [];
      const box = element.getBoundingClientRect();
      if (!box.width || !box.height || (box.left >= -1 && box.right <= vw + 1) || scrollsItself(element)) return [];
      return [`${element.tagName.toLowerCase()}.${String(element.className).split(' ')[0]} ${Math.round(box.left)}..${Math.round(box.right)}`];
    });
  });
  if (clipped.length) throw new Error(`${label}: drawn past the screen: ${clipped.slice(0, 6).join(' | ')}`);
}

async function checkPaidAds(page, origin, width, lang) {
  const label = `marketing-campaigns-${width}-${lang}`;
  // With Meta's numbers (the counters at full length), then with Meta not set up so the three notices show.
  await open(page, origin, width, lang, '', '/m/campaigns');
  await page.locator('.app-kpis').waitFor({ state: 'visible' });
  await settle(page, `${label}-numbers`);
  await noSidewaysScroll(page, `${label}-numbers`);
  await nothingClipped(page, `${label}-numbers`);
  await open(page, origin, width, lang, '?notices=1&coverage=partial', '/m/campaigns');
  await page.locator('.pa-bar [role="tab"]').first().waitFor({ state: 'visible' });
  await page.locator('.app-notice').nth(2).waitFor({ state: 'visible' });
  // The page head is the shared one-row head: its buttons sit at the row's end, or in the fixed bottom bar on a phone.
  const headRow = width <= 767 ? '.standard-page-top__phone-bar .standard-frame__phone-action' : '.standard-page-top__row--one';
  const headItems = width <= 767 ? `${headRow} > *` : `${headRow} .standard-page-top__actions > *`;
  await page.locator(headItems).first().waitFor({ state: 'visible' });
  await settle(page, label);
  const scroll = await noSidewaysScroll(page, label);
  await nothingClipped(page, label);
  const outside = await page.evaluate(([headRow, headItems]) => {
    const vw = window.innerWidth;
    const rows = [[headRow, headItems], ['.pa-bar', '.pa-bar [role="tab"], .pa-bar [data-picker-trigger]']];
    const out = [];
    for (const [rowSelector, itemSelector] of rows) {
      const row = document.querySelector(rowSelector)?.getBoundingClientRect();
      if (!document.querySelector(itemSelector)) out.push(`nothing in ${rowSelector}`);
      for (const item of document.querySelectorAll(itemSelector)) {
        const box = item.getBoundingClientRect();
        if (!row || box.left < Math.max(0, row.left) - 1 || box.right > Math.min(vw, row.right) + 1) {
          out.push(`${item.textContent.trim().slice(0, 24)} ${Math.round(box.left)}..${Math.round(box.right)}`);
        }
      }
    }
    return out;
  }, [headRow, headItems]);
  if (outside.length) throw new Error(`${label}: clipped header action or tab: ${outside.join(' | ')}`);
  const tabs = await page.locator('.pa-bar [role="tab"]').count();
  if (width > 767 ? tabs !== 5 : tabs < 1 || tabs > 3) throw new Error(`${label}: incorrect visible section count ${tabs}`);
  const notices = await page.locator('.app-notice').evaluateAll((elements) => elements.map((e) => {
    const style = getComputedStyle(e);
    return { background: style.backgroundColor, color: style.color, size: parseFloat(style.fontSize), text: e.textContent.trim().slice(0, 30) };
  }));
  if (notices.length !== 3) throw new Error(`${label}: expected the three notices, found ${notices.length}`);
  const off = notices.filter((n) => n.background !== 'rgb(232, 217, 192)' || n.color !== 'rgb(107, 66, 38)' || n.size < 13);
  if (off.length) throw new Error(`${label}: a notice is off the B1 palette: ${JSON.stringify(off)}`);
  const raw = (await page.locator('.app-notice').allTextContents()).find((t) => /\d{4}-\d{2}-\d{2}|[٠-٩]/.test(t));
  if (raw) throw new Error(`${label}: a notice prints a raw or Arabic-Indic date: «${raw.trim()}»`);
  const selected = page.locator('.pa-bar [role="tab"][aria-selected="true"]');
  const selectedStyle = await selected.evaluate((e) => ({ fill: getComputedStyle(e).backgroundColor, underline: getComputedStyle(e, '::after').borderBottomColor }));
  if (width <= 767 ? selectedStyle.fill !== SAND : selectedStyle.underline !== EARTH) throw new Error(`${label}: the selected section lacks its standard phone fill/desktop underline`);
  await checkPaidAdsControls(page, width, lang, label);
  console.log(`ok ${label}: no-sideways-scroll (${scroll}), nothing past the screen with or without the numbers, ${tabs} tabs and the header actions inside their rows, 3 notices earth on sand with standard dates`);
}

async function selectPaidSection(page, name) {
  const tab = page.getByRole('tab', { name: new RegExp(`^${name}(?:\\s|$)`) });
  if (!(await tab.isVisible().catch(() => false))) {
    const more = page.locator('.pa-bar .standard-tabs__more');
    await more.focus();
    await more.press('Enter');
  }
  await tab.focus();
  await tab.press('Enter');
  await page.locator('.pa-bar [role="tab"][aria-selected="true"]').filter({ hasText: name }).waitFor({ state: 'visible' });
  if (await page.getByRole('dialog').count()) throw new Error(`Paid ads ${name}: the More sheet stayed open`);
}

/** One compact filter of the paid-ads row: its box, the choice it shows, and choosing by name from its opened list. */
function paidFilter(page, key) {
  const trigger = page.locator(`.pa-bar .marketing-filter[data-filter="${key}"] [data-picker-trigger]`);
  const openList = async () => { await trigger.focus(); await trigger.press('Enter'); await page.getByRole('listbox').waitFor({ state: 'visible' }); };
  return {
    trigger,
    shown: async () => (await trigger.locator('.standard-picker-trigger__value').textContent()).trim(),
    options: async () => {
      await openList();
      const options = await page.getByRole('listbox').getByRole('option').evaluateAll((items) => items.map((item) => ({ text: item.textContent.trim(), chosen: item.getAttribute('aria-selected') === 'true' })));
      await page.keyboard.press('Escape');
      await page.getByRole('listbox').waitFor({ state: 'detached' });
      return options;
    },
    choose: async (name) => {
      await openList();
      const option = page.getByRole('option', { name, exact: true });
      await option.focus(); await option.press('Enter');
      await page.getByRole('listbox').waitFor({ state: 'detached' });
      await trigger.filter({ hasText: name }).waitFor({ state: 'visible' });
    },
  };
}

async function checkPaidAdsControls(page, width, lang, label) {
  if (await page.locator('.pa-bar select').count()) throw new Error(`${label}: native Period/Campaign dropdown remains`);
  // One filter mechanism (owner rule 12): the compact boxes, and no pills left beside them.
  if (await page.locator('.pa-bar').getByRole('radio').count()) throw new Error(`${label}: Period/Campaign pills remain beside the filter row`);
  if (await page.locator('.pa-bar .marketing-filter').count() !== 2) throw new Error(`${label}: expected the Period and Campaign filters`);
  const periodWords = (days) => (lang === 'ar' ? `آخر ${days} يوماً` : `Last ${days} days`);
  const allCampaigns = lang === 'ar' ? 'كل الحملات' : 'All campaigns';
  const period = paidFilter(page, 'period'), campaign = paidFilter(page, 'campaign');
  for (const [filter, name] of [[period, lang === 'ar' ? 'الفترة' : 'Period'], [campaign, lang === 'ar' ? 'الحملة' : 'Campaign']]) {
    // The name is the box's own hidden label, read aloud before its choice; display:none would silence it.
    const named = await filter.trigger.locator('.standard-picker-trigger__label').evaluate((e) => (getComputedStyle(e).display === 'none' ? '' : e.textContent.trim()));
    if (named !== name) throw new Error(`${label}: a filter box is named «${named}», not «${name}»`);
  }
  if (await period.shown() !== periodWords(30) || await campaign.shown() !== allCampaigns) throw new Error(`${label}: the filters do not start on 30 days and all campaigns`);
  const periods = await period.options();
  if (periods.map((p) => p.text).join('|') !== [7, 30, 90].map(periodWords).join('|') || periods.filter((p) => p.chosen).map((p) => p.text).join() !== periodWords(30)) throw new Error(`${label}: expected exactly three period choices with 30 days chosen: ${JSON.stringify(periods)}`);
  for (const days of [7, 90, 30, 7]) {
    await period.choose(periodWords(days));
    await page.waitForFunction((want) => {
      const last = window.__paidAdsPreview?.loads.at(-1);
      return last && (Date.parse(last.to) - Date.parse(last.from)) / 86400000 + 1 === want;
    }, days);
  }
  const campaigns = await campaign.options();
  if (campaigns.length !== 4 || campaigns[0].text !== allCampaigns || !campaigns[0].chosen) throw new Error(`${label}: expected All campaigns and all three campaign choices: ${JSON.stringify(campaigns)}`);
  await campaign.choose('حملة مشروع الواحة');
  if (await page.locator('.pa-table tbody tr').count() !== 1) throw new Error(`${label}: campaign identity filter did not keep its one matching row`);
  const sections = lang === 'ar' ? ['الحملات', 'المجموعات', 'الإعلانات', 'العملاء حسب الإعلان', 'تكلفة الحجز'] : ['Campaigns', 'Ad sets', 'Ads', 'Leads by ad', 'Cost per reservation'];
  for (const name of [...sections, sections[0]]) {
    await selectPaidSection(page, name);
    await noSidewaysScroll(page, `${label}-${name}`);
    // The Campaign filter does not apply to Cost per reservation; everywhere else it stays.
    if (await campaign.trigger.count() !== (name === sections[4] ? 0 : 1)) throw new Error(`${label}-${name}: the Campaign filter is ${name === sections[4] ? 'shown' : 'missing'}`);
    const geometry = await page.locator('.pa-bar .standard-tabs__control').evaluate((element) => {
      const track = element.querySelector('[role="tablist"]'), more = element.querySelector('.standard-tabs__more');
      const box = track.getBoundingClientRect(), end = more?.getBoundingClientRect();
      return { overflow: track.scrollWidth > track.clientWidth + 1, tabs: [...track.querySelectorAll('[role="tab"]')].map((tab) => {
        const rect = tab.getBoundingClientRect(), range = document.createRange(); range.selectNodeContents(tab.querySelector('span'));
        const text = range.getBoundingClientRect();
        return { height: rect.height, inside: rect.left >= box.left - 1 && rect.right <= box.right + 1 && text.left >= rect.left - 1 && text.right <= rect.right + 1, clear: !end || rect.right <= end.left + 1 || rect.left >= end.right - 1 };
      }), moreHeight: end?.height ?? null };
    });
    if (geometry.overflow || geometry.tabs.some((tab) => tab.height < (width <= 767 ? 44 : 40) || !tab.inside || !tab.clear) || width <= 767 && (geometry.tabs.length > 3 || geometry.moreHeight < 44 || geometry.moreHeight === null)) throw new Error(`${label}-${name}: clipped, undersized or missing standard section control ${JSON.stringify(geometry)}`);
  }
  if (await period.shown() !== periodWords(7) || await campaign.shown() !== 'حملة مشروع الواحة') throw new Error(`${label}: tab changes lost the period or campaign filter`);
  // The standard field box: 44 px on a phone, 40 px on a computer (P7.1, B3.2).
  const tap = width <= 767 ? 44 : 40;
  const heights = await page.locator('.pa-bar .marketing-filter [data-picker-trigger]').evaluateAll((boxes) => boxes.map((box) => box.getBoundingClientRect().height));
  if (heights.length !== 2 || heights.some((height) => height + 0.5 < tap)) throw new Error(`${label}: filter touch targets ${heights.map(Math.round).join(', ')}, expected two of at least ${tap}px`);
  const commands = await page.evaluate(() => window.__paidAdsPreview.changes + window.__paidAdsPreview.rechecks);
  if (commands) throw new Error(`${label}: filter/tab navigation invoked a business command`);
  console.log(`ok ${label}: one compact filter row, exact7/30/90day reads, all5sections/More/keyboard, preserved campaign identity,${tap}px filters,0business commands`);
}

async function checkManyPaidCampaigns(page, origin, width, lang) {
  const label = `paid-many-campaigns-${width}-${lang}`;
  await open(page, origin, width, lang, '?manyCampaigns=1', '/m/campaigns');
  const picker = page.locator('.pa-bar .marketing-filter[data-filter="campaign"]');
  await picker.waitFor({ state: 'visible' });
  const trigger = picker.locator('[data-picker-trigger]');
  await trigger.focus(); await trigger.press('Enter');
  const search = page.getByRole('combobox', { name: lang === 'ar' ? 'ابحث في الحملة' : 'Search Campaign', exact: true });
  await search.fill('Review campaign 8');
  await page.getByRole('option').filter({ hasText: 'Review campaign 8' }).focus();
  await page.getByRole('option').filter({ hasText: 'Review campaign 8' }).press('Enter');
  await trigger.filter({ hasText: 'Review campaign 8' }).waitFor({ state: 'visible' });
  if (await page.getByRole('dialog').count() || await page.locator('.pa-bar select').count() || await page.locator('.pa-table tbody tr').count() !== 1 || !(await page.locator('.pa-table tbody tr').textContent()).includes('Review campaign 8')) throw new Error(`${label}: searchable campaign selection did not preserve exact row identity/close the picker`);
  await page.setViewportSize({ width: width === 390 ? 1366 : 390, height: width === 390 ? 900 : 844 });
  await noSidewaysScroll(page, label);
  if (!(await trigger.textContent()).includes('Review campaign 8')) throw new Error(`${label}: resizing lost the selected campaign`);
  if (await page.evaluate(() => window.__paidAdsPreview.changes + window.__paidAdsPreview.rechecks)) throw new Error(`${label}: campaign search invoked a business command`);
  console.log(`ok ${label}:9choices use search, long selection/row identity retained across resize,0business commands`);
}

async function checkContentDates(page, origin, width, lang) {
  const label = `marketing-content-dates-${width}-${lang}`;
  await open(page, origin, width, lang, '', '/m/content');
  // A phone draws the requests as cards, each with its due date in its own words.
  const cell = page.locator(width < 768 ? '.rq-due' : 'table td span', { hasText: lang === 'ar' ? 'نوفمبر' : 'November' }).first();
  await cell.waitFor({ state: 'visible' });
  const value = (await cell.textContent()).trim();
  const expected = lang === 'ar' ? /^الأحد 1 نوفمبر( 2026)?$/ : /^Sunday 1 November( 2026)?$/;
  if (!expected.test(value)) throw new Error(`${label}: the due date reads «${value}»`);
  if (/[٠-٩۰-۹]/.test(value)) throw new Error(`${label}: Arabic-Indic digits in «${value}»`);
  console.log(`ok ${label}: «${value}»`);
}

async function checkSocialAccounts(page, origin, width, lang) {
  const label = `marketing-social-${width}-${lang}`;
  await open(page, origin, width, lang, '', '/m/social');
  await page.locator('[data-platform]').nth(5).waitFor({ state: 'visible' });
  const order = await page.locator('[data-platform]').evaluateAll((cards) => cards.map((c) => c.getAttribute('data-platform')));
  if (order.join() !== PLATFORMS.join()) throw new Error(`${label}: platforms ${order.join()}`);
  const chips = await page.locator('[data-platform] .app-status, [data-platform] .standard-status-chip').count();
  if (chips !== 6) throw new Error(`${label}: ${chips} route chips, expected 6`);
  const text = await page.locator('main, #root').first().textContent();
  if (/bundle|bridge/i.test(text)) throw new Error(`${label}: the partner service is named`);
  const lines = await page.locator('[data-platform] .social-account__line').evaluateAll((elements) => elements.map((e) => ({ color: getComputedStyle(e).color, size: parseFloat(getComputedStyle(e).fontSize), text: e.textContent.trim().slice(0, 30) })));
  const faint = lines.filter((line) => line.color !== EARTH || line.size < 14);
  if (lines.length < 6 || faint.length) throw new Error(`${label}: route lines are not earth 14 px: ${JSON.stringify(faint.length ? faint : lines)}`);
  const connections = await page.locator('[data-platform="facebook"] a[href*="/m/connections"]').count();
  if (connections !== 1) throw new Error(`${label}: Facebook does not offer Connections`);
  const scroll = await noSidewaysScroll(page, label);
  console.log(`ok ${label}: six platforms in order with route chips and earth 14 px route lines, Connections offered for Facebook, no-sideways-scroll (${scroll})`);
}

async function checkScheduleReason(page, origin, width, lang) {
  const label = `marketing-schedule-${width}-${lang}`;
  await open(page, origin, width, lang, '', '/m/publishing');
  await page.getByRole('button', { name: lang === 'ar' ? 'جدولة منشور' : 'Schedule publication', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor({ state: 'visible' });
  const button = dialog.getByRole('button', { name: lang === 'ar' ? 'جدولة النشر التلقائي' : 'Schedule automatic publishing', exact: true });
  await button.waitFor({ state: 'visible' });
  if (!(await button.isDisabled())) throw new Error(`${label}: the schedule button is not disabled in the preview`);
  const described = await button.getAttribute('aria-describedby');
  const reason = dialog.locator(`[id=${JSON.stringify(described)}]`);
  if (!described || !(await reason.isVisible())) throw new Error(`${label}: the disabled button has no visible reason`);
  const said = (await reason.textContent()).trim();
  const expected = lang === 'ar' ? 'النشر التلقائي غير مفعّل لهذه الشركة بعد.' : 'Automatic publishing is not switched on for this company yet.';
  if (said !== expected) throw new Error(`${label}: the reason reads «${said}»`);
  const [b, r] = await Promise.all([button.boundingBox(), reason.boundingBox()]);
  if (!b || !r || r.y < b.y + b.height - 1) throw new Error(`${label}: the reason is not under the button`);
  if (r.x < -1 || r.x + r.width > width + 1) throw new Error(`${label}: the reason runs off the screen`);
  const cancel = await dialog.getByRole('button', { name: lang === 'ar' ? 'إلغاء' : 'Cancel', exact: true }).boundingBox();
  if (!cancel || cancel.height > b.height + 1) throw new Error(`${label}: Cancel stretches to ${Math.round(cancel?.height ?? 0)} px beside a ${Math.round(b.height)} px button`);
  const style = await reason.evaluate((e) => ({ color: getComputedStyle(e).color, size: parseFloat(getComputedStyle(e).fontSize) }));
  if (style.color !== EARTH || style.size < 14) throw new Error(`${label}: the reason is ${JSON.stringify(style)}`);
  console.log(`ok ${label}: disabled with «${said}» under it, tied by aria-describedby; Cancel keeps its height`);
}

/** What Meta's reviewers look for on an Instagram post's card, by its own labels: a number without its word is not enough. */
const POST_WORDS = {
  ar: ['المشاهدات', 'التفاعل', 'الإعجابات', 'التعليقات', 'الحفظ', 'الوصول', 'المشاركات'],
  en: ['Views', 'Engagement', 'Likes', 'Comments', 'Saves', 'Reach', 'Shares'],
};

async function checkPostResults(page, origin, width, lang) {
  const label = `marketing-post-results-${width}-${lang}`;
  await open(page, origin, width, lang, '', '/m/social/results');
  const refresh = page.getByRole('button', { name: lang === 'ar' ? 'تحديث الأرقام' : 'Update numbers', exact: true });
  await refresh.waitFor({ state: 'visible' });
  const tells = (text, where) => {
    for (const expected of ['12,400', '10,200', '35', '12:00', lang === 'ar' ? 'ميتا' : 'Meta']) {
      if (!text.includes(expected)) throw new Error(`${label}: missing «${expected}» in the post results ${where}`);
    }
    if (/[٠-٩۰-۹]/.test(text)) throw new Error(`${label}: Arabic-Indic digits in the post results ${where}`);
  };
  // The cards are the first view. Every Instagram card says the whole story, without switching view.
  await page.locator('.post-card').first().waitFor({ state: 'visible' });
  let instagramCards = 0;
  for (const card of await page.locator('.post-card').all()) {
    tells(await card.textContent(), 'cards');
    if (!(await card.locator('[data-platform-mark="instagram"]').count())) continue;
    instagramCards += 1;
    const words = (await card.locator('dt').filter({ visible: true }).allInnerTexts()).map((word) => word.trim());
    for (const word of POST_WORDS[lang]) {
      if (!words.includes(word)) throw new Error(`${label}: an Instagram card does not say «${word}»`);
    }
  }
  if (!instagramCards) throw new Error(`${label}: no Instagram card in the sample`);
  await noSidewaysScroll(page, label);
  await nothingClipped(page, label);
  // The list holds the same numbers.
  await page.getByRole('tab', { name: lang === 'ar' ? 'قائمة' : 'List', exact: true }).click();
  const table = page.locator('table');
  await table.waitFor({ state: 'visible' });
  tells(await table.textContent(), 'list');
  await refresh.click();
  const summary = lang === 'ar' ? 'حُدّثت أرقام منشورين (ميتا 1، النشر التلقائي 1).' : 'Updated 2 posts (Meta 1, automatic publishing 1).';
  const note = page.locator('.app-notice').filter({ hasText: summary });
  await note.waitFor({ state: 'visible' });
  const said = (await note.textContent()).trim();
  if (said !== summary) throw new Error(`${label}: the combined note reads «${said}»`);
  await settle(page, label);
  const scroll = await noSidewaysScroll(page, label);
  await nothingClipped(page, label);
  console.log(`ok ${label}: real results UI, one combined refresh, source and Riyadh as-of time, Latin digits, no-sideways-scroll (${scroll})`);
}

async function checkWorkspacePostResults(page, origin, lang) {
  const label = `marketing-workspace-post-results-${lang}`;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${origin}/marketing-workspace-preview.html#/m/social/results`, { waitUntil: 'networkidle' });
  if (lang === 'en') await page.getByRole('button', { name: 'English', exact: true }).click();
  await page.getByLabel('Role', { exact: true }).selectOption('postResultsOnly');
  // The role opens its first section (Market, seeded from performance.view); post results is its own view under Results.
  await page.evaluate(() => { window.location.hash = '#/m/social/results'; });
  await page.getByRole('button', { name: lang === 'ar' ? 'تحديث الأرقام' : 'Update numbers', exact: true }).waitFor({ state: 'visible' });
  await page.locator('.post-card').first().waitFor({ state: 'visible' });
  await settle(page, label);
  await noSidewaysScroll(page, label);
  await nothingClipped(page, label);
  console.log(`ok ${label}: the results-only role opens the real results UI with performance.view`);
}

/**
 * MW-TABS: the workspace's seven sections (الرئيسية … النتائج, owner 15 December 2026) above the section strip.
 *  - Phone (MB-UI-2, MB-BW-1, MB-BW-2): one section picker, a 44 px button with the open section's name and ▾, named
 *    «القسم: …», never a tab row: the page has exactly one segmented track (the section strip, where the open section
 *    has one) and one «المزيد» at most, the strip's. The picker opens the standard sheet with the seven sections and
 *    «مواد تسويقية», the open one marked; Escape closes it and focus returns to the picker; a pick opens that section.
 *  - Computer (MB-UI-1): all seven in a white track, 16/700 and 40 px, the open one sand with a 1.5 px earth ring, never an
 *    earth fill; on the whole screen nothing but the main button is filled earth (P1.2, B1.3).
 *  - Everywhere: nothing cut, no row that scrolls, the page never scrolls sideways (P6.3, A4, F7).
 */
const TOP = {
  ar: { label: 'أقسام التسويق', items: ['الرئيسية', 'الخطط', 'الحملات', 'المحتوى', 'التفاعل', 'السوق', 'النتائج'], library: 'مواد تسويقية', name: (n) => `القسم: ${n}`, more: 'المزيد' },
  en: { label: 'Marketing sections', items: ['Home', 'Plans', 'Campaigns', 'Content', 'Engagement', 'Market', 'Results'], library: 'Marketing material', name: (n) => `Section: ${n}`, more: 'More' },
};
const TOP_PAGES = [
  { hash: '/m', open: 0 }, { hash: '/m/plans', open: 1 }, { hash: '/m/campaigns', open: 2 }, { hash: '/m/studio', open: 3 },
  { hash: '/m/content', open: 3 }, { hash: '/m/engagement', open: 4 }, { hash: '/m/market', open: 5 }, { hash: '/m/results', open: 6 },
];
// The workspace preview mounts every /m page inside the real MarketingShell (marketing-preview.html only the Studio).
const WORKSPACE_PREVIEW = '/marketing-workspace-preview.html';
const EARTH_FILL = 'rgb(107, 66, 38)';
// The main button's classes in this workspace (the standard Button and the older Studio button).
const MAIN_BUTTON = '.standard-button--main, .app-btn.primary';

async function openWorkspace(page, origin, width, lang, hash) {
  await page.setViewportSize({ width, height: width >= 768 ? 900 : 844 });
  // A fresh document at every width: a goto that only changes the hash keeps the page drawn for the last width.
  await page.goto('about:blank');
  await page.goto(`${origin}${WORKSPACE_PREVIEW}#${hash}`, { waitUntil: 'networkidle' });
  if (lang === 'en') await page.getByRole('button', { name: 'English', exact: true }).click();
  await page.evaluate(() => document.fonts.ready);
}

/** The page's tab-like rows and «المزيد» buttons, the picker, the computer bar, and every earth fill on the screen. */
function readTop(page, words) {
  return page.evaluate(({ label, more, mainButton, earth }) => {
    const vw = window.innerWidth;
    const shown = (e) => { const b = e.getBoundingClientRect(); const s = getComputedStyle(e); return b.width > 0 && b.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
    const box = (e) => { const b = e.getBoundingClientRect(); return { width: b.width, height: b.height, left: b.left, right: b.right }; };
    const cut = (e) => { const b = e.getBoundingClientRect(); return e.scrollWidth > e.clientWidth + 1 || b.left < -1 || b.right > vw + 1; };
    const root = document.querySelector('.mw');
    // A segmented track in the workspace's navigation (the top bar and the strip): the shared section bar's list, or
    // any nav or tablist row in the top bar. A page's own one sub-view switch under the strip is not navigation.
    const tracks = [...root.querySelectorAll('.mw-bar .shell-tabs__list, .mw-links .shell-tabs__list, .mw-bar nav, .mw-bar [role="tablist"]')].filter(shown)
      .map((e) => ({ where: e.closest('.mw-links') ? 'strip' : e.closest('.mw-bar') ? 'top' : 'page', text: e.textContent.trim().replace(/\s+/g, ' ').slice(0, 60) }));
    const mores = [...root.querySelectorAll('button, a')].filter(shown).filter((e) => e.textContent.trim() === more)
      .map((e) => (e.closest('.mw-links') ? 'strip' : e.closest('.mw-bar') ? 'top' : 'page'));
    const picker = [...root.querySelectorAll('.mw-bar button.mw-picker[aria-haspopup="dialog"]')].find(shown);
    const nav = [...root.querySelectorAll('.mw-bar nav')].find((n) => n.getAttribute('aria-label') === label && shown(n));
    const items = nav ? [...nav.querySelectorAll('a')].filter(shown).map((e) => {
      const s = getComputedStyle(e);
      return { text: e.textContent.trim(), current: e.getAttribute('aria-current') === 'page', ...box(e), cut: cut(e), background: s.backgroundColor, ring: s.boxShadow, font: parseFloat(s.fontSize), weight: Number(s.fontWeight) };
    }) : [];
    const scrolls = nav ? [nav, ...nav.querySelectorAll('*')].filter((e) => getComputedStyle(e).overflowX !== 'visible' && e.scrollWidth > e.clientWidth + 1).map((e) => `${e.tagName.toLowerCase()} ${e.scrollWidth}/${e.clientWidth}`) : [];
    const earthFills = [...document.querySelectorAll('#root *')].filter((e) => shown(e) && !e.closest('[data-testid="preview-bar"]')
      && getComputedStyle(e).backgroundColor === earth && !e.matches(mainButton) && !e.closest(mainButton))
      .map((e) => `${e.tagName.toLowerCase()}.${String(e.className).split(' ').filter(Boolean).join('.')} «${e.textContent.trim().slice(0, 24)}»`);
    return {
      tracks, mores, nav: Boolean(nav), items, scrolls, earthFills,
      picker: picker ? { name: picker.getAttribute('aria-label'), text: picker.textContent.trim(), ...box(picker), cut: cut(picker), chevron: picker.querySelectorAll('svg').length } : null,
      page: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), viewport: vw,
    };
  }, { label: words.label, more: words.more, mainButton: MAIN_BUTTON, earth: EARTH_FILL });
}

async function checkTopBar(page, origin, width, lang, spec) {
  const label = `marketing-top-bar-${spec.hash.replace(/\//g, '-').replace(/^-/, '')}-${width}-${lang}`;
  const phone = width < 768;
  const words = TOP[lang];
  const want = words.items[spec.open];
  await openWorkspace(page, origin, width, lang, spec.hash);
  await page.locator('.mw-bar').first().waitFor({ state: 'visible' });
  // The strip measures itself before it settles at this width.
  await page.waitForFunction(() => !document.querySelector('.mw .shell-tabs--measuring'), undefined, { timeout: 15000 });
  await settle(page, label);
  const top = await readTop(page, words);
  const problems = [];
  if (top.page > top.viewport) problems.push(`the page scrolls sideways ${top.page} > ${top.viewport}`);
  let sheetNames = [];
  if (phone) {
    // One segmented track at most, the strip's; one «المزيد» at most, the strip's (MB-BW-1).
    const notStrip = top.tracks.filter((t) => t.where !== 'strip');
    if (notStrip.length || top.tracks.length > 1) problems.push(`${top.tracks.length} segmented tracks (${top.tracks.map((t) => `${t.where} «${t.text}»`).join(' | ')}), expected the strip's alone`);
    if (top.mores.length > 1 || top.mores.some((w) => w !== 'strip')) problems.push(`«${words.more}» ${top.mores.length}× (${top.mores.join(', ')}), expected the strip's alone`);
    const p = top.picker;
    if (!p) problems.push('no section picker in the top bar');
    else {
      if (p.name !== words.name(want)) problems.push(`the picker is named «${p.name}», not «${words.name(want)}»`);
      if (!p.text.includes(want)) problems.push(`the picker shows «${p.text}», not «${want}»`);
      if (p.chevron < 2) problems.push('the picker has no icon and ▾');
      if (p.height + 0.5 < 44 || p.width + 0.5 < 44) problems.push(`the picker is ${Math.round(p.width)}x${Math.round(p.height)}, under 44×44`);
      if (p.cut) problems.push('the picker is cut');
    }
    if (p && !problems.length) {
      const button = page.locator('.mw-bar button.mw-picker[aria-haspopup="dialog"]');
      await button.click();
      const sheet = page.getByRole('dialog');
      await sheet.waitFor({ state: 'visible' });
      const links = await sheet.locator('a').evaluateAll((as) => as.map((a) => ({ text: a.textContent.trim(), current: a.getAttribute('aria-current') === 'page', height: a.getBoundingClientRect().height, background: getComputedStyle(a).backgroundColor })));
      sheetNames = links.map((l) => l.text);
      const expected = [...words.items, words.library];
      if ([...sheetNames].sort().join('|') !== [...expected].sort().join('|')) problems.push(`the sheet holds «${sheetNames.join(' | ')}», not the seven sections and «${words.library}»`);
      const contentAt = sheetNames.indexOf(words.items[3]);
      if (sheetNames.indexOf(words.library) !== contentAt + 1) problems.push(`«${words.library}» is not under «${words.items[3]}»`);
      const marked = links.filter((l) => l.current).map((l) => l.text);
      if (marked.join() !== want) problems.push(`the sheet marks «${marked.join(', ') || 'nothing'}», not «${want}»`);
      // Marked to the eye as well: the open one sand, the others not (B1.3).
      const drawn = links.filter((l) => l.background === SAND).map((l) => l.text);
      if (drawn.join() !== want) problems.push(`the sheet draws «${drawn.join(', ') || 'nothing'}» in sand, not «${want}»`);
      if (links.some((l) => l.height + 0.5 < 44)) problems.push('a sheet item is under 44 px');
      // Escape closes it and focus returns to the picker.
      await page.keyboard.press('Escape');
      await sheet.waitFor({ state: 'detached' });
      const focused = await page.waitForFunction(() => document.activeElement?.matches('.mw-bar button.mw-picker[aria-haspopup="dialog"]'), undefined, { timeout: 5000 }).then(() => true, () => false);
      if (!focused) problems.push('focus did not return to the picker after Escape');
      // A pick opens that section, and the picker then names it.
      const pick = words.items.find((n) => n !== want && n !== words.items[0]);
      await button.click();
      await sheet.waitFor({ state: 'visible' });
      await sheet.locator('a', { hasText: pick }).first().click();
      await sheet.waitFor({ state: 'detached' });
      const named = await page.waitForFunction((name) => document.querySelector('.mw-bar button.mw-picker[aria-haspopup="dialog"]')?.getAttribute('aria-label') === name,
        words.name(pick), { timeout: 15000 }).then(() => true, () => false);
      if (!named) problems.push(`after picking «${pick}» the picker does not name it`);
    }
  } else {
    const openItem = top.items.find((i) => i.current);
    if (!top.nav) problems.push('no top bar on a computer');
    if (top.items.length !== words.items.length) problems.push(`${top.items.length} items on a computer, not all ${words.items.length}`);
    if (openItem?.text !== want) problems.push(`the open item is «${openItem?.text ?? 'nothing'}», not «${want}»`);
    if (openItem && (openItem.background !== SAND || !/rgb\(107, 66, 38\).*inset|inset.*rgb\(107, 66, 38\)/.test(openItem.ring))) {
      problems.push(`the open item is ${openItem.background} with «${openItem.ring}», not sand with an earth ring`);
    }
    const off = top.items.filter((i) => i.font < 16 || i.weight < 700 || i.height + 0.5 < 40 || i.cut);
    if (off.length) problems.push(`items not 16/700 at 40 px or cut: ${off.map((i) => `«${i.text}» ${i.font}/${i.weight} ${Math.round(i.height)}`).join(', ')}`);
    if (top.scrolls.length) problems.push(`the row scrolls inside itself: ${top.scrolls.join(', ')}`);
    // The main button is the only earth fill on the screen (P1.2, B1.2).
    if (top.earthFills.length) problems.push(`earth fills besides the main button: ${top.earthFills.slice(0, 4).join(' | ')}`);
  }
  if (problems.length) throw new Error(`${label}: ${problems.join('; ')}`);
  console.log(`ok ${label}: «${want}» open; ${phone
    ? `one picker «${top.picker.text}», ${top.tracks.length} segmented track (the strip's), «${words.more}» ${top.mores.length}×, sheet of ${sheetNames.length} with «${words.library}» under Content`
    : `all ${top.items.length} in a white track, the open one sand with an earth ring, no earth fill but the main button`}; no-sideways-scroll (${top.page}/${top.viewport})`);
}

/**
 * fix-mkt-chips: the workspace's own pages, Results first. Earth fills only the one main button, never a chosen period
 * or chip; the open period is the standard choice button, sand with a 2 px earth border, «آخر 90 يومًا» at first and
 * «آخر 30 يومًا» once chosen; nothing on the page carries an Arabic-Indic digit (B1.2, B1.3, B6.1, P1.2).
 */
const PERIOD_WORDS = { ar: ['آخر 30 يومًا', 'آخر 90 يومًا', 'آخر 180 يومًا'], en: ['Last 30 days', 'Last 90 days', 'Last 180 days'] };
const SWEEP_PAGES = ['/m', '/m/projects', '/m/rules', '/m/readiness', '/m/campaigns'];

async function checkResultsPeriods(page, origin, width, lang) {
  const label = `marketing-results-periods-${width}-${lang}`;
  await openWorkspace(page, origin, width, lang, '/m/results');
  await page.locator('.mw-page table, .mw-page .app-notice').first().waitFor({ state: 'visible' });
  await settle(page, label);
  const problems = fillAndDigitProblems(await readFillsAndDigits(page));
  const group = page.getByRole('radiogroup', { name: lang === 'ar' ? 'الفترة' : 'Period', exact: true });
  if (!(await group.waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false))) {
    problems.push(`the periods are not the standard choice buttons (no radio group named «${lang === 'ar' ? 'الفترة' : 'Period'}»)`);
    throw new Error(`${label}: ${problems.join('; ')}`);
  }
  const readPeriods = () => group.locator('button').evaluateAll((buttons) => buttons.map((b) => {
    const st = getComputedStyle(b);
    return { text: b.textContent.trim(), chosen: b.getAttribute('aria-checked') === 'true', background: st.backgroundColor, border: `${st.borderTopWidth} ${st.borderTopColor}`, height: b.getBoundingClientRect().height };
  }));
  const look = (periods, want) => {
    if (periods.map((p) => p.text).join('|') !== PERIOD_WORDS[lang].join('|')) problems.push(`the periods read «${periods.map((p) => p.text).join(' | ')}»`);
    const chosen = periods.filter((p) => p.chosen).map((p) => p.text);
    if (chosen.join('|') !== want) problems.push(`«${chosen.join(' | ')}» chosen, not «${want}»`);
    for (const p of periods) {
      if (p.chosen && (p.background !== SAND || p.border !== `2px ${EARTH}`)) problems.push(`chosen «${p.text}» is ${p.background} with a ${p.border} border, not sand with a 2px earth border`);
      if (!p.chosen && (p.background === EARTH || p.background === SAND)) problems.push(`unchosen «${p.text}» is ${p.background}`);
      if (p.height + 0.5 < (width < 768 ? 44 : 40)) problems.push(`«${p.text}» is ${Math.round(p.height)} px tall`);
    }
  };
  look(await readPeriods(), PERIOD_WORDS[lang][1]);
  await group.getByRole('radio', { name: PERIOD_WORDS[lang][0], exact: true }).click();
  await page.locator('.mw-page table, .mw-page .app-notice').first().waitFor({ state: 'visible' });
  await settle(page, `${label}-30`);
  look(await readPeriods(), PERIOD_WORDS[lang][0]);
  problems.push(...fillAndDigitProblems(await readFillsAndDigits(page)).map((p) => `after choosing 30 days: ${p}`));
  // MC-UI-2: the attribution choice under «تفاصيل كل حملة…» is the same standard choice buttons as the period.
  await page.locator('.mw-history > summary').click();
  const credit = page.getByRole('radiogroup', { name: lang === 'ar' ? 'طريقة النسبة' : 'How reservations are credited', exact: true });
  if (!(await credit.waitFor({ state: 'visible', timeout: 10000 }).then(() => true, () => false))) problems.push('no attribution choice named «طريقة النسبة»');
  else {
    const ways = await credit.locator('button').evaluateAll((buttons) => buttons.map((b) => {
      const st = getComputedStyle(b);
      return { text: b.textContent.trim(), standard: b.classList.contains('standard-choice-buttons__choice'), chosen: b.getAttribute('aria-checked') === 'true', background: st.backgroundColor, border: `${st.borderTopWidth} ${st.borderTopColor}`, height: b.getBoundingClientRect().height };
    }));
    const tall = width < 768 ? 44 : 40;
    if (ways.length !== 2 || ways.some((w) => !w.standard)) problems.push(`the attribution choice is not the standard choice buttons: ${JSON.stringify(ways.map((w) => w.text))}`);
    if (ways.filter((w) => w.chosen).length !== 1) problems.push('the attribution choice has no single chosen way');
    for (const w of ways) {
      if (w.height + 0.5 < tall) problems.push(`attribution «${w.text}» is ${Math.round(w.height)} px tall, under ${tall}`);
      if (w.chosen && (w.background !== SAND || w.border !== `2px ${EARTH}`)) problems.push(`chosen attribution «${w.text}» is ${w.background} with a ${w.border} border, not sand with a 2px earth border`);
    }
    problems.push(...fillAndDigitProblems(await readFillsAndDigits(page)).map((p) => `with the details open: ${p}`));
  }
  const scroll = await noSidewaysScroll(page, label);
  if (problems.length) throw new Error(`${label}: ${[...new Set(problems)].join('; ')}`);
  console.log(`ok ${label}: «${PERIOD_WORDS[lang][1]}» then «${PERIOD_WORDS[lang][0]}» chosen, sand with an earth border; earth only on the main button; Latin digits; no-sideways-scroll (${scroll})`);
}

/**
 * Results reads the cost report once on a fresh load: the page reads it, and «تفاصيل كل حملة…» starts from that same
 * report instead of asking for it again. Counted with the preview's own read-order panel, which holds each report read
 * until it is settled. Choosing the other attribution model still reads (once).
 */
async function checkResultsReadsOnce(page, origin) {
  const label = 'marketing-results-reads-once-1366-en';
  await openWorkspace(page, origin, 1366, 'en', '/m');
  await page.getByRole('button', { name: 'Read-order checks', exact: true }).click();
  const panel = page.getByTestId('async-identity-controls');
  await panel.getByLabel('Hold report reads').check();
  const held = panel.locator('li');
  const heldNow = async (count, why) => {
    await page.waitForTimeout(600); // time for a second read to start, if one were coming
    const reads = await held.allInnerTexts();
    if (reads.length !== count) throw new Error(`${label}: ${why}: ${reads.length} report read(s) held, not ${count}: ${JSON.stringify(reads)}`);
    return reads;
  };
  await panel.getByRole('button', { name: 'Results and reservation cost', exact: true }).click();
  await held.first().waitFor({ state: 'visible', timeout: 10000 });
  const [first] = await heldNow(1, 'opening /m/results');
  if (!first.includes('Last touch')) throw new Error(`${label}: the page's read is «${first}», not the last-touch report`);
  await held.first().getByRole('button', { name: 'Resolve', exact: true }).click();
  await page.locator('.mw-page table').first().waitFor({ state: 'visible', timeout: 10000 });
  await heldNow(0, 'after the page\'s own read was settled');
  await page.locator('.mw-history > summary').click();
  await page.locator('.mw-history table').first().waitFor({ state: 'visible', timeout: 10000 });
  await heldNow(0, 'opening «Each campaign, its reservations and corrections»');
  await page.getByRole('radiogroup', { name: 'How reservations are credited', exact: true }).getByRole('radio', { name: 'The client’s first touch', exact: true }).click();
  await held.first().waitFor({ state: 'visible', timeout: 10000 });
  const [other] = await heldNow(1, 'choosing the first-touch model');
  if (!other.includes('First touch')) throw new Error(`${label}: choosing first touch read «${other}»`);
  await held.first().getByRole('button', { name: 'Resolve', exact: true }).click();
  await heldNow(0, 'after the first-touch read was settled');
  await page.getByRole('button', { name: 'Read-order checks', exact: true }).click(); // closing the panel releases any held read
  console.log(`ok ${label}: one report read on a fresh load (last touch), none when the details open, one for first touch`);
}

/**
 * MC-UI-1, MC-RV-2: Paid ads (/m/campaigns, with Meta's campaigns and their row actions) has exactly one earth fill,
 * and it is the page's main button: a primary-styled button or link in the section header, outside every row, whose
 * text is exactly «حملة جديدة» / "New campaign". A row's «تشغيل» is a secondary button (P1.2).
 */
async function checkPaidAdsOneMain(page, origin, width, lang) {
  const label = `marketing-campaigns-one-main-${width}-${lang}`;
  await open(page, origin, width, lang, '', '/m/campaigns');
  await page.locator('.app-kpis').waitFor({ state: 'visible' });
  await page.locator('.pa-actions').first().waitFor({ state: 'visible' });
  await settle(page, label);
  // Only the page itself: the preview's old frame around it (its tab row) is not the real MarketingShell. The shared
  // head draws its main button in the head's row, or in the fixed bottom bar on a phone (drawn in the body, so named too).
  const fills = await page.evaluate(({ earth }) => {
    const shown = (e) => { const b = e.getBoundingClientRect(); const st = getComputedStyle(e); return b.width > 0 && b.height > 0 && st.visibility !== 'hidden' && st.display !== 'none'; };
    const head = document.querySelector('.standard-page-top__row--one');
    const bar = document.querySelector('.standard-page-top__phone-bar');
    const scope = head?.closest('.standard-page-top')?.parentElement ?? document.body;
    return [...scope.querySelectorAll('*'), ...(bar ? bar.querySelectorAll('*') : [])].filter((e) => shown(e) && !e.closest('.app-tab') && getComputedStyle(e).backgroundColor === earth)
      .filter((e, i, all) => !all.some((o) => o !== e && o.contains(e)))
      .map((e) => {
        const control = e.closest('button, a');
        return {
          tag: (control ?? e).tagName.toLowerCase(),
          className: String((control ?? e).className),
          text: (control ?? e).textContent.trim(),
          control: Boolean(control),
          inRow: Boolean(e.closest('.pa-actions')),
          inHead: Boolean(e.closest('.standard-page-top__actions, .standard-page-top__phone-bar')),
        };
      });
  }, { earth: EARTH });
  const want = lang === 'ar' ? 'حملة جديدة' : 'New campaign';
  const name = (f) => `${f.tag}.${f.className.split(' ').filter(Boolean).join('.')} «${f.text.slice(0, 24)}»${f.inRow ? ' (row action)' : ''}`;
  const problems = [];
  if (fills.length !== 1) problems.push(`${fills.length} earth fills, expected the main button alone: ${fills.map(name).slice(0, 5).join(' | ')}`);
  const rows = fills.filter((f) => f.inRow);
  if (rows.length) problems.push(`row actions are earth: ${rows.map(name).slice(0, 5).join(' | ')}`);
  const main = fills.filter((f) => !f.inRow);
  if (main.length === 1) {
    const [f] = main;
    if (f.text !== want) problems.push(`the earth fill reads «${f.text}», not «${want}»`);
    if (!f.inHead) problems.push(`${name(f)} is not in the section header`);
    if (!f.control || !/(?:^|\s)(?:primary|standard-button--main)(?:\s|$)/.test(f.className)) problems.push(`${name(f)} is not a primary-styled button or link`);
  } else if (!main.length) problems.push(`no earth «${want}» outside the rows`);
  if (problems.length) throw new Error(`${label}: ${problems.join('; ')}`);
  console.log(`ok ${label}: one earth fill, ${name(main[0])} in the section header`);
}

async function checkWorkspaceSweep(page, origin, width, lang, hash) {
  const label = `marketing-sweep${hash.replace(/\//g, '-')}-${width}-${lang}`;
  await openWorkspace(page, origin, width, lang, hash);
  await page.locator('.mw-page h1, .mw-page h2, .app-section-head h1, .app-section-head h2').first().waitFor({ state: 'visible' });
  await page.waitForFunction(() => !document.querySelector('.mw-page [role="status"]')?.textContent?.match(/جارٍ التحميل|Loading/), undefined, { timeout: 15000 }).catch(() => {});
  await settle(page, label);
  const problems = fillAndDigitProblems(await readFillsAndDigits(page));
  if (problems.length) throw new Error(`${label}: ${problems.join('; ')}`);
  console.log(`ok ${label}: earth only on the main button, Latin digits`);
}

// The pages whose shared head (MarketingPageHead) has a way back.
const HEAD_PAGES = ['/m/spend', '/m/studio/profiles/00000000-0000-4000-8000-000000000060', '/m/content/00000000-0000-4000-8000-000000001502', '/m/studio/designer/profiles/00000000-0000-4000-8000-000000000100'];
const HEAD_OPENS = 12;

/**
 * A head that measured itself was sometimes left without a size, so a page opened with no way back, title or buttons
 * (MarketingPageHead.css). It failed on some opens only: each page is opened fresh twelve times at each width.
 */
async function checkHeadDrawn(page, origin, width, hash) {
  const label = `marketing-head-drawn${hash.replace(/\//g, '-')}-${width}`;
  const missing = [];
  await page.setViewportSize({ width, height: 900 });
  for (let n = 1; n <= HEAD_OPENS; n += 1) {
    const lang = n % 2 ? 'ar' : 'en';
    await page.goto('about:blank');
    await page.goto(`${origin}/marketing-ui-preview.html?lang=${lang}#${hash}`, { waitUntil: 'networkidle' });
    await page.locator('.marketing-head').first().waitFor({ state: 'attached' });
    await page.evaluate(() => document.fonts.ready);
    const gone = await page.evaluate(() => {
      const head = document.querySelector('.marketing-head');
      const drawn = (e) => {
        if (!e) return false;
        const b = e.getBoundingClientRect();
        return b.width > 0 && b.height > 0 && b.left >= -0.5 && b.right <= innerWidth + 0.5 && e.checkVisibility({ visibilityProperty: true, opacityProperty: true });
      };
      return [['the way back', head.querySelector('.marketing-head__row > a')], ['the title', head.querySelector('h1')], ['a button', head.querySelector('button')]]
        .filter(([, e]) => !drawn(e)).map(([name]) => name);
    });
    if (gone.length) missing.push(`open ${n} (${lang}): ${gone.join(', ')}`);
  }
  if (missing.length) throw new Error(`${label}: the head is not drawn in ${missing.length} of ${HEAD_OPENS} opens: ${missing.join('; ')}`);
  console.log(`ok ${label}: the way back, the title and a button are drawn in ${HEAD_OPENS} of ${HEAD_OPENS} fresh opens`);
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED Marketing rendered checks: no installed Chromium or Edge browser found';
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
    // The preview's pages read some services they cannot reach here; nothing leaves the machine.
    await page.route((url) => url.origin !== server.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/rest/'), (route) => route.abort());
    // Every top-bar case is checked before failing, so one run lists all of them.
    const failures = [];
    // --results-only: only the Results page's checks (its periods and attribution choice, and its one report read).
    if (process.argv.includes('--results-only')) {
      for (const lang of ['ar', 'en']) {
        for (const width of [...new Set([PHONE_WIDTH, 1366])]) {
          try { await checkResultsPeriods(page, server.origin, width, lang); } catch (error) { failures.push(error.message); console.log(`FAIL ${error.message}`); }
        }
      }
      try { await checkResultsReadsOnce(page, server.origin); } catch (error) { failures.push(error.message); console.log(`FAIL ${error.message}`); }
      if (failures.length) throw new Error(`${failures.length} Results checks failed:\n  ${failures.join('\n  ')}`);
      console.log('Marketing Results rendered checks passed.');
      return;
    }
    for (const lang of ['ar', 'en']) {
      for (const width of TOP_WIDTHS) {
        for (const spec of TOP_PAGES) {
          try { await checkTopBar(page, server.origin, width, lang, spec); } catch (error) { failures.push(error.message); console.log(`FAIL ${error.message}`); }
        }
      }
    }
    for (const lang of ['ar', 'en']) {
      for (const width of [...new Set([PHONE_WIDTH, 1366])]) {
        try { await checkResultsPeriods(page, server.origin, width, lang); } catch (error) { failures.push(error.message); console.log(`FAIL ${error.message}`); }
        try { await checkPaidAdsOneMain(page, server.origin, width, lang); } catch (error) { failures.push(error.message); console.log(`FAIL ${error.message}`); }
        for (const hash of SWEEP_PAGES) {
          try { await checkWorkspaceSweep(page, server.origin, width, lang, hash); } catch (error) { failures.push(error.message); console.log(`FAIL ${error.message}`); }
        }
      }
    }
    try { await checkResultsReadsOnce(page, server.origin); } catch (error) { failures.push(error.message); console.log(`FAIL ${error.message}`); }
    if (failures.length) throw new Error(`${failures.length} top-bar, Results or sweep checks failed:\n  ${failures.join('\n  ')}`);
    for (const lang of ['ar', 'en']) {
      for (const width of [390, 350, 1366]) await checkPaidAds(page, server.origin, width, lang);
      for (const width of [390, 1366]) {
        await checkManyPaidCampaigns(page, server.origin, width, lang);
        await checkContentDates(page, server.origin, width, lang);
        await checkSocialAccounts(page, server.origin, width, lang);
        await checkScheduleReason(page, server.origin, width, lang);
        await checkPostResults(page, server.origin, width, lang);
      }
      await checkWorkspacePostResults(page, server.origin, lang);
    }
    // The same top row, and the pages on a tablet, inside the app's own frame, whose side menu takes 280 px of the screen.
    const framed = await startMarketingPreview();
    try {
      const covered = await checkTopRow(await browser.newPage({ reducedMotion: 'reduce' }), framed.origin);
      const cut = await checkTablet(await browser.newPage({ reducedMotion: 'reduce' }), framed.origin);
      const undrawn = [];
      const heads = await browser.newPage({ reducedMotion: 'reduce' });
      for (const hash of HEAD_PAGES) {
        for (const width of [820, 1366]) {
          try { await checkHeadDrawn(heads, framed.origin, width, hash); } catch (error) { undrawn.push(error.message); }
        }
      }
      if (undrawn.length) console.error(`${undrawn.length} page-head checks failed:\n  ${undrawn.join('\n  ')}`);
      if (covered.length) console.error(`${covered.length} top-row checks failed:\n  ${covered.join('\n  ')}`);
      if (cut.length) console.error(`${cut.length} tablet checks failed:\n  ${cut.join('\n  ')}`);
      if (covered.length || cut.length || undrawn.length) throw new Error([...covered, ...cut, ...undrawn].join('\n  '));
    } finally { framed.child.kill('SIGTERM'); }
    console.log('Marketing rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(`FAIL Marketing rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
