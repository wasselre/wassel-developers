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
 *   - the page reads title, search, the one «تصفية» row, then the list; the row holds the views, a separator, the quick
 *     chips, «المزيد من التصفية» and the only result count, and a view looks like a quick chip;
 *   - a pressed chip is not offered again as a removable chip; the count follows every change;
 *   - with a view and a chip on, «مسح الكل» (a secondary button) clears both and returns to the starting view;
 *   - the sheet's filter shows in the row with its remove button; the no-results message clears filters, not the view;
 *   - typing in the search keeps focus in the box, whose own border shows focus with no outer ring;
 *   - phone: the views beyond three are under «المزيد»; the row wraps to at most three lines, and a longer row becomes
 *     one sideways line with a fade only while something is hidden, while «مسح الكل» and the count keep a line of
 *     their own under it and stay in view; on a computer the long row wraps and the count closes it;
 *   - no sideways scroll, and no request leaves the preview.
 * The phone size is DESIGN_PHONE_SIZE (default 390x844; for example 360x740 for a small phone). Exits 1 on failure.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const previewPath = '/design-standard-controls-preview.html';
const previewSource = '/src/dev/screens/standardcontrols/controlsPreview.tsx';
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
  ar: { row: 'تصفية', search: 'بحث في الوحدات', all: 'الكل', late: 'متأخرة', due: 'مستحقة', ended: 'منتهية', more: 'المزيد', visit: 'لديه زيارة', moreFilters: 'المزيد من التصفية', owner: 'المالك: مالك تجريبي', clearAll: 'مسح الكل', clearFilters: 'مسح عوامل التصفية', results: 'النتائج:', show: 'عرض النتائج', term: 'وحدة 10', remove: (name) => `إزالة تصفية ${name}` },
  en: { row: 'Filter', search: 'Search the units', all: 'All', late: 'Late', due: 'Due', ended: 'Ended', more: 'More', visit: 'Has a visit', moreFilters: 'More filters', owner: 'Owner: Sample owner', clearAll: 'Clear all', clearFilters: 'Clear filters', results: 'Results:', show: 'Show results', term: 'Unit 10', remove: (name) => `Remove ${name} filter` },
};

async function countMatches(page, label) {
  const state = await page.evaluate(() => ({
    counts: [...document.querySelectorAll('.standard-list-controls__count')].map((element) => element.textContent?.replace(/\s+/g, ' ').trim()),
    rows: Number(document.querySelector('[data-rows]')?.getAttribute('data-rows')),
  }));
  if (state.counts.length !== 1) throw new Error(`${label}: one result count expected, found ${state.counts.length}`);
  if (!state.counts[0]?.endsWith(` ${state.rows}`)) throw new Error(`${label}: the count says «${state.counts[0]}» but the list shows ${state.rows}`);
  return state.rows;
}

async function checkListLayout(page, label, words, width) {
  const layout = await page.evaluate(() => {
    const top = (element) => element?.getBoundingClientRect().top ?? null;
    const row = document.querySelector('.standard-list-controls__filters');
    const parts = row ? [...row.querySelectorAll(':scope > *, :scope > [class$="__views"] > *, :scope > [class$="__quick"] > *, :scope > [class$="__active"] > *')]
      .filter((element) => getComputedStyle(element).display !== 'contents')
      .map((element) => ({ className: element.className.toString(), top: element.getBoundingClientRect().top, height: element.getBoundingClientRect().height })) : [];
    const view = document.querySelector('.standard-list-controls__view');
    const chip = document.querySelector('.standard-filter-chip');
    const look = (element) => element && (() => {
      const style = getComputedStyle(element);
      return { height: element.getBoundingClientRect().height, radius: style.borderTopLeftRadius, border: style.borderTopColor, font: style.fontSize };
    })();
    return {
      rows: document.querySelectorAll('.standard-list-controls__filters').length,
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
      countBelow: (() => {
        const summary = document.querySelector('.standard-list-controls__summary');
        return !!summary?.querySelector('.standard-list-controls__count') && summary.getBoundingClientRect().top >= (row?.getBoundingClientRect().bottom ?? Infinity) - 1;
      })(),
      view: look(view),
      chip: look(chip),
      parts,
      scroll: !!row?.classList.contains('standard-list-controls__filters--scroll'),
      overflow: !!document.querySelector('.standard-list-controls__filters-mask--overflow'),
      rowHeight: row?.getBoundingClientRect().height,
    };
  });
  if (layout.rows !== 1) throw new Error(`${label}: one filter row expected, found ${layout.rows}`);
  const [h1, search, row, list] = layout.order;
  if (!(h1 < search && search < row && row < list)) throw new Error(`${label}: the page should read title, search, filter row, list; tops ${JSON.stringify(layout.order)}`);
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
  // One line: every part's middle on the same height (the label, separator and count are shorter than a chip).
  const lines = new Set(layout.parts.map((part) => Math.round((part.top + part.height / 2) / 4))).size;
  if (width >= 768 && lines !== 1) throw new Error(`${label}: at ${width}px the row should take one line, it takes ${lines}: ${JSON.stringify(layout.parts.map((part) => [part.className.split(' ')[0], Math.round(part.top)]))}`);
  if (width < 768 && layout.rowHeight > 3 * 44 + 2 * 8 + 2) throw new Error(`${label}: the phone row takes more than three lines (${layout.rowHeight}px)`);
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

async function checkListBehaviour(page, label, words, phone) {
  const total = await countMatches(page, label);
  if (total !== 24) throw new Error(`${label}: 24 units expected at start, ${total}`);
  if (await page.getByRole('button', { name: words.clearAll, exact: true }).count()) throw new Error(`${label}: «${words.clearAll}» should not show with nothing on`);

  // A quick chip: pressed, counted, never repeated as a removable chip.
  const visit = page.locator('.standard-filter-chip', { hasText: words.visit });
  await visit.click();
  if (await visit.getAttribute('aria-pressed') !== 'true') throw new Error(`${label}: the quick chip should be pressed`);
  if (await page.getByRole('button', { name: words.remove(words.visit) }).count()) throw new Error(`${label}: a pressed chip must not be offered again as a removable chip (rule 12)`);
  if (await countMatches(page, label) !== 8) throw new Error(`${label}: «${words.visit}» should leave 8 units`);
  if (await page.getByRole('button', { name: words.clearAll, exact: true }).count()) throw new Error(`${label}: «${words.clearAll}» shows from two filters, not one`);

  // A view and a chip: «مسح الكل» clears both and returns to the starting view.
  await page.locator('.standard-list-controls__view', { hasText: words.late }).first().click();
  if (await viewPressed(page, words.late) !== 'true') throw new Error(`${label}: the view «${words.late}» should be on`);
  if (await countMatches(page, label) !== 2) throw new Error(`${label}: «${words.late}» and «${words.visit}» should leave 2 units`);
  const clearAll = page.getByRole('button', { name: words.clearAll, exact: true });
  if (await clearAll.count() !== 1) throw new Error(`${label}: «${words.clearAll}» should show with a view and a chip on`);
  const tone = await clearAll.getAttribute('class');
  if (!/standard-button--secondary/.test(tone ?? '')) throw new Error(`${label}: «${words.clearAll}» should be a secondary button (${tone})`);
  if (phone) await shownWhole(page, label, ['.standard-list-controls__count', '.standard-list-controls__clear-all']);
  await clearAll.click();
  if (await viewPressed(page, words.all) !== 'true') throw new Error(`${label}: «${words.clearAll}» should return to «${words.all}»`);
  if (await visit.getAttribute('aria-pressed') !== 'false') throw new Error(`${label}: «${words.clearAll}» should release the chip`);
  if (await countMatches(page, label) !== 24 || await clearAll.count()) throw new Error(`${label}: after «${words.clearAll}» all 24 units and no «${words.clearAll}»`);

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
  if (await countMatches(page, label) !== 12) throw new Error(`${label}: the owner filter should leave 12 units`);
  await remove.click();
  if (await countMatches(page, label) !== 24) throw new Error(`${label}: removing the owner filter should bring back 24 units`);

  // Search keeps focus while typing; the box's own border shows focus, with no outer ring.
  const search = page.getByRole('searchbox', { name: words.search });
  await search.click();
  for (const character of words.term) {
    await page.keyboard.type(character);
    const still = await search.evaluate((element) => document.activeElement === element);
    if (!still) throw new Error(`${label}: typing «${character}» moved focus out of the search box`);
  }
  if (await search.inputValue() !== words.term) throw new Error(`${label}: the search box holds «${await search.inputValue()}»`);
  if (await countMatches(page, label) !== 9) throw new Error(`${label}: «${words.term}» should match 9 units`);
  const ring = await search.evaluate((element) => {
    const box = element.closest('.standard-field__box');
    const style = getComputedStyle(box);
    return { border: style.borderTopColor, outline: style.outlineStyle === 'none' || style.outlineWidth === '0px', inputOutline: getComputedStyle(element).outlineStyle };
  });
  if (ring.border !== COPPER || !ring.outline) throw new Error(`${label}: the focused search box should show a copper border and no outer ring: ${JSON.stringify(ring)}`);

  // No results: the message clears the filters and the search, never the view.
  await page.locator('.standard-list-controls__view', { hasText: words.due }).first().click();
  await search.fill('zzz');
  const empty = page.locator('.standard-list-controls__empty');
  await empty.waitFor({ state: 'visible' });
  await empty.getByRole('button', { name: words.clearFilters }).click();
  if (await search.inputValue() !== '' || await viewPressed(page, words.due) !== 'true') throw new Error(`${label}: the no-results button clears the search and keeps the view`);
  if (await countMatches(page, label) !== 5) throw new Error(`${label}: «${words.due}» alone should leave 5 units`);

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
    await shownWhole(page, label, ['.standard-list-controls__count']);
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
        await checkMenu(browser, width, height, lang);
        console.log(`ok menu ${width}x${height} ${lang}: ${width < 768 ? 'a bottom sheet of 44px items' : 'a menu run by arrows, Home, End, Enter, Escape and Tab'}; the greyed item stays with its reason and runs nothing; a row menu is not clipped by its table; a pop-up from an item keeps focus and returns it to the button`);
        await checkList(browser, width, height, lang);
        console.log(`ok list ${width}x${height} ${lang}: title, search, one «تصفية» row (views, separator, quick chips, more filters, the one count), a view looks like a chip; no chip offered twice; «مسح الكل» returns to the starting view; search keeps focus${width < 768 ? '; views past three under «المزيد»' : ''}`);
        const row = await checkLongRow(browser, width, height, lang);
        console.log(`ok long row ${width}x${height} ${lang}: ${row.scroll ? `one sideways ${Math.round(row.height)}px line with the end fade` : 'wraps'}; no sideways page scroll`);
      }
    }
    if (outside.length) throw new Error(`controls preview: requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
    console.log('ok controls preview: no request to another origin, /api or /rest');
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
