#!/usr/bin/env node
/*
 * Rendered check for Sales brokers (directory, registrations, requests, portal, rules), commissions and the deal record
 * on the design standard, on sample data only. Starts its own Vite on a free port bound to 127.0.0.1, opens
 * design-standard-brokers-preview.html at 390×844 and 1366×900 in Arabic and English, and checks: one main button per
 * state, tap sizes (44 on a phone, 40 on a computer), no sideways scroll, contrast, no cut-off text, no browser dropdown
 * or date box, no Arabic-Indic digits, no request to another origin, /api or /rest, and the key flows (a new broker,
 * ending a registration, approving and rejecting a request, a broker's portal opened and closed with the system back,
 * a new portal link, the rules, reviewing a commission's basis, refusals in plain words, the deal record opened from
 * the list and back with focus on its card, a financing step, the states). Exits 1 on failure.
 * BROKERS_PHONE_WIDTH tries a narrower phone (e.g. 360); DESIGN_CPU_THROTTLE=6 slows the CPU as a slow CI machine would.
 * The reservation progress card and the instalment schedule inside the deal record belong to other screens
 * ([data-legacy]); they are left out of the measurements here.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const PREVIEW = '/design-standard-brokers-preview.html';
const SOURCE = '/src/dev/screens/brokers/preview.tsx';
const PHONE_WIDTH = Number(process.env.BROKERS_PHONE_WIDTH || process.env.DESIGN_PHONE_WIDTH || 390);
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
  throw new Error('Vite did not serve the brokers preview within 30 seconds');
}

async function open(page, origin, width, query = '') {
  await page.setViewportSize({ width, height: isPhone(width) ? 844 : 900 });
  await page.goto(`${origin}${PREVIEW}${query}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
}

const dialog = (page) => page.locator('[role="dialog"]:visible');
const visibleMain = (page) => page.locator('button[data-tone="main"]:visible');

/** One main button (inside the open sheet when there is one), tap sizes, no sideways scroll, contrast, cut-off text, browser boxes. */
async function checkBasics(page, label, width, expectedMain) {
  await settle(page, label);
  const sheetOpen = await dialog(page).count();
  const mainCount = sheetOpen ? await dialog(page).locator('button[data-tone="main"]:visible').count() : await visibleMain(page).count();
  if (mainCount !== expectedMain) throw new Error(`${label}: one-main-button found ${mainCount}, expected ${expectedMain}`);
  const phone = isPhone(width);
  const controls = await page.locator('button, a[href], label.standard-file-input').evaluateAll((elements) => elements.flatMap((element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    if (style.display === 'none' || style.visibility === 'hidden' || rect.width === 0 || rect.height === 0) return [];
    if (element.closest('.design-brokers__note, [data-legacy]')) return [];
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
    // With a sheet open only the sheet is read: the page behind it is dimmed on purpose.
    const scope = document.querySelector('[role="dialog"]') ?? document.body;
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.nodeValue?.trim();
      const element = node.parentElement;
      if (!text || !element || !visible(element) || element.closest('script, style, noscript, [data-legacy], .design-brokers__note')) continue;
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
  // C6: each chip and button is measured against its own box.
  const cut = await page.locator('.standard-button, .standard-status-chip, .standard-list-controls__view, .brokers-card__title, .brokers-total__amount')
    .evaluateAll((elements) => elements.filter((element) => {
      if (element.closest('[data-legacy]')) return false;
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && element.scrollWidth > element.clientWidth + 1;
    }).map((element) => element.textContent.trim().slice(0, 40)));
  if (cut.length) throw new Error(`${label}: cut-off text ${[...new Set(cut)].slice(0, 5).join(' | ')}`);
  const boxes = await page.locator('select, input[type="date"], input[type="datetime-local"], input[type="time"]')
    .evaluateAll((elements) => elements.filter((element) => !element.closest('[data-legacy]')).length);
  if (boxes) throw new Error(`${label}: a browser dropdown or date box is on the screen`);
  const digits = await page.evaluate(() => {
    const clone = document.body.cloneNode(true);
    clone.querySelectorAll('[data-legacy]').forEach((element) => element.remove());
    return /[٠-٩۰-۹]/.test(clone.textContent ?? '');
  });
  if (digits) throw new Error(`${label}: Arabic-Indic digits on screen`);
  return `one-main-button (${expectedMain}), tap-size (${controls.length}), no-sideways-scroll (${overflow.page}/${overflow.viewport}), contrast (${contrast.checked})`;
}

/** An irreversible sheet: its action is the red button inside, no main button, and focus starts on its text box. */
async function checkDangerSheet(page, label, width, action, typesAtOnce = true) {
  await dialog(page).waitFor({ state: 'visible' });
  await checkBasics(page, label, width, 0);
  const red = dialog(page).locator('button[data-tone="danger"]');
  if (await red.count() !== 1 || (await red.textContent()).trim() !== action) throw new Error(`${label}: the irreversible button is not the red «${action}»`);
  // A window that shows more than its reason box opens on a phone without the keyboard, which would cover it.
  if (await page.evaluate(() => ['TEXTAREA', 'INPUT'].includes(document.activeElement?.tagName ?? '')) !== typesAtOnce) throw new Error(`${label}: ${typesAtOnce ? 'focus does not start on the reason box' : 'the keyboard opens at once and covers the window'}`);
}

const param = (page, name) => new URL(page.url()).searchParams.get(name);
const body = async (page) => (await page.locator('main').textContent()) ?? '';
const rowOpen = (page, width, name) => page.locator(isPhone(width) ? '.standard-data-list__card-open' : '.standard-data-list__row-open', { hasText: name }).first();
const closeSheet = async (page) => { await page.keyboard.press('Escape'); await dialog(page).waitFor({ state: 'detached' }); };

async function checkDirectory(page, origin, width, lang) {
  const ar = lang === 'ar';
  const label = `brokers-directory-${width}-${lang}`;
  await open(page, origin, width, ar ? '' : '?lang=en');
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  if (await page.locator('.brokers-screen').first().getAttribute('dir') !== (ar ? 'rtl' : 'ltr')) throw new Error(`${label}: wrong direction`);
  const main = (await visibleMain(page).first().textContent()).trim();
  if (main !== (ar ? 'وسيط جديد' : 'New broker')) throw new Error(`${label}: the main button is «${main}»`);
  const basics = await checkBasics(page, label, width, 1);
  if (!ar) {
    for (const text of ['Brokers', 'Directory', 'No company', 'FAL licence', '(default)']) if (!(await body(page)).includes(text)) throw new Error(`${label}: English is missing «${text}»`);
    console.log(`ok ${label}: English, LTR, ${basics}`);
    return;
  }
  // The status views filter the list; the phone number reads «050 000 0101» (B6.7).
  if (!(await body(page)).includes('050 000 0101')) throw new Error(`${label}: the phone is not written the standard way`);
  await page.locator('.standard-list-controls__view', { hasText: 'موقوف' }).click();
  if ((await page.locator('.standard-list-controls__count').textContent()).match(/\d+/)?.[0] !== '1') throw new Error(`${label}: the status view did not filter`);
  await page.locator('.standard-list-controls__view', { hasText: 'كل الحالات' }).click();
  // A new broker: the sheet, its one main button, and a check that says what is missing before anything is sent.
  await visibleMain(page).first().click();
  await dialog(page).waitFor({ state: 'visible' });
  await checkBasics(page, `${label}-new`, width, 1);
  await dialog(page).getByRole('button', { name: 'حفظ', exact: true }).click();
  if (!(await dialog(page).textContent()).includes('أدخل الاسم')) throw new Error(`${label}: an empty form did not say what is missing`);
  await dialog(page).getByLabel('الاسم').fill('وسيط جديد · نموذج');
  await dialog(page).getByLabel('الجوال').fill('0500000999');
  await dialog(page).getByLabel('العمولة الافتراضية للوسيط (%)').fill('٢٫٥');
  await dialog(page).getByRole('button', { name: 'حفظ', exact: true }).click();
  await dialog(page).waitFor({ state: 'detached' });
  await page.locator('.standard-data-list', { hasText: 'وسيط جديد · نموذج' }).waitFor({ state: 'visible' });
  if (!(await body(page)).includes('2.5%')) throw new Error(`${label}: «٢٫٥» was not read as 2.5`);
  console.log(`ok ${label}: ${basics}; views filter; a new broker saves with Arabic digits read`);
}

async function checkRegistrations(page, origin, width) {
  const label = `brokers-registrations-${width}`;
  await open(page, origin, width, '?brokers-section=registrations&many=1');
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  // C5: 450 registrations, 200 a read: the count is the server's total, and search says it covers only what is loaded.
  if (!(await body(page)).includes('200 من 450')) throw new Error(`${label}: the loaded part of the total is not said`);
  if (!(await body(page)).includes('البحث يشمل التسجيلات المحمّلة فقط')) throw new Error(`${label}: search does not say it covers only the loaded rows`);
  await checkBasics(page, label, width, 1);
  await page.getByRole('button', { name: /عرض المزيد \(200 من 450\)/ }).click();
  await page.getByRole('button', { name: /عرض المزيد \(400 من 450\)/ }).waitFor({ state: 'visible' });
  // Ending a registration cannot be undone: the red button inside the sheet, with what happens.
  await open(page, origin, width, '?brokers-section=registrations');
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'إنهاء سارة القحطاني · نموذج', exact: true }).click();
  await checkDangerSheet(page, `${label}-end`, width, 'إنهاء التسجيل');
  await dialog(page).getByLabel('سبب إنهاء التسجيل').fill('طلب العميل');
  await dialog(page).locator('button[data-tone="danger"]').click();
  await dialog(page).waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'إنهاء سارة القحطاني · نموذج', exact: true }).waitFor({ state: 'detached' });
  // BW-3: a refused combination offers the conflict review; changing a choice withdraws the offer; sending says where it went.
  const pick = async (trigger, option, search) => {
    await dialog(page).locator('[data-picker-trigger]', { hasText: trigger }).click();
    if (search) await page.locator('.standard-search-picker__search input').last().fill(search);
    await page.getByRole('option', { name: option }).first().click();
  };
  await visibleMain(page).first().click();
  await dialog(page).waitFor({ state: 'visible' });
  await pick('الوسيط', /سلمان الوسيط/);
  await pick('المشروع', /مشروع نموذج الشمال/);
  await pick('العميل', /فهد العتيبي/, 'فهد');
  await dialog(page).getByRole('button', { name: 'تسجيل', exact: true }).click();
  const offer = dialog(page).getByRole('button', { name: 'إرسال التعارض للمراجعة', exact: true });
  await offer.waitFor({ state: 'visible' });
  await pick('المشروع', /مشروع نموذج الواحة/);
  await offer.waitFor({ state: 'detached' });
  await pick('المشروع', /مشروع نموذج الشمال/);
  await dialog(page).getByRole('button', { name: 'تسجيل', exact: true }).click();
  await offer.click();
  await dialog(page).getByLabel(/إن كان للوسيطين حق/).fill('العميل زار المعرض مع الوسيطين');
  await dialog(page).getByRole('button', { name: 'إرسال للمراجعة', exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'أُرسل التعارض للمراجعة؛ يظهر في الطلبات حتى يقرر فيه مراجع.' }).waitFor({ state: 'visible' });
  // BW-7: the result line goes when the view changes.
  await page.locator('.standard-list-controls__view', { hasText: 'سارٍ' }).click();
  await page.getByRole('status').filter({ hasText: 'أُرسل التعارض للمراجعة' }).waitFor({ state: 'detached' });
  console.log(`ok ${label}: total and loaded part, show more, ending a registration with its consequence, the conflict offer follows the choices`);
}

async function checkRequests(page, origin, width) {
  const label = `brokers-requests-${width}`;
  await open(page, origin, width, '?brokers-section=requests');
  await page.locator('.brokers-card').first().waitFor({ state: 'visible' });
  await checkBasics(page, label, width, 1);
  // The first waiting request carries the main button; approving a flagged one needs a reason, and one broker only
  // means choosing to end the earlier registration.
  await visibleMain(page).first().click();
  await dialog(page).waitFor({ state: 'visible' });
  await checkBasics(page, `${label}-approve`, width, 1);
  const approve = dialog(page).getByRole('button', { name: 'اعتماد التسجيل', exact: true });
  if (!await approve.isDisabled() && !(await dialog(page).textContent()).includes('للعميل وسيط واحد فقط')) throw new Error(`${label}: approving a conflict did not ask to end the earlier registration`);
  await closeSheet(page);
  // Rejecting: the red button, then the request leaves the waiting view.
  await page.locator('.brokers-card', { hasText: 'بدر الغامدي' }).getByRole('button', { name: 'رفض', exact: true }).click();
  await checkDangerSheet(page, `${label}-reject`, width, 'رفض الطلب');
  await dialog(page).getByLabel('سبب الرفض').fill('مكرر');
  await dialog(page).locator('button[data-tone="danger"]').click();
  await page.locator('.brokers-card', { hasText: 'بدر الغامدي' }).waitFor({ state: 'detached' });
  await page.getByRole('status').filter({ hasText: 'رُفض الطلب.' }).waitFor({ state: 'visible' });
  // BW-7: and when the next action starts.
  await page.locator('.brokers-card', { hasText: 'ريم الحربي' }).getByRole('button', { name: 'رفض', exact: true }).click();
  await dialog(page).waitFor({ state: 'visible' });
  if (await page.getByRole('status').filter({ hasText: 'رُفض الطلب.' }).count()) throw new Error(`${label}: the last result line stayed when the next action started`);
  await closeSheet(page);
  // BW-4 / U7: a request with no matching client offers «إضافة العميل» (the new-client form), never a sheet that cannot approve.
  const lonely = page.locator('.brokers-card', { hasText: 'عميل جديد · نموذج' });
  if (await lonely.getByRole('button', { name: 'اعتماد', exact: true }).count()) throw new Error(`${label}: a request with no client still offers «اعتماد»`);
  if (await lonely.locator('button[data-tone="main"]').count()) throw new Error(`${label}: the main button went to a request that cannot be approved`);
  if (!await lonely.locator('a[href^="tel:"]').count()) throw new Error(`${label}: the request's phone does not call`);
  await lonely.getByRole('button', { name: 'إضافة العميل', exact: true }).click();
  await page.waitForFunction(() => window.location.pathname.endsWith('/model/clients/new') && new URLSearchParams(window.location.search).get('phone') === '966550000303');
  console.log(`ok ${label}: the first approvable request is the main button; approve asks for the conflict; reject says so; no client means «إضافة العميل»`);
}

async function checkPortal(page, origin, width) {
  const label = `brokers-portal-${width}`;
  await open(page, origin, width, '?brokers-section=portal');
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  await checkBasics(page, label, width, 0);
  // C1: opening a broker adds a history entry; C2: focus is on its title; the system back returns with focus on the row.
  await rowOpen(page, width, 'مكتب الوسيط الأول').click();
  await page.locator('[data-record-title]', { hasText: 'مكتب الوسيط الأول' }).waitFor({ state: 'visible' });
  if (param(page, 'portal-broker') !== 'b1') throw new Error(`${label}: the broker is not in the address`);
  await page.waitForFunction(() => document.activeElement?.hasAttribute('data-record-title'));
  await checkBasics(page, `${label}-broker`, width, 1);
  await page.goBack();
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  await page.waitForFunction(() => (document.activeElement?.textContent ?? '').includes('مكتب الوسيط الأول'));
  // A new link is shown once, with its copy button.
  await rowOpen(page, width, 'مكتب الوسيط الأول').click();
  await page.getByRole('button', { name: 'رابط جديد', exact: true }).click();
  await dialog(page).waitFor({ state: 'visible' });
  await dialog(page).getByLabel('يعمل لمدة (أيام)').fill('٣٠');
  await dialog(page).getByRole('button', { name: 'إنشاء الرابط', exact: true }).click();
  await page.locator('.brokers-issued').waitFor({ state: 'visible' });
  if (!(await page.locator('.brokers-issued').textContent()).includes('/brokers/sample-token-N3W9')) throw new Error(`${label}: the issued link is not shown`);
  await page.locator('.brokers-issued').getByRole('button', { name: 'نسخ', exact: true }).click();
  await page.locator('.brokers-issued').getByRole('button', { name: 'نُسخ', exact: true }).waitFor({ state: 'visible' });
  // BW-5b: replacing a link (withdrawing the old one after issuing a new one) keeps the new link's address shown.
  await page.getByRole('button', { name: 'سحب …Q7XK', exact: true }).click();
  await dialog(page).getByLabel('سبب سحب الرابط').fill('استُبدل برابط جديد');
  await dialog(page).locator('button[data-tone="danger"]').click();
  await dialog(page).waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'سحب …Q7XK', exact: true }).waitFor({ state: 'detached' });
  if (!(await page.locator('.brokers-issued').textContent()).includes('/brokers/sample-token-N3W9')) throw new Error(`${label}: withdrawing the old link took the new link's address away`);
  // BW-5: withdrawing the issued link itself takes the copy panel away.
  await page.getByRole('button', { name: 'سحب …N3W9', exact: true }).click();
  await dialog(page).getByLabel('سبب سحب الرابط').fill('أُرسل لشخص آخر');
  await dialog(page).locator('button[data-tone="danger"]').click();
  await dialog(page).waitFor({ state: 'detached' });
  await page.locator('.brokers-issued').waitFor({ state: 'detached' });
  // Back goes exactly where its label says.
  await page.getByRole('button', { name: 'كل الوسطاء', exact: true }).click();
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  // C5: the activity is read at most 200 at a time.
  await open(page, origin, width, '?brokers-section=portal&portal-broker=b1&many=1');
  await page.locator('#portal-events-title', { hasText: '200+' }).waitFor({ state: 'visible' });
  if (!(await body(page)).includes('يظهر آخر 200 فقط')) throw new Error(`${label}: the activity limit is not said`);
  // A project's files: approve opens a sheet with the suggested section; remove asks first.
  await open(page, origin, width, '?brokers-section=portal&portal-files=p1');
  await page.locator('[data-record-title]').waitFor({ state: 'visible' });
  await checkBasics(page, `${label}-files`, width, 0);
  await page.getByRole('button', { name: 'إزالة كتيب المشروع · نموذج.pdf', exact: true }).click();
  await dialog(page).waitFor({ state: 'visible' });
  if (!(await dialog(page).textContent()).includes('يختفي هذا الملف من بوابة الوسطاء')) throw new Error(`${label}: removing a file does not say what happens`);
  await closeSheet(page);
  console.log(`ok ${label}: system back returns to the list with focus on the row; a link shown once; activity limit; files`);
}

async function checkRules(page, origin, width) {
  const label = `brokers-rules-${width}`;
  await open(page, origin, width, '?brokers-section=rules');
  await page.getByLabel('مدة سريان التسجيل (أيام)').waitFor({ state: 'visible' });
  await checkBasics(page, label, width, 1);
  await page.getByLabel('مدة سريان التسجيل (أيام)').fill('٦٠');
  for (const text of ['متى تُستحق العمولة', 'بعد الإفراغ', 'بعد تأكيد الحجز']) if (!(await body(page)).includes(text)) throw new Error(`${label}: the rules are missing «${text}»`);
  await visibleMain(page).first().click();
  await page.getByRole('status').filter({ hasText: 'حُفظت القواعد.' }).waitFor({ state: 'visible' });
  // Changing when a commission is due asks about the unpaid ones; the answer starts as no.
  if (await page.locator('[data-apply-unpaid]').count()) throw new Error(`${label}: the question shows with nothing changed`);
  await page.getByRole('button', { name: 'بعد تأكيد الحجز', exact: true }).or(page.getByRole('radio', { name: 'بعد تأكيد الحجز', exact: true })).first().click();
  const ask = page.locator('[data-apply-unpaid]');
  await ask.waitFor({ state: 'visible' });
  if (!(await ask.textContent()).includes('تبقى على موعدها الحالي')) throw new Error(`${label}: the answer does not start as no`);
  await ask.getByText('نعم', { exact: true }).click();
  if (!(await ask.textContent()).includes('يمكن صرف المعتمد منها الآن')) throw new Error(`${label}: yes does not say what happens`);
  await checkBasics(page, `${label}-ask`, width, 1);
  await visibleMain(page).first().click();
  await page.getByRole('status').filter({ hasText: 'من العمولات غير المصروفة' }).waitFor({ state: 'visible' });
  console.log(`ok ${label}: rules save with Arabic digits read; the unpaid commissions follow only on a yes`);
}

async function checkCommissions(page, origin, width, lang) {
  const ar = lang === 'ar';
  const label = `commissions-${width}-${lang}`;
  await open(page, origin, width, `?screen=commissions${ar ? '' : '&lang=en'}`);
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  const basics = await checkBasics(page, label, width, 0);
  if (!ar) {
    for (const text of ['Commissions', 'Pending', 'SAR\u00a037,500.00', 'paid commission(s) on cancelled deals wait for a decision']) if (!(await body(page)).includes(text)) throw new Error(`${label}: English is missing «${text}»`);
    console.log(`ok ${label}: English, LTR, ${basics}`);
    return;
  }
  // The totals come from SQL and filter the list.
  await page.locator('.brokers-total', { hasText: 'معتمدة' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.standard-data-list__row-open, .standard-data-list__card-open').length === 1);
  await page.locator('.brokers-total', { hasText: 'معتمدة' }).click();
  // Reviewing the basis: the evidence, a reason when it is flagged, then approval is offered.
  await page.getByRole('button', { name: 'مراجعة الأساس · مكتب الوسيط الأول · نموذج · سارة القحطاني · نموذج', exact: true }).click();
  await dialog(page).locator('.brokers-facts').waitFor({ state: 'visible' });
  await checkBasics(page, `${label}-basis`, width, 1);
  await dialog(page).getByLabel('النسبة (%)').fill('2.75');
  if (!(await dialog(page).textContent()).includes('\u2067\u206634,375.00\u2069\u00a0ر.س\u061c\u2069')) throw new Error(`${label}: the commission after review is not worked out to the halala`);
  await dialog(page).getByRole('button', { name: 'اعتماد الأساس المصحح', exact: true }).click();
  if (!(await dialog(page).textContent()).includes('اكتب السبب')) throw new Error(`${label}: a corrected basis went through without a reason`);
  await dialog(page).getByLabel('السبب (مطلوب)').fill('خصم متفق عليه');
  await dialog(page).getByRole('button', { name: 'اعتماد الأساس المصحح', exact: true }).click();
  await dialog(page).waitFor({ state: 'detached' });
  const approveRow = page.getByRole('button', { name: 'اعتماد · مكتب الوسيط الأول · نموذج · سارة القحطاني · نموذج', exact: true });
  await approveRow.waitFor({ state: 'visible' });
  // BW-6: a reviewed pending commission waits for approval.
  if (!(await page.locator('.standard-data-list').textContent()).includes('ينتظر الاعتماد')) throw new Error(`${label}: «ما تنتظره» does not say it waits for approval`);
  // U5: after «اعتماد» focus goes to the row's next action.
  await approveRow.click();
  await page.waitForFunction(() => (document.activeElement?.getAttribute('aria-label') ?? '') === 'تسجيل الصرف · مكتب الوسيط الأول · نموذج · سارة القحطاني · نموذج');
  if (!(await body(page)).includes('اعتُمدت العمولة لـمكتب الوسيط الأول')) throw new Error(`${label}: the approval does not say which commission`);
  // Point 29: each commission says its deal's stage; an approved one that is not due says why it cannot be paid.
  const listed = await page.locator('.standard-data-list').textContent();
  for (const text of ['مرحلة الصفقة', 'تمويل', 'تنتظر الإفراغ']) if (!listed.includes(text)) throw new Error(`${label}: the list is missing «${text}»`);
  const early = page.getByRole('button', { name: 'تسجيل الصرف · سلمان الوسيط · نموذج · نورة الشهري · نموذج', exact: true });
  if (!(await early.isDisabled()) && (await early.getAttribute('aria-disabled')) !== 'true') throw new Error(`${label}: a commission that is not due can be paid`);
  // Paying needs a reference or a receipt, and a refused press keeps the sheet open.
  await page.getByRole('button', { name: 'تسجيل الصرف · مكتب الوسيط الأول · نموذج · سارة القحطاني · نموذج', exact: true }).click();
  await dialog(page).waitFor({ state: 'visible' });
  await checkBasics(page, `${label}-pay`, width, 1);
  await dialog(page).getByRole('button', { name: 'تأكيد الصرف', exact: true }).click();
  if (!(await dialog(page).textContent()).includes('اكتب مرجع الصرف أو أرفق الإيصال')) throw new Error(`${label}: a payment went through without proof`);
  await dialog(page).getByLabel('رقم الحوالة أو المرجع').fill('TRX-9001');
  await dialog(page).getByRole('button', { name: 'تأكيد الصرف', exact: true }).click();
  await dialog(page).waitFor({ state: 'detached' });
  // Cancelling cannot be undone.
  await page.getByRole('button', { name: /^إلغاء · سلمان الوسيط · نموذج/ }).first().click();
  await checkDangerSheet(page, `${label}-cancel`, width, 'إلغاء العمولة');
  await closeSheet(page);
  console.log(`ok ${label}: ${basics}; totals filter; the basis review needs a reason when corrected; cancel with its consequence`);
}

/** A tablet: each row's next step is a button, the rest are in one menu, and nothing is cut off. */
async function checkTabletCommissions(page, origin) {
  await open(page, origin, 820, '?screen=commissions');
  await page.locator('[data-tight-actions]').first().waitFor({ state: 'visible' });
  const cut = await page.locator('[data-tight-actions]').evaluateAll((cells) => cells.filter((cell) => {
    const box = cell.getBoundingClientRect(), table = cell.closest('.standard-data-list').getBoundingClientRect();
    return box.left < table.left || box.right > table.right;
  }).length);
  if (cut) throw new Error(`commissions-820: ${cut} rows have an action cut off`);
  await page.getByRole('button', { name: /^إجراءات أخرى لـمكتب الوسيط الأول · نموذج · سارة/ }).click();
  await page.getByRole('menuitem', { name: 'إلغاء' }).click();
  await dialog(page).waitFor({ state: 'visible' });
  if (!(await dialog(page).textContent()).includes('سبب إلغاء العمولة')) throw new Error('commissions-820: the menu does not open the cancellation');
  await closeSheet(page);
  console.log('ok commissions-820: no action cut off; the menu holds the rest and works');
  // The same tablet beside the app's side menu: about 430 px are left with the menu open, 630 px with it folded.
  for (const room of [490, 698]) for (const lang of ['', '&lang=en']) for (const [screen, ready] of [['commissions', '[data-tight-actions]'], ['deals', '[data-row-open]'], ['brokers', '.standard-data-list__cards button'], ['brokers&brokers-section=registrations', '.standard-data-list__cards button']]) {
    await open(page, origin, 820, `?screen=${screen}${lang}`);
    await page.locator('.design-brokers__main').evaluate((main, wide) => { main.style.boxSizing = 'border-box'; main.style.width = `${wide}px`; }, room);
    await page.locator(ready).first().waitFor({ state: 'visible' });
    await page.waitForTimeout(300);
    const out = await page.locator('.design-brokers__main').evaluate((main) => {
      const edge = main.getBoundingClientRect();
      const bad = [...main.querySelectorAll('button, input')].filter((e) => e.checkVisibility()).filter((e) => { const box = e.getBoundingClientRect(); return box.width > 2 && (box.left < edge.left - 1 || box.right > edge.right + 1); }).map((e) => (e.getAttribute('aria-label') || e.textContent).slice(0, 40));
      const sideways = [...main.querySelectorAll('*')].filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowX) && e.scrollWidth > e.clientWidth + 1).map((e) => String(e.className).slice(0, 40));
      // The filter row is as high as what it holds: a starting size meant for a row must not become empty height in a column.
      const empty = [...main.querySelectorAll('.standard-list-controls__filters-mask')].filter((e) => e.getBoundingClientRect().height > e.firstElementChild.getBoundingClientRect().height + 24).map((e) => `empty space under the filters (${Math.round(e.getBoundingClientRect().height)} px)`);
      // One list on the page scrolls with it: a box of its own cuts the last row.
      const boxed = [...main.querySelectorAll('.brokers-one-column-list .standard-data-list__table-scroll')].filter((e) => e.scrollHeight > e.clientHeight + 1).map(() => 'the list is cut by a box of its own');
      return [...bad, ...sideways, ...empty, ...boxed];
    });
    if (out.length) throw new Error(`${screen}-820-room-${room}${lang}: past the page's edge, behind a sideways scroll, or empty: ${out.join(' | ')}`);
    console.log(`ok ${screen}-820-room-${room}${lang}: every button whole beside the side menu`);
    if (screen !== 'commissions') continue;
    // The row's own button does its own job, and the details still open.
    await page.getByRole('button', { name: lang ? /^Review the basis · / : /^مراجعة الأساس · / }).first().click();
    await dialog(page).locator('.brokers-facts').waitFor({ state: 'visible' });
    await closeSheet(page);
    await page.getByRole('button', { name: lang ? /^Details · / : /^التفاصيل · / }).first().click();
    await dialog(page).waitFor({ state: 'visible' });
    await closeSheet(page);
  }
}

/** Wave 2 lesson 3: a coded refusal is said in words, an unknown code says the server refused, only a real network failure says connection. */
async function checkRefusals(page, origin, width) {
  const label = `brokers-refusals-${width}`;
  const cases = [
    ['act', 'غيّر شخص آخر هذه البيانات'],
    ['code', 'رفض الخادم هذا التغيير، ولم يُحفظ شيء.'],
    ['net', 'تعذّر الاتصال بالخادم'],
  ];
  for (const [fail, words] of cases) {
    await open(page, origin, width, `?screen=commissions&fail=${fail}`);
    await page.locator('.standard-data-list').waitFor({ state: 'visible' });
    await page.getByRole('button', { name: 'اعتماد · سلمان الوسيط · نموذج · نورة الشهري · نموذج', exact: true }).click();
    const banner = page.locator('[data-failure-in-view]');
    await banner.waitFor({ state: 'visible' });
    const text = await banner.textContent();
    if (!text.includes(words)) throw new Error(`${label}-${fail}: the refusal reads «${text.trim().slice(0, 80)}»`);
    if (fail !== 'net' && text.includes('الاتصال')) throw new Error(`${label}-${fail}: a refusal is called a connection failure`);
  }
  console.log(`ok ${label}: worded refusal, unknown code and network failure each said as what they are`);
}

async function checkDeal(page, origin, width) {
  const label = `deal-record-${width}`;
  await open(page, origin, width, '?screen=deals');
  await page.locator('[data-row-open]').first().waitFor({ state: 'visible' });
  // C1/C2: a card opens the record with a history entry and focus on its title; the system back returns to the card.
  await page.locator('[data-row-open]', { hasText: 'خالد الدوسري' }).click();
  await page.locator('[data-deal-title]').waitFor({ state: 'visible' });
  if (param(page, 'deal') !== 'd1') throw new Error(`${label}: the deal is not in the address`);
  await page.waitForFunction(() => document.activeElement?.hasAttribute('data-deal-title'));
  await page.locator('#deal-financing').waitFor({ state: 'visible' });
  // The shared unit strip (docs/shared-unit.md) comes after the next step, read through Sales. This confirmed deal is the
  // unit's sale, which the stage already says, so the strip leaves its «للبيع» part out and keeps the rest.
  const strip = page.locator('.unit-parts');
  await strip.waitFor({ state: 'visible' });
  { const text = await strip.innerText(); if (text.includes('للبيع') || !text.includes('المالك') || !text.includes('البناء')) throw new Error(`${label}: the deal's unit strip repeats the sale or lost its other parts: ${text}`); }
  if (!(await page.evaluate(() => window.unitPartsViews.every((v) => v === 'sales')))) throw new Error(`${label}: the deal's unit strip read another workspace's view`);
  if (!(await strip.evaluate((node) => !!(node.compareDocumentPosition(document.querySelector('.brokers-next')) & Node.DOCUMENT_POSITION_PRECEDING)))) throw new Error(`${label}: the next step does not come before the unit strip`);
  await checkBasics(page, label, width, 1);
  if ((await visibleMain(page).first().textContent()).trim() !== 'تسجيل: الموافقة') throw new Error(`${label}: the financing step is not the main button`);
  await page.goBack();
  await page.locator('[data-row-open]').first().waitFor({ state: 'visible' });
  await page.waitForFunction(() => (document.activeElement?.getAttribute('aria-label') ?? '').includes('خالد الدوسري'));
  // Back in the record goes to the deals, as it says.
  await page.locator('[data-row-open]', { hasText: 'خالد الدوسري' }).click();
  await page.locator('#deal-financing').waitFor({ state: 'visible' });
  if ((await visibleMain(page).first().textContent()).trim() !== 'تسجيل: الموافقة') throw new Error(`${label}: the step button does not name its step`);
  await visibleMain(page).first().click();
  // The success line appears where the person acted, in view.
  const ok = page.locator('#deal-financing [role="status"]', { hasText: 'سُجّلت خطوة التمويل.' });
  await ok.waitFor({ state: 'visible' });
  if (!await ok.evaluate((e) => { const r = e.getBoundingClientRect(); return r.bottom > 0 && r.top < window.innerHeight; })) throw new Error(`${label}: the success line is out of view`);
  // U3: typed text survives Escape and reopening the deal.
  const typed = `اتصل العميل يسأل عن البنك ${width}`;
  await page.locator('#deal-notes textarea').fill(typed);
  await page.locator('[data-deal-title]').click();
  await page.keyboard.press('Escape');
  await page.locator('[data-row-open]').first().waitFor({ state: 'visible' });
  await page.locator('[data-row-open]', { hasText: 'خالد الدوسري' }).click();
  await page.locator('#deal-notes textarea').waitFor({ state: 'visible' });
  if (await page.locator('#deal-notes textarea').inputValue() !== typed) throw new Error(`${label}: the note draft was lost on Escape`);
  await page.getByRole('button', { name: 'الصفقات', exact: true }).click();
  await page.locator('[data-row-open]').first().waitFor({ state: 'visible' });
  // U1: the next step follows the header; the flag chip and the card's button take the person to the step, focused.
  await open(page, origin, width, '?screen=deals&deal=d3');
  await page.locator('#deal-handover').waitFor({ state: 'visible' });
  const card = page.locator('.brokers-next');
  if (!(await card.textContent()).includes('حدد الموعد، ثم سلّم المفاتيح')) throw new Error(`${label}: the next step does not say to set the handover date`);
  const cardTop = await card.evaluate((e) => e.getBoundingClientRect().top + window.scrollY);
  const firstSection = await page.locator('#deal-reservation').evaluate((e) => e.getBoundingClientRect().top + window.scrollY);
  if (cardTop > firstSection) throw new Error(`${label}: the next step is not before the sections`);
  await page.locator('.brokers-chip-link', { hasText: 'حدد موعد التسليم' }).click();
  await page.waitForFunction(() => document.activeElement?.id === 'deal-handover-title');
  await page.evaluate(() => window.scrollTo(0, 0));
  await card.getByRole('button', { name: 'انتقل إلى الخطوة', exact: true }).click();
  await page.waitForFunction(() => document.activeElement?.id === 'deal-handover-title');
  const inView = await page.locator('#deal-handover-title').evaluate((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.top < window.innerHeight; });
  if (!inView) throw new Error(`${label}: the step is not brought into view`);
  // U4: the payment method says why it no longer changes.
  if (!(await page.locator('#deal-method').textContent()).includes('لا تتغير طريقة الدفع بعد الإفراغ')) throw new Error(`${label}: the disabled payment method has no reason`);
  // The handover step: «تم تسليم المفاتيح» is the main button and needs who received the keys.
  await checkBasics(page, `${label}-handover`, width, 1);
  await visibleMain(page).first().click();
  if (!(await page.locator('#deal-handover').textContent()).includes('اكتب اسم من استلم المفاتيح')) throw new Error(`${label}: the keys went without a name`);
  // BW-2: the step that records the sale says so.
  await open(page, origin, width, '?screen=deals&deal=d2');
  await page.locator('#deal-transfer').waitFor({ state: 'visible' });
  if ((await visibleMain(page).first().textContent()).trim() !== 'تسجيل الإفراغ والبيع') throw new Error(`${label}: the sale step is not named`);
  // Cancelling the reservation cannot be undone: a quiet trigger on the record, red only inside the sheet (U2).
  await open(page, origin, width, '?screen=deals&deal=d4');
  if (await page.locator('main button[data-tone="danger"]').count()) throw new Error(`${label}: a red button on the record itself`);
  await page.locator('#deal-reservation').waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'إلغاء الحجز', exact: true }).click();
  await checkDangerSheet(page, `${label}-cancel`, width, 'إلغاء الحجز', !isPhone(width));
  await closeSheet(page);
  console.log(`ok ${label}: opened from its card and back with focus on it; the current step is the main button; handover needs a name; cancel asks`);
}

/** The client's money on a deal (docs/sales/deal-money.md): cancelling decides on it, then each step waits for its person. */
async function checkMoney(page, origin, width, lang) {
  const t = (ar, en) => (lang === 'en' ? en : ar), label = `deal-money-${width}-${lang}`, at = (id) => `?screen=deals&deal=${id}${lang === 'en' ? '&lang=en' : ''}`;
  const card = page.locator('#deal-money'), press = (where, ar, en) => where.getByRole('button', { name: t(ar, en), exact: true }).first().click();
  const says = async (where, ...words) => { const text = (await where.textContent()) ?? ''; for (const word of words) if (!text.includes(word)) throw new Error(`${label}: «${word}» is missing from: ${text.slice(0, 300)}`); };
  // Cancelling: no box is called empty before the button is pressed, or before something was written and emptied again.
  await open(page, origin, width, at('d4'));
  await press(page, 'إلغاء الحجز', 'Cancel the reservation');
  const reason = dialog(page).getByRole('textbox').first(), scolds = async () => ((await dialog(page).textContent()) ?? '').includes(t('اكتب السبب ليُحفظ مع الإلغاء.', 'Write the reason; it is kept with the cancellation.'));
  await reason.focus();
  await dialog(page).getByRole('radio', { name: t(/عدم الاسترداد/, /No refund/) }).click();
  if (await scolds()) throw new Error(`${label}: the empty reason is called a mistake before anything was pressed`);
  await reason.fill('x'); await reason.fill(''); await reason.blur();
  if (!await scolds()) throw new Error(`${label}: a reason written and emptied again is not called missing`);
  await page.reload({ waitUntil: 'networkidle' });
  await press(page, 'إلغاء الحجز', 'Cancel the reservation');
  await dialog(page).locator('button[data-tone="danger"]').click();
  if (!await scolds()) throw new Error(`${label}: pressing without a reason does not say it is missing`);
  // The reason alone is not enough when the client paid.
  await says(dialog(page), '20,000', '100,000', '120,000');
  await dialog(page).getByRole('textbox').first().fill('نموذج');
  await dialog(page).locator('button[data-tone="danger"]').click();
  await says(dialog(page), t('اختر ما يحدث للمبلغ.', 'Choose what happens to the money.'));
  await dialog(page).getByRole('radio', { name: t(/استرداد للعميل/, /Refund the client/) }).click();
  await checkBasics(page, `${label}-cancel`, width, 0);
  await dialog(page).locator('button[data-tone="danger"]').click();
  await dialog(page).waitFor({ state: 'detached' });
  await card.waitFor({ state: 'visible' });
  await says(card, '120,000', t('بانتظار الاعتماد', 'Waiting for approval'));
  await says(page.locator('#deal-reservation'), t('لم يُصرف استرداد', 'is not paid yet'));
  // A request is seen whole before it is approved, and whoever approved a refund does not pay it.
  await open(page, origin, width, at('d7'));
  await card.waitFor({ state: 'visible' });
  await checkBasics(page, `${label}-card`, width, 1);
  // Every figure is whole: no name, amount or line under it is shortened or cut by its box.
  const whole = async (deal) => {
    const cut = await card.locator('.standard-key-figure, .standard-key-figure > *').evaluateAll((all) => all.filter((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1).map((e) => e.textContent));
    if (cut.length) throw new Error(`${label}: cut figures on ${deal}: ${cut.join(' | ')}`);
  };
  await whole('d7');
  // Refunded and moved, each by its own name, on a settled deal.
  await open(page, origin, width, at('d10'));
  await card.waitFor({ state: 'visible' });
  await says(card, t('المُسترد', 'Refunded (SAR)'), '50,000', t('المنقول', 'Moved (SAR)'), '40,000', '30,000');
  await whole('d10');
  // A cheque nobody confirmed: the card says so beside its zeros, the window asks whether it was cleared, and even the whole amount waits for a colleague.
  await open(page, origin, width, at('d11'));
  await card.waitFor({ state: 'visible' });
  await says(card, t('تم استلام الشيك ولم يتم تأكيده بعد', 'Cheque received, not confirmed yet'));
  await says(page.locator('main, body').first(), t('انتهت مدة الحجز والشيك غير مؤكد', 'Expired, the cheque isn’t confirmed'));
  await press(card, 'اتخاذ القرار', 'Decide');
  await says(dialog(page), t('هل صُرف الشيك', 'Has the cheque been cleared at the bank?'));
  await dialog(page).getByLabel(t(/المبلغ الذي وصل/, /Amount that arrived/)).fill('20000');
  await says(dialog(page), t('لم يؤكد أحد هذا الشيك، فيوافق زميل آخر', 'Nobody confirmed this cheque, so a colleague agrees'));
  await checkBasics(page, `${label}-cheque`, width, 1);
  // Every box can be reached by scrolling as a person does, down to the reason, the last one.
  await dialog(page).getByRole('radio', { name: t(/استرداد للعميل/, /Refund the client/) }).click();
  const last = dialog(page).getByLabel(t(/^السبب/, /^Reason/)).last(), save = dialog(page).getByRole('button', { name: t('حفظ القرار', 'Save the decision'), exact: true });
  await page.mouse.move(width / 2, 400); await page.mouse.wheel(0, 3000); await page.waitForTimeout(300);
  const box = await last.boundingBox(), end = await save.boundingBox();
  if (box.y < 0 || box.y + box.height > end.y) throw new Error(`${label}: the reason cannot be scrolled into view (${Math.round(box.y)} to ${Math.round(box.y + box.height)}, the buttons start at ${Math.round(end.y)})`);
  // The colleague is told, and nothing is approved before they agree.
  await open(page, origin, width, at('d12'));
  await card.waitFor({ state: 'visible' });
  const approve = card.getByRole('button', { name: t('مراجعة الطلب', 'Review the request'), exact: true });
  if (await approve.getAttribute('aria-disabled') !== 'true' && !await approve.isDisabled()) throw new Error(`${label}: a refund can be approved before the cheque's amount is agreed`);
  await press(card, 'مراجعة المبلغ', 'Review the amount');
  await says(dialog(page), t('لم يؤكد أحد هذا الشيك. وافق فقط إذا رأيت المبلغ', 'Nobody confirmed this cheque. Agree only if you saw the money'));
  await checkBasics(page, `${label}-cheque-colleague`, width, 1);
  await press(dialog(page), 'أوافق على المبلغ', 'Agree to the amount');
  await dialog(page).waitFor({ state: 'detached' });
  if (await approve.getAttribute('aria-disabled') === 'true' || await approve.isDisabled()) throw new Error(`${label}: the refund still waits after the amount was agreed`);
  await open(page, origin, width, at('d7'));
  await card.waitFor({ state: 'visible' });
  await press(card, 'مراجعة الطلب', 'Review the request');
  await says(dialog(page), '15,000');
  await checkBasics(page, `${label}-approve`, width, 1);
  await press(dialog(page), 'اعتماد', 'Approve');
  await dialog(page).waitFor({ state: 'detached' });
  const pay = card.getByRole('button', { name: t('تسجيل الصرف', 'Record the payout'), exact: true });
  for (let i = 0; i < await pay.count(); i++) if (await pay.nth(i).getAttribute('aria-disabled') !== 'true' && !await pay.nth(i).isDisabled()) throw new Error(`${label}: whoever approved a refund can record its payout`);
  // A reversal a colleague refuses is recorded again once, from this card; then its row and its button are gone.
  await open(page, origin, width, `${at('d8')}&records=1`);
  await card.waitFor({ state: 'visible' });
  await press(card, 'مراجعة العكس', 'Review the reversal');
  await press(dialog(page), 'لا أوافق', 'Don’t agree');
  await dialog(page).getByRole('textbox').first().fill('نموذج');
  await press(dialog(page), 'لا أوافق', 'Don’t agree');
  await dialog(page).waitFor({ state: 'detached' });
  const again = card.getByRole('button', { name: t('تسجيل الدفعة من جديد', 'Record the payment again'), exact: true });
  if (await again.count() !== 1) throw new Error(`${label}: a refused reversal has ${await again.count()} buttons to record it again`);
  await again.click();
  await says(dialog(page), '60,000');
  await checkBasics(page, `${label}-record-again`, width, 1);
  await press(dialog(page), 'تسجيل الدفعة', 'Record the payment');
  await dialog(page).waitFor({ state: 'detached' });
  if (await again.count()) throw new Error(`${label}: the payment can be recorded again a second time`);
  if ((await card.textContent()).includes(t('دفعة معكوسة', 'Reversed payment'))) throw new Error(`${label}: the recorded payment is still shown as reversed`);
  console.log(`ok ${label}: cancelling asks what happens to the money; a request is reviewed whole; its approver does not pay it`);
}

const STATES = { brokers: ['loading', 'empty', 'failed', 'no-access'], commissions: ['loading', 'failed', 'no-access'] };
async function checkStatus(page, origin, width, screen, status) {
  const label = `${screen}-${width}-${status}`;
  await open(page, origin, width, `?screen=${screen}&status=${status}`);
  if (status === 'loading') {
    await page.locator('.standard-loading[data-shown]').waitFor({ state: 'attached' });
  } else {
    await page.locator(`.standard-state--${status}`).waitFor({ state: 'visible' });
    if (status === 'failed' && !await page.getByRole('button', { name: 'إعادة المحاولة', exact: true }).count()) throw new Error(`${label}: no retry`);
    if (status === 'failed' && !(await body(page)).includes('تعذّر الاتصال بالخادم')) throw new Error(`${label}: the failure does not say the connection failed`);
  }
  const expected = screen === 'brokers' && status === 'empty' ? 1 : 0;
  console.log(`ok ${label}: ${await checkBasics(page, label, width, expected)}`);
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED brokers rendered checks: no installed Chromium or Edge browser found';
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
    for (const width of [PHONE_WIDTH, 1366]) {
      for (const lang of ['ar', 'en']) await checkDirectory(page, server.origin, width, lang);
      await checkRegistrations(page, server.origin, width);
      await checkRequests(page, server.origin, width);
      await checkPortal(page, server.origin, width);
      await checkRules(page, server.origin, width);
      for (const lang of ['ar', 'en']) await checkCommissions(page, server.origin, width, lang);
      await checkRefusals(page, server.origin, width);
      await checkDeal(page, server.origin, width);
      for (const lang of ['ar', 'en']) await checkMoney(page, server.origin, width, lang);
      for (const [screen, list] of Object.entries(STATES)) for (const status of list) await checkStatus(page, server.origin, width, screen, status);
    }
    await checkTabletCommissions(page, server.origin);
    if (outside.length) throw new Error(`requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
    console.log('ok brokers preview: no request to another origin, /api or /rest');
    console.log('Brokers rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(`FAIL brokers rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
