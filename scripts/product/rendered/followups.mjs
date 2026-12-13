#!/usr/bin/env node
/*
 * Rendered check for the follow-up workspace (FollowUpWorkspacePage) and the follow-up project finder
 * (SuggestedProjectsPage) on the design standard, on sample data only. Starts its own Vite on a free port bound to
 * 127.0.0.1, opens design-standard-followups-preview.html at 390×844 and 1366×900 in Arabic and English, and checks:
 * one main button per state, tap sizes (44 on a phone, 40 on a computer), no sideways scroll, contrast, no cut-off text,
 * no browser dropdown or date box, Latin digits, one h1, no request to another origin, /api or /rest, and the key flows
 * (the title takes focus, system back returns to the work queue, the result and «إكمال وحفظ» with its reason, a
 * completed task replaces its own entry, a refused completion's banner in view, preferences saved on their own, the
 * appointment sheet, who called with a refused save, the WhatsApp send phase, the recovery card, a read-only task, the
 * finder's «presented» and result, «تم» back to the follow-up, the finder's other answers, the five states).
 * Exits 1 on failure. FOLLOWUPS_PHONE_WIDTH tries a narrower phone (e.g. 360); DESIGN_CPU_THROTTLE=6 slows the CPU.
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { openSteadyPage, settle } from '../check-design-rendered.mjs';
import { checkSendLine, SEND_LINE_CASES } from '../send-line-steps.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const PREVIEW = '/design-standard-followups-preview.html';
const SOURCE = '/src/dev/screens/followups/preview.tsx';
const PHONE_WIDTH = Number(process.env.FOLLOWUPS_PHONE_WIDTH || process.env.DESIGN_PHONE_WIDTH || 390);
const isPhone = (width) => width < 768;
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const BOOKING = id(301);
const INCOMING = id(303);
const CLIENT = id(201);
const OUR_NORTH = id(111);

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

const MAPS_SCRIPT = 'https://maps.googleapis.com/maps/api/js*';
/** Esri's style with nothing to draw: the pins, the card and the names are ours. */
const ESRI_STYLE = { version: 8, sources: {}, layers: [] };
const esri = { refuse: false };
const FAKE_MAPS = readFileSync(new URL('./fakeGoogleMaps.js', import.meta.url), 'utf8');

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
    { cwd: root, stdio: 'ignore', env: { ...process.env, FORCE_COLOR: '0', VITE_GOOGLE_MAPS_API_KEY: 'rendered-check' } });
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
  throw new Error('Vite did not serve the follow-ups preview within 30 seconds');
}

async function open(page, origin, width, query = '') {
  await page.setViewportSize({ width, height: isPhone(width) ? 844 : 900 });
  // Waits on the page's own readiness (each step then waits for its content), never on network quiet: a throttled CI
  // machine can take long to fetch Vite's modules.
  await page.goto(`${origin}${PREVIEW}${query}`, { waitUntil: 'load', timeout: 120000 });
  await page.evaluate(() => document.fonts.ready);
}

/** One main button, tap sizes, no sideways scroll, contrast, no cut-off text, no browser boxes, Latin digits, one h1. */
async function checkBasics(page, label, width, expectedMain, { scope = 'body' } = {}) {
  await settle(page, label);
  const mainCount = await page.locator(`${scope} button[data-tone="main"]:visible`).count();
  if (mainCount !== expectedMain) throw new Error(`${label}: one-main-button found ${mainCount}, expected ${expectedMain}`);
  const phone = isPhone(width);
  const controls = await page.locator(`${scope} button, ${scope} a[href]`).evaluateAll((elements) => elements.flatMap((element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    if (style.display === 'none' || style.visibility === 'hidden' || rect.width === 0 || rect.height === 0) return [];
    // Shared pieces this screen does not own (the record field boxes and the map) keep their own sizes.
    if (element.closest('.fu-preview__note, [data-shared-field], .leaflet-container')) return [];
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
      if (!text || !element || !visible(element) || element.closest('script, style, noscript, [data-shared-field], .leaflet-container')) continue;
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
  // C6: each chip and button measured against its own box.
  const cut = await page.locator('.standard-button, .standard-status-chip, .fu-project__name, .standard-choice-buttons__choice, .fu-option')
    .evaluateAll((elements) => elements.filter((element) => {
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && element.scrollWidth > element.clientWidth + 1;
    }).map((element) => element.textContent.trim().slice(0, 40)));
  if (cut.length) throw new Error(`${label}: cut-off text ${[...new Set(cut)].slice(0, 5).join(' | ')}`);
  const boxes = await page.locator('select:not([data-shared-field] select), input[type="date"], input[type="datetime-local"], input[type="time"]')
    .evaluateAll((elements) => elements.filter((element) => !element.closest('[data-shared-field]')).length);
  if (boxes) throw new Error(`${label}: a browser dropdown or date box is on the screen`);
  if (/[٠-٩۰-۹]/.test(await page.locator('body').textContent())) throw new Error(`${label}: Arabic-Indic digits on screen`);
  if (await page.locator('h1:visible').count() !== 1) throw new Error(`${label}: expected one h1`);
  return `one-main-button (${expectedMain}), tap-size (${controls.length}), no-sideways-scroll (${overflow.page}/${overflow.viewport}), contrast (${contrast.checked})`;
}

const T = {
  ar: { sendToClient: 'إرسال للعميل', back: 'رجوع', complete: 'إكمال وحفظ', chooseFirst: 'اختر نتيجة المكالمة أولاً.', noAnswer: 'لا يوجد رد', prefs: 'تفضيلات العميل', north: 'الشمال', corner: 'المواعيد والزيارات', book: 'حجز موعد', saveAppt: 'حفظ الموعد', pickProject: 'اختر مشروع الموعد', pickDate: 'اختر تاريخ ووقت الموعد', cancel: 'إلغاء', supplier: 'مورد', save: 'حفظ', checkIn: 'إرسال رسالة تفقّد', copy: 'نسخ الرسالة', newTime: 'موعد جديد', presented: 'عرضته على العميل', interested: 'مهتم', done: 'تم', finder: 'الباحث عن المشاريع', retry: 'إعادة المحاولة', history: 'المتابعات السابقة', units: 'الوحدات', prefsCircle: 'تفضيلات العميل', waiting: 'بانتظار رد العميل', moved: 'نقلنا المهمة إلى الانتظار', refused: 'رفض الخادم', unchanged: 'لم يتغير شيء', refresh: 'ستُحدَّث الصفحة', viewClient: 'عرض العميل', editFull: 'تعديل التفضيلات الكاملة' },
  en: { sendToClient: 'Send to client', back: 'Back', complete: 'Complete & Save', chooseFirst: 'Choose the call result first.', noAnswer: 'No Answer', prefs: 'Client preferences', north: 'North', corner: 'Appointments & visits', book: 'Book an appointment', saveAppt: 'Save appointment', pickProject: 'Choose the appointment project', pickDate: 'Pick the appointment date and time', cancel: 'Cancel', supplier: 'Supplier', save: 'Save', checkIn: 'Send a check-in', copy: 'Copy message', newTime: 'New time', presented: 'I presented it', interested: 'Interested', done: 'Done', finder: 'Project Finder', retry: 'Try again', history: 'Previous follow-ups', units: 'Units', prefsCircle: 'Client preferences', waiting: 'Waiting for reply', moved: 'Moved to waiting', refused: 'the server refused', unchanged: 'Nothing changed', refresh: 'The page will refresh', viewClient: 'View Client', editFull: 'Edit Full Preferences' },
};
const q = (lang, more = '') => `?${[more, lang === 'en' ? 'lang=en' : ''].filter(Boolean).join('&')}`;
const preview = (page, fn, ...args) => page.evaluate(fn, ...args);
const destination = (page) => page.locator('[data-destination]').getAttribute('data-destination');
// Within a pixel: scrolling to the nearest edge can land on a fraction of a pixel.
const inView = (locator) => locator.evaluate((el) => { const r = el.getBoundingClientRect(); return r.top >= -1 && r.bottom <= window.innerHeight + 1; });

/** The booking call: focus, L2 order, the result, the main button's reason, completion, back and system back. */
async function checkBooking(page, origin, width, lang) {
  const t = T[lang];
  const label = `followups-booking-${width}-${lang}`;
  await open(page, origin, width, q(lang));
  await page.locator('[data-mode="task"] h1').waitFor();
  const dir = await page.locator('.fu-page').getAttribute('dir');
  if (dir !== (lang === 'en' ? 'ltr' : 'rtl')) throw new Error(`${label}: page direction is ${dir}`);
  // C2: the title takes focus when the task opens.
  await page.waitForFunction(() => document.activeElement?.tagName === 'H1');
  const basics = await checkBasics(page, label, width, 1);
  const main = page.locator('button[data-tone="main"]:visible');
  if ((await main.textContent()).trim() !== t.complete || !await main.isDisabled()) throw new Error(`${label}: the main button is not a disabled «${t.complete}»`);
  if (!(await page.locator('#followup-outcome').textContent()).includes(t.chooseFirst)) throw new Error(`${label}: the disabled main button has no reason`);
  // L2.1 then the body: the h1 comes before the outreach and the result.
  const order = await page.evaluate(() => ['h1', '[data-outreach]', '#followup-outcome'].map((s) => document.querySelector(s)?.getBoundingClientRect().top ?? -1));
  if (!(order[0] < order[1] && order[1] < order[2])) throw new Error(`${label}: the page is out of order ${order.join(',')}`);
  // P11.2: late in words.
  if (!/متأخرة ساعتين|2 hours late/.test(await page.locator('[data-due]').textContent())) throw new Error(`${label}: the due time does not say how late`);
  const call = page.locator('[data-outreach] a[href^="tel:"]');
  if (await call.count() !== 1) throw new Error(`${label}: the call is not a tel: link`);

  // The client's history opens in a sheet over the page and closes back.
  await page.getByRole('button', { name: t.history }).click();
  await page.getByRole('dialog').waitFor();
  await checkBasics(page, `${label}-history`, width, 0, { scope: '[role="dialog"]' });
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'detached' });

  // The result: one choice, then the main button works and completing replaces the task's own entry (C1).
  await page.getByRole('group', { name: lang === 'ar' ? 'نتيجة المكالمة' : 'Call result' }).getByRole('button', { name: t.noAnswer, exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('button[data-tone="main"]')?.disabled);
  await checkBasics(page, `${label}-chosen`, width, 1);
  await main.click();
  await page.locator('[data-destination]').waitFor();
  if (!(await destination(page)).startsWith('/sales-workspace/tasks')) throw new Error(`${label}: completing went to ${await destination(page)}`);
  const saved = await preview(page, (taskId) => window.followupsPreview.record('followups', taskId).data, BOOKING);
  if (saved.followup_status !== 'completed' || saved.call_result !== 'no_answer') throw new Error(`${label}: the task was not completed (${saved.followup_status}/${saved.call_result})`);

  // C1: the system back from the task returns to the work queue it opened from.
  await open(page, origin, width, q(lang));
  await page.locator('[data-mode="task"] h1').waitFor();
  await page.goBack();
  await page.locator('[data-destination]').waitFor();
  if (!(await destination(page)).startsWith('/sales-workspace/tasks')) throw new Error(`${label}: system back went to ${await destination(page)}`);
  await page.goForward();
  await page.locator('[data-mode="task"] h1').waitFor();
  await page.getByRole('button', { name: t.back, exact: true }).first().click();
  await page.locator('[data-destination]').waitFor();
  if (!(await destination(page)).startsWith('/sales-workspace/tasks')) throw new Error(`${label}: «${t.back}» went to ${await destination(page)}`);
  return basics;
}

/**
 * The project opened from the follow-up (Sales review, point 16): the units that suit the client first, each tagged, then
 * the others, then the payment plans; a unit ticked from each part is chosen; without preferences one line says why
 * nothing is tagged.
 */
async function checkProjectOrder(page, origin, width, lang) {
  const ar = lang === 'ar';
  const w = ar ? { browse: 'تصفح المشاريع والوحدات', suits: 'تناسب العميل', project: 'مشروع الشمال', choose: 'اختيار المشروع + 2 وحدة', add: 'أضف تفضيلات العميل ليظهر ما يناسبه أولاً.' }
    : { browse: 'Browse projects & units', suits: 'Suits the client', project: 'مشروع الشمال', choose: 'Choose project + 2 units', add: 'Add the client’s preferences to see what suits them first.' };
  const label = `followups-project-order-${width}-${lang}`;
  const openProject = async () => {
    await page.locator('[data-mode="task"] h1').waitFor();
    await page.getByRole('button', { name: w.browse, exact: true }).click();
    const sheet = page.getByRole('dialog').first();
    await sheet.locator('[data-project]').filter({ hasText: w.project }).getByRole('button', { name: ar ? /التفاصيل/ : /Details/ }).click();
    await sheet.locator('[data-row-key]').first().waitFor();
    return sheet;
  };
  await open(page, origin, width, q(lang));
  const sheet = await openProject();
  // The app's side menu stands beside every page; the window lies over it (live fault, 13 Dec 2026).
  if (!isPhone(width)) {
    const covered = await page.evaluate(() => {
      const menu = Object.assign(document.createElement('aside'), { className: 'sidebar' });
      document.getElementById('root').prepend(menu);
      const box = menu.getBoundingClientRect(), points = [0.1, 0.5, 0.9].map((at) => document.elementFromPoint(box.left + box.width / 2, box.top + box.height * at));
      menu.remove();
      return box.width > 0 && points.every((node) => node?.closest('.projects-window'));
    });
    if (!covered) throw new Error(`${label}: the side menu lies over the window`);
  }
  const rows = await sheet.locator('[data-row-key]').evaluateAll((list, suits) => [...new Map(list.map((row) => [row.dataset.rowKey, row])).values()].map((row) => `${/[NE]-\d{3}/.exec((row.closest('tr, li') ?? row).textContent)?.[0]}${(row.closest('tr, li') ?? row).textContent.includes(suits) ? '*' : ''}`), w.suits);
  if (rows.join(' ') !== 'N-101* N-102* N-090 N-103') throw new Error(`${label}: the units are ${rows.join(' ')}`);
  // The plans arrive on their own, after the units.
  const plans = sheet.getByText('خطة تجريبية').first();
  await plans.waitFor();
  const under = (await plans.evaluate((node) => node.getBoundingClientRect().top)) - (await sheet.locator('[data-row-key]').evaluateAll((list) => Math.max(...list.map((row) => row.getBoundingClientRect().bottom))));
  if (!(under > 0)) throw new Error(`${label}: the payment plans are not after the units (${under})`);
  if (await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)) throw new Error(`${label}: the page scrolls sideways`);
  // A unit replaces the window's content: one window, Escape goes back to the same list.
  await sheet.locator('[data-row-key]').filter({ hasText: 'N-101' }).first().click();
  await sheet.locator('.unit-page .unit-card').waitFor();
  if (await page.getByRole('dialog').count() !== 1) throw new Error(`${label}: the unit opens a window on the window`);
  if (!await page.evaluate(() => document.querySelector('.unit-page').contains(document.activeElement))) throw new Error(`${label}: focus is not in the opened unit`);
  await page.keyboard.press('Escape');
  await sheet.locator('.unit-page').waitFor({ state: 'detached' });
  if (!await sheet.locator('[data-row-key]').first().isVisible()) throw new Error(`${label}: Escape from a unit does not go back to the list`);
  // A sold unit shows, but its box is grey with the word, and its card can't choose it (Saad, 13 Dec 2026).
  const sold = sheet.getByRole('checkbox', { name: /N-103/ });
  if (!await sold.isDisabled()) throw new Error(`${label}: a sold unit can be ticked`);
  const why = await page.locator(`[id="${await sold.getAttribute('aria-describedby')}"]`).textContent();
  if (why !== (ar ? 'مباعة' : 'Sold')) throw new Error(`${label}: the sold unit's box says «${why}»`);
  const ticks = sheet.getByRole('checkbox', { name: /N-(102|090)/ });
  if (await ticks.count() !== 2) throw new Error(`${label}: ${await ticks.count()} of 2 units can be ticked`);
  for (const i of [0, 1]) await ticks.nth(i).click();
  if (await page.locator('.standard-data-list__selection').count() !== 1) throw new Error(`${label}: not one selection bar`);
  // On a phone the one bar holds the choose button too.
  await (isPhone(width) ? page.locator('.standard-data-list__selection').getByRole('button', { name: ar ? 'اختيار' : 'Choose', exact: true }) : page.getByRole('button', { name: w.choose })).click();
  await sheet.waitFor({ state: 'detached' });
  const chosen = await page.locator('.fu-booking').textContent();
  if (!chosen.includes('N-102') || !chosen.includes('N-090')) throw new Error(`${label}: both chosen units are not in the follow-up`);

  await open(page, origin, width, q(lang, 'task=recovery'));
  const plain = await openProject();
  if (!(await plain.textContent()).includes(w.add) || (await plain.textContent()).includes(w.suits)) throw new Error(`${label}: without preferences the list does not say why nothing is marked`);
}

/**
 * Units that share a number (Sales review, point 20): two units "105" are told apart in the list without opening them, no
 * column is cut beside the tag, and in the follow-up a chosen unit's number or code never breaks.
 */
async function checkUnitNames(page, origin, width, lang) {
  const ar = lang === 'ar', label = `followups-unit-names-${width}-${lang}`;
  await open(page, origin, width, q(lang, `names=buildings${isPhone(width) ? '' : '&menu=open'}`));
  await page.locator('[data-mode="task"] h1').waitFor();
  await page.getByRole('button', { name: ar ? 'تصفح المشاريع والوحدات' : 'Browse projects & units', exact: true }).click();
  const sheet = page.getByRole('dialog').first();
  await sheet.locator('[data-project]').filter({ hasText: 'مشروع الشمال' }).getByRole('button', { name: ar ? /التفاصيل/ : /Details/ }).click();
  await sheet.locator('.inventory-unit-name').first().waitFor();
  const rows = await sheet.locator('.inventory-unit-name').evaluateAll((all) => all.map((node) => node.innerText.replace(/\s+/g, ' ').trim()));
  if (rows.length !== 4 || rows.filter((row) => row.includes('105')).length !== 2 || new Set(rows).size !== 4) throw new Error(`${label}: two units look the same in the list: ${rows.join(' | ')}`);
  for (const building of ar ? ['مبنى A', 'مبنى B'] : ['Building A', 'Building B']) if (!rows.some((row) => row.includes('105') && row.includes(building))) throw new Error(`${label}: no unit 105 names its ${building}: ${rows.join(' | ')}`);
  if (!rows.some((row) => row.includes(ar ? 'تناسب العميل' : 'Suits the client'))) throw new Error(`${label}: no unit carries the tag`);
  const cut = await sheet.locator('.standard-data-list__table').evaluateAll((tables) => tables.map((table) => table.scrollWidth - table.parentElement.clientWidth)).then((all) => Math.max(0, ...all));
  if (cut > 1) throw new Error(`${label}: the units table is ${cut} px wider than its place`);
  for (const at of [0, 1]) await sheet.getByRole('checkbox').nth(at).click();
  await page.getByRole('button', { name: isPhone(width) ? (ar ? /^اختيار$/ : /^Choose$/) : (ar ? /اختيار المشروع \+/ : /Choose project \+/) }).first().click();
  const names = page.locator('.fu-booking .fu-suggestion');
  await names.first().waitFor();
  // Arabic and digits in one name are several boxes on one line; only a second line is a break.
  const broken = await names.locator('.unit-name-part').evaluateAll((parts) => parts.filter((part) => new Set([...part.getClientRects()].map((box) => Math.round(box.top / 8))).size > 1 || part.getBoundingClientRect().right > part.closest('.fu-suggestion').getBoundingClientRect().right + 1 || part.getBoundingClientRect().left < part.closest('.fu-suggestion').getBoundingClientRect().left - 1).map((part) => part.textContent));
  if (broken.length) throw new Error(`${label}: a unit's number or code breaks or runs out of its box: ${broken.join(', ')}`);
  const narrow = await names.evaluateAll((boxes) => Math.min(...boxes.map((box) => box.getBoundingClientRect().width)));
  if (narrow < 180) throw new Error(`${label}: a chosen unit's box is ${narrow} px wide`);
}

/** The map answers a move late: its pins stand where they stay once nothing has moved for a moment. */
async function mapAtRest(page) {
  const where = () => page.locator('.place-pin button').evaluateAll((all) => all.map((el) => { const box = el.getBoundingClientRect(); return `${el.textContent}${Math.round(box.left)},${Math.round(box.top)}`; }).join(' '));
  for (let last = await where(), still = 0, turn = 0; still < 3; turn += 1) {
    if (turn > 80) throw new Error('the map never comes to rest');
    await page.waitForTimeout(100);
    const now = await where();
    still = now && now === last ? still + 1 : 0;
    last = now;
  }
}

/**
 * A unit ticked here and sold by someone else meanwhile (Saad, 13 Dec 2026) must leave the choice by itself: in the open
 * list, when the sale lands in the same moment as the tick or as «choose», and in an appointment that already holds it.
 */
async function checkSoldMeanwhile(page, origin, width, lang) {
  const ar = lang === 'ar';
  const label = `followups-sold-meanwhile-${width}-${lang}`;
  const sheet = page.locator('.projects-window');
  const box = sheet.getByRole('checkbox', { name: /N-102/ });
  const openUnits = async () => {
    await sheet.waitFor();
    const details = sheet.locator('[data-project]').filter({ hasText: 'مشروع الشمال' }).getByRole('button', { name: ar ? /التفاصيل/ : /Details/ });
    // An appointment of this project opens on its units already.
    await box.or(details).first().waitFor();
    if (!await box.isVisible()) await details.click();
    await box.waitFor();
  };
  const openBrowser = async () => {
    await open(page, origin, width, q(lang));
    await page.getByRole('button', { name: ar ? 'تصفح المشاريع والوحدات' : 'Browse projects & units', exact: true }).click();
    await openUnits();
  };
  const sell = () => preview(page, () => window.followupsPreview.sell('N-102'));
  const choose = () => isPhone(width) ? page.locator('.standard-data-list__selection').getByRole('button', { name: ar ? 'اختيار' : 'Choose', exact: true })
    : page.getByRole('button', { name: ar ? /^اختيار المشروع/ : /^Choose project/ });
  const left = async (when) => {
    await page.locator('.inventory-sold-notice').filter({ hasText: 'N-102' }).waitFor({ timeout: 10000 }).catch(() => { throw new Error(`${label}: ${when}: no line says the unit was sold`); });
    if (await box.isChecked()) throw new Error(`${label}: ${when}: a sold unit stays chosen`);
    if (!await box.isDisabled()) throw new Error(`${label}: ${when}: a sold unit can be ticked again`);
  };

  await openBrowser();
  await box.click();
  if (!await box.isChecked()) throw new Error(`${label}: the unit was not ticked`);
  if (await sell() !== 'applied') throw new Error(`${label}: the preview did not take the sale`);
  await left('sold after the tick');

  await openBrowser();
  await box.evaluate((node) => { node.click(); window.followupsPreview.sell('N-102'); });
  await left('sold with the tick');

  // Sold in the moment it is chosen: the follow-up names it and does not save it.
  await openBrowser();
  await box.click();
  await choose().evaluate((node) => { window.followupsPreview.sell('N-102'); node.click(); });
  await sheet.waitFor({ state: 'detached' });
  const card = page.locator('.fu-booking');
  if (/N-102/.test(await card.textContent())) {
    await card.getByText(ar ? /N-102 مباعة/ : /N-102 is sold/).first().waitFor({ timeout: 10000 }).catch(() => { throw new Error(`${label}: the follow-up does not say the chosen unit is sold`); });
    if (await card.getByRole('button', { name: ar ? 'حفظ الاختيار' : 'Save selection' }).getAttribute('aria-disabled') !== 'true') throw new Error(`${label}: the follow-up can save a sold unit`);
  }

  await open(page, origin, width, q(lang));
  await page.getByRole('button', { name: ar ? 'المواعيد والزيارات' : 'Appointments & visits' }).last().click();
  await page.getByRole('button', { name: ar ? 'حجز موعد' : 'Book an appointment' }).last().click();
  const form = page.locator('.standard-overlay__surface');
  await form.locator('[data-picker-trigger]').filter({ hasText: ar ? /مشروع/ : /Project/i }).first().click();
  await openUnits();
  await box.click();
  await choose().click();
  await sheet.waitFor({ state: 'detached' });
  const trigger = form.locator('[data-picker-trigger]').filter({ hasText: 'N-102' });
  await trigger.waitFor();
  await sell();
  await trigger.waitFor({ state: 'detached', timeout: 10000 }).catch(() => { throw new Error(`${label}: a sold unit stays in the appointment`); });
  if (!/N-102/.test(await form.textContent())) throw new Error(`${label}: the appointment does not say which unit was sold`);

  // The news never comes: the read just before the save finds it (Sales review, 13 Dec 2026).
  const toAppointment = async () => {
    await open(page, origin, width, q(lang));
    await page.getByRole('button', { name: ar ? 'المواعيد والزيارات' : 'Appointments & visits' }).last().click();
    await page.getByRole('button', { name: ar ? 'حجز موعد' : 'Book an appointment' }).last().click();
    await form.locator('[data-picker-trigger]').filter({ hasText: ar ? /مشروع/ : /Project/i }).first().click();
    await openUnits();
    await box.click();
    await choose().click();
    await sheet.waitFor({ state: 'detached' });
    await trigger.waitFor();
    await form.locator('.standard-date-time-picker [data-picker-trigger]').click();
    await page.getByRole('button', { name: ar ? /^غداً/ : /^Tomorrow/ }).first().click();
    await page.locator('button[aria-pressed]').filter({ hasText: /^10:00/ }).first().click();
    await page.getByRole('button', { name: ar ? /^تأكيد/ : /^Confirm/ }).click();
  };
  const saveIt = form.getByRole('button', { name: ar ? 'حفظ الموعد' : 'Save appointment' });
  const saves = () => preview(page, () => window.followupsPreview.asked.saves.filter((data) => data.appointment_date));
  for (const news of ['lost', 'unread', 'none']) {
    await toAppointment();
    if (news !== 'none') await preview(page, () => window.followupsPreview.sellUnheard('N-102'));
    if (news === 'unread') await preview(page, () => window.followupsPreview.failUnitReads());
    await saveIt.click();
    if (news === 'lost') {
      await trigger.waitFor({ state: 'detached', timeout: 10000 }).catch(() => { throw new Error(`${label}: the save does not stop for a unit sold without news`); });
      if (!(ar ? /N-102 بيعت بعد اختيارها/ : /N-102 was sold after you chose it/).test(await form.textContent())) throw new Error(`${label}: the stopped save does not say why`);
      if ((await saves()).length) throw new Error(`${label}: the appointment was saved with a sold unit`);
      if (process.env.SOLD_SHOT) await page.screenshot({ path: `${process.env.SOLD_SHOT}/stopped-${lang}-${width}.png` });
      await saveIt.click();
    }
    await form.waitFor({ state: 'detached' });
    const saved = await saves();
    const want = news === 'lost' ? 0 : 1;
    if (saved.length !== 1 || (saved[0].units ?? []).length !== want) throw new Error(`${label}: news ${news}: saved ${JSON.stringify(saved.map((data) => data.units))}`);
    if (await preview(page, () => window.followupsPreview.unitReads()) !== 1) throw new Error(`${label}: news ${news}: the units were not read once before the save`);
  }

  // The follow-up's «save selection» asks the same.
  await openBrowser();
  await box.click();
  await choose().click();
  await sheet.waitFor({ state: 'detached' });
  await preview(page, () => window.followupsPreview.sellUnheard('N-102'));
  const before = await preview(page, () => window.followupsPreview.asked.saves.length);
  await card.getByRole('button', { name: ar ? 'حفظ الاختيار' : 'Save selection' }).click();
  await card.getByText(ar ? /N-102 بيعت بعد اختيارها/ : /N-102 was sold after you chose it/).waitFor({ timeout: 10000 }).catch(() => { throw new Error(`${label}: the follow-up saved, or does not say the unit was sold`); });
  if (await preview(page, () => window.followupsPreview.asked.saves.length) !== before) throw new Error(`${label}: the follow-up saved a sold unit`);
}

/**
 * The projects map (Sales review, point 14), on Google's stand-in and on Esri's: a pin's card opens above or below it and
 * inside the map, at its full size; the pin under the mouse comes before its neighbours; the card stays open on the way to
 * it; a click keeps it; Escape closes the card and not the window. A tap on a phone.
 */
async function checkProjectMap(page, origin, width, lang, service) {
  const ar = lang === 'ar';
  const label = `followups-project-map-${service}-${width}-${lang}`;
  const expect = (good, what) => { if (!good) throw new Error(`${label}: ${what}`); };
  await open(page, origin, width, q(lang, `projects=many${service === 'google' ? '' : '&map=esri'}`));
  await page.locator('[data-mode="task"] h1').waitFor();
  await page.getByRole('button', { name: ar ? 'تصفح المشاريع والوحدات' : 'Browse projects & units', exact: true }).click();
  const sheet = page.getByRole('dialog').first();
  const listed = sheet.locator('[data-project]').filter({ hasText: 'مساكن الشرق' });
  // The photo and the name open the project too; "Details" stays the one button for it.
  for (const part of ['img', 'h3 span']) {
    await listed.locator(part).first().click();
    await sheet.locator('.project-card--open').waitFor();
    await sheet.getByRole('button', { name: ar ? 'رجوع للقائمة' : 'Back to the list', exact: true }).click();
    await listed.waitFor();
  }
  expect((await listed.textContent()).includes(ar ? 'وحدات تناسب العميل: 2' : 'Units that suit the client: 2'), 'the card does not count the units that suit the client');
  await sheet.getByRole('button', { name: ar ? 'خريطة' : 'Map', exact: true }).click();
  await page.locator('.place-pin').first().waitFor();
  // Esri refused: the map is Google's, with the same pins.
  await page.locator(`[data-map="${service === 'esri' ? 'esri' : 'google'}"]`).waitFor();
  await page.locator('.place-name').first().waitFor();
  await mapAtRest(page);
  const card = page.locator('[data-pin-card]');
  const pinned = (name) => page.locator('.place-pin:not(.place-pin--group) button').filter({ hasText: new RegExp(`^${name} ·`) });
  // Where a pin's own name can be pointed at, past the names over it.
  const pin = async (name) => {
    const at = await pinned(name).evaluate((el) => {
      const box = el.getBoundingClientRect();
      for (let y = box.top + 2; y < box.bottom - 1; y += 1) for (let x = box.left + 2; x < box.right - 1; x += 1) if (el.contains(document.elementFromPoint(x, y))) return { x, y };
      return null;
    });
    expect(at, `the pin ${name} cannot be pointed at`);
    return at;
  };
  const opened = async (name) => {
    await page.locator(`[data-pin-card][aria-label^="${name} ·"]`).waitFor();
    await page.waitForFunction(() => {
      const map = document.querySelector('.places-map__area').getBoundingClientRect(), box = document.querySelector('[data-pin-card]')?.getBoundingClientRect(), body = document.querySelector('.pin-card__scroll');
      return box && box.width > 200 && box.left >= map.left && box.right <= map.right + 1 && box.top >= map.top && box.bottom <= map.bottom + 1 && body.scrollHeight <= body.clientHeight + 1;
    });
  };
  // Three places on one spot are one pin with the first one's name and «+2».
  expect(/ \+2$/.test(await page.locator('.place-pin--group button').textContent()), 'places on one spot are not gathered');
  const at = await pin('مساكن الشرق');
  if (isPhone(width)) {
    await page.mouse.click(at.x, at.y);
    await opened('مساكن الشرق');
    await page.waitForFunction(() => {
      const box = (selector) => document.querySelector(selector).getBoundingClientRect();
      return box('.place-pin--open button').top >= box('.places-map__full').bottom - 1 && box('.place-pin--open button').bottom <= box('[data-pin-card]').top + 1;
    });
  } else {
    const away = async () => { await page.mouse.move(width / 2, 5); await card.waitFor({ state: 'detached' }); };
    const where = () => page.locator('.place-pin button').evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().left)).join(' '));
    const before = await where();
    for (const name of service === 'google' ? ['دار الياسمين - المرحلة الثانية', 'حي الغرب', 'تلال الجنوب', 'قمة الشمال'] : ['تلال الجنوب', 'قمة الشمال']) {
      const spot = await pin(name);
      await page.mouse.move(spot.x, spot.y);
      await opened(name);
      await away();
    }
    expect(await where() === before, 'the map moves on hover');
    if (service === 'google') {
      // A press on the gathered pin comes nearer until each stands for itself, the hovered one before its neighbours.
      await page.locator('.place-pin--group button').click();
      await page.locator('.place-pin--group').waitFor({ state: 'detached' });
      await mapAtRest(page);
      for (const name of ['واحة الربيع', 'واحة الربيع 2', 'بيوت الندى']) {
        const spot = await pin(name);
        await page.mouse.move(spot.x, spot.y);
        await opened(name);
        await away();
      }
      await sheet.getByRole('button', { name: ar ? 'قائمة' : 'List', exact: true }).click();
      await sheet.getByRole('button', { name: ar ? 'خريطة' : 'Map', exact: true }).click();
      await page.locator('.place-name').first().waitFor();
      await mapAtRest(page);
      Object.assign(at, await pin('مساكن الشرق'));
    }
    await page.mouse.move(at.x, at.y);
    await opened('مساكن الشرق');
    const box = await card.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + 80);
    // Longer than the time a left card takes to close.
    await page.waitForTimeout(700);
    expect(await card.count() === 1, 'the card closes on the way to it');
    await away();
    await page.mouse.click(at.x, at.y);
    await opened('مساكن الشرق');
    await page.mouse.move(width / 2, 5);
    await page.waitForTimeout(700);
    expect(await card.count() === 1, 'a click does not keep the card open');
    await page.keyboard.press('Escape');
    await card.waitFor({ state: 'detached' });
    expect(await sheet.count() === 1, 'Escape closes the window with the card');
    await pinned('مساكن الشرق').focus();
    await page.keyboard.press('Enter');
    await opened('مساكن الشرق');
  }
  const send = { name: ar ? 'إرسال للعميل' : 'Send to client', exact: true };
  expect(await card.getByRole('button', send).isEnabled(), 'a project with a message cannot be sent');
  await card.getByRole('button', send).click();
  const sending = page.getByRole('dialog').nth(1);
  await sending.waitFor();
  await page.keyboard.press('Escape');
  await sending.waitFor({ state: 'detached' });
  expect(await card.count() === 1, 'closing the send window closes the card');
  if (lang === 'ar') await card.getByRole('button', { name: 'التفاصيل', exact: true }).click();
  else await card.locator('h3 span').click();
  await sheet.locator('.project-card--open').waitFor();
}

/**
 * Places from the Red Sea to the Gulf (live fault, 13 Dec 2026: all projects in one pin, and a press on it did nothing).
 * Google answers late: the first view still shows the cities apart, and each press on a gathered pin comes nearer.
 */
async function checkWideMap(page, origin, width, lang, service) {
  const ar = lang === 'ar';
  const label = `followups-wide-map-${service}-${width}-${lang}`;
  await open(page, origin, width, q(lang, `projects=wide${service === 'google' ? '' : '&map=esri'}`));
  await page.locator('[data-mode="task"] h1').waitFor();
  await page.getByRole('button', { name: ar ? 'تصفح المشاريع والوحدات' : 'Browse projects & units', exact: true }).click();
  await page.getByRole('dialog').first().getByRole('button', { name: ar ? 'خريطة' : 'Map', exact: true }).click();
  const pins = () => page.locator('.place-pin button').evaluateAll((all) => all.map((el) => ({ text: el.textContent, x: Math.round(el.getBoundingClientRect().left) })));
  await page.locator('.place-pin').first().waitFor();
  await mapAtRest(page);
  const first = await pins();
  const far = Math.max(...first.map((pin) => pin.x)) - Math.min(...first.map((pin) => pin.x));
  // The coast, Madinah, Riyadh and the Gulf each have a pin; on a phone Qassim's name has no room of its own.
  if (first.length < (isPhone(width) ? 4 : 5) || far < width / 4) throw new Error(`${label}: the first view shows ${first.length} pins, ${far} px apart: ${first.map((pin) => pin.text).join(' | ')}`);
  // No name hides another: what two of them share is at most a third of the smaller one, or a thin edge.
  const hidden = await page.locator('.place-pin button').evaluateAll((all) => {
    const boxes = all.map((el) => ({ text: el.textContent, box: el.getBoundingClientRect() }));
    return boxes.flatMap((one, i) => boxes.slice(i + 1).filter((two) => {
      const across = Math.min(one.box.right, two.box.right) - Math.max(one.box.left, two.box.left), down = Math.min(one.box.bottom, two.box.bottom) - Math.max(one.box.top, two.box.top);
      return down > 6 && across > Math.min(one.box.width, two.box.width) / 3;
    }).map((two) => `${one.text} / ${two.text}`));
  });
  if (hidden.length) throw new Error(`${label}: names cover each other: ${hidden.join(' | ')}`);
  const cut = await page.evaluate(() => { const map = document.querySelector('.places-map__area').getBoundingClientRect(); return [...document.querySelectorAll('.place-pin button')].filter((el) => { const box = el.getBoundingClientRect(); return box.left < map.left || box.right > map.right; }).map((el) => el.textContent); });
  if (cut.length) throw new Error(`${label}: names run out of the map: ${cut.join(' | ')}`);
  for (let press = 1; await page.locator('.place-pin--group').count(); press += 1) {
    if (press > 8) throw new Error(`${label}: pressing a gathered pin never parts its places`);
    const before = JSON.stringify(await pins());
    const held = 1 + Number(/ \+(\d+)$/.exec(await page.locator('.place-pin--group button').first().textContent())?.[1] ?? 0);
    await page.locator('.place-pin--group button').first().evaluate((node) => node.click());
    await page.waitForFunction((was) => JSON.stringify([...document.querySelectorAll('.place-pin button')].map((el) => ({ text: el.textContent, x: Math.round(el.getBoundingClientRect().left) }))) !== was, before, { timeout: 5000 }).catch(() => { throw new Error(`${label}: a press on a gathered pin does nothing`); });
    await mapAtRest(page);
    // Every place of the pressed pin is still on the map, alone or gathered again.
    if (press === 1) {
      const on = await page.evaluate(() => { const map = document.querySelector('.places-map__area').getBoundingClientRect(); return [...document.querySelectorAll('.place-pin button')].filter((el) => { const box = el.getBoundingClientRect(); return box.right > map.left && box.left < map.right && box.bottom > map.top && box.top < map.bottom; }).reduce((sum, el) => sum + 1 + Number(/ \+(\d+)$/.exec(el.textContent)?.[1] ?? 0), 0); });
      if (on < held) throw new Error(`${label}: the pressed pin held ${held} places, ${on} are on the map after it`);
    }
  }
}

/** A refused completion is said in a banner in view; preferences save on their own; the appointment sheet. */
async function checkFailuresAndForms(page, origin, width, lang) {
  const t = T[lang];
  const label = `followups-forms-${width}-${lang}`;
  await open(page, origin, width, q(lang, 'save=fail'));
  await page.locator('[data-mode="task"] h1').waitFor();
  await page.getByRole('group', { name: lang === 'ar' ? 'نتيجة المكالمة' : 'Call result' }).getByRole('button', { name: t.noAnswer, exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('button[data-tone="main"]')?.disabled);
  await page.locator('button[data-tone="main"]').click();
  const banner = page.locator('[data-failure-in-view] .standard-failure-banner');
  await banner.waitFor();
  await settle(page, label);
  if (!await inView(banner)) throw new Error(`${label}: the refused completion's banner is not in view (C3)`);
  if (await page.locator('[data-destination]').count()) throw new Error(`${label}: a refused completion left the page`);
  if (!await page.evaluate(() => !!document.activeElement?.closest('[data-failure-in-view]'))) throw new Error(`${label}: the banner did not take focus`);
  // BW-1: retrying the completion while it is still refused keeps a banner in view.
  const savesBefore = await page.evaluate(() => window.followupsPreview.asked.saves.length);
  await banner.getByRole('button', { name: t.retry, exact: true }).click();
  await page.waitForFunction((n) => window.followupsPreview.asked.saves.length > n, savesBefore);
  await page.locator('[data-failure-in-view] .standard-failure-banner').waitFor();
  await settle(page, `${label}-retry`);
  if (!await inView(page.locator('[data-failure-in-view] .standard-failure-banner'))) throw new Error(`${label}: the banner left after a completion retry refused again`);

  // Preferences open inline and a choice is saved on its own, with no save button.
  await open(page, origin, width, q(lang));
  await page.locator('[data-mode="task"] h1').waitFor();
  await page.getByRole('button', { name: t.prefs, exact: true }).click();
  const area = page.getByRole('radiogroup', { name: lang === 'ar' ? 'المنطقة في الرياض' : 'Area in Riyadh' });
  await area.waitFor();
  const east = area.getByRole('radio').nth(2);
  await east.click();
  await page.waitForFunction((clientId) => window.followupsPreview.asked.saves.some((d) => d.client_name && JSON.stringify(d.location ?? '').includes('east')), CLIENT, { timeout: 10000 });
  await page.locator('[data-pref-save="saved"]').waitFor();

  // UI-FU-1 / BW-2: no corner button over an old dialog (the full client form); it comes back when the form closes.
  if (!await page.getByRole('button', { name: t.viewClient }).isVisible()) throw new Error(`${label}: no «${t.viewClient}» in the header`);
  await page.getByRole('button', { name: t.editFull }).click();
  await page.locator('.modal-overlay').first().waitFor();
  await page.waitForFunction(() => !document.querySelector('.fu-corner'));
  await page.keyboard.press('Escape');
  if (await page.locator('.modal-overlay').count()) await page.locator('.modal-overlay').first().click({ position: { x: 2, y: 2 } });
  await page.locator('.modal-overlay').first().waitFor({ state: 'detached' });
  await page.locator('.fu-corner').waitFor();
  if (await page.locator('.fu-corner').evaluate((el) => Number(getComputedStyle(el).zIndex)) >= 50) throw new Error(`${label}: the corner button sits above the dialogs' tier`);
  // The corner button opens a short sheet; «حجز موعد» opens the appointment form with its main button and reason.
  await page.getByRole('button', { name: t.corner }).click();
  const sheet = page.getByRole('dialog');
  await sheet.waitFor();
  await checkBasics(page, `${label}-corner`, width, 0, { scope: '[role="dialog"]' });
  await sheet.getByRole('button', { name: t.book }).click();
  const form = page.getByRole('dialog', { name: t.book });
  await form.waitFor();
  await checkBasics(page, `${label}-appointment`, width, 1, { scope: '[role="dialog"]' });
  const save = form.locator('button[data-tone="main"]');
  if ((await save.textContent()).trim() !== t.saveAppt || !await save.isDisabled()) throw new Error(`${label}: the appointment form's main button is not a disabled «${t.saveAppt}»`);
  // W7: the disabled save says what is missing (the project, or the date and time when the booking selection seeded it).
  const reason = (await form.locator('.standard-button__reason').first().textContent())?.trim();
  if (!reason || !(reason === t.pickProject || reason === t.pickDate)) throw new Error(`${label}: the appointment form does not say what is missing (${reason})`);
  await form.getByRole('button', { name: t.cancel, exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });
}

/** Who called, the WhatsApp send phase, the recovery card and a read-only task. */
async function checkTaskKinds(page, origin, width, lang) {
  const t = T[lang];
  const label = `followups-kinds-${width}-${lang}`;
  await open(page, origin, width, q(lang, 'task=incoming'));
  await page.locator('[data-mode="classify"] h1').waitFor();
  await checkBasics(page, `${label}-incoming`, width, 1);
  if (!(await page.locator('h1').textContent()).includes('050 000 0303')) throw new Error(`${label}: a new number is not named by its number`);
  // UI-FU-2: the number keeps its groups in order inside the right-to-left title.
  if (await page.locator('h1 bdi').count() !== 1) throw new Error(`${label}: the number in the title is not isolated`);
  await page.getByRole('radiogroup', { name: lang === 'ar' ? 'من المتصل؟' : 'Who called?' }).getByRole('radio', { name: t.supplier }).click();
  await page.locator('button[data-tone="main"]').click();
  const banner = page.locator('[data-failure-in-view] .standard-failure-banner');
  await banner.waitFor();
  await settle(page, label);
  if (!await inView(banner)) throw new Error(`${label}: the refused call result is not in view`);
  if (/[a-z_]{3,}\(|supabase/i.test(await banner.textContent())) throw new Error(`${label}: the refusal shows a technical message`);
  // The task's calls are on the page.
  if (!(await page.locator('.fu-call').first().textContent()).includes(lang === 'ar' ? 'مكالمة فائتة' : 'Missed call')) throw new Error(`${label}: the missed call is not shown`);

  await open(page, origin, width, q(lang, 'task=whatsapp'));
  await page.locator('[data-mode="task"] h1').waitFor();
  await checkBasics(page, `${label}-whatsapp`, width, 1);
  if ((await page.locator('button[data-tone="main"]:visible').textContent()).trim() !== t.checkIn) throw new Error(`${label}: the WhatsApp send phase's main button is not «${t.checkIn}»`);
  if (!await page.getByTestId('suggested-message').getByRole('button', { name: t.copy }).isVisible()) throw new Error(`${label}: the suggested message cannot be copied`);

  // BW-1 / RV-FU-1: «بانتظار رد العميل» says its result in the result card, in view, in plain words, with a retry.
  const waiting = page.locator('#followup-outcome').getByRole('button', { name: new RegExp(t.waiting) });
  await waiting.click();
  const refusal = page.locator('#followup-outcome [data-failure-in-view] .standard-failure-banner');
  await refusal.waitFor();
  await settle(page, `${label}-waiting-refused`);
  if (!await inView(refusal)) throw new Error(`${label}: the refused move to waiting is not in view`);
  const refusalText = await refusal.textContent();
  if (!refusalText.includes(t.refused) || /permission denied|app_sales/i.test(refusalText)) throw new Error(`${label}: the refusal is not in plain words: ${refusalText}`);
  if (!await refusal.getByRole('button', { name: t.retry, exact: true }).isVisible()) throw new Error(`${label}: the refused move has no retry`);
  // BW-1: a retry refused again keeps a banner in view.
  await refusal.getByRole('button', { name: t.retry, exact: true }).click();
  await page.waitForFunction(() => window.followupsPreview.asked.waiting >= 2);
  await page.locator('#followup-outcome [data-failure-in-view] .standard-failure-banner').waitFor();
  await settle(page, `${label}-waiting-retry`);
  if (!await inView(page.locator('#followup-outcome [data-failure-in-view] .standard-failure-banner'))) throw new Error(`${label}: the banner left after a retry refused again`);
  // RV-FU-3: a wait already recorded changes nothing and says so; nothing is drawn as waiting.
  await open(page, origin, width, q(lang, 'task=whatsapp&waiting=none'));
  await page.locator('[data-mode="task"] h1').waitFor();
  await page.locator('#followup-outcome').getByRole('button', { name: new RegExp(t.waiting) }).click();
  const unchanged = page.locator('#followup-outcome [data-notice-in-view]');
  await unchanged.waitFor();
  if (!(await unchanged.textContent()).includes(t.unchanged) || !await inView(unchanged)) throw new Error(`${label}: «nothing changed» is not said in view`);
  if (!await page.locator('[data-whatsapp-phase="send"]').isVisible()) throw new Error(`${label}: a wait the server did not record is drawn as waiting`);
  // RV-FU-3: moved but not read back — nothing server-owned is made up; the page says it will refresh.
  await open(page, origin, width, q(lang, 'task=whatsapp&waiting=readfail'));
  await page.locator('[data-mode="task"] h1').waitFor();
  await page.locator('#followup-outcome').getByRole('button', { name: new RegExp(t.waiting) }).click();
  const saved = page.locator('#followup-outcome [data-notice-in-view]');
  await saved.waitFor();
  if (!(await saved.textContent()).includes(t.refresh)) throw new Error(`${label}: the unread move does not say the page will refresh`);
  if (!await page.locator('[data-whatsapp-phase="send"]').isVisible()) throw new Error(`${label}: a made-up waiting state was drawn`);
  await open(page, origin, width, q(lang, 'task=whatsapp&waiting=ok'));
  await page.locator('[data-mode="task"] h1').waitFor();
  await page.locator('#followup-outcome').getByRole('button', { name: new RegExp(t.waiting) }).click();
  const moved = page.locator('#followup-outcome [data-notice-in-view]');
  await moved.waitFor();
  await settle(page, `${label}-waiting-ok`);
  if (!(await moved.textContent()).includes(t.moved) || !await inView(moved)) throw new Error(`${label}: the move to waiting is not said in view`);
  await page.locator('[data-whatsapp-phase="send"]').waitFor({ state: 'detached' });

  await open(page, origin, width, q(lang, 'task=recovery'));
  await page.locator('[data-mode="task"] h1').waitFor();
  await checkBasics(page, `${label}-recovery`, width, 1);
  await page.getByRole('button', { name: t.newTime, exact: true }).click();
  await page.waitForFunction(() => document.querySelector('[role="group"] .fu-option[aria-pressed="true"]'));

  await open(page, origin, width, q(lang, 'task=done'));
  await page.locator('[data-mode="task"] h1').waitFor();
  await checkBasics(page, `${label}-done`, width, 0);
  if (await page.getByRole('button', { name: t.corner }).count()) throw new Error(`${label}: a completed task offers the corner actions`);
}

/**
 * What leaves from the finder goes from the customer's only line, or from the one the person chose (useSendLine.tsx): a
 * unit's link and its place from the unit's own page, and a project message written in «إرسال للعميل».
 */
async function checkSendingLines(page, origin, width, lang) {
  const ar = lang === 'ar';
  const t = T[lang];
  const label = `followups-sending-line-${width}-${lang}`;
  const card = () => page.locator(`[data-project="${OUR_NORTH}"]`);
  const button = (scope, name) => scope.getByRole('button', { name, exact: true });
  const unitPage = async (kind, more = '') => {
    await open(page, origin, width, q(lang, `screen=finder&lines=${kind}${more}`));
    await button(card(), t.units).click();
    await page.locator('.standard-data-list__row-open,.standard-data-list__card-open').first().click();
    const unit = page.getByRole('dialog').last();
    await button(unit, ar ? 'إرسال الموقع' : 'Send location').waitFor({ state: 'visible' });
    return unit;
  };
  const link = async (unit) => {
    await button(unit, ar ? 'إرسال رابط الوحدة للعميل' : 'Send unit link').click();
    const scope = page.locator('.modal-overlay').last();
    await button(scope, t.sendToClient).waitFor({ state: 'visible' });
    await settle(page, label);
    return { scope, send: button(scope, t.sendToClient) };
  };
  const place = async (unit) => {
    await button(unit, ar ? 'إرسال الموقع' : 'Send location').click();
    return { scope: unit, send: unit.getByRole('button', { name: ar ? /^تأكيد الإرسال إلى/ : /^Send to / }).last() };
  };
  const done = [];
  for (const kind of SEND_LINE_CASES) {
    await checkSendLine(page, { label: `${label}-unit-link`, lang, kind, width, ...await link(await unitPage(kind)) });
    await checkSendLine(page, { label: `${label}-location`, lang, kind, width, inView: false, ...await place(await unitPage(kind)) });
    done.push(kind);
  }
  // A refused place stays on its question with the line still chosen.
  const unit = await unitPage('two', '&send=fail');
  const first = await place(unit);
  await checkSendLine(page, { label: `${label}-location-refused`, lang, kind: 'two', width, inView: false, ...first, again: async () => { await page.waitForTimeout(500); return first; } });
  // A project message: the person writes it, then the same question before it goes.
  for (const kind of ['one', 'two', 'unknown', 'off', 'left']) {
    await open(page, origin, width, q(lang, `screen=finder&lines=${kind}`));
    await button(card(), t.sendToClient).click();
    await page.getByRole('button', { name: ar ? /كتابة رسالة|اكتب رسالة/ : /Write a message/ }).click();
    await page.locator('textarea:visible').first().fill('Sample project message');
    await page.getByRole('button', { name: ar ? /^التالي/ : /^Next/ }).click();
    const scope = page.getByRole('dialog').filter({ has: page.locator('form') });
    await scope.waitFor({ state: 'visible' });
    const send = button(scope, ar ? 'إرسال' : 'Send');
    if (kind === 'one') {
      // The one line is chosen, and may be changed: a new conversation can start on any of ours.
      const on = scope.locator('[data-send-line] [aria-checked="true"]');
      if (!(await on.textContent()).includes('0122')) throw new Error(`${label}-project-one: the customer's line is not the one chosen`);
      await send.evaluate((b) => { b.click(); b.click(); });
      await page.waitForFunction(() => window.__sent.length > 0);
      await page.waitForTimeout(400);
      const from = await page.evaluate(() => window.__sent.map((m) => m.deviceId).join());
      if (from !== 'app_second') throw new Error(`${label}-project-one: sent from ${from}`);
    } else await checkSendLine(page, { label: `${label}-project`, lang, kind, width, scope, send });
  }
  return done.join(', ');
}

/** The follow-up's project finder: presented, the result, «تم» to the follow-up, and its other answers. */
async function checkFinder(page, origin, width, lang) {
  const t = T[lang];
  const label = `followups-finder-${width}-${lang}`;
  await open(page, origin, width, q(lang, 'screen=finder'));
  await page.locator('[data-project]').first().waitFor();
  await page.waitForFunction(() => document.activeElement?.hasAttribute('data-finder-title'));
  await checkBasics(page, label, width, 1);
  if ((await page.locator('button[data-tone="main"]:visible').textContent()).trim() !== t.done) throw new Error(`${label}: the main button is not «${t.done}»`);
  const card = page.locator(`[data-project="${OUR_NORTH}"]`);
  // Parity C5 (RV-FU-4): the preferences circle stays reachable above the units window.
  await card.getByRole('button', { name: t.units, exact: true }).click();
  await page.locator('[data-units-window]').waitFor({ state: 'attached' });
  const circle = page.getByRole('button', { name: new RegExp(t.prefsCircle) });
  await circle.waitFor();
  const onTop = await circle.evaluate((el) => { const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!hit && el.contains(hit); });
  if (!onTop) throw new Error(`${label}: the preferences circle is under the units window`);
  // Closed by tapping outside it (Escape here also reaches the finder's own leave guard, as it did before).
  await page.locator('.modal-overlay').first().click({ position: { x: 2, y: 2 } });
  await page.locator('[data-units-window]').waitFor({ state: 'detached' });
  await card.getByRole('button', { name: t.presented }).click();
  await page.waitForFunction((projectId) => window.followupsPreview.records('client_property_options').some((r) => r.data.source_id === projectId && r.data.status === 'presented'), OUR_NORTH);
  const result = card.getByRole('radiogroup');
  await result.waitFor();
  await result.getByRole('radio', { name: t.interested, exact: true }).click();
  await page.waitForFunction((projectId) => window.followupsPreview.records('client_property_options').some((r) => r.data.source_id === projectId && r.data.status === 'interested'), OUR_NORTH);
  const notice = card.locator('[data-notice-in-view]');
  await notice.waitFor();
  await settle(page, `${label}-notice`);
  if (!await inView(notice)) throw new Error(`${label}: the result message is not where the person works`);
  await checkBasics(page, `${label}-presented`, width, 1);
  // List / map choice stays at the top.
  if (!await page.getByRole('radiogroup', { name: lang === 'ar' ? 'طريقة عرض النتائج' : 'How to show the results' }).isVisible()) throw new Error(`${label}: no list/map choice`);
  await page.locator('button[data-tone="main"]').click();
  await page.locator('[data-mode="task"] h1').waitFor();
  if (!new URL(page.url()).pathname.endsWith(`/model/followups/${BOOKING}`)) throw new Error(`${label}: «${t.done}» opened ${page.url()}`);

  for (const kind of ['empty', 'needs', 'failed', 'timeout']) {
    await open(page, origin, width, q(lang, `screen=finder&finder=${kind}`));
    await page.locator(kind === 'failed' ? '.standard-failure-banner' : '.standard-state--empty').waitFor();
    await checkBasics(page, `${label}-${kind}`, width, 1);
    if (kind === 'failed' && !await page.getByRole('button', { name: t.retry, exact: true }).isVisible()) throw new Error(`${label}-failed: no retry`);
  }
}

const STATES = { loading: 0, empty: 1, failed: 0, 'no-access': 0 };

async function checkStatus(page, origin, width, lang, status) {
  const label = `followups-${width}-${lang}-${status}`;
  await open(page, origin, width, q(lang, `status=${status}`));
  if (status === 'loading') await page.locator('.standard-loading[data-shown]').waitFor({ state: 'visible' });
  else if (status === 'empty') await page.locator('.standard-state--empty').waitFor({ state: 'visible' });
  else if (status === 'failed') {
    await page.locator('.standard-failure-banner').waitFor({ state: 'visible' });
    if (!await page.getByRole('button', { name: T[lang].retry, exact: true }).isVisible()) throw new Error(`${label}: no retry`);
  } else await page.locator('.standard-state--no-access').waitFor({ state: 'visible' });
  return checkBasics(page, label, width, STATES[status]);
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED follow-ups rendered checks: no installed Chromium or Edge browser found';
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
    const outside = [];
    // FOLLOWUPS_WIDTHS=1366 / FOLLOWUPS_LANGS=en narrow a run to one pass (to chase one case).
    const widths = process.env.FOLLOWUPS_WIDTHS ? process.env.FOLLOWUPS_WIDTHS.split(',').map(Number) : [PHONE_WIDTH, 1366];
    const langs = process.env.FOLLOWUPS_LANGS ? process.env.FOLLOWUPS_LANGS.split(',') : ['ar', 'en'];
    if (process.env.FOLLOWUPS_TRACE) browser.on('disconnected', () => console.log('TRACE browser disconnected'));

    /**
     * A fresh browser context and page for each pass. One page used to serve all four passes (about a hundred full
     * loads of the unbundled dev app); the failed proof runs all broke in the fourth pass, with a goto that never
     * rendered or "Target page … closed", which is the page's renderer giving out. Each pass now starts clean.
     */
    async function freshPage() {
      // Reduced motion and DESIGN_CPU_THROTTLE come from the shared openSteadyPage; checkBasics settles before measuring.
      const { context, page } = await openSteadyPage(browser);
      // Vite's live-reload socket is replaced by an inert one before any script runs, so Vite's client can never
      // reload the page in the middle of a step (it does when its socket drops or the server asks). The preview
      // needs no live reload: each step loads the page itself.
      await page.addInitScript(() => {
        class InertSocket {
          static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
          CONNECTING = 0; OPEN = 1; CLOSING = 2; CLOSED = 3;
          readyState = 0;
          constructor(url) { this.url = String(url); }
          addEventListener() {}
          removeEventListener() {}
          send() {}
          close() {}
        }
        window.WebSocket = InertSocket;
      });
      // A slowed CPU (DESIGN_CPU_THROTTLE) needs more time per condition; every wait still waits on a condition.
      page.setDefaultTimeout(60000);
      // The map's script is answered here by a stand-in (fakeGoogleMaps.js), so no check asks Google or Esri for anything.
      await page.route('https://*.arcgis.com/**', (route) => (esri.refuse ? route.fulfill({ status: 403, body: '' }) : route.fulfill({ json: ESRI_STYLE })));
      await page.route(MAPS_SCRIPT, (route) => route.fulfill({ contentType: 'text/javascript', body: FAKE_MAPS }));
      page.on('crash', () => console.log('note: the page crashed'));
      page.on('request', (request) => {
        const target = new URL(request.url());
        if (!['http:', 'https:'].includes(target.protocol) || target.href.startsWith(MAPS_SCRIPT.slice(0, -1)) || target.hostname.endsWith('.arcgis.com')) return;
        // The matcher's shared code lives in api/_lib and Vite serves it to the browser as a module (a .ts file
        // from this dev server), not as an API call.
        if (target.origin === server.origin && /^\/api\/_lib\/[\w/.-]+\.ts$/.test(target.pathname)) return;
        if (target.origin !== server.origin || target.pathname.startsWith('/api/') || target.pathname.startsWith('/rest/')) outside.push(request.url());
      });
      if (process.env.FOLLOWUPS_TRACE) {
        page.on('dialog', (d) => console.log(`TRACE dialog ${d.type()} ${d.message()}`));
        page.on('framenavigated', (f) => { if (f === page.mainFrame()) console.log(`TRACE nav ${f.url()}`); });
        page.on('pageerror', (e) => console.log(`TRACE pageerror ${e.message}`));
        page.on('requestfailed', (r) => { if (!r.url().includes('/api/')) console.log(`TRACE requestfailed ${r.url().slice(0, 120)} ${r.failure()?.errorText}`); });
        page.on('console', (m) => { if (m.type() === 'error') console.log(`TRACE console ${m.text().slice(0, 200)}`); });
      }
      return { context, page };
    }

    for (const width of widths) {
      for (const lang of langs) {
        const { context, page } = await freshPage();
        try {
        console.log(`ok followups-booking-${width}-${lang}: ${await checkBooking(page, server.origin, width, lang)}; focus, order, late words, history sheet, result, completion replaces its entry, back`);
        await checkFailuresAndForms(page, server.origin, width, lang);
        console.log(`ok followups-forms-${width}-${lang}: refused completion in view, preferences autosave, corner sheet, appointment form`);
        await checkTaskKinds(page, server.origin, width, lang);
        console.log(`ok followups-kinds-${width}-${lang}: who called with a refusal, WhatsApp send phase, recovery card, read-only task`);
        await checkProjectOrder(page, server.origin, width, lang);
        // A tablet beside the side menu too: the narrowest table.
        for (const at of isPhone(width) ? [width] : [width, 820]) await checkUnitNames(page, server.origin, at, lang);
        console.log(`ok followups-project-order-${width}-${lang}: units that suit first, then the others, then payment plans; one tick from each part; no preferences`);
        await checkSoldMeanwhile(page, server.origin, width, lang);
        console.log(`ok followups-sold-meanwhile-${width}-${lang}: a unit sold after it was ticked leaves the choice, the follow-up and the appointment`);
        for (const service of ['google', 'esri', 'esri-refused']) {
          esri.refuse = service === 'esri-refused';
          await checkProjectMap(page, server.origin, width, lang, service);
          console.log(`ok followups-project-map-${service}-${width}-${lang}: the card opens by its pin, whole and inside the map; overlapping names; stays while used; the map still; send window and details`);
        }
        esri.refuse = false;
        for (const service of ['google', 'esri']) await checkWideMap(page, server.origin, width, lang, service);
        console.log(`ok followups-wide-map-${width}-${lang}: far places apart in the first view; a press on a gathered pin always comes nearer`);
        for (const at of isPhone(width) ? [...new Set([360, width])] : [width, 820]) console.log(`ok followups-sending-line-${at}-${lang}: a unit's link, its place and a project message leave from the right line: ${await checkSendingLines(page, server.origin, at, lang)}; a double press sends once; a refused send keeps the choice`);
        await checkFinder(page, server.origin, width, lang);
        console.log(`ok followups-finder-${width}-${lang}: presented and result, message in place, «تم» to the follow-up, empty/needs/failed/timeout`);
        for (const status of Object.keys(STATES)) console.log(`ok followups-${width}-${lang}-${status}: ${await checkStatus(page, server.origin, width, lang, status)}`);
        } finally {
          await context.close();
        }
      }
    }
    if (outside.length) throw new Error(`requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
    console.log('ok followups preview: no request to another origin, /api or /rest');
    console.log('Follow-ups rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(`FAIL follow-ups rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
