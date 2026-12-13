#!/usr/bin/env node
/*
 * Rendered check for the Procurement workspace on the shared frame: the real ProcurementWorkspace (every section)
 * in the workspace wrapper, on sample data only (design-standard-procurement-preview.html?frame=<section>). Starts
 * its own Vite on a free port bound to 127.0.0.1 and opens each section at the phone width (DESIGN_PHONE_WIDTH, 390
 * by default) and 1366 in Arabic and English. It fails when Procurement draws its own old head or section row
 * (.app-sales-head, .app-section-bar) instead of the shared section bar (WorkspaceFrame: .shell-tabs, its links in
 * the sections' order, the open one marked, three plus «المزيد» on a phone), and on each section on the standard
 * when there is more than one main button, a tap under 44 px on a phone or 40 on a computer, a sideways scroll, low
 * contrast, text under 13 px, a browser dropdown or date box, more or fewer than one h1, or a title that is not the
 * standard's 28 px (24 on a phone) Tajawal. Today's counters are links into their sections, and a tab opens its
 * section. Exits 1 on failure. DESIGN_CPU_THROTTLE=6 slows the CPU as CI might (openSteadyPage).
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
// DESIGN_PHONE_WIDTH tries a narrower phone (e.g. 360) in place of 390.
const PHONE_WIDTH = Number(process.env.DESIGN_PHONE_WIDTH || 390);
const isPhone = (width) => width < 1000;

/** The sections in the bar's order (src/pages/Procurement/sections.ts), with each one's page title. */
const SECTIONS = [
  { id: 'today', ar: 'اليوم', en: 'Today', title: { ar: 'اليوم', en: 'Today' } },
  { id: 'requests', ar: 'الطلبات', en: 'Requests', title: { ar: 'طلبات الشراء', en: 'Purchase requests' } },
  { id: 'packages', ar: 'الحزم والعروض', en: 'Packages & quotes', title: { ar: 'الحزم والعروض', en: 'Packages & quotes' } },
  { id: 'orders', ar: 'الأوامر والاستلام', en: 'Orders & deliveries', title: null },
  { id: 'suppliers', ar: 'الموردون', en: 'Suppliers', title: { ar: 'الموردون', en: 'Suppliers' } },
  { id: 'approvals', ar: 'الاعتمادات', en: 'Approvals', title: { ar: 'الاعتمادات', en: 'Approvals' } },
  { id: 'settings', ar: 'الإعدادات', en: 'Settings', title: { ar: 'إعدادات المشتريات', en: 'Procurement settings' } },
];
/** Every section's screen is on the design standard, so the whole screen is checked as well as the frame. */
const STANDARD = new Set(SECTIONS.map((s) => s.id));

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

/** One main button, tap sizes, no sideways scroll, contrast, no cut-off text and no browser boxes. */
async function checkBasics(page, label, width, expectedMain) {
  await settle(page, label);
  const mainCount = await page.locator('button[data-tone="main"]:visible').count();
  // -1: at most one (P1.2), where the section's own state decides whether it has one.
  if (expectedMain === -1 ? mainCount > 1 : mainCount !== expectedMain) throw new Error(`${label}: one-main-button found ${mainCount}, expected ${expectedMain === -1 ? 'at most 1' : expectedMain}`);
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


/** The frame itself: the shared section bar, no old head, one standard title (F2, B2.2, B2.4, P6.1, P6.2). */
async function checkFrame(page, label, width, lang, section) {
  const phone = isPhone(width);
  const facts = await page.evaluate(() => {
    const visible = (element) => element && element.getBoundingClientRect().width > 0;
    const h1s = [...document.querySelectorAll('h1')].filter(visible);
    const tabs = [...document.querySelectorAll('.shell-tabs .shell-tabs__list a')];
    return {
      oldHead: document.querySelectorAll('.app-sales-head, .app-sales-brand').length,
      oldBar: document.querySelectorAll('.app-section-bar').length,
      frame: Boolean(document.querySelector('.app-sales-workspace .shell-frame .shell-tabs')),
      barLabel: document.querySelector('.shell-tabs nav')?.getAttribute('aria-label') ?? null,
      tabs: tabs.map((a) => ({ href: a.getAttribute('href'), text: a.textContent?.trim(), current: a.getAttribute('aria-current') === 'page' })),
      more: document.querySelector('.shell-tabs__more') ? { current: document.querySelector('.shell-tabs__more')?.getAttribute('aria-current') === 'page' } : null,
      h1: h1s.map((h) => ({ text: h.textContent?.trim(), size: parseFloat(getComputedStyle(h).fontSize), font: getComputedStyle(h).fontFamily })),
    };
  });
  if (facts.oldHead) throw new Error(`${label}: Procurement draws its own old head (.app-sales-head) instead of the shared frame`);
  if (facts.oldBar) throw new Error(`${label}: Procurement draws its own old section row (.app-section-bar) instead of the shared section bar`);
  if (!facts.frame) throw new Error(`${label}: no shared section bar (WorkspaceFrame .shell-tabs) inside the workspace wrapper`);
  const barLabel = lang === 'ar' ? 'أقسام المشتريات' : 'Procurement sections';
  if (facts.barLabel !== barLabel) throw new Error(`${label}: the section bar is named «${facts.barLabel}», expected «${barLabel}»`);
  const expected = SECTIONS.map((s) => `/procurement/${s.id}`);
  const hrefs = facts.tabs.map((tab) => tab.href);
  // The sections in order; on a phone an open section later than those shown takes the last slot (ST-UI-10).
  const openIndex = SECTIONS.findIndex((s) => s.id === section.id);
  const order = (list) => (openIndex >= hrefs.length ? [...list.slice(0, hrefs.length - 1), list[openIndex]] : list.slice(0, hrefs.length));
  if (hrefs.join() !== order(expected).join()) throw new Error(`${label}: section links ${hrefs.join(', ')} are not the sections in order`);
  if (phone) {
    if (hrefs.length > 3 || !facts.more) throw new Error(`${label}: a phone shows ${hrefs.length} sections and ${facts.more ? 'a' : 'no'} «المزيد» (P6.1)`);
  } else if (hrefs.length !== SECTIONS.length || facts.more) {
    throw new Error(`${label}: a computer shows ${hrefs.length} of ${SECTIONS.length} sections${facts.more ? ' and «المزيد»' : ''} (P6.2)`);
  }
  const names = facts.tabs.map((tab) => tab.text);
  const words = order(SECTIONS.map((s) => s[lang]));
  if (names.join('|') !== words.join('|')) throw new Error(`${label}: section names ${names.join('|')}, expected ${words.join('|')}`);
  const current = facts.tabs.filter((tab) => tab.current).map((tab) => tab.href);
  // The open section is always on the bar and marked there, never only through «المزيد» (ST-UI-10).
  if (current.join() !== `/procurement/${section.id}` || facts.more?.current) {
    throw new Error(`${label}: the open section is not the one marked current (${current.join(', ') || (facts.more?.current ? '«المزيد»' : 'none')})`);
  }
  if (facts.h1.length !== 1) throw new Error(`${label}: one-h1 found ${facts.h1.length}: ${facts.h1.map((h) => h.text).join(' | ')}`);
  const [h1] = facts.h1;
  if (section.title && !h1.text.startsWith(section.title[lang])) throw new Error(`${label}: the page title is «${h1.text}», expected «${section.title[lang]}»`);
  const size = phone ? 24 : 28;
  if (Math.abs(h1.size - size) > 0.5) throw new Error(`${label}: page title ${h1.size}px, expected ${size}px (B2.2)`);
  if (!/Tajawal/.test(h1.font)) throw new Error(`${label}: page title in ${h1.font}, not Tajawal (B2.1)`);
  // B2.1, B2.2: no heading in the older look's Arial or 26 px earth (.app-sales h2) inside a section on the standard.
  if (STANDARD.has(section.id)) {
    const odd = await page.evaluate(() => [...document.querySelectorAll('.shell-frame h2, .shell-frame h3')]
      .filter((h) => h.getBoundingClientRect().width > 0)
      .map((h) => ({ text: h.textContent?.trim().slice(0, 30), size: parseFloat(getComputedStyle(h).fontSize), font: getComputedStyle(h).fontFamily }))
      .filter((h) => h.size > 20 || !/Tajawal/.test(h.font)));
    if (odd.length) throw new Error(`${label}: headings off the standard ${JSON.stringify(odd.slice(0, 4))}`);
  }
  return `frame (${hrefs.length} sections${facts.more ? ' + «المزيد»' : ''}, «${h1.text}» ${h1.size}px)`;
}

async function checkSection(page, origin, width, lang, section) {
  const label = `${section.id}-${width}-${lang}`;
  await open(page, origin, width, `?frame=${section.id}${lang === 'en' ? '&lang=en' : ''}`);
  // The workspace wrapper, not the shared bar: an old head in its place must reach checkFrame's own message.
  await page.locator('.app-sales-workspace').waitFor({ state: 'visible', timeout: 15000 });
  await page.waitForFunction(() => [...document.querySelectorAll('h1, h2')].some((h) => h.getBoundingClientRect().width > 0), null, { timeout: 15000 });
  await page.waitForFunction(() => !document.querySelector('.standard-loading[data-shown]'), null, { timeout: 15000 });
  const frame = await checkFrame(page, label, width, lang, section);
  const basics = STANDARD.has(section.id) ? `, ${await checkBasics(page, label, width, section.id === 'today' ? 0 : -1)}` : '';
  console.log(`ok ${label}: ${frame}${basics}`);
}

/** Today: every counter is a link into its section, and following one opens that section in the frame (L6.2). */
async function checkToday(page, origin, width) {
  const label = `today-${width}-links`;
  await open(page, origin, width, '?frame=today');
  await page.locator('.proc-std-tile').first().waitFor({ state: 'visible', timeout: 15000 });
  const links = await page.locator('.proc-std-tiles--grid a.proc-std-tile').evaluateAll((all) => all.map((a) => ({ href: a.getAttribute('href'), text: a.textContent?.trim() })));
  const wanted = ['/procurement/approvals', '/procurement/requests', '/procurement/orders', '/procurement/packages'];
  for (const href of wanted) if (!links.some((link) => link.href === href)) throw new Error(`${label}: no counter links to ${href} (${links.map((l) => l.href).join(', ')})`);
  if (links.some((link) => !SECTIONS.some((s) => link.href === `/procurement/${s.id}`))) throw new Error(`${label}: a counter links outside the sections`);
  // PR-BW-6: each order not issued yet opens that order.
  const orderLinks = await page.locator('a.proc-std-tile--order').evaluateAll((all) => all.map((a) => a.getAttribute('href')));
  if (orderLinks.join() !== '/procurement/orders?proc-open-x-order=o2,/procurement/orders?proc-open-x-order=o3') throw new Error(`${label}: order rows link to ${orderLinks.join(', ')}`);
  // PR-UI-3: in Arabic the order's number sits on the row's start (right) edge, with its supplier.
  const edges = await page.locator('a.proc-std-tile--order').first().evaluate((a) => {
    const code = a.querySelector('bdi').getBoundingClientRect();
    const label = a.querySelector('.proc-std-tile__label').getBoundingClientRect();
    return { code: code.right, label: label.right };
  });
  if (Math.abs(edges.code - edges.label) > 2) throw new Error(`${label}: the order number is not at the row's start edge (${Math.round(edges.code)} vs ${Math.round(edges.label)})`);
  // L6.1: what waits on the person comes first.
  const waiting = await page.locator('.proc-std-tiles--grid a.proc-std-tile').evaluateAll((all) => all.map((a) => a.classList.contains('proc-std-tile--waiting')));
  if (waiting.indexOf(false) !== -1 && waiting.lastIndexOf(true) > waiting.indexOf(false)) throw new Error(`${label}: a waiting counter comes after one that is not (L6.1)`);
  await page.locator('.proc-std-tiles--grid a.proc-std-tile[href="/procurement/packages"]').click();
  await page.waitForFunction(() => [...document.querySelectorAll('h1')].some((h) => h.getBoundingClientRect().width > 0 && h.textContent.includes('الحزم والعروض')), null, { timeout: 15000 })
    .catch(() => { throw new Error(`${label}: following «طلبات معتمدة بانتظار حزمة» did not open Packages & quotes`); });
  console.log(`ok ${label}: ${links.length} counters link into their sections; waiting first; one opens its section`);

  for (const status of ['loading', 'failed', 'empty']) {
    const stateLabel = `today-${width}-${status}`;
    await open(page, origin, width, `?frame=today&status=${status}`);
    if (status === 'loading') await page.locator('.standard-loading[data-shown]').waitFor({ state: 'attached', timeout: 15000 });
    else if (status === 'failed') await page.locator('.standard-state--failed').waitFor({ state: 'visible', timeout: 15000 });
    else await page.locator('.standard-state--empty').waitFor({ state: 'visible', timeout: 15000 });
    console.log(`ok ${stateLabel}: ${await checkFrame(page, stateLabel, width, 'ar', SECTIONS[0])}, ${await checkBasics(page, stateLabel, width, 0)}`);
  }
}

/** A tab opens its section in the same frame (the computer's underline tabs; the phone's own row). */
async function checkTabs(page, origin, width) {
  const label = `tabs-${width}`;
  await open(page, origin, width, '?frame=today');
  await page.locator('.shell-tabs a[href="/procurement/requests"]').click();
  await page.waitForFunction(() => [...document.querySelectorAll('h1')].some((h) => h.getBoundingClientRect().width > 0 && h.textContent.includes('طلبات الشراء')), null, { timeout: 15000 })
    .catch(() => { throw new Error(`${label}: the «الطلبات» tab did not open the requests`); });
  const current = await page.locator('.shell-tabs a[aria-current="page"]').getAttribute('href');
  if (current !== '/procurement/requests') throw new Error(`${label}: after the tab, the current tab is ${current}`);
  console.log(`ok ${label}: the «الطلبات» tab opens the requests in the frame`);
}

const calls = (page) => page.evaluate(() => window.__procPreview.calls.map((c) => c.name));
async function waitCall(page, name, label) {
  try {
    await page.waitForFunction((n) => window.__procPreview.calls.some((c) => c.name === n), name, { timeout: 10000 });
  } catch {
    throw new Error(`${label}: the action «${name}» was not sent (sent: ${(await calls(page)).join(', ')})`);
  }
}

/** The other states of a section on the standard (S1–S3), in the frame. */
async function checkStates(page, origin, width, section, { empty = true } = {}) {
  for (const status of ['loading', 'failed', ...(empty ? ['empty'] : [])]) {
    const label = `${section.id}-${width}-${status}`;
    await open(page, origin, width, `?frame=${section.id}&status=${status}`);
    if (status === 'loading') await page.locator('.standard-loading[data-shown]').waitFor({ state: 'attached', timeout: 15000 });
    else if (status === 'failed') await page.locator('.standard-state--failed').waitFor({ state: 'visible', timeout: 15000 });
    else await page.locator('.standard-state--empty').waitFor({ state: 'visible', timeout: 15000 });
    console.log(`ok ${label}: ${await checkFrame(page, label, width, 'ar', section)}, ${await checkBasics(page, label, width, status === 'empty' ? -1 : 0)}`);
  }
}

/** Approvals: approving asks first and says what it does (P3.2), then sends it; rejecting needs its reason (P7.4). */
async function checkApprovals(page, origin, width) {
  let label = `approvals-${width}-approve`;
  await open(page, origin, width, '?frame=approvals');
  await page.getByRole('button', { name: 'اعتماد', exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor({ state: 'visible' });
  if (!(await dialog.textContent()).includes('PR-2026-0002')) throw new Error(`${label}: the question does not name the request`);
  await settle(page, label);
  await dialog.getByRole('button', { name: 'اعتماد الاحتياج' }).click();
  await waitCall(page, 'request approve', label);
  console.log(`ok ${label}: asked first with the request named, then sent`);

  label = `approvals-${width}-reject`;
  await open(page, origin, width, '?frame=approvals');
  await page.getByRole('button', { name: 'رفض', exact: true }).first().click();
  const sheet = page.getByRole('dialog');
  await sheet.waitFor({ state: 'visible' });
  await settle(page, label);
  // PR-UI-1: the sheet names what is rejected, and closes with the same word as the approve question.
  const sheetText = await sheet.textContent();
  if (!sheetText.includes('رفض الاحتياج PR-2026-0002')) throw new Error(`${label}: the reject sheet does not name the request («${sheetText.slice(0, 80)}»)`);
  if (!(await sheet.getByRole('button', { name: 'إلغاء', exact: true }).count())) throw new Error(`${label}: the reject sheet's way out is not «إلغاء»`);
  await sheet.getByRole('button', { name: 'رفض', exact: true }).click();
  await sheet.getByText('اكتب السبب للمتابعة.').waitFor({ state: 'visible' });
  await sheet.getByRole('textbox').fill('السعر أعلى من الميزانية');
  await sheet.getByRole('button', { name: 'رفض', exact: true }).click();
  await waitCall(page, 'request reject', label);
  console.log(`ok ${label}: the reason is asked for, then the rejection is sent`);

  label = `approvals-${width}-refused`;
  await open(page, origin, width, '?frame=approvals&fail=1');
  await page.getByRole('button', { name: 'اعتماد الترسية', exact: true }).first().click();
  await page.getByRole('dialog').waitFor({ state: 'visible' });
  await settle(page, label);
  await page.getByRole('dialog').getByRole('button', { name: 'اعتماد الترسية' }).click();
  await page.getByRole('dialog').locator('.standard-failure-banner').waitFor({ state: 'visible', timeout: 10000 })
    .catch(() => { throw new Error(`${label}: a refused approval shows no failure banner in its question`); });
  console.log(`ok ${label}: a refused approval keeps its question open with the failure banner`);
}

/** Settings: monetary history (PR-UI-4), reviewed policy save feedback (P5.1), and the switch-off reason (W7). */
async function checkSettings(page, origin, width) {
  const label = `settings-${width}-save`;
  await open(page, origin, width, '?frame=settings');
  // PR-UI-4: the stored limit reads «50,000», and the log «50,000.00 ر.س».
  const shown = await page.getByLabel('حد الإعفاء شامل الضريبة (ر.س)').inputValue();
  if (shown !== '50,000') throw new Error(`${label}: the limit box shows «${shown}», expected «50,000»`);
  if (!(await page.locator('body').innerText()).includes('\u2067\u206650,000.00\u2069\u00a0ر.س\u061c\u2069')) throw new Error(`${label}: the settings log does not write «50,000.00 ر.س»`);
  await page.getByLabel('حد الإعفاء شامل الضريبة (ر.س)').fill('75000');
  if ((await page.evaluate(() => window.__procPreview.calls.filter(call => call.name === 'saveSettings').length)) !== 0) throw new Error(`${label}: financial policy saved before review`);
  await page.getByRole('button', { name: 'مراجعة تغيير القواعد', exact: true }).click();
  const review = page.getByRole('dialog');
  await review.waitFor({ state: 'visible' });
  if (!(await review.innerText()).includes('\u2067\u206675,000.00\u2069\u00a0ر.س\u061c\u2069')) throw new Error(`${label}: the review omits the new monetary consequence`);
  await review.getByRole('button', { name: 'تطبيق تغيير القواعد', exact: true }).click();
  await review.waitFor({ state: 'hidden' });
  await waitCall(page, 'saveSettings', label);
  await page.getByRole('button', { name: 'تم الحفظ', exact: true }).waitFor({ state: 'visible', timeout: 10000 })
    .catch(() => { throw new Error(`${label}: the save does not show «تم الحفظ» on its button`); });
  const writes = await page.evaluate(() => window.__procPreview.calls.filter(call => call.name === 'saveSettings'));
  if (writes.length !== 1 || JSON.stringify(writes[0].payload) !== JSON.stringify({ legal_exemption_limit: '75000' })) throw new Error(`${label}: the reviewed policy did not send exactly its original numeric patch`);
  if (!(await page.locator('.proc-std-lines').innerText()).includes('\u2067\u206675,000.00\u2069\u00a0ر.س\u061c\u2069')) throw new Error(`${label}: the saved monetary change is absent from history`);
  const off = page.getByRole('button', { name: 'إيقاف المشتريات' });
  if (!(await off.isDisabled())) throw new Error(`${label}: switching off is possible without a reason`);
  if (!(await page.getByText('اكتب سبب الإيقاف للمتابعة.').isVisible())) throw new Error(`${label}: the disabled switch does not say why (W7)`);
  console.log(`ok ${label}: saved on its button; switching off waits for its reason, saying so`);
}

/** Packages: a package opens as its record with the comparison; a recommendation is sent from its sheet. */
async function checkPackages(page, origin, width) {
  const label = `packages-${width}-record`;
  await open(page, origin, width, '?frame=packages');
  await page.getByRole('button', { name: /RFQ-2026-0001/ }).first().click();
  await page.waitForFunction(() => [...document.querySelectorAll('h1')].some((h) => h.getBoundingClientRect().width > 0 && h.textContent.includes('حديد الدور الثالث')), null, { timeout: 15000 })
    .catch(() => { throw new Error(`${label}: the package did not open as its record`); });
  if (!isPhone(width) && !(await page.locator('.proc-std-table-scroll table').count())) throw new Error(`${label}: no comparison table on a computer`);
  if (isPhone(width) && (await page.locator('main table, .proc-preview__main table').count())) throw new Error(`${label}: a table on a phone (P10.1)`);
  console.log(`ok ${label}: ${await checkFrame(page, label, width, 'ar', { id: 'packages', title: null })}, ${await checkBasics(page, label, width, -1)}`);
  await page.getByRole('button', { name: 'التوصية بالترسية' }).first().click();
  const sheet = page.getByRole('dialog');
  await sheet.waitFor({ state: 'visible' });
  await settle(page, label);
  await sheet.getByRole('button', { name: 'إرسال التوصية' }).click();
  await waitCall(page, 'package recommend', label);
  console.log(`ok packages-${width}-recommend: the recommendation is sent from its sheet`);
  await open(page, origin, width, '?frame=packages&proc-packages-x-open=k1');
  await page.getByRole('button', { name: 'عرض مورد' }).first().click();
  await page.waitForFunction(() => [...document.querySelectorAll('h1')].some((h) => h.getBoundingClientRect().width > 0 && h.textContent.includes('تسجيل عرض مورد')), null, { timeout: 15000 })
    .catch(() => { throw new Error(`packages-${width}-quote: the quote form did not open as its page`); });
  await page.getByRole('button', { name: 'حفظ العرض' }).filter({ visible: true }).first().click();
  await page.getByText('اختر المورد الذي أرسل العرض.').waitFor({ state: 'visible' });
  console.log(`ok packages-${width}-quote: ${await checkBasics(page, `packages-${width}-quote`, width, 1)}; the supplier is asked for`);

  // PR-BW-2: system back from a half-typed quote returns to the package, not the list.
  await page.getByLabel('رقم عرض المورد').fill('Q-77');
  await page.goBack();
  await page.waitForFunction(() => [...document.querySelectorAll('h1')].some((h) => h.getBoundingClientRect().width > 0 && h.textContent.includes('حديد الدور الثالث')), null, { timeout: 15000 })
    .catch(async () => { throw new Error(`packages-${width}-back: back from the quote form did not return to the package (h1 «${await page.locator('h1:visible').first().textContent()}»)`); });
  console.log(`ok packages-${width}-back: back from the quote form returns to the package`);

  // PR-UI-2: the decide and order states each show exactly one main button, inside «الخطوة التالية».
  for (const [id, main] of [['k3', 'اعتماد الترسية'], ['k4', 'إعداد أمر الشراء']]) {
    const stateLabel = `packages-${width}-${id}-next`;
    await open(page, origin, width, `?frame=packages&proc-packages-x-open=${id}`);
    await page.locator('#proc-package-next').waitFor({ state: 'visible', timeout: 15000 })
      .catch(() => { throw new Error(`${stateLabel}: no «الخطوة التالية» card`); });
    const mains = await page.locator('button[data-tone="main"]:visible').evaluateAll((all) => all.map((b) => ({ text: b.textContent.trim(), inNext: Boolean(b.closest('section')?.querySelector('#proc-package-next')) })));
    if (mains.length !== 1 || !mains[0].inNext || !mains[0].text.includes(main)) throw new Error(`${stateLabel}: main buttons ${JSON.stringify(mains)}, expected only «${main}» inside «الخطوة التالية»`);
    console.log(`ok ${stateLabel}: one main button «${main}» inside «الخطوة التالية», ${await checkBasics(page, stateLabel, width, 1)}`);
  }
  // PR-BW-3: drafting the order sends it and opens Orders (the app's address then carries proc-open-x-order=<id>).
  await page.getByRole('button', { name: 'إعداد أمر الشراء' }).click();
  await waitCall(page, 'order draft', `packages-${width}-draft`);
  await page.waitForFunction(() => [...document.querySelectorAll('.shell-tabs a[aria-current="page"], .shell-tabs__more[aria-current="page"]')].length > 0
    && [...document.querySelectorAll('h1')].some((h) => h.getBoundingClientRect().width > 0 && /الأوامر|أوامر/.test(h.textContent)), null, { timeout: 15000 })
    .catch(() => { throw new Error(`packages-${width}-draft: drafting did not open Orders`); });
  console.log(`ok packages-${width}-draft: the draft is sent and Orders opens`);

  // PR-BW-5: empty, the page says a request is approved first and leads to Requests, not to an empty form.
  await open(page, origin, width, '?frame=packages&status=empty');
  await page.locator('.standard-state--empty').waitFor({ state: 'visible', timeout: 15000 });
  if (!(await page.locator('.standard-state--empty').textContent()).includes('يُعتمد الطلب أولاً')) throw new Error(`packages-${width}-empty: the empty line does not say a request is approved first`);
  if (!(await page.getByRole('button', { name: 'فتح الطلبات' }).count())) throw new Error(`packages-${width}-empty: no way to the requests`);
  console.log(`ok packages-${width}-empty: says to approve a request first, with «فتح الطلبات»`);
}

/** Suppliers: one opens as its record and its trade details save on their button; the add form is a page. */
async function checkSuppliers(page, origin, width) {
  const label = `suppliers-${width}-record`;
  await open(page, origin, width, '?frame=suppliers');
  await page.getByRole('button', { name: /شركة الحديد التجريبية/ }).first().click();
  await page.waitForFunction(() => [...document.querySelectorAll('h1')].some((h) => h.getBoundingClientRect().width > 0 && h.textContent.includes('شركة الحديد التجريبية')), null, { timeout: 15000 })
    .catch(() => { throw new Error(`${label}: the supplier did not open as its record`); });
  console.log(`ok ${label}: ${await checkBasics(page, label, width, 1)}`);
  await page.getByRole('button', { name: 'حفظ البيانات التجارية' }).filter({ visible: true }).first().click();
  await waitCall(page, 'saveTrade', label);
  await open(page, origin, width, '?frame=suppliers&proc-suppliers-x-form=new');
  await page.getByLabel('الاسم بالعربية').fill('مورد تجريبي جديد');
  await page.getByRole('button', { name: 'إضافة المورد' }).filter({ visible: true }).first().click();
  await waitCall(page, 'saveParty', `suppliers-${width}-add`);
  console.log(`ok suppliers-${width}-trade-and-add: trade details saved; a supplier added from its form page`);
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED Procurement frame rendered checks: no installed Chromium or Edge browser found';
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
      for (const lang of ['ar', 'en']) {
        for (const section of SECTIONS) await checkSection(page, server.origin, width, lang, section);
      }
      await checkToday(page, server.origin, width);
      await checkTabs(page, server.origin, width);
      await checkApprovals(page, server.origin, width);
      await checkSettings(page, server.origin, width);
      await checkPackages(page, server.origin, width);
      await checkSuppliers(page, server.origin, width);
      for (const id of ['packages', 'suppliers', 'approvals', 'settings']) await checkStates(page, server.origin, width, SECTIONS.find((s) => s.id === id), { empty: id !== 'settings' });
    }
    if (outside.length) throw new Error(`requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
    console.log('ok procurement frame preview: no request to another origin, /api or /rest');
    console.log('Procurement frame rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(`FAIL Procurement frame rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
