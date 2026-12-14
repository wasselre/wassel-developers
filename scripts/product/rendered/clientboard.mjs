#!/usr/bin/env node
/*
 * Rendered check for the clients board (ClientBoard, the «لوحة» layout of Sales → My Clients) on its sample-data
 * preview, design-standard-clientboard-preview.html. Starts its own Vite on a free 127.0.0.1 port, opens the preview
 * at 390×844 and 1366×900 in Arabic and English, and checks: one main button, tap sizes (44 phone / 40 computer),
 * no sideways scroll, contrast, no cut-off text, B1 colours and 13 px text on the board, no request leaving the
 * preview, and the board's flows (open, call, record the result keeping the list's query, WhatsApp, financing,
 * folded columns, show more). Exits 1 on failure.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { freePort, openSteadyPage, settle } from '../check-design-rendered.mjs';

// DESIGN_PHONE_WIDTH tries a narrower phone (e.g. 360); DESIGN_CPU_THROTTLE=<rate> slows the page (openSteadyPage).
const PHONE_WIDTH = Number(process.env.DESIGN_PHONE_WIDTH || 390);
const isPhone = (width) => width < 768;

const root = fileURLToPath(new URL('../../..', import.meta.url));
const previewPath = '/design-standard-clientboard-preview.html';
const previewSource = '/src/dev/screens/clientboard/clientBoardScreenPreview.tsx';

/** B1: the only colours the board may paint (plus fully transparent). */
const PALETTE = new Set([
  '248,245,233', '255,255,255', '48,40,32', '107,66,38', '232,217,192',
  '184,115,79', '142,47,34', '246,222,216', '47,86,52', '226,236,223', '138,122,108',
]);

const WORDS = {
  ar: { late: 'متأخرة', next: 'التالي:', owner: 'المستشار:', noNextChip: 'بلا خطوة تالية', nothing: 'لا توجد خطوة تالية مجدولة', record: 'تسجيل النتيجة', whatsapp: 'واتساب', financing: 'التمويل', back: 'رجوع إلى عملائي', lateView: /^المتأخرون/, search: 'بحث بالاسم أو رقم الجوال', show: /^عرض .*\(\d+\)$/, hide: 'إخفاء الأعمدة المطوية', more: /^عرض المزيد \(\d+\)$/, add: 'إضافة عميل', call: /^اتصال /, actions: /^إجراءات / },
  en: { late: 'late', next: 'Next:', owner: 'Sales rep:', noNextChip: 'No next step', nothing: 'No next step scheduled', record: 'Record the result', whatsapp: 'WhatsApp', financing: 'Financing', back: 'Back to My Clients', lateView: /^Late/, search: 'Search by name or phone number', show: /^Show .*\(\d+\)$/, hide: 'Hide the folded columns', more: /^Show more \(\d+\)$/, add: 'Add client', call: /^Call /, actions: /^Actions for / },
};

function browserExecutable() {
  const configured = process.env.DESIGN_BROWSER_EXE || process.env.REVIEW_BROWSER_EXE;
  if (configured) return configured;
  return [
    chromium.executablePath(),
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge',
    '/usr/bin/google-chrome',
  ].find((candidate) => candidate && existsSync(candidate)) || null;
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
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: root, stdio: 'ignore', env: { ...process.env, FORCE_COLOR: '0' },
  });
  let spawnError = null;
  child.once('error', (error) => { spawnError = error; });
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (spawnError) throw spawnError;
    if (child.exitCode !== null) throw new Error(`Vite exited with code ${child.exitCode}`);
    if (await servesPreview(`${origin}${previewPath}`)) return { child, origin };
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  child.kill('SIGTERM');
  throw new Error('Vite did not serve the clients board preview within 30 seconds');
}

async function open(page, origin, width, height, query) {
  await page.setViewportSize({ width, height });
  await page.goto(`${origin}${previewPath}${query}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await settle(page, query);
}

/** One main button, tap sizes, no sideways scroll, contrast and no cut-off text, over the whole page. */
async function checkBasics(page, label, width, expectedMain) {
  const main = await page.locator('button[data-tone="main"]:visible').count();
  if (main !== expectedMain) throw new Error(`${label}: one-main-button found ${main}, expected ${expectedMain}`);

  const minimum = isPhone(width) ? 44 : 40;
  const controls = await page.locator('button, a[href]').evaluateAll((elements) => elements.flatMap((element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    if (style.display === 'none' || style.visibility === 'hidden' || rect.width === 0 || rect.height === 0) return [];
    return [{ label: element.getAttribute('aria-label') || element.textContent?.trim() || element.tagName, width: rect.width, height: rect.height }];
  }));
  const small = controls.filter((control) => control.height < minimum || (isPhone(width) && control.width < minimum));
  if (small.length) throw new Error(`${label}: tap-size ${small.slice(0, 6).map((c) => `${c.label} ${Math.round(c.width)}x${Math.round(c.height)}`).join(', ')}`);

  const overflow = await page.evaluate(() => ({ page: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), viewport: window.innerWidth }));
  if (overflow.page > overflow.viewport) throw new Error(`${label}: no-sideways-scroll ${overflow.page} > ${overflow.viewport}`);

  const contrast = await page.evaluate(() => {
    const parse = (value) => {
      const numbers = value.match(/[\d.]+/g)?.map(Number) || [];
      return { r: numbers[0] || 0, g: numbers[1] || 0, b: numbers[2] || 0, a: numbers.length > 3 ? numbers[3] : 1 };
    };
    const over = (top, bottom) => ({ r: top.r * top.a + bottom.r * (1 - top.a), g: top.g * top.a + bottom.g * (1 - top.a), b: top.b * top.a + bottom.b * (1 - top.a), a: 1 });
    const luminance = ({ r, g, b }) => {
      const channel = (value) => { const n = value / 255; return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    };
    const failures = [];
    let checked = 0;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.nodeValue?.trim();
      const element = node.parentElement;
      if (!text || !element || element.closest('script, style, noscript')) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const style = getComputedStyle(element);
      if (style.visibility === 'hidden') continue;
      let opacity = 1;
      const layers = [];
      for (let current = element; current; current = current.parentElement) {
        opacity *= Number(getComputedStyle(current).opacity);
        layers.push(parse(getComputedStyle(current).backgroundColor));
      }
      let background = { r: 255, g: 255, b: 255, a: 1 };
      for (const layer of layers.reverse()) if (layer.a > 0) background = over(layer, background);
      const fg = parse(style.color);
      fg.a *= opacity;
      const a = luminance(over(fg, background));
      const b = luminance(background);
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      const size = parseFloat(style.fontSize);
      const required = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700) ? 3 : 4.5;
      checked += 1;
      if (ratio + 0.001 < required) failures.push({ text: text.slice(0, 40), ratio: ratio.toFixed(2), color: style.color });
    }
    return { checked, failures };
  });
  if (contrast.failures.length) throw new Error(`${label}: contrast ${JSON.stringify(contrast.failures.slice(0, 5))}`);

  const cut = await page.evaluate(() => [...document.querySelectorAll('h1, h2, h3, p, button, a[href], .standard-status-chip')]
    .filter((element) => {
      const style = getComputedStyle(element);
      if (style.display === 'none' || element.getBoundingClientRect().width === 0) return false;
      return style.overflow !== 'visible' && element.scrollWidth > element.clientWidth + 1 && !element.matches('.client-board__scroll');
    })
    .map((element) => (element.getAttribute('aria-label') || element.textContent || '').trim().slice(0, 40)));
  if (cut.length) throw new Error(`${label}: text is cut off: ${cut.slice(0, 5).join('; ')}`);
  return { controls: controls.length, overflow, contrast: contrast.checked };
}

/**
 * The board itself: text at least 13 px, B1 colours only, every card with its next step, late in words, the name
 * isolated in <bdi>, the owner on every card of a team board and on none of a rep's own board or the rep grouping
 * (BW-1), and no counter chip repeating its own column (late, «لا شيء مجدول»); no-next-step chips in sand.
 */
async function checkBoardLook(page, label, lang, owner) {
  const look = await page.evaluate(({ words, palette, owner }) => {
    const board = document.querySelector('.client-board');
    const problems = [];
    let texts = 0;
    const walker = document.createTreeWalker(board, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const element = node.parentElement;
      if (!node.nodeValue.trim() || !element || element.getBoundingClientRect().width === 0) continue;
      texts += 1;
      const size = parseFloat(getComputedStyle(element).fontSize);
      if (size < 13) problems.push(`«${node.nodeValue.trim().slice(0, 30)}» is ${size} px`);
    }
    const rgb = (value) => {
      const numbers = value.match(/[\d.]+/g)?.map(Number) || [];
      if (numbers.length > 3 && numbers[3] === 0) return null;
      return numbers.slice(0, 3).join(',');
    };
    for (const element of [board, ...board.querySelectorAll('*')]) {
      if (element.closest('svg') && element.tagName.toLowerCase() !== 'svg') continue;
      const style = getComputedStyle(element);
      const painted = [['color', style.color], ['background', style.backgroundColor]];
      for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
        if (parseFloat(style[`border${side}Width`]) > 0 && style[`border${side}Style`] !== 'none') painted.push([`border-${side}`, style[`border${side}Color`]]);
      }
      for (const [what, value] of painted) {
        const colour = rgb(value);
        if (colour && !palette.includes(colour)) problems.push(`${element.className || element.tagName} ${what} ${value}`);
      }
    }
    const cards = [...board.querySelectorAll('.client-board__card')];
    for (const card of cards) {
      const text = card.textContent;
      const name = card.querySelector('.client-board__open')?.textContent;
      if (owner === 'all' && !text.includes(words.owner)) problems.push(`${name}: no owner on a team board`);
      if (owner === 'none' && text.includes(words.owner)) problems.push(`${name}: the owner repeats what the screen says`);
      // UI-BD-1 (L3.4): the owner leads the card's third line, whole: never cut, never broken across lines.
      const who = card.querySelector('.client-board__owner');
      if (who && (new Set([...who.querySelector('bdi').getClientRects()].map((r) => Math.round(r.top))).size !== 1 || who !== card.querySelector('.client-board__fact')?.firstElementChild)) problems.push(`${name}: the owner is not whole at the start of the third line`);
      if (!card.querySelector('.client-board__open > bdi')) problems.push(`${name}: the name is not isolated in <bdi>`);
      const hasNext = text.includes(words.next) || text.includes(words.nothing);
      const quietColumn = card.closest('[data-column="upcoming"], [data-column="__closed__"], [data-column="searching"]');
      if (!hasNext && !quietColumn && card.closest('[data-column="late"], [data-column="today"], [data-column="nothing"]')) problems.push(`${name}: no next step`);
      if (card.classList.contains('client-board__card--late') && !card.querySelector('.client-board__late')?.textContent.toLowerCase().includes(words.late)) problems.push(`${name}: late without words`);
      if (/كان قبل|قبل \d+ يوم|خلال \d+ يوم/.test(text)) problems.push(`${name}: old relative wording «${text.match(/كان قبل[^·]*|قبل \d+ يوم|خلال \d+ يوم/)[0]}»`);
      const open = card.querySelector('.client-board__open');
      if (!open || open.tagName !== 'BUTTON' || !card.querySelector('h3 > .client-board__open')) problems.push(`${name}: the open control is not a button in the card title`);
      if (card.querySelector('.client-board__open .client-board__action, .client-board__open button, .client-board__open a')) problems.push(`${name}: an action sits inside the open button`);
    }
    // E2 with P13.S9.4 (Sales design move 3): three short lines, then the quick actions (cards were 211 to 236 px).
    // Half the cards are that (at most 165 px: English's longer words may wrap a team card's owner · project · stage
    // line once); a long value wraps rather than being cut, to at most 190 px.
    const heights = cards.map((card) => Math.round(card.getBoundingClientRect().height)).sort((a, b) => a - b);
    const middle = heights[Math.floor(heights.length / 2)];
    if (middle > 165) problems.push(`half the cards are taller than ${middle} px (three lines and the actions: at most 165 px)`);
    if (heights.at(-1) > 190) problems.push(`a card is ${heights.at(-1)} px tall (at most 190 px)`);
    if (board.querySelector('[role="button"]:not(button)')) problems.push('a clickable non-button is on the board');
    if (board.querySelector('[data-column="late"] .client-board__counters .standard-status-chip--danger')) problems.push('the late column repeats its count as a late chip');
    for (const chip of board.querySelectorAll('.client-board__counters .standard-status-chip')) {
      if (!chip.textContent.includes(words.noNextChip)) continue;
      if (chip.closest('[data-column="nothing"]')) problems.push('«nothing scheduled» repeats its count as a no-next-step chip');
      if (!chip.classList.contains('standard-status-chip--sand')) problems.push(`the no-next-step chip is ${chip.className}, not sand`);
    }
    return { problems: [...new Set(problems)], texts, cards: cards.length, columns: board.querySelectorAll('.client-board__column').length };
  }, { words: WORDS[lang], palette: [...PALETTE], owner });
  if (look.problems.length) throw new Error(`${label}: ${look.problems.slice(0, 8).join('; ')}`);
  if (!look.cards || !look.columns) throw new Error(`${label}: the board has no columns or cards`);
  return look;
}

async function checkReady(page, origin, width, height, role, lang) {
  const phone = isPhone(width);
  const label = `clientboard-${width}-${role}-${lang}`;
  const words = WORDS[lang];
  await open(page, origin, width, height, `?role=${role}${lang === 'en' ? '&lang=en' : ''}`);
  if (await page.locator('h1').count() !== 1) throw new Error(`${label}: expected one h1`);
  if (phone) {
    // L3.2: a phone gets the one list, late first, even with «لوحة» remembered.
    await page.locator('.standard-data-list__card').first().waitFor({ state: 'visible' });
    if (await page.locator('.client-board').count()) throw new Error(`${label}: the board is drawn on a phone`);
    const basics = await checkBasics(page, label, width, 1);
    console.log(`ok ${label}: the phone shows the list, not the board (L3.2), one-main-button (1), tap-size (${basics.controls}), no-sideways-scroll (${basics.overflow.page}/${basics.overflow.viewport}), contrast (${basics.contrast} text nodes)`);
    return;
  }
  await page.locator('.client-board__card').first().waitFor({ state: 'visible' });
  if (!(await page.locator('.standard-page-top__action').textContent()).includes(words.add)) throw new Error(`${label}: the page's main button is not in the title row`);
  const look = await checkBoardLook(page, label, lang, role === 'manager' ? 'all' : 'none');
  const basics = await checkBasics(page, label, width, 1);
  // L1.3 inside the «ما يحتاج عمل» board: the late column comes first and every card in it is late.
  const late = page.locator('.client-board__column[data-column="late"]');
  if (await late.count() !== 1) throw new Error(`${label}: no late column`);
  const firstColumn = await page.locator('.client-board__column').first().getAttribute('data-column');
  if (firstColumn !== 'late') throw new Error(`${label}: the first column is ${firstColumn}, not late`);
  const lateCards = await late.locator('.client-board__card').evaluateAll((cards) => cards.map((card) => card.classList.contains('client-board__card--late')));
  if (!lateCards.length || lateCards.includes(false)) throw new Error(`${label}: the late column holds cards that are not late`);
  // Every card's actions are a named group outside the open button; no action is a main button (P1.2).
  const groups = await page.locator('.client-board__actions').evaluateAll((elements) => elements.map((element) => element.getAttribute('aria-label')));
  if (!groups.length || groups.some((name) => !name)) throw new Error(`${label}: card actions are not a named group`);
  console.log(`ok ${label}: ${look.columns} columns, ${look.cards} cards each with next step, owner ${role === 'manager' ? 'on every card' : 'left off (own board)'}, late column first with words, text ≥ 13 px (${look.texts} text nodes) and B1 colours on the board, one-main-button (1), tap-size (${basics.controls}), no-sideways-scroll (${basics.overflow.page}/${basics.overflow.viewport}), contrast (${basics.contrast} text nodes)`);
}

/**
 * UI-SI-05: in the app a computer's list sits beside the 280 px side menu (972 px at 1366, ?frame=app). The table
 * fits that room without sideways scrolling, and every row action is inside the table's box.
 */
async function checkListFits(page, origin, role, lang) {
  const label = `clientboard-list-app-1366-${role}-${lang}`;
  // With room, a row shows its main action as a button and one menu for the rest (P13.S4.4, owner rule 11; Sales design
  // move, 14 Dec 2026). Beside the side menu the same client must still reach each of them.
  const rowActions = async (row) => {
    const main = await row.locator('[data-tight-actions] .standard-button:not([aria-haspopup="menu"])').first()
      .evaluate((button) => (button.getAttribute('aria-label') || button.textContent || '').trim());
    await row.locator('[data-tight-actions] [aria-haspopup="menu"]').click();
    const menu = page.getByRole('menu');
    await menu.waitFor({ state: 'visible' });
    const inMenu = await menu.locator('.standard-actions-menu__label').allTextContents();
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'detached' });
    return [main, ...inMenu].filter(Boolean);
  };
  await open(page, origin, 1366, 900, `?role=${role}&layout=list${lang === 'en' ? '&lang=en' : ''}`);
  await page.locator('.standard-data-list__table tbody tr').first().waitFor({ state: 'visible' });
  const wideRows = page.locator('.standard-data-list__table tbody tr');
  const wide = await wideRows.evaluateAll((rows) => rows.map((row) => ({
    client: row.querySelector('.standard-data-list__row-open .sales-clients__name, .standard-data-list__row-open span span')?.textContent.trim() ?? '',
    main: Boolean(row.querySelector('[data-tight-actions] .standard-button:not([aria-haspopup="menu"])')),
    menu: Boolean(row.querySelector('[data-tight-actions] [aria-haspopup="menu"]')),
  })));
  const bareWide = wide.filter((row) => !row.main || !row.menu);
  if (!wide.length || bareWide.length) throw new Error(`${label}: with room for all, ${bareWide.length} of ${wide.length} rows miss the main action button or the menu`);
  await open(page, origin, 1366, 900, `?role=${role}&layout=list&frame=app${lang === 'en' ? '&lang=en' : ''}`);
  await page.locator('.standard-data-list__table tbody tr').first().waitFor({ state: 'visible' });
  const fit = await page.evaluate(() => {
    const scroll = document.querySelector('.standard-data-list__table-scroll');
    const box = scroll.getBoundingClientRect();
    // Beside the side menu a row has its main action as a button and one menu for the rest (owner rule 11).
    const shown = (element) => Boolean(element) && element.getBoundingClientRect().width > 0;
    const actions = [...scroll.querySelectorAll('[data-tight-actions] button, [data-tight-actions] a')];
    const bare = [...scroll.querySelectorAll('tbody tr')].filter((row) => !shown(row.querySelector('[data-tight-actions] .standard-button:not([aria-haspopup="menu"])'))
      || !shown(row.querySelector('[data-tight-actions] [aria-haspopup="menu"]'))).length;
    const outside = actions
      .map((action) => ({ name: action.getAttribute('aria-label') || action.textContent.trim(), rect: action.getBoundingClientRect() }))
      .filter(({ rect }) => rect.width > 0 && (rect.left < box.left - 1 || rect.right > box.right + 1))
      .map(({ name }) => name);
    return { scroll: scroll.scrollWidth, room: scroll.clientWidth, width: Math.round(box.width), actions: actions.length, bare, outside };
  });
  if (fit.width > 980) throw new Error(`${label}: the preview did not give the list the app's room (${fit.width} px)`);
  if (fit.scroll > fit.room + 1) throw new Error(`${label}: the table scrolls sideways (${fit.scroll}/${fit.room})`);
  // UI-CL-1: beside the side menu (the app at 1366) the rows keep the study's columns in two lines: 56–64 px rows, a
  // 40–44 px header and the lateness in its own column (P13.S5.1, S5.2).
  const sizes = await page.locator('.standard-data-list__table').evaluate((table) => ({
    head: Math.round(table.querySelector('thead tr').getBoundingClientRect().height),
    rows: [...table.querySelectorAll('tbody tr')].slice(0, 20).map((row) => Math.round(row.getBoundingClientRect().height)),
    heads: [...table.querySelectorAll('thead th')].map((th) => th.textContent.trim()),
  }));
  const offRows = sizes.rows.filter((height) => height < 56 || height > 64);
  if (offRows.length || sizes.head < 40 || sizes.head > 44) throw new Error(`${label}: P13.S5.1 rows ${offRows.join(', ') || 'ok'}, header ${sizes.head} px`);
  if (!sizes.heads.includes(lang === 'ar' ? 'التأخير' : 'Late by')) throw new Error(`${label}: P13.S5.2 no lateness column beside the side menu (${sizes.heads.join(' | ')})`);
  if (!fit.actions || fit.bare) throw new Error(`${label}: ${fit.actions ? `${fit.bare} rows miss` : 'the table misses'} the main action button or the menu`);
  if (fit.outside.length) throw new Error(`${label}: row actions past the table's edge: ${[...new Set(fit.outside)].slice(0, 4).join(', ')}`);
  // The button and the opened menu together are exactly that client's actions: the first row, and one whose main action
  // is another.
  const rows = page.locator('.standard-data-list__table tbody tr');
  const mains = await rows.evaluateAll((all) => all.map((row) => ((button) => (button?.getAttribute('aria-label') || button?.textContent || '').trim())(row.querySelector('[data-tight-actions] .standard-button'))));
  const kind = (name) => name.replace(/[\d\s+]/g, '');
  const other = mains.findIndex((name) => kind(name) !== kind(mains[0]));
  if (other < 1) throw new Error(`${label}: every row has the same main action («${mains[0]}»), so only one kind of row is checked`);
  const expectedOf = {};
  for (const index of [0, other]) expectedOf[index] = await rowActions(wideRows.nth(index));
  const opened = [];
  for (const index of [0, other]) {
    const row = rows.nth(index);
    const { client } = wide[index];
    const expected = expectedOf[index];
    // The same row in both tables: the tight one writes the stage after the name.
    if (!client || !(await row.locator('.standard-data-list__row-open').textContent()).includes(client)) throw new Error(`${label}: row ${index + 1} is not «${client}», as it is with room`);
    await row.locator('[data-tight-actions] [aria-haspopup="menu"]').click();
    const menu = page.getByRole('menu');
    await menu.waitFor({ state: 'visible' });
    const inMenu = await menu.locator('.standard-actions-menu__label').allTextContents();
    const sorted = (names) => names.map((name) => name.trim()).sort().join(' | ');
    if (sorted([mains[index], ...inMenu]) !== sorted(expected)) throw new Error(`${label}: «${client}» shows «${sorted([mains[index], ...inMenu])}», with room it shows «${sorted(expected)}»`);
    const box = await menu.evaluate((element) => { const b = element.getBoundingClientRect(); return b.left >= 0 && b.top >= 0 && b.right <= window.innerWidth && b.bottom <= window.innerHeight; });
    if (!box) throw new Error(`${label}: the menu of «${client}» is past the screen's edge`);
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'detached' });
    opened.push(expected.length);
  }
  // UI-FS-02: the status under the stage carries its label, and English shows English option labels.
  const statuses = await page.locator('[data-stage-status]').allTextContents();
  const word = lang === 'ar' ? 'الحالة: ' : 'Status: ';
  if (!statuses.length || statuses.some((text) => !text.startsWith(word))) throw new Error(`${label}: a status under the stage has no label («${statuses.find((text) => !text.startsWith(word))}»)`);
  if (lang === 'en' && !statuses.includes('Status: Interested')) throw new Error(`${label}: the status «مهتم» is not in English`);
  const basics = await checkBasics(page, label, 1366, 1);
  console.log(`ok ${label}: statuses labelled «${word.trim()}», the table fits ${fit.room} px beside the side menu (${fit.scroll}/${fit.room}), every row with its main button and menu (${fit.actions}) inside it, two opened menus complete (${opened.join(' and ')} actions, as with room), tap-size (${basics.controls}), contrast (${basics.contrast} text nodes)`);
}

/**
 * RV-D87-3 (owner rule 14, F5): from the list, a client opens at its top; the client page's back is a real back. The
 * list comes back with its search, filters and place, the focus on the client just opened, and no new history entry.
 * On a computer the client page draws its own «رجوع»; on a phone the app's top bar carries the page's back, which goes
 * back in history as the page's does (useShellPage), so here the phone goes back through history. The table's own
 * scroll on a computer is the shared DataList's (RV-D87-1); the page's scroll is checked on the phone's cards.
 */
async function checkBack(page, origin, width, lang) {
  const label = `clientboard-back-${width}-${lang}`;
  const phone = isPhone(width);
  await open(page, origin, width, phone ? 844 : 900, `?role=manager&layout=list&client-page=real${lang === 'en' ? '&lang=en' : ''}`);
  const openSelector = phone ? '.standard-data-list__card-open' : '.standard-data-list__row-open';
  await page.locator(openSelector).first().waitFor({ state: 'visible' });
  // A search and a quick chip, both kept in the list's address.
  await page.locator('.sales-clients input[type="search"]').fill('عميل');
  await page.locator('.sales-clients .standard-filter-chip').nth(1).click();
  await page.waitForTimeout(400);
  const before = await page.evaluate(() => ({ search: window.location.search, entry: window.history.state?.idx }));
  if (!/clients-q=/.test(before.search)) throw new Error(`${label}: the search is not in the list's address (${before.search})`);
  let scrolled = 0;
  if (phone) {
    await page.evaluate(() => window.scrollTo(0, 600));
    await page.waitForTimeout(300);
    scrolled = await page.evaluate(() => Math.round(window.scrollY));
    if (scrolled < 500) throw new Error(`${label}: the list is too short to scroll (${scrolled})`);
  } else {
    // RV-D87-1: on a computer the table scrolls inside its own box; DataList keepPlace keeps that place on the entry.
    scrolled = await page.evaluate(() => {
      const box = document.querySelector('.sales-clients .standard-data-list__table-scroll');
      if (!box) return -1;
      box.scrollTop = 600;
      return Math.round(box.scrollTop);
    });
    await page.waitForTimeout(300);
    if (scrolled < 500) throw new Error(`${label}: the table is too short to scroll inside its box (${scrolled})`);
  }
  // The first client whose open button is on screen, below the header.
  const opened = await page.locator(openSelector).evaluateAll((buttons) => {
    const shown = buttons.find((button) => { const box = button.getBoundingClientRect(); return box.top > 120 && box.bottom < window.innerHeight - 120; });
    shown?.setAttribute('data-back-target', '1');
    return shown?.getAttribute('aria-label') ?? '';
  });
  if (!opened) throw new Error(`${label}: no client open on screen`);
  await page.locator('[data-back-target="1"]').click();
  await page.locator('h1').first().waitFor({ state: 'visible' });
  await page.waitForTimeout(600);
  const atClient = await page.evaluate(() => Math.round(window.scrollY));
  if (atClient !== 0) throw new Error(`${label}: the client opens ${atClient} px down, not at its top (owner rule 14)`);
  if (!phone) {
    // UI-BK-1: a round trip to the client's advanced view and back leaves no second client entry, so «رجوع» still
    // reaches the list.
    const words = lang === 'en' ? { tools: 'Tools', advanced: 'Advanced view', back: 'Back to client workspace' } : { tools: 'الأدوات', advanced: 'العرض المتقدم', back: 'العودة إلى ملف العميل' };
    await page.getByRole('button', { name: words.tools, exact: true }).first().click();
    await page.getByRole('button', { name: words.advanced }).first().click();
    await page.getByRole('button', { name: words.back }).first().click();
    await page.locator('h1').first().waitFor({ state: 'visible' });
    await page.waitForTimeout(300);
  }
  if (phone) await page.goBack();
  else await page.getByRole('button', { name: lang === 'en' ? 'Back' : 'رجوع', exact: true }).first().click();
  await page.locator(openSelector).first().waitFor({ state: 'visible' });
  await page.waitForTimeout(800);
  const after = await page.evaluate(() => ({
    search: window.location.search,
    entry: window.history.state?.idx,
    y: Math.round(window.scrollY),
    box: Math.round(document.querySelector('.sales-clients .standard-data-list__table-scroll')?.scrollTop ?? -1),
    query: document.querySelector('.sales-clients input[type="search"]')?.value ?? '',
    focused: document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName ?? '',
  }));
  const problems = [];
  if (typeof before.entry !== 'number' || after.entry !== before.entry) problems.push(`back did not return to the list's own history entry (${before.entry} before opening, ${after.entry} after back)`);
  if (after.search !== before.search) problems.push(`the list's address changed («${before.search}» → «${after.search}»)`);
  if (after.query !== 'عميل') problems.push(`the search box reads «${after.query}»`);
  if (phone && Math.abs(after.y - scrolled) > 4) problems.push(`the list is at ${after.y} px, not ${scrolled}`);
  if (!phone && Math.abs(after.box - scrolled) > 4) problems.push(`the table's own scroll is at ${after.box} px, not ${scrolled}`);
  if (after.focused !== opened) problems.push(`focus is on «${after.focused}», not «${opened}»`);
  if (problems.length) throw new Error(`${label}: ${problems.join('; ')}`);
  console.log(`ok ${label}: the client opened at its top; back kept the search, the chip, ${phone ? `${scrolled} px` : `the table's own ${scrolled} px`} and the focus on «${opened}», on the list's own history entry`);
}

/** UI-CL-2: above the tight width (the app at 1440 beside the side menu, and 1366 without it) a manager's filters stay one
 *  row with nothing alone on a second (owner rules 12 and 16, P13.S5.6). */
async function checkFilterRow(page, origin, lang) {
  // The board keeps the same one row (P13.S5.6). RV-4 (coordinator, 14 Dec; owner rule 5, chips only filter): grouping
  // is not a filter, so «تجميع حسب» is a view control beside the list/board switch, never a chip nor in the sheet.
  for (const [width, frame, layout] of [[1440, '&frame=app', 'list'], [1366, '', 'list'], [1366, '&frame=app', 'board']]) {
    const label = `clientboard-filter-row-${layout}-${width}${frame ? '-app' : ''}-manager-${lang}`;
    await open(page, origin, width, 900, `?role=manager&layout=${layout}${frame}${lang === 'en' ? '&lang=en' : ''}`);
    await page.locator(layout === 'list' ? '.standard-data-list__table tbody tr' : '.client-board__card').first().waitFor({ state: 'visible' });
    const tops = await page.locator('.sales-clients input[type="search"], .sales-clients .standard-filter-chip, .sales-clients .standard-list-controls__more')
      .evaluateAll((els) => [...new Set(els.filter((el) => el.getClientRects().length).map((el) => Math.round((el.getBoundingClientRect().top + el.getBoundingClientRect().bottom) / 20)))]);
    if (tops.length !== 1) throw new Error(`${label}: the filters take ${tops.length} rows`);
    if (layout === 'board') {
      const name = lang === 'en' ? 'Stage' : 'المرحلة';
      const first = lang === 'en' ? 'What needs doing' : 'ما يحتاج عمل';
      const groupBy = lang === 'en' ? 'Group by' : 'تجميع حسب';
      const control = page.locator('.sales-clients .standard-page-top').getByRole('button', { name: new RegExp(`^${groupBy}: ${first}`) });
      await control.waitFor({ state: 'visible' });
      const apart = await page.evaluate(() => {
        const views = document.querySelector('.sales-clients .standard-view-switch')?.getBoundingClientRect();
        const menu = document.querySelector('.sales-clients__views .standard-actions-menu')?.getBoundingClientRect();
        return views && menu ? Math.abs((views.top + views.bottom) / 2 - (menu.top + menu.bottom) / 2) : 99;
      });
      if (apart > 8) throw new Error(`${label}: «${groupBy}» is not beside the list/board switch`);
      if (await page.locator('.sales-clients .standard-filter-chip', { hasText: groupBy }).count()) throw new Error(`${label}: the grouping is a filter chip`);
      await page.locator('.sales-clients .standard-list-controls__more').click();
      if (await page.getByRole('dialog').getByText(groupBy, { exact: true }).count()) throw new Error(`${label}: «${groupBy}» is still in the filter sheet`);
      await page.keyboard.press('Escape');
      // The menu says which grouping is on (menuitemradio, aria-checked); choosing one regroups the board.
      await control.click();
      const menu = page.getByRole('menu');
      if (await menu.getByRole('menuitemradio', { name: first, checked: true }).count() !== 1) throw new Error(`${label}: the menu does not mark «${first}» as chosen`);
      await menu.getByRole('menuitemradio', { name, exact: true }).click();
      await page.locator('.client-board__column[data-column]').first().waitFor({ state: 'visible' });
      if (await page.locator('[data-column="late"]').count()) throw new Error(`${label}: grouping by stage still shows the late column`);
      // UI-BD-2: a grouping filters nothing, so it brings no result count and no «مسح الكل».
      if (await page.locator('.sales-clients .standard-list-controls__count:not(.standard-list-controls__count--quiet)').count()) throw new Error(`${label}: a grouping alone shows the result count`);
      if (await page.getByRole('button', { name: lang === 'en' ? 'Clear all' : 'مسح الكل', exact: true }).count()) throw new Error(`${label}: a grouping alone offers «مسح الكل»`);
      const changed = page.locator('.sales-clients .standard-page-top').getByRole('button', { name: new RegExp(`^${groupBy}: ${name}`) });
      await changed.click();
      // UI-RV4-1: reopened, the menu starts on the current choice.
      const onChosen = await page.getByRole('menu').getByRole('menuitemradio', { name, exact: true }).evaluate((item) => item === document.activeElement);
      if (!onChosen) throw new Error(`${label}: the reopened menu does not start on «${name}»`);
      await page.getByRole('menu').getByRole('menuitemradio', { name: first, exact: true }).click();
      await page.locator('[data-column="late"]').first().waitFor({ state: 'visible' });
      // The rep is chosen with the shared PersonPicker in the same sheet, and narrows the board to their book.
      const before = await page.locator('.client-board__card').count();
      const rep = lang === 'en' ? 'Sales rep' : 'مسؤول المبيعات';
      await page.locator('.sales-clients .standard-list-controls__more').click();
      await page.getByRole('dialog').getByRole('radiogroup', { name: rep }).getByRole('radio', { name: /2$/ }).first().click();
      await page.keyboard.press('Escape');
      const repChip = page.getByRole('button', { name: new RegExp(`${rep}: .*2`) });
      await repChip.waitFor({ state: 'visible' });
      const after = await page.locator('.client-board__card').count();
      if (!(after > 0 && after < before)) throw new Error(`${label}: choosing a rep left ${after} of ${before} cards`);
      await repChip.click();
    }
    console.log(`ok ${label}: the filters are one row${layout === 'board' ? '; «تجميع حسب» is a view menu beside the list/board switch, marks the chosen grouping and regroups the board; a rep chosen in the sheet narrows it' : ''}`);
  }
}

/** RV-SI-4: the list and the board name each client's stage in the same words (one source, stageName). */
async function checkStageNames(page, origin, lang) {
  const label = `clientboard-stage-names-${lang}`;
  const query = `?role=manager${lang === 'en' ? '&lang=en' : ''}`;
  await open(page, origin, 1366, 900, `${query}&layout=list`);
  await page.locator('.standard-data-list__table tbody tr').first().waitFor({ state: 'visible' });
  // The list's client cell (the study's columns, 14 Dec 2026): the stored stage's own name under its step, or the chip
  // beside the name alone.
  const list = await page.locator('.standard-data-list__table tbody tr').evaluateAll((rows) => Object.fromEntries(rows.map((row) => {
    const name = row.querySelector('.standard-data-list__row-open .sales-clients__name')?.textContent.trim() ?? '';
    const cell = row.querySelector('.standard-data-list__identifying');
    const own = cell.querySelector('.sales-clients__sub .font-bold');
    return [name, (own ?? cell.querySelector('.standard-status-chip'))?.textContent.trim() ?? '—'];
  })));
  await open(page, origin, 1366, 900, `${query}&layout=board&group=action`);
  await page.locator('.client-board__card').first().waitFor({ state: 'visible' });
  const board = await page.locator('.client-board__card').evaluateAll((cards) => cards.map((card) => {
    // The stage has its own element beside the project (Sales design move 3); compare that.
    const facts = [...card.querySelectorAll('.client-board__stage')].map((el) => el.textContent.trim());
    return [card.querySelector('.client-board__open')?.textContent.trim() ?? '', facts];
  }));
  let compared = 0;
  const differ = [];
  for (const [name, facts] of board) {
    const stage = list[name];
    if (!stage || stage === '—') continue;
    compared += 1;
    if (!facts.some((fact) => fact === stage || fact.startsWith(`${stage} · `))) differ.push(`${name}: list «${stage}», board «${facts.join(' | ')}»`);
  }
  if (compared < 5) throw new Error(`${label}: only ${compared} clients compared between the list and the board`);
  if (differ.length) throw new Error(`${label}: the stage names differ: ${differ.slice(0, 3).join('; ')}`);
  console.log(`ok ${label}: ${compared} clients carry the same stage name in the list and on the board`);
}

const cardNamed = (page, name) => page.locator('.client-board__card').filter({ has: page.locator('.client-board__open', { hasText: new RegExp(`^${name}$`) }) });

/** The row actions on a card do what the list's do, with the same destinations (K1, BW-7). */
async function checkFlows(page, origin, lang) {
  const label = `clientboard-1366-flows-${lang}`;
  const words = WORDS[lang];
  await open(page, origin, 1366, 900, `?role=agent${lang === 'en' ? '&lang=en' : ''}`);
  await page.locator('.client-board__card').first().waitFor({ state: 'visible' });

  // The local number typed in Arabic-Indic digits dials +966 and reads 050 123 4567 (RV-3).
  const local = cardNamed(page, 'عميل تجريبي 8');
  const localCall = local.locator('a[href^="tel:"]');
  if (await localCall.getAttribute('href') !== 'tel:+966501234567') throw new Error(`${label}: the Arabic-Indic local number dials ${await localCall.getAttribute('href')}`);
  if (!words.call.test(await localCall.getAttribute('aria-label')) || !(await localCall.getAttribute('aria-label')).includes('050 123 4567')) throw new Error(`${label}: the call is named ${await localCall.getAttribute('aria-label')}`);

  // The late view and a search, then record the result: the follow-up gets the board's query to come back to.
  await page.getByRole('button', { name: words.lateView }).click();
  await page.getByRole('searchbox', { name: words.search, exact: true }).fill('عميل');
  await page.waitForFunction(() => new URLSearchParams(window.location.search).get('clients-view') === 'late', null, { timeout: 5000 });
  await page.waitForFunction(() => new URLSearchParams(window.location.search).get('clients-q') === 'عميل', null, { timeout: 5000 });
  const query = new URL(page.url()).search;
  const lateCard = page.locator('.client-board__card').first();
  const lateName = await lateCard.locator('.client-board__open').textContent();
  await lateCard.getByRole('button', { name: words.record, exact: true }).click();
  await page.locator('#destination-title').waitFor({ state: 'visible' });
  const returnTo = new URL(page.url()).searchParams.get('returnTo') ?? '';
  if (!/\/model\/followups\/[\w-]+$/.test(new URL(page.url()).pathname)) throw new Error(`${label}: record the result opened ${page.url()}`);
  const kept = new URLSearchParams(returnTo.split('?')[1] ?? '');
  if (kept.get('clients-view') !== 'late' || kept.get('clients-q') !== 'عميل') throw new Error(`${label}: returnTo «${returnTo}» lost the board's query ${query}`);
  await page.getByRole('button', { name: words.back, exact: true }).click();
  await page.locator('.client-board__card').first().waitFor({ state: 'visible' });
  if (new URL(page.url()).searchParams.get('clients-view') !== 'late') throw new Error(`${label}: back lost the view`);

  // Open the client from its card: the name button, and back keeps the view (F5).
  await page.locator('.client-board__card').first().locator('.client-board__open').click();
  await page.locator('#destination-title').waitFor({ state: 'visible' });
  if (await page.locator('#destination-title').textContent() !== lateName) throw new Error(`${label}: opened ${await page.locator('#destination-title').textContent()} instead of ${lateName}`);
  await page.getByRole('button', { name: words.back, exact: true }).click();
  await page.locator('.client-board__card').first().waitFor({ state: 'visible' });
  if (await page.getByRole('searchbox', { name: words.search, exact: true }).inputValue() !== 'عميل') throw new Error(`${label}: back lost the search`);

  // WhatsApp opens the in-app chat for that client and number.
  const card = page.locator('.client-board__card').first();
  const clientId = await card.getAttribute('data-client');
  await card.getByRole('button', { name: words.whatsapp, exact: true }).click();
  await page.waitForFunction((id) => document.body.dataset.whatsappClient === id, clientId, { timeout: 5000 })
    .catch(() => { throw new Error(`${label}: WhatsApp did not open the chat for ${clientId}`); });
  if (!(await page.evaluate(() => document.body.dataset.whatsappPhone ?? '')).length) throw new Error(`${label}: WhatsApp lost the number`);

  // Financing opens the calculator for that client.
  await card.getByRole('button', { name: words.financing, exact: true }).click();
  await page.locator('[data-financing-client]').waitFor({ state: 'attached' });
  if (await page.locator('[data-financing-client]').getAttribute('data-financing-client') !== clientId) throw new Error(`${label}: financing opened for another client`);
  await page.getByRole('button', { name: words.back, exact: true }).click();
  await page.locator('.client-board__card').first().waitFor({ state: 'visible' });
  console.log(`ok ${label}: call dials the normalised number (tel:+966501234567), record the result keeps the board's query in returnTo, open and back keep view and search, WhatsApp and financing reach the same places as the list`);
}

/** Folded columns open and close; a long column shows more on demand. */
async function checkColumns(page, origin, lang) {
  const label = `clientboard-1366-columns-${lang}`;
  const words = WORDS[lang];
  await open(page, origin, 1366, 900, `?role=manager${lang === 'en' ? '&lang=en' : ''}`);
  await page.locator('.client-board__card').first().waitFor({ state: 'visible' });
  // No number, no call and no WhatsApp (the sample client without one is in the manager's book).
  const bare = cardNamed(page, 'عميل تجريبي 15');
  if (await bare.count() !== 1) throw new Error(`${label}: the sample client without a number is not on the board`);
  if (await bare.locator('a[href^="tel:"]').count() || await bare.getByRole('button', { name: words.whatsapp, exact: true }).count()) throw new Error(`${label}: a client without a number still offers call or WhatsApp`);
  const before = await page.locator('.client-board__column').count();
  const toggle = page.getByRole('button', { name: words.show });
  if (await toggle.count() !== 1) throw new Error(`${label}: no folded-columns button`);
  if (await toggle.getAttribute('aria-expanded') !== 'false') throw new Error(`${label}: the folded-columns button does not say it is closed`);
  await toggle.click();
  const hide = page.getByRole('button', { name: words.hide, exact: true });
  await hide.waitFor({ state: 'visible' });
  const after = await page.locator('.client-board__column').count();
  if (after <= before || await hide.getAttribute('aria-expanded') !== 'true') throw new Error(`${label}: showing the folded columns went ${before} → ${after}`);
  if (!await page.locator('.client-board__column--folded').count()) throw new Error(`${label}: folded columns are not drawn as folded`);
  // UI-CB-2: the first folded column is brought into view inside the board's scroll box.
  await page.waitForFunction(() => {
    const box = document.querySelector('.client-board__scroll').getBoundingClientRect();
    const first = document.querySelector('.client-board__column--folded').getBoundingClientRect();
    return first.left >= box.left - 1 && first.right <= box.right + 1;
  }, null, { timeout: 3000 }).catch(() => { throw new Error(`${label}: the opened folded column is not scrolled into view`); });
  await checkBasics(page, `${label}-open`, 1366, 1);
  await hide.click();
  await page.getByRole('button', { name: words.show }).waitFor({ state: 'visible' });

  // Grouped by age, most sample clients are older than a month: that column pages 30 at a time.
  await open(page, origin, 1366, 900, `?role=manager&group=age${lang === 'en' ? '&lang=en' : ''}`);
  await page.locator('.client-board__card').first().waitFor({ state: 'visible' });
  const more = page.getByRole('button', { name: words.more }).first();
  if (!await more.count()) throw new Error(`${label}: no column offers «show more»`);
  let paged = '';
  {
    const column = page.locator('.client-board__column').filter({ has: more });
    const shown = await column.locator('.client-board__card').count();
    if (shown !== 30) throw new Error(`${label}: a long column shows ${shown} cards before «show more»`);
    await more.click();
    const next = await column.locator('.client-board__card').count();
    if (next <= 30) throw new Error(`${label}: show more did not add cards (${next})`);
    // UI-CB-3: focus moves to the first newly shown card's open button, in the same column.
    const focused = await column.locator('.client-board__card').nth(30).locator('.client-board__open').evaluate((element) => element === document.activeElement);
    if (!focused) throw new Error(`${label}: after show more, focus is on ${await page.evaluate(() => document.activeElement?.className || document.activeElement?.tagName)}`);
    paged = `show more ${shown} → ${next} with focus on card 31`;
  }

  // The stage grouping leaves the stage off the cards (the column says it); another grouping keeps it.
  await open(page, origin, 1366, 900, `?role=manager&group=stage${lang === 'en' ? '&lang=en' : ''}`);
  await page.locator('.client-board__card').first().waitFor({ state: 'visible' });
  await checkBoardLook(page, `${label}-stage`, lang, 'all');
  // BW-1: grouped by rep, the column names the owner, so no card repeats it.
  await open(page, origin, 1366, 900, `?role=manager&group=rep${lang === 'en' ? '&lang=en' : ''}`);
  await page.locator('.client-board__card').first().waitFor({ state: 'visible' });
  await checkBoardLook(page, `${label}-rep`, lang, 'none');
  console.log(`ok ${label}: no number means no call or WhatsApp, folded columns ${before} → ${after} and the first scrolled into view, ${paged}, stage grouping draws on the standard, rep grouping leaves the owner off the cards`);
}

const STATUSES = { loading: 0, empty: 1, failed: 0, 'no-access': 0 };

async function checkStatus(page, origin, width, height, status, lang) {
  const label = `clientboard-${width}-${status}-${lang}`;
  await open(page, origin, width, height, `?status=${status}${lang === 'en' ? '&lang=en' : ''}`);
  if (status === 'loading') await page.locator('.standard-loading[data-shown]').waitFor({ state: 'attached' });
  else if (status === 'empty') await page.locator('.standard-state--empty').waitFor({ state: 'visible' });
  else if (status === 'failed') await page.locator('.standard-failure-banner').waitFor({ state: 'visible' });
  else await page.locator('.standard-state--no-access').waitFor({ state: 'visible' });
  if (await page.locator('.client-board').count()) throw new Error(`${label}: the board shows in the ${status} state`);
  const basics = await checkBasics(page, label, width, STATUSES[status]);
  console.log(`ok ${label}: ${status} state, one-main-button (${STATUSES[status]}), tap-size (${basics.controls}), no-sideways-scroll (${basics.overflow.page}/${basics.overflow.viewport}), contrast (${basics.contrast} text nodes)`);
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED clients board rendered check: no installed Chromium or Edge browser found';
    if (process.env.CI) throw new Error(message);
    console.log(message);
    return;
  }
  let child = null;
  let browser = null;
  const outside = [];
  try {
    const server = await startServer();
    child = server.child;
    browser = await chromium.launch({ executablePath, headless: true });
    // Reduced motion and the optional CPU throttle (DESIGN_CPU_THROTTLE); open() waits until nothing moves.
    const { page } = await openSteadyPage(browser);
    page.on('request', (request) => {
      const target = new URL(request.url());
      if (!['http:', 'https:'].includes(target.protocol)) return;
      if (target.origin !== server.origin || target.pathname.startsWith('/api/') || target.pathname.startsWith('/rest/')) outside.push(request.url());
    });
    for (const [width, height] of [[PHONE_WIDTH, 844], [1366, 900]]) {
      for (const lang of ['ar', 'en']) {
        for (const role of ['agent', 'manager']) await checkReady(page, server.origin, width, height, role, lang);
        for (const status of Object.keys(STATUSES)) await checkStatus(page, server.origin, width, height, status, lang);
      }
    }
    for (const lang of ['ar', 'en']) {
      await checkFlows(page, server.origin, lang);
      await checkColumns(page, server.origin, lang);
      for (const role of ['agent', 'manager']) await checkListFits(page, server.origin, role, lang);
      await checkFilterRow(page, server.origin, lang);
      for (const width of [PHONE_WIDTH, 1366]) await checkBack(page, server.origin, width, lang);
      await checkStageNames(page, server.origin, lang);
    }
    if (outside.length) throw new Error(`requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
    console.log('ok clients board preview: no request to another origin, /api or /rest');
    console.log('Clients board rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(`FAIL clients board rendered check: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
