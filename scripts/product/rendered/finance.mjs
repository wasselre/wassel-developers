#!/usr/bin/env node
/*
 * Rendered check for Finance «الفواتير» (BillsPage) and «المدفوعات» (PaymentsPage) on the design standard, on sample
 * data only. Starts its own Vite on a free port bound to 127.0.0.1, opens design-standard-finance-preview.html at
 * 390×844 and 1366×900 (DESIGN_WIDTHS overrides, e.g. "360") in Arabic and English, and checks: one main button per
 * state, tap sizes (44 on a phone, 40 on a computer), no sideways scroll, contrast, no cut-off text, no browser
 * dropdown or date box, no request to another origin, /api or /rest, and the key flows (blocked bills first, views,
 * search kept by back, approve with its confirmation, resolve and cancel with a reason, the corrected-bill and
 * register forms, the inbox, payments' views, approve, reject, record, request, a refused write, roles and the five
 * states). Exits 1 on failure.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const PREVIEW = '/design-standard-finance-preview.html';
const SOURCE = '/src/dev/screens/finance/preview.tsx';
const DANGER = 'rgb(142, 47, 34)';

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
  throw new Error('Vite did not serve the Finance preview within 30 seconds');
}

async function open(page, origin, width, query = '') {
  await page.setViewportSize({ width, height: width >= 768 ? 900 : 844 });
  await page.goto(`${origin}${PREVIEW}${query}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
}

/** One main button, tap sizes, no sideways scroll, contrast, no cut-off text and no browser boxes. */
async function checkBasics(page, label, width, expectedMain) {
  await settle(page, label);
  const phone = width < 768;
  const titles=await page.locator('.standard-page-top h1:visible').evaluateAll(elements=>elements.map(element=>({font:getComputedStyle(element).fontFamily,size:getComputedStyle(element).fontSize})));
  if(titles.some(title=>!title.font.includes('Tajawal')||title.size!==(phone?'24px':'28px')))throw new Error(`FINANCE-PAGE-TYPE-1 ${label}: ${JSON.stringify(titles)}`);
  const mainCount = await page.locator('button[data-tone="main"]:visible').count();
  if (mainCount !== expectedMain) throw new Error(`${label}: one-main-button found ${mainCount}, expected ${expectedMain}`);
  const controls = await page.locator('button, a[href], label.standard-file-input').evaluateAll((elements) => elements.flatMap((element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    if (style.display === 'none' || style.visibility === 'hidden' || rect.width === 0 || rect.height === 0) return [];
    // Behind an open pop-up only the pop-up is reachable.
    const overlay = document.querySelector('.standard-overlay');
    if (overlay && !overlay.contains(element)) return [];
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
    const overlay = document.querySelector('.standard-overlay');
    const failures = [];
    let checked = 0;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.nodeValue?.trim();
      const element = node.parentElement;
      if (!text || !element || !visible(element) || element.closest('script, style, noscript')) continue;
      // Text under a pop-up's dimmed backdrop is not read; the pop-up's own text is.
      if (overlay && !overlay.contains(element)) continue;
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
  const cut = await page.locator('.standard-status-chip, .standard-button, .fin-std__item-name, .standard-data-list__card-title, .standard-data-list__card-fact, .fin-std__fact, .standard-page-top h1').evaluateAll((elements) => elements
    .filter((element) => {
      const rect = element.getBoundingClientRect();
      if (rect.width === 0) return false;
      // C6: a chip or fact is measured against its own cell (a fact, a table cell), not the whole card.
      const box = (element.parentElement?.closest('.standard-data-list__card-fact, .fin-std__fact, td, .fin-std__chips, .fin-std__item, .fin-std__card, .standard-data-list__card, .standard-overlay__surface') ?? document.body).getBoundingClientRect();
      return element.scrollWidth > element.clientWidth + 1 || rect.left < box.left - 1 || rect.right > box.right + 1;
    })
    .map((element) => element.textContent.trim().slice(0, 40)));
  if (cut.length) throw new Error(`${label}: cut-off text ${[...new Set(cut)].slice(0, 5).join(' | ')}`);
  if (await page.locator('select, input[type="date"], input[type="datetime-local"], input[type="time"]').count()) {
    throw new Error(`${label}: a browser dropdown or date box is on the screen`);
  }
  if (/[٠-٩۰-۹]/.test(await page.locator('body').textContent())) throw new Error(`${label}: Arabic-Indic digits on screen`);
  return `one-main-button (${expectedMain}), tap-size (${controls.length}), no-sideways-scroll (${overflow.page}/${overflow.viewport}), contrast (${contrast.checked})`;
}

const calls = (page) => page.evaluate(() => window.__financePreviewCalls.map((c) => ({ name: c.name, args: c.args })));
async function waitForCall(page, name, label) {
  await page.waitForFunction((n) => window.__financePreviewCalls.some((c) => c.name === n), name, { timeout: 10000 })
    .catch(() => { throw new Error(`${label}: «${name}» was never called`); });
  return (await calls(page)).filter((c) => c.name === name).at(-1);
}

const dialog = (page) => page.getByRole('dialog');

/** FIN-UI-3: on a phone the inbox is one summary card; open it the way a person does. */
async function openInbox(page) {
  const summary = page.locator('.fin-std__summary');
  if (await summary.count() && await summary.getAttribute('aria-expanded') !== 'true') await summary.click();
  await page.locator('#fin-inbox-cards').waitFor({ state: 'visible' });
}

async function checkBillsList(page, origin, width, lang) {
  const phone = width < 768;
  const ar = lang === 'ar';
  const label = `finance-bills-${width}-${lang}`;
  await open(page, origin, width, ar ? '' : '?lang=en');
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  if (await page.locator('h1').count() !== 1) throw new Error(`${label}: expected one h1`);
  if (await page.locator('.fin-std').first().getAttribute('dir') !== (ar ? 'rtl' : 'ltr')) throw new Error(`${label}: wrong direction`);
  if (phone ? !await page.locator('.standard-data-list__card').count() : !await page.locator('.standard-data-list__table').count()) throw new Error(`${label}: the list is not ${phone ? 'cards' : 'a table'}`);
  const main = await page.locator('button[data-tone="main"]').first().textContent();
  if (!main.includes(ar ? 'تسجيل فاتورة' : 'Register a bill')) throw new Error(`${label}: the main button is «${main}»`);
  // L1.3: the bill on hold comes first, with a red edge and its reason.
  const first = page.locator(phone ? '.standard-data-list__card' : '.standard-data-list__table tbody tr').first();
  if (!(await first.textContent()).includes('FB-000001')) throw new Error(`${label}: the bill on hold is not first`);
  const edge = phone ? await first.evaluate((e) => getComputedStyle(e).borderInlineStartColor) : await first.locator('td').first().evaluate((e) => getComputedStyle(e).boxShadow + getComputedStyle(e).borderInlineStartColor);
  if (!edge.includes(DANGER)) throw new Error(`${label}: the bill on hold has no red edge (${edge})`);
  if (!/(موقوفة: كمية|On hold: Quantity)/.test(await first.textContent())) throw new Error(`${label}: the hold is not said in words`);
  if (!(await page.locator('body').textContent()).includes(ar ? '\u2067\u206611,500.00\u2069\u00a0ر.س\u061c\u2069' : 'SAR\u00a011,500.00')) throw new Error(`${label}: money is not written with its unit`);
  // FIN-UI-3: on a phone the inbox is a closed summary card above the list.
  if (phone) {
    const summary = page.locator('.fin-std__summary');
    if (await summary.getAttribute('aria-expanded') !== 'false' || await page.locator('#fin-inbox-cards').count()) throw new Error(`${label}: the phone inbox is not collapsed`);
    if (!/(3 استلام|3 deliveries)/.test(await summary.textContent())) throw new Error(`${label}: the summary does not count the inbox: ${await summary.textContent()}`);
  } else if (!await page.locator('#fin-inbox-cards').isVisible()) throw new Error(`${label}: the computer inbox is hidden`);
  const basics = await checkBasics(page, label, width, 1);
  if (!ar) {
    await openInbox(page);
    for (const text of ['Supplier bills', 'Deliveries from Procurement', 'Company-paid repairs', 'Legal holds', 'Show bills', 'Search bills']) {
      if (!(await page.locator('body').textContent()).includes(text)) throw new Error(`${label}: English is missing «${text}»`);
    }
    console.log(`ok ${label}: English, LTR, ${basics}`);
    return;
  }

  // «الكل»: the late bill (past its due date) shows with its reason; a search is kept in the URL and by back (F5).
  await page.getByRole('radio', { name: 'الكل', exact: true }).click();
  await page.waitForFunction(() => new URLSearchParams(window.location.search).get('bills-view') === 'all');
  await page.getByText('متأخرة: كان يستحق').first().waitFor({ state: 'visible' });
  const searchBox = page.getByRole('searchbox', { name: 'بحث في الفواتير', exact: true });
  await searchBox.fill('FB-000002');
  await page.waitForFunction(() => new URLSearchParams(window.location.search).get('bills-q') === 'FB-000002');
  await page.locator('.standard-list-controls__count').getByText('1').waitFor();
  await page.getByRole('button', { name: 'فتح FB-000002', exact: true }).click();
  await page.locator('#fin-bill-next').waitFor({ state: 'visible' });
  if (new URL(page.url()).searchParams.get('bill') !== 'b2') throw new Error(`${label}: the bill is not in the address`);
  // C2: the opened bill's title takes focus.
  await page.waitForFunction(() => document.activeElement?.matches('.standard-page-top h1'), null, { timeout: 5000 }).catch(() => { throw new Error(`${label}: focus is not on the bill's title`); });
  // C1: the system back returns to the list with its search, and focus is on the row that was opened.
  await page.goBack();
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  if (await searchBox.inputValue() !== 'FB-000002') throw new Error(`${label}: system back lost the search`);
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'فتح FB-000002', null, { timeout: 5000 }).catch(() => { throw new Error(`${label}: back did not focus the opened row`); });
  await page.getByRole('button', { name: 'فتح FB-000002', exact: true }).click();
  await page.locator('#fin-bill-next').waitFor({ state: 'visible' });
  await checkBasics(page, `${label}-bill`, width, 1);
  // Approve: the standard confirmation (P3.2), red button, then the database call with the bill's version.
  await page.getByRole('button', { name: 'اعتماد الفاتورة', exact: true }).click();
  await dialog(page).waitFor({ state: 'visible' });
  if (!(await dialog(page).textContent()).includes('لا يُتراجع عن الاعتماد')) throw new Error(`${label}: the approval does not say it cannot be undone`);
  if (await dialog(page).locator('button[data-tone="danger"]').count() !== 1) throw new Error(`${label}: the confirmation has no red button`);
  // The bill page's own main button stays under the dimmed backdrop; the confirmation adds only its red button.
  await checkBasics(page, `${label}-approve`, width, 1);
  await dialog(page).getByRole('button', { name: 'نعم، اعتمد', exact: true }).click();
  const approved = await waitForCall(page, 'approveBill', label);
  if (approved.args[0] !== 'b2' || approved.args[1] !== 1) throw new Error(`${label}: approveBill(${approved.args})`);
  await dialog(page).waitFor({ state: 'detached' });
  // Cancel the registration asks for a reason and says what is lost.
  await page.getByRole('button', { name: 'إلغاء التسجيل', exact: true }).click();
  await dialog(page).waitFor({ state: 'visible' });
  if (!(await dialog(page).textContent()).includes('لا تعود')) throw new Error(`${label}: cancelling does not say what is lost`);
  await checkBasics(page, `${label}-cancel`, width, 2);
  await dialog(page).getByRole('button', { name: 'إلغاء التسجيل', exact: true }).click();
  await dialog(page).getByRole('alert').first().waitFor({ state: 'visible' });
  await dialog(page).getByLabel('سبب الإلغاء').fill('سُجّلت مرتين');
  await dialog(page).getByRole('button', { name: 'إلغاء التسجيل', exact: true }).click();
  const cancelled = await waitForCall(page, 'cancelBill', label);
  if (cancelled.args[2] !== 'سُجّلت مرتين') throw new Error(`${label}: cancelBill reason ${cancelled.args[2]}`);
  await dialog(page).waitFor({ state: 'detached' });
  // The corrected bill is a form page with its own main button; back returns to the bill.
  await page.getByRole('button', { name: 'فاتورة مصحّحة', exact: true }).click();
  await page.getByText('فاتورة مصحّحة: نسخة جديدة').waitFor({ state: 'visible' });
  if (new URL(page.url()).searchParams.get('correct') !== '1') throw new Error(`${label}: the corrected-bill form is not in the address`);
  if (!await page.getByText('أرفق الفاتورة المصحّحة كما وصلت.').count()) throw new Error(`${label}: the save has no reason while the file is missing`);
  await checkBasics(page, `${label}-correct`, width, 1);
  await page.goBack();
  await page.locator('#fin-bill-next').waitFor({ state: 'visible' });
  // Back to the list keeps the view and the search.
  await page.goBack();
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  if (await searchBox.inputValue() !== 'FB-000002') throw new Error(`${label}: back lost the search`);
  if (await page.getByRole('radio', { name: 'الكل', exact: true }).getAttribute('aria-checked') !== 'true') throw new Error(`${label}: back lost the view`);
  await page.getByRole('button', { name: 'مسح البحث', exact: true }).click();
  console.log(`ok ${label}: ${phone ? 'cards' : 'table'}, the bill on hold first with a red edge and «موقوفة: كمية», money with ر.س, ${basics}; «الكل» shows the late bill, search in the URL; the bill page approves through the red confirmation (approveBill b2 v1), cancels with a required reason, opens the corrected-bill form; back keeps view and search`);
}

async function checkBillHolds(page, origin, width) {
  const label = `finance-bill-hold-${width}`;
  await open(page, origin, width, '?bill=b1');
  await page.locator('#fin-bill-holds').waitFor({ state: 'visible' });
  if (!await page.getByText('عالج الإيقافات المفتوحة أولاً.').count()) throw new Error(`${label}: the blocked approval has no reason`);
  if (!await page.getByRole('button', { name: 'اعتماد الفاتورة', exact: true }).isDisabled()) throw new Error(`${label}: approval is not blocked`);
  if (!await page.locator('.fin-std__over').count()) throw new Error(`${label}: the over-billed quantity is not red`);
  await checkBasics(page, label, width, 1);
  await page.getByRole('button', { name: 'معالجة مع السبب', exact: true }).click();
  await dialog(page).waitFor({ state: 'visible' });
  await dialog(page).getByLabel('ما الذي تحققتَ منه').fill('راجعنا الفاتورة الأخرى');
  await dialog(page).getByRole('button', { name: 'معالجة', exact: true }).click();
  const resolved = await waitForCall(page, 'resolveHold', label);
  if (resolved.args[0] !== 'hold2') throw new Error(`${label}: resolveHold(${resolved.args})`);
  await page.getByRole('button', { name: 'مطابقة من جديد', exact: true }).click();
  await waitForCall(page, 'rematchBill', label);
  console.log(`ok ${label}: blocked approval disabled with «عالج الإيقافات المفتوحة أولاً.», over-billed line red, hold resolved with a reason, matched again`);
}

async function checkRegister(page, origin, width) {
  const phone = width < 768;
  const label = `finance-register-${width}`;
  await open(page, origin, width);
  // Drafts are kept per person on the device (L4.4); each width starts from none, as a fresh device would.
  await page.evaluate(() => window.localStorage.clear());
  await open(page, origin, width);
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'تسجيل فاتورة', exact: true }).first().click();
  await page.getByRole('radiogroup', { name: 'مصدر الفاتورة' }).waitFor({ state: 'visible' });
  if (new URL(page.url()).searchParams.get('register') !== '1') throw new Error(`${label}: the form is not in the address`);
  const save = page.getByRole('button', { name: 'تسجيل الفاتورة', exact: true });
  if (!await save.isDisabled() || !await page.getByText('اختر المورد وأرفق الفاتورة.').count()) throw new Error(`${label}: the save is not disabled with its reason`);
  await checkBasics(page, label, width, 1);
  // Supplier: the search picker asks the database once two letters are typed.
  await page.locator('.standard-search-picker').filter({ hasText: 'المورد' }).locator('[data-picker-trigger]').click();
  await page.getByRole('combobox', { name: 'ابحث في المورد' }).fill('الألواح');
  await page.getByRole('option', { name: /شركة الألواح التجريبية/ }).click();
  await waitForCall(page, 'parties.list', label);
  await page.getByLabel('رقم فاتورة المورد').fill('INV-777');
  await page.getByRole('radio', { name: /PO-0001/ }).click();
  await page.getByText('سطر الأمر').first().waitFor({ state: 'visible' });
  // RV-F2: a line with no order line stops the save, with the error on that line.
  await page.getByRole('button', { name: 'سطر', exact: true }).click();
  // The bill file through the standard file adder (P9.2).
  const inputs = page.locator('.fin-std__file').first().locator('input[type="file"]');
  await inputs.nth(phone ? 2 : 0).setInputFiles({ name: 'bill.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 sample') });
  await page.locator('.fin-std__file-name').getByText('bill.pdf',{exact:true}).waitFor({ state: 'visible' });
  if (await save.isDisabled()) throw new Error(`${label}: the save stays disabled with supplier and file`);
  await save.click();
  await page.locator('.fin-std__line').nth(1).getByText('اختر سطر الأمر لهذا السطر.').waitFor({ state: 'visible' });
  if ((await calls(page)).some((c) => c.name === 'registerBill')) throw new Error(`${label}: a line with no order line was sent`);
  await page.locator('.fin-std__line').nth(1).getByRole('button', { name: 'حذف السطر', exact: true }).click();
  await checkBasics(page, `${label}-filled`, width, 1);
  await save.click();
  const registered = await waitForCall(page, 'registerBill', label);
  const fields = registered.args[0];
  if (fields.source !== 'order' || fields.party_id !== 's1' || fields.bill_number !== 'INV-777' || fields.order_id !== 'o1' || fields.file_id !== 'file-bill.pdf'
    || !Array.isArray(fields.lines) || fields.lines[0]?.order_line_id !== 'L1' || fields.vat_rate !== '15.00' || !/^fin-bill-/.test(registered.args[1])) {
    throw new Error(`${label}: registerBill sent ${JSON.stringify(registered.args)}`);
  }
  await page.locator('#fin-bill-facts').waitFor({ state: 'visible' });
  // F-1: «تسجيل فاتورة المقاول» opens the form on «صيانة» with that repair chosen, its contractor fixed as the supplier
  // and the approved amount as a hint only; another registration starts clean.
  await open(page, origin, width);
  await openInbox(page);
  await page.getByRole('button', { name: 'تسجيل فاتورة المقاول', exact: true }).click();
  await page.getByRole('radiogroup', { name: 'مصدر الفاتورة' }).waitFor({ state: 'visible' });
  if (await page.getByRole('radio', { name: 'صيانة على حساب الشركة', exact: true }).getAttribute('aria-checked') !== 'true') throw new Error(`${label}: the repair source is not chosen`);
  if (await page.getByRole('radio', { name: /مؤسسة التبريد التجريبية/ }).first().getAttribute('aria-checked') !== 'true') throw new Error(`${label}: the repair is not chosen`);
  // FIN-UI-9: with the supplier set by the repair, the reason names only the bill.
  if (!await page.getByText('أرفق الفاتورة كما وصلت.', { exact: true }).count()) throw new Error(`${label}: the disabled reason names more than what is missing`);
  const fixed = page.locator('.fin-std__fixed-supplier');
  if (!(await fixed.textContent()).includes('مؤسسة التبريد التجريبية') || await page.locator('.standard-search-picker').filter({ hasText: 'المورد' }).count()) throw new Error(`${label}: the contractor is not the fixed supplier`);
  const amountBox = page.getByLabel('المبلغ قبل الضريبة (ر.س)');
  if (await amountBox.inputValue() !== '') throw new Error(`${label}: the repair amount was filled in`);
  if (!(await page.locator('body').textContent()).includes('المعتمد للصيانة قبل الضريبة: \u2067\u20662,000.00\u2069\u00a0ر.س\u061c\u2069')) throw new Error(`${label}: the approved amount is not a hint`);
  await page.getByLabel('رقم فاتورة المورد').fill('REP-1');
  await checkBasics(page, `${label}-repair`, width, 1);
  await open(page, origin, width, '?register=1');
  await page.getByRole('radiogroup', { name: 'مصدر الفاتورة' }).waitFor({ state: 'visible' });
  if (await page.getByLabel('رقم فاتورة المورد').inputValue() !== '') throw new Error(`${label}: the repair's draft leaked into a plain registration`);
  // F-2: an accepted delivery with no bill opens the form with its order chosen and the order's supplier filled.
  await open(page, origin, width);
  await openInbox(page);
  await page.locator('section[aria-labelledby="fin-in-receipts"]').getByRole('button', { name: 'تسجيل الفاتورة', exact: true }).click();
  await page.getByRole('radio', { name: /PO-0001/ }).waitFor({ state: 'visible' });
  await page.waitForFunction(() => [...document.querySelectorAll('[role="radio"][aria-checked="true"]')].some((r) => r.textContent?.includes('PO-0001')), null, { timeout: 5000 })
    .catch(() => { throw new Error(`${label}: the delivery's order is not chosen`); });
  if (!(await page.locator('.standard-search-picker').filter({ hasText: 'المورد' }).textContent()).includes('شركة الألواح التجريبية')) throw new Error(`${label}: the order's supplier is not filled`);
  // F-7: an order with no open commitment is not chosen, and a line says so.
  await open(page, origin, width, '?register=1&order=PO-9999');
  await page.getByText('لا التزام مفتوح لأمر PO-9999 في المالية').waitFor({ state: 'visible' });
  // C3: a refused save scrolls its banner into view and focuses it.
  await open(page, origin, width, '?register=1&order=PO-0001&refuse=1');
  await page.getByRole('radio', { name: /PO-0001/ }).waitFor({ state: 'visible' });
  await page.getByLabel('رقم فاتورة المورد').fill('INV-888');
  await page.locator('.fin-std__file').first().locator('input[type="file"]').nth(phone ? 2 : 0).setInputFiles({ name: 'bill.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 sample') });
  await page.locator('.fin-std__file-name').getByText('bill.pdf',{exact:true}).waitFor({ state: 'visible' });
  await save.click();
  await page.locator('.fin-std__failure .standard-failure-banner').waitFor({ state: 'visible' });
  await page.waitForFunction(() => document.activeElement?.classList.contains('fin-std__failure'), null, { timeout: 5000 }).catch(() => { throw new Error(`${label}: the failure is not focused`); });
  const banner = await page.locator('.fin-std__failure').boundingBox();
  const viewport = page.viewportSize();
  if (!banner || banner.y < 0 || banner.y + banner.height > viewport.height) throw new Error(`${label}: the failure is out of view`);
  // Procurement off: manual bills ask for the order and the receipt too.
  await open(page, origin, width, '?procurement=off&register=1');
  await page.getByText('المشتريات متوقفة: أرفق').waitFor({ state: 'visible' });
  if (await page.locator('.fin-std__file').count() !== 3) throw new Error(`${label}: a manual bill does not ask for the order and the receipt`);
  // F-6: the order and the receipt are required, and the disabled save says so.
  if (!await page.getByText('اختر المورد، وأرفق الفاتورة كما وصلت، وأرفق أمر الشراء، وأرفق سند الاستلام.', { exact: true }).count()) throw new Error(`${label}: the manual save does not ask for the order and the receipt`);
  console.log(`ok ${label}: the form opens from the title row (save disabled with «اختر المورد وأرفق الفاتورة.»), supplier from the server search, order chosen as a button, a line without its order line stopped with the error on it, file added, registerBill sent the order bill with its key, the bill opened; the contractor's bill opens on «صيانة» with the contractor fixed and the approved amount only as a hint, and a plain registration starts clean; a delivery opens the form with its order and supplier; a refused save is scrolled to and focused; Procurement off requires all three files`);
}

async function checkInbox(page, origin, width) {
  const label = `finance-inbox-${width}`;
  await open(page, origin, width);
  await openInbox(page);
  await page.locator('#fin-in-receipts').waitFor({ state: 'visible' });
  if (!await page.getByText('أرسلتَ هذه بنفسك، فيستلمها زميل.').count()) throw new Error(`${label}: the own handoff says nothing`);
  await checkBasics(page, `${label}-open`, width, 1);
  await page.locator('section[aria-labelledby="fin-in-receipts"]').getByRole('button', { name: 'استلام', exact: true }).click();
  if ((await waitForCall(page, 'takeReceipt', label)).args[0] !== 'h-d1') throw new Error(`${label}: took the wrong delivery`);
  await page.getByRole('button', { name: 'تطبيق على الفواتير', exact: true }).click();
  await waitForCall(page, 'takeLegalHold', label);
  await page.getByRole('button', { name: /فتح الفاتورة/ }).click();
  await page.locator('#fin-bill-facts').waitFor({ state: 'visible' });
  // FIN-UI-8: when only the inbox fails, its banner closes and stays closed.
  await open(page, origin, width, '?fail=inbox');
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  const inboxFailure = page.locator('.standard-failure-banner').filter({ hasText: 'تعذّر تحميل ما وصل للفوترة.' });
  await inboxFailure.waitFor({ state: 'visible' });
  await inboxFailure.getByRole('button', { name: 'إغلاق', exact: true }).click();
  await inboxFailure.waitFor({ state: 'detached' });
  // C5 / F-3: a list at the server's 200-row cap says «200+» and how to find older bills.
  await open(page, origin, width, '?many=1&bills-view=all');
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  if (!(await page.locator('h1').textContent()).includes('200+') || !await page.getByText('يظهر أحدث 200 فاتورة').count()) throw new Error(`${label}: the 200-row cap is not said`);
  // The phone inbox opens by itself when no bill is listed.
  if (width < 768) {
    await open(page, origin, width, '?bills-q=ZZZ');
    await page.locator('.standard-list-controls__empty').waitFor({ state: 'visible' });
    if (await page.locator('.fin-std__summary').getAttribute('aria-expanded') !== 'true') throw new Error(`${label}: the inbox stays closed over an empty list`);
  }
  console.log(`ok ${label}: ${width < 768 ? 'the summary card opens the inbox; ' : ''}a delivery taken on, a legal hold applied, a repair's bill opened, the own-handoff line shown; at the 200-row cap the title says «200+» with the search line`);
}

async function checkPayments(page, origin, width, lang) {
  const phone = width < 768;
  const ar = lang === 'ar';
  const label = `finance-payments-${width}-${lang}`;
  await open(page, origin, width, `?screen=payments${ar ? '' : '&lang=en'}`);
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  if (await page.locator('h1').count() !== 1) throw new Error(`${label}: expected one h1`);
  if (phone ? !await page.locator('.standard-data-list__card').count() : !await page.locator('.standard-data-list__table').count()) throw new Error(`${label}: the list is not ${phone ? 'cards' : 'a table'}`);
  const first = page.locator(phone ? '.standard-data-list__card' : '.standard-data-list__table tbody tr').first();
  if (!(await first.textContent()).includes('PR-00003')) throw new Error(`${label}: the request under a legal hold is not first`);
  const basics = await checkBasics(page, label, width, 0);
  if (!ar) {
    for (const text of ['Payments', 'Requests in progress', 'Posted bills to pay', 'History', 'Legal hold']) {
      if (!(await page.locator('body').textContent()).includes(text)) throw new Error(`${label}: English is missing «${text}»`);
    }
    console.log(`ok ${label}: English, LTR, ${basics}`);
    return;
  }
  // Approve PR-00001 from its row, scrolled down as a person would: the red confirmation names the amount and the account.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.getByRole('group', { name: 'إجراءات PR-00001' }).getByRole('button', { name: 'اعتماد', exact: true }).click();
  await dialog(page).waitFor({ state: 'visible' });
  if (!(await dialog(page).textContent()).includes('\u2067\u20661,000.00\u2069\u00a0ر.س\u061c\u2069')) throw new Error(`${label}: the confirmation does not name the amount`);
  await checkBasics(page, `${label}-approve`, width, 0);
  await dialog(page).getByRole('button', { name: 'نعم، اعتمد السداد', exact: true }).click();
  const decided = await waitForCall(page, 'decidePayment', label);
  if (decided.args[0] !== 'pr1' || decided.args[1] !== 'approve' || decided.args[3] !== 1) throw new Error(`${label}: decidePayment(${decided.args})`);
  await dialog(page).waitFor({ state: 'detached' });
  // F-4: a pinned line says what happened and who is next.
  if (!(await page.locator('.fin-std__notice').textContent()).includes('اعتُمد سداد \u2067\u20661,000.00\u2069\u00a0ر.س\u061c\u2069 للطلب PR-00001')) throw new Error(`${label}: no line after approving`);
  // FIN-UI-7: the line is on screen where the person acted, and focus did not move to it.
  await settle(page, `${label}-notice-visible`);
  const noticeBox = await page.locator('.fin-std__notice').boundingBox();
  const view = page.viewportSize();
  if (!noticeBox || noticeBox.y < 0 || noticeBox.y + noticeBox.height > view.height) throw new Error(`${label}: the line after approving is off screen (${JSON.stringify(noticeBox)})`);
  if (await page.evaluate(() => Boolean(document.activeElement?.closest('.fin-std__notice')))) throw new Error(`${label}: the line took focus`);
  // FIN-UI-5: «رفض» keeps its word on every width.
  if (!(await page.getByRole('group', { name: 'إجراءات PR-00001' }).getByRole('button', { name: 'رفض', exact: true }).textContent()).includes('رفض')) throw new Error(`${label}: «رفض» is an icon only`);
  // F-5: the own request says on its row why it has no «اعتماد».
  if (!(await page.locator(phone ? '.standard-data-list__card' : '.standard-data-list__table tbody tr').filter({ hasText: 'PR-00002' }).textContent()).includes('طلبتَ هذا السداد بنفسك، فيعتمده زميل.')) throw new Error(`${label}: the own request's row says nothing`);
  // Reject asks for a reason.
  await page.getByRole('group', { name: 'إجراءات PR-00001' }).getByRole('button', { name: 'رفض', exact: true }).click();
  await dialog(page).getByLabel('سبب الرفض').fill('المبلغ غير صحيح');
  await checkBasics(page, `${label}-reject`, width, 1);
  await dialog(page).getByRole('button', { name: 'رفض', exact: true }).click();
  await page.waitForFunction(() => window.__financePreviewCalls.filter((c) => c.name === 'decidePayment').at(-1)?.args[1] === 'reject');
  await dialog(page).waitFor({ state: 'detached' });
  // Record the evidence for PR-00004 with the standard date picker (no browser date box).
  await page.getByRole('group', { name: 'إجراءات PR-00004' }).getByRole('button', { name: 'تسجيل الإثبات', exact: true }).click();
  await dialog(page).waitFor({ state: 'visible' });
  await checkBasics(page, `${label}-record`, width, 1);
  await dialog(page).getByRole('button', { name: 'تسجيل السداد', exact: true }).click();
  await dialog(page).getByRole('alert').first().waitFor({ state: 'visible' });
  await dialog(page).getByLabel('مرجع البنك أو النظام المحاسبي').fill('BANK-1001');
  await dialog(page).getByRole('button', { name: 'تسجيل السداد', exact: true }).click();
  const recorded = await waitForCall(page, 'recordPayment', label);
  if (recorded.args[0] !== 'pr4' || recorded.args[2] !== 'BANK-1001' || !/^\d{4}-\d{2}-\d{2}$/.test(recorded.args[1])) throw new Error(`${label}: recordPayment(${recorded.args})`);
  await dialog(page).waitFor({ state: 'detached' });
  // The own request: its details say a colleague approves it, and the row offers no approval.
  if (await page.getByRole('group', { name: 'إجراءات PR-00002' }).getByRole('button', { name: 'اعتماد', exact: true }).count()) throw new Error(`${label}: the own request can be approved`);
  await page.getByRole('button', { name: 'فتح PR-00002', exact: true }).click();
  await dialog(page).getByText('طلبتَ هذا السداد بنفسك، فيعتمده زميل.').waitFor({ state: 'visible' });
  if (!(await dialog(page).textContent()).includes('رقم الحساب نفسه مسجّل لطرف آخر')) throw new Error(`${label}: the shared account warning is missing`);
  await checkBasics(page, `${label}-details`, width, 0);
  await dialog(page).getByRole('button', { name: 'إغلاق', exact: true }).first().click();
  await dialog(page).waitFor({ state: 'detached' });
  // «للسداد»: a bill without a verified account is blocked with its reason; another is requested.
  await page.getByRole('button', { name: /فواتير مرحّلة للسداد/ }).click();
  await page.waitForFunction(() => new URLSearchParams(window.location.search).get('pay-view') === 'pay');
  await page.getByText('لا حساب بنكي متحقق منه للمورد').first().waitFor({ state: 'visible' });
  // FIN-UI-4: a row with no action opens a small details sheet with its reason.
  await page.getByRole('button', { name: 'فتح FB-000006', exact: true }).click();
  await dialog(page).getByText('لا حساب بنكي متحقق منه للمورد').waitFor({ state: 'visible' });
  await checkBasics(page, `${label}-blocked-bill`, width, 0);
  await dialog(page).getByRole('button', { name: 'إغلاق', exact: true }).first().click();
  await dialog(page).waitFor({ state: 'detached' });
  await page.getByRole('group', { name: 'إجراءات FB-000004' }).getByRole('button', { name: 'طلب السداد', exact: true }).click();
  await dialog(page).waitFor({ state: 'visible' });
  await page.waitForFunction(() => document.querySelector('[role="dialog"] input[inputmode="decimal"]')?.value === '1,000.00', null, { timeout: 5000 })
    .catch(() => { throw new Error(`${label}: the amount does not start at what can be asked`); });
  await checkBasics(page, `${label}-request`, width, 1);
  await dialog(page).getByRole('button', { name: 'طلب السداد', exact: true }).click();
  const requested = await waitForCall(page, 'requestPayment', label);
  if (requested.args[0] !== 'b4' || requested.args[1] !== '1000.00' || !/^fin-payment-/.test(requested.args[3])) throw new Error(`${label}: requestPayment(${requested.args})`);
  await dialog(page).waitFor({ state: 'detached' });
  if (!(await page.locator('.fin-std__notice').textContent()).includes('ينتظر اعتماد زميل')) throw new Error(`${label}: no line after requesting`);
  await checkBasics(page, `${label}-notice`, width, 0);
  // The history keeps the evidence on its row.
  await page.getByRole('button', { name: /^السجل/ }).click();
  await page.getByRole('group', { name: 'إجراءات PR-00005' }).getByRole('button', { name: 'الإثبات', exact: true }).click();
  const viewed=await waitForCall(page, 'viewFile', label);
  if(!viewed.args[0])throw new Error(`${label}: evidence preview did not authorize its file`);
  await dialog(page).getByRole('img',{name:'SYNTHETIC Finance evidence.svg',exact:true}).waitFor();
  await page.waitForFunction(()=>document.querySelector('[role=dialog] img')?.naturalWidth===600);
  await checkBasics(page, `${label}-evidence-preview`, width, 1);
  if(await page.evaluate(()=>window.__financePreviewCalls.some(entry=>entry.name==='openFile')))throw new Error(`${label}: preview triggered a download or left the page`);
  await dialog(page).getByRole('button',{name:'تنزيل',exact:true}).click();await waitForCall(page,'openFile',label);
  await page.keyboard.press('Escape');await dialog(page).waitFor({state:'detached'});
  console.log(`ok ${label}: ${phone ? 'cards' : 'table'}, the request under a legal hold first, ${basics}; approve through the red confirmation (decidePayment pr1 approve v1), reject with a reason, record evidence with the standard date picker, the own request offers no approval and its details say why, «للسداد» blocks the unverified bill and requests the other (requestPayment b4 1000.00 with its key), the history opens its evidence`);
}

async function checkRefused(page, origin, width) {
  const label = `finance-refused-${width}`;
  await open(page, origin, width, '?screen=payments&refuse=1');
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  await page.getByRole('group', { name: 'إجراءات PR-00001' }).getByRole('button', { name: 'اعتماد', exact: true }).click();
  await dialog(page).getByRole('button', { name: 'نعم، اعتمد السداد', exact: true }).click();
  await dialog(page).locator('.standard-failure-banner').waitFor({ state: 'visible' });
  if (!(await dialog(page).textContent()).includes('غيّر شخص آخر هذا السجل للتو')) throw new Error(`${label}: the refusal is not in the database's words`);
  await checkBasics(page, label, width, 0);
  console.log(`ok ${label}: a refused approval stays in its confirmation with the database's words`);
}

async function checkRoles(page, origin, width) {
  const label = `finance-roles-${width}`;
  await open(page, origin, width, '?role=treasury');
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  if (await page.getByRole('button', { name: 'تسجيل فاتورة', exact: true }).count()) throw new Error(`${label}: treasury may register`);
  if (await page.getByRole('button', { name: 'استلام', exact: true }).count()) throw new Error(`${label}: treasury may take deliveries on`);
  await checkBasics(page, `${label}-treasury-bills`, width, 0);
  await open(page, origin, width, '?role=ap&screen=payments');
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  if (await page.getByRole('button', { name: 'اعتماد', exact: true }).count()) throw new Error(`${label}: accounts payable may approve payments`);
  await open(page, origin, width, '?role=treasury&screen=payments');
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  if (await page.getByRole('button', { name: /فواتير مرحّلة للسداد/ }).count()) throw new Error(`${label}: treasury sees bills to request`);
  console.log(`ok ${label}: treasury has no register or take-on and no main button; accounts payable cannot approve payments; treasury has no «للسداد» view`);
}

const STATES = ['loading', 'empty', 'failed', 'no-access'];
async function checkStatus(page, origin, width, screen, status) {
  const label = `finance-${screen}-${width}-${status}`;
  await open(page, origin, width, `?screen=${screen}&status=${status}`);
  if (status === 'loading') {
    await page.locator('.standard-loading[data-shown]').first().waitFor({ state: 'attached' });
    if (await page.locator('.standard-loading').first().getAttribute('aria-busy') !== 'true') throw new Error(`${label}: loading is not busy`);
  } else if (status === 'empty') {
    await page.locator('.standard-state--empty').waitFor({ state: 'visible' });
    if (screen === 'payments') {
      // UI-SI-14 (S1): empty Payments offers its first action, Bills, where payments start.
      const first = page.locator('.standard-state--empty button[data-tone="main"]');
      if ((await first.textContent())?.trim() !== 'افتح الفواتير') throw new Error(`${label}: empty Payments has no first action`);
    }
  } else if (status === 'failed') {
    await page.locator('.standard-state--failed').waitFor({ state: 'visible' });
    if (!await page.getByRole('button', { name: 'إعادة المحاولة', exact: true }).count()) throw new Error(`${label}: no retry`);
    if (!(await page.locator('.standard-state--failed').textContent()).includes('تعذّر الاتصال')) throw new Error(`${label}: the failure is not in plain words`);
    // FIN-UI-6: one failure message, not one per part of the page.
    if (await page.locator('.standard-failure-banner').count() !== 1) throw new Error(`${label}: ${await page.locator('.standard-failure-banner').count()} failure messages`);
  } else {
    await page.locator('.standard-state--no-access').waitFor({ state: 'visible' });
  }
  if (await page.locator('h1').count() !== 1) throw new Error(`${label}: expected one h1`);
  // The bills list keeps «تسجيل فاتورة» only once the database said who may register.
  const main = status === 'empty' ? 1 : 0;
  console.log(`ok ${label}: ${await checkBasics(page, label, width, main)}`);
  if (screen === 'payments' && status === 'empty') {
    await page.locator('.standard-state--empty button[data-tone="main"]').click();
    await page.waitForFunction(() => window.location.pathname.endsWith('/finance/bills'));
    // Without Bills' page grant the line stays, with no button that would open a page the person cannot see.
    await open(page, origin, width, '?screen=payments&status=empty&bills=off');
    await page.locator('.standard-state--empty').waitFor({ state: 'visible' });
    if (await page.locator('.standard-state--empty button').count()) throw new Error(`${label}: a person without Bills is sent to Bills`);
    console.log(`ok ${label}: «افتح الفواتير» opens Bills, and is not offered without Bills' page grant`);
  }
}

async function checkHeldEvidence(page,origin,width,lang){
 const t=(en,ar)=>lang==='ar'?ar:en,label=`finance-held-evidence-${width}-${lang}`;
 await open(page,origin,width,`?screen=payments&lang=${lang}`);
 await page.getByRole('group',{name:t('Actions for PR-00004','إجراءات PR-00004'),exact:true}).getByRole('button',{name:t('Record the evidence','تسجيل الإثبات'),exact:true}).click();
 await dialog(page).getByRole('textbox',{name:t('Bank or accounting reference','مرجع البنك أو النظام المحاسبي'),exact:true}).fill('TEST-FILE-WAIT-01');await page.evaluate(()=>window.financeHoldUpload());
 await dialog(page).locator('input[type=file]').last().setInputFiles({name:'synthetic-evidence.txt',mimeType:'text/plain',buffer:Buffer.from('SYNTHETIC evidence only')});await dialog(page).getByRole('progressbar').waitFor();
 if(!await dialog(page).getByRole('button',{name:t('Record the payment','تسجيل السداد'),exact:true}).isDisabled()||!await dialog(page).locator('.standard-overlay__actions:visible').getByRole('button',{name:t('Close','إغلاق'),exact:true}).isDisabled())throw new Error(`FINANCE-PAYMENT-UPLOAD-1 ${label}: selected bank advice can be omitted or its busy form closed.`);
 await page.evaluate(()=>window.financeReleaseUpload());await dialog(page).locator('.fin-std__file-name').getByText('synthetic-evidence.txt',{exact:true}).waitFor();await dialog(page).getByRole('button',{name:t('Record the payment','تسجيل السداد'),exact:true}).click();await dialog(page).waitFor({state:'detached'});
 const calls=await page.evaluate(()=>window.__financePreviewCalls.filter(call=>call.name==='recordPayment'));if(calls.length!==1||calls[0].args[0]!=='pr4'||calls[0].args[3]!=='file-synthetic-evidence.txt')throw new Error(`${label}: evidence ID omitted or payment record duplicated`);console.log(`ok ${label}: held upload blocks saving/close; exact uploaded ID recorded once`);
}

async function checkPaymentIntent(page,origin,width,lang){
 const t=(en,ar)=>lang==='ar'?ar:en,label=`payment-intent-${width}-${lang}`,act=(ref,name)=>page.getByRole('group',{name:t(`Actions for ${ref}`,`إجراءات ${ref}`),exact:true}).getByRole('button',{name,exact:true});
 const close=async()=>{await dialog(page).locator('.standard-overlay__actions:visible').getByRole('button',{name:t('Close','إغلاق'),exact:true}).click();await dialog(page).waitFor({state:'detached'});};
 const pay=async()=>{await page.getByRole('button',{name:new RegExp(t('Posted bills to pay','فواتير مرحّلة للسداد'))}).click();await act('FB-000004',t('Request payment','طلب السداد')).click();};
 await open(page,origin,width,`?screen=payments&lang=${lang}&payment-case=lost-request`);await pay();
 const amount=()=>dialog(page).getByRole('textbox',{name:t('Amount (SAR)','المبلغ (ر.س)'),exact:true}),note=()=>dialog(page).getByRole('textbox',{name:t('Note','ملاحظة'),exact:true});
 await amount().fill('750.25');await note().fill('SYNTHETIC original private note');await close();await act('FB-000004',t('Request payment','طلب السداد')).click();
 if(await amount().inputValue()!=='750.25'||await note().inputValue()!=='SYNTHETIC original private note')throw new Error(`FINANCE-PAYMENT-INTENT-1 ${label}: reopening erased entries`);
 await dialog(page).getByRole('button',{name:t('Request payment','طلب السداد'),exact:true}).click();await dialog(page).getByRole('alert').waitFor();await checkBasics(page,`${label}-uncertain-request`,width,1);
 if(!await amount().isDisabled())throw new Error(`${label}: unknown request is editable`);await close();await act('FB-000004',t('Request payment','طلب السداد')).click();
 if(!await amount().isDisabled()||await note().inputValue()!=='SYNTHETIC original private note')throw new Error(`${label}: uncertain original intent not restored`);
 await dialog(page).getByRole('button',{name:t('Try again','إعادة المحاولة'),exact:true}).click();await dialog(page).waitFor({state:'detached'});
 const requestCalls=await page.evaluate(()=>window.__financePreviewCalls.filter(call=>call.name==='requestPayment'));if(requestCalls.length!==2||JSON.stringify(requestCalls[0].args)!==JSON.stringify(requestCalls[1].args))throw new Error(`${label}: retry created different request`);
 if(!(await page.locator('.fin-std__notice').textContent()).includes('750.25'))throw new Error(`${label}: canonical requested amount missing`);
 await open(page,origin,width,`?screen=payments&lang=${lang}&payment-case=lost-record`);await act('PR-00004',t('Record the evidence','تسجيل الإثبات')).click();
 const reference=()=>dialog(page).getByRole('textbox',{name:t('Bank or accounting reference','مرجع البنك أو النظام المحاسبي'),exact:true});await reference().fill('BANK-ORIGINAL-01');
 await dialog(page).locator('input[type=file]').last().setInputFiles({name:'retained-advice.txt',mimeType:'text/plain',buffer:Buffer.from('SYNTHETIC advice')});await dialog(page).locator('.fin-std__file-name').getByText('retained-advice.txt',{exact:true}).waitFor();await close();await act('PR-00004',t('Record the evidence','تسجيل الإثبات')).click();
 if(await reference().inputValue()!=='BANK-ORIGINAL-01')throw new Error(`${label}: record reference draft lost`);await dialog(page).locator('.fin-std__file-name').getByText('retained-advice.txt',{exact:true}).waitFor();
 await dialog(page).getByRole('button',{name:t('Record the payment','تسجيل السداد'),exact:true}).click();await dialog(page).getByRole('alert').waitFor();await checkBasics(page,`${label}-uncertain-record`,width,1);await close();await act('PR-00004',t('Record the evidence','تسجيل الإثبات')).click();
 if(!await reference().isDisabled())throw new Error(`${label}: unknown recording editable`);
 await dialog(page).getByRole('button',{name:t('Check the recorded payment','تحقق من السداد المسجل'),exact:true}).click();await dialog(page).waitFor({state:'detached'});
 const recorded=await page.evaluate(()=>window.__financePreviewCalls.filter(call=>call.name==='recordPayment'));const uploads=await page.evaluate(()=>window.__financePreviewCalls.filter(call=>call.name==='upload'));if(recorded.length!==1||recorded[0].args[3]!=='file-retained-advice.txt'||uploads.length!==1)throw new Error(`${label}: recovered receipt wrote/uploaded again`);
 await open(page,origin,width,`?screen=payments&lang=${lang}&payment-case=canonical-record`);await act('PR-00004',t('Record the evidence','تسجيل الإثبات')).click();await reference().fill('BANK-UNAPPLIED');await dialog(page).getByRole('button',{name:t('Record the payment','تسجيل السداد'),exact:true}).click();await dialog(page).waitFor({state:'detached'});
 const notice=await page.locator('.fin-std__notice').textContent();if(!notice.includes('BANK-CANONICAL')||notice.includes('BANK-UNAPPLIED')||!notice.includes(t('previously recorded','المسجل سابقاً')))throw new Error(`FINANCE-PAYMENT-RECEIPT-1 ${label}: input claimed as stored ${notice}`);
 await open(page,origin,width,`?screen=payments&lang=${lang}&payment-case=ack-read`);await pay();await dialog(page).getByRole('button',{name:t('Request payment','طلب السداد'),exact:true}).click();await dialog(page).waitFor({state:'detached'});await page.getByText(t('The change is saved. Refresh the list before requesting another payment.','حُفظ التغيير. حدّث القائمة قبل طلب سداد آخر.'),{exact:true}).waitFor();
 if(await act('FB-000004',t('Request payment','طلب السداد')).count())throw new Error(`FINANCE-PAYMENT-ACK-1 ${label}: stale askable permits fresh request`);await page.getByRole('button',{name:t('Refresh','تحديث'),exact:true}).click();await act('FB-000004',t('Request payment','طلب السداد')).waitFor();
 await open(page,origin,width,`?screen=payments&lang=${lang}&payment-case=many-history`);await page.getByRole('button',{name:new RegExp(t('History','السجل'))}).click();const more=page.getByRole('button',{name:t('Show more','عرض المزيد'),exact:true});if(await more.count())await more.click();await page.getByRole('button',{name:t('Open PR-H0059','فتح PR-H0059'),exact:true}).waitFor();await checkBasics(page,`${label}-full-history`,width,0);
 console.log(`ok ${label}: request draft/key and unknown retry stable; bank advice/reference survive close; positive read receipt writes once; canonical result shown; failed ACK refresh fenced; all 62 history rows reachable`);
}

async function checkCorrectionIntent(page,origin,width,lang){
 const t=(en,ar)=>lang==='ar'?ar:en,label=`correction-intent-${width}-${lang}`,note=()=>page.getByRole('textbox',{name:t('What changed','ما الذي تغيّر'),exact:true}),save=()=>page.getByRole('button',{name:t('Save the corrected version','حفظ النسخة المصحّحة'),exact:true});
 const enter=async(scenario)=>{await open(page,origin,width,`?screen=bills&bill=b1&correct=1&lang=${lang}&correction-case=${scenario}`);await note().waitFor();};
 const attach=async()=>{await page.locator('input[type=file]').last().setInputFiles({name:'corrected-source.txt',mimeType:'text/plain',buffer:Buffer.from('SYNTHETIC corrected bill')});await page.locator('.fin-std__file-name').getByText('corrected-source.txt',{exact:true}).waitFor();};
 const leave=async()=>{if(width<768)await page.getByRole('button',{name:'FB-000001',exact:true}).click();else await page.getByRole('link',{name:'FB-000001',exact:true}).click();await page.locator('#fin-bill-next').waitFor();};
 const reopen=async()=>{await page.getByRole('button',{name:t('Corrected bill','فاتورة مصحّحة'),exact:true}).click();await note().waitFor();};
 await enter('lost');await note().fill('SYNTHETIC correction original note');await attach();await leave();await reopen();if(await note().inputValue()!=='SYNTHETIC correction original note')throw new Error(`${label}: closing discarded private correction draft`);await page.locator('.fin-std__file-name').getByText('corrected-source.txt',{exact:true}).waitFor();
 await save().click();await page.getByRole('alert').waitFor();await checkBasics(page,`${label}-unknown`,width,1);if(!await note().isDisabled()||!await save().isDisabled())throw new Error(`${label}: unknown correction editable or repeatable`);await leave();await reopen();if(await note().inputValue()!=='SYNTHETIC correction original note'||!await note().isDisabled())throw new Error(`${label}: uncertain correction lost across close`);await page.getByRole('button',{name:t('Try again','إعادة المحاولة'),exact:true}).click();await page.locator('#fin-bill-next').waitFor();
 let writes=await page.evaluate(()=>window.__financePreviewCalls.filter(call=>call.name==='correctBill'));if(writes.length!==1||writes[0].args[1]!==1||writes[0].args[2].file_id!=='file-corrected-source.txt'||writes[0].args[2].note!=='SYNTHETIC correction original note')throw new Error(`${label}: recovery repeated/lost original correction`);
 await enter('stale');await note().fill('SYNTHETIC retained stale note');await attach();await save().click();await page.getByRole('alert').waitFor();await page.getByRole('button',{name:t('Review the current bill','مراجعة الفاتورة الحالية'),exact:true}).click();await page.getByRole('button',{name:t('Use the current bill version','استخدام نسخة الفاتورة الحالية'),exact:true}).click();if(await note().inputValue()!=='SYNTHETIC retained stale note')throw new Error(`${label}: reviewing stale version lost note`);await save().click();await page.locator('#fin-bill-next').waitFor();writes=await page.evaluate(()=>window.__financePreviewCalls.filter(call=>call.name==='correctBill'));if(writes.length!==2||writes[0].args[1]!==1||writes[1].args[1]!==2)throw new Error(`${label}: version review silently overwrote or didn't adopt latest`);
 await enter('ack-read');await note().fill('SYNTHETIC confirmed correction');await attach();await save().click();await page.locator('#fin-bill-next').waitFor();await page.getByText(t('The corrected version is saved; details could not be refreshed. Try again to read them.','حُفظت النسخة المصحّحة؛ تعذّر تحديث التفاصيل. أعد المحاولة لقراءتها.'),{exact:true}).waitFor();if((await page.locator('body').innerText()).includes(t('Nothing changed.','لم يتغير شيء.')))throw new Error(`${label}: acknowledged correction presented as failed`);writes=await page.evaluate(()=>window.__financePreviewCalls.filter(call=>call.name==='correctBill'));if(writes.length!==1)throw new Error(`${label}: acknowledged correction repeated`);
 console.log(`ok ${label}: private fields/file survive close; uncertain result freezes and recovers by read once; stale version explicitly reviewed with draft retained; ACK survives failed detail refresh`);
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED Finance rendered checks: no installed Chromium or Edge browser found';
    if (process.env.CI) throw new Error(message);
    console.log(message);
    return;
  }
  const widths = (process.env.DESIGN_WIDTHS || '390,1366').split(',').map(Number).filter((w) => w > 0);
  let child = null;
  let browser = null;
  try {
    const server = await startServer();
    child = server.child;
    browser = await chromium.launch({ executablePath, headless: true });
    // Reduced motion and DESIGN_CPU_THROTTLE through the shared steady page; checkBasics settles before measuring.
    const { page } = await openSteadyPage(browser);
    const outside = [];
    page.on('request', (request) => {
      const target = new URL(request.url());
      if (!['http:', 'https:'].includes(target.protocol)) return;
      if (target.origin !== server.origin || target.pathname.startsWith('/api/') || target.pathname.startsWith('/rest/')) outside.push(request.url());
    });
    const errors = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    for (const width of widths) {
      if(process.argv.includes('--corrections-only')){for(const lang of ['ar','en'])await checkCorrectionIntent(page,server.origin,width,lang);continue;}
      if(process.argv.includes('--payments-only')){for(const lang of ['ar','en'])await checkPaymentIntent(page,server.origin,width,lang);continue;}
      if(process.argv.includes('--evidence-only')){for(const lang of ['ar','en'])await checkHeldEvidence(page,server.origin,width,lang);continue;}
      for (const lang of ['ar', 'en']) await checkBillsList(page, server.origin, width, lang);
      await checkBillHolds(page, server.origin, width);
      await checkRegister(page, server.origin, width);
      await checkInbox(page, server.origin, width);
      for (const lang of ['ar', 'en']) await checkPayments(page, server.origin, width, lang);
      for(const lang of ['ar','en'])await checkHeldEvidence(page,server.origin,width,lang);
      for(const lang of ['ar','en'])await checkPaymentIntent(page,server.origin,width,lang);
      for(const lang of ['ar','en'])await checkCorrectionIntent(page,server.origin,width,lang);
      await checkRefused(page, server.origin, width);
      await checkRoles(page, server.origin, width);
      for (const screen of ['bills', 'payments']) for (const status of STATES) await checkStatus(page, server.origin, width, screen, status);
    }
    if (errors.length) throw new Error(`the page threw: ${errors.slice(0, 3).join(' | ')}`);
    if (outside.length) throw new Error(`requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
    console.log('ok finance preview: no request to another origin, /api or /rest');
    console.log('Finance rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(`FAIL Finance rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
