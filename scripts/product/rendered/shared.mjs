#!/usr/bin/env node
/**
 * Rendered check of the standard pieces several screens share, inside a Sales/Finance workspace wrapper (.app-sales),
 * on design-standard-shared-preview.html. Starts its own Vite on a free port bound to 127.0.0.1 (or uses
 * DESIGN_PREVIEW_URL) and checks, in Arabic and English:
 *   - every standard input, text area and list search inside .app-sales is 16 px (no iOS focus zoom), at 390×844 and
 *     1366×900, while a legacy .app-sales input and select keep their 13 px look exactly;
 *   - at 390×844, a disabled main button's reason in the fixed phone bottom bar (StandardFrame's, and a screen's own
 *     bar with its 72 px spacer, as ManualClientPage draws it) sits above the button, inside the bar and fully inside
 *     the viewport, nothing is drawn over it, the bar does not overlap the menu, and the end of the form scrolls clear
 *     of the bar; without a reason the bar stays 72 px;
 *   - no request leaves the preview.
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
const SIZES = [[390, 844], [1366, 900]];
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
  await page.locator('[data-ready="true"]').waitFor({ state: 'attached', timeout: 15000 });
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
  if (width === 390) {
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
  const label = `${view} 390x844 ${lang}`;
  const opened = await openPage(browser, 390, 844, `?view=${view}${langQuery(lang)}`);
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
  const plain = await openPage(browser, 390, 844, `?view=${view}&reason=none${langQuery(lang)}`);
  const unchanged = await measureBar(plain.page);
  if (!unchanged.bar || Math.abs(unchanged.bar.height - PHONE_ACTION_HEIGHT) > EPSILON) throw new Error(`${label} no reason: bar is ${unchanged.bar?.height}px, expected ${PHONE_ACTION_HEIGHT}`);
  if (unchanged.reason) throw new Error(`${label} no reason: a reason line is drawn`);
  if (unchanged.extra) throw new Error(`${label} no reason: --standard-phone-action-extra is ${unchanged.extra}`);
  if (unchanged.spacer && Math.abs(unchanged.spacer.height - PHONE_ACTION_HEIGHT) > EPSILON) throw new Error(`${label} no reason: spacer is ${unchanged.spacer.height}px`);
  await close(plain, `${label} no reason`);
  return { bar: measured.bar.height, reason: measured.reason };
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
        console.log(`ok ${view} 390x844 ${lang}: the reason line (${Math.round(reason.top)}-${Math.round(reason.bottom)}px) sits above the button inside the ${Math.round(bar)}px bar and the viewport; nothing covers it or the form's end; without a reason the bar stays 72px`);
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
