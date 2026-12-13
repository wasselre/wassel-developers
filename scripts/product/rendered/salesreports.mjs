#!/usr/bin/env node
/*
 * Rendered check for Sales «التحصيل» (CollectionsPage), the Sales tools «تسجيل طلب غير مجاب» client step and the
 * home page's «نتائج المبيعات» (SalesReportPanel) on the design standard, on sample data only. Starts its own
 * Vite on a free port bound to 127.0.0.1, opens design-standard-salesreports-preview.html at 390×844 and 1366×900
 * (DESIGN_WIDTHS overrides, e.g. "360") in Arabic and English, and checks: one main button per state, tap sizes (44 on
 * a phone, 40 on a computer), no sideways scroll, contrast, no cut-off text, no browser dropdown or date box, no
 * Arabic-Indic digits, no request to another origin, /api or /rest, and the key flows (overdue first with how late,
 * the windows as saved views kept in the address, search over the loaded rows and its note, project filter, recording
 * a payment through its pop-up with Arabic-Indic digits and a receipt, the pinned line after it, refusals in plain
 * words, «عرض المزيد» from the server, roles, the reminders line and the five states; the client step's search
 * picker; the sales results' counters, filters, date pickers and drill-down pop-up; the dashboard tabs' new date
 * pickers and choices). Exits 1 on failure.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const PREVIEW = '/design-standard-salesreports-preview.html';
const SOURCE = '/src/dev/screens/salesreports/preview.tsx';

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
  throw new Error('Vite did not serve the Sales collections preview within 30 seconds');
}

async function open(page, origin, width, query = '') {
  await page.setViewportSize({ width, height: width >= 768 ? 900 : 844 });
  await page.goto(`${origin}${PREVIEW}${query}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
}

/** (b) P13.S7.1: the page's explanation, once a line under its title, is behind the header's ⓘ, word for word. */
async function expectHeaderHelp(page, label, words) {
  const help = page.locator('.standard-page-top .standard-page-top__help').first();
  await help.click();
  const dialog = page.getByRole('dialog').last();
  await dialog.waitFor({ state: 'visible' });
  const text = await dialog.innerText();
  if (!text.includes(words)) throw new Error(`${label}: the header's ⓘ does not say «${words}» («${text.replace(/\s+/g, ' ').slice(0, 120)}»)`);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
}

/** One main button, tap sizes, no sideways scroll, contrast, no cut-off text and no browser boxes. */
async function checkBasics(page, label, width, expectedMain) {
  await settle(page, label);
  const phone = width < 768;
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
  const cut = await page.locator('.standard-status-chip, .standard-button, .coll-std__counter-value, .coll-std__counter-label, .sr-std__counter-value, .sr-std__figure, .standard-data-list__card-title, .standard-data-list__card-fact, .standard-page-top h1').evaluateAll((elements) => elements
    .filter((element) => {
      const rect = element.getBoundingClientRect();
      if (rect.width === 0) return false;
      // C6: a chip or fact is measured against its own cell (a fact, a table cell), not the whole card.
      const box = (element.parentElement?.closest('.standard-data-list__card-fact, td, .coll-std__counter, .sr-std__counter, .sr-std__line, .sr-std__stage, .standard-data-list__card, .standard-overlay__surface') ?? document.body).getBoundingClientRect();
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


const calls = (page) => page.evaluate(() => window.__salesreportsPreviewCalls.map((c) => ({ name: c.name, args: c.args })));
async function waitForCall(page, name, label, test = () => true) {
  await page.waitForFunction(({ n, src }) => window.__salesreportsPreviewCalls.some((c) => c.name === n && new Function('c', `return (${src})(c)`)(c)),
    { n: name, src: test.toString() }, { timeout: 10000 })
    .catch(() => { throw new Error(`${label}: «${name}» was never called as expected`); });
  return (await calls(page)).filter((c) => c.name === name && test(c)).at(-1);
}
const dialog = (page) => page.getByRole('dialog');
const rowsOf = (page, phone) => page.locator(phone ? '.standard-data-list__card' : '.standard-data-list__table tbody tr');
const actions = (page, name) => page.getByRole('group', { name: `إجراءات ${name}` }).first();

async function listReady(page) {
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  await page.locator('.coll-std__tick').waitFor({ state: 'visible' });
}

async function checkList(page, origin, width, lang) {
  const phone = width < 768;
  const ar = lang === 'ar';
  const label = `salesreports-collections-${width}-${lang}`;
  await open(page, origin, width, ar ? '' : '?lang=en');
  await listReady(page);
  if (await page.locator('h1').count() !== 1) throw new Error(`${label}: expected one h1`);
  if (phone ? !await rowsOf(page, true).count() : !await page.locator('.standard-data-list__table').count()) throw new Error(`${label}: the list is not ${phone ? 'cards' : 'a table'}`);
  // L1.3: the overdue instalments first, with how late in words.
  const first = await rowsOf(page, phone).first().textContent();
  if (!first.includes(ar ? 'سارة القحطاني' : 'سارة القحطاني') || !first.includes(ar ? 'متأخرة 15 يوماً' : '15 days late')) throw new Error(`${label}: the most overdue instalment is not first with how late («${first.slice(0, 120)}»)`);
  const second = await rowsOf(page, phone).nth(1).textContent();
  if (!second.includes(ar ? 'متأخرة يومين' : '2 days late')) throw new Error(`${label}: the second overdue instalment is not second`);
  const basics = await checkBasics(page, label, width, 0);
  if (!ar) {
    for (const text of ['Collections', 'All due', 'Overdue', 'Next 30 days', 'Record payment', 'Reminders run from the minute tick', phone ? 'SAR\u00a0700k' : 'SAR\u00a0700,000.50']) {
      if (!(await page.locator('body').textContent()).includes(text)) throw new Error(`${label}: English is missing «${text}»`);
    }
    if (await page.locator('.coll-std').getAttribute('dir') !== 'ltr') throw new Error(`${label}: English is not left to right`);
    console.log(`ok ${label}: English, LTR, ${basics}`);
    return;
  }
  // Counters (L3.1): overdue in red with its amount; the view counts come from the database's totals.
  // SR-UI-5: the full amount on a computer, the short form on a phone, never split from its unit.
  if (!(await page.locator('.coll-std__counter--late').textContent()).includes(phone ? '700.0 ألف' : '\u2067\u2066700,000.50\u2069\u00a0ر.س\u061c\u2069') && !(await page.locator('.coll-std__counter--late').textContent()).includes(phone ? '700 ألف' : '\u2067\u2066700,000.50\u2069\u00a0ر.س\u061c\u2069')) throw new Error(`${label}: the overdue counter is not red with its amount`);
  const split = await page.locator('.coll-std__counter-value').evaluateAll((els) => els.filter((e) => e.getClientRects().length > 1 || e.getBoundingClientRect().height > parseFloat(getComputedStyle(e).lineHeight) * 1.5).length);
  if (split) throw new Error(`${label}: ${split} counter amounts break over two lines`);
  for (const [name, count] of [['كل المستحق', '6'], ['المتأخر', '2'], ['خلال 30 يوماً', '5']]) {
    const text = (await page.getByRole('button', { name: new RegExp(`^${name}`) }).textContent()).replace(/\s+/g, ' ');
    if (!text.includes(count)) throw new Error(`${label}: the «${name}» view says «${text}», expected ${count}`);
  }
  // Search over the loaded rows.
  await page.getByLabel('بحث في الدفعات').fill('خالد');
  await page.waitForFunction(() => document.querySelectorAll('.standard-data-list__card, .standard-data-list__table tbody tr').length === 1);
  await page.getByLabel('بحث في الدفعات').fill('');
  // The overdue window: the server is asked, and the view stays in the address for back.
  await page.getByRole('button', { name: /^المتأخر/ }).click();
  await waitForCall(page, 'list', label, (c) => c.args[0].window === 'overdue');
  await page.waitForFunction(() => new URLSearchParams(window.location.search).get('coll-view') === 'overdue');
  await page.waitForFunction(() => document.querySelectorAll('.standard-data-list__card, .standard-data-list__table tbody tr').length === 2);
  await page.getByRole('button', { name: /^كل المستحق/ }).click();
  await waitForCall(page, 'list', label, (c) => c.args[0].window === 'open');
  // The project filter from its sheet: a chip that can be removed.
  await page.getByRole('button', { name: 'المشروع والمسؤول', exact: true }).click();
  await dialog(page).waitFor({ state: 'visible' });
  await checkBasics(page, `${label}-filters`, width, 1);
  await dialog(page).getByRole('radio', { name: 'مشروع تجريبي الثاني' }).or(dialog(page).getByRole('button', { name: 'مشروع تجريبي الثاني', exact: true })).first().click();
  await waitForCall(page, 'list', label, (c) => c.args[0].project === 'p2');
  await dialog(page).getByRole('button', { name: /^عرض النتائج/ }).click();
  await dialog(page).waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'إزالة تصفية المشروع: مشروع تجريبي الثاني', exact: true }).click();
  await waitForCall(page, 'list', label, (c) => c.args[0].project === '' && c.args[0].window === 'open');
  await page.waitForFunction(() => document.querySelectorAll('.standard-data-list__card, .standard-data-list__table tbody tr').length === 6);
  // Record a payment: Arabic-Indic digits and «٫» typed, a reference the method needs, a receipt, one request id.
  await actions(page, 'نورة الشهري (تجربة)').getByRole('button', { name: 'تسجيل دفعة' }).click();
  await dialog(page).waitFor({ state: 'visible' });
  const start = await dialog(page).locator('input[inputmode="decimal"]').inputValue();
  if (start !== '500000.5') throw new Error(`${label}: the amount starts at «${start}», not the outstanding 500000.5`);
  await checkBasics(page, `${label}-pay`, width, 1);
  await dialog(page).locator('input[inputmode="decimal"]').fill('١٠٠٠٠٠٫٥');
  const typed = await dialog(page).locator('input[inputmode="decimal"]').inputValue();
  if (typed !== '100000.5') throw new Error(`${label}: Arabic-Indic digits became «${typed}»`);
  await dialog(page).getByRole('button', { name: 'تسجيل الدفعة', exact: true }).click();
  await dialog(page).getByText('طريقة الدفع هذه تحتاج رقماً مرجعياً.').waitFor({ state: 'visible' });
  if ((await calls(page)).some((c) => c.name === 'action')) throw new Error(`${label}: a payment without its reference was sent`);
  await dialog(page).getByLabel(/^الرقم المرجعي/).fill('TRX-55');
  await dialog(page).locator('input[type="file"]').first().setInputFiles({ name: 'receipt.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 sample') });
  await dialog(page).getByText('receipt.pdf').waitFor({ state: 'visible' });
  await dialog(page).getByRole('button', { name: 'تسجيل الدفعة', exact: true }).click();
  const paid = await waitForCall(page, 'action', label);
  const [action, reservation, payload] = paid.args;
  if (action !== 'payment_record' || reservation !== 'tx2' || payload.amount !== '100000.5' || payload.method !== 'bank_transfer' || payload.reference !== 'TRX-55'
    || payload.receipt_file_id !== 'sample-file-receipt.pdf' || !/^[0-9a-f-]{36}$/.test(payload.request_id) || !/^\d{4}-\d{2}-\d{2}$/.test(payload.paid_on)) {
    throw new Error(`${label}: payment_record(${JSON.stringify(paid.args)})`);
  }
  await dialog(page).waitFor({ state: 'detached' });
  // P5 / W3: a pinned line says what was recorded, on screen, without taking focus.
  const notice = page.locator('.coll-std__notice');
  await notice.waitFor({ state: 'visible' });
  if (!(await notice.textContent()).includes('سجّلنا دفعة \u2067\u2066100,000.50\u2069\u00a0ر.س\u061c\u2069 من نورة الشهري (تجربة)')) throw new Error(`${label}: no line after recording`);
  await settle(page, `${label}-notice`);
  const box = await notice.boundingBox();
  const view = page.viewportSize();
  if (!box || box.y < 0 || box.y + box.height > view.height) throw new Error(`${label}: the line after recording is off screen`);
  if (await page.evaluate(() => Boolean(document.activeElement?.closest('.coll-std__notice')))) throw new Error(`${label}: the line took focus`);
  await waitForCall(page, 'list', label, (c) => c.args[1] === 0);
  await checkBasics(page, `${label}-after`, width, 0);
  // Wave 2 lesson 7: on a phone the end of the list stays clear of the pinned line.
  if (phone) {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await settle(page, `${label}-bottom`);
    const last = await page.locator('.standard-data-list').boundingBox();
    const line = await notice.boundingBox();
    if (last && line && last.y + last.height > line.y + 1) throw new Error(`${label}: the pinned line covers the end of the list`);
  }
  // «فتح الصفقة» goes to the deal on the board.
  await actions(page, 'خالد الدوسري (تجربة)').getByRole('button', { name: 'فتح الصفقة' }).click();
  await page.waitForFunction(() => window.location.pathname === '/sales-workspace/deals' && new URLSearchParams(window.location.search).get('deal') === 'tx4');
  console.log(`ok ${label}: ${phone ? 'cards' : 'table'}, overdue first with how late, ${basics}; counters and view counts from the totals, search, the overdue view kept in the address, the project filter as a removable chip, a payment recorded with Arabic-Indic digits, its reference and a receipt (payment_record tx2 100000.5 with one request id), the pinned line, «فتح الصفقة»`);
}

async function checkRefused(page, origin, width) {
  for (const [kind, words] of [['stale', 'غيّر شخص آخر هذه البيانات'], ['unknown', 'رفض الخادم هذا التغيير ولم يُحفظ شيء.']]) {
    const label = `salesreports-refused-${kind}-${width}`;
    await open(page, origin, width, `?refuse=${kind}`);
    await listReady(page);
    await actions(page, 'خالد الدوسري (تجربة)').getByRole('button', { name: 'تسجيل دفعة' }).click();
    await dialog(page).waitFor({ state: 'visible' });
    await dialog(page).getByRole('radio', { name: 'نقداً' }).or(dialog(page).getByRole('button', { name: 'نقداً', exact: true })).first().click();
    await dialog(page).getByRole('button', { name: 'تسجيل الدفعة', exact: true }).click();
    await dialog(page).locator('.standard-failure-banner').waitFor({ state: 'visible' });
    const text = await dialog(page).textContent();
    if (!text.includes(words)) throw new Error(`${label}: the refusal is not in plain words («${text.slice(0, 160)}»)`);
    if (/lock_timeout|instalment_lock|stale:|تعذّر الاتصال/.test(text)) throw new Error(`${label}: the refusal shows a code or says the connection failed`);
    await checkBasics(page, label, width, 1);
    console.log(`ok ${label}: a refused payment stays in its pop-up with «${words}»`);
  }
}

async function checkMany(page, origin, width) {
  const label = `salesreports-many-${width}`;
  await open(page, origin, width, '?many=1');
  await listReady(page);
  const more = page.getByRole('button', { name: /^عرض المزيد/ });
  const server = page.getByRole('button', { name: /^عرض المزيد \(\d+ من 236\)$/ });
  // One «عرض المزيد» once the list has drawn: wait until a button shows (a list still redrawing can have none for a
  // moment), then count once, so two at the same time still fail.
  // On failure it says where: the step, the rows drawn, the server reads so far and every button under the list.
  const where = async () => {
    const state = await page.evaluate(() => ({
      rows: document.querySelectorAll('.standard-data-list__card, .standard-data-list__table tbody tr').length,
      reads: window.__salesreportsPreviewCalls.filter((c) => c.name === 'list').map((c) => c.args[1]),
      buttons: [...document.querySelectorAll('.standard-data-list button, .coll-std__row button')]
        .filter((b) => !b.closest('.standard-data-list__card, .standard-data-list__table tbody'))
        .map((b) => `«${(b.getAttribute('aria-label') || b.textContent || '').trim()}»${b.getAttribute('aria-busy') ? ' busy' : ''}${b.getBoundingClientRect().height ? '' : ' unseen'}`),
    }));
    return `${state.rows} rows drawn, list read at offsets [${state.reads.join(', ')}], buttons in the list area: ${state.buttons.join(', ') || 'none'}`;
  };
  const oneMore = async (when) => {
    await more.first().waitFor({ state: 'visible', timeout: 10000 })
      .catch(async () => { throw new Error(`${label}: 0 «عرض المزيد» buttons ${when}; ${await where()}`); });
    const count = await more.count();
    if (count !== 1) throw new Error(`${label}: ${count} «عرض المزيد» buttons ${when}; ${await where()}`);
  };
  // SR-UI-2: the list's total is the server's, and there is one way to see more at any time.
  if (!(await page.locator('.standard-data-list__total').first().textContent()).includes('236')) throw new Error(`${label}: the list's total is not the server's 236`);
  await oneMore('when the list opens');
  if (await server.count()) throw new Error(`${label}: the server button shows before the loaded rows are shown`);
  await page.getByLabel('بحث في الدفعات').fill('شهرية');
  await page.getByText('البحث يشمل الدفعات المحمّلة فقط (200 من 236).').waitFor({ state: 'visible' });
  await checkBasics(page, label, width, 0);
  await page.getByLabel('بحث في الدفعات').fill('');
  // The cleared search has reached the list once its note is gone.
  await page.getByText('البحث يشمل الدفعات المحمّلة فقط').waitFor({ state: 'detached' });
  // The list also shows its next loaded rows by itself when its end scrolls into view, so it can reach the server
  // button between two presses. Press only the loaded-rows button (exact name): a press of «عرض المزيد» that lands on
  // the server button reads offset 200 early and leaves no button for the next step (CI run 43518552867).
  const local = page.getByRole('button', { name: 'عرض المزيد', exact: true });
  const drawn = () => page.evaluate(() => document.querySelectorAll('.standard-data-list__card, .standard-data-list__table tbody tr').length);
  for (let i = 0; i < 8; i += 1) {
    await oneMore(`at once (step ${i + 1})`);
    if (await server.count()) break;
    const before = await drawn();
    const pressed = await local.click({ timeout: 10000 }).then(() => true, () => false);
    if (!pressed && !(await server.count())) throw new Error(`${label}: «عرض المزيد» could not be pressed (step ${i + 1}); ${await where()}`);
    await page.waitForFunction(({ n, sel }) => document.querySelectorAll(sel).length > n
      || [...document.querySelectorAll('button')].some((b) => /^عرض المزيد \(\d+ من 236\)$/.test(b.textContent.trim())),
    { n: before, sel: '.standard-data-list__card, .standard-data-list__table tbody tr' });
  }
  await server.waitFor({ state: 'visible' });
  await oneMore('once the loaded rows show');
  if ((await calls(page)).some((c) => c.name === 'list' && c.args[1] > 0)) throw new Error(`${label}: the server was read past the loaded rows before its button was pressed; ${await where()}`);
  if (!(await server.textContent()).includes('200 من 236')) throw new Error(`${label}: the server button is not labelled with the true total`);
  await server.click();
  await waitForCall(page, 'list', label, (c) => c.args[1] === 200);
  await page.waitForFunction(() => document.querySelectorAll('.standard-data-list__card, .standard-data-list__table tbody tr').length > 200);
  await server.waitFor({ state: 'detached' });
  console.log(`ok ${label}: the list's total is the server's 236, one «عرض المزيد» at a time (the loaded rows first, then «عرض المزيد (200 من 236)» from the server at offset 200), the search note while rows are not loaded`);
}

async function checkRoles(page, origin, width) {
  const label = `salesreports-roles-${width}`;
  await open(page, origin, width, '?role=agent');
  await listReady(page);
  if (await page.getByRole('button', { name: 'فتح الصفقة' }).count()) throw new Error(`${label}: an agent without the deals page can open the deal`);
  if (!await page.getByRole('button', { name: 'تسجيل دفعة' }).count()) throw new Error(`${label}: an agent who records cannot record`);
  if (await page.getByRole('button', { name: 'القواعد', exact: true }).count()) throw new Error(`${label}: an agent sees the rules`);
  if ((await page.locator('body').textContent()).includes('أحمد (تجربة)')) throw new Error(`${label}: an agent sees another owner's instalments`);
  // The scope line moved from under the title to the header's ⓘ (P13.S7.1); it is checked there, word for word.
  await expectHeaderHelp(page, `${label}: the agent's scope line`, 'الدفعات المستحقة والمتأخرة لعملائك.');
  // BW-6: the agent's filter holds only the project, and says so.
  if (!await page.getByRole('button', { name: 'المشروع', exact: true }).count()) throw new Error(`${label}: the agent's filter is not «المشروع»`);
  await checkBasics(page, `${label}-agent`, width, 0);
  // BW-1: without the deals page, the row's own tap records a payment.
  await page.getByRole('button', { name: 'فتح خالد الدوسري (تجربة)', exact: true }).click();
  await dialog(page).getByText('تسجيل دفعة · خالد الدوسري (تجربة)').waitFor({ state: 'visible' });
  await dialog(page).getByRole('button', { name: 'إغلاق', exact: true }).first().click();
  await dialog(page).waitFor({ state: 'detached' });
  await open(page, origin, width, '?role=viewer');
  await listReady(page);
  if (await page.getByRole('button', { name: 'تسجيل دفعة' }).count()) throw new Error(`${label}: a viewer can record a payment`);
  // BW-1: a viewer's row has no job (no deals page, no recording). DataList always draws its open button, so the row
  // stays a button that does nothing until DataList can leave it out (shared need, reported; ds-shared-fixes owns it).
  await open(page, origin, width, '?role=rules');
  await page.locator('.standard-state--no-access').waitFor({ state: 'visible' });
  if (!await page.getByRole('button', { name: 'القواعد', exact: true }).count()) throw new Error(`${label}: the rules holder has no «القواعد»`);
  if ((await calls(page)).some((c) => c.name === 'list')) throw new Error(`${label}: the list was read without collections.view`);
  await checkBasics(page, `${label}-rules`, width, 0);
  console.log(`ok ${label}: an agent records (the row's tap opens the payment) but has no deal link, no rules and only own rows, and the filter reads «المشروع»; a viewer records nothing; the rules holder sees no list and keeps «القواعد»`);
}

async function checkReminders(page, origin, width) {
  const label = `salesreports-reminders-${width}`;
  await open(page, origin, width, '?reminders=failing');
  await listReady(page);
  const failing = page.locator('.coll-std__tick .coll-std__note--danger');
  if (!(await failing.textContent()).includes('فشل آخر تشغيل للتذكيرات') || !(await failing.textContent()).includes('13 تذكيراً مستحقاً')) throw new Error(`${label}: the failing line`);
  await open(page, origin, width, '?reminders=tick_off');
  await listReady(page);
  const off = page.locator('.coll-std__tick .coll-std__note');
  if (!(await off.textContent()).includes('الدورة الآلية غير مفعّلة') || await page.locator('.coll-std__tick .coll-std__note--success, .coll-std__tick .coll-std__note--danger').count()) throw new Error(`${label}: the tick-off line is not sand`);
  console.log(`ok ${label}: failing in red with 13 reminders in Latin digits, tick off in sand`);
}

async function checkLogRequest(page, origin, width, lang) {
  const ar = lang === 'ar';
  const label = `salesreports-log-request-${width}-${lang}`;
  await open(page, origin, width, `?screen=log-request${ar ? '' : '&lang=en'}`);
  await dialog(page).first().waitFor({ state: 'visible' });
  const title = ar ? 'تسجيل طلب غير مجاب — اختر العميل' : 'Log an unanswered request — pick the client';
  if (!(await dialog(page).first().textContent()).includes(title)) throw new Error(`${label}: the pop-up is not titled «${title}»`);
  // BW-5: the pop-up opens with focus on the client choice, ready for Enter.
  await page.waitForFunction(() => document.activeElement?.hasAttribute('data-picker-trigger'), null, { timeout: 5000 })
    .catch(() => { throw new Error(`${label}: focus is not on the client choice`); });
  await checkBasics(page, label, width, 0);
  if (!ar) { console.log(`ok ${label}: English, the standard pop-up`); return; }
  // P4.2: the client is found by a phone typed with the local zero, in the search picker.
  await dialog(page).getByRole('button', { name: /العميل/ }).first().click();
  const search = page.getByRole('combobox', { name: 'ابحث في العميل' });
  await search.waitFor({ state: 'visible' });
  await search.fill('0550000204');
  await page.getByRole('option', { name: /خالد الدوسري/ }).waitFor({ state: 'visible' });
  if (await page.getByRole('option').count() !== 1) throw new Error(`${label}: the phone search found ${await page.getByRole('option').count()} clients`);
  await checkBasics(page, `${label}-picker`, width, 0);
  await page.getByRole('option', { name: /خالد الدوسري/ }).click();
  // The chosen client opens the existing request form (LogUnansweredRequestModal), which is not part of this check.
  await page.getByText(title).waitFor({ state: 'detached' });
  console.log(`ok ${label}: the client step is a standard pop-up with the search picker; a phone with the local zero finds the client, who opens the request form`);
}

async function checkSalesResults(page, origin, width, lang) {
  const phone = width < 768;
  const ar = lang === 'ar';
  const label = `salesreports-sales-results-${width}-${lang}`;
  await open(page, origin, width, `?screen=sales-results${ar ? '' : '&lang=en'}`);
  await page.locator('.sr-std__counters').waitFor({ state: 'visible' });
  const basics = await checkBasics(page, label, width, 0);
  if (phone ? !await page.locator('.sr-std__rep-card').count() : !await page.locator('.sr-std__table').count()) throw new Error(`${label}: the people are not ${phone ? 'cards' : 'a table'}`);
  if (!ar) {
    for (const text of ['Sales outcomes & client progress', 'Active clients', 'Salesperson performance', 'SAR\u00a01,340,000.00', 'All time · Clear filters']) {
      if (!(await page.locator('body').textContent()).includes(text)) throw new Error(`${label}: English is missing «${text}»`);
    }
    console.log(`ok ${label}: English, ${basics}`);
    return;
  }
  const counter = (name) => page.locator('.sr-std__counter').filter({ hasText: name });
  if (!(await counter('عملاء نشطون').textContent()).includes('100')) throw new Error(`${label}: active clients is not 100`);
  if (!(await page.locator('body').textContent()).includes('\u2067\u20661,340,000.00\u2069\u00a0ر.س\u061c\u2069')) throw new Error(`${label}: the sales value is not written in riyals`);
  // A rep filter from the buttons recounts the figures.
  await page.getByRole('radio', { name: 'منى (تجربة)' }).or(page.getByRole('button', { name: 'منى (تجربة)', exact: true })).first().click();
  await page.waitForFunction(() => document.querySelector('.sr-std__counter .sr-std__counter-value')?.textContent?.trim() === '40');
  await page.getByRole('button', { name: 'كل الفترات · مسح المرشحات', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.sr-std__counter .sr-std__counter-value')?.textContent?.trim() === '100');
  // The date filter is the standard picker: «اليوم» at both ends keeps only today's events (no visit today).
  for (const end of ['من', 'إلى']) {
    await page.locator('.standard-date-picker').filter({ hasText: end }).first().locator('.standard-picker-trigger').click();
    const today = page.locator('.standard-date-choices__quick button').filter({ hasText: /^اليوم$/ }).first();
    await today.waitFor({ state: 'visible' });
    await today.click();
    await today.waitFor({ state: 'detached' });
  }
  await page.waitForFunction(() => [...document.querySelectorAll('.sr-std__counter')].find((c) => c.textContent.includes('زيارات مسجلة'))?.querySelector('.sr-std__counter-value')?.textContent?.trim() === '0');
  await checkBasics(page, `${label}-dated`, width, 0);
  // Sales review, point 36: the loss reasons follow the period, with the period before beside them, and say who has no date.
  const losses = page.locator('.sr-std__card').filter({ hasText: 'أسباب الفرص الخاسرة' }).last();
  const lossText = (await losses.textContent()).replace(/\s+/g, ' ');
  if (!/هذه الفترة ?قبلها/.test(lossText) || !/خاسرون بلا تاريخ/.test(lossText)) throw new Error(`${label}: the loss reasons do not follow the period: ${lossText.slice(0, 200)}`);
  const lossSum = () => losses.locator('.sr-std__compare td:nth-child(2) .sr-std__figure').or(losses.locator('.sr-std__lines > .sr-std__line .sr-std__figure')).evaluateAll((list) => list.reduce((sum, el) => sum + Number(el.textContent), 0));
  const today = await losses.locator('.sr-std__compare td:nth-child(2) .sr-std__figure').allTextContents();
  if (!today.length || today.some((n) => n.trim() !== '0')) throw new Error(`${label}: losses today: ${today.join(',') || 'no columns'}, not 0`);
  if (await losses.locator('[data-top], [data-lost-lead]').count() || !/لا عملاء خاسرون/.test(lossText)) throw new Error(`${label}: a top reason is named though nobody was lost today`);
  if (!await losses.locator('.sr-std__change').count()) throw new Error(`${label}: the change from the period before is missing`);
  await page.getByRole('button', { name: 'كل الفترات · مسح المرشحات', exact: true }).click();
  await page.waitForFunction(() => [...document.querySelectorAll('.sr-std__counter')].find((c) => c.textContent.includes('زيارات مسجلة'))?.querySelector('.sr-std__counter-value')?.textContent?.trim() === '2');
  // Every loss again without dates, by the reason's name, never its stored key.
  if (await lossSum() !== 20 || /price|location|no_response/.test(await losses.textContent())) throw new Error(`${label}: the loss reasons without dates: ${(await losses.textContent()).slice(0, 200)}`);
  // The card says the main thing first and marks that one row; without dates there is no change to show.
  const lead = (await losses.locator('[data-lost-lead]').textContent()).trim();
  const marked = await losses.locator('tr[data-top]').allTextContents();
  if (lead !== 'السعر هو السبب الأول: 8 من 20 عميلاً' || marked.length !== 1 || !marked[0].includes('السعر') || await losses.locator('.sr-std__change').count()) throw new Error(`${label}: the top loss reason: ${lead} / ${marked.join(' | ')}`);
  // Drill-down: a counter opens its records in the standard pop-up, searchable and paged by 50.
  await counter('عملاء نشطون').click();
  await dialog(page).waitFor({ state: 'visible' });
  if (!(await dialog(page).textContent()).includes('عملاء نشطون · 100')) throw new Error(`${label}: the drill-down title`);
  if (await dialog(page).locator('.sr-std__drill-row').count() !== 50) throw new Error(`${label}: the first page is not 50 rows`);
  await checkBasics(page, `${label}-drill`, width, 0);
  await dialog(page).getByRole('button', { name: 'التالي', exact: true }).click();
  await dialog(page).getByText('2 / 2').waitFor({ state: 'visible' });
  await dialog(page).getByLabel('بحث في كل النتائج').fill('عميل تجريبي 13');
  await page.waitForFunction(() => document.querySelectorAll('[role="dialog"] .sr-std__drill-row').length >= 1 && document.querySelectorAll('[role="dialog"] .sr-std__drill-row').length <= 11);
  await dialog(page).getByRole('button', { name: 'إغلاق', exact: true }).first().click();
  await dialog(page).waitFor({ state: 'detached' });
  // A figure in a section opens its records, and a record opens its page.
  await page.getByRole('button', { name: 'زيارات مسجلة: 2' }).or(counter('زيارات مسجلة')).first().click();
  await dialog(page).locator('.sr-std__drill-row').first().waitFor({ state: 'visible' });
  await dialog(page).locator('.sr-std__drill-row').filter({ hasText: 'عميل تجريبي 5' }).click();
  await page.waitForFunction(() => window.location.pathname === '/model/visits/v2');
  console.log(`ok ${label}: ${phone ? 'cards' : 'table'} for people, ${basics}; counters, riyals, a rep filter recounts and clearing restores, the standard date picker, the drill-down pop-up (50 a page, next page, search) and a record opening its page`);
}

/*
 * The home page's dashboard tabs: this pass replaced their browser date boxes and dropdowns and their Arabic-Indic
 * digits; the rest of the dashboard builder's look is later work, so only those, sideways scroll and the flows run
 * through the new controls are checked here (not tap sizes or contrast of the untouched builder).
 */
async function checkDashboards(page, origin, width) {
  const label = `salesreports-dashboards-${width}`;
  await open(page, origin, width, '?screen=dashboards');
  await page.getByText('العملاء المهتمون').first().waitFor({ state: 'visible' });
  await settle(page, label);
  const clean = async (step) => {
    if (await page.locator('select, input[type="date"], input[type="datetime-local"], input[type="time"]').count()) throw new Error(`${step}: a browser dropdown or date box is on the screen`);
    if (/[٠-٩۰-۹]/.test(await page.locator('body').textContent())) throw new Error(`${step}: Arabic-Indic digits on screen`);
    const overflow = await page.evaluate(() => ({ page: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), viewport: window.innerWidth }));
    if (overflow.page > overflow.viewport) throw new Error(`${step}: no-sideways-scroll ${overflow.page} > ${overflow.viewport}`);
  };
  await clean(label);
  // The tab's «تواريخ…» opens two standard date pickers; «عرض» reads the numbers for exactly those days.
  // A chosen range is remembered on the device, so the button shows either «تواريخ…» or the range.
  await page.locator('button[aria-expanded]').filter({ hasText: /تواريخ…|→/ }).first().click();
  const pickers = page.locator('.dash-std__dates .standard-date-picker');
  await pickers.first().waitFor({ state: 'visible' });
  if (await pickers.count() !== 2) throw new Error(`${label}: the period has ${await pickers.count()} date pickers, not 2`);
  await pickers.nth(1).locator('.standard-picker-trigger').click();
  const today = page.locator('.standard-date-choices__quick button').filter({ hasText: /^اليوم$/ }).first();
  await today.waitFor({ state: 'visible' });
  await today.click();
  await today.waitFor({ state: 'detached' });
  await clean(`${label}-range`);
  await page.getByRole('button', { name: 'عرض', exact: true }).click();
  await waitForCall(page, 'dashboards.keyNumbers', label, (c) => /T00:00:00\+03:00$/.test(c.args[0]) && /T23:59:59\+03:00$/.test(c.args[1]));
  await page.locator('.dash-std__dates').waitFor({ state: 'detached' });
  // The interested clients' project is now a standard choice; picking one reads that project's clients from page 1.
  await page.getByRole('radio', { name: /مشروع تجريبي الأول/ }).or(page.getByRole('button', { name: /^مشروع تجريبي الأول/ })).first().click();
  await waitForCall(page, 'dashboards.interested', label, (c) => c.args[0] === 0 && c.args[1] === 'p1');
  await clean(`${label}-project`);
  console.log(`ok ${label}: no browser date box or dropdown, Latin digits, no sideways scroll; the period's dates through the standard pickers (keyNumbers for whole Riyadh days), the interested clients' project through the standard choice (interested p1 from page 1)`);
}

/** BW-1, SR-UI-1, SR-UI-3 and the receipt kept across a retry. */
async function checkRound1(page, origin, width) {
  const label = `salesreports-r1-${width}`;
  // BW-1: a manager's row opens its deal.
  await open(page, origin, width, '');
  await listReady(page);
  await page.getByRole('button', { name: 'فتح خالد الدوسري (تجربة)', exact: true }).click();
  await page.waitForFunction(() => window.location.pathname === '/sales-workspace/deals' && new URLSearchParams(window.location.search).get('deal') === 'tx4');
  // SR-UI-1: opened on «المتأخر», the 30-day count is unknown and so not shown.
  await open(page, origin, width, '?coll-view=overdue');
  await listReady(page);
  await page.waitForFunction(() => document.querySelectorAll('.standard-data-list__card, .standard-data-list__table tbody tr').length === 2);
  const next30 = (await page.getByRole('button', { name: /^خلال 30 يوماً/ }).textContent()).replace(/\s+/g, ' ').trim();
  if (next30 !== 'خلال 30 يوماً') throw new Error(`${label}: the unknown 30-day count shows «${next30}»`);
  // SR-UI-3: no payment method: the main button is unavailable and says why.
  await open(page, origin, width, '?methods=none');
  await listReady(page);
  await actions(page, 'خالد الدوسري (تجربة)').getByRole('button', { name: 'تسجيل دفعة' }).click();
  await dialog(page).waitFor({ state: 'visible' });
  const record = dialog(page).getByRole('button', { name: 'تسجيل الدفعة', exact: true });
  if (!(await record.isDisabled()) && (await record.getAttribute('aria-disabled')) !== 'true') throw new Error(`${label}: the main button works with no payment method`);
  if ((await dialog(page).getByText('لا توجد طرق دفع في قواعد التحصيل').count()) < 1) throw new Error(`${label}: no reason under the disabled button`);
  // The receipt is uploaded once, even when the payment is refused and sent again.
  await open(page, origin, width, '?refuse=unknown');
  await listReady(page);
  await actions(page, 'خالد الدوسري (تجربة)').getByRole('button', { name: 'تسجيل دفعة' }).click();
  await dialog(page).waitFor({ state: 'visible' });
  await dialog(page).getByLabel(/^الرقم المرجعي/).fill('TRX-9');
  await dialog(page).locator('input[type="file"]').first().setInputFiles({ name: 'r.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 sample') });
  for (let i = 0; i < 2; i += 1) {
    await dialog(page).getByRole('button', { name: 'تسجيل الدفعة', exact: true }).click();
    await page.waitForFunction((n) => window.__salesreportsPreviewCalls.filter((c) => c.name === 'action').length === n, i + 1);
  }
  const uploads = (await calls(page)).filter((c) => c.name === 'uploadReceipt').length;
  if (uploads !== 1) throw new Error(`${label}: the receipt was uploaded ${uploads} times across a retry`);
  console.log(`ok ${label}: a manager's row opens its deal; the unknown 30-day count is not shown; with no payment method the main button is unavailable with its reason; a retried payment uploads its receipt once`);
}

const STATES = ['loading', 'empty', 'failed', 'no-access'];
async function checkStatus(page, origin, width, status) {
  const label = `salesreports-collections-${width}-${status}`;
  await open(page, origin, width, `?status=${status}`);
  if (status === 'loading') {
    await page.locator('.standard-loading[data-shown]').first().waitFor({ state: 'attached' });
    if (await page.locator('.standard-loading').first().getAttribute('aria-busy') !== 'true') throw new Error(`${label}: loading is not busy`);
  } else if (status === 'empty') {
    await page.locator('.standard-state--empty').waitFor({ state: 'visible' });
    // SR-UI-4: the first action for someone who can open deals.
    if (!await page.getByRole('button', { name: 'فتح الصفقات', exact: true }).count()) throw new Error(`${label}: the empty state has no «فتح الصفقات»`);
  } else if (status === 'failed') {
    await page.locator('.standard-state--failed').waitFor({ state: 'visible' });
    if (!await page.getByRole('button', { name: 'إعادة المحاولة', exact: true }).count()) throw new Error(`${label}: no retry`);
    if (!(await page.locator('.standard-state--failed').textContent()).includes('تعذّر الاتصال بالخادم')) throw new Error(`${label}: the failure is not in plain words`);
  } else {
    await page.locator('.standard-state--no-access').waitFor({ state: 'visible' });
  }
  if (await page.locator('h1').count() !== 1) throw new Error(`${label}: expected one h1`);
  console.log(`ok ${label}: ${await checkBasics(page, label, width, status === 'empty' ? 1 : 0)}`);
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED Sales collections and reports rendered checks: no installed Chromium or Edge browser found';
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
    // SALESREPORTS_FALLBACK_FONT=1 (or DESIGN_FALLBACK_FONT=1) draws a wide fallback font, as on CI without Tajawal.
    if ((process.env.SALESREPORTS_FALLBACK_FONT || process.env.DESIGN_FALLBACK_FONT) === '1') {
      await page.addInitScript((css) => {
        const add = () => { const style = document.createElement('style'); style.textContent = css; document.head.append(style); };
        if (document.head) add(); else document.addEventListener('DOMContentLoaded', add, { once: true });
      }, "* { font-family: 'DejaVu Sans', Verdana, sans-serif !important; letter-spacing: 0.5px }");
    }
    const outside = [];
    page.on('request', (request) => {
      const target = new URL(request.url());
      if (!['http:', 'https:'].includes(target.protocol)) return;
      if (target.origin !== server.origin || target.pathname.startsWith('/api/') || target.pathname.startsWith('/rest/')) outside.push(request.url());
    });
    const errors = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    for (const width of widths) {
      for (const lang of ['ar', 'en']) await checkList(page, server.origin, width, lang);
      await checkRefused(page, server.origin, width);
      await checkMany(page, server.origin, width);
      await checkRound1(page, server.origin, width);
      await checkRoles(page, server.origin, width);
      await checkReminders(page, server.origin, width);
      for (const status of STATES) await checkStatus(page, server.origin, width, status);
      for (const lang of ['ar', 'en']) await checkLogRequest(page, server.origin, width, lang);
      for (const lang of ['ar', 'en']) await checkSalesResults(page, server.origin, width, lang);
      await checkDashboards(page, server.origin, width);
    }
    if (errors.length) throw new Error(`the page threw: ${errors.slice(0, 3).join(' | ')}`);
    if (outside.length) throw new Error(`requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
    console.log('ok salesreports preview: no request to another origin, /api or /rest');
    console.log('Sales collections and reports rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(`FAIL Sales collections and reports rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
