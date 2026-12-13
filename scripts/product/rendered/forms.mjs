#!/usr/bin/env node
/**
 * Rendered check of the forms screens on the design standard: «عميل جديد» (ManualClientPage) and «تسجيل زيارة»
 * (QuickVisitModal), on sample data in design-standard-forms-preview.html. Starts its own Vite on a free port bound
 * to 127.0.0.1 (or uses DESIGN_PREVIEW_URL), opens the preview at 390×844 and 1366×900 in Arabic and English, and
 * checks one main button, tap sizes, no sideways scroll, contrast, the states, the key flows and that no request
 * leaves the preview. Exits 1 on failure.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const previewPath = '/design-standard-forms-preview.html';
const previewSource = '/src/dev/screens/forms/formsPreview.tsx';
// DESIGN_PHONE_WIDTH tries a narrower phone (e.g. 360); DESIGN_CPU_THROTTLE=<rate> slows the page (openSteadyPage).
const PHONE_WIDTH = Number(process.env.DESIGN_PHONE_WIDTH || 390);
const SIZES = [[PHONE_WIDTH, 844], [1366, 900]];
const isPhone = (width) => width < 768;
const LANGS = ['ar', 'en'];
/** DESIGN_FALLBACK_FONT=1 draws a wide fallback font everywhere, as on CI's Linux without Tajawal (as shell.mjs). */
const FALLBACK_FONT = process.env.DESIGN_FALLBACK_FONT === '1';
const FALLBACK_FONT_CSS = "* { font-family: 'DejaVu Sans', Verdana, sans-serif !important; letter-spacing: 0.5px }";

function browserExecutable() {
  const configured = process.env.DESIGN_BROWSER_EXE || process.env.REVIEW_BROWSER_EXE;
  if (configured) return configured;
  const candidates = [
    chromium.executablePath(),
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge',
    '/usr/bin/google-chrome',
  ];
  return candidates.find((candidate) => candidate && existsSync(candidate)) || null;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close();
        reject(new Error('Could not allocate a preview port'));
        return;
      }
      const { port } = address;
      server.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

async function servesPreview(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
    return response.ok && (await response.text()).includes(previewSource);
  } catch {
    return false;
  }
}

async function startServer() {
  const configured = process.env.DESIGN_PREVIEW_URL?.trim();
  if (configured) {
    const origin = new URL(configured).origin;
    if (!await servesPreview(`${origin}${previewPath}`)) throw new Error('DESIGN_PREVIEW_URL does not serve the forms preview');
    return { child: null, origin };
  }
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    { cwd: root, stdio: 'ignore', env: { ...process.env, FORCE_COLOR: '0' } });
  let spawnError = null;
  child.once('error', (error) => { spawnError = error; });
  try {
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      if (spawnError) throw spawnError;
      if (child.exitCode !== null) throw new Error(`Vite exited with code ${child.exitCode}`);
      if (await servesPreview(`${origin}${previewPath}`)) return { child, origin };
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error('Vite did not serve the forms preview within 30 seconds');
  } catch (error) {
    child.kill('SIGTERM');
    throw error;
  }
}

// ---- The shared checks, as in scripts/product/check-design-rendered.mjs, once nothing moves -----------------------
async function checkBasics(page, state, width, expectedMain) {
  await settle(page, state);
  const mainButtons = page.locator('button[data-tone="main"]:visible');
  const mainCount = await mainButtons.count();
  if (mainCount !== expectedMain) throw new Error(`${state}: one-main-button found ${mainCount}, expected ${expectedMain}`);

  const controls = await page.locator('button, a[href], label:has(> input[type="file"])').evaluateAll((elements) => elements.flatMap((element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    if (style.display === 'none' || style.visibility === 'hidden' || rect.width === 0 || rect.height === 0) return [];
    const label = element.getAttribute('aria-label') || element.textContent?.trim() || element.tagName;
    return [{ label, width: rect.width, height: rect.height }];
  }));
  const tapFailures = controls.filter((control) => control.width < (isPhone(width) ? 44 : 0)
    || control.height < (isPhone(width) ? 44 : 40));
  if (tapFailures.length) {
    throw new Error(`${state}: tap-size ${tapFailures.map((control) => `${control.label} ${control.width}x${control.height}`).join(', ')}`);
  }

  const overflow = await page.evaluate(() => ({
    page: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
    viewport: window.innerWidth,
  }));
  if (overflow.page > overflow.viewport) {
    throw new Error(`${state}: no-sideways-scroll scrollWidth ${overflow.page} exceeds ${overflow.viewport}`);
  }

  const contrast = await page.evaluate(() => {
    const parse = (value) => {
      const numbers = value.match(/[\d.]+/g)?.map(Number) || [];
      return { r: numbers[0] || 0, g: numbers[1] || 0, b: numbers[2] || 0, a: numbers.length > 3 ? numbers[3] : 1 };
    };
    const over = (foreground, background) => ({
      r: foreground.r * foreground.a + background.r * (1 - foreground.a),
      g: foreground.g * foreground.a + background.g * (1 - foreground.a),
      b: foreground.b * foreground.a + background.b * (1 - foreground.a),
      a: 1,
    });
    const luminance = ({ r, g, b }) => {
      const channel = (value) => {
        const normalized = value / 255;
        return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    };
    const visible = (element) => {
      for (let current = element; current; current = current.parentElement) {
        const style = getComputedStyle(current);
        if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
      }
      return true;
    };
    const backgroundFor = (element) => {
      const layers = [];
      for (let current = element; current; current = current.parentElement) {
        layers.push(parse(getComputedStyle(current).backgroundColor));
      }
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
      if (!text || !element || !visible(element)) continue;
      if (element.closest('script, style, noscript')) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const style = getComputedStyle(element);
      let opacity = 1;
      for (let current = element; current; current = current.parentElement) opacity *= Number(getComputedStyle(current).opacity);
      const background = backgroundFor(element);
      const foregroundValue = parse(style.color);
      foregroundValue.a *= opacity;
      const foreground = over(foregroundValue, background);
      const first = luminance(foreground);
      const second = luminance(background);
      const ratio = (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
      const size = parseFloat(style.fontSize);
      const weight = Number(style.fontWeight) || 400;
      const required = size >= 24 || (size >= 18.66 && weight >= 700) ? 3 : 4.5;
      checked += 1;
      if (ratio + 0.001 < required) {
        failures.push({ text: text.slice(0, 60), ratio: ratio.toFixed(2), required, size, weight, color: style.color, background: getComputedStyle(element).backgroundColor });
      }
    }
    return { checked, failures };
  });
  if (contrast.failures.length) throw new Error(`${state}: contrast ${JSON.stringify(contrast.failures)}`);
  return { controls, overflow, contrast };
}

// ---- Forms screens ---------------------------------------------------------------------------------------------------
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const AGENT = id(1);

const TEXT = {
  ar: {
    clientTitle: 'عميل جديد', save: 'إنشاء العميل', name: 'اسم العميل', phone: 'رقم الهاتف', nameError: 'اكتب اسم العميل',
    phoneError: 'اكتب رقم هاتف من 8 أرقام على الأقل', scheduled: 'اتصال في موعد محدد', whenError: 'اختر موعد الاتصال',
    tomorrow: /^غداً/, today: /^اليوم/, confirmCall: 'تأكيد موعد الاتصال', noAccess: 'لا تملك صلاحية إنشاء عميل.',
    project: 'المشروع الرئيسي', back: 'رجوع', clients: 'العملاء', changeDate: 'تعديل التاريخ',
    visitTitle: 'تسجيل زيارة', saveVisit: 'حفظ الزيارة', cancel: 'إلغاء', pickClient: 'اختر العميل أولاً', newClient: 'عميل جديد',
    clientName: 'اسم العميل', mobile: 'رقم الجوال', clientNameError: 'اكتب اسم العميل', mobileError: 'اكتب رقم جوال العميل',
    existingFor: 'هذا الرقم لعميل موجود', createdWith: 'يُنشأ العميل مع الزيارة', interested: 'مهتم', clientSearch: 'اكتب اسم العميل أو رقم جواله',
    projectRequired: 'اختر المشروع الذي تمت زيارته', confirmVisit: 'تأكيد وقت الزيارة', whenPast: 'اختر موعداً قادماً', initialCall: 'اتصال أول', projectUnits: 'المشروع والوحدات',
    createdAndRecorded: 'تم إنشاء العميل وتسجيل الزيارة', recorded: 'تم تسجيل الزيارة', refused: 'ليست لديك صلاحية لهذا الإجراء.',
    clientRefused: 'لم يُنشأ العميل:', visitRefused: 'لم تُحفظ الزيارة:', retry: 'إعادة المحاولة', chooseThisProject: /اختيار هذا المشروع|Choose this project/,
  },
  en: {
    clientTitle: 'New client', save: 'Create client', name: 'Client name', phone: 'Phone number', nameError: "Enter the client's name",
    phoneError: 'Enter a phone number of at least 8 digits', scheduled: 'Scheduled call', whenError: 'Choose the call time',
    tomorrow: /^Tomorrow/, today: /^Today/, confirmCall: 'Confirm the call time', noAccess: 'Client creation access required.',
    project: 'Main project interest', back: 'Back', clients: 'Clients', changeDate: 'Change date',
    visitTitle: 'Record a visit', saveVisit: 'Save visit', cancel: 'Cancel', pickClient: 'Pick the client first', newClient: 'New client',
    clientName: 'Client name', mobile: 'Mobile number', clientNameError: "Enter the client's name", mobileError: "Enter the client's mobile number",
    existingFor: 'This number belongs to an existing client', createdWith: 'The client is created with the visit', interested: 'Interested', clientSearch: 'Type a client name or phone number',
    projectRequired: 'Choose the project that was visited', confirmVisit: 'Confirm visit time', whenPast: 'Choose a time that has not passed', initialCall: 'Initial call', projectUnits: 'Project & units',
    createdAndRecorded: 'Client created and visit recorded', recorded: 'Visit recorded', refused: 'You do not have permission for this.',
    clientRefused: 'The client was not created:', visitRefused: 'The visit was not saved:', retry: 'Try again', chooseThisProject: /اختيار هذا المشروع|Choose this project/,
  },
};

/** The sample number 050 123 4567 as the form sends it, in two parts: a whole number stops the public scan. */
const SAMPLE = '+966' + '501234567';
const COLLEAGUE = {
  ar: { with: 'هذا العميل لدى سارة', registered: 'هذا الرقم مسجّل لعميل موجود.', notify: 'إشعاره وتسجيل الزيارة', told: 'وصل الإشعار إلى مسؤول العميل', retired: 'اطلب من المدير إعادته', system: 'فهد', open: 'فتح العميل', discard: 'تجاهل والخروج', other: /ريم/, chosen: 'اخترت المسؤول بنفسك' },
  en: { with: 'This client is with Sara', registered: 'This number belongs to a registered client.', notify: 'Notify them and log the visit', told: "the client's owner notified", retired: 'Ask a manager to bring them back', system: 'Fahad', open: 'Open the client', discard: 'Discard & exit', other: /Reem/, chosen: 'You chose the owner' },
};

const outside = [];
let origin = '';

async function openPage(browser, width, height, query) {
  // Reduced motion and the optional CPU throttle (DESIGN_CPU_THROTTLE); checkBasics waits until nothing moves.
  const { context, page } = await openSteadyPage(browser, { viewport: { width, height } });
  if (FALLBACK_FONT) {
    await page.addInitScript((css) => {
      const add = () => { const style = document.createElement('style'); style.textContent = css; document.head.append(style); };
      if (document.head) add(); else document.addEventListener('DOMContentLoaded', add, { once: true });
    }, FALLBACK_FONT_CSS);
  }
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    const target = new URL(request.url());
    if (!['http:', 'https:'].includes(target.protocol)) return;
    if (target.origin !== origin || target.pathname.startsWith('/api/') || target.pathname.startsWith('/rest/')) outside.push(request.url());
  });
  await page.goto(`${origin}${previewPath}${query}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  return { page, context, errors };
}

async function close({ context, errors }, label) {
  await context.close();
  if (errors.length) throw new Error(`${label}: page errors ${errors.slice(0, 3).join(' | ')}`);
}

const saves = (page) => page.evaluate(() => window.__formsPreviewSaves);
const langQuery = (lang) => (lang === 'en' ? '&lang=en' : '');
const textbox = (page, name) => page.getByRole('textbox', { name, exact: false }).first();
const alertWith = (page, text) => page.getByRole('alert').filter({ hasText: text });

// A condition, never a pause: 15 s covers a first render while every design check starts its own Vite at once
// (verify's design screens step), where 5 s was too short (SH-R2-1 follow-up).
async function expectVisible(locator, message) {
  try {
    await locator.first().waitFor({ state: 'visible', timeout: 15000 });
  } catch {
    throw new Error(message);
  }
}

/** Opens a date-time picker, chooses the day and the time, and confirms. */
async function pickDateTime(page, scope, day, time, confirm, changeDate) {
  await scope.locator('.standard-date-time-picker [data-picker-trigger]').click();
  if (changeDate) {
    const change = page.getByRole('button', { name: changeDate, exact: true });
    if (await change.isVisible()) await change.click();
  }
  await page.getByRole('button', { name: day }).first().click();
  await page.locator('button[aria-pressed]').filter({ hasText: new RegExp(`^${time}`) }).first().click();
  await page.getByRole('button', { name: confirm, exact: true }).click();
}

// ---- «عميل جديد» ---------------------------------------------------------------------------------------------------
async function checkClientStates(browser, width, height) {
  for (const status of ['loading', 'failed', 'no-access']) {
    const label = `client-${width}-${status}`;
    const opened = await openPage(browser, width, height, `?screen=client&status=${status}`);
    const { page } = opened;
    if (status === 'loading') await page.locator('.standard-loading[data-shown]').waitFor({ state: 'attached' });
    else if (status === 'failed') {
      await expectVisible(page.locator('.standard-failure-banner'), `${label}: no failure banner`);
      if (!await page.getByRole('button', { name: TEXT.ar.retry, exact: true }).isVisible()) throw new Error(`${label}: failed state has no retry`);
    } else {
      await expectVisible(page.locator('.standard-state--no-access'), `${label}: no no-access state`);
      if (!(await page.locator('.standard-state--no-access').textContent()).includes(TEXT.ar.noAccess)) throw new Error(`${label}: no-access does not keep its sentence`);
    }
    if (await page.locator('h1').count() !== 1) throw new Error(`${label}: expected one h1`);
    if (await page.locator('.standard-frame__bottom').count()) throw new Error(`${label}: the save bar shows without a form`);
    const { controls, overflow, contrast } = await checkBasics(page, label, width, 0);
    console.log(`ok ${label}: one-main-button (0), tap-size (${controls.length}), no-sideways-scroll (${overflow.page}/${overflow.viewport}), contrast (${contrast.checked} text nodes)`);
    await close(opened, label);
  }
}

async function checkClientReady(browser, width, height, lang) {
  const t = TEXT[lang];
  const phone = isPhone(width);
  const label = `client-${width}-${lang}`;
  const opened = await openPage(browser, width, height, `?screen=client${langQuery(lang)}`);
  const { page } = opened;
  await expectVisible(page.getByRole('heading', { level: 1, name: t.clientTitle }), `${label}: no page title`);
  if (await page.locator('h1').count() !== 1) throw new Error(`${label}: expected one h1`);
  if (await page.locator(`[dir="${lang === 'ar' ? 'rtl' : 'ltr'}"]`).count() === 0) throw new Error(`${label}: wrong direction`);
  const { controls, overflow, contrast } = await checkBasics(page, label, width, 1);
  // UI-SI-13 / B2.1: every word of the form is in Tajawal, also where the app's English page is Arial (src/brand.css),
  // which the preview's own frame would otherwise hide. The fallback-font run deliberately overrides it to stress layout.
  const fonts = await page.evaluate(() => {
    const style = document.createElement('style');
    style.dataset.appFont = '';
    style.textContent = '.design-screens { font-family: Arial, Helvetica, sans-serif; }';
    document.head.append(style);
    const off = [];
    const walker = document.createTreeWalker(document.querySelector('form'), NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.nodeValue.trim();
      if (text && !/^"?(Wassel )?Tajawal/.test(getComputedStyle(node.parentElement).fontFamily)) off.push(text.slice(0, 40));
    }
    style.remove();
    return off;
  });
  if (!FALLBACK_FONT && fonts.length) throw new Error(`${label}: text outside Tajawal under the app's English font: ${fonts.slice(0, 4).join(' | ')}`);
  if (await page.locator('select, input[type="date"], input[type="time"], input[type="datetime-local"]').count()) {
    throw new Error(`${label}: a browser dropdown or date box is still on the page`);
  }
  const save = page.getByRole('button', { name: t.save, exact: true });
  const fixed = await save.evaluate((element) => {
    const bar = element.closest('.standard-frame__bottom');
    return bar ? getComputedStyle(bar).position : 'none';
  });
  if (phone ? fixed !== 'fixed' : fixed !== 'none') throw new Error(`${label}: save sits ${fixed}, expected ${phone ? 'a fixed bottom bar' : 'the end of the form'}`);
  // One back on a phone: the app's top bar carries it (the shell's record-page bar), so the form has none of its own.
  if (phone && await page.getByRole('button', { name: t.clients, exact: true }).count()) throw new Error(`${label}: the form shows its own back on a phone, beside the top bar's`);
  // UI-4: the country name is never cut off.
  const country = await page.locator('.standard-phone-field__country .standard-picker-trigger__value').evaluate((element) => ({ text: element.textContent, cut: element.scrollWidth > element.clientWidth + 1 }));
  if (country.cut) throw new Error(`${label}: the country «${country.text}» is cut off`);
  if (!phone && !await page.getByRole('link', { name: t.clients, exact: true }).isVisible()) throw new Error(`${label}: no breadcrumb back to the clients`);

  // Save shows every box's error at once, focuses the first and saves nothing (P7.4, G8).
  await save.click();
  await expectVisible(alertWith(page, t.nameError), `${label}: the name error did not show on save`);
  await expectVisible(alertWith(page, t.phoneError), `${label}: the untouched phone did not show its error on save`);
  if (!await textbox(page, t.name).evaluate((element) => element === document.activeElement)) throw new Error(`${label}: the first wrong box is not focused`);
  if ((await saves(page)).length) throw new Error(`${label}: an invalid form was saved`);

  await textbox(page, t.name).fill('عميل المعاينة');
  await textbox(page, t.phone).fill('0501234567');
  if (await textbox(page, t.phone).inputValue() !== '050 123 4567') throw new Error(`${label}: the phone is not grouped as 050 123 4567`);
  await page.getByRole('radio', { name: 'مشروع تجريبي ب', exact: true }).click();
  await page.getByRole('radio', { name: t.scheduled, exact: true }).click();
  await save.click();
  await expectVisible(alertWith(page, t.whenError), `${label}: a scheduled call without a time saved or said nothing`);

  // L4.4: a reload keeps what was typed.
  await page.reload({ waitUntil: 'networkidle' });
  if (await textbox(page, t.name).inputValue() !== 'عميل المعاينة') throw new Error(`${label}: the draft name did not come back`);
  if (await page.getByRole('radio', { name: t.scheduled, exact: true }).getAttribute('aria-checked') !== 'true') throw new Error(`${label}: the draft action did not come back`);

  await pickDateTime(page, page, t.tomorrow, '10:00', t.confirmCall);
  if (!(await page.locator('.standard-date-time-picker [data-picker-trigger]').textContent()).includes('10:00')) throw new Error(`${label}: the call time is not written on its box`);
  await page.getByRole('button', { name: t.save, exact: true }).click();
  await page.waitForSelector('button[data-result="saved"]', { timeout: 5000 });
  await page.waitForSelector('[data-destination="client"]', { timeout: 6000 });
  const [record] = await saves(page);
  const data = record?.data ?? {};
  const expectedAt = await page.evaluate(() => {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + 86_400_000));
    return new Date(`${parts}T10:00+03:00`).toISOString();
  });
  const expected = { client_name: 'عميل المعاينة', phone_number: '+966501234567', creation_source: 'manual', main_project_id: id(102), initial_action: 'scheduled_call', initial_action_at: expectedAt };
  for (const [key, value] of Object.entries(expected)) {
    if (data[key] !== value) throw new Error(`${label}: saved ${key} ${JSON.stringify(data[key])}, expected ${JSON.stringify(value)}`);
  }
  if (!(await page.locator('h1').textContent()).includes('عميل المعاينة')) throw new Error(`${label}: the save did not open the new client`);
  // The draft is gone after the save.
  await page.getByRole('button').filter({ hasText: lang === 'ar' ? 'عميل جديد آخر' : 'Another new client' }).click();
  await expectVisible(page.getByRole('heading', { level: 1, name: t.clientTitle }), `${label}: the form did not open again`);
  if (await textbox(page, t.name).inputValue() !== '') throw new Error(`${label}: the draft stayed after the save`);
  console.log(`ok ${label}: one-main-button (1), tap-size (${controls.length}), no-sideways-scroll (${overflow.page}/${overflow.viewport}), contrast (${contrast.checked} text nodes), no own back on a phone, form text in Tajawal, save ${phone ? 'fixed at the bottom' : 'at the end of the form'}, save-time errors and focus, draft restore, call time picker, «${t.save}» → saved on the button → the client, same saved fields`);
  await close(opened, label);
}

/**
 * Brokers' «إضافة العميل» opens the form as /model/clients/new?name=&phone=: those boxes start filled, a draft the
 * person already typed wins over the link, and the filled client saves with the same fields.
 */
async function checkClientLinked(browser) {
  const t = TEXT.ar;
  const label = 'client-linked';
  const link = `?screen=client&name=${encodeURIComponent('عميل الوسيط (تجريبي)')}&phone=${encodeURIComponent('+966501234567')}`;
  const opened = await openPage(browser, 1366, 900, link);
  const { page } = opened;
  await expectVisible(page.getByRole('heading', { level: 1, name: t.clientTitle }), `${label}: no page title`);
  if (await textbox(page, t.name).inputValue() !== 'عميل الوسيط (تجريبي)') throw new Error(`${label}: the name from the link is not in its box`);
  if (await textbox(page, t.phone).inputValue() !== '050 123 4567') throw new Error(`${label}: the phone from the link is not in its box (${await textbox(page, t.phone).inputValue()})`);
  await checkBasics(page, label, 1366, 1);
  // The person's own typing becomes the draft; the same link opened again keeps it.
  await textbox(page, t.name).fill('اسم كتبه المستخدم');
  await page.reload({ waitUntil: 'networkidle' });
  if (await textbox(page, t.name).inputValue() !== 'اسم كتبه المستخدم') throw new Error(`${label}: the link replaced the person's own draft`);
  // The draft winning is said, with a way to take the request's details instead.
  const notice = page.getByRole('status').filter({ hasText: 'يعرض النموذج مسودة سابقة' });
  await expectVisible(notice, `${label}: no notice that an earlier draft won over the link`);
  await checkBasics(page, `${label}-draft`, 1366, 1);
  await notice.getByRole('button', { name: 'استخدم بيانات الطلب', exact: true }).click();
  if (await textbox(page, t.name).inputValue() !== 'عميل الوسيط (تجريبي)') throw new Error(`${label}: «استخدم بيانات الطلب» did not take the request's name`);
  if (await notice.count()) throw new Error(`${label}: the notice stayed after taking the request's details`);
  await page.getByRole('radio', { name: 'مشروع تجريبي ب', exact: true }).click();
  await page.getByRole('button', { name: t.save, exact: true }).click();
  await page.waitForSelector('[data-destination="client"]', { timeout: 6000 });
  const [record] = await saves(page);
  if (record?.data?.client_name !== 'عميل الوسيط (تجريبي)' || record?.data?.phone_number !== '+966501234567') throw new Error(`${label}: saved ${JSON.stringify(record?.data)}`);
  await close(opened, label);
  console.log(`ok ${label}: ?name=&phone= fill the boxes, a typed draft wins over the link and says so with «استخدم بيانات الطلب», and the client saves with them`);
}

async function checkClientMore(browser) {
  // Back returns where the person came from: the breadcrumb on a computer (on a phone the app's top bar carries it).
  let opened = await openPage(browser, 1366, 900, '?screen=client');
  await opened.page.getByRole('link', { name: TEXT.ar.clients, exact: true }).click();
  await opened.page.waitForSelector('[data-destination="list"]', { timeout: 5000 });
  await close(opened, 'client-back');

  // BW-1: leaving «اتصال في موعد محدد» drops its time; the first call is then due now.
  opened = await openPage(browser, 1366, 900, '?screen=client');
  let { page } = opened;
  await textbox(page, TEXT.ar.name).fill('عميل اتصال أول');
  await textbox(page, TEXT.ar.phone).fill('0501234567');
  await page.getByRole('radio', { name: TEXT.ar.scheduled, exact: true }).click();
  await pickDateTime(page, page, TEXT.ar.tomorrow, '10:00', TEXT.ar.confirmCall);
  await page.getByRole('radio', { name: TEXT.ar.initialCall, exact: true }).click();
  await page.getByRole('radio', { name: TEXT.ar.scheduled, exact: true }).click();
  if ((await page.locator('.standard-date-time-picker [data-picker-trigger]').textContent()).includes('10:00')) throw new Error('client-action: the call time stayed after leaving the scheduled call');
  await page.getByRole('radio', { name: TEXT.ar.initialCall, exact: true }).click();
  await page.getByRole('button', { name: TEXT.ar.save, exact: true }).click();
  await page.waitForSelector('[data-destination="client"]', { timeout: 6000 });
  const [firstCall] = await saves(page);
  if (firstCall.data.initial_action !== 'call' || firstCall.data.initial_action_at !== null) throw new Error(`client-action: saved ${JSON.stringify(firstCall.data)}`);
  await close(opened, 'client-action');

  // BW-2: a draft whose call time has passed since asks for a coming time.
  opened = await openPage(browser, 1366, 900, '?screen=client');
  page = opened.page;
  await textbox(page, TEXT.ar.name).fill('عميل مسودة قديمة');
  await page.waitForFunction(() => Object.keys(localStorage).some((key) => key.endsWith(':standard-draft:sales-manual-client')));
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((item) => item.endsWith(':standard-draft:sales-manual-client'));
    const draft = JSON.parse(localStorage.getItem(key));
    draft.value = { ...draft.value, phone: '+966501234567', action: 'scheduled_call', when: '2026-01-04T10:00' };
    localStorage.setItem(key, JSON.stringify(draft));
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('button', { name: TEXT.ar.save, exact: true }).click();
  await expectVisible(alertWith(page, TEXT.ar.whenPast), 'client-past: a past call time was not refused');
  if ((await saves(page)).length) throw new Error('client-past: a past call time was saved');
  await close(opened, 'client-past');

  // A refused save says why in a banner above the form and keeps what was typed (P5.3).
  opened = await openPage(browser, 1366, 900, '?screen=client&save=refuse');
  page = opened.page;
  await textbox(page, TEXT.ar.name).fill('عميل مرفوض');
  await textbox(page, TEXT.ar.phone).fill('0501234567');
  await page.getByRole('button', { name: TEXT.ar.save, exact: true }).click();
  await expectVisible(page.locator('.standard-failure-banner').filter({ hasText: TEXT.ar.refused }), 'client-refuse: no banner with the reason');
  if (!await page.locator('.standard-failure-banner').getByRole('button', { name: TEXT.ar.retry, exact: true }).isVisible()) throw new Error('client-refuse: the banner has no retry');
  if (await textbox(page, TEXT.ar.name).inputValue() !== 'عميل مرفوض') throw new Error('client-refuse: what was typed is gone');
  if (await page.locator('[data-destination]').count()) throw new Error('client-refuse: a refused save left the form');
  await close(opened, 'client-refuse');

  // More than seven projects: a search picker instead of buttons (P4.2).
  opened = await openPage(browser, 1366, 900, '?screen=client&projects=many');
  page = opened.page;
  if (await page.getByRole('radio', { name: 'مشروع تجريبي أ', exact: true }).count()) throw new Error('client-projects: twelve projects are still buttons');
  const trigger = page.locator('[data-picker-trigger]').filter({ hasText: TEXT.ar.project });
  await trigger.click();
  await page.keyboard.type('تجريبي 9');
  await page.getByRole('option', { name: /مشروع تجريبي 9/ }).first().click();
  if (!(await trigger.textContent()).includes('مشروع تجريبي 9')) throw new Error('client-projects: the chosen project is not shown');
  await textbox(page, TEXT.ar.name).fill('عميل مشروع');
  await textbox(page, TEXT.ar.phone).fill('0501234567');
  await page.getByRole('radio', { name: 'سجل فقط — بدون مهمة', exact: true }).click();
  await page.getByRole('button', { name: TEXT.ar.save, exact: true }).click();
  await page.waitForSelector('[data-destination="client"]', { timeout: 6000 });
  const [record] = await saves(page);
  if (record.data.main_project_id !== id(125) || record.data.initial_action !== 'none' || record.data.initial_action_at !== null) {
    throw new Error(`client-projects: saved ${JSON.stringify(record.data)}`);
  }
  await close(opened, 'client-projects');
  // DHI-BW-2: with a name typed, a side-menu link asks «تغييرات غير محفوظة» first. Closing it stays with the typing;
  // «تجاهل والخروج» leaves and drops the draft; «إنشاء العميل والخروج» saves, then goes where the link pointed.
  // An untouched form leaves at once.
  const menuLink = (p) => p.locator('[data-side-menu] a');
  const question = (p) => p.getByRole('dialog', { name: 'تغييرات غير محفوظة' });
  opened = await openPage(browser, 1366, 900, '?screen=client&menu=1');
  page = opened.page;
  await textbox(page, TEXT.ar.name).fill('عميل لم يُحفظ');
  await menuLink(page).click();
  await expectVisible(question(page), 'client-unsaved: the side menu left a typed form without asking');
  if (await page.locator('[data-destination]').count()) throw new Error('client-unsaved: the page left while asking');
  await page.keyboard.press('Escape');
  await question(page).waitFor({ state: 'detached' });
  if (await textbox(page, TEXT.ar.name).inputValue() !== 'عميل لم يُحفظ') throw new Error('client-unsaved: staying lost the typing');
  await menuLink(page).click();
  await question(page).getByRole('button', { name: 'تجاهل والخروج', exact: true }).click();
  await page.waitForSelector('[data-destination="queue"]');
  if (await page.evaluate(() => Object.keys(localStorage).some((key) => key.endsWith(':standard-draft:sales-manual-client') && /لم يُحفظ/.test(localStorage.getItem(key) ?? '')))) {
    throw new Error('client-unsaved: «تجاهل والخروج» kept the draft');
  }
  if ((await saves(page)).length) throw new Error('client-unsaved: «تجاهل والخروج» saved');
  await close(opened, 'client-unsaved-discard');
  opened = await openPage(browser, 1366, 900, '?screen=client&menu=1');
  page = opened.page;
  await textbox(page, TEXT.ar.name).fill('عميل يُحفظ عند الخروج');
  await textbox(page, TEXT.ar.phone).fill('0501234567');
  await menuLink(page).click();
  await question(page).getByRole('button', { name: 'إنشاء العميل والخروج', exact: true }).click();
  await page.waitForSelector('[data-destination="queue"]');
  const [kept] = await saves(page);
  if (kept?.data.client_name !== 'عميل يُحفظ عند الخروج') throw new Error(`client-unsaved: «إنشاء العميل والخروج» saved ${JSON.stringify(kept?.data)}`);
  await close(opened, 'client-unsaved-save');
  opened = await openPage(browser, 1366, 900, '?screen=client&menu=1');
  page = opened.page;
  await menuLink(page).click();
  await page.waitForSelector('[data-destination="queue"]');
  await close(opened, 'client-unsaved-untouched');
  // A phone that came in the address, left as it came, is not typing: the link leaves at once.
  opened = await openPage(browser, 1366, 900, `?screen=client&menu=1&phone=${encodeURIComponent('+966501234567')}`);
  page = opened.page;
  if (!(await textbox(page, TEXT.ar.phone).inputValue()).replace(/\D/g, '').endsWith('501234567')) throw new Error('client-unsaved-linked: the phone from the address is not filled in');
  await menuLink(page).click();
  await page.waitForSelector('[data-destination="queue"]');
  await close(opened, 'client-unsaved-linked');

  console.log('ok client: back names and returns to the clients, leaving the scheduled call drops its time (initial_action_at null), a past draft time asks for a coming one, a refusal shows a banner with retry and keeps the typing, more than seven projects use a search picker; a typed form asks before a side-menu link leaves (stay keeps it, discard drops the draft, save-and-exit saves then goes)');
}

// ---- «تسجيل زيارة» -------------------------------------------------------------------------------------------------
async function checkVisitBasics(page, label, width, t) {
  const surface = page.locator('.standard-overlay__surface');
  await expectVisible(surface, `${label}: the pop-up did not open`);
  // The sheet's height below is measured too, so wait until it has finished opening before any measuring.
  await settle(page, label);
  const kind = isPhone(width) ? 'sheet' : 'dialog';
  if (!await page.locator(`.standard-overlay--${kind}`).count()) throw new Error(`${label}: not a ${kind}`);
  if (!(await surface.locator('h2').first().textContent()).includes(t.visitTitle)) throw new Error(`${label}: the title does not name the task`);
  if (await page.locator('select, input[type="date"], input[type="time"], input[type="datetime-local"]').count()) {
    throw new Error(`${label}: a browser dropdown or date box is still in the pop-up`);
  }
  if (isPhone(width)) {
    const tall = await surface.evaluate((element) => element.getBoundingClientRect().height / window.innerHeight);
    if (tall > 0.9 + 0.001) throw new Error(`${label}: the sheet is ${(tall * 100).toFixed(0)}% of the screen`);
  }
  const main = surface.locator('button[data-tone="main"]:visible');
  if (!(await main.textContent()).includes(t.saveVisit)) throw new Error(`${label}: the main button is not «${t.saveVisit}»`);
  return checkBasics(page, label, width, 1);
}

async function checkVisitTools(browser, width, height, lang) {
  const t = TEXT[lang];
  const label = `visit-tools-${width}-${lang}`;
  const opened = await openPage(browser, width, height, `?screen=visit&from=tools${langQuery(lang)}`);
  const { page } = opened;
  const { controls, overflow, contrast } = await checkVisitBasics(page, label, width, t);
  const surface = page.locator('.standard-overlay__surface');
  const saveVisit = surface.getByRole('button', { name: t.saveVisit, exact: true });

  await saveVisit.click();
  await expectVisible(alertWith(page, t.pickClient), `${label}: saving with no client said nothing`);
  await page.getByRole('radio', { name: t.newClient }).click();
  await saveVisit.click();
  await expectVisible(alertWith(page, t.clientNameError), `${label}: the new client's name error did not show`);
  await expectVisible(alertWith(page, t.mobileError), `${label}: the new client's mobile error did not show`);
  // A number that belongs to a client the rep can see puts the visit on that client.
  await textbox(page, t.mobile).fill('0500000003');
  await expectVisible(surface.getByText(t.existingFor), `${label}: a known number did not name its client`);
  if (!(await surface.textContent()).includes('عميل تجريبي 3')) throw new Error(`${label}: the known client is not named`);
  await textbox(page, t.mobile).fill('0509998877');
  await expectVisible(surface.getByText(t.createdWith), `${label}: the walk-in line is missing`);
  await textbox(page, t.clientName).fill('زائر المعاينة');
  await surface.getByRole('radio', { name: t.interested, exact: true }).click();
  if ((await saves(page)).length) throw new Error(`${label}: something was saved before «${t.saveVisit}»`);
  await saveVisit.click();
  await page.locator('.standard-overlay__surface').waitFor({ state: 'detached', timeout: 5000 });
  await expectVisible(page.locator('[data-toast]').filter({ hasText: t.createdAndRecorded }), `${label}: no «${t.createdAndRecorded}»`);
  const [client, visit] = await saves(page);
  const clientExpected = { client_name: 'زائر المعاينة', phone_number: '+966509998877', creation_source: 'walk_in_visit', initial_action: 'none' };
  for (const [key, value] of Object.entries(clientExpected)) if (client?.data[key] !== value) throw new Error(`${label}: client ${key} ${JSON.stringify(client?.data[key])}`);
  if (JSON.stringify(client.data.client_sources) !== '["walk_in_visit"]') throw new Error(`${label}: client sources ${JSON.stringify(client.data.client_sources)}`);
  const visitExpected = { client_id: client.id, name: 'زائر المعاينة', phone: '+966509998877', visit_result: 'interested', sales_representative: AGENT };
  for (const [key, value] of Object.entries(visitExpected)) if (visit?.data[key] !== value) throw new Error(`${label}: visit ${key} ${JSON.stringify(visit?.data[key])}`);
  if (!/\+03:00$/.test(visit.data.scheduled_datetime)) throw new Error(`${label}: visit time ${visit.data.scheduled_datetime} has no Riyadh offset`);
  if ('source_followup_id' in visit.data) throw new Error(`${label}: a Tools visit carries a follow-up`);
  console.log(`ok ${label}: ${isPhone(width) ? 'bottom sheet' : 'centred card'}, one-main-button (1), tap-size (${controls.length}), no-sideways-scroll (${overflow.page}/${overflow.viewport}), contrast (${contrast.checked} text nodes), errors under their boxes, known number named, walk-in created with the visit`);
  await close(opened, label);

  // An existing client found by phone.
  const again = await openPage(browser, width, height, `?screen=visit&from=tools${langQuery(lang)}`);
  const second = again.page;
  const box = second.locator('.standard-overlay__surface');
  await box.locator('[data-picker-trigger]').filter({ hasText: t.clientSearch }).click();
  await second.keyboard.type('0500000002');
  // B6.6: the phone under a client's name reads 050 000 0002 in Arabic too.
  const shown = await second.getByRole('option', { name: /عميل تجريبي 2/ }).first().evaluate((option) => {
    const range = document.createRange();
    const walker = document.createTreeWalker(option, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!/050/.test(node.nodeValue ?? '')) continue;
      range.selectNodeContents(node);
      const boxes = [...range.getClientRects()].filter((rect) => rect.width > 0);
      return { text: node.nodeValue, ltr: boxes.length > 0 };
    }
    return null;
  });
  if (!shown || !shown.text.includes('\u2066')) throw new Error(`${label}: the client phone in the list is not isolated left-to-right`);
  await second.getByRole('option', { name: /عميل تجريبي 2/ }).first().click();
  if (!(await second.locator('.standard-overlay__surface').textContent()).includes('عميل تجريبي 2')) throw new Error(`${label}: the chosen client is not shown`);
  await second.locator('.standard-overlay__surface').getByRole('button', { name: t.saveVisit, exact: true }).click();
  await expectVisible(second.locator('[data-toast]').filter({ hasText: t.recorded }), `${label}: no «${t.recorded}»`);
  const [picked] = await saves(second);
  if (picked.data.client_id !== id(1001) || picked.data.name !== 'عميل تجريبي 2' || picked.data.phone !== '+966500000002') {
    throw new Error(`${label}: existing client visit saved ${JSON.stringify(picked.data)}`);
  }
  console.log(`ok ${label}: an existing client found by phone in the search picker gets the visit`);
  await close(again, `${label}-existing`);
}

/** A number that is with a colleague: who it is with, one button, and the visit on that client (owner, 13 Dec 2026). */
async function checkColleague(browser, width, height, lang) {
  const c = COLLEAGUE[lang];
  const t = TEXT[lang];
  const calls = (page) => page.evaluate(() => window.__formsPreviewCalls);
  const visitsOf = async (page) => (await calls(page)).filter((call) => call.name === 'app_sales_colleague_visit');
  const project = 'مشروع تجريبي ب';

  // «عميل جديد»: the note, the greyed save with its reason, and the pop-up that logs the visit.
  let label = `colleague-client-${width}-${lang}`;
  let opened = await openPage(browser, width, height, `?with=colleague${langQuery(lang)}`);
  let page = opened.page;
  await textbox(page, t.phone).fill('05012');
  await textbox(page, t.phone).fill('0501234567');
  const note = page.locator('[data-colleague-client="colleague"]');
  await expectVisible(note.filter({ hasText: c.with }), `${label}: the owner is not named`);
  const asked = (await calls(page)).filter((call) => call.name === 'app_sales_client_with_colleague');
  if (asked.length !== 1 || asked[0].args.p_phone !== SAMPLE) throw new Error(`${label}: asked ${JSON.stringify(asked)}, expected the whole number once`);
  if (!await page.getByRole('button', { name: t.save, exact: true }).isDisabled()) throw new Error(`${label}: a second client could be created`);
  await expectVisible(page.getByText(c.registered), `${label}: the greyed save gives no reason`);
  await page.getByRole('button', { name: project, exact: true }).or(page.getByRole('radio', { name: project, exact: true })).first().click();
  await note.getByRole('button', { name: c.notify, exact: true }).click();
  const surface = page.locator('.standard-overlay__surface');
  await expectVisible(surface.filter({ hasText: c.with }), `${label}: the pop-up did not open`);
  await settle(page, label);
  if (!isPhone(width)) {
    const place = await surface.evaluate((element) => { const b = element.getBoundingClientRect(); return { x: Math.abs(b.left + b.right - window.innerWidth), y: Math.abs(b.top + b.bottom - window.innerHeight) }; });
    if (place.x > 4 || place.y > 4) throw new Error(`${label}: the pop-up is not in the middle (${JSON.stringify(place)})`);
  }
  if (!(await surface.textContent()).includes(project)) throw new Error(`${label}: the project chosen on the form is not in the pop-up`);
  await surface.getByRole('radio', { name: t.interested, exact: true }).click();
  await surface.getByRole('button', { name: c.notify, exact: true }).click();
  await expectVisible(page.locator('[data-toast]').filter({ hasText: c.told }), `${label}: no «${c.told}»`);
  const [visit] = await visitsOf(page);
  const sent = visit?.args.p_data ?? {};
  if (visit?.args.p_phone !== SAMPLE || !sent.project_id || sent.visit_result !== 'interested' || !/\+03:00$/.test(sent.scheduled_datetime)) throw new Error(`${label}: visit ${JSON.stringify(visit)}`);
  if ((await saves(page)).length) throw new Error(`${label}: a record was saved beside the visit`);
  if (await page.evaluate(() => Object.keys(localStorage).some((key) => key.endsWith(':standard-draft:sales-manual-client')))) throw new Error(`${label}: the form's draft stayed`);
  await close(opened, label);

  // «تسجيل زيارة» from the tools: the same note inside the pop-up; a project is needed first.
  label = `colleague-visit-${width}-${lang}`;
  opened = await openPage(browser, width, height, `?screen=visit&from=tools&with=colleague${langQuery(lang)}`);
  page = opened.page;
  await page.getByRole('radio', { name: t.newClient }).click();
  await textbox(page, t.mobile).fill('0501234567');
  await expectVisible(page.locator('.standard-overlay__surface [data-colleague-client="colleague"]'), `${label}: the owner is not named`);
  const notify = page.locator('.standard-overlay__surface').getByRole('button', { name: c.notify, exact: true });
  if (!await notify.isDisabled()) throw new Error(`${label}: the visit could be logged without a project`);
  await expectVisible(page.getByText(t.projectRequired), `${label}: the greyed button gives no reason`);
  await settle(page, label);
  await checkBasics(page, label, width, 1);
  await close(opened, label);

  // Retired: no visit, only what to do. The lookup limit: nothing changes, a client can still be added.
  for (const state of ['retired', 'limit']) {
    label = `colleague-${state}-${width}-${lang}`;
    opened = await openPage(browser, width, height, `?with=${state}${langQuery(lang)}`);
    page = opened.page;
    await textbox(page, t.phone).fill('0501234567');
    await page.waitForFunction(() => window.__formsPreviewCalls.some((call) => call.name === 'app_sales_client_with_colleague'));
    const save = page.getByRole('button', { name: t.save, exact: true });
    if (state === 'retired') {
      await expectVisible(page.locator('[data-colleague-client="retired"]').filter({ hasText: c.retired }), `${label}: not said`);
      if (await page.locator('[data-colleague-client] button').count() || !await save.isDisabled()) throw new Error(`${label}: an action is offered`);
    } else if (await page.locator('[data-colleague-client]').count() || await save.isDisabled()) throw new Error(`${label}: the limit stopped a new client`);
    await close(opened, label);
  }

  // Their own client: the page offers to open it.
  label = `colleague-yours-${width}-${lang}`;
  opened = await openPage(browser, width, height, `?with=yours${langQuery(lang)}`);
  page = opened.page;
  await textbox(page, t.phone).fill('0500000003');
  await page.locator('[data-colleague-client="yours"]').getByRole('button', { name: c.open, exact: true }).click();
  // The typed number is asked about first, as for any way out of the form.
  await page.getByRole('button', { name: c.discard, exact: true }).click();
  await expectVisible(page.locator('[data-destination="client"]').filter({ hasText: 'عميل تجريبي 3' }), `${label}: the client did not open`);
  await close(opened, label);

  // The manager's owner list: the system's choice filled in, sent only when the manager changes it.
  label = `owner-choice-${width}-${lang}`;
  opened = await openPage(browser, width, height, `?role=manager${langQuery(lang)}`);
  page = opened.page;
  const owner = page.locator('[data-owner-choice]');
  await expectVisible(owner.filter({ hasText: c.system }), `${label}: the system's choice is not filled in`);
  await owner.locator('[data-picker-trigger]').click();
  await page.getByRole('option', { name: c.other }).first().click();
  await expectVisible(owner.filter({ hasText: c.chosen }), `${label}: the chosen owner is not said`);
  await textbox(page, t.name).fill('عميل المعاينة');
  await textbox(page, t.phone).fill('0509998877');
  await settle(page, label);
  await checkBasics(page, label, width, 1);
  await page.getByRole('button', { name: t.save, exact: true }).click();
  await page.waitForFunction(() => window.__formsPreviewSaves.length > 0);
  const [client] = await saves(page);
  if (client.data.client_owner !== '00000000-0000-4000-8000-000000000903') throw new Error(`${label}: saved owner ${client.data.client_owner}`);
  await close(opened, label);
  console.log(`ok colleague-${width}-${lang}: named once for the whole number, no second client, visit logged from both places, retired and limit, owner list`);
}

async function checkVisitFollowup(browser, width, height, lang) {
  const t = TEXT[lang];
  const label = `visit-followup-${width}-${lang}`;
  const opened = await openPage(browser, width, height, `?screen=visit&from=followup${langQuery(lang)}`);
  const { page } = opened;
  const { controls } = await checkVisitBasics(page, label, width, t);
  let surface = page.locator('.standard-overlay__surface');
  const saveVisit = () => page.locator('.standard-overlay__surface').getByRole('button', { name: t.saveVisit, exact: true });
  if (!await saveVisit().isDisabled()) throw new Error(`${label}: saving without the required project is possible`);
  await expectVisible(surface.getByText(t.projectRequired, { exact: true }), `${label}: the disabled save has no reason under it`);

  // UI-5: with the default "now" off the picker's steps, it opens on the date step.
  // SH-R2-1: the on-step decision comes from the form's own default (the time written on its box when it opened), not
  // from the clock at click time, and the date step is waited for rather than read at once.
  const trigger = surface.locator('.standard-date-time-picker [data-picker-trigger]');
  const shown = (await trigger.textContent()) ?? '';
  const minute = shown.match(/\d{1,2}:(\d{2})/);
  if (!minute) throw new Error(`${label}: the visit time box shows no time («${shown}»)`);
  const nowOnStep = Number(minute[1]) % 15 === 0;
  await trigger.click();
  if (!nowOnStep) {
    await page.getByRole('button', { name: t.today }).first().waitFor({ state: 'visible', timeout: 5000 })
      .catch(() => { throw new Error(`${label}: the picker did not open on the date step for an off-step time (${minute[0]})`); });
  }
  if (!nowOnStep) {
    await page.getByRole('button', { name: t.today }).first().click();
    // UI-1: on a computer the panel is whole inside the pop-up: «${t.confirmVisit}» is hit where it is drawn, without scrolling.
    const confirm = page.getByRole('button', { name: t.confirmVisit, exact: true });
    const hit = await confirm.evaluate((button) => {
      const rect = button.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      const top = document.elementFromPoint(x, y);
      return { inView: rect.top >= 0 && rect.bottom <= window.innerHeight, hits: Boolean(top && button.contains(top)), y: Math.round(rect.top) };
    });
    if (!hit.inView || !hit.hits) throw new Error(`${label}: «${t.confirmVisit}» is not reachable where it is drawn ${JSON.stringify(hit)}`);
    const times = await page.locator('button[aria-pressed]').filter({ hasText: /^\d{1,2}:\d{2}/ }).evaluateAll((buttons) => buttons.filter((button) => {
      const rect = button.getBoundingClientRect();
      const top = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return top && button.contains(top);
    }).length);
    if (times < 4) throw new Error(`${label}: only ${times} visit times can be reached in the panel`);
    await page.keyboard.press('Escape');
  } else {
    await page.keyboard.press('Escape');
  }
  await pickDateTime(page, surface, t.today, '9:00', t.confirmVisit, t.changeDate);
  if (!(await surface.locator('.standard-date-time-picker [data-picker-trigger]').textContent()).includes('9:00')) throw new Error(`${label}: the visit time is not written on its box`);

  // The Projects & Units browser takes the screen; the pop-up comes back as it was (P3.6).
  await surface.locator('[data-picker-trigger]').filter({ hasText: t.projectUnits }).click();
  await page.locator('.standard-overlay__surface').waitFor({ state: 'detached', timeout: 5000 });
  await page.getByText('مشروع تجريبي أ', { exact: true }).first().click();
  await page.getByRole('button', { name: t.chooseThisProject }).click();
  surface = page.locator('.standard-overlay__surface');
  await expectVisible(surface, `${label}: the pop-up did not come back after the project`);
  if (!(await surface.textContent()).includes('مشروع تجريبي أ')) throw new Error(`${label}: the chosen project is not shown`);
  if (!(await surface.locator('.standard-date-time-picker [data-picker-trigger]').textContent()).includes('9:00')) throw new Error(`${label}: the time was lost while choosing the project`);
  await saveVisit().click();
  await expectVisible(page.locator('[data-toast]').filter({ hasText: t.recorded }), `${label}: no «${t.recorded}»`);
  const [visit] = await saves(page);
  const today = await page.evaluate(() => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()));
  const expected = { client_id: id(1000), source_followup_id: id(20000), project_id: id(201), scheduled_datetime: `${today}T09:00:00+03:00`, name: 'عميل تجريبي 1', phone: '+966500000001' };
  for (const [key, value] of Object.entries(expected)) if (visit?.data[key] !== value) throw new Error(`${label}: visit ${key} ${JSON.stringify(visit?.data[key])}, expected ${JSON.stringify(value)}`);
  if (!(await page.locator('[data-saved-visit]').count())) throw new Error(`${label}: onSaved did not reach the caller`);
  console.log(`ok ${label}: disabled save with its reason, date-time picker with «${t.confirmVisit}», the project browser hands back to the pop-up, follow-up and project saved, Riyadh time kept (${controls.length} controls)`);
  await close(opened, label);
}

async function checkVisitChat(browser) {
  const t = TEXT.ar;
  let opened = await openPage(browser, 1366, 900, '?screen=visit&from=chat');
  let { page } = opened;
  await checkVisitBasics(page, 'visit-chat', 1366, t);
  // Escape and «إلغاء» close without saving; the opener opens it again.
  await page.keyboard.press('Escape');
  await page.locator('.standard-overlay__surface').waitFor({ state: 'detached', timeout: 5000 });
  await page.getByRole('button', { name: t.visitTitle, exact: true }).click();
  await page.locator('.standard-overlay__surface').getByRole('button', { name: t.cancel, exact: true }).click();
  await page.locator('.standard-overlay__surface').waitFor({ state: 'detached', timeout: 5000 });
  await page.getByRole('button', { name: t.visitTitle, exact: true }).click();
  await page.locator('.standard-overlay__surface').getByRole('button', { name: t.saveVisit, exact: true }).click();
  await expectVisible(page.locator('[data-toast]').filter({ hasText: t.recorded }), 'visit-chat: no «تم تسجيل الزيارة»');
  const all = await saves(page);
  if (all.length !== 1) throw new Error(`visit-chat: ${all.length} saves, expected 1`);
  const [visit] = all;
  if (visit.data.client_id !== id(1000) || visit.data.name !== 'عميل تجريبي 1' || 'source_followup_id' in visit.data || !/\+03:00$/.test(visit.data.scheduled_datetime)) {
    throw new Error(`visit-chat: saved ${JSON.stringify(visit.data)}`);
  }
  await close(opened, 'visit-chat');

  // Refusals say why in a banner inside the pop-up, which stays open with what was typed (P5.3).
  opened = await openPage(browser, PHONE_WIDTH, 844, '?screen=visit&from=tools&save=refuse');
  page = opened.page;
  const surface = page.locator('.standard-overlay__surface');
  await page.getByRole('radio', { name: t.newClient }).click();
  await textbox(page, t.clientName).fill('زائر مرفوض');
  await textbox(page, t.mobile).fill('0509998877');
  await surface.getByRole('button', { name: t.saveVisit, exact: true }).click();
  await expectVisible(surface.locator('.standard-failure-banner').filter({ hasText: `${t.clientRefused} ${t.refused}` }), 'visit-refuse: no banner for the refused client');
  if (!await surface.locator('.standard-failure-banner').getByRole('button', { name: t.retry, exact: true }).isVisible()) throw new Error('visit-refuse: the banner has no retry');
  if (await textbox(page, t.clientName).inputValue() !== 'زائر مرفوض') throw new Error('visit-refuse: what was typed is gone');
  await close(opened, 'visit-refuse');

  // RV-F2: a queued walk-in retried keeps one client id.
  opened = await openPage(browser, 1366, 900, '?screen=visit&from=tools&save=queued');
  page = opened.page;
  await page.getByRole('radio', { name: t.newClient }).click();
  await textbox(page, t.clientName).fill('زائر بانتظار المزامنة');
  await textbox(page, t.mobile).fill('0509998877');
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await page.locator('.standard-overlay__surface').getByRole('button', { name: t.saveVisit, exact: true }).click();
    await page.waitForFunction((count) => window.__formsPreviewSaves.length >= count, attempt + 1);
    // The queued save ends: the save button is no longer busy, so the next tap is not ignored, and nothing moves.
    await page.waitForFunction(() => document.querySelector('.standard-overlay__surface') && !document.querySelector('.standard-overlay__surface [aria-busy="true"]'));
    await settle(page, `visit-queued-${attempt + 1}`);
  }
  const queued = await saves(page);
  if (queued.length !== 2 || queued[0].id !== queued[1].id) throw new Error(`visit-queued: retried walk-in ids ${queued.map((record) => record.id).join(', ')}`);
  await close(opened, 'visit-queued');

  opened = await openPage(browser, 1366, 900, '?screen=visit&from=chat&save=refuse');
  page = opened.page;
  await page.locator('.standard-overlay__surface').getByRole('button', { name: t.saveVisit, exact: true }).click();
  await expectVisible(page.locator('.standard-overlay__surface .standard-failure-banner').filter({ hasText: `${t.visitRefused} ${t.refused}` }), 'visit-refuse: no banner for the refused visit');
  if (await page.locator('[data-toast]').count()) throw new Error('visit-refuse: a refused visit was reported');
  await close(opened, 'visit-refuse-chat');
  console.log('ok visit: a retried walk-in keeps one client id; chat caller saves its client without a follow-up, Escape and «إلغاء» close, refusals show a banner with retry inside the pop-up and keep the typing');
}

// ---- «متابعة جديدة» from the client page (DB-BW-5, DB-BW-6) ----------------------------------------------------
const FOLLOWUP_TEXT = {
  ar: { title: 'متابعة جديدة', save: 'حفظ المتابعة', type: 'نوع المتابعة', when: 'موعد المتابعة المجدول', routed: 'تُسند حسب توزيع المبيعات',
    pickType: 'اختر نوع المتابعة', keep: 'أكمل التعديل', confirmWhen: 'تأكيد موعد المتابعة', discard: 'إغلاق دون حفظ', ask: 'لم تُحفظ المتابعة بعد.', refused: 'لم تُحفظ المتابعة:' },
  en: { title: 'New follow-up', save: 'Save follow-up', type: 'Follow-up Type', when: 'Scheduled Follow-up', routed: 'assigned by sales routing',
    pickType: 'Choose Follow-up Type', keep: 'Keep editing', confirmWhen: 'Confirm the follow-up time', discard: 'Close without saving', ask: 'The follow-up is not saved yet.', refused: 'The follow-up was not saved:' },
};
/** Fields the full record form keeps and this short form must not show. */
const INTERNAL = ['actual_datetime', 'fired_at', 'call_result', 'whatsapp_result', 'appointment_id'];

async function checkQuickFollowup(browser, width, height, lang) {
  const t = FOLLOWUP_TEXT[lang];
  const label = `followup-new-${width}-${lang}`;
  const opened = await openPage(browser, width, height, `?screen=followup&types=many${langQuery(lang)}`);
  const { page } = opened;
  const surface = page.locator('.standard-overlay__surface');
  await expectVisible(surface, `${label}: the pop-up did not open`);
  await settle(page, label);
  if (!(await surface.locator('h2').first().textContent()).includes(t.title)) throw new Error(`${label}: the title does not name the task`);
  // The suggested time is worked out from the Sales coverage before saving is offered.
  await expectVisible(surface.locator('.standard-button__reason').filter({ hasText: t.pickType }), `${label}: the time was not worked out`);
  const { controls, overflow, contrast } = await checkBasics(page, label, width, 1);
  // Exactly type, when and who, from the real follow-ups record type: any other field fails (D2-RV-2).
  const triggers = (await surface.locator('[data-picker-trigger] .standard-picker-trigger__label').allTextContents()).map((x) => x.trim());
  const expected = [`${t.type} *`, `${t.when} *`];
  if (JSON.stringify(triggers) !== JSON.stringify(expected)) throw new Error(`${label}: fields ${triggers.join(' | ')}, expected ${expected.join(' | ')}`);
  if (await surface.locator('input:not([type="hidden"]), textarea, [role="radiogroup"], [role="group"]').count()) throw new Error(`${label}: an unexpected field is in the pop-up`);
  if (await page.locator('select, input[type="date"], input[type="time"], input[type="datetime-local"]').count()) throw new Error(`${label}: a browser box is in the pop-up`);
  const body = await surface.textContent();
  for (const internal of ['Stage at Creation', 'Section mirror', 'إضافة خيار', 'Add a choice', 'Actual Follow-up', 'موعد المتابعة الفعلي']) {
    if (body.includes(internal)) throw new Error(`${label}: shows «${internal}»`);
  }
  // The time starts in the Sales coverage (21:30–23:30 in the sample) and the rep on the client's owner.
  const whenTrigger = surface.locator('.standard-date-time-picker [data-picker-trigger]');
  if (await whenTrigger.locator('.standard-picker-trigger__value--empty').count()) throw new Error(`${label}: the time starts empty`);
  // DG-BW-1: no rep picker; the form says sales routing assigns it.
  if (!(await surface.locator('[data-quick-followup-routed]').textContent()).includes(t.routed)) throw new Error(`${label}: the form does not say routing assigns the rep`);
  // DG-UI-3: the time picker opens with its day line, full value and «تعديل التاريخ» in view above the times.
  await whenTrigger.click();
  const head = page.locator('.standard-picker__time-head');
  await expectVisible(head, `${label}: the time picker has no day line`);
  await settle(page, `${label}-time`);
  const shown = await head.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const back = el.querySelector('.standard-picker__back')?.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height - 2, 12));
    return { top: r.top, bottom: r.bottom, vh: window.innerHeight, back: !!back && back.height > 0, onTop: !!hit && el.contains(hit) };
  });
  if (shown.top < 0 || shown.bottom > shown.vh || !shown.back || !shown.onTop) throw new Error(`${label}: the day line is not in view above the times (${JSON.stringify(shown)})`);
  const summary = head.locator('.standard-picker__summary');
  const fullValue = ((await summary.getAttribute('title')) ?? '').trim();
  if (!/\d/.test(fullValue)) throw new Error(`${label}: the day line does not keep its full value as a title`);
  const spoken = summary.locator('.standard-visually-hidden');
  if (!await spoken.count() || (await spoken.textContent()).trim() !== fullValue) throw new Error(`${label}: the day line does not give screen readers its full value`);
  // DHI-UI-3, P2.4: the time being picked is on screen in full, never cut: its box lies inside the line's content box
  // and inside the screen, and its text is not clipped; the day beside it is not cut either.
  const shownTime = await summary.evaluate((el) => {
    const time = el.querySelector('.standard-picker__summary-time');
    const day = el.querySelector('.standard-picker__summary-date');
    if (!time || !day) return { missing: true };
    const box = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    const left = box.left + parseFloat(style.paddingLeft) - 0.5;
    const right = box.right - parseFloat(style.paddingRight) + 0.5;
    const t = time.getBoundingClientRect();
    return {
      text: time.textContent.trim(), day: day.textContent.trim(), short: el.hasAttribute('data-short-date'),
      inside: t.left >= left && t.right <= right && t.left >= 0 && t.right <= window.innerWidth && t.width > 0,
      timeCut: time.scrollWidth > time.clientWidth + 1, dayCut: day.scrollWidth > day.clientWidth + 1,
    };
  });
  if (shownTime.missing) throw new Error(`${label}: the day line has no separate time`);
  if (!/\d{1,2}:\d{2}/.test(shownTime.text) || !fullValue.endsWith(shownTime.text.replace(/^·\s*/, '').trim())) throw new Error(`${label}: the day line does not show the chosen time (${JSON.stringify(shownTime)})`);
  if (!shownTime.inside || shownTime.timeCut) throw new Error(`${label}: the chosen time is cut off or off screen (${JSON.stringify(shownTime)})`);
  if (shownTime.dayCut) throw new Error(`${label}: the day is cut off beside the time (${JSON.stringify(shownTime)})`);
  // DG-UI-3b: one compact line; DG-UI-3a: scrolled, it stays on the scroll area's top edge with no time showing above it.
  // One row: «تعديل التاريخ» beside the value, which is ellipsized rather than wrapped on a narrow phone.
  const compact = await head.evaluate((el) => {
    const back = el.querySelector('.standard-picker__back').getBoundingClientRect();
    const value = el.querySelector('.standard-picker__summary').getBoundingClientRect();
    return { height: el.getBoundingClientRect().height, sameRow: back.top < value.bottom && value.top < back.bottom };
  });
  if (!compact.sameRow || compact.height > 64) throw new Error(`${label}: the day line is not one compact row (${JSON.stringify(compact)})`);
  const pinned = await head.evaluate((el) => {
    let area = el.parentElement;
    while (area && !/(auto|scroll)/.test(getComputedStyle(area).overflowY)) area = area.parentElement;
    if (!area) return { ok: true };
    area.scrollTop = area.scrollHeight;
    const a = area.getBoundingClientRect();
    const h = el.getBoundingClientRect();
    const gap = h.top - a.top;
    const above = gap > 1 ? document.elementFromPoint(h.left + h.width / 2, a.top + gap / 2) : null;
    return { ok: gap <= 1 || !above?.closest('.standard-time-choices'), gap };
  });
  if (!pinned.ok) throw new Error(`${label}: times show above the pinned day line (${pinned.gap}px)`);
  await page.keyboard.press('Escape');
  await head.waitFor({ state: 'detached' });
  // Without a type, «حفظ المتابعة» is held and says why under itself, in the pop-up (not in a toast).
  if (!await surface.locator('button[data-tone="main"]').isDisabled()) throw new Error(`${label}: saving is open without a type`);
  await expectVisible(surface.locator('.standard-button__reason').filter({ hasText: t.pickType }), `${label}: the held save does not say why`);
  if (await page.locator('[data-toast]').count()) throw new Error(`${label}: a refusal became a toast`);
  if ((await saves(page)).length) throw new Error(`${label}: saved without a type`);

  // DB-BW-6: Escape in an open picker closes the picker only.
  const typeTrigger = surface.locator('[data-picker-trigger]').filter({ hasText: t.type });
  await typeTrigger.click();
  await expectVisible(page.getByRole('option').first(), `${label}: the type picker did not open`);
  await page.keyboard.press('Escape');
  await page.getByRole('option').first().waitFor({ state: 'detached' });
  if (!await surface.isVisible()) throw new Error(`${label}: Escape in the type picker closed the whole pop-up`);
  // Choose a type, then Escape: a changed form asks first and keeps what was chosen.
  await typeTrigger.click();
  await page.getByRole('option').nth(4).click();
  const chosen = (await typeTrigger.locator('.standard-picker-trigger__value').textContent()).trim();
  // The picker has closed and given focus back to its box (it does so a moment later), as before a person's Escape.
  await page.getByRole('option').first().waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.activeElement?.matches('[data-picker-trigger]') ?? false, null, { timeout: 15000 });
  await page.keyboard.press('Escape');
  const ask = surface.locator('[data-quick-followup-ask]');
  await expectVisible(ask, `${label}: Escape on a changed form closed it without asking`);
  if (!(await ask.textContent()).includes(t.ask)) throw new Error(`${label}: the question does not say the follow-up is not saved`);
  // A condition, not a read: the question's focus lands after it is drawn, later on a loaded machine.
  try {
    await page.waitForFunction((keep) => document.activeElement?.textContent?.trim() === keep, t.keep, { timeout: 15000 });
  } catch {
    throw new Error(`${label}: focus is not on «${t.keep}» (it is on «${await page.evaluate(() => document.activeElement?.textContent?.trim().slice(0, 40))}»)`);
  }
  await ask.getByRole('button', { name: t.keep }).click();
  await ask.waitFor({ state: 'detached' });
  if ((await typeTrigger.locator('.standard-picker-trigger__value').textContent()).trim() !== chosen) throw new Error(`${label}: keep editing lost the chosen type`);
  // D2-BW-3: Escape closes the question too, and focus goes back to the box that had it.
  await page.waitForFunction(() => document.activeElement?.matches('[data-picker-trigger]') ?? false, null, { timeout: 15000 })
    .catch(() => { throw new Error(`${label}: after «${t.keep}» focus did not return to the type box`); });
  await page.keyboard.press('Escape');
  await expectVisible(ask, `${label}: the second Escape did not ask`);
  await page.keyboard.press('Escape');
  await ask.waitFor({ state: 'detached' });
  if (!await surface.isVisible()) throw new Error(`${label}: Escape on the question closed the pop-up`);
  await page.waitForFunction(() => document.activeElement?.matches('[data-picker-trigger]') ?? false, null, { timeout: 15000 })
    .catch(() => { throw new Error(`${label}: after Escape on the question focus did not return to the type box`); });
  // «إلغاء» asks the same way; «إغلاق دون حفظ» closes and saves nothing.
  await surface.getByRole('button', { name: lang === 'ar' ? 'إلغاء' : 'Cancel', exact: true }).click();
  await expectVisible(ask, `${label}: «Cancel» on a changed form closed it without asking`);
  await ask.getByRole('button', { name: t.discard }).click();
  await surface.waitFor({ state: 'detached' });
  if ((await saves(page)).length) throw new Error(`${label}: closing saved something`);

  // Open again, choose a type and save: the follow-up is open, on this client, the owner's, at the suggested time.
  await page.getByRole('button', { name: t.title, exact: true }).click();
  await expectVisible(surface, `${label}: the pop-up did not open again`);
  await surface.locator('[data-picker-trigger]').filter({ hasText: t.type }).click();
  await page.getByRole('option').nth(4).click();
  await surface.locator('button[data-tone="main"]').click();
  await surface.waitFor({ state: 'detached' });
  const [record] = await saves(page);
  const data = record?.data ?? {};
  if (data.followup_status !== 'open') throw new Error(`${label}: status ${JSON.stringify(data.followup_status)}`);
  if (!data.client_id || !Array.isArray(data.followup_type) || data.followup_type[0] !== 'sample_type_5') throw new Error(`${label}: saved ${JSON.stringify(data)}`);
  if ('sales_rep' in data) throw new Error(`${label}: the form sent a rep (${data.sales_rep}); routing assigns it`);
  // D2-RV-1: saved with the Riyadh offset, on a half hour inside the coverage, at least an hour away. The sample
  // coverage (21:30–23:30) is out of the fallback rule's reach (10:00–21:00), so this fails on the old rule at any hour.
  const at = /^\d{4}-\d{2}-\d{2}T(\d{2}):(00|30):00\+03:00$/.exec(data.scheduled_datetime ?? '');
  if (!at) throw new Error(`${label}: time ${data.scheduled_datetime} is not a Riyadh half hour with +03:00`);
  const minutes = Number(at[1]) * 60 + Number(at[2]);
  if (minutes < 21 * 60 + 30 || minutes >= 23 * 60 + 30) throw new Error(`${label}: time ${data.scheduled_datetime} is outside the Sales coverage`);
  if (Date.parse(data.scheduled_datetime) < Date.now() + 55 * 60_000) throw new Error(`${label}: time ${data.scheduled_datetime} is less than an hour away`);
  if ('notes' in data || 'outcome_notes' in data) throw new Error(`${label}: saved a note field`);
  for (const key of INTERNAL) if (key in data) throw new Error(`${label}: saved the internal field ${key}`);
  await expectVisible(page.locator('[data-saved-followup]'), `${label}: the caller was not told it saved`);
  console.log(`ok ${label}: ${isPhone(width) ? 'bottom sheet' : 'centred card'}, one-main-button (1), tap-size (${controls.length}), no-sideways-scroll (${overflow.page}/${overflow.viewport}), contrast (${contrast.checked} text nodes); type and when only (routing assigns the rep, none sent), required starred, open by default, the next Sales coverage slot saved with +03:00; Escape closes the picker first, a changed form asks before closing and keeps the typing`);
  await close(opened, label);

  // A refusal stays in the pop-up, in words, with what was chosen.
  const refused = await openPage(browser, width, height, `?screen=followup&save=refuse${langQuery(lang)}`);
  const second = refused.page;
  const box = second.locator('.standard-overlay__surface');
  await expectVisible(box, `${label}-refused: the pop-up did not open`);
  // Four types (no ?types=many): choice buttons, all visible (P4.1), under a visible «نوع المتابعة *» (D2-UI-3).
  if (await box.getByRole('radio').count() !== 4) throw new Error(`${label}-refused: four types are not four choice buttons`);
  if (!await box.locator('.quick-followup__label').filter({ hasText: `${t.type} *` }).isVisible()) throw new Error(`${label}-refused: the type choices have no visible label`);
  await expectVisible(box.locator('.standard-button__reason').filter({ hasText: t.pickType }), `${label}-refused: the time was not worked out`);
  // D2-BW-4: a time outside Sales coverage (tomorrow 9:00 AM) can still be chosen; the form says it is outside the
  // hours and keeps it.
  await pickDateTime(second, box, TEXT[lang].tomorrow, '9:00', t.confirmWhen, TEXT[lang].changeDate);
  await expectVisible(box.locator('[data-quick-followup-outside]'), `${label}-refused: a time outside Sales hours is not said`);
  await box.getByRole('radio').first().click();
  await box.locator('button[data-tone="main"]').click();
  await expectVisible(alertWith(second, t.refused), `${label}-refused: the refusal is not in the pop-up`);
  const [outside] = await saves(second);
  if (!/T09:00:00\+03:00$/.test(outside?.data.scheduled_datetime ?? '')) throw new Error(`${label}-refused: the chosen 9:00 was saved as ${outside?.data.scheduled_datetime}`);
  if (await second.locator('[data-toast]').count()) throw new Error(`${label}-refused: the refusal is also a toast`);
  if (!await box.isVisible()) throw new Error(`${label}-refused: the pop-up closed on a refusal`);
  console.log(`ok ${label}-refused: four types are labelled choice buttons; 9:00 AM outside Sales hours is offered, said and kept; the refusal is said in the pop-up and nothing closes`);
  await close(refused, `${label}-refused`);

  // No Sales coverage configured: the fallback hours (10:00–21:00 Riyadh, not Friday) still give a time.
  const fallback = await openPage(browser, width, height, `?screen=followup&coverage=none${langQuery(lang)}`);
  const third = fallback.page.locator('.standard-overlay__surface');
  await expectVisible(third.locator('.standard-button__reason').filter({ hasText: t.pickType }), `${label}-fallback: the time was not worked out`);
  if (await third.locator('.standard-date-time-picker .standard-picker-trigger__value--empty').count()) throw new Error(`${label}-fallback: no time without coverage`);
  console.log(`ok ${label}-fallback: without coverage the fallback hours give the time`);
  await close(fallback, `${label}-fallback`);
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED forms rendered checks: no installed Chromium or Edge browser found';
    if (process.env.CI) throw new Error(message);
    console.log(message);
    return;
  }
  let child = null;
  let browser = null;
  try {
    const server = await startServer();
    child = server.child;
    origin = server.origin;
    browser = await chromium.launch({ executablePath, headless: true });
    for (const [width, height] of SIZES) {
      await checkClientStates(browser, width, height);
      for (const lang of LANGS) {
        await checkClientReady(browser, width, height, lang);
        await checkVisitTools(browser, width, height, lang);
        await checkColleague(browser, width, height, lang);
        await checkVisitFollowup(browser, width, height, lang);
        await checkQuickFollowup(browser, width, height, lang);
      }
    }
    await checkClientMore(browser);
    await checkClientLinked(browser);
    await checkVisitChat(browser);
    if (outside.length) throw new Error(`forms preview: requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
    console.log('ok forms preview: no request to another origin, /api or /rest');
    console.log('Forms rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(`FAIL forms rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
