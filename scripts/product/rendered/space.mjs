#!/usr/bin/env node
/**
 * Rendered check of P13 Use of space (docs/design-standard.md, checklist rows 21, 22, 23 and 25, and the holes of
 * P13.S4; owner approved the check 7 Dec 2026: a gate from the first day, with a baseline that can only go down). Rows
 * 24 (a label-value card mostly empty), 26 (repeats) and 27 (the phone at 390 × 844) are not measured here; they stay
 * part of the reviewers' inspection. It opens each page of design-standard-space-preview.html (the real Property
 * management workspace inside the app's own top bar and side menu, on sample data, src/dev/screens/space/preview.tsx)
 * at 1366 × 900 in Arabic, and measures:
 *   frame-px          the top of the page content: everything above it (top bar, section bar, page header, and any
 *                     row between them and the content) at most 170 px (P13.F1). A section heading or a list's search
 *                     field right above the first content box (within 24 px) belongs to that content (UI-SPC-4); any
 *                     other field or picker on a row of its own stays in the frame;
 *   section-rows      the rows of the workspace section bar: one (P13.F2); none on a task page;
 *   current-hidden    1 when the current place is inside «المزيد» (P13.F2);
 *   content-share     the share of the first screen under the frame, across the page's column, that its content
 *                     boxes fill: at least 60% (row 22);
 *   row-off-px        how far the furthest table row on the page (not only the first screen: row 25 has no such
 *                     bound, UI-SPC-2) is outside 56–64 px, and head-off-px a header row outside 40–44 px: 0
 *                     (P13.S5.1); rows-off-count and heads-off-count how many are outside, so a new bad table cannot
 *                     hide under an old one (BW-SPC-2);
 *   alone-rows        rows of the first screen under the header holding only one button, link, tag, alert, view
 *                     switch or sentence, outside the content boxes: 0 (P13.S1.3, P13.S1.6). A section heading is an
 *                     item of its row (a count chip beside it is not alone) and a row of its own is not lone;
 *   header-main, header-secondary, header-menus
 *                     the buttons on the title's row: at most one main, one other and one actions menu; Back, Close,
 *                     refresh and the title's ⓘ (P13.S7.1, part of the title) are not counted (P13.S1.2);
 *   title-tags        status tags between the title and the content: at most 3 (P13.S1.1);
 *   empty-menus       «إجراءات أخرى» menus on the first screen that open with no action: 0 (P13.S1.8);
 *   hole-px           the tallest empty area under a box while a box beside it goes on and more content follows below
 *                     it (a short card beside a tall one before a full-width card, RV-QC-BOARD-1): at most 24, the
 *                     board's 16 px gap and the 8 px its packing allows (pmBoardPack.ts); over the whole page, not
 *                     only the first screen. A column that simply ends is not a hole, nor is a line of text in the gap;
 *                     hole-count how many cards leave one (BW-SPC-2).
 * It measures the same way each workspace's representative page (REPRESENTATIVES), in that workspace's own preview: one
 * drawing its real section bar is placed as if under the app's 56 px top bar; one drawing the page alone, as if its
 * header began 8 px under the section bar it has in the app (56 + 40 + 8 = 104), or 8 px under the top bar when its
 * route draws no section bar (56 + 8 = 64; UI-SPC-1), as shell.mjs's real frames are read.
 * A failing page prints its preview address, what each failing measure found and how to fix it (BW-SPC-4).
 * Page content is a box the page draws: an element below the header, at least 56 × 160 px, with a border on three
 * sides, its own background or a shadow (a card, a figure box, a stage strip), and every list's controls, data list
 * and table. Alerts, view switches and form fields are never content.
 *
 * The limits are fixed in scripts/product/spaceBaseline.mjs. scripts/product/space-baseline.json records each page's
 * failures as GitHub's screen image measures them; there the check fails on a new failure, a value worse than recorded,
 * a gain not yet recorded, or a baseline file raised against its copy where the branch left main. Another machine draws
 * text a few pixels differently, so off the image the value comparison is printed as notes; the page list, the raise
 * check, the self-test and a page that cannot be measured still fail. On GitHub outside the image the check refuses to
 * run rather than turn into notes. A page drawn in a failed state, or asking for a
 * sample-data call the preview does not have, fails instead of being measured. Before the pages, the measuring code
 * measures a small page of its own whose answers are known (SAMPLE), so a broken measure fails rather than passes.
 *
 *   node scripts/product/rendered/space.mjs                      measure and compare
 *   node scripts/product/rendered/space.mjs --update-baseline --from-log space.log
 *                                    record the gains of a GitHub screens run (refuses any raise); save its log first:
 *                                    gh run view <run id> --log-failed > space.log. In the image itself,
 *                                    --update-baseline alone measures and records.
 *   … --update-baseline --from-log space.log --add pm/x --reason "…"   also enter a page new to the check, its recorded
 *                                    failures explained in the file
 *   node scripts/product/rendered/space.mjs --from-log space.log   compare a GitHub run's measures with the baseline
 *   node scripts/product/rendered/space.mjs --pages today,unit   measure only these and print them (no gate)
 * Starts its own Vite on a free port bound to 127.0.0.1 (or uses DESIGN_PREVIEW_URL). Exits 1 on failure.
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { freePort, openSteadyPage, settle } from '../check-design-rendered.mjs';
import { MEASURES_MARK, SPACE_LIMITS, SPACE_MEASURES, compareSpace, loweredSpace, measuresFromLog, raisedSince, withinLimit } from '../spaceBaseline.mjs';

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
const reason = (option('--reason') ?? '').trim();
const only = (option('--pages') ?? '').split(',').map((page) => page.trim()).filter(Boolean);
const fromLog = option('--from-log');
if (fromLog === '') throw new Error('--from-log takes the saved log of a GitHub screens run that ran space.mjs');
if (fromLog && only.length) throw new Error('--from-log reads every page of a run; --pages measures a few here');

// The baseline holds the numbers of GitHub's screen image (ci.yml PLAYWRIGHT_IMAGE, which keeps its browsers in
// /ms-playwright), where the gate runs; SPACE_BASELINE_MACHINE=1 says this machine runs that image too. Anywhere else
// text is drawn a few pixels differently (spaceBaseline.mjs), so the comparison is a note there.
const inScreenImage = process.platform === 'linux' && (process.env.PLAYWRIGHT_BROWSERS_PATH === '/ms-playwright' || existsSync('/ms-playwright'));
const onBaselineMachine = process.env.SPACE_BASELINE_MACHINE === '1' || inScreenImage;
if (process.env.GITHUB_ACTIONS === 'true' && !onBaselineMachine && !only.length) {
  throw new Error('space: on GitHub this check runs in the screen image (ci.yml PLAYWRIGHT_IMAGE), whose numbers the baseline holds; outside it the comparison would only be notes');
}
if (updating && !fromLog && !onBaselineMachine) {
  throw new Error(`space: the baseline holds GitHub's screen image's numbers, and this machine draws text differently. Record from a GitHub screens run: gh run view <run id> --log-failed > space.log, then node scripts/product/rendered/space.mjs --update-baseline --from-log space.log`);
}
if (adding.length && !updating) throw new Error('--add enters a page only together with --update-baseline');
if (adding.length && !reason) throw new Error('--add takes --reason "…": why the page enters, and why any failure it is recorded with is not fixed now (a page built after P13 enters with none)');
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

/**
 * Each workspace's representative (scripts/product/screen-map.mjs WORKSPACES, besides Property management, measured
 * above, and GENERAL, home): the page its representative check opens first, in that check's preview. Settings and
 * access is not here: its preview draws settings sections with no page title, so there is no page header to measure
 * from. (The older workspace previews, hr-preview.html and the like, draw the section bar but also preview-only rows
 * and refusals, so they are not measured here; shell.mjs reads their frames.)
 */
const REPRESENTATIVES = [
  // bar: whether the page's route in the app draws a workspace section bar (WorkspaceFrame: Brokers, Sales with its
  // chats, Procurement, HR, Marketing, Finance, Property management, Legal). Without one the app draws the page header
  // 8 px under its top bar (UI-SPC-1).
  { key: 'hr/my-hr', url: '/design-standard-hr-preview.html', bar: true },
  { key: 'finance/today', url: '/design-standard-finance-preview.html?screen=today', bar: true },
  { key: 'finance/bills', url: '/design-standard-finance-preview.html?screen=bills', bar: true },
  { key: 'procurement/requests', url: '/design-standard-procurement-preview.html', bar: true },
  { key: 'legal/review', url: '/design-standard-legal-preview.html', bar: true },
  { key: 'sales/mywork', url: '/design-standard-mywork-preview.html', bar: true },
  { key: 'marketing/home', url: '/marketing-workspace-preview.html', bar: true },
  { key: 'chats/list', url: '/design-standard-chats-preview.html', bar: true },
  { key: 'financing/calculator', url: '/design-standard-financing-preview.html', bar: false },
  { key: 'inventory/projects', url: '/design-standard-inventory-preview.html', bar: false },
  { key: 'calling/connection', url: '/calling-onboarding-preview.html', bar: false },
  { key: 'files/library', url: '/design-standard-files-preview.html?view=page', bar: false },
  { key: 'website/site', url: '/design-standard-website-preview.html', bar: false },
  { key: 'setup/start', url: '/design-standard-setup-preview.html', bar: false },
  { key: 'home/home', url: '/design-standard-home-preview.html', bar: false },
];

/** What some pages need opened before they are measured: the page as the person sees it after one click. */
const OPEN = {
  // The new lease is a task opened from Leasing's «إنشاء عقد».
  newlease: async (page) => {
    await page.getByRole('button', { name: 'إنشاء عقد', exact: true }).first().click();
    await page.locator('h1', { hasText: 'إنشاء عقد' }).first().waitFor({ state: 'visible', timeout: 30000 });
  },
};

/**
 * The app's own fonts. The app loads src/brand.css (src/main.tsx): Tajawal 500 and 700 from its bundled files, and no
 * synthesised weights. Most previews this check opens do not import it, so their text fell back to each machine's
 * system font and a Mac and GitHub's screen image measured the same commit differently (run 48081181863: PM Today's
 * rows 121 against 65 px off, the chats list's share 30.6 against 28.1). Every measured page gets brand.css's own
 * @font-face rules, its files inlined so serving them does not matter, and its `html { font-synthesis: none; }`, in
 * its head before any of its scripts run, as the app has them before its first render: a face added after the page
 * drew would miss the fits that measure again once fonts load (PageTop's compact menu, Tabs, ListControls). The page is
 * measured only once each Tajawal weight has loaded (useAppFonts).
 */
const APP_FONTS = (() => {
  const css = readFileSync(`${root}src/brand.css`, 'utf8');
  const faces = css.match(/@font-face\s*{[^}]*}/g) ?? [];
  const synthesis = css.match(/html\s*{\s*font-synthesis:[^}]*}/)?.[0];
  if (!faces.some((face) => /font-family:\s*Tajawal/.test(face)) || !synthesis) throw new Error('space: src/brand.css no longer declares the Tajawal faces and font-synthesis this check measures in');
  const inline = faces.map((face) => face.replace(/url\("?(\/brand\/fonts\/[^")]+\.woff2)"?\)/g,
    (_, path) => `url(data:font/woff2;base64,${readFileSync(`${root}public${path}`).toString('base64')})`));
  if (inline.some((face) => face.includes('url("/') || face.includes('url(/'))) throw new Error('space: a brand.css font is not a bundled .woff2 under public/brand/fonts');
  return [...inline, synthesis].join('\n');
})();
const APP_FONT_WEIGHTS = [...new Set((APP_FONTS.match(/font-family:\s*Tajawal;[^}]*font-weight:\s*(\d+)/g) ?? []).map((face) => face.match(/(\d+)$/)[1]))];

/** Runs in the page before its own scripts: the app's fonts first in its head (an init script, addAppFonts). */
function addAppFonts(css) {
  const add = () => {
    if (document.getElementById('space-app-fonts')) return true;
    if (!document.head) return false;
    const style = document.createElement('style');
    style.id = 'space-app-fonts';
    style.textContent = css;
    document.head.prepend(style);
    return true;
  };
  if (add()) return;
  const watch = new MutationObserver(() => { if (add()) watch.disconnect(); });
  watch.observe(document, { childList: true, subtree: true });
}

/** Waits until each Tajawal weight of the app's fonts has loaded in the page; throws if one did not. */
async function useAppFonts(page, id) {
  if (!await page.evaluate(() => Boolean(document.getElementById('space-app-fonts')))) throw new Error(`${id}: the app's fonts were not put in the page`);
  const missing = await page.evaluate(async (weights) => {
    await Promise.all(weights.map((weight) => document.fonts.load(`${weight} 16px Tajawal`)));
    await document.fonts.ready;
    const loaded = [...document.fonts].filter((face) => face.family.replace(/["']/g, '') === 'Tajawal' && face.status === 'loaded').map((face) => face.weight);
    return weights.filter((weight) => !loaded.includes(weight));
  }, APP_FONT_WEIGHTS);
  if (missing.length) throw new Error(`${id}: the app's Tajawal ${missing.join(', ')} did not load, so the page would be measured in another font`);
}

/** Runs in the page: true once a title shows and nothing is loading. */
function ready() {
  const main = document.querySelector('main') ?? document.body;
  const title = main && [...main.querySelectorAll('h1')].find((h1) => h1.getBoundingClientRect().height > 0);
  return !!title && !main.querySelector('[aria-busy="true"], .standard-loading') && document.fonts.status === 'loaded';
}

/**
 * Runs in the page: the measures of its first screen, and the details behind each failing count. Keep in step with
 * the description at the top of this file.
 */
function measure({ width, height, sectionBar = true, holeMax = 24 }) {
  // A workspace preview drawing the page alone has no <main>: the page is then under the body.
  const main = document.querySelector('main') ?? document.body;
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
  // Drawn text, with the spaces a person sees between its parts (BW-SPC-4: «وحدات بلا مسؤول 17 افتح الأملاك»).
  const label = (element) => (element.getAttribute('aria-label') || element.innerText || element.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  const title = [...main.querySelectorAll('h1')].find(shown);
  if (!title) return { error: 'no visible page title (h1)' };

  // The page: its task page, or the part of the workspace beside the section bar that holds the title.
  let page = title.closest('.standard-task-page');
  if (!page) {
    page = title;
    while (page.parentElement && page.parentElement !== main && !page.parentElement.querySelector(':scope > .shell-tabs')) page = page.parentElement;
  }
  // A wrapper drawn as `display: contents` (the task boundary) has no box of its own: the page's column is then main's.
  const column = rect(page).width > 2 && rect(page).height > 2 ? rect(page) : rect(main);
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
  const firstBox = onScreen.length ? Math.min(...onScreen.map((box) => rect(box).top)) : height;
  // A section heading or a list's search field right above the first box is that content's own (UI-SPC-4): the frame
  // ends where the nearest of them begins, walking up while each sits within 24 px of what is under it. Other fields
  // and pickers are not: a month picker on its own row is a row of the frame (P13.S1.3).
  const LEADS = 'h2, h3, h4, [role="search"], .standard-field:has(input[type="search"]), input[type="search"]';
  const leadList = onScreen.length ? [...page.querySelectorAll(LEADS)].filter((lead) => shown(lead) && !insideBox(lead)
    && !lead.parentElement?.closest(LEADS) && rect(lead).top >= band.bottom - 1) : [];
  const leads = [];
  let frame = firstBox;
  for (;;) {
    const above = leadList.filter((lead) => !leads.includes(lead) && rect(lead).top < frame && rect(lead).bottom <= frame + 1 && rect(lead).bottom >= frame - 24);
    if (!above.length) break;
    leads.push(...above);
    frame = Math.min(...above.map((lead) => rect(lead).top));
  }

  // Share of the first screen under the frame that the boxes (and their leads) fill, sampled every 4 px.
  let covered = 0, total = 0;
  const boxes = [...onScreen, ...leads].map(rect);
  for (let y = Math.max(frame, 0) + 2; y < height; y += 4) {
    for (let x = column.left + 2; x < column.right; x += 4) {
      total += 1;
      if (boxes.some((box) => x >= box.left && x < box.right && y >= box.top && y < box.bottom)) covered += 1;
    }
  }
  const share = total ? Math.round((covered / total) * 1000) / 10 : 0;

  // Table rows over the whole page (UI-SPC-2): the furthest outside its band, and every one outside it (BW-SPC-2).
  const off = (value, low, high) => Math.max(0, low - value, value - high);
  const sized = (selector, low, high) => [...page.querySelectorAll(selector)].filter(shown)
    .map((tr) => ({ tr, height: Math.round(rect(tr).height), off: off(Math.round(rect(tr).height), low, high) }));
  const bodyRows = sized('table tbody tr', 56, 64);
  const headRows = sized('table thead tr', 40, 44);
  const rowOff = bodyRows.length ? Math.max(...bodyRows.map((row) => row.off)) : null;
  const headOff = headRows.length ? Math.max(...headRows.map((row) => row.off)) : null;
  const rowsOff = bodyRows.filter((row) => row.off > 0);
  const headsOff = headRows.filter((row) => row.off > 0);
  const rowText = (list) => `${list.slice(0, 4).map((row) => `${row.height} px at ${Math.round(rect(row.tr).top)} «${label(row.tr)}»`).join('; ')}${list.length > 4 ? `; and ${list.length - 4} more` : ''}`;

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
  // A section heading is an item of its row (UI-SPC-3, BW-SPC-3): a count chip or «عرض الكل» beside it is not alone,
  // and a heading on a row of its own is a section's title, not a lone row.
  const ATOMS = 'button, a[href], [role="button"], [role="alert"], [role="status"], [role="tablist"], [role="radiogroup"], p, h2, h3, h4, .standard-status-chip, .standard-filter-chip, label.standard-tick, input[type="checkbox"], .standard-field, .standard-picker';
  const NEVER_ALONE = '.standard-field, .standard-picker, h2, h3, h4';
  const atomList = [...page.querySelectorAll(ATOMS)].filter((atom) => {
    if (!shown(atom) || insideBox(atom) || atom.closest('.shell-tabs')) return false;
    if (atom.parentElement?.closest(ATOMS)) return false;
    const box = rect(atom);
    return (box.top + box.bottom) / 2 > band.bottom && box.top < height;
  }).map((atom) => ({ atom, box: rect(atom) })).sort((a, b) => a.box.top - b.box.top);
  const lines = (list) => {
    const found = [];
    for (const item of list) {
      const middle = (item.box.top + item.box.bottom) / 2;
      const into = found.find((line) => middle >= line.top && middle <= line.bottom);
      if (into) { into.items.push(item); into.top = Math.min(into.top, item.box.top); into.bottom = Math.max(into.bottom, item.box.bottom); }
      else found.push({ top: item.box.top, bottom: item.box.bottom, items: [item] });
    }
    return found;
  };
  const rows = lines(atomList);
  const alone = rows.filter((line) => line.items.length === 1 && !line.items[0].atom.matches(NEVER_ALONE));

  const describe = (element) => `${element.tagName.toLowerCase()}${element.getAttribute('role') ? `[role=${element.getAttribute('role')}]` : ''} «${label(element)}»`;

  // Where the app's frame would put this page: under the app's own top bar as drawn, else under the 56 px top bar above
  // a section bar the preview draws, else with its header 8 px under the section bar its route has (56 + 40 + 8), or
  // 8 px under the top bar when its route has none (56 + 8, UI-SPC-1).
  const appBar = [...document.querySelectorAll('.shell-bar')].find(shown);
  const header = title.closest('.standard-page-top, .standard-task-page__header') ?? row;
  const offset = appBar ? 0 : bar ? 56 - rect(bar).top : (sectionBar ? 104 : 64) - Math.min(rect(header).top, band.top);
  // Rows between the section bar (or the top bar) and the title's row, such as a crumb row: part of the frame too.
  // Without either bar the frame starts at the header, so rows above it are the preview's own (UI recheck O-1).
  const ceiling = bar ? rect(bar).bottom : appBar ? rect(appBar).bottom : Infinity;
  const upper = lines([...main.querySelectorAll(ATOMS)].filter((atom) => {
    if (!shown(atom) || atom.closest('.shell-tabs, .shell-bar, .standard-page-top__row, .standard-task-page__header') || atom.parentElement?.closest(ATOMS)) return false;
    const box = rect(atom), centre = (box.left + box.right) / 2;
    return (box.top + box.bottom) / 2 > ceiling && box.bottom <= band.top + 1 && centre >= column.left && centre <= column.right;
  }).map((atom) => ({ atom, box: rect(atom) })).sort((a, b) => a.box.top - b.box.top));
  const rowLine = (line) => `a ${Math.round(line.bottom - line.top)} px row at ${Math.round(line.top + offset)}: ${line.items.map((item) => describe(item.atom)).join(', ')}`;

  // Holes: under a box, before the next box below it, an empty area while a box beside it goes on (RV-QC-BOARD-1).
  // Boxes are compared with the boxes sharing their nearest enclosing box (cards of one board, of one page).
  const allBoxes = [...candidates];
  const parentBox = (element) => { for (let at = element.parentElement; at && at !== page; at = at.parentElement) if (candidates.has(at)) return at; return page; };
  const groups = new Map();
  for (const box of allBoxes) { const parent = parentBox(box); if (!groups.has(parent)) groups.set(parent, []); groups.get(parent).push(box); }
  const overlapX = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left);
  // What a person sees in a gap: text, pictures and controls (a quiet «لا توجد …» line is not empty space).
  const inks = [...page.querySelectorAll('*')].filter((element) => shown(element) && !candidates.has(element)
    && ([...element.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()) || element.matches('img, svg, input, button, select, textarea, canvas, hr')))
    .map(rect);
  let hole = 0, holeAt = '';
  const holes = [];
  for (const [, members] of groups) {
    if (members.length < 3) continue;
    for (const box of members) {
      const b = rect(box);
      const below = members.filter((other) => other !== box && rect(other).top >= b.bottom - 1 && overlapX(rect(other), b) > 8);
      if (!below.length) continue;
      const next = Math.min(...below.map((other) => rect(other).top));
      // The empty runs between the box and the next one below, around any text in the gap.
      const left = b.left + 8, right = b.right - 8;
      const taken = inks.filter((ink) => ink.right > left && ink.left < right && ink.bottom > b.bottom && ink.top < next)
        .map((ink) => [Math.max(ink.top, b.bottom), Math.min(ink.bottom, next)]).sort((x, y) => x[0] - y[0]);
      let from = b.bottom, longest = 0, longestTop = b.bottom;
      for (const [top, bottom] of [...taken, [next, next]]) {
        if (top - from > longest) { longest = top - from; longestTop = from; }
        from = Math.max(from, bottom);
      }
      // Only a hole while a box beside it goes on into that run.
      const beside = members.some((other) => other !== box && overlapX(rect(other), b) <= 8 && rect(other).top < longestTop + 1 && rect(other).bottom > longestTop + 1);
      if (!beside) continue;
      const where = `${Math.round(longest)} px under ${describe(box)} (${Math.round(b.width)} × ${Math.round(b.height)}), before ${describe(below.sort((x, y) => rect(x).top - rect(y).top)[0])}`;
      if (Math.round(longest) > holeMax) holes.push(where);
      if (longest > hole) { hole = longest; holeAt = where; }
    }
  }
  const between = rows.filter((line) => line.bottom <= frame + 1);

  return {
    values: {
      'frame-px': Math.round(frame + offset),
      'section-rows': sectionRows,
      'current-hidden': currentHidden,
      'content-share': share,
      'row-off-px': rowOff,
      'rows-off-count': rowsOff.length,
      'head-off-px': headOff,
      'heads-off-count': headsOff.length,
      'alone-rows': alone.length,
      'header-main': mains.length,
      'header-secondary': others.length,
      'header-menus': menus.length,
      'title-tags': tags.length,
      'hole-px': Math.round(hole),
      'hole-count': holes.length,
    },
    details: {
      // Every row between the page header and the content, with its height: what the builder removes or merges.
      'frame-px': [
        ...(bar ? [`the section bar ends at ${Math.round(rect(bar).bottom + offset)}`] : []),
        ...upper.map((line) => `then ${rowLine(line)}`),
        `the title's row ${Math.round(band.bottom - band.top)} px ends at ${Math.round(band.bottom + offset)}`,
        ...between.map((line) => `then ${rowLine(line)}`),
        // With no row in between, say how much empty space is left instead (UI recheck O-2).
        ...(!between.length && onScreen.length ? [`the space between the header and the content is ${Math.round(frame - band.bottom)} px`] : []),
        onScreen.length ? `content starts at ${Math.round(frame + offset)}: ${describe(leads.length ? leads.sort((a, b) => rect(a).top - rect(b).top)[0] : onScreen.sort((a, b) => rect(a).top - rect(b).top)[0])}` : 'no content box on the first screen',
      ].join('; '),
      'row-off-px': rowText(rowsOff),
      'rows-off-count': rowText(rowsOff),
      'head-off-px': rowText(headsOff),
      'heads-off-count': rowText(headsOff),
      'alone-rows': alone.map((line) => `${Math.round(line.top)} px ${describe(line.items[0].atom)}`).join('; '),
      'header-main': mains.map(describe).join('; '),
      'header-secondary': others.map(describe).join('; '),
      'header-menus': menus.map(describe).join('; '),
      'title-tags': tags.map(describe).join('; '),
      'hole-px': holeAt,
      'hole-count': holes.slice(0, 4).join('; ') + (holes.length > 4 ? `; and ${holes.length - 4} more` : ''),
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
  <div class="shell-bar" style="height:64px">top bar</div>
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
      <h3 data-sample-frame style="margin:8px 0;font-size:16px">قائمة تقود البطاقة</h3>
      <div style="border:1px solid #888;height:300px"><table style="width:100%;border-collapse:collapse">
        <thead><tr style="height:57px"><th>رأس</th></tr></thead><tbody><tr style="height:30px"><td>صف</td></tr><tr style="height:60px"><td>صف</td></tr></tbody>
      </table></div>
      <div style="display:flex;gap:8px;align-items:center;margin:8px 0"><h2 style="margin:0;font-size:18px">قسم</h2><span class="standard-status-chip">1 متأخرة</span></div>
      <h2 style="margin:8px 0;font-size:18px">قسم وحده</h2>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:16px">
        <div style="border:1px solid #888;height:100px"></div><div style="border:1px solid #888;height:200px"></div>
        <div style="grid-column:1/-1;border:1px solid #888;height:80px"></div>
      </div>
      <div style="height:700px"></div>
      <table style="width:100%;border-collapse:collapse"><tbody><tr style="height:100px"><td>صف تحت الشاشة الأولى</td></tr></tbody></table>
    </section>
  </div>
</main></body></html>`;
const SAMPLE_EXPECTED = {
  // The 100 px row far under the first screen counts (UI-SPC-2): 36 px over 64, with the 30 px row two rows off.
  'section-rows': 2, 'current-hidden': 0, 'row-off-px': 36, 'rows-off-count': 2, 'head-off-px': 13, 'heads-off-count': 1,
  // The sentence and the tab list are alone; the heading with its chip and the heading on its own row are not.
  'alone-rows': 2,
  'header-main': 2, 'header-secondary': 1, 'header-menus': 1, 'title-tags': 4, 'empty-menus': 1,
  // The short card's 100 px under the tall one's 200, plus the 16 px gap, before the full-width card; one such card.
  'hole-px': 116, 'hole-count': 1,
};

async function selfTest(browser) {
  const { context, page } = await openSteadyPage(browser, { viewport: { width: WIDTH, height: HEIGHT } });
  try {
    await page.setContent(SAMPLE);
    const result = await page.evaluate(measure, { width: WIDTH, height: HEIGHT, holeMax: SPACE_LIMITS['hole-px'].max });
    if (result.error) throw new Error(result.error);
    const values = { ...result.values, 'empty-menus': await emptyMenus(page, result.menus) };
    // The frame ends at the heading right above the first card (UI-SPC-4).
    const card = await page.evaluate(() => Math.round(document.querySelector('[data-sample-frame]').getBoundingClientRect().top));
    const wrong = Object.entries({ ...SAMPLE_EXPECTED, 'frame-px': card }).filter(([measure, value]) => values[measure] !== value)
      .map(([measure, value]) => `${measure} ${values[measure]} (expected ${value})`);
    if (!(values['content-share'] > 0 && values['content-share'] < 100)) wrong.push(`content-share ${values['content-share']} (expected between 0 and 100)`);
    if (wrong.length) throw new Error(`the measuring code no longer measures its own sample page: ${wrong.join(', ')}`);
  } finally {
    await context.close();
  }
}

/** target: { key, url, pm } — a PM page of the use-of-space preview (pm: its id) or a workspace's representative. */
async function measurePage(browser, origin, { key: id, url, pm, bar = true }) {
  const at = { width: WIDTH, height: HEIGHT, sectionBar: bar, holeMax: SPACE_LIMITS['hole-px'].max };
  const { context, page } = await openSteadyPage(browser, { viewport: { width: WIDTH, height: HEIGHT } });
  await context.addInitScript(addAppFonts, APP_FONTS);
  const errors = [];
  const outside = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    const target = new URL(request.url());
    if (!['http:', 'https:'].includes(target.protocol)) return;
    // Vite serving a source module (a preview importing api/_lib code) is not a call to the server.
    if (target.origin === origin && request.resourceType() === 'script') return;
    if (target.origin !== origin || target.pathname.startsWith('/api/') || target.pathname.startsWith('/rest/')) outside.push(request.url());
  });
  try {
    await page.goto(`${origin}${url}`, { waitUntil: 'networkidle' });
    if (pm) {
      const served = await page.evaluate(() => window.spacePreview?.page);
      if (served !== pm) throw new Error(`the preview opened ${served} instead`);
    }
    await page.waitForFunction(ready, null, { timeout: 60000 });
    await useAppFonts(page, id);
    if (pm && OPEN[pm]) await OPEN[pm](page);
    await page.waitForFunction(ready, null, { timeout: 60000 });
    await settle(page, id);
    // Measured twice, a moment apart: a page still moving is not measured.
    let first = await page.evaluate(measure, at);
    for (let attempt = 0; ; attempt += 1) {
      await page.waitForTimeout(400);
      await settle(page, id);
      const second = await page.evaluate(measure, at);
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
  const executablePath = fromLog ? null : browserExecutable();
  if (!fromLog && !executablePath) throw new Error('No Chromium-based browser found; set DESIGN_BROWSER_EXE');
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

  // A GitHub run's own measures: nothing is measured here.
  if (fromLog) {
    const measured = measuresFromLog(readFileSync(fromLog, 'utf8'));
    console.log(`space: ${Object.keys(measured).length} pages from ${fromLog}, measured in GitHub's screen image`);
    return finish(measured, baseline, true);
  }

  const server = await startServer();
  // The browser starts inside the try, so a launch that fails still stops this check's Vite (RV-SPC-3).
  let browser = null;
  const current = {};
  const details = {};
  const addresses = {};
  const problems = [];
  try {
    browser = await chromium.launch({ executablePath, headless: true });
    await selfTest(browser);
    const { context, page } = await openSteadyPage(browser, { viewport: { width: WIDTH, height: HEIGHT } });
    await page.goto(`${server.origin}${previewPath}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Array.isArray(window.spacePreview?.pages), null, { timeout: 60000 });
    const pmPages = await page.evaluate(() => window.spacePreview.pages);
    await context.close();
    const targets = [
      ...pmPages.map((id) => ({ key: `pm/${id}`, url: `${previewPath}?page=${encodeURIComponent(id)}`, pm: id })),
      ...REPRESENTATIVES,
    ];
    // --pages takes a PM page by its id (today) or any page by its key (pm/today, hr/people).
    const named = only.map((name) => (name.includes('/') ? name : `pm/${name}`));
    const unknown = named.filter((key) => !targets.some((target) => target.key === key));
    if (unknown.length) throw new Error(`--pages names pages the check does not have: ${unknown.join(', ')}`);
    for (const target of named.length ? targets.filter((candidate) => named.includes(candidate.key)) : targets) {
      try {
        const result = await measurePage(browser, server.origin, target);
        current[target.key] = result.values;
        details[target.key] = result.details;
        addresses[target.key] = `${server.origin}${target.url}`;
      } catch (error) {
        problems.push(`${target.key}: ${error.message}`);
      }
    }
  } finally {
    await browser?.close();
    server.child?.kill('SIGTERM');
  }

  console.log(`P13 Use of space at ${WIDTH} × ${HEIGHT}, Arabic (limits: ${SPACE_MEASURES.map((measure) => `${measure} ${'max' in SPACE_LIMITS[measure] ? '≤' : '≥'} ${SPACE_LIMITS[measure].max ?? SPACE_LIMITS[measure].min}`).join(', ')})`);
  for (const [page, values] of Object.entries(current)) {
    const line = SPACE_MEASURES.map((measure) => `${measure} ${show(values[measure])}${withinLimit(measure, values[measure]) ? '' : '✗'}`).join('  ');
    console.log(`  ${page}: ${line}`);
    const failing = SPACE_MEASURES.filter((measure) => !withinLimit(measure, values[measure]));
    if (failing.length) console.log(`      open ${addresses[page]} at ${WIDTH} × ${HEIGHT}`);
    for (const measure of failing) {
      const text = details[page][measure];
      console.log(`      ${measure}: ${text ? `${text}. ` : ''}Fix: ${SPACE_LIMITS[measure].fix}`);
    }
  }
  if (problems.length) throw new Error(`space: could not measure\n  ${problems.join('\n  ')}`);
  if (only.length) return;
  // In the image, the measures on one line, so a gain is recorded from this run's log (--from-log).
  if (onBaselineMachine) console.log(`${MEASURES_MARK}${JSON.stringify(current)}`);
  finish(current, baseline, onBaselineMachine);
}

/** Records (with --update-baseline) or compares `current`; `strict` when it was measured where the baseline was. */
function finish(current, baseline, strict) {
  if (updating) {
    const next = loweredSpace(current, baseline ?? { pages: [], failing: {} }, baseline ? adding : Object.keys(current), reason);
    writeFileSync(baselineFile, `${JSON.stringify(next, null, 2)}\n`);
    console.log(`space: wrote ${BASELINE}`);
    return;
  }
  const { failures, gains, listed } = compareSpace(current, baseline);
  if (!strict) {
    if (failures.length || gains.length) {
      console.log(`space: notes, not a result: the baseline holds GitHub's screen image's numbers, and this machine (${process.platform}) draws text a few pixels differently, so these differences decide nothing here; GitHub's run decides:\n  ${[...failures.filter((line) => !listed.includes(line)), ...gains].join('\n  ')}`);
    }
    if (listed.length) {
      console.log(`space: FAILED\n  ${listed.join('\n  ')}`);
      process.exitCode = 1;
    } else console.log('space: passed here (the self-test, every page measured, the page list); the values are compared on GitHub');
    return;
  }
  const record = fromLog ? `node scripts/product/rendered/space.mjs --update-baseline --from-log ${fromLog}`
    : process.env.GITHUB_ACTIONS !== 'true' ? 'node scripts/product/rendered/space.mjs --update-baseline'
    : 'gh run view <this run> --log-failed > space.log, then node scripts/product/rendered/space.mjs --update-baseline --from-log space.log (it reads the SPACE-MEASURES line above)';
  if (gains.length) console.log(`space: better than recorded; record it and commit the file: ${record}. A content-share gain that comes only from more sample rows is not a gain: change the layout, not the sample data (UI-SPC-6):\n  ${gains.join('\n  ')}`);
  if (failures.length) console.log(`space: FAILED\n  ${failures.join('\n  ')}`);
  if (failures.length || gains.length) process.exitCode = 1;
  else console.log('space: passed');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
