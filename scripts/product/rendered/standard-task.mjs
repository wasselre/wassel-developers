#!/usr/bin/env node
/**
 * Rendered check of the shared task page's P13 parts (owner approved 7 Dec 2026), on design-standard-task-preview.html.
 * Starts its own Vite on a free port bound to 127.0.0.1 (or uses DESIGN_PREVIEW_URL) and checks, at the phone size and
 * 1366×900, in Arabic and English:
 *   record (P13.S1)
 *   - computer: the header is ONE row: Back, the title with its kind right beside it, three tags, then at the row's end
 *     one main button, one secondary button and «إجراءات أخرى», whose greyed item keeps its reason;
 *   - a tag with no tone is drawn in sand, never like the quiet kind label;
 *   - phone (P13.S9.2): the header keeps the title, its kind and one tag, the most urgent (the danger one); the main
 *     button and «إجراءات أخرى» share the bottom bar, each whole, and the menu leads with the secondary button, which runs;
 *   form (P13.K4, L4.3)
 *   - the five steps are one compact row between the header and the fields, the current one named (on a phone only it;
 *     the others are still in the row's text);
 *   - computer: the main button is not on the header row but in the save bar, with the secondary «حفظ كمسودة» beside
 *     it; the bar spans the page, is opaque, stays at the bottom of the screen while the form scrolls and sits after the
 *     last field at the end; a field reached with Tab is scrolled clear of the bar;
 *   - phone: the main button stays in the bottom bar, with no second bar, and a field reached with Tab is scrolled clear
 *     of that bar (P13.S9.6);
 *   short
 *   - computer: a short form's save bar sits right after its fields, not at the bottom of the screen;
 *   plain
 *   - a task page that passes none of the new parts keeps today's header: Back, the title and the main button in the
 *     title row on a computer, the bottom bar on a phone;
 *   - no sideways scroll, no page error, and no request leaves the preview.
 * The phone size is DESIGN_PHONE_SIZE (default 390x844; for example 360x740 for a small phone). Exits 1 on failure.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const previewPath = '/design-standard-task-preview.html';
const previewSource = '/src/dev/screens/standardtask/preview.tsx';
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
    if (!await servesPreview(`${origin}${previewPath}`)) throw new Error('DESIGN_PREVIEW_URL does not serve the task page preview');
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
    throw new Error('Vite did not serve the task page preview within 30 seconds');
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
  ar: { title: 'عقد 1042', kind: 'عقد إيجار', tags: ['سارٍ', 'متأخر', 'موثق في إيجار'], main: 'اعتماد التجديد', second: 'تعديل', menu: 'إجراءات أخرى',
    items: ['كشف حساب', 'إنهاء العقد', 'إضافة ملاحظة'], reason: 'يُنهى العقد بعد تسوية الدفعات المتأخرة', next: 'التالي', draft: 'حفظ كمسودة', save: 'حفظ', close: 'إغلاق',
    steps: ['المستأجر', 'المبنى', 'الوحدة', 'التفاصيل', 'المراجعة'], stepsLabel: 'خطوات العقد' },
  en: { title: 'Lease 1042', kind: 'Lease', tags: ['Active', 'Late', 'On Ejar'], main: 'Approve renewal', second: 'Edit', menu: 'More actions',
    items: ['Statement', 'End the lease', 'Add a note'], reason: 'The lease ends once late payments are settled', next: 'Next', draft: 'Save draft', save: 'Save', close: 'Close',
    steps: ['Tenant', 'Building', 'Unit', 'Details', 'Review'], stepsLabel: 'Lease steps' },
};

const box = (locator) => locator.evaluate((element) => { const r = element.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; });
const ran = (page) => page.locator('.task-preview__ran').textContent();

/** P13.S1: the header's items and the title's parts all sit on one line. */
async function oneRow(page, label) {
  const row = await page.locator('.standard-task-page__header').evaluate((header) => {
    const items = [...header.children, ...header.querySelector('.standard-task-page__title')?.children ?? []]
      .map((element) => element.getBoundingClientRect()).filter((rect) => rect.width > 0);
    const outer = header.getBoundingClientRect();
    return { height: outer.height, tallest: Math.max(...items.map((rect) => rect.height)), spread: Math.max(...items.map((rect) => rect.top + rect.height / 2)) - Math.min(...items.map((rect) => rect.top + rect.height / 2)) };
  });
  if (row.height > row.tallest + 1 || row.spread > 12) throw new Error(`${label}: the header is not one row (height ${row.height}, tallest item ${row.tallest}, centres ${row.spread}px apart)`);
  return row.height;
}

async function checkRecord(browser, width, height, lang) {
  const words = WORDS[lang], phone = width < 768, label = `record ${width}x${height} ${lang}`;
  const opened = await openPage(browser, width, height, `?view=record${lang === 'en' ? '&lang=en' : ''}`);
  const { page } = opened;
  const header = page.locator('.standard-task-page__header');
  const h1 = header.locator('h1'), kind = header.locator('.standard-task-page__kind');
  if ((await h1.textContent()).trim() !== words.title) throw new Error(`${label}: the title is not the record's name`);
  if ((await kind.textContent()).trim() !== words.kind) throw new Error(`${label}: no quiet kind label`);
  const [title, kindBox] = [await box(h1), await box(kind)];
  const gap = lang === 'ar' ? title.left - kindBox.right : kindBox.left - title.right;
  if (gap < 0 || gap > 16 || Math.abs((title.top + title.bottom) / 2 - (kindBox.top + kindBox.bottom) / 2) > 12) throw new Error(`${label}: the kind is not right beside the title (gap ${gap})`);
  const tags = (await header.locator('.standard-status-chip').allTextContents()).map((text) => text.trim());
  // Changed after the first review (UI B1): a phone keeps the most urgent tag, the danger «متأخر», not the first.
  const expectedTags = phone ? [words.tags[1]] : words.tags;
  if (JSON.stringify(tags) !== JSON.stringify(expectedTags)) throw new Error(`${label}: tags ${JSON.stringify(tags)}, expected ${JSON.stringify(expectedTags)}`);
  // UI B2: a tag with no tone is sand, so it never reads as the quiet kind label beside it.
  const tones = await header.locator('.standard-status-chip').evaluateAll((chips) => chips.map((chip) => chip.getAttribute('data-tone')));
  if (!phone && tones[2] !== 'sand') throw new Error(`${label}: the tag with no tone should be sand, got ${JSON.stringify(tones)}`);
  if (phone) {
    if (await header.locator('.standard-task-page__actions, button:not([data-task-back])').count()) throw new Error(`${label}: actions stayed in the phone header (P13.S9.2)`);
    const bar = page.locator('.standard-frame__bottom .standard-task-page__phone-actions');
    const main = bar.getByRole('button', { name: words.main, exact: true }), more = bar.getByRole('button', { name: words.menu, exact: true });
    if (!await main.count() || !await more.count()) throw new Error(`${label}: the bottom bar does not hold the main button and «${words.menu}»`);
    const [mainBox, moreBox] = [await box(main), await box(more)];
    if (mainBox.right > moreBox.left && moreBox.right > mainBox.left) throw new Error(`${label}: the main button and the menu overlap in the bottom bar`);
    for (const [name, rect] of [['main', mainBox], ['menu', moreBox]]) if (rect.left < 0 || rect.right > width || rect.bottom > height) throw new Error(`${label}: the ${name} button leaves the screen`);
    if (await more.evaluate((button) => button.scrollWidth > button.clientWidth + 1)) throw new Error(`${label}: «${words.menu}» does not fit its button`);
    await more.click();
    const sheet = page.getByRole('dialog', { name: words.menu });
    await sheet.waitFor({ state: 'visible' });
    const items = (await sheet.getByRole('menuitem').allTextContents()).map((text) => text.trim());
    const expected = [words.second, ...words.items];
    if (items.length !== expected.length || !expected.every((item, index) => items[index]?.startsWith(item))) throw new Error(`${label}: the phone menu reads ${JSON.stringify(items)}, expected the secondary button first, then ${JSON.stringify(words.items)}`);
    if ((await sheet.locator('.standard-actions-menu__reason').textContent())?.trim() !== words.reason) throw new Error(`${label}: the greyed item lost its reason in the sheet`);
    await sheet.getByRole('menuitem', { name: words.second, exact: true }).click();
    await sheet.waitFor({ state: 'detached' });
    await page.waitForFunction(() => document.querySelector('.task-preview__ran')?.textContent === 'edit');
  } else {
    const rowHeight = await oneRow(page, label);
    const actions = header.locator('.standard-task-page__actions');
    const [actionsBox, headerBox] = [await box(actions), await box(header)];
    const atEnd = lang === 'ar' ? Math.abs(actionsBox.left - headerBox.left) <= 1 : Math.abs(actionsBox.right - headerBox.right) <= 1;
    if (!atEnd) throw new Error(`${label}: the actions are not at the header row's end`);
    const buttons = (await actions.locator('button').allTextContents()).map((text) => text.trim());
    if (buttons[0] !== words.main || buttons[1] !== words.second || !buttons[2]?.includes(words.menu) || buttons.length !== 3) throw new Error(`${label}: the row's actions read ${JSON.stringify(buttons)}`);
    if (await header.locator('.standard-button--main').count() !== 1) throw new Error(`${label}: not exactly one main button on the row (P13.S1.2)`);
    await actions.getByRole('button', { name: words.second, exact: true }).click();
    if (await ran(page) !== 'edit') throw new Error(`${label}: the secondary button did not run`);
    await actions.getByRole('button', { name: words.menu }).click();
    const menu = page.getByRole('menu');
    await menu.waitFor();
    const items = (await menu.getByRole('menuitem').allTextContents()).map((text) => text.trim());
    if (items.length !== 3 || !words.items.every((item, index) => items[index].startsWith(item))) throw new Error(`${label}: the menu holds ${JSON.stringify(items)}`);
    if (!await menu.getByText(words.reason).isVisible()) throw new Error(`${label}: the greyed item's reason is not visible (P13.S7.2)`);
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'detached' });
    console.log(`ok ${label}: one ${Math.round(rowHeight)}px header row (Back, title, kind beside it, three tags, main, secondary, «${words.menu}» at the end with the greyed reason)`);
  }
  await noSidewaysScroll(page, label);
  await close(opened, label);
  if (phone) console.log(`ok ${label}: the header keeps the title, kind and the most urgent tag; the main button and «${words.menu}» share the bottom bar, whole; the menu leads with «${words.second}», which runs`);
}

/** P13.K4: the wizard's steps, one compact row between the header and the fields. */
async function checkSteps(page, label, words, phone) {
  const steps = page.getByRole('list', { name: words.stepsLabel, exact: true });
  const rect = await box(steps);
  if (rect.height > 40) throw new Error(`${label}: the steps take more than one row (${rect.height}px)`);
  const [headerBox, fieldBox] = [await box(page.locator('.standard-task-page__header')), await box(page.locator('.standard-task-page__body input').first())];
  if (rect.top < headerBox.bottom || rect.bottom > fieldBox.top) throw new Error(`${label}: the steps are not between the header and the fields`);
  const items = steps.locator('li');
  if (await items.count() !== 5) throw new Error(`${label}: ${await items.count()} steps`);
  const current = steps.locator('li[aria-current="step"]');
  if (await current.count() !== 1 || (await current.locator('.standard-task-page__step-name').textContent()) !== words.steps[1]) throw new Error(`${label}: the current step is not «${words.steps[1]}»`);
  if (!await current.locator('.standard-task-page__step-name').isVisible()) throw new Error(`${label}: the current step's name is hidden`);
  const shown = await steps.locator('.standard-task-page__step-name').evaluateAll((names) => names.map((name) => name.getBoundingClientRect().width > 1));
  const text = await steps.textContent();
  if (!words.steps.every((name) => text.includes(name))) throw new Error(`${label}: a step's name is missing from the row's text`);
  if (phone && shown.filter(Boolean).length !== 1) throw new Error(`${label}: the phone names ${shown.filter(Boolean).length} steps, not the current one only`);
  if (!phone && !shown.every(Boolean)) throw new Error(`${label}: a computer hides a step's name`);
  return rect.height;
}

/** A field reached with Tab is scrolled clear of the bar at the bottom (`selector`), never left under it. */
async function tabClearOf(page, label, selector) {
  await page.evaluate(() => window.scrollTo(0, 0));
  const target = await page.evaluate((barSelector) => {
    const bar = document.querySelector(barSelector).getBoundingClientRect();
    const inputs = [...document.querySelectorAll('.standard-task-page__body input')];
    const index = inputs.findIndex((input) => input.getBoundingClientRect().bottom > bar.top);
    const before = inputs.slice(0, index).findLast((input) => input.getBoundingClientRect().bottom <= bar.top);
    before.focus({ preventScroll: true });
    return index;
  }, selector);
  let reached = null;
  for (let press = 0; press < 8 && !reached; press++) {
    await page.keyboard.press('Tab');
    reached = await page.evaluate(() => {
      const element = document.activeElement, inputs = [...document.querySelectorAll('.standard-task-page__body input')];
      return inputs.includes(element) && inputs.indexOf(element) >= 0 ? { index: inputs.indexOf(element), bottom: element.getBoundingClientRect().bottom, top: element.getBoundingClientRect().top } : null;
    });
    if (reached && reached.index < target) reached = null;
  }
  const barTop = (await box(page.locator(selector))).top;
  if (!reached || reached.top < 0 || reached.bottom > barTop) throw new Error(`${label}: a field reached with Tab stays under the bar (${JSON.stringify(reached)}, bar top ${barTop})`);
}

async function checkForm(browser, width, height, lang) {
  const words = WORDS[lang], phone = width < 768, label = `form ${width}x${height} ${lang}`;
  const opened = await openPage(browser, width, height, `?view=form${lang === 'en' ? '&lang=en' : ''}`);
  const { page } = opened;
  const stepsHeight = await checkSteps(page, label, words, phone);
  const header = page.locator('.standard-task-page__header');
  if (await header.getByRole('button', { name: words.next, exact: true }).count()) throw new Error(`${label}: the main button sits on the header row (L4.3)`);
  if (phone) {
    if (await page.locator('.standard-task-page__save-bar').count()) throw new Error(`${label}: a phone draws a second save bar`);
    if (!await page.locator('.standard-frame__bottom').getByRole('button', { name: words.next, exact: true }).count()) throw new Error(`${label}: the main button left the phone's bottom bar`);
    if (await header.getByRole('button', { name: words.draft }).count()) throw new Error(`${label}: «${words.draft}» stayed in the phone header (P13.S9.2)`);
    await tabClearOf(page, label, '.standard-frame__bottom');
    await noSidewaysScroll(page, label);
    await close(opened, label);
    console.log(`ok ${label}: the steps are one ${stepsHeight}px row naming the current step only; the main button stays in the bottom bar; Tab scrolls a field clear of it`);
    return;
  }
  const bar = page.locator('.standard-task-page__save-bar');
  // BW B-3: both save choices sit together in the bar, the main one first; neither is on the header row.
  const saves = (await bar.getByRole('button').allTextContents()).map((text) => text.trim());
  if (JSON.stringify(saves) !== JSON.stringify([words.next, words.draft])) throw new Error(`${label}: the save bar should hold «${words.next}» then «${words.draft}», got ${JSON.stringify(saves)}`);
  if (await header.getByRole('button', { name: words.draft }).count()) throw new Error(`${label}: «${words.draft}» stayed on the header row (P13.K4)`);
  const style = await bar.evaluate((element) => ({ background: getComputedStyle(element).backgroundColor, section: element.closest('[data-task-page]').getBoundingClientRect().width, width: element.getBoundingClientRect().width }));
  if (/rgba\(.*, 0\)|transparent/.test(style.background)) throw new Error(`${label}: the save bar is see-through`);
  if (Math.abs(style.width - style.section) > 1) throw new Error(`${label}: the save bar does not span the page (${style.width} of ${style.section})`);
  const scrollable = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
  if (scrollable < 400) throw new Error(`${label}: the preview form is too short to test the bar (${scrollable}px to scroll)`);
  for (const at of [0, 0.5]) {
    await page.evaluate((share) => window.scrollTo(0, Math.round((document.documentElement.scrollHeight - window.innerHeight) * share)), at);
    const rect = await box(bar);
    if (Math.abs(rect.bottom - height) > 1) throw new Error(`${label}: scrolled ${at * 100}%, the save bar is not at the bottom of the screen (bottom ${rect.bottom})`);
  }
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const [endBar, lastField] = [await box(bar), await box(page.locator('.standard-task-page__body input').last())];
  if (endBar.top < lastField.bottom || endBar.bottom > height + 1) throw new Error(`${label}: at the end the save bar covers the last field or leaves the screen`);
  await tabClearOf(page, label, '.standard-task-page__save-bar');
  await noSidewaysScroll(page, label);
  await close(opened, label);
  console.log(`ok ${label}: the steps are one ${stepsHeight}px row; «${words.next}» and «${words.draft}» are in an opaque save bar spanning the page, at the bottom of the screen while the form scrolls and after the last field at its end; Tab scrolls a field clear of it`);
}

async function checkShort(browser, width, height, lang) {
  const words = WORDS[lang], phone = width < 768, label = `short ${width}x${height} ${lang}`;
  const opened = await openPage(browser, width, height, `?view=short${lang === 'en' ? '&lang=en' : ''}`);
  const { page } = opened;
  if (phone) {
    if (!await page.locator('.standard-frame__bottom').getByRole('button', { name: words.save, exact: true }).count()) throw new Error(`${label}: the main button left the phone's bottom bar`);
  } else {
    const [bar, body] = [await box(page.locator('.standard-task-page__save-bar')), await box(page.locator('.standard-task-page__body'))];
    if (bar.top - body.bottom < 0 || bar.top - body.bottom > 24 || bar.bottom > height - 100) throw new Error(`${label}: a short form's save bar is not right after its fields (gap ${bar.top - body.bottom}, bottom ${bar.bottom})`);
  }
  await noSidewaysScroll(page, label);
  await close(opened, label);
  console.log(`ok ${label}: ${phone ? 'the main button stays in the bottom bar' : 'the save bar sits right after the fields'}`);
}

async function checkPlain(browser, width, height, lang) {
  const words = WORDS[lang], phone = width < 768, label = `plain ${width}x${height} ${lang}`;
  const opened = await openPage(browser, width, height, `?view=plain${lang === 'en' ? '&lang=en' : ''}`);
  const { page } = opened;
  const header = await page.locator('.standard-task-page__header').evaluate((element) => ({
    className: element.className,
    children: [...element.children].map((child) => child.tagName === 'H1' ? 'h1' : child.querySelector('button')?.textContent?.trim() ?? child.tagName),
  }));
  const expected = phone ? [words.close, 'h1'] : [words.close, 'h1', words.save];
  if (header.className !== 'standard-task-page__header' || JSON.stringify(header.children) !== JSON.stringify(expected)) throw new Error(`${label}: the header changed: ${JSON.stringify(header)}`);
  if (await page.locator('.standard-task-page__save-bar, .standard-task-page__steps, .standard-task-page__title').count()) throw new Error(`${label}: a page passing no new part grew one`);
  if (phone && !await page.locator('.standard-frame__bottom').getByRole('button', { name: words.save, exact: true }).count()) throw new Error(`${label}: the main button left the phone's bottom bar`);
  await noSidewaysScroll(page, label);
  await close(opened, label);
  console.log(`ok ${label}: today's header (Back, title${phone ? '; the main button in the bottom bar' : ', the main button'})`);
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED standard task page rendered checks: no installed Chromium or Edge browser found';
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
        await checkRecord(browser, width, height, lang);
        await checkForm(browser, width, height, lang);
        await checkShort(browser, width, height, lang);
        await checkPlain(browser, width, height, lang);
      }
    }
    if (outside.length) throw new Error(`task page preview: requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
    console.log('ok task page preview: no request to another origin, /api or /rest');
    console.log('Standard task page rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(`FAIL standard task page rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
