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

/**
 * Waits until nothing on the page is moving: every CSS animation and transition has finished and every open sheet or
 * dialog is fully shown (opacity 1, transform none). A sheet fades and slides in over 200 ms (F6); measuring during
 * that blends its text into the backdrop and reads as low contrast on a slow machine.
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

/** One main button, tap sizes, no sideways scroll, contrast, no cut-off text and no browser boxes. */
async function checkBasics(page, label, width, expectedMain) {
  await settle(page);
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
  const cut = await page.locator('.proc-std-card, .standard-data-list__card, .standard-data-list__table tr, .standard-overlay__surface').evaluateAll((boxes) => boxes.flatMap((box) => {
    const outer = box.getBoundingClientRect();
    if (outer.width === 0) return [];
    return [...box.querySelectorAll('.standard-status-chip, .standard-button, h2, h3')]
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        if (rect.width === 0 || element.closest('.proc-std-table-scroll')) return false;
        return element.scrollWidth > element.clientWidth + 1 || rect.left < outer.left - 1 || rect.right > outer.right + 1;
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

  // L2: a submitted request opens as its record with one main button, «اعتماد الاحتياج».
  await page.getByRole('button', { name: /^فتح PR-2026-0002/ }).click();
  await waitHeading(page, 'أكياس إسمنت', label);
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
  await waitHeading(page, 'طلبات الشراء', label);

  // A company-paid repair taken on: the result shows in the page, never as a toast (brief rule 6).
  await page.getByRole('button', { name: 'استلام وإنشاء طلب', exact: true }).click();
  await waitCall(page, 'request take_repair', label);
  await page.getByText('أُنشئ طلب شراء.', { exact: true }).waitFor({ state: 'visible' });
  console.log(`ok ${label}: L1 order with the count, ${isPhone(width) ? 'cards' : 'table'}, late first with a red edge and words, ${basics}; «طلباتي فقط» and the search in the URL and sent; the record with one main «اعتماد الاحتياج» (${recordBasics}); the reject sheet with its error then sent; approved at once; back keeps the search; the form's errors then saved with its key; a repair taken on with its result in the page`);
}

async function checkRequestsEnglish(page, origin, width) {
  const label = `requests-${width}-en`;
  await open(page, origin, width, '?lang=en');
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  if (await page.locator('.proc-std').first().getAttribute('dir') !== 'ltr') throw new Error(`${label}: not left to right`);
  const text = await page.locator('body').innerText();
  for (const words of ['Purchase requests', 'Someone other than its requester approves the need.', 'Mine only', 'Show cancelled and rejected', 'Company-paid repairs from Property management', 'Take on as a request', 'New request']) {
    if (!text.includes(words)) throw new Error(`${label}: English is missing «${words}»`);
  }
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
  if (!/1,311 ريال/.test(await confirm.textContent())) throw new Error(`${label}: the confirmation has no amount in ريال`);
  await checkBasics(page, `${label}-confirm`, width, 1);
  await confirm.locator('button[data-tone="danger"]').click();
  await confirm.waitFor({ state: 'detached' });
  await waitCall(page, 'order issue', label);
  const issued = await lastCall(page, 'order issue');
  if (issued.file_id !== 'qa-file-PO-2026-0003-signed.pdf' || issued.version !== 2) throw new Error(`${label}: the issue sent ${JSON.stringify(issued)}`);
  await page.getByText('صادر', { exact: true }).first().waitFor({ state: 'visible' });
  await goBack(page, width, 'أوامر الشراء');
  await waitHeading(page, 'الأوامر والاستلام', label);
  if (await page.getByRole('searchbox', { name: 'بحث برقم الأمر أو المورد', exact: true }).inputValue() !== '0003') throw new Error(`${label}: back lost the search`);
  await page.getByRole('searchbox', { name: 'بحث برقم الأمر أو المورد', exact: true }).fill('');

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

  // Deliveries: «تسجيل تسليم» on the row (brief rule 2), the delivery form, then the receipt finalised.
  await openTab(page, 'الاستلام');
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  await lateFirst(page, width, `${label}-deliveries`, /التسليم قبل .* · متأخرة/);
  await checkBasics(page, `${label}-deliveries`, width, 0);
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
  await page.getByText('نهائي', { exact: true }).first().waitFor({ state: 'visible' });
  console.log(`ok ${label}: tabs, late and blocked orders first, ${basics}; search in the URL and kept by back; the order's one main issue (${recordBasics}) with a signed file through the confirmation that names the amount; evidence recorded in a sheet; deliveries late first with «تسجيل تسليم» on the row; the delivery form saved, then finalised through the confirmation`);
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
  if (!/SAR 1,311/.test(text)) throw new Error(`${label}: money is not "SAR 1,311"`);
  console.log(`ok ${label}: English, LTR, ${await checkBasics(page, label, width, 0)}`);

  // R17-B-7: the receiving inspector sees the deliveries only, with quantities and no prices.
  label = `orders-${width}-inspector`;
  await open(page, origin, width, '?screen=orders&role=inspector');
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  if (await page.locator('[role="tablist"]').count()) throw new Error(`${label}: the inspector sees the orders tab`);
  if ((await page.locator('body').innerText()).includes('ريال')) throw new Error(`${label}: the inspector sees a price`);
  await page.getByRole('button', { name: /^فتح PO-2026-0001/ }).click();
  await waitHeading(page, 'PO-2026-0001', label);
  if ((await page.locator('body').innerText()).includes('ريال')) throw new Error(`${label}: the inspector's delivery shows a price`);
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
