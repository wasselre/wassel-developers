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
 *   slots (P13.S7.1, S1.6, S1.2: a person's record)
 *   - the ⓘ right beside the title opens the explanation and gives focus back; the record's three views sit after the
 *     title's tag and switch the panel; the quiet refresh icon, named «تحديث» / "Refresh", runs once and not again while
 *     it reads, and is not counted among the buttons: one main button and «إجراءات أخرى»;
 *   - computer: all of it is ONE header row at 1366, the refresh icon first among the actions at the row's end; at 1024
 *     the views wrap under the title inside the title's room while Back and the actions keep their places, nothing
 *     overlaps;
 *   - phone: the refresh icon ends Back's line; the title with its ⓘ, kind and one tag (never alone on a line), then the
 *     views, whole, inside the header; the main button and «إجراءات أخرى» in the bottom bar;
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

const SLOT_WORDS = {
  ar: { title: 'أحمد سالم العتيبي', kind: 'مستأجر', tag: 'متأخر', help: 'شرح ملف المستأجر', helpTitle: 'ملف المستأجر', refresh: 'تحديث',
    views: ['العقود', 'الدفعات', 'المستندات'], main: 'تسجيل دفعة', menu: 'إجراءات أخرى' },
  en: { title: 'Ahmad Al-Otaibi', kind: 'Tenant', tag: 'Late', help: 'About Tenant record', helpTitle: 'Tenant record', refresh: 'Refresh',
    views: ['Leases', 'Payments', 'Files'], main: 'Record a payment', menu: 'More actions' },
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
    // P13.K4: a form's second save (or step back) is a visible button beside the main one in the bottom bar, one tap
    // away, never the first item of a menu.
    const phoneBar = page.locator('.standard-frame__bottom');
    const [nextButton, draftButton] = [phoneBar.getByRole('button', { name: words.next, exact: true }), phoneBar.getByRole('button', { name: words.draft, exact: true })];
    if (!await draftButton.count()) throw new Error(`${label}: «${words.draft}» is not a visible button in the bottom bar`);
    if (await phoneBar.getByRole('button', { name: words.menu }).count()) throw new Error(`${label}: a «${words.menu}» menu holds only «${words.draft}»`);
    const [nextBox, draftBox] = [await box(nextButton), await box(draftButton)];
    if (nextBox.right > draftBox.left && draftBox.right > nextBox.left) throw new Error(`${label}: «${words.next}» and «${words.draft}» overlap`);
    for (const [name, rect] of [[words.next, nextBox], [words.draft, draftBox]]) if (rect.left < 0 || rect.right > width || rect.bottom > height || rect.height < 44) throw new Error(`${label}: «${name}» leaves the screen or is under 44px`);
    if (await draftButton.evaluate((button) => button.scrollWidth > button.clientWidth + 1)) throw new Error(`${label}: «${words.draft}» does not fit its button`);
    // UI-TPL-01: a short second label keeps one line, so the bar stays 72 px and both buttons are one height.
    const barHeight = (await box(phoneBar.locator('.standard-frame__phone-action'))).height;
    if (barHeight > 73 || Math.abs(nextBox.height - draftBox.height) > 1) throw new Error(`${label}: the form bar is ${Math.round(barHeight)}px with buttons ${Math.round(nextBox.height)} and ${Math.round(draftBox.height)}px; «${words.draft}» should keep one line`);
    await draftButton.click();
    if (await ran(page) !== 'draft') throw new Error(`${label}: «${words.draft}» did not run from the bottom bar`);
    await tabClearOf(page, label, '.standard-frame__bottom');
    await noSidewaysScroll(page, label);
    await close(opened, label);
    console.log(`ok ${label}: the steps are one ${stepsHeight}px row naming the current step only; «${words.next}» and «${words.draft}» sit side by side in the bottom bar, whole; Tab scrolls a field clear of it`);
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

const LONG = {
  title: 'عبدالرحمن بن عبدالعزيز بن محمد الحربي العتيبي',
  ar: { main: 'إنشاء عقد الإيجار واعتماده للمستأجر', close: 'إغلاق', menu: 'إجراءات أخرى' },
  en: { main: 'Create and approve the lease', close: 'Close', menu: 'More actions' },
};

/**
 * A record under the app's top bar and its notices strip, with an Arabic name in both languages and a long main label:
 * - the name wraps inside the title, never past the screen's edge (also an Arabic name in the English layout);
 * - phone: on open, Close and the title sit below the top bar, not under its notices; scrolled, they stay in view on an
 *   opaque header; a field reached by focus is scrolled clear of that header; the long main label wraps onto a second
 *   line beside «إجراءات أخرى», never cut, and the bar and the page's room under it grow with it.
 */
async function checkLong(browser, width, height, lang) {
  const words = LONG[lang], phone = width < 768, label = `long ${width}x${height} ${lang}`;
  const opened = await openPage(browser, width, height, `?view=long${lang === 'en' ? '&lang=en' : ''}`);
  const { page } = opened;
  const header = page.locator('[data-task-page] > .standard-task-page__header');
  const h1 = header.locator('h1'), back = header.getByRole('button', { name: words.close, exact: true });
  if ((await h1.textContent()).trim() !== LONG.title) throw new Error(`${label}: the title is not the record's name`);
  const spill = await h1.evaluate((title) => {
    const range = document.createRange(); range.selectNodeContents(title);
    const text = range.getBoundingClientRect(), own = title.getBoundingClientRect();
    return { left: text.left, right: text.right, ownLeft: own.left, ownRight: own.right, width: window.innerWidth };
  });
  if (spill.left < spill.ownLeft - 1 || spill.right > spill.ownRight + 1 || spill.left < 0 || spill.right > spill.width) throw new Error(`${label}: the name runs out of its title (${Math.round(spill.left)}–${Math.round(spill.right)} in ${Math.round(spill.ownLeft)}–${Math.round(spill.ownRight)})`);
  if (!phone) {
    await noSidewaysScroll(page, label);
    await close(opened, label);
    console.log(`ok ${label}: the Arabic name wraps inside the title`);
    return;
  }
  const topBar = page.locator('.task-preview__top-bar');
  const inView = async (when) => {
    const [barBox, backBox, titleBox] = [await box(topBar), await box(back), await box(h1)];
    for (const [name, rect] of [[`«${words.close}»`, backBox], ['the title', titleBox]])
      if (rect.top < barBox.bottom - 1 || rect.bottom > height) throw new Error(`${label}: ${when}, ${name} is not in view below the top bar (${Math.round(rect.top)}–${Math.round(rect.bottom)}, bar ends ${Math.round(barBox.bottom)})`);
    const hit = await back.evaluate((button) => { const r = button.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return Boolean(top && button.contains(top)); });
    if (!hit) throw new Error(`${label}: ${when}, something covers the centre of «${words.close}»`);
  };
  await inView('on open');
  const scrollable = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
  if (scrollable < 600) throw new Error(`${label}: the preview is too short to test scrolling (${scrollable}px)`);
  await page.evaluate(() => window.scrollTo(0, Math.round((document.documentElement.scrollHeight - window.innerHeight) * 0.6)));
  await page.waitForTimeout(100);
  await inView('scrolled');
  if (/rgba\(.*, 0\)|transparent/.test(await header.evaluate((element) => getComputedStyle(element).backgroundColor))) throw new Error(`${label}: the header that stays is see-through`);
  // A field brought into view by focus lands below the header that stays, never under it.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const first = page.locator('.standard-task-page__body input').first();
  await first.focus();
  const [fieldBox, headerBox] = [await box(first), await box(header)];
  if (fieldBox.top < headerBox.bottom) throw new Error(`${label}: a focused field sits under the header (field ${Math.round(fieldBox.top)}, header ends ${Math.round(headerBox.bottom)})`);
  // The long main label wraps beside the menu and is never cut; the bar and the room under the page grow with it.
  const bar = page.locator('.standard-frame__bottom .standard-frame__phone-action');
  const main = bar.getByRole('button', { name: words.main, exact: true }), more = bar.getByRole('button', { name: words.menu, exact: true });
  if (!await main.count() || !await more.count()) throw new Error(`${label}: the bottom bar does not hold the main button and «${words.menu}»`);
  const fit = await main.evaluate((button) => { const content = button.querySelector('.standard-button__content'); return { cut: content.scrollWidth > content.clientWidth + 1 || content.scrollHeight > content.clientHeight + 1, lines: Math.round(content.getBoundingClientRect().height / parseFloat(getComputedStyle(content).lineHeight || '24')) }; });
  if (fit.cut) throw new Error(`${label}: the long main label is cut`);
  // Two lines at most on a 390 px phone; a small phone (360) may need a third beside «More actions».
  const most = width >= 375 ? 2 : 3;
  if (fit.lines > most) throw new Error(`${label}: the main label takes ${fit.lines} lines beside «${words.menu}»; ${most} at most`);
  const [mainBox, moreBox, barBox] = [await box(main), await box(more), await box(bar)];
  if (mainBox.right > moreBox.left && moreBox.right > mainBox.left) throw new Error(`${label}: the main button and the menu overlap`);
  for (const [name, rect] of [['main', mainBox], ['menu', moreBox]]) if (rect.top < barBox.top || rect.bottom > barBox.bottom || rect.left < 0 || rect.right > width) throw new Error(`${label}: the ${name} button leaves the bar`);
  if (Math.abs(barBox.bottom - height) > 1) throw new Error(`${label}: the bar is not at the bottom of the screen`);
  const extra = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--standard-phone-action-extra') || '0'));
  if (barBox.height > 73 && Math.abs(extra - (barBox.height - 72)) > 2) throw new Error(`${label}: the bar grew ${Math.round(barBox.height - 72)}px but the page's room under it grew ${extra}px`);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const lastField = await box(page.locator('.standard-task-page__body input').last());
  if (lastField.bottom > barBox.top) throw new Error(`${label}: at the end the bar covers the last field`);
  await noSidewaysScroll(page, label);
  await close(opened, label);
  console.log(`ok ${label}: «${words.close}» and the title open below the top bar and its notices and stay in view on an opaque header while the record scrolls; a focused field lands below it; the Arabic name wraps inside the title; the long main label wraps (${Math.round(mainBox.height)}px button, ${Math.round(barBox.height)}px bar) beside «${words.menu}», whole`);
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

async function checkSlots(browser, width, height, lang) {
  const words = SLOT_WORDS[lang], phone = width < 768, label = `slots ${width}x${height} ${lang}`;
  const opened = await openPage(browser, width, height, `?view=slots${lang === 'en' ? '&lang=en' : ''}`);
  const { page } = opened;
  const header = page.locator('.standard-task-page__header');
  if ((await header.locator('h1').textContent()).trim() !== words.title) throw new Error(`${label}: the title is not the person's name`);
  const [h1Box, helpBox] = [await box(header.locator('h1')), await box(header.getByRole('button', { name: words.help, exact: true }))];
  const helpGap = lang === 'ar' ? h1Box.left - helpBox.right : helpBox.left - h1Box.right;
  if (helpGap < 0 || helpGap > 16 || Math.abs((h1Box.top + h1Box.bottom) / 2 - (helpBox.top + helpBox.bottom) / 2) > 12) throw new Error(`${label}: the ⓘ is not right beside the title (gap ${helpGap})`);
  const tablist = header.locator('.standard-task-page__views [role="tablist"]');
  if (await tablist.count() !== 1) throw new Error(`${label}: the record's views are not in the header row (P13.S1.6)`);
  const tabs = (await tablist.getByRole('tab').allTextContents()).map((text) => text.trim());
  if (tabs.length !== 3 || !words.views.every((name, index) => tabs[index]?.startsWith(name))) throw new Error(`${label}: the views read ${JSON.stringify(tabs)}`);
  if (await tablist.evaluate((element) => element.scrollWidth > element.clientWidth + 1)) throw new Error(`${label}: the view switch is cut`);
  const refresh = header.getByRole('button', { name: words.refresh, exact: true });
  if (await refresh.count() !== 1) throw new Error(`${label}: no refresh icon named «${words.refresh}» in the header`);
  if ((await refresh.textContent()).trim() !== '') throw new Error(`${label}: the refresh is not a quiet icon`);
  const [refreshBox, backBox, headerBox] = [await box(refresh), await box(header.locator('[data-task-back]')), await box(header)];
  if (phone) {
    const sameLine = Math.abs((refreshBox.top + refreshBox.bottom) / 2 - (backBox.top + backBox.bottom) / 2) <= 4;
    const atEnd = lang === 'ar' ? Math.abs(refreshBox.left - headerBox.left) <= 1 : Math.abs(refreshBox.right - headerBox.right) <= 1;
    if (!sameLine || !atEnd) throw new Error(`${label}: the refresh icon does not end Back's line (P13.S1.3)`);
    if (await header.locator('.standard-task-page__actions, .standard-button--main').count()) throw new Error(`${label}: actions stayed in the phone header (P13.S9.2)`);
    const tags = (await header.locator('.standard-status-chip').allTextContents()).map((text) => text.trim());
    if (JSON.stringify(tags) !== JSON.stringify([words.tag])) throw new Error(`${label}: the phone header's tags read ${JSON.stringify(tags)}`);
    const bar = page.locator('.standard-frame__bottom .standard-task-page__phone-actions');
    if (!await bar.getByRole('button', { name: words.main, exact: true }).count() || !await bar.getByRole('button', { name: words.menu, exact: true }).count()) throw new Error(`${label}: the bottom bar does not hold the main button and «${words.menu}»`);
    const tablistBox = await box(tablist);
    if (tablistBox.left < 0 || tablistBox.right > width) throw new Error(`${label}: the view switch leaves the screen`);
    // UI-1 (P13.S1.3): the tag never wraps onto a line alone; it keeps the kind (or the title) beside it.
    const middle = (rect) => (rect.top + rect.bottom) / 2;
    const [tagBox, kindBox] = [await box(header.locator('.standard-status-chip')), await box(header.locator('.standard-task-page__kind'))];
    if (Math.abs(middle(tagBox) - middle(kindBox)) > 6 && Math.abs(middle(tagBox) - middle(h1Box)) > 12) throw new Error(`${label}: the tag sits alone on its line (P13.S1.3)`);
  } else {
    const actions = header.locator('.standard-task-page__actions');
    const buttons = await actions.locator('button').evaluateAll((list) => list.map((button) => button.getAttribute('aria-label') ?? button.textContent.trim()));
    if (buttons[0] !== words.refresh || buttons[1] !== words.main || !buttons[2]?.includes(words.menu) || buttons.length !== 3) throw new Error(`${label}: the row's actions read ${JSON.stringify(buttons)}`);
    if (await header.locator('.standard-button--main').count() !== 1) throw new Error(`${label}: not exactly one main button on the row (P13.S1.2)`);
    if (width >= 1366) {
      await oneRow(page, label);
    } else {
      // Too narrow for one row: the views go under the title inside the title's room; Back and the actions stay put.
      const titleBox = await box(header.locator('.standard-task-page__title')), viewsBox = await box(header.locator('.standard-task-page__views'));
      const inside = viewsBox.left >= titleBox.left - 1 && viewsBox.right <= titleBox.right + 1 && viewsBox.bottom <= titleBox.bottom + 1;
      const actionsBox = await box(actions);
      const apart = (a, b) => a.right <= b.left + 1 || b.right <= a.left + 1 || a.bottom <= b.top + 1 || b.bottom <= a.top + 1;
      if (!inside || !apart(viewsBox, actionsBox) || !apart(viewsBox, backBox)) throw new Error(`${label}: the views did not wrap inside the title's room`);
    }
  }
  // ⓘ: the explanation opens in the standard pop-up and focus comes back to the ⓘ.
  const help = header.getByRole('button', { name: words.help, exact: true });
  await help.click();
  const dialog = page.getByRole('dialog', { name: words.helpTitle });
  await dialog.waitFor({ state: 'visible' });
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  await page.waitForFunction((name) => document.activeElement?.getAttribute('aria-label') === name, words.help);
  // Views: the second switches the panel.
  await tablist.getByRole('tab').nth(1).click();
  await page.waitForFunction((name) => document.querySelector('[role="tabpanel"]#person-view')?.textContent?.trim() === name, words.views[1]);
  if (await tablist.getByRole('tab').nth(1).getAttribute('aria-selected') !== 'true') throw new Error(`${label}: the chosen view is not selected`);
  // Refresh: runs once; pressed again while it reads, nothing happens; then it is still again.
  await refresh.click();
  if (await ran(page) !== 'refresh') throw new Error(`${label}: the refresh icon did not run`);
  if (await refresh.getAttribute('aria-busy') !== 'true') throw new Error(`${label}: the refresh icon does not say it is reading`);
  // Pressed in the page: Playwright's own click waits for an aria-disabled button to be enabled again.
  await refresh.evaluate((button) => button.click());
  if (await ran(page) !== 'refresh') throw new Error(`${label}: a second press while reading ran the refresh again`);
  await page.waitForFunction((name) => !document.querySelector(`[aria-label="${name}"][aria-busy="true"]`), words.refresh);
  await noSidewaysScroll(page, label);
  await close(opened, label);
  console.log(`ok ${label}: ⓘ beside the title, three views in the header${phone ? ', refresh ending Back\'s line, actions in the bottom bar' : width >= 1366 ? ', one row with refresh first among the actions' : ', views under the title in its room'}`);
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
        await checkSlots(browser, width, height, lang);
        await checkLong(browser, width, height, lang);
      }
    }
    for (const lang of LANGS) await checkSlots(browser, 1024, 768, lang);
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
