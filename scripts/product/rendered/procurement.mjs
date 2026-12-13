#!/usr/bin/env node
/*
 * Rendered check for Procurement's requests page (RequestsPage) and orders page (OrdersPage) on the design standard,
 * on sample data only. Starts its own Vite on a free port bound to 127.0.0.1, opens
 * design-standard-procurement-preview.html at 390×844 and 1366×900 in Arabic and English, and checks: one main button
 * per state, tap sizes (44 on a phone, 40 on a computer), no sideways scroll, contrast, no cut-off text, no browser
 * dropdown or date box, no request to another origin, /api or /rest, and the key flows (L1 order with late rows first,
 * search and chips in the URL and kept by back, a request's record with its one next step, the reject sheet with its
 * error, the new-request form with its errors then saved, a repair taken on with its result in the page, an order
 * issued with a signed file through the standard confirmation, evidence recorded in a sheet, a delivery recorded and
 * finalised, the inspector's deliveries without the orders tab, a refused action's banner, and the states). Exits 1
 * on failure.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const PREVIEW = '/design-standard-procurement-preview.html';
const SOURCE = '/src/dev/screens/procurement/preview.tsx';
const DANGER = 'rgb(142, 47, 34)';
// DESIGN_PHONE_WIDTH tries a narrower phone (e.g. 360) in place of 390.
const PHONE_WIDTH = Number(process.env.DESIGN_PHONE_WIDTH || 390);
const isPhone = (width) => width < 1000;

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
  throw new Error('Vite did not serve the Procurement preview within 30 seconds');
}

async function open(page, origin, width, query = '') {
  await page.setViewportSize({ width, height: isPhone(width) ? 844 : 900 });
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
  const mainCount = await page.locator('button[data-tone="main"]:visible').count();
  if (mainCount !== expectedMain) throw new Error(`${label}: one-main-button found ${mainCount}, expected ${expectedMain}`);
  const controls = await page.locator('button, a[href]').evaluateAll((elements) => elements.flatMap((element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    if (style.display === 'none' || style.visibility === 'hidden' || rect.width === 0 || rect.height === 0) return [];
    if (element.closest('.proc-preview__note')) return [];
    return [{ label: element.getAttribute('aria-label') || element.textContent?.trim().slice(0, 40) || element.tagName, width: rect.width, height: rect.height }];
  }));
  const small = controls.filter((c) => c.width < (isPhone(width) ? 44 : 0) || c.height < (isPhone(width) ? 44 : 40));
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
  // C6: chips, buttons and titles are measured against their own cell (a card fact, the chip row, a table cell),
  // so one cut off inside a half-width phone fact is caught (UIR-2), not only one leaving the card.
  const cut = await page.locator('.proc-std-card, .standard-data-list__card, .standard-data-list__table tr, .standard-overlay__surface').evaluateAll((boxes) => boxes.flatMap((box) => {
    const outer = box.getBoundingClientRect();
    if (outer.width === 0) return [];
    return [...box.querySelectorAll('.standard-status-chip, .standard-button, h2, h3')]
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        if (rect.width === 0 || element.closest('.proc-std-table-scroll')) return false;
        const cell = element.parentElement?.closest('.standard-data-list__card-fact, .standard-data-list__card-chip, .standard-data-list__card-title, td, th') ?? box;
        const own = cell.getBoundingClientRect();
        return element.scrollWidth > element.clientWidth + 1 || rect.left < own.left - 1 || rect.right > own.right + 1;
      })
      .map((element) => element.textContent.trim().slice(0, 40));
  }));
  if (cut.length) throw new Error(`${label}: cut-off text ${[...new Set(cut)].slice(0, 5).join(' | ')}`);
  if (await page.locator('select, input[type="date"], input[type="datetime-local"], input[type="time"]').count()) {
    throw new Error(`${label}: a browser dropdown or date box is on the screen`);
  }
  if (await page.locator('h1:visible').count() !== 1) throw new Error(`${label}: expected one visible h1, found ${await page.locator('h1:visible').count()}`);
  if (/[٠-٩۰-۹]/.test(await page.locator('body').innerText())) throw new Error(`${label}: Arabic-Indic digits on screen`);
  return `one-main-button (${expectedMain}), tap-size (${controls.length}), no-sideways-scroll (${overflow.page}/${overflow.viewport}), contrast (${contrast.checked})`;
}

const calls = (page) => page.evaluate(() => window.__procPreview.calls.map((c) => c.name));
async function waitCall(page, name, label) {
  try {
    await page.waitForFunction((n) => window.__procPreview.calls.some((c) => c.name === n), name, { timeout: 10000 });
  } catch {
    throw new Error(`${label}: the action «${name}» was not sent (sent: ${(await calls(page)).join(', ')})`);
  }
}
const lastCall = (page, name) => page.evaluate((n) => [...window.__procPreview.calls].reverse().find((c) => c.name === n)?.payload, name);
const heading = async (page) => (await page.locator('h1:visible').textContent()).trim();
async function waitHeading(page, text, label) {
  try {
    await page.waitForFunction((t) => [...document.querySelectorAll('h1')].some((h) => h.offsetParent !== null && h.textContent.includes(t)), text, { timeout: 10000 });
  } catch {
    throw new Error(`${label}: expected the page «${text}», found «${await heading(page)}»`);
  }
}

/** C2: the opened record's title has focus; after back, the row's open button that opened it has it again. */
async function focusOnTitle(page, label) {
  await page.waitForFunction(() => document.activeElement?.tagName === 'H1', null, { timeout: 5000 })
    .catch(async () => { throw new Error(`${label}: focus is on ${await page.evaluate(() => document.activeElement?.tagName)}, not the record's title (C2)`); });
}
async function focusOnOpener(page, label, name) {
  await page.waitForFunction((n) => (document.activeElement?.getAttribute('aria-label') ?? '').startsWith(n), name, { timeout: 5000 })
    .catch(async () => { throw new Error(`${label}: focus is on «${await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName)}», not «${name}» (C2)`); });
}

/** Back from a record: the phone's quiet back button, the computer's breadcrumb (F2/F3). */
async function goBack(page, width, name) {
  if (isPhone(width)) await page.getByRole('button', { name, exact: true }).first().click();
  else await page.locator('.standard-page-top__breadcrumb').getByRole('link', { name, exact: true }).first().click();
}

/** Opens a tab wherever it is: in the tab row, or under «المزيد» when the phone has no room for it (P6.1). */
async function openTab(page, name) {
  const row = page.locator('.standard-tabs__list').getByRole('tab', { name, exact: true });
  if (await row.count() && await row.first().isVisible()) {
    await row.first().click();
    return;
  }
  const more = page.locator('.standard-tabs__more');
  if (!await more.count()) throw new Error(`the tab «${name}» is neither in the tab row nor under «المزيد»`);
  await more.click();
  const sheet = page.getByRole('dialog');
  await sheet.waitFor({ state: 'visible' });
  await sheet.getByRole('tab', { name, exact: true }).click();
  await sheet.waitFor({ state: 'detached' });
}

async function lateFirst(page, width, label, words) {
  const late = isPhone(width) ? '.standard-data-list__card--late' : '.standard-data-list__row--late';
  const first = page.locator(isPhone(width) ? '.standard-data-list__card' : '.standard-data-list__table tbody tr').first();
  if (!await first.evaluate((e, cls) => e.matches(cls), late)) throw new Error(`${label}: the first row is not the late one (L1.3)`);
  if (!words.test(await first.locator('.standard-data-list__late-reason').textContent())) throw new Error(`${label}: the late reason is not in words`);
  const edge = await first.evaluate((e) => getComputedStyle(e.matches('tr') ? e.querySelector('td') : e).borderInlineStartColor);
  if (edge !== DANGER) throw new Error(`${label}: the late row has no red edge (${edge})`);
}

// ---------------------------------------------------------------- requests

async function checkRequests(page, origin, width) {
  const label = `requests-${width}`;
  await open(page, origin, width);
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  await waitHeading(page, 'طلبات الشراء', label);
  if (await page.locator('.proc-std').first().getAttribute('dir') !== 'rtl') throw new Error(`${label}: not right to left`);
  // L1.1: title with count, then the controls, then the list.
  const order = await page.evaluate(() => ['h1', '.standard-list-controls', '.standard-data-list'].map((s) => [...document.querySelectorAll(s)].find((e) => e.offsetParent !== null)?.getBoundingClientRect().top ?? -1));
  if (order.some((top) => top < 0) || order[0] > order[1] || order[1] > order[2]) throw new Error(`${label}: L1 order is wrong: ${order.join(', ')}`);
  if (!/طلبات الشراء\s*4/.test(await heading(page))) throw new Error(`${label}: the title has no count: «${await heading(page)}»`);
  if (isPhone(width) ? !await page.locator('.standard-data-list__card').count() : !await page.locator('.standard-data-list__table').count()) throw new Error(`${label}: the list is not ${isPhone(width) ? 'cards' : 'a table'}`);
  await lateFirst(page, width, label, /مطلوب قبل .* · متأخرة/);
  const basics = await checkBasics(page, label, width, 1);

  // P8.2 / F5: the search and the chips live in the URL; the server is asked with them.
  const search = page.getByRole('searchbox', { name: 'بحث برقم الطلب أو عنوانه أو رمز التكلفة', exact: true });
  await page.getByRole('button', { name: 'طلباتي فقط', exact: true }).click();
  await page.waitForFunction(() => new URLSearchParams(window.location.search).get('proc-requests-f') === 'mine');
  await waitCall(page, 'requests', label);
  await page.waitForFunction(() => document.querySelectorAll('.standard-data-list__card, .standard-data-list__table tbody tr').length === 1);
  if ((await lastCall(page, 'requests')).mine !== true) throw new Error(`${label}: «طلباتي فقط» did not reach the server`);
  await page.getByRole('button', { name: 'إزالة تصفية طلباتي فقط', exact: true }).or(page.getByRole('button', { name: /طلباتي فقط/ }).last()).first().click();
  await page.waitForFunction(() => !new URLSearchParams(window.location.search).get('proc-requests-f'));
  await search.fill('PR-2026');
  await page.waitForFunction(() => new URLSearchParams(window.location.search).get('proc-requests-q') === 'PR-2026');
  await page.waitForFunction(() => document.querySelectorAll('.standard-data-list__card, .standard-data-list__table tbody tr').length === 4);

  // C1: opening a record adds a history entry, so the system back returns to the list with its search and chips.
  await page.getByRole('button', { name: /^فتح PR-2026-0001/ }).click();
  await waitHeading(page, 'حديد تسليح', label);
  await focusOnTitle(page, label);
  await page.goBack();
  await waitHeading(page, 'طلبات الشراء', label);
  if (await search.inputValue() !== 'PR-2026' || new URL(page.url()).searchParams.get('proc-requests-x-open')) throw new Error(`${label}: system back did not return to the list with its search (C1)`);
  await focusOnOpener(page, label, 'فتح PR-2026-0001');
  // RV-2 guard: a field the person taps right after coming back keeps focus; the delayed restore does not take it.
  await page.getByRole('button', { name: /^فتح PR-2026-0001/ }).click();
  await waitHeading(page, 'حديد تسليح', label);
  await page.goBack();
  await page.waitForFunction(() => !new URLSearchParams(window.location.search).get('proc-requests-x-open'));
  await search.focus();
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  if (!await search.evaluate((e) => e === document.activeElement)) throw new Error(`${label}: focus left the search box after coming back (RV-2)`);

  // UIR-9: on a phone a form page opened from a scrolled record starts at its top; back puts the record's scroll back.
  if (isPhone(width)) {
    await page.getByRole('button', { name: /^فتح PR-2026-0004/ }).click();
    await waitHeading(page, 'دهانات الواجهة', label);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const recordY = await page.evaluate(() => window.scrollY);
    await page.getByRole('button', { name: 'تعديل', exact: true }).click();
    await waitHeading(page, 'تعديل الطلب', label);
    await page.waitForFunction(() => window.scrollY === 0, null, { timeout: 5000 }).catch(() => { throw new Error(`${label}: the edit form did not open at its top (UIR-9)`); });
    await page.goBack();
    await waitHeading(page, 'دهانات الواجهة', label);
    await page.waitForFunction((y) => Math.abs(window.scrollY - y) <= 2, recordY, { timeout: 5000 }).catch(() => { throw new Error(`${label}: back from the form lost the record's scroll (UIR-9)`); });
    await page.goBack();
    await waitHeading(page, 'طلبات الشراء', label);
  }

  // L2: a submitted request opens as its record with one main button, «اعتماد الاحتياج».
  await page.getByRole('button', { name: /^فتح PR-2026-0002/ }).click();
  await waitHeading(page, 'أكياس إسمنت', label);
  await focusOnTitle(page, label);
  if (new URL(page.url()).searchParams.get('proc-requests-x-open') !== 'r2') throw new Error(`${label}: the open request is not in the URL`);
  const main = page.locator('button[data-tone="main"]:visible');
  if (await main.count() !== 1 || !(await main.textContent()).includes('اعتماد الاحتياج')) throw new Error(`${label}: the record's one main button is not «اعتماد الاحتياج»`);
  const recordBasics = await checkBasics(page, `${label}-record`, width, 1);
  // The reject sheet: one main button of its own, an error under the empty reason, then sent.
  await page.getByRole('button', { name: 'رفض', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'رفض الطلب', exact: true });
  await sheet.waitFor({ state: 'visible' });
  if (await sheet.locator('button[data-tone="main"]').count() !== 1) throw new Error(`${label}: the reject sheet has no single main button`);
  await checkBasics(page, `${label}-reject`, width, 2);
  await sheet.locator('button[data-tone="main"]').click();
  await sheet.locator('.standard-field__error').waitFor({ state: 'visible' });
  await sheet.getByRole('textbox', { name: /سبب الرفض/ }).fill('الكمية مكررة في طلب آخر');
  await sheet.locator('button[data-tone="main"]').click();
  await sheet.waitFor({ state: 'detached' });
  await waitCall(page, 'request reject', label);
  if ((await lastCall(page, 'request reject')).note !== 'الكمية مكررة في طلب آخر') throw new Error(`${label}: the reason was not sent`);
  // The main step happens at once (it loses nothing, P3.1) and the record shows the new stage.
  await main.click();
  await waitCall(page, 'request approve', label);
  await page.getByText('معتمد، بانتظار حزمة', { exact: true }).first().waitFor({ state: 'visible' });
  // F5: back to the list keeps the search.
  await goBack(page, width, 'طلبات الشراء');
  await waitHeading(page, 'طلبات الشراء', label);
  if (await search.inputValue() !== 'PR-2026') throw new Error(`${label}: back lost the search`);
  if (new URL(page.url()).searchParams.get('proc-requests-x-open')) throw new Error(`${label}: the record is still in the URL`);
  await focusOnOpener(page, label, 'فتح PR-2026-0002');
  await search.fill('');

  // L4: the new-request form; an empty save shows each box's error, then a filled one is saved.
  await page.locator('button[data-tone="main"]:visible').click();
  await waitHeading(page, 'طلب جديد', label);
  if (new URL(page.url()).searchParams.get('proc-requests-x-form') !== 'new') throw new Error(`${label}: the form is not in the URL`);
  await checkBasics(page, `${label}-form`, width, 1);
  const save = page.getByRole('button', { name: 'حفظ كمسودة', exact: true });
  if (isPhone(width) && !await save.evaluate((e) => Boolean(e.closest('.standard-frame__bottom')))) throw new Error(`${label}: the phone's save is not fixed at the bottom (L4.3)`);
  await save.click();
  await page.waitForFunction(() => document.querySelectorAll('.standard-field__error').length >= 4);
  await page.getByRole('textbox', { name: /^ما المطلوب/ }).fill('بلاط الردهة');
  await page.getByRole('textbox', { name: /^الوصف/ }).fill('بلاط بورسلان 60×60');
  await page.getByRole('textbox', { name: /^الكمية/ }).fill('120');
  await page.getByRole('textbox', { name: /^الوحدة/ }).fill('متر مربع');
  await page.getByRole('radio', { name: 'برج تجريبي', exact: true }).click();
  await save.click();
  await waitCall(page, 'request save', label);
  const saved = await lastCall(page, 'request save');
  if (saved.title !== 'بلاط الردهة' || saved.project_id !== 'p1' || saved.lines?.[0]?.qty !== '120' || !String(saved.request_key).startsWith('proc-')) throw new Error(`${label}: the save sent ${JSON.stringify(saved)}`);
  // BW-2: the saved draft opens straight away, with «إرسال للاعتماد» as its one main button; back goes to the list.
  await waitHeading(page, 'بلاط الردهة', label);
  if (!(await page.locator('button[data-tone="main"]:visible').textContent()).includes('إرسال للاعتماد')) throw new Error(`${label}: the new draft's main button is not «إرسال للاعتماد»`);
  await page.goBack();
  await waitHeading(page, 'طلبات الشراء', label);

  // A company-paid repair taken on: the result shows in the page, never as a toast (brief rule 6), with «فتح الطلب».
  await page.getByRole('button', { name: 'استلام وإنشاء طلب', exact: true }).click();
  await waitCall(page, 'request take_repair', label);
  await page.getByText('أُنشئ طلب شراء.', { exact: true }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'فتح الطلب', exact: true }).click();
  await waitHeading(page, 'استبدال خزان الماء', label);
  await goBack(page, width, 'طلبات الشراء');
  await waitHeading(page, 'طلبات الشراء', label);
  console.log(`ok ${label}: L1 order with the count, ${isPhone(width) ? 'cards' : 'table'}, late first with a red edge and words, ${basics}; «طلباتي فقط» and the search in the URL and sent; the record with one main «اعتماد الاحتياج» (${recordBasics}); the reject sheet with its error then sent; approved at once; back keeps the search; the form's errors then saved with its key and opened; system back and focus (C1/C2); a repair taken on with its result and «فتح الطلب» in the page`);
}

async function checkRequestsEnglish(page, origin, width) {
  const label = `requests-${width}-en`;
  await open(page, origin, width, '?lang=en');
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  if (await page.locator('.proc-std').first().getAttribute('dir') !== 'ltr') throw new Error(`${label}: not left to right`);
  const text = await page.locator('body').innerText();
  for (const words of ['Purchase requests', 'Mine only', 'Show cancelled and rejected', 'Company-paid repairs from Property management', 'Take on as a request', 'New request']) {
    if (!text.includes(words)) throw new Error(`${label}: English is missing «${words}»`);
  }
  // The explanation moved from the line under the title to the header's ⓘ (P13.S7.1); it is checked there.
  await expectHeaderHelp(page, label, 'Someone other than its requester approves the need.');
  await lateFirst(page, width, label, /Need by .* · \d+ days? late/);
  console.log(`ok ${label}: English, LTR, ${await checkBasics(page, label, width, 1)}`);
}

async function checkRequestStates(page, origin, width) {
  for (const status of ['loading', 'failed', 'empty']) {
    const label = `requests-${width}-${status}`;
    await open(page, origin, width, `?status=${status}`);
    if (status === 'loading') {
      await page.locator('.standard-loading[data-shown]').waitFor({ state: 'attached' });
      if (await page.locator('.standard-loading').first().getAttribute('aria-busy') !== 'true') throw new Error(`${label}: loading is not busy`);
    } else if (status === 'failed') {
      await page.locator('.standard-state--failed').waitFor({ state: 'visible' });
      if (!await page.getByRole('button', { name: 'إعادة المحاولة', exact: true }).count()) throw new Error(`${label}: no «إعادة المحاولة»`);
      if (!(await page.locator('.standard-state--failed').textContent()).includes('تعذّر الاتصال')) throw new Error(`${label}: the failure does not say what went wrong`);
    } else {
      await page.locator('.standard-state--empty').waitFor({ state: 'visible' });
      if (!(await page.locator('button[data-tone="main"]:visible').textContent()).includes('طلب جديد')) throw new Error(`${label}: the first action is not «طلب جديد»`);
    }
    console.log(`ok ${label}: ${await checkBasics(page, label, width, status === 'empty' ? 1 : 0)}`);
  }
  // A refused action: the red banner with the reason and «إعادة المحاولة», in the page (P5.3).
  const label = `requests-${width}-refused`;
  await open(page, origin, width, '?fail=1');
  await page.getByRole('button', { name: /^فتح PR-2026-0002/ }).click();
  await page.locator('button[data-tone="main"]:visible').click();
  const banner = page.locator('.standard-failure-banner');
  await banner.waitFor({ state: 'visible' });
  if (!await banner.getByRole('button', { name: 'إعادة المحاولة', exact: true }).count()) throw new Error(`${label}: the banner has no «إعادة المحاولة»`);
  if (!(await banner.textContent()).includes('غيّر شخص آخر هذا السجل للتو')) throw new Error(`${label}: the refusal is not in the person's words: «${await banner.textContent()}»`);
  console.log(`ok ${label}: a refused approval shows the red banner with «إعادة المحاولة», ${await checkBasics(page, label, width, 1)}`);
}

// ---------------------------------------------------------------- orders and deliveries

async function checkOrders(page, origin, width) {
  const label = `orders-${width}`;
  await open(page, origin, width, '?screen=orders');
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  await waitHeading(page, 'الأوامر والاستلام', label);
  if (!await page.locator('[role="tablist"]').count()) throw new Error(`${label}: no tabs for the orders and deliveries`);
  await lateFirst(page, width, label, /التسليم قبل .* · متأخرة|طلبت الشؤون القانونية تعديلات/);
  const lateCount = await page.locator(isPhone(width) ? '.standard-data-list__card--late' : '.standard-data-list__row--late').count();
  if (lateCount !== 2) throw new Error(`${label}: expected the late order and the blocked order first, found ${lateCount}`);
  // The orders list has no add action (orders are drafted from a package), so no main button.
  const basics = await checkBasics(page, label, width, 0);
  await page.getByRole('searchbox', { name: 'بحث برقم الأمر أو المورد', exact: true }).fill('0003');
  await page.waitForFunction(() => new URLSearchParams(window.location.search).get('proc-orders-q') === '0003');
  await page.waitForFunction(() => document.querySelectorAll('.standard-data-list__card, .standard-data-list__table tbody tr').length === 1);

  // C1/C2: the order opens as a history step with its title focused; system back returns to the searched list.
  await page.getByRole('button', { name: /^فتح PO-2026-0003/ }).click();
  await waitHeading(page, 'PO-2026-0003', label);
  await focusOnTitle(page, label);
  await page.goBack();
  await waitHeading(page, 'الأوامر والاستلام', label);
  if (await page.getByRole('searchbox', { name: 'بحث برقم الأمر أو المورد', exact: true }).inputValue() !== '0003') throw new Error(`${label}: system back lost the search (C1)`);
  await focusOnOpener(page, label, 'فتح PO-2026-0003');

  // The order ready to issue: one main button; a signed file, then the standard confirmation (P3.2).
  await page.getByRole('button', { name: /^فتح PO-2026-0003/ }).click();
  await waitHeading(page, 'PO-2026-0003', label);
  const main = page.locator('button[data-tone="main"]:visible');
  if (await main.count() !== 1 || !(await main.textContent()).includes('إنشاء ملف الأمر وإصداره')) throw new Error(`${label}: the order's one main button is not the issue`);
  const recordBasics = await checkBasics(page, `${label}-record`, width, 1);
  await page.getByLabel('اختيار ملف موقّع', { exact: true }).setInputFiles({ name: 'PO-2026-0003-signed.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 sample') });
  await page.getByRole('button', { name: 'إصدار بهذا الملف', exact: true }).click();
  const confirm = page.getByRole('dialog', { name: 'إصدار الأمر', exact: true });
  await confirm.waitFor({ state: 'visible' });
  if (!(await confirm.textContent()).includes('لا يمكن التراجع عن الإصدار.')) throw new Error(`${label}: the confirmation does not say it cannot be undone`);
  if (!/1,311\.00\u2069\u00a0ر\.س\u061c/.test(await confirm.textContent())) throw new Error(`${label}: the confirmation has no amount in ر.س`);
  await checkBasics(page, `${label}-confirm`, width, 1);
  await confirm.locator('button[data-tone="danger"]').click();
  await confirm.waitFor({ state: 'detached' });
  await waitCall(page, 'order issue', label);
  const issued = await lastCall(page, 'order issue');
  if (issued.file_id !== 'qa-file-PO-2026-0003-signed.pdf' || issued.version !== 2) throw new Error(`${label}: the issue sent ${JSON.stringify(issued)}`);
  await page.getByText('صادر', { exact: true }).first().waitFor({ state: 'visible' });
  await goBack(page, width, 'أوامر الشراء');
  await waitHeading(page, 'الأوامر والاستلام', label);
  // RV-2: the back step has landed (the order left the address, the search stayed) before the search is cleared,
  // and the list has redrawn with every order before one is opened.
  await page.waitForFunction(() => {
    const params = new URLSearchParams(window.location.search);
    return !params.get('proc-open-x-order') && params.get('proc-orders-q') === '0003';
  });
  if (await page.getByRole('searchbox', { name: 'بحث برقم الأمر أو المورد', exact: true }).inputValue() !== '0003') throw new Error(`${label}: back lost the search`);
  // RV-2: the delayed focus restore has landed on the row before the search is touched.
  await focusOnOpener(page, label, 'فتح PO-2026-0003');
  await page.getByRole('searchbox', { name: 'بحث برقم الأمر أو المورد', exact: true }).fill('');
  await page.waitForFunction(() => !new URLSearchParams(window.location.search).get('proc-orders-q')
    && document.querySelectorAll('.standard-data-list__card, .standard-data-list__table tbody tr').length > 1, null, { timeout: 10000 })
    .catch(async () => {
      const state = await page.evaluate(() => ({ url: window.location.search, rows: document.querySelectorAll('.standard-data-list__card, .standard-data-list__table tbody tr').length,
        boxes: [...document.querySelectorAll('input[type="search"]')].map((e) => `${e.value}|${e.offsetParent !== null}`), h1: [...document.querySelectorAll('h1')].filter((h) => h.offsetParent !== null).map((h) => h.textContent) }));
      throw new Error(`${label}: clearing the search did not bring the orders back: ${JSON.stringify(state)}`);
    });

  // Evidence while Finance is off: a sheet with the standard date picker, then recorded.
  await page.getByRole('button', { name: /^فتح PO-2026-0002/ }).click();
  await waitHeading(page, 'PO-2026-0002', label);
  if (!(await page.locator('button[data-tone="main"]:visible').textContent()).includes('إرسال للتمويل والمراجعة القانونية')) throw new Error(`${label}: the draft's main button is not «إرسال للتمويل والمراجعة القانونية»`);
  await page.getByRole('button', { name: 'تسجيل الإثبات', exact: true }).first().click();
  const evidence = page.getByRole('dialog');
  await evidence.waitFor({ state: 'visible' });
  await checkBasics(page, `${label}-evidence`, width, 2);
  await evidence.getByRole('textbox', { name: /ما الذي اطلعت عليه/ }).fill('اطلعت على خطاب الحجز من المالية');
  await evidence.locator('button[data-tone="main"]').click();
  await evidence.waitFor({ state: 'detached' });
  await waitCall(page, 'recordEvidence', label);
  await goBack(page, width, 'أوامر الشراء');

  // BW-3: the order Legal sent back has a next step: «طلب جديد بنسخة جديدة» is its one main button.
  await page.getByRole('button', { name: /^فتح PO-2026-0004/ }).click();
  await waitHeading(page, 'PO-2026-0004', label);
  const blockedMain = page.locator('button[data-tone="main"]:visible');
  if (await blockedMain.count() !== 1 || !(await blockedMain.textContent()).includes('طلب جديد بنسخة جديدة')) throw new Error(`${label}: the blocked order's main button is not «طلب جديد بنسخة جديدة»`);
  await checkBasics(page, `${label}-blocked`, width, 1);
  await page.goBack();
  await waitHeading(page, 'الأوامر والاستلام', label);

  // Deliveries: «تسجيل تسليم» on the row (brief rule 2), the delivery form, then the receipt finalised.
  await openTab(page, 'الاستلام');
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  await lateFirst(page, width, `${label}-deliveries`, /التسليم قبل .* · متأخرة/);
  await checkBasics(page, `${label}-deliveries`, width, 0);
  // BW-5: discarding a draft receipt returns to its delivery.
  await page.getByRole('button', { name: /^فتح PO-2026-0001/ }).click();
  await waitHeading(page, 'PO-2026-0001', label);
  if (!(await page.locator('body').innerText()).includes('ملاحظة التسليم:')) throw new Error(`${label}: the delivery note has no label (UIR-5)`);
  await page.getByRole('button', { name: /GRN-2026-0002/ }).click();
  await waitHeading(page, 'GRN-2026-0002', label);
  await page.getByRole('button', { name: 'حذف المسودة', exact: true }).click();
  const discard = page.getByRole('dialog', { name: 'حذف المسودة', exact: true });
  await discard.waitFor({ state: 'visible' });
  await discard.locator('button[data-tone="danger"]').click();
  await discard.waitFor({ state: 'detached' });
  await waitCall(page, 'receipt discard', label);
  await waitHeading(page, 'PO-2026-0001', label);
  await page.goBack();
  await waitHeading(page, 'الأوامر والاستلام', label);
  await page.getByRole('button', { name: 'تسجيل تسليم', exact: true }).first().click();
  await waitHeading(page, 'تسجيل تسليم', label);
  await checkBasics(page, `${label}-receipt-form`, width, 1);
  await page.getByRole('textbox', { name: /^المُسلَّم/ }).fill('4');
  await page.getByRole('button', { name: 'حفظ المسودة', exact: true }).click();
  await waitCall(page, 'receipt save', label);
  const receipt = await lastCall(page, 'receipt save');
  if (receipt.lines?.[0]?.delivered !== '4' || receipt.lines?.[0]?.held !== '0' || receipt.order_id !== 'o1') throw new Error(`${label}: the delivery sent ${JSON.stringify(receipt)}`);
  await waitHeading(page, 'GRN-2026-0003', label);
  await page.locator('button[data-tone="main"]:visible').click();
  const finalise = page.getByRole('dialog', { name: 'اعتماد الاستلام', exact: true });
  await finalise.waitFor({ state: 'visible' });
  await finalise.locator('button[data-tone="danger"]').click();
  await finalise.waitFor({ state: 'detached' });
  await waitCall(page, 'receipt finalise', label);
  // BW-1 / RV-1: the delivery that completed the order stays on screen, final and «استُلم كاملاً», never a failure.
  await page.getByText('نهائي', { exact: true }).first().waitFor({ state: 'visible' });
  await page.getByText('استُلم كاملاً', { exact: true }).first().waitFor({ state: 'visible' });
  if (await page.locator('.standard-state--failed:visible').count()) throw new Error(`${label}: a completed delivery shows the failed state`);
  await checkBasics(page, `${label}-completed`, width, 0);
  // BW-6: the order-number back from a receipt saved through a row's form goes to that order's delivery record.
  if (isPhone(width)) await page.getByRole('button', { name: 'PO-2026-0001', exact: true }).first().click();
  else await page.locator('.standard-page-top__breadcrumb').getByRole('link', { name: 'PO-2026-0001', exact: true }).click();
  await waitHeading(page, 'PO-2026-0001', label);
  if (new URL(page.url()).searchParams.get('proc-open-x-delivery') !== 'o1' || new URL(page.url()).searchParams.get('proc-open-x-receipt')) throw new Error(`${label}: the order-number back did not open the delivery record (BW-6)`);
  await page.goBack();
  await waitHeading(page, 'الأوامر والاستلام', label);
  console.log(`ok ${label}: tabs, late and blocked orders first, ${basics}; search in the URL and kept by back; the order's one main issue (${recordBasics}) with a signed file through the confirmation that names the amount; evidence recorded in a sheet; blocked order's main «طلب جديد بنسخة جديدة»; deliveries late first; a draft discarded back to its delivery; «تسجيل تسليم» on the row; the delivery form saved, then finalised through the confirmation and kept on screen as fully received; system back and focus (C1/C2)`);
}

async function checkOrdersOther(page, origin, width) {
  let label = `orders-${width}-en`;
  await open(page, origin, width, '?screen=orders&lang=en');
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  if (await page.locator('.proc-std').first().getAttribute('dir') !== 'ltr') throw new Error(`${label}: not left to right`);
  const text = await page.locator('body').innerText();
  for (const words of ['Orders & deliveries', 'Purchase orders', 'Deliveries', 'An order goes out after its award, funding, legal review and its saved file.', 'Show cancelled', 'Legal asked for changes']) {
    if (!text.includes(words)) throw new Error(`${label}: English is missing «${words}»`);
  }
  if (!/SAR\u00a01,311\.00/.test(text)) throw new Error(`${label}: money is not "SAR 1,311.00"`);
  console.log(`ok ${label}: English, LTR, ${await checkBasics(page, label, width, 0)}`);

  // R17-B-7: the receiving inspector sees the deliveries only, with quantities and no prices.
  label = `orders-${width}-inspector`;
  await open(page, origin, width, '?screen=orders&role=inspector');
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  if (await page.locator('[role="tablist"]').count()) throw new Error(`${label}: the inspector sees the orders tab`);
  if (/ريال|ر\.س|SAR/.test(await page.locator('body').innerText())) throw new Error(`${label}: the inspector sees a price`);
  await page.getByRole('button', { name: /^فتح PO-2026-0001/ }).click();
  await waitHeading(page, 'PO-2026-0001', label);
  if (/ريال|ر\.س|SAR/.test(await page.locator('body').innerText())) throw new Error(`${label}: the inspector's delivery shows a price`);
  console.log(`ok ${label}: deliveries only, no tabs and no prices, ${await checkBasics(page, label, width, 1)}`);

  for (const status of ['loading', 'failed', 'empty']) {
    label = `orders-${width}-${status}`;
    await open(page, origin, width, `?screen=orders&status=${status}`);
    if (status === 'loading') await page.locator('.standard-loading[data-shown]').waitFor({ state: 'attached' });
    else if (status === 'failed') await page.locator('.standard-state--failed').waitFor({ state: 'visible' });
    else {
      await page.locator('.standard-state--empty').waitFor({ state: 'visible' });
      if (!(await page.locator('.standard-state--empty').textContent()).includes('لا توجد أوامر. تُعدّ من حزمة لها ترسية معتمدة.')) throw new Error(`${label}: the empty line is not the old one`);
    }
    console.log(`ok ${label}: ${await checkBasics(page, label, width, 0)}`);
  }
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED Procurement rendered checks: no installed Chromium or Edge browser found';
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
    // Reduced motion and DESIGN_CPU_THROTTLE come from the shared openSteadyPage; checkBasics settles first.
    const { page } = await openSteadyPage(browser);
    const outside = [];
    page.on('request', (request) => {
      const target = new URL(request.url());
      if (!['http:', 'https:'].includes(target.protocol)) return;
      if (target.origin !== server.origin || target.pathname.startsWith('/api/') || target.pathname.startsWith('/rest/')) outside.push(request.url());
    });
    for (const width of [PHONE_WIDTH, 1366]) {
      await checkRequests(page, server.origin, width);
      await checkRequestsEnglish(page, server.origin, width);
      await checkRequestStates(page, server.origin, width);
      await checkOrders(page, server.origin, width);
      await checkOrdersOther(page, server.origin, width);
    }
    if (outside.length) throw new Error(`requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
    console.log('ok procurement preview: no request to another origin, /api or /rest');
    console.log('Procurement rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(`FAIL Procurement rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
