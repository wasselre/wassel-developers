#!/usr/bin/env node
/**
 * Rendered check of the property record boards' card packing (owner, 8 Dec 2026: "In a lot of pages, there are these
 * empty areas between boxes. It should be fixed."; PmCard sizes on the shared board, standardPm.tsx and pmBoardPack.ts).
 * It covers every board: the property finance overview (design-standard-property-preview.html?screen=finance), the
 * month close task opened from it, and the lease's rent page (property-management-preview.html). Starts its own Vite
 * on a free port bound to 127.0.0.1 (or uses DESIGN_PREVIEW_URL) and checks, in Arabic and English:
 *   - with the board about 972 px wide (the app at 1366 × 900 with its side menu open) and 1302 px wide (the menu
 *     folded), and 836 px wide (six columns): no card has more than 24 px of empty space between it and the card under it; no empty area is left
 *     between cards, beside them as well as under them (the lease's board also shaped as TEST's lease with promises,
 *     RV-QC-BOARD-1); no card holds more than 24 px of empty space inside it (a card
 *     is never stretched, UI-BP-1); cards keep the page's order (a later card never starts above an earlier one), so
 *     reading and tab order follow what is seen;
 *   - on the finance overview, when a short card grows (a list loads more rows), the board packs again with the same
 *     limits, and again when it shrinks back; when a card's list empties, that card is its one quiet line and the board
 *     packs again with the same limits;
 *   - at the phone size: one column, every card the board's full width, 16 to 24 px between cards;
 *   - no sideways scroll, no page error, and no request leaves the preview.
 * Without the packing the first board already fails (29 px under «دفعات الملاك» and «الفواتير»), and stretching the
 * last card of a short stack instead fails the inside check. The phone size is DESIGN_PHONE_SIZE (default 390x844).
 * Exits 1 on failure.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const previewPath = '/design-standard-property-preview.html';
const previewSource = '/src/dev/screens/property/preview.tsx';
const PHONE = (() => {
  const [width, height] = String(process.env.DESIGN_PHONE_SIZE || '390x844').split('x').map(Number);
  return [width || 390, height || 844];
})();
// The preview has no side menu and 32 px either side of the page: 1036 gives the 972 px board the app gives at 1366
// with its side menu open; 1366 the board with the menu folded; 900 an 836 px board, which has six columns.
const SIZES = [[1036, 900], [1366, 900], [900, 900], PHONE];
const LANGS = ['ar', 'en'];
const MAX_GAP = 24;
const MAX_INSIDE = 24;
const BOARDS = [
  { key: 'finance overview', path: `${previewPath}?screen=finance`, root: '.pm-standard--board', grows: true },
  { key: 'month close', path: `${previewPath}?screen=finance`, root: '.pm-owner-money', open: { ar: 'إقفال شهر', en: 'Close a month' } },
  { key: 'lease rent', path: '/property-management-preview.html?rent=1&section=rent&pm-rent-x-lease=l2', root: '.pm-standard--board', promises: true },
];
const gridIn = (root) => `${root} > .standard-screen-state > .standard-screen-state__content`;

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
    if (!await servesPreview(`${origin}${previewPath}`)) throw new Error('DESIGN_PREVIEW_URL does not serve the property preview');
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
    throw new Error('Vite did not serve the property preview within 30 seconds');
  } catch (error) {
    child.kill('SIGTERM');
    throw error;
  }
}

const outside = [];
let origin = '';

async function openBoard(browser, board, width, height, lang) {
  const { context, page } = await openSteadyPage(browser, { viewport: { width, height } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    const target = new URL(request.url());
    if (!['http:', 'https:'].includes(target.protocol)) return;
    if (target.origin !== origin || target.pathname.startsWith('/api/') || target.pathname.startsWith('/rest/')) outside.push(request.url());
  });
  const url = `${board.path}&lang=${lang}`;
  await page.goto(`${origin}${url}`, { waitUntil: 'networkidle' });
  await page.locator('.pm-standard--board .pm-standard__card').first().waitFor({ state: 'visible', timeout: 60000 });
  await page.evaluate(() => document.fonts.ready);
  await settle(page, url);
  if (board.open) {
    // The month close task opens from the overview's own button, or from «إجراءات أخرى» where the row keeps it.
    const label = board.open[lang];
    const direct = page.getByRole('button', { name: label, exact: true });
    if (await direct.count()) await direct.first().click();
    else {
      await page.getByRole('button', { name: lang === 'ar' ? 'إجراءات أخرى' : 'More actions' }).first().click();
      await page.getByRole('menuitem', { name: label, exact: true }).first().click();
    }
    await page.locator(`${board.root} .pm-standard__card`).first().waitFor({ state: 'visible', timeout: 30000 });
    await settle(page, url);
  }
  await frames(page);
  return { page, context, errors };
}

/** Three animation frames: the board packs on the frame after a card's size changes. */
function frames(page) {
  return page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))));
}

/**
 * The board's grid, its columns, and each card's box in page order, with the space between it and the card under it,
 * the empty space inside it (under its last part), and any empty area between cards: a point of the board more than
 * 20 px from every card (so not in a 16–19 px gap) with a card further down at the same place.
 */
function measure(page, root) {
  return page.evaluate((selector) => {
    const grid = Array.from(document.querySelectorAll(selector)).find((element) => element.getBoundingClientRect().height > 0);
    if (!grid) return null;
    const template = getComputedStyle(grid).gridTemplateColumns;
    const columns = template && template !== 'none' ? template.trim().split(/\s+/).length : 1;
    const gridBox = grid.getBoundingClientRect();
    const cards = Array.from(grid.children)
      .map((card) => ({ name: (card.querySelector('h2')?.textContent || card.getAttribute('aria-label') || card.className).trim().slice(0, 40), box: card.getBoundingClientRect() }))
      .filter((card) => card.box.height > 0);
    const gaps = cards.map((card) => {
      let under = null;
      for (const other of cards) {
        if (other === card) continue;
        const shared = Math.min(card.box.right, other.box.right) - Math.max(card.box.left, other.box.left);
        if (shared > 1 && other.box.top >= card.box.bottom - 0.5 && (!under || other.box.top < under.box.top)) under = other;
      }
      return under ? { from: card.name, to: under.name, gap: under.box.top - card.box.bottom } : null;
    }).filter(Boolean);
    const inside = Array.from(grid.children).filter((card) => card.classList.contains('pm-standard__card') && card.getBoundingClientRect().height > 0).map((card) => {
      const box = card.getBoundingClientRect();
      const style = getComputedStyle(card);
      const parts = Array.from(card.children).map((part) => part.getBoundingClientRect()).filter((part) => part.height > 0);
      const end = parts.length ? Math.max(...parts.map((part) => part.bottom)) : box.top;
      const space = box.bottom - parseFloat(style.borderBottomWidth) - parseFloat(style.paddingBottom) - end;
      return { name: (card.querySelector('h2')?.textContent || '').trim().slice(0, 40), space, height: box.height };
    });
    const empty = [];
    if (columns > 1) {
      for (let y = gridBox.top + 4; y < gridBox.bottom; y += 8) {
        for (let x = gridBox.left + 4; x < gridBox.right; x += 8) {
          const near = cards.some(({ box }) => x >= box.left - 20 && x <= box.right + 20 && y >= box.top - 20 && y <= box.bottom + 20);
          if (near) continue;
          const below = cards.find(({ box }) => box.top > y && x >= box.left && x <= box.right);
          if (below) empty.push({ x: Math.round(x - gridBox.left), y: Math.round(y - gridBox.top), above: below.name });
        }
      }
    }
    return {
      columns,
      width: gridBox.width,
      cards: cards.map((card) => ({ name: card.name, top: card.box.top, left: card.box.left, width: card.box.width, height: card.box.height })),
      gaps,
      inside,
      empty,
      sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  }, gridIn(root));
}

function checkPacked(facts, label, least = 4) {
  if (!facts) throw new Error(`${label}: no board grid on the page`);
  if (facts.cards.length < least) throw new Error(`${label}: only ${facts.cards.length} cards on the board; the fixture should show the board's cards`);
  if (facts.sideways > 1) throw new Error(`${label}: the page scrolls sideways by ${Math.round(facts.sideways)} px`);
  const worst = facts.gaps.reduce((most, gap) => gap.gap > most.gap ? gap : most, { gap: 0 });
  if (worst.gap > MAX_GAP + 0.5) throw new Error(`${label}: ${Math.round(worst.gap)} px of empty space between «${worst.from}» and «${worst.to}» under it, over ${MAX_GAP} (owner, 8 Dec 2026): ${JSON.stringify(facts.gaps.map((gap) => `${gap.from}→${gap.to} ${Math.round(gap.gap)}`))}`);
  facts.cards.forEach((card, index) => {
    const earlier = facts.cards.slice(0, index).find((other) => other.top > card.top + 0.5);
    if (earlier) throw new Error(`${label}: «${card.name}» comes after «${earlier.name}» on the page but starts above it, so the order seen is not the reading order`);
  });
  const padded = facts.inside.find((card) => card.space > MAX_INSIDE + 0.5);
  if (padded) throw new Error(`${label}: «${padded.name}» holds ${Math.round(padded.space)} px of empty space under its content, over ${MAX_INSIDE}; a card is never stretched to fill a column (UI-BP-1)`);
  if (facts.empty.length) {
    const first = facts.empty[0];
    throw new Error(`${label}: an empty area between cards (${facts.empty.length} points 8 px apart, the first ${first.x},${first.y} px into the board, above «${first.above}») (owner, 8 Dec 2026)`);
  }
}

async function checkBoard(browser, board, [width, height], lang) {
  const label = `${board.key} ${width}x${height} ${lang}`;
  const least = board.grows ? 4 : 2;
  const opened = await openBoard(browser, board, width, height, lang);
  const { page } = opened;
  const facts = await measure(page, board.root);
  checkPacked(facts, label, least);
  if (facts.columns === 1) {
    const narrow = facts.cards.find((card) => Math.abs(card.width - facts.width) > 1);
    if (narrow) throw new Error(`${label}: one column, but «${narrow.name}» is ${Math.round(narrow.width)} px of the board's ${Math.round(facts.width)}`);
    const tight = facts.gaps.find((gap) => gap.gap < 15.5);
    if (tight) throw new Error(`${label}: only ${Math.round(tight.gap)} px between «${tight.from}» and «${tight.to}»`);
    if (width > 700) throw new Error(`${label}: the board is one column at ${width} px`);
  } else {
    if (width <= PHONE[0]) throw new Error(`${label}: ${facts.columns} columns on a phone`);
    if (board.promises) {
      // RV-QC-BOARD-1: on TEST a lease with promises shows Promises and Disputes full width, after a follow-up log that
      // is taller than the small Lease card beside it (Lease 177, log 358 px). This preview's lease has no promises,
      // so the two cards take their full-width form and the log grows by 80 px, to TEST's length.
      const shaped = await page.evaluate(({ selector, titles }) => {
        const grid = Array.from(document.querySelectorAll(selector)).find((element) => element.getBoundingClientRect().height > 0);
        const cards = Array.from(grid.children);
        const full = cards.filter((card) => titles.includes((card.querySelector('h2')?.textContent || '').trim()));
        const log = cards.find((card) => card.dataset.pmSize === 'wide');
        const lease = cards.find((card) => card.dataset.pmSize === 'small');
        if (full.length !== 2 || !log || !lease) return false;
        for (const card of full) delete card.dataset.pmSize;
        const filler = document.createElement('div');
        filler.dataset.checkGrow = '';
        filler.style.height = '80px';
        log.append(filler);
        return true;
      }, { selector: gridIn(board.root), titles: lang === 'ar' ? ['الوعود', 'الاعتراضات'] : ['Promises', 'Disputes'] });
      if (!shaped) throw new Error(`${label}: the lease's board should show a small Lease card, a wide follow-up log, Promises and Disputes`);
      await frames(page);
      checkPacked(await measure(page, board.root), `${label}, with promises and a follow-up log as long as TEST's (RV-QC-BOARD-1)`, least);
    }
    if (board.grows) {
      // A list that loads more rows: the first card that has another card beside it grows by 240 px, then shrinks back.
      for (const grow of [240, 0]) {
        await page.evaluate(({ selector, extra }) => {
          const grid = Array.from(document.querySelectorAll(selector)).find((element) => element.getBoundingClientRect().height > 0);
          const cards = Array.from(grid.children);
          const box = (card) => card.getBoundingClientRect();
          const target = cards.find((card) => box(card).width < box(grid).width - 1 && card.classList.contains('pm-standard__card'));
          let filler = target.querySelector('[data-check-grow]');
          if (!filler) { filler = document.createElement('div'); filler.dataset.checkGrow = ''; target.append(filler); }
          filler.style.height = `${extra}px`;
        }, { selector: gridIn(board.root), extra: grow });
        await frames(page);
        checkPacked(await measure(page, board.root), `${label}, a card ${grow ? 'grown by 240 px' : 'shrunk back'}`, least);
      }
      // A list that empties: each small card in turn shows only its heading and one quiet line, and stays that size.
      const smalls = await page.evaluate((selector) => {
        const grid = Array.from(document.querySelectorAll(selector)).find((element) => element.getBoundingClientRect().height > 0);
        return Array.from(grid.children).filter((card) => card.dataset.pmSize === 'small').length;
      }, gridIn(board.root));
      if (smalls < 1) throw new Error(`${label}: no small card to empty; the fixture should show the overview's small cards`);
      for (let at = 0; at < smalls; at += 1) {
        const line = await page.evaluate(({ selector, index, text }) => {
          const grid = Array.from(document.querySelectorAll(selector)).find((element) => element.getBoundingClientRect().height > 0);
          const card = Array.from(grid.children).filter((child) => child.dataset.pmSize === 'small')[index];
          for (const part of Array.from(card.children).slice(1)) { part.dataset.checkHidden = ''; part.style.display = 'none'; }
          const quiet = document.createElement('p');
          quiet.dataset.checkEmpty = '';
          quiet.style.margin = '0';
          quiet.textContent = text;
          card.append(quiet);
          const style = getComputedStyle(card);
          // Its own height as one line: heading, the card's gap, the line, its padding and border.
          const own = card.querySelector('.pm-standard__head').getBoundingClientRect().height + parseFloat(style.rowGap || '0')
            + quiet.getBoundingClientRect().height + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
            + parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
          return { name: (card.querySelector('h2')?.textContent || '').trim().slice(0, 40), own };
        }, { selector: gridIn(board.root), index: at, text: lang === 'ar' ? 'لا توجد سجلات.' : 'Nothing here.' });
        await frames(page);
        const emptied = await measure(page, board.root);
        checkPacked(emptied, `${label}, «${line.name}» emptied`, least);
        const card = emptied.inside.find((entry) => entry.name === line.name);
        if (!card || card.height > line.own + 1) throw new Error(`${label}, «${line.name}» emptied: ${Math.round(card?.height ?? 0)} px tall, more than its one quiet line (${Math.round(line.own)} px) (P13.S4.5)`);
        await page.evaluate(({ selector, index }) => {
          const grid = Array.from(document.querySelectorAll(selector)).find((element) => element.getBoundingClientRect().height > 0);
          const card = Array.from(grid.children).filter((child) => child.dataset.pmSize === 'small')[index];
          card.querySelector('[data-check-empty]')?.remove();
          for (const part of Array.from(card.querySelectorAll('[data-check-hidden]'))) { part.style.display = ''; delete part.dataset.checkHidden; }
        }, { selector: gridIn(board.root), index: at });
        await frames(page);
      }
    }
  }
  await opened.context.close();
  if (opened.errors.length) throw new Error(`${label}: page errors ${opened.errors.slice(0, 3).join(' | ')}`);
  console.log(`ok ${label}: ${facts.columns} column${facts.columns === 1 ? '' : 's'}, ${facts.cards.length} cards, at most ${Math.round(Math.max(0, ...facts.gaps.map((gap) => gap.gap)))} px between stacked cards, at most ${Math.round(Math.max(0, ...facts.inside.map((card) => card.space)))} px empty inside a card`);
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED property board rendered checks: no installed Chromium or Edge browser found';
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
    for (const board of BOARDS) {
      for (const size of SIZES) {
        for (const lang of LANGS) await checkBoard(browser, board, size, lang);
      }
    }
    if (outside.length) throw new Error(`property preview: requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
    console.log('ok property preview: no request to another origin, /api or /rest');
    console.log('Property board rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(`FAIL property board rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
