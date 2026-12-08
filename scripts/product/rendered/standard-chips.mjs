#!/usr/bin/env node
/**
 * Rendered check of the shared status chip (P11.1, P11.2), on design-standard-header-preview.html?view=chips.
 * pm-lease UI-P13-8 / BW-P13-3: «مسدد جزئياً متأخرة 5 أيام» broke onto two lines (42 px) in a 128 px list column and
 * made the row about 71 px. Starts its own Vite on a free port bound to 127.0.0.1 (or uses DESIGN_PREVIEW_URL) and
 * checks, at the phone size, 1024×768 and 1366×900, in Arabic and English:
 *   - every chip of the rent schedule is one line of 28 px, nothing in it cut, its lateness in words;
 *   - computer: every row of the list is as tall as the row whose chip is shortest; squeezed until each column is at
 *     its least width, the status column widens to fit its chips (each still one whole line) and the rows keep their
 *     height, while the list's own box scrolls sideways, as it does for a heading (P13.S5.1);
 *   - phone: each card's chip is one whole line inside its card;
 *   - in a box too narrow for it, the chip stays one line of 28 px inside the box: its label ends in «…», its lateness
 *     stays whole (P11.2), and pointing at it shows the whole text; pointing at a whole chip shows no tooltip;
 *   - in a flex row inside a one-column grid sized by its content, the chip never widens the box (Marketing home);
 *   - in a plain table that is not the shared DataList, chips stay whole and the table's box scrolls (RV-CHIP-1);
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
const previewPath = '/design-standard-header-preview.html';
const previewSource = '/src/dev/screens/standardheader/preview.tsx';
const PHONE = (() => {
  const setting = process.env.DESIGN_PHONE_SIZE?.trim() || '390x844';
  const match = /^(\d{3})x(\d{3,4})$/.exec(setting);
  if (!match || Number(match[1]) > 767) throw new Error(`DESIGN_PHONE_SIZE must be a phone size such as 360x740, not ${JSON.stringify(setting)}`);
  return [Number(match[1]), Number(match[2])];
})();
const SIZES = [PHONE, [1024, 768], [1366, 900]];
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

const WORDS = {
  ar: { chips: ['مسدد', 'مسدد جزئياً متأخرة 5 أيام', 'غير مسدد متأخرة 40 يوماً', 'مسدد جزئياً', 'قادم'], narrow: 'مسدد جزئياً متأخرة 5 أيام', late: 'متأخرة 5 أيام' },
  en: { chips: ['Paid', 'Part paid 5 days late', 'Unpaid 40 days late', 'Part paid', 'Upcoming'], narrow: 'Part paid 5 days late', late: '5 days late' },
};

/** Runs in the page: each chip's text, size, lines and whether a part of it is cut. */
function readChips(chips) {
  return chips.map((chip) => {
    const own = chip.getBoundingClientRect();
    const parts = [...chip.children];
    const range = document.createRange();
    range.selectNodeContents(chip);
    const lines = new Set([...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top + rect.height / 2))).size;
    const holder = chip.closest('td, .standard-data-list__card, .header-preview__narrow')?.getBoundingClientRect();
    return {
      text: parts.map((part) => part.textContent.trim()).filter(Boolean).join(' '),
      height: own.height,
      lines,
      cut: parts.map((part) => part.scrollWidth > part.clientWidth + 1),
      inside: !holder || (own.left >= holder.left - 0.5 && own.right <= holder.right + 0.5),
      row: chip.closest('tr')?.getBoundingClientRect().height ?? null,
      title: chip.getAttribute('title'),
    };
  });
}

function oneWholeLine(chip, label, what) {
  if (chip.lines !== 1 || chip.height < 27.5 || chip.height > 28.5) throw new Error(`${label}: ${what} «${chip.text}» is not one line of 28 px (P11.1): ${JSON.stringify(chip)}`);
  if (chip.cut.some(Boolean) || !chip.inside) throw new Error(`${label}: ${what} «${chip.text}» is cut or leaves its place: ${JSON.stringify(chip)}`);
}

async function checkChips(browser, width, height, lang) {
  const words = WORDS[lang], phone = width < 768, label = `chips ${width}x${height} ${lang}`;
  const opened = await openPage(browser, width, height, `?view=chips${lang === 'en' ? '&lang=en' : ''}`);
  const { page } = opened;

  const listed = await page.locator('.standard-data-list .standard-status-chip').evaluateAll(readChips);
  if (JSON.stringify(listed.map((chip) => chip.text)) !== JSON.stringify(words.chips)) throw new Error(`${label}: the schedule's chips are ${JSON.stringify(listed.map((chip) => chip.text))}, not ${JSON.stringify(words.chips)} (P11.2: lateness in words)`);
  for (const chip of listed) oneWholeLine(chip, label, phone ? "a card's chip" : "a list's chip");

  if (!phone) {
    // Every row as tall as the row whose chip is shortest («قادم»): a long chip adds no line (UI-P13-8: 71 px).
    const rows = listed.map((chip) => chip.row);
    const least = Math.min(...rows);
    if (rows.some((row) => row > least + 1.5)) throw new Error(`${label}: a row with a long chip is taller than the others: ${JSON.stringify(rows)}`);
    // Squeeze the list until every column is at its least width: the status column widens to fit its chips and the
    // list's own box scrolls sideways, as for a heading (P13.S5.1, RV-1).
    const table = page.locator('.standard-data-list__table').first();
    const kept = await table.evaluate((element) => {
      const box = element.parentElement, kept = [box.style.width, element.style.minWidth];
      box.style.width = '320px'; element.style.minWidth = '0';
      return kept;
    });
    const squeezed = {
      chips: await table.locator('.standard-status-chip').evaluateAll(readChips),
      scrolls: await table.evaluate((element) => element.parentElement.scrollWidth > element.parentElement.clientWidth),
    };
    await table.evaluate((element, [width, minWidth]) => { element.parentElement.style.width = width; element.style.minWidth = minWidth; }, kept);
    if (!squeezed.scrolls) throw new Error(`${label}: the squeezed list's box does not scroll sideways`);
    for (const chip of squeezed.chips) oneWholeLine(chip, label, "a squeezed list's chip");
    const squeezedRows = squeezed.chips.map((chip) => chip.row);
    if (squeezedRows.some((row, index) => Math.abs(row - rows[index]) > 1.5)) throw new Error(`${label}: squeezing the list changed its rows' height: ${JSON.stringify({ rows, squeezedRows })}`);
    console.log(`ok ${label}: ${listed.length} chips each one line of 28 px; rows ${least}–${Math.max(...rows)} px, unchanged when squeezed (the column widens, the box scrolls)`);
  } else {
    console.log(`ok ${label}: ${listed.length} card chips each one whole line of 28 px inside their cards`);
  }

  // A box too narrow for the chip: one line inside the box, its label cut with «…», its lateness whole. The second box
  // is a flex row in a one-column grid sized by its content: the chip must not widen it (Marketing home grew to 321 px
  // at 320 when the chip could not shrink).
  const grid = await page.locator('.header-preview__narrow--grid').evaluate((box) => ({ width: box.getBoundingClientRect().width, chip: box.querySelector('.standard-status-chip').getBoundingClientRect(), own: box.getBoundingClientRect() }));
  if (grid.width > 140.5 || grid.chip.left < grid.own.left - 0.5 || grid.chip.right > grid.own.right + 0.5) throw new Error(`${label}: in a one-column grid the chip widened its box or left it: ${JSON.stringify(grid)}`);
  // A plain table that is not the shared DataList (Marketing's .app-table): its chips stay whole, one line of 28 px, and
  // its box scrolls sideways instead (P13.S5.1, RV-CHIP-1: they were cut to one letter at 360).
  const plain = {
    chips: await page.locator('.header-preview__table-box .standard-status-chip').evaluateAll(readChips),
    scrolls: await page.locator('.header-preview__table-box').evaluate((box) => box.scrollWidth > box.clientWidth),
  };
  if (plain.chips.length !== 2 || !plain.scrolls) throw new Error(`${label}: the plain table's box should hold two chips and scroll sideways: ${JSON.stringify(plain)}`);
  for (const chip of plain.chips) oneWholeLine(chip, label, "a plain table's chip");
  const narrowChip = page.locator('.header-preview__narrow:not(.header-preview__narrow--grid) .standard-status-chip');
  const [before] = await narrowChip.evaluateAll(readChips);
  if (before.lines !== 1 || before.height < 27.5 || before.height > 28.5 || !before.inside) throw new Error(`${label}: in a narrow box the chip is not one line of 28 px inside the box (P11.1): ${JSON.stringify(before)}`);
  if (before.text !== words.narrow || !before.cut[0] || before.cut[1]) throw new Error(`${label}: in a narrow box the chip should cut its label and keep «${words.late}» whole (P11.2): ${JSON.stringify(before)}`);
  if (before.title) throw new Error(`${label}: the narrow chip has a tooltip before anyone points at it`);
  await narrowChip.hover();
  const shown = await narrowChip.getAttribute('title');
  if (shown !== words.narrow) throw new Error(`${label}: pointing at the cut chip shows ${JSON.stringify(shown)}, not its whole text «${words.narrow}»`);
  const wholeChip = page.locator('.standard-data-list .standard-status-chip').nth(1);
  await wholeChip.hover();
  if (await wholeChip.getAttribute('title')) throw new Error(`${label}: pointing at a whole chip shows a tooltip it does not need`);
  console.log(`ok ${label}: in a ${Math.round(await page.locator('.header-preview__narrow').first().evaluate((box) => box.clientWidth))} px box the chip keeps one line, cuts its label, keeps «${words.late}» and shows the whole text when pointed at; in a one-column grid it keeps the box ${Math.round(grid.width)} px; in a plain table its chips stay whole and the box scrolls`);

  const overflow = await page.evaluate(() => ({ page: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), viewport: window.innerWidth }));
  if (overflow.page > overflow.viewport) throw new Error(`${label}: no-sideways-scroll scrollWidth ${overflow.page} exceeds ${overflow.viewport}`);
  await close(opened, label);
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED standard status chip rendered checks: no installed Chromium or Edge browser found';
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
      for (const lang of LANGS) await checkChips(browser, width, height, lang);
    }
    if (outside.length) throw new Error(`chips preview: requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
    console.log('ok chips preview: no request to another origin, /api or /rest');
    console.log('Standard status chip rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(`FAIL standard status chip rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
