#!/usr/bin/env node
/**
 * Rendered check of the shared one-row page header (P13.S1, P13.S7.1, P13.S9.2; owner approved 7 Dec 2026) on
 * design-standard-header-preview.html. Starts its own Vite on a free port bound to 127.0.0.1 (or uses
 * DESIGN_PREVIEW_URL) and checks, at the phone size and 1366×900, in Arabic and English:
 *   list (a list page)
 *   - computer: the header is ONE row: the title and count with its ⓘ right beside it, the page's three views, then at
 *     the row's end the quiet refresh icon, one main button, one secondary button and «إجراءات أخرى», whose greyed item
 *     keeps its reason; the ⓘ opens the page's explanation; a view, refresh and the secondary button each run;
 *   - phone (P13.S9.2): the header keeps the title (never broken inside a word), the ⓘ, the refresh icon beside them and
 *     the views; the main button and «إجراءات أخرى» share the fixed bottom bar, each whole, and the menu leads with the
 *     secondary button, which runs; at the page's end the last row sits clear above the bar;
 *   unit (a kind and three tags)
 *   - the kind is a quiet label right beside the title; three tags on a computer, the one with no tone in sand; a phone
 *     keeps one tag, the urgent (danger) one;
 *   home (title, ⓘ, refresh and one main button)
 *   - no «إجراءات أخرى» anywhere when there is nothing to put in it (P13.S1.8); a phone's bar holds the main button alone;
 *   pm (the list header through Property management's PmTop)
 *   - the same one row and bottom bar, with refresh as the quiet icon;
 *   plain
 *   - a page that passes none of the new parts keeps today's header: the title, its count and line, and the main
 *     button in the title row on a computer; on a phone the title only, with no bottom bar;
 *   - every view: no sideways scroll, no page error, and no request leaves the preview.
 * The phone size is DESIGN_PHONE_SIZE (default 390x844; for example 360x740 for a small phone). Exits 1 on failure.
 */
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const previewPath = '/design-standard-header-preview.html';
const previewSource = '/src/dev/screens/standardheader/preview.tsx';
const PHONE = (() => {
  const setting = process.env.DESIGN_PHONE_SIZE?.trim() || '390x844';
  const match = /^(\d{3})x(\d{3,4})$/.exec(setting);
  if (!match || Number(match[1]) > 767) throw new Error(`DESIGN_PHONE_SIZE must be a phone size such as 360x740, not ${JSON.stringify(setting)}`);
  return [Number(match[1]), Number(match[2])];
})();
const SIZES = [PHONE, [1366, 900]];
const LANGS = ['ar', 'en'];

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
    if (!await servesPreview(`${origin}${previewPath}`)) throw new Error('DESIGN_PREVIEW_URL does not serve the page header preview');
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
    throw new Error('Vite did not serve the page header preview within 30 seconds');
  } catch (error) {
    child.kill('SIGTERM');
    throw error;
  }
}

const outside = [];
let origin = '';

async function openPage(browser, width, height, query) {
  const { context, page } = await openSteadyPage(browser, { viewport: { width, height } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    const target = new URL(request.url());
    if (!['http:', 'https:'].includes(target.protocol)) return;
    if (target.origin !== origin || target.pathname.startsWith('/api/') || target.pathname.startsWith('/rest/')) outside.push(request.url());
  });
  await page.goto(`${origin}${previewPath}${query}`, { waitUntil: 'networkidle' });
  await page.locator('[data-ready="true"]').waitFor({ state: 'attached', timeout: 60000 });
  await page.evaluate(() => document.fonts.ready);
  await settle(page, query);
  return { page, context, errors };
}

async function close({ context, errors }, label) {
  await context.close();
  if (errors.length) throw new Error(`${label}: page errors ${errors.slice(0, 3).join(' | ')}`);
}

async function noSidewaysScroll(page, label) {
  const overflow = await page.evaluate(() => ({ page: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), viewport: window.innerWidth }));
  if (overflow.page > overflow.viewport) throw new Error(`${label}: no-sideways-scroll scrollWidth ${overflow.page} exceeds ${overflow.viewport}`);
}

const WORDS = {
  ar: { title: 'العقود', count: '62', help: 'شرح العقود', helpText: 'كل عقود الإيجار وحالة دفعاتها.', views: ['الكل', 'المتأخرة', 'التجديد'], viewsLabel: 'عرض العقود',
    refresh: 'تحديث', main: 'عقد جديد', second: 'استيراد', menu: 'إجراءات أخرى', items: ['تصدير', 'أرشفة المنتهية'], reason: 'لا عقود منتهية للأرشفة',
    unit: 'وحدة 12', kind: 'وحدة', tags: ['مؤجرة', 'متأخرة', 'مفروشة'], pay: 'تسجيل دفعة', home: 'اليوم', repair: 'طلب صيانة', subtitle: 'كل عقود الإيجار', lease: 'عقد' },
  en: { title: 'Leases', count: '62', help: 'About leases', helpText: 'Every lease and the state of its payments.', views: ['All', 'Late', 'Renewal'], viewsLabel: 'Lease views',
    refresh: 'Refresh', main: 'New lease', second: 'Import', menu: 'More actions', items: ['Export', 'Archive ended'], reason: 'No ended leases to archive',
    unit: 'Unit 12', kind: 'Unit', tags: ['Let', 'Late', 'Furnished'], pay: 'Record a payment', home: 'Today', repair: 'Repair request', subtitle: 'Every lease', lease: 'Lease' },
};

const box = (locator) => locator.evaluate((element) => { const r = element.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; });
const ran = (page) => page.locator('.header-preview__ran').textContent();
const query = (view, lang) => `?view=${view}${lang === 'en' ? '&lang=en' : ''}`;
const ROW = '.standard-page-top__row--one';

/** P13.S1: the row's items and the title's parts all sit on one line. Returns the row's height. */
async function oneRow(page, label) {
  const row = await page.locator(ROW).evaluate((element) => {
    const line = element.querySelector('.standard-page-top__title-line');
    const items = [...element.children, ...line.children].filter((child) => child !== element.querySelector('.standard-page-top__heading'))
      .map((child) => child.getBoundingClientRect()).filter((rect) => rect.width > 0);
    const outer = element.getBoundingClientRect();
    return { height: outer.height, tallest: Math.max(...items.map((rect) => rect.height)), spread: Math.max(...items.map((rect) => rect.top + rect.height / 2)) - Math.min(...items.map((rect) => rect.top + rect.height / 2)) };
  });
  if (row.height > row.tallest + 1 || row.spread > 12) throw new Error(`${label}: the header is not one row (height ${row.height}, tallest item ${row.tallest}, centres ${row.spread}px apart)`);
  return row.height;
}

/** The title is never broken inside a word: each word of the h1 sits on one line. */
async function titleWhole(page, label) {
  const broken = await page.locator(`${ROW} h1`).evaluate((h1) => {
    const walker = document.createTreeWalker(h1, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      for (const match of node.textContent.matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        const tops = new Set([...range.getClientRects()].map((rect) => Math.round(rect.top)));
        if (tops.size > 1) return match[0];
      }
    }
    return null;
  });
  if (broken) throw new Error(`${label}: the title breaks inside «${broken}»`);
}

/** «إجراءات أخرى» opened on a computer: its items in order and the greyed one's reason visible. */
async function computerMenu(page, label, words, actions) {
  await actions.getByRole('button', { name: words.menu }).click();
  const menu = page.getByRole('menu');
  await menu.waitFor();
  const items = (await menu.getByRole('menuitem').allTextContents()).map((text) => text.trim());
  if (items.length !== words.items.length || !words.items.every((item, index) => items[index].startsWith(item))) throw new Error(`${label}: the menu holds ${JSON.stringify(items)}`);
  if (!await menu.getByText(words.reason).isVisible()) throw new Error(`${label}: the greyed item's reason is not visible (P13.S1.4)`);
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'detached' });
}

/** The phone's fixed bottom bar: `names` in order, each whole, inside the screen and not overlapping. */
async function phoneBar(page, label, names, width, height) {
  const bar = page.locator('.standard-frame__bottom .standard-frame__phone-action');
  if (await bar.count() !== 1) throw new Error(`${label}: no single bottom bar`);
  const buttons = bar.locator('button').filter({ visible: true });
  const read = (await buttons.evaluateAll((list) => list.map((button) => (button.getAttribute('aria-label') ?? button.textContent ?? '').trim())));
  if (read.length !== names.length || !names.every((name, index) => read[index].startsWith(name))) throw new Error(`${label}: the bottom bar holds ${JSON.stringify(read)}, expected ${JSON.stringify(names)}`);
  const rects = [];
  for (let index = 0; index < names.length; index++) {
    const button = buttons.nth(index), rect = await box(button);
    if (rect.left < 0 || rect.right > width + 0.5 || rect.bottom > height + 0.5) throw new Error(`${label}: «${names[index]}» leaves the screen`);
    if (await button.evaluate((element) => element.scrollWidth > element.clientWidth + 1)) throw new Error(`${label}: «${names[index]}» does not fit its button`);
    rects.push(rect);
  }
  if (rects.length === 2 && rects[0].right > rects[1].left && rects[1].right > rects[0].left) throw new Error(`${label}: the bottom bar's buttons overlap`);
  if (Math.abs((await box(page.locator('.standard-frame__bottom'))).bottom - height) > 1) throw new Error(`${label}: the bottom bar is not at the bottom of the screen`);
  return bar;
}

/** At the page's end the last row sits clear above the fixed bar (the space kept under the page). */
async function lastRowClear(page, label) {
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(50);
  const [last, bar] = [await box(page.locator('.header-preview__rows li').last()), await box(page.locator('.standard-frame__bottom'))];
  if (last.bottom > bar.top + 0.5) throw new Error(`${label}: at the page's end the last row (bottom ${last.bottom}) is under the bottom bar (top ${bar.top})`);
  await page.evaluate(() => window.scrollTo(0, 0));
}

async function checkList(browser, width, height, lang, view) {
  const words = WORDS[lang], phone = width < 768, label = `${view} ${width}x${height} ${lang}`;
  const opened = await openPage(browser, width, height, query(view, lang));
  const { page } = opened;
  const row = page.locator(ROW);
  if (await row.count() !== 1) throw new Error(`${label}: no one-row header`);
  const h1 = row.locator('h1');
  if ((await h1.textContent()).replace(/\s+/g, ' ').trim() !== `${words.title} ${words.count}`) throw new Error(`${label}: the title reads «${await h1.textContent()}»`);
  await titleWhole(page, label);
  const help = row.getByRole('button', { name: words.help, exact: true });
  if (await help.count() !== 1) throw new Error(`${label}: no ⓘ beside the title (P13.S7.1)`);
  const [title, helpBox] = [await box(h1), await box(help)];
  const gap = lang === 'ar' ? title.left - helpBox.right : helpBox.left - title.right;
  if (gap < 0 || gap > 16 || Math.abs((title.top + title.bottom) / 2 - (helpBox.top + helpBox.bottom) / 2) > 12) throw new Error(`${label}: the ⓘ is not right beside the title (gap ${gap})`);
  if (await page.locator('.standard-page-top__subtitle').count()) throw new Error(`${label}: a sentence row under the title (P13.S7.1)`);
  await help.click();
  const sheet = page.getByRole('dialog');
  await sheet.waitFor({ state: 'visible' });
  if (!(await sheet.textContent()).includes(words.helpText)) throw new Error(`${label}: the ⓘ does not open the page's explanation`);
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'detached' });
  const tabs = row.getByRole('tablist', { name: words.viewsLabel, exact: true });
  if (await tabs.count() !== 1) throw new Error(`${label}: the views are not in the header row (P13.S1.6)`);
  const tabBox = await box(tabs);
  if (tabBox.left < 0 || tabBox.right > width) throw new Error(`${label}: the views leave the screen`);
  await tabs.getByRole('tab', { name: words.views[1], exact: true }).click();
  if (await tabs.getByRole('tab', { name: words.views[1], exact: true }).getAttribute('aria-selected') !== 'true') throw new Error(`${label}: choosing a view did not select it`);
  if (!(await page.locator('#header-preview-panel li').first().textContent()).includes(words.views[1])) throw new Error(`${label}: the chosen view did not show`);
  const refresh = row.getByRole('button', { name: words.refresh, exact: true });
  if (await refresh.count() !== 1) throw new Error(`${label}: no refresh icon in the header`);
  if ((await refresh.textContent()).trim()) throw new Error(`${label}: refresh is a text button, not the quiet icon (P13.S1.2)`);
  await refresh.click();
  if (await ran(page) !== 'refresh') throw new Error(`${label}: refresh did not run`);
  if (phone) {
    const stray = await row.locator('button').evaluateAll((list) => list.map((button) => (button.getAttribute('aria-label') ?? button.textContent ?? '').trim()).filter((name) => name));
    const allowed = new Set([words.help, words.refresh, ...words.views]);
    const extra = stray.filter((name) => !allowed.has(name));
    if (extra.length) throw new Error(`${label}: actions stayed in the phone header: ${JSON.stringify(extra)} (P13.S9.2)`);
    // The refresh icon sits beside the title on its line; the views follow under them when they do not fit.
    const refreshBox = await box(refresh);
    if (Math.abs((title.top + title.bottom) / 2 - (refreshBox.top + refreshBox.bottom) / 2) > 12) throw new Error(`${label}: the refresh icon is not beside the title`);
    for (const tab of await tabs.getByRole('tab').all()) if ((await box(tab)).height < 43.5) throw new Error(`${label}: a view tab is under 44 px on a phone`);
    const bar = await phoneBar(page, label, [words.main, words.menu], width, height);
    await bar.getByRole('button', { name: words.menu, exact: true }).click();
    const menu = page.getByRole('dialog', { name: words.menu });
    await menu.waitFor({ state: 'visible' });
    const items = (await menu.getByRole('menuitem').allTextContents()).map((text) => text.trim());
    const expected = [words.second, ...words.items];
    if (items.length !== expected.length || !expected.every((item, index) => items[index]?.startsWith(item))) throw new Error(`${label}: the phone menu reads ${JSON.stringify(items)}, expected the secondary button first, then ${JSON.stringify(words.items)}`);
    if ((await menu.locator('.standard-actions-menu__reason').textContent())?.trim() !== words.reason) throw new Error(`${label}: the greyed item lost its reason in the sheet`);
    await menu.getByRole('menuitem', { name: words.second, exact: true }).click();
    await menu.waitFor({ state: 'detached' });
    await page.waitForFunction(() => document.querySelector('.header-preview__ran')?.textContent === 'import');
    await bar.getByRole('button', { name: words.main, exact: true }).click();
    if (await ran(page) !== 'new') throw new Error(`${label}: the main button in the bottom bar did not run`);
    await lastRowClear(page, label);
    await noSidewaysScroll(page, label);
    await close(opened, label);
    console.log(`ok ${label}: the header keeps the whole title, ⓘ, refresh beside them and the views; «${words.main}» and «${words.menu}» share the bottom bar, whole; the menu leads with «${words.second}», which runs; the last row clears the bar`);
    return;
  }
  const rowHeight = await oneRow(page, label);
  const actions = row.locator('.standard-page-top__actions');
  const [actionsBox, rowBox] = [await box(actions), await box(row)];
  const atEnd = lang === 'ar' ? Math.abs(actionsBox.left - rowBox.left) <= 1 : Math.abs(actionsBox.right - rowBox.right) <= 1;
  if (!atEnd) throw new Error(`${label}: the actions are not at the header row's end`);
  const names = await actions.locator('button').evaluateAll((list) => list.map((button) => (button.getAttribute('aria-label') ?? button.textContent ?? '').trim()));
  const expected = [words.refresh, words.main, words.second, words.menu];
  if (names.length !== expected.length || !expected.every((name, index) => names[index].includes(name))) throw new Error(`${label}: the row's actions read ${JSON.stringify(names)}, expected ${JSON.stringify(expected)}`);
  if (await row.locator('.standard-button--main').count() !== 1) throw new Error(`${label}: not exactly one main button on the row (P13.S1.2)`);
  await actions.getByRole('button', { name: words.second, exact: true }).click();
  if (await ran(page) !== 'import') throw new Error(`${label}: the secondary button did not run`);
  await computerMenu(page, label, words, actions);
  if (await page.locator('.standard-frame__bottom').count()) throw new Error(`${label}: a computer draws a bottom bar`);
  await noSidewaysScroll(page, label);
  await close(opened, label);
  console.log(`ok ${label}: one ${Math.round(rowHeight)}px header row (title and count, ⓘ beside it, three views, refresh icon, «${words.main}», «${words.second}», «${words.menu}» at the end with the greyed reason)`);
}

async function checkUnit(browser, width, height, lang) {
  const words = WORDS[lang], phone = width < 768, label = `unit ${width}x${height} ${lang}`;
  const opened = await openPage(browser, width, height, query('unit', lang));
  const { page } = opened;
  const row = page.locator(ROW);
  const h1 = row.locator('h1'), kind = row.locator('.standard-page-top__kind');
  if ((await h1.textContent()).trim() !== words.unit) throw new Error(`${label}: the title is not the record's name (P13.S1.5)`);
  if ((await kind.textContent()).trim() !== words.kind) throw new Error(`${label}: no quiet kind label`);
  const [title, kindBox] = [await box(h1), await box(kind)];
  const gap = lang === 'ar' ? title.left - kindBox.right : kindBox.left - title.right;
  if (gap < 0 || gap > 16 || Math.abs((title.top + title.bottom) / 2 - (kindBox.top + kindBox.bottom) / 2) > 12) throw new Error(`${label}: the kind is not right beside the title (gap ${gap})`);
  const tags = (await row.locator('.standard-status-chip').allTextContents()).map((text) => text.trim());
  const expectedTags = phone ? [words.tags[1]] : words.tags;
  if (JSON.stringify(tags) !== JSON.stringify(expectedTags)) throw new Error(`${label}: tags ${JSON.stringify(tags)}, expected ${JSON.stringify(expectedTags)}`);
  const tones = await row.locator('.standard-status-chip').evaluateAll((chips) => chips.map((chip) => chip.getAttribute('data-tone')));
  if (!phone && tones[2] !== 'sand') throw new Error(`${label}: the tag with no tone should be sand, got ${JSON.stringify(tones)}`);
  if (phone && tones[0] !== 'danger') throw new Error(`${label}: the phone's one tag is not the urgent one`);
  if (phone) {
    await titleWhole(page, label);
    await phoneBar(page, label, [words.pay, words.menu], width, height);
  } else {
    const rowHeight = await oneRow(page, label);
    const names = await row.locator('.standard-page-top__actions button').evaluateAll((list) => list.map((button) => (button.getAttribute('aria-label') ?? button.textContent ?? '').trim()));
    const expected = [words.refresh, words.pay, words.menu];
    if (names.length !== expected.length || !expected.every((name, index) => names[index].includes(name))) throw new Error(`${label}: the row's actions read ${JSON.stringify(names)}`);
    await computerMenu(page, label, words, row.locator('.standard-page-top__actions'));
    console.log(`ok ${label}: one ${Math.round(rowHeight)}px row: the title, its kind right beside it, three tags (the toneless one in sand), refresh, «${words.pay}», «${words.menu}»`);
  }
  await noSidewaysScroll(page, label);
  await close(opened, label);
  if (phone) console.log(`ok ${label}: the header keeps the title, its kind and the urgent tag; «${words.pay}» and «${words.menu}» share the bottom bar`);
}

async function checkHome(browser, width, height, lang) {
  const words = WORDS[lang], phone = width < 768, label = `home ${width}x${height} ${lang}`;
  const opened = await openPage(browser, width, height, query('home', lang));
  const { page } = opened;
  if (await page.getByRole('button', { name: words.menu }).count()) throw new Error(`${label}: an empty «${words.menu}» is drawn (P13.S1.8)`);
  if (phone) {
    await phoneBar(page, label, [words.repair], width, height);
    const fill = await page.locator('.standard-frame__phone-action').evaluate((bar) => {
      const style = getComputedStyle(bar), inner = bar.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      return { button: bar.querySelector('button').getBoundingClientRect().width, inner };
    });
    if (fill.button < fill.inner - 1) throw new Error(`${label}: the lone main button does not fill the bar (${fill.button} of ${fill.inner})`);
  } else {
    await oneRow(page, label);
    const names = await page.locator(`${ROW} .standard-page-top__actions button`).evaluateAll((list) => list.map((button) => (button.getAttribute('aria-label') ?? button.textContent ?? '').trim()));
    if (JSON.stringify(names) !== JSON.stringify([words.refresh, words.repair])) throw new Error(`${label}: the row's actions read ${JSON.stringify(names)}`);
  }
  await noSidewaysScroll(page, label);
  await close(opened, label);
  console.log(`ok ${label}: no empty «${words.menu}»; ${phone ? `«${words.repair}» fills the bottom bar alone` : `refresh and «${words.repair}» at the row's end`}`);
}

async function checkPlain(browser, width, height, lang) {
  const words = WORDS[lang], phone = width < 768, label = `plain ${width}x${height} ${lang}`;
  const opened = await openPage(browser, width, height, query('plain', lang));
  const { page } = opened;
  const header = await page.locator('header.standard-page-top').evaluate((element) => ({
    className: element.className,
    row: [...element.querySelector('.standard-page-top__row').children].map((child) => child.className),
    heading: [...element.querySelector('.standard-page-top__heading').children].map((child) => child.tagName.toLowerCase()),
    title: element.querySelector('h1').textContent.replace(/\s+/g, ' ').trim(),
  }));
  const expected = {
    className: phone ? 'standard-page-top standard-page-top--phone' : 'standard-page-top',
    row: phone ? ['standard-page-top__heading'] : ['standard-page-top__heading', 'standard-page-top__action'],
    heading: ['h1', 'p'],
    title: `${words.title} ${words.count}`,
  };
  if (JSON.stringify(header) !== JSON.stringify(expected)) throw new Error(`${label}: the header changed: ${JSON.stringify(header)}`);
  if ((await page.locator('.standard-page-top__subtitle').textContent()).trim() !== words.subtitle) throw new Error(`${label}: the line under the title changed`);
  if (await page.locator('.standard-frame__bottom, .standard-page-top__refresh, .standard-page-top__phone-bar').count()) throw new Error(`${label}: a page passing no new part grew one`);
  await noSidewaysScroll(page, label);
  await close(opened, label);
  console.log(`ok ${label}: today's header (the title, its count and line${phone ? '' : ', the main button in the title row'})`);
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED standard page header rendered checks: no installed Chromium or Edge browser found';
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
      for (const lang of LANGS) {
        await checkList(browser, width, height, lang, 'list');
        await checkUnit(browser, width, height, lang);
        await checkHome(browser, width, height, lang);
        await checkList(browser, width, height, lang, 'pm');
        await checkPlain(browser, width, height, lang);
      }
    }
    if (outside.length) throw new Error(`page header preview: requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
    console.log('ok page header preview: no request to another origin, /api or /rest');
    console.log('Standard page header rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(`FAIL standard page header rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
