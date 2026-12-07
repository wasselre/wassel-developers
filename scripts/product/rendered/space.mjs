#!/usr/bin/env node
/**
 * Rendered check of P13 Use of space (docs/design-standard.md, checklist rows 21, 22, 23 and 25; owner approved the
 * check 7 Dec 2026: a gate from the first day, with a baseline that can only go down). It opens each page of
 * design-standard-space-preview.html (the real Property management workspace inside the app's own top bar and side
 * menu, on sample data, src/dev/screens/space/preview.tsx) at 1366 × 900 in Arabic, and measures its first screen:
 *   frame-px          the top of the page content: everything above it (top bar, section bar, page header, and any
 *                     row between them and the content) at most 170 px (P13.F1);
 *   section-rows      the rows of the workspace section bar: one (P13.F2); none on a task page;
 *   current-hidden    1 when the current place is inside «المزيد» (P13.F2);
 *   content-share     the share of the first screen under the frame, across the page's column, that its content
 *                     boxes fill: at least 60% (row 22);
 *   row-off-px        how far the furthest table row on the first screen is outside 56–64 px, and head-off-px its
 *                     header row outside 40–44 px: 0 (P13.S5.1);
 *   alone-rows        rows under the header holding only one button, link, tag, alert, view switch or sentence,
 *                     outside the content boxes: 0 (P13.S1.3, P13.S1.6);
 *   header-main, header-secondary, header-menus
 *                     the buttons on the title's row: at most one main, one other and one actions menu; Back, Close,
 *                     refresh and the title's ⓘ (P13.S7.1, part of the title) are not counted (P13.S1.2);
 *   title-tags        status tags between the title and the content: at most 3 (P13.S1.1);
 *   empty-menus       «إجراءات أخرى» menus on the first screen that open with no action: 0 (P13.S1.8).
 * Page content is a box the page draws: an element below the header, at least 56 × 160 px, with a border on three
 * sides, its own background or a shadow (a card, a figure box, a stage strip), and every list's controls, data list
 * and table. Alerts, view switches and form fields are never content.
 *
 * The limits are fixed in scripts/product/spaceBaseline.mjs. scripts/product/space-baseline.json records each page's
 * failures as measured; the check fails on a new failure, a value worse than recorded, a gain not yet recorded, or a
 * baseline file raised against its copy where the branch left main. A page drawn in a failed state, or asking for a
 * sample-data call the preview does not have, fails instead of being measured. Before the pages, the measuring code
 * measures a small page of its own whose answers are known (SAMPLE), so a broken measure fails rather than passes.
 *
 *   node scripts/product/rendered/space.mjs                      measure and compare
 *   node scripts/product/rendered/space.mjs --update-baseline    record gains (refuses any raise)
 *   node scripts/product/rendered/space.mjs --update-baseline --add pm/x   also enter a page new to the check
 *   node scripts/product/rendered/space.mjs --pages today,unit   measure only these and print them (no gate)
 * Starts its own Vite on a free port bound to 127.0.0.1 (or uses DESIGN_PREVIEW_URL). Exits 1 on failure.
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { freePort, openSteadyPage, settle } from '../check-design-rendered.mjs';
import { SPACE_LIMITS, SPACE_MEASURES, compareSpace, loweredSpace, raisedSince, withinLimit } from '../spaceBaseline.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const previewPath = '/design-standard-space-preview.html';
const previewSource = '/src/dev/screens/space/preview.tsx';
const BASELINE = 'scripts/product/space-baseline.json';
const baselineFile = `${root}${BASELINE}`;
const WIDTH = 1366;
const HEIGHT = 900;

const args = process.argv.slice(2);
const option = (name) => { const at = args.indexOf(name); return at === -1 ? null : (args[at + 1] ?? ''); };
const updating = args.includes('--update-baseline');
const adding = (option('--add') ?? '').split(',').map((page) => page.trim()).filter(Boolean);
const only = (option('--pages') ?? '').split(',').map((page) => page.trim()).filter(Boolean);
if (adding.length && !updating) throw new Error('--add enters a page only together with --update-baseline');
if (only.length && updating) throw new Error('--pages prints a few pages; --update-baseline needs every page');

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
    if (!await servesPreview(`${origin}${previewPath}`)) throw new Error('DESIGN_PREVIEW_URL does not serve the use-of-space preview');
    return { child: null, origin };
  }
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--config', 'src/dev/screens/space/vite.config.mjs', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    { cwd: root, stdio: 'ignore', env: { ...process.env, FORCE_COLOR: '0' } });
  let spawnError = null;
  child.once('error', (error) => { spawnError = error; });
  try {
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline) {
      if (spawnError) throw spawnError;
      if (child.exitCode !== null) throw new Error(`Vite exited with code ${child.exitCode}`);
      if (await servesPreview(`${origin}${previewPath}`)) return { child, origin };
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error('Vite did not serve the use-of-space preview within 60 seconds');
  } catch (error) {
    child.kill('SIGTERM');
    throw error;
  }
}

/** The baseline file where this branch left main, or null when Git cannot say (no origin/main, a shallow clone). */
function baselineOnMain() {
  try {
    const base = execFileSync('git', ['merge-base', 'HEAD', 'origin/main'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return { base, file: JSON.parse(execFileSync('git', ['show', `${base}:${BASELINE}`], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })) };
  } catch {
    return null;
  }
}

/** What some pages need opened before they are measured: the page as the person sees it after one click. */
const OPEN = {
  // The new lease is a task opened from Leasing's «إنشاء عقد».
  newlease: async (page) => {
    await page.getByRole('button', { name: 'إنشاء عقد', exact: true }).first().click();
    await page.locator('h1', { hasText: 'إنشاء عقد' }).first().waitFor({ state: 'visible', timeout: 30000 });
  },
};

/** Runs in the page: true once a title shows and nothing is loading. */
function ready() {
  const main = document.querySelector('main');
  const title = main && [...main.querySelectorAll('h1')].find((h1) => h1.getBoundingClientRect().height > 0);
  return !!title && !main.querySelector('[aria-busy="true"], .standard-loading') && document.fonts.status === 'loaded';
}

/**
 * Runs in the page: the measures of its first screen, and the details behind each failing count. Keep in step with
 * the description at the top of this file.
 */
function measure({ width, height }) {
  const main = document.querySelector('main');
  const shown = (element) => {
    if (element.closest('[data-space-ignore], [aria-hidden="true"]')) return false;
    const box = element.getBoundingClientRect();
    if (box.width <= 2 || box.height <= 2 || box.bottom <= 0 || box.right <= 0 || box.left >= width) return false;
    for (let at = element; at && at !== document.documentElement; at = at.parentElement) {
      const style = getComputedStyle(at);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    }
    return true;
  };
  const rect = (element) => element.getBoundingClientRect();
  const label = (element) => (element.getAttribute('aria-label') || element.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  const title = [...main.querySelectorAll('h1')].find(shown);
  if (!title) return { error: 'no visible page title (h1)' };

  // The page: its task page, or the part of the workspace beside the section bar that holds the title.
  let page = title.closest('.standard-task-page');
  if (!page) {
    page = title;
    while (page.parentElement && page.parentElement !== main && !page.parentElement.querySelector(':scope > .shell-tabs')) page = page.parentElement;
  }
  const column = rect(page);
  const row = title.closest('.standard-page-top__row, .standard-task-page__header') ?? title;
  const band = { top: Math.min(rect(row).top, rect(title).top), bottom: Math.max(rect(row).bottom, rect(title).bottom) };

  // Content boxes, outermost only.
  const transparent = (colour) => colour === 'transparent' || /rgba\([^)]*,\s*0\)$/.test(colour);
  const pageBackground = getComputedStyle(document.body).backgroundColor;
  const NEVER_CONTENT = '[role="alert"], [role="status"], [role="tablist"], [role="radiogroup"], .standard-field, .standard-picker, input, select, textarea, h1, h2, h3, p, label, legend, .shell-tabs';
  const drawn = (element) => {
    const style = getComputedStyle(element);
    const sides = ['Top', 'Right', 'Bottom', 'Left'].filter((side) => parseFloat(style[`border${side}Width`]) > 0
      && style[`border${side}Style`] !== 'none' && !transparent(style[`border${side}Color`])).length;
    return sides >= 3 || (!transparent(style.backgroundColor) && style.backgroundColor !== pageBackground) || style.boxShadow !== 'none';
  };
  const isBox = (element) => {
    if (!shown(element) || element.closest(NEVER_CONTENT)) return false;
    const box = rect(element);
    if (box.top < band.bottom - 1) return false;
    if (element.matches('.standard-list-controls, .standard-data-list, table, [data-space-content]')) return true;
    return box.height >= 56 && box.width >= 160 && drawn(element);
  };
  const candidates = new Set([...page.querySelectorAll('*')].filter(isBox));
  const outermost = [...candidates].filter((element) => {
    for (let at = element.parentElement; at && at !== page; at = at.parentElement) if (candidates.has(at)) return false;
    return true;
  });
  const insideBox = (element) => outermost.some((box) => box.contains(element));
  const onScreen = outermost.filter((box) => rect(box).top < height);
  const frame = onScreen.length ? Math.min(...onScreen.map((box) => rect(box).top)) : height;

  // Share of the first screen under the frame that the boxes fill, sampled every 4 px.
  let covered = 0, total = 0;
  const boxes = onScreen.map(rect);
  for (let y = Math.max(frame, 0) + 2; y < height; y += 4) {
    for (let x = column.left + 2; x < column.right; x += 4) {
      total += 1;
      if (boxes.some((box) => x >= box.left && x < box.right && y >= box.top && y < box.bottom)) covered += 1;
    }
  }
  const share = total ? Math.round((covered / total) * 1000) / 10 : 0;

  // Table rows on the first screen.
  const off = (value, low, high) => Math.max(0, low - value, value - high);
  const bodyRows = [...page.querySelectorAll('table tbody tr')].filter((tr) => shown(tr) && rect(tr).top < height);
  const headRows = [...page.querySelectorAll('table thead tr')].filter((tr) => shown(tr) && rect(tr).top < height);
  const rowOff = bodyRows.length ? Math.max(...bodyRows.map((tr) => off(Math.round(rect(tr).height), 56, 64))) : null;
  const headOff = headRows.length ? Math.max(...headRows.map((tr) => off(Math.round(rect(tr).height), 40, 44))) : null;

  // Section bar.
  const bar = [...document.querySelectorAll('.shell-tabs')].find(shown);
  let sectionRows = null, currentHidden = null;
  if (bar) {
    const tops = [...bar.querySelectorAll('.shell-tabs__tab, .shell-tabs__more')].filter(shown).map((slot) => Math.round(rect(slot).top)).sort((a, b) => a - b);
    sectionRows = tops.reduce((rows, top) => (rows.length && top - rows[rows.length - 1] <= 4 ? rows : [...rows, top]), []).length;
    currentHidden = [...bar.querySelectorAll('.shell-tabs__more--current')].some(shown) ? 1 : 0;
  }

  // The title's row: its buttons and tags.
  const NOT_COUNTED = /^(رجوع|إغلاق|تحديث|Back|Close|Refresh)/;
  const buttons = [...page.querySelectorAll('button, a.standard-button, [role="button"]')].filter((button) => {
    if (!shown(button) || insideBox(button) || button.closest('.shell-tabs, [role="tablist"], [role="radiogroup"]')) return false;
    if (button.parentElement?.closest('button, a.standard-button, [role="button"]')) return false;
    const middle = (rect(button).top + rect(button).bottom) / 2;
    return middle >= band.top && middle <= band.bottom;
  });
  // The shared menu, a page's own menu button, or one named as the menu (pm-money's opens a dialog).
  const isMenu = (button) => button.classList.contains('standard-actions-menu__trigger') || /^(إجراءات أخرى|More actions)/.test(label(button))
    || (['menu', 'true'].includes(button.getAttribute('aria-haspopup') ?? '') && button.dataset.tone !== 'main');
  const isMain = (button) => button.dataset.tone === 'main' || button.classList.contains('standard-button--main');
  const menus = buttons.filter(isMenu);
  const mains = buttons.filter((button) => !isMenu(button) && isMain(button));
  // The ⓘ beside the title is its explanation (P13.S7.1), not an action; its name is «شرح …» / "About …".
  const isHelp = (button) => button.classList.contains('standard-help-button');
  const others = buttons.filter((button) => !isMenu(button) && !isMain(button) && !isHelp(button) && !NOT_COUNTED.test(label(button)));
  const tags = [...page.querySelectorAll('.standard-status-chip')].filter((chip) => shown(chip) && !insideBox(chip)
    && !chip.parentElement?.closest('.standard-status-chip') && rect(chip).top >= band.top - 8 && rect(chip).top < frame);

  // Rows under the header that hold one thing alone.
  const ATOMS = 'button, a[href], [role="button"], [role="alert"], [role="status"], [role="tablist"], [role="radiogroup"], p, .standard-status-chip, .standard-filter-chip, label.standard-tick, input[type="checkbox"], .standard-field, .standard-picker';
  const FIELDS = '.standard-field, .standard-picker';
  const atomList = [...page.querySelectorAll(ATOMS)].filter((atom) => {
    if (!shown(atom) || insideBox(atom) || atom.closest('.shell-tabs')) return false;
    if (atom.parentElement?.closest(ATOMS)) return false;
    const box = rect(atom);
    return (box.top + box.bottom) / 2 > band.bottom && box.top < height;
  }).map((atom) => ({ atom, box: rect(atom) })).sort((a, b) => a.box.top - b.box.top);
  const rows = [];
  for (const item of atomList) {
    const middle = (item.box.top + item.box.bottom) / 2;
    const into = rows.find((line) => middle >= line.top && middle <= line.bottom);
    if (into) { into.items.push(item); into.top = Math.min(into.top, item.box.top); into.bottom = Math.max(into.bottom, item.box.bottom); }
    else rows.push({ top: item.box.top, bottom: item.box.bottom, items: [item] });
  }
  const alone = rows.filter((line) => line.items.length === 1 && !line.items[0].atom.matches(FIELDS));

  const describe = (element) => `${element.tagName.toLowerCase()}${element.getAttribute('role') ? `[role=${element.getAttribute('role')}]` : ''} «${label(element)}»`;
  return {
    values: {
      'frame-px': Math.round(frame),
      'section-rows': sectionRows,
      'current-hidden': currentHidden,
      'content-share': share,
      'row-off-px': rowOff,
      'head-off-px': headOff,
      'alone-rows': alone.length,
      'header-main': mains.length,
      'header-secondary': others.length,
      'header-menus': menus.length,
      'title-tags': tags.length,
    },
    details: {
      'frame-px': onScreen.length ? `content starts at ${describe(onScreen.sort((a, b) => rect(a).top - rect(b).top)[0])}` : 'no content box on the first screen',
      'alone-rows': alone.map((line) => `${Math.round(line.top)} px ${describe(line.items[0].atom)}`).join('; '),
      'header-main': mains.map(describe).join('; '),
      'header-secondary': others.map(describe).join('; '),
      'header-menus': menus.map(describe).join('; '),
      'title-tags': tags.map(describe).join('; '),
    },
    menus: [...page.querySelectorAll('.standard-actions-menu__trigger')].filter((button) => shown(button) && rect(button).top < height).length,
  };
}

/** Opens each «إجراءات أخرى» menu on the first screen and counts those that hold no action (P13.S1.8). */
async function emptyMenus(page, count) {
  let empty = 0;
  for (let index = 0; index < count; index += 1) {
    const trigger = page.locator('.standard-actions-menu__trigger').filter({ visible: true }).nth(index);
    await trigger.click();
    await page.waitForTimeout(150);
    const items = await page.locator('[role="menu"] [role="menuitem"], [role="dialog"] [role="menuitem"]').filter({ visible: true }).count();
    if (items === 0) empty += 1;
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
  }
  return empty;
}

/**
 * A page whose every measure is known, measured before the real ones, so a change that stops the measuring code from
 * seeing what it counts fails here instead of passing every page.
 */
const SAMPLE = `<!doctype html><html dir="rtl" lang="ar"><body style="margin:0;font:16px sans-serif;background:#fff">
<main style="display:block;padding:0 24px">
  <div style="height:64px">top bar</div>
  <div class="workspace">
    <div class="shell-tabs" style="width:520px">${Array.from({ length: 6 }, (_, i) => `<a class="shell-tabs__tab" style="display:inline-block;width:120px;height:40px">${i}</a>`).join('')}</div>
    <section style="width:900px">
      <header class="standard-page-top"><div class="standard-page-top__row" style="display:flex;gap:8px;align-items:center;height:60px">
        <h1 style="margin:0;font-size:28px">عنوان</h1><button class="standard-help-button" aria-label="شرح العنوان">ⓘ</button>
        ${Array.from({ length: 4 }, () => '<span class="standard-status-chip" style="display:inline-block;padding:4px">وسم</span>').join('')}
        <button data-tone="main">أ</button><button data-tone="main">ب</button><button data-tone="secondary">ج</button>
        <button data-tone="quiet">تحديث</button><button class="standard-actions-menu__trigger" data-tone="secondary">إجراءات أخرى</button>
      </div></header>
      <p style="margin:8px 0">جملة وحدها</p>
      <div role="tablist" style="display:flex"><button role="tab">س</button><button role="tab">ص</button></div>
      <div style="display:flex;gap:8px;margin:8px 0"><button>واحد</button><button>اثنان</button></div>
      <div style="border:1px solid #888;height:300px"><table style="width:100%;border-collapse:collapse">
        <thead><tr style="height:57px"><th>رأس</th></tr></thead><tbody><tr style="height:30px"><td>صف</td></tr><tr style="height:60px"><td>صف</td></tr></tbody>
      </table></div>
    </section>
  </div>
</main></body></html>`;
const SAMPLE_EXPECTED = {
  'section-rows': 2, 'current-hidden': 0, 'row-off-px': 26, 'head-off-px': 13, 'alone-rows': 2,
  'header-main': 2, 'header-secondary': 1, 'header-menus': 1, 'title-tags': 4, 'empty-menus': 1,
};

async function selfTest(browser) {
  const { context, page } = await openSteadyPage(browser, { viewport: { width: WIDTH, height: HEIGHT } });
  try {
    await page.setContent(SAMPLE);
    const result = await page.evaluate(measure, { width: WIDTH, height: HEIGHT });
    if (result.error) throw new Error(result.error);
    const values = { ...result.values, 'empty-menus': await emptyMenus(page, result.menus) };
    const card = await page.evaluate(() => Math.round(document.querySelector('table').parentElement.getBoundingClientRect().top));
    const wrong = Object.entries({ ...SAMPLE_EXPECTED, 'frame-px': card }).filter(([measure, value]) => values[measure] !== value)
      .map(([measure, value]) => `${measure} ${values[measure]} (expected ${value})`);
    if (!(values['content-share'] > 0 && values['content-share'] < 100)) wrong.push(`content-share ${values['content-share']} (expected between 0 and 100)`);
    if (wrong.length) throw new Error(`the measuring code no longer measures its own sample page: ${wrong.join(', ')}`);
  } finally {
    await context.close();
  }
}

async function measurePage(browser, origin, id) {
  const { context, page } = await openSteadyPage(browser, { viewport: { width: WIDTH, height: HEIGHT } });
  const errors = [];
  const outside = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    const target = new URL(request.url());
    if (!['http:', 'https:'].includes(target.protocol)) return;
    if (target.origin !== origin || target.pathname.startsWith('/api/') || target.pathname.startsWith('/rest/')) outside.push(request.url());
  });
  try {
    await page.goto(`${origin}${previewPath}?page=${encodeURIComponent(id)}`, { waitUntil: 'networkidle' });
    const served = await page.evaluate(() => window.spacePreview?.page);
    if (served !== id) throw new Error(`the preview opened ${served} instead`);
    await page.waitForFunction(ready, null, { timeout: 60000 });
    if (OPEN[id]) await OPEN[id](page);
    await page.waitForFunction(ready, null, { timeout: 60000 });
    await settle(page, id);
    // Measured twice, a moment apart: a page still moving is not measured.
    let first = await page.evaluate(measure, { width: WIDTH, height: HEIGHT });
    for (let attempt = 0; ; attempt += 1) {
      await page.waitForTimeout(400);
      await settle(page, id);
      const second = await page.evaluate(measure, { width: WIDTH, height: HEIGHT });
      if (first.error || second.error) throw new Error(first.error || second.error);
      if (JSON.stringify(first.values) === JSON.stringify(second.values)) break;
      if (attempt === 4) throw new Error(`the page did not hold still: ${JSON.stringify(first.values)} then ${JSON.stringify(second.values)}`);
      first = second;
    }
    const state = await page.evaluate(() => ({
      refused: window.spacePreview?.refused ?? [],
      missing: [...(window.spacePreview?.missing ?? [])],
      failures: [...document.querySelectorAll('.standard-failure-banner, [role="alert"]')]
        .filter((element) => { const box = element.getBoundingClientRect(); return box.height > 0 && box.top < innerHeight; })
        .map((element) => (element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)),
    }));
    if (state.refused.length || state.missing.length) throw new Error(`the sample data refused or lacked calls (${[...state.refused, ...state.missing].join('; ')}); the page is not in its normal state`);
    if (state.failures.length) throw new Error(`the first screen shows a failure («${state.failures.join('», «')}»); the page is not in its normal state`);
    if (errors.length) throw new Error(`page errors: ${errors.slice(0, 3).join(' | ')}`);
    if (outside.length) throw new Error(`requests left the preview: ${outside.slice(0, 3).join(', ')}`);
    const values = { ...first.values, 'empty-menus': await emptyMenus(page, first.menus) };
    return { values, details: first.details };
  } finally {
    await context.close();
  }
}

const show = (value) => (value === null || value === undefined ? '—' : String(value));

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) throw new Error('No Chromium-based browser found; set DESIGN_BROWSER_EXE');
  const baseline = existsSync(baselineFile) ? JSON.parse(readFileSync(baselineFile, 'utf8')) : null;
  if (!baseline && !updating && !only.length) throw new Error(`${BASELINE} is missing; it is written once, with --update-baseline, in the commit that adds this check`);
  if (baseline && !only.length) {
    const onMain = baselineOnMain();
    if (!onMain) console.log(`space: could not read ${BASELINE} where this branch left origin/main; the raise check is skipped`);
    else {
      const raised = raisedSince(onMain.file, baseline);
      if (raised.length) throw new Error(`${BASELINE} allows more than on main (${onMain.base.slice(0, 8)}):\n  ${raised.join('\n  ')}`);
    }
  }

  const server = await startServer();
  const browser = await chromium.launch({ executablePath, headless: true });
  const current = {};
  const details = {};
  const problems = [];
  try {
    await selfTest(browser);
    const { context, page } = await openSteadyPage(browser, { viewport: { width: WIDTH, height: HEIGHT } });
    await page.goto(`${server.origin}${previewPath}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Array.isArray(window.spacePreview?.pages), null, { timeout: 60000 });
    const pages = await page.evaluate(() => window.spacePreview.pages);
    await context.close();
    const unknown = only.filter((id) => !pages.includes(id));
    if (unknown.length) throw new Error(`--pages names pages the preview does not have: ${unknown.join(', ')}`);
    for (const id of only.length ? only : pages) {
      try {
        const result = await measurePage(browser, server.origin, id);
        current[`pm/${id}`] = result.values;
        details[`pm/${id}`] = result.details;
      } catch (error) {
        problems.push(`pm/${id}: ${error.message}`);
      }
    }
  } finally {
    await browser.close();
    server.child?.kill('SIGTERM');
  }

  console.log(`P13 Use of space at ${WIDTH} × ${HEIGHT}, Arabic (limits: ${SPACE_MEASURES.map((measure) => `${measure} ${'max' in SPACE_LIMITS[measure] ? '≤' : '≥'} ${SPACE_LIMITS[measure].max ?? SPACE_LIMITS[measure].min}`).join(', ')})`);
  for (const [page, values] of Object.entries(current)) {
    const line = SPACE_MEASURES.map((measure) => `${measure} ${show(values[measure])}${withinLimit(measure, values[measure]) ? '' : '✗'}`).join('  ');
    console.log(`  ${page}: ${line}`);
    for (const [measure, text] of Object.entries(details[page])) if (text && !withinLimit(measure, values[measure])) console.log(`      ${measure}: ${text}`);
  }
  if (problems.length) throw new Error(`space: could not measure\n  ${problems.join('\n  ')}`);
  if (only.length) return;

  if (updating) {
    const next = loweredSpace(current, baseline ?? { pages: [], failing: {} }, baseline ? adding : Object.keys(current));
    writeFileSync(baselineFile, `${JSON.stringify(next, null, 2)}\n`);
    console.log(`space: wrote ${BASELINE}`);
    return;
  }
  const { failures, gains } = compareSpace(current, baseline);
  if (gains.length) console.log(`space: better than recorded; run node scripts/product/rendered/space.mjs --update-baseline and commit it:\n  ${gains.join('\n  ')}`);
  if (failures.length) console.log(`space: FAILED\n  ${failures.join('\n  ')}`);
  if (failures.length || gains.length) process.exitCode = 1;
  else console.log('space: passed');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
