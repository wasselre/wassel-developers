#!/usr/bin/env node
/*
 * Rendered check for the WhatsApp inbox (Chats) on the design standard, on sample data only. Starts its own Vite on a
 * free port bound to 127.0.0.1, opens design-standard-chats-preview.html at 390×844 and 1366×900 in Arabic and
 * English, and checks: one main button per state, tap sizes (44 on a phone, 40 on a computer), no sideways scroll,
 * contrast and text sizes, no cut-off text, no browser dropdown or date box, Latin digits, no request to another
 * origin, /api or /rest, and the key flows: the list's tabs, search and client filter; opening a conversation (its
 * title takes focus, C2) and back to the list (system back, C1, focus on the row); sending a message; a failed send in
 * words with its retry; the conversation's status in the standard pop-up; the template page's errors, refusal (C3)
 * and save (the saved form replaces its entry, C1); log interaction; schedule; the template picker; the project
 * message generator; and the states. Exits 1 on failure.
 * On a laptop (1280×800 and 1366×768, inside the app's own side menu, top bar and Sales section bar) the
 * conversation keeps at least 280 px of messages, with the top section hidden and shown (BW-W3A-1); the task bar's
 * «+1 مفتوحة · متأخرة …» opens the client's open tasks (BW-W3A-9); log interaction opens on WhatsApp (BW-W3A-8).
 * On a tablet (820 wide, the side menu open and closed) the page shows the list or the conversation, whole, with the way
 * back; typed text, focus and the newest message survive folding the menu and turning the tablet (checkTablet).
 * A customer on two of our lines opens on the line they last wrote on, and everything on the page is that line's
 * (checkTwoLines).
 * Every page draws in the app's own fonts (scripts/product/app-fonts.mjs), as the app does: in a machine's system font a
 * Mac and GitHub's screen image measured the same header differently (the 920 px name, 14 Dec 2026).
 * CHATS_PHONE_WIDTH (or DESIGN_PHONE_WIDTH) tries a narrower phone (e.g. 360); DESIGN_CPU_THROTTLE=6 slows the CPU as
 * a slow CI machine would.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { appFontsLoaded, withAppFonts } from '../app-fonts.mjs';
import { openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const PREVIEW = '/design-standard-chats-preview.html';
const SOURCE = '/src/dev/screens/chats/preview.tsx';
const PHONE_WIDTH = Number(process.env.CHATS_PHONE_WIDTH || process.env.DESIGN_PHONE_WIDTH || 390);
const isPhone = (width) => width < 768;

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

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') { server.close(); reject(new Error('Could not allocate a port')); return; }
      server.close((error) => (error ? reject(error) : resolve(address.port)));
    });
  });
}

async function servesPreview(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
    return response.ok && (await response.text()).includes(SOURCE);
  } catch {
    return false;
  }
}

async function startServer() {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    { cwd: root, stdio: 'ignore', env: { ...process.env, FORCE_COLOR: '0' } });
  let spawnError = null;
  child.once('error', (error) => { spawnError = error; });
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (spawnError) { child.kill('SIGTERM'); throw spawnError; }
    if (child.exitCode !== null) throw new Error(`Vite exited with code ${child.exitCode}`);
    if (await servesPreview(`${origin}${PREVIEW}`)) return { child, origin };
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  child.kill('SIGTERM');
  throw new Error('Vite did not serve the Chats preview within 30 seconds');
}

/** E1: a computer's conversation starts with its top section hidden; a check that uses its buttons shows it first. */
async function showTop(page) {
  const toggle = page.locator('.chats-head__tools button[aria-expanded="false"]');
  if (await toggle.count()) {
    await toggle.click();
    await page.locator('.chats-head__extra').waitFor({ state: 'visible' });
  }
}

async function open(page, origin, width, query = '', height = isPhone(width) ? 844 : 900) {
  await page.setViewportSize({ width, height });
  await page.goto(`${origin}${PREVIEW}${query}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
}

/** One main button, tap sizes, no sideways scroll, contrast, no cut-off text, no browser boxes and Latin digits. */
async function checkBasics(page, label, width, expectedMain) {
  await settle(page, label);
  // P1.2: one main button per screen state; an open pop-up is its own state (the page under it is dimmed).
  const dialog = page.locator('[role="dialog"][aria-modal="true"]');
  const scope = await dialog.count() ? dialog.last() : page;
  const mainCount = await scope.locator('button[data-tone="main"]:visible').count();
  if (mainCount !== expectedMain) throw new Error(`${label}: one-main-button found ${mainCount}, expected ${expectedMain}`);
  const phone = isPhone(width);
  const controls = await page.locator('button, a[href], label.standard-file-input').evaluateAll((elements) => elements.flatMap((element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    if (style.display === 'none' || style.visibility === 'hidden' || rect.width === 0 || rect.height === 0) return [];
    if (element.closest('.design-chats__note')) return [];
    return [{ label: element.getAttribute('aria-label') || element.textContent?.trim().slice(0, 40) || element.tagName, width: rect.width, height: rect.height }];
  }));
  const small = controls.filter((c) => c.width < (phone ? 44 : 0) || c.height < (phone ? 44 : 40));
  if (small.length) throw new Error(`${label}: tap-size ${small.slice(0, 6).map((c) => `${c.label} ${Math.round(c.width)}x${Math.round(c.height)}`).join(', ')}`);
  const overflow = await page.evaluate(() => ({ page: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), viewport: window.innerWidth }));
  if (overflow.page > overflow.viewport) throw new Error(`${label}: no-sideways-scroll ${overflow.page} > ${overflow.viewport}`);
  const contrast = await page.evaluate(() => {
    const parse = (value) => {
      const n = value.match(/[\d.]+/g)?.map(Number) || [];
      return { r: n[0] || 0, g: n[1] || 0, b: n[2] || 0, a: n.length > 3 ? n[3] : 1 };
    };
    const over = (f, b) => ({ r: f.r * f.a + b.r * (1 - f.a), g: f.g * f.a + b.g * (1 - f.a), b: f.b * f.a + b.b * (1 - f.a), a: 1 });
    const lum = ({ r, g, b }) => {
      const c = (v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b);
    };
    const visible = (element) => {
      for (let e = element; e; e = e.parentElement) {
        const s = getComputedStyle(e);
        if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false;
      }
      return true;
    };
    const backgroundFor = (element) => {
      const layers = [];
      for (let e = element; e; e = e.parentElement) layers.push(parse(getComputedStyle(e).backgroundColor));
      let background = { r: 255, g: 255, b: 255, a: 1 };
      for (const layer of layers.reverse()) if (layer.a > 0) background = over(layer, background);
      return background;
    };
    // Only what is on top: text under an open pop-up's dimmed backdrop is not read.
    const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
    const failures = [];
    let checked = 0;
    const walker = document.createTreeWalker(dialog ?? document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.nodeValue?.trim();
      const element = node.parentElement;
      if (!text || !element || !visible(element) || element.closest('script, style, noscript, option')) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const style = getComputedStyle(element);
      let opacity = 1;
      for (let e = element; e; e = e.parentElement) opacity *= Number(getComputedStyle(e).opacity);
      const background = backgroundFor(element);
      const fg = parse(style.color);
      fg.a *= opacity;
      const a = lum(over(fg, background));
      const b = lum(background);
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      const size = parseFloat(style.fontSize);
      const weight = Number(style.fontWeight) || 400;
      const required = size >= 24 || (size >= 18.66 && weight >= 700) ? 3 : 4.5;
      checked += 1;
      if (size < 13) failures.push({ text: text.slice(0, 40), size });
      if (ratio + 0.001 < required) failures.push({ text: text.slice(0, 40), ratio: ratio.toFixed(2), required });
    }
    return { checked, failures };
  });
  if (contrast.failures.length) throw new Error(`${label}: contrast or size ${JSON.stringify(contrast.failures.slice(0, 5))}`);
  // C6: each chip and button is measured against its own box.
  const cut = await page.locator('.standard-button, .standard-status-chip:not(.chats-chip--clip), .standard-filter-chip, .standard-tabs__tab, .chats-day')
    .evaluateAll((elements) => elements.filter((element) => {
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && element.scrollWidth > element.clientWidth + 1;
    }).map((element) => element.textContent.trim().slice(0, 40)));
  if (cut.length) throw new Error(`${label}: cut-off text ${[...new Set(cut)].slice(0, 5).join(' | ')}`);
  if (await page.locator('select, input[type="date"], input[type="datetime-local"], input[type="time"]').count()) {
    throw new Error(`${label}: a browser dropdown or date box is on the screen`);
  }
  if (/[٠-٩۰-۹]/.test(await page.locator('body').textContent())) throw new Error(`${label}: Arabic-Indic digits on screen`);
  return `one-main-button (${expectedMain}), tap-size (${controls.length}), no-sideways-scroll (${overflow.page}/${overflow.viewport}), contrast (${contrast.checked})`;
}

const rowsCount = (page) => page.locator('[data-chat-row]:visible').count();
const until = (page, fn, arg, label) => page.waitForFunction(fn, arg, { timeout: 15000 }).catch(() => { throw new Error(label); });

/** The list: tabs, search, the clients' filter, then a conversation and back (C1, C2), sending, a failed send, status. */
async function checkInbox(page, origin, width, lang) {
  const ar = lang === 'ar';
  const phone = isPhone(width);
  const label = `chats-inbox-${width}-${lang}`;
  // Owner, Chats round 4: the plain list (no assistant groups) on «الكل», so every chat shows; the groups have their own check.
  const openFlat = async (w, q) => { await open(page, origin, w, q ? `${q}&assistant=off` : '?assistant=off'); await page.locator('[data-chat-row]').first().waitFor({ state: 'visible' }); await page.getByRole('tab', { name: ar ? /الكل/ : /^All/ }).click(); };
  await openFlat(width, ar ? '' : '?lang=en');
  await page.locator('[data-chat-row]').first().waitFor({ state: 'visible' });
  if (await page.locator('h1:visible').count() !== 1) throw new Error(`${label}: expected one visible h1`);
  if (await page.locator('.chats-split').getAttribute('dir') !== (ar ? 'rtl' : 'ltr')) throw new Error(`${label}: wrong direction`);
  if (await rowsCount(page) !== 5) throw new Error(`${label}: expected 5 chats, found ${await rowsCount(page)}`);
  const basics = await checkBasics(page, label, width, 0);
  // P13.S1/S2 (Sales design move 3): the search sits on the title's row, so only the kinds of chat stand between it
  // and the chats.
  const head = await page.evaluate((name) => {
    const box = (el) => el.getBoundingClientRect();
    const list = box(document.querySelector('.chats-list'));
    const title = box(document.querySelector('.chats-list__title'));
    const search = document.querySelector(`input[type=search][aria-label="${name}"], input[type=search]`);
    const s = box(search);
    const row = box(document.querySelector('[data-chat-row]'));
    return { sameRow: s.top < title.bottom && s.bottom > title.top, first: Math.round(row.top - list.top) };
  }, ar ? 'بحث في المحادثات' : 'Search chats');
  if (!head.sameRow) throw new Error(`${label}: the search is not on the title's row`);
  // A phone's queues keep their 44 px touch height; the one filter row (line, kind, status) sits under them (owner,
  // Chats round 4), so 170 on a phone and 190 on a computer (110 and 100 before that row; a computer's tabs are taller).
  const most = phone ? 170 : 190;
  if (head.first > most) throw new Error(`${label}: the first chat starts ${head.first} px under the list's top (at most ${most})`);
  {
    // UI-CH-1: a full name typed into the search reads whole, here, at a 944 px page (a 360 px list) and with two lines.
    const fits = async (where) => {
      const box = page.getByRole('searchbox', { name: ar ? 'بحث في المحادثات' : 'Search chats' });
      await box.fill(ar ? 'عبدالله السبيعي' : 'Abdullah Alsubaie');
      const m = await box.evaluate((e) => ({ room: e.clientWidth, text: e.scrollWidth }));
      // RV-CH-1: «مسح البحث» keeps focus in the search; leaving it brings the title back.
      await page.locator('.chats-list__search-room').getByRole('button', { name: ar ? 'مسح البحث' : 'Clear search' }).click();
      if (await box.inputValue() !== '' || !await box.evaluate((e) => e === document.activeElement)) throw new Error(`${label}: ${where}: «مسح البحث» did not keep focus in an empty search`);
      await page.locator('body').click({ position: { x: 1, y: 1 } });
      if (await page.locator('#chats-list-title.standard-visually-hidden').count()) throw new Error(`${label}: ${where}: the title stays hidden after the search is cleared and left`);
      if (m.text > m.room + 1) throw new Error(`${label}: ${where}: the typed name needs ${m.text} px, the search shows ${m.room}`);
    };
    await fits('the inbox');
    if (!phone) {
      await page.setViewportSize({ width: 1290, height: 900 });
      await openFlat(1290, `?frame=sales${ar ? '' : '&lang=en'}`);
      await page.locator('[data-chat-row]').first().waitFor({ state: 'visible' });
      await fits('a 1290 px window beside the side menu');
      await page.setViewportSize({ width, height: 900 });
    }
    await openFlat(width, `?lines=both${ar ? '' : '&lang=en'}`);
    await page.locator('[data-chat-row]').first().waitFor({ state: 'visible' });
    await fits('two lines');
    await openFlat(width, ar ? '' : '?lang=en');
    await page.locator('[data-chat-row]').first().waitFor({ state: 'visible' });
  }
  {
    // UI-CH-4 (Chats round 4): with two lines the line is one choice in the one filter row, never a second row.
    await openFlat(width, `?lines=both${ar ? '' : '&lang=en'}`);
    await page.locator('[data-chat-row]').first().waitFor({ state: 'visible' });
    const lines = await page.evaluate(() => {
      const chips = [...document.querySelectorAll('.chats-list__choices > *')].map((chip) => Math.round(chip.getBoundingClientRect().top));
      const list = document.querySelector('.chats-list').getBoundingClientRect();
      return { rows: new Set(chips).size, first: Math.round(document.querySelector('[data-chat-row]').getBoundingClientRect().top - list.top) };
    });
    if (lines.rows !== 1) throw new Error(`${label}: the filter row with two lines takes ${lines.rows} rows`);
    if (lines.first > most + 60) throw new Error(`${label}: with two lines the first chat starts ${lines.first} px under the list's top (at most ${most + 60})`);
    await openFlat(width, ar ? '' : '?lang=en');
    await page.locator('[data-chat-row]').first().waitFor({ state: 'visible' });
  }
  if (!ar) {
    for (const text of ['Chats', 'Search chats', 'Mine', 'Unassigned', 'All kinds', 'Any status']) {
      if (!(await page.locator('body').textContent()).includes(text)) throw new Error(`${label}: English is missing «${text}»`);
    }
    console.log(`ok ${label}: English, LTR, ${basics}`);
    return;
  }
  // The assistant's groups (owner, Chats round 4): «بانتظار الفريق» open with Sara, «المساعد يجيب» folded until opened.
  await open(page, origin, width, '');
  await page.locator('[data-chat-row]').first().waitFor({ state: 'visible' });
  await page.getByRole('tab', { name: /الكل/ }).click();
  const team = page.getByRole('button', { name: /بانتظار الفريق/ });
  const helper = page.getByRole('button', { name: /المساعد يجيب/ });
  if (await team.getAttribute('aria-expanded') !== 'true' || await helper.getAttribute('aria-expanded') !== 'false') throw new Error(`${label}: the assistant groups do not start open / folded`);
  if (await page.locator('[data-chat-row]:visible', { hasText: 'نورة' }).count() !== 0) throw new Error(`${label}: a folded group shows its chat`);
  await helper.click();
  await until(page, () => [...document.querySelectorAll('[data-chat-row]')].some((r) => r.textContent.includes('نورة')), undefined, `${label}: opening «المساعد يجيب» does not show Noura`);
  await openFlat(width, '');
  // Latin digits and the overflowing unread count reads «99+», never reversed.
  if (!(await page.locator('.chats-row__unread').last().textContent()).includes('99+')) throw new Error(`${label}: the unread count does not read 99+`);

  // Owner, Chats round 4: the list opens on «لي» (the person's own chats); «الكل» lists every chat.
  await page.getByRole('tab', { name: /الكل/ }).click();
  // Search covers names, phones and previews.
  await page.getByRole('searchbox', { name: 'بحث في المحادثات' }).fill('نورة');
  await until(page, () => document.querySelectorAll('[data-chat-row]').length === 1, undefined, `${label}: search did not narrow the list`);
  // UI-C2: the searched count is said while searching.
  if (!(await page.locator('.chats-list__found').textContent()).includes('محادثة واحدة')) throw new Error(`${label}: the searched count is not shown`);
  await page.getByRole('searchbox', { name: 'بحث في المحادثات' }).fill('');
  await until(page, () => document.querySelectorAll('[data-chat-row]').length === 5, undefined, `${label}: clearing the search did not bring the list back`);

  // The kind of chat, then «بانتظار الرد» holds the client whose task waits on the customer (one filter row of choices).
  const choose = async (menu, item) => { await page.getByRole('button', { name: menu }).click(); await page.getByRole('menuitemradio', { name: item }).click(); };
  await choose(/^النوع/, /^العملاء/);
  await choose(/^الحالة/, /^بانتظار الرد/);
  await until(page, () => document.querySelectorAll('[data-chat-row]').length === 1 && document.querySelector('[data-chat-row]').textContent.includes('نورة'), undefined, `${label}: «بانتظار الرد» does not show Noura only`);
  await choose(/^الحالة/, /^مغلقة/);
  await until(page, () => document.querySelectorAll('[data-chat-row]').length === 1 && document.querySelector('[data-chat-row]').textContent.includes('عبدالله'), undefined, `${label}: «مغلقة» does not show the resolved chat`);
  await choose(/^الحالة/, /^كل الحالات/);
  await choose(/^النوع/, /^كل الأنواع/);
  await until(page, () => document.querySelectorAll('[data-chat-row]').length === 5, undefined, `${label}: «الكل» does not list every chat`);

  // Open Sara's conversation: the title takes focus (C2).
  await page.locator('[data-chat-row]', { hasText: 'سارة' }).click();
  await page.locator('.chats-head__name').waitFor({ state: 'visible' });
  await until(page, () => document.activeElement?.classList.contains('chats-head__name'), undefined, `${label}: the conversation title did not take focus`);
  const convo = await checkBasics(page, `${label}-conversation`, width, 1);
  if (await page.locator('h1:visible').count() !== 1) throw new Error(`${label}: the conversation has more than one visible h1`);
  if (!(await page.locator('.chats-head__meta').textContent()).includes('050 000 0001')) throw new Error(`${label}: the phone is not written as 050 000 0001`);
  if (!(await page.locator('.chats-task').textContent()).match(/متأخرة/)) throw new Error(`${label}: the late task does not say how late`);
  if (!(await page.locator('.chats-day').first().textContent()).includes('أمس')) throw new Error(`${label}: the first day is not «أمس»`);

  // BW-W3A-9: the older call, three days late, is not hidden behind the newer WhatsApp task: «+1 مفتوحة · متأخرة 3 أيام»
  // opens the client's open tasks, each with its own «تسجيل النتيجة».
  // A phone's one row says «+1»; the button is under the tap on the task.
  if (phone) {
    // FCL-UI-2: «+1» rides in the late chip, so the task's type keeps its room.
    if (!(await page.locator('.chats-task .standard-status-chip').first().textContent()).includes('+1')) throw new Error(`${label}: the phone task bar's late chip does not say «+1»`);
    const typeWidth = await page.locator('.chats-task__title').evaluate((e) => e.getBoundingClientRect().width);
    if (typeWidth < 80) throw new Error(`${label}: the phone task bar's type is ${Math.round(typeWidth)} px wide`);
    await page.locator('.chats-task__toggle').click();
  }
  const more = page.locator('.chats-task__more button');
  // With the client panel beside it (owner, Chats round 4) a computer's conversation is narrower and its task bar may fold
  // to one row, as on a laptop: the open tasks are then under the tap on the task.
  if (!phone && !(await more.isVisible()) && await page.locator('.chats-task__toggle').count()) await page.locator('.chats-task__toggle').click();
  if (!(await more.textContent()).includes('+1 مفتوحة · متأخرة 3 أيام')) throw new Error(`${label}: the task bar does not say «+1 مفتوحة · متأخرة 3 أيام»`);
  // FCL-UI-4: the count is its own left-to-right run, so it reads «+1», not «1+».
  if ((await more.locator('bdi[dir="ltr"]').first().textContent()) !== '+1') throw new Error(`${label}: «+1» is not kept left to right`);
  await more.click();
  const openTasks = page.getByRole('dialog', { name: 'المهام المفتوحة للعميل' });
  await openTasks.waitFor({ state: 'visible' });
  await checkBasics(page, `${label}-open-tasks`, width, 0);
  if (await openTasks.locator('.chats-open-tasks__row').count() !== 2) throw new Error(`${label}: the open tasks list does not hold both tasks`);
  if (!(await openTasks.locator('.chats-open-tasks__row').nth(1).textContent()).includes('متأخرة 3 أيام')) throw new Error(`${label}: the older task does not say it is 3 days late`);
  await openTasks.locator('.chats-open-tasks__row').nth(1).getByRole('button', { name: 'تسجيل النتيجة' }).click();
  await openTasks.waitFor({ state: 'detached' });
  // The completion pop-up opens on the older call, not the bar's WhatsApp task; its close button is the header's first.
  const outcomeTitle = page.locator('h2', { hasText: 'تسجيل نتيجة المتابعة' });
  await outcomeTitle.waitFor({ state: 'visible' });
  const outcome = outcomeTitle.locator('xpath=ancestor::div[contains(@class, "rounded-2xl")][1]');
  if (!(await outcome.textContent()).includes('مكالمة استرجاع بعد عدم الحضور')) throw new Error(`${label}: the outcome pop-up is not for the older call`);
  await outcome.locator('button').first().click();
  await outcomeTitle.waitFor({ state: 'detached' });
  if (phone) await page.locator('.chats-task__toggle').click();

  // A failed send says why in words and goes out again on «إعادة المحاولة».
  const failed = page.locator('.chats-bubble--failed');
  if (!(await failed.textContent()).includes('تعذر توصيل الرسالة')) throw new Error(`${label}: the failed send does not say why`);
  await failed.getByRole('button', { name: 'إعادة المحاولة' }).click();
  await failed.waitFor({ state: 'detached' });

  // Sending: the box clears at once and the message is in the thread.
  const box = page.getByRole('textbox', { name: 'نص الرسالة' });
  await box.fill('رسالة تجريبية من الفحص');
  await page.getByRole('button', { name: 'إرسال', exact: true }).click();
  await page.locator('.chats-bubble--out', { hasText: 'رسالة تجريبية من الفحص' }).waitFor({ state: 'visible' });
  if (await box.inputValue() !== '') throw new Error(`${label}: the box was not cleared after sending`);

  // The project message's actions: details, add to options and units, with the client linked.
  const strip = page.locator('.chats-bubble__actions').first();
  if (await strip.getByRole('button').count() !== 3) throw new Error(`${label}: the project message does not have its three actions`);

  // UI-M1: on a phone the task bar is one row, and while the message box has focus the chips and the task bar fold.
  if (phone) {
    // The send left focus in the box (typing goes on); leave it first.
    await page.locator('.chats-head__name').focus();
    await page.locator('.chats-task').waitFor({ state: 'visible' });
    const taskHeight = await page.locator('.chats-task').evaluate((e) => e.getBoundingClientRect().height);
    if (taskHeight > 64) throw new Error(`${label}: the phone task bar is ${Math.round(taskHeight)} px, not one row`);
    await box.focus();
    await until(page, () => !document.querySelector('.chats-task') && !document.querySelector('.chats-prefs--row'), undefined, `${label}: the task bar and chips did not fold while typing`);
    await page.locator('.chats-head__name').focus();
    await page.locator('.chats-task').waitFor({ state: 'visible' });
  } else {
    // BW-CH-4: a tool chosen from «أدوات» opens with focus inside its own pop-up.
    await showTop(page);
    await page.getByRole('button', { name: 'أدوات', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: /تسجيل تواصل/ }).click();
    const tool = page.getByRole('dialog', { name: /تسجيل تواصل —/ });
    await tool.waitFor({ state: 'visible' });
    await until(page, () => !!document.activeElement?.closest('[role="dialog"]') && document.querySelector('[role="dialog"]')?.textContent?.includes('تسجيل تواصل —'), undefined, `${label}: focus is not inside the tool's pop-up`);
    await page.keyboard.press('Escape');
    await tool.waitFor({ state: 'detached' });
  }

  // Status in the standard pop-up: archive, then active again.
  if (phone) await page.getByRole('button', { name: 'إجراءات العميل والمشاريع' }).click();
  else await page.getByRole('button', { name: 'حالة المحادثة' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.waitFor({ state: 'visible' });
  await checkBasics(page, `${label}-sheet`, width, 0);
  await sheet.getByRole('radio', { name: 'مؤرشف' }).click();
  await sheet.waitFor({ state: 'detached' });
  await page.locator('.chats-head .standard-status-chip', { hasText: 'مؤرشف' }).waitFor({ state: 'visible' });
  if (phone) await page.getByRole('button', { name: 'إجراءات العميل والمشاريع' }).click();
  else await page.getByRole('button', { name: 'حالة المحادثة' }).click();
  await page.getByRole('dialog').getByRole('radio', { name: 'نشط' }).click();
  // The header leaves the default «نشط» out once the line's kind is there, on a phone and a computer (Sales V1 S0.2,
  // post-deploy UI-S0-2): the archived chip goes and the line's chip stays.
  await page.locator('.chats-head .standard-status-chip', { hasText: 'مؤرشف' }).waitFor({ state: 'detached' });
  await page.locator('.chats-head .chats-head__line').waitFor({ state: 'visible' });

  // C1: the system back returns to the list (phone: the list shows again); C2: focus goes back to the row.
  await page.goBack();
  await until(page, () => /\/model\/chats$/.test(window.location.pathname), undefined, `${label}: back did not return to the list`);
  await page.locator('[data-chat-row]').first().waitFor({ state: 'visible' });
  await until(page, () => !!document.activeElement?.closest('[data-chat-row]') && document.activeElement.textContent.includes('سارة'), undefined, `${label}: focus did not return to Sara's row`);
  if (phone) {
    // The in-page back says where it goes and goes there.
    await page.locator('[data-chat-row]', { hasText: 'نورة' }).click();
    await page.getByRole('button', { name: 'رجوع: المحادثات' }).click();
    await page.locator('[data-chat-row]').first().waitFor({ state: 'visible' });
  }
  console.log(`ok ${label}: ${basics}; tabs, search and client filter; the conversation's title takes focus and back returns to the row; sending; a failed send in words with retry; status in the pop-up; ${convo}`);
}

/** The template page: errors under their boxes, a refusal in view (C3), the save replaces the page (C1). */
async function checkTemplatePage(page, origin, width, lang) {
  const ar = lang === 'ar';
  const label = `chats-template-${width}-${lang}`;
  await open(page, origin, width, `?screen=template&record=project${ar ? '' : '&lang=en'}`);
  await page.locator('h1', { hasText: 'واحة النرجس' }).first().waitFor({ state: 'visible' });
  const basics = await checkBasics(page, label, width, 1);
  if (!ar) {
    for (const text of ['Template name', 'Arabic body', 'English body', 'Message images (sent after the text)', 'Generate project messages']) {
      if (!(await page.locator('body').textContent()).includes(text)) throw new Error(`${label}: English is missing «${text}»`);
    }
    console.log(`ok ${label}: English, LTR, ${basics}`);
    return;
  }
  if (await page.locator('.chats-gallery__image').count() !== 2) throw new Error(`${label}: the project template's two images are not shown`);
  // A new template: an empty save shows every error at once.
  await open(page, origin, width, '?screen=template');
  await page.getByRole('textbox', { name: /اسم القالب/ }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'حفظ', exact: true }).click();
  await page.locator('.standard-field__error', { hasText: 'الاسم مطلوب' }).waitFor({ state: 'visible' });
  await page.locator('.standard-field__error', { hasText: 'يجب إدخال نص أو مرفق على الأقل' }).waitFor({ state: 'visible' });
  // A refused save: the banner is in view and focused, the typing stays (C3).
  await open(page, origin, width, '?screen=template&fail=save');
  await page.getByRole('textbox', { name: /اسم القالب/ }).fill('قالب الفحص');
  await page.getByRole('textbox', { name: 'النص العربي' }).fill('نص الفحص');
  await page.getByRole('button', { name: 'حفظ', exact: true }).click();
  const banner = page.locator('.standard-failure-banner');
  await banner.waitFor({ state: 'visible' });
  if (!(await banner.textContent()).includes('البيانات المرسلة غير صحيحة')) throw new Error(`${label}: the refusal is not in plain words`);
  await until(page, () => !!document.activeElement?.closest('.chats-page__failure'), undefined, `${label}: the refusal did not take focus`);
  const inView = await banner.evaluate((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight; });
  if (!inView) throw new Error(`${label}: the refusal is not in view`);
  if (await page.getByRole('textbox', { name: /اسم القالب/ }).inputValue() !== 'قالب الفحص') throw new Error(`${label}: the refusal lost the typing`);
  // A saved template: «تم الحفظ» on the button, then the templates page replaces this one (C1).
  await open(page, origin, width, '?screen=template');
  const before = await page.evaluate(() => history.length);
  await page.getByRole('textbox', { name: /اسم القالب/ }).fill('قالب الفحص');
  await page.getByRole('textbox', { name: 'النص العربي' }).fill('نص الفحص');
  await page.getByRole('button', { name: 'حفظ', exact: true }).click();
  await page.locator('[data-result="saved"]').first().waitFor({ state: 'attached' });
  await until(page, () => !window.location.pathname.includes('/model/chat_templates/'), undefined, `${label}: the saved form did not leave`);
  if (await page.evaluate(() => history.length) !== before) throw new Error(`${label}: the saved form added a history entry instead of replacing its own`);
  // Delete asks first and says what is lost (P3.2), never the browser's box.
  await open(page, origin, width, '?screen=template&record=contact');
  await page.getByRole('button', { name: 'حذف', exact: true }).click();
  const confirm = page.getByRole('dialog');
  await confirm.waitFor({ state: 'visible' });
  if (!(await confirm.textContent()).includes('ولن يظهر في اختيار القوالب')) throw new Error(`${label}: delete does not say what is lost`);
  await confirm.getByRole('button', { name: 'حذف القالب' }).click();
  await until(page, () => !window.location.pathname.includes('/model/chat_templates/'), undefined, `${label}: delete did not leave the page`);
  console.log(`ok ${label}: ${basics}; every error at once; a refusal in plain words, in view and focused with the typing kept; saved on the button then replaced; delete asks with what is lost`);
}

/**
 * RV-1: a record page opened over a chat (the client's page on a phone, a project's page from a bubble) sits under the
 * app's older dialogs, so a dialog it opens is the top element; Escape closes that dialog, not the page; the system
 * back closes the page (C1) and focus returns to what opened it.
 */
async function checkLayers(page, origin, width) {
  const label = `chats-layers-${width}`;
  const topIsDialog = () => page.evaluate(() => !!document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest('.modal-overlay'));
  const steps = [];
  await open(page, origin, width, '?open=client');
  if (isPhone(width)) {
    // Owner, Chats round 4: the name opens the client panel as a sheet; «فتح ملف العميل» there opens the client's page.
    await page.locator('.chats-head__name-button').click();
    await page.getByRole('dialog').getByRole('button', { name: 'فتح ملف العميل' }).click();
    const layer = page.locator('.chats-layer');
    await layer.locator('.client-page').waitFor({ state: 'visible' });
    if (await layer.getByRole('button', { name: 'إغلاق', exact: true }).count()) throw new Error(`${label}: the layer draws a second way back`);
    await layer.getByRole('button', { name: 'إضافة خيار' }).click();
    await layer.getByRole('button', { name: 'لم نجد ما يناسبه' }).first().click();
    await page.locator('.modal-overlay').waitFor({ state: 'visible' });
    if (!await topIsDialog()) throw new Error(`${label}: the client page's dialog is not on top`);
    await page.keyboard.press('Escape');
    await page.locator('.modal-overlay').waitFor({ state: 'detached' });
    if (!await layer.count()) throw new Error(`${label}: Escape on the dialog also closed the client's page`);
    // BW-W3A-2: a refused interest load is said in words with a retry, never the database's text.
    await layer.getByRole('tab', { name: 'الملف', exact: true }).or(layer.getByRole('button', { name: 'الملف', exact: true })).first().click();
    const details = layer.getByRole('button', { name: 'تفاصيل الخيارات وإدارتها' });
    if (await details.getAttribute('aria-expanded') !== 'true') await details.click();
    const interest = layer.locator('[data-interest-failure]');
    await interest.waitFor({ state: 'visible' });
    if (!(await interest.textContent()).includes('تعذّر تحميل الاهتمام الآن. لم يتغير شيء. أعد المحاولة.')) throw new Error(`${label}: the interest failure is not in words`);
    if (/permission denied|tracked_interest_score/.test(await layer.textContent())) throw new Error(`${label}: the database's text is on the client page`);
    await interest.getByRole('button', { name: 'إعادة المحاولة' }).click();
    await interest.locator('.standard-failure-banner__retry-failure').waitFor({ state: 'visible' });
    steps.push('a refused interest load in words with a retry that says when it fails again');
    await page.goBack();
    await layer.waitFor({ state: 'detached' });
    await until(page, () => document.activeElement?.classList.contains('chats-head__name-button'), undefined, `${label}: focus did not return to the client's name`);
    steps.push('the client page\'s old dialog on top, Escape closes only it, back closes the page with focus on the name');
  }
  await page.locator('.chats-bubble__actions').first().getByRole('button', { name: 'تفاصيل المشروع' }).click();
  const layer = page.locator('.chats-layer');
  await layer.getByRole('button', { name: 'تحرير المشروع' }).waitFor({ state: 'visible' });
  await layer.getByRole('button', { name: 'تحرير المشروع' }).click();
  await page.locator('.modal-overlay').waitFor({ state: 'visible' });
  if (!await topIsDialog()) throw new Error(`${label}: «تحرير المشروع» opens under the project's page`);
  await page.keyboard.press('Escape');
  await page.locator('.modal-overlay').waitFor({ state: 'detached' });
  if (!await layer.count()) throw new Error(`${label}: Escape on the dialog also closed the project's page`);
  await page.goBack();
  await layer.waitFor({ state: 'detached' });
  await until(page, () => document.activeElement?.textContent?.includes('تفاصيل المشروع'), undefined, `${label}: focus did not return to «تفاصيل المشروع»`);
  steps.push('«تحرير المشروع» on top of the project page, back closes it with focus on the bubble\'s button');
  console.log(`ok ${label}: ${steps.join('; ')}`);
}

/** UI-R1-N1: the conversation's number is shown whole on a phone (here 360 or 390 wide), never cut. */
async function checkNumber(page, origin, width, lang) {
  const label = `chats-number-${width}-${lang}`;
  await open(page, origin, width, `?open=client${lang === 'en' ? '&lang=en' : ''}`);
  const number = page.locator('.chats-head__number');
  await number.waitFor({ state: 'visible' });
  if ((await number.textContent()).trim() !== '050 000 0001') throw new Error(`${label}: the number reads «${await number.textContent()}»`);
  const fits = await number.evaluate((e) => {
    const r = e.getBoundingClientRect();
    let clipped = false;
    for (let p = e.parentElement; p; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (s.overflow === 'visible' && s.overflowX === 'visible') continue;
      const b = p.getBoundingClientRect();
      if (r.left < b.left - 0.5 || r.right > b.right + 0.5) { clipped = true; break; }
    }
    return !clipped && e.scrollWidth <= e.clientWidth + 1 && r.left >= 0 && r.right <= window.innerWidth;
  });
  if (!fits) throw new Error(`${label}: the number is cut`);
  console.log(`ok ${label}: the whole number «050 000 0001» is visible`);
}

async function checkPopups(page, origin, width) {
  const label = `chats-popups-${width}`;
  // Log interaction: the outcome is asked for under its choices; one main button.
  await open(page, origin, width, '?screen=log');
  const log = page.getByRole('dialog');
  await log.waitFor({ state: 'visible' });
  await checkBasics(page, `${label}-log`, width, 1);
  // BW-W3A-8: opened from a WhatsApp conversation, the channel is WhatsApp.
  if (await log.getByRole('radio', { name: 'واتساب', exact: true }).getAttribute('aria-checked') !== 'true') throw new Error(`${label}: log interaction from a chat does not open on «واتساب»`);
  // BW-FCL-3: it proposes the bar's task (WhatsApp) and offers the older call as a choice.
  const which = log.getByRole('radiogroup', { name: 'أي مهمة مفتوحة تخص هذا التواصل؟' });
  if (await which.getByRole('radio').count() !== 2) throw new Error(`${label}: log interaction does not offer both open tasks`);
  if (await which.getByRole('radio', { name: /متابعة واتساب/ }).getAttribute('aria-checked') !== 'true') throw new Error(`${label}: log interaction does not propose the bar's task`);
  await log.getByRole('button', { name: 'تسجيل وتحريك العميل' }).click();
  await log.locator('.standard-field__error', { hasText: 'اختر نتيجة التواصل' }).waitFor({ state: 'visible' });

  // Schedule: a quick time confirms a moment in the future; the custom time is the standard picker.
  await open(page, origin, width, '?screen=schedule');
  const schedule = page.getByRole('dialog');
  await schedule.waitFor({ state: 'visible' });
  await checkBasics(page, `${label}-schedule`, width, 1);
  await schedule.getByRole('button', { name: /بعد ساعة/ }).click();
  const scheduled = await page.evaluate(() => window.__scheduled);
  const pageNow = await page.evaluate(() => Date.now());
  if (!scheduled || new Date(scheduled).getTime() < pageNow + 50 * 60_000) throw new Error(`${label}: «بعد ساعة» did not schedule an hour ahead (${scheduled})`);

  // The template picker: a two-language template asks which language, then inserts it.
  await open(page, origin, width, '?screen=picker');
  const picker = page.getByRole('dialog');
  await picker.waitFor({ state: 'visible' });
  await checkBasics(page, `${label}-picker`, width, 0);
  await picker.getByRole('button', { name: /واحة النرجس/ }).click();
  await picker.locator('.chats-template--choosing').getByRole('button', { name: 'العربية', exact: true }).click();
  const picked = await page.evaluate(() => window.__picked);
  if (!picked?.body?.includes('واحة النرجس') || picked.imageFileIds?.length !== 2) throw new Error(`${label}: the picked template did not carry its body and images`);
  await open(page, origin, width, '?screen=picker');
  await page.getByRole('dialog').waitFor({ state: 'visible' });
  await page.getByRole('dialog').getByRole('button', { name: 'إضافة قالب جديد' }).click();
  await checkBasics(page, `${label}-picker-new`, width, 1);
  await page.getByRole('dialog').getByRole('button', { name: 'حفظ القالب' }).click();
  await page.getByRole('dialog').locator('.standard-field__error', { hasText: 'الاسم مطلوب' }).waitFor({ state: 'visible' });

  // The project message generator: pick, generate, save one.
  await open(page, origin, width, '?screen=generator');
  const generator = page.getByRole('dialog');
  await generator.waitFor({ state: 'visible' });
  await checkBasics(page, `${label}-generator`, width, 1);
  await generator.getByRole('checkbox', { name: /واحة النرجس/ }).check();
  await generator.getByRole('button', { name: 'توليد (1)' }).click();
  const card = generator.locator('.chats-card').first();
  await until(page, () => (document.querySelector('[role="dialog"] .chats-card textarea')?.value ?? '').length > 0, undefined, `${label}: the message was not composed`);
  await card.getByRole('button', { name: 'حفظ', exact: true }).click();
  await card.locator('.standard-status-chip', { hasText: 'محفوظ' }).waitFor({ state: 'visible' });

  console.log(`ok ${label}: log interaction asks for the outcome; schedule an hour ahead; the picker asks the language and carries images; a new template's errors; the generator saves`);
}

/**
 * BW-W3A-1: on a laptop, inside the app's side menu, top bar and Sales section bar, an open conversation keeps at least
 * 280 px of messages. The top section starts hidden; shown, it gives way and scrolls in itself, and the message box
 * stays in view.
 */
async function checkLaptop(page, origin, [width, height], lang) {
  const label = `chats-laptop-${width}x${height}-${lang}`;
  await page.evaluate(() => { try { localStorage.clear(); } catch { /* none */ } });
  await open(page, origin, width, `?frame=sales&open=client${lang === 'en' ? '&lang=en' : ''}`, height);
  await page.locator('.chats-thread__scroll').waitFor({ state: 'visible' }).catch(async (error) => {
    const state = await page.evaluate(() => ({ url: location.href, text: document.body.innerText.slice(0, 160).replace(/\s+/g, ' ') }));
    throw new Error(`${label}: the conversation did not open (${state.url} · «${state.text}»): ${error.message.split('\n')[0]}`);
  });
  await settle(page, label);
  const measure = () => page.evaluate(() => {
    const box = (selector) => document.querySelector(selector)?.getBoundingClientRect();
    const pane = box('.chats-detail');
    const composer = box('.chats-detail__composer');
    return {
      thread: Math.round(box('.chats-thread__scroll')?.height ?? 0),
      // FCL-UI-5: the message box's whole box is inside the conversation pane and the window.
      composerInside: !!pane && !!composer && composer.top >= pane.top - 0.5 && composer.bottom <= pane.bottom + 0.5 && composer.bottom <= window.innerHeight + 0.5,
      composer: `${Math.round(composer?.top ?? 0)}-${Math.round(composer?.bottom ?? 0)} in ${Math.round(pane?.top ?? 0)}-${Math.round(pane?.bottom ?? 0)}`,
      sideways: document.documentElement.scrollWidth - window.innerWidth,
    };
  });
  const toggle = page.locator('.chats-head__tools button[aria-expanded]');
  if (await toggle.getAttribute('aria-expanded') !== 'false') throw new Error(`${label}: the top section does not start hidden on a short window`);
  const hidden = await measure();
  if (hidden.thread < 280) throw new Error(`${label}: the messages are ${hidden.thread} px tall with the top section hidden, below 280`);
  if (!hidden.composerInside) throw new Error(`${label}: the message box (${hidden.composer}) is not inside the conversation`);
  if (hidden.sideways > 0) throw new Error(`${label}: sideways scroll of ${hidden.sideways} px`);
  await toggle.click();
  const extra = page.locator('.chats-head__extra');
  await extra.waitFor({ state: 'visible' });
  await settle(page, `${label}-shown`);
  const shown = await measure();
  if (shown.thread < 280) throw new Error(`${label}: the messages are ${shown.thread} px tall with the top section shown, below 280`);
  // FCL-UI-1: shown, the section is never clipped: every control in it is wholly inside it and on the screen.
  const outside = await extra.evaluate((box) => {
    const b = box.getBoundingClientRect();
    if (box.scrollHeight > box.clientHeight + 1) return ['the section scrolls inside itself'];
    return [...box.querySelectorAll('button, a[href], select')].flatMap((e) => {
      const r = e.getBoundingClientRect();
      const inside = r.top >= b.top - 0.5 && r.bottom <= b.bottom + 0.5 && r.left >= Math.max(b.left, 0) - 0.5 && r.right <= Math.min(b.right, window.innerWidth) + 0.5;
      return inside ? [] : [`${(e.getAttribute('aria-label') || e.textContent || e.tagName).trim().slice(0, 30)} ${Math.round(r.left)},${Math.round(r.top)}-${Math.round(r.right)},${Math.round(r.bottom)}`];
    });
  });
  if (outside.length) throw new Error(`${label}: controls cut in the shown top section: ${outside.slice(0, 4).join(' | ')}`);
  // The rest of the actions are under «المزيد»: tools and the agent review.
  await extra.getByRole('button', { name: /^(المزيد|More)$/ }).click();
  const moreSheet = page.getByRole('dialog', { name: lang === 'en' ? 'More actions' : 'إجراءات أخرى' });
  await moreSheet.waitFor({ state: 'visible' });
  for (const name of lang === 'en' ? [/Agent review/, /Log interaction/] : [/مراجعة المساعد/, /تسجيل تواصل/]) {
    if (!await moreSheet.getByRole('button', { name }).count()) throw new Error(`${label}: «المزيد» does not hold ${name}`);
  }
  await page.keyboard.press('Escape');
  await moreSheet.waitFor({ state: 'detached' });
  // The section and the thread scroll together above it; the message box stays whole at the bottom (FCL-UI-5).
  if (!shown.composerInside) throw new Error(`${label}: with the top section shown the message box (${shown.composer}) is not inside the conversation`);
  await toggle.click();
  await page.evaluate(() => { try { localStorage.clear(); } catch { /* none */ } });
  console.log(`ok ${label}: messages ${hidden.thread} px with the top section hidden (the default), ${shown.thread} px shown with every control whole and the rest under «المزيد»; the message box in view`);
}

/**
 * E1 (Sales design move 3b, live chat full height): on any computer an open conversation starts with its top section
 * hidden, so the messages begin under one header row and the one-row task bar; «الإجراءات» in the header brings the
 * call and the rest of the actions back.
 */
async function checkFullHeight(page, origin, [width, height], lang, frame = false) {
  const label = `chats-full-height-${width}x${height}-${lang}${frame ? '-sales' : ''}`;
  await page.evaluate(() => { try { localStorage.clear(); } catch { /* none */ } });
  await open(page, origin, width, `?open=client${frame ? '&frame=sales' : ''}${lang === 'en' ? '&lang=en' : ''}`, height);
  await page.locator('.chats-thread__scroll').waitFor({ state: 'visible' });
  await settle(page, label);
  const toggle = page.locator('.chats-head__tools button[aria-expanded]');
  if (await toggle.getAttribute('aria-expanded') !== 'false') throw new Error(`${label}: the top section does not start hidden`);
  const start = await page.evaluate(() => Math.round(document.querySelector('.chats-thread__scroll').getBoundingClientRect().top
    - document.querySelector('.chats-detail').getBoundingClientRect().top));
  if (start > 200) throw new Error(`${label}: the messages start ${start} px below the conversation's top (at most 200)`);
  // The keyboard and the task bar are checked below with the section closed again.
  if (await toggle.textContent().then((words) => words.trim()) !== (lang === 'en' ? 'Actions' : 'الإجراءات')) throw new Error(`${label}: the header's button to show the actions is not «الإجراءات»`);
  // UI-3B-2: from the keyboard the button opens and closes the section and keeps the focus, saying which it is.
  await toggle.focus();
  await page.keyboard.press('Enter');
  await page.locator('.chats-head__extra').waitFor({ state: 'visible' });
  if (await toggle.getAttribute('aria-expanded') !== 'true' || !await toggle.evaluate((e) => e === document.activeElement)) throw new Error(`${label}: opening the top section lost the focus or did not say it is open`);
  await page.keyboard.press('Enter');
  await page.locator('.chats-head__extra').waitFor({ state: 'detached' });
  if (await toggle.getAttribute('aria-expanded') !== 'false' || !await toggle.evaluate((e) => e === document.activeElement)) throw new Error(`${label}: closing the top section lost the focus`);
  // UI-3B-1: the task bar is one row here too, «تسجيل النتيجة» never alone on a second line.
  const bar = await page.locator('.chats-task').evaluate((e) => Math.round(e.getBoundingClientRect().height));
  if (bar > 64) throw new Error(`${label}: the task bar is ${bar} px, not one row`);
  await page.evaluate(() => { try { localStorage.clear(); } catch { /* none */ } });
  console.log(`ok ${label}: the top section starts hidden, the messages start ${start} px down, «الإجراءات» brings the actions back`);
}

/**
 * FCL-UI-2: the task bar's row holds all its parts: every child of .chats-task__row lies inside the row and the window,
 * the late chip (with «+1» on a phone) is one line in its box, and the task's type keeps at least `minType` px.
 */
async function checkTaskRow(page, origin, [width, height], lang, frame = false, chat = 'client') {
  const label = `chats-task-row-${width}x${height}-${lang}${frame ? '-sales' : ''}${chat === 'client' ? '' : `-${chat}`}`;
  await page.evaluate(() => { try { localStorage.clear(); } catch { /* none */ } });
  await open(page, origin, width, `?open=${chat}${frame ? '&frame=sales' : ''}${lang === 'en' ? '&lang=en' : ''}`, height);
  const row = page.locator('.chats-task__row');
  await row.waitFor({ state: 'visible' });
  await settle(page, label);
  const m = await row.evaluate((r) => {
    const box = r.getBoundingClientRect();
    const out = [...r.children].flatMap((c) => {
      const b = c.getBoundingClientRect();
      if (!b.width) return [];
      const inside = b.left >= box.left - 0.5 && b.right <= box.right + 0.5 && b.left >= -0.5 && b.right <= window.innerWidth + 0.5;
      return inside ? [] : [`${c.textContent.trim().slice(0, 24)} ${Math.round(b.left)}-${Math.round(b.right)} (row ${Math.round(box.left)}-${Math.round(box.right)})`];
    });
    const chip = r.querySelector('.standard-status-chip');
    const cb = chip?.getBoundingClientRect();
    return {
      out, over: r.scrollWidth - r.clientWidth, rowWidth: Math.round(box.width),
      chip: chip ? { text: chip.textContent.trim(), height: Math.round(cb.height), over: chip.scrollWidth - chip.clientWidth } : null,
      type: Math.round(r.querySelector('.chats-task__title')?.getBoundingClientRect().width ?? 0),
      action: r.querySelector('.chats-task__action')?.textContent.trim(),
    };
  });
  if (m.out.length || m.over > 1) throw new Error(`${label}: the task bar's parts leave the row (${m.over} px over): ${m.out.join(' | ')}`);
  if (!m.chip || m.chip.height > 34 || m.chip.over > 1) throw new Error(`${label}: the late chip «${m.chip?.text}» is not one line in its box`);
  const phone = isPhone(width);
  if (phone && !m.chip.text.includes('+1')) throw new Error(`${label}: the phone's late chip «${m.chip.text}» does not say «+1»`);
  // DC-UI-3: Noura's bar task is on time and her older call is 4 days late: the phone row shows the late pair, and
  // the toggle's name says it in full.
  if (phone && chat === 'waiting') {
    if (!m.chip.text.includes(lang === 'en' ? '+1 · 4d late' : '+1 · متأخرة 4ي')) throw new Error(`${label}: the late pair reads «${m.chip.text}»`);
    const toggleName = await page.locator('.chats-task__toggle').textContent();
    if (!toggleName.includes(lang === 'en' ? '4 days late' : 'متأخرة 4 أيام')) throw new Error(`${label}: the toggle's name does not say how late («${toggleName}»)`);
  }
  // About 6em of the 16 px type (a phone keeps at least 5em, 80 px).
  if (m.type < (phone ? 80 : 96)) throw new Error(`${label}: the task's type is ${m.type} px wide`);
  console.log(`ok ${label}: row ${m.rowWidth} px holds every part; chip «${m.chip.text}» one line; type ${m.type} px; action «${m.action}»`);
}

/**
 * DC-UI-2: with a list longer than its pane (19 rows, the last ones unread) the page itself never scrolls in the
 * Sales shell: the page is exactly the window's height and the message box stays on screen.
 */
async function checkPageFits(page, origin, [width, height], lang) {
  const label = `chats-page-fits-${width}x${height}-${lang}`;
  await open(page, origin, width, `?frame=sales&open=client&rows=many&assistant=off${lang === 'en' ? '&lang=en' : ''}`, height);
  await page.locator('.chats-thread__scroll').waitFor({ state: 'visible' });
  // Owner, Chats round 4: the list opens on «لي»; every chat is under «الكل».
  await page.getByRole('tab', { name: /^(All|الكل)/ }).click();
  await settle(page, label);
  const m = await page.evaluate(() => {
    const rows = document.querySelectorAll('[data-chat-row]');
    const lastUnread = !!rows[rows.length - 1]?.querySelector('.chats-row__unread');
    window.scrollTo(0, 99999);
    const scrolled = window.scrollY;
    window.scrollTo(0, 0);
    const composer = document.querySelector('.chats-detail__composer').getBoundingClientRect();
    return { rows: rows.length, lastUnread, page: document.documentElement.scrollHeight, scrolled, composerBottom: Math.round(composer.bottom) };
  });
  if (m.rows < 16 || !m.lastUnread) throw new Error(`${label}: the long list is not set up (${m.rows} rows, last unread ${m.lastUnread})`);
  if (m.page !== height || m.scrolled !== 0) throw new Error(`${label}: the page is ${m.page} px tall in a ${height} px window and scrolls ${m.scrolled} px`);
  if (m.composerBottom > height) throw new Error(`${label}: the message box ends at ${m.composerBottom}, below the window`);
  console.log(`ok ${label}: ${m.rows} rows (the last unread); the page is the window's ${height} px and does not scroll; the message box in view`);
}

/** DC-UI-1: an app alert (the sync failure TEST shows on opening a chat) never sits over the message box. */
async function checkAlertPlacement(page, origin, [width, height], lang, frame) {
  const label = `chats-alert-${width}x${height}-${lang}${frame ? '-sales' : ''}`;
  await open(page, origin, width, `?open=client&toast=sync${frame ? '&frame=sales' : ''}${lang === 'en' ? '&lang=en' : ''}`, height);
  await page.locator('.wassel-toasts').waitFor({ state: 'visible' });
  await page.locator('.chats-detail__composer').waitFor({ state: 'visible' });
  await settle(page, label);
  const m = await page.evaluate(() => {
    const t = document.querySelector('.wassel-toasts').getBoundingClientRect();
    const c = document.querySelector('.chats-detail__composer').getBoundingClientRect();
    const overlap = Math.max(0, Math.min(t.right, c.right) - Math.max(t.left, c.left)) * Math.max(0, Math.min(t.bottom, c.bottom) - Math.max(t.top, c.top));
    return { overlap, inside: t.left >= -0.5 && t.right <= window.innerWidth + 0.5, composerOn: c.top >= 0 && c.bottom <= window.innerHeight + 0.5, toast: `${Math.round(t.top)}-${Math.round(t.bottom)}`, composer: `${Math.round(c.top)}-${Math.round(c.bottom)}` };
  });
  if (m.overlap > 0) throw new Error(`${label}: the alert (${m.toast}) sits over the message box (${m.composer})`);
  if (!m.inside || !m.composerOn) throw new Error(`${label}: the alert leaves the screen or the message box is off it`);
  console.log(`ok ${label}: the alert at ${m.toast} px, the message box at ${m.composer} px, apart`);
}

/** BW-FCL-1: on a computer the project page opened from a chat sits beside the app's side menu, not under it. */
async function checkLaptopLayer(page, origin, lang) {
  const label = `chats-laptop-layer-1280x800-${lang}`;
  await open(page, origin, 1280, `?frame=sales&open=client${lang === 'en' ? '&lang=en' : ''}`, 800);
  const bubbleButton = page.locator('.chats-bubble__actions').first().getByRole('button', { name: lang === 'en' ? /Project details/ : 'تفاصيل المشروع' });
  await bubbleButton.click();
  const layer = page.locator('.chats-layer');
  const back = layer.getByRole('button', { name: lang === 'en' ? 'Back' : 'رجوع', exact: true });
  await back.waitFor({ state: 'visible' });
  await settle(page, label);
  const onTop = await back.evaluate((e) => {
    const r = e.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!hit && (hit === e || e.contains(hit));
  });
  if (!onTop) throw new Error(`${label}: «رجوع» on the project page is covered at its centre`);
  const menuOver = await layer.evaluate((e) => {
    const side = document.querySelector('.sidebar')?.getBoundingClientRect();
    const r = e.getBoundingClientRect();
    return side ? Math.max(0, Math.min(r.right, side.right) - Math.max(r.left, side.left)) : 0;
  });
  if (menuOver > 0) throw new Error(`${label}: the side menu overlaps the project page by ${Math.round(menuOver)} px`);
  await back.click();
  await layer.waitFor({ state: 'detached' });
  console.log(`ok ${label}: the project page sits beside the side menu and «رجوع» is on top at its centre`);
}

/**
 * A fresh Vite transforms the app's modules on the first load of each page; on a busy machine that alone can pass a
 * step's 30 s wait. Load every page the steps use once first, waiting (up to 3 minutes) for each to render.
 */
async function warmUp(page, origin) {
  const pages = [
    ['', '[data-chat-row]'],
    ['?open=client', '.chats-thread__scroll'],
    ['?frame=sales&open=client', '.chats-thread__scroll'],
    ['?screen=template&record=project', '.chats-page, .standard-frame, h1'],
    ['?screen=generator', '[role="dialog"]'],
  ];
  // Now and then the very first page of a fresh Vite stays blank (seen 5 times in about 30 runs, cause not found:
  // possibly a reload Vite announces over the socket the preview refuses). Each page is loaded again until it
  // renders, within the same 3 minutes; the steps after it never reload.
  for (const [query, ready] of pages) {
    await page.setViewportSize({ width: 1366, height: 900 });
    const deadline = Date.now() + 180000;
    for (let attempt = 1; ; attempt += 1) {
      await page.goto(`${origin}${PREVIEW}${query}`, { waitUntil: 'load', timeout: 180000 });
      const shown = await page.locator(ready).first().waitFor({ state: 'visible', timeout: 30000 }).then(() => true, () => false);
      if (shown) break;
      if (Date.now() > deadline) throw new Error(`warm-up: ${PREVIEW}${query} did not render in 3 minutes (${attempt} loads)`);
    }
  }
  // The pages a conversation opens on demand (lazy), transformed now rather than inside a step's wait.
  await page.evaluate(async (paths) => { for (const path of paths) await import(/* @vite-ignore */ path); }, [
    '/src/pages/Clients/ClientDetailPage.tsx', '/src/pages/Projects/ProjectDetailPage.tsx',
    '/src/pages/Records/components/RecordFormModal.tsx', '/src/pages/Chats/components/ProjectsUnitsBrowser.tsx',
    '/src/pages/Followups/components/ProjectUnitsModal.tsx',
  ]);
}

const STATES = [
  { query: '?status=loading', main: 0, ready: (page) => page.locator('.standard-loading[data-shown]').first().waitFor({ state: 'attached' }) },
  { query: '?status=empty', main: 1, ready: (page) => page.locator('.standard-state--empty').first().waitFor({ state: 'visible' }) },
  { query: '?status=failed&open=client', main: 1, ready: (page) => page.locator('.chats-thread .standard-failure-banner').waitFor({ state: 'visible' }) },
  { query: '?screen=template&status=loading', main: 0, ready: (page) => page.locator('.standard-loading[data-shown]').first().waitFor({ state: 'attached' }) },
  { query: '?screen=template&status=failed', main: 0, ready: (page) => page.locator('.standard-state--failed').waitFor({ state: 'visible' }) },
];

async function checkStates(page, origin, width) {
  for (const state of STATES) {
    const label = `chats-state-${width}-${state.query}`;
    await open(page, origin, width, state.query);
    await state.ready(page);
    if (state.query === '?status=empty' && !(await page.locator('button[data-tone="main"]:visible').textContent()).includes('محادثة جديدة')) {
      throw new Error(`${label}: the empty list does not offer «محادثة جديدة»`);
    }
    console.log(`ok ${label}: ${await checkBasics(page, label, width, state.main)}`);
  }
}

/**
 * Sales V1 S0.2: every row and the open conversation say which kind of line it is on, «رسمي» (official, Meta) or
 * «خط وصل» (a Wassel line), as a calm chip beside the name (a phone's open chat: on the status line under it) that
 * never pushes the name or the task bar out of the row;
 * a Wassel line's chat shows «إرسال قالب» disabled with its reason as visible text (SPEC P1.5).
 */
async function checkLineKinds(page, origin, width, lang) {
  const label = `chats-lines-${width}-${lang}`;
  const en = lang === 'en';
  const words = en
    ? { official: 'Official', wassel: 'Wassel line', reason: 'official line only' }
    : { official: 'رسمي', wassel: 'خط وصل', reason: 'على الخط الرسمي فقط' };
  const q = (extra = '') => `?lines=both${extra}${en ? '&lang=en' : ''}`;

  // The list: with both kinds of line, every row says its kind beside the name, inside the row. «الكل» without the
  // assistant's groups (owner, Chats round 4), so every row shows.
  await open(page, origin, width, q('&assistant=off'));
  await page.locator('[data-chat-row]').first().waitFor({ state: 'visible' });
  await page.getByRole('tab', { name: en ? /^All/ : /الكل/ }).click();
  const rows = await page.evaluate(() => [...document.querySelectorAll('[data-chat-row]')].map((row) => {
    const chip = row.querySelector('.chats-row__line');
    const r = row.getBoundingClientRect();
    const c = chip?.getBoundingClientRect();
    const nameEl = row.querySelector('.chats-row__name');
    const name = nameEl?.getBoundingClientRect();
    const whole = !!nameEl && (nameEl.scrollWidth <= nameEl.clientWidth + 1 || (name?.width ?? 0) >= 40);
    return {
      key: row.getAttribute('data-chat-row'),
      kind: chip ? (chip.className.includes('--official') ? 'official' : 'wassel') : null,
      text: chip?.textContent?.trim() ?? '',
      inside: !!c && c.left >= r.left - 0.5 && c.right <= r.right + 0.5,
      nameShown: !!name && whole && name.width > 0 && name.left >= r.left - 0.5 && name.right <= r.right + 0.5,
    };
  }));
  const official = rows.filter((row) => row.kind === 'official');
  const wassel = rows.filter((row) => row.kind === 'wassel');
  if (official.length !== 1 || wassel.length < 1 || rows.some((row) => !row.kind)) throw new Error(`${label}: rows by kind ${JSON.stringify(rows.map((row) => row.kind))}`);
  if (official[0].text !== words.official || wassel.some((row) => row.text !== words.wassel)) throw new Error(`${label}: chip words ${JSON.stringify(rows.map((row) => row.text))}`);
  const bad = rows.filter((row) => !row.inside || !row.nameShown);
  if (bad.length) throw new Error(`${label}: a line chip leaves its row or hides the name: ${bad.map((row) => row.key).join(', ')}`);
  await checkBasics(page, `${label}-list`, width, 0);

  // A Wassel line's chat: the chip beside the name (a phone: on the one status line under it, which stays one line),
  // and «إرسال قالب» disabled with its reason beside it, in one slim row.
  const header = async (kind) => {
    const chip = page.locator(`.chats-head__line--${kind}`);
    await chip.waitFor({ state: 'visible' });
    if ((await chip.textContent()).trim() !== words[kind]) throw new Error(`${label}: the ${kind} header chip says «${(await chip.textContent()).trim()}»`);
    const fits = await page.evaluate(() => {
      const nameEl = document.querySelector('.chats-head__name');
      const name = nameEl?.getBoundingClientRect();
      const whole = !!nameEl && (nameEl.scrollWidth <= nameEl.clientWidth + 1 || (name?.width ?? 0) >= 40);
      const chip = document.querySelector('.chats-head__line')?.getBoundingClientRect();
      const head = document.querySelector('.chats-head')?.getBoundingClientRect();
      const meta = document.querySelector('.chats-head__meta');
      const metaChips = meta ? [...meta.querySelectorAll('.standard-status-chip')].map((el) => el.getBoundingClientRect().top) : [];
      const oneLine = metaChips.every((top) => Math.abs(top - (metaChips[0] ?? top)) < 4);
      const ok = !!name && !!chip && !!head && whole && name.width > 0 && chip.right <= head.right + 0.5 && chip.left >= head.left - 0.5
        && (window.innerWidth >= 768 ? Math.abs((chip.top + chip.bottom) / 2 - (name.top + name.bottom) / 2) < 16 : chip.top >= name.bottom - 8 && chip.top - name.bottom < 40 && oneLine);
      const r = (b) => b ? `${Math.round(b.left)}-${Math.round(b.right)}x${Math.round(b.top)}-${Math.round(b.bottom)}` : 'none';
      return { ok, detail: `name ${r(name)} chip ${r(chip)} head ${r(head)} meta chips on one line ${oneLine}` };
    });
    if (!fits.ok) throw new Error(`${label}: the ${kind} header chip is not placed beside a visible name (${fits.detail})`);
  };
  await open(page, origin, width, q('&open=client'));
  await page.locator('.chats-thread__scroll').waitFor({ state: 'visible' });
  await header('wassel');
  const actions = page.locator('[data-line-actions="wassel"]');
  await actions.waitFor({ state: 'visible' });
  if (!await actions.locator('button').isDisabled()) throw new Error(`${label}: «${en ? 'Send a template' : 'إرسال قالب'}» is not disabled on a Wassel line`);
  if (!(await actions.innerText()).includes(words.reason)) throw new Error(`${label}: the disabled action does not say why («${(await actions.innerText()).trim()}»)`);
  const tall = Math.round((await actions.boundingBox())?.height ?? 999);
  if (tall > 56) throw new Error(`${label}: the disabled template row is ${tall} px tall (at most 56, so the thread keeps its room)`);
  await checkBasics(page, `${label}-wassel`, width, 1);

  // The official chat: its chip, and no disabled row (its own bar has the real actions).
  await open(page, origin, width, q('&assistant=off'));
  await page.locator('[data-chat-row]').first().waitFor({ state: 'visible' });
  await page.getByRole('tab', { name: en ? /^All/ : /الكل/ }).click();
  await page.locator('.chats-row__line--official').first().click();
  await page.locator('.chats-thread__scroll').waitFor({ state: 'visible' });
  await header('official');
  if (await page.locator('[data-line-actions]').count()) throw new Error(`${label}: an official chat shows the Wassel line's disabled row`);
  console.log(`ok ${label}: rows say ${words.official} and ${words.wassel} beside the name; each open chat says its kind; a Wassel chat's template action is disabled with its reason in one row of ${tall} px; none on the official chat`);
}

/**
 * A customer who turned off marketing messages in WhatsApp (Meta's 131050): the same quiet line with its own words and
 * «تفعيل التسويق», which asks in the standard window and takes the line away when it goes through.
 */
async function checkMarketingLine(page, origin, [width, height], lang) {
  const label = `chats-marketing-line-${width}-${lang}`;
  const en = lang === 'en';
  const words = en ? { line: 'Customer turned off marketing messages in WhatsApp', undo: 'Turn marketing on', confirm: 'Send marketing again' }
    : { line: 'أوقف العميل الرسائل التسويقية من واتساب', undo: 'تفعيل التسويق', confirm: 'إعادة الرسائل التسويقية' };
  const line = page.locator('[data-stop-line]');
  await open(page, origin, width, `?open=client&stop=marketing${en ? '&lang=en' : ''}`, height);
  await line.waitFor({ state: 'visible' });
  if (!(await line.innerText()).includes(words.line)) throw new Error(`${label}: the line says «${await line.innerText()}»`);
  const boxes = await page.evaluate(() => {
    const rect = (selector) => { const r = document.querySelector(selector).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height }; };
    return { line: rect('[data-stop-line]'), text: rect('.chats-stop-line__text'), button: rect('[data-stop-line] button'), composer: rect('.chats-detail__composer .chats-composer'), screen: window.innerHeight };
  });
  for (const part of ['text', 'button']) {
    if (boxes[part].left < boxes.line.left - 0.5 || boxes[part].right > boxes.line.right + 0.5) throw new Error(`${label}: the ${part} leaves the line ${JSON.stringify(boxes)}`);
  }
  const apart = boxes.text.right <= boxes.button.left + 0.5 || boxes.button.right <= boxes.text.left + 0.5 || boxes.text.bottom <= boxes.button.top + 0.5;
  if (!apart) throw new Error(`${label}: the button covers the words ${JSON.stringify(boxes)}`);
  if (boxes.composer.bottom > boxes.screen + 0.5 || boxes.composer.top < boxes.line.bottom - 0.5) throw new Error(`${label}: the message box is off the screen or covered ${JSON.stringify(boxes)}`);
  await checkBasics(page, label, width, 1);
  await line.getByRole('button', { name: words.undo }).click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor({ state: 'visible' });
  await checkBasics(page, `${label}-ask`, width, 1);
  await dialog.getByRole('button', { name: words.confirm }).click();
  await dialog.waitFor({ state: 'hidden' });
  if (await line.count()) throw new Error(`${label}: the line is still there after marketing came back`);
}

/**
 * A customer who stopped automatic messages: one quiet line above the message box, whole and inside its column, with
 * the message box still on the screen; «تراجع» asks in the standard window, keeps it open in words when refused, and
 * takes the line away when it goes through. A person who may not send sees the line without the button.
 */
async function checkStopLine(page, origin, [width, height], lang, frame = false) {
  const label = `chats-stop-line-${width}-${lang}${frame ? '-sales' : ''}`;
  const en = lang === 'en';
  const words = en ? { line: 'Customer stopped automatic messages', undo: 'Undo', confirm: 'Start automatic messages', refused: 'nothing was changed' }
    : { line: 'أوقف العميل الرسائل التلقائية', undo: 'تراجع', confirm: 'إعادة الرسائل التلقائية', refused: 'لم يتغيّر شيء' };
  const q = (stop, extra = '') => `?open=client&stop=${stop}${extra}${frame ? '&frame=sales' : ''}${en ? '&lang=en' : ''}`;
  const line = page.locator('[data-stop-line]');
  const undo = line.getByRole('button', { name: words.undo });
  await open(page, origin, width, q('1'), height);
  await line.waitFor({ state: 'visible' });
  if (!(await line.innerText()).includes(words.line)) throw new Error(`${label}: the line says «${await line.innerText()}»`);
  const boxes = await page.evaluate(() => {
    const rect = (selector) => { const r = document.querySelector(selector).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height }; };
    return { line: rect('[data-stop-line]'), text: rect('.chats-stop-line__text'), button: rect('[data-stop-line] button'), composer: rect('.chats-detail__composer .chats-composer'), screen: window.innerHeight };
  });
  for (const part of ['text', 'button']) {
    if (boxes[part].left < boxes.line.left - 0.5 || boxes[part].right > boxes.line.right + 0.5) throw new Error(`${label}: the ${part} leaves the line ${JSON.stringify(boxes)}`);
  }
  const apart = boxes.text.right <= boxes.button.left + 0.5 || boxes.button.right <= boxes.text.left + 0.5 || boxes.text.bottom <= boxes.button.top + 0.5;
  if (!apart) throw new Error(`${label}: the button covers the words ${JSON.stringify(boxes)}`);
  if (boxes.composer.bottom > boxes.screen + 0.5 || boxes.composer.top < boxes.line.bottom - 0.5) throw new Error(`${label}: the message box is off the screen or covered ${JSON.stringify(boxes)}`);
  // The tablet's conversation inside the side menu is checked by checkTablet; here only the line itself is measured.
  if (!frame) {
    if (boxes.line.height > 56) throw new Error(`${label}: the line is ${Math.round(boxes.line.height)} px tall (at most 56)`);
    await checkBasics(page, label, width, 1);
  }

  await undo.click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor({ state: 'visible' });
  if (!frame) await checkBasics(page, `${label}-undo`, width, 1);
  if (await dialog.locator('button[data-tone="danger"]').count()) throw new Error(`${label}: the undo is a red button`);
  const focusIn = (selector) => page.waitForFunction((s) => document.activeElement?.matches(s), selector, { timeout: 5000 }).catch(() => { throw new Error(`${label}: focus is not on ${selector}`); });
  await focusIn('[role="dialog"] button[data-tone="quiet"], [role="dialog"] button[data-tone="secondary"]');
  if ((await page.evaluate(() => document.activeElement.textContent)).trim() !== (en ? 'Cancel' : 'إلغاء')) throw new Error(`${label}: the window does not open on Cancel`);
  await page.keyboard.press('Enter');
  await dialog.waitFor({ state: 'hidden' });
  await focusIn('[data-stop-line] button');
  await undo.click();
  await dialog.getByRole('button', { name: words.confirm }).click();
  await dialog.waitFor({ state: 'hidden' });
  await focusIn('.chats-composer__input');
  if (await line.count()) throw new Error(`${label}: the line is still there after the undo`);

  await open(page, origin, width, q('1', '&fail=undo'), height);
  await undo.click();
  await dialog.getByRole('button', { name: words.confirm }).click();
  await dialog.getByRole('alert').waitFor({ state: 'visible' });
  if (!(await dialog.getByRole('alert').innerText()).includes(words.refused)) throw new Error(`${label}: the refusal is not said in words`);
  if (!await line.count()) throw new Error(`${label}: the line left although the undo was refused`);

  await open(page, origin, width, q('view'), height);
  await line.waitFor({ state: 'visible' });
  if (await undo.count()) throw new Error(`${label}: a person who may not send can undo`);
  console.log(`ok ${label}: the line is whole (${Math.round(boxes.line.height)} px) above the message box; undo asks, says a refusal and takes the line away; no undo without the right to send`);
}

/**
 * A customer on two of our lines (?two): an address without a line opens the line of their NEWEST INCOMING message,
 * though our own answer on the other line is newer. The page names that line beside the message box; the messages, the
 * badge, the answer window, the address and the number an answer leaves from are all its. A message on the other line is
 * said quietly and moves nothing; what is typed on one line stays there. The chat pop-up, which has no address, too.
 */
async function checkTwoLines(page, origin, [width, height], lang, newest, frame = false) {
  const label = `chats-two-lines-${newest}-${width}-${lang}${frame ? '-sales' : ''}`;
  const en = lang === 'en';
  const q = (more = '') => `?two=${newest}&open=client${more}${frame ? '&frame=sales' : ''}${en ? '&lang=en' : ''}`;
  const LINE = {
    wassel: { id: 'app_sales', kind: en ? 'Wassel line' : 'خط وصل', name: en ? 'Sales · …0110' : 'المبيعات · …0110', words: en ? 'the sales line' : 'خط المبيعات' },
    official: { id: 'app_official', kind: en ? 'Official' : 'رسمي', name: en ? 'Official (sample) · …0144' : 'الخط الرسمي (تجريبي) · …0144', words: en ? 'the official line' : 'الخط الرسمي' },
  };
  const own = LINE[newest], other = LINE[newest === 'wassel' ? 'official' : 'wassel'];
  const fail = (message) => { throw new Error(`${label}: ${message}`); };
  const plain = (text) => text.replace(/[\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim();
  const box = page.locator('.chats-composer__input');
  const isOn = async (line, step, address = true) => {
    await page.locator(`[data-chat-line="${line.id}"]`).waitFor({ state: 'visible' }).catch(() => fail(`${step}: the page does not name ${line.name}`));
    const away = line === own ? other : own;
    await page.locator('.chats-thread__scroll', { hasText: line.words }).waitFor({ state: 'visible' }).catch(() => fail(`${step}: the line's messages did not come`));
    if (address) await page.waitForFunction((id) => { const row = document.querySelector('[data-chat-row][aria-current="true"]'); return new URLSearchParams(location.search).get('line') === id && (!row || row.getAttribute('data-chat-row').endsWith(id)); }, line.id).catch(() => {});
    const seen = await page.evaluate(() => ({
      name: document.querySelector('.chats-line-name__from')?.textContent ?? '', kind: document.querySelector('.chats-head__line')?.textContent ?? '',
      thread: document.querySelector('.chats-thread__scroll')?.textContent ?? '', window: [...document.querySelectorAll('.chats-detail__composer span')].some((e) => /Free replies|الرد الحر|24 hours passed|مضت 24/.test(e.textContent)),
      row: document.querySelector('[data-chat-row][aria-current="true"]')?.getAttribute('data-chat-row') ?? null, line: new URLSearchParams(location.search).get('line'),
    }));
    if (!plain(seen.name).includes(line.name)) fail(`${step}: it answers from «${plain(seen.name)}», expected ${line.name}`);
    if (seen.kind.trim() !== line.kind) fail(`${step}: the badge says «${seen.kind.trim()}»`);
    if (!seen.thread.includes(line.words) || seen.thread.includes(away.words)) fail(`${step}: the messages are not this line's alone`);
    if (seen.window !== (line === LINE.official)) fail(`${step}: the answer window note is ${seen.window ? 'on a Wassel line' : 'missing'}`);
    if (address && seen.line !== line.id) fail(`${step}: the address names ${seen.line}`);
    if (address && seen.row && !seen.row.endsWith(line.id)) fail(`${step}: the list marks ${seen.row}`);
  };
  const answer = async (line, text) => {
    await box.fill(text);
    await page.getByRole('button', { name: en ? 'Send' : 'إرسال', exact: true }).click();
    await page.waitForFunction((t) => window.__two.sent.some((m) => m.body === t), text);
    const from = await page.evaluate((t) => window.__two.sent.filter((m) => m.body === t).map((m) => m.line).join(), text);
    if (from !== line.id) fail(`«${text}» left from ${from}, expected ${line.id}`);
  };

  await page.evaluate(() => { try { localStorage.clear(); } catch { /* none */ } });
  for (const more of ['', '&late=1', '&line=app_gone']) {
    await open(page, origin, width, q(more), height);
    await isOn(own, more || 'no line in the address');
  }
  await settle(page, label);
  // The router's own count: the browser's stops at 50 steps. The line found took the address's place.
  if (await page.evaluate(() => history.state?.idx) !== 0) fail('finding the line added a step to the history');
  await checkBasicsIn(page, label, width);

  // Typing while the customer writes on the other line: nothing moves, and the page says so quietly.
  await box.click();
  await page.keyboard.type('Typed here');
  await page.evaluate(() => window.__two.arrive());
  const notice = page.locator(`[data-other-line="${other.id}"]`);
  await notice.waitFor({ state: 'visible' });
  if (!plain(await notice.textContent()).includes(other.name)) fail(`the notice says «${plain(await notice.textContent())}»`);
  await page.keyboard.type(' still');
  if (await box.inputValue() !== 'Typed here still' || !await box.evaluate((e) => e === document.activeElement)) fail('a message on the other line disturbed the typing');
  await isOn(own, 'a message came in on the other line');
  await checkBasicsIn(page, `${label}-notice`, width);

  // The other line has its own box; the words wait on theirs.
  await page.waitForTimeout(400);
  await notice.click();
  await isOn(other, 'the other line');
  if (await box.inputValue() !== '') fail('what was typed on one line shows up on the other');
  await answer(other, 'For the other line');
  await page.goBack();
  await isOn(own, 'back');
  if (await box.inputValue() !== 'Typed here still') fail('the typed words did not wait on their line');
  await answer(own, 'For this line');

  // The pop-up settles the same line, without an address.
  await open(page, origin, width, q('&popup=1'), height);
  await isOn(own, 'the pop-up', false);
  await answer(own, 'From the pop-up');

  // The open line is switched off: nothing is sent from another, and the words are kept.
  if (newest === 'wassel') {
    await open(page, origin, width, q(), height);
    await isOn(own, 'before it is switched off');
    await page.evaluate(() => window.__two.off());
    await page.locator('.chats-composer--waiting', { hasText: en ? 'is off now' : 'متوقف الآن' }).waitFor({ state: 'visible' });
  }
  await page.evaluate(() => { try { localStorage.clear(); } catch { /* none */ } });
  console.log(`ok ${label}: opens the line of the newest incoming message (also late, with a line that is gone, and in the pop-up) and names it; badge, messages, answer window, address and sender agree; a message on the other line moves nothing; drafts stay on their line`);
}

/** The line's name and its notice: whole, and tappable. The official bar's old small buttons are their own job. */
async function checkBasicsIn(page, label, width) {
  const bad = await page.locator('.chats-line-name').evaluate((element, min) => {
    const box = element.getBoundingClientRect(), pane = element.closest('.chats-detail').getBoundingClientRect(), input = document.querySelector('.chats-composer').getBoundingClientRect();
    const out = [...element.querySelectorAll('p, button')].flatMap((e) => {
      const r = e.getBoundingClientRect();
      return r.left < box.left - 0.5 || r.right > box.right + 0.5 || e.scrollWidth > e.clientWidth + 1 || (e.tagName === 'BUTTON' && r.height < min) ? [`${e.textContent.trim()} ${Math.round(r.width)}x${Math.round(r.height)}`] : [];
    });
    if (box.bottom > input.top + 0.5 || input.bottom > Math.min(pane.bottom, window.innerHeight) + 0.5) out.push('the message box is covered or off the screen');
    if (document.documentElement.scrollWidth > window.innerWidth) out.push('sideways scroll');
    return out;
  }, width < 768 ? 44 : 40);
  if (bad.length) throw new Error(`${label}: ${bad.join(' | ')}`);
}

/**
 * A tablet inside the app's own side menu: the page shows the list or the conversation, never a strip of one. Every
 * control of the shown pane is whole and at least 40 px tall, nothing scrolls sideways, and the way back is in view.
 * The records arrive after the page (?late=1), as on a slow connection.
 */
async function checkTablet(page, origin, menu, lang) {
  const label = `chats-tablet-820-${menu}-${lang}`;
  const en = lang === 'en';
  const draft = en ? 'A typed sample message that takes more than one line in a narrow message box.' : 'رسالة تجريبية مكتوبة تحتاج أكثر من سطر واحد في صندوق رسالة ضيق على الجهاز اللوحي.';
  const list = page.locator('.chats-split__list');
  const chat = page.locator('.chats-split__detail');
  const box = page.locator('.chats-composer__input');
  const menuButton = (open) => page.locator('.sidebar').getByRole('button', { name: open ? (en ? 'Collapse menu' : 'طي القائمة') : (en ? 'Expand menu' : 'توسيع القائمة'), exact: true });
  const shows = async (which, step) => {
    await until(page, ([l, c]) => {
      const seen = (s) => !!document.querySelector(s)?.getClientRects().length;
      return seen('.chats-split__list') === l && seen('.chats-split__detail') === c;
    }, [which !== 'chat', which !== 'list'], `${label}: ${step}: expected ${which}, the list is ${await list.isVisible()} and the conversation ${await chat.isVisible()}`);
    await settle(page, `${label}-${step}`);
  };
  const whole = async (step) => {
    const m = await page.evaluate(() => {
      const split = document.querySelector('.chats-split').getBoundingClientRect();
      const bad = [];
      let controls = 0;
      for (const e of document.querySelectorAll('.chats-split :is(button, a[href], textarea, input, .standard-status-chip, .chats-head__number, .chats-head__name, [data-stop-line])')) {
        // The preference chips are one sideways row (as on a phone); a list row's long name ends in «…» (P13.S5.7).
        if (e.closest('.chats-prefs--row') || e.matches('input[type="file"]')) continue;
        const r = e.getBoundingClientRect();
        if (!r.width || !r.height || e.closest('.standard-visually-hidden')) continue;
        const name = (e.getAttribute('aria-label') || e.textContent || e.tagName).trim().slice(0, 30);
        const pane = e.closest('.chats-split__list, .chats-split__detail')?.getBoundingClientRect() ?? split;
        if (r.left < pane.left - 0.5 || r.right > pane.right + 0.5) bad.push(`${name} leaves its pane`);
        else if (!e.matches('textarea, .chats-chip--clip, [data-chat-row]') && e.scrollWidth > e.clientWidth + 1) bad.push(`${name} is cut`);
        if (e.matches('button:not(.chats-head__name-button), a[href], textarea')) { controls += 1; if (r.height < 39.5) bad.push(`${name} is ${Math.round(r.height)} px tall`); }
      }
      return { bad, controls, page: Math.round(split.width), sideways: document.documentElement.scrollWidth - window.innerWidth };
    });
    if (m.bad.length) throw new Error(`${label}: ${step}: ${m.bad.slice(0, 6).join(' | ')}`);
    if (m.sideways > 0) throw new Error(`${label}: ${step}: sideways scroll of ${m.sideways} px`);
    return m;
  };
  const threadGap = () => page.locator('.chats-thread__scroll').evaluate((e) => Math.round(e.scrollHeight - e.scrollTop - e.clientHeight));
  const kept = async (step) => {
    if (await box.inputValue() !== draft) throw new Error(`${label}: ${step}: the typed text is gone`);
    if (!new URL(page.url()).pathname.endsWith(address)) throw new Error(`${label}: ${step}: the open chat's address changed to ${page.url()}`);
    await until(page, () => { const e = document.querySelector('.chats-thread__scroll'); return e.scrollHeight - e.scrollTop - e.clientHeight < 60; }, undefined, `${label}: ${step}: the thread is ${await threadGap()} px from its newest message`);
    const over = await box.evaluate((e) => e.scrollHeight - e.clientHeight);
    // The box's own 2 px border is not text.
    if (over > 2 && await box.evaluate((e) => e.offsetHeight) < 140) throw new Error(`${label}: ${step}: the message box hides ${over} px of the typed text`);
  };

  await page.evaluate(() => { try { localStorage.clear(); } catch { /* none */ } });
  await open(page, origin, 820, `?frame=sales&late=1&stop=1${en ? '&lang=en' : ''}`, 1180);
  if (menu === 'closed') await menuButton(true).click();
  await page.locator('[data-chat-row]').first().waitFor({ state: 'visible' });
  await shows('list', 'the list');
  const listRoom = await whole('the list');

  // A row opens the conversation in the list's place, with the title focused and the way back first.
  const row = page.locator('[data-chat-row]', { hasText: 'سارة' });
  await row.click();
  await shows('chat', 'an opened chat');
  await until(page, () => document.activeElement?.classList.contains('chats-head__name'), undefined, `${label}: the conversation title did not take focus`);
  await page.locator('[data-stop-line]').waitFor({ state: 'visible' });
  const address = new URL(page.url()).pathname;
  const chatRoom = await whole('the conversation');
  const back = page.getByRole('button', { name: en ? 'Back: Chats' : 'رجوع: المحادثات' });
  await back.waitFor({ state: 'visible' });
  const emptyBox = await box.evaluate((e) => e.offsetHeight);
  if (emptyBox > 48) throw new Error(`${label}: the empty message box is ${emptyBox} px tall`);

  // Typed text, focus, the address and the newest message survive folding the menu and turning the tablet.
  await box.fill(draft);
  await menuButton(menu === 'open').click();
  await shows('chat', 'the menu folded or opened');
  await whole('the menu folded or opened');
  await kept('the menu folded or opened');
  await menuButton(menu !== 'open').click();
  await box.focus();
  await page.setViewportSize({ width: 1180, height: 820 });
  await shows(menu === 'open' ? 'chat' : 'both', 'turned');
  await whole('turned');
  await kept('turned');
  await page.setViewportSize({ width: 820, height: 1180 });
  await shows('chat', 'turned back');
  await kept('turned back');
  if (!await box.evaluate((e) => e === document.activeElement)) throw new Error(`${label}: turning the tablet took the focus from the message box`);
  // Focus on a part that goes away (the way back, then a row of the list) moves to the conversation's title.
  await back.focus();
  await page.setViewportSize({ width: 1366, height: 1024 });
  await shows('both', 'a wide page');
  const onTitle = (step) => until(page, () => document.activeElement?.classList.contains('chats-head__name'), undefined, `${label}: ${step}: focus is lost`);
  await onTitle('the way back went');
  await row.focus();
  await page.setViewportSize({ width: 820, height: 1180 });
  await shows('chat', 'narrow again');
  await onTitle('the list went');

  // The browser's back and the page's own way back both return to the list, on the row.
  const onRow = (step) => until(page, () => !!document.activeElement?.closest('[data-chat-row]') && document.activeElement.textContent.includes('سارة'), undefined, `${label}: ${step}: focus did not return to the row`);
  await page.goBack();
  await shows('list', 'the browser back');
  await onRow('the browser back');
  await row.click();
  await shows('chat', 'opened again');
  if (await box.inputValue() !== draft) throw new Error(`${label}: the typed text did not wait for the person's return`);
  await back.click();
  await shows('list', 'the way back');
  await onRow('the way back');

  // An official line's chat keeps its answer window note, whole.
  await open(page, origin, 820, `?frame=sales&late=1&lines=both${en ? '&lang=en' : ''}`, 1180);
  // Owner, Chats round 4: the list opens on «لي»; the official chat is under «الكل».
  await page.getByRole('tab', { name: /^(All|الكل)/ }).click();
  await page.locator('.chats-row__line--official').first().click();
  const note = page.locator('.chats-detail__composer').getByText(en ? /Free replies for|24 hours passed/ : /الرد الحر متاح|مضت 24 ساعة/).first();
  await note.waitFor({ state: 'visible' });
  const noteFits = await note.evaluate((e) => { const r = e.getBoundingClientRect(); const p = e.closest('.chats-detail').getBoundingClientRect(); return r.left >= p.left && r.right <= p.right && e.scrollWidth <= e.clientWidth + 1; });
  if (!noteFits) throw new Error(`${label}: the official line's answer window note is cut`);
  await page.evaluate(() => { try { localStorage.clear(); } catch { /* none */ } });
  console.log(`ok ${label}: a page of ${listRoom.page} px shows the list (${listRoom.controls} controls) or the conversation (${chatRoom.controls}), each whole; the way back, typed text, focus, the address and the newest message survive the menu and a turn; the answer window note is whole`);
}

/**
 * The limit itself (BOTH_PANES_WIDTH, 920 px of page): one pixel under shows one pane; at it both show and the name,
 * number and buttons are whole. Where the name has no room beside the header's buttons, «إنهاء المحادثة» says «إنهاء»,
 * then shows its icon alone (useFitSteps, Button compact) keeping its words as its name and tooltip; on a wide page
 * again it has its full words back (UI-NC-1, 14 Dec 2026).
 */
async function checkBothPanes(page, origin, lang) {
  const label = `chats-both-panes-${lang}`;
  const seen = () => page.evaluate(() => {
    const at = (s) => document.querySelector(s).getClientRects().length > 0;
    const pane = document.querySelector('.chats-detail').getBoundingClientRect();
    const cut = [...document.querySelectorAll('.chats-detail :is(button, .chats-head__name, .chats-head__number, .standard-status-chip:not(.chats-chip--clip))')].filter((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && (r.left < pane.left - 0.5 || r.right > pane.right + 0.5 || e.scrollWidth > e.clientWidth + 1);
    }).map((e) => (e.getAttribute('aria-label') || e.textContent).trim().slice(0, 30));
    return { page: Math.round(document.querySelector('.chats-split').getBoundingClientRect().width), list: at('.chats-split__list'), chat: at('.chats-split__detail'), name: Math.round(document.querySelector('.chats-head__name').getBoundingClientRect().width), cut };
  });
  for (const [room, both] of [[919, false], [920, true]]) {
    await open(page, origin, 1280, `?frame=sales&open=client&lines=both${lang === 'en' ? '&lang=en' : ''}`, 900);
    await page.locator('.chats-thread__scroll').waitFor({ state: 'visible' });
    const now = await seen();
    if (!now.list || !now.chat) throw new Error(`${label}: a 1280 px laptop with the side menu open does not show both`);
    await page.setViewportSize({ width: 1280 - now.page + room, height: 900 });
    await until(page, (want) => (document.querySelector('.chats-split__list').getClientRects().length > 0) === want, both, `${label}: ${room} px of page ${both ? 'does not show both' : 'shows both'}`);
    await settle(page, `${label}-${room}`);
    const m = await seen();
    if (m.page !== room || !m.chat) throw new Error(`${label}: expected ${room} px of page, found ${JSON.stringify(m)}`);
    if (m.cut.length || m.name < 80) throw new Error(`${label}: ${room} px: cut: ${m.cut.join(' | ')} (name ${m.name} px)`);
  }
  // The header's buttons as shown: their words, or [words] for one shown as its icon alone.
  const tools = () => page.evaluate(() => [...document.querySelectorAll('.chats-head__tools button')].map((button) => ({
    words: button.textContent.trim(), alone: button.classList.contains('standard-button--compact'),
    tip: button.getAttribute('title') ?? '', icon: !!button.querySelector('.standard-button__icon svg'),
  })));
  const shown = (list) => list.map((button) => (button.alone ? `[${button.words}]` : button.words)).filter(Boolean).join(' · ');
  const narrowed = await tools();
  if (narrowed.some((button) => button.alone && (!button.words || !button.tip || !button.icon))) throw new Error(`${label}: 920 px: a button shown as its icon alone lost its name, tooltip or icon: ${JSON.stringify(narrowed)}`);
  const done = lang === 'en' ? 'Done' : 'إنهاء المحادثة';
  // M1 (TEST quick check, 14 Dec 2026): a button whose words were shortened («إنهاء») keeps its full words as its name,
  // so a screen reader hears «إنهاء المحادثة», not the short form with the full words only in its description.
  if (await page.locator('.chats-head__tools').getByRole('button', { name: done, exact: true }).count() !== 1) throw new Error(`${label}: 920 px: no header button is named «${done}» (header: ${shown(narrowed)})`);
  await page.setViewportSize({ width: 1366, height: 900 });
  // Where the page is wide enough for the client panel beside the conversation (owner, Chats round 4; the side menu may be
  // folded by an earlier check) the conversation keeps its 920 px room, so the short words may stay; nothing may be cut.
  await until(page, (words) => !!document.querySelector('.chats-detail-row__panel') || [...document.querySelectorAll('.chats-head__tools button')].some((button) => button.textContent.trim() === words && !button.classList.contains('standard-button--compact')), done, `${label}: a wide page again: «${done}» did not get its words back`);
  await settle(page, `${label}-wide`);
  const wide = await seen();
  if (wide.cut.length) throw new Error(`${label}: a wide page again: cut: ${wide.cut.join(' | ')}`);
  console.log(`ok ${label}: 919 px of page shows the conversation alone, 920 both, nothing cut in either (header at 920: ${shown(narrowed)}); a wide page has «${done}» back`);
}

/**
 * A name too long for its header ends in «…» and gives the whole name in its tooltip (14 Dec 2026). The long sample's
 * name is cut at 920 px of page and whole at 1700 (with the client panel beside the conversation from 1240 px,
 * owner, Chats round 4), where the tooltip only says what the name does.
 */
async function checkLongName(page, origin, lang) {
  const label = `chats-long-name-${lang}`;
  for (const [room, cutHere] of [[920, true], [1700, false]]) {
    await open(page, origin, 1280, `?frame=sales&open=long&lines=both${lang === 'en' ? '&lang=en' : ''}`, 900);
    await page.locator('.chats-thread__scroll').waitFor({ state: 'visible' });
    const now = await page.evaluate(() => Math.round(document.querySelector('.chats-split').getBoundingClientRect().width));
    await page.setViewportSize({ width: 1280 - now + room, height: 900 });
    await until(page, (want) => Math.round(document.querySelector('.chats-split').getBoundingClientRect().width) === want, room, `${label}: ${room} px of page`);
    await settle(page, `${label}-${room}`);
    const name = page.locator('.chats-head__name-button, .chats-head__name:not(:has(.chats-head__name-button))').first();
    await name.hover();
    const seen = await name.evaluate((element) => ({ cut: element.scrollWidth > element.clientWidth + 1, full: element.textContent.trim(), tip: element.getAttribute('title') ?? '' }));
    if (seen.cut !== cutHere) throw new Error(`${label}: ${room} px: the long sample's name should ${cutHere ? 'be cut' : 'be whole'} here (${JSON.stringify(seen)})`);
    if (seen.cut && !seen.tip.includes(seen.full)) throw new Error(`${label}: ${room} px: the name ends in «…» but its tooltip does not give it whole («${seen.tip}»)`);
    if (!seen.cut && seen.tip.includes(seen.full)) throw new Error(`${label}: ${room} px: the whole name is shown, yet its tooltip repeats it («${seen.tip}»)`);
  }
  console.log(`ok ${label}: the long name ends in «…» at 920 px of page with the whole name in its tooltip; at 1700 it is whole and the tooltip does not repeat it`);
}

/**
 * The client panel beside an open chat and the list's filters (Saad, 21 Dec 2026, seen on TEST at 1568 px): a client on
 * the official line whose 24-hour window is closed. Nothing is drawn one letter per line (the line's name was, crowded
 * by the window's chip); the Stage labels do not run into each other; the «Status | Previous look» switch fills its
 * panel, centred; every filter of the list's one row is whole and inside the list with the chat open.
 */
async function checkClientPanel(page, origin, width, lang) {
  const ar = lang === 'ar';
  const label = `chats-panel-${width}-${lang}`;
  await open(page, origin, width, `?open=client&two=official&window=closed&assistant=off${ar ? '' : '&lang=en'}`);
  await page.locator('.chats-detail-row__panel .client-panel').waitFor({ state: 'visible' });
  await page.locator('.chats-detail-row__panel .standard-stage-ticks__name').first().waitFor({ state: 'visible' });
  await settle(page, label);
  const m = await page.evaluate(() => {
    const box = (e) => e.getBoundingClientRect();
    // One letter per line: a text of 4 or more letters whose lines hold about one letter each.
    const tall = [];
    const walker = document.createTreeWalker(document.querySelector('.chats-split'), NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent.replace(/\s+/g, '');
      if (text.length < 4 || !node.parentElement || !node.parentElement.getClientRects().length) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const lines = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size;
      if (lines >= 3 && lines * 2 >= text.length) tall.push(`${node.textContent.trim().slice(0, 30)} (${lines} lines)`);
    }
    const names = [...document.querySelectorAll('.chats-detail-row__panel .standard-stage-ticks__row .standard-stage-ticks__name > [aria-hidden="true"]')].map(box);
    const runInto = [];
    for (let i = 1; i < names.length; i += 1) {
      const [a, b] = [names[i - 1], names[i]];
      if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > -2 && Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top)) runInto.push(i);
    }
    const sw = document.querySelector('.chats-detail-row__panel .client-panel__switch');
    const views = [...sw.querySelectorAll('[role="tab"]')].map(box);
    const card = box(document.querySelector('.chats-detail-row__panel .client-panel__card'));
    const s = box(sw);
    const list = box(document.querySelector('.chats-list'));
    const row = document.querySelector('.chats-list__choices');
    const filters = [...row.children].map((c) => ({ text: c.textContent.trim(), r: box(c) }));
    return {
      tall,
      names: names.length,
      runInto,
      switchEnds: [Math.round(views[0] ? Math.min(...views.map((v) => v.left)) - s.left : -1), Math.round(views[0] ? s.right - Math.max(...views.map((v) => v.right)) : -1)],
      switchOff: Math.round(Math.abs((s.left + s.right) / 2 - (card.left + card.right) / 2)),
      switchWidth: Math.round(s.width - card.width),
      outside: filters.filter((f) => f.r.left < list.left - 0.5 || f.r.right > list.right + 0.5 || f.r.right > box(row).right + 0.5 || f.r.left < box(row).left - 0.5).map((f) => f.text),
      hiddenScroll: row.scrollWidth - row.clientWidth,
      chip: Boolean(document.querySelector('.chats-detail-row__panel .client-panel__wa-mark ~ .standard-status-chip')),
    };
  });
  // Every fault is named at once, so one run shows all that is wrong.
  const faults = [];
  if (m.tall.length) faults.push(`text drawn one letter per line: ${m.tall.slice(0, 3).join(' | ')}`);
  if (m.names !== 5) faults.push(`expected the five Stage labels in the panel, found ${m.names}`);
  if (m.runInto.length) faults.push(`Stage labels run into each other (steps ${m.runInto.map((i) => `${i}-${i + 1}`).join(', ')})`);
  if (Math.max(...m.switchEnds) > 2 || m.switchOff > 2 || Math.abs(m.switchWidth) > 2) faults.push(`the Status | Previous look switch is not centred and full in its panel (empty ends ${m.switchEnds.join('/')} px, ${m.switchOff} px off centre, ${m.switchWidth} px narrower than the cards)`);
  if (m.outside.length || m.hiddenScroll > 1) faults.push(`with a chat open a filter is cut off or outside the list: ${m.outside.join(' | ') || `${m.hiddenScroll} px hidden`}`);
  if (!m.chip) faults.push('the official line\'s window chip is missing from the panel');
  if (faults.length) throw new Error(`${label}: ${faults.join('; ')}`);
  console.log(`ok ${label}: no text one letter per line; five Stage labels apart; the switch full and centred; every filter whole inside the list with the chat open`);
}

// Saad, 21 Dec 2026: the client's main project is never the browser's own list. In the chat header and the Previous
// look (computer) and in the actions sheet (phone) it is the shared search picker: it opens our card with a search box,
// whole on the screen and not cut by its column, and a choice shows «Saved» under the box, not a toast.
async function checkMainProject(page, origin, width, lang) {
  const ar = lang === 'ar';
  const label = `chats-main-project-${width}-${lang}`;
  const places = [];
  // 46 projects, as on TEST, at the short computer window (1366x768) where the composer met the open list (GO 64).
  await open(page, origin, width, `?open=client&assistant=off&projects=many${ar ? '' : '&lang=en'}`, isPhone(width) ? 844 : 768);
  await settle(page, label);
  if (isPhone(width)) {
    await page.getByRole('button', { name: ar ? 'إجراءات العميل والمشاريع' : 'Client & project actions' }).first().click();
    places.push('sheet');
  } else {
    const fold = page.locator('.chats-head__toggle[aria-expanded="false"]').first();
    if (await fold.count()) await fold.click();
    places.push('header', 'previous');
  }
  const faults = [];
  for (const place of places) {
    if (place === 'previous') {
      await page.getByRole('tab', { name: ar ? 'الشكل السابق' : 'Previous look' }).first().click();
    }
    const scope = place === 'header' ? '.chats-head__extra' : '.chats-head__interest--sheet';
    if (await page.locator(`${scope} select`).count()) { faults.push(`${place}: the browser's own list`); continue; }
    const trigger = page.locator(`${scope} .main-project-interest .standard-picker-trigger`).locator('visible=true').first();
    if (!(await trigger.count())) { faults.push(`${place}: no main project picker`); continue; }
    await trigger.scrollIntoViewIfNeeded();
    await trigger.click();
    const panel = page.locator('.standard-search-picker__panel').locator('visible=true').first();
    await panel.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
    if (!(await panel.count())) { faults.push(`${place}: the list did not open`); continue; }
    const fit = await panel.evaluate((card) => {
      const r = card.getBoundingClientRect();
      const search = card.querySelector('input[role="combobox"]');
      // Cut by a column: the card's own middle-left and middle-right points must be the card's, not something over it.
      const y = Math.min(r.top + 40, window.innerHeight - 2);
      const atEdge = (x) => card.contains(document.elementFromPoint(x, y));
      // Cut or covered at the bottom (the chat's scrolling body and its composer, live on TEST 21 Dec): every point down
      // the card's middle, to its last row, must be the card's own.
      const covered = [];
      for (let at = r.top + 8; at < Math.min(r.bottom, window.innerHeight) - 4; at += 24) {
        const hit = document.elementFromPoint(r.left + r.width / 2, at);
        if (!card.contains(hit)) covered.push(`${Math.round(at)}:${String(hit?.className ?? '').split(' ')[0]}`);
      }
      // Whole choices a person can see and press: inside the card's box and not covered.
      const rows = [...card.querySelectorAll('.standard-search-picker__option')].filter((option) => {
        const o = option.getBoundingClientRect();
        return o.height > 0 && o.top >= r.top - 0.5 && o.bottom <= r.bottom + 0.5 && o.bottom <= window.innerHeight
          && option.contains(document.elementFromPoint(o.left + o.width / 2, o.top + o.height / 2));
      }).length;
      return { inside: r.left >= -0.5 && r.right <= window.innerWidth + 0.5 && r.bottom <= window.innerHeight + 0.5, edges: atEdge(r.left + 4) && atEdge(r.right - 4), search: Boolean(search), covered, rows };
    });
    if (!fit.inside || !fit.edges) faults.push(`${place}: the open list is cut off (inside the screen ${fit.inside}, both edges shown ${fit.edges})`);
    if (fit.covered.length) faults.push(`${place}: something covers the open list (${fit.covered.slice(0, 4).join(', ')})`);
    if (!isPhone(width) && fit.rows < 6) faults.push(`${place}: only ${fit.rows} choices show in the open list (at least 6)`);
    if (!fit.search) faults.push(`${place}: the open list has no search box`);
    const other = page.locator('.standard-search-picker__option[aria-selected="false"]').locator('visible=true').first();
    if (await other.count()) {
      await other.click();
      const status = page.locator(`${scope} .main-project-interest__status`).locator('visible=true').first();
      const said = await status.innerText({ timeout: 3000 }).catch(() => '');
      if (!/Saved|تم الحفظ|Saving|جارٍ الحفظ/.test(said)) faults.push(`${place}: a choice shows no save result under the box («${said}»)`);
      if (await page.locator('.wassel-toasts').locator('visible=true').count()) faults.push(`${place}: the save shows as a toast`);
    } else faults.push(`${place}: no other project to choose`);
    await page.keyboard.press('Escape').catch(() => {});
  }
  // The panel remembers its view: put it back on Status, where the later checks expect it.
  if (places.includes('previous')) await page.getByRole('tab', { name: ar ? 'الحالة' : 'Status' }).first().click().catch(() => {});
  if (faults.length) throw new Error(`${label}: ${faults.join('; ')}`);
  console.log(`ok ${label}: ${places.join(' + ')}: our search picker, opens whole and uncovered on the screen with a search box and at least 6 choices, the save is said under the box`);
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED Chats rendered checks: no installed Chromium or Edge browser found';
    if (process.env.CI) throw new Error(message);
    console.log(message);
    return;
  }
  let child = null;
  let browser = null;
  try {
    const server = await startServer();
    child = server.child;
    browser = await chromium.launch({ executablePath, headless: true });
    // Reduced motion and DESIGN_CPU_THROTTLE come from the shared openSteadyPage; checkBasics settles before measuring.
    const { page } = await openSteadyPage(browser);
    await withAppFonts(page.context());
    // CHATS_NOW=<ISO> starts the preview's clock at that moment (it then runs on), e.g. a minute after Riyadh's
    // midnight, to prove the day labels hold at any hour.
    if (process.env.CHATS_NOW) await page.clock.install({ time: new Date(process.env.CHATS_NOW) });
    const outside = [];
    page.on('request', (request) => {
      const target = new URL(request.url());
      if (!['http:', 'https:'].includes(target.protocol)) return;
      if (target.origin !== server.origin || target.pathname.startsWith('/api/') || target.pathname.startsWith('/rest/')) outside.push(request.url());
    });
    await warmUp(page, server.origin);
    await appFontsLoaded(page, 'chats');
    // The main project picker (CHATS_ONLY=project: only this, a quick before/after proof).
    {
      const failed = [];
      for (const width of [PHONE_WIDTH, 1366]) for (const lang of ['ar', 'en']) await checkMainProject(page, server.origin, width, lang).catch((error) => failed.push(error.message));
      if (failed.length) throw new Error(failed.join('\n'));
      if (process.env.CHATS_ONLY === 'project') { console.log('Chats main project checks passed (CHATS_ONLY=project).'); return; }
    }
    // The client panel and the filters with a chat open, at a laptop and at the 1568 px where Saad saw them broken.
    {
      const failed = [];
      for (const width of [1366, 1568]) for (const lang of ['ar', 'en']) await checkClientPanel(page, server.origin, width, lang).catch((error) => failed.push(error.message));
      if (failed.length) throw new Error(failed.join('\n'));
    }
    // CHATS_ONLY=panel: only the check above (a quick before/after proof).
    if (process.env.CHATS_ONLY === 'panel') { console.log('Chats panel checks passed (CHATS_ONLY=panel).'); return; }
    for (const width of [PHONE_WIDTH, 1366]) {
      for (const lang of ['ar', 'en']) await checkInbox(page, server.origin, width, lang);
      for (const lang of ['ar', 'en']) await checkTemplatePage(page, server.origin, width, lang);
      if (isPhone(width)) for (const lang of ['ar', 'en']) await checkNumber(page, server.origin, width, lang);
      await checkLayers(page, server.origin, width);
      await checkPopups(page, server.origin, width);
      await checkStates(page, server.origin, width);
    }
    for (const width of [360, 390, 1366]) for (const lang of ['ar', 'en']) await checkLineKinds(page, server.origin, width, lang);
    for (const lang of ['ar', 'en']) {
      for (const size of [[390, 844], [1366, 900]]) await checkStopLine(page, server.origin, size, lang);
      for (const size of [[390, 844], [1366, 900]]) await checkMarketingLine(page, server.origin, size, lang);
      await checkStopLine(page, server.origin, [820, 1180], lang, true);
    }
    for (const newest of ['wassel', 'official']) for (const lang of ['ar', 'en']) {
      for (const size of [[360, 740], [390, 844], [1366, 900]]) await checkTwoLines(page, server.origin, size, lang, newest);
      for (const size of [[820, 1180], [1366, 768]]) await checkTwoLines(page, server.origin, size, lang, newest, true);
    }
    for (const menu of ['open', 'closed']) for (const lang of ['ar', 'en']) await checkTablet(page, server.origin, menu, lang);
    for (const lang of ['ar', 'en']) await checkBothPanes(page, server.origin, lang);
    for (const lang of ['ar', 'en']) await checkLongName(page, server.origin, lang);
    for (const size of [[1280, 800], [1366, 768], [1366, 900]]) for (const lang of ['ar', 'en']) await checkLaptop(page, server.origin, size, lang);
    for (const size of [[1366, 900], [1440, 900], [1920, 1080]]) for (const lang of ['ar', 'en']) await checkFullHeight(page, server.origin, size, lang);
    // UI-3B-1: inside the Sales frame, where the product runs, at a laptop and 1366.
    for (const size of [[1280, 800], [1366, 900]]) for (const lang of ['ar', 'en']) await checkFullHeight(page, server.origin, size, lang, true);
    for (const lang of ['ar', 'en']) await checkLaptopLayer(page, server.origin, lang);
    for (const size of [[1280, 800], [1366, 768], [1366, 900]]) for (const lang of ['ar', 'en']) await checkPageFits(page, server.origin, size, lang);
    for (const lang of ['ar', 'en']) {
      for (const size of [[360, 740], [390, 844]]) await checkAlertPlacement(page, server.origin, size, lang, false);
      for (const size of [[1366, 768], [1280, 800]]) await checkAlertPlacement(page, server.origin, size, lang, true);
    }
    for (const width of [360, 390]) for (const lang of ['ar', 'en']) for (const chat of ['client', 'waiting']) await checkTaskRow(page, server.origin, [width, 844], lang, false, chat);
    for (const lang of ['ar', 'en']) {
      await checkTaskRow(page, server.origin, [1366, 900], lang);
      await checkTaskRow(page, server.origin, [1280, 800], lang, true);
    }
    if (outside.length) throw new Error(`requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
    console.log('ok chats preview: no request to another origin, /api or /rest');
    console.log('Chats rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(`FAIL Chats rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
