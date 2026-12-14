#!/usr/bin/env node
/**
 * Rendered check of the shared «إجراءات أخرى» menu (owner rule 11) and the one filter row of the shared list controls
 * (owner rules 5 and 12, owner decision 2026-12-06), on design-standard-controls-preview.html. Starts its own Vite on a
 * free port bound to 127.0.0.1 (or uses DESIGN_PREVIEW_URL) and checks, at the phone size and 1366×900, in Arabic and
 * English:
 *   menu
 *   - the trigger is a real button named «إجراءات أخرى» / "More actions" (or the row's own name);
 *   - computer: it opens a menu with focus on its first item; arrows, Home and End move through every item, the greyed
 *     one included; Enter on the greyed item runs nothing; Escape closes it with focus back on the button; ArrowDown on
 *     the button opens it; Enter runs an item, closes the menu and returns focus; Tab closes it;
 *   - the greyed item stays listed with its reason (14 px, read with the item), as a disabled button looks;
 *   - a row's menu inside a table box that cuts off its own overflow is drawn whole and on top, inside the screen;
 *   - an item that opens a pop-up: the pop-up keeps focus, and closing it returns focus to the menu's button;
 *   - phone: the same items in a bottom sheet, 44 px tall, focus on the first; choosing one closes the sheet and runs it;
 *   list
 *   - the page reads title, then the bar, then the list. P13.S5.6 (owner approved 7 Dec 2026): on a computer the search
 *     and the one «تصفية» row share one line (equal tops); on a phone the search sits above the row. The row holds the
 *     views, a separator, the quick chips, «المزيد من التصفية» and the only result count, and a view looks like a quick
 *     chip;
 *   - P13.S5.6: this list shows its total in the title, so the count shows only while a search or a filter is on,
 *     never for a view alone, and stays a screen reader status otherwise; a pressed chip is not offered again as a
 *     removable chip; the count follows every change;
 *   - with a view and a chip on, «مسح الكل» (a secondary button) clears both and returns to the starting view;
 *   - the sheet's filter shows in the row with its remove button; the no-results message clears filters, not the view;
 *   - typing in the search keeps focus in the box, whose own border shows focus with no outer ring;
 *   - phone: the views beyond three are under «المزيد»; the row wraps to at most three lines, and a longer row becomes
 *     one sideways line with a fade only while something is hidden, while «مسح الكل» and the count keep a line of
 *     their own under it and stay in view; on a computer the long row wraps and the count closes it; this sample shows
 *     its total nowhere else, so its count is in view with nothing on (P13.S8.1);
 *   figures (P13, owner approved 7 Dec 2026)
 *   - the title row holds the page's own views as a compact switch (P13.S1.6): a tab list beside the title on a
 *     computer, its tabs full tap targets, moved by the arrow keys (the next one is to the left in Arabic), Home and
 *     End, and the panel is labelled by the chosen tab; it starts on buildings, its first view (owner rule 4);
 *   - an actions menu with nothing in it draws nothing (P13.S1.8);
 *   - the key-figure boxes are at most 88 px tall, four in one row on a computer and two per row on a phone, their text
 *     shown whole (P13.S3.2); on a list they are its filter, pressed while on (P13.S3.4): the list follows, the count
 *     stays out of sight while a pressed counting box alone says how many and shows once a chip narrows further
 *     (P13.S2.2), while a pressed amount box («متأخرة (ر.س)») leaves it in view,
 *     no chip repeats the box, «مسح الكل» clears a box and a chip together, and pressing the box again releases it;
 *     plain boxes elsewhere are not buttons;
 *   cards (P13, owner approved 7 Dec 2026)
 *   - a record title's explanation is an ⓘ button beside it, named for what it explains, opening the standard pop-up
 *     (a sheet on a phone) that Escape closes with focus back on the ⓘ (P13.S7.1);
 *   - a card's short list shows five rows, each a full tap height; «عرض المزيد» opens the rest in place and moves focus to
 *     the first new row; when the card loaded only the first rows, «عرض الكل (n)» opens the full list and the total
 *     shows once (P13.S4.3);
 *   - an empty card is one quiet line, its message then its first action, with no icon, box or table, the action still
 *     a button with the quiet fill (owner UI rule 8); a greyed action keeps its reason visible (P13.S4.5, P13.S7.2);
 *   - a record's stages are ONE compact box (P13.S4.6): one outline, a row per stage divided by a line, no frame or gap
 *     of its own; the current row is marked at its start edge; every stage draws its action, a done stage's check of a
 *     lost command included, and a later stage's greyed action and what it waits for stay visible text (P13.S7.2); on
 *     a computer a stage of name, status and action is one line;
 *   header (P13.S1, P13.S7.1, P13.S9.2, owner approved 7 Dec 2026), on design-standard-header-preview.html
 *   - list: on a computer ONE row: the title and count with its ⓘ right beside it (opening the page's explanation, no
 *     sentence row under the title), the page's three views, then at the row's end the quiet refresh icon, one main
 *     button, one secondary button and «إجراءات أخرى», whose greyed item keeps its reason; a view, refresh and the
 *     secondary button each run; the list under it has a one-line 40–44 px header whose sort buttons keep their whole
 *     40 px click area, are reached by Tab and sort by Enter (P13.S5.1);
 *   - list on a phone: the header keeps the title (never broken inside a word), the ⓘ, the refresh icon beside them and
 *     the views (44 px tabs); the main button and «إجراءات أخرى» share the fixed bottom bar, each whole, the menu leads
 *     with the secondary button, which runs, and at the page's end the last row sits clear above the bar;
 *   - unit: the kind is a quiet label right beside the title; three tags on a computer, the toneless one in sand; a phone
 *     keeps one tag, the urgent (danger) one;
 *   - home: no «إجراءات أخرى» anywhere when it would be empty (P13.S1.8); a phone's bar holds the main button alone;
 *   - pm: the same list header through Property management's PmTop;
 *   - list on a narrower computer (820 px), where the row would wrap: «إجراءات أخرى» turns into its ⋯ icon, 44 × 44,
 *     its words kept as its name and tooltip, so the header stays one row (UI-P13R8-3); an open menu stays under its
 *     button while the row changes (RV-POL-1), Escape returns focus to ⋯, and the words come back when there is room;
 *   - plain: a page that passes none of the new parts keeps today's header (title, count and line, the main button in
 *     the title row on a computer; the title only, with no bottom bar, on a phone);
 *   - no sideways scroll, and no request leaves the preview.
 * The phone size is DESIGN_PHONE_SIZE (default 390x844; for example 360x740 for a small phone). Exits 1 on failure.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { openSteadyPage, settle } from '../check-design-rendered.mjs';
import { appFontsLoaded, withAppFonts } from '../app-fonts.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const previewPath = '/design-standard-controls-preview.html';
const previewSource = '/src/dev/screens/standardcontrols/controlsPreview.tsx';
/** The one-row page header (P13.S1) has its own preview page, served by the same Vite. */
const HEADER_PATH = '/design-standard-header-preview.html';
const PHONE = (() => {
  const setting = process.env.DESIGN_PHONE_SIZE?.trim() || '390x844';
  const match = /^(\d{3})x(\d{3,4})$/.exec(setting);
  if (!match || Number(match[1]) > 767) throw new Error(`DESIGN_PHONE_SIZE must be a phone size such as 360x740, not ${JSON.stringify(setting)}`);
  return [Number(match[1]), Number(match[2])];
})();
const SIZES = [PHONE, [1366, 900]];
const LANGS = ['ar', 'en'];
const COPPER = 'rgb(184, 115, 79)';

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
    if (!await servesPreview(`${origin}${previewPath}`)) throw new Error('DESIGN_PREVIEW_URL does not serve the controls preview');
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
    throw new Error('Vite did not serve the controls preview within 30 seconds');
  } catch (error) {
    child.kill('SIGTERM');
    throw error;
  }
}

const outside = [];
let origin = '';

/** `appFonts`: the page draws in the app's own Tajawal from its first render, as in the app (../app-fonts.mjs). */
async function openPage(browser, width, height, query, path = previewPath, { appFonts = false } = {}) {
  const { context, page } = await openSteadyPage(browser, { viewport: { width, height } });
  if (appFonts) await withAppFonts(context);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    const target = new URL(request.url());
    if (!['http:', 'https:'].includes(target.protocol)) return;
    if (target.origin !== origin || target.pathname.startsWith('/api/') || target.pathname.startsWith('/rest/')) outside.push(request.url());
  });
  await page.goto(`${origin}${path}${query}`, { waitUntil: 'networkidle' });
  await page.locator('[data-ready="true"]').waitFor({ state: 'attached', timeout: 60000 });
  await page.evaluate(() => document.fonts.ready);
  if (appFonts) await appFontsLoaded(page, query);
  await settle(page, query);
  return { page, context, errors };
}

async function close({ context, errors }, label) {
  await context.close();
  if (errors.length) throw new Error(`${label}: page errors ${errors.slice(0, 3).join(' | ')}`);
}

const langQuery = (lang) => (lang === 'en' ? '&lang=en' : '');

async function noSidewaysScroll(page, label) {
  const overflow = await page.evaluate(() => ({
    page: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
    viewport: window.innerWidth,
  }));
  if (overflow.page > overflow.viewport) throw new Error(`${label}: no-sideways-scroll scrollWidth ${overflow.page} exceeds ${overflow.viewport}`);
}

/** What has focus: its role, its own name (aria-labelledby/aria-label/text) and whether it sits in a menu or dialog. */
function focused(page) {
  return page.evaluate(() => {
    const element = document.activeElement;
    if (!element || element === document.body) return { role: 'body', name: '', inMenu: false, inDialog: false, tag: 'body' };
    const labelled = element.getAttribute('aria-labelledby');
    const name = (labelled ? labelled.split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' ') : '')
      || element.getAttribute('aria-label') || element.textContent || '';
    return {
      role: element.getAttribute('role') ?? element.tagName.toLowerCase(),
      name: name.trim(),
      tag: element.tagName.toLowerCase(),
      inMenu: !!element.closest('[role="menu"]'),
      inDialog: !!element.closest('[role="dialog"]'),
      trigger: element.classList.contains('standard-actions-menu__trigger'),
    };
  });
}

async function expectFocus(page, label, test, what) {
  const deadline = Date.now() + 2000;
  let last = null;
  while (Date.now() < deadline) {
    last = await focused(page);
    if (test(last)) return last;
    await page.waitForTimeout(50);
  }
  throw new Error(`${label}: ${what}; focus is on ${JSON.stringify(last)}`);
}

const ran = (page) => page.locator('[data-ran]').getAttribute('data-ran');

// ---- Menu -----------------------------------------------------------------------------------------------------------
const MENU_WORDS = {
  ar: { trigger: 'إجراءات أخرى', items: ['كشف حساب', 'إنهاء العقد', 'إضافة ملاحظة', 'تجديد العقد'], reason: 'يُنهى العقد بعد تسوية الدفعات المتأخرة', row: 'إجراءات أخرى لعقد 1043', rowReason: 'لا يوجد رقم جوال للمستأجر', note: 'إضافة ملاحظة', field: 'نص الملاحظة' },
  en: { trigger: 'More actions', items: ['Statement', 'End the lease', 'Add a note', 'Renew the lease'], reason: 'The lease ends once late payments are settled', row: 'More actions for lease 1043', rowReason: 'The tenant has no mobile number', note: 'Add a note', field: 'Note' },
};

async function checkMenuComputer(page, label, words) {
  const trigger = page.getByRole('button', { name: words.trigger, exact: true });
  if (await trigger.count() !== 1) throw new Error(`${label}: expected one «${words.trigger}» button, found ${await trigger.count()}`);
  if (await trigger.getAttribute('aria-haspopup') !== 'menu') throw new Error(`${label}: the trigger should say it opens a menu`);
  if (await trigger.getAttribute('aria-expanded') !== 'false') throw new Error(`${label}: the trigger should start closed`);

  await trigger.click();
  const menu = page.getByRole('menu', { name: words.trigger });
  await menu.waitFor({ state: 'visible' });
  await settle(page, label);
  if (await trigger.getAttribute('aria-expanded') !== 'true') throw new Error(`${label}: aria-expanded should be true while open`);
  const items = menu.getByRole('menuitem');
  const names = await items.evaluateAll((elements) => elements.map((element) => element.querySelector('.standard-actions-menu__label')?.textContent?.trim()));
  if (JSON.stringify(names) !== JSON.stringify(words.items)) throw new Error(`${label}: menu items ${JSON.stringify(names)}, expected ${JSON.stringify(words.items)}`);
  await expectFocus(page, label, (f) => f.inMenu && f.name === words.items[0], 'opening should focus the first item');

  // The greyed item: listed, aria-disabled, its reason visible, 14 px, read with it.
  const greyed = await items.nth(1).evaluate((element) => {
    const reason = element.querySelector('.standard-actions-menu__reason');
    const style = reason ? getComputedStyle(reason) : null;
    const describedBy = element.getAttribute('aria-describedby');
    return {
      disabled: element.getAttribute('aria-disabled'),
      reason: reason?.textContent?.trim(),
      describes: !!describedBy && document.getElementById(describedBy) === reason,
      size: style?.fontSize,
      visible: !!reason && reason.getBoundingClientRect().height > 0,
      label: getComputedStyle(element.querySelector('.standard-actions-menu__label')).fontSize,
      cursor: getComputedStyle(element).cursor,
    };
  });
  if (greyed.disabled !== 'true' || greyed.reason !== words.reason || !greyed.describes || !greyed.visible) {
    throw new Error(`${label}: the greyed item must stay listed with its reason read with it: ${JSON.stringify(greyed)}`);
  }
  if (greyed.size !== '14px' || greyed.label !== '16px') throw new Error(`${label}: label 16px and reason 14px expected, got ${greyed.label}/${greyed.size}`);
  if (greyed.cursor !== 'not-allowed') throw new Error(`${label}: the greyed item should show it cannot be used (cursor ${greyed.cursor})`);

  // Arrows visit every item, the greyed one included; Home and End jump.
  await page.keyboard.press('ArrowDown');
  await expectFocus(page, label, (f) => f.name.startsWith(words.items[1]), 'ArrowDown should reach the greyed item');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(100);
  if (await ran(page) !== '' || !await menu.isVisible()) throw new Error(`${label}: Enter on the greyed item must run nothing and keep the menu open`);
  await page.keyboard.press('End');
  await expectFocus(page, label, (f) => f.name === words.items[3], 'End should reach the last item');
  await page.keyboard.press('ArrowDown');
  await expectFocus(page, label, (f) => f.name === words.items[0], 'ArrowDown on the last item should wrap to the first');
  await page.keyboard.press('ArrowUp');
  await expectFocus(page, label, (f) => f.name === words.items[3], 'ArrowUp on the first item should wrap to the last');
  await page.keyboard.press('Home');
  await expectFocus(page, label, (f) => f.name === words.items[0], 'Home should reach the first item');

  // Escape closes, focus back on the button.
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'detached' });
  await expectFocus(page, label, (f) => f.trigger, 'Escape should return focus to the button');

  // ArrowDown on the button opens it on the first item; Enter runs the item, closes and returns focus.
  await page.keyboard.press('ArrowDown');
  await menu.waitFor({ state: 'visible' });
  await expectFocus(page, label, (f) => f.inMenu && f.name === words.items[0], 'ArrowDown on the button should open on the first item');
  await page.keyboard.press('Enter');
  await menu.waitFor({ state: 'detached' });
  if (await ran(page) !== 'statement') throw new Error(`${label}: Enter on «${words.items[0]}» should run it, ran ${await ran(page)}`);
  await expectFocus(page, label, (f) => f.trigger, 'running an item should return focus to the button');

  // ArrowUp opens on the last item; Tab leaves and closes.
  await page.keyboard.press('ArrowUp');
  await menu.waitFor({ state: 'visible' });
  await expectFocus(page, label, (f) => f.name === words.items[3], 'ArrowUp on the button should open on the last item');
  await page.keyboard.press('Tab');
  await menu.waitFor({ state: 'detached' });
  const afterTab = await focused(page);
  if (afterTab.inMenu) throw new Error(`${label}: Tab should leave the menu`);

  // A press outside closes it.
  await trigger.click();
  await menu.waitFor({ state: 'visible' });
  await page.mouse.click(5, 880);
  await menu.waitFor({ state: 'detached' });
}

async function checkRowMenu(page, label, words, width, height) {
  const trigger = page.getByRole('button', { name: words.row, exact: true });
  await trigger.click();
  const menuSelector = width < 768 ? '[role="dialog"] [role="menu"]' : '[role="menu"]';
  const menu = page.locator(menuSelector);
  await menu.waitFor({ state: 'visible' });
  await settle(page, label);
  const placed = await menu.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.bottom - 6);
    return {
      box: { left: box.left, right: box.right, top: box.top, bottom: box.bottom },
      insideTable: !!element.closest('[data-clipping-box]'),
      onTop: !!hit && element.contains(hit),
      reason: element.querySelector('.standard-actions-menu__reason')?.textContent?.trim(),
    };
  });
  if (placed.insideTable) throw new Error(`${label}: the row menu must not be drawn inside the table box that clips it`);
  if (!placed.onTop) throw new Error(`${label}: the row menu's last item is covered`);
  if (placed.box.left < 0 || placed.box.right > width || placed.box.top < 0 || placed.box.bottom > height) {
    throw new Error(`${label}: the row menu leaves the screen ${JSON.stringify(placed.box)} in ${width}x${height}`);
  }
  if (placed.reason !== words.rowReason) throw new Error(`${label}: the row menu's greyed item lost its reason (${placed.reason})`);
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'detached' });
  await expectFocus(page, label, (f) => f.trigger && f.name === words.row, 'Escape should return focus to the row button');
}

async function checkPopupFromMenu(page, label, words, phone) {
  const trigger = page.getByRole('button', { name: words.trigger, exact: true });
  await trigger.click();
  const item = page.getByRole('menuitem', { name: words.items[2], exact: true });
  await item.waitFor({ state: 'visible' });
  await settle(page, label);
  await item.click();
  const dialog = page.getByRole('dialog', { name: words.note });
  await dialog.waitFor({ state: 'visible' });
  await settle(page, label);
  if (phone && await page.getByRole('dialog', { name: words.trigger }).count()) throw new Error(`${label}: the menu sheet should be closed under the pop-up`);
  await expectFocus(page, label, (f) => f.inDialog, 'the pop-up an item opens should hold focus');
  const field = dialog.getByLabel(words.field);
  await field.click();
  await page.keyboard.type('12');
  if (await field.inputValue() !== '12') throw new Error(`${label}: typing in the pop-up should reach its field`);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  await expectFocus(page, label, (f) => f.trigger && f.name === words.trigger, 'closing the pop-up should return focus to the menu button');
}

async function checkMenuPhone(page, label, words, height) {
  const trigger = page.getByRole('button', { name: words.trigger, exact: true });
  if (await trigger.getAttribute('aria-haspopup') !== 'dialog') throw new Error(`${label}: on a phone the trigger opens a sheet (aria-haspopup dialog)`);
  const triggerHeight = await trigger.evaluate((element) => element.getBoundingClientRect().height);
  if (triggerHeight < 44) throw new Error(`${label}: the phone trigger is ${triggerHeight}px tall, under 44px`);
  await trigger.click();
  const sheet = page.getByRole('dialog', { name: words.trigger });
  await sheet.waitFor({ state: 'visible' });
  await settle(page, label);
  const shape = await sheet.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const items = [...element.querySelectorAll('[role="menuitem"]')].map((item) => ({ height: item.getBoundingClientRect().height, width: item.getBoundingClientRect().width }));
    return { bottom: box.bottom, width: box.width, items, reason: element.querySelector('.standard-actions-menu__reason')?.textContent?.trim() };
  });
  if (Math.abs(shape.bottom - height) > 2) throw new Error(`${label}: the sheet should sit at the bottom (bottom ${shape.bottom}, screen ${height})`);
  if (shape.items.length !== 4 || shape.items.some((item) => item.height < 44)) throw new Error(`${label}: four items of at least 44px expected, got ${JSON.stringify(shape.items)}`);
  if (shape.reason !== words.reason) throw new Error(`${label}: the greyed item lost its reason in the sheet`);
  await expectFocus(page, label, (f) => f.inMenu && f.name === words.items[0], 'the sheet should open with focus on the first item');
  await page.keyboard.press('ArrowDown');
  await expectFocus(page, label, (f) => f.name.startsWith(words.items[1]), 'ArrowDown should move in the sheet');
  // aria-disabled keeps it focusable and pressable; a tap on it must do nothing (force: Playwright treats it as disabled).
  await page.getByRole('menuitem', { name: words.items[1] }).click({ force: true });
  await page.waitForTimeout(150);
  if (await ran(page) !== '' || !await sheet.isVisible()) throw new Error(`${label}: the greyed item must run nothing in the sheet`);
  await page.getByRole('menuitem', { name: words.items[3], exact: true }).click();
  await sheet.waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.querySelector('[data-ran]')?.getAttribute('data-ran') === 'renew');
  await expectFocus(page, label, (f) => f.trigger, 'choosing an item should return focus to the button');
  await trigger.click();
  await sheet.waitFor({ state: 'visible' });
  await settle(page, label);
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'detached' });
  await expectFocus(page, label, (f) => f.trigger, 'Escape should close the sheet and return focus');
}

async function checkMenu(browser, width, height, lang) {
  const label = `menu ${width}x${height} ${lang}`;
  const words = MENU_WORDS[lang];
  const phone = width < 768;
  const opened = await openPage(browser, width, height, `?view=menu${langQuery(lang)}`);
  const { page } = opened;
  if (phone) await checkMenuPhone(page, label, words, height);
  else await checkMenuComputer(page, label, words);
  await checkRowMenu(page, label, words, width, height);
  await checkPopupFromMenu(page, label, words, phone);
  await noSidewaysScroll(page, label);
  await close(opened, label);
}

// ---- List -----------------------------------------------------------------------------------------------------------
const LIST_WORDS = {
  ar: { row: 'تصفية', search: 'بحث في الوحدات', all: 'الكل', late: 'متأخرة', due: 'مستحقة', ended: 'منتهية', more: 'المزيد', visit: 'لديه زيارة', partial: 'دفعة جزئية', moreFilters: 'المزيد من التصفية', owner: 'المالك: مالك تجريبي', clearAll: 'مسح الكل', clearFilters: 'مسح عوامل التصفية', results: 'النتائج:', show: 'عرض النتائج', term: 'وحدة 10', remove: (name) => `إزالة تصفية ${name}` },
  en: { row: 'Filter', search: 'Search the units', all: 'All', late: 'Late', due: 'Due', ended: 'Ended', more: 'More', visit: 'Has a visit', partial: 'Part paid', moreFilters: 'More filters', owner: 'Owner: Sample owner', clearAll: 'Clear all', clearFilters: 'Clear filters', results: 'Results:', show: 'Show results', term: 'Unit 10', remove: (name) => `Remove ${name} filter` },
};

/** Whether the one result count is drawn on screen (not only kept as the screen reader's status, P13.S5.6). */
function countShown(page) {
  return page.evaluate(() => {
    const count = document.querySelector('.standard-list-controls__count');
    if (!count) return null;
    for (let element = count; element && !element.classList.contains('standard-list-controls'); element = element.parentElement) {
      const box = element.getBoundingClientRect();
      if (box.width <= 2 || box.height <= 2) return false;
    }
    return true;
  });
}

/**
 * The rows the list shows, checked against the one count, which stays a status for screen readers either way. With
 * `shown`, the count must also be drawn (true: a search or filter is on) or kept out of sight (false) (P13.S5.6).
 */
async function countMatches(page, label, shown) {
  const state = await page.evaluate(() => ({
    counts: [...document.querySelectorAll('.standard-list-controls__count')].map((element) => ({
      text: element.textContent?.replace(/\s+/g, ' ').trim(),
      status: element.getAttribute('role') === 'status',
    })),
    rows: Number(document.querySelector('[data-rows]')?.getAttribute('data-rows')),
  }));
  if (state.counts.length !== 1) throw new Error(`${label}: one result count expected, found ${state.counts.length}`);
  if (!state.counts[0]?.text?.endsWith(` ${state.rows}`)) throw new Error(`${label}: the count says «${state.counts[0]?.text}» but the list shows ${state.rows}`);
  if (!state.counts[0]?.status) throw new Error(`${label}: the count should stay a status for screen readers`);
  if (shown !== undefined) {
    const drawn = await countShown(page);
    if (drawn !== shown) throw new Error(`${label}: the count should be ${shown ? 'shown while a search or filter is on' : 'out of sight while nothing filters'} (P13.S5.6); with ${state.rows} rows it is ${drawn ? 'shown' : 'hidden'}`);
  }
  return state.rows;
}

async function checkListLayout(page, label, words, width) {
  const layout = await page.evaluate(() => {
    const top = (element) => element?.getBoundingClientRect().top ?? null;
    const row = document.querySelector('.standard-list-controls__filters');
    const parts = row ? [...row.querySelectorAll(':scope > *, :scope > [class$="__views"] > *, :scope > [class$="__quick"] > *, :scope > [class$="__active"] > *')]
      .filter((element) => getComputedStyle(element).display !== 'contents')
      .map((element) => ({ className: element.className.toString(), top: element.getBoundingClientRect().top, height: element.getBoundingClientRect().height, width: element.getBoundingClientRect().width })) : [];
    const view = document.querySelector('.standard-list-controls__view');
    const chip = document.querySelector('.standard-filter-chip');
    const look = (element) => element && (() => {
      const style = getComputedStyle(element);
      return { height: element.getBoundingClientRect().height, radius: style.borderTopLeftRadius, border: style.borderTopColor, font: style.fontSize };
    })();
    return {
      rows: document.querySelectorAll('.standard-list-controls__filters').length,
      searchBeforeRow: (() => {
        const search = document.querySelector('.standard-list-controls__search')?.getBoundingClientRect();
        const mask = document.querySelector('.standard-list-controls__filters-mask')?.getBoundingClientRect();
        if (!search || !mask) return null;
        return document.documentElement.dir === 'rtl' ? search.left >= mask.right - 1 : search.right <= mask.left + 1;
      })(),
      order: [top(document.querySelector('h1')), top(document.querySelector('.standard-list-controls__search')), top(row), top(document.querySelector('[data-rows]'))],
      label: row?.querySelector('.standard-list-controls__filters-label')?.textContent?.trim(),
      labelSize: (() => { const element = row?.querySelector('.standard-list-controls__filters-label'); return element ? getComputedStyle(element).fontSize : null; })(),
      labelledBy: row && document.getElementById(row.getAttribute('aria-labelledby') ?? '')?.textContent?.trim(),
      separator: !!row?.querySelector('.standard-list-controls__separator'),
      viewsBeforeQuick: (() => {
        const views = row?.querySelector('.standard-list-controls__views');
        const quick = row?.querySelector('.standard-list-controls__quick');
        return !!views && !!quick && !!(views.compareDocumentPosition(quick) & Node.DOCUMENT_POSITION_FOLLOWING);
      })(),
      moreInRow: !!row?.querySelector('.standard-list-controls__more'),
      countInRow: !!row?.querySelector('.standard-list-controls__count'),
      // P13.S5.6: while nothing filters, the phone's summary line is out of sight and takes no place; where it sits on
      // screen is checked once a filter shows it (countUnderRow).
      countBelow: (() => {
        const summary = document.querySelector('.standard-list-controls__summary');
        if (!summary?.querySelector('.standard-list-controls__count')) return false;
        return summary.classList.contains('standard-list-controls__summary--quiet') || summary.getBoundingClientRect().top >= (row?.getBoundingClientRect().bottom ?? Infinity) - 1;
      })(),
      view: look(view),
      chip: look(chip),
      parts,
      scroll: !!row?.classList.contains('standard-list-controls__filters--scroll'),
      overflow: !!document.querySelector('.standard-list-controls__filters-mask--overflow'),
      rowHeight: row?.getBoundingClientRect().height,
      barHeight: document.querySelector('.standard-list-controls__bar')?.getBoundingClientRect().height,
    };
  });
  if (layout.rows !== 1) throw new Error(`${label}: one filter row expected, found ${layout.rows}`);
  const [h1, search, row, list] = layout.order;
  // Changed for P13.S5.6 (owner approved 7 Dec 2026): the search no longer has a line of its own on a computer; it opens
  // the filter row's line (equal tops). On a phone they still stack, search first.
  const searchPlaced = width < 768 ? search < row : Math.abs(search - row) <= 2;
  if (!(h1 < search && searchPlaced && row < list)) {
    throw new Error(`${label}: the page should read title, then ${width < 768 ? 'search over the filter row' : 'search and the filter row on one line'}, then the list; tops ${JSON.stringify(layout.order)}`);
  }
  if (width >= 768 && layout.searchBeforeRow !== true) throw new Error(`${label}: the search should come first on the bar's line`);
  if (layout.label !== words.row || layout.labelledBy !== words.row) throw new Error(`${label}: the row should be labelled «${words.row}», got ${layout.label}/${layout.labelledBy}`);
  if (layout.labelSize !== '14px') throw new Error(`${label}: the row label should be 14px, got ${layout.labelSize}`);
  // The count closes the row on a computer; on a phone it keeps the line under the row, so it never scrolls away.
  const countPlaced = width < 768 ? !layout.countInRow && layout.countBelow : layout.countInRow;
  if (!layout.separator || !layout.viewsBeforeQuick || !layout.moreInRow || !countPlaced) {
    throw new Error(`${label}: the row should hold views, a separator, the quick chips, «${words.moreFilters}» and the count: ${JSON.stringify(layout)}`);
  }
  if (!layout.view || !layout.chip) throw new Error(`${label}: a view chip and a quick chip expected`);
  for (const key of ['height', 'radius', 'border', 'font']) {
    if (Math.abs(Number.parseFloat(layout.view[key]) - Number.parseFloat(layout.chip[key])) > 0.5 && layout.view[key] !== layout.chip[key]) {
      throw new Error(`${label}: a view should look like a quick chip; ${key} ${JSON.stringify(layout.view[key])} vs ${JSON.stringify(layout.chip[key])}`);
    }
  }
  const minimum = width < 768 ? 44 : 40;
  if (layout.view.height < minimum || layout.chip.height < minimum) throw new Error(`${label}: chips should be at least ${minimum}px tall`);
  if (layout.scroll || layout.overflow) throw new Error(`${label}: a short row should wrap, not scroll sideways`);
  // Every shown part's middle on a line (the label, separator and count are shorter than a chip); a count kept only for
  // screen readers takes no place.
  const lines = new Set(layout.parts.filter((part) => part.width > 2).map((part) => Math.round((part.top + part.height / 2) / 4))).size;
  // Changed for P13.S5.6 (owner approved 7 Dec 2026). Before, the search had a line of its own and this row (five
  // views, three chips, «المزيد من التصفية») took one full-width line under it: 44 + 12 + 40 px. Now the search opens
  // the row's line, so this heaviest sample wraps once beside it; the bar may take at most those two lines and never more
  // height than before (2 × 40 + 8 px). The strict one-line rule is checked on a typical P13 list in checkFigures.
  if (width >= 768 && (lines > 2 || layout.barHeight > 2 * 40 + 8 + 1)) {
    throw new Error(`${label}: at ${width}px the bar should take at most two lines (${Math.round(layout.barHeight)}px, ${lines} lines): ${JSON.stringify(layout.parts.map((part) => [part.className.split(' ')[0], Math.round(part.top)]))}`);
  }
  if (width < 768 && layout.rowHeight > 3 * 44 + 2 * 8 + 2) throw new Error(`${label}: the phone row takes more than three lines (${layout.rowHeight}px)`);
}

/** On a phone, the shown summary line (the count, «مسح الكل») sits under the filter row. */
async function countUnderRow(page, label) {
  const place = await page.evaluate(() => ({
    summary: document.querySelector('.standard-list-controls__summary')?.getBoundingClientRect().top,
    row: document.querySelector('.standard-list-controls__filters')?.getBoundingClientRect().bottom,
  }));
  if (!(place.summary >= place.row - 1)) throw new Error(`${label}: on a phone the count's line should sit under the filter row: ${JSON.stringify(place)}`);
}

/** Each element is drawn whole inside the screen and not covered (the fade or a sideways row would cut it). */
async function shownWhole(page, label, selectors) {
  const problems = await page.evaluate((list) => list.flatMap((selector) => {
    const element = document.querySelector(selector);
    if (!element) return [`${selector} missing`];
    const box = element.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    const inside = box.left >= 0 && box.right <= window.innerWidth && box.width > 0;
    const masked = !!element.closest('.standard-list-controls__filters-mask--overflow');
    return inside && !masked && hit && element.contains(hit) ? [] : [`${selector} ${JSON.stringify({ left: Math.round(box.left), right: Math.round(box.right), masked })}`];
  }), selectors);
  if (problems.length) throw new Error(`${label}: should be shown whole: ${problems.join('; ')}`);
}

async function viewPressed(page, name) {
  return page.locator('.standard-list-controls__view', { hasText: name }).first().getAttribute('aria-pressed');
}

/**
 * Chooses a view wherever it is: in the row, or under «المزيد» when the row has no room for it (a phone, P6.1, or a
 * computer row that would wrap, UI-P13M-7). The chosen view then shows as on in the row.
 */
async function pickView(page, label, words, name) {
  const inRow = page.locator('.standard-list-controls__filters .standard-list-controls__view:not(.standard-list-controls__view--more)', { hasText: name });
  if (await inRow.count()) return inRow.first().click();
  const more = page.locator('.standard-list-controls__filters .standard-list-controls__view--more');
  if (await more.count() !== 1) throw new Error(`${label}: the view «${name}» is neither in the row nor under «${words.more}»`);
  await more.click();
  const sheet = page.getByRole('dialog');
  await sheet.waitFor({ state: 'visible' });
  await settle(page, label);
  await sheet.locator('.standard-list-controls__view', { hasText: name }).first().click();
  await sheet.waitFor({ state: 'detached' });
}

/** Whether the filter row's items sit on one line (their centres within 12 px). */
function filterRowOneLine(page) {
  return page.locator('.standard-list-controls__filters').evaluate((row) => {
    const centres = [...row.querySelectorAll('.standard-list-controls__filters-label, .standard-list-controls__view, .standard-filter-chip, .standard-list-controls__more, .standard-list-controls__active-chip, .standard-list-controls__clear-all, .standard-list-controls__count:not(.standard-list-controls__count--quiet)')]
      .map((item) => item.getBoundingClientRect()).filter((box) => box.width > 0 && box.height > 0).map((box) => box.top + box.height / 2);
    return Math.max(...centres) - Math.min(...centres) <= 12;
  });
}

/**
 * UI-P13M-7 (P13.S5.6): on a computer the filter row is one line. With no room for every view, the views step into
 * «المزيد» (the chosen one kept in the row) only when that makes the row one line; a view chosen there shows in the
 * row; a wider window brings the views back. Choosing another view measures the row again (BW-1). Filtering never
 * brings views back (UI-LVF-1, RV-LVF-1), and once the filters are cleared the row is measured again (BW-2).
 */
async function checkComputerViews(browser, lang) {
  // 1250: both languages fold here with room to step down (RV-LVF-2: the fold is required, not only allowed). In the
  // app's own fonts (as the app draws, RV-QC19-1, 14 Dec 2026), Arabic's chosen «منتهية» beside «الكل» and «المزيد»
  // has no room beside a full-width search: the search narrows to its least width before the row wraps. Measured in
  // a machine's system font, this check had missed that the row came back on two lines (the collections list at 858 px).
  const words = LIST_WORDS[lang], label = `list views fold 1250x900 ${lang}`;
  const opened = await openPage(browser, 1250, 900, `?view=list${langQuery(lang)}`, previewPath, { appFonts: true });
  const { page } = opened;
  const rowViews = () => page.locator('.standard-list-controls__filters .standard-list-controls__view:not(.standard-list-controls__view--more)').allTextContents();
  const more = page.locator('.standard-list-controls__filters .standard-list-controls__view--more');
  if (await more.count() !== 1) throw new Error(`${label}: at 1250 the views should fold into «${words.more}» (${(await rowViews()).length} in the row)`);
  if (!await filterRowOneLine(page)) throw new Error(`${label}: views went under «${words.more}» but the row still wraps`);
  const start = (await rowViews()).length;
  if (start >= 5) throw new Error(`${label}: «${words.more}» shows though every view is in the row`);

  // A longer view chosen under «المزيد», then «الكل» again: the row is measured each time and gets its views back.
  await pickView(page, label, words, words.ended);
  if (await viewPressed(page, words.ended) !== 'true') throw new Error(`${label}: the view chosen under «${words.more}» should show as on in the row`);
  if (!await filterRowOneLine(page)) throw new Error(`${label}: the row wraps after choosing «${words.ended}»`);
  await pickView(page, label, words, words.all);
  if ((await rowViews()).length !== start || !await filterRowOneLine(page)) throw new Error(`${label}: back on «${words.all}» the row should hold its ${start} views on one line again (BW-1), found ${(await rowViews()).length}`);

  // Filtering: a letter, then two chips. Views may step down, never come back, and the row stays one line while a
  // step is left. «مسح الكل» clears it all and the row is measured again from every view.
  let most = start;
  const filtering = async (what) => {
    await settle(page, label);
    const now = (await rowViews()).length;
    if (now > most) throw new Error(`${label}: ${what} brought views back (${most} → ${now}, UI-LVF-1)`);
    most = now;
    if (now > 1 && !await filterRowOneLine(page)) throw new Error(`${label}: ${what} left the row on two lines with a view still to fold`);
  };
  await page.getByRole('searchbox', { name: words.search }).fill(words.term.slice(0, 1));
  await filtering('a letter in the search');
  for (const chip of [words.visit, words.partial]) {
    await page.locator('.standard-filter-chip', { hasText: chip }).click();
    await filtering(`the chip «${chip}»`);
  }
  await page.getByRole('button', { name: words.clearAll, exact: true }).click();
  await settle(page, label);
  if (await page.getByRole('searchbox', { name: words.search }).inputValue() !== '') throw new Error(`${label}: «${words.clearAll}» should empty the search`);
  if ((await rowViews()).length !== start || !await filterRowOneLine(page)) throw new Error(`${label}: after «${words.clearAll}» the row should hold its ${start} views on one line again (BW-2, RV-LVF-1), found ${(await rowViews()).length}`);

  // Room for everything: every view is back in the row and «المزيد» is gone.
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.waitForFunction(() => !document.querySelector('.standard-list-controls__filters .standard-list-controls__view--more'), null, { timeout: 5000 });
  if ((await rowViews()).length !== 5 || !await filterRowOneLine(page)) throw new Error(`${label}: at 1600 every view should be back on one row`);
  await noSidewaysScroll(page, label);
  await close(opened, label);
  console.log(`ok ${label}: ${start} views and «${words.more}» on one line; a view chosen there shows in the row and «${words.all}» gets the ${start} back; filtering never brought one back (${most} at most) and «${words.clearAll}» restored ${start}; at 1600 every view is back`);
}

async function checkListBehaviour(page, label, words, phone) {
  const total = await countMatches(page, label, false);
  if (total !== 24) throw new Error(`${label}: 24 units expected at start, ${total}`);
  if (await page.getByRole('button', { name: words.clearAll, exact: true }).count()) throw new Error(`${label}: «${words.clearAll}» should not show with nothing on`);

  // A quick chip: pressed, counted, never repeated as a removable chip.
  const visit = page.locator('.standard-filter-chip', { hasText: words.visit });
  await visit.click();
  if (await visit.getAttribute('aria-pressed') !== 'true') throw new Error(`${label}: the quick chip should be pressed`);
  if (await page.getByRole('button', { name: words.remove(words.visit) }).count()) throw new Error(`${label}: a pressed chip must not be offered again as a removable chip (rule 12)`);
  if (await countMatches(page, label, true) !== 8) throw new Error(`${label}: «${words.visit}» should leave 8 units`);
  if (await page.getByRole('button', { name: words.clearAll, exact: true }).count()) throw new Error(`${label}: «${words.clearAll}» shows from two filters, not one`);

  // A view and a chip: «مسح الكل» clears both and returns to the starting view. Views are chosen in the row or under
  // «المزيد» (UI-P13M-7, 8 Dec 2026: a computer row that would wrap keeps its views there; was a click in the row).
  await pickView(page, label, words, words.late);
  if (await viewPressed(page, words.late) !== 'true') throw new Error(`${label}: the view «${words.late}» should be on`);
  if (await countMatches(page, label, true) !== 2) throw new Error(`${label}: «${words.late}» and «${words.visit}» should leave 2 units`);
  const clearAll = page.getByRole('button', { name: words.clearAll, exact: true });
  if (await clearAll.count() !== 1) throw new Error(`${label}: «${words.clearAll}» should show with a view and a chip on`);
  const tone = await clearAll.getAttribute('class');
  if (!/standard-button--secondary/.test(tone ?? '')) throw new Error(`${label}: «${words.clearAll}» should be a secondary button (${tone})`);
  if (phone) {
    await shownWhole(page, label, ['.standard-list-controls__count', '.standard-list-controls__clear-all']);
    await countUnderRow(page, label);
  }
  await clearAll.click();
  if (await viewPressed(page, words.all) !== 'true') throw new Error(`${label}: «${words.clearAll}» should return to «${words.all}»`);
  if (await visit.getAttribute('aria-pressed') !== 'false') throw new Error(`${label}: «${words.clearAll}» should release the chip`);
  if (await countMatches(page, label, false) !== 24 || await clearAll.count()) throw new Error(`${label}: after «${words.clearAll}» all 24 units and no «${words.clearAll}»`);

  // A view alone is not a filter: its own chip carries its number, so the count stays out of sight (P13.S5.6).
  await pickView(page, label, words, words.late);
  if (await countMatches(page, label, false) !== 5) throw new Error(`${label}: the view «${words.late}» alone should leave 5 units`);
  await pickView(page, label, words, words.all);

  // The sheet's filter shows in the row with its remove button.
  await page.getByRole('button', { name: words.moreFilters }).click();
  const sheet = page.getByRole('dialog', { name: words.moreFilters });
  await sheet.waitFor({ state: 'visible' });
  await settle(page, label);
  await sheet.getByRole('button', { name: words.owner }).click();
  await sheet.getByRole('button', { name: new RegExp(`^${words.show}`) }).click();
  await sheet.waitFor({ state: 'detached' });
  const remove = page.locator('.standard-list-controls__filters').getByRole('button', { name: words.remove(words.owner) });
  if (await remove.count() !== 1) throw new Error(`${label}: the sheet's filter should show in the row with its remove button`);
  if (await countMatches(page, label, true) !== 12) throw new Error(`${label}: the owner filter should leave 12 units`);
  await remove.click();
  if (await countMatches(page, label, false) !== 24) throw new Error(`${label}: removing the owner filter should bring back 24 units`);

  // Search keeps focus while typing; the box's own border shows focus, with no outer ring.
  const search = page.getByRole('searchbox', { name: words.search });
  await search.click();
  for (const character of words.term) {
    await page.keyboard.type(character);
    const still = await search.evaluate((element) => document.activeElement === element);
    if (!still) throw new Error(`${label}: typing «${character}» moved focus out of the search box`);
  }
  if (await search.inputValue() !== words.term) throw new Error(`${label}: the search box holds «${await search.inputValue()}»`);
  if (await countMatches(page, label, true) !== 9) throw new Error(`${label}: «${words.term}» should match 9 units`);
  const ring = await search.evaluate((element) => {
    const box = element.closest('.standard-field__box');
    const style = getComputedStyle(box);
    return { border: style.borderTopColor, outline: style.outlineStyle === 'none' || style.outlineWidth === '0px', inputOutline: getComputedStyle(element).outlineStyle };
  });
  if (ring.border !== COPPER || !ring.outline) throw new Error(`${label}: the focused search box should show a copper border and no outer ring: ${JSON.stringify(ring)}`);

  // No results: the message clears the filters and the search, never the view.
  await pickView(page, label, words, words.due);
  await search.fill('zzz');
  const empty = page.locator('.standard-list-controls__empty');
  await empty.waitFor({ state: 'visible' });
  await empty.getByRole('button', { name: words.clearFilters }).click();
  if (await search.inputValue() !== '' || await viewPressed(page, words.due) !== 'true') throw new Error(`${label}: the no-results button clears the search and keeps the view`);
  if (await countMatches(page, label, false) !== 5) throw new Error(`${label}: «${words.due}» alone should leave 5 units`);

  // Phone: views beyond three wait under «المزيد».
  if (phone) {
    const moreViews = page.locator('.standard-list-controls__view--more');
    if (await moreViews.count() !== 1) throw new Error(`${label}: on a phone the views beyond three are under «${words.more}»`);
    await moreViews.click();
    const other = page.getByRole('dialog');
    await other.waitFor({ state: 'visible' });
    await settle(page, label);
    await other.locator('.standard-list-controls__view', { hasText: words.ended }).click();
    await other.waitFor({ state: 'detached' });
    if (await viewPressed(page, words.ended) !== 'true') throw new Error(`${label}: the view chosen under «${words.more}» should show as on in the row`);
  }
}

async function checkList(browser, width, height, lang) {
  const label = `list ${width}x${height} ${lang}`;
  const words = LIST_WORDS[lang];
  const opened = await openPage(browser, width, height, `?view=list${langQuery(lang)}`);
  const { page } = opened;
  await checkListLayout(page, label, words, width);
  await checkListBehaviour(page, label, words, width < 768);
  await noSidewaysScroll(page, label);
  await close(opened, label);
}

async function checkLongRow(browser, width, height, lang) {
  const label = `long row ${width}x${height} ${lang}`;
  const opened = await openPage(browser, width, height, `?view=many${langQuery(lang)}`);
  const { page } = opened;
  // BW A-1 (P13.S8.1): this sample shows its total nowhere else (no title or «الكل» count), so the count stays in view
  // with nothing filtered; only a page that shows the total elsewhere keeps it out of sight.
  if (await countShown(page) !== true) throw new Error(`${label}: a list whose total shows nowhere else keeps its count in view (P13.S8.1)`);
  const row = await page.evaluate(() => {
    const element = document.querySelector('.standard-list-controls__filters');
    const chip = element?.querySelector('.standard-filter-chip');
    return {
      scroll: element?.classList.contains('standard-list-controls__filters--scroll'),
      overflow: !!document.querySelector('.standard-list-controls__filters-mask--overflow'),
      height: element?.getBoundingClientRect().height,
      chip: chip?.getBoundingClientRect().height,
      hidden: element ? element.scrollWidth > element.clientWidth + 1 : false,
      lines: element ? new Set([...element.querySelectorAll('.standard-filter-chip, .standard-list-controls__view, .standard-list-controls__more')]
        .map((part) => Math.round(part.getBoundingClientRect().top))).size : 0,
    };
  });
  if (width < 768) {
    if (!row.scroll || !row.hidden || !row.overflow) throw new Error(`${label}: a row past three lines should become one sideways line with the end fade: ${JSON.stringify(row)}`);
    // With one chip pressed the count must stay in view under the sideways row (it also shows with nothing on here,
    // since this sample shows its total nowhere else).
    await page.locator('.standard-list-controls__filters .standard-filter-chip').first().click();
    await countMatches(page, label, true);
    await shownWhole(page, label, ['.standard-list-controls__count']);
    await countUnderRow(page, label);
    await page.locator('.standard-list-controls__filters .standard-filter-chip').first().click();
    if (row.lines !== 1 || row.height >= 2 * row.chip) throw new Error(`${label}: the sideways row should be one line (${row.lines} lines, ${row.height}px for ${row.chip}px chips)`);
    // Scrolled to its far end, the last part clears the 24 px fade (the row keeps 32 px of room after it).
    const clear = await page.evaluate(() => {
      const element = document.querySelector('.standard-list-controls__filters');
      element.scrollLeft = document.documentElement.dir === 'rtl' ? -element.scrollWidth : element.scrollWidth;
      const mask = element.parentElement.getBoundingClientRect();
      const last = [...element.children].filter((part) => part.getBoundingClientRect().width > 0).at(-1)?.getBoundingClientRect();
      if (!last) return null;
      return document.documentElement.dir === 'rtl' ? last.left - mask.left : mask.right - last.right;
    });
    if (clear === null || clear < 24) throw new Error(`${label}: at the row's end its last part should clear the fade (${clear}px)`);
  } else if (row.scroll || row.overflow) {
    throw new Error(`${label}: on a computer the long row wraps: ${JSON.stringify(row)}`);
  }
  await noSidewaysScroll(page, label);
  await close(opened, label);
  return row;
}

// ---- Figures (P13) --------------------------------------------------------------------------------------------------
const FIGURE_WORDS = {
  ar: { switch: 'عرض الأملاك', unitsFigure: 'الوحدات', units: 'كل الوحدات', buildings: 'المباني', unitFigures: 'أرقام الوحدات', buildingFigures: 'أرقام المباني', late: 'متأخرة (ر.س)', due: 'مستحقة', visit: 'لديه زيارة', clearAll: 'مسح الكل', menu: 'إجراءات أخرى', next: 'ArrowLeft', previous: 'ArrowRight' },
  en: { switch: 'Property view', unitsFigure: 'Units', units: 'All units', buildings: 'Buildings', unitFigures: 'Unit figures', buildingFigures: 'Building figures', late: 'Late (SAR)', due: 'Due', visit: 'Has a visit', clearAll: 'Clear all', menu: 'More actions', next: 'ArrowRight', previous: 'ArrowLeft' },
};
const DANGER = 'rgb(142, 47, 34)';

/** The boxes of a key-figure group: their size, rows, whether their text is whole, and whether they are buttons. */
function figureBoxes(page, name) {
  return page.evaluate((groupName) => {
    const group = [...document.querySelectorAll('.standard-key-figures[role="group"]')].find((element) => element.getAttribute('aria-label') === groupName);
    if (!group) return null;
    const boxes = [...group.querySelectorAll('.standard-key-figure')];
    return {
      width: group.getBoundingClientRect().width,
      boxes: boxes.map((box) => {
        const rect = box.getBoundingClientRect();
        return {
          tag: box.tagName.toLowerCase(),
          pressed: box.getAttribute('aria-pressed'),
          opens: box.classList.contains('standard-key-figure--open'),
          chevron: Boolean(box.querySelector('.standard-key-figure__chevron')),
          width: rect.width,
          top: Math.round(rect.top),
          height: rect.height,
          cut: [...box.querySelectorAll('.standard-key-figure__label, .standard-key-figure__value, .standard-key-figure__hint')]
            .filter((part) => part.scrollWidth > part.clientWidth + 1 || part.scrollHeight > part.clientHeight + 1).map((part) => part.textContent),
          danger: [...box.querySelectorAll('.standard-key-figure__value--danger')].map((value) => getComputedStyle(value).color),
        };
      }),
    };
  }, name);
}

function checkFigureLayout(label, figures, count, width, what) {
  if (!figures || figures.boxes.length !== count) throw new Error(`${label}: ${count} ${what} boxes expected, found ${figures?.boxes.length}`);
  const minimum = width < 768 ? 44 : 40;
  for (const box of figures.boxes) {
    if (box.height > 88.5 || box.height < minimum) throw new Error(`${label}: a key-figure box should be ${minimum}–88px tall (P13.S3.2), one is ${box.height}px`);
    if (box.cut.length) throw new Error(`${label}: a key-figure box cuts its text: ${box.cut.join(' | ')}`);
  }
  // Four columns on a computer whatever the count (P13.S3.2, agreed with standard-controls 7 Dec 2026 after UI-SP-03):
  // a group of fewer than four keeps a quarter's width, so one box alone never stretches across the page (P13.S4.2).
  if (width >= 768 && figures.boxes.some((box) => box.width > figures.width / 4 + 1)) {
    throw new Error(`${label}: ${what} boxes should keep a quarter of the row on a computer (P13.S3.2): ${figures.boxes.map((box) => Math.round(box.width)).join(', ')} of ${Math.round(figures.width)}`);
  }
  const rows = new Map();
  for (const box of figures.boxes) rows.set(box.top, (rows.get(box.top) ?? 0) + 1);
  const perRow = [...rows.values()];
  const expected = width < 768 ? Math.min(2, count) : Math.min(4, count);
  if (perRow[0] !== expected || perRow.some((n) => n > expected)) {
    throw new Error(`${label}: ${what} boxes should sit ${expected} to a row ${width < 768 ? 'on a phone' : 'on a computer'} (P13.S3.2), rows hold ${JSON.stringify(perRow)}`);
  }
}

async function selectedTab(page) {
  return page.evaluate(() => {
    const tabs = [...document.querySelectorAll('[role="tablist"] [role="tab"]')];
    const selected = tabs.filter((tab) => tab.getAttribute('aria-selected') === 'true');
    const panel = document.querySelector('[role="tabpanel"]');
    return {
      selected: selected.map((tab) => tab.textContent?.trim()),
      focused: document.activeElement?.getAttribute('role') === 'tab' ? document.activeElement.textContent?.trim() : null,
      tabbable: tabs.filter((tab) => tab.tabIndex === 0).map((tab) => tab.textContent?.trim()),
      labelledBy: panel ? document.getElementById(panel.getAttribute('aria-labelledby') ?? '')?.textContent?.trim() : null,
    };
  });
}

async function expectTab(page, label, name, key) {
  const state = await selectedTab(page);
  const ok = state.selected.length === 1 && state.selected[0]?.startsWith(name) && state.focused?.startsWith(name)
    && state.tabbable.length === 1 && state.tabbable[0]?.startsWith(name) && state.labelledBy?.startsWith(name);
  if (!ok) throw new Error(`${label}: after ${key} the view «${name}» should be chosen, focused, the one tab stop and the panel's label: ${JSON.stringify(state)}`);
}

async function checkFigures(browser, width, height, lang) {
  const label = `figures ${width}x${height} ${lang}`;
  const words = FIGURE_WORDS[lang];
  const opened = await openPage(browser, width, height, `?view=figures${langQuery(lang)}`);
  const { page } = opened;
  const minimum = width < 768 ? 44 : 40;

  // P13.S1.8: an actions menu with nothing in it draws nothing.
  if (await page.locator('.standard-actions-menu__trigger').count() || await page.getByRole('button', { name: words.menu }).count()) {
    throw new Error(`${label}: an actions menu with nothing in it should not show (P13.S1.8)`);
  }

  // P13.S1.6: the page's own views are a compact switch in the title row.
  const switchBox = await page.evaluate((name) => {
    const list = [...document.querySelectorAll('[role="tablist"]')].find((element) => element.getAttribute('aria-label') === name);
    const h1 = document.querySelector('h1');
    const figures = document.querySelector('.standard-key-figures');
    if (!list || !h1 || !figures) return null;
    const box = list.getBoundingClientRect();
    const title = h1.getBoundingClientRect();
    return {
      tabs: [...list.querySelectorAll('[role="tab"]')].map((tab) => ({ name: tab.textContent?.trim(), height: tab.getBoundingClientRect().height, controls: tab.getAttribute('aria-controls') })),
      height: box.height,
      middle: box.top + box.height / 2,
      titleMiddle: title.top + title.height / 2,
      bottom: box.bottom,
      figuresTop: figures.getBoundingClientRect().top,
    };
  }, words.switch);
  if (!switchBox || switchBox.tabs.length !== 2) throw new Error(`${label}: a view switch named «${words.switch}» with two views expected: ${JSON.stringify(switchBox)}`);
  if (switchBox.tabs.some((tab) => tab.height < minimum || tab.controls !== 'preview-place-panel')) throw new Error(`${label}: each view should be a ${minimum}px tab that controls the panel: ${JSON.stringify(switchBox.tabs)}`);
  if (switchBox.height > minimum + 4) throw new Error(`${label}: the view switch should stay one compact line (${switchBox.height}px)`);
  if (switchBox.bottom > switchBox.figuresTop) throw new Error(`${label}: the view switch belongs to the title row, above the boxes`);
  if (width >= 768 && Math.abs(switchBox.middle - switchBox.titleMiddle) > 8) throw new Error(`${label}: on a computer the view switch sits on the title's line (P13.S1.6): middles ${switchBox.middle} vs ${switchBox.titleMiddle}`);
  // Owner rule 4: property lists open on buildings, the first view, whose boxes are plain figures, not filters.
  if (!switchBox.tabs[0]?.name?.startsWith(words.buildings) || (await selectedTab(page)).selected[0] !== words.buildings) {
    throw new Error(`${label}: the switch should start on «${words.buildings}», its first view (owner rule 4): ${JSON.stringify(switchBox.tabs)}`);
  }
  const plain = await figureBoxes(page, words.buildingFigures);
  checkFigureLayout(label, plain, 3, width, 'plain');
  const [opener, ...still] = plain.boxes;
  if (still.some((item) => item.tag === 'button' || item.pressed !== null || item.opens)) throw new Error(`${label}: boxes that do not filter should be plain, not buttons: ${JSON.stringify(plain.boxes)}`);
  // Gap G1: a box counting another list's rows opens it, a button with a chevron, never pressed like a filter.
  if (!opener.opens || !opener.chevron || !['button', 'a'].includes(opener.tag) || opener.pressed !== null) throw new Error(`${label}: «${words.unitsFigure}» should open its list with a chevron and never press: ${JSON.stringify(opener)}`);
  await page.locator('.standard-key-figure--open', { hasText: words.unitsFigure }).click();
  if (!(await selectedTab(page)).selected[0]?.startsWith(words.units)) throw new Error(`${label}: «${words.unitsFigure}» should open «${words.units}»`);

  // P13.S5.6: on a computer a typical P13 list's search, chips, «المزيد من التصفية» and count share one line,
  // with nothing on and with the count shown.
  const oneLine = () => page.evaluate(() => {
    const bar = document.querySelector('.standard-list-controls__bar');
    const parts = [...(bar?.querySelectorAll('.standard-list-controls__search, .standard-list-controls__filters-label, .standard-filter-chip, .standard-list-controls__more, .standard-list-controls__count') ?? [])]
      .map((element) => element.getBoundingClientRect()).filter((box) => box.width > 2);
    return { height: bar?.getBoundingClientRect().height, parts: parts.length, lines: new Set(parts.map((box) => Math.round((box.top + box.height / 2) / 4))).size };
  });
  const checkOneLine = async (when) => {
    if (width < 768) return;
    const line = await oneLine();
    if (line.lines !== 1 || line.height > 44.5 || line.parts < 6) throw new Error(`${label}: ${when}, search, filters and the count should share one line on a computer (P13.S5.6): ${JSON.stringify(line)}`);
  };
  await checkOneLine('with nothing on');

  // The key-figure boxes are the list's filter: buttons, pressed while on.
  const unitBoxes = await figureBoxes(page, words.unitFigures);
  checkFigureLayout(label, unitBoxes, 4, width, 'filter');
  if (unitBoxes.boxes.some((box) => box.tag !== 'button' || box.pressed !== 'false')) throw new Error(`${label}: filter boxes should be buttons, none pressed at start: ${JSON.stringify(unitBoxes.boxes)}`);
  if (unitBoxes.boxes[0]?.danger[0] !== DANGER) throw new Error(`${label}: the late figure should be in the danger colour, got ${unitBoxes.boxes[0]?.danger[0]}`);
  if (await countMatches(page, label, false) !== 24) throw new Error(`${label}: 24 units expected at start`);

  const box = (name) => page.locator('.standard-key-figure--filter', { has: page.locator('.standard-key-figure__label', { hasText: new RegExp(`^${name.replace(/[()]/g, '\\$&')}$`) }) });
  await box(words.late).click();
  if (await box(words.late).getAttribute('aria-pressed') !== 'true') throw new Error(`${label}: the pressed box should show pressed`);
  // BW recheck B-1: «متأخرة (ر.س)» shows an amount, not how many units it leaves, so its count is drawn.
  if (await countMatches(page, label, true) !== 5) throw new Error(`${label}: the amount box «${words.late}» should leave 5 units and show the count`);
  if (await page.locator('.standard-list-controls__active').count()) throw new Error(`${label}: a pressed box must not be offered again as a removable chip (P13.S3.4, rule 12)`);
  if (await page.getByRole('button', { name: words.clearAll, exact: true }).count()) throw new Error(`${label}: «${words.clearAll}» shows from two filters, not one`);
  await page.locator('.standard-filter-chip', { hasText: words.visit }).click();
  if (await countMatches(page, label, true) !== 2) throw new Error(`${label}: «${words.late}» and «${words.visit}» should leave 2 units`);
  const clearAll = page.getByRole('button', { name: words.clearAll, exact: true });
  if (await clearAll.count() !== 1) throw new Error(`${label}: «${words.clearAll}» should show with a box and a chip on`);
  await checkOneLine('with a box, a chip, «مسح الكل» and the count');
  await clearAll.click();
  if (await box(words.late).getAttribute('aria-pressed') !== 'false') throw new Error(`${label}: «${words.clearAll}» should release the box`);
  if (await page.locator('.standard-filter-chip', { hasText: words.visit }).getAttribute('aria-pressed') !== 'false') throw new Error(`${label}: «${words.clearAll}» should release the chip`);
  if (await countMatches(page, label, false) !== 24) throw new Error(`${label}: after «${words.clearAll}» all 24 units and the count out of sight`);
  // BW A-2 (P13.S2.2): the pressed «مستحقة» box already says 5, so the count stays out of sight until something narrows.
  await box(words.due).click();
  if (await countMatches(page, label, false) !== 5) throw new Error(`${label}: «${words.due}» should leave 5 units, its count shown only by the box`);
  await box(words.due).click();
  if (await box(words.due).getAttribute('aria-pressed') !== 'false' || await countMatches(page, label, false) !== 24) throw new Error(`${label}: pressing the box again should release it`);

  // The switch by keyboard: the next view is to the left in Arabic and to the right in English; Home and End jump.
  await page.getByRole('tab', { name: words.units }).focus();
  await page.keyboard.press(words.previous);
  await expectTab(page, label, words.buildings, words.previous);
  if ((await figureBoxes(page, words.buildingFigures))?.boxes.length !== 3) throw new Error(`${label}: «${words.buildings}» should show its three figures again`);
  await page.keyboard.press('End');
  await expectTab(page, label, words.units, 'End');
  await page.keyboard.press('Home');
  await expectTab(page, label, words.buildings, 'Home');
  await page.keyboard.press(words.next);
  await expectTab(page, label, words.units, words.next);
  await page.getByRole('tab', { name: words.buildings }).click();
  if ((await selectedTab(page)).selected[0] !== words.buildings) throw new Error(`${label}: a click should choose the view`);

  await noSidewaysScroll(page, label);
  await close(opened, label);
}

// ---- Cards (P13) ----------------------------------------------------------------------------------------------------
const CARD_WORDS = {
  ar: { help: 'شرح عقد الإيجار', topic: 'عقد الإيجار', helpText: 'يجمع العقد', more: 'عرض المزيد', all: 'عرض الكل (23)', empty: 'لا توجد صيانة مفتوحة', action: 'طلب صيانة', reason: 'يبدأ التحصيل بعد اعتماد العقد', papers: 'الأوراق', history: 'السجل' },
  en: { help: 'About The lease', topic: 'The lease', helpText: 'The lease holds', more: 'Show more', all: 'Show all (23)', empty: 'No open repairs', action: 'Request a repair', reason: 'Collection starts once the lease is approved', papers: 'Papers', history: 'History' },
};
const STAGE_WORDS = {
  ar: { label: 'مراحل العقد', check: 'التحقق من الإجراء السابق: اعتماد النسخة', main: 'تسجيل الاستلام', later: ['تسجيل الخروج', 'فحص التسليم'], reasons: ['بعد انتهاء العقد', 'بعد تسجيل الخروج'], waiting: 'ينتهي العقد في 31 ديسمبر 2027.' },
  en: { label: 'Lease stages', check: 'Check the earlier action: approve the version', main: 'Record move-in', later: ['Record move-out', 'Move-out inspection'], reasons: ['After the lease ends', 'After the move-out'], waiting: 'The lease ends on 31 December 2027.' },
};

/**
 * UI-P13P-04: in a compact stages box of middling width (a record's main column at 1366, about 600 px), each stage's
 * action sits on that stage's own row, beside its name, never on a line of its own under it. Measured by narrowing the
 * box itself to 600 px, then restoring it. (Added by pm-rules with standard-controls' agreement, 8 Dec 2026.)
 */
async function checkStagesMidWidth(page, label, lang) {
  const list = page.getByRole('list', { name: STAGE_WORDS[lang].label, exact: true });
  const rows = await list.evaluate(async (box) => {
    const frame = box.closest('.standard-stage-strip-frame');
    const before = frame.style.maxWidth;
    frame.style.maxWidth = '600px';
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const measured = [...box.children].map((row) => {
      const head = row.querySelector('.standard-stage-strip__head')?.getBoundingClientRect();
      const action = row.querySelector('.standard-stage-strip__action')?.getBoundingClientRect();
      return { width: Math.round(frame.getBoundingClientRect().width), height: Math.round(row.getBoundingClientRect().height),
        name: row.querySelector('.standard-stage-strip__name')?.textContent.trim(),
        under: Boolean(head && action && action.height > 0 && action.top >= head.bottom - 1), apart: head && action ? Math.round(Math.abs(action.top - head.top)) : 0 };
    });
    frame.style.maxWidth = before;
    return measured;
  });
  const wrong = rows.filter((row) => row.under || row.apart > 24);
  if (rows[0]?.width > 620 || rows[0]?.width < 480) throw new Error(`${label}: the stages box could not be measured at a middling width (${rows[0]?.width}px)`);
  if (wrong.length) throw new Error(`${label}: at ${rows[0].width}px a stage's action sits under its name instead of on its row: ${JSON.stringify(wrong)}`);
  return Math.max(...rows.map((row) => row.height));
}

/** P13.S4.6: the stages of a record as one compact box, every stage with its action, reasons visible. */
async function checkStages(page, label, lang, phone) {
  const words = STAGE_WORDS[lang];
  const list = page.getByRole('list', { name: words.label, exact: true });
  const shape = await list.evaluate((box) => {
    const style = getComputedStyle(box), rows = [...box.children];
    return {
      outline: style.borderTopWidth, radius: parseFloat(style.borderTopLeftRadius),
      rows: rows.map((row, index) => {
        const own = getComputedStyle(row), rect = row.getBoundingClientRect();
        return { top: rect.top, bottom: rect.bottom, height: rect.height, radius: parseFloat(own.borderTopLeftRadius),
          blockStart: own.borderTopWidth, blockEnd: own.borderBottomWidth, start: own.borderInlineStartWidth, end: own.borderInlineEndWidth,
          startColor: own.borderInlineStartColor, current: row.getAttribute('aria-current'), gapBefore: index ? rect.top - rows[index - 1].getBoundingClientRect().bottom : 0,
          oneLine: (() => { const parts = [...row.children].map((part) => part.getBoundingClientRect()).filter((part) => part.height > 0); return parts.length > 0 && Math.max(...parts.map((part) => part.top)) - Math.min(...parts.map((part) => part.top)) < 24; })() };
      }),
    };
  });
  if (shape.outline !== '1px' || shape.radius < 8) throw new Error(`${label}: the stages are not one outlined box: ${JSON.stringify(shape.outline)}`);
  if (shape.rows.length !== 5) throw new Error(`${label}: ${shape.rows.length} stages, 5 expected`);
  for (const [index, row] of shape.rows.entries()) {
    if (row.radius !== 0 || row.blockEnd !== '0px' || row.end !== '0px' || Math.abs(row.gapBefore) > 1) throw new Error(`${label}: stage ${index + 1} keeps a frame or gap of its own (a stack of stage boxes): ${JSON.stringify(row)}`);
    if (index > 0 && row.blockStart !== '1px') throw new Error(`${label}: stage ${index + 1} is not divided from the one before by a line`);
    if (row.current === 'step' ? row.start !== '3px' || row.startColor !== COPPER : row.start !== '0px') throw new Error(`${label}: only the current stage is marked at its start edge: ${JSON.stringify(row)}`);
  }
  if (shape.rows[2].current !== 'step') throw new Error(`${label}: the third stage should be the current one`);
  if (!phone) {
    const plain = [0, 2].map((index) => shape.rows[index]);
    if (plain.some((row) => !row.oneLine || row.height > 64)) throw new Error(`${label}: a stage of name, status and action should be one line on a computer: ${JSON.stringify(plain)}`);
  }
  // Every stage's action label sits inside its button and the box; a long one wraps (UI recheck B1, P13.S4.6).
  const spill = await list.evaluate((box) => {
    const outer = box.getBoundingClientRect();
    return [...box.querySelectorAll('.standard-stage-strip__action .standard-button__content')].flatMap((content) => {
      const button = content.closest('.standard-button').getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(content);
      const text = range.getBoundingClientRect();
      const inside = text.left >= button.left - 0.5 && text.right <= button.right + 0.5 && button.left >= outer.left - 0.5 && button.right <= outer.right + 0.5;
      return inside ? [] : [`«${content.textContent.trim()}» text ${Math.round(text.left)}–${Math.round(text.right)}, button ${Math.round(button.left)}–${Math.round(button.right)}, box ${Math.round(outer.left)}–${Math.round(outer.right)}`];
    });
  });
  if (spill.length) throw new Error(`${label}: a stage's action label spills out of its button or the box: ${spill.join('; ')}`);
  const check = list.getByRole('button', { name: words.check, exact: true });
  if (!await check.isEnabled()) throw new Error(`${label}: a done stage's check of a lost command must stay usable`);
  await check.click();
  if (await ran(page) !== 'check') throw new Error(`${label}: the done stage's check should run`);
  if (!await list.getByRole('button', { name: words.main, exact: true }).isEnabled()) throw new Error(`${label}: the current stage's action is missing`);
  for (const [index, name] of words.later.entries()) {
    const button = list.getByRole('button', { name: new RegExp(`^${name}`) });
    if (await button.count() !== 1) throw new Error(`${label}: the later stage's «${name}» is not listed`);
    if (await button.isEnabled() && await button.getAttribute('aria-disabled') !== 'true') throw new Error(`${label}: the later stage's «${name}» should be greyed`);
    if (!await list.getByText(words.reasons[index], { exact: true }).isVisible()) throw new Error(`${label}: «${name}»'s reason is not visible text (P13.S7.2)`);
  }
  if (!await list.getByText(words.waiting, { exact: true }).isVisible()) throw new Error(`${label}: what a later stage waits for is not visible text`);
  return Math.round(shape.rows.reduce((sum, row) => sum + row.height, 0));
}

async function checkCards(browser, width, height, lang) {
  const label = `cards ${width}x${height} ${lang}`;
  const words = CARD_WORDS[lang];
  const opened = await openPage(browser, width, height, `?view=cards${langQuery(lang)}`);
  const { page } = opened;
  const minimum = width < 768 ? 44 : 40;

  // P13.S7.1: the explanation behind an ⓘ beside the title.
  const help = page.getByRole('button', { name: words.help, exact: true });
  if (await help.count() !== 1) throw new Error(`${label}: one ⓘ button named «${words.help}» expected`);
  const place = await help.evaluate((button) => {
    const box = button.getBoundingClientRect();
    const title = document.querySelector('h1').getBoundingClientRect();
    return { width: box.width, height: box.height, middle: box.top + box.height / 2, titleMiddle: title.top + title.height / 2 };
  });
  if (place.width < minimum || place.height < minimum) throw new Error(`${label}: the ⓘ should be a full ${minimum}px tap target: ${JSON.stringify(place)}`);
  if (Math.abs(place.middle - place.titleMiddle) > 8) throw new Error(`${label}: the ⓘ should sit beside the title: ${JSON.stringify(place)}`);
  if (await page.getByText(words.helpText).count()) throw new Error(`${label}: the explanation should stay behind the ⓘ until opened`);
  await help.click();
  const dialog = page.getByRole('dialog', { name: words.topic });
  await dialog.waitFor({ state: 'visible' });
  await settle(page, label);
  if (!await dialog.getByText(words.helpText).isVisible()) throw new Error(`${label}: the pop-up should show the explanation`);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  await expectFocus(page, label, (state) => state.name === words.help, 'Escape should return focus to the ⓘ');

  // P13.S4.3: five rows, then the rest in place.
  const papers = page.locator('[data-card="papers"]');
  const rowSizes = () => papers.locator('.standard-short-list__row').evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().height));
  const first = await rowSizes();
  if (first.length !== 5 || first.some((size) => size < minimum)) throw new Error(`${label}: the short list should show five rows of at least ${minimum}px: ${JSON.stringify(first)}`);
  const more = papers.getByRole('button', { name: words.more, exact: true });
  await more.click();
  if ((await rowSizes()).length !== 8 || await more.count()) throw new Error(`${label}: «${words.more}» should open the other three rows in place and go`);
  const focusedRow = await page.evaluate(() => {
    const element = document.activeElement;
    const rows = [...document.querySelectorAll('[data-card="papers"] .standard-short-list__row')];
    return rows.indexOf(element);
  });
  if (focusedRow !== 5) throw new Error(`${label}: after «${words.more}» focus should be on the first new row, it is on row ${focusedRow}`);

  // «عرض الكل (n)» when the card loaded only the first rows; the total shows once.
  const history = page.locator('[data-card="history"]');
  if (await history.locator('.standard-short-list__row').count() !== 5) throw new Error(`${label}: the history card should show five rows`);
  const all = history.locator('a[href].standard-short-list__more');
  const allText = await all.evaluateAll((links) => links.map((link) => link.textContent.replace(/\s+/g, ' ').trim()));
  if (allText.length !== 1 || allText[0] !== words.all) throw new Error(`${label}: one link «${words.all}» expected, found ${JSON.stringify(allText)}`);
  const totals = await history.evaluate((card) => (card.textContent.match(/23/g) ?? []).length);
  if (totals !== 1) throw new Error(`${label}: the total should show once in the card, it shows ${totals} times`);
  const linkHeight = await all.evaluate((link) => link.getBoundingClientRect().height);
  if (linkHeight < 40) throw new Error(`${label}: «${words.all}» should be a full tap height (${linkHeight}px)`);
  await all.click();
  if (await ran(page) !== 'all /history') throw new Error(`${label}: «${words.all}» should open the full list, ran «${await ran(page)}»`);

  // P13.S4.5: an empty card is one quiet line with its first action.
  const empty = await page.evaluate(() => [...document.querySelectorAll('.standard-empty-line')].map((line) => ({
    height: line.getBoundingClientRect().height,
    boxes: line.querySelectorAll('svg, table, img, [role="img"]').length,
    text: line.textContent,
    // Tailwind's base sets every border to 0 px solid: a drawn border is one with a width.
    border: ['Top', 'Right', 'Bottom', 'Left'].some((side) => Number.parseFloat(getComputedStyle(line)[`border${side}Width`]) > 0),
    background: getComputedStyle(line).backgroundColor,
  })));
  if (empty.length !== 2) throw new Error(`${label}: two empty lines expected, found ${empty.length}`);
  if (!empty[0].text.startsWith(words.empty) || !empty[0].text.includes(words.action)) throw new Error(`${label}: the empty line should read its message, then its action: ${empty[0].text}`);
  if (width >= 768 && empty[0].height > minimum + 4.5) throw new Error(`${label}: the empty line should take one line (${empty[0].height}px)`);
  if (empty.some((line) => line.boxes || line.border || !/rgba\(0, 0, 0, 0\)|transparent/.test(line.background))) throw new Error(`${label}: an empty line has no icon, box or table: ${JSON.stringify(empty)}`);
  // Owner UI rule 8 (P1.1): the line's action still looks like a button, with the quiet button's fill.
  const actionFill = await page.locator('[data-card="repairs"] .standard-empty-line__action').evaluate((element) => getComputedStyle(element).backgroundColor);
  if (/rgba\(0, 0, 0, 0\)|transparent/.test(actionFill)) throw new Error(`${label}: the empty line's action should keep a button's fill (owner UI rule 8), got ${actionFill}`);
  await page.locator('[data-card="repairs"]').getByRole('button', { name: words.action }).click();
  if (await ran(page) !== 'repair') throw new Error(`${label}: the empty line's action should run`);
  if (!await page.locator('[data-card="payments"]').getByText(words.reason).isVisible()) throw new Error(`${label}: a greyed action keeps its reason visible (P13.S7.2)`);

  const stages = await checkStages(page, label, lang, width < 768);
  if (width >= 768) console.log(`ok ${label}: at a 600px stages box every action stays on its stage's row (tallest row ${await checkStagesMidWidth(page, label, lang)}px)`);
  await noSidewaysScroll(page, label);
  await close(opened, label);
  return stages;
}

/* The one-row page header (P13.S1, P13.S7.1, P13.S9.2) and the list header under it (P13.S5.1). */

const HEADER_WORDS = {
  ar: { title: 'العقود', count: '62', help: 'شرح العقود', helpText: 'كل عقود الإيجار وحالة دفعاتها.', views: ['الكل', 'المتأخرة', 'التجديد'], viewsLabel: 'عرض العقود',
    sortBy: 'ترتيب حسب الإيجار السنوي (ر.س)', refresh: 'تحديث', main: 'عقد جديد', second: 'استيراد', menu: 'إجراءات أخرى', items: ['تصدير', 'أرشفة المنتهية'], reason: 'لا عقود منتهية للأرشفة',
    unit: 'وحدة 12', kind: 'وحدة', tags: ['مؤجرة', 'متأخرة', 'مفروشة'], pay: 'تسجيل دفعة', home: 'اليوم', repair: 'طلب صيانة', note: 'كما في الثلاثاء 8 ديسمبر · 9:29 ص', todayHelp: 'شرح اليوم', todayText: 'ما يحتاج عملك اليوم.', subtitle: 'كل عقود الإيجار', lease: 'عقد' },
  en: { title: 'Leases', count: '62', help: 'About leases', helpText: 'Every lease and the state of its payments.', views: ['All', 'Late', 'Renewal'], viewsLabel: 'Lease views',
    sortBy: 'Sort by Yearly rent (SAR)', refresh: 'Refresh', main: 'New lease', second: 'Import', menu: 'More actions', items: ['Export', 'Archive ended'], reason: 'No ended leases to archive',
    unit: 'Unit 12', kind: 'Unit', tags: ['Let', 'Late', 'Furnished'], pay: 'Record a payment', home: 'Today', repair: 'Repair request', note: 'As of Tuesday 8 December · 9:29 am', todayHelp: 'About today', todayText: 'What needs you today.', subtitle: 'Every lease', lease: 'Lease' },
};

const headerBox = (locator) => locator.evaluate((element) => { const r = element.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; });
const headerRan = (page) => page.locator('.header-preview__ran').textContent();
const headerQuery = (view, lang) => `?view=${view}${lang === 'en' ? '&lang=en' : ''}`;
const HEADER_ROW = '.standard-page-top__row--one';

/** P13.S1: the row's items and the title's parts all sit on one line. Returns the row's height. */
async function headerOneRow(page, label) {
  const row = await page.locator(HEADER_ROW).evaluate((element) => {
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
async function headerTitleWhole(page, label) {
  const broken = await page.locator(`${HEADER_ROW} h1`).evaluate((h1) => {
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
async function headerMenu(page, label, words, actions) {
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
async function headerPhoneBar(page, label, names, width, height) {
  const bar = page.locator('.standard-frame__bottom .standard-frame__phone-action');
  if (await bar.count() !== 1) throw new Error(`${label}: no single bottom bar`);
  const buttons = bar.locator('button').filter({ visible: true });
  const read = (await buttons.evaluateAll((list) => list.map((button) => (button.getAttribute('aria-label') ?? button.textContent ?? '').trim())));
  if (read.length !== names.length || !names.every((name, index) => read[index].startsWith(name))) throw new Error(`${label}: the bottom bar holds ${JSON.stringify(read)}, expected ${JSON.stringify(names)}`);
  const rects = [];
  for (let index = 0; index < names.length; index++) {
    const button = buttons.nth(index), rect = await headerBox(button);
    if (rect.left < 0 || rect.right > width + 0.5 || rect.bottom > height + 0.5) throw new Error(`${label}: «${names[index]}» leaves the screen`);
    if (await button.evaluate((element) => element.scrollWidth > element.clientWidth + 1)) throw new Error(`${label}: «${names[index]}» does not fit its button`);
    rects.push(rect);
  }
  if (rects.length === 2 && rects[0].right > rects[1].left && rects[1].right > rects[0].left) throw new Error(`${label}: the bottom bar's buttons overlap`);
  if (rects.length === 2 && Math.abs(rects[0].height - rects[1].height) > 1) throw new Error(`${label}: the bottom bar's buttons differ in height (${rects[0].height} and ${rects[1].height})`);
  if (Math.abs((await headerBox(page.locator('.standard-frame__bottom'))).bottom - height) > 1) throw new Error(`${label}: the bottom bar is not at the bottom of the screen`);
  return bar;
}

/** At the page's end the last row sits clear above the fixed bar (the space kept under the page). */
async function headerLastRowClear(page, label) {
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(50);
  const [last, bar] = [await headerBox(page.locator('.header-preview__rows li').last()), await headerBox(page.locator('.standard-frame__bottom'))];
  if (last.bottom > bar.top + 0.5) throw new Error(`${label}: at the page's end the last row (bottom ${last.bottom}) is under the bottom bar (top ${bar.top})`);
  await page.evaluate(() => window.scrollTo(0, 0));
}

/** P13.S5.1: a list's header is one line of 40–44 px; a sortable heading keeps its whole 40 px button, reached by Tab. */
async function headerTableHead(page, label, words) {
  const head = await page.locator('.standard-data-list__table thead tr').first().evaluate((row) => ({
    height: row.getBoundingClientRect().height,
    sorts: [...row.querySelectorAll('th > .standard-data-list__sort')].map((button) => {
      const own = button.getBoundingClientRect(), cell = button.closest('th').getBoundingClientRect();
      return { height: own.height, inside: own.top >= cell.top - 0.5 && own.bottom <= cell.bottom + 0.5, tab: button.tabIndex >= 0 && !button.disabled, sort: button.closest('th').getAttribute('aria-sort') };
    }),
  }));
  if (head.height < 40 || head.height > 44.5) throw new Error(`${label}: the list's header row is ${head.height}px, not 40–44 (P13.S5.1)`);
  if (head.sorts.length < 2) throw new Error(`${label}: the sample list has no sortable headings`);
  // RV-1 on TEST (5ec81f21): «الميزانية السنوية» broke onto two lines in a narrow column and made /hr/jobs' header
  // 66 px. Squeeze the list until every column is at its least width: each heading stays one whole line (its column
  // widens and the list's own box scrolls sideways), and the header stays 40–44 px. (Computer only: a phone shows cards.)
  {
    const squeezed = await page.locator('.standard-data-list__table').first().evaluate((table) => {
      const box = table.parentElement, kept = [box.style.width, table.style.minWidth];
      box.style.width = '320px'; table.style.minWidth = '0';
      const row = table.querySelector('thead tr').getBoundingClientRect().height;
      const lines = [...table.querySelectorAll('thead th')].map((th) => {
        const text = th.querySelector('.standard-data-list__sort > span') ?? th;
        const range = document.createRange(); range.selectNodeContents(text);
        const tops = new Set([...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top)));
        return { label: th.textContent.trim(), lines: tops.size, cut: text.scrollWidth > text.clientWidth + 1 };
      });
      const scrolls = box.scrollWidth > box.clientWidth;
      [box.style.width, table.style.minWidth] = kept;
      return { row, lines, scrolls };
    });
    if (squeezed.row > 44.5 || squeezed.lines.some((line) => line.lines !== 1 || line.cut) || !squeezed.scrolls) throw new Error(`${label}: in a squeezed list a heading broke onto two lines or was cut, or the header grew (P13.S5.1, RV-1): ${JSON.stringify(squeezed)}`);
  }
  for (const sort of head.sorts) {
    if (sort.height < 39.5 || !sort.inside) throw new Error(`${label}: a sort button lost its 40 px click area or leaves its heading (${JSON.stringify(sort)})`);
    if (!sort.tab || sort.sort !== 'none') throw new Error(`${label}: a sort button is not reachable by Tab or lost aria-sort="none" (${JSON.stringify(sort)})`);
  }
  const sort = page.getByRole('button', { name: words.sortBy, exact: true });
  await sort.focus();
  await page.keyboard.press('Enter');
  if (await page.locator('.standard-data-list__table th[aria-sort="ascending"]').count() !== 1) throw new Error(`${label}: Enter on a sort button did not sort the list`);
  return head.height;
}

async function checkHeaderList(browser, width, height, lang, view) {
  const words = HEADER_WORDS[lang], phone = width < 768, label = `${view} ${width}x${height} ${lang}`;
  const opened = await openPage(browser, width, height, headerQuery(view, lang), HEADER_PATH);
  const { page } = opened;
  const row = page.locator(HEADER_ROW);
  if (await row.count() !== 1) throw new Error(`${label}: no one-row header`);
  const h1 = row.locator('h1');
  if ((await h1.textContent()).replace(/\s+/g, ' ').trim() !== `${words.title} ${words.count}`) throw new Error(`${label}: the title reads «${await h1.textContent()}»`);
  await headerTitleWhole(page, label);
  const help = row.getByRole('button', { name: words.help, exact: true });
  if (await help.count() !== 1) throw new Error(`${label}: no ⓘ beside the title (P13.S7.1)`);
  const [title, helpBox] = [await headerBox(h1), await headerBox(help)];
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
  const tabBox = await headerBox(tabs);
  if (tabBox.left < 0 || tabBox.right > width) throw new Error(`${label}: the views leave the screen`);
  await tabs.getByRole('tab', { name: words.views[1], exact: true }).click();
  if (await tabs.getByRole('tab', { name: words.views[1], exact: true }).getAttribute('aria-selected') !== 'true') throw new Error(`${label}: choosing a view did not select it`);
  if (!(await page.locator('#header-preview-panel li').first().textContent()).includes(words.views[1])) throw new Error(`${label}: the chosen view did not show`);
  const refresh = row.getByRole('button', { name: words.refresh, exact: true });
  if (await refresh.count() !== 1) throw new Error(`${label}: no refresh icon in the header`);
  if ((await refresh.textContent()).trim()) throw new Error(`${label}: refresh is a text button, not the quiet icon (P13.S1.2)`);
  await refresh.click();
  if (await headerRan(page) !== 'refresh') throw new Error(`${label}: refresh did not run`);
  if (phone) {
    const stray = await row.locator('button').evaluateAll((list) => list.map((button) => (button.getAttribute('aria-label') ?? button.textContent ?? '').trim()).filter((name) => name));
    const allowed = new Set([words.help, words.refresh, ...words.views]);
    const extra = stray.filter((name) => !allowed.has(name));
    if (extra.length) throw new Error(`${label}: actions stayed in the phone header: ${JSON.stringify(extra)} (P13.S9.2)`);
    // The refresh icon sits beside the title on its line; the views follow under them when they do not fit.
    const refreshBox = await headerBox(refresh);
    if (Math.abs((title.top + title.bottom) / 2 - (refreshBox.top + refreshBox.bottom) / 2) > 12) throw new Error(`${label}: the refresh icon is not beside the title`);
    for (const tab of await tabs.getByRole('tab').all()) if ((await headerBox(tab)).height < 43.5) throw new Error(`${label}: a view tab is under 44 px on a phone`);
    // Tab follows the eye: the refresh icon on the title's line comes before the views under it (WCAG 2.4.3).
    if (!(await refresh.evaluate((button, list) => Boolean(button.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING), await tabs.elementHandle()))) throw new Error(`${label}: the refresh icon comes after the views for the keyboard`);
    const bar = await headerPhoneBar(page, label, [words.main, words.menu], width, height);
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
    if (await headerRan(page) !== 'new') throw new Error(`${label}: the main button in the bottom bar did not run`);
    await headerLastRowClear(page, label);
    await noSidewaysScroll(page, label);
    await close(opened, label);
    console.log(`ok ${label}: the header keeps the whole title, ⓘ, refresh beside them and the views; «${words.main}» and «${words.menu}» share the bottom bar, whole; the menu leads with «${words.second}», which runs; the last row clears the bar`);
    return;
  }
  const rowHeight = await headerOneRow(page, label);
  const tableHead = await headerTableHead(page, label, words);
  const actions = row.locator('.standard-page-top__actions');
  const [actionsBox, rowBox] = [await headerBox(actions), await headerBox(row)];
  const atEnd = lang === 'ar' ? Math.abs(actionsBox.left - rowBox.left) <= 1 : Math.abs(actionsBox.right - rowBox.right) <= 1;
  if (!atEnd) throw new Error(`${label}: the actions are not at the header row's end`);
  const names = await actions.locator('button').evaluateAll((list) => list.map((button) => (button.getAttribute('aria-label') ?? button.textContent ?? '').trim()));
  const expected = [words.refresh, words.main, words.second, words.menu];
  if (names.length !== expected.length || !expected.every((name, index) => names[index].includes(name))) throw new Error(`${label}: the row's actions read ${JSON.stringify(names)}, expected ${JSON.stringify(expected)}`);
  if (await row.locator('.standard-button--main').count() !== 1) throw new Error(`${label}: not exactly one main button on the row (P13.S1.2)`);
  await actions.getByRole('button', { name: words.second, exact: true }).click();
  if (await headerRan(page) !== 'import') throw new Error(`${label}: the secondary button did not run`);
  await headerMenu(page, label, words, actions);
  if (await page.locator('.standard-frame__bottom').count()) throw new Error(`${label}: a computer draws a bottom bar`);
  await noSidewaysScroll(page, label);
  await close(opened, label);
  console.log(`ok ${label}: one ${Math.round(rowHeight)}px header row (title and count, ⓘ beside it, three views, refresh icon, «${words.main}», «${words.second}», «${words.menu}» at the end with the greyed reason); the list's header is one ${Math.round(tableHead)}px line, its sort buttons whole and sorting by Enter`);
}

async function checkHeaderUnit(browser, width, height, lang) {
  const words = HEADER_WORDS[lang], phone = width < 768, label = `unit ${width}x${height} ${lang}`;
  const opened = await openPage(browser, width, height, headerQuery('unit', lang), HEADER_PATH);
  const { page } = opened;
  const row = page.locator(HEADER_ROW);
  const h1 = row.locator('h1'), kind = row.locator('.standard-page-top__kind');
  if ((await h1.textContent()).trim() !== words.unit) throw new Error(`${label}: the title is not the record's name (P13.S1.5)`);
  if ((await kind.textContent()).trim() !== words.kind) throw new Error(`${label}: no quiet kind label`);
  const [title, kindBox] = [await headerBox(h1), await headerBox(kind)];
  const gap = lang === 'ar' ? title.left - kindBox.right : kindBox.left - title.right;
  if (gap < 0 || gap > 16 || Math.abs((title.top + title.bottom) / 2 - (kindBox.top + kindBox.bottom) / 2) > 12) throw new Error(`${label}: the kind is not right beside the title (gap ${gap})`);
  const tags = (await row.locator('.standard-status-chip').allTextContents()).map((text) => text.trim());
  const expectedTags = phone ? [words.tags[1]] : words.tags;
  if (JSON.stringify(tags) !== JSON.stringify(expectedTags)) throw new Error(`${label}: tags ${JSON.stringify(tags)}, expected ${JSON.stringify(expectedTags)}`);
  const tones = await row.locator('.standard-status-chip').evaluateAll((chips) => chips.map((chip) => chip.getAttribute('data-tone')));
  if (!phone && tones[2] !== 'sand') throw new Error(`${label}: the tag with no tone should be sand, got ${JSON.stringify(tones)}`);
  if (phone && tones[0] !== 'danger') throw new Error(`${label}: the phone's one tag is not the urgent one`);
  if (phone) {
    await headerTitleWhole(page, label);
    await headerPhoneBar(page, label, [words.pay, words.menu], width, height);
  } else {
    const rowHeight = await headerOneRow(page, label);
    const names = await row.locator('.standard-page-top__actions button').evaluateAll((list) => list.map((button) => (button.getAttribute('aria-label') ?? button.textContent ?? '').trim()));
    const expected = [words.refresh, words.pay, words.menu];
    if (names.length !== expected.length || !expected.every((name, index) => names[index].includes(name))) throw new Error(`${label}: the row's actions read ${JSON.stringify(names)}`);
    await headerMenu(page, label, words, row.locator('.standard-page-top__actions'));
    console.log(`ok ${label}: one ${Math.round(rowHeight)}px row: the title, its kind right beside it, three tags (the toneless one in sand), refresh, «${words.pay}», «${words.menu}»`);
  }
  await noSidewaysScroll(page, label);
  await close(opened, label);
  if (phone) console.log(`ok ${label}: the header keeps the title, its kind and the urgent tag; «${words.pay}» and «${words.menu}» share the bottom bar`);
}

async function checkHeaderHome(browser, width, height, lang) {
  const words = HEADER_WORDS[lang], phone = width < 768, label = `home ${width}x${height} ${lang}`;
  const opened = await openPage(browser, width, height, headerQuery('home', lang), HEADER_PATH);
  const { page } = opened;
  if (await page.getByRole('button', { name: words.menu }).count()) throw new Error(`${label}: an empty «${words.menu}» is drawn (P13.S1.8)`);
  if (phone) {
    await headerPhoneBar(page, label, [words.repair], width, height);
    const fill = await page.locator('.standard-frame__phone-action').evaluate((bar) => {
      const style = getComputedStyle(bar), inner = bar.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      return { button: bar.querySelector('button').getBoundingClientRect().width, inner };
    });
    if (fill.button < fill.inner - 1) throw new Error(`${label}: the lone main button does not fill the bar (${fill.button} of ${fill.inner})`);
  } else {
    await headerOneRow(page, label);
    const names = await page.locator(`${HEADER_ROW} .standard-page-top__actions button`).evaluateAll((list) => list.map((button) => (button.getAttribute('aria-label') ?? button.textContent ?? '').trim()));
    if (JSON.stringify(names) !== JSON.stringify([words.refresh, words.repair])) throw new Error(`${label}: the row's actions read ${JSON.stringify(names)}`);
  }
  await noSidewaysScroll(page, label);
  await close(opened, label);
  console.log(`ok ${label}: no empty «${words.menu}»; ${phone ? `«${words.repair}» fills the bottom bar alone` : `refresh and «${words.repair}» at the row's end`}`);
}

/**
 * PageTop's quiet `note` (the moment of the page's read, as PM Today shows it): on a computer it sits in the row's
 * actions right before the refresh icon, as text on one line in the kind label's earth 14 px, and adds no button; the
 * row stays one row. A phone keeps it as the ⓘ's last line, out of the row (P13.S8.1, S9.2).
 */
async function checkHeaderToday(browser, width, height, lang) {
  const words = HEADER_WORDS[lang], phone = width < 768, label = `today ${width}x${height} ${lang}`;
  const opened = await openPage(browser, width, height, headerQuery('today', lang), HEADER_PATH);
  const { page } = opened;
  if (phone) {
    if (await page.locator('.standard-page-top__note').count()) throw new Error(`${label}: the note is drawn in the phone's row`);
    if ((await page.locator('header.standard-page-top').textContent()).includes(words.note)) throw new Error(`${label}: the note's words show in the phone's header`);
    await headerPhoneBar(page, label, [words.repair], width, height);
    await page.getByRole('button', { name: words.todayHelp, exact: true }).click();
    const sheet = page.getByRole('dialog');
    await sheet.waitFor({ state: 'visible' });
    const said = (await sheet.textContent()).replace(/\s+/g, ' ');
    if (!said.includes(words.todayText) || !said.includes(words.note) || said.indexOf(words.note) < said.indexOf(words.todayText)) throw new Error(`${label}: the ⓘ does not end with the note (P13.S8.1): «${said}»`);
    await page.keyboard.press('Escape');
    await sheet.waitFor({ state: 'detached' });
  } else {
    await headerOneRow(page, label);
    const names = await page.locator(`${HEADER_ROW} .standard-page-top__actions button`).evaluateAll((list) => list.map((button) => (button.getAttribute('aria-label') ?? button.textContent ?? '').trim()));
    if (JSON.stringify(names) !== JSON.stringify([words.refresh, words.repair])) throw new Error(`${label}: with the note the row's actions read ${JSON.stringify(names)}`);
    const note = await page.locator(`${HEADER_ROW} .standard-page-top__actions`).evaluate((actions) => {
      const element = actions.querySelector('.standard-page-top__note'), refresh = actions.querySelector('.standard-page-top__refresh');
      if (!element || !refresh) return null;
      const kind = document.createElement('span');
      kind.className = 'standard-page-top__kind';
      actions.closest('.standard-page-top').append(kind);
      const style = getComputedStyle(element), kindStyle = getComputedStyle(kind);
      const [box, icon] = [element.getBoundingClientRect(), refresh.getBoundingClientRect()];
      const result = {
        text: element.textContent.trim(), tag: element.tagName.toLowerCase(), first: actions.firstElementChild === element,
        beforeRefresh: element.nextElementSibling === refresh, lines: element.getClientRects().length, height: box.height,
        lineHeight: parseFloat(style.lineHeight), color: style.color, kindColor: kindStyle.color, size: style.fontSize,
        centres: Math.abs((box.top + box.height / 2) - (icon.top + icon.height / 2)),
        gap: getComputedStyle(element).direction === 'rtl' ? box.left - icon.right : icon.left - box.right,
      };
      kind.remove();
      return result;
    });
    if (!note) throw new Error(`${label}: no note, or no refresh icon, in the row's actions`);
    if (note.text !== words.note) throw new Error(`${label}: the note reads «${note.text}»`);
    if (note.tag !== 'span' || !note.first || !note.beforeRefresh) throw new Error(`${label}: the note is not plain text right before the refresh icon (${JSON.stringify(note)})`);
    if (note.lines !== 1 || note.height > note.lineHeight + 1) throw new Error(`${label}: the note does not sit on one line (${note.lines} boxes, ${note.height}px)`);
    if (note.color !== note.kindColor || note.size !== '14px') throw new Error(`${label}: the note is ${note.color} ${note.size}, not the kind label's ${note.kindColor} 14px`);
    if (note.centres > 2) throw new Error(`${label}: the note is ${note.centres}px off the refresh icon's centre`);
    if (note.gap < 4 || note.gap > 16) throw new Error(`${label}: ${note.gap}px between the note and the refresh icon`);
    if (await page.getByRole('button', { name: words.todayHelp, exact: true }).count() !== 1) throw new Error(`${label}: no ⓘ beside the title`);
    await page.getByRole('button', { name: words.todayHelp, exact: true }).click();
    const sheet = page.getByRole('dialog');
    await sheet.waitFor({ state: 'visible' });
    if ((await sheet.textContent()).includes(words.note)) throw new Error(`${label}: the ⓘ repeats the note that is on the row`);
    await page.keyboard.press('Escape');
    await sheet.waitFor({ state: 'detached' });
  }
  await noSidewaysScroll(page, label);
  await close(opened, label);
  if (!phone) {
    // A note too long for its place ends in «…» within 22rem, with the whole of it on hover; the row stays one row.
    const long = await openPage(browser, width, height, `${headerQuery('today', lang)}&note=long`, HEADER_PATH);
    await headerOneRow(long.page, `${label} long note`);
    const cut = await long.page.locator('.standard-page-top__note').evaluate((element) => ({
      width: element.getBoundingClientRect().width, cut: element.scrollWidth > element.clientWidth + 1, title: element.getAttribute('title'),
      text: element.textContent, rem: parseFloat(getComputedStyle(document.documentElement).fontSize),
    }));
    if (cut.width > 22 * cut.rem + 0.5 || !cut.cut || cut.title !== cut.text) throw new Error(`${label}: a long note is not cut within 22rem with its whole text on hover (${JSON.stringify(cut)})`);
    await noSidewaysScroll(long.page, `${label} long note`);
    await close(long, `${label} long note`);
  }
  console.log(`ok ${label}: ${phone ? `the note is the ⓘ's last line, not in the row; «${words.repair}» fills the bottom bar alone` : `«${words.note}» on one line right before refresh, no extra button, one row; a long note ends in «…» within 22rem`}`);
}

/**
 * P13.S9.4: on a phone each DataList row is a compact card. Its first line holds the name and, at the line's end, its
 * key value; the next holds the status tag, its lateness and the facts, label beside value: two lines, three when two
 * cannot hold them. Nothing is cut or dropped (a long name or fact makes the card grow), and the row's action stays
 * under the card, outside its open button (K1). On a computer the same rows are a table.
 */
async function checkRows(browser, width, height, lang) {
  const phone = width < 768, label = `rows ${width}x${height} ${lang}`;
  const words = lang === 'ar'
    ? { names: ['عمارة الياسمين', 'برج النخيل'], facts: ['الوحدات', 'الاستحقاق', 'المالك'], late: 'متأخر 12 يوماً', pay: 'تسجيل دفعة' }
    : { names: ['Jasmine Block', 'Palm Tower'], facts: ['Units', 'Due', 'Owner'], late: '12 days late', pay: 'Record a payment' };
  const opened = await openPage(browser, width, height, `?view=rows${langQuery(lang)}`);
  const { page } = opened;
  if (!phone) {
    if (await page.locator('.standard-data-list__card').count() || await page.locator('.standard-data-list__table tbody tr').count() !== 4) throw new Error(`${label}: a computer should show the four rows as a table`);
  } else {
    const cards = await page.locator('.standard-data-list__card').evaluateAll((list) => list.map((card) => {
      const open = card.querySelector('.standard-data-list__card-open'), style = getComputedStyle(open);
      const box = (element) => (element ? element.getBoundingClientRect() : null);
      const [head, line, title, number] = ['head', 'line', 'title', 'number'].map((part) => box(card.querySelector(`.standard-data-list__card-${part}`)));
      const lineHeight = parseFloat(getComputedStyle(card.querySelector('.standard-data-list__card-title')).lineHeight);
      const chip = box(card.querySelector('.standard-data-list__card-chip'));
      // The lines the tag, lateness and facts take: boxes that overlap vertically share a line (RV-PC-1: rounding the
      // centres into 8 px steps could split one line or join two).
      const lineRows = !line ? 0 : [...card.querySelectorAll('.standard-data-list__card-line > :not(.standard-data-list__card-facts), .standard-data-list__card-fact')]
        .map((element) => element.getBoundingClientRect()).filter((rect) => rect.width > 0 && rect.height > 0)
        .sort((a, b) => a.top - b.top)
        .reduce((lines, rect) => {
          const last = lines[lines.length - 1];
          if (last && rect.top < last.bottom - 2) last.bottom = Math.max(last.bottom, rect.bottom);
          else lines.push({ top: rect.top, bottom: rect.bottom });
          return lines;
        }, []).length;
      const cut = [...card.querySelectorAll('*')].filter((element) => element.children.length === 0 && element.textContent.trim()
        && (element.scrollWidth > element.clientWidth + 1 || element.getBoundingClientRect().right > card.getBoundingClientRect().right + 0.5
          || element.getBoundingClientRect().left < card.getBoundingClientRect().left - 0.5)).map((element) => element.textContent.trim());
      if (!head) return { id: card.dataset.standardRow, noHead: true };
      return {
        id: card.dataset.standardRow, text: card.textContent, openHeight: open.getBoundingClientRect().height,
        inner: open.getBoundingClientRect().height - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom),
        headLines: Math.round(head.height / lineHeight), lineRows, lineHeight,
        // On the name's first line (they share a baseline, so their tops differ by the sizes), at its end.
        numberBeside: Boolean(number && title && number.top < title.top + lineHeight && number.bottom > title.top
          && (document.dir === 'rtl' ? number.right <= title.left + 0.5 : number.left >= title.right - 0.5)),
        // Under the name, at the line's end (UI-PC-1: a key value too long to sit beside the name).
        numberUnder: Boolean(number && title && number.top >= title.bottom - 0.5
          && (document.dir === 'rtl' ? Math.abs(number.left - head.left) < 1 : Math.abs(number.right - head.right) < 1)),
        titleWidth: title ? title.width : 0, headWidth: head.width,
        // The lines a unit code is drawn on: one, never split at its hyphen (UI-PC-1, B6.6).
        codeLines: (() => {
          const titleElement = card.querySelector('.standard-data-list__card-title');
          const walker = document.createTreeWalker(titleElement, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const at = node.textContent.indexOf('A-12');
            if (at === -1) continue;
            const range = document.createRange();
            range.setStart(node, at);
            range.setEnd(node, at + 4);
            return new Set([...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top))).size;
          }
          return null;
        })(),
        facts: [...card.querySelectorAll('.standard-data-list__card-fact > span:first-child')].map((element) => element.textContent.trim()),
        chipFirst: Boolean(chip && line && Math.abs(chip.top - line.top) < 2), lateInLine: Boolean(card.querySelector('.standard-data-list__card-line > .standard-data-list__late-reason')),
        actionOutside: Boolean(card.querySelector(':scope > .standard-data-list__card-actions')) && !open.querySelector('.standard-data-list__card-actions'), cut,
      };
    }));
    if (cards.length !== 4) throw new Error(`${label}: four compact cards expected, got ${cards.length}`);
    for (const card of cards) {
      if (card.noHead) throw new Error(`${label}: «${card.id}» has no first line with its name and key value (.standard-data-list__card-head)`);
      if (card.cut.length) throw new Error(`${label}: «${card.id}» cuts ${JSON.stringify(card.cut)} (nothing is cut, P13.S9.4)`);
      if (JSON.stringify(card.facts) !== JSON.stringify(words.facts)) throw new Error(`${label}: «${card.id}» shows the facts ${JSON.stringify(card.facts)}, not all three (nothing dropped)`);
      if (card.id === 'code') {
        // UI-PC-1: the two-line key value goes under the name, which keeps the line and its unit code whole.
        if (!card.numberUnder) throw new Error(`${label}: «code»'s two-line key value is not under its name, at the line's end`);
        if (card.titleWidth < card.headWidth - 1) throw new Error(`${label}: «code»'s name has ${card.titleWidth}px of a ${card.headWidth}px line; it should have the whole line`);
        if (card.codeLines !== 1) throw new Error(`${label}: the unit code A-12 is drawn on ${card.codeLines} lines (B6.6)`);
      } else if (!card.numberBeside) throw new Error(`${label}: «${card.id}»'s key value is not at the end of its name's line`);
      if (!card.chipFirst) throw new Error(`${label}: «${card.id}»'s status tag does not lead the second line`);
      if (card.openHeight < 44) throw new Error(`${label}: «${card.id}» opens from a ${card.openHeight}px target`);
    }
    for (const name of words.names) {
      const card = cards.find((candidate) => candidate.text.includes(name));
      if (!card || card.headLines !== 1 || card.lineRows > 2) throw new Error(`${label}: «${name}» is not two or three lines (name ${card?.headLines} line(s), then ${card?.lineRows} line(s) of tag and facts)`);
      if (card.inner > card.lineHeight * 4 + 8) throw new Error(`${label}: «${name}» stands ${card.inner}px inside, more than three lines`);
    }
    const late = cards.find((card) => card.text.includes(words.names[0]));
    if (!late.text.includes(words.late) || !late.lateInLine) throw new Error(`${label}: the late card's reason is not beside its status tag`);
    if (!late.actionOutside || !late.text.includes(words.pay)) throw new Error(`${label}: the row action is not under the card, outside its open button (K1)`);
    // The row action is a real button with an outline (owner UI rule 8, UI-P13R11-2), and runs only itself; the card
    // opens the row (RV-PC-1).
    const action = page.locator('[data-standard-row="jasmine"] .standard-data-list__card-actions button', { hasText: words.pay });
    const border = await action.evaluate((button) => {
      const style = getComputedStyle(button);
      return { width: parseFloat(style.borderTopWidth), color: style.borderTopColor };
    });
    if (!(border.width >= 1) || /rgba\(.*,\s*0\)|transparent/.test(border.color)) throw new Error(`${label}: «${words.pay}» has no visible outline (${border.width}px ${border.color}; owner UI rule 8)`);
    const ran = page.locator('.preview-controls__ran');
    await action.click();
    await page.waitForFunction(() => document.querySelector('.preview-controls__ran')?.textContent === 'pay jasmine', null, { timeout: 5000 })
      .catch(async () => { throw new Error(`${label}: «${words.pay}» ran «${await ran.textContent()}», not itself`); });
    await page.locator('[data-standard-row="palm"] .standard-data-list__card-open').click();
    await page.waitForFunction(() => document.querySelector('.preview-controls__ran')?.textContent === 'open palm', null, { timeout: 5000 })
      .catch(async () => { throw new Error(`${label}: pressing the card ran «${await ran.textContent()}», not «open palm»`); });
  }
  await noSidewaysScroll(page, label);
  await close(opened, label);
  console.log(`ok ${label}: ${phone ? 'compact cards: the name and its value on one line, then the tag, lateness and every fact; the long one grows, nothing cut; a two-line value under its name, the unit code whole; the outlined action under the card runs only itself, the card opens' : 'a table'}`);
}

/**
 * A computer row that would wrap keeps one row by turning «إجراءات أخرى» into its ⋯ icon (UI-P13R8-3, polish round 1).
 * Whether the row would wrap at 820 depends on the words' widths, so the page draws in the app's own fonts (GitHub's
 * run 48088648480: in Linux's system font the row did not wrap; coordinator decision, 8 Dec 2026).
 */
const COMPACT_WIDTH = 820;
async function checkHeaderCompact(browser, lang) {
  const words = HEADER_WORDS[lang], label = `compact menu ${COMPACT_WIDTH}x900 ${lang}`;
  const opened = await openPage(browser, 1366, 900, headerQuery('list', lang), HEADER_PATH, { appFonts: true });
  const { page } = opened;
  const row = page.locator(HEADER_ROW);
  const trigger = row.getByRole('button', { name: words.menu, exact: true });
  const read = () => trigger.evaluate((element) => {
    const box = element.getBoundingClientRect(), hidden = element.querySelector('.standard-visually-hidden');
    return { width: box.width, height: box.height, bottom: box.bottom, title: element.getAttribute('title'), hidden: hidden ? hidden.textContent.trim() : null };
  });
  const compact = (on) => page.waitForFunction((want) => Boolean(document.querySelector('.standard-page-top__row--one .standard-actions-menu__trigger--compact')) === want, on, { timeout: 5000 });
  const wide = await read();
  if (wide.width <= 60 || wide.hidden !== null) throw new Error(`${label}: with room, «${words.menu}» shows its words (${JSON.stringify(wide)})`);
  // Open at full width, then narrow: the menu follows its button to the one row (RV-POL-1).
  await trigger.click();
  const menu = page.getByRole('menu');
  await menu.waitFor();
  await page.setViewportSize({ width: COMPACT_WIDTH, height: 900 });
  await compact(true);
  await page.waitForTimeout(150);
  const small = await read();
  if (Math.abs(small.width - 44) > 1 || Math.abs(small.height - 44) > 1) throw new Error(`${label}: the ⋯ button is ${small.width} × ${small.height}, not 44 × 44`);
  if (small.title !== words.menu || small.hidden !== words.menu) throw new Error(`${label}: the ⋯ button lost its words as name and tooltip (${JSON.stringify(small)})`);
  const top = (await headerBox(menu)).top;
  if (top < small.bottom - 0.5 || top - small.bottom > 12) throw new Error(`${label}: the open menu is not under its button after the row changed (button ends at ${small.bottom}, menu starts at ${top})`);
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'detached' });
  await expectFocus(page, label, (now) => now.trigger, 'Escape returns focus to the ⋯ button');
  await headerOneRow(page, label);
  await headerMenu(page, label, words, row);
  await noSidewaysScroll(page, label);
  await page.setViewportSize({ width: 1366, height: 900 });
  await compact(false);
  const back = await read();
  if (back.width <= 60 || back.hidden !== null) throw new Error(`${label}: the words did not come back at 1366 (${JSON.stringify(back)})`);
  await close(opened, label);
  console.log(`ok ${label}: the row would wrap, so «${words.menu}» is its 44px ⋯ icon with the words as name and tooltip, the header stays one row, an open menu follows its button, Escape returns focus, and the words come back at 1366`);
}

async function checkHeaderPlain(browser, width, height, lang) {
  const words = HEADER_WORDS[lang], phone = width < 768, label = `plain ${width}x${height} ${lang}`;
  const opened = await openPage(browser, width, height, headerQuery('plain', lang), HEADER_PATH);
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

// ---- People (PersonPicker: whose work a board shows) -------------------------------------------------------------------
const PEOPLE_WORDS = {
  ar: { label: 'الموظف', everyone: 'كل من في نطاقي', ninth: 'هند المطيري', search: 'هند' },
  en: { label: 'Salesperson', everyone: 'Everyone in my view', ninth: 'Hind Al-Mutairi', search: 'Hind' },
};
const chosenOn = (page, board) => page.locator(`[data-board="${board}"] [data-chosen]`).getAttribute('data-chosen');

/**
 * L3.2 and P8.3 on a phone: one row of chips per board, «everyone» first and pressed, a long team swiping inside its own
 * row with the page still; a chip filters at once and pressing it again takes the filter off (P8.2). On a computer: a
 * team of four as buttons, all visible, the current one filled and moved by the arrow keys (P4.1, P4.5); a team of
 * eleven as a search picker whose face shows the current choice (P4.5), opening as a list card under it (P4.3) with
 * focus in its search box, and the person just chosen first under the recent choices when it opens again (P4.2).
 */
async function checkPeople(browser, width, height, lang) {
  const phone = width < 768;
  const label = `people ${width}x${height} ${lang}`;
  const words = PEOPLE_WORDS[lang];
  const opened = await openPage(browser, width, height, `?view=people${langQuery(lang)}`);
  const { page } = opened;
  await noSidewaysScroll(page, label);
  if (phone) {
    for (const [board, count] of [['few', 5], ['many', 12]]) {
      const facts = await page.locator(`[data-board="${board}"] [role="group"][aria-label="${words.label}"]`).evaluate((row) => {
        const chips = [...row.querySelectorAll('button')];
        return {
          count: chips.length,
          rows: new Set(chips.map((chip) => Math.round(chip.getBoundingClientRect().top))).size,
          pressed: chips.map((chip) => chip.getAttribute('aria-pressed')),
          first: chips[0]?.textContent?.trim(),
          small: chips.filter((chip) => chip.getBoundingClientRect().height + 0.5 < 44).map((chip) => chip.textContent?.trim()),
          swipes: row.scrollWidth > row.clientWidth + 1 && getComputedStyle(row).overflowX === 'auto',
        };
      });
      if (facts.count !== count) throw new Error(`${label}: ${facts.count} chips on the ${board} board, expected ${count}`);
      if (facts.rows !== 1) throw new Error(`${label}: the ${board} board's chips take ${facts.rows} rows; expected one swiping row (L3.2, P8.3)`);
      if (facts.first !== words.everyone || facts.pressed[0] !== 'true' || facts.pressed.filter((value) => value === 'true').length !== 1) {
        throw new Error(`${label}: the ${board} board starts on «${facts.first}» with ${facts.pressed.join(',')}; expected «${words.everyone}» first and alone pressed`);
      }
      if (facts.small.length) throw new Error(`${label}: chips under 44px: ${facts.small.slice(0, 4).join(', ')}`);
      if (board === 'many' && !facts.swipes) throw new Error(`${label}: eleven people do not swipe inside their own row`);
    }
    const chip = page.locator('[data-board="many"] [role="group"] button', { hasText: words.ninth });
    await chip.scrollIntoViewIfNeeded();
    await chip.click();
    if (await chosenOn(page, 'many') !== 'p9' || await chip.getAttribute('aria-pressed') !== 'true') throw new Error(`${label}: a chip does not filter at once`);
    await chip.click();
    if (await chosenOn(page, 'many') !== 'everyone') throw new Error(`${label}: pressing a pressed chip does not take its filter off (P8.2)`);
    await noSidewaysScroll(page, label);
    await close(opened, label);
    // Opened on the last of eleven, its pressed chip is moved into the row's view, and the page does not scroll (UI-PP-3).
    const last = await openPage(browser, width, height, `?view=people&person=p11${langQuery(lang)}`);
    const shown = await last.page.locator('[data-board="many"] [role="group"]').evaluate((row) => {
      const chip = row.querySelector('[aria-pressed="true"]');
      const box = row.getBoundingClientRect();
      const at = chip?.getBoundingClientRect();
      return { name: chip?.textContent?.trim(), inside: !!at && at.left >= box.left - 1 && at.right <= box.right + 1, pageY: window.scrollY };
    });
    if (!shown.inside || shown.pageY !== 0) throw new Error(`${label}: the pressed chip «${shown.name}» of the last person is not in the row's view (P4.5), or the page scrolled (${shown.pageY})`);
    await close(last, label);
    return;
  }
  const radios = page.locator(`[data-board="few"] [role="radiogroup"][aria-label="${words.label}"] [role="radio"]`);
  if (await radios.count() !== 5) throw new Error(`${label}: ${await radios.count()} buttons for a team of four and everyone, expected 5 (P4.1)`);
  const buttons = await radios.evaluateAll((all) => all.map((button) => ({
    checked: button.getAttribute('aria-checked'),
    ground: getComputedStyle(button).backgroundColor,
    height: button.getBoundingClientRect().height,
    top: Math.round(button.getBoundingClientRect().top),
  })));
  if (buttons[0].checked !== 'true' || buttons[0].ground === buttons[1].ground) throw new Error(`${label}: «${words.everyone}» is not the filled current choice (P4.1, P4.5)`);
  if (buttons.some((button) => button.height + 0.5 < 40)) throw new Error(`${label}: a person's button is under 40px`);
  if (new Set(buttons.map((button) => button.top)).size !== 1) throw new Error(`${label}: four people and everyone do not fit one row at ${width}px`);
  await radios.nth(2).click();
  if (await chosenOn(page, 'few') !== 'p2') throw new Error(`${label}: choosing a person's button does not filter`);
  await page.keyboard.press('ArrowDown');
  if (await chosenOn(page, 'few') !== 'p3' || await radios.nth(3).getAttribute('aria-checked') !== 'true') throw new Error(`${label}: the arrow keys do not move the choice`);
  if (await page.locator('[data-board="many"] [role="radiogroup"]').count()) throw new Error(`${label}: eleven people are drawn as buttons; past 7 they open a picker (P4.2)`);
  const trigger = page.locator('[data-board="many"] .standard-picker-trigger');
  const face = async () => (await page.locator('[data-board="many"] .standard-picker-trigger__value').textContent())?.trim();
  if (await face() !== words.everyone) throw new Error(`${label}: the picker's face shows «${await face()}», expected «${words.everyone}» (P4.5)`);
  const choose = async (query, name) => {
    await trigger.click();
    const search = page.locator('[data-board="many"] [role="combobox"]');
    await search.waitFor({ state: 'visible', timeout: 15000 });
    await expectFocus(page, label, (now) => now.role === 'combobox', 'the picker opens with focus in its search box');
    const card = await page.evaluate(() => {
      const field = document.querySelector('[data-board="many"] .standard-picker-trigger').getBoundingClientRect();
      const panel = document.querySelector('[data-board="many"] .standard-search-picker__panel, .standard-search-picker__panel').getBoundingClientRect();
      return { under: panel.top >= field.bottom - 2, width: panel.width, field: field.width, viewport: window.innerWidth };
    });
    if (card.field > 320.5) throw new Error(`${label}: the person picker's field is ${Math.round(card.field)}px wide; a board's filter is at most 320px`);
    if (!card.under || card.width >= card.viewport - 32) throw new Error(`${label}: the picker does not open as a list card under its field (P4.3): ${JSON.stringify(card)}`);
    if (query) await search.fill(query);
    await page.locator('[data-board="many"] [role="option"]', { hasText: name }).first().click();
    await search.waitFor({ state: 'hidden', timeout: 15000 });
  };
  await choose(words.search, words.ninth);
  if (await chosenOn(page, 'many') !== 'p9' || await face() !== words.ninth) throw new Error(`${label}: choosing in the picker does not filter or show the choice on its face`);
  await expectFocus(page, label, (now) => now.tag === 'button' && now.name.includes(words.ninth), 'focus returns to the picker after a choice');
  await trigger.click();
  const firstGroup = page.locator('[data-board="many"] [role="listbox"] [role="group"]').first();
  await firstGroup.waitFor({ state: 'visible', timeout: 15000 });
  const recent = (await firstGroup.locator('[role="option"]').first().textContent())?.trim();
  if (!recent?.includes(words.ninth)) throw new Error(`${label}: the recent choices do not start with «${words.ninth}» (P4.2): «${recent}»`);
  await page.keyboard.press('Escape');
  await expectFocus(page, label, (now) => now.tag === 'button' && now.name.includes(words.ninth), 'Escape closes the picker and returns focus to it');
  await noSidewaysScroll(page, label);
  await close(opened, label);
}

// ---- Card board (CardBoard: a record's or a section's cards, packed; moved from Property management, 14 Dec 2026) ----
const BOARD_GAP = 24;
const nextFrames = (page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))));

/** As pm-board.mjs measures PM's boards: the columns, each card's box, the space under it and inside it, empty areas. */
function measureBoard(page) {
  return page.evaluate(() => {
    const board = document.querySelector('.standard-card-board');
    const grid = board.querySelector(':scope > .standard-card-board__grid');
    const template = getComputedStyle(grid).gridTemplateColumns;
    const gridBox = grid.getBoundingClientRect();
    const cards = Array.from(grid.children).map((card) => ({ card, name: card.querySelector('h2')?.textContent?.trim() ?? '', box: card.getBoundingClientRect() }));
    const gaps = cards.map((card) => {
      let under = null;
      for (const other of cards) {
        if (other === card) continue;
        const shared = Math.min(card.box.right, other.box.right) - Math.max(card.box.left, other.box.left);
        if (shared > 1 && other.box.top >= card.box.bottom - 0.5 && (!under || other.box.top < under.box.top)) under = other;
      }
      return under ? { from: card.name, to: under.name, gap: under.box.top - card.box.bottom } : null;
    }).filter(Boolean);
    const inside = cards.map(({ card, name, box }) => {
      const style = getComputedStyle(card);
      const end = Math.max(...Array.from(card.children).map((part) => part.getBoundingClientRect().bottom));
      return { name, space: box.bottom - parseFloat(style.borderBottomWidth) - parseFloat(style.paddingBottom) - end };
    });
    const columns = template && template !== 'none' ? template.trim().split(/\s+/).length : 1;
    const empty = [];
    if (columns > 1) {
      for (let y = gridBox.top + 4; y < gridBox.bottom; y += 8) {
        for (let x = gridBox.left + 4; x < gridBox.right; x += 8) {
          if (cards.some(({ box }) => x >= box.left - 20 && x <= box.right + 20 && y >= box.top - 20 && y <= box.bottom + 20)) continue;
          const below = cards.find(({ box }) => box.top > y && x >= box.left && x <= box.right);
          if (below) empty.push(`${Math.round(x - gridBox.left)},${Math.round(y - gridBox.top)} above «${below.name}»`);
        }
      }
    }
    const rows = new Set(cards.map(({ box }) => Math.round(box.top)));
    return {
      boardWidth: board.clientWidth,
      columns,
      packed: grid.hasAttribute('data-board-packed'),
      cards: cards.map(({ name, box }) => ({ name, top: box.top, width: box.width })),
      gridWidth: gridBox.width,
      sideBySide: cards.length - rows.size,
      gaps,
      inside,
      empty,
    };
  });
}

function checkBoardFacts(facts, label, phone) {
  const want = facts.boardWidth >= 900 ? 12 : facts.boardWidth >= 700 ? 6 : 1;
  if (facts.columns !== want) throw new Error(`${label}: a ${facts.boardWidth}px board has ${facts.columns} columns, expected ${want} (12 from 900 px of board, 6 from 700)`);
  if (facts.cards.length !== 6) throw new Error(`${label}: ${facts.cards.length} cards on the board, expected the fixture's 6`);
  facts.cards.forEach((card, index) => {
    const earlier = facts.cards.slice(0, index).find((other) => other.top > card.top + 0.5);
    if (earlier) throw new Error(`${label}: «${card.name}» comes after «${earlier.name}» on the page but starts above it, so the order seen is not the reading order`);
  });
  const padded = facts.inside.find((card) => card.space > BOARD_GAP + 0.5);
  if (padded) throw new Error(`${label}: «${padded.name}» holds ${Math.round(padded.space)} px of empty space under its content; a card is never stretched (UI-BP-1)`);
  if (phone || facts.columns === 1) {
    if (facts.packed) throw new Error(`${label}: a one-column board is packed; it is a plain list`);
    const narrow = facts.cards.find((card) => Math.abs(card.width - facts.gridWidth) > 1);
    if (narrow) throw new Error(`${label}: «${narrow.name}» is ${Math.round(narrow.width)}px on a ${Math.round(facts.gridWidth)}px one-column board`);
    const off = facts.gaps.find((gap) => gap.gap < 15.5 || gap.gap > BOARD_GAP + 0.5);
    if (off) throw new Error(`${label}: ${Math.round(off.gap)} px between «${off.from}» and «${off.to}», expected 16 to ${BOARD_GAP}`);
    return;
  }
  if (!facts.packed) throw new Error(`${label}: a ${facts.columns}-column board is not packed`);
  // On twelve columns the small client card sits beside the wide follow-ups under the full-width next step, whatever the
  // font; on six only medium cards share a row and the packer may stack them by height, so no pair is required there.
  if (facts.columns === 12 && facts.sideBySide < 1) throw new Error(`${label}: no two cards share a row on a 12-column board: ${facts.cards.map((card) => `«${card.name}» ${Math.round(card.top)}`).join(', ')}`);
  const worst = facts.gaps.reduce((most, gap) => (gap.gap > most.gap ? gap : most), { gap: 0 });
  if (worst.gap > BOARD_GAP + 0.5) throw new Error(`${label}: ${Math.round(worst.gap)} px between «${worst.from}» and «${worst.to}» under it, over ${BOARD_GAP} (owner, 8 Dec 2026)`);
  if (facts.empty.length) throw new Error(`${label}: an empty area between cards (${facts.empty.length} points, the first ${facts.empty[0]}) (owner, 8 Dec 2026)`);
}

/**
 * The shared card board: 12 columns from 900 px of board, 6 from 700, a plain one-column list below with 16 to 24 px
 * between cards each the board's width; packed with no card more than 24 px above the one under it, no empty area
 * between cards, no card stretched, cards in reading order; when the follow-ups list grows and shrinks back, the board
 * packs again within the same limits.
 */
async function checkBoard(browser, width, height, lang) {
  const phone = width < 768;
  const label = `board ${width}x${height} ${lang}`;
  const opened = await openPage(browser, width, height, `?view=board${langQuery(lang)}`);
  const { page } = opened;
  await nextFrames(page);
  const first = await measureBoard(page);
  checkBoardFacts(first, label, phone);
  await page.getByRole('button', { name: lang === 'ar' ? 'إضافة سطر' : 'Add a line', exact: true }).click();
  await nextFrames(page);
  const grown = await measureBoard(page);
  checkBoardFacts(grown, `${label} after a list grows`, phone);
  await page.getByRole('button', { name: lang === 'ar' ? 'إخفاء الإضافات' : 'Hide the added', exact: true }).click();
  await nextFrames(page);
  checkBoardFacts(await measureBoard(page), `${label} after it shrinks back`, phone);
  await noSidewaysScroll(page, label);
  await close(opened, label);
  return first;
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED standard controls rendered checks: no installed Chromium or Edge browser found';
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
        await checkRows(browser, width, height, lang);
        // The narrowest phone: a short value stays beside a short name, a wide one still goes under (UI-PCR-1).
        if (width < 768) await checkRows(browser, 320, 700, lang);
        await checkMenu(browser, width, height, lang);
        console.log(`ok menu ${width}x${height} ${lang}: ${width < 768 ? 'a bottom sheet of 44px items' : 'a menu run by arrows, Home, End, Enter, Escape and Tab'}; the greyed item stays with its reason and runs nothing; a row menu is not clipped by its table; a pop-up from an item keeps focus and returns it to the button`);
        await checkList(browser, width, height, lang);
        console.log(`ok list ${width}x${height} ${lang}: title, then ${width < 768 ? 'search over' : 'search opening the line of'} one «تصفية» row (views, separator, quick chips, more filters, the one count, shown only while filtering), a view looks like a chip; no chip offered twice; «مسح الكل» returns to the starting view; search keeps focus${width < 768 ? '; views past three under «المزيد»' : ''}`);
        await checkFigures(browser, width, height, lang);
        console.log(`ok figures ${width}x${height} ${lang}: a compact view switch ${width < 768 ? 'in' : 'on the line of'} the title row, starting on buildings, run by arrows, Home and End; an empty actions menu draws nothing; key-figure boxes ≤ 88px, ${width < 768 ? 'two' : 'four columns'} to a row, text whole; a box counting another list opens it with a chevron; as filters they press, leave the count to a counting box until a chip narrows further (an amount box shows it), never repeat as a chip, and clear with «مسح الكل»; plain boxes are not buttons`);
        const stages = await checkCards(browser, width, height, lang);
        console.log(`ok cards ${width}x${height} ${lang}: an ⓘ beside the title opens its explanation and returns focus; short lists show five ${width < 768 ? 44 : 40}px rows, «عرض المزيد» opens the rest in place, «عرض الكل (n)» opens the full list with the total once; empty cards are one quiet line with their action, a greyed one keeps its reason; the stages are one ${stages}px box, a row per stage with its action, the current one marked, greyed reasons and waits visible, every action label inside its button`);
        const row = await checkLongRow(browser, width, height, lang);
        console.log(`ok long row ${width}x${height} ${lang}: ${row.scroll ? `one sideways ${Math.round(row.height)}px line with the end fade` : 'wraps'}; no sideways page scroll`);
        await checkHeaderList(browser, width, height, lang, 'list');
        await checkHeaderUnit(browser, width, height, lang);
        await checkHeaderHome(browser, width, height, lang);
        await checkHeaderToday(browser, width, height, lang);
        await checkHeaderList(browser, width, height, lang, 'pm');
        await checkHeaderPlain(browser, width, height, lang);
      }
    }
    for (const lang of LANGS) {
      for (const [width, height] of [...SIZES, [320, 700], [1024, 768]]) {
        await checkPeople(browser, width, height, lang);
        console.log(`ok people ${width}x${height} ${lang}: ${width < 768 ? 'one swiping row of chips per board, everyone first and pressed; a chip filters at once and takes its filter off when pressed again' : 'four people as buttons on one row, the current one filled and moved by arrows; eleven as a search picker showing its choice, opening under its field with focus in the search, the last choice first among the recent ones; Escape returns focus'}`);
      }
    }
    for (const lang of LANGS) {
      const columns = [];
      for (const [width, height] of [PHONE, [900, 900], [1024, 768], [1366, 900]]) {
        const facts = await checkBoard(browser, width, height, lang);
        columns.push(facts.columns);
        console.log(`ok board ${width}x${height} ${lang}: ${facts.columns} column${facts.columns === 1 ? '' : 's'} on a ${facts.boardWidth}px board; ${facts.columns === 1 ? 'a plain list, every card the board\'s width, 16 to 24 px apart' : 'packed: no card more than 24 px above the next, no empty area, none stretched, reading order kept'}, also after a list grows and shrinks back`);
      }
      if (columns.join(',') !== '1,6,12,12') throw new Error(`board ${lang}: columns ${columns.join(',')} at the phone, 900, 1024 and 1366, expected 1,6,12,12`);
    }
    for (const lang of LANGS) await checkComputerViews(browser, lang);
    for (const lang of LANGS) await checkHeaderCompact(browser, lang);
    if (outside.length) throw new Error(`controls and header previews: requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
    console.log('ok controls and header previews: no request to another origin, /api or /rest');
    console.log('Standard controls rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(`FAIL standard controls rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
