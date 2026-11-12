#!/usr/bin/env node
/*
 * Rendered check for Property management → «الأملاك» (PropertiesPage) on the design standard, on sample data only.
 * Starts its own Vite on a free port bound to 127.0.0.1, opens design-standard-property-preview.html at 390×844 and
 * 1366×900 in Arabic and English, and checks: one main button per state, tap sizes (44 on a phone, 40 on a computer),
 * no sideways scroll, contrast, no cut-off text, no request to another origin, /api or /rest, and the key flows
 * (L1 order, units needing attention first with the red edge and reason, saved views, quick chips, the filter sheet
 * with a removable building chip and its history, search and back keeping them (F5), the unit record (L2) with its
 * next step, a reason step, publish at once, setting who is in charge, the buyer as owner, a refused save, view-only
 * access, the add-unit and add-building forms with their duplicate and nobody-in-charge checks, the five states).
 * PROPERTY_PHONE_WIDTH changes the phone width (360 to prove a narrow phone). Exits 1 on failure.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const PREVIEW = '/design-standard-property-preview.html';
const SOURCE = '/src/dev/screens/property/preview.tsx';
const DANGER = 'rgb(142, 47, 34)';
const PHONE = Number(process.env.PROPERTY_PHONE_WIDTH || 390);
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
  throw new Error('Vite did not serve the properties preview within 30 seconds');
}

async function open(page, origin, width, query = '') {
  await page.setViewportSize({ width, height: isPhone(width) ? 844 : 900 });
  await page.goto(`${origin}${PREVIEW}${query}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
}

/**
 * Waits until nothing on the page is moving: every CSS animation and transition has finished and every open sheet or
 * dialog is fully shown (opacity 1, transform none). A sheet fades and slides in over 200 ms (F6); measuring during
 * that blends its text into the backdrop and reads as low contrast on a slow machine. (Copied from mywork.mjs.)
 */
async function settle(page) {
  // An endless animation (a busy spinner) never finishes, so only animations with an end are waited for.
  await page.evaluate(async () => {
    const finite = document.getAnimations().filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().endTime ?? Infinity));
    await Promise.all(finite.map((animation) => animation.finished.catch(() => undefined)));
  });
  await page.waitForFunction(() => document.getAnimations()
    .every((animation) => animation.playState !== 'running' || !Number.isFinite(animation.effect?.getComputedTiming().endTime ?? Infinity))
    && [...document.querySelectorAll('.standard-overlay, .standard-overlay__surface')].every((element) => {
      const style = getComputedStyle(element);
      return style.opacity === '1' && (style.transform === 'none' || style.transform === 'matrix(1, 0, 0, 1, 0, 0)');
    }), null, { timeout: 10000 });
}

/** Waits for the sample data to answer: the screen leaves its loading shapes. */
async function ready(page) {
  await page.waitForFunction(() => {
    const state = document.querySelector('.standard-screen-state');
    return state && state.getAttribute('data-status') !== 'loading';
  }, null, { timeout: 10000 });
}

/** One main button, tap sizes, no sideways scroll, contrast and no cut-off text. */
async function checkBasics(page, label, width, expectedMain) {
  await settle(page);
  const phone = isPhone(width);
  const mainCount = await page.locator('button[data-tone="main"]:visible').count();
  if (mainCount !== expectedMain) throw new Error(`${label}: one-main-button found ${mainCount}, expected ${expectedMain}`);
  const controls = await page.locator('button, a[href], [role="radio"], input[type="checkbox"] + span').evaluateAll((elements) => elements.flatMap((element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    if (style.display === 'none' || style.visibility === 'hidden' || rect.width === 0 || rect.height === 0) return [];
    if (element.closest('.property-preview__note')) return [];
    // A tick's box is drawn inside its whole label, which is the tap target.
    if (element.matches('input[type="checkbox"] + span')) return [];
    return [{ label: element.getAttribute('aria-label') || element.textContent?.trim().slice(0, 40) || element.tagName, width: rect.width, height: rect.height }];
  }));
  const small = controls.filter((c) => c.width < (phone ? 44 : 0) || c.height < (phone ? 44 : 40));
  if (small.length) throw new Error(`${label}: tap-size ${small.slice(0, 6).map((c) => `${c.label} ${Math.round(c.width)}x${Math.round(c.height)}`).join(', ')}`);
  const overflow = await page.evaluate(() => ({ page: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), viewport: window.innerWidth }));
  if (overflow.page > overflow.viewport) throw new Error(`${label}: no-sideways-scroll ${overflow.page} > ${overflow.viewport}`);
  const contrast = await page.evaluate(() => {
    const parse = (value) => {
      const n = value.match(/[\d.]+/g)?.map(Number) || [];
      return { r: n[0] || 0, g: n[1] || 0, b: n[2] || 0, a: n.length > 3 ? n[3] : 1 };
    };
    const over = (f, b) => ({ r: f.r * f.a + b.r * (1 - f.a), g: f.g * f.a + b.g * (1 - f.a), b: f.b * f.a + b.b * (1 - f.a), a: 1 });
    const lum = ({ r, g, b }) => {
      const c = (v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b);
    };
    const visible = (element) => {
      for (let e = element; e; e = e.parentElement) {
        const s = getComputedStyle(e);
        if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false;
      }
      return true;
    };
    const backgroundFor = (element) => {
      const layers = [];
      for (let e = element; e; e = e.parentElement) layers.push(parse(getComputedStyle(e).backgroundColor));
      let background = { r: 255, g: 255, b: 255, a: 1 };
      for (const layer of layers.reverse()) if (layer.a > 0) background = over(layer, background);
      return background;
    };
    // While a sheet is open, only the sheet is measured: the page behind it is dimmed on purpose.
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
      const a = lum(over(fg, background));
      const b = lum(background);
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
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
  const cut = await page.locator('.standard-data-list__card, .pm-props__card, .standard-overlay__surface').evaluateAll((boxes) => boxes.flatMap((box) => {
    const outer = box.getBoundingClientRect();
    return [...box.querySelectorAll('.standard-status-chip, .standard-button, .pm-props__unit-name, .pm-props__next-why, h2')]
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && (element.scrollWidth > element.clientWidth + 1 || rect.left < outer.left - 1 || rect.right > outer.right + 1);
      })
      .map((element) => element.textContent.trim().slice(0, 40));
  }));
  if (cut.length) throw new Error(`${label}: cut-off text ${[...new Set(cut)].slice(0, 5).join(' | ')}`);
  if (await page.locator('select, input[type="date"], input[type="datetime-local"], input[type="time"]').count()) {
    throw new Error(`${label}: a browser dropdown or date box is on the screen`);
  }
  if (/[٠-٩۰-۹]/.test(await page.locator('body').textContent())) throw new Error(`${label}: Arabic-Indic digits on screen`);
  return `one-main-button (${expectedMain}), tap-size (${controls.length}), no-sideways-scroll (${overflow.page}/${overflow.viewport}), contrast (${contrast.checked})`;
}

const asked = (page) => page.evaluate(() => window.propertyPreview.asked.property);
const param = (page, name) => new URL(page.url()).searchParams.get(name);

async function checkList(page, origin, width, lang) {
  const phone = isPhone(width);
  const ar = lang === 'ar';
  const label = `property-${width}-${lang}`;
  await open(page, origin, width, ar ? '' : '?lang=en');
  await ready(page);
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  if (await page.locator('h1').count() !== 1) throw new Error(`${label}: expected one h1`);
  if (await page.locator('.pm-props').first().getAttribute('dir') !== (ar ? 'rtl' : 'ltr')) throw new Error(`${label}: wrong direction`);
  const title = await page.locator('h1').textContent();
  if (!title.includes(ar ? 'الأملاك' : 'Properties') || !title.includes('5')) throw new Error(`${label}: the title with its count reads «${title}»`);
  // L1.1: title, saved views, search and chips, then the list.
  const order = await page.evaluate(() => ['h1', '.standard-list-controls__views', '.standard-list-controls__search', '.standard-list-controls__quick', '.standard-data-list']
    .map((selector) => document.querySelector(selector)?.getBoundingClientRect().top ?? -1));
  if (order.some((top) => top < 0) || order.some((top, i) => i > 0 && top < order[i - 1])) throw new Error(`${label}: L1 order is wrong: ${order.join(', ')}`);
  if (phone ? !await page.locator('.standard-data-list__card').count() : !await page.locator('.standard-data-list__table').count()) throw new Error(`${label}: the list is not ${phone ? 'cards' : 'a table'}`);
  // L1.2: the one main button adds a unit (title row on a computer, bottom bar on a phone).
  const main = page.locator('button[data-tone="main"]:visible');
  if (!(await main.textContent()).includes(ar ? 'إضافة وحدة' : 'Add a unit')) throw new Error(`${label}: the main button is «${await main.textContent()}»`);
  if (phone !== Boolean(await main.evaluate((e) => e.closest('.standard-frame__bottom')))) throw new Error(`${label}: the main button is not ${phone ? 'at the bottom' : 'in the title row'}`);
  // L1.3: units needing attention come first, with the red edge and the reason in words.
  const firstRow = page.locator(phone ? '.standard-data-list__card' : '.standard-data-list__table tbody tr').first();
  const edge = phone ? await firstRow.evaluate((e) => getComputedStyle(e).borderInlineStartColor)
    : await firstRow.locator('td').first().evaluate((e) => getComputedStyle(e).borderInlineStartColor);
  if (edge !== DANGER) throw new Error(`${label}: the first unit has no red edge (${edge})`);
  const reason = await page.locator('.standard-data-list__late-reason').first().textContent();
  if (!(ar ? /خروج لم يكتمل|المالك غير مسجل/ : /Move-out open|No owner recorded/).test(reason)) throw new Error(`${label}: the first unit's reason reads «${reason}»`);
  const lastLate = await page.locator(phone ? '.standard-data-list__card--late' : '.standard-data-list__row--late').count();
  if (lastLate !== 3) throw new Error(`${label}: ${lastLate} units marked as needing attention, expected 3`);
  const basics = await checkBasics(page, label, width, 1);
  if (!ar) {
    for (const text of ['Properties', 'All units', 'Vacant', 'Search the units', 'Add a building', 'Refresh', 'Occupancy unknown']) {
      if (!(await page.locator('body').textContent()).includes(text)) throw new Error(`${label}: English is missing «${text}»`);
    }
    console.log(`ok ${label}: English, LTR, ${basics}`);
    return;
  }

  // Saved views by occupancy, a quick chip and the search go into the URL and narrow the list.
  await page.locator('.standard-list-controls__view', { hasText: 'شاغرة' }).click();
  await page.waitForFunction(() => new URLSearchParams(window.location.search).get('pm-units-view') === 'vacant');
  await page.getByRole('button', { name: 'جاهزة', exact: true }).click();
  await page.waitForFunction(() => new URLSearchParams(window.location.search).get('pm-units-x-readiness') === 'ready');
  await page.getByRole('searchbox', { name: 'بحث في الوحدات', exact: true }).fill('تجريبية 5');
  await page.waitForFunction(() => new URLSearchParams(window.location.search).get('pm-units-q') === 'تجريبية 5');
  await page.waitForFunction(() => document.querySelectorAll('.standard-data-list__row-open, .standard-data-list__card-open').length === 1, null, { timeout: 10000 });
  const lastFilters = await page.evaluate(() => window.propertyPreview.asked.portfolio.at(-1));
  if (lastFilters.q !== 'تجريبية 5' || lastFilters.occupancy !== 'vacant' || lastFilters.readiness !== 'ready') throw new Error(`${label}: the database was asked ${JSON.stringify(lastFilters)}`);

  // F5: open the unit, then back keeps the view, chip and search.
  await page.locator('.standard-data-list__row-open, .standard-data-list__card-open').first().click();
  await page.waitForFunction(() => new URLSearchParams(window.location.search).get('unit') === 'u4');
  await page.locator('#pm-unit-next').waitFor({ state: 'visible' });
  if ((await page.locator('h1').textContent()).trim() !== 'وحدة تجريبية 5') throw new Error(`${label}: the unit page's title is «${await page.locator('h1').textContent()}»`);
  await page.getByRole('button', { name: 'رجوع إلى الأملاك', exact: true }).click();
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  if (await page.getByRole('searchbox', { name: 'بحث في الوحدات', exact: true }).inputValue() !== 'تجريبية 5') throw new Error(`${label}: back lost the search`);
  if (param(page, 'pm-units-view') !== 'vacant' || param(page, 'pm-units-x-readiness') !== 'ready') throw new Error(`${label}: back lost the view or the chip`);
  await page.getByRole('button', { name: 'مسح البحث', exact: true }).click();
  await page.getByRole('button', { name: 'جاهزة', exact: true }).click();
  await page.locator('.standard-list-controls__view', { hasText: 'كل الوحدات' }).click();

  // The filter sheet: a building becomes a removable chip; its history opens in a sheet.
  await page.getByRole('button', { name: 'المزيد من التصفية', exact: true }).click();
  const filters = page.getByRole('dialog', { name: 'المزيد من التصفية', exact: true });
  await filters.waitFor({ state: 'visible' });
  await checkBasics(page, `${label}-filters`, width, phone ? 2 : 2);
  await filters.getByRole('radio', { name: 'برج تجريبي', exact: true }).click();
  await filters.getByRole('button', { name: /^عرض النتائج/ }).click();
  await filters.waitFor({ state: 'detached' });
  if (param(page, 'pm-units-x-building') !== 'b1') throw new Error(`${label}: the building filter is not in the URL`);
  await page.getByRole('button', { name: 'سجل المبنى', exact: true }).click();
  const history = page.getByRole('dialog', { name: 'سجل تغييرات المبنى', exact: true });
  await history.waitFor({ state: 'visible' });
  await history.getByText('تحديث تجريبي للمبنى').waitFor({ state: 'visible' });
  if (!/الثلاثاء 10 نوفمبر · 9:12 ص/.test(await history.textContent())) throw new Error(`${label}: the history's time is not in Riyadh's words`);
  await history.getByRole('button', { name: 'إغلاق', exact: true }).first().click();
  await history.waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'إزالة تصفية المبنى: برج تجريبي', exact: true }).click();
  await page.waitForFunction(() => !new URLSearchParams(window.location.search).get('pm-units-x-building'));
  console.log(`ok ${label}: L1 order, title with count, one main «إضافة وحدة» ${phone ? 'at the bottom' : 'in the title row'}, ${phone ? 'cards' : 'table'}, units needing attention first with the red edge and reason, ${basics}; views, quick chip and search in the URL and kept by back (F5), building filter chip with its history in Riyadh time`);
}

async function checkRecord(page, origin, width) {
  const phone = isPhone(width);
  const label = `property-${width}-record`;
  // L2.2: the next step on a unit that is not ready is «تسجيلها جاهزة», with what blocks it; the reason sheet asks first.
  await open(page, origin, width, '?unit=u1');
  await page.locator('#pm-unit-next').waitFor({ state: 'visible' });
  const order = await page.evaluate(() => ['h1', '#pm-unit-next', '#pm-unit-details', '#pm-unit-charge', '#pm-unit-state', '#pm-unit-owners', '#pm-unit-history']
    .map((selector) => document.querySelector(selector)?.getBoundingClientRect().top ?? -1));
  if (order.some((top) => top < 0) || order.some((top, i) => i > 0 && top < order[i - 1])) throw new Error(`${label}: L2 order is wrong: ${order.join(', ')}`);
  if (!(await page.locator('section[aria-labelledby="pm-unit-next"]').textContent()).includes('ما يمنع الجاهزية')) throw new Error(`${label}: the next step does not say what blocks it`);
  const basics = await checkBasics(page, label, width, 1);
  await page.getByRole('button', { name: 'تسجيلها جاهزة', exact: true }).click();
  const sheet = page.getByRole('dialog');
  await sheet.waitFor({ state: 'visible' });
  await checkBasics(page, `${label}-reason`, width, 2);
  await sheet.getByRole('button', { name: 'تسجيل «جاهزة»', exact: true }).click();
  await sheet.getByText('اكتب السبب.').waitFor({ state: 'visible' });
  await sheet.getByRole('textbox', { name: 'السبب (يُحفظ في السجل)' }).fill('فحص تجريبي');
  await sheet.getByRole('button', { name: 'تسجيل «جاهزة»', exact: true }).click();
  await sheet.waitFor({ state: 'detached' });
  const stateSet = (await asked(page)).find((a) => a.action === 'state_set');
  if (!stateSet || stateSet.payload.field !== 'readiness' || stateSet.payload.value !== 'ready' || stateSet.payload.reason !== 'فحص تجريبي') throw new Error(`${label}: the reason step saved ${JSON.stringify(stateSet)}`);
  await page.locator('section[aria-labelledby="pm-unit-state"]').getByText('جاهزة', { exact: true }).first().waitFor({ state: 'visible' });

  // Publish happens at once, as before; the chip shows it.
  await open(page, origin, width, '?unit=u5');
  await page.getByRole('button', { name: 'نشر', exact: true }).click();
  await page.waitForFunction(() => window.propertyPreview.asked.property.some((a) => a.action === 'marketing_set' && a.payload.value === 'published' && !a.payload.reason));
  await page.locator('section[aria-labelledby="pm-unit-state"]').getByText('منشورة', { exact: true }).first().waitFor({ state: 'visible' });

  // Nobody in charge: the next step sets the manager in a sheet.
  await open(page, origin, width, '?unit=u3');
  await page.getByRole('button', { name: 'تعيين المسؤول', exact: true }).click();
  const assign = page.getByRole('dialog', { name: 'تغيير المسؤول أو المبنى', exact: true });
  await assign.waitFor({ state: 'visible' });
  await checkBasics(page, `${label}-assign`, width, 2);
  await assign.getByRole('radio', { name: 'مدير أملاك تجريبي', exact: true }).click();
  await assign.getByRole('button', { name: 'حفظ', exact: true }).click();
  await assign.waitFor({ state: 'detached' });
  const assigned = (await asked(page)).find((a) => a.action === 'unit_assign');
  if (!assigned || assigned.payload.manager_user_id !== 'sample-manager' || assigned.payload.confirm_no_manager) throw new Error(`${label}: unit_assign saved ${JSON.stringify(assigned)}`);

  // A sold unit's buyer: who has the phone must be said before adding.
  await open(page, origin, width, '?unit=u2');
  await page.locator('#pm-unit-owners').waitFor({ state: 'visible' });
  await page.locator('section[aria-labelledby="pm-unit-owners"]').getByRole('button', { name: 'إضافة المشتري مالكاً', exact: true }).click();
  const buyer = page.getByRole('dialog', { name: 'إضافة المشتري مالكاً', exact: true });
  await buyer.waitFor({ state: 'visible' });
  await buyer.getByText('055 000 0102').waitFor({ state: 'visible' });
  await buyer.getByRole('button', { name: 'إضافة المشتري مالكاً', exact: true }).click();
  await buyer.getByText('اختر من يحمل هذا الجوال قبل الإضافة.').waitFor({ state: 'visible' });
  await checkBasics(page, `${label}-buyer`, width, 2);
  await buyer.getByRole('radio', { name: /^لا، شخص آخر/ }).click();
  await buyer.getByRole('button', { name: 'إضافة المشتري مالكاً', exact: true }).click();
  await buyer.waitFor({ state: 'detached' });
  const added = (await asked(page)).find((a) => a.action === 'buyer_owner_add');
  if (!added || added.payload.phone_match !== 'different' || !String(added.payload.request_key).startsWith('pm-')) throw new Error(`${label}: buyer_owner_add saved ${JSON.stringify(added)}`);

  // A refused at-once step says why beside it, with «إعادة المحاولة».
  await open(page, origin, width, '?unit=u5&save=fail');
  await page.getByRole('button', { name: 'نشر', exact: true }).click();
  await page.locator('section[aria-labelledby="pm-unit-next"]').locator('.standard-failure-banner').waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'إعادة المحاولة', exact: true }).first().waitFor({ state: 'visible' });

  // View only: no step, no main button, no change buttons.
  await open(page, origin, width, '?unit=u1&access=view');
  await page.locator('#pm-unit-next').waitFor({ state: 'visible' });
  if (await page.locator('section[aria-labelledby="pm-unit-state"]').getByRole('button').count()) throw new Error(`${label}: view-only access shows change buttons`);
  await checkBasics(page, `${label}-view`, width, 0);
  console.log(`ok ${label}: L2 order (top, next step, details, in charge, state, owners, history), ${phone ? 'main at the bottom' : 'main in the next step card'}, ${basics}; a reason step asks then saves state_set, publish at once, the manager set in a sheet, the buyer asks who has the phone, a refused step shows its banner, view-only has no steps`);
}

async function checkForms(page, origin, width) {
  const label = `property-${width}-forms`;
  await open(page, origin, width, '?add=unit');
  await ready(page);
  await page.getByRole('radio', { name: 'وحدة خارج المخزون', exact: true }).click();
  const basics = await checkBasics(page, label, width, 1);
  const save = page.locator('button[data-tone="main"]:visible');
  await save.click();
  await page.getByText('اكتب اسم الوحدة.').waitFor({ state: 'visible' });
  await page.getByRole('textbox', { name: 'اسم الوحدة' }).fill('شقة تجريبية 12');
  await save.click();
  // The first press shows both what it may repeat and who will see it.
  await page.getByText('قد يكون هذا مسجلاً من قبل:').waitFor({ state: 'visible' });
  await page.getByText('لا أحد مسؤول عن هذه الوحدة.').first().waitFor({ state: 'visible' });
  if (!await page.getByText('اختر مسؤولاً أو مبنى له مسؤول، أو ضع علامة على «أحفظها بلا مسؤول».').count()) throw new Error(`${label}: the disabled save does not say why`);
  await page.getByRole('textbox', { name: /^إن كان جديداً فعلاً/ }).fill('وحدة أخرى');
  await page.getByText('أحفظها بلا مسؤول', { exact: true }).click();
  await page.locator('button[data-tone="main"]:visible', { hasText: 'حفظها وحدةً جديدة' }).click();
  await page.locator('.pm-props__notice', { hasText: 'حُفظت الوحدة.' }).waitFor({ state: 'visible' });
  const saved = (await asked(page)).find((a) => a.action === 'unit_save');
  if (!saved || saved.payload.duplicate_reason !== 'وحدة أخرى' || saved.payload.confirm_no_manager !== true || saved.payload.label !== 'شقة تجريبية 12') throw new Error(`${label}: unit_save saved ${JSON.stringify(saved)}`);
  if (param(page, 'add')) throw new Error(`${label}: the form did not go back to the list`);
  await checkBasics(page, `${label}-saved`, width, 1);

  await open(page, origin, width, '?add=building');
  await ready(page);
  await page.getByRole('textbox', { name: 'الاسم بالعربية' }).fill('برج تجريبي');
  await page.locator('button[data-tone="main"]:visible').click();
  await page.getByText('مبنى لا يمكنك فتحه').waitFor({ state: 'visible' });
  await page.getByRole('textbox', { name: /^إن كان جديداً فعلاً/ }).fill('مبنى آخر');
  await page.locator('button[data-tone="main"]:visible', { hasText: 'حفظه مبنىً جديداً' }).click();
  await page.locator('.pm-props__notice', { hasText: 'حُفظ المبنى.' }).waitFor({ state: 'visible' });
  const building = (await asked(page)).find((a) => a.action === 'building_save');
  if (!building || building.payload.duplicate_reason !== 'مبنى آخر' || !String(building.payload.request_key).startsWith('pm-')) throw new Error(`${label}: building_save saved ${JSON.stringify(building)}`);

  await open(page, origin, width, '?add=unit&access=view');
  await page.locator('.standard-state--no-access').waitFor({ state: 'visible' });
  await open(page, origin, width, '?add=unit&buildings=many');
  await ready(page);
  await checkBasics(page, `${label}-many-buildings`, width, 1);
  if (!await page.locator('.standard-search-picker').count()) throw new Error(`${label}: ten buildings are not a search picker`);
  console.log(`ok ${label}: add unit (${basics}) asks the name, shows duplicates and who will see it with the disabled save's reason, saves with reason and confirm, back to the list with its message; add building with its duplicate reason; no access without manage; ten buildings use the search picker`);
}

const STATES = { loading: 0, empty: 1, failed: 0, 'no-access': 0 };

async function checkStatus(page, origin, width, status) {
  const label = `property-${width}-${status}`;
  await open(page, origin, width, `?status=${status}`);
  if (status === 'loading') {
    await page.locator('.standard-loading[data-shown]').waitFor({ state: 'attached' });
    if (await page.locator('.standard-loading').first().getAttribute('aria-busy') !== 'true') throw new Error(`${label}: loading is not busy`);
  } else if (status === 'empty') {
    await page.locator('.standard-state--empty').waitFor({ state: 'visible' });
    if (!(await page.locator('button[data-tone="main"]:visible').textContent()).includes('إضافة وحدة')) throw new Error(`${label}: the first action is not «إضافة وحدة»`);
  } else if (status === 'failed') {
    await page.locator('.standard-failure-banner').waitFor({ state: 'visible' });
    if (!await page.getByRole('button', { name: 'إعادة المحاولة', exact: true }).count()) throw new Error(`${label}: no «إعادة المحاولة»`);
  } else {
    await page.locator('.standard-state--no-access').waitFor({ state: 'visible' });
  }
  if (await page.locator('h1').count() !== 1) throw new Error(`${label}: expected one h1`);
  console.log(`ok ${label}: ${await checkBasics(page, label, width, STATES[status])}`);
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED Properties rendered checks: no installed Chromium or Edge browser found';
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
    // Reduced motion for the whole context, and checkBasics still waits for every animation to finish (settle).
    const context = await browser.newContext({ reducedMotion: 'reduce' });
    const page = await context.newPage();
    // DESIGN_CPU_THROTTLE=6 slows the CPU as a slow CI machine would (Chromium only), to prove the waits hold.
    const throttle = Number(process.env.DESIGN_CPU_THROTTLE);
    if (Number.isFinite(throttle) && throttle > 1) {
      const cdp = await context.newCDPSession(page);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle });
      console.log(`CPU throttled ${throttle}x`);
    }
    const outside = [];
    page.on('request', (request) => {
      const target = new URL(request.url());
      if (!['http:', 'https:'].includes(target.protocol)) return;
      if (target.origin !== server.origin || target.pathname.startsWith('/api/') || target.pathname.startsWith('/rest/')) outside.push(request.url());
    });
    for (const width of [PHONE, 1366]) {
      for (const lang of ['ar', 'en']) await checkList(page, server.origin, width, lang);
      await checkRecord(page, server.origin, width);
      await checkForms(page, server.origin, width);
      for (const status of Object.keys(STATES)) await checkStatus(page, server.origin, width, status);
    }
    if (outside.length) throw new Error(`requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
    console.log('ok property preview: no request to another origin, /api or /rest');
    console.log('Properties rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(`FAIL Properties rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
