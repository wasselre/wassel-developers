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
 * LEGAL_WIDTHS=phone or LEGAL_WIDTHS=computer runs only that width's checks, and LEGAL_LANGS=ar or en only that
 * language's (unset: both); the cases that set their own language (roles, the requester, limits, the five states) run
 * in the Arabic part. The cloud checks run the four parts at once (SPLIT in scripts/ci/screens.mjs; owner, 14 Dec 2026:
 * parts of about 8 minutes or less), so together they are this whole check, each case once.
 */
import { spawn } from 'node:child_process';
import { existsSync,mkdirSync } from 'node:fs';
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


/** (b) P13.S7.1: the page's explanation, once a line under its title, is behind the header's ⓘ, word for word. */
async function expectHeaderHelp(page, label, words) {
  const help = page.locator('.standard-page-top .standard-page-top__help').first();
  await help.click();
  const dialog = page.getByRole('dialog').last();
  await dialog.waitFor({ state: 'visible' });
  const text = await dialog.innerText();
  if (!text.includes(words)) throw new Error(`${label}: the header's ⓘ does not say «${words}» («${text.replace(/\s+/g, ' ').slice(0, 120)}»)`);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
}
/** The widths to check: both, or the one LEGAL_WIDTHS names. */
function widths() {
  const named = { phone: PHONE_WIDTH, computer: 1366 };
  const only = process.env.LEGAL_WIDTHS;
  if (!only) return [named.phone, named.computer];
  if (!named[only]) throw new Error(`LEGAL_WIDTHS takes phone or computer, not ${only}`);
  return [named[only]];
}
/** The languages to check: both, or the one LEGAL_LANGS names. */
function langs() {
  const only = process.env.LEGAL_LANGS;
  if (!only) return ['ar', 'en'];
  if (!['ar', 'en'].includes(only)) throw new Error(`LEGAL_LANGS takes ar or en, not ${only}`);
  return [only];
}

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

/**
 * Presses a list's «عرض المزيد». A phone list also loads its next rows by itself once that button scrolls into view
 * (DataList's sentinel), so on a slow machine the click's own scroll can load every row and the button leaves while
 * the click still waits for it. A button that is gone has done its work; one still there that cannot be pressed fails
 * after the usual 30 s, and so does one that never appears. What the caller waits for next stays exact.
 */
async function showMore(button) {
  await button.waitFor({ state: 'attached', timeout: 30000 });
  const deadline = Date.now() + 30000;
  for (;;) {
    try { await button.click({ timeout: 5000 }); return; } catch (error) {
      if (!await button.count()) return;
      if (Date.now() > deadline) throw error;
    }
  }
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
    for (const text of ['Review queue', 'Given to me', 'Start with this']) {
      if (!(await page.locator('body').textContent()).includes(text)) throw new Error(`${label}: English is missing «${text}»`);
    }
    // The explanation moved from the line under the title to the header's ⓘ (P13.S7.1); it is checked there.
    await expectHeaderHelp(page, label, 'What other workspaces send, and what waits for a reviewer or a decision.');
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
  // Owner rule 12: the pressed chip itself takes the filter off; it is not offered again as a removable chip.
  await page.locator('.standard-list-controls__quick').getByRole('button', { name: 'المتأخرة فقط', exact: true }).click();

  // UI-LEGAL-1: a request opened from the queue says «قائمة المراجعة» on its back button and returns to the same view
  // with its chip.
  await page.locator('.standard-list-controls__view', { hasText: 'دون مراجع' }).click();
  await page.locator('.standard-list-controls__quick').getByRole('button', { name: 'المتأخرة فقط', exact: true }).click();
  await page.locator('.legal-next').getByRole('button', { name: 'فتح', exact: true }).click();
  await page.locator('.standard-page-top h1', { hasText: 'LR-0015' }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'قائمة المراجعة', exact: true }).click();
  await page.locator('#legal-lane-title', { hasText: 'طلبات دون مراجع' }).waitFor({ state: 'visible' });
  if (param(page, 'review-view') !== 'unassigned' || param(page, 'review-f') !== 'late') throw new Error(`${label}: back from the request lost the queue's view or chip (${page.url()})`);
  // Owner rule 12: the pressed chip itself takes the filter off; it is not offered again as a removable chip.
  await page.locator('.standard-list-controls__quick').getByRole('button', { name: 'المتأخرة فقط', exact: true }).click();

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
    for (const text of ['Requests', 'All statuses', 'Waiting for information']) {
      if (!(await page.locator('body').textContent()).includes(text)) throw new Error(`${label}: English is missing «${text}»`);
    }
    // The explanation moved from the line under the title to the header's ⓘ (P13.S7.1); it is checked there.
    await expectHeaderHelp(page, label, 'Ask Legal and follow your requests. A requester sees only what Legal releases to them.');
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
  await page.locator('.standard-list-controls__quick').getByRole('button', { name: 'قيد المراجعة', exact: true }).click();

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
  // The list may first paint its rows from before the send while its refresh is on its way (cloud build 2dff3ff0): wait for
  // the new row instead of reading the list once. It still fails when the row never comes.
  await page.locator('.standard-data-list', { hasText: 'مطالبة مقاول الواجهات' }).waitFor({ state: 'visible', timeout: 10000 })
    .catch(() => { throw new Error(`${label}: the sent request is not in the list`); });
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

async function checkSettings(page,origin,width,lang){
 const t=(en,ar)=>lang==='ar'?ar:en,label=`legal-settings-${width}-${lang}`,reminderName=t('Duties show on Today this many days before they are due','تظهر الالتزامات في «اليوم» قبل موعدها بـ (يوم)'),dueName=t('Usual answer time for requests, in days','مدة الرد المعتادة على الطلبات بالأيام');
 const field=name=>page.getByRole('textbox',{name,exact:true}),reminder=()=>field(reminderName),due=()=>field(dueName),writes=()=>page.evaluate(()=>window.legalDepthCalls.filter(call=>call.name==='saveSettings'));
 const ready=async(fail='')=>{await open(page,origin,width,`?screen=settings&lang=${lang}${fail?`&fail=${fail}`:''}`);await reminder().waitFor();};
 const quiet=()=>page.waitForFunction(()=>!document.querySelector('.standard-button__spinner'));
 const waitWrites=async n=>{await page.waitForFunction(n=>window.legalDepthCalls.filter(call=>call.name==='saveSettings').length>=n,n);await quiet();};
 await ready();await checkBasics(page,`${label}-ready`,width,0);if((await writes()).length)throw new Error(`${label}: mounting saved settings`);
 await reminder().fill('22');await reminder().press('Tab');await waitWrites(1);await due().fill('0');await due().press('Tab');await waitWrites(2);let calls=await writes();if(JSON.stringify(calls.map(call=>call.args))!==JSON.stringify([[{obligation_notice_days:22},null,null],[{request_due_days:0},null,null]]))throw new Error(`${label}: changed unrelated settings or zero semantics ${JSON.stringify(calls)}`);
 await reminder().fill('91');await reminder().press('Tab');await page.getByText(t('Enter a whole number from 0 to 90.','أدخل عدداً صحيحاً من 0 إلى 90.'),{exact:true}).waitFor();if((await writes()).length!==2)throw new Error(`${label}: invalid timing was saved`);
 await ready('lost-save');await due().fill('7');await due().press('Tab');await page.getByRole('alert').waitFor();if(!await due().isDisabled())throw new Error(`${label}: unknown timing result editable`);
 await page.evaluate(()=>{const url=new URL(location.href);url.pathname+='/legal/requests';history.pushState(null,'',url);dispatchEvent(new PopStateEvent('popstate'));});await page.getByRole('searchbox').waitFor();await page.goBack();await due().waitFor();if(!await due().isDisabled()||await due().inputValue()!=='7')throw new Error(`${label}: reopened uncertain timing intent erased`);await page.getByRole('button',{name:t('Try again','إعادة المحاولة'),exact:true}).click();await quiet();if((await writes()).length!==1||await due().isDisabled())throw new Error(`${label}: recovery wrote again or did not confirm`);await due().focus();await due().press('Tab');await page.waitForTimeout(150);if((await writes()).length!==1)throw new Error(`${label}: restored blur saved without user edit`);
 await ready('different-current');await due().fill('7');await due().press('Tab');await page.getByRole('alert').waitFor();await page.getByRole('button',{name:t('Try again','إعادة المحاولة'),exact:true}).click();await quiet();await page.getByRole('button',{name:t('Review the saved value','مراجعة القيمة المسجلة'),exact:true}).click();await page.getByRole('button',{name:t('Use the saved value','استخدام القيمة المسجلة'),exact:true}).click();if(await due().inputValue()!=='12'||(await writes()).length!==1)throw new Error(`${label}: adopting current value wrote or lost value`);
 await ready('lost-switch');await page.getByRole('button',{name:t('Switch Legal off','إيقاف الشؤون القانونية'),exact:true}).click();const modal=page.getByRole('dialog');await modal.getByRole('button',{name:t('Switch Legal off','إيقاف الشؤون القانونية'),exact:true}).click();if((await writes()).length)throw new Error(`${label}: switch accepted empty reason`);await modal.getByRole('textbox',{name:t('Why it is switched off','سبب الإيقاف'),exact:true}).fill('SYNTHETIC legal routing pause');await checkBasics(page,`${label}-switch-confirmation`,width,0);await modal.getByRole('button',{name:t('Switch Legal off','إيقاف الشؤون القانونية'),exact:true}).click();await modal.getByRole('alert').waitFor();await modal.locator('.standard-overlay__actions').getByRole('button',{name:t('Back','رجوع'),exact:true}).click();await modal.waitFor({state:'hidden'});await page.getByRole('button',{name:t('Switch Legal off','إيقاف الشؤون القانونية'),exact:true}).click();await modal.getByRole('button',{name:t('Try again','إعادة المحاولة'),exact:true}).click();await modal.waitFor({state:'hidden'});calls=await writes();if(calls.length!==1||JSON.stringify(calls[0].args)!==JSON.stringify([{},false,'SYNTHETIC legal routing pause']))throw new Error(`${label}: switch payload or unknown replay wrong`);await page.getByText(t('Legal is switched off.','الشؤون القانونية متوقفة.'),{exact:true}).waitFor();await page.getByRole('button',{name:t('Switch Legal on','تشغيل الشؤون القانونية'),exact:true}).click();await waitWrites(2);await page.getByText(t('Legal is on.','الشؤون القانونية تعمل.'),{exact:true}).waitFor();
 for(const status of ['loading','failed','no-access']){await open(page,origin,width,`?screen=settings&lang=${lang}&status=${status}`);await checkBasics(page,`${label}-${status}`,width,0);}
 console.log(`ok ${label}: valid scalar blur/autosave partials, zero preserved, invalid blocked, reopened missing reply read-only, current-value review/adopt, no restored blur write, risky switch reason/routing and unknown receipt, loading/failure/no-access`);
}

async function checkFilePreview(page,origin,width,lang){
 const t=(en,ar)=>lang==='ar'?ar:en,label=`legal-file-preview-${width}-${lang}`;
 await open(page,origin,width,`?screen=requests&open=r2&lang=${lang}`);await page.getByRole('button',{name:'po-0007-terms-sample.pdf',exact:true}).click();const preview=page.getByRole('dialog');await preview.locator('img').waitFor();if(new URL(page.url()).searchParams.get('open')!=='r2')throw new Error(`${label}: preview navigated away`);if(await page.evaluate(()=>document.documentElement.dataset.openedFile==='yes'))throw new Error(`${label}: viewing triggered download`);// P1.2 permits the dimmed record's main action and the preview's own main action, one on each surface.
 if(await preview.locator('button[data-tone="main"]').count()!==1)throw new Error(`${label}: preview must have one main action`);await checkBasics(page,label,width,2);await preview.getByRole('button',{name:t('Download','تنزيل'),exact:true}).click();await page.waitForFunction(()=>document.documentElement.dataset.openedFile==='yes');await page.keyboard.press('Escape');await preview.waitFor({state:'hidden'});await page.getByRole('button',{name:'po-0007-terms-sample.pdf',exact:true}).waitFor();console.log(`ok ${label}: same-page authorized preview, explicit original download, Escape returns to request`);
}

async function checkDuties(page,origin,width,lang){
 const t=(en,ar)=>lang==='ar'?ar:en,label='legal-duties-'+width+'-'+lang,lateTitle='\u0627\u0644\u062a\u0632\u0627\u0645 \u0645\u062a\u0623\u062e\u0631 \u062a\u062c\u0631\u064a\u0628\u064a',task=()=>page.locator('[data-task-page]:visible');
 const calls=name=>page.evaluate(name=>window.legalDepthCalls.filter(call=>call.name===name),name);
 const ready=async(fail='',as='lead',status='ready')=>{await open(page,origin,width,'?screen=obligations&lang='+lang+'&as='+as+'&status='+status+(fail?'&fail='+fail:''));if(status==='ready')await page.getByRole('button',{name:t('Open '+lateTitle,'\u0641\u062a\u062d '+lateTitle),exact:true}).waitFor();};
 const openRow=async(title=lateTitle)=>{await page.getByRole('button',{name:t('Open '+title,'\u0641\u062a\u062d '+title),exact:true}).click();await task().waitFor();};
 const backTask=async()=>{await task().locator('[data-task-back]').click();};
 const add=async()=>{await page.getByRole('button',{name:t('Duty','\u0627\u0644\u062a\u0632\u0627\u0645'),exact:true}).click();await task().getByRole('textbox',{name:t('The duty','\u0627\u0644\u0627\u0644\u062a\u0632\u0627\u0645'),exact:true}).waitFor();};
 const title=()=>task().getByRole('textbox',{name:t('The duty','\u0627\u0644\u0627\u0644\u062a\u0632\u0627\u0645'),exact:true}),detail=()=>task().getByRole('textbox',{name:t('Detail (optional)','\u0627\u0644\u062a\u0641\u0627\u0635\u064a\u0644 (\u0627\u062e\u062a\u064a\u0627\u0631\u064a)'),exact:true}),save=()=>task().getByRole('button',{name:t('Save','\u062d\u0641\u0638'),exact:true});
 const owner=()=>task().getByRole('radio',{name:t('Sara (sample)','\u0633\u0627\u0631\u0629 (\u062a\u062c\u0631\u064a\u0628\u064a)'),exact:true}).click();
 const mark=async()=>{await task().getByRole('button',{name:t('Mark done','\u062a\u0645'),exact:true}).click();await task().getByRole('textbox',{name:t('What was done','\u0645\u0627 \u062a\u0645'),exact:true}).waitFor();};
 const note=()=>task().getByRole('textbox',{name:t('What was done','\u0645\u0627 \u062a\u0645'),exact:true}),done=()=>task().getByRole('button',{name:t('Done','\u062a\u0645'),exact:true});
 const saved=async()=>{await task().locator('button[data-result=saved]').waitFor();await task().locator('form').evaluate(form=>form.requestSubmit());await task().waitFor({state:'hidden'});};
 await ready();await checkBasics(page,label+'-list',width,1);const first=page.locator(width<768?'.standard-data-list__card':'.standard-data-list__table tbody tr').first();if(!(await first.innerText()).includes(lateTitle))throw new Error(label+': overdue duty is not first');
 const search=()=>page.getByRole('searchbox',{name:t('Search duties','\u0628\u062d\u062b \u0641\u064a \u0627\u0644\u0627\u0644\u062a\u0632\u0627\u0645\u0627\u062a'),exact:true});await search().fill(lateTitle);await openRow();await checkBasics(page,label+'-detail',width,1);await backTask();await search().waitFor();if(await search().inputValue()!==lateTitle)throw new Error(label+': back lost search');
 await add();if(!await save().isDisabled())throw new Error(label+': missing owner has no disabled reason');await title().fill('SYNTHETIC retained duty');await owner();await detail().fill('SYNTHETIC retained private duty detail');await backTask();await add();if(await title().inputValue()!=='SYNTHETIC retained duty'||await detail().inputValue()!=='SYNTHETIC retained private duty detail')throw new Error(label+': closing erased private duty draft');await checkBasics(page,label+'-new-duty',width,1);await save().click();await saved();let created=await calls('saveObligation');if(created.length!==1||created[0].args[0]!==null||created[0].args[1]!==null||created[0].args[2].owner_id!=='qa-me'||created[0].args[2].detail!=='SYNTHETIC retained private duty detail'||!created[0].args[3].startsWith('legal-duty-'))throw new Error(label+': new duty contract or once lock failed');await search().fill('SYNTHETIC retained duty');await page.getByRole('button',{name:t('Open SYNTHETIC retained duty','\u0641\u062a\u062d SYNTHETIC retained duty'),exact:true}).waitFor();
 await ready('lost-duty-create');await add();await title().fill('SYNTHETIC missing creation reply');await owner();await save().click();await task().getByRole('alert').waitFor();if(!await title().isDisabled())throw new Error(label+': uncertain creation editable');await backTask();await add();if(!await title().isDisabled()||await title().inputValue()!=='SYNTHETIC missing creation reply')throw new Error(label+': reopening lost original creation intent');await task().getByRole('button',{name:t('Try again','\u0625\u0639\u0627\u062f\u0629 \u0627\u0644\u0645\u062d\u0627\u0648\u0644\u0629'),exact:true}).click();await saved();created=await calls('saveObligation');if(created.length!==2||JSON.stringify(created[0].args)!==JSON.stringify(created[1].args))throw new Error(label+': uncertain creation used another UUID or body');
 await ready('lost-duty-close');await openRow();await mark();await note().fill('SYNTHETIC completed with original evidence');await page.evaluate(()=>window.legalDepthHoldUpload());await task().locator('input[type=file]').last().setInputFiles({name:'duty-evidence.txt',mimeType:'text/plain',buffer:Buffer.from('SYNTHETIC duty evidence')});await task().getByRole('progressbar').waitFor();if(!await done().isDisabled()||!await task().locator('[data-task-back]').isDisabled())throw new Error(label+': chosen evidence can be omitted or closed while pending');await page.evaluate(()=>window.legalDepthReleaseUpload());await task().getByRole('button',{name:'duty-evidence.txt',exact:true}).waitFor();await backTask();await mark();if(await note().inputValue()!=='SYNTHETIC completed with original evidence')throw new Error(label+': close draft lost');await task().getByRole('button',{name:'duty-evidence.txt',exact:true}).waitFor();await done().click();await task().getByRole('alert').waitFor();await checkBasics(page,label+'-uncertain-close',width,1);await backTask();await mark();if(!await note().isDisabled())throw new Error(label+': uncertain close editable');await task().getByRole('button',{name:t('Try again','\u0625\u0639\u0627\u062f\u0629 \u0627\u0644\u0645\u062d\u0627\u0648\u0644\u0629'),exact:true}).click();await saved();let closed=await calls('closeObligation');if(closed.length!==2||JSON.stringify(closed[0].args)!==JSON.stringify(closed[1].args)||closed[0].args[4]!=='legal-file-duty-evidence.txt'||(await calls('upload')).length!==1)throw new Error(label+': close version/body/evidence replay or upload changed');await page.getByRole('button',{name:new RegExp(t('All statuses','\u0643\u0644 \u0627\u0644\u062d\u0627\u0644\u0627\u062a'))}).click();await openRow();await task().getByText('SYNTHETIC completed with original evidence',{exact:false}).waitFor();if(await task().getByRole('button',{name:t('Mark done','\u062a\u0645'),exact:true}).count())throw new Error(label+': completed duty can be completed again');await backTask();
 await ready('duty-stale');await openRow();await mark();await note().fill('SYNTHETIC retained stale duty note');await done().click();await task().getByRole('alert').waitFor();await task().getByRole('button',{name:t('Review the current duty','\u0645\u0631\u0627\u062c\u0639\u0629 \u0627\u0644\u0627\u0644\u062a\u0632\u0627\u0645 \u0627\u0644\u062d\u0627\u0644\u064a'),exact:true}).click();await task().getByRole('button',{name:t('Use the current version','\u0627\u0633\u062a\u062e\u062f\u0627\u0645 \u0627\u0644\u0646\u0633\u062e\u0629 \u0627\u0644\u062d\u0627\u0644\u064a\u0629'),exact:true}).click();if(await note().inputValue()!=='SYNTHETIC retained stale duty note')throw new Error(label+': explicit version review lost note');await done().click();await saved();closed=await calls('closeObligation');if(closed.length!==2||closed[0].args[1]!==1||closed[1].args[1]!==2)throw new Error(label+': current version adopted silently or original version overwritten');
 await ready('','member');await checkBasics(page,label+'-member',width,0);if(await page.getByRole('button',{name:t('Duty','\u0627\u0644\u062a\u0632\u0627\u0645'),exact:true}).count())throw new Error(label+': member can create duty');await openRow();if(await task().getByRole('button',{name:t('Waive','\u0625\u0639\u0641\u0627\u0621'),exact:true}).count())throw new Error(label+': owner can waive without management permission');await backTask();
 for(const status of ['loading','empty','failed','no-access']){await ready('','lead',status);if(status==='loading')await page.locator('.standard-loading[data-shown]').waitFor();if(status==='empty')await page.locator('.standard-state--empty').waitFor();if(status==='failed')await page.locator('.standard-state--failed').waitFor();if(status==='no-access')await page.locator('.standard-state--no-access').waitFor();await checkBasics(page,label+'-'+status,width,status==='empty'?1:0);}
 await ready('many-duties');const last=()=>page.getByRole('button',{name:t('Open SYNTHETIC duty 196','\u0641\u062a\u062d SYNTHETIC duty 196'),exact:true});for(let i=0;i<6&&!await last().count();i++){const more=page.getByRole('button',{name:t('Show more','\u0639\u0631\u0636 \u0627\u0644\u0645\u0632\u064a\u062f'),exact:true});if(await more.count())await showMore(more);await page.waitForTimeout(100);}await last().waitFor();await page.getByRole('searchbox',{name:t('Search loaded duties','\u0628\u062d\u062b \u0641\u064a \u0627\u0644\u0627\u0644\u062a\u0632\u0627\u0645\u0627\u062a \u0627\u0644\u0645\u0639\u0631\u0648\u0636\u0629'),exact:true}).waitFor();await checkBasics(page,label+'-cap-and-loadmore',width,1);
 console.log('ok '+label+': lists/late/search/back/full detail; private draft/UUID/receipt; held evidence/retained ID; frozen close version and canonical result; explicit stale review; owner vs manager; five states; cap200 and 50-loadmore; saved button before exit');
}

async function checkDutyUploadBack(page,origin,width,lang){
 const t=(en,ar)=>lang==='ar'?ar:en,label='duty-upload-back-'+width+'-'+lang,title='\u0627\u0644\u062a\u0632\u0627\u0645 \u0645\u062a\u0623\u062e\u0631 \u062a\u062c\u0631\u064a\u0628\u064a',task=()=>page.locator('[data-task-page]:visible');
 await open(page,origin,width,'?screen=obligations&lang='+lang);
 const enter=async()=>{await page.getByRole('button',{name:t('Open '+title,'\u0641\u062a\u062d '+title),exact:true}).click();await task().getByRole('button',{name:t('Mark done','\u062a\u0645'),exact:true}).click();await task().getByRole('textbox',{name:t('What was done','\u0645\u0627 \u062a\u0645'),exact:true}).waitFor();};
 await enter();await task().getByRole('textbox',{name:t('What was done','\u0645\u0627 \u062a\u0645'),exact:true}).fill('SYNTHETIC browser-back draft');await page.evaluate(()=>window.legalDepthHoldUpload());await task().locator('input[type=file]').last().setInputFiles({name:'back-retained.txt',mimeType:'text/plain',buffer:Buffer.from('SYNTHETIC back retained file')});await task().getByRole('progressbar').waitFor();await page.goBack();await page.locator('.standard-data-list').waitFor();await enter();await task().getByRole('progressbar').waitFor();
 await page.evaluate(()=>window.legalDepthReleaseUpload());await task().getByRole('button',{name:'back-retained.txt',exact:true}).waitFor();const calls=await page.evaluate(()=>window.legalDepthCalls);if(calls.filter(call=>call.name==='upload').length!==1||calls.some(call=>call.name==='closeObligation'))throw new Error(label+': back repeated upload or closed duty');
 if(await task().getByRole('textbox',{name:t('What was done','\u0645\u0627 \u062a\u0645'),exact:true}).inputValue()!=='SYNTHETIC browser-back draft')throw new Error(label+': back lost typed note');console.log('ok '+label+': browser back keeps chosen file and pending upload; reopening attaches original result without another upload or duty action');
}


async function checkTerms(page,origin,width,lang){
 const t=(en,ar)=>lang==='ar'?ar:en,label='legal-terms-'+width+'-'+lang,task=()=>page.locator('[data-task-page]:visible');
 const calls=async(name)=>page.evaluate(name=>window.legalDepthCalls.filter(call=>call.name===name),name);
 const ready=async(fail='',role='lead',status='ready')=>{await open(page,origin,width,'?screen=terms&lang='+lang+'&as='+role+'&status='+status+'&fail='+fail);if(status==='ready')await page.getByRole('searchbox',{name:t('Search terms','بحث في الشروط'),exact:true}).waitFor();};
 const title=()=>task().getByRole('textbox',{name:t('Title','العنوان'),exact:true}),note=()=>task().getByRole('textbox',{name:t('Note (optional)','ملاحظة (اختياري)'),exact:true}),add=()=>page.getByRole('button',{name:t('New version','نسخة جديدة'),exact:true}).click();
 const back=async()=>{const title=await task().getAttribute('aria-label'),decision=[t('Approve the terms version','اعتماد نسخة الشروط'),t('Retire the terms version','إيقاف نسخة الشروط')].includes(title);await task().locator('[data-task-back]').click();if(decision){await task().getByRole('heading',{name:/^SYNTHETIC terms /}).waitFor();await task().locator('[data-task-back]').click();}await task().waitFor({state:'hidden'});};
 const row=async(version)=>{await page.getByRole('button',{name:t('Open SYNTHETIC terms '+version,'فتح SYNTHETIC terms '+version),exact:true}).click();await task().getByRole('heading',{name:'SYNTHETIC terms '+version,exact:true}).waitFor();};
 const review=async(version)=>{await row(version);await task().getByRole('button',{name:t('Review approval','مراجعة الاعتماد'),exact:true}).click();await task().getByRole('heading',{name:t('Approve the terms version','اعتماد نسخة الشروط'),exact:true}).waitFor();};
 const approve=()=>task().getByRole('button',{name:t('Approve and make current','اعتماد وجعلها السارية'),exact:true}),save=()=>task().getByRole('button',{name:t('Add as a draft','إضافة كمسودة'),exact:true});
 const saved=async()=>{await task().locator('button[data-result=saved]').waitFor();await task().locator('form').evaluate(form=>form.requestSubmit());await task().waitFor({state:'hidden'});};
 await ready();await checkBasics(page,label+'-list',width,1);await row(1);await task().getByText(/SYNTHETIC historical retirement reason/).waitFor();await task().getByText('cd'.repeat(32),{exact:true}).waitFor();await checkBasics(page,label+'-history',width,1);await back();
 await row(3);if(await task().getByRole('button',{name:t('Review approval','مراجعة الاعتماد'),exact:true}).count())throw new Error(label+': creator allowed ordinary self approval');await back();
 await review(4);await checkBasics(page,label+'-approval-confirmation',width,1);await back();if((await calls('decideStandardTerms')).length)throw new Error(label+': closing confirmation approved');
 await add();await checkBasics(page,label+'-new-missing-paper',width,1);await title().fill('SYNTHETIC retained terms draft');await note().fill('SYNTHETIC exact terms note');await back();await add();if(await title().inputValue()!=='SYNTHETIC retained terms draft'||await note().inputValue()!=='SYNTHETIC exact terms note')throw new Error(label+': closing lost private terms draft');
 await page.evaluate(()=>window.legalDepthHoldUpload());await task().locator('input[type=file]').last().setInputFiles({name:'purchase-terms.txt',mimeType:'text/plain',buffer:Buffer.from('SYNTHETIC terms artifact')});await task().getByRole('progressbar').waitFor();if(!await save().isDisabled()||!await task().locator('[data-task-back]').isDisabled())throw new Error(label+': pending required paper can be omitted or closed');await page.evaluate(()=>window.legalDepthReleaseUpload());await task().getByRole('button',{name:'purchase-terms.txt',exact:true}).waitFor();await back();await add();await task().getByRole('button',{name:'purchase-terms.txt',exact:true}).waitFor();await save().click();await saved();let created=await calls('addStandardTerms');if(created.length!==1||created[0].args[0].sha256!=='ab'.repeat(32)||(await calls('upload')).length!==1)throw new Error(label+': saved wrong artifact or duplicated create/upload');
 await ready('lost-terms-add');await add();await title().fill('SYNTHETIC missing terms receipt');await task().locator('input[type=file]').last().setInputFiles({name:'lost-terms.txt',mimeType:'text/plain',buffer:Buffer.from('SYNTHETIC lost terms')});await task().getByRole('button',{name:'lost-terms.txt',exact:true}).waitFor();await save().click();await task().getByRole('alert').waitFor();if(!await title().isDisabled())throw new Error(label+': missing create receipt editable');await back();await page.getByRole('button',{name:t('Resume the previous task','متابعة المهمة السابقة'),exact:true}).click();if(await title().inputValue()!=='SYNTHETIC missing terms receipt'||!await title().isDisabled())throw new Error(label+': missing intent lost on reopen');await task().getByRole('button',{name:t('Try again','إعادة المحاولة'),exact:true}).click();await saved();created=await calls('addStandardTerms');if(created.length!==2||JSON.stringify(created[0].args)!==JSON.stringify(created[1].args)||(await calls('upload')).length!==1)throw new Error(label+': missing create response changed UUID/fields/file');
 await ready('lost-terms-decide');await review(4);await approve().click();await task().getByRole('alert').waitFor();await back();await page.getByRole('button',{name:t('Resume the previous task','متابعة المهمة السابقة'),exact:true}).click();await task().getByRole('button',{name:t('Try again','إعادة المحاولة'),exact:true}).click();await saved();if((await calls('decideStandardTerms')).length!==1)throw new Error(label+': positive current read repeated approval');await row(2);await task().getByText(t('Retirement reason: Replaced by version 4','سبب الإيقاف: استُبدلت بالنسخة 4'),{exact:true}).waitFor();await back();await row(4);await task().getByRole('button',{name:t('Review retirement','مراجعة الإيقاف'),exact:true}).click();const reason=()=>task().getByRole('textbox',{name:t('Why these terms are retired','سبب الإيقاف'),exact:true}),retire=()=>task().getByRole('button',{name:t('Retire the version','إيقاف النسخة'),exact:true});
 await retire().click();if((await calls('decideStandardTerms')).length!==1)throw new Error(label+': empty retirement reason saved');await reason().fill('SYNTHETIC retirement retained note');await checkBasics(page,label+'-retirement-confirmation',width,0);await back();await page.getByRole('button',{name:t('Resume the previous task','متابعة المهمة السابقة'),exact:true}).click();if(await reason().inputValue()!=='SYNTHETIC retirement retained note')throw new Error(label+': retirement reason lost');await retire().click();await saved();if((await calls('decideStandardTerms')).length!==2)throw new Error(label+': retirement repeated');await page.getByText(t('No current version: every order comes to Legal.','لا توجد نسخة سارية: يصل كل أمر للشؤون القانونية.'),{exact:true}).waitFor();
 await ready('terms-ack-read');await review(4);await approve().click();await saved();await page.getByRole('alert').waitFor();await page.getByText(t('The action was recorded. Refresh the list to confirm the current version now; other version details have not been refreshed yet.','سُجّل الإجراء. حدّث القائمة لتأكيد النسخة السارية الآن؛ تفاصيل النسخ الأخرى لم تُحدّث بعد.'),{exact:true}).waitFor();if(!await page.getByRole('button',{name:t('New version','نسخة جديدة'),exact:true}).isDisabled())throw new Error(label+': action allowed before refreshed current terms');await page.getByRole('button',{name:t('Try again','إعادة المحاولة'),exact:true}).click();await page.getByText(t('Current: version 4','السارية: النسخة 4'),{exact:true}).waitFor();if((await calls('decideStandardTerms')).length!==1)throw new Error(label+': failed followup read repeated approval');await checkBasics(page,label+'-refreshed-current',width,1);
 await ready('terms-owner');await row(3);await task().getByRole('button',{name:t('Review approval','مراجعة الاعتماد'),exact:true}).waitFor();await back();
 await ready('','member');await checkBasics(page,label+'-read-only',width,0);await row(4);if(await task().getByRole('button',{name:t('Review approval','مراجعة الاعتماد'),exact:true}).count())throw new Error(label+': read-only actor can approve');await back();
 for(const status of ['loading','empty','failed','no-access']){await ready('','lead',status);if(status==='loading')await page.locator('.standard-loading[data-shown]').waitFor();else await page.locator('.standard-state--'+status).waitFor();await checkBasics(page,label+'-'+status,width,status==='empty'?1:0);}
 await ready('many-terms');const last=()=>page.getByRole('button',{name:t('Open SYNTHETIC terms 1','فتح SYNTHETIC terms 1'),exact:true});for(let i=0;i<4&&!await last().count();i++){const more=page.getByRole('button',{name:t('Show more','عرض المزيد'),exact:true});if(await more.count())await showMore(more);await page.waitForTimeout(120);}await last().waitFor();await checkBasics(page,label+'-full-history-loadmore',width,1);
 console.log('ok '+label+': full history/fingerprint/retirement facts; four-eyes/owner exception; private long form/required upload once; missing reply frozen original key/body; pure-read approval recovery; no fabricated current after failed refresh; reasons and saved2sec; permissions/five states; uncapped history after50');
}


async function checkHolds(page,origin,width,lang){
 const t=(en,ar)=>lang==='ar'?ar:en,label='legal-holds-'+width+'-'+lang,task=()=>page.locator('[data-task-page]:visible'),supplier=t('SYNTHETIC hold supplier','مورد الإيقاف التجريبي');
 const calls=async(name)=>page.evaluate(name=>window.legalDepthCalls.filter(call=>call.name===name),name);
 const ready=async(fail='',role='lead',context='',status='ready')=>{await open(page,origin,width,'?screen=holds&lang='+lang+'&as='+role+'&context='+context+'&status='+status+'&fail='+fail);if(status==='ready')await page.locator('.standard-data-list').waitFor();};
 const row=async()=>{await page.getByRole('button',{name:t('Open '+supplier,'فتح '+supplier),exact:true}).click();await task().waitFor();};
 const lift=async()=>{await row();if(await task().getAttribute('aria-label')!==t('Lift the legal hold','رفع الإيقاف القانوني'))await task().getByRole('button',{name:t('Lift the hold','رفع الإيقاف'),exact:true}).click();await task().getByRole('heading',{name:t('Lift the legal hold','رفع الإيقاف القانوني'),exact:true}).waitFor();};
 const evidence=async()=>{await row();if(await task().getAttribute('aria-label')!==t('Record what Finance did','تسجيل ما تم لدى المالية'))await task().getByRole('button',{name:t('Record what Finance did','تسجيل ما تم لدى المالية'),exact:true}).click();await task().getByRole('textbox',{name:t('What you saw','ما اطّلعت عليه'),exact:true}).waitFor();};
 const back=async()=>{await task().locator('[data-task-back]').click();await task().waitFor({state:'hidden'});};
 const saved=async()=>{await task().locator('button[data-result=saved]').waitFor();await task().locator('form').evaluate(form=>form.requestSubmit());await task().waitFor({state:'hidden'});};
 const add=()=>page.getByRole('button',{name:t('Hold a supplier','إيقاف مورد'),exact:true}).click(),reason=()=>task().getByRole('textbox',{name:t('The reason, as Finance reads it (facts, not advice)','السبب كما تقرؤه المالية (وقائع لا استشارة)'),exact:true}),place=()=>task().getByRole('button',{name:t('Place the hold','وضع الإيقاف'),exact:true});
 const chooseSupplier=async()=>{await task().getByRole('button',{name:new RegExp('^'+t('Supplier','المورد'))}).click();await page.getByRole('option',{name:supplier,exact:true}).click();};
 await ready();await checkBasics(page,label+'-list',width,1);await row();await task().getByText(/SYNTHETIC original placement reason/).waitFor();await checkBasics(page,label+'-full-record',width,1);await back();
 await add();if(!await place().isDisabled())throw new Error(label+': supplier optional');await chooseSupplier();await reason().fill('SYNTHETIC private factual hold reason');await checkBasics(page,label+'-place-confirmation',width,1);await back();await add();if(await reason().inputValue()!=='SYNTHETIC private factual hold reason')throw new Error(label+': close lost hold fields');await place().click();await saved();let placed=await calls('placeHold');if(placed.length!==1||placed[0].args[0].party_id!=='hold-supplier'||placed[0].args[0].agreement_id!==null)throw new Error(label+': wrong target or repeated place');
 await ready('lost-hold-place','lead','agreement');await add();await reason().fill('SYNTHETIC agreement hold missing reply');await place().click();await task().getByRole('alert').waitFor();if(!await reason().isDisabled())throw new Error(label+': missing place reply editable');await back();await add();await task().getByRole('button',{name:t('Try again','إعادة المحاولة'),exact:true}).click();await saved();placed=await calls('placeHold');if(placed.length!==2||JSON.stringify(placed[0].args)!==JSON.stringify(placed[1].args)||placed[0].args[0].party_id!==null||placed[0].args[0].agreement_id!=='context-agreement')throw new Error(label+': original place key/context/body changed');
 await ready('','lead','missing-party');await add();if(!await place().isDisabled())throw new Error(label+': agreement without supplier can hold');await back();
 await ready('','lead','matter');await add();await chooseSupplier();await reason().fill('SYNTHETIC named matter factual hold');await place().click();await saved();if((await calls('placeHold'))[0].args[0].matter_id!=='context-matter')throw new Error(label+': matter context lost');
 await ready('lost-hold-lift');await lift();const why=()=>task().getByRole('textbox',{name:t('Why it is lifted (Finance reads it)','سبب الرفع (تقرؤه المالية)'),exact:true}),release=()=>task().getByRole('button',{name:t('Lift the hold','رفع الإيقاف'),exact:true});
 await why().fill('SYNTHETIC original lift factual reason');await back();await lift();if(await why().inputValue()!=='SYNTHETIC original lift factual reason')throw new Error(label+': lift draft lost');await release().click();await task().getByRole('alert').waitFor();await checkBasics(page,label+'-missing-lift-reply',width,1);await back();await lift();await task().getByRole('button',{name:t('Try again','إعادة المحاولة'),exact:true}).click();await saved();if((await calls('liftHold')).length!==1)throw new Error(label+': positive hold read repeated lift');await row();await task().getByText(/SYNTHETIC original lift factual reason/).waitFor();await task().getByText(/SYNTHETIC original placement reason/).waitFor();await back();
 await ready('hold-stale');await lift();await why().fill('SYNTHETIC reviewed lift version reason');await release().click();await task().getByRole('alert').waitFor();await task().getByRole('button',{name:t('Review the current hold','مراجعة الإيقاف الحالي'),exact:true}).click();await task().getByRole('button',{name:t('Use the current version','استخدام النسخة الحالية'),exact:true}).click();if(await why().inputValue()!=='SYNTHETIC reviewed lift version reason')throw new Error(label+': current review erased lift reason');await release().click();await saved();const lifted=await calls('liftHold');if(lifted.length!==2||lifted[0].args[1]!==1||lifted[1].args[1]!==2)throw new Error(label+': lift version adopted without explicit review');
 await ready('lost-hold-evidence');await evidence();const note=()=>task().getByRole('textbox',{name:t('What you saw','ما اطّلعت عليه'),exact:true}),record=()=>task().getByRole('button',{name:t('Record','تسجيل'),exact:true});await record().click();if((await calls('recordEvidence')).length)throw new Error(label+': missing evidence note saved');await note().fill('SYNTHETIC coworker saw Finance pause with dated evidence');await page.evaluate(()=>window.legalDepthHoldUpload());await task().locator('input[type=file]').last().setInputFiles({name:'finance-hold-evidence.txt',mimeType:'text/plain',buffer:Buffer.from('SYNTHETIC coworker evidence')});await task().getByRole('progressbar').waitFor();if(!await record().isDisabled()||!await task().locator('[data-task-back]').isDisabled())throw new Error(label+': pending evidence can be omitted or closed');await page.evaluate(()=>window.legalDepthReleaseUpload());await task().getByRole('button',{name:'finance-hold-evidence.txt',exact:true}).waitFor();await record().click();await task().getByRole('alert').waitFor();if(!await note().isDisabled())throw new Error(label+': missing evidence result editable');await back();await evidence();await task().getByRole('button',{name:t('Try again','إعادة المحاولة'),exact:true}).click();await saved();let evidenceCalls=await calls('recordEvidence');if(evidenceCalls.length!==2||JSON.stringify(evidenceCalls[0].args)!==JSON.stringify(evidenceCalls[1].args)||evidenceCalls[0].args[3]!=='legal-file-finance-hold-evidence.txt'||(await calls('upload')).length!==1)throw new Error(label+': evidence retry changed date/note/file or repeated upload');await row();await task().getByText('SYNTHETIC coworker saw Finance pause with dated evidence',{exact:true}).waitFor();await back();
 for(const fail of ['hold-evidence-sender','hold-owner-sender','hold-finance-on']){await ready(fail);await row();if(await task().getByRole('button',{name:t('Record what Finance did','تسجيل ما تم لدى المالية'),exact:true}).count())throw new Error(label+': evidence coworker/receiver restriction bypass '+fail);await back();}
 await ready('hold-evidence-only');await checkBasics(page,label+'-evidence-without-management',width,0);await row();if(await task().getByRole('button',{name:t('Lift the hold','رفع الإيقاف'),exact:true}).count())throw new Error(label+': manual clearance implies hold management');await task().getByRole('button',{name:t('Record what Finance did','تسجيل ما تم لدى المالية'),exact:true}).click();await note().fill('SYNTHETIC coworker-only evidence permission');await record().click();await saved();if((await calls('holds')).length||(await calls('recordEvidence')).length!==1)throw new Error(label+': evidence-only path borrowed management reader');await ready('','reviewer');await checkBasics(page,label+'-read-only-context',width,0);await row();if(await task().getByRole('button',{name:t('Lift the hold','رفع الإيقاف'),exact:true}).count())throw new Error(label+': context viewing grants hold action');await back();
 for(const status of ['loading','empty','failed','no-access']){await ready('','lead','',status);if(status==='loading')await page.locator('.standard-loading[data-shown]').waitFor();else await page.locator('.standard-state--'+status).waitFor();await checkBasics(page,label+'-'+status,width,status==='empty'?1:0);}
 console.log('ok '+label+': record/current placement and lift facts; supplier/agreement/matter context; missing supplier refusal; private key/body/version/reasons; pure-read lift recovery; explicit stale version review; coworker/owner sender/Finance-on restrictions; evidence-only independent reach; exact dated frozen evidence+one held upload; five states');
}


async function checkHoldReceiptsAndBack(page,origin,width,lang){
 const t=(en,ar)=>lang==='ar'?ar:en,label='legal-holds-back-receipt-'+width+'-'+lang,task=()=>page.locator('[data-task-page]:visible'),supplier=t('SYNTHETIC hold supplier','مورد الإيقاف التجريبي');
 const calls=async(name)=>page.evaluate(name=>window.legalDepthCalls.filter(call=>call.name===name),name),row=async()=>{await page.getByRole('button',{name:t('Open '+supplier,'فتح '+supplier),exact:true}).click();await task().waitFor();};
 const saved=async()=>{await task().locator('button[data-result=saved]').waitFor();await task().locator('form').evaluate(form=>form.requestSubmit());await task().waitFor({state:'hidden'});};
 const awayAndBack=async()=>{await page.evaluate(()=>{const url=new URL(location.href);url.pathname+='/legal/requests';history.pushState(null,'',url);dispatchEvent(new PopStateEvent('popstate'));});await page.getByRole('searchbox').waitFor();await page.goBack();await page.locator('.standard-data-list').waitFor();};
 await open(page,origin,width,'?screen=holds&lang='+lang+'&fail=lost-hold-evidence');await row();await task().getByRole('button',{name:t('Record what Finance did','تسجيل ما تم لدى المالية'),exact:true}).click();const note=()=>task().getByRole('textbox',{name:t('What you saw','ما اطّلعت عليه'),exact:true}),record=()=>task().getByRole('button',{name:t('Record','تسجيل'),exact:true});await note().fill('SYNTHETIC evidence survives route back and fresh receipt read');await page.evaluate(()=>window.legalDepthHoldUpload());await task().locator('input[type=file]').last().setInputFiles({name:'back-hold-evidence.txt',mimeType:'text/plain',buffer:Buffer.from('SYNTHETIC back evidence')});await task().getByRole('progressbar').waitFor();await awayAndBack();await row();await task().getByRole('progressbar').waitFor();if(!await record().isDisabled()||await note().inputValue()!=='SYNTHETIC evidence survives route back and fresh receipt read')throw new Error(label+': route back lost file/draft or enabled save early');await page.evaluate(()=>window.legalDepthReleaseUpload());await task().getByRole('button',{name:'back-hold-evidence.txt',exact:true}).waitFor();await record().click();await task().getByRole('alert').waitFor();await awayAndBack();await row();await note().waitFor();if(!await note().isDisabled())throw new Error(label+': fresh context lost original uncertain evidence');await task().getByRole('button',{name:t('Try again','إعادة المحاولة'),exact:true}).click();await saved();if((await calls('recordEvidence')).length!==1||(await calls('upload')).length!==1)throw new Error(label+': positive fresh handoff receipt repeated evidence or upload');
 await open(page,origin,width,'?screen=holds&lang='+lang+'&fail=hold-ack-read');await row();await task().getByRole('button',{name:t('Lift the hold','رفع الإيقاف'),exact:true}).click();await task().getByRole('textbox',{name:t('Why it is lifted (Finance reads it)','سبب الرفع (تقرؤه المالية)'),exact:true}).fill('SYNTHETIC acknowledged lift read failure');await task().getByRole('button',{name:t('Lift the hold','رفع الإيقاف'),exact:true}).click();await saved();await page.getByRole('alert').waitFor();await row();await task().getByText(/SYNTHETIC acknowledged lift read failure/).waitFor();if(await task().getByRole('button',{name:t('Lift the hold','رفع الإيقاف'),exact:true}).count())throw new Error(label+': failed read restored pre-ACK hold action');await checkBasics(page,label+'-acknowledged-read-failure',width,1);await task().locator('[data-task-back]').click();await task().waitFor({state:'hidden'});await page.getByRole('button',{name:t('Try again','إعادة المحاولة'),exact:true}).click();await page.getByRole('alert').waitFor({state:'hidden'});if((await calls('liftHold')).length!==1)throw new Error(label+': refreshing acknowledged hold wrote again');
 console.log('ok '+label+': browser back retains chosen file/promise and note; refreshed canonical handoff recovers missing evidence response by read only; ACK lift stays authoritative after failed parent read; retry reads without another lift');
}

async function checkMatters(page,origin,width,lang){
 const t=(en,ar)=>lang==='ar'?ar:en,label='legal-matters-'+width+'-'+lang,task=()=>page.locator('[data-task-page]:visible'),name='قضية تجريبية مفتوحة',me=t('Sara (sample)','سارة (تجريبي)'),other=t('Khalid Reviewer (sample)','خالد المراجع (تجريبي)');
 const calls=async(name)=>page.evaluate(name=>window.legalDepthCalls.filter(call=>call.name===name),name),ready=async(fail='',role='lead',status='ready',extra='')=>{await open(page,origin,width,'?screen=matters&lang='+lang+'&as='+role+'&status='+status+'&fail='+fail+extra);if(status==='ready'&&fail!=='matter-unlisted')await page.getByRole('searchbox',{name:t('Search matters available to you','بحث في القضايا المتاحة لك'),exact:true}).waitFor();};
 const row=async()=>{await page.getByRole('button',{name:t('Open '+name,'فتح '+name),exact:true}).click();await task().getByRole('heading',{name,exact:true}).waitFor();},backToRecord=async()=>{await task().locator('[data-task-back]').click();await task().getByRole('heading',{name,exact:true}).waitFor();};
 const backList=async()=>{await task().locator('[data-task-back]').click();await task().waitFor({state:'hidden'});},saved=async()=>{await task().locator('button[data-result=saved]').waitFor();await task().locator('form').evaluate(form=>form.requestSubmit());await page.locator('button[data-result=saved]:visible').waitFor({state:'hidden'});};
 await ready();await checkBasics(page,label+'-list',width,1);await row();await task().getByText('SYNTHETIC PRIVATE matter summary m-open',{exact:true}).waitFor();await checkBasics(page,label+'-record',width,1);
 await task().getByRole('button',{name:t('Remove '+me,'إزالة '+me),exact:true}).click();const remove=()=>task().getByRole('button',{name:t('Remove the person','إزالة الشخص'),exact:true});if(!await remove().isDisabled())throw new Error(label+': last lead can be removed');await checkBasics(page,label+'-last-lead-confirmation',width,0);await backToRecord();if((await calls('setMatterPerson')).length)throw new Error(label+': last-lead refusal wrote');
 await task().getByRole('button',{name:t('Name a person','تسمية شخص'),exact:true}).click();await task().getByRole('radio',{name:t('SYNTHETIC person without matter permission','شخص بلا صلاحية للقضايا (تجريبي)'),exact:true}).click();await task().getByRole('radio',{name:t('Member','مشارك'),exact:true}).click();await checkBasics(page,label+'-access-confirmation',width,1);await task().getByRole('button',{name:t('Name the person','تسمية الشخص'),exact:true}).click();await saved();await task().getByRole('heading',{name,exact:true}).waitFor();await task().getByText(t('Cannot open matters yet','لا يملك صلاحية فتح القضايا بعد'),{exact:true}).waitFor();if((await calls('setMatterPerson')).length!==1)throw new Error(label+': naming changed access repeatedly');
 await backList();const search=page.getByRole('searchbox',{name:t('Search matters available to you','بحث في القضايا المتاحة لك'),exact:true});await search.fill('تجريبية');await row();await backList();if(await search.inputValue()!=='تجريبية')throw new Error(label+': Back lost list search');
 await ready('lost-matter-create');await page.getByRole('button',{name:t('Matter','قضية'),exact:true}).click();const title=()=>task().getByRole('textbox',{name:t('Title','العنوان'),exact:true}),summary=()=>task().getByRole('textbox',{name:t('Summary (for the matter’s people only)','الملخص (خاص بأشخاص القضية)'),exact:true}),create=()=>task().getByRole('button',{name:t('Open the matter','فتح القضية'),exact:true});
 await title().fill('SYNTHETIC stable new matter');await summary().fill('SYNTHETIC private unsent case summary');await checkBasics(page,label+'-new-private-form',width,1);await task().locator('[data-task-back]').click();await task().waitFor({state:'hidden'});await page.getByRole('button',{name:t('Matter','قضية'),exact:true}).click();if(await title().inputValue()!=='SYNTHETIC stable new matter'||await summary().inputValue()!=='SYNTHETIC private unsent case summary')throw new Error(label+': close lost new matter draft');await create().click();await task().getByRole('alert').waitFor();if(!await title().isDisabled())throw new Error(label+': missing new matter reply editable');await task().locator('[data-task-back]').click();await task().waitFor({state:'hidden'});await page.getByRole('button',{name:t('Matter','قضية'),exact:true}).click();await task().getByRole('button',{name:t('Try again','إعادة المحاولة'),exact:true}).click();await saved();await task().getByRole('heading',{name:'SYNTHETIC stable new matter',exact:true}).waitFor();const created=await calls('saveMatter');if(created.length!==2||JSON.stringify(created[0].args)!==JSON.stringify(created[1].args)||created[0].args[0]!==null)throw new Error(label+': new case changed request key/body');await task().getByText(me,{exact:true}).first().waitFor();await backList();
 await ready('lost-matter-close');await row();await task().getByRole('button',{name:t('Close the matter','إغلاق القضية'),exact:true}).click();const closeReason=()=>task().getByRole('textbox',{name:t('Why it is closed','سبب الإغلاق'),exact:true});await closeReason().fill('SYNTHETIC original close reason');await task().getByRole('button',{name:t('Close the matter','إغلاق القضية'),exact:true}).click();await task().getByRole('alert').waitFor();await backToRecord();await task().getByRole('button',{name:t('Resume the previous task','متابعة المهمة السابقة'),exact:true}).click();await task().getByRole('button',{name:t('Try again','إعادة المحاولة'),exact:true}).click();await saved();if((await calls('saveMatter')).length!==1)throw new Error(label+': missing close reply replayed versioned close');await task().getByText('SYNTHETIC original close reason',{exact:true}).waitFor();await backList();
 await ready('matter-stale-close');await row();await task().getByRole('button',{name:t('Close the matter','إغلاق القضية'),exact:true}).click();await closeReason().fill('SYNTHETIC retained stale close');await task().getByRole('button',{name:t('Close the matter','إغلاق القضية'),exact:true}).click();await task().getByRole('alert').waitFor();await task().getByRole('button',{name:t('Review the current matter','مراجعة القضية الحالية'),exact:true}).click();await task().getByRole('button',{name:t('Use the current version','استخدام النسخة الحالية'),exact:true}).click();if(await closeReason().inputValue()!=='SYNTHETIC retained stale close')throw new Error(label+': reviewing current version erased reason');await task().getByRole('button',{name:t('Close the matter','إغلاق القضية'),exact:true}).click();await saved();const closed=await calls('saveMatter');if(closed.length!==2||closed[0].args[1]!==1||closed[1].args[1]!==2)throw new Error(label+': stale version silently adopted');await backList();
 await ready('','member');await checkBasics(page,label+'-named-member-list',width,0);await row();if(await task().getByRole('button',{name:t('Name a person','تسمية شخص'),exact:true}).count()||await task().getByRole('button',{name:t('Remove '+other,'إزالة '+other),exact:true}).count())throw new Error(label+': named membership grants management');await task().getByRole('button',{name:t('Private note','ملاحظة خاصة'),exact:true}).waitFor();await backList();
 await ready('matter-owner');await page.getByText(t('You are a system owner: you see every matter, including those you are not named on.','أنت مالك للنظام: ترى كل القضايا، حتى التي لم تُسمَّ فيها.'),{exact:true}).waitFor();await page.getByRole('button',{name:t('Open SYNTHETIC UNLISTED private matter','فتح SYNTHETIC UNLISTED private matter'),exact:true}).waitFor();await checkBasics(page,label+'-owner',width,1);
 await ready('matter-unlisted');await page.locator('.standard-state--empty').waitFor();await checkBasics(page,label+'-unlisted-manager',width,1);await ready('matter-unlisted','lead','ready','&open=m-unlisted');await task().locator('.standard-state--failed').waitFor();if((await page.locator('body').innerText()).includes('SYNTHETIC PRIVATE matter summary m-unlisted')||(await page.locator('body').innerText()).includes('SYNTHETIC UNLISTED private matter'))throw new Error(label+': unlisted manager sees case content');await checkBasics(page,label+'-unlisted-direct-link',width,0);
 for(const status of ['loading','empty','failed','no-access']){await ready('','lead',status);if(status==='loading')await page.locator('.standard-loading[data-shown]').waitFor();else await page.locator('.standard-state--'+status).waitFor();await checkBasics(page,label+'-'+status,width,status==='empty'?1:0);}
 await ready('many-matters');const final=()=>page.getByRole('button',{name:t('Open SYNTHETIC matter 075','فتح SYNTHETIC matter 075'),exact:true});for(let i=0;i<4&&!await final().count();i++){const more=page.getByRole('button',{name:t('Show more','عرض المزيد'),exact:true});if(await more.count())await showMore(more);await page.waitForTimeout(100);}await final().waitFor();await checkBasics(page,label+'-uncapped-loadmore',width,1);
 console.log('ok '+label+': named-only list/deep-link, owner exception/disclosure, member vs management; full record, people and last lead; naming does not grant workspace access; stable private create key/body; versioned close missing reply pure read; explicit stale review; saved2sec; Back/search; five states and uncapped50-loadmore');
}

async function checkMatterEntries(page,origin,width,lang){
 const t=(en,ar)=>lang==='ar'?ar:en,label='legal-matter-entries-'+width+'-'+lang,task=()=>page.locator('[data-task-page]:visible'),name='قضية تجريبية مفتوحة';
 const calls=async(name)=>page.evaluate(name=>window.legalDepthCalls.filter(call=>call.name===name),name),ready=async(fail='')=>{await open(page,origin,width,'?screen=matters&lang='+lang+'&fail='+fail);await page.getByRole('button',{name:t('Open '+name,'فتح '+name),exact:true}).click();await task().getByRole('heading',{name,exact:true}).waitFor();};
 const saved=async()=>{await task().locator('button[data-result=saved]').waitFor();await task().locator('form').evaluate(form=>form.requestSubmit());await page.locator('button[data-result=saved]:visible').waitFor({state:'hidden'});await task().getByRole('heading',{name,exact:true}).waitFor();},back=async()=>{await task().locator('[data-task-back]').click();await task().getByRole('heading',{name,exact:true}).waitFor();};
 const addNote=()=>task().getByRole('button',{name:t('Private note','ملاحظة خاصة'),exact:true}).click(),note=()=>task().getByRole('textbox',{name:t('Private note','الملاحظة الخاصة'),exact:true}),saveNote=()=>task().getByRole('button',{name:t('Save the note','حفظ الملاحظة'),exact:true});
 await ready('lost-matter-note');await addNote();await note().fill('SYNTHETIC identical note');await saveNote().click();await task().getByRole('alert').waitFor();await checkBasics(page,label+'-missing-note',width,1);await back();await task().getByRole('button',{name:t('Resume the previous task','متابعة المهمة السابقة'),exact:true}).click();if(!await note().isDisabled()||await note().inputValue()!=='SYNTHETIC identical note')throw new Error(label+': private original note intent lost');await task().getByRole('button',{name:t('Try again','إعادة المحاولة'),exact:true}).click();await saved();if((await calls('addNote')).length!==1||await task().getByText('SYNTHETIC identical note',{exact:true}).count()!==2)throw new Error(label+': note repeated or canonical new note missing');
 await ready('matter-note-unknown-no-write');await addNote();await note().fill('SYNTHETIC identical note');await saveNote().click();await task().getByRole('alert').waitFor();for(let i=0;i<2;i++)await task().getByRole('button',{name:t('Try again','إعادة المحاولة'),exact:true}).click();if((await calls('addNote')).length!==1||await task().locator('button[data-result=saved]').count()||!await note().isDisabled())throw new Error(label+': older identical note/absence treated as proof or unknown append replayed');await back();
 await ready('lost-matter-file');await task().getByRole('button',{name:t('Attach a file','إرفاق ملف'),exact:true}).click();const attach=()=>task().getByRole('button',{name:t('Attach the file','إرفاق الملف'),exact:true});await page.evaluate(()=>window.legalDepthHoldUpload());await task().locator('input[type=file]').last().setInputFiles({name:'private-matter-proof.txt',mimeType:'text/plain',buffer:Buffer.from('SYNTHETIC private case evidence')});await task().getByRole('progressbar').waitFor();if(!await attach().isDisabled()||!await task().locator('[data-task-back]').isDisabled())throw new Error(label+': chosen working file can be omitted');await page.evaluate(()=>window.legalDepthReleaseUpload());await task().getByRole('button',{name:'private-matter-proof.txt',exact:true}).waitFor();await attach().click();await task().getByRole('alert').waitFor();await back();await task().getByRole('button',{name:t('Resume the previous task','متابعة المهمة السابقة'),exact:true}).click();await task().getByRole('button',{name:t('Try again','إعادة المحاولة'),exact:true}).click();await saved();if((await calls('attach')).length!==1||(await calls('upload')).length!==1)throw new Error(label+': missing attachment response repeated attach/upload');await task().getByRole('button',{name:'private-matter-proof.txt',exact:true}).waitFor();
 await ready('matter-ack-get');await addNote();await note().fill('SYNTHETIC acknowledged private note');await saveNote().click();await saved();await task().getByRole('alert').waitFor();await task().getByText('SYNTHETIC acknowledged private note',{exact:true}).waitFor();await task().getByRole('button',{name:t('Try again','إعادة المحاولة'),exact:true}).click();await task().getByRole('alert').waitFor({state:'hidden'});if((await calls('addNote')).length!==1)throw new Error(label+': failed followup read repeated note');await checkBasics(page,label+'-ack-read-retry',width,1);
 await ready();const duty='التزام متأخر تجريبي';await task().getByRole('button',{name:t('Open '+duty,'فتح '+duty),exact:true}).click();await task().getByRole('heading',{name:duty,exact:true}).waitFor();if(await page.locator('[data-task-page]:visible').count()!==1||await page.getByRole('heading',{level:1}).count()!==1)throw new Error(label+': nested duty opened a second record page');await checkBasics(page,label+'-nested-duty',width,1);await task().getByRole('button',{name:t('Mark done','تم'),exact:true}).click();await task().getByRole('textbox',{name:t('What was done','ما تم'),exact:true}).waitFor();if(await page.locator('[data-task-page]:visible').count()!==1)throw new Error(label+': nested duty action stacked pages');await task().locator('[data-task-back]').click();await task().getByRole('heading',{name:duty,exact:true}).waitFor();await back();
 const supplier=t('SYNTHETIC hold supplier','مورد الإيقاف التجريبي');await task().getByRole('button',{name:t('Open '+supplier,'فتح '+supplier),exact:true}).click();await task().getByRole('heading',{name:supplier,exact:true}).waitFor();await task().getByRole('button',{name:t('Lift the hold','رفع الإيقاف'),exact:true}).click();await task().getByRole('textbox',{name:t('Why it is lifted (Finance reads it)','سبب الرفع (تقرؤه المالية)'),exact:true}).waitFor();if(await page.locator('[data-task-page]:visible').count()!==1||await page.getByRole('heading',{level:1}).count()!==1)throw new Error(label+': nested hold action stacked pages');await checkBasics(page,label+'-nested-hold',width,1);await back();
 console.log('ok '+label+': fresh note baseline excludes earlier identical note; unknown/closed draft receipt retries read only; held working file once; canonical ACK survives failed record read; nested duty/hold and their actions replace record without another main page');
}


async function checkMatterAccessReceipts(page,origin,width,lang){
 const t=(en,ar)=>lang==='ar'?ar:en,label='legal-matter-access-receipts-'+width+'-'+lang,task=()=>page.locator('[data-task-page]:visible'),name='قضية تجريبية مفتوحة',me=t('Sara (sample)','سارة (تجريبي)'),other=t('Khalid Reviewer (sample)','خالد المراجع (تجريبي)');
 const calls=async(name)=>page.evaluate(name=>window.legalDepthCalls.filter(call=>call.name===name),name),ready=async(fail)=>{await open(page,origin,width,'?screen=matters&lang='+lang+'&fail='+fail);await page.getByRole('button',{name:t('Open '+name,'فتح '+name),exact:true}).click();await task().getByRole('heading',{name,exact:true}).waitFor();},saved=async()=>{await task().locator('button[data-result=saved]').waitFor();await task().locator('form').evaluate(form=>form.requestSubmit());await page.locator('button[data-result=saved]:visible').waitFor({state:'hidden'});};
 await ready('lost-matter-person');await task().getByRole('button',{name:t('Change role for '+other,'تغيير دور '+other),exact:true}).click();await task().getByRole('radio',{name:t('Matter lead','مسؤول القضية'),exact:true}).click();await task().getByRole('button',{name:t('Change the role','تغيير الدور'),exact:true}).click();await task().getByRole('alert').waitFor();await task().locator('[data-task-back]').click();await task().getByRole('heading',{name,exact:true}).waitFor();await task().getByRole('button',{name:t('Resume the previous task','متابعة المهمة السابقة'),exact:true}).click();await task().getByRole('button',{name:t('Try again','إعادة المحاولة'),exact:true}).click();await saved();await task().getByRole('heading',{name,exact:true}).waitFor();let changes=await calls('setMatterPerson');if(changes.length!==1||changes[0].args[1]!==1||changes[0].args[3]!=='lead')throw new Error(label+': missing person change repeated or changed original version/role');
 await ready('matter-two-leads');await task().getByRole('button',{name:t('Remove '+me,'إزالة '+me),exact:true}).click();await task().getByRole('button',{name:t('Remove the person','إزالة الشخص'),exact:true}).click();await task().locator('button[data-result=saved]').waitFor();if((await task().innerText()).includes('SYNTHETIC PRIVATE matter summary m-open'))throw new Error(label+': self-removal receipt shows private case body');await page.locator('button[data-result=saved]:visible').waitFor({state:'hidden'});await task().waitFor({state:'hidden'});if(await page.getByRole('button',{name:t('Open '+name,'فتح '+name),exact:true}).count()||(await page.locator('body').innerText()).includes('SYNTHETIC PRIVATE matter summary m-open'))throw new Error(label+': acknowledged self-removal leaves prior case visible');if((await calls('setMatterPerson')).length!==1)throw new Error(label+': self-removal repeated');
 await ready('lost-matter-self-remove');await task().getByRole('button',{name:t('Remove '+me,'إزالة '+me),exact:true}).click();await task().getByRole('button',{name:t('Remove the person','إزالة الشخص'),exact:true}).click();await task().getByRole('alert').waitFor();await task().getByRole('button',{name:t('Try again','إعادة المحاولة'),exact:true}).click();await task().getByRole('heading',{name:t('Requested matter','القضية المطلوبة'),exact:true}).waitFor();await task().locator('.standard-state--failed').waitFor();if((await page.locator('body').innerText()).includes('SYNTHETIC PRIVATE matter summary m-open')||await task().locator('button[data-result=saved]').count())throw new Error(label+': not-found after missing self-removal treated as success or kept prior body');await task().getByRole('button',{name:t('Try again','إعادة المحاولة'),exact:true}).click();if((await calls('setMatterPerson')).length!==1)throw new Error(label+': not-found repeated self-removal');await checkBasics(page,label+'-lost-reach',width,0);
 for(const kind of ['note','close']){await ready('matter-'+kind+'-write-reach-loss');if(kind==='note'){await task().getByRole('button',{name:t('Private note','ملاحظة خاصة'),exact:true}).click();await task().getByRole('textbox',{name:t('Private note','الملاحظة الخاصة'),exact:true}).fill('SYNTHETIC entry after concurrent named-access removal');await task().getByRole('button',{name:t('Save the note','حفظ الملاحظة'),exact:true}).click();}else{await task().getByRole('button',{name:t('Close the matter','إغلاق القضية'),exact:true}).click();await task().getByRole('textbox',{name:t('Why it is closed','سبب الإغلاق'),exact:true}).fill('SYNTHETIC closure after concurrent named-access removal');await task().getByRole('button',{name:t('Close the matter','إغلاق القضية'),exact:true}).click();}await task().getByRole('heading',{name:t('Requested matter','القضية المطلوبة'),exact:true}).waitFor();await task().locator('.standard-state--failed').waitFor();if((await page.locator('body').innerText()).includes('SYNTHETIC PRIVATE matter summary m-open'))throw new Error(label+': write refusal kept earlier private context '+kind);await checkBasics(page,label+'-write-reach-loss-'+kind,width,0);}
 await ready('lost-matter-close');await task().getByRole('button',{name:t('Close the matter','إغلاق القضية'),exact:true}).click();await task().getByRole('textbox',{name:t('Why it is closed','سبب الإغلاق'),exact:true}).fill('SYNTHETIC closed-case original intent');await task().getByRole('button',{name:t('Close the matter','إغلاق القضية'),exact:true}).click();await task().getByRole('alert').waitFor();await page.evaluate(()=>{const url=new URL(location.href);url.pathname+='/legal/requests';url.searchParams.delete('open');history.pushState(null,'',url);dispatchEvent(new PopStateEvent('popstate'));});await page.getByRole('searchbox').waitFor();await page.goBack();await task().getByRole('heading',{name,exact:true}).waitFor();await task().getByRole('button',{name:t('Resume the previous task','متابعة المهمة السابقة'),exact:true}).click();await task().getByRole('button',{name:t('Try again','إعادة المحاولة'),exact:true}).click();await saved();if((await calls('saveMatter')).length!==1)throw new Error(label+': reopening now-closed case repeated versioned close');
 console.log('ok '+label+': unknown role result reads only; acknowledged self-removal hides prior record; unknown self-removal/not-found stays unconfirmed without replay; reopened closed-case intent can read original receipt without close permission');
}



async function checkMatterRecordReturn(page,origin,width,lang){
 const t=(en,ar)=>lang==='ar'?ar:en,label='legal-matter-record-return-'+width+'-'+lang,task=()=>page.locator('[data-task-page]:visible'),name='قضية تجريبية مفتوحة',supplier=t('SYNTHETIC hold supplier','مورد الإيقاف التجريبي'),openName=t('Open '+supplier,'فتح '+supplier);
 await open(page,origin,width,'?screen=matters&lang='+lang+'&fail=many-matter-notes');await page.getByRole('button',{name:t('Open '+name,'فتح '+name),exact:true}).click();await task().getByRole('heading',{name,exact:true}).waitFor();await showMore(task().getByRole('button',{name:t('Show more','عرض المزيد'),exact:true}));await task().getByText('SYNTHETIC long case note 075',{exact:true}).waitFor();
 if(width>600){const sort=task().getByRole('region',{name:t('Notes','الملاحظات'),exact:true}).getByRole('button',{name:t('Sort by Date','ترتيب حسب التاريخ'),exact:true});await sort.click();await sort.click();}
 const opener=task().getByRole('button',{name:openName,exact:true});await opener.scrollIntoViewIfNeeded();await opener.focus();const before=await page.evaluate(()=>window.scrollY);if(before<100)throw new Error(label+': fixture did not exercise a scrolled record');await opener.click();await task().getByRole('heading',{name:supplier,exact:true}).waitFor();await task().locator('[data-task-back]').click();await task().getByRole('heading',{name,exact:true}).waitFor();await page.waitForTimeout(120);
 if(!await task().getByText('SYNTHETIC long case note 075',{exact:true}).count())throw new Error(label+': MATTER-RECORD-RETURN-1 nested Back discarded loaded record rows');const after=await page.evaluate(()=>({top:window.scrollY,focus:document.activeElement?.getAttribute('aria-label')}));if(Math.abs(after.top-before)>2||after.focus!==openName)throw new Error(label+': MATTER-RECORD-RETURN-1 nested Back lost scroll/focus '+JSON.stringify({before,after}));
 if(width>600&&!await task().locator('th[aria-sort=descending]').count())throw new Error(label+': nested Back lost record sorting');await checkBasics(page,label+'-restored-record',width,1);await task().locator('[data-task-back]').click();const rootOpener=page.getByRole('button',{name:t('Open '+name,'فتح '+name),exact:true});await rootOpener.waitFor();await page.waitForTimeout(100);if(!await rootOpener.evaluate(node=>node===document.activeElement))throw new Error(label+': Back to matters lost the list opener');console.log('ok '+label+': nested Back restores loaded record rows, original scroll and the precise opener');
}

async function matterGallery(page,origin,width,lang){
 const t=(en,ar)=>lang==='ar'?ar:en,folder=process.env.DESIGN_EVIDENCE_DIR;if(!folder)throw new Error('Set DESIGN_EVIDENCE_DIR for gallery artifacts');mkdirSync(folder,{recursive:true});const task=page.locator('[data-task-page]:visible'),name='قضية تجريبية مفتوحة';
 await open(page,origin,width,'?screen=matters&lang='+lang);await page.getByRole('searchbox').waitFor();await checkBasics(page,'matters-gallery-list-'+width+'-'+lang,width,1);await page.mouse.move(0,0);await page.screenshot({path:folder+'/matters-list-'+width+'-'+lang+'.png',fullPage:true});
 await page.getByRole('button',{name:t('Open '+name,'فتح '+name),exact:true}).click();await task.getByRole('heading',{name,exact:true}).waitFor();await checkBasics(page,'matters-gallery-record-'+width+'-'+lang,width,1);await page.mouse.move(0,0);await page.screenshot({path:folder+'/matters-record-'+width+'-'+lang+'.png',fullPage:true});
 await task.getByRole('button',{name:t('Name a person','تسمية شخص'),exact:true}).click();await task.getByRole('radio',{name:t('SYNTHETIC person without matter permission','شخص بلا صلاحية للقضايا (تجريبي)'),exact:true}).waitFor();await checkBasics(page,'matters-gallery-access-'+width+'-'+lang,width,1);await page.mouse.move(0,0);await page.screenshot({path:folder+'/matters-access-'+width+'-'+lang+'.png',fullPage:true});console.log('ok matters gallery '+width+' '+lang+' list/record/access task');
}

async function termsGallery(page,origin,width,lang){
 const t=(en,ar)=>lang==='ar'?ar:en,folder=process.env.DESIGN_EVIDENCE_DIR;if(!folder)throw new Error('Set DESIGN_EVIDENCE_DIR for gallery artifacts');mkdirSync(folder,{recursive:true});
 await open(page,origin,width,'?screen=terms&lang='+lang);await page.getByRole('searchbox').waitFor();await checkBasics(page,'terms-gallery-list-'+width+'-'+lang,width,1);await page.screenshot({path:folder+'/terms-list-'+width+'-'+lang+'.png',fullPage:true});
 await page.getByRole('button',{name:t('New version','نسخة جديدة'),exact:true}).click();const task=page.locator('[data-task-page]:visible');await task.getByRole('textbox',{name:t('Title','العنوان'),exact:true}).waitFor();await checkBasics(page,'terms-gallery-form-'+width+'-'+lang,width,1);const bounds=await task.boundingBox(),side=width<768?16:32;if(!bounds||bounds.x<side-1||bounds.x+bounds.width>width-side+1)throw new Error('LEGAL-PREVIEW-TASK-PADDING-1: page escaped the app content padding '+JSON.stringify(bounds));await page.mouse.move(0,0);await page.screenshot({path:folder+'/terms-form-'+width+'-'+lang+'.png',fullPage:true});await task.locator('[data-task-back]').click();await task.waitFor({state:'hidden'});
 await page.getByRole('button',{name:t('Open SYNTHETIC terms 4','فتح SYNTHETIC terms 4'),exact:true}).click();await task.getByRole('button',{name:t('Review approval','مراجعة الاعتماد'),exact:true}).click();await task.getByRole('heading',{name:t('Approve the terms version','اعتماد نسخة الشروط'),exact:true}).waitFor();await checkBasics(page,'terms-gallery-approval-'+width+'-'+lang,width,1);await page.screenshot({path:folder+'/terms-approval-'+width+'-'+lang+'.png',fullPage:true});
 console.log('ok terms gallery '+width+' '+lang+' list/form/approval layout');
}
async function checkAgreementsLayout(page,origin,width,lang){
 const t=(en,ar)=>lang==='ar'?ar:en,label='agreements-layout-'+width+'-'+lang,task=()=>page.locator('[data-task-page]:visible'),folder=process.env.DESIGN_EVIDENCE_DIR;
 const capture=async name=>{await checkBasics(page,label+'-'+name,width,name==='fact'?0:1);if(folder){mkdirSync(folder,{recursive:true});await page.mouse.move(0,0);await page.screenshot({path:folder+'/agreements-'+name+'-'+width+'-'+lang+'.png',fullPage:true});}};
 const start=async(id='a-review')=>{await open(page,origin,width,'?screen=agreements&lang='+lang);const name=id==='a-copy'?'SYNTHETIC waiting-copy agreement':id==='a-signed'?'SYNTHETIC signed agreement':'SYNTHETIC review agreement';await page.getByRole('button',{name:t('Open '+name,'فتح '+name),exact:true}).click();await task().getByRole('heading',{name,exact:true}).waitFor();};
 await open(page,origin,width,'?screen=agreements&lang='+lang);await page.getByRole('searchbox').waitFor();await capture('list');await page.getByRole('button',{name:t('Agreement','اتفاقية'),exact:true}).click();await task().getByRole('textbox',{name:t('Title','العنوان'),exact:true}).waitFor();await capture('new');await task().locator('[data-task-back]').click();
 await start();await capture('record');if(await task().locator('.legal-screen > .legal-card').count()>8)throw new Error(label+': record has more than eight primary groups');
 await task().getByRole('button',{name:t('Edit details','تعديل البيانات'),exact:true}).click();await task().getByRole('textbox',{name:t('Title','العنوان'),exact:true}).waitFor();await capture('edit');await task().locator('[data-task-back]').click();await task().getByRole('heading',{name:'SYNTHETIC review agreement',exact:true}).waitFor();
 await task().getByRole('button',{name:t('New version','نسخة جديدة'),exact:true}).click();await task().getByRole('textbox',{name:t('Amount before VAT (SAR, optional)','المبلغ قبل الضريبة (ر.س، اختياري)'),exact:true}).fill('1.234');await capture('version');await task().locator('[data-task-back]').click();
 await task().getByRole('button',{name:t('Open Version 1','فتح النسخة 1'),exact:true}).click();await task().getByRole('heading',{name:t('Version details','تفاصيل النسخة'),exact:true}).waitFor();await task().getByText('SYNTHETIC original version note 1',{exact:true}).waitFor();await capture('fact');await task().locator('[data-task-back]').click();
 await start('a-copy');await task().getByRole('button',{name:t('Open SYNTHETIC-signed-a-copy.pdf','فتح SYNTHETIC-signed-a-copy.pdf'),exact:true}).click();await task().getByRole('heading',{name:t('Signed-copy details','تفاصيل النسخة الموقعة'),exact:true}).waitFor();await capture('fact');await task().getByRole('button',{name:t('Verify and lock','تحقق وقفل'),exact:true}).click();await task().getByRole('heading',{name:t('Verify and lock','تحقق وقفل'),exact:true}).waitFor();await capture('copy-check');
 await start('a-signed');await task().getByRole('button',{name:t('Edit details','تعديل البيانات'),exact:true}).click();await task().getByRole('textbox',{name:t('Title','العنوان'),exact:true}).waitFor();if(await task().getByRole('textbox',{name:t('Or its name','أو اسمه'),exact:true}).count())throw new Error(label+': signed metadata task exposes packet fields');await capture('signed-edit');
 console.log('ok '+label+': nine agreement list/record/task layouts, immutable subcent input, older version and signed-metadata/coworker check');
}

async function checkAgreementActions(page,origin,width,lang){
 const t=(en,ar)=>lang==='ar'?ar:en,label='agreements-actions-'+width+'-'+lang,task=()=>page.locator('[data-task-page]:visible'),names={'a-review':'SYNTHETIC review agreement','a-copy':'SYNTHETIC waiting-copy agreement','a-signed':'SYNTHETIC signed agreement','a-sign':'SYNTHETIC signing-ready agreement','a-draft':'SYNTHETIC draft agreement'};
 const start=async(id='a-review',fail='')=>{await open(page,origin,width,'?screen=agreements&lang='+lang+(fail?'&fail='+fail:''));await page.getByRole('button',{name:t('Open '+names[id],'فتح '+names[id]),exact:true}).click();await task().getByRole('heading',{name:names[id],exact:true}).waitFor();};
 const field=(en,ar)=>task().getByRole('textbox',{name:t(en,ar),exact:true}),button=(en,ar)=>task().getByRole('button',{name:t(en,ar),exact:true}),submit=async(danger=false)=>{await checkBasics(page,label+'-form',width,danger?0:1);const primary=task().locator('button[data-tone="'+(danger?'danger':'main')+'"]:visible');await primary.click();},returned=async(name=names['a-review'])=>{await task().getByRole('heading',{name,exact:true}).waitFor();await checkBasics(page,label+'-record',width,1);},calls=async name=>page.evaluate(name=>window.legalDepthCalls.filter(c=>c.name===name),name);
 await start();await button('Edit details','تعديل البيانات').click();await field('Title','العنوان').fill('SYNTHETIC updated agreement title');await submit();await returned('SYNTHETIC updated agreement title');let saved=await calls('saveAgreement');if(saved.length!==1||saved[0].args[2].title!=='SYNTHETIC updated agreement title')throw new Error(label+': edit original payload/once');console.log('ok '+label+' edit');
 await start('a-signed');await button('Edit details','تعديل البيانات').click();await field('Title','العنوان').fill('SYNTHETIC signed metadata title');await submit();await returned('SYNTHETIC signed metadata title');saved=await calls('saveAgreement');if(['party_id','counterparty','execution_required','cancel_reason'].some(k=>k in saved[0].args[2]))throw new Error(label+': signed edit sent forbidden packet keys');console.log('ok '+label+' signed metadata');
 await start();await button('New version','نسخة جديدة').click();await task().getByRole('group',{name:t('Version file','ملف النسخة'),exact:true}).locator('input[type=file]').last().setInputFiles({name:'SYNTHETIC-new-agreement.pdf',mimeType:'application/pdf',buffer:Buffer.from('SYNTHETIC TEST FILE')});await task().getByRole('button',{name:'SYNTHETIC-new-agreement.pdf',exact:true}).waitFor();await task().getByRole('group',{name:t('Redline (optional)','نسخة التعديلات (اختياري)'),exact:true}).locator('input[type=file]').last().setInputFiles({name:'SYNTHETIC-redline.pdf',mimeType:'application/pdf',buffer:Buffer.from('SYNTHETIC TEST REDLINE')});await task().getByRole('button',{name:'SYNTHETIC-redline.pdf',exact:true}).waitFor();await field('Amount before VAT (SAR, optional)','المبلغ قبل الضريبة (ر.س، اختياري)').fill('1.234');await field('Note (optional)','ملاحظة (اختياري)').fill('SYNTHETIC exact new version note');await submit();await returned();const added=await calls('addVersion');if(added.length!==1||added[0].args[2].amounts.total!=='1.42'||added[0].args[2].amounts.vat!=='0.19'||added[0].args[2].amounts.before_vat!=='1.23'||added[0].args[2].base_version_no!==null||!added[0].args[2].redline_file_id)throw new Error(label+': original VAT/redline/base payload changed '+JSON.stringify(added));await button('Open Version 3','فتح النسخة 3').click();await task().getByText('SYNTHETIC exact new version note',{exact:true}).waitFor();await task().locator('[data-task-back]').click();console.log('ok '+label+' version/redline/original subcent math');
 await start();await button('Open Version 2','فتح النسخة 2').click();await button('Add an annex','إضافة ملحق').click();await task().locator('input[type=file]').last().setInputFiles({name:'SYNTHETIC-annex.pdf',mimeType:'application/pdf',buffer:Buffer.from('SYNTHETIC ANNEX')});await task().getByRole('button',{name:'SYNTHETIC-annex.pdf',exact:true}).waitFor();await submit();await returned();let annex=await calls('setAnnex');if(annex.length!==1||annex[0].args[4]!==false)throw new Error(label+': annex add repeated');await button('Open Version 2','فتح النسخة 2').click();await task().getByRole('button',{name:new RegExp(t('^Remove the annex association · SYNTHETIC-annex.pdf','^إزالة ارتباط الملحق · SYNTHETIC-annex.pdf'))}).click();await field('Type the file name to remove its association','اكتب اسم الملف لإزالة ارتباطه').fill('wrong file');if(!await task().locator('button[data-tone=danger]:visible').getAttribute('aria-disabled'))throw new Error(label+': annex removal does not require exact name');await field('Type the file name to remove its association','اكتب اسم الملف لإزالة ارتباطه').fill('SYNTHETIC-annex.pdf');await submit(true);await returned();annex=await calls('setAnnex');if(annex.length!==2||annex[1].args[4]!==true)throw new Error(label+': annex removal original API/once');console.log('ok '+label+' annex add/remove explicit consequence/name');
 await start();await button('Issue','ملاحظة').click();await field('Clause','البند').fill('8.1');await field('The issue','الملاحظة').fill('SYNTHETIC newly raised clause issue');await submit();await returned();await button('Open 8.1','فتح 8.1').click();await button('Resolve','حل الملاحظة').click();await field('How it was resolved, or why the risk is accepted','كيف حلت أو لماذا قبل الخطر').fill('SYNTHETIC resolution retained');await submit();await returned();const issues=await calls('saveIssue');if(issues.length!==2||issues[1].args[2]===null||issues[1].args[3].status!=='resolved')throw new Error(label+': new/resolve issue original calls');console.log('ok '+label+' raise/resolve clause issue');
 await start('a-signed');await button('Open 4.2','فتح 4.2').click();await button('Resolve','حل الملاحظة').click();await task().getByRole('radio',{name:t('Risk accepted','خطر مقبول'),exact:true}).click();await field('How it was resolved, or why the risk is accepted','كيف حلت أو لماذا قبل الخطر').fill('SYNTHETIC signed settlement');await submit();await returned(names['a-signed']);saved=await calls('saveIssue');if(saved.length!==1||saved[0].args[3].severity!=='high'||'clause'in saved[0].args[3])throw new Error(label+': signed settlement semantics changed');console.log('ok '+label+' signed issue settlement');
 await start();await task().locator('button[data-tone=main]:visible').click();await task().getByRole('radio',{name:t('Cleared with conditions','مُجازة بشروط'),exact:true}).click();await field('Conditions (the sender reads them)','الشروط (تصل للجهة المرسلة)').fill('SYNTHETIC clearance condition');await field('Notes for the sender (optional; they read them)','ملاحظات للمرسل (اختياري، يقرؤها)').fill('SYNTHETIC nonprivate sender note');await submit();await returned();const clears=await calls('clear');if(clears.length!==1||clears[0].args[3]!=='cleared_with_conditions'||clears[0].args[2]!=='ab'.repeat(32))throw new Error(label+': original pack/clearance call changed');console.log('ok '+label+' exact-pack clearance');
 await start('a-sign','agreement-decider');await task().locator('button[data-tone=main]:visible').click();await submit();await returned(names['a-sign']);const decisions=await calls('decide');if(decisions.length!==1||decisions[0].args[3]!=='accepted')throw new Error(label+': signatory call repeated');console.log('ok '+label+' coworker signing decision');
 await start('a-copy');await button('Open SYNTHETIC-signed-a-copy.pdf','فتح SYNTHETIC-signed-a-copy.pdf').click();await button('Incomplete, keep waiting','ناقصة، تبقى بانتظار').click();await field('Note (needed when incomplete or rejected)','ملاحظة (مطلوبة إن كانت ناقصة أو مرفوضة)').fill('SYNTHETIC missing signature');await submit();await returned(names['a-copy']);await button('Open SYNTHETIC-signed-a-copy.pdf','فتح SYNTHETIC-signed-a-copy.pdf').click();await task().getByText(t('Check note: SYNTHETIC missing signature','ملاحظة التحقق: SYNTHETIC missing signature'),{exact:true}).waitFor();await button('Verify and lock','تحقق وقفل').click();for(const [en,ar]of [['Every page is there','كل الصفحات موجودة'],['Every signature is there','كل التوقيعات موجودة'],['It matches the cleared version','تطابق النسخة المجازة']])await task().getByRole('radiogroup',{name:t(en,ar),exact:true}).getByRole('radio',{name:t('Checked','تم التحقق'),exact:true}).click();await submit();await returned(names['a-copy']);const checked=await calls('checkSignedCopy');if(checked.length!==2||checked[0].args[1]!==1||checked[1].args[1]!==2||checked[1].args[2]!=='verify')throw new Error(label+': copy version/check flow changed');console.log('ok '+label+' copy incomplete then coworker verify/lock');
 await start('a-signed');await button('Start an amendment','بدء تعديل عليها').click();await field('Title','العنوان').fill('SYNTHETIC new amendment title');await submit();await returned('SYNTHETIC new amendment title');saved=await calls('saveAgreement');if(saved.length!==1||Object.keys(saved[0].args[2]).sort().join(',')!=='amends_id,title'||saved[0].args[2].amends_id!=='a-signed'||!new URL(page.url()).searchParams.get('open')?.startsWith('a-new-'))throw new Error(label+': amendment must inherit packet and open actual new record');console.log('ok '+label+' original signed amendment inheritance/new record');
 await start();await button('Cancel the agreement','إلغاء الاتفاقية').click();await field('Reason','السبب').fill('SYNTHETIC preserved cancellation reason');await submit(true);await task().getByRole('heading',{name:names['a-review'],exact:true}).waitFor();saved=await calls('saveAgreement');if(saved.length!==1||saved[0].args[2].cancel_reason!=='SYNTHETIC preserved cancellation reason')throw new Error(label+': cancellation API changed');console.log('ok '+label+' cancellation');
}

async function checkAgreementLinksCreationCopies(page,origin,width,lang){
 const t=(en,ar)=>lang==='ar'?ar:en,label='agreements-extra-'+width+'-'+lang,task=()=>page.locator('[data-task-page]:visible'),names={'a-review':'SYNTHETIC review agreement','a-copy':'SYNTHETIC waiting-copy agreement','a-signed':'SYNTHETIC signed agreement','a-sign':'SYNTHETIC signing-ready agreement'};
 const start=async(id='a-review',fail='')=>{await open(page,origin,width,'?screen=agreements&lang='+lang+(fail?'&fail='+fail:''));await page.getByRole('button',{name:t('Open '+names[id],'فتح '+names[id]),exact:true}).click();await task().getByRole('heading',{name:names[id],exact:true}).waitFor();};
 const field=(en,ar)=>task().getByRole('textbox',{name:t(en,ar),exact:true}),button=(en,ar)=>task().getByRole('button',{name:t(en,ar),exact:true}),save=async(danger=false)=>{await checkBasics(page,label+'-form',width,danger?0:1);await task().locator('button[data-tone="'+(danger?'danger':'main')+'"]:visible').click();},returned=async(name=names['a-review'])=>{await task().getByRole('heading',{name,exact:true}).waitFor();},calls=async name=>page.evaluate(name=>window.legalDepthCalls.filter(c=>c.name===name),name),file=async name=>{await task().locator('input[type=file]').last().setInputFiles({name,mimeType:'application/pdf',buffer:Buffer.from('SYNTHETIC FILE')});await task().getByRole('button',{name,exact:true}).waitFor();};
 await open(page,origin,width,'?screen=agreements&lang='+lang+'&legal-agreements-view=signed&legal-agreements-q=nomatching');await page.getByRole('button',{name:t('Agreement','اتفاقية'),exact:true}).click();await field('Title','العنوان').fill('SYNTHETIC newly created filtered agreement');await save();await returned('SYNTHETIC newly created filtered agreement');let changed=await calls('saveAgreement'),url=new URL(page.url());if(changed.length!==1||changed[0].args[2].kind!=='service'||!changed[0].args[3]?.startsWith('legal-agreement-')||url.searchParams.has('legal-agreements-q')||url.searchParams.has('legal-agreements-view')||!url.searchParams.get('open')?.startsWith('a-new-'))throw new Error(label+': create defaultkind/stablekey/filterclear/actualopen changed');console.log('ok '+label+' create/filtered new record');
 await start();await button('Reviewer','المراجع').click();await task().getByRole('radio',{name:t('Sara (sample)','سارة (تجريبي)'),exact:true}).click();await save();await returned();changed=await calls('saveAgreement');if(changed.length!==1||changed[0].args[2].reviewer_id!=='qa-me')throw new Error(label+': original reviewer assignment changed');console.log('ok '+label+' reviewer assignment');
 await start();await button('Record Business decision','تسجيل قرار الجهة المالكة').click();await field('Who decided','من قرر').fill('SYNTHETIC external decision maker');await field('What you saw','ما اطلعت عليه').fill('SYNTHETIC private outside business evidence');await file('SYNTHETIC-business-evidence.pdf');await save();await returned();changed=await calls('addLink');if(changed.length!==1||changed[0].args[2].source!=='manual'||changed[0].args[2].evidence_file_id!=='legal-file-SYNTHETIC-business-evidence.pdf')throw new Error(label+': manual decision/evidence changed');await button('Open Business decision','فتح قرار الجهة المالكة').click();await task().getByText('SYNTHETIC private outside business evidence',{exact:true}).waitFor();await button('Void','إلغاء الربط').click();await field('Reason','السبب').fill('SYNTHETIC no longer counts reason');await save(true);await returned();changed=await calls('voidLink');if(changed.length!==1||changed[0].args[1]!=='SYNTHETIC no longer counts reason')throw new Error(label+': void link changed/repeated');console.log('ok '+label+' manual decision/evidence/void');
 await start();await button('Record Finance decision','تسجيل قرار المالية').click();await task().getByRole('radio',{name:t('An answer in the app','رد مسجّل في التطبيق'),exact:true}).click();await task().getByRole('radio',{name:new RegExp(t('SYNTHETIC answer invalid-funding','رد تجريبي invalid-funding'))}).click();await save();await task().getByRole('alert').waitFor();if((await calls('addLink')).length!==1||await task().getByText('The result is not confirmed.',{exact:false}).count())throw new Error(label+': invalid answered Finance decision was accepted or treated as unknown');await task().getByRole('radio',{name:new RegExp(t('SYNTHETIC answer funding-reserved','رد تجريبي funding-reserved'))}).click();await save();await returned();changed=await calls('addLink');if(changed.length!==2||changed[1].args[2].handoff_id!=='funding-reserved')throw new Error(label+': Finance reserved approval/original handoff source changed');console.log('ok '+label+' answered Finance approval policy/known refusal');
 await start('a-copy');await button('Upload the signed copy','رفع النسخة الموقعة').click();await file('SYNTHETIC-coworker-waiting-copy.pdf');await save();await returned(names['a-copy']);changed=await calls('addSignedCopy');if(changed.length!==1||changed[0].args[2].file_id!=='legal-file-SYNTHETIC-coworker-waiting-copy.pdf'||'corrects_id'in changed[0].args[2])throw new Error(label+': signed copy payload changed');await button('Open SYNTHETIC-coworker-waiting-copy.pdf','فتح SYNTHETIC-coworker-waiting-copy.pdf').click();await task().getByText(t('Someone other than its uploader checks it.','يتحقق منها زميل غير من رفعها.'),{exact:true}).waitFor();if(await button('Verify and lock','تحقق وقفل').count())throw new Error(label+': uploader can check own copy');console.log('ok '+label+' signed upload/co-worker requirement');
 await start('a-signed');await button('Upload a correction','رفع نسخة تصحيحية').click();await file('SYNTHETIC-immutable-copy-correction.pdf');await field('Why it is corrected','سبب التصحيح').fill('SYNTHETIC correction keeps original copy');await save();await returned(names['a-signed']);changed=await calls('addSignedCopy');if(changed.length!==1||changed[0].args[2].corrects_id!=='copy-a-signed'||changed[0].args[2].correction_reason!=='SYNTHETIC correction keeps original copy')throw new Error(label+': correction overwrites original or drops reason');await button('Open SYNTHETIC-signed-a-signed.pdf','فتح SYNTHETIC-signed-a-signed.pdf').waitFor();await button('Open SYNTHETIC-immutable-copy-correction.pdf','فتح SYNTHETIC-immutable-copy-correction.pdf').waitFor();console.log('ok '+label+' immutable signed correction/original retained');
 await start('a-copy');await button('Open SYNTHETIC-signed-a-copy.pdf','فتح SYNTHETIC-signed-a-copy.pdf').click();await button('Reject the copy','رفض النسخة').click();await field('Note (needed when incomplete or rejected)','ملاحظة (مطلوبة إن كانت ناقصة أو مرفوضة)').fill('SYNTHETIC rejected wrong copy');await save(true);await returned(names['a-copy']);changed=await calls('checkSignedCopy');if(changed.length!==1||changed[0].args[2]!=='reject'||changed[0].args[4]!=='SYNTHETIC rejected wrong copy')throw new Error(label+': reject copy changed/repeated');console.log('ok '+label+' signed-copy rejection');
 await start('a-sign','agreement-decider');await button('Refuse signing','رفض التوقيع').click();await field('Why it is refused','سبب الرفض').fill('SYNTHETIC signatory refusal');await save(true);await returned(names['a-sign']);changed=await calls('decide');if(changed.length!==1||changed[0].args[3]!=='refused'||changed[0].args[4]!=='SYNTHETIC signatory refusal')throw new Error(label+': signatory refusal changed/repeated');console.log('ok '+label+' signatory refusal');
}

async function checkAgreementPendingGuard(page,origin,width,lang){
 const t=(en,ar)=>lang==='ar'?ar:en,label='agreements-pending-guard-'+width+'-'+lang,task=()=>page.locator('[data-task-page]:visible'),name='SYNTHETIC review agreement';
 await open(page,origin,width,'?screen=agreements&lang='+lang);await page.getByRole('button',{name:t('Open '+name,'فتح '+name),exact:true}).click();await task().getByRole('button',{name:t('New version','نسخة جديدة'),exact:true}).click();await page.evaluate(()=>window.legalDepthHoldUpload());await task().getByRole('group',{name:t('Version file','ملف النسخة'),exact:true}).locator('input[type=file]').last().setInputFiles({name:'SYNTHETIC-first-pending-version.pdf',mimeType:'application/pdf',buffer:Buffer.from('SYNTHETIC PENDING FIRST FILE')});await task().getByRole('progressbar').waitFor();if(!await task().locator('button[data-tone=main]:visible').isDisabled()||!await task().locator('[data-task-back]').isDisabled())throw new Error(label+': pending file can be omitted or closed');
 await page.evaluate(()=>{const url=new URL(location.href);url.pathname+='/legal/requests';url.searchParams.delete('open');history.pushState(null,'',url);dispatchEvent(new PopStateEvent('popstate'));});await page.getByRole('searchbox').waitFor();await page.evaluate(()=>window.legalDepthBumpAgreementVersion('a-review'));await page.goBack();await task().getByRole('heading',{name,exact:true}).waitFor();await task().getByRole('button',{name:t('Resume the previous task','متابعة المهمة السابقة'),exact:true}).click();await task().getByRole('progressbar').waitFor();await page.evaluate(()=>window.legalDepthReleaseUpload());await task().getByRole('button',{name:'SYNTHETIC-first-pending-version.pdf',exact:true}).waitFor();
 const guard=await task().locator('p').filter({hasText:t('Record version saved for this attempt','نسخة السجل المحفوظة لهذه المحاولة')}).textContent();if(!guard.trim().endsWith(' 1'))throw new Error(label+': AGREEMENT-PENDING-FIRST-GUARD-1 reopening a first pending upload silently adopted a later guard: '+guard);
 await task().locator('button[data-tone=main]:visible').click();await task().getByRole('button',{name:t('Review the current agreement','مراجعة الاتفاقية الحالية'),exact:true}).waitFor();const calls=await page.evaluate(()=>window.legalDepthCalls);if(calls.filter(c=>c.name==='addVersion').length||calls.filter(c=>c.name==='upload').length!==1)throw new Error(label+': original pending version guard lost or file reuploaded');await checkBasics(page,label,width,1);console.log('ok '+label+': first selected pending upload keeps original guard/file across unmount and concurrent change; no write before explicit review');
}

async function checkAgreementRecovery(page,origin,width,lang){
 const t=(en,ar)=>lang==='ar'?ar:en,label='agreements-recovery-'+width+'-'+lang,task=()=>page.locator('[data-task-page]:visible'),names={'a-review':'SYNTHETIC review agreement','a-copy':'SYNTHETIC waiting-copy agreement','a-sign':'SYNTHETIC signing-ready agreement'};
 const start=async(id='a-review',fail='')=>{await open(page,origin,width,'?screen=agreements&lang='+lang+(fail?'&fail='+fail:''));await page.getByRole('button',{name:t('Open '+names[id],'فتح '+names[id]),exact:true}).click();await task().getByRole('heading',{name:names[id],exact:true}).waitFor();};
 const button=(en,ar)=>task().getByRole('button',{name:t(en,ar),exact:true}),field=(en,ar)=>task().getByRole('textbox',{name:t(en,ar),exact:true}),calls=async name=>page.evaluate(name=>window.legalDepthCalls.filter(c=>c.name===name),name),away=async()=>{await page.evaluate(()=>{const url=new URL(location.href);url.pathname+='/legal/requests';url.searchParams.delete('open');history.pushState(null,'',url);dispatchEvent(new PopStateEvent('popstate'));});await page.getByRole('searchbox').waitFor();await page.goBack();await button('Resume the previous task','متابعة المهمة السابقة').waitFor();},upload=async name=>{await task().locator('input[type=file]').last().setInputFiles({name,mimeType:'application/pdf',buffer:Buffer.from('SYNTHETIC RECOVERY FILE')});await task().getByRole('button',{name,exact:true}).waitFor();};
 const scenarios=[
 {name:'save',rpc:'saveAgreement',prepare:async()=>{await button('Edit details','تعديل البيانات').click();await field('Title','العنوان').fill('SYNTHETIC retained unknown title');}},
 {name:'version',rpc:'addVersion',prepare:async()=>{await button('New version','نسخة جديدة').click();await task().getByRole('group',{name:t('Version file','ملف النسخة'),exact:true}).locator('input[type=file]').last().setInputFiles({name:'SYNTHETIC-unknown-version.pdf',mimeType:'application/pdf',buffer:Buffer.from('SYNTHETIC UNKNOWN VERSION')});await task().getByRole('button',{name:'SYNTHETIC-unknown-version.pdf',exact:true}).waitFor();}},
 {name:'annex',rpc:'setAnnex',prepare:async()=>{await button('Open Version 2','فتح النسخة 2').click();await button('Add an annex','إضافة ملحق').click();await upload('SYNTHETIC-unknown-annex.pdf');}},
 {name:'issue',rpc:'saveIssue',prepare:async()=>{await button('Issue','ملاحظة').click();await field('Clause','البند').fill('9.2');await field('The issue','الملاحظة').fill('SYNTHETIC unknown issue remains single');}},
 {name:'clear',rpc:'clear',prepare:async()=>{await task().locator('button[data-tone=main]:visible').click();await task().getByRole('radio',{name:t('Cleared with conditions','مُجازة بشروط'),exact:true}).click();await field('Conditions (the sender reads them)','الشروط (تصل للجهة المرسلة)').fill('SYNTHETIC unknown current-pack conditions');}},
 {name:'link',rpc:'addLink',prepare:async()=>{await button('Record Business decision','تسجيل قرار الجهة المالكة').click();await field('Who decided','من قرر').fill('SYNTHETIC unknown external decider');await field('What you saw','ما اطلعت عليه').fill('SYNTHETIC unknown manual evidence');}},
 {name:'decide',rpc:'decide',id:'a-sign',prepare:async()=>{await button('Accept for signing','قبول التوقيع').click();}},
 {name:'copy',rpc:'addSignedCopy',id:'a-copy',prepare:async()=>{await button('Upload the signed copy','رفع النسخة الموقعة').click();await upload('SYNTHETIC-unknown-copy.pdf');}},
 {name:'check',rpc:'checkSignedCopy',id:'a-copy',prepare:async()=>{await button('Open SYNTHETIC-signed-a-copy.pdf','فتح SYNTHETIC-signed-a-copy.pdf').click();await button('Incomplete, keep waiting','ناقصة، تبقى بانتظار').click();await field('Note (needed when incomplete or rejected)','ملاحظة (مطلوبة إن كانت ناقصة أو مرفوضة)').fill('SYNTHETIC unknown copy check');}},
 {name:'cancel',rpc:'saveAgreement',danger:true,prepare:async()=>{await button('Cancel the agreement','إلغاء الاتفاقية').click();await field('Reason','السبب').fill('SYNTHETIC unknown cancellation');}}
 ];
 for(const scenario of scenarios){await start(scenario.id??'a-review','lost-agreement-'+scenario.name);await scenario.prepare();await checkBasics(page,label+'-'+scenario.name,width,scenario.danger?0:1);await task().locator('button[data-tone="'+(scenario.danger?'danger':'main')+'"]:visible').click();await task().getByRole('alert').waitFor();if((await calls(scenario.rpc)).length!==1)throw new Error(label+': initial '+scenario.name+' wrote more than once');await task().locator('[data-task-back]').click();if(scenario.name==='annex')await task().locator('[data-task-back]').click();await away();await button('Resume the previous task','متابعة المهمة السابقة').click();await button('Try again','إعادة المحاولة').waitFor();await button('Try again','إعادة المحاولة').click();await task().getByText(t('The displayed current state is confirmed.','تأكدت الحالة الحالية المعروضة.'),{exact:true}).waitFor();await task().getByRole('heading',{name:scenario.name==='save'?'SYNTHETIC retained unknown title':names[scenario.id??'a-review'],exact:true}).waitFor();if((await calls(scenario.rpc)).length!==1)throw new Error(label+': unknown '+scenario.name+' replayed the original write');if(['version','annex','copy'].includes(scenario.name)&&(await calls('upload')).length!==1)throw new Error(label+': unknown '+scenario.name+' reuploaded the file');console.log('ok '+label+' unknown '+scenario.name+': original context/pure-read recovery/no write replay');}
 await start('a-review','agreement-rpc-stale');await button('Edit details','تعديل البيانات').click();await field('Title','العنوان').fill('SYNTHETIC retained stale title');await task().locator('button[data-tone=main]:visible').click();await button('Review the current agreement','مراجعة الاتفاقية الحالية').waitFor();if(!await task().locator('button[data-tone=main]:visible').isDisabled())throw new Error(label+': known stale save is immediately retryable');await button('Review the current agreement','مراجعة الاتفاقية الحالية').click();await button('Use the current details','استخدام التفاصيل الحالية').click();if(await field('Title','العنوان').inputValue()!=='SYNTHETIC retained stale title')throw new Error(label+': explicit stale review erased input');await task().locator('button[data-tone=main]:visible').click();await task().getByRole('heading',{name:'SYNTHETIC retained stale title',exact:true}).waitFor();let changed=await calls('saveAgreement');if(changed.length!==2||changed[0].args[1]!==1||changed[1].args[1]!==2)throw new Error(label+': known stale expected version not explicitly adopted');console.log('ok '+label+' known stale explicit latest/retained fields');
 await start('a-review','agreement-ack-read');await button('Edit details','تعديل البيانات').click();await field('Title','العنوان').fill('SYNTHETIC acknowledged title despite failed list read');await task().locator('button[data-tone=main]:visible').click();await task().getByRole('heading',{name:'SYNTHETIC acknowledged title despite failed list read',exact:true}).waitFor();await task().locator('[data-task-back]').click();await page.getByRole('button',{name:t('Open SYNTHETIC acknowledged title despite failed list read','فتح SYNTHETIC acknowledged title despite failed list read'),exact:true}).waitFor();await page.getByRole('alert').waitFor();await page.getByRole('button',{name:t('Try again','إعادة المحاولة'),exact:true}).click();if((await calls('saveAgreement')).length!==1)throw new Error(label+': failed list refresh repeated acknowledged edit');console.log('ok '+label+' ACK/list-read failure remains honest/canonical/no write replay');
}

async function checkAgreementAccessEntries(page,origin,width,lang){
 const t=(en,ar)=>lang==='ar'?ar:en,label='agreements-access-entries-'+width+'-'+lang,task=()=>page.locator('[data-task-page]:visible'),name='SYNTHETIC review agreement',button=(en,ar)=>task().getByRole('button',{name:t(en,ar),exact:true}),calls=async n=>page.evaluate(n=>window.legalDepthCalls.filter(c=>c.name===n),n);
 await open(page,origin,width,'?screen=agreements&lang='+lang+'&status=no-access');await page.locator('.standard-state--failed,.standard-state--no-access').waitFor();if(!await page.locator('.standard-state--no-access').count())throw new Error(label+': AGREEMENT-NO-ACCESS-STATE-1 a permission refusal is presented as a retryable failed read');await checkBasics(page,label+'-no-access',width,0);
 for(const status of ['loading','empty','failed']){await open(page,origin,width,'?screen=agreements&lang='+lang+'&status='+status);if(status==='loading')await page.locator('.standard-loading[data-shown]').waitFor();else await page.locator('.standard-state--'+status).waitFor();await checkBasics(page,label+'-'+status,width,status==='empty'?1:0);}
 await open(page,origin,width,'?screen=agreements&lang='+lang+'&fail=agreement-many');await page.getByRole('searchbox').waitFor();if(await page.locator('.standard-page-top__count').count())throw new Error(label+': a capped agreement read presents a total title count');const last=()=>page.getByRole('button',{name:t('Open SYNTHETIC agreement 193','فتح SYNTHETIC agreement 193'),exact:true});for(let i=0;i<5&&!await last().count();i++){const more=page.getByRole('button',{name:t('Show more','عرض المزيد'),exact:true});if(await more.count())await showMore(more);await page.waitForTimeout(100);}await last().waitFor();await page.getByRole('button',{name:t('Open '+name,'فتح '+name),exact:true}).click();await task().getByText(t('This read shows the latest 200 available changes. The count covers this read.','تعرض القراءة أحدث 200 تغيير متاح. العدد يخص هذه القراءة.'),{exact:true}).waitFor();const notes=task().getByRole('region',{name:t('Working files and private notes','ملفات العمل والملاحظات الخاصة'),exact:true});const more=notes.getByRole('button',{name:t('Show more','عرض المزيد'),exact:true});if(await more.count())await showMore(more);await task().getByText('SYNTHETIC long agreement note 075',{exact:true}).waitFor();const hold=task().getByRole('button',{name:t('Open SYNTHETIC hold supplier','فتح مورد الإيقاف التجريبي'),exact:true});await hold.scrollIntoViewIfNeeded();await hold.focus();const before=await page.evaluate(()=>window.scrollY);await hold.click();await task().locator('[data-task-back]').click();await task().getByRole('heading',{name,exact:true}).waitFor();if(!await task().getByText('SYNTHETIC long agreement note 075',{exact:true}).count()||Math.abs(await page.evaluate(()=>window.scrollY)-before)>2||!await task().getByRole('button',{name:t('Open SYNTHETIC hold supplier','فتح مورد الإيقاف التجريبي'),exact:true}).evaluate(n=>n===document.activeElement))throw new Error(label+': record Back lost notes/scroll/opener');console.log('ok '+label+' five states/capped list/history/all notes/record Back');
 const start=async(fail='',as='lead',id='a-review')=>{await open(page,origin,width,'?screen=agreements&lang='+lang+'&as='+as+(fail?'&fail='+fail:''));const n=id==='a-copy'?'SYNTHETIC waiting-copy agreement':id==='a-sign'?'SYNTHETIC signing-ready agreement':name;await page.getByRole('button',{name:t('Open '+n,'فتح '+n),exact:true}).click();await task().getByRole('heading',{name:n,exact:true}).waitFor();};
 await start('','member');if(await button('Edit details','تعديل البيانات').count()||await button('Private note','ملاحظة خاصة').count()||await task().getByText('SYNTHETIC identical agreement note',{exact:true}).count()||await task().getByRole('region',{name:t('Change history','سجل التغييرات'),exact:true}).count())throw new Error(label+': viewer receives staff/private actions or notes/history');await checkBasics(page,label+'-viewer',width,0);
 for(const [fail,text]of [['agreement-own-clearance',t('You cleared this pack, so another signatory decides.','أجزتَ هذه الحزمة بنفسك، فيقرّر مفوّض آخر.')],['agreement-own-evidence',t('You recorded one of its decisions, or the outside evidence behind one, so another signatory decides.','سجّلتَ أحد قراراتها أو الإثبات الخارجي لأحدها، فيقرّر مفوّض آخر.')]]){await start(fail,'lead','a-sign');await task().getByText(text,{exact:true}).waitFor();if(await button('Accept for signing','قبول التوقيع').count())throw new Error(label+': four-eyes signing exception invented');}
 await start('agreement-owner','lead','a-copy');await button('Open SYNTHETIC-signed-a-copy.pdf','فتح SYNTHETIC-signed-a-copy.pdf').click();await task().getByText(t('Someone other than its uploader checks it.','يتحقق منها زميل غير من رفعها.'),{exact:true}).waitFor();if(await button('Verify and lock','تحقق وقفل').count())throw new Error(label+': owner uploader has a verification exception');console.log('ok '+label+' private viewer/signed co-worker/own clearance and own evidence restrictions');
 await start('lost-agreement-note');if(!await button('Private note','ملاحظة خاصة').count())throw new Error(label+': AGREEMENT-PRIVATE-NOTE-REACHABILITY-1 Legal decision primary hides the private note action');await button('Private note','ملاحظة خاصة').click();await task().getByRole('textbox').fill('SYNTHETIC identical agreement note');await button('Save the note','حفظ الملاحظة').click();await task().getByRole('alert').waitFor();await task().locator('[data-task-back]').click();await button('Resume the previous task','متابعة المهمة السابقة').click();await button('Try again','إعادة المحاولة').click();await task().getByRole('heading',{name,exact:true}).waitFor();if((await calls('addNote')).length!==1||await task().getByText('SYNTHETIC identical agreement note',{exact:true}).count()!==2)throw new Error(label+': old identical note mistaken for new note or append replayed');console.log('ok '+label+' non-idempotent note read-only recovery/new ID proof');
 await start('lost-agreement-file');await button('Attach a file','إرفاق ملف').click();await page.evaluate(()=>window.legalDepthHoldUpload());await task().locator('input[type=file]').last().setInputFiles({name:'SYNTHETIC-private-agreement-proof.pdf',mimeType:'application/pdf',buffer:Buffer.from('SYNTHETIC PRIVATE PROOF')});await task().getByRole('progressbar').waitFor();if(!await button('Attach the file','إرفاق الملف').isDisabled()||!await task().locator('[data-task-back]').isDisabled())throw new Error(label+': pending working file can be omitted');await page.evaluate(()=>window.legalDepthReleaseUpload());await button('SYNTHETIC-private-agreement-proof.pdf','SYNTHETIC-private-agreement-proof.pdf').waitFor();await button('Attach the file','إرفاق الملف').click();await task().getByRole('alert').waitFor();await task().locator('[data-task-back]').click();await button('Resume the previous task','متابعة المهمة السابقة').click();await button('Try again','إعادة المحاولة').click();await task().getByRole('heading',{name,exact:true}).waitFor();if((await calls('attach')).length!==1||(await calls('upload')).length!==1)throw new Error(label+': attachment/upload replayed');console.log('ok '+label+' working file pending guard/read-only receipt/one upload');
 await start('agreement-write-reach-loss');await button('Edit details','تعديل البيانات').click();await task().getByRole('textbox',{name:t('Title','العنوان'),exact:true}).fill('SYNTHETIC denied edit');await task().locator('button[data-tone=main]:visible').click();await task().getByRole('heading',{name:t('Requested agreement','الاتفاقية المطلوبة'),exact:true}).waitFor();if((await task().innerText()).includes(name)||await task().getByText('SYNTHETIC identical agreement note',{exact:true}).count()||(await calls('saveAgreement')).length!==1)throw new Error(label+': denied write retained private body or replayed');console.log('ok '+label+' confirmed reach loss retires prior body');
}

async function checkLegalNewReturn(page,origin,width,lang){
 const t=(en,ar)=>lang==='ar'?ar:en,task=()=>page.locator('[data-task-page]:visible'),failures=[];
 const delayCleanup=async()=>{if(process.argv.includes('--delay-return-cleanup'))await page.evaluate(()=>{const original=window.setTimeout.bind(window);window.setTimeout=(work,delay,...args)=>original(work,delay===0&&String(work).includes('[data-task-page]')?250:delay,...args);});};
 const delaySurface=async()=>{if(process.argv.includes('--delay-return-surface'))await page.evaluate(()=>{const surface=document.querySelector('.standard-task-boundary__content');surface.style.visibility='hidden';setTimeout(()=>surface.style.removeProperty('visibility'),250);});};
 for(const screen of ['agreements','matters']){const title='SYNTHETIC new return '+screen;await open(page,origin,width,'?screen='+screen+'&lang='+lang);await delayCleanup();await page.getByRole('button',{name:screen==='agreements'?t('Agreement','اتفاقية'):t('Matter','قضية'),exact:true}).click();await task().getByRole('textbox',{name:t('Title','العنوان'),exact:true}).fill(title);await task().locator('button[data-tone=main]:visible').click();await task().getByRole('heading',{name:title,exact:true}).waitFor();await delaySurface();await task().locator('[data-task-back]').click();const row=page.getByRole('button',{name:t('Open '+title,'فتح '+title),exact:true});await row.waitFor();await page.waitForTimeout(process.argv.includes('--delay-return-cleanup')||process.argv.includes('--delay-return-surface')?350:100);if(!await row.evaluate(n=>n===document.activeElement))failures.push('LEGAL-NEW-RECORD-RETURN-1 '+screen+' did not focus its new list row '+JSON.stringify(await page.evaluate(()=>({tag:document.activeElement?.tagName,label:document.activeElement?.getAttribute('aria-label'),text:document.activeElement?.textContent?.slice(0,120)}))));}
 await open(page,origin,width,'?screen=agreements&lang='+lang+'&legal-agreements-q=SYNTHETIC+review+agreement');await delayCleanup();await page.getByRole('button',{name:t('Open SYNTHETIC review agreement','فتح SYNTHETIC review agreement'),exact:true}).click();await task().getByRole('button',{name:t('Edit details','تعديل البيانات'),exact:true}).click();await task().getByRole('textbox',{name:t('Title','العنوان'),exact:true}).fill('SYNTHETIC renamed beyond filter');await task().locator('button[data-tone=main]:visible').click();await task().getByRole('heading',{name:'SYNTHETIC renamed beyond filter',exact:true}).waitFor();await task().locator('[data-task-back]').click();await page.locator('.standard-list-controls__empty').waitFor();/* Focus returns in the page's animation-frame retry (AgreementsPage, restoreTaskPageReturn), which can land a frame or more after the empty state paints on a busy machine: wait for it as this file's other returns do, then require exactly the page heading. */if(!await page.waitForFunction(()=>{const h=document.querySelectorAll('.standard-page-top h1');return h.length===1&&h[0]===document.activeElement;},{},{timeout:2500}).then(()=>true,()=>false))failures.push('LEGAL-RETURN-MISSING-OPENER-1 renamed filtered row has no reachable heading fallback');
 if(failures.length)throw new Error(failures.join('; '));await checkBasics(page,'legal-new-return-'+width+'-'+lang,width,1);console.log('ok legal-new-return-'+width+'-'+lang+': both new record rows receive focus; filtered-away opener falls back to the visible page heading');
}

async function checkAgreementCreatedReceiptIdentity(page,origin,width,lang){
 const t=(en,ar)=>lang==='ar'?ar:en,task=()=>page.locator('[data-task-page]:visible'),name='SYNTHETIC review agreement';
 await open(page,origin,width,'?screen=agreements&lang='+lang+'&fail=agreement-old-identical-issue');await page.getByRole('button',{name:t('Open '+name,'فتح '+name),exact:true}).click();await task().getByRole('button',{name:t('Issue','ملاحظة'),exact:true}).click();await task().getByRole('textbox',{name:t('Clause','البند'),exact:true}).fill('4.2');await task().getByRole('textbox',{name:t('The issue','الملاحظة'),exact:true}).fill('SYNTHETIC original clause issue');await task().locator('button[data-tone=main]:visible').click();await task().getByText(t('The displayed current state is confirmed.','تأكدت الحالة الحالية المعروضة.'),{exact:true}).waitFor();if(await task().getByText('SYNTHETIC old settled identical issue',{exact:false}).count())throw new Error('AGREEMENT-ISSUE-RECEIPT-IDENTITY-1 new issue receipt displays an older identical resolved issue');await task().getByRole('heading',{name,exact:true}).waitFor();console.log('ok agreement-new-issue-receipt-'+width+'-'+lang+': new issue receipt uses its own ID despite older identical clause/text');
}
async function checkAgreementCreateRecovery(page,origin,width,lang){
 const t=(en,ar)=>lang==='ar'?ar:en,label='agreement-create-recovery-'+width+'-'+lang,task=()=>page.locator('[data-task-page]:visible'),button=(en,ar)=>task().getByRole('button',{name:t(en,ar),exact:true}),calls=()=>page.evaluate(()=>window.legalDepthCalls.filter(c=>c.name==='saveAgreement'));
 for(const amendment of [false,true]){
  await open(page,origin,width,'?screen=agreements&lang='+lang+'&fail=lost-agreement-create');
  if(amendment){await page.getByRole('button',{name:t('Open SYNTHETIC signed agreement','فتح SYNTHETIC signed agreement'),exact:true}).click();await button('Start an amendment','بدء تعديل عليها').click();}else await page.getByRole('button',{name:t('Agreement','اتفاقية'),exact:true}).click();
  const title='SYNTHETIC stable '+(amendment?'amendment':'standalone')+' after missing response';await task().getByRole('textbox',{name:t('Title','العنوان'),exact:true}).fill(title);await task().locator('button[data-tone=main]:visible').click();await task().getByRole('alert').waitFor();await task().locator('[data-task-back]').click();
  await page.evaluate(()=>{const url=new URL(location.href);url.pathname+='/legal/requests';url.searchParams.delete('open');history.pushState(null,'',url);dispatchEvent(new PopStateEvent('popstate'));});await page.getByRole('searchbox').waitFor();await page.goBack();
  if(amendment){await button('Resume the previous task','متابعة المهمة السابقة').click();if(await button('Start an amendment','بدء تعديل عليها').count())throw new Error(label+': stale amendment action remains instead of pending intent');}else await page.getByRole('button',{name:t('Agreement','اتفاقية'),exact:true}).click();
  const input=task().getByRole('textbox',{name:t('Title','العنوان'),exact:true});await input.waitFor();if(await input.inputValue()!==title||!await input.isDisabled())throw new Error(label+': original create title/key intent not frozen across unmount');
  await button('Try again','إعادة المحاولة').click();await task().getByRole('heading',{name:title,exact:true}).waitFor();const writes=await calls();if(writes.length!==2||JSON.stringify(writes[0].args)!==JSON.stringify(writes[1].args)||!writes[0].args[3]?.startsWith(amendment?'legal-amendment-':'legal-agreement-'))throw new Error(label+': new key/body or duplicate created record');await task().locator('[data-task-back]').click();const row=page.getByRole('button',{name:t('Open '+title,'فتح '+title),exact:true});await row.waitFor();await page.waitForTimeout(100);if(!await row.evaluate(n=>n===document.activeElement))throw new Error(label+': recovered new record Back does not focus actual new row');console.log('ok '+label+' '+(amendment?'amendment':'standalone')+': SAME key/body, original fields, single actual new record, new-row return focus');
 }
 await open(page,origin,width,'?screen=agreements&lang='+lang+'&fail=agreement-own-external-evidence');await page.getByRole('button',{name:t('Open SYNTHETIC signing-ready agreement','فتح SYNTHETIC signing-ready agreement'),exact:true}).click();await task().getByText(t('You recorded one of its decisions, or the outside evidence behind one, so another signatory decides.','سجّلتَ أحد قراراتها أو الإثبات الخارجي لأحدها، فيقرّر مفوّض آخر.'),{exact:true}).waitFor();if(await button('Accept for signing','قبول التوقيع').count())throw new Error(label+': own outside handoff evidence has a signing exception');await checkBasics(page,label+'-own-external-evidence',width,1);console.log('ok '+label+' outside evidence recorded by self cannot authorize own signing');
}

async function checkLegalFileChooser(page,origin,width,lang){
 const t=(en,ar)=>lang==='ar'?ar:en;await open(page,origin,width,'?screen=agreements&lang='+lang);await page.getByRole('button',{name:t('Open SYNTHETIC review agreement','فتح SYNTHETIC review agreement'),exact:true}).click();const task=page.locator('[data-task-page]:visible');await task.getByRole('button',{name:t('New version','نسخة جديدة'),exact:true}).click();const input=task.getByRole('group',{name:t('Version file','ملف النسخة'),exact:true}).locator('input[type=file]').last();const accept=await input.getAttribute('accept');if(accept&&accept!=='*/*')throw new Error('LEGAL-FILE-CHOOSER-PARITY-1 original all-file Legal chooser now hides editable Word/text files: '+accept);if(await page.evaluate(()=>window.legalDepthCalls.some(c=>['upload','addVersion'].includes(c.name))))throw new Error('Choosing a file type check started a write');console.log('ok legal-file-chooser-'+width+'-'+lang+': original all-file Legal picker preserved; camera/gallery stay separate; no upload or write');
}

async function checkLegalToday(page,origin,width,lang){
 const t=(en,ar)=>lang==='ar'?ar:en,label='legal-today-'+width+'-'+lang;
 await open(page,origin,width,'?screen=today&lang='+lang+'&fail=today-duplicate');
 const assigned=()=>page.getByRole('region',{name:t('Requests given to me','طلبات أُسندت إليّ'),exact:true});
 await assigned().waitFor();await checkBasics(page,label,width,1);
 await page.evaluate(()=>{window.legalTodayFocusTrace=[];document.addEventListener('focusin',e=>window.legalTodayFocusTrace.push({tag:e.target.tagName,label:e.target.getAttribute('aria-label'),text:e.target.textContent?.slice(0,100)}));});
 const late=assigned().locator('[data-standard-row]').first();if(await late.getAttribute('data-standard-row')!=='r2')throw new Error(label+': late request not first');
 await late.locator('button.standard-data-list__row-open,button.standard-data-list__card-open').click();
 await page.locator('.standard-page-top h1').filter({hasText:'LR-0013'}).waitFor();
 await page.getByRole('button',{name:t('Today','اليوم'),exact:true}).click();await assigned().waitFor();await page.waitForTimeout(150);
 const actual=await page.evaluate(()=>document.activeElement?.closest('section[aria-labelledby]')?.querySelector('h2')?.textContent);
 if(actual!==t('Requests given to me','طلبات أُسندت إليّ'))throw new Error('LEGAL-TODAY-DUPLICATE-RETURN-1 returned to '+actual+' rather than the actual assigned-queue opener '+JSON.stringify(await page.evaluate(()=>({trace:window.legalTodayFocusTrace,active:document.activeElement?.outerHTML?.slice(0,300)}))));
 const reviewing=page.getByRole('region',{name:t('Agreements I review','اتفاقيات أراجعها'),exact:true});
 await reviewing.locator('[data-standard-row="a-review"]').locator('button').first().click();await page.locator('[data-task-page]:visible').getByRole('heading',{name:'SYNTHETIC review agreement',exact:true}).waitFor();
 await page.locator('[data-task-page]:visible [data-task-back]').click();
 await page.getByRole('heading',{name:t('Today','اليوم'),exact:true}).waitFor({timeout:5000});
 await page.waitForFunction(()=>document.activeElement?.closest('[data-standard-row]')?.getAttribute('data-standard-row')==='a-review',{},{timeout:2500});
 console.log('ok '+label+': duplicate request context, actual agreement destination and Today return');
}
async function checkLegalTodayDepth(page,origin,width,lang){
 const t=(en,ar)=>lang==='ar'?ar:en,label='legal-today-depth-'+width+'-'+lang;
 await open(page,origin,width,'?screen=today&lang='+lang+'&fail=today-many');
 const copies=()=>page.getByRole('region',{name:t('Signed copies waiting to be checked','نسخ موقّعة بانتظار التحقق'),exact:true});
 await copies().waitFor();await checkBasics(page,label,width,1);
 if(await copies().locator('[data-standard-row]').count()!==50)throw new Error(label+': initial copy window');
 if(await copies().locator('[data-standard-row]').count()<62)await showMore(copies().getByRole('button',{name:t('Show more','عرض المزيد'),exact:true}));
 if(await copies().locator('[data-standard-row]').count()!==62)throw new Error(label+': uncapped copies lost');
 await copies().locator('[data-standard-row="today-copy-60"] button').first().click();await page.locator('[data-task-page]:visible').getByRole('heading',{name:'SYNTHETIC waiting-copy agreement',exact:true}).waitFor();
 await page.locator('[data-task-page]:visible [data-task-back]').click();await copies().waitFor();
 await page.waitForTimeout(120);
 if(await copies().locator('[data-standard-row]').count()!==62||!await copies().locator('[data-standard-row="today-copy-60"] button').first().evaluate(n=>n===document.activeElement))throw new Error(label+': loaded copies/opener lost on return');
 const mine=page.getByRole('region',{name:t('My requests','طلباتي'),exact:true});if(await mine.locator('[data-standard-row]').count()!==20||!(await mine.textContent()).includes(t('This read shows up to 20 records','تعرض هذه القراءة حتى 20 سجلاً')))throw new Error(label+': 20 cap missing');
 const duties=page.getByRole('region',{name:t('Duties due','الالتزامات المستحقة'),exact:true});if(await duties.locator('[data-standard-row]').first().getAttribute('data-standard-row')!=='d-late')throw new Error(label+': late duty not first');
 await duties.locator('[data-standard-row="d-late"] button').first().click();await page.locator('[data-task-page]:visible').waitFor();await page.locator('[data-task-page]:visible [data-task-back]').click();await duties.waitFor();
 for(const status of ['empty','failed','loading','no-access']){await open(page,origin,width,'?screen=today&lang='+lang+'&status='+status);await checkBasics(page,label+'-'+status,width,status==='empty'?1:0);if(status!=='empty'&&await page.locator('[data-standard-row]').count())throw new Error(label+': stale rows in '+status);}
 await open(page,origin,width,'?screen=today&lang='+lang+'&fail=today-off');await page.getByText(t('Legal is switched off. You can read what your permissions allow; new actions are unavailable.','الشؤون القانونية متوقفة. يمكنك قراءة ما تسمح به صلاحياتك؛ الإجراءات الجديدة غير متاحة.'),{exact:true}).waitFor();await checkBasics(page,label+'-off',width,0);
 if(await page.evaluate(()=>window.legalDepthCalls.some(c=>!['today','requests','agreements','agreement','obligations','request'].includes(c.name))))throw new Error(label+': read-only Today started a command');
 console.log('ok '+label+': all returned62 copies/loaded return, 20/50 windows, real duty link, five states, switched-off read only');
}

async function checkLegalHrTerms(page,origin,width,lang){
 const t=(en,ar)=>lang==='ar'?ar:en,label='legal-hr-parent-'+width+'-'+lang;
 await open(page,origin,width,'?screen=agreements&open=a-review&lang='+lang+'&fail=hr-context');
 const task=page.locator('[data-task-page]:visible');await task.getByRole('heading',{name:'SYNTHETIC review agreement',exact:true}).waitFor();
 if(await page.evaluate(()=>window.legalDepthCalls.some(c=>c.name==='hrTerms')))throw new Error(label+': HR read before explicit Show');
 await task.getByRole('button',{name:t('Show the terms','عرض الشروط'),exact:true}).click();await task.getByText('SYNTHETIC private HR terms hr-a-review revision 1',{exact:true}).waitFor();
 await page.evaluate(()=>window.legalDepthBumpHrContext('a-review'));await task.getByRole('button',{name:t('Refresh','تحديث'),exact:true}).click();
 await page.waitForFunction(()=>window.legalDepthCalls.filter(c=>c.name==='agreement'&&c.args[0]==='a-review').length>=2);await page.waitForTimeout(100);
 if(await task.getByText('SYNTHETIC private HR terms hr-a-review revision 1',{exact:true}).count())throw new Error('LEGAL-HR-KNOWN-CONTEXT-1 previously loaded HR text survived known answered/new-source parent revision');
 await task.getByRole('button',{name:t('Show the terms','عرض الشروط'),exact:true}).click();await task.locator('.standard-failure-banner').waitFor();if(await task.getByText(/SYNTHETIC private HR terms/).count())throw new Error(label+': refused HR read retained terms');
 console.log('ok '+label+': no eager HR read; actual Agreement context change clears prior terms and reader still decides closed access');
}
async function checkLegalHrTermsDepth(page,origin,width,lang){
 const t=(en,ar)=>lang==='ar'?ar:en,label='legal-hr-depth-'+width+'-'+lang;
 for(const screen of ['agreements','requests']){
  const id=screen==='agreements'?'a-review':'r2',query='?screen='+screen+'&open='+id+'&lang='+lang;
  const body=()=>screen==='agreements'?page.locator('[data-task-page]:visible'):page.locator('.legal-screen').filter({has:page.locator('.standard-page-top h1').filter({hasText:'LR-0013'})});
  const panel=()=>body().locator('section.legal-card').filter({has:page.getByRole('heading',{name:t('The terms under review (from HR)','الشروط قيد المراجعة (من الموارد البشرية)'),exact:true})});
  const show=()=>panel().getByRole('button',{name:t('Show the terms','عرض الشروط'),exact:true});
  const text='SYNTHETIC private HR terms hr-'+id+' revision 1';
  await open(page,origin,width,query+'&fail=hr-context');await show().waitFor();if(await page.evaluate(()=>window.legalDepthCalls.some(c=>c.name==='hrTerms')))throw new Error(label+': eager terms '+screen);
  await page.evaluate(()=>window.legalDepthHoldHr());await show().click();await page.waitForFunction(()=>window.legalDepthCalls.some(c=>c.name==='hrTerms'));
  await page.evaluate(id=>window.legalDepthBumpHrContext(id),id);await body().getByRole('button',{name:t('Refresh','تحديث'),exact:true}).click();await show().waitFor();
  await page.evaluate(()=>window.legalDepthReleaseHr());await page.waitForTimeout(100);if(await body().getByText(text,{exact:true}).count())throw new Error(label+': old pending HR reply leaked into new context '+screen);
  if(await page.evaluate(()=>window.legalDepthCalls.filter(c=>c.name==='hrTerms').length)!==1)throw new Error(label+': context refresh silently reads HR again '+screen);
  await open(page,origin,width,query+'&fail=hr-context');await show().click();await body().getByText(text,{exact:true}).waitFor();await page.evaluate(()=>window.legalDepthFailHr());await panel().getByRole('button',{name:t('Refresh the terms','تحديث الشروط'),exact:true}).click();
  await panel().getByText(t('These are the last-read terms; refreshing failed. Try again.','هذه آخر قراءة للشروط؛ تعذّر تحديثها. أعد المحاولة.'),{exact:true}).waitFor();if(!await body().getByText(text,{exact:true}).count())throw new Error(label+': transport read lost prior confirmed HR text '+screen);
  await open(page,origin,width,query+'&fail=hr-context');await show().click();await body().getByText(text,{exact:true}).waitFor();await page.evaluate(()=>window.legalDepthDenyHr());await panel().getByRole('button',{name:t('Refresh the terms','تحديث الشروط'),exact:true}).click();await panel().locator('.standard-failure-banner').waitFor();if(await body().getByText(text,{exact:true}).count())throw new Error(label+': known denied HR text still shown '+screen);
  await open(page,origin,width,query+'&fail=hr-manager-closed');await show().click();await body().getByText(text,{exact:true}).waitFor();await checkBasics(page,label+'-'+screen+'-owner-closed',width,1);
  const storage=await page.evaluate(()=>JSON.stringify([Object.entries(localStorage),Object.entries(sessionStorage)]));if(storage.includes('SYNTHETIC private HR terms'))throw new Error(label+': HR terms persisted on device');
 }
 console.log('ok '+label+': actual Request+Agreement parents, held old read fenced, transport caption, denied text retired, existing owner closed-case exception, no device HR cache');
}

async function checkLegalRequestNoteRecovery(page,origin,width,lang){
 const t=(en,ar)=>lang==='ar'?ar:en,label='legal-request-note-'+width+'-'+lang;
 await open(page,origin,width,'?screen=requests&open=r2&lang='+lang+'&fail=request-lost-note');
 await page.getByRole('button',{name:t('Private note','ملاحظة خاصة'),exact:true}).click();
 const surface=page.locator('[data-task-page]:visible,[role=dialog]:visible');
 await surface.getByRole('textbox').fill('SYNTHETIC unknown request private note');
 const save=surface.getByRole('button',{name:t('Save the note','حفظ الملاحظة'),exact:true});
 if(await save.count())await save.click();else await surface.locator('button[data-tone=main]').click();
 await surface.locator('.standard-failure-banner').waitFor();await surface.getByRole('button',{name:t('Try again','إعادة المحاولة'),exact:true}).click();
 await page.waitForTimeout(250);
 const writes=await page.evaluate(()=>window.legalDepthCalls.filter(c=>c.name==='addNote'));
 if(writes.length!==1)throw new Error('LEGAL-REQUEST-NOTE-REPLAY-1 lost non-idempotent note was appended '+writes.length+' times');
 await page.getByText('SYNTHETIC unknown request private note',{exact:true}).waitFor();console.log('ok '+label+': unknown note checks canonical record without duplicate append');
}
async function checkLegalRequestCreateRecovery(page,origin,width,lang){
 const t=(en,ar)=>lang==='ar'?ar:en,label='legal-request-create-'+width+'-'+lang;
 await open(page,origin,width,'?screen=requests&lang='+lang+'&fail=request-lost-create');await page.getByRole('button',{name:t('New request','طلب جديد'),exact:true}).click();
 const dialog=()=>page.getByRole('dialog',{name:t('New request','طلب جديد'),exact:true});
 await dialog().getByRole('textbox',{name:t('Subject','العنوان'),exact:true}).fill('SYNTHETIC retained request create');
 await dialog().getByRole('textbox',{name:t('What should Legal look at?','ما الذي تريد من الشؤون القانونية النظر فيه؟'),exact:true}).fill('SYNTHETIC original legal question');
 await dialog().getByRole('button',{name:t('Send to Legal','إرسال للشؤون القانونية'),exact:true}).click();await dialog().locator('.standard-failure-banner').waitFor();
 await dialog().getByRole('button',{name:t('Back','تراجع'),exact:true}).click();await page.getByRole('button',{name:t('New request','طلب جديد'),exact:true}).click();
 const box=dialog().getByRole('textbox',{name:t('Subject','العنوان'),exact:true});await box.waitFor();
 const retry=dialog().getByRole('button',{name:t('Try again','إعادة المحاولة'),exact:true});
 if(await retry.count())await retry.click();else await dialog().getByRole('button',{name:t('Send to Legal','إرسال للشؤون القانونية'),exact:true}).click();
 await page.waitForFunction(()=>window.legalDepthCalls.filter(c=>c.name==='submitRequest').length>=2);
 const writes=await page.evaluate(()=>window.legalDepthCalls.filter(c=>c.name==='submitRequest'));if(writes.length!==2||JSON.stringify(writes[0].args)!==JSON.stringify(writes[1].args))throw new Error('LEGAL-REQUEST-CREATE-KEY-1 closing/reopening unknown create changed original key/body');
 await page.locator('.standard-page-top h1').filter({hasText:'SYNTHETIC retained request create'}).waitFor();console.log('ok '+label+': SAME creation key/body after unknown reply and close/reopen, actual request opened');
}
async function checkLegalRequestFiles(page,origin,width,lang){
 const t=(en,ar)=>lang==='ar'?ar:en,label='legal-request-files-'+width+'-'+lang,dialog=()=>page.getByRole('dialog',{name:t('New request','طلب جديد'),exact:true}),task=()=>page.locator('[data-task-page]:visible');
 const calls=name=>page.evaluate(name=>window.legalDepthCalls.filter(c=>c.name===name),name);
 const start=async fail=>{await open(page,origin,width,'?screen=requests&lang='+lang+'&fail='+fail);await page.getByRole('button',{name:t('New request','طلب جديد'),exact:true}).click();await dialog().getByRole('textbox',{name:t('Subject','العنوان'),exact:true}).fill('SYNTHETIC request with selected file');await dialog().getByRole('textbox',{name:t('What should Legal look at?','ما الذي تريد من الشؤون القانونية النظر فيه؟'),exact:true}).fill('SYNTHETIC original request question');};
 const choose=async surface=>surface.locator('input[type=file]').last().setInputFiles({name:'SYNTHETIC-request-original.docx',mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',buffer:Buffer.from('SYNTHETIC editable document')});
 await start('request-pending-upload');await page.evaluate(()=>window.legalDepthHoldUpload());await choose(dialog());await dialog().getByRole('progressbar').waitFor();
 const send=()=>dialog().getByRole('button',{name:t('Send to Legal','إرسال للشؤون القانونية'),exact:true});if(!await send().isDisabled()||!await dialog().getByRole('button',{name:t('Back','تراجع'),exact:true}).isDisabled())throw new Error(label+': selected pending file can be omitted');
 await dialog().locator('form').evaluate(f=>{f.requestSubmit();f.requestSubmit();});if((await calls('submitRequest')).length)throw new Error(label+': Enter bypassed pending upload');
 await page.goBack();await page.getByRole('button',{name:t('New request','طلب جديد'),exact:true}).click();await dialog().getByRole('progressbar').waitFor();await page.evaluate(()=>window.legalDepthReleaseUpload());await dialog().getByRole('button',{name:'SYNTHETIC-request-original.docx',exact:true}).waitFor();
 await dialog().locator('form').evaluate(f=>{f.requestSubmit();f.requestSubmit();});await page.locator('.standard-page-top h1').filter({hasText:'SYNTHETIC request with selected file'}).waitFor();if((await calls('submitRequest')).length!==1||(await calls('attach')).length!==1||(await calls('upload')).length!==1)throw new Error(label+': held upload or double submit duplicated/omitted business steps '+JSON.stringify(await page.evaluate(()=>window.legalDepthCalls)));
 for(const fail of ['request-lost-attach','request-unknown-attach-absent','request-refused-attach']){
  await start(fail);await choose(dialog());await dialog().getByRole('button',{name:'SYNTHETIC-request-original.docx',exact:true}).waitFor();await send().click();await dialog().locator('.standard-failure-banner').waitFor();
  await dialog().getByRole('button',{name:t('Back','تراجع'),exact:true}).click();await page.getByRole('button',{name:t('New request','طلب جديد'),exact:true}).click();await dialog().getByRole('button',{name:t('Open the created request','فتح الطلب المنشأ'),exact:true}).waitFor();
  if(!await dialog().getByRole('textbox',{name:t('Subject','العنوان'),exact:true}).isDisabled())throw new Error(label+': known created request fields remain editable');
  await dialog().getByRole('button',{name:t('Try again','إعادة المحاولة'),exact:true}).click();
  if(fail==='request-unknown-attach-absent'){
   await dialog().locator('.standard-failure-banner').waitFor();if(await dialog().locator('[data-result=saved]').count())throw new Error(label+': unconfirmed attachment falsely Saved');await dialog().getByRole('button',{name:t('Open the created request','فتح الطلب المنشأ'),exact:true}).click();
  }
  await page.locator('.standard-page-top h1').filter({hasText:'SYNTHETIC request with selected file'}).waitFor();
  if((await calls('submitRequest')).length!==1||(await calls('upload')).length!==1||(await calls('attach')).length!==(fail==='request-refused-attach'?2:1))throw new Error(label+': partial receipt repeated create/upload/unknown binding '+fail);
  const files=page.getByRole('region',{name:t('Files','الملفات'),exact:true});if(fail!=='request-unknown-attach-absent')await page.getByRole('button',{name:'SYNTHETIC-request-original.docx',exact:true}).waitFor();
 }
 await open(page,origin,width,'?screen=requests&open=r2&lang='+lang+'&fail=request-lost-attach');await page.getByRole('button',{name:t('Attach a file','إرفاق ملف'),exact:true}).click();await choose(task());await task().getByRole('button',{name:'SYNTHETIC-request-original.docx',exact:true}).waitFor();await task().getByRole('button',{name:t('Attach the file','إرفاق الملف'),exact:true}).click();await task().locator('.standard-failure-banner').waitFor();await task().locator('[data-task-back]').click();await page.getByRole('button',{name:t('Attach a file','إرفاق ملف'),exact:true}).click();await task().getByRole('button',{name:t('Try again','إعادة المحاولة'),exact:true}).click();await page.locator('.standard-page-top h1').filter({hasText:'LR-0013'}).waitFor();if((await calls('upload')).length!==1||(await calls('attach')).length!==1)throw new Error(label+': working-file recovery repeated upload/bind');
 await open(page,origin,width,'?screen=requests&open=r2&lang='+lang+'&fail=request-note-denied');await page.getByRole('button',{name:t('Private note','ملاحظة خاصة'),exact:true}).click();await task().getByRole('textbox').fill('SYNTHETIC refused note');await task().getByRole('button',{name:t('Save the note','حفظ الملاحظة'),exact:true}).click();await page.getByText(t('The request could not be opened in this read; try again or return to the list.','لم يُفتح الطلب في هذه القراءة؛ أعد المحاولة أو ارجع إلى القائمة.'),{exact:true}).waitFor();if(await page.getByText('SYNTHETIC refused note',{exact:true}).count())throw new Error(label+': private prior body survived known denial');
 console.log('ok '+label+': original held upload, double-submit once, known create+file recovery, unknown binding pure read, explicit partial open, existing-file recovery, denied private body retirement');
}
async function checkLegalTodayRequestForm(page,origin,width,lang){
 const t=(en,ar)=>lang==='ar'?ar:en,label='legal-today-request-form-'+width+'-'+lang;
 await open(page,origin,width,'?screen=today&lang='+lang+'&fail=request-direct');
 const ask=()=>page.getByRole('button',{name:t('Ask Legal','اسأل الشؤون القانونية'),exact:true}),dialog=()=>page.getByRole('dialog',{name:t('New request','طلب جديد'),exact:true});
 await ask().click();await dialog().getByRole('button',{name:t('Back','تراجع'),exact:true}).click();await ask().waitFor();await ask().click();
 await dialog().getByRole('textbox',{name:t('Subject','العنوان'),exact:true}).fill('SYNTHETIC Today direct request');await dialog().getByRole('textbox',{name:t('What should Legal look at?','ما الذي تريد من الشؤون القانونية النظر فيه؟'),exact:true}).fill('SYNTHETIC Today original question');await dialog().getByRole('button',{name:t('Send to Legal','إرسال للشؤون القانونية'),exact:true}).click();await page.locator('.standard-page-top h1').filter({hasText:'SYNTHETIC Today direct request'}).waitFor();await page.getByRole('button',{name:t('Today','اليوم'),exact:true}).click();await ask().waitFor();await page.waitForFunction(()=>document.activeElement?.textContent?.trim()===(document.documentElement.lang==='ar'?'اسأل الشؤون القانونية':'Ask Legal'),{},{timeout:2500});
 console.log('ok '+label+': direct Cancel and confirmed request Back return to original Today; sent record replaces form entry');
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
    for (const width of widths()) {
      if(process.argv.includes('--legal-request-files-only')){for(const lang of ['ar','en']){await checkLegalRequestFiles(page,server.origin,width,lang);await checkLegalTodayRequestForm(page,server.origin,width,lang);}continue;}
      if(process.argv.includes('--legal-request-create-only')){for(const lang of ['ar','en'])await checkLegalRequestCreateRecovery(page,server.origin,width,lang);continue;}
      if(process.argv.includes('--legal-request-note-only')){for(const lang of ['ar','en'])await checkLegalRequestNoteRecovery(page,server.origin,width,lang);continue;}
      if(process.argv.includes('--legal-hr-terms-only')){for(const lang of ['ar','en']){await checkLegalHrTerms(page,server.origin,width,lang);await checkLegalHrTermsDepth(page,server.origin,width,lang);}continue;}
      if(process.argv.includes('--legal-today-only')){for(const lang of ['ar','en']){await checkLegalToday(page,server.origin,width,lang);await checkLegalTodayDepth(page,server.origin,width,lang);}continue;}
      if(process.argv.includes('--legal-today-return-only')){for(const lang of ['ar','en'])await checkLegalToday(page,server.origin,width,lang);continue;}
      if(process.argv.includes('--legal-file-chooser-only')){for(const lang of ['ar','en'])await checkLegalFileChooser(page,server.origin,width,lang);continue;}
      if(process.argv.includes('--agreements-create-recovery-only')){for(const lang of ['ar','en'])await checkAgreementCreateRecovery(page,server.origin,width,lang);continue;}
      if(process.argv.includes('--agreements-new-issue-receipt-only')){for(const lang of ['ar','en'])await checkAgreementCreatedReceiptIdentity(page,server.origin,width,lang);continue;}
      if(process.argv.includes('--new-return-en-desktop-only')){if(width===1366)await checkLegalNewReturn(page,server.origin,width,'en');continue;}
      if(process.argv.includes('--legal-new-return-only')){for(const lang of ['ar','en'])await checkLegalNewReturn(page,server.origin,width,lang);continue;}
      if(process.argv.includes('--agreements-access-entries-only')){for(const lang of ['ar','en'])await checkAgreementAccessEntries(page,server.origin,width,lang);continue;}
      if(process.argv.includes('--agreements-recovery-only')){for(const lang of ['ar','en'])await checkAgreementRecovery(page,server.origin,width,lang);continue;}
      if(process.argv.includes('--agreements-pending-guard-only')){for(const lang of ['ar','en'])await checkAgreementPendingGuard(page,server.origin,width,lang);continue;}
      if(process.argv.includes('--agreements-extra-only')){for(const lang of ['ar','en'])await checkAgreementLinksCreationCopies(page,server.origin,width,lang);continue;}
      if(process.argv.includes('--agreements-actions-only')){for(const lang of ['ar','en'])await checkAgreementActions(page,server.origin,width,lang);continue;}
      if(process.argv.includes('--agreements-layout-only')){for(const lang of ['ar','en'])await checkAgreementsLayout(page,server.origin,width,lang);continue;}
      if(process.argv.includes('--matters-return-only')){for(const lang of ['ar','en'])await checkMatterRecordReturn(page,server.origin,width,lang);continue;}
      if(process.argv.includes('--matters-gallery-only')){for(const lang of ['ar','en'])await matterGallery(page,server.origin,width,lang);continue;}
      if(process.argv.includes('--matters-access-only')){for(const lang of ['ar','en'])await checkMatterAccessReceipts(page,server.origin,width,lang);continue;}
      if(process.argv.includes('--matters-only')){for(const lang of ['ar','en'])await checkMatters(page,server.origin,width,lang);continue;}
      if(process.argv.includes('--matters-entries-only')){for(const lang of ['ar','en'])await checkMatterEntries(page,server.origin,width,lang);continue;}
      if(process.argv.includes('--holds-back-only')){for(const lang of ['ar','en'])await checkHoldReceiptsAndBack(page,server.origin,width,lang);continue;}
      if(process.argv.includes('--holds-only')){for(const lang of ['ar','en'])await checkHolds(page,server.origin,width,lang);continue;}
      if(process.argv.includes('--terms-gallery-only')){for(const lang of ['ar','en'])await termsGallery(page,server.origin,width,lang);continue;}
      if(process.argv.includes('--terms-only')){for(const lang of ['ar','en'])await checkTerms(page,server.origin,width,lang);continue;}
      if(process.argv.includes('--duties-upload-back-only')){for(const lang of ['ar','en'])await checkDutyUploadBack(page,server.origin,width,lang);continue;}
      if(process.argv.includes('--duties-only')){for(const lang of ['ar','en']){await checkDuties(page,server.origin,width,lang);await checkDutyUploadBack(page,server.origin,width,lang);}continue;}
      if(process.argv.includes('--file-only')){for(const lang of ['ar','en'])await checkFilePreview(page,server.origin,width,lang);continue;}
      if(process.argv.includes('--settings-only')){for(const lang of ['ar','en'])await checkSettings(page,server.origin,width,lang);continue;}
      for(const lang of langs()){await checkLegalRequestFiles(page,server.origin,width,lang);await checkLegalTodayRequestForm(page,server.origin,width,lang);await checkLegalRequestCreateRecovery(page,server.origin,width,lang);await checkLegalRequestNoteRecovery(page,server.origin,width,lang);await checkLegalHrTerms(page,server.origin,width,lang);await checkLegalHrTermsDepth(page,server.origin,width,lang);await checkLegalToday(page,server.origin,width,lang);await checkLegalTodayDepth(page,server.origin,width,lang);await checkLegalFileChooser(page,server.origin,width,lang);await checkAgreementsLayout(page,server.origin,width,lang);await checkAgreementActions(page,server.origin,width,lang);await checkAgreementLinksCreationCopies(page,server.origin,width,lang);await checkAgreementRecovery(page,server.origin,width,lang);await checkAgreementAccessEntries(page,server.origin,width,lang);await checkAgreementPendingGuard(page,server.origin,width,lang);await checkLegalNewReturn(page,server.origin,width,lang);await checkAgreementCreatedReceiptIdentity(page,server.origin,width,lang);await checkAgreementCreateRecovery(page,server.origin,width,lang);await checkMatters(page,server.origin,width,lang);await checkMatterEntries(page,server.origin,width,lang);await checkMatterAccessReceipts(page,server.origin,width,lang);await checkMatterRecordReturn(page,server.origin,width,lang);await checkHolds(page,server.origin,width,lang);await checkHoldReceiptsAndBack(page,server.origin,width,lang);await checkTerms(page,server.origin,width,lang);await checkDuties(page,server.origin,width,lang);await checkDutyUploadBack(page,server.origin,width,lang);await checkSettings(page,server.origin,width,lang);await checkFilePreview(page,server.origin,width,lang);}
      for (const lang of langs()) await checkReview(page, server.origin, width, lang);
      // These set their own language (Arabic), so they run once per width, in the Arabic part.
      const arabic = langs().includes('ar');
      if (arabic) await checkReviewRoles(page, server.origin, width);
      for (const lang of langs()) await checkRequests(page, server.origin, width, lang);
      if (arabic) {
        await checkRequesterAndFailures(page, server.origin, width);
        await checkLimits(page, server.origin, width);
        for (const screen of ['review', 'requests']) {
          for (const status of Object.keys(STATES[screen])) await checkStatus(page, server.origin, width, screen, status);
        }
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
