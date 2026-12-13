#!/usr/bin/env node
/*
 * Rendered check for the generic Records screens on the design standard (RecordListPage, RecordFormPage with its field
 * types, TableView, ViewEditor, RecordFilesPanel, ListingMessageModal, MarketingTabPane), on sample data only. Starts
 * its own Vite on a free port bound to 127.0.0.1, opens design-standard-records-preview.html at 390×844 and 1366×900
 * in Arabic and English, and checks: one main button per state, tap sizes (44 on a phone, 40 on a computer), no
 * sideways scroll, contrast and text size, no cut-off text, no browser dropdown or date box, Latin digits, no request
 * to another origin, /api or /rest, and the key flows (search kept by the browser's Back with focus on the row, the
 * record's title takes focus, every field type on its piece, a save returns to the list, a refused save is shown in
 * view and keeps the typing, a missing required field, a refused inline save, deleting says it cannot be undone, the
 * view editor, the files panel, the marketing tab, the listing message, view-only access, the states, a client's
 * whole mobile number in its phone box, FORM-UI-360). Exits 1 on
 * failure. RECORDS_PHONE_WIDTH (or DESIGN_PHONE_WIDTH) tries a narrower phone (e.g. 360); DESIGN_CPU_THROTTLE=6 slows
 * the CPU as a slow CI machine would.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const PREVIEW = '/design-standard-records-preview.html';
const SOURCE = '/src/dev/screens/records/preview.tsx';
const PHONE_WIDTH = Number(process.env.RECORDS_PHONE_WIDTH || process.env.DESIGN_PHONE_WIDTH || 390);
const isPhone = (width) => width < 768;
const RECORD = (n) => `77777777-0000-4000-8000-${String(1000 + n).padStart(12, '0')}`;
const LIST = '/model/sample_listings';
/** DF-BW-2: the list's create button names the job: «إضافة إلى عقارات تجريبية» for the sample record type. */
const NEW_AR = 'إضافة إلى عقارات تجريبية';
const NEW_EN = 'Add to Sample properties';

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
  throw new Error('Vite did not serve the Records preview within 30 seconds');
}

async function open(page, origin, width, query = '') {
  await page.setViewportSize({ width, height: isPhone(width) ? 844 : 900 });
  await page.goto(`${origin}${PREVIEW}${query}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
}

/** One main button, tap sizes, no sideways scroll, contrast, no cut-off text and no browser boxes. */
async function checkBasics(page, label, width, expectedMain) {
  await settle(page, label);
  const mainCount = await page.locator('button[data-tone="main"]:visible').count();
  if (mainCount !== expectedMain) throw new Error(`${label}: one-main-button found ${mainCount}, expected ${expectedMain}`);
  const phone = isPhone(width);
  const controls = await page.locator('button, a[href], label.standard-file-input, label:has(> input[type="checkbox"]), input[type="checkbox"]:not(label > input)').evaluateAll((elements) => elements.flatMap((element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    if (style.display === 'none' || style.visibility === 'hidden' || rect.width === 0 || rect.height === 0) return [];
    if (element.closest('.design-screens__note, .records-preview__toasts')) return [];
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
    const failures = [];
    let checked = 0;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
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
  const cut = await page.locator('.standard-button, .standard-status-chip, .standard-filter-chip')
    .evaluateAll((elements) => elements.filter((element) => {
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && element.scrollWidth > element.clientWidth + 1;
    }).map((element) => element.textContent.trim().slice(0, 40)));
  if (cut.length) throw new Error(`${label}: cut-off text ${[...new Set(cut)].slice(0, 5).join(' | ')}`);
  if (await page.locator('select, input[type="date"], input[type="datetime-local"], input[type="time"]').count()) {
    throw new Error(`${label}: a browser dropdown or date box is on the screen`);
  }
  if (/[٠-٩۰-۹]/.test(await page.locator('body').textContent())) throw new Error(`${label}: Arabic-Indic digits on screen`);
  return `one-main-button (${expectedMain}), tap-size (${controls.length}), no-sideways-scroll (${overflow.page}/${overflow.viewport}), contrast (${contrast.checked})`;
}


/** Shows the list as a table or as cards (the choice is kept per model, as a person's would be). */
async function showAs(page, mode) {
  const choice = page.getByRole('radio', { name: mode, exact: true });
  if (await choice.getAttribute('aria-checked') !== 'true') await choice.click();
  await page.locator(mode === 'جدول' || mode === 'Table' ? '[data-record-row]' : '[data-record-card]').first().waitFor({ state: 'visible' });
}

const visibleMain = async (page) => (await page.locator('button[data-tone="main"]:visible').first().textContent()).trim();
const path = (page) => decodeURIComponent(new URL(page.url()).pathname.replace(PREVIEW, ''));
const listShown = (page) => page.locator('[data-model="sample_listings"]').waitFor({ state: 'visible' });
const formShown = (page) => page.locator('[data-record-form="sample_listings"] .standard-page-top h1').waitFor({ state: 'visible' });

/** The list in one language: title and count, the one main button, the table and its row actions. */
async function checkList(page, origin, width, lang) {
  const ar = lang === 'ar';
  const label = `records-list-${width}-${lang}`;
  await open(page, origin, width, ar ? '' : '?lang=en');
  await listShown(page);
  if (await page.locator('h1').count() !== 1) throw new Error(`${label}: expected one h1`);
  if (await page.locator('.records-screen').first().getAttribute('dir') !== (ar ? 'rtl' : 'ltr')) throw new Error(`${label}: wrong direction`);
  const title = (await page.locator('.standard-page-top h1').textContent()).trim();
  if (!title.startsWith(ar ? 'عقارات تجريبية' : 'Sample properties') || !title.includes('60')) throw new Error(`${label}: title «${title}»`);
  if (await visibleMain(page) !== (ar ? NEW_AR : NEW_EN)) throw new Error(`${label}: the main button is «${await visibleMain(page)}»`);
  if (isPhone(width) && !await page.locator('.standard-frame__phone-action button[data-tone="main"]').count()) throw new Error(`${label}: «${NEW_AR}» is not in the phone's bottom bar`);
  // UI-REC-3: a phone opens cards, a computer a table; each shows the first 25.
  const unit = isPhone(width) ? '[data-record-card]' : '[data-record-row]';
  if (await page.locator(unit).count() !== 25) throw new Error(`${label}: the first page does not show 25 ${isPhone(width) ? 'cards' : 'rows'}`);
  const basics = await checkBasics(page, label, width, 1);
  if (isPhone(width)) {
    // The cards are on the standard: Latin dates (checked in basics), a status chip, no coloured stripe, a 44 px tick.
    if (!await page.locator('[data-record-card] .standard-status-chip').count()) throw new Error(`${label}: cards have no status chip`);
    const tick = await page.locator('[data-record-card] label.records-tick').first().boundingBox();
    if (!tick || tick.width < 44 || tick.height < 44) throw new Error(`${label}: the card's selection is ${tick?.width}x${tick?.height}`);
    if (ar && !(await page.locator('[data-record-card]').first().textContent()).match(/\d/)) throw new Error(`${label}: the card shows no date`);
    // A person can still choose the table; tap targets hold there too.
    await showAs(page, ar ? 'جدول' : 'Table');
    await checkBasics(page, `${label}-table`, width, 1);
    await showAs(page, ar ? 'بطاقات' : 'Cards');
  }
  console.log(`ok ${label}: title with count, «${ar ? NEW_AR : NEW_EN}» ${isPhone(width) ? 'in the bottom bar, cards by default (chip, 44 px tick, Latin date), table on request' : 'in the title row, 25 rows'}, ${basics}`);
}

/** C1/C2: search kept by the browser's Back, focus on the title then back on the row; a save returns to the list. */
async function checkOpenAndBack(page, origin, width) {
  const label = `records-open-${width}`;
  await open(page, origin, width);
  await listShown(page);
  await page.getByRole('searchbox', { name: 'بحث في السجلات', exact: true }).fill('TEST-007');
  await page.waitForFunction(() => document.querySelectorAll('[data-record-open]').length === 1);
  await page.locator(`[data-record-open="${RECORD(7)}"]`).click();
  await formShown(page);
  if (!await page.evaluate(() => document.activeElement?.matches('[data-record-form] .standard-page-top h1'))) throw new Error(`${label}: focus is not on the record's title`);
  if (await visibleMain(page) !== 'حفظ') throw new Error(`${label}: the record's main button is «${await visibleMain(page)}»`);
  const formBasics = await checkBasics(page, `${label}-form`, width, 1);
  // Every field type the sample has is drawn, on the standard pieces where the standard has one.
  const types = await page.locator('[data-field-type]').evaluateAll((els) => [...new Set(els.map((e) => e.getAttribute('data-field-type')))]);
  for (const type of ['text', 'dropdown', 'currency', 'number', 'phone', 'email', 'date', 'datetime', 'checkbox', 'multiselect', 'lookup', 'assignee', 'range', 'url', 'multi_link', 'textarea', 'table']) {
    if (!types.includes(type)) throw new Error(`${label}: the form does not draw a ${type} field (${types.join(', ')})`);
  }
  // Computed fields (the number, the formula) are read-only boxes with their stored value.
  if (!await page.locator('.records-readonly', { hasText: 'TEST-007' }).count()) throw new Error(`${label}: the record number is not shown read-only`);
  if (!await page.locator('[data-field-type="phone"] .standard-phone-field').count()) throw new Error(`${label}: phone is not the standard phone box`);
  // UI-REC-4: three statuses are buttons with «إضافة خيار»; nine cities stay a search picker.
  if (!await page.locator('[data-field-type="dropdown"] [role="radiogroup"]').count()) throw new Error(`${label}: a short dropdown is not buttons`);
  if (!await page.locator('[data-field-type="dropdown"]').getByRole('button', { name: 'إضافة خيار' }).count()) throw new Error(`${label}: no «إضافة خيار»`);
  if (!await page.locator('[data-field-type="dropdown"] [data-picker-trigger]').count()) throw new Error(`${label}: a long dropdown is not a search picker`);
  if (!await page.locator('[data-field-type="multiselect"] [role="group"] [aria-pressed]').count()) throw new Error(`${label}: a short multi-choice is not buttons`);
  // UI-REC-1: the range boxes say «من» / «إلى» on one line.
  for (const box of await page.locator('.records-range label').all()) {
    const h = await box.evaluate((el) => el.getBoundingClientRect().height);
    if (h > 26) throw new Error(`${label}: a range label wraps (${h}px)`);
  }
  // UI-REC-2: on a phone the table field is cards, no sideways table.
  if (isPhone(width)) {
    await page.locator('[data-field-type="table"]').getByRole('button', { name: 'إضافة صف' }).click();
    if (!await page.locator('[data-field-type="table"] .records-row-card').count() || await page.locator('[data-field-type="table"] table').count()) {
      throw new Error(`${label}: the table field is not cards on a phone`);
    }
  }
  // UI-REC-9: the money box's label is said once (inside the box).
  if (await page.locator('[data-field-type="currency"] .records-label').count()) throw new Error(`${label}: «السعر» is labelled twice`);
  // BW-3: the money box reads Arabic-Indic digits.
  const price = page.getByRole('textbox', { name: /السعر/ });
  await price.fill('\u0669\u0660\u0660\u0660\u0660\u0660');
  if (await price.inputValue() === '') throw new Error(`${label}: the money box dropped Arabic-Indic digits`);
  if (!await page.locator('[data-field-type="checkbox"] [role="switch"]').count()) throw new Error(`${label}: yes/no is not the standard switch`);
  if (!await page.locator('[data-field-type="date"] .standard-date-picker').count()) throw new Error(`${label}: date is not the standard picker`);
  // C1: the browser's Back returns to the list with its search; C2: focus on the row's open button.
  await page.goBack();
  await listShown(page);
  if (await page.getByRole('searchbox', { name: 'بحث في السجلات', exact: true }).inputValue() !== 'TEST-007') throw new Error(`${label}: Back lost the search`);
  await page.waitForFunction((id) => document.activeElement?.getAttribute('data-record-open') === id, RECORD(7));
  // A save returns to the list (the form's entry is replaced), with the change in it.
  await page.locator(`[data-record-open="${RECORD(7)}"]`).click();
  await formShown(page);
  const name = page.getByRole('textbox', { name: /اسم العقار/ });
  await name.fill('عقار تجريبي 7 (معدّل)');
  await page.locator('button[data-tone="main"]:visible', { hasText: 'حفظ' }).click();
  await listShown(page);
  if (path(page) !== LIST) throw new Error(`${label}: the save did not return to the list (${path(page)})`);
  await page.waitForFunction(() => document.body.textContent.includes('عقار تجريبي 7 (معدّل)'));
  console.log(`ok ${label}: search kept by Back with focus on the row, focus on the title, every field type on its piece, a save returns to the list with the change; form ${formBasics}`);
}

/** C3 and lesson 3: a refused save is in view, says why and keeps the typing; a required field; a refused inline save. */
async function checkRefusals(page, origin, width) {
  const label = `records-refused-${width}`;
  await open(page, origin, width, '?save=refuse&start=record');
  await formShown(page);
  const name = page.getByRole('textbox', { name: /اسم العقار/ });
  await name.fill('اسم لن يُحفظ');
  await page.locator('button[data-tone="main"]:visible', { hasText: 'حفظ' }).click();
  const banner = page.locator('[data-failure-in-view] .standard-failure-banner');
  await banner.waitFor({ state: 'visible' });
  const text = await banner.textContent();
  if (!text.includes('لم يُحفظ السجل')) throw new Error(`${label}: the refusal reads «${text}»`);
  if (/اتصال|connection/i.test(text)) throw new Error(`${label}: a refusal speaks of the connection`);
  const inView = await banner.evaluate((el) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight; });
  if (!inView) throw new Error(`${label}: the refusal is not in view`);
  if (await name.inputValue() !== 'اسم لن يُحفظ') throw new Error(`${label}: the refused save lost the typing`);
  await checkBasics(page, `${label}-banner`, width, 1);
  // A required field missing is said in the banner, not a toast.
  await open(page, origin, width, '?start=new');
  await formShown(page);
  await page.locator('button[data-tone="main"]:visible', { hasText: 'حفظ' }).click();
  await page.locator('[data-failure-in-view]', { hasText: 'الحقل مطلوب: اسم العقار' }).waitFor({ state: 'visible' });
  // A refused inline save keeps the edit open and says why (it used to say «تم الحفظ»).
  await open(page, origin, width, '?save=refuse');
  await listShown(page);
  await showAs(page, 'جدول');
  await page.locator(`[data-record-row="${RECORD(2)}"] td`).nth(1).click();
  await page.locator(`[data-record-row="${RECORD(2)}"][data-editing]`).waitFor({ state: 'visible' });
  await page.locator(`[data-record-row="${RECORD(2)}"]`).getByRole('button', { name: /حفظ تعديل/ }).click();
  await page.locator(`[data-record-row="${RECORD(2)}"] [role="alert"]`, { hasText: 'لم يُحفظ السجل' }).waitFor({ state: 'visible' });
  // RV-5: inline editing only picks from the existing choices; adding a choice is a record-form action.
  if (await page.locator(`[data-record-row="${RECORD(2)}"]`).getByRole('button', { name: 'إضافة خيار' }).count()) {
    throw new Error(`${label}: an inline table cell offers «إضافة خيار»`);
  }
  console.log(`ok ${label}: a refused save is in view, in words, with the typing kept; a missing required field is said in the banner; a refused inline save stays open and says why and offers no «إضافة خيار»`);
}

/** BW-4: deleting from the form returns to the list with its search, as the one list entry in history. */
async function checkDeleteFromForm(page, origin, width) {
  const label = `records-form-delete-${width}`;
  // A fresh tab, so its history holds only this flow.
  const tab = await page.context().newPage();
  try {
    await open(tab, origin, width);
    await listShown(tab);
    await tab.getByRole('searchbox', { name: 'بحث في السجلات', exact: true }).fill('مباع');
    await tab.waitForFunction(() => document.querySelectorAll('[data-record-open]').length === 20);
    const id = await tab.locator('[data-record-open]').first().getAttribute('data-record-open');
    await tab.locator(`[data-record-open="${id}"]`).click();
    await formShown(tab);
    const historyAtRecord = await tab.evaluate(() => window.history.length);
    await tab.getByRole('button', { name: 'حذف', exact: true }).click();
    const confirm = tab.getByRole('dialog', { name: 'حذف السجل' });
    await confirm.getByRole('button', { name: 'حذف السجل نهائياً', exact: true }).click();
    await listShown(tab);
    if (await tab.getByRole('searchbox', { name: 'بحث في السجلات', exact: true }).inputValue() !== 'مباع') throw new Error(`${label}: the delete lost the list's search`);
    await tab.waitForFunction(() => document.querySelectorAll('[data-record-open]').length === 19);
    if (await tab.locator(`[data-record-open="${id}"]`).count()) throw new Error(`${label}: the deleted record is still listed`);
    if (await tab.evaluate(() => window.history.length) > historyAtRecord) throw new Error(`${label}: the delete pushed another history entry`);
    // One Back leaves the list (no second list entry behind it).
    await tab.goBack();
    await tab.waitForFunction(() => !document.querySelector('[data-model="sample_listings"]'));
    console.log(`ok ${label}: deleting from the form returns to the list with «مباع» kept and the record gone; one Back leaves`);
  } finally {
    await tab.close();
  }
}

/** Deleting cannot be undone, so it asks and says so; the view editor; selection. */
async function checkDeleteAndViews(page, origin, width) {
  const label = `records-delete-${width}`;
  await open(page, origin, width);
  await listShown(page);
  await showAs(page, 'جدول');
  await page.locator(`[data-record-row="${RECORD(3)}"]`).getByRole('button', { name: /^حذف / }).click();
  const confirm = page.getByRole('dialog', { name: 'حذف السجل' });
  await confirm.waitFor({ state: 'visible' });
  if (!(await confirm.textContent()).includes('لا يمكن التراجع')) throw new Error(`${label}: deleting does not say it cannot be undone`);
  await checkBasics(page, `${label}-confirm`, width, 1);
  await confirm.getByRole('button', { name: 'حذف السجل نهائياً', exact: true }).click();
  await confirm.waitFor({ state: 'detached' });
  if (await page.locator(`[data-record-row="${RECORD(3)}"]`).count()) throw new Error(`${label}: the record is still listed`);
  // Selecting rows shows the bulk actions.
  await page.getByRole('checkbox', { name: 'تحديد عقار تجريبي 1', exact: true }).check();
  await page.locator('.records-selection').waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'إلغاء التحديد', exact: false }).first().click().catch(() => undefined);
  // The view editor is the standard sheet.
  await page.getByRole('button', { name: 'عرض جديد', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'عرض جديد' });
  await editor.waitFor({ state: 'visible' });
  // The sheet's own main button, plus (on a computer) the page's «سجل جديد» behind it, as Legal's new-request sheet.
  const editorBasics = await checkBasics(page, `${label}-view-editor`, width, 2);
  await editor.getByRole('textbox', { name: 'اسم العرض (عربي)' }).fill('عرض تجريبي').catch(() => undefined);
  await editor.getByRole('button', { name: 'إنشاء العرض', exact: true }).click();
  await editor.waitFor({ state: 'detached' });
  console.log(`ok ${label}: delete asks and says it cannot be undone, then the row goes; selection shows the bulk actions; the view editor sheet ${editorBasics}`);
}

/** The record's files and marketing tab, and the listing message pop-up. */
async function checkPanels(page, origin, width) {
  const label = `records-panels-${width}`;
  await open(page, origin, width, '?start=record');
  await formShown(page);
  const files = page.locator('section.records-panel', { hasText: 'مخطط تجريبي' });
  await files.waitFor({ state: 'visible' });
  // UI-REC-6: unlinking is a quiet button; the red one is only inside the confirmation.
  const unlinkButton = files.getByRole('button', { name: /^إلغاء الربط — مخطط تجريبي/ });
  if (await unlinkButton.getAttribute('data-tone') === 'danger') throw new Error(`${label}: unlink is red outside the confirmation`);
  await unlinkButton.click();
  const unlink = page.getByRole('dialog');
  await unlink.waitFor({ state: 'visible' });
  await unlink.getByRole('button', { name: 'إلغاء', exact: true }).click().catch(async () => { await page.keyboard.press('Escape'); });
  await unlink.waitFor({ state: 'detached' });
  await page.getByRole('tab', { name: 'التسويق' }).click().catch(async () => {
    await page.getByRole('button', { name: /المزيد/ }).first().click();
    await page.getByRole('button', { name: 'التسويق', exact: true }).click();
  });
  await page.getByText('منشورات المطوّر', { exact: true }).waitFor({ state: 'visible' });
  const marketing = await checkBasics(page, `${label}-marketing`, width, 1);
  await open(page, origin, width, '?start=message');
  const message = page.getByRole('dialog', { name: 'رسالة الإعلان' });
  await message.waitFor({ state: 'visible' });
  const messageBasics = await checkBasics(page, `${label}-message`, width, 1);
  // RV-1: an approve that is only kept on this device (queued) keeps the pop-up and its edits and says so.
  await open(page, origin, width, '?start=message-ready&save=queue');
  const ready = page.getByRole('dialog', { name: 'إنشاء رسالة الإعلان' });
  await ready.waitFor({ state: 'visible' });
  await ready.getByRole('textbox', { name: 'النص العربي' }).fill('نص معدّل لن يُفقد');
  await ready.getByRole('button', { name: 'اعتماد وحفظ', exact: true }).click();
  await ready.locator('[data-queued-note]', { hasText: 'حُفظت الرسالة على هذا الجهاز وتنتظر الاتصال؛ اعتمدها مرة أخرى عند عودته' }).waitFor({ state: 'visible' });
  if (await ready.getByRole('textbox', { name: 'النص العربي' }).inputValue() !== 'نص معدّل لن يُفقد') throw new Error(`${label}: a queued approve lost the edits`);
  if (await page.locator('.records-preview__toasts', { hasText: 'تم حفظ رسالة الإعلان' }).count()) throw new Error(`${label}: a queued approve says it was saved`);
  // A save the server takes closes the pop-up.
  await open(page, origin, width, '?start=message-ready');
  const saved = page.getByRole('dialog', { name: 'إنشاء رسالة الإعلان' });
  await saved.getByRole('button', { name: 'اعتماد وحفظ', exact: true }).click();
  await saved.waitFor({ state: 'detached' });
  // UI-REC-7: a start failure in plain words, said once, with the reason under the disabled «اعتماد وحفظ».
  await open(page, origin, width, '?start=message-new');
  const fresh = page.getByRole('dialog', { name: 'إنشاء رسالة الإعلان' });
  await fresh.locator('.standard-failure-banner', { hasText: 'رفض الخادم بدء إنشاء الرسالة' }).waitFor({ state: 'visible' });
  if (/preview|requests/i.test(await fresh.textContent())) throw new Error(`${label}: the start failure shows the technical message`);
  if (await page.locator('.records-preview__toasts p').count()) throw new Error(`${label}: the start failure is also a toast`);
  if (!(await fresh.textContent()).includes('لم يبدأ إنشاء الرسالة؛ أعد المحاولة أولاً')) throw new Error(`${label}: no reason under the disabled «اعتماد وحفظ»`);
  console.log(`ok ${label}: files with unlink asking first, the marketing tab ${marketing}; the listing message pop-up ${messageBasics}; a queued approve keeps the pop-up and its edits and says so, a saved one closes; a start failure is said once in words with the reason under the disabled button`);
}

const STATES = { loading: 0, empty: 1, failed: 0 };

async function checkStatus(page, origin, width, status) {
  const label = `records-${width}-${status}`;
  await open(page, origin, width, `?status=${status}`);
  if (status === 'loading') await page.locator('.standard-loading').first().waitFor({ state: 'attached' });
  else if (status === 'empty') await page.locator('.standard-state--empty').waitFor({ state: 'visible' });
  else await page.locator('.standard-state--failed').waitFor({ state: 'visible' });
  if (await page.locator('h1').count() !== 1) throw new Error(`${label}: expected one h1`);
  console.log(`ok ${label}: ${await checkBasics(page, label, width, STATES[status])}`);
}

/**
 * DB-BW-1: while workspace access loads, the older account profile opens nothing, so the list must stay loading (never
 * «لا توجد سجلات بعد») and show the rows once access arrives; a failed access read is the failed state with a Retry.
 */
async function expectRetryFailed(page, label) {
  try {
    await page.locator('.standard-state--failed').getByText('لم تنجح إعادة المحاولة').first().waitFor({ state: 'visible', timeout: 15000 });
  } catch {
    throw new Error(`${label}: a retry that failed again does not say so`);
  }
}

async function checkScope(page, origin, width) {
  const label = `records-scope-${width}`;
  await open(page, origin, width, '?scope=late');
  await page.locator('.standard-loading').first().waitFor({ state: 'attached' });
  if (await page.locator('.standard-state--empty').count()) throw new Error(`${label}: the list says it is empty while access loads`);
  await page.evaluate(() => window.recordsPreview.accessReady());
  await listShown(page);
  await page.locator('.standard-page-top h1', { hasText: '60' }).waitFor({ state: 'visible' });
  if (await page.locator('.standard-state--empty').count()) throw new Error(`${label}: empty after access loaded`);
  await open(page, origin, width, '?scope=failed');
  const failed = page.locator('.standard-state--failed');
  await failed.waitFor({ state: 'visible' });
  if (!(await failed.textContent()).includes('تعذّر تحميل صلاحياتك')) throw new Error(`${label}: the failed state does not say the permissions could not load`);
  if (await page.locator('.standard-state--empty').count()) throw new Error(`${label}: a failed access read says the list is empty`);
  const basics = await checkBasics(page, `${label}-failed`, width, 0);
  // D2-UI-5: a retry that fails again keeps the failed banner and says so, never the grey loading shapes.
  await failed.getByRole('button').first().click();
  await expectRetryFailed(page, label);
  if (await page.locator('.standard-loading').count()) throw new Error(`${label}: a failed retry went back to loading`);
  await page.evaluate(() => window.recordsPreview.accessUp());
  await failed.getByRole('button').first().click();
  await page.locator('.standard-page-top h1', { hasText: '60' }).waitFor({ state: 'visible' });
  // Access loaded, but none of the loaded rows is open to this person: say so, never «لا توجد سجلات بعد».
  await open(page, origin, width, '?scope=none');
  const empty = page.locator('.standard-state--empty');
  await empty.waitFor({ state: 'visible' });
  if (!(await empty.textContent()).includes('لا توجد سجلات مسندة إليك هنا بعد')) throw new Error(`${label}: rows hidden by the scope read as «${(await empty.textContent()).trim()}»`);
  // D2-UI-2: a person who may create keeps «سجل جديد» there.
  if (!await empty.getByRole('button', { name: NEW_AR }).count()) throw new Error(`${label}: the scoped empty state has no «${NEW_AR}»`);
  // DG-RV-1: someone who sees only their own records, with none of them yet, reads the "assigned to you" wording, and
  // keeps «سجل جديد».
  await open(page, origin, width, '?status=empty&viewscope=own');
  const own = page.locator('.standard-state--empty');
  await own.waitFor({ state: 'visible' });
  if (!(await own.textContent()).includes('لا توجد سجلات مسندة إليك هنا بعد')) throw new Error(`${label}: an own-scope empty list reads «${(await own.textContent()).trim()}»`);
  if (!await own.getByRole('button', { name: NEW_AR }).count()) throw new Error(`${label}: the own-scope empty list has no «${NEW_AR}»`);
  await open(page, origin, width, '?status=empty');
  if ((await page.locator('.standard-state--empty').textContent()).includes('مسندة إليك')) throw new Error(`${label}: an all-scope empty list says «مسندة إليك»`);
  console.log(`ok ${label}: loading (not empty) until access loads, then 60 rows; a failed access read is the failed state, and Retry shows the rows; a failed retry says so in the banner; rows outside the scope, and an own-scope empty list, are said so with «سجل جديد»; ${basics}`);
}

/**
 * DG-RV-2, DG-UI-5: a follow-up sales routing assigned keeps a held 44 px «حذف» (aria-disabled, the reason as its
 * description and tooltip, one line under the table) without growing its row, and opens no question; bulk delete is
 * held. DG-BW-3, DG-RV-3, DG-RV-4, DG-UI-6, DG-BW-4: the server answers a delete first. Confirmed: the question is busy
 * («جارٍ الحذف…»), then the row goes. Refused, linked or no answer: nothing changes, the row stays in its place, and
 * the question says so where the person is, naming the record; the record page stays.
 */
async function checkDeleteHonesty(page, origin, width) {
  const label = `records-delete-honesty-${width}`;
  const routedLine = 'متابعات التوزيع لا تُحذف';
  await open(page, origin, width, '?list=followups');
  await page.locator('[data-model="followups"]').waitFor({ state: 'visible' });
  if (isPhone(width)) await showAs(page, 'جدول');
  const held = page.locator('[data-routed-delete]').first();
  await held.waitFor({ state: 'visible' });
  const heldInfo = await held.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const describedBy = el.getAttribute('aria-describedby');
    const row = el.closest('[data-record-row]');
    const other = row?.nextElementSibling ?? row?.previousElementSibling;
    return {
      disabled: el.getAttribute('aria-disabled') === 'true', w: r.width, h: r.height, title: el.getAttribute('title') ?? '',
      described: describedBy ? document.getElementById(describedBy)?.textContent ?? '' : '',
      rowH: row?.getBoundingClientRect().height ?? 0, otherH: other?.getBoundingClientRect().height ?? 0,
    };
  });
  if (!heldInfo.disabled) throw new Error(`${label}: the routed «حذف» is not held`);
  if (heldInfo.w < 40 || heldInfo.h < 40) throw new Error(`${label}: the held «حذف» is ${heldInfo.w}x${heldInfo.h}`);
  if (!heldInfo.described.includes(routedLine) || !heldInfo.title.includes('وزّعها نظام المبيعات')) throw new Error(`${label}: the held «حذف» has no reason as its description and tooltip`);
  if (heldInfo.otherH && heldInfo.rowH > heldInfo.otherH + 4) throw new Error(`${label}: the routed row grew to ${heldInfo.rowH}px (others ${heldInfo.otherH}px)`);
  if (!await page.locator('[data-routed-note]').isVisible()) throw new Error(`${label}: no line under the table says routed follow-ups are not deleted`);
  await held.click({ force: true });
  if (await page.getByRole('dialog', { name: 'حذف السجل' }).count()) throw new Error(`${label}: a routed follow-up asks to be deleted`);
  const row = page.locator('[data-record-row]').filter({ has: held });
  await row.locator('input[type="checkbox"]').check();
  await page.locator('.records-selection').waitFor({ state: 'visible' });
  try {
    await page.locator('.records-selection .standard-button__reason', { hasText: 'بين المحدد متابعات وزّعها نظام المبيعات' }).waitFor({ state: 'visible', timeout: 15000 });
  } catch { throw new Error(`${label}: bulk delete is not held with its reason for a routed follow-up`); }
  // The routed follow-up's own page holds «حذف» the same way.
  await open(page, origin, width, '?list=followups&start=routed');
  const formDelete = page.getByRole('button', { name: 'حذف', exact: true });
  await formDelete.waitFor({ state: 'visible' });
  if (!await formDelete.isDisabled() && await formDelete.getAttribute('aria-disabled') !== 'true') throw new Error(`${label}: «حذف» is open on the routed follow-up's page`);
  if (!(await page.locator('body').textContent()).includes('لا تُحذف: وزّعها نظام المبيعات')) throw new Error(`${label}: the routed follow-up's page does not give the reason`);

  const ask = async (query) => {
    await open(page, origin, width, query);
    await listShown(page);
    await showAs(page, 'جدول');
    const ids = await page.locator('[data-record-row]').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-record-row')));
    const index = ids.indexOf(RECORD(3));
    const target = page.locator(`[data-record-row="${RECORD(3)}"]`);
    const name = (await target.getByRole('button', { name: /^حذف / }).getAttribute('aria-label')).replace(/^حذف /, '');
    await target.getByRole('button', { name: /^حذف / }).click();
    const confirm = page.getByRole('dialog', { name: 'حذف السجل' });
    await confirm.getByRole('button', { name: 'حذف السجل نهائياً', exact: true }).click();
    return { confirm, target, index, name };
  };
  // Confirmed: busy while the server answers, then the row goes and «تم الحذف» is said.
  {
    const { confirm, target } = await ask('');
    await confirm.getByText('جارٍ الحذف…').first().waitFor({ state: 'visible' }).catch(() => { throw new Error(`${label}: the question is not busy while the server answers`); });
    await confirm.waitFor({ state: 'detached' });
    await target.waitFor({ state: 'detached' });
    const asks = await page.evaluate(() => window.recordsPreview.deletes.filter((ask) => ask.call === 'record_delete'));
    if (asks.length !== 1) throw new Error(`${label}: the server was not asked once`);
    // DHIF-RV-1: an ordinary record type (the samples) is deleted through record_delete, which applies the grants.
    if (asks[0].call !== 'record_delete') throw new Error(`${label}: the sample delete did not go through record_delete (${JSON.stringify(asks[0])})`);
  }
  // DHIF-RV-1: a second record type with the delete grant (a follow-up routing did not assign) is deleted the same
  // way, and the row goes.
  {
    await open(page, origin, width, '?list=followups');
    await page.locator('[data-model="followups"]').waitFor({ state: 'visible' });
    await showAs(page, 'جدول');
    const row = page.locator('[data-record-row]').filter({ has: page.locator('button[aria-label^="حذف "]:not([aria-disabled="true"])') }).first();
    const rowId = await row.getAttribute('data-record-row');
    await row.locator('button[aria-label^="حذف "]').click();
    const confirm = page.getByRole('dialog', { name: 'حذف السجل' });
    await confirm.getByRole('button', { name: 'حذف السجل نهائياً', exact: true }).click();
    await confirm.waitFor({ state: 'detached' });
    await page.locator(`[data-record-row="${rowId}"]`).waitFor({ state: 'detached' });
    const asks = await page.evaluate(() => window.recordsPreview.deletes.filter((ask) => ask.call === 'record_delete'));
    if (asks.length !== 1 || asks[0].call !== 'record_delete' || asks[0].recordId !== rowId) throw new Error(`${label}: the follow-up delete did not go through record_delete (${JSON.stringify(asks)})`);
  }
  // Refused (row rules), linked (23503) and no answer: the row stays where it was and the question says why.
  for (const [mode, words] of [['refused', 'لا تملك صلاحية حذفه'], ['linked', 'سجلات أخرى مرتبطة به'], ['offline', 'تعذّر الاتصال']]) {
    const { confirm, target, index, name } = await ask(`?delete=${mode}`);
    const failure = confirm.locator('.standard-failure-banner');
    try { await failure.filter({ hasText: words }).first().waitFor({ state: 'visible', timeout: 15000 }); } catch { throw new Error(`${label}-${mode}: the question does not say «${words}»`); }
    // Names are isolated (FSI … PDI, BW4-UI-3); compare without the marks.
    const said = (await failure.first().textContent()).replace(/[\u2068\u2069]/g, '');
    if (mode !== 'offline' && !said.includes(`«${name}»`)) throw new Error(`${label}-${mode}: the refusal does not name «${name}»`);
    if (!await failure.first().evaluate((el) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight; })) throw new Error(`${label}-${mode}: the refusal is out of view`);
    await page.keyboard.press('Escape');
    await confirm.waitFor({ state: 'detached' });
    const ids = await page.locator('[data-record-row]').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-record-row')));
    if (ids.indexOf(RECORD(3)) !== index || !await target.isVisible()) throw new Error(`${label}-${mode}: the row left its place`);
    if (await page.locator('.records-preview__toasts p').filter({ hasText: /تم الحذف|حُذف|Deleted/ }).count()) throw new Error(`${label}-${mode}: says it was deleted`);
  }
  // The record page stays, with the reason in its question.
  await open(page, origin, width, '?delete=refused&start=record');
  await formShown(page);
  await page.getByRole('button', { name: 'حذف', exact: true }).click();
  const formConfirm = page.getByRole('dialog', { name: 'حذف السجل' });
  await formConfirm.getByRole('button', { name: 'حذف السجل نهائياً', exact: true }).click();
  try { await formConfirm.locator('.standard-failure-banner').filter({ hasText: 'لم يُحذف «' }).first().waitFor({ state: 'visible', timeout: 15000 }); } catch { throw new Error(`${label}: the record page does not say the delete was refused`); }
  await page.keyboard.press('Escape');
  await formShown(page);
  console.log(`ok ${label}: a routed follow-up keeps a held 44 px «حذف» with its reason as description, tooltip and one line under the table, its row not grown, no question, bulk held; a confirmed delete is busy then gone; refused, linked and no answer leave the row in its place and say so in view, naming it; the record page stays`);
}

/**
 * DHI-BW-3: a role that may change but not delete is never offered «حذف»: each row keeps a held 44 px icon with
 * «لا تملك صلاحية الحذف هنا» as its description and tooltip and once under the table, and opens no question; there is
 * no bulk delete and no «حذف» on the record's page. The delete question no longer says linked fields are left empty,
 * and a linked refusal says what to do.
 */
async function checkNoDeletePermission(page, origin, width) {
  const label = `records-no-delete-${width}`;
  const reason = 'لا تملك صلاحية الحذف هنا';
  await open(page, origin, width, '?nodelete=1');
  await listShown(page);
  await showAs(page, 'جدول');
  // The rows are shown (showAs waited for them); each row's «حذف» is either held or missing.
  if (await page.locator('[data-record-row] button[aria-label^="حذف "]:not([aria-disabled="true"])').count()) {
    throw new Error(`${label}: an open «حذف» is offered to a role without the delete permission`);
  }
  const held = page.locator('[data-no-delete]').first();
  await held.waitFor({ state: 'visible' });
  const info = await held.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const describedBy = el.getAttribute('aria-describedby');
    return { disabled: el.getAttribute('aria-disabled') === 'true', w: r.width, h: r.height, title: el.getAttribute('title') ?? '', described: describedBy ? document.getElementById(describedBy)?.textContent ?? '' : '' };
  });
  if (!info.disabled) throw new Error(`${label}: «حذف» is not held`);
  if (info.w < 44 || info.h < 44) throw new Error(`${label}: the held «حذف» is ${info.w}x${info.h}`);
  if (!info.title.includes(reason) || !info.described.includes(reason)) throw new Error(`${label}: the held «حذف» does not give «${reason}» as its tooltip and description (${JSON.stringify(info)})`);
  if (!await page.locator('[data-no-delete-note]').isVisible()) throw new Error(`${label}: no line under the table gives the reason`);
  if (await page.locator('[data-routed-note]').count()) throw new Error(`${label}: the routed line shows for a role that deletes nothing`);
  await held.click({ force: true });
  if (await page.getByRole('dialog', { name: 'حذف السجل' }).count()) throw new Error(`${label}: the held «حذف» opens the question`);
  await page.locator('[data-record-row] input[type="checkbox"]').first().check();
  await page.locator('.records-selection').waitFor({ state: 'visible' });
  if (await page.locator('.records-selection').getByRole('button', { name: /^حذف/ }).count()) throw new Error(`${label}: bulk delete is offered`);
  await open(page, origin, width, '?nodelete=1&start=record');
  await formShown(page);
  if (await page.getByRole('button', { name: 'حذف', exact: true }).count()) throw new Error(`${label}: the record page offers «حذف»`);
  // With the permission, the question says for good, without «تبقى بلا قيمة»; a linked refusal says what to do.
  await open(page, origin, width, '?delete=linked&start=record');
  await formShown(page);
  await page.getByRole('button', { name: 'حذف', exact: true }).click();
  const confirm = page.getByRole('dialog', { name: 'حذف السجل' });
  await confirm.waitFor({ state: 'visible' });
  const body = await confirm.textContent();
  if (body.includes('بلا قيمة')) throw new Error(`${label}: the question still says linked fields are left empty`);
  if (!body.includes('يُحذف السجل نهائياً')) throw new Error(`${label}: the question does not say the delete is for good`);
  await confirm.getByRole('button', { name: 'حذف السجل نهائياً', exact: true }).click();
  try { await confirm.locator('.standard-failure-banner').filter({ hasText: 'أزل ارتباطها به أولاً' }).first().waitFor({ state: 'visible', timeout: 15000 }); } catch { throw new Error(`${label}: a linked refusal does not say what to do`); }
  if ((await confirm.locator('.standard-failure-banner').first().textContent()).includes('صلاحية')) throw new Error(`${label}: a linked refusal mentions permission`);
  await page.keyboard.press('Escape');
  await confirm.waitFor({ state: 'detached' });
  console.log(`ok ${label}: no open «حذف» without the permission (held 44 px icon with its reason as tooltip, description and one line; no question, no bulk, none on the page); the question drops «تبقى بلا قيمة»; a linked refusal says what to do`);
}

/** A hold's words as read: without the FSI/PDI isolates around names. */
const plainText = (text) => (text ?? '').replace(/[\u2068\u2069]/g, '');

/**
 * BW4-UI-6: where a hold's words give a linked record's name, it is never the held record's own name (a follow-up
 * titled by its client read «مرتبط به «<the client>»», so the client looked linked to itself) nor only a phone number.
 * Returns the offending part, or null. The held record's own name elsewhere (the title «لا يُحذف «…»») is fine.
 */
function selfNamedLink(text, heldName) {
  const plain = plainText(text);
  const name = plainText(heldName);
  const spots = [`(«${name}»)`, `به «${name}»`, `منها «${name}»`, `(“${name}”)`, `“${name}” is linked`, `including “${name}”`];
  const hit = spots.find((spot) => plain.includes(spot));
  if (hit) return hit;
  const phone = plain.match(/(?:\(|به |منها |including )[«“]\+?[\d\s()-]{6,}[»”]|[«“]\+?[\d\s()-]{6,}[»”] is linked/);
  return phone ? phone[0] : null;
}
function assertNotSelfNamed(label, where, text, heldName) {
  const hit = selfNamedLink(text, heldName);
  if (hit) throw new Error(`${label}: ${where} names the held record itself (or a phone) as the linked record: «${hit}» (${plainText(text)})`);
}

/**
 * DHI-BW-4 and fix-bw4 round 1: a client other records link to is never deleted.
 * - In the list, a client with a follow-up in the browser keeps a 44 px held «حذف» (its own reason naming the
 *   follow-up as description and tooltip, one line under the table); pressing it explains and offers «تقاعد العميل»
 *   (BW4-BW-1), which retires it; after that its words say it is retired, with no retire advice (BW4-UI-1).
 * - A client whose follow-up only the server holds: «حذف» asks the server first, then explains, with the count.
 * - A client nothing links to keeps the plain question (no hedging) and is deleted, «حُذف «…»» said (isolated name).
 * - Bulk deletes only the unlinked; the question closes and the page says how many stayed and why, in proper forms
 *   (BW4-UI-2); a refusal that is not a hold is a result with «إغلاق» only. Never more than 4 lookups at once.
 * - A failed lookup holds the delete. Someone who may not change clients gets no retire advice or button.
 * - The record page holds «حذف» the same way, with «تقاعد العميل» beside it until the client is retired.
 * Both languages.
 */
async function checkLinkedHold(page, origin, width, lang) {
  const label = `records-linked-hold-${width}-${lang}`;
  const en = lang === 'en';
  const q = (query) => `?list=clients${en ? '&lang=en' : ''}${query}`;
  const W = en ? {
    table: 'Table', linked: 'Linked to it: Follow-ups (1)', retire: 'Retire the client instead', line: 'Clients that other records link to are not deleted',
    held: /is not deleted$/, retireAction: 'Retire the client', retired: 'Client retired', retiredWords: 'This client is retired, so it is not deleted', unknown: 'could not be checked',
    deleted: 'Deleted “', bulkStayed: '1 record stayed because other records link to it', bulkDone: '2 of 3 records were deleted', del: 'Delete',
    bulkTitle: 'Delete 3 records', result: 'Delete result', close: 'Close', count: 'Linked to it: ', ifAny: 'will be cancelled',
    nothing: 'Nothing was deleted.', refusedNames: (a, b) => `“${a}”, “${b}” were not deleted: you may not delete them.`, rest: /The rest/,
  } : {
    table: 'جدول', linked: 'ترتبط به: المتابعات (1)', retire: 'تقاعد العميل بدلاً من حذفه', line: 'العملاء المرتبطة بهم سجلات أخرى لا يُحذفون',
    held: /^لا يُحذف «/, retireAction: 'تقاعد العميل', retired: 'أخفينا', retiredWords: 'العميل متقاعد، فلا يُحذف', unknown: 'تعذّر التأكد من السجلات المرتبطة به',
    deleted: 'حُذف «', bulkStayed: 'بقي سجل واحد لأن سجلات أخرى مرتبطة به', bulkDone: 'حُذف سجلان من 3', del: 'حذف',
    bulkTitle: 'حذف 3 سجلات', result: 'نتيجة الحذف', close: 'إغلاق', count: 'ترتبط به: ', ifAny: 'وتُلغى ',
    nothing: 'لم يُحذف شيء.', refusedNames: (a, b) => `لم يُحذف «${a}»، «${b}»: لا تملك صلاحية حذفها.`, rest: /البقية/,
  };
  const hedge = /إن منع|يبقى كما هو|if that stops|stays as it is/;
  const shown = async (query) => {
    await open(page, origin, width, q(query));
    await page.locator('[data-model="clients"]').waitFor({ state: 'visible' });
    await showAs(page, W.table);
  };
  const recordDeletes = () => page.evaluate(() => window.recordsPreview.deletes.filter((ask) => ask.call === 'record_delete').map((ask) => ask.recordId));
  const heldInfo = (locator) => locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const describedBy = el.getAttribute('aria-describedby');
    const plain = (t) => (t ?? '').replace(/[\u2068\u2069]/g, '');
    return { popup: el.getAttribute('aria-haspopup'), disabled: el.getAttribute('aria-disabled') === 'true', w: r.width, h: r.height, title: plain(el.getAttribute('title')), described: plain(describedBy ? document.getElementById(describedBy)?.textContent : '') };
  });
  const toast = (text) => page.locator('.records-preview__toasts p').filter({ hasText: text }).first();
  const clientName = (id) => page.evaluate((x) => window.recordsPreview.client(x)?.data?.client_name ?? '', id);

  await shown('');
  const clients = await page.evaluate(() => window.recordsPreview.clients);
  if (clients.length < 6) throw new Error(`${label}: the preview has ${clients.length} sample clients`);
  // 1. Linked in the browser: held, its own reason naming the follow-up; pressing it explains and offers retire.
  const held = page.locator(`[data-linked-delete="${clients[0]}"]`);
  await held.waitFor({ state: 'visible' });
  const info = await heldInfo(held);
  if (info.disabled || info.popup !== 'dialog') throw new Error(`${label}: the linked client's «حذف» does not open the explanation (${JSON.stringify(info)})`);
  if (info.w < 44 || info.h < 44) throw new Error(`${label}: the held «حذف» is ${info.w}x${info.h}`);
  for (const text of [W.linked, W.retire]) {
    if (!info.title.includes(text) || !info.described.includes(text)) throw new Error(`${label}: the held «حذف» does not give «${text}» as tooltip and description (${JSON.stringify(info)})`);
  }
  const names = [await clientName(clients[0]), await clientName(clients[1])];
  assertNotSelfNamed(label, 'the held «حذف» tooltip', info.title, names[0]);
  assertNotSelfNamed(label, 'the held «حذف» description', info.described, names[0]);
  const line = page.locator('[data-linked-note]');
  if (!await line.isVisible() || !(await line.textContent()).includes(W.line)) throw new Error(`${label}: no line under the table says linked clients are not deleted`);
  if (await page.locator(`[data-linked-delete="${clients[2]}"]`).count()) throw new Error(`${label}: a client nothing links to is held`);
  await held.click();
  const heldDialog = page.getByRole('dialog', { name: W.held });
  try { await heldDialog.waitFor({ state: 'visible' }); } catch { throw new Error(`${label}: the linked client's «حذف» opens no explanation (BW4-BW-1)`); }
  if (await page.getByRole('dialog').filter({ has: page.locator('.standard-confirm__action') }).count()) throw new Error(`${label}: a linked client is asked to be deleted`);
  const first = plainText(await heldDialog.textContent());
  assertNotSelfNamed(label, 'the hold pop-up', first, names[0]);
  if (!first.includes(W.linked) || !first.includes(W.retire) || !first.includes(W.count)) throw new Error(`${label}: the explanation does not name the follow-up, count it and offer retire (${first})`);
  if (!first.includes(W.ifAny)) throw new Error(`${label}: retire does not say open follow-ups are cancelled (BW4-BW-4)`);
  if (hedge.test(first)) throw new Error(`${label}: the explanation hedges`);
  await heldDialog.locator('[data-client-retire] textarea').fill('Synthetic'); // the reason is asked here too (docs/client-retire.md)
  await heldDialog.getByRole('button', { name: W.retireAction, exact: true }).click();
  await heldDialog.waitFor({ state: 'detached' });
  await toast(W.retired).waitFor({ state: 'visible' });
  if ((await page.evaluate((id) => window.recordsPreview.client(id)?.data?.is_retired, clients[0])) !== true) throw new Error(`${label}: «${W.retireAction}» did not retire the client`);
  // BW4-UI-1: once retired, the words say so and advise no retire; pressing it again offers none.
  const after = await heldInfo(held);
  if (!after.title.includes(W.retiredWords) || after.title.includes(W.retire)) throw new Error(`${label}: a retired client's «حذف» still advises retire (${after.title})`);
  await held.click();
  await heldDialog.waitFor({ state: 'visible' });
  if (await heldDialog.getByRole('button', { name: W.retireAction, exact: true }).count()) throw new Error(`${label}: a retired client is offered retire`);
  if (!(await heldDialog.textContent()).includes(W.retiredWords)) throw new Error(`${label}: the explanation does not say the client is retired`);
  await page.keyboard.press('Escape');
  await heldDialog.waitFor({ state: 'detached' });

  // 2. Linked only on the server: «حذف» asks the server, then explains, counted, with retire.
  await page.locator(`[data-delete="${clients[1]}"]`).click();
  try { await heldDialog.waitFor({ state: 'visible' }); } catch { throw new Error(`${label}: a client only the server links to is not held`); }
  const heldText = plainText(await heldDialog.textContent());
  assertNotSelfNamed(label, 'the server-found hold pop-up', heldText, names[1]);
  if (!heldText.includes(W.linked) || !heldText.includes(W.retire) || !heldText.includes(`${W.count}`)) throw new Error(`${label}: the server-found explanation does not name, count and offer retire (${heldText})`);
  if (!(await page.evaluate(() => window.recordsPreview.deletes.map((ask) => ask.call))).includes('find_linked')) throw new Error(`${label}: the server was not asked for linked records`);
  await heldDialog.locator('[data-client-retire] textarea').fill('Synthetic'); // the reason is asked here too (docs/client-retire.md)
  await heldDialog.getByRole('button', { name: W.retireAction, exact: true }).click();
  await heldDialog.waitFor({ state: 'detached' });
  if ((await recordDeletes()).length) throw new Error(`${label}: a linked client was sent to record_delete`);

  // 3. Nothing links to it: the plain question, no hedging, then deleted and named (the name isolated).
  await page.locator(`[data-delete="${clients[2]}"]`).click();
  const confirm = page.getByRole('dialog').filter({ has: page.locator('.standard-confirm__action') });
  await confirm.waitFor({ state: 'visible' });
  if (hedge.test(await confirm.textContent())) throw new Error(`${label}: the delete question still hedges`);
  await confirm.locator('.standard-confirm__action').click();
  await confirm.waitFor({ state: 'detached' });
  await page.locator(`[data-record-row="${clients[2]}"]`).waitFor({ state: 'detached' });
  await toast(W.deleted).waitFor({ state: 'visible' });
  if (!(await toast(W.deleted).textContent()).includes('⁨')) throw new Error(`${label}: the deleted name is not isolated (BW4-UI-3)`);
  if (JSON.stringify(await recordDeletes()) !== JSON.stringify([clients[2]])) throw new Error(`${label}: the unlinked delete did not go through record_delete once`);

  // 4. Bulk: the linked (retired) client stays, the others go; the question closes and the page says what stayed.
  for (const id of [clients[0], clients[3], clients[4]]) await page.locator(`[data-record-row="${id}"] input[type="checkbox"]`).check();
  await page.locator('.records-selection').waitFor({ state: 'visible' });
  await page.locator('.records-selection').getByRole('button', { name: new RegExp(`^${W.del}`) }).click();
  const bulk = page.getByRole('dialog', { name: W.bulkTitle });
  try { await bulk.waitFor({ state: 'visible' }); } catch { throw new Error(`${label}: the bulk question is not titled «${W.bulkTitle}»`); }
  if (hedge.test(await bulk.textContent())) throw new Error(`${label}: the bulk question hedges`);
  await bulk.locator('.standard-confirm__action').click();
  try { await bulk.waitFor({ state: 'detached', timeout: 15000 }); } catch { throw new Error(`${label}: the bulk question stays open over what it held (BW4-UI-2)`); }
  const notice = page.locator('[data-bulk-notice]');
  try { await notice.filter({ hasText: W.bulkStayed }).waitFor({ state: 'visible', timeout: 15000 }); } catch { throw new Error(`${label}: the page does not say how many stayed and why, in the singular`); }
  if (!(await notice.textContent()).includes(W.bulkDone)) throw new Error(`${label}: the page does not say how many were deleted`);
  if (!await page.locator(`[data-record-row="${clients[0]}"]`).isVisible()) throw new Error(`${label}: the linked client left the list`);
  const sent = await recordDeletes();
  if (sent.includes(clients[0]) || !sent.includes(clients[3]) || !sent.includes(clients[4])) throw new Error(`${label}: bulk sent ${JSON.stringify(sent)}`);
  const atOnce = await page.evaluate(() => window.recordsPreview.linkReadsAtOnce());
  if (atOnce > 4) throw new Error(`${label}: ${atOnce} linked-record reads were in flight at once (BW4-RV-1)`);
  // BW4-RV-4: the bulk check read once per linking type for the whole selection, not per record.
  const bulkReads = await page.evaluate(() => window.recordsPreview.deletes.filter((ask) => ask.call === 'find_linked_many').map((ask) => ask.recordId));
  if (!bulkReads.length || bulkReads.some((ids) => ids.split(',').length !== 3)) throw new Error(`${label}: the bulk check did not ask once per type for the whole selection (${JSON.stringify(bulkReads.slice(0, 3))})`);
  // The held client leaves the selection, so «حذف المحدد» does not just hold it again.
  if (await page.locator(`[data-record-row="${clients[0]}"] input[type="checkbox"]`).isChecked()) throw new Error(`${label}: the held client stays selected after the bulk delete`);

  // 5. BW4-UI-4: a refusal mixed with a hold, nothing deleted: a result with «إغلاق» only that says nothing was
  // deleted, counts the held one with why, and names the refused ones (“…” in English) with theirs; never «the rest».
  await shown('&delete=refused');
  const refusedNames = await page.evaluate((ids) => ids.map((id) => window.recordsPreview.client(id)?.data?.client_name), [clients[3], clients[4]]);
  for (const id of [clients[0], clients[3], clients[4]]) await page.locator(`[data-record-row="${id}"] input[type="checkbox"]`).check();
  await page.locator('.records-selection').getByRole('button', { name: new RegExp(`^${W.del}`) }).click();
  await page.locator('.standard-confirm__action').click();
  const result = page.getByRole('dialog', { name: W.result });
  try { await result.waitFor({ state: 'visible', timeout: 15000 }); } catch { throw new Error(`${label}: a refused bulk delete shows no result`); }
  const mixed = (await result.textContent()).replace(/[\u2068\u2069]/g, '');
  if (W.rest.test(mixed)) throw new Error(`${label}: the result says the rest were deleted (${mixed})`);
  for (const part of [W.nothing, W.bulkStayed, W.refusedNames(refusedNames[0], refusedNames[1])]) {
    if (!mixed.includes(part)) throw new Error(`${label}: the mixed result does not say «${part}» (${mixed})`);
  }
  if (en && /[«»]/.test(mixed)) throw new Error(`${label}: English names are in «…»`);
  if (await result.locator('.standard-confirm__action').count() || await result.getByRole('button', { name: new RegExp(`^${W.del}`) }).count()) throw new Error(`${label}: the result offers to delete again`);
  if ((await recordDeletes()).includes(clients[0])) throw new Error(`${label}: the linked client was sent to record_delete`);
  await result.getByRole('button', { name: W.close, exact: true }).click();
  await result.waitFor({ state: 'detached' });
  // The refused ones stay selected to try again; the held one does not.
  if (!await page.locator(`[data-record-row="${clients[3]}"] input[type="checkbox"]`).isChecked() || await page.locator(`[data-record-row="${clients[0]}"] input[type="checkbox"]`).isChecked()) throw new Error(`${label}: after a mixed result the selection keeps the wrong records`);

  // 6. The lookup fails: held, «can't confirm», no retire offered, nothing sent.
  await shown('&links=down');
  await page.locator(`[data-delete="${clients[2]}"]`).click();
  try { await heldDialog.waitFor({ state: 'visible' }); } catch { throw new Error(`${label}: a failed lookup does not hold the delete`); }
  if (!(await heldDialog.textContent()).includes(W.unknown)) throw new Error(`${label}: a failed lookup does not say it could not check`);
  if (await heldDialog.getByRole('button', { name: W.retireAction, exact: true }).count()) throw new Error(`${label}: a failed lookup offers retire`);
  if ((await recordDeletes()).length) throw new Error(`${label}: a failed lookup sent a delete`);
  await page.keyboard.press('Escape');
  await heldDialog.waitFor({ state: 'detached' });

  // 7. May delete but not change clients: no retire advice, line or button (BW4-UI-1).
  await shown('&edit=none');
  const noEdit = await heldInfo(page.locator(`[data-linked-delete="${clients[0]}"]`));
  if (noEdit.title.includes(W.retire) || (await page.locator('[data-linked-note]').textContent()).includes(en ? 'retire' : 'تقاعد')) throw new Error(`${label}: retire is advised to someone who may not change clients`);
  await page.locator(`[data-linked-delete="${clients[0]}"]`).click();
  await heldDialog.waitFor({ state: 'visible' });
  if (await heldDialog.getByRole('button', { name: W.retireAction, exact: true }).count()) throw new Error(`${label}: retire is offered to someone who may not change clients`);
  await page.keyboard.press('Escape');
  await heldDialog.waitFor({ state: 'detached' });

  // 8. The linked client's record page (the client's advanced view): «حذف» held with the reason, retire beside it;
  // once retired, the reason says so and retire goes.
  await open(page, origin, width, q('&start=linked'));
  const formDelete = page.locator('[data-record-delete]');
  await formDelete.waitFor({ state: 'visible' });
  if (!await formDelete.isDisabled() && await formDelete.getAttribute('aria-disabled') !== 'true') throw new Error(`${label}: «حذف» is open on the linked client's page`);
  const pageText = plainText(await page.locator('body').textContent());
  if (!pageText.includes(W.linked) || !pageText.includes(W.retire)) throw new Error(`${label}: the linked client's page does not give the reason`);
  assertNotSelfNamed(label, 'the record page\'s held «حذف» reason', pageText, names[0]);
  const retireButton = page.locator('[data-retire-instead]');
  if (!await retireButton.isVisible()) throw new Error(`${label}: the linked client's page does not offer «${W.retireAction}»`);
  const box = await retireButton.boundingBox();
  const deleteBox = await formDelete.boundingBox();
  if (!box || !deleteBox || box.height < deleteBox.height - 1 || (isPhone(width) && box.height < 44)) throw new Error(`${label}: «${W.retireAction}» is ${box?.height}px tall («حذف» ${deleteBox?.height}px)`);
  await retireButton.click();
  const retireConfirm = page.getByRole('dialog').filter({ has: page.locator('[data-client-retire]') });
  await retireConfirm.locator('textarea').fill('Synthetic');
  await retireConfirm.getByRole('button', { name: W.retireAction, exact: true }).click();
  await retireConfirm.waitFor({ state: 'detached' });
  try { await page.locator('body').filter({ hasText: W.retiredWords }).waitFor({ state: 'visible', timeout: 15000 }); } catch { throw new Error(`${label}: the retired client's page does not say it is retired`); }
  if (await retireButton.count() || (await page.locator('body').textContent()).includes(W.retire)) throw new Error(`${label}: the retired client's page still advises retire`);
  // A client only the server links to: «حذف» checks first, then holds with the reason.
  await open(page, origin, width, q('&start=serverlinked'));
  await page.locator('[data-record-delete]').click();
  try { await heldDialog.waitFor({ state: 'visible' }); } catch { throw new Error(`${label}: the record page deletes a client only the server links to`); }
  if ((await recordDeletes()).length) throw new Error(`${label}: the record page sent a linked client to record_delete`);
  await page.keyboard.press('Escape');
  console.log(`ok ${label}: a linked client's 44 px «حذف» gives its reason and opens the explanation with the count and «${W.retireAction}» (BW4-BW-1), and once retired says so without retire (BW4-UI-1); a server-only link is found first; an unlinked client gets the plain question and an isolated «${W.deleted}…»; bulk closes and says «${W.bulkStayed}» on the page, ≤4 reads at once (${atOnce}); bulk reads once per type for the whole selection and deselects the held one (BW4-RV-4); a refused+linked bulk is a result with «${W.close}» only that says «${W.nothing}», counts the held one and names the refused ones, never «the rest» (BW4-UI-2, BW4-UI-4, BW4-UI-5); a failed lookup holds; no retire for someone who may not change clients; the record page holds «حذف» with retire beside it until retired`);
}

/**
 * BW4-UI-6: a client whose follow-up is titled only by the client's own name, and whose phone call only by a phone
 * number (as on TEST). No hold text names the client (or the phone) as the linked record: the row's tooltip and
 * description, the hold pop-up, a one-record bulk result and the record page's held «حذف» all lead with the counts
 * per type instead («ترتبط به: المتابعات (1)، المكالمات (1).», "Linked to it: Follow-ups (1), Phone Calls (1).").
 */
/**
 * FORM-UI-360: a client's record form (the generic form `?generic=1` opens) shows the whole mobile number at every
 * width: «+966 050 000 0003», left to right inside Arabic, nothing cut, the country picker beside it on a computer
 * and above it where the two do not fit side by side.
 */
async function checkPhoneValue(page, origin, width, lang) {
  const label = `records-phone-value-${width}-${lang}`;
  await open(page, origin, width, `?list=clients&start=unlinked${lang === 'en' ? '&lang=en' : ''}`);
  const input = page.locator('[data-field-type="phone"] .standard-phone-field__number input').first();
  try { await input.waitFor({ state: 'visible' }); } catch { throw new Error(`${label}: the client's form has no standard phone box`); }
  const facts = await input.evaluate((el) => {
    const field = el.closest('.standard-phone-field');
    const box = el.closest('.standard-field__box').getBoundingClientRect();
    const code = field.querySelector('.standard-phone-field__code');
    const codeRect = code?.getBoundingClientRect();
    const input = el.getBoundingClientRect();
    // The country picker's bordered box, not its wrapper: with the label above the box (rule B, P7.1) the wrapper starts
    // at its label, while the number's box starts under its own label at the same height.
    const country = field.querySelector('.standard-phone-field__country .standard-picker-trigger__value').getBoundingClientRect();
    return {
      value: el.value,
      code: code?.textContent?.trim() ?? '',
      cut: el.scrollWidth - el.clientWidth,
      codeCut: code ? code.scrollWidth - code.clientWidth : 0,
      inputDir: getComputedStyle(el).direction,
      groupDir: el.closest('.standard-field__group')?.getAttribute('dir') ?? null,
      codeBeforeDigits: Boolean(codeRect) && codeRect.right <= input.left + 1,
      box: { left: box.left, right: box.right, width: box.width, top: box.top },
      country: { top: country.top, bottom: country.bottom },
      viewport: window.innerWidth,
      page: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
    };
  });
  if (facts.code !== '+966') throw new Error(`${label}: the country code reads «${facts.code}», expected «+966»`);
  if (!/^0\d{2} \d{3} \d{4}$/.test(facts.value)) throw new Error(`${label}: the number reads «${facts.value}», expected a whole Saudi mobile («050 000 0003»)`);
  if (facts.cut > 1) throw new Error(`${label}: the number «${facts.code} ${facts.value}» is cut by ${facts.cut}px in a ${Math.round(facts.box.width)}px box (FORM-UI-360)`);
  if (facts.codeCut > 1) throw new Error(`${label}: the country code is cut by ${facts.codeCut}px`);
  if (facts.inputDir !== 'ltr' || facts.groupDir !== 'ltr' || !facts.codeBeforeDigits) {
    throw new Error(`${label}: the number is not one left-to-right group (input ${facts.inputDir}, group ${facts.groupDir}, code before digits ${facts.codeBeforeDigits})`);
  }
  if (facts.box.left < -1 || facts.box.right > facts.viewport + 1) throw new Error(`${label}: the number box runs past the screen (${Math.round(facts.box.left)}..${Math.round(facts.box.right)} of ${facts.viewport})`);
  if (facts.page > facts.viewport) throw new Error(`${label}: no-sideways-scroll ${facts.page} > ${facts.viewport}`);
  // A computer keeps the country beside the number; a phone puts the number on its own line under it.
  const beside = Math.abs(facts.box.top - facts.country.top) < 2;
  if (!isPhone(width) && !beside) throw new Error(`${label}: the country picker is not beside the number on a computer`);
  if (!beside && facts.box.top < facts.country.bottom - 1) throw new Error(`${label}: the number box overlaps the country picker`);
  return `«${facts.code} ${facts.value}» whole in a ${Math.round(facts.box.width)}px box, ${beside ? 'beside' : 'under'} the country`;
}

async function checkSelfNamedHold(page, origin, width, lang) {
  const label = `records-self-named-hold-${width}-${lang}`;
  const en = lang === 'en';
  const lead = en ? 'Linked to it: ' : 'ترتبط به: ';
  const counts = en ? ['Follow-ups (1)', 'Phone Calls (1)'] : ['المتابعات (1)', 'المكالمات (1)'];
  const q = (query) => `?list=clients${en ? '&lang=en' : ''}${query}`;
  await open(page, origin, width, q(''));
  await page.locator('[data-model="clients"]').waitFor({ state: 'visible' });
  await showAs(page, en ? 'Table' : 'جدول');
  const id = (await page.evaluate(() => window.recordsPreview.clients))[5];
  if (!id) throw new Error(`${label}: the preview has no sixth sample client`);
  const name = await page.evaluate((x) => window.recordsPreview.client(x)?.data?.client_name ?? '', id);
  if (!name) throw new Error(`${label}: the sixth sample client has no name`);
  const leads = (where, text, at) => {
    const plain = plainText(text);
    assertNotSelfNamed(label, where, plain, name);
    if (!plain.slice(at ?? 0).startsWith(lead) || counts.some((c) => !plain.includes(c))) throw new Error(`${label}: ${where} does not lead with «${lead}${counts.join(en ? ', ' : '، ')}» (${plain})`);
  };
  const held = page.locator(`[data-linked-delete="${id}"]`);
  try { await held.waitFor({ state: 'visible' }); } catch { throw new Error(`${label}: the self-named client's «حذف» is not held`); }
  const info = await held.evaluate((el) => {
    const describedBy = el.getAttribute('aria-describedby');
    return { title: el.getAttribute('title') ?? '', described: describedBy ? document.getElementById(describedBy)?.textContent ?? '' : '' };
  });
  leads('the row\'s tooltip', info.title);
  leads('the row\'s description', info.described);
  await held.click();
  const dialog = page.getByRole('dialog', { name: en ? /is not deleted$/ : /^لا يُحذف «/ });
  await dialog.waitFor({ state: 'visible' });
  const reason = dialog.locator('[data-linked-held]');
  leads('the hold pop-up', await reason.textContent());
  // The server's answer replaces the browser's while it stays open: the words after it say the same.
  await page.waitForFunction(() => window.recordsPreview.deletes.some((ask) => ask.call === 'find_linked') && window.recordsPreview.linkReadsNow() === 0);
  leads('the hold pop-up after the server answered', await reason.textContent());
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  // A one-record bulk delete: its result names the record and gives the same words.
  await page.locator(`[data-record-row="${id}"] input[type="checkbox"]`).check();
  await page.locator('.records-selection').getByRole('button', { name: new RegExp(`^${en ? 'Delete' : 'حذف'}`) }).click();
  await page.locator('.standard-confirm__action').click();
  const notice = page.locator('[data-bulk-notice]');
  try { await notice.filter({ hasText: lead }).waitFor({ state: 'visible', timeout: 15000 }); } catch { throw new Error(`${label}: a one-record bulk result does not say what links to it`); }
  const said = plainText(await notice.textContent());
  const prefix = en ? `“${plainText(name)}” was not deleted: ` : `لم يُحذف «${plainText(name)}»: `;
  if (!said.startsWith(prefix)) throw new Error(`${label}: the bulk result does not name the held client first (${said})`);
  leads('the bulk result', said, prefix.length);
  if ((await page.evaluate(() => window.recordsPreview.deletes.filter((ask) => ask.call === 'record_delete').map((ask) => ask.recordId))).includes(id)) throw new Error(`${label}: the linked client was sent to record_delete`);
  // The record page: «حذف» held, its reason given in the same words.
  await open(page, origin, width, q('&start=selfnamed'));
  const formDelete = page.locator('[data-record-delete]');
  await formDelete.waitFor({ state: 'visible' });
  const pageReason = await formDelete.evaluate((el) => {
    const describedBy = el.getAttribute('aria-describedby');
    return [el.getAttribute('title') ?? '', ...(describedBy ? describedBy.split(/\s+/).map((x) => document.getElementById(x)?.textContent ?? '') : [])].join(' | ');
  });
  const body = plainText(await page.locator('body').textContent());
  assertNotSelfNamed(label, 'the record page', body, name);
  if (!body.includes(lead + counts[0])) throw new Error(`${label}: the record page does not give the held reason with the counts (${plainText(pageReason)})`);
  console.log(`ok ${label}: a follow-up titled by the client and a phone call titled by a number name no link; the tooltip, description, pop-up, one-record bulk result and record page lead with «${lead}${counts.join(en ? ', ' : '، ')}»`);
}

/**
 * BW4-BW-2: a project's Units tab deletes as the records list does: a unit a follow-up's post-visit unit points at
 * is held and explained (no retire for units), one only the server links to is found first, and any other is asked
 * about and deleted on the server first, its name said.
 */
async function checkUnitsTabDelete(page, origin, width, lang) {
  const label = `records-units-tab-delete-${width}-${lang}`;
  const en = lang === 'en';
  await open(page, origin, width, `?list=projectunits&tab=units${en ? '&lang=en' : ''}`);
  const units = await page.evaluate(() => window.recordsPreview.units);
  if (units.length !== 3) throw new Error(`${label}: the preview has ${units.length} sample units`);
  const held = page.locator(`[data-linked-delete="${units[0]}"]`);
  try { await held.waitFor({ state: 'visible' }); } catch { throw new Error(`${label}: the Units tab does not hold a linked unit's «حذف»`); }
  const heldName = en ? /is not deleted$/ : /^لا يُحذف «/;
  const recordDeletes = () => page.evaluate(() => window.recordsPreview.deletes.filter((ask) => ask.call === 'record_delete').map((ask) => ask.recordId));
  await held.click();
  const dialog = page.getByRole('dialog', { name: heldName });
  await dialog.waitFor({ state: 'visible' });
  const text = plainText(await dialog.textContent());
  // BW4-UI-6: the follow-up is named by its type, then its own name (its client, not the unit).
  if (!text.includes(en ? 'A follow-up (“' : 'مرتبطة به متابعة («') || !text.includes(en ? 'Remove those records’ link to it first' : 'أزل ارتباط تلك السجلات به أولاً')) throw new Error(`${label}: the held unit's explanation (${text})`);
  const unitName = await page.evaluate((id) => window.recordsPreview.anyRecord(id)?.data?.unit_name ?? '', units[0]);
  if (!unitName) throw new Error(`${label}: the preview gives no name for the held unit`);
  assertNotSelfNamed(label, 'the held unit\'s explanation', text, unitName);
  if (/تقاعد|Retire/.test(text)) throw new Error(`${label}: a unit is offered retire`);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  await page.locator(`[data-delete="${units[1]}"]`).click();
  try { await dialog.waitFor({ state: 'visible' }); } catch { throw new Error(`${label}: a unit only the server links to is not held`); }
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  await page.locator(`[data-delete="${units[2]}"]`).click();
  const confirm = page.getByRole('dialog').filter({ has: page.locator('.standard-confirm__action') });
  await confirm.waitFor({ state: 'visible' });
  await confirm.locator('.standard-confirm__action').click();
  await confirm.waitFor({ state: 'detached' });
  await page.locator(`[data-delete="${units[2]}"]`).waitFor({ state: 'detached' });
  await page.locator('.records-preview__toasts p').filter({ hasText: en ? 'Deleted “' : 'حُذف «' }).first().waitFor({ state: 'visible' });
  if (JSON.stringify(await recordDeletes()) !== JSON.stringify([units[2]])) throw new Error(`${label}: the Units tab sent ${JSON.stringify(await recordDeletes())} to record_delete`);
  console.log(`ok ${label}: a linked unit's «حذف» explains (no retire), a server-only link is found first, an unlinked unit is asked about, deleted on the server and named`);
}

/** The accessible names of every row's or card's own buttons and ticks («فتح …», «حذف …», «تحديد …»). */
async function rowButtonNames(page, unit) {
  return page.locator(unit).evaluateAll((units) => units.flatMap((el) => [...el.querySelectorAll('button[aria-label], input[aria-label], label[aria-label]')]
    .map((b) => b.getAttribute('aria-label') ?? '')
    .filter((name) => /^(فتح|حذف|تحديد|Open|Delete|Select) /.test(name))));
}

/**
 * DHI-UI-1: appointments, whose title field is their date-time, are named by their client in the table and in the
 * cards, in both languages; never by a stored ISO date-time.
 */
async function checkAppointmentNames(page, origin, width) {
  for (const lang of ['ar', 'en']) {
    const label = `records-appointment-names-${width}-${lang}`;
    const ar = lang === 'ar';
    await open(page, origin, width, `?list=appointments${ar ? '' : '&lang=en'}`);
    await page.locator('[data-model="appointments"]').waitFor({ state: 'visible' });
    for (const [mode, unit] of [[ar ? 'جدول' : 'Table', '[data-record-row]'], [ar ? 'بطاقات' : 'Cards', '[data-record-card]']]) {
      await showAs(page, mode);
      if (await page.locator(unit).count() !== 4) throw new Error(`${label}-${mode}: expected the 4 sample appointments`);
      const names = await rowButtonNames(page, unit);
      if (!names.length) throw new Error(`${label}-${mode}: the rows' buttons have no names`);
      const raw = names.find((name) => /\d{4}-\d{2}-\d{2}|T\d{2}:\d{2}/.test(name));
      if (raw) throw new Error(`${label}-${mode}: a row is named by its raw date-time: «${raw}»`);
      const unnamed = names.find((name) => !/عميل تجريبي \d/.test(name));
      if (unnamed) throw new Error(`${label}-${mode}: a row is not named by its client: «${unnamed}»`);
    }
    console.log(`ok ${label}: appointments are named by their client in the table and the cards, never by the date-time`);
  }
}

/**
 * DHI-UI-2: units with only a number read as «وحدة 105» (the one unit name, src/lib/projects/unitTitle.ts), never «السجل»; two follow-ups of one client, one type and
 * one day are told apart by their time.
 */
async function checkRepeatedNames(page, origin, width) {
  const label = `records-repeated-names-${width}`;
  await open(page, origin, width, '?list=units');
  await page.locator('[data-model="units"]').waitFor({ state: 'visible' });
  for (const [mode, unit] of [['جدول', '[data-record-row]'], ['بطاقات', '[data-record-card]']]) {
    await showAs(page, mode);
    const names = await rowButtonNames(page, unit);
    if (!names.length || names.some((name) => name.includes('السجل'))) throw new Error(`${label}-units-${mode}: a unit reads «السجل» (${names.slice(0, 3).join(' | ')})`);
    for (const number of ['105', '106', '107']) {
      if (!names.includes(`فتح وحدة ${number}`) && !names.includes(`تحديد وحدة ${number}`)) throw new Error(`${label}-units-${mode}: no row is named «وحدة ${number}» (${names.slice(0, 3).join(' | ')})`);
    }
  }
  await open(page, origin, width, '?list=followups');
  await page.locator('[data-model="followups"]').waitFor({ state: 'visible' });
  await showAs(page, 'جدول');
  const pair = [];
  for (const n of [0, 1]) {
    const row = page.locator(`[data-record-row="77777777-0000-4000-8000-${String(3200 + n).padStart(12, '0')}"]`);
    if (!await row.count()) throw new Error(`${label}: the same-day follow-up ${n} is not on the first page`);
    pair.push((await row.getByRole('button', { name: /^فتح / }).getAttribute('aria-label')).replace(/^فتح /, ''));
  }
  if (pair[0] === pair[1]) throw new Error(`${label}: two follow-ups on one day read the same: «${pair[0]}»`);
  if (!pair.every((name) => /\d{1,2}:\d{2}/.test(name))) throw new Error(`${label}: the same-day follow-ups carry no time: ${pair.join(' | ')}`);
  console.log(`ok ${label}: units read as their number in the table and cards; same-day follow-ups gain the time («${pair[0]}»)`);
}

async function checkViewOnly(page, origin, width) {
  const label = `records-view-only-${width}`;
  await open(page, origin, width, '?access=view');
  await listShown(page);
  if (await page.getByRole('button', { name: /تصدير|استيراد|سجل جديد|إضافة إلى/ }).count()) throw new Error(`${label}: view-only shows export, import or create`);
  await checkBasics(page, label, width, 0);
  await open(page, origin, width, '?access=view&start=record');
  await formShown(page);
  if (await page.getByRole('button', { name: /^حفظ$|^حذف$/ }).count()) throw new Error(`${label}: view-only shows save or delete`);
  console.log(`ok ${label}: no create, import, export, save or delete; ${await checkBasics(page, `${label}-form`, width, 0)}`);
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED Records rendered checks: no installed Chromium or Edge browser found';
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
    // Waits are on conditions, never on time. With the CPU slowed (DESIGN_CPU_THROTTLE) a cold record page can take
    // longer than Playwright's 30 s to mount, so each condition may take up to that much longer (seen once at 6×
    // with other checks running on the same machine).
    const slow = Math.max(1, Number(process.env.DESIGN_CPU_THROTTLE) || 1);
    page.context().setDefaultTimeout(30000 * Math.min(slow, 4));
    const outside = [];
    page.on('request', (request) => {
      const target = new URL(request.url());
      if (!['http:', 'https:'].includes(target.protocol)) return;
      if (target.origin !== server.origin || target.pathname.startsWith('/api/') || target.pathname.startsWith('/rest/')) outside.push(request.url());
    });
    for (const width of [PHONE_WIDTH, 1366]) {
      for (const lang of ['ar', 'en']) await checkList(page, server.origin, width, lang);
      await checkOpenAndBack(page, server.origin, width);
      await checkRefusals(page, server.origin, width);
      await checkDeleteFromForm(page, server.origin, width);
      await checkDeleteAndViews(page, server.origin, width);
      await checkPanels(page, server.origin, width);
      await checkViewOnly(page, server.origin, width);
      await checkScope(page, server.origin, width);
      await checkDeleteHonesty(page, server.origin, width);
      await checkAppointmentNames(page, server.origin, width);
      await checkRepeatedNames(page, server.origin, width);
      await checkNoDeletePermission(page, server.origin, width);
      for (const lang of ['ar', 'en']) await checkLinkedHold(page, server.origin, width, lang);
      for (const lang of ['ar', 'en']) await checkSelfNamedHold(page, server.origin, width, lang);
      for (const lang of ['ar', 'en']) console.log(`ok records-phone-value-${width}-${lang}: ${await checkPhoneValue(page, server.origin, width, lang)}`);
      for (const lang of ['ar', 'en']) await checkUnitsTabDelete(page, server.origin, width, lang);
      for (const status of Object.keys(STATES)) await checkStatus(page, server.origin, width, status);
    }
    if (outside.length) throw new Error(`requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
    console.log('ok records preview: no request to another origin, /api or /rest');
    console.log('Records rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(`FAIL Records rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
