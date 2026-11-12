#!/usr/bin/env node
/*
 * Rendered check for Legal's review queue (ReviewQueuePage) and requests (RequestsPage) on the design standard, on
 * sample data only. Starts its own Vite on a free port bound to 127.0.0.1, opens design-standard-legal-preview.html at
 * 390×844 and 1366×900 in Arabic and English, and checks: one main button per state, tap sizes (44 on a phone, 40 on a
 * computer), no sideways scroll, contrast, no cut-off text, no browser dropdown or date box, no request to another
 * origin, /api or /rest, and the key flows (the reviewer's work first, late first, views, search and late chip in the
 * URL, taking on and refusing a handoff, opening a request and back with the list kept, closing with its consequence,
 * the new-request form, a requester's reply, refused actions, the five states). Exits 1 on failure.
 * LEGAL_PHONE_WIDTH tries a narrower phone (e.g. 360); DESIGN_CPU_THROTTLE=6 slows the CPU as a slow CI machine would.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const PREVIEW = '/design-standard-legal-preview.html';
const SOURCE = '/src/dev/screens/legal/preview.tsx';
const DANGER = 'rgb(142, 47, 34)';
const PHONE_WIDTH = Number(process.env.LEGAL_PHONE_WIDTH || process.env.DESIGN_PHONE_WIDTH || 390);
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
  throw new Error('Vite did not serve the Legal preview within 30 seconds');
}

async function open(page, origin, width, query = '') {
  await page.setViewportSize({ width, height: isPhone(width) ? 844 : 900 });
  await page.goto(`${origin}${PREVIEW}${query}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
}

/** One main button, tap sizes, no sideways scroll, contrast, no cut-off text and no browser boxes. */
async function checkBasics(page, label, width, expectedMain) {
  await settle(page, label);
  const mainCount = await page.locator('button[data-tone="main"]:visible').count();
  if (mainCount !== expectedMain) throw new Error(`${label}: one-main-button found ${mainCount}, expected ${expectedMain}`);
  const phone = isPhone(width);
  const controls = await page.locator('button, a[href], label.standard-file-input').evaluateAll((elements) => elements.flatMap((element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    if (style.display === 'none' || style.visibility === 'hidden' || rect.width === 0 || rect.height === 0) return [];
    if (element.closest('.design-legal__note')) return [];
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
    const failures = [];
    let checked = 0;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.nodeValue?.trim();
      const element = node.parentElement;
      if (!text || !element || !visible(element) || element.closest('script, style, noscript')) continue;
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
  const cut = await page.locator('.standard-button, .standard-status-chip, .legal-next__title, .legal-row-title, .standard-list-controls__view')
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

/** UI-LEGAL-5: an irreversible sheet's button is the red one inside it, and focus starts on its text box. */
async function checkDangerSheet(page, sheet, label, width, action) {
  await checkBasics(page, label, width, 1);
  const button = sheet.locator('button[data-tone="danger"]');
  if (await button.count() !== 1 || (await button.textContent()).trim() !== action) throw new Error(`${label}: the irreversible button is not the red «${action}»`);
  if (await sheet.locator('button[data-tone="main"]').count()) throw new Error(`${label}: the sheet also has a main button`);
  if (!await page.evaluate(() => ['TEXTAREA', 'INPUT'].includes(document.activeElement?.tagName ?? ''))) throw new Error(`${label}: focus does not start on the text box`);
}

const param = (page, name) => new URL(page.url()).searchParams.get(name);
const mainText = async (page) => (await page.locator('button[data-tone="main"]:visible').first().textContent()).trim();

/** The review queue as the triage lead: the reviewer's work first, late first, views, search, taking on and refusing. */
async function checkReview(page, origin, width, lang) {
  const ar = lang === 'ar';
  const phone = isPhone(width);
  const label = `legal-review-${width}-${lang}`;
  await open(page, origin, width, ar ? '' : '?lang=en');
  await page.locator('.standard-list-controls__views').waitFor({ state: 'visible' });
  if (await page.locator('h1').count() !== 1) throw new Error(`${label}: expected one h1`);
  if (await page.locator('.legal-screen').first().getAttribute('dir') !== (ar ? 'rtl' : 'ltr')) throw new Error(`${label}: wrong direction`);
  const views = (await page.locator('.standard-list-controls__view').allTextContents()).map((text) => text.replace(/\d+/g, '').trim());
  const expected = ar ? ['أُسندت إليّ', 'بانتظار الإجازة', 'نسخ موقّعة', 'واردة', 'دون مراجع'] : ['Given to me', 'Waiting for clearance', 'Signed copies', 'Incoming', 'No reviewer'];
  if (JSON.stringify(views) !== JSON.stringify(expected)) throw new Error(`${label}: views ${JSON.stringify(views)}`);
  if (await page.locator('.standard-list-controls__view').first().getAttribute('aria-pressed') !== 'true') throw new Error(`${label}: the page did not open on «أُسندت إليّ»`);
  // L1.1: the title's count is every view's work together.
  const counts = (await page.locator('.standard-list-controls__view-count').allTextContents()).map(Number);
  const titleCount = Number(await page.locator('.standard-page-top__count').textContent());
  if (titleCount !== counts.reduce((a, b) => a + b, 0)) throw new Error(`${label}: the title says ${titleCount}, the views ${counts.join('+')}`);
  // L1.3 / L6.1: the late request comes first, as the «ابدأ بهذا» line, with a red edge and words; O1: the list
  // below does not repeat it.
  const next = page.locator('.legal-next');
  if (!(await next.textContent()).includes('LR-0013')) throw new Error(`${label}: the late request is not first`);
  const edge = await next.evaluate((e) => getComputedStyle(e).borderInlineStartColor);
  if (edge !== DANGER) throw new Error(`${label}: the late request has no red edge (${edge})`);
  const reason = (await next.locator('.standard-status-chip--danger').textContent()).trim();
  if (!(ar ? /متأخر 3 أيام/ : /3 days late/).test(reason)) throw new Error(`${label}: the late reason reads «${reason}»`);
  if ((await page.locator('.standard-data-list').textContent()).includes('LR-0013')) throw new Error(`${label}: the list repeats the «ابدأ بهذا» item`);
  if (await mainText(page) !== (ar ? 'فتح' : 'Open')) throw new Error(`${label}: the main button is «${await mainText(page)}»`);
  const basics = await checkBasics(page, label, width, 1);
  if (!ar) {
    for (const text of ['Review queue', 'What other workspaces send, and what waits for a reviewer or a decision.', 'Given to me', 'Start with this']) {
      if (!(await page.locator('body').textContent()).includes(text)) throw new Error(`${label}: English is missing «${text}»`);
    }
    console.log(`ok ${label}: English, LTR, ${basics}`);
    return;
  }

  // Search and the late chip filter the view and live in the URL (F5).
  const search = page.getByRole('searchbox', { name: 'بحث في قائمة المراجعة', exact: true });
  await search.fill('LA-0004');
  await page.waitForFunction(() => new URLSearchParams(window.location.search).get('review-q') === 'LA-0004');
  if ((await page.locator('.standard-list-controls__count').textContent()).match(/\d+/)?.[0] !== '1') throw new Error(`${label}: search did not narrow the view`);
  await page.getByRole('button', { name: 'مسح البحث', exact: true }).first().click();
  await page.locator('.standard-list-controls__quick').getByRole('button', { name: 'المتأخرة فقط', exact: true }).click();
  if (param(page, 'review-f') !== 'late') throw new Error(`${label}: the late chip is not in the URL`);
  if ((await page.locator('.standard-list-controls__count').textContent()).match(/\d+/)?.[0] !== '1') throw new Error(`${label}: the late chip did not narrow the view`);
  await page.getByRole('button', { name: 'إزالة تصفية المتأخرة فقط', exact: true }).click();

  // UI-LEGAL-1: a request opened from the queue says «قائمة المراجعة» on its back button and returns to the same view
  // with its chip.
  await page.locator('.standard-list-controls__view', { hasText: 'دون مراجع' }).click();
  await page.locator('.standard-list-controls__quick').getByRole('button', { name: 'المتأخرة فقط', exact: true }).click();
  await page.locator('.legal-next').getByRole('button', { name: 'فتح', exact: true }).click();
  await page.locator('.standard-page-top h1', { hasText: 'LR-0015' }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'قائمة المراجعة', exact: true }).click();
  await page.locator('#legal-lane-title', { hasText: 'طلبات دون مراجع' }).waitFor({ state: 'visible' });
  if (param(page, 'review-view') !== 'unassigned' || param(page, 'review-f') !== 'late') throw new Error(`${label}: back from the request lost the queue's view or chip (${page.url()})`);
  await page.getByRole('button', { name: 'إزالة تصفية المتأخرة فقط', exact: true }).click();

  // Clearance: a row opens its agreement; back returns to the same view.
  await page.locator('.standard-list-controls__view', { hasText: 'بانتظار الإجازة' }).click();
  await page.locator('#legal-lane-title', { hasText: 'بانتظار الإجازة' }).waitFor({ state: 'visible' });
  await page.locator('.legal-next').getByRole('button', { name: 'فتح', exact: true }).click();
  await page.locator('#destination-title').waitFor({ state: 'visible' });
  if (await page.locator('[data-open]').getAttribute('data-open') !== 'a2') throw new Error(`${label}: the clearance row did not open its agreement`);
  await page.getByRole('button', { name: 'رجوع', exact: true }).click();
  await page.locator('#legal-lane-title', { hasText: 'بانتظار الإجازة' }).waitFor({ state: 'visible' });

  // Incoming: the full old title, why one cannot be taken on, «استلام» as the main button; refusing says what happens.
  await page.locator('.standard-list-controls__view', { hasText: 'واردة' }).click();
  await page.locator('#legal-lane-title', { hasText: 'واردة من مساحات العمل الأخرى' }).waitFor({ state: 'visible' });
  if (!(await page.locator('.standard-data-list').textContent()).includes('أرسلتها بنفسك، فيستلمها زميل.')) throw new Error(`${label}: the sender's own handoff does not say why`);
  if (await mainText(page) !== 'استلام') throw new Error(`${label}: the incoming main button is «${await mainText(page)}»`);
  await checkBasics(page, `${label}-incoming`, width, 1);
  const incomingBefore = Number(await page.locator('.standard-list-controls__view', { hasText: 'واردة' }).locator('.standard-list-controls__view-count').textContent());
  await page.locator('.legal-next').getByRole('button', { name: 'استلام', exact: true }).click();
  await page.locator('.standard-page-top h1', { hasText: 'LR-00' }).waitFor({ state: 'visible' });
  if (!param(page, 'open')) throw new Error(`${label}: taking on did not open the new request`);
  await page.getByRole('button', { name: 'قائمة المراجعة', exact: true }).click();
  await page.locator('#legal-lane-title', { hasText: 'واردة من مساحات العمل الأخرى' }).waitFor({ state: 'visible' });
  const incomingAfter = Number(await page.locator('.standard-list-controls__view', { hasText: 'واردة' }).locator('.standard-list-controls__view-count').textContent());
  if (incomingAfter !== incomingBefore - 1) throw new Error(`${label}: the taken handoff is still incoming (${incomingBefore} → ${incomingAfter})`);
  await page.getByRole('button', { name: 'ليست للشؤون القانونية', exact: true }).first().click();
  const sheet = page.getByRole('dialog');
  await sheet.waitFor({ state: 'visible' });
  if (!(await sheet.textContent()).includes('لا يمكن التراجع عن الرفض')) throw new Error(`${label}: refusing does not say it cannot be undone`);
  await checkDangerSheet(page, sheet, `${label}-refuse`, width, 'رفض');
  await sheet.getByRole('button', { name: 'رفض', exact: true }).click();
  await sheet.locator('.standard-field__error, [role="alert"]').first().waitFor({ state: 'visible' });
  await sheet.getByRole('textbox').fill('ليست من اختصاص الشؤون القانونية (تجريبي)');
  await sheet.getByRole('button', { name: 'رفض', exact: true }).click();
  await sheet.waitFor({ state: 'detached' });
  await page.waitForFunction((n) => Number(document.querySelector('.standard-list-controls__view[aria-pressed="true"] .standard-list-controls__view-count')?.textContent) === n, incomingAfter - 1);
  // The handoff the person sent: opening it explains, with no action to take.
  await page.getByRole('button', { name: /^فتح اتفاقية مورد أرسلتها أنت/ }).first().click();
  const view = page.getByRole('dialog');
  await view.waitFor({ state: 'visible' });
  if (!(await view.textContent()).includes('أرسلتها بنفسك')) throw new Error(`${label}: the handoff sheet does not say why`);
  if (await view.locator('button[data-tone="main"]').count()) throw new Error(`${label}: the sender's own handoff offers «استلام»`);
  await view.getByRole('button', { name: 'إغلاق', exact: true }).last().click();
  await view.waitFor({ state: 'detached' });
  console.log(`ok ${label}: views in the reviewer's order (given to me first), title count = views, late request first with a red edge, words and the next line's «فتح», ${basics}; search and late chip in the URL, clearance opens its agreement and back keeps the view, a request opened from the queue goes back to it with its view and chip, «استلام» takes on and opens the request, back keeps «واردة», refusing says it cannot be undone and the handoff leaves, a sender's own handoff explains why`);
}

async function checkReviewRoles(page, origin, width) {
  const label = `legal-review-${width}-roles`;
  await open(page, origin, width, '?as=reviewer');
  await page.locator('.standard-list-controls__views').waitFor({ state: 'visible' });
  const views = (await page.locator('.standard-list-controls__view').allTextContents()).map((text) => text.replace(/\d+/g, '').trim());
  if (JSON.stringify(views) !== JSON.stringify(['أُسندت إليّ'])) throw new Error(`${label}: a reviewer sees ${JSON.stringify(views)}`);
  await checkBasics(page, `${label}-reviewer`, width, 1);
  await open(page, origin, width, '?reach=team&review-view=incoming');
  await page.locator('.legal-note').waitFor({ state: 'visible' });
  if (!(await page.locator('.legal-note').textContent()).includes('صلاحية الاستلام بمستوى «الكل»')) throw new Error(`${label}: the narrow-reach note is missing`);
  await open(page, origin, width, '?fail=act&review-view=incoming');
  await page.locator('.legal-next').getByRole('button', { name: 'استلام', exact: true }).click();
  await page.locator('.standard-failure-banner').waitFor({ state: 'visible' });
  if (!param(page, 'review-view') || param(page, 'open')) throw new Error(`${label}: a refused take-on left the queue`);
  await checkBasics(page, `${label}-refused`, width, 1);
  console.log(`ok ${label}: a reviewer sees only «أُسندت إليّ»; below «الكل» the incoming note shows; a refused take-on shows its banner and stays`);
}

/** The requests list as the triage lead: views, chips, search, late first, opening, closing, back, the new form. */
async function checkRequests(page, origin, width, lang) {
  const ar = lang === 'ar';
  const phone = isPhone(width);
  const label = `legal-requests-${width}-${lang}`;
  await open(page, origin, width, `?screen=requests${ar ? '' : '&lang=en'}`);
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  if (await page.locator('h1').count() !== 1) throw new Error(`${label}: expected one h1`);
  const views = (await page.locator('.standard-list-controls__view').allTextContents()).map((text) => text.replace(/\d+/g, '').trim());
  const expected = ar ? ['كل ما أراه', 'التي قدّمتها', 'المسندة إليّ', 'دون مراجع'] : ['All I can see', 'Raised by me', 'Given to me', 'With no reviewer'];
  if (JSON.stringify(views) !== JSON.stringify(expected)) throw new Error(`${label}: views ${JSON.stringify(views)}`);
  // L1.2: «طلب جديد» is the main button, in the title row on a computer and at the bottom on a phone.
  const add = page.locator('button[data-tone="main"]:visible');
  if ((await add.textContent()).trim() !== (ar ? 'طلب جديد' : 'New request')) throw new Error(`${label}: the main button is «${await add.textContent()}»`);
  const inTitle = await add.evaluate((e) => Boolean(e.closest('.standard-page-top')));
  const atBottom = await add.evaluate((e) => Boolean(e.closest('.standard-frame__bottom')));
  if (phone ? !atBottom : !inTitle) throw new Error(`${label}: «طلب جديد» is not ${phone ? 'at the bottom' : 'in the title row'}`);
  // L1.3: late first, with words.
  const rows = page.locator(phone ? '.standard-data-list__card' : '.standard-data-list__table tbody tr');
  if (!(await rows.first().textContent()).includes('LR-0013') || !(await rows.nth(1).textContent()).includes('LR-0015')) throw new Error(`${label}: late requests are not first`);
  if (!(ar ? /متأخر يوماً/ : /1 day late/).test(await rows.nth(1).textContent())) throw new Error(`${label}: one day late is not said in words`);
  if (await rows.first().evaluate((e) => getComputedStyle(e.querySelector('td') ?? e).borderInlineStartColor) !== DANGER) throw new Error(`${label}: the late request has no red edge`);
  if (phone ? !await page.locator('.standard-data-list__card').count() : !await page.locator('.standard-data-list__table').count()) throw new Error(`${label}: the list is not ${phone ? 'cards' : 'a table'}`);
  const basics = await checkBasics(page, label, width, 1);
  // BW-SI1-4: a request's date is worded as Legal's target, never as a date the requester chose.
  const listText = await page.locator('.standard-data-list').textContent();
  if (!listText.includes(ar ? 'موعد الرد المستهدف' : 'Legal aims to answer by') || /مطلوب قبل|needed by/i.test(listText)) throw new Error(`${label}: the request date is not worded as Legal's target`);
  if (!ar) {
    for (const text of ['Requests', 'Ask Legal and follow your requests. A requester sees only what Legal releases to them.', 'All statuses', 'Waiting for information']) {
      if (!(await page.locator('body').textContent()).includes(text)) throw new Error(`${label}: English is missing «${text}»`);
    }
    console.log(`ok ${label}: English, LTR, ${basics}`);
    return;
  }

  // A view: its count matches its list.
  await page.locator('.standard-list-controls__view', { hasText: 'التي قدّمتها' }).click();
  await page.waitForFunction(() => new URLSearchParams(window.location.search).get('requests-view') === 'mine');
  await page.waitForFunction(() => Number(document.querySelector('.standard-list-controls__view[aria-pressed="true"] .standard-list-controls__view-count')?.textContent)
    === document.querySelectorAll('.standard-data-list__card, .standard-data-list__table tbody tr').length);
  await page.locator('.standard-list-controls__view', { hasText: 'كل ما أراه' }).click();
  // Server search by number.
  await page.getByRole('searchbox', { name: 'بحث', exact: true }).fill('LR-0012');
  await page.waitForFunction(() => document.querySelectorAll('.standard-data-list__card, .standard-data-list__table tbody tr').length === 1);
  await page.getByRole('button', { name: 'مسح البحث', exact: true }).first().click();
  // A status chip, kept by back from an opened request (F5).
  await page.locator('.standard-list-controls__quick').getByRole('button', { name: 'قيد المراجعة', exact: true }).click();
  await page.waitForFunction(() => new URLSearchParams(window.location.search).get('requests-f') === 'in_review');
  await page.waitForFunction(() => document.querySelectorAll('.standard-data-list__card, .standard-data-list__table tbody tr').length === 1);
  await page.getByRole('button', { name: /^فتح LR-0013/ }).first().click();
  await page.locator('.standard-page-top h1', { hasText: 'LR-0013' }).waitFor({ state: 'visible' });
  if (await mainText(page) !== 'إتاحة الملخص لمقدّم الطلب') throw new Error(`${label}: the request's main action is «${await mainText(page)}»`);
  const recordBasics = await checkBasics(page, `${label}-record`, width, 1);
  const facts = await page.locator('.legal-facts').textContent();
  if (!facts.includes('موعد الرد المستهدف') || facts.includes('مطلوب قبل')) throw new Error(`${label}: the request's date is not worded as Legal's target`);
  // C2: focus starts on the request's title. C1: the browser's Back returns to the list with its chip, focus on the row.
  if (!await page.evaluate(() => document.activeElement?.matches('.standard-page-top h1'))) throw new Error(`${label}: focus is not on the request's title`);
  await page.goBack();
  await page.locator('.standard-list-controls').waitFor({ state: 'visible' });
  if (param(page, 'requests-f') !== 'in_review' || param(page, 'open')) throw new Error(`${label}: system back lost the list (${page.url()})`);
  await page.waitForFunction(() => (document.activeElement?.getAttribute('aria-label') ?? '').includes('LR-0013'));
  await page.getByRole('button', { name: /^فتح LR-0013/ }).first().click();
  await page.locator('.standard-page-top h1', { hasText: 'LR-0013' }).waitFor({ state: 'visible' });
  // Closing cannot be undone: the sheet says so, refuses an empty reason, then closes the request.
  await page.getByRole('button', { name: 'إغلاق', exact: true }).first().click();
  const sheet = page.getByRole('dialog', { name: 'إغلاق الطلب' });
  await sheet.waitFor({ state: 'visible' });
  if (!(await sheet.textContent()).includes('لا يمكن فتحه أو تغيير حالته')) throw new Error(`${label}: closing does not say what is lost`);
  await checkDangerSheet(page, sheet, `${label}-close`, width, 'إغلاق الطلب');
  await sheet.getByRole('button', { name: 'إغلاق الطلب', exact: true }).click();
  await sheet.locator('.standard-field__error, [role="alert"]').first().waitFor({ state: 'visible' });
  await sheet.getByRole('textbox').fill('أُجيب عنه في اجتماع (تجريبي)');
  await sheet.getByRole('button', { name: 'إغلاق الطلب', exact: true }).click();
  await sheet.waitFor({ state: 'detached' });
  await page.locator('.legal-facts .standard-status-chip', { hasText: 'مغلق' }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'الطلبات', exact: true }).click();
  await page.locator('.standard-list-controls').waitFor({ state: 'visible' });
  if (param(page, 'requests-f') !== 'in_review' || param(page, 'open')) throw new Error(`${label}: back lost the list's chip (${page.url()})`);
  if (await page.locator('.standard-list-controls__quick [aria-pressed="true"]').count() !== 1) throw new Error(`${label}: back lost the pressed chip`);
  await page.getByRole('button', { name: 'إزالة تصفية قيد المراجعة', exact: true }).click();

  // The new request: a sheet with the standard pieces; an empty send says what is missing; a sent request opens.
  await page.locator('button[data-tone="main"]:visible', { hasText: 'طلب جديد' }).click();
  const form = page.getByRole('dialog', { name: 'طلب جديد' });
  await form.waitFor({ state: 'visible' });
  if (param(page, 'new') !== '1') throw new Error(`${label}: the form is not in the URL`);
  // C1: the form is a history entry: the browser's Back closes it and leaves the list.
  await page.goBack();
  await form.waitFor({ state: 'detached' });
  if (param(page, 'new')) throw new Error(`${label}: Back left the form in the URL`);
  await page.locator('button[data-tone="main"]:visible', { hasText: 'طلب جديد' }).click();
  await form.waitFor({ state: 'visible' });
  await checkBasics(page, `${label}-new`, width, 2);
  // BW-SI1-4 / BW-SI1-5: the requester's date says what an empty one means; the file hint is plain («ملف واحد.»).
  const formText = await form.textContent();
  if (!formText.includes('تحدد الشؤون القانونية موعد ردها')) throw new Error(`${label}: the form does not say what an empty date means`);
  if (formText.includes('بصمت') || !(await form.locator('.standard-file-adder__hint').allTextContents()).some((text) => text.trim() === 'ملف واحد.')) throw new Error(`${label}: the attach hint is not plain`);
  await form.getByRole('button', { name: 'إرسال للشؤون القانونية', exact: true }).click();
  if (await form.locator('.standard-field__error').count() < 2) throw new Error(`${label}: an empty request does not say what is missing`);
  await form.getByRole('radio', { name: 'نزاع', exact: true }).click();
  await form.getByRole('textbox', { name: /العنوان/ }).fill('مطالبة مقاول الواجهات (تجريبي)');
  await form.getByRole('textbox', { name: /ما الذي تريد/ }).fill('ما موقفنا من مطالبة التأخير؟ (تجريبي)');
  await form.getByRole('button', { name: 'إرسال للشؤون القانونية', exact: true }).click();
  await form.waitFor({ state: 'detached' });
  await page.locator('.standard-page-top h1', { hasText: 'مطالبة مقاول الواجهات' }).waitFor({ state: 'visible' });
  if (param(page, 'new')) throw new Error(`${label}: the form stayed in the URL`);
  // BW-L1: back from the sent request is the list, never the empty form again.
  await page.getByRole('button', { name: 'الطلبات', exact: true }).click();
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  if (param(page, 'new') || param(page, 'open') || await page.getByRole('dialog').count()) throw new Error(`${label}: back from the sent request did not return to the list (${page.url()})`);
  if (!(await page.locator('.standard-data-list').textContent()).includes('مطالبة مقاول الواجهات')) throw new Error(`${label}: the sent request is not in the list`);
  console.log(`ok ${label}: views with counts, «طلب جديد» ${phone ? 'at the bottom' : 'in the title row'}, late first in words, ${phone ? 'cards' : 'table'}, ${basics}; a view's count matches its list, number search, a status chip kept by the browser's Back (focus back on the row) and by «الطلبات», focus on the request's title, the request's next step is its main button (${recordBasics}), closing says what is lost and refuses an empty reason, the new-request sheet checks its boxes and opens the sent request, and back from it is the list with the request in it`);
}

/** BW-L2: a read at its limit shows «+200», leaves out counts worked out from it, and says how to narrow. */
async function checkLimits(page, origin, width) {
  const label = `legal-requests-${width}-limit`;
  await open(page, origin, width, '?screen=requests&many=1');
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  const counts = await page.locator('.standard-list-controls__view').evaluateAll((views) => views.map((v) => v.querySelector('.standard-list-controls__view-count')?.textContent ?? null));
  if (counts[0] !== '+200' || counts.slice(1).some((c) => c !== null)) throw new Error(`${label}: view counts ${JSON.stringify(counts)}`);
  if (await page.locator('.standard-page-top__count').count()) throw new Error(`${label}: the title shows a count for a capped list`);
  if (!(await page.locator('.legal-note').textContent()).includes('تظهر أحدث 200')) throw new Error(`${label}: the narrowing note is missing`);
  await page.locator('.standard-list-controls__quick').getByRole('button', { name: 'قيد المراجعة', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.standard-list-controls__view .standard-list-controls__view-count')?.textContent === '1');
  if (await page.locator('.legal-note').count()) throw new Error(`${label}: the note stays once the list is narrowed`);
  console.log(`ok ${label}: «+200» on the capped view, no derived counts, no title count, the narrowing note goes once a chip narrows the list; ${await checkBasics(page, label, width, 1)}`);
}

async function checkRequesterAndFailures(page, origin, width) {
  const label = `legal-requests-${width}-requester`;
  await open(page, origin, width, '?screen=requests&as=member&open=r3');
  await page.locator('.standard-page-top h1', { hasText: 'LR-0014' }).waitFor({ state: 'visible' });
  if (await mainText(page) !== 'الرد على الشؤون القانونية') throw new Error(`${label}: the requester's main action is «${await mainText(page)}»`);
  if (!(await page.locator('body').textContent()).includes('ترى الملفات التي أرفقتها أنت فقط.')) throw new Error(`${label}: the requester's files line is missing`);
  if (await page.getByText('ملاحظات خاصة', { exact: false }).count()) throw new Error(`${label}: a requester sees private notes`);
  await checkBasics(page, label, width, 1);
  await page.locator('button[data-tone="main"]:visible').click();
  const sheet = page.getByRole('dialog', { name: 'الرد على الشؤون القانونية' });
  await sheet.waitFor({ state: 'visible' });
  if (!(await sheet.textContent()).includes('ما رقم العقد')) throw new Error(`${label}: the reply sheet does not show Legal's question`);
  await sheet.getByRole('textbox').fill('رقم العقد 778، وآخر إشعار في سبتمبر (تجريبي)');
  await sheet.getByRole('button', { name: 'إرسال', exact: true }).click();
  await sheet.waitFor({ state: 'detached' });
  await page.locator('.legal-facts .standard-status-chip', { hasText: 'قيد المراجعة' }).waitFor({ state: 'visible' });
  await open(page, origin, width, '?screen=requests&as=member');
  await page.locator('.standard-list-controls__views').waitFor({ state: 'visible' });
  const views = (await page.locator('.standard-list-controls__view').allTextContents()).map((text) => text.replace(/\d+/g, '').trim());
  if (JSON.stringify(views) !== JSON.stringify(['كل ما أراه', 'التي قدّمتها'])) throw new Error(`${label}: a requester sees views ${JSON.stringify(views)}`);
  // A refused action keeps the text and says why.
  await open(page, origin, width, '?screen=requests&fail=act&open=r2');
  await page.locator('button[data-tone="main"]:visible', { hasText: 'إتاحة الملخص' }).click();
  const release = page.getByRole('dialog');
  await release.getByRole('textbox').fill('ملخص للمراجعة (تجريبي)');
  await release.getByRole('button', { name: 'إتاحة', exact: true }).click();
  await release.locator('.standard-failure-banner').waitFor({ state: 'visible' });
  if (await release.getByRole('textbox').inputValue() !== 'ملخص للمراجعة (تجريبي)') throw new Error(`${label}: a refused release lost the text`);
  if (!(await release.locator('.standard-failure-banner').textContent()).includes('ما كتبته ما زال هنا')) throw new Error(`${label}: the refusal does not say the text is safe`);
  // UI-LEGAL-3: a stale refusal reads the request again and keeps the text, so «إعادة المحاولة» goes through.
  await open(page, origin, width, '?screen=requests&fail=stale&open=r2');
  await page.getByRole('button', { name: 'إغلاق', exact: true }).first().click();
  const close = page.getByRole('dialog', { name: 'إغلاق الطلب' });
  await close.getByRole('textbox').fill('أُجيب عنه (تجريبي)');
  await close.getByRole('button', { name: 'إغلاق الطلب', exact: true }).click();
  await close.locator('.standard-failure-banner').waitFor({ state: 'visible' });
  if (await close.getByRole('textbox').inputValue() !== 'أُجيب عنه (تجريبي)') throw new Error(`${label}: a stale refusal lost the text`);
  await close.getByRole('button', { name: 'إعادة المحاولة', exact: true }).click();
  await close.waitFor({ state: 'detached' });
  await page.locator('.legal-facts .standard-status-chip', { hasText: 'مغلق' }).waitFor({ state: 'visible' });
  console.log(`ok ${label}: the requester's next step «الرد» is the main button, no private notes, two views only; the reply moves the request on; a refused release keeps the text and says so; the reply sheet shows Legal's question; a stale close keeps the text and its retry goes through`);
}

const STATES = {
  review: { loading: 0, empty: 1, failed: 0, 'no-access': 0 },
  requests: { loading: 0, empty: 1, failed: 0, 'no-access': 0 },
};

async function checkStatus(page, origin, width, screen, status) {
  const label = `legal-${screen}-${width}-${status}`;
  await open(page, origin, width, `?screen=${screen}&status=${status}`);
  if (status === 'loading') {
    await page.locator('.standard-loading[data-shown]').waitFor({ state: 'attached' });
    if (await page.locator('.standard-loading').first().getAttribute('aria-busy') !== 'true') throw new Error(`${label}: loading is not busy`);
  } else if (status === 'empty') {
    await page.locator('.standard-state--empty').waitFor({ state: 'visible' });
    const want = screen === 'review' ? 'فتح الطلبات' : 'طلب جديد';
    if (!(await mainText(page)).includes(want)) throw new Error(`${label}: the first action is not «${want}»`);
  } else if (status === 'failed') {
    await page.locator('.standard-state--failed').waitFor({ state: 'visible' });
    if (!await page.getByRole('button', { name: 'إعادة المحاولة', exact: true }).count()) throw new Error(`${label}: no retry`);
  } else {
    await page.locator('.standard-state--no-access').waitFor({ state: 'visible' });
  }
  if (await page.locator('h1').count() !== 1) throw new Error(`${label}: expected one h1`);
  console.log(`ok ${label}: ${await checkBasics(page, label, width, STATES[screen][status])}`);
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED Legal rendered checks: no installed Chromium or Edge browser found';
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
    const outside = [];
    page.on('request', (request) => {
      const target = new URL(request.url());
      if (!['http:', 'https:'].includes(target.protocol)) return;
      if (target.origin !== server.origin || target.pathname.startsWith('/api/') || target.pathname.startsWith('/rest/')) outside.push(request.url());
    });
    for (const width of [PHONE_WIDTH, 1366]) {
      for (const lang of ['ar', 'en']) await checkReview(page, server.origin, width, lang);
      await checkReviewRoles(page, server.origin, width);
      for (const lang of ['ar', 'en']) await checkRequests(page, server.origin, width, lang);
      await checkRequesterAndFailures(page, server.origin, width);
      await checkLimits(page, server.origin, width);
      for (const screen of ['review', 'requests']) {
        for (const status of Object.keys(STATES[screen])) await checkStatus(page, server.origin, width, screen, status);
      }
    }
    if (outside.length) throw new Error(`requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
    console.log('ok legal preview: no request to another origin, /api or /rest');
    console.log('Legal rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(`FAIL Legal rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
