#!/usr/bin/env node
/**
 * Rendered check of the app shell on the standard frame (UI-SI-01..04, 08, 09, 11, 15; SPEC F2, F3, P6, B2.4, B3.2,
 * A1, A4, F7) on design-standard-shell-preview.html: the real Header, Sidebar and the shared workspace section bar
 * (WorkspaceFrame) with each workspace's real section list. Starts its own Vite on a free port bound to 127.0.0.1 (or
 * uses DESIGN_PREVIEW_URL) and checks, at 390×844 (DESIGN_PHONE_WIDTH tries a narrower phone) and 1366×900, in
 * Arabic and English:
 *   - one h1 per screen, 28 px on a computer and 24 on a phone; the shell draws none on a page on the standard and
 *     shows a 14 px breadcrumb instead on a computer; an older page keeps its title in the bar;
 *   - the phone bar is 56 px with the menu (or back, on a record page, named for where it goes) and at most two icons;
 *     sign out and language are not in it but in the account sheet, which works;
 *   - the section bar never scrolls sideways: on a computer ONE row of names, the rest in «المزيد» only when the next
 *     one would not fit (P13.F2; it used to show every tab, wrapping); at most three plus «المزيد» on a phone; the open
 *     one always shown and marked, a sand fill on a computer too (never an underline), and in the last visible slot
 *     when it comes later in the order; «المزيد» opens the rest and a pick opens that section and takes that slot;
 *   - at 1366 × 900 the frame above a workspace page is at most 170 px (P13.F1): the 56 px top bar, the section bar
 *     flush under it, 8 px, the page header and 16 px; with the sections in the side menu no row is left, the page
 *     goes up 40 px and Sales' tools move into the top bar; and on the real HR, Finance, Procurement and Legal pages
 *     (their own previews), where a page that does not meet it yet keeps exactly its recorded shortfall (REAL_F1_DEBT);
 *   - at 320, 350 and 360 px a long Sales section opened from «المزيد» sits beside «عملي», never alone (ST-BW-6);
 *   - at 320 px Finance's «Exports & reconcile» open keeps every name on two lines at most and the bar at 44 px
 *     (SP-UI-1), with «اليوم» still on screen beside it (SP-BW-2);
 *   - at 320 and 350 px as well, whatever DESIGN_PHONE_WIDTH is, every workspace bar stays inside the screen with
 *     nothing cut and 44×44 taps, and the page never scrolls sideways (DS-SHELL-350);
 *   - every control in the bar and the section bar is at least 44×44 on a phone and 40 px tall on a computer; text
 *     contrast is at least 4.5:1 (3:1 at 24 px); nothing in them is cut off; the page never scrolls sideways;
 *   - the Sales simple view says when it leaves a section out and offers the full view (UI-SI-11);
 *   - the records list and record form (real pages) and a follow-up are on the frame: the breadcrumb names the model's
 *     list › the record (Sales › My Work › the client for a follow-up), the record's h1 is its own name, never "Edit
 *     Record", the page draws no back or breadcrumb of its own, and the bar's back and breadcrumb go through the
 *     form's unsaved-changes question (DB-UI-2, DB-RV-2, DB-BW-3); the new-client form has one breadcrumb (DB-UI-3);
 *   - Property management's Today (the real page): one title, no eyebrow or second heading, standard chips, no copper
 *     text and nothing under 13 px, and each card's section link a quiet button 40/44 px tall (DB-UI-1, DB-UI-6);
 *   - on a tablet beside the side menu (768 and 820) the top bar stays 56 px, the place's name keeps one line and is never
 *     covered, and the person and the profile preview are icons of 40 px that keep their full accessible name;
 *   - on a phone the side menu casts its shadow only while it is open, never as a grey strip on the page;
 *   - no request leaves the preview, and the page throws no error.
 * Exits 1 on failure.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const previewPath = '/design-standard-shell-preview.html';
const previewSource = '/src/dev/screens/shell/preview.tsx';
const PHONE_WIDTH = Number(process.env.DESIGN_PHONE_WIDTH || 390);
const SIZES = [[PHONE_WIDTH, 844], [1366, 900]];
const LANGS = ['ar', 'en'];
const TIMEOUT = 15000;

/** Each place in the preview: whether its page draws its own title (framed) and how many sections its bar has. */
const SCREENS = [
  // Sales lost «المسارات الآلية» and «الرسائل الجماعية» from its bar on main (6ec1f3c3), then «الوسطاء» and «العمولات»
  // to the Brokers workspace (owner, 2026-11-17): 7 sections.
  { screen: 'sales', framed: true, tabs: 7, active: 'clients' },
  // The Brokers workspace: its six sections on the shared bar.
  { screen: 'brokers', framed: true, tabs: 6, active: 'directory' },
  // The WhatsApp workspace (owner, 2026-12-15): its eight sections on the shared bar (consent and usage joined the same day).
  { screen: 'whatsapp-ws', framed: true, tabs: 8, active: 'campaigns' },
  { screen: 'simple', framed: true, tabs: 3, active: 'work-queue' },
  { screen: 'hr', framed: true, tabs: 9, active: 'today' },
  // Property management's eight places (owner, 2026-12-06): Agreements, Ejar, Papers and Import left the bar; the
  // Dashboard joined first on 8 Dec 2026, so nine.
  { screen: 'property', framed: true, tabs: 9, active: 'properties' },
  { screen: 'legal', framed: true, tabs: 8, active: 'requests' },
  { screen: 'finance', framed: true, tabs: 7, active: 'bills' },
  { screen: 'procurement', framed: true, tabs: 7, active: 'approvals' },
  { screen: 'property-today', framed: true, tabs: 9, active: 'today', today: true },
  { screen: 'client', framed: true, record: true, oneBack: true },
  // DF-RV-1: opened off its trail (from a follow-up), the client page still has exactly one back on a computer.
  { screen: 'client-elsewhere', framed: true, record: true, oneBack: true, back: { ar: 'رجوع', en: 'Back' } },
  { screen: 'new-client', framed: true, record: true, crumbs: { ar: ['المبيعات', 'العملاء', 'عميل جديد'], en: ['Sales', 'Clients', 'New client'] } },
  {
    screen: 'followup', framed: true, record: true, back: { ar: 'رجوع إلى عملي', en: 'Back to My Work' },
    crumbs: { ar: ['المبيعات', 'عملي', 'عميل تجريبي'], en: ['Sales', 'My Work', 'Sample client'] },
  },
  {
    screen: 'followup-elsewhere', framed: true, record: true, back: { ar: 'رجوع إلى المشاريع والمخزون', en: 'Back to Projects & Inventory' },
    computerBack: true, crumbs: { ar: ['المبيعات', 'عملي', 'عميل تجريبي'], en: ['Sales', 'My Work', 'Sample client'] },
  },
  { screen: 'records', framed: true, crumbs: { ar: ['عقارات تجريبية'], en: ['Sample properties'] }, page: true },
  {
    screen: 'record', framed: true, record: true, page: true, back: { ar: 'رجوع إلى عقارات تجريبية', en: 'Back to Sample properties' },
    crumbs: { ar: ['عقارات تجريبية', 'عقار تجريبي 1'], en: ['Sample properties', 'عقار تجريبي 1'] }, title: { ar: 'عقار تجريبي 1', en: 'عقار تجريبي 1' },
  },
  {
    screen: 'record-new', framed: true, record: true, page: true, back: { ar: 'رجوع إلى عقارات تجريبية', en: 'Back to Sample properties' },
    crumbs: { ar: ['عقارات تجريبية', 'إضافة إلى عقارات تجريبية'], en: ['Sample properties', 'Add to Sample properties'] },
    title: { ar: 'إضافة إلى عقارات تجريبية', en: 'Add to Sample properties' },
  },
  {
    screen: 'record-missing', framed: true, record: true, title: { ar: 'السجل', en: 'Record' },
    back: { ar: 'رجوع إلى عقارات تجريبية', en: 'Back to Sample properties' },
    crumbs: { ar: ['عقارات تجريبية'], en: ['Sample properties'] }, missing: true,
  },
  {
    screen: 'record-pending', framed: true, record: true, title: { ar: 'السجل', en: 'Record' },
    back: { ar: 'رجوع إلى عقارات تجريبية', en: 'Back to Sample properties' },
    crumbs: { ar: ['عقارات تجريبية'], en: ['Sample properties'] }, pending: true,
  },
  // D1-BW-1: a project's «مشروع جديد» and its full form are the record form on a model whose other pages are not on
  // the frame: one back (the bar's) and one h1 all the same.
  {
    screen: 'project-new', framed: true, record: true, page: true, own: { ar: ['جميع المشاريع'], en: ['All Projects'] },
    back: { ar: 'رجوع إلى جميع المشاريع', en: 'Back to All Projects' },
    crumbs: { ar: ['جميع المشاريع', 'مشروع جديد'], en: ['All Projects', 'New project'] },
    title: { ar: 'مشروع جديد', en: 'New project' },
  },
  {
    screen: 'project-edit', framed: true, record: true, page: true, own: { ar: ['جميع المشاريع'], en: ['All Projects'] },
    back: { ar: 'رجوع إلى جميع المشاريع', en: 'Back to All Projects' },
    crumbs: { ar: ['جميع المشاريع', 'مشروع تجريبي أ'], en: ['All Projects', 'مشروع تجريبي أ'] },
    title: { ar: 'مشروع تجريبي أ', en: 'مشروع تجريبي أ' },
  },
  // DF-UI-1: a 60-character record name and a back off the trail: the computer bar stays one row, the back whole, and
  // only the current crumb gives way (an ellipsis, its full name in the tooltip; the h1 shows it in full).
  {
    screen: 'project-long', framed: true, record: true, page: true, own: { ar: ['جميع المشاريع'], en: ['All Projects'] },
    back: { ar: 'رجوع إلى المشاريع والمخزون', en: 'Back to Projects & Inventory' }, computerBack: true, longName: true,
    title: { ar: 'مشروع تجريبي باسم طويل جدا للتحقق من شريط المسار - مرحلة 7', en: 'مشروع تجريبي باسم طويل جدا للتحقق من شريط المسار - مرحلة 7' },
  },
  { screen: 'inventory', framed: true },
  { screen: 'settings', framed: false },
];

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
    if (!await servesPreview(`${origin}${previewPath}`)) throw new Error('DESIGN_PREVIEW_URL does not serve the shell preview');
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
    throw new Error('Vite did not serve the shell preview within 30 seconds');
  } catch (error) {
    child.kill('SIGTERM');
    throw error;
  }
}

const outside = [];
let origin = '';

/** The phone section bar settles once three (or fewer) tabs fit; wait for that, never for a fixed time. */
async function barSettled(page) {
  await page.waitForFunction(() => {
    const list = document.querySelector('.shell-tabs__list');
    return !list || list.scrollWidth <= list.clientWidth + 1;
  }, undefined, { timeout: TIMEOUT });
}

/** DESIGN_FALLBACK_FONT=1 draws a wide fallback font everywhere, as on CI's Linux without Tajawal (as salesreports.mjs). */
const FALLBACK_FONT = process.env.DESIGN_FALLBACK_FONT === '1';
const FALLBACK_FONT_CSS = "* { font-family: 'DejaVu Sans', Verdana, sans-serif !important; letter-spacing: 0.5px }";

async function openPage(browser, width, height, query) {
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
  await page.goto(`${origin}${previewPath}?${query}`, { waitUntil: 'networkidle' });
  await page.locator('[data-ready="true"]').waitFor({ state: 'attached', timeout: TIMEOUT });
  await page.locator('.shell-bar').waitFor({ state: 'visible', timeout: TIMEOUT });
  await page.locator('main h1, .shell-bar h1').first().waitFor({ state: 'attached', timeout: TIMEOUT });
  await page.evaluate(() => document.fonts.ready);
  await barSettled(page);
  await settle(page, query);
  return { page, context, errors };
}

async function close({ context, errors }, label) {
  await context.close();
  if (errors.length) throw new Error(`${label}: page errors ${errors.slice(0, 3).join(' | ')}`);
}

/** Tap sizes of every visible control inside `selector` (B3.2). */
async function tapSizes(page, selector, phone, label) {
  const minimum = phone ? 44 : 40;
  const small = await page.evaluate(({ selector, minimum, phone }) => {
    const found = [];
    for (const scope of document.querySelectorAll(selector)) {
      for (const element of scope.querySelectorAll('button, a[href], select, [role="tab"]')) {
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        if (rect.width === 0 || rect.height === 0 || style.visibility === 'hidden') continue;
        if (rect.height + 0.5 < minimum || (phone && rect.width + 0.5 < minimum)) {
          found.push(`${element.getAttribute('aria-label') || element.textContent?.trim().slice(0, 24) || element.tagName} ${Math.round(rect.width)}x${Math.round(rect.height)}`);
        }
      }
    }
    return found;
  }, { selector, minimum, phone });
  if (small.length) throw new Error(`${label}: tap-size ${small.slice(0, 6).join(', ')}`);
}

/** Text contrast inside `selector` (A1): 4.5:1, or 3:1 from 24 px (18.66 px bold). */
async function contrast(page, selector, label) {
  const failures = await page.evaluate((selector) => {
    // Any CSS colour (rgb, oklab from Tailwind's /80 shades, …) read back as sRGB through a 1×1 canvas.
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const paint = canvas.getContext('2d', { willReadFrequently: true });
    const parse = (value) => {
      paint.clearRect(0, 0, 1, 1);
      paint.fillStyle = 'rgba(0, 0, 0, 0)';
      paint.fillStyle = value;
      paint.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data;
      return { r, g, b, a: a / 255 };
    };
    const over = (top, bottom) => ({ r: top.r * top.a + bottom.r * (1 - top.a), g: top.g * top.a + bottom.g * (1 - top.a), b: top.b * top.a + bottom.b * (1 - top.a), a: 1 });
    const luminance = ({ r, g, b }) => {
      const channel = (value) => { const n = value / 255; return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    };
    const found = [];
    for (const scope of document.querySelectorAll(selector)) {
      const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.nodeValue?.trim();
        const element = node.parentElement;
        if (!text || !element) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const rect = range.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        const style = getComputedStyle(element);
        if (style.visibility === 'hidden') continue;
        let opacity = 1;
        const layers = [];
        for (let current = element; current; current = current.parentElement) {
          opacity *= Number(getComputedStyle(current).opacity);
          layers.push(parse(getComputedStyle(current).backgroundColor));
        }
        // The page ground is cream (B1.1) under every translucent layer.
        let background = { r: 248, g: 245, b: 233, a: 1 };
        for (const layer of layers.reverse()) if (layer.a > 0) background = over(layer, background);
        const fg = parse(style.color);
        fg.a *= opacity;
        const a = luminance(over(fg, background));
        const b = luminance(background);
        const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        const size = parseFloat(style.fontSize);
        const required = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700) ? 3 : 4.5;
        if (ratio + 0.001 < required) found.push(`${text.slice(0, 30)} ${ratio.toFixed(2)}`);
      }
    }
    return found;
  }, selector);
  if (failures.length) throw new Error(`${label}: contrast ${failures.slice(0, 5).join(', ')}`);
}

/** Nothing in the bars is cut off (A4, P6.3). */
async function nothingCut(page, selector, label) {
  const cut = await page.evaluate((selector) => {
    const found = [];
    for (const scope of document.querySelectorAll(selector)) {
      for (const element of scope.querySelectorAll('a, button, span, p, h1, li')) {
        const rect = element.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        // The current crumb may end in an ellipsis on purpose: its full name is its tooltip and the page's h1 (DF-UI-1).
        const shortened = element.matches('.shell-bar__breadcrumb [aria-current="page"]') && element.getAttribute('title') === element.textContent?.trim();
        if (!shortened && element.scrollWidth > element.clientWidth + 1 && getComputedStyle(element).overflow !== 'visible') {
          found.push(element.textContent?.trim().slice(0, 30));
        }
        // Inside the viewport, sideways.
        if (rect.left < -1 || rect.right > window.innerWidth + 1) found.push(`${element.textContent?.trim().slice(0, 30)} off screen`);
      }
    }
    return found;
  }, selector);
  if (cut.length) throw new Error(`${label}: cut-off ${cut.slice(0, 5).join(', ')}`);
}

async function checkScreen(browser, { screen, framed, record, tabs, active, back, crumbs, title, own: ownNames, page: realPage, today, computerBack, longName, oneBack, missing, pending }, [width, height], lang) {
  const phone = width < 768;
  const label = `${screen} ${width}x${height} ${lang}`;
  const opened = await openPage(browser, width, height, `screen=${screen}${lang === 'en' ? '&lang=en' : ''}`);
  const { page } = opened;
  try {
    const facts = await page.evaluate(() => {
      const h1s = [...document.querySelectorAll('h1')].filter((h) => !h.closest('[hidden]'));
      const bar = document.querySelector('.shell-bar');
      const row = document.querySelector('.shell-bar__row');
      const crumb = document.querySelector('.shell-bar__breadcrumb');
      return {
        h1: h1s.map((h) => ({ text: h.textContent?.trim(), size: parseFloat(getComputedStyle(h).fontSize), font: getComputedStyle(h).fontFamily, inBar: Boolean(h.closest('.shell-bar')) })),
        rowHeight: row?.getBoundingClientRect().height ?? 0,
        crumbSize: crumb ? parseFloat(getComputedStyle(crumb.querySelector('ol')).fontSize) : null,
        barText: bar?.querySelector('.shell-bar__row')?.textContent ?? '',
        tools: [...(bar?.querySelectorAll('.shell-bar__tools > *') ?? [])].flatMap((element) => [...element.matches('button, a') ? [element] : element.querySelectorAll('button, a')])
          .filter((element) => element.getBoundingClientRect().width > 0).map((element) => element.getAttribute('aria-label') || element.textContent?.trim()),
        menu: Boolean(bar?.querySelector('[aria-label="فتح القائمة"], [aria-label="Open menu"]')),
        back: bar?.querySelector('.shell-bar__back')?.getAttribute('aria-label') ?? null,
        crumbs: [...(crumb?.querySelectorAll('li') ?? [])].map((li) => li.textContent?.trim()).filter((text) => text && text !== '·'),
        // A page on the frame draws no back and no breadcrumb of its own (DB-UI-2, DB-UI-3).
        pageCrumbs: document.querySelectorAll('main .standard-page-top__breadcrumb').length,
        page: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
        viewport: window.innerWidth,
      };
    });
    if (facts.page > facts.viewport) throw new Error(`${label}: no-sideways-scroll ${facts.page} > ${facts.viewport}`);
    // B2.4: one h1; F2: never in the bar on a page on the standard; B2.2: 28 px on a computer, 24 on a phone.
    if (facts.h1.length !== 1) throw new Error(`${label}: one-h1 found ${facts.h1.length}: ${facts.h1.map((h) => h.text).join(' | ')}`);
    if (framed) {
      if (facts.h1[0].inBar) throw new Error(`${label}: the bar draws the page title on a page on the standard`);
      const size = phone ? 24 : 28;
      if (Math.abs(facts.h1[0].size - size) > 0.5) throw new Error(`${label}: page title ${facts.h1[0].size}px, expected ${size}px`);
      // B2.1: Tajawal in English too; the older look's `.app-sales[dir=ltr] h1` Arial must not reach a framed workspace's title.
      // DESIGN_FALLBACK_FONT=1 replaces every font on purpose, so the font is not asserted then.
      if (tabs && !FALLBACK_FONT && !/Tajawal/.test(facts.h1[0].font)) throw new Error(`${label}: page title in ${facts.h1[0].font}, not Tajawal (B2.1)`);
      if (!phone && facts.crumbSize !== 14) throw new Error(`${label}: breadcrumb ${facts.crumbSize}px, expected 14px (F2)`);
    } else if (!facts.h1[0].inBar) {
      throw new Error(`${label}: an older page lost its bar title`);
    }
    if (/Edit Record|تعديل السجل|New Record|سجل جديد/.test(facts.barText + facts.h1[0].text)) throw new Error(`${label}: the title says "Edit Record" (UI-SI-09)`);
    if (title && facts.h1[0].text !== title[lang]) throw new Error(`${label}: the page title is «${facts.h1[0].text}», expected «${title[lang]}» (DB-BW-3)`);
    if (crumbs && !phone && facts.crumbs.join(' › ') !== crumbs[lang].join(' › ')) throw new Error(`${label}: breadcrumb ${facts.crumbs.join(' › ')}, expected ${crumbs[lang].join(' › ')} (DB-UI-2)`);
    if (facts.pageCrumbs) throw new Error(`${label}: the page draws a second breadcrumb under the bar's (DB-UI-3)`);
    if (screen === 'inventory' && /Home|الرئيسية/.test(facts.barText)) throw new Error(`${label}: Projects & Inventory is called Home (UI-SI-15)`);

    if (phone) {
      // F3: 56 px, back on a record page or the menu elsewhere, at most two icons; sign out and language in the sheet.
      if (Math.abs(facts.rowHeight - 56) > 0.5) throw new Error(`${label}: phone bar ${facts.rowHeight}px, expected 56`);
      if (facts.tools.length > 2) throw new Error(`${label}: phone bar has ${facts.tools.length} icons: ${facts.tools.join(', ')}`);
      if (facts.tools.some((name) => /Sign out|تسجيل الخروج|^EN$|^AR$|English|العربية/.test(name || ''))) throw new Error(`${label}: sign out or language in the phone bar`);
      if (record) {
        const expected = back ? back[lang] : lang === 'ar' ? 'رجوع إلى العملاء' : 'Back to Clients';
        if (facts.back !== expected) throw new Error(`${label}: back in the bar says ${JSON.stringify(facts.back)}, expected ${expected}`);
        if (facts.menu) throw new Error(`${label}: a record page shows the menu instead of back`);
      } else if (!facts.menu || facts.back) {
        throw new Error(`${label}: the phone bar should open the menu`);
      }
    } else if (computerBack ? facts.back !== back[lang] : record && facts.back) {
      // D1-BW-3: a computer shows the bar's back only when it goes off the trail.
      throw new Error(`${label}: the computer bar's back is ${JSON.stringify(facts.back)}, expected ${computerBack ? back[lang] : 'none (the breadcrumb leads back)'}`);
    } else if (facts.rowHeight > 56.5) {
      // P13.F1: the computer top bar is one row of 56 px (it was 64; this check allowed 72).
      throw new Error(`${label}: computer bar ${facts.rowHeight}px tall, one row of 56 px expected (P13.F1)`);
    }
    if (missing) {
      const words = await page.locator('main').textContent();
      if (!/هذا السجل غير موجود|This record does not exist/.test(words || '')) throw new Error(`${label}: a record not in the store is not shown as not found (DF-RV-3)`);
      if (/جديد|New /.test(words || '')) throw new Error(`${label}: a record not in the store shows a new-record title (DF-RV-3)`);
    }
    if (pending) {
      // DFF-RV-1: its model has not landed yet, so the page waits; it never says the record is not found.
      const state = await page.evaluate(() => ({
        loading: Boolean(document.querySelector('main [aria-busy="true"], main .standard-loading')),
        words: document.querySelector('main')?.textContent ?? '',
      }));
      if (!state.loading) throw new Error(`${label}: a record whose model is still loading shows no loading state (DFF-RV-1)`);
      if (/غير موجود|does not exist/.test(state.words)) throw new Error(`${label}: a record whose model is still loading says not found (DFF-RV-1)`);
    }
    if (oneBack) {
      const backs = await page.evaluate((words) => [...document.querySelectorAll('.shell-bar__back, main button, main a')]
        .filter((element) => element.getBoundingClientRect().width > 0 && (element.matches('.shell-bar__back') || words.includes(element.textContent?.trim())))
        .length, [lang === 'ar' ? 'رجوع' : 'Back']);
      if (backs !== 1) throw new Error(`${label}: ${backs} back controls on the client page, expected one (DF-RV-1)`);
    }
    if (longName && !phone) {
      const parts = await page.evaluate(() => {
        const back = document.querySelector('.shell-bar__back span');
        const current = document.querySelector('.shell-bar__breadcrumb [aria-current="page"]');
        return {
          backCut: back ? back.scrollWidth > back.clientWidth + 1 || back.getBoundingClientRect().width === 0 : true,
          crumbTitle: current?.getAttribute('title') ?? '', crumbText: current?.textContent?.trim() ?? '',
        };
      });
      if (parts.backCut) throw new Error(`${label}: the bar's back is cut (DF-UI-1)`);
      if (parts.crumbTitle !== title[lang]) throw new Error(`${label}: the current crumb's tooltip is «${parts.crumbTitle}», expected the full name (DF-UI-1)`);
    }
    if (!phone) {
      // Room to spare: the bar's start (back and breadcrumb, or the title) needs at least 40 px less than it has, so
      // wider fonts (CI's Linux, a person's own) keep it on one row (F2). Measured at its natural, unwrapped width.
      const fit = await page.evaluate(() => {
        const start = document.querySelector('.shell-bar__start');
        const copy = start.cloneNode(true);
        copy.style.cssText = 'position:absolute;visibility:hidden;width:max-content;flex:none';
        copy.querySelectorAll('ol').forEach((list) => { list.style.flexWrap = 'nowrap'; });
        start.parentElement.append(copy);
        const need = copy.getBoundingClientRect().width;
        copy.remove();
        return { need: Math.ceil(need), room: Math.floor(start.clientWidth) };
      });
      if (fit.need > fit.room - 40) throw new Error(`${label}: the bar's breadcrumb needs ${fit.need} of ${fit.room} px, under 40 px to spare (F2)`);
    }

    if (realPage && record) {
      // The record form's own back row is gone: the only way back is the bar's (DB-UI-2).
      const own = await page.locator('main button, main a').evaluateAll((elements, names) => elements
        .filter((element) => element.getBoundingClientRect().width > 0 && names.includes(element.textContent?.trim()))
        .map((element) => element.textContent?.trim()), [lang === 'ar' ? 'رجوع' : 'Back', ...(ownNames ? ownNames[lang] : [lang === 'ar' ? 'عقارات تجريبية' : 'Sample properties'])]);
      if (own.length) throw new Error(`${label}: the page still has its own back «${own.join(', ')}»`);
    }
    if (today) await checkToday(page, phone, lang, label);
    await tapSizes(page, '.shell-bar, .shell-tabs, .shell-view-notice', phone, label);
    await contrast(page, '.shell-bar, .shell-tabs, main h1', label);
    await nothingCut(page, '.shell-bar__row, .shell-tabs', label);

    if (tabs) {
      const bar = await page.evaluate((phone) => {
        const list = document.querySelector('.shell-tabs__list');
        const shown = [...document.querySelectorAll('.shell-tabs__tab')];
        const listRect = list.getBoundingClientRect();
        const more = document.querySelector('.shell-tabs__more');
        // Whether the next section would have fit beside the shown ones and «المزيد» (SHELL-R1-01): measure every tab
        // at its natural width, and the next one as a copy of a shown tab, without letting the page re-render.
        let nextWouldFit = false;
        const names = JSON.parse(document.querySelector('[data-tabs]')?.getAttribute('data-tabs') || '[]');
        // When the open section sits in the last slot out of order (ST-UI-10), one more slot would hold the one it
        // displaced, the next in order before it.
        const lastText = shown[shown.length - 1]?.textContent?.trim();
        const swapped = names.indexOf(lastText) > shown.length - 1;
        const nextName = names[swapped ? shown.length - 1 : shown.length];
        if (more && nextName && (!phone || shown.length < 3)) {
          const frame = document.querySelector('.shell-tabs');
          frame.classList.add('shell-tabs--measuring');
          const probe = list.lastElementChild.cloneNode(true);
          probe.querySelector('a').classList.remove('shell-tabs__tab--current');
          probe.querySelector('span').textContent = nextName;
          list.appendChild(probe);
          const style = getComputedStyle(list);
          const chrome = ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'].reduce((sum, side) => sum + parseFloat(style[side]), 0);
          const gap = parseFloat(style.columnGap) || 0;
          const widths = [...list.children].map((item) => item.getBoundingClientRect().width);
          const nav = list.parentElement;
          const need = widths.reduce((sum, value) => sum + value, 0) + gap * (widths.length - 1) + chrome
            + more.getBoundingClientRect().width + (parseFloat(getComputedStyle(nav).columnGap) || 0);
          nextWouldFit = need <= nav.clientWidth;
          probe.remove();
          frame.classList.remove('shell-tabs--measuring');
        }
        return {
          scroll: list.scrollWidth - list.clientWidth,
          shown: shown.length,
          current: shown.filter((tab) => tab.getAttribute('aria-current') === 'page').map((tab) => tab.getAttribute('href')),
          moreCurrent: more?.getAttribute('aria-current') === 'page',
          // How the open section is marked: a sand fill, never an underline (ST-UI-8).
          open: (() => {
            const tab = shown.find((element) => element.getAttribute('aria-current') === 'page');
            if (!tab) return null;
            const style = getComputedStyle(tab);
            const after = getComputedStyle(tab, '::after');
            const line = (after.content !== 'none' && parseFloat(after.borderBottomWidth) >= 2 && after.borderBottomColor !== 'rgba(0, 0, 0, 0)')
              || (parseFloat(style.borderBottomWidth) >= 2 && style.borderBottomColor !== 'rgba(0, 0, 0, 0)');
            return { background: style.backgroundColor, radius: parseFloat(style.borderTopLeftRadius), underline: line, visible: tab.getBoundingClientRect().width > 0 };
          })(),
          outside: shown.filter((tab) => { const r = tab.getBoundingClientRect(); return r.left < listRect.left - 1 || r.right > listRect.right + 1; }).map((tab) => tab.textContent),
          ellipsis: shown.filter((tab) => { const span = tab.querySelector('span'); return span && span.scrollWidth > span.clientWidth + 1; }).map((tab) => tab.textContent),
          more: Boolean(more),
          nextWouldFit,
          rows: new Set(shown.map((tab) => Math.round(tab.getBoundingClientRect().top))).size,
        };
      }, phone);
      if (bar.scroll > 1) throw new Error(`${label}: the section bar scrolls sideways by ${bar.scroll}px (P6.2/P6.3)`);
      if (bar.outside.length) throw new Error(`${label}: tabs outside the bar: ${bar.outside.join(', ')}`);
      if (bar.ellipsis.length) throw new Error(`${label}: tab names cut: ${bar.ellipsis.join(', ')}`);
      const href = `/${screen === 'sales' || screen === 'simple' ? 'sales-workspace' : screen === 'brokers' ? 'brokers-workspace' : screen === 'whatsapp-ws' ? 'whatsapp-workspace' : screen === 'property' || screen === 'property-today' ? 'property-management' : screen}/${active}`;
      // The open section is marked once, on its own tab, which is always on screen: on a phone it takes the last
      // visible slot rather than hide behind «المزيد» (ST-UI-10, P4.5).
      const marked = bar.current.length === 1 && bar.current[0] === href && !bar.moreCurrent && bar.open?.visible;
      if (!marked) throw new Error(`${label}: open tab ${JSON.stringify(bar.current)}${bar.moreCurrent ? ' and «المزيد»' : ''}, expected ${href} on screen`);
      // Every workspace marks its open section with a sand fill and a 12 px corner on a computer, and sand on a phone;
      // never the underline of the tabs inside a page (ST-UI-8, B1.3, P6.4).
      if (bar.open.background !== 'rgb(232, 217, 192)' || bar.open.underline || (!phone && bar.open.radius < 12)) {
        throw new Error(`${label}: the open section is ${JSON.stringify(bar.open)}, not a sand fill${phone ? '' : ' with a 12 px corner'} without an underline`);
      }
      if (phone) {
        if (bar.shown > 3) throw new Error(`${label}: ${bar.shown} tabs on a phone, at most 3 (P6.1)`);
        if (tabs > bar.shown !== bar.more) throw new Error(`${label}: «المزيد» ${bar.more ? 'shown' : 'missing'} for ${tabs} sections and ${bar.shown} shown`);
        // The simple view's three sections always show together, with no «المزيد» (owner, 2026-11-10).
        if (screen === 'simple' && (bar.shown !== 3 || bar.more)) throw new Error(`${label}: the simple view shows ${bar.shown} tabs${bar.more ? ' and «المزيد»' : ''}, expected all 3`);
        if (bar.nextWouldFit) throw new Error(`${label}: ${bar.shown} tabs shown but one more fits beside «المزيد»`);
      } else {
        // P13.F2 (owner, 7 Dec 2026) replaced P6.2's "every tab, wrapping": one row; «المزيد» exactly when some are
        // behind it, and only when the next one would not have fit beside it.
        if (bar.rows !== 1) throw new Error(`${label}: the section bar takes ${bar.rows} rows on a computer, one expected (P13.F2)`);
        if (tabs > bar.shown !== bar.more) throw new Error(`${label}: «المزيد» ${bar.more ? 'shown' : 'missing'} for ${tabs} sections and ${bar.shown} shown (P13.F2)`);
        if (bar.nextWouldFit) throw new Error(`${label}: ${bar.shown} tabs shown but one more fits beside «المزيد» (P13.F2)`);
        // Property management's places (nine with the Dashboard) fit the row in both languages (coordinator, 7 Dec 2026).
        if (screen === 'property' && bar.shown !== tabs) throw new Error(`${label}: ${bar.shown} of Property management's ${tabs} places on the row`);
        if (width === 1366 && height === 900) await frameHeight(page, screen, label);
      }
    }
    await close(opened, label);
  } catch (error) {
    await opened.context.close();
    throw error;
  }
  return label;
}

/** DB-UI-1, DB-UI-6: Property management's Today under the frame's one title. */
/**
 * P13.F1: at 1366 × 900 the frame above a workspace page's content is at most 170 px: the 56 px top bar, the section
 * bar (40) flush under it, 8 px, the page header (44 as one row) and 16 px, so 164. PM Today's own header is one row
 * now (pm-places, on main 8 Dec 2026), so it no longer has an exception here. Real pages are checked in checkRealFrame.
 */
async function frameHeight(page, screen, label) {
  const frame = await page.evaluate(() => {
    const bar = document.querySelector('.shell-bar').getBoundingClientRect();
    const top = document.querySelector('main .standard-page-top');
    if (!top) return null;
    let next = top.nextElementSibling;
    while (next && next.getBoundingClientRect().height === 0) next = next.nextElementSibling;
    const head = top.getBoundingClientRect();
    return { above: head.top - bar.top, header: head.height, below: next ? next.getBoundingClientRect().top - head.bottom : null, total: next ? next.getBoundingClientRect().top - bar.top : null };
  });
  if (!frame || frame.total === null) throw new Error(`${label}: no page header and content to measure the frame (P13.F1)`);
  if (frame.above > 104.5 || frame.below > 16.5) throw new Error(`${label}: ${Math.round(frame.above)} px above the page header (56 + 40 + 8 = 104) and ${Math.round(frame.below)} under it (16) (P13.F1)`);
  if (frame.total > 170.5) throw new Error(`${label}: ${Math.round(frame.total)} px above the content, over 170 (P13.F1): ${JSON.stringify(frame)}`);
}

/**
 * P13.F1 on real pages (RV-D1, 8 Dec 2026). The shell preview's sections are one-line samples, so on its own this check
 * called the frame 164 everywhere while TEST showed 202–238. Each workspace's own preview renders its real workspace
 * and pages on the shared section bar, with no top bar (the app's is 56). Under the section bar's top a page must take
 * 40 + 8 + 44 + 16 = 108, so 164 in the app:
 *   - the section bar is one row of 40;
 *   - the page header starts 8 px under it, with nothing in between;
 *   - the header is one row of at most 44;
 *   - the content starts 16 px under it.
 * A page that does not meet that yet is named in REAL_F1_DEBT with what it measures today, and must keep to exactly
 * that, so nothing grows unnoticed. Once a page meets the rule, its entry must go.
 */
const REAL_FRAMES = [
  { key: 'hr-jobs', path: '/hr-preview.html?section=jobs' },
  { key: 'finance-today', path: '/finance-preview.html?section=today' },
  { key: 'procurement-today', path: '/procurement-preview.html?section=today' },
  { key: 'legal-review', path: '/legal-preview.html?section=review' },
  // (b): a list with its old `action` beside the ⓘ, a list with a count, and the privacy line under the header.
  { key: 'hr-people', path: '/hr-preview.html?section=people' },
  { key: 'finance-bills', path: '/finance-preview.html?section=bills' },
  { key: 'procurement-suppliers', path: '/procurement-preview.html?section=suppliers' },
  { key: 'legal-today', path: '/legal-preview.html?section=today' },
];
/**
 * What each page measures today, in px: `notice` above the header, the header, and the space `below` it. Empty since
 * the pages' explanations moved behind the ⓘ, Legal's ruling 6 line under the header and the screens' own gap became
 * the 16 under it (RV-D1).
 */
const REAL_F1_DEBT = {};
async function checkRealFrame(browser, { key, path }, lang) {
  const label = `${key} (real page), 1366 ${lang}`;
  const { context, page } = await openSteadyPage(browser, { viewport: { width: 1366, height: 900 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    const target = new URL(request.url());
    if (!['http:', 'https:'].includes(target.protocol)) return;
    if (target.origin !== origin || target.pathname.startsWith('/api/') || target.pathname.startsWith('/rest/')) outside.push(request.url());
  });
  await page.goto(`${origin}${path}&lang=${lang}`, { waitUntil: 'networkidle' });
  await page.locator('.shell-tabs--computer').waitFor({ state: 'visible', timeout: TIMEOUT });
  await page.locator('.standard-page-top').first().waitFor({ state: 'visible', timeout: TIMEOUT });
  await page.evaluate(() => document.fonts.ready);
  await settle(page, path);
  const facts = await page.evaluate(() => {
    const tabs = document.querySelector('.shell-tabs--computer').getBoundingClientRect();
    const top = document.querySelector('.standard-page-top');
    let next = top.nextElementSibling;
    while (next && next.getBoundingClientRect().height === 0) next = next.nextElementSibling;
    const head = top.getBoundingClientRect();
    return { bar: tabs.height, notice: head.top - tabs.bottom - 8, header: head.height, below: next ? next.getBoundingClientRect().top - head.bottom : null };
  });
  await context.close();
  if (errors.length) throw new Error(`${label}: page error: ${errors[0]}`);
  if (facts.below === null) throw new Error(`${label}: no content under the page header to measure (P13.F1)`);
  if (Math.abs(facts.bar - 40) > 0.5) throw new Error(`${label}: the section bar is ${Math.round(facts.bar)} px, not one row of 40 (P13.F2)`);
  const measured = { notice: Math.round(facts.notice), header: Math.round(facts.header), below: Math.round(facts.below) };
  // Both sides of each limit (RV-HB-2): a header over the section bar, or content closer than 16, fails as well.
  const meets = Math.abs(facts.notice) <= 0.5 && facts.header <= 44.5 && Math.abs(facts.below - 16) <= 0.5;
  const debt = REAL_F1_DEBT[key];
  if (!debt) {
    if (!meets) throw new Error(`${label}: ${JSON.stringify(measured)}; the page must start 8 px under the section bar, be one row of 44 and leave 16 under it (P13.F1, P13.S1)`);
  } else if (meets) {
    throw new Error(`${label}: meets P13.F1 now (${JSON.stringify(measured)}); remove its REAL_F1_DEBT entry`);
  } else {
    for (const part of ['notice', 'header', 'below']) {
      if (Math.abs(measured[part] - debt[part]) > 1) throw new Error(`${label}: ${part} is ${measured[part]} px, not the ${debt[part]} recorded in REAL_F1_DEBT; it may only move to the rule (0 / 44 / 16) (P13.F1)`);
    }
  }
  return label;
}

/** Where the page header, the section rows and a workspace's tools («أدوات») are, measured from the top bar. */
function sidebarFacts(page) {
  return page.evaluate(() => {
    const bar = document.querySelector('.shell-bar').getBoundingClientRect();
    const top = document.querySelector('main .standard-page-top');
    let next = top?.nextElementSibling;
    while (next && next.getBoundingClientRect().height === 0) next = next.nextElementSibling;
    const head = top?.getBoundingClientRect();
    const tools = [...document.querySelectorAll('button')].find((button) => /^(أدوات|Tools)$/.test(button.getAttribute('aria-label') ?? ''));
    const box = tools?.getBoundingClientRect();
    return {
      above: head ? head.top - bar.top : null,
      header: head?.height ?? null,
      total: head && next ? next.getBoundingClientRect().top - bar.top : null,
      rows: [...document.querySelectorAll('main .shell-tabs')].filter((row) => row.getBoundingClientRect().height > 0).map((row) => row.className),
      tools: box ? { inBar: Boolean(tools.closest('.shell-bar')), width: box.width, height: box.height } : null,
    };
  });
}

/**
 * Sections in the side menu (both modes stay). Owner, 8 Dec 2026, Sales «عملي»: "the actual page should go up". No row
 * is left above the page header, which sits 8 px under the top bar, so the page goes up by the bar's 40 px and the frame
 * is 56 + 8 + 44 + 16 = 124 at 1366 × 900 (Sales also at 1024 × 768); at once on the toggle, with no reload. A workspace's tools (Sales «أدوات»)
 * go up into the top bar and still open; turning the toggle back brings the bar and the tools back to the page.
 * Expectation changed by that owner decision: this check used to require Sales' tools in a flush 40 px row of their own.
 */
async function checkSidebarFrame(browser, screen, lang, [width, height] = [1366, 900]) {
  const label = `${screen} sections in the side menu ${width}x${height} ${lang}`;
  const opened = await openPage(browser, width, height, `screen=${screen}${lang === 'en' ? '&lang=en' : ''}`);
  const { page } = opened;
  const before = await sidebarFacts(page);
  const toggle = page.getByRole('button', { name: lang === 'ar' ? 'عرض أقسام مساحة العمل في القائمة' : 'Show workspace sections in the menu', exact: true });
  await toggle.click();
  await page.locator('.shell-tabs__list').waitFor({ state: 'detached', timeout: TIMEOUT });
  const facts = await sidebarFacts(page);
  if (facts.above === null || facts.total === null) throw new Error(`${label}: no page header and content to measure the frame (P13.F1)`);
  if (facts.rows.length) throw new Error(`${label}: a row is left above the page header: ${JSON.stringify(facts.rows)} (owner, 8 Dec 2026)`);
  if (facts.above > 64.5) throw new Error(`${label}: ${Math.round(facts.above)} px from the top bar to the page header, over 56 + 8 = 64: the page did not go up (owner, 8 Dec 2026)`);
  if (before.above - facts.above < 39.5) throw new Error(`${label}: the page went up ${Math.round(before.above - facts.above)} px, not the section bar's 40: ${JSON.stringify({ before, facts })}`);
  if (facts.total > 124.5) throw new Error(`${label}: ${Math.round(facts.total)} px above the content, over 124 (P13.F1): ${JSON.stringify(facts)}`);
  if (screen === 'sales') {
    if (!facts.tools?.inBar || facts.tools.width === 0 || facts.tools.height > 40.5) throw new Error(`${label}: Sales' «أدوات» is not a 40 px control in the top bar: ${JSON.stringify(facts.tools)}`);
    await page.getByRole('button', { name: lang === 'ar' ? 'أدوات' : 'Tools', exact: true }).click();
    const menu = page.getByRole('menu');
    await menu.waitFor({ state: 'visible', timeout: TIMEOUT });
    // Both ends of every item are on top: the side menu must not cover the menu (UI-SB-1: at 1024 it hid every label's start).
    const covered = await menu.evaluate((element) => [...element.querySelectorAll('button')].flatMap((item) => {
      const box = item.getBoundingClientRect();
      return [box.left + 4, box.right - 4].filter((x) => x < 0 || x > innerWidth || !item.contains(document.elementFromPoint(x, box.top + box.height / 2)))
        .map((x) => `${item.textContent.trim()} at ${Math.round(x)}`);
    }));
    if (covered.length) throw new Error(`${label}: the tools menu from the top bar is cut or covered: ${JSON.stringify(covered)}`);
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'detached', timeout: TIMEOUT });
  }
  await toggle.click();
  await page.locator('.shell-tabs__list').first().waitFor({ state: 'attached', timeout: TIMEOUT });
  const back = await sidebarFacts(page);
  if (Math.abs(back.above - before.above) > 0.5 || (screen === 'sales' && back.tools?.inBar !== false)) {
    throw new Error(`${label}: turning the sections back to the page does not bring the bar and the tools back: ${JSON.stringify({ before, back })}`);
  }
  await close(opened, label);
  return label;
}

async function checkToday(page, phone, lang, label) {
  await page.locator('main .standard-status-chip').first().waitFor({ state: 'visible', timeout: TIMEOUT });
  const facts = await page.evaluate(() => {
    const main = document.querySelector('main');
    const visible = (element) => { const r = element.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const texts = [];
    const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const element = node.parentElement;
      if (!node.nodeValue?.trim() || !element || !visible(element) || element.closest('.standard-visually-hidden')) continue;
      const style = getComputedStyle(element);
      texts.push({ text: node.nodeValue.trim().slice(0, 30), size: parseFloat(style.fontSize), color: style.color });
    }
    return {
      eyebrows: main.querySelectorAll('.app-eyebrow').length,
      headings: [...main.querySelectorAll('h2')].filter(h => h.textContent?.trim() === main.querySelector('h1')?.textContent?.trim()).map(h => h.textContent?.trim()),
      small: texts.filter((t) => t.size < 13).map((t) => `${t.text} ${t.size}px`),
      copper: texts.filter((t) => t.color === 'rgb(184, 115, 79)').map((t) => t.text),
      oldPills: main.querySelectorAll('.rounded-full.font-semibold').length,
      links: [...main.querySelectorAll('a.standard-button--quiet')].map((a) => a.getAttribute('href')),
      // D1-UI-2: each is worded as an action with the forward arrow, never a copy of its card's title.
      // D1-UI-3: one line, label and arrow side by side: never taller than a tap (44 phone, 42 computer).
      tall: [...main.querySelectorAll('a.standard-button--quiet')].map((a) => ({ text: a.textContent?.trim(), height: a.getBoundingClientRect().height })),
      repeated: [...main.querySelectorAll('a.standard-button--quiet')].filter((a) => !a.querySelector('svg')
        || a.closest('section')?.querySelector('h3')?.textContent?.trim() === a.textContent?.trim()).map((a) => a.textContent?.trim()),
      // P13 one-row header: refresh is an icon named «تحديث», and the page's line moved behind the title's ⓘ.
      refresh: [...main.querySelectorAll('button')].some((b) => /تحديث|Refresh/.test(b.getAttribute('aria-label') || b.textContent || '')),
      help: [...main.querySelectorAll('button')].some((b) => /^(شرح اليوم|About Today)$/.test((b.getAttribute('aria-label') || b.textContent || '').trim())),
    };
  });
  // D1-UI-1 with P13's one-row header (design standard P13.S1, S7.1): on a phone the title, its ⓘ and the refresh icon
  // (accessible name «تحديث») share one row that starts at the title's edge (never centred), and no subtitle line is drawn.
  const edges = await page.evaluate((rtl) => {
    const start = (el) => { const r = el.getBoundingClientRect(); return rtl ? r.right : r.left; };
    const named = (b) => (b.getAttribute('aria-label') || b.textContent || '').trim();
    const shown = (b) => b.getBoundingClientRect().width > 0;
    const h1 = document.querySelector('main h1');
    const head = h1?.closest('header, .standard-page-top, .pm-standard__head') ?? null;
    const help = [...document.querySelectorAll('main button')].find((b) => /^(شرح اليوم|About Today)$/.test(named(b)) && shown(b));
    const refresh = [...document.querySelectorAll('main .pm-standard button')].find((b) => /^(تحديث|Refresh)$/.test(named(b)) && shown(b));
    const sameRow = (el) => { if (!el || !h1) return false; const a = el.getBoundingClientRect(), b = h1.getBoundingClientRect(); return a.top < b.bottom && a.bottom > b.top; };
    return { h1: h1 ? start(h1) : null, head: head ? start(head) : null, help: sameRow(help), refresh: sameRow(refresh), line: !!document.querySelector('main .standard-page-top__subtitle') };
  }, lang === 'ar');
  if (phone && (edges.h1 === null || edges.head === null || Math.abs(edges.h1 - edges.head) > 2 || !edges.help || !edges.refresh || edges.line)) {
    throw new Error(`${label}: the title, its ⓘ and «تحديث» are not one row starting at the title's edge, or a subtitle line came back: ${JSON.stringify(edges)} (D1-UI-1)`);
  }
  if (facts.eyebrows) throw new Error(`${label}: the page still draws its eyebrow under the frame's title (DB-UI-1)`);
  if (facts.headings.length) throw new Error(`${label}: a second heading «${facts.headings.join(', ')}» under the frame's title (DB-UI-1)`);
  if (!facts.refresh || !facts.help) throw new Error(`${label}: the page lost its ⓘ or «تحديث» (DB-UI-1)`);
  if (facts.small.length) throw new Error(`${label}: text under 13 px: ${facts.small.slice(0, 5).join(', ')} (DB-UI-6)`);
  if (facts.copper.length) throw new Error(`${label}: copper text: ${facts.copper.slice(0, 5).join(', ')} (DB-UI-6)`);
  const tallest = facts.tall.filter((b) => b.height > (phone ? 44 : 42) + 0.5);
  if (tallest.length) throw new Error(`${label}: section buttons taller than one line: ${tallest.map((b) => `${b.text} ${Math.round(b.height)}px`).join(', ')} (D1-UI-3)`);
  if (facts.repeated.length) throw new Error(`${label}: section buttons that repeat their card's title or have no arrow: ${facts.repeated.join(', ')} (D1-UI-2)`);
  if (facts.oldPills) throw new Error(`${label}: ${facts.oldPills} old pills instead of the standard chips (DB-UI-6)`);
  // Places (owner decision 2026-12-06): Ejar is a view of Leasing, so Today's Ejar card links there.
  for (const href of ['/property-management/leasing', '/property-management/leasing?pm-leasing-view=ejar', '/property-management/maintenance']) {
    if (!facts.links.includes(href)) throw new Error(`${label}: no section button to ${href} (DB-UI-6)`);
  }
  await tapSizes(page, 'main .shell-frame', phone, `${label} (section buttons)`);
  await contrast(page, 'main .shell-frame', label);
}

/**
 * DB-UI-2: with the record form changed, the bar's back (phone) and breadcrumb (computer) ask about the unsaved
 * changes first, as the form's own back did; closing the question stays on the record with the typing kept.
 */
async function checkRecordGuard(browser, [width, height], lang) {
  const phone = width < 768;
  const label = `record guard ${width} ${lang}`;
  const opened = await openPage(browser, width, height, `screen=record${lang === 'en' ? '&lang=en' : ''}`);
  const { page } = opened;
  const box = page.getByRole('textbox', { name: lang === 'ar' ? 'اسم العقار' : 'Property name' }).first();
  await box.fill('عقار تجريبي معدل');
  if (phone) await page.locator('.shell-bar__back').click();
  else await page.locator('.shell-bar__breadcrumb a').first().click();
  const question = page.getByRole('dialog', { name: lang === 'ar' ? 'تغييرات غير محفوظة' : 'Unsaved changes' });
  await question.waitFor({ state: 'visible', timeout: TIMEOUT }).catch((error) => { throw new Error(`${label}: no unsaved-changes question (${error.message.split('\n')[0]})`); });
  await page.keyboard.press('Escape');
  await question.waitFor({ state: 'detached', timeout: TIMEOUT });
  if (await page.locator('main h1').textContent() !== 'عقار تجريبي 1') throw new Error(`${label}: closing the question left the record`);
  if (await box.inputValue() !== 'عقار تجريبي معدل') throw new Error(`${label}: closing the question lost the typing`);
  {
    // DF-BW-3: a side-menu link asks first too, and closing the question stays with the typing kept. On a phone the
    // menu is a drawer, opened from the account sheet on a record page.
    if (phone) {
      await page.locator('.shell-bar__tools button[aria-haspopup="dialog"]').click();
      const sheet = page.getByRole('dialog');
      await sheet.waitFor({ state: 'visible', timeout: TIMEOUT });
      await sheet.getByRole('button', { name: lang === 'ar' ? 'القائمة' : 'Menu', exact: true }).click();
      await sheet.waitFor({ state: 'detached', timeout: TIMEOUT });
      await page.locator('.sidebar.is-open').waitFor({ state: 'attached', timeout: TIMEOUT });
      await settle(page, label);
    }
    await page.locator('.sidebar a[href]:visible').first().click();
    await question.waitFor({ state: 'visible', timeout: TIMEOUT }).catch((error) => { throw new Error(`${label}: the side menu left without the unsaved-changes question (${error.message.split('\n')[0]})`); });
    await page.keyboard.press('Escape');
    await question.waitFor({ state: 'detached', timeout: TIMEOUT });
    if (await box.inputValue() !== 'عقار تجريبي معدل') throw new Error(`${label}: the side menu's question lost the typing`);
  }
  await close(opened, label);
  return label;
}

/** «المزيد» opens the rest of the sections and a pick opens that section (P6.1). */
/** On a computer too (P13.F2): at 1024 × 768 HR's nine places are a row and «المزيد», which opens a dialog. */
async function checkMoreSheet(browser, lang, [width, height] = [PHONE_WIDTH, 844]) {
  const label = `more sheet ${width} ${lang}`;
  const opened = await openPage(browser, width, height, `screen=hr${lang === 'en' ? '&lang=en' : ''}`);
  const { page } = opened;
  const shown = await page.locator('.shell-tabs__tab').count();
  await page.locator('.shell-tabs__more').click();
  const sheet = page.getByRole('dialog');
  await sheet.waitFor({ state: 'visible', timeout: TIMEOUT });
  await settle(page, label);
  const items = sheet.locator('.shell-tabs__sheet-item');
  const count = await items.count();
  if (count + shown !== 9) throw new Error(`${label}: ${count} sections in the sheet and ${shown} in the bar, expected 9 in all`);
  if (width >= 768 && (count < 1 || shown < 2)) throw new Error(`${label}: ${shown} places on the computer row and ${count} in «المزيد», expected a row and the rest`);
  await tapSizes(page, '[role="dialog"]', width < 768, label);
  await contrast(page, '[role="dialog"] .shell-tabs__sheet', label);
  const order = await page.locator('.shell-tabs__tab').allTextContents();
  const last = items.last();
  const picked = (await last.textContent())?.trim();
  await last.click();
  await sheet.waitFor({ state: 'detached', timeout: TIMEOUT });
  // The section opens (its title) and takes the bar's last visible slot, marked there; the ones before it keep their
  // order, «المزيد» is not marked, and the sheet holds the one it displaced (ST-UI-10, SHELL-R1-01).
  await page.waitForFunction((name) => document.querySelector('main h1')?.textContent?.trim() === name, picked, { timeout: TIMEOUT });
  await page.waitForFunction((name) => document.querySelector('.shell-tabs__tab[aria-current="page"]')?.textContent?.trim() === name, picked, { timeout: TIMEOUT });
  await barSettled(page);
  const after = (await page.locator('.shell-tabs__tab').allTextContents()).map((text) => text.trim());
  const kept = after.slice(0, -1);
  if (after[after.length - 1] !== picked || kept.join('|') !== order.slice(0, kept.length).map((text) => text.trim()).join('|')) {
    throw new Error(`${label}: after a pick the row is ${after.join(', ')}, expected the first of ${order.join(', ')} then ${picked}`);
  }
  if (await page.locator('.shell-tabs__more[aria-current="page"]').count()) throw new Error(`${label}: «المزيد» is marked while the open section is on the bar`);
  await page.locator('.shell-tabs__more').click();
  await sheet.waitFor({ state: 'visible', timeout: TIMEOUT });
  const marked = await sheet.locator('.shell-tabs__sheet-item[aria-current="page"]').count();
  const inSheet = (await sheet.locator('.shell-tabs__sheet-item').allTextContents()).map((text) => text.trim());
  if (marked || inSheet.includes(picked)) throw new Error(`${label}: the sheet still holds or marks ${picked}`);
  await close(opened, label);
  return label;
}

/**
 * A workspace whose sections hold places (owner decision of 14 Dec 2026, choice B; P13.F2): Marketing's sections with
 * Content's places, the Designer open. The open section is a picker at the start of the ONE row, named with the open
 * section and never shrunk; its places follow, the open place marked and on the row, nothing cut and no second line. The
 * picker opens the seven sections with the open one marked (sand, not white); Escape returns focus to it; choosing
 * another section opens that section's places with the picker named after it.
 */
async function checkSectionPicker(browser, [width, height], lang) {
  const phone = width < 768;
  const label = `section picker ${width} ${lang}`;
  const t = (ar, en) => (lang === 'ar' ? ar : en);
  const opened = await openPage(browser, width, height, `screen=sections${lang === 'en' ? '&lang=en' : ''}`);
  const { page } = opened;
  const picker = page.locator('.shell-tabs__section');
  if (await picker.count() !== 1) throw new Error(`${label}: ${await picker.count()} section pickers, expected one`);
  const name = await picker.getAttribute('aria-label');
  if (name !== t('أقسام التسويق: المحتوى', 'Marketing sections: Content')) throw new Error(`${label}: the picker is named «${name}»`);
  const row = await page.evaluate(() => {
    const bar = document.querySelector('.shell-tabs');
    const box = (element) => element.getBoundingClientRect();
    const parts = [bar.querySelector('.shell-tabs__section'), ...bar.querySelectorAll('.shell-tabs__tab, .shell-tabs__more')].filter(Boolean);
    const list = bar.querySelector('.shell-tabs__list');
    return {
      first: bar.firstElementChild?.classList.contains('shell-tabs__section') ?? false,
      tops: parts.map((part) => Math.round(box(part).top)),
      bottoms: parts.map((part) => Math.round(box(part).bottom)),
      height: Math.round(box(bar).height),
      cut: list.scrollWidth > list.clientWidth + 1 || [...bar.querySelectorAll('.shell-tabs__tab span')].some((span) => span.scrollWidth > span.clientWidth + 1),
      pickerShrunk: (() => { const p = bar.querySelector('.shell-tabs__section'); return p.scrollWidth > p.clientWidth + 1; })(),
      current: bar.querySelector('.shell-tabs__tab[aria-current="page"]')?.textContent?.trim() ?? null,
      scrollX: document.scrollingElement.scrollWidth > window.innerWidth,
    };
  });
  if (!row.first) throw new Error(`${label}: the picker is not at the start of the bar`);
  // One row: every part starts above the end of every other (a phone's tabs sit 5 px inside their segmented track).
  if (Math.max(...row.tops) >= Math.min(...row.bottoms)) throw new Error(`${label}: the bar is not one row (tops ${row.tops.join(', ')}, bottoms ${row.bottoms.join(', ')})`);
  if (row.height > (phone ? 56 : 40)) throw new Error(`${label}: the bar is ${row.height} px tall, expected one row of at most ${phone ? 56 : 40} px`);
  if (row.cut || row.pickerShrunk) throw new Error(`${label}: something on the bar is cut`);
  if (row.scrollX) throw new Error(`${label}: the page scrolls sideways`);
  if (row.current !== t('المصمم', 'Designer')) throw new Error(`${label}: the open place on the bar is «${row.current}», expected the Designer`);
  await tapSizes(page, '.shell-tabs', phone, label);
  await contrast(page, '.shell-tabs', label);
  await picker.click();
  const sheet = page.getByRole('dialog');
  await sheet.waitFor({ state: 'visible', timeout: TIMEOUT });
  await settle(page, label);
  const items = sheet.locator('.shell-tabs__sheet-item');
  if (await items.count() !== 7) throw new Error(`${label}: ${await items.count()} sections in the picker, expected seven`);
  const marked = await sheet.locator('.shell-tabs__sheet-item[aria-current="page"]').allTextContents();
  if (marked.length !== 1 || marked[0].trim() !== t('المحتوى', 'Content')) throw new Error(`${label}: the picker marks ${marked.join(', ') || 'nothing'}`);
  const grounds = await items.evaluateAll((links) => links.map((link) => getComputedStyle(link).backgroundColor));
  const markedGround = grounds[await items.evaluateAll((links) => links.findIndex((link) => link.getAttribute('aria-current') === 'page'))];
  if (grounds.filter((ground) => ground === markedGround).length !== 1) throw new Error(`${label}: the open section is not drawn apart from the others (${markedGround})`);
  await tapSizes(page, '[role="dialog"]', phone, label);
  await contrast(page, '[role="dialog"] .shell-tabs__sheet', label);
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'detached', timeout: TIMEOUT });
  await page.waitForFunction(() => document.activeElement?.classList.contains('shell-tabs__section'), undefined, { timeout: TIMEOUT });
  // Another section: its places replace Content's on the same row, and the picker names it.
  await picker.click();
  await sheet.waitFor({ state: 'visible', timeout: TIMEOUT });
  await sheet.getByRole('link', { name: t('الحملات', 'Campaigns'), exact: true }).click();
  await sheet.waitFor({ state: 'detached', timeout: TIMEOUT });
  await page.waitForFunction((want) => document.querySelector('.shell-tabs__section')?.getAttribute('aria-label') === want, t('أقسام التسويق: الحملات', 'Marketing sections: Campaigns'), { timeout: TIMEOUT });
  await barSettled(page);
  const social = await page.evaluate(() => ({
    current: document.querySelector('.shell-tabs__tab[aria-current="page"]')?.textContent?.trim() ?? null,
    pickers: document.querySelectorAll('.shell-tabs__section').length,
  }));
  if (social.current !== t('الحملات', 'Campaigns') || social.pickers !== 1) throw new Error(`${label}: after choosing Campaigns the open place is «${social.current}»`);
  await close(opened, label);
  return label;
}

/**
 * The account sheet holds account, the preview picker, language and sign out on a phone (UI-SI-03); on a record page it
 * also opens the menu (BW-SH-2). The preview choice is the standard picker, never a browser dropdown (SHELL-R1-02).
 */
async function checkAccountSheet(browser, lang) {
  const label = `account sheet ${PHONE_WIDTH} ${lang}`;
  const opened = await openPage(browser, PHONE_WIDTH, 844, `screen=client&preview=1${lang === 'en' ? '&lang=en' : ''}`);
  const { page } = opened;
  await tapSizes(page, '.shell-bar', true, `${label} (preview banner)`);
  const openSheet = async () => {
    await page.locator('.shell-bar__tools button[aria-haspopup="dialog"]').click();
    const sheet = page.getByRole('dialog');
    await sheet.waitFor({ state: 'visible', timeout: TIMEOUT });
    await settle(page, label);
    return sheet;
  };
  const sheet = await openSheet();
  await tapSizes(page, '[role="dialog"]', true, label);
  await contrast(page, '[role="dialog"] .shell-account', label);
  const text = await sheet.textContent();
  for (const word of lang === 'ar' ? ['القائمة', 'ملفي الشخصي', 'English', 'تسجيل الخروج', 'معاينة', 'مندوب تجريبي'] : ['Menu', 'My profile', 'العربية', 'Sign out', 'Preview', 'Sample agent']) {
    if (!text?.includes(word)) throw new Error(`${label}: the sheet has no «${word}»`);
  }
  if (await sheet.locator('select').count()) throw new Error(`${label}: a browser dropdown in the sheet (P4, SHELL-R1-02)`);

  // The preview picker: its first choice is the person's own access, and choosing it ends the preview.
  await sheet.locator('.standard-picker-trigger').click();
  const own = page.getByRole('option', { name: lang === 'ar' ? 'صلاحياتي' : 'My own access' });
  await own.waitFor({ state: 'visible', timeout: TIMEOUT });
  await settle(page, label);
  await tapSizes(page, '[role="dialog"]', true, `${label} (picker)`);
  await own.click();
  await page.locator('.shell-bar').getByRole('button', { name: lang === 'ar' ? 'إنهاء المعاينة' : 'Exit preview' })
    .waitFor({ state: 'detached', timeout: TIMEOUT });

  await sheet.getByRole('button', { name: lang === 'ar' ? 'تسجيل الخروج' : 'Sign out' }).click();
  await page.waitForFunction(() => document.body.dataset.signedOut === 'true', undefined, { timeout: TIMEOUT });

  // On a record page the bar carries back, so the sheet opens the side menu.
  await sheet.getByRole('button', { name: lang === 'ar' ? 'القائمة' : 'Menu', exact: true }).click();
  await sheet.waitFor({ state: 'detached', timeout: TIMEOUT });
  await page.locator('.sidebar.is-open').waitFor({ state: 'attached', timeout: TIMEOUT });
  await page.getByRole('button', { name: lang === 'ar' ? 'إغلاق القائمة' : 'Close menu' }).click();

  const again = await openSheet();
  await again.getByRole('button', { name: lang === 'ar' ? 'English' : 'العربية' }).click();
  const next = lang === 'ar' ? 'en' : 'ar';
  await page.waitForFunction((want) => document.documentElement.lang === want, next, { timeout: TIMEOUT });
  await close(opened, label);
  return label;
}

/** Away from a record page the bar has the menu, so the sheet does not repeat it. */
async function checkNoMenuRow(browser) {
  const label = `account sheet menu row ${PHONE_WIDTH}`;
  const opened = await openPage(browser, PHONE_WIDTH, 844, 'screen=sales');
  const { page } = opened;
  await page.locator('.shell-bar__tools button[aria-haspopup="dialog"]').click();
  const sheet = page.getByRole('dialog');
  await sheet.waitFor({ state: 'visible', timeout: TIMEOUT });
  if (await sheet.getByRole('button', { name: 'القائمة', exact: true }).count()) throw new Error(`${label}: «القائمة» repeated in the sheet beside the bar's menu`);
  await close(opened, label);
  return label;
}

/**
 * A full-height screen (the Sales WhatsApp inbox) fills the viewport exactly: the page itself never scrolls, also when
 * something above it (a notice in the top bar) grows after the first paint.
 */
async function checkFullHeight(browser, [width, height], lang) {
  const label = `full height ${width}x${height} ${lang}`;
  const opened = await openPage(browser, width, height, `screen=whatsapp${lang === 'en' ? '&lang=en' : ''}`);
  const { page } = opened;
  const exact = async (when) => {
    try {
      await page.waitForFunction(() => document.documentElement.scrollHeight === window.innerHeight
        && Math.round(document.querySelector('[data-full-height]').getBoundingClientRect().bottom) === window.innerHeight,
      undefined, { timeout: TIMEOUT });
    } catch {
      const facts = await page.evaluate(() => [document.documentElement.scrollHeight, window.innerHeight,
        Math.round(document.querySelector('[data-full-height]').getBoundingClientRect().bottom)]);
      throw new Error(`${label} ${when}: page height ${facts[0]}, viewport ${facts[1]}, inbox ends at ${facts[2]}`);
    }
  };
  await exact('on open');
  await page.evaluate(() => {
    const late = document.createElement('div');
    late.style.height = '13px';
    document.querySelector('header.shell-bar').appendChild(late);
  });
  await exact('after the top bar grows by 13 px');
  await close(opened, label);
  return label;
}

/** UI-SI-11: a section the simple view leaves out is named, with one main button to the full view. */
async function checkSimpleViewNotice(browser, [width, height], lang) {
  const label = `simple view notice ${width} ${lang}`;
  const opened = await openPage(browser, width, height, `screen=simple-hidden${lang === 'en' ? '&lang=en' : ''}`);
  const { page } = opened;
  const notice = page.locator('.shell-view-notice');
  await notice.waitFor({ state: 'visible', timeout: TIMEOUT });
  const main = page.locator('main .standard-button--main');
  if (await main.count() !== 1) throw new Error(`${label}: ${await main.count()} main buttons, expected 1 (P1.2)`);
  const words = await notice.textContent();
  if (!(lang === 'ar' ? /لوحة المدير/ : /Manager board/).test(words || '')) throw new Error(`${label}: the notice does not name the section`);
  await tapSizes(page, '.shell-view-notice', width < 768, label);
  await contrast(page, '.shell-view-notice', label);
  await main.click();
  await page.waitForFunction(() => document.body.dataset.fullView === 'true', undefined, { timeout: TIMEOUT });
  await close(opened, label);
  return label;
}

/**
 * DS-SHELL-350: the narrowest phones, whatever DESIGN_PHONE_WIDTH is. On every workspace bar at 320 and 350 px the page
 * never scrolls sideways, nothing in the top bar or the section bar is drawn past either edge of the screen or cut,
 * and every tap there stays 44×44 (P6.3, A4, B3.2).
 */
const NARROW_WIDTHS = [320, 350].filter((width) => width !== PHONE_WIDTH);

async function checkNarrowBar(browser, { screen }, width, lang) {
  const label = `narrow bar ${screen} ${width} ${lang}`;
  const opened = await openPage(browser, width, 844, `screen=${screen}${lang === 'en' ? '&lang=en' : ''}`);
  const { page } = opened;
  const facts = await page.evaluate(() => {
    const strip = document.querySelector('.shell-tabs')?.getBoundingClientRect();
    const open = document.querySelector('.shell-tabs__tab[aria-current="page"]')?.getBoundingClientRect();
    return {
      open: open ? { left: open.left, right: open.right, width: open.width } : null,
      page: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
      viewport: window.innerWidth,
      strip: strip ? { left: strip.left, right: strip.right } : null,
    };
  });
  if (!facts.strip) throw new Error(`${label}: no section bar`);
  // The open section is on screen at the narrowest widths too, not behind «المزيد» (ST-UI-10).
  if (!facts.open || facts.open.width < 1 || facts.open.left < -1 || facts.open.right > facts.viewport + 1) throw new Error(`${label}: the open section is not on screen`);
  if (facts.page > facts.viewport) throw new Error(`${label}: no-sideways-scroll ${facts.page} > ${facts.viewport}`);
  if (facts.strip.left < -1 || facts.strip.right > facts.viewport + 1) {
    throw new Error(`${label}: the section bar runs past the screen (${Math.round(facts.strip.left)}..${Math.round(facts.strip.right)} of ${facts.viewport})`);
  }
  await nothingCut(page, '.shell-bar, .shell-tabs', label);
  await tapSizes(page, '.shell-tabs', true, label);
  await close(opened, label);
  return label;
}

/**
 * ST-BW-6: on the narrowest phones a long Sales section opened from «المزيد» (حقيبة المبيعات، التحصيل، واتساب) sits
 * in the bar's last slot with the workspace's first section, «عملي», still beside it: two tight slots before the
 * open one alone.
 */
// «الوسطاء» moved to its own workspace (2026-11-17); «واتساب» took its place among the late names.
const LATE_SALES = { ar: ['حقيبة المبيعات', 'التحصيل', 'واتساب'], en: ['Sales kit', 'Collections', 'WhatsApp'] };

async function checkLateSection(browser, width, lang) {
  const label = `late section sales ${width} ${lang}`;
  const opened = await openPage(browser, width, 844, `screen=sales${lang === 'en' ? '&lang=en' : ''}`);
  const { page } = opened;
  const first = lang === 'ar' ? 'عملي' : 'My Work';
  const checked = [];
  for (const name of LATE_SALES[lang]) {
    await barSettled(page);
    const inBar = (await page.locator('.shell-tabs__tab').allTextContents()).map((text) => text.trim());
    if (inBar.includes(name)) {
      await page.locator('.shell-tabs__tab', { hasText: name }).click();
    } else {
      await page.locator('.shell-tabs__more').click();
      const sheet = page.getByRole('dialog');
      await sheet.waitFor({ state: 'visible', timeout: TIMEOUT });
      await sheet.locator('.shell-tabs__sheet-item', { hasText: name }).click();
      await sheet.waitFor({ state: 'detached', timeout: TIMEOUT });
    }
    await page.waitForFunction((open) => document.querySelector('.shell-tabs__tab[aria-current="page"]')?.textContent?.trim() === open, name, { timeout: TIMEOUT });
    await barSettled(page);
    const row = await page.evaluate(() => [...document.querySelectorAll('.shell-tabs__tab')].map((tab) => {
      const box = tab.getBoundingClientRect();
      return { text: tab.textContent?.trim(), on: box.width > 0 && box.left >= -1 && box.right <= window.innerWidth + 1, current: tab.getAttribute('aria-current') === 'page' };
    }));
    const firstTab = row.find((tab) => tab.text === first);
    const openTab = row.find((tab) => tab.current);
    if (!firstTab?.on || !openTab?.on) throw new Error(`${label}: with «${name}» open the row is ${JSON.stringify(row)}, expected «${first}» on screen beside it`);
    checked.push(name);
  }
  await nothingCut(page, '.shell-tabs', label);
  await tapSizes(page, '.shell-tabs', true, label);
  await close(opened, label);
  return `${label} (${checked.join(', ')})`;
}

/**
 * SP-UI-1: a tight name takes two lines at most and the bar keeps one height. At 320 px in English Finance's
 * «Exports & reconcile» once wrapped onto three lines and the bar grew to 53 px.
 */
async function checkTwoLines(browser, { screen, name }, width, lang) {
  const label = `two lines ${screen} ${width} ${lang} ${name}`;
  const opened = await openPage(browser, width, 844, `screen=${screen}${lang === 'en' ? '&lang=en' : ''}`);
  const { page } = opened;
  await barSettled(page);
  const inBar = (await page.locator('.shell-tabs__tab').allTextContents()).map((text) => text.trim());
  if (inBar.includes(name)) await page.locator('.shell-tabs__tab', { hasText: name }).click();
  else {
    await page.locator('.shell-tabs__more').click();
    const sheet = page.getByRole('dialog');
    await sheet.waitFor({ state: 'visible', timeout: TIMEOUT });
    await sheet.locator('.shell-tabs__sheet-item', { hasText: name }).click();
    await sheet.waitFor({ state: 'detached', timeout: TIMEOUT });
  }
  await page.waitForFunction((open) => document.querySelector('.shell-tabs__tab[aria-current="page"]')?.textContent?.trim() === open, name, { timeout: TIMEOUT });
  await barSettled(page);
  const facts = await page.evaluate(() => ({
    tabs: [...document.querySelectorAll('.shell-tabs__tab')].map((tab) => {
      const span = tab.querySelector('span');
      const line = parseFloat(getComputedStyle(span).lineHeight) || 1;
      return { text: tab.textContent?.trim(), lines: Math.round(span.getBoundingClientRect().height / line), height: Math.round(tab.getBoundingClientRect().height) };
    }),
    more: Math.round(document.querySelector('.shell-tabs__more')?.getBoundingClientRect().height ?? 0),
  }));
  const tall = facts.tabs.filter((tab) => tab.lines > 2 || tab.height > 44);
  // «المزيد» is the track's height: 44 px tabs plus the track's padding and border.
  if (tall.length || facts.more > 54) throw new Error(`${label}: ${JSON.stringify(facts)}, expected names on two lines at most and the bar at 44 px`);
  // SP-BW-2: the workspace's first section stays on screen beside the open one (ST-BW-6), not the open one alone.
  const first = { ar: 'اليوم', en: 'Today' }[lang];
  const row = await page.evaluate(() => [...document.querySelectorAll('.shell-tabs__tab')].map((tab) => {
    const box = tab.getBoundingClientRect();
    return { text: tab.textContent?.trim(), on: box.width > 0 && box.left >= -1 && box.right <= window.innerWidth + 1, current: tab.getAttribute('aria-current') === 'page' };
  }));
  if (!row.find((tab) => tab.text === first)?.on || !row.find((tab) => tab.current)?.on) {
    throw new Error(`${label}: with «${name}» open the row is ${JSON.stringify(row)}, expected «${first}» on screen beside it`);
  }
  await close(opened, label);
  return label;
}

/** A tablet beside the side menu: "Settings" once stood one letter a line here, and the bar was 216 px tall. */
async function checkTabletBar(browser, screen, width, lang) {
  const label = `tablet bar ${screen} ${width} ${lang}`;
  const opened = await openPage(browser, width, 900, `screen=${screen}${lang === 'en' ? '&lang=en' : ''}`);
  const { page } = opened;
  const facts = await page.evaluate(() => {
    const range = document.createRange();
    const name = document.querySelector('.shell-bar__name, .shell-bar__breadcrumb ol');
    range.selectNodeContents(name);
    const words = range.getBoundingClientRect();
    const tools = document.querySelector('.shell-bar__tools').getBoundingClientRect();
    const shown = (element) => { const box = element.getBoundingClientRect(); return { width: box.width, height: box.height, name: element.getAttribute('aria-label') ?? '' }; };
    return {
      bar: document.querySelector('.shell-bar__row').getBoundingClientRect().height,
      words: { width: words.width, height: words.height },
      cut: [name, ...name.querySelectorAll('*')].filter((element) => getComputedStyle(element).display !== 'none' && element.scrollWidth > element.clientWidth + 1 && getComputedStyle(element).overflowX !== 'visible').map((element) => element.textContent),
      covered: Math.min(words.right, tools.right) - Math.max(words.left, tools.left),
      toolsInside: tools.left >= -1 && tools.right <= window.innerWidth + 1,
      person: shown(document.querySelector('.shell-bar__tools button:has(> .shell-bar__who)')),
      preview: shown(document.querySelector('.shell-bar__preview > select')),
    };
  });
  if (Math.abs(facts.bar - 56) > 0.5) throw new Error(`${label}: the top bar is ${facts.bar} px, expected 56`);
  if (facts.words.width < 8 || facts.words.height > 42) throw new Error(`${label}: the place's name is not on one line: ${JSON.stringify(facts.words)}`);
  if (facts.cut.length) throw new Error(`${label}: the place's name is cut: ${facts.cut.join(' | ')}`);
  if (facts.covered > 0 || !facts.toolsInside) throw new Error(`${label}: the bar's buttons cover the place's name or leave the screen: ${JSON.stringify(facts)}`);
  for (const button of [facts.person, facts.preview]) {
    if (!button.name || button.width < 39.5 || button.width > 48 || button.height < 39.5) throw new Error(`${label}: not a named 40 px icon: ${JSON.stringify(button)}`);
  }
  await tapSizes(page, '.shell-bar__tools', false, label);
  await close(opened, label);
  return label;
}

/** A phone: the closed side menu stands just off the screen, so a shadow on it drew a grey strip down every page. */
async function checkDrawerShadow(browser, screen, lang) {
  const label = `side menu shadow ${screen} ${lang}`;
  const opened = await openPage(browser, PHONE_WIDTH, 844, `screen=${screen}${lang === 'en' ? '&lang=en' : ''}`);
  const { page } = opened;
  const shadow = () => page.evaluate(() => getComputedStyle(document.querySelector('.sidebar')).boxShadow);
  const closed = await shadow();
  if (closed !== 'none') throw new Error(`${label}: the closed side menu has a shadow (${closed})`);
  await page.getByRole('button', { name: lang === 'ar' ? 'فتح القائمة' : 'Open menu' }).click();
  await page.locator('.sidebar.is-open').waitFor({ state: 'visible', timeout: TIMEOUT });
  if ((await shadow()) === 'none') throw new Error(`${label}: the open side menu has no shadow`);
  await close(opened, label);
  return label;
}

let server = null;
let browser = null;
const passed = [];
try {
  const executablePath = browserExecutable();
  if (!executablePath) throw new Error('No Chromium-family browser found; set DESIGN_BROWSER_EXE');
  server = await startServer();
  origin = server.origin;
  browser = await chromium.launch({ executablePath, headless: true });
  for (const item of SCREENS) {
    for (const size of SIZES) {
      for (const lang of LANGS) passed.push(await checkScreen(browser, item, size, lang));
    }
  }
  for (const lang of LANGS) {
    passed.push(await checkMoreSheet(browser, lang));
    passed.push(await checkMoreSheet(browser, lang, [1024, 768]));
    passed.push(await checkAccountSheet(browser, lang));
    // The narrowest phone and the narrowest computer too: the picker never shrinks, and the places give way.
    for (const size of [...SIZES, [320, 700], [1024, 768]]) passed.push(await checkSectionPicker(browser, size, lang));
    for (const size of SIZES) passed.push(await checkSimpleViewNotice(browser, size, lang));
    for (const size of SIZES) passed.push(await checkRecordGuard(browser, size, lang));
  }
  for (const item of SCREENS.filter((screen) => screen.tabs)) {
    for (const width of NARROW_WIDTHS) {
      for (const lang of LANGS) passed.push(await checkNarrowBar(browser, item, width, lang));
    }
  }
  for (const lang of LANGS) {
    for (const screen of ['settings', 'sales', 'brokers', 'hr', 'property', 'legal', 'finance', 'procurement', 'inventory', 'followup']) {
      for (const width of [768, 820]) passed.push(await checkTabletBar(browser, screen, width, lang));
    }
    for (const screen of ['sales', 'hr', 'finance']) passed.push(await checkDrawerShadow(browser, screen, lang));
  }
  for (const width of [...new Set([320, 350, 360])]) {
    for (const lang of LANGS) passed.push(await checkLateSection(browser, width, lang));
  }
  passed.push(await checkTwoLines(browser, { screen: 'finance', name: 'Exports & reconcile' }, 320, 'en'));
  passed.push(await checkTwoLines(browser, { screen: 'finance', name: 'التصدير والمطابقة' }, 320, 'ar'));
  passed.push(await checkNoMenuRow(browser));
  for (const screen of ['hr', 'sales', 'property-today']) {
    for (const lang of LANGS) passed.push(await checkSidebarFrame(browser, screen, lang));
  }
  // The narrowest computer, where the top bar is fullest and the side menu nearest the tools' menu (UI-SB-1).
  for (const lang of LANGS) passed.push(await checkSidebarFrame(browser, 'sales', lang, [1024, 768]));
  for (const item of REAL_FRAMES) {
    for (const lang of LANGS) passed.push(await checkRealFrame(browser, item, lang));
  }
  for (const size of [[1366, 768], [1280, 800], [PHONE_WIDTH, 844]]) {
    for (const lang of LANGS) passed.push(await checkFullHeight(browser, size, lang));
  }
  if (outside.length) throw new Error(`requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
  console.log(`Shell rendered check passed (${passed.length} checks at ${PHONE_WIDTH} and 1366, the section bars also at ${NARROW_WIDTHS.join(' and ') || 'no narrower width'}, ar and en).`);
} catch (error) {
  console.error(`FAIL shell rendered check: ${error instanceof Error ? error.message : error}`);
  if (process.env.DESIGN_DEBUG) console.error(error);
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => undefined);
  server?.child?.kill('SIGTERM');
}
