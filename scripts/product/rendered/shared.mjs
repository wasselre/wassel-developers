#!/usr/bin/env node
/**
 * Rendered check of the standard pieces several screens share, inside a Sales/Finance workspace wrapper (.app-sales),
 * on design-standard-shared-preview.html. Starts its own Vite on a free port bound to 127.0.0.1 (or uses
 * DESIGN_PREVIEW_URL) and checks, in Arabic and English:
 *   - every standard input, text area and list search inside .app-sales is 16 px (no iOS focus zoom), on a phone and
 *     1366×900, while a legacy .app-sales input and select keep their 13 px look exactly;
 *   - on a phone, a disabled main button's reason in the fixed phone bottom bar (StandardFrame's, and a screen's own
 *     bar with its 72 px spacer, as ManualClientPage draws it) sits above the button, inside the bar and fully inside
 *     the viewport, nothing is drawn over it, the bar does not overlap the menu, and the end of the form scrolls clear
 *     of the bar; without a reason the bar stays 72 px;
 *   - Overlay size="wide": a centred card up to 1080 px on a computer, full-screen on a phone; focus stays inside on
 *     Tab and Shift+Tab, Escape closes it and focus returns to its opener;
 *   - a full-screen window on a phone: nothing in it is cut, its last box is reached with the wheel and, focused, stands
 *     clear of the buttons (also at 360x560, what a keyboard leaves); its next step starts at the top; a window that
 *     scrolls its own list keeps that as its only scrolling area;
 *   - Overlay suspend: an old Modal opened from inside an Overlay is drawn on top while the Overlay is hidden, Tab
 *     and the first Escape belong to the old dialog, then the Overlay shows again with focus back on the opener;
 *   - Overlay danger main action: focus starts on the reason box, never on the danger button, which runs only once
 *     a reason is written;
 *   - DatePicker past mode (past, and max = today): today, yesterday, two days ago, a week ago and the past seven
 *     days; DateTimePicker defaultTime="19:00": a picked day shows 7 PM chosen and in view, and confirming saves it;
 *   - SearchPicker autoOpen: a find-a-client pop-up opens with focus in the search box, and typing then Enter
 *     chooses the client;
 *   - DataList: a row with nothing to open is plain content with no «فتح …» button, and its row actions still work;
 *     a list with onOpen still opens;
 *   - no request leaves the preview.
 * The phone size is DESIGN_PHONE_SIZE (default 390x844; for example 360x740 for a small phone).
 * Exits 1 on failure.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const previewPath = '/design-standard-shared-preview.html';
const previewSource = '/src/dev/screens/shared/sharedPreview.tsx';
const PHONE = (() => {
  const setting = process.env.DESIGN_PHONE_SIZE?.trim() || '390x844';
  const match = /^(\d{3})x(\d{3,4})$/.exec(setting);
  if (!match || Number(match[1]) > 767) throw new Error(`DESIGN_PHONE_SIZE must be a phone size such as 360x740, not ${JSON.stringify(setting)}`);
  return [Number(match[1]), Number(match[2])];
})();
const SIZES = [PHONE, [1366, 900]];
const LANGS = ['ar', 'en'];
const PHONE_ACTION_HEIGHT = 72;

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
    if (!await servesPreview(`${origin}${previewPath}`)) throw new Error('DESIGN_PREVIEW_URL does not serve the shared preview');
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
    throw new Error('Vite did not serve the shared preview within 30 seconds');
  } catch (error) {
    child.kill('SIGTERM');
    throw error;
  }
}

const outside = [];
let origin = '';

async function openPage(browser, width, height, query) {
  // Reduced motion and the optional CPU throttle (DESIGN_CPU_THROTTLE); every measurement waits until nothing moves.
  const { context, page } = await openSteadyPage(browser, { viewport: { width, height } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    const target = new URL(request.url());
    if (!['http:', 'https:'].includes(target.protocol)) return;
    if (target.origin !== origin || target.pathname.startsWith('/api/') || target.pathname.startsWith('/rest/')) outside.push(request.url());
  });
  await page.goto(`${origin}${previewPath}${query}`, { waitUntil: 'networkidle' });
  // The first load of a view runs its modules for the first time; at DESIGN_CPU_THROTTLE=6 on a busy machine that took
  // over 15 s (the list view). The wait is still on the page's own readiness, with room for a slow machine.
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

// ---- Fix 2: standard inputs inside .app-sales are 16 px; the legacy Sales inputs look as before -------------------
const LEGACY_LOOK = {
  fontSize: '13px',
  paddingTop: '10px',
  paddingInlineStart: '12px',
  borderTopColor: 'rgb(232, 217, 192)',
  borderTopWidth: '1px',
  borderTopLeftRadius: '9px',
  backgroundColor: 'rgb(255, 255, 255)',
};

async function checkFields(browser, width, height, lang) {
  const label = `fields ${width}x${height} ${lang}`;
  const opened = await openPage(browser, width, height, `?view=fields${langQuery(lang)}`);
  const { page } = opened;
  const fields = await page.evaluate(() => {
    const wrapper = document.querySelector('.app-sales');
    if (!wrapper) return null;
    const standard = [...wrapper.querySelectorAll('input, textarea, select')]
      .filter((element) => element.closest('[class^="standard-"], [class*=" standard-"]'))
      .filter((element) => element.getAttribute('type') !== 'checkbox' && element.getAttribute('type') !== 'hidden')
      .map((element) => ({
        what: `${element.tagName.toLowerCase()} ${element.getAttribute('aria-label') || element.closest('.standard-field')?.querySelector('label')?.textContent?.trim() || element.className}`,
        fontSize: getComputedStyle(element).fontSize,
      }));
    const look = (element) => {
      if (!element) return null;
      const style = getComputedStyle(element);
      return {
        fontSize: style.fontSize,
        paddingTop: style.paddingTop,
        paddingInlineStart: style.paddingInlineStart,
        borderTopColor: style.borderTopColor,
        borderTopWidth: style.borderTopWidth,
        borderTopLeftRadius: style.borderTopLeftRadius,
        backgroundColor: style.backgroundColor,
      };
    };
    return {
      standard,
      legacyInput: look(wrapper.querySelector('[data-legacy-input]')),
      legacySelect: look(wrapper.querySelector('[data-legacy-select]')),
    };
  });
  if (!fields) throw new Error(`${label}: no .app-sales wrapper`);
  const textInputs = fields.standard.filter((field) => field.what.startsWith('input') || field.what.startsWith('textarea'));
  if (textInputs.length < 6) throw new Error(`${label}: expected at least 6 standard inputs inside .app-sales, found ${textInputs.length}`);
  const small = fields.standard.filter((field) => field.fontSize !== '16px');
  if (small.length) throw new Error(`${label}: standard input font-size inside .app-sales ${small.map((field) => `${field.what} ${field.fontSize}`).join(', ')} (expected 16px)`);
  for (const [name, look] of [['legacy input', fields.legacyInput], ['legacy select', fields.legacySelect]]) {
    if (!look) throw new Error(`${label}: ${name} missing`);
    const changed = Object.entries(LEGACY_LOOK).filter(([key, value]) => look[key] !== value);
    if (changed.length) throw new Error(`${label}: ${name} changed: ${changed.map(([key, value]) => `${key} ${look[key]} (was ${value})`).join(', ')}`);
  }
  if (width === PHONE[0]) {
    // iOS zooms the page when a box under 16 px gets focus; focus each standard text box and check its size holds.
    for (const box of await page.locator('.app-sales .standard-field input, .app-sales .standard-field textarea, .app-sales .standard-list-controls input').all()) {
      await box.focus();
      const size = await box.evaluate((element) => getComputedStyle(element).fontSize);
      if (size !== '16px') throw new Error(`${label}: a focused standard box is ${size}`);
    }
  }
  await noSidewaysScroll(page, label);
  await close(opened, label);
  return textInputs.length;
}

// ---- Fix 3: a disabled reason in the fixed phone bottom bar sits inside the bar and the viewport -------------------
async function measureBar(page) {
  return page.evaluate(() => {
    const rect = (element) => {
      if (!element) return null;
      const box = element.getBoundingClientRect();
      return { top: box.top, bottom: box.bottom, left: box.left, right: box.right, height: box.height, width: box.width };
    };
    const bar = document.querySelector('.standard-frame__phone-action');
    const reason = bar?.querySelector('.standard-button__reason');
    const button = bar?.querySelector('button[data-tone="main"]');
    let covered = null;
    if (reason) {
      const box = reason.getBoundingClientRect();
      for (const [x, y] of [[box.left + 2, box.top + box.height / 2], [box.left + box.width / 2, box.top + box.height / 2], [box.right - 2, box.top + box.height / 2]]) {
        const hit = document.elementFromPoint(x, y);
        if (!hit || !(reason === hit || reason.contains(hit))) {
          covered = hit ? `${hit.tagName.toLowerCase()}.${hit.className}` : 'nothing';
          break;
        }
      }
    }
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      bar: rect(bar),
      bottom: rect(document.querySelector('.standard-frame__bottom')),
      reason: rect(reason),
      reasonText: reason?.textContent?.trim() ?? '',
      button: rect(button),
      menu: rect(document.querySelector('.standard-frame__bottom .standard-phone-menu')),
      spacer: rect(document.querySelector('[data-spacer]')),
      extra: getComputedStyle(document.documentElement).getPropertyValue('--standard-phone-action-extra').trim(),
      covered,
    };
  });
}

const EPSILON = 0.5;
const inside = (inner, outer) => inner.top >= outer.top - EPSILON && inner.bottom <= outer.bottom + EPSILON
  && inner.left >= outer.left - EPSILON && inner.right <= outer.right + EPSILON;

async function checkBar(browser, view, lang) {
  const label = `${view} ${PHONE.join('x')} ${lang}`;
  const opened = await openPage(browser, PHONE[0], PHONE[1], `?view=${view}${langQuery(lang)}`);
  const { page } = opened;
  const measured = await measureBar(page);
  const screen = { top: 0, left: 0, bottom: measured.viewport.height, right: measured.viewport.width };
  if (!measured.bar || !measured.button) throw new Error(`${label}: no main button in the fixed phone bar`);
  if (!measured.reason || !measured.reasonText) throw new Error(`${label}: the disabled reason is not inside the phone bar`);
  if (!inside(measured.reason, screen)) throw new Error(`${label}: reason line ${JSON.stringify(measured.reason)} runs off the ${screen.right}x${screen.bottom} screen`);
  if (!inside(measured.reason, measured.bar)) throw new Error(`${label}: reason line ${JSON.stringify(measured.reason)} is outside the bar ${JSON.stringify(measured.bar)}`);
  if (!inside(measured.button, screen)) throw new Error(`${label}: main button ${JSON.stringify(measured.button)} runs off the screen`);
  if (measured.reason.bottom > measured.button.top + EPSILON) throw new Error(`${label}: reason line is not above the button (reason bottom ${measured.reason.bottom}, button top ${measured.button.top})`);
  if (measured.covered) throw new Error(`${label}: something is drawn over the reason line: ${measured.covered}`);
  if (measured.bar.height <= PHONE_ACTION_HEIGHT) throw new Error(`${label}: the bar did not grow for its reason (${measured.bar.height}px)`);
  const extra = Number.parseFloat(measured.extra);
  if (!(Math.abs(extra - (Math.ceil(measured.bar.height) - PHONE_ACTION_HEIGHT)) <= 1)) {
    throw new Error(`${label}: --standard-phone-action-extra is ${measured.extra || 'unset'} for a ${measured.bar.height}px bar`);
  }
  if (measured.menu && measured.menu.top < measured.bar.bottom - EPSILON) throw new Error(`${label}: the bar ${JSON.stringify(measured.bar)} overlaps the menu ${JSON.stringify(measured.menu)}`);
  if (view === 'frame' && !measured.menu) throw new Error(`${label}: StandardFrame drew no phone menu`);
  if (measured.spacer && Math.abs(measured.spacer.height - (PHONE_ACTION_HEIGHT + extra)) > 1) {
    throw new Error(`${label}: the screen's spacer is ${measured.spacer.height}px for a ${measured.bar.height}px bar`);
  }

  // The end of the form scrolls clear of the bar: nothing the person must read or type into hides under it.
  await page.evaluate(() => window.scrollTo(0, document.scrollingElement.scrollHeight));
  await settle(page, `${label} scrolled`);
  const end = await page.evaluate(() => {
    const last = document.querySelector('[data-last-content]')?.getBoundingClientRect();
    const notes = [...document.querySelectorAll('.standard-field textarea')].pop()?.getBoundingClientRect();
    const bottom = document.querySelector('.standard-frame__bottom')?.getBoundingClientRect();
    return { last: last?.bottom ?? null, notes: notes?.bottom ?? null, barTop: bottom?.top ?? null };
  });
  if (end.last === null || end.barTop === null) throw new Error(`${label}: no last line or bar to compare`);
  if (end.last > end.barTop + EPSILON || (end.notes ?? 0) > end.barTop + EPSILON) {
    throw new Error(`${label}: scrolled to the end, the form's end (${end.last}) is under the bar (top ${end.barTop})`);
  }
  await noSidewaysScroll(page, label);
  await close(opened, label);

  // Without a reason the bar keeps its 72 px and publishes no growth.
  const plain = await openPage(browser, PHONE[0], PHONE[1], `?view=${view}&reason=none${langQuery(lang)}`);
  const unchanged = await measureBar(plain.page);
  if (!unchanged.bar || Math.abs(unchanged.bar.height - PHONE_ACTION_HEIGHT) > EPSILON) throw new Error(`${label} no reason: bar is ${unchanged.bar?.height}px, expected ${PHONE_ACTION_HEIGHT}`);
  if (unchanged.reason) throw new Error(`${label} no reason: a reason line is drawn`);
  if (unchanged.extra) throw new Error(`${label} no reason: --standard-phone-action-extra is ${unchanged.extra}`);
  if (unchanged.spacer && Math.abs(unchanged.spacer.height - PHONE_ACTION_HEIGHT) > EPSILON) throw new Error(`${label} no reason: spacer is ${unchanged.spacer.height}px`);
  await close(plain, `${label} no reason`);
  return { bar: measured.bar.height, reason: measured.reason };
}

// ---- Batch 2: Overlay size, suspend and danger; DatePicker past mode; defaultTime; autoOpen -----------------------
const T = {
  ar: { yesterday: 'أمس', tomorrow: 'غداً', past: ['اليوم', 'أمس', 'قبل يومين', 'قبل أسبوع'], pastStrip: 'الأيام السبعة الماضية', confirm: 'تأكيد الموعد', client: 'عميل تجريبي 7' },
  en: { yesterday: 'Yesterday', tomorrow: 'Tomorrow', past: ['Today', 'Yesterday', 'Two days ago', 'A week ago'], pastStrip: 'Past seven days', confirm: 'Confirm appointment', client: 'Sample client 7' },
};

const activeInfo = (page) => page.evaluate(() => {
  const active = document.activeElement;
  return {
    inOverlay: Boolean(active && active.closest('.standard-overlay')),
    tag: active?.tagName.toLowerCase() ?? '',
    role: active?.getAttribute('role') ?? '',
    tone: active?.getAttribute('data-tone') ?? '',
    data: active ? Object.keys(active.dataset).join(',') : '',
  };
});

async function waitFor(check, message, timeout = 5000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    if (await check()) return;
    if (Date.now() > deadline) throw new Error(message);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function tabStaysInside(page, label) {
  const count = await page.locator('.standard-overlay__surface').evaluate((surface) => surface.querySelectorAll('button, input, textarea, select, a[href]').length);
  for (const key of ['Tab', 'Shift+Tab']) {
    for (let index = 0; index <= count + 1; index += 1) {
      await page.keyboard.press(key);
      const active = await activeInfo(page);
      if (!active.inOverlay) throw new Error(`${label}: ${key} took focus out of the overlay (${active.tag})`);
    }
  }
}

async function checkWide(browser, width, height, lang) {
  const label = `wide ${width}x${height} ${lang}`;
  const opened = await openPage(browser, width, height, `?view=wide${langQuery(lang)}`);
  const { page } = opened;
  const box = await page.locator('.standard-overlay__surface').evaluate((surface) => {
    const rect = surface.getBoundingClientRect();
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height, className: surface.className };
  });
  if (width < 768) {
    if (!box.className.includes('--full-screen')) throw new Error(`${label}: a wide overlay on a phone is ${box.className}, not full-screen`);
    if (Math.abs(box.left) > 1 || Math.abs(box.top) > 1 || Math.abs(box.width - width) > 1 || Math.abs(box.height - height) > 1) {
      throw new Error(`${label}: full-screen overlay is ${JSON.stringify(box)} on a ${width}x${height} screen`);
    }
  } else {
    const expected = Math.min(1080, width - 48);
    if (!box.className.includes('--wide')) throw new Error(`${label}: no wide surface class (${box.className})`);
    if (Math.abs(box.width - expected) > 1) throw new Error(`${label}: wide card is ${box.width}px, expected ${expected}`);
    if (Math.abs(box.left - (width - box.width) / 2) > 1 || box.top < 0 || box.top + box.height > height) {
      throw new Error(`${label}: wide card is not centred inside the screen ${JSON.stringify(box)}`);
    }
  }
  if (!(await activeInfo(page)).inOverlay) throw new Error(`${label}: focus did not start inside the overlay`);
  await tabStaysInside(page, label);
  await noSidewaysScroll(page, label);
  await page.keyboard.press('Escape');
  await waitFor(async () => !(await page.locator('.standard-overlay').count()), `${label}: Escape did not close the overlay`);
  await page.locator('[data-open-wide]').click();
  await page.locator('.standard-overlay__surface').waitFor({ state: 'visible' });
  await settle(page, `${label} reopened`);
  await page.keyboard.press('Escape');
  await waitFor(async () => (await activeInfo(page)).data.includes('openWide'), `${label}: focus did not return to the button that opened it`);
  await close(opened, label);
  return box.width;
}

/** What a window cannot be scrolled to, and how many boxes of it scroll. */
const windowScroll = (page) => page.locator('.standard-overlay__surface').evaluate((surface) => {
  const boxes = [...surface.querySelectorAll('.standard-overlay__body, .standard-overlay__original, [data-own-list]')].map((box) => ({ scrolls: /auto|scroll/.test(getComputedStyle(box).overflowY), more: box.scrollHeight - box.clientHeight }));
  return { cut: Math.max(0, ...boxes.filter((box) => !box.scrolls).map((box) => box.more)), scrolling: boxes.filter((box) => box.scrolls && box.more > 0).length };
});

async function checkLong(browser, width, height, lang) {
  const label = `long ${width}x${height} ${lang}`;
  const opened = await openPage(browser, width, height, `?view=long${langQuery(lang)}`);
  const { page } = opened;
  const before = await windowScroll(page);
  if (before.cut > 1) throw new Error(`${label}: ${before.cut}px of the window cannot be scrolled to`);
  if (before.scrolling !== 1) throw new Error(`${label}: ${before.scrolling} scrolling areas, expected one`);
  const surface = await page.locator('.standard-overlay__surface').boundingBox();
  const lastBox = page.locator('[data-step] input').last();
  const place = () => lastBox.evaluate((input) => {
    const at = input.getBoundingClientRect(), bar = [...document.querySelectorAll('.standard-overlay__actions')].find((one) => one.offsetHeight > 0).getBoundingClientRect();
    return at.top >= 0 && at.bottom <= bar.top + 1 && document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2) === input;
  });
  if (await place()) throw new Error(`${label}: the sample window is not longer than the screen`);
  // As a person does it: the wheel over the window, never a script's own scrolling.
  await page.mouse.move(surface.x + surface.width / 2, surface.y + surface.height / 2);
  for (let turn = 0; turn < 12 && !await place(); turn += 1) { await page.mouse.wheel(0, 400); await settle(page, label); }
  if (!await place()) throw new Error(`${label}: the last box cannot be scrolled to`);
  await lastBox.focus();
  if (!await place()) throw new Error(`${label}: the focused last box is under the buttons`);
  await page.locator('.standard-overlay__actions button').first().click();
  await page.locator('[data-step="2"]').waitFor();
  await settle(page, label);
  const top = await page.locator('[data-step="2"] input').first().evaluate((input) => input.getBoundingClientRect().top - document.querySelector('.standard-overlay__body').getBoundingClientRect().top);
  if (top < 0) throw new Error(`${label}: the next step does not start at its top (${top}px)`);
  await close(opened, label);

  const ownOpened = await openPage(browser, width, height, `?view=long&own=1${langQuery(lang)}`);
  const own = await windowScroll(ownOpened.page);
  if (own.cut > 1 || own.scrolling !== 1) throw new Error(`${label}: a window with its own list: ${JSON.stringify(own)}, expected one scrolling area and nothing cut`);
  await close(ownOpened, label);
}

async function checkStack(browser, width, height, lang) {
  const label = `stack ${width}x${height} ${lang}`;
  const opened = await openPage(browser, width, height, `?view=stack${langQuery(lang)}`);
  const { page } = opened;
  await page.locator('[data-open-old]').click();
  await page.locator('[data-old-dialog]').waitFor({ state: 'visible' });
  await settle(page, `${label} old dialog`);
  const shown = await page.evaluate(() => {
    const overlay = document.querySelector('.standard-overlay');
    const old = document.querySelector('[data-old-dialog]');
    const box = old.closest('.modal-box').getBoundingClientRect();
    const points = [[box.left + 8, box.top + 8], [box.left + box.width / 2, box.top + box.height / 2], [box.right - 8, box.bottom - 8]];
    const covered = points.find(([x, y]) => {
      const hit = document.elementFromPoint(x, y);
      return !hit || !old.closest('.modal-box').contains(hit);
    });
    return { visibility: overlay && getComputedStyle(overlay).visibility, ariaHidden: overlay?.getAttribute('aria-hidden'), covered: covered ? document.elementFromPoint(...covered)?.className : null };
  });
  if (shown.visibility !== 'hidden' || shown.ariaHidden !== 'true') throw new Error(`${label}: the suspended overlay is ${shown.visibility}, aria-hidden ${shown.ariaHidden}`);
  if (shown.covered !== null) throw new Error(`${label}: the old dialog is not on top: ${shown.covered} is drawn over it`);
  for (let index = 0; index < 4; index += 1) {
    await page.keyboard.press('Tab');
    if ((await activeInfo(page)).inOverlay) throw new Error(`${label}: Tab moved focus into the suspended overlay`);
  }
  await page.keyboard.press('Escape');
  await waitFor(async () => !(await page.locator('[data-old-dialog]').count()), `${label}: Escape did not close the old dialog`);
  await settle(page, `${label} resumed`);
  const resumed = await page.evaluate(() => getComputedStyle(document.querySelector('.standard-overlay')).visibility);
  if (resumed !== 'visible') throw new Error(`${label}: the first Escape closed the overlay too, or it stayed hidden (${resumed})`);
  await waitFor(async () => (await activeInfo(page)).data.includes('openOld'), `${label}: focus did not come back to the button inside the overlay`);
  await page.keyboard.press('Escape');
  await waitFor(async () => !(await page.locator('.standard-overlay').count()), `${label}: the second Escape did not close the overlay`);
  await close(opened, label);
}

async function checkDanger(browser, width, height, lang) {
  const label = `danger ${width}x${height} ${lang}`;
  const opened = await openPage(browser, width, height, `?view=danger${langQuery(lang)}`);
  const { page } = opened;
  const start = await activeInfo(page);
  if (start.tag !== 'textarea') throw new Error(`${label}: focus started on ${start.tag} ${start.tone}, not the reason box`);
  const danger = page.locator('.standard-overlay__actions button[data-tone="danger"]');
  if (await danger.count() !== 1) throw new Error(`${label}: expected one danger main action, found ${await danger.count()}`);
  if (!(await danger.isDisabled())) throw new Error(`${label}: the danger action runs before a reason is written`);
  await page.keyboard.type(lang === 'ar' ? 'انتهى العمل مبكراً' : 'Work finished early');
  await page.keyboard.press('Enter');
  if (await page.locator('[data-ended]').count()) throw new Error(`${label}: Enter in the reason box ran the danger action`);
  if (await danger.isDisabled()) throw new Error(`${label}: the danger action stays off after a reason`);
  await danger.click();
  await waitFor(async () => (await page.locator('[data-ended]').count()) === 1, `${label}: the danger action did not run`);
  await close(opened, label);
}

const riyadhDay = (page, back) => page.evaluate((days) => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date());
  const date = new Date(`${today}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}, back);

async function openPicker(page, name, label) {
  await page.locator(`[data-picker="${name}"] [data-picker-trigger]`).click();
  await page.locator('.standard-date-choices').first().waitFor({ state: 'visible' });
  await settle(page, `${label} ${name} open`);
}

async function quickLabels(page) {
  return page.locator('.standard-date-choices__quick button').evaluateAll((buttons) => buttons.map((button) => button.textContent.trim()));
}

async function checkDates(browser, width, height, lang) {
  const label = `dates ${width}x${height} ${lang}`;
  const t = T[lang];
  const opened = await openPage(browser, width, height, `?view=dates${langQuery(lang)}`);
  const { page } = opened;
  const values = () => page.locator('[data-values]').textContent().then((text) => text.split('|'));

  for (const name of ['paid', 'to']) {
    await openPicker(page, name, label);
    const labels = await quickLabels(page);
    if (JSON.stringify(labels) !== JSON.stringify(t.past)) throw new Error(`${label}: ${name} quick choices ${labels.join(', ')}, expected ${t.past.join(', ')}`);
    const strip = await page.locator('.standard-date-choices__strip').getAttribute('aria-label');
    if (strip !== t.pastStrip) throw new Error(`${label}: ${name} strip is «${strip}»`);
    const days = await page.locator('.standard-date-choices__strip button').evaluateAll((buttons) => buttons.map((button) => button.disabled));
    if (days.length !== 7 || days.some(Boolean)) throw new Error(`${label}: ${name} past week has disabled days ${JSON.stringify(days)}`);
    await page.locator('.standard-date-choices__quick button').filter({ hasText: t.yesterday }).click();
    await page.locator('.standard-date-choices').first().waitFor({ state: 'detached' });
    await settle(page, `${label} ${name} chosen`);
  }
  const yesterday = await riyadhDay(page, 1);
  const [paid, to] = await values();
  if (paid !== yesterday || to !== yesterday) throw new Error(`${label}: yesterday saved ${paid} and ${to}, expected ${yesterday}`);

  await openPicker(page, 'visit', label);
  if ((await quickLabels(page)).includes(t.yesterday)) throw new Error(`${label}: the visit picker is in past mode`);
  await page.locator('.standard-date-choices__quick button').filter({ hasText: t.tomorrow }).click();
  const chosen = page.locator('.standard-time-choices__time[aria-pressed="true"]');
  await chosen.waitFor({ state: 'visible' });
  await settle(page, `${label} visit time`);
  const shown = await chosen.evaluate((button) => {
    const rect = button.getBoundingClientRect();
    let scroller = button.parentElement;
    while (scroller && !(scroller.scrollHeight > scroller.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(scroller).overflowY))) scroller = scroller.parentElement;
    const area = scroller ? scroller.getBoundingClientRect() : { top: 0, bottom: innerHeight };
    return { text: button.textContent, top: rect.top, bottom: rect.bottom, areaTop: Math.max(0, area.top), areaBottom: Math.min(innerHeight, area.bottom), scroller: scroller?.className, scrollTop: scroller?.scrollTop };
  });
  if (!/7:00/.test(shown.text)) throw new Error(`${label}: the chosen time is «${shown.text}», not 7:00 PM`);
  if (shown.top < shown.areaTop - EPSILON || shown.bottom > shown.areaBottom + EPSILON) throw new Error(`${label}: 7:00 PM is chosen but out of view ${JSON.stringify(shown)}`);
  // A reposition (a resize) keeps the list where it is: the panel never jumps back to its top.
  const before = await chosen.evaluate((button) => button.getBoundingClientRect().top);
  await page.evaluate(() => window.dispatchEvent(new Event('resize')));
  await settle(page, `${label} resized`);
  const after = await chosen.evaluate((button) => button.getBoundingClientRect().top);
  if (Math.abs(after - before) > 1) throw new Error(`${label}: a reposition moved the chosen time from ${before} to ${after}`);
  await page.getByRole('button', { name: t.confirm, exact: true }).click();
  await waitFor(async () => (await values())[2]?.endsWith('T19:00'), `${label}: confirming did not save 19:00 (${(await values())[2]})`);
  const tomorrow = await riyadhDay(page, -1);
  if ((await values())[2] !== `${tomorrow}T19:00`) throw new Error(`${label}: visit saved ${(await values())[2]}`);
  await close(opened, label);
}

async function checkFind(browser, width, height, lang) {
  const label = `find ${width}x${height} ${lang}`;
  const opened = await openPage(browser, width, height, `?view=find${langQuery(lang)}`);
  const { page } = opened;
  const start = await activeInfo(page);
  if (start.role !== 'combobox' || !start.inOverlay) throw new Error(`${label}: focus started on ${start.tag} ${start.role}, not the search box`);
  if (!(await page.getByRole('option').count())) throw new Error(`${label}: the list did not open`);
  await page.keyboard.type(t7(lang));
  await page.keyboard.press('Enter');
  await waitFor(async () => (await page.locator('[data-chosen]').textContent()) === 'client-6', `${label}: typing and Enter did not choose the client`);
  await waitFor(async () => !(await page.locator('.standard-overlay').count()), `${label}: the pop-up stayed open`);
  await close(opened, label);
}
const t7 = (lang) => T[lang].client;

async function checkList(browser, width, height, lang) {
  const label = `list ${width}x${height} ${lang}`;
  const opened = await openPage(browser, width, height, `?view=list${langQuery(lang)}`);
  const { page } = opened;
  const openWord = lang === 'ar' ? 'فتح' : 'Open';
  const plain = page.locator('[data-list="plain"]');
  const dead = await plain.locator(`[aria-label^="${openWord} "]`).count();
  if (dead) throw new Error(`${label}: ${dead} «${openWord} …» buttons on rows that open nothing`);
  const statics = await plain.locator('.standard-data-list__static').count();
  if (statics !== 3) throw new Error(`${label}: expected 3 plain rows, found ${statics}`);
  const reminders = plain.getByRole('button', { name: lang === 'ar' ? /^تذكير/ : /^Remind/ });
  if (await reminders.count() !== 3) throw new Error(`${label}: expected 3 reminder actions, found ${await reminders.count()}`);
  await reminders.nth(1).click();
  await waitFor(async () => (await page.locator('[data-reminded]').textContent()) === 'due-2', `${label}: the row action did not run`);
  const openButtons = page.locator('[data-list="opens"]').locator(`[aria-label^="${openWord} "]`);
  if (await openButtons.count() !== 2) throw new Error(`${label}: the list with onOpen has ${await openButtons.count()} open buttons, expected 2`);
  await openButtons.first().click();
  await waitFor(async () => (await page.locator('[data-opened]').textContent()) === 'due-1', `${label}: a row with onOpen did not open`);
  await noSidewaysScroll(page, label);
  await close(opened, label);
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED shared rendered checks: no installed Chromium or Edge browser found';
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
        const count = await checkFields(browser, width, height, lang);
        console.log(`ok fields ${width}x${height} ${lang}: ${count} standard inputs inside .app-sales are 16px; the legacy input and select keep 13px and their look`);
      }
    }
    for (const view of ['frame', 'bar']) {
      for (const lang of LANGS) {
        const { bar, reason } = await checkBar(browser, view, lang);
        console.log(`ok ${view} ${PHONE.join('x')} ${lang}: the reason line (${Math.round(reason.top)}-${Math.round(reason.bottom)}px) sits above the button inside the ${Math.round(bar)}px bar and the viewport; nothing covers it or the form's end; without a reason the bar stays 72px`);
      }
    }
    for (const [width, height] of [PHONE, [360, 560]]) {
      for (const lang of LANGS) {
        await checkLong(browser, width, height, lang);
        console.log(`ok long ${width}x${height} ${lang}: a window taller than the phone scrolls to its last box, clear of the buttons; its next step starts at the top; a list that scrolls itself stays the only scrolling area`);
      }
    }
    for (const [width, height] of SIZES) {
      for (const lang of LANGS) {
        const size = await checkWide(browser, width, height, lang);
        await checkStack(browser, width, height, lang);
        await checkDanger(browser, width, height, lang);
        await checkDates(browser, width, height, lang);
        await checkFind(browser, width, height, lang);
        await checkList(browser, width, height, lang);
        console.log(`ok batch 2 ${width}x${height} ${lang}: wide overlay ${Math.round(size)}px ${width < 768 ? 'full-screen' : 'centred'} with focus kept inside; an old dialog shows above a suspended overlay and Escape closes only it; the danger action never takes first focus; past dates and 7 PM by default; autoOpen search takes focus; plain DataList rows have no open button and keep their actions`);
      }
    }
    if (outside.length) throw new Error(`shared preview: requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
    console.log('ok shared preview: no request to another origin, /api or /rest');
    console.log('Shared rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(`FAIL shared rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
