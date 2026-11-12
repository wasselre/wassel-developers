#!/usr/bin/env node
/*
 * Rendered check for My Work («عملي», AppMyWork) on the design standard, on sample data only.
 * Starts its own Vite on a free port bound to 127.0.0.1, opens design-standard-mywork-preview.html at 390×844 and
 * 1366×900 in Arabic and English, and checks: one main button per state, tap sizes (44 on a phone, 40 on a computer),
 * no sideways scroll, contrast, no cut-off text, no request to another origin, /api or /rest, and the key flows
 * (L6 order, counters opening their lane, kinds, search and back keeping them, the waiting-message sheet, quality
 * acknowledgement, «كل المتابعات» filters, team switch, simple view, the five states). Exits 1 on failure.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const PREVIEW = '/design-standard-mywork-preview.html';
const SOURCE = '/src/dev/screens/mywork/myWorkPreview.tsx';
const DANGER = 'rgb(142, 47, 34)';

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
  throw new Error('Vite did not serve the My Work preview within 30 seconds');
}

async function open(page, origin, width, query = '') {
  await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
  await page.goto(`${origin}${PREVIEW}${query}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
}

/**
 * Waits until nothing on the page is moving: every CSS animation and transition has finished and every open sheet or
 * dialog is fully shown (opacity 1, transform none). A sheet fades and slides in over 200 ms (F6); measuring during
 * that blends its text into the backdrop and reads as low contrast on a slow machine.
 */
async function settle(page) {
  // An endless animation (a busy spinner) never finishes, so only animations with an end are waited for.
  await page.evaluate(async () => {
    const finite = document.getAnimations().filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().endTime ?? Infinity));
    await Promise.all(finite.map((animation) => animation.finished.catch(() => undefined)));
  });
  await page.waitForFunction(() => document.getAnimations()
    .every((animation) => animation.playState !== 'running' || !Number.isFinite(animation.effect?.getComputedTiming().endTime ?? Infinity))
    && [...document.querySelectorAll('.standard-overlay, .standard-overlay__surface')].every((element) => {
      const style = getComputedStyle(element);
      return style.opacity === '1' && (style.transform === 'none' || style.transform === 'matrix(1, 0, 0, 1, 0, 0)');
    }), null, { timeout: 10000 });
}

/** One main button, tap sizes, no sideways scroll, contrast and no cut-off text. */
async function checkBasics(page, label, width, expectedMain) {
  await settle(page);
  const mainCount = await page.locator('button[data-tone="main"]:visible').count();
  if (mainCount !== expectedMain) throw new Error(`${label}: one-main-button found ${mainCount}, expected ${expectedMain}`);
  const controls = await page.locator('button, a[href]').evaluateAll((elements) => elements.flatMap((element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    if (style.display === 'none' || style.visibility === 'hidden' || rect.width === 0 || rect.height === 0) return [];
    if (element.closest('.design-mywork__note')) return [];
    return [{ label: element.getAttribute('aria-label') || element.textContent?.trim().slice(0, 40) || element.tagName, width: rect.width, height: rect.height }];
  }));
  const small = controls.filter((c) => c.width < (width === 390 ? 44 : 0) || c.height < (width === 390 ? 44 : 40));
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
  const cut = await page.locator('.my-work-card').evaluateAll((cards) => cards.flatMap((card) => {
    const box = card.getBoundingClientRect();
    return [...card.querySelectorAll('.my-work-card__name, .my-work-card__phone, .my-work-card__step, .standard-status-chip, .standard-button')]
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && (element.scrollWidth > element.clientWidth + 1 || rect.left < box.left - 1 || rect.right > box.right + 1);
      })
      .map((element) => element.textContent.trim().slice(0, 40));
  }));
  if (cut.length) throw new Error(`${label}: cut-off text ${[...new Set(cut)].slice(0, 5).join(' | ')}`);
  if (await page.locator('select, input[type="date"], input[type="datetime-local"], input[type="time"]').count()) {
    throw new Error(`${label}: a browser dropdown or date box is on the screen`);
  }
  return `one-main-button (${expectedMain}), tap-size (${controls.length}), no-sideways-scroll (${overflow.page}/${overflow.viewport}), contrast (${contrast.checked})`;
}

const STATES = { loading: 0, empty: 1, failed: 0, 'no-access': 0 };

async function checkStatus(page, origin, width, status) {
  const label = `mywork-${width}-${status}`;
  await open(page, origin, width, `?status=${status}`);
  if (status === 'loading') {
    await page.locator('.standard-loading[data-shown]').waitFor({ state: 'attached' });
    if (await page.locator('.standard-loading').first().getAttribute('aria-busy') !== 'true') throw new Error(`${label}: loading is not busy`);
  } else if (status === 'empty') {
    await page.locator('.standard-state--empty').waitFor({ state: 'visible' });
    if (!(await page.locator('button[data-tone="main"]:visible').textContent()).includes('عميل جديد')) throw new Error(`${label}: the first action is not «عميل جديد»`);
  } else if (status === 'failed') {
    // UI-MW-2: no follow-ups data is an account condition: the no-access state with the old sentence and who gives
    // access, never a retry that cannot work.
    const box = page.locator('.standard-state--no-access');
    await box.waitFor({ state: 'visible' });
    const text = await box.textContent();
    if (!text.includes('بيانات المتابعات غير متاحة لهذا الحساب.') || !text.includes('يمنحك الوصول')) throw new Error(`${label}: «${text}»`);
    if (await page.getByRole('button', { name: 'إعادة المحاولة', exact: true }).count()) throw new Error(`${label}: promises a retry`);
  } else {
    await page.locator('.standard-state--no-access').waitFor({ state: 'visible' });
  }
  if (await page.locator('h1').count() !== 1) throw new Error(`${label}: expected one h1`);
  console.log(`ok ${label}: ${await checkBasics(page, label, width, STATES[status])}`);
}

async function checkReady(page, origin, width, lang) {
  const phone = width === 390;
  const label = `mywork-${width}-${lang}`;
  const ar = lang === 'ar';
  await open(page, origin, width, ar ? '' : '?lang=en');
  await page.locator('.my-work-counters').waitFor({ state: 'visible' });
  await page.locator('#my-work-messages').waitFor({ state: 'visible' });
  if (await page.locator('h1').count() !== 1) throw new Error(`${label}: expected one h1`);
  if (await page.locator('.my-work').first().getAttribute('dir') !== (ar ? 'rtl' : 'ltr')) throw new Error(`${label}: wrong direction`);
  // L6: calls, waiting messages, quality, counters, the lane; inside the lane now, late, today.
  const order = await page.evaluate(() => ['#my-work-calls', '#my-work-messages', '#my-work-quality', '.my-work-counters', '#my-work-lane-title', '#my-work-group-now', '#my-work-group-late', '#my-work-group-today']
    .map((selector) => document.querySelector(selector)?.getBoundingClientRect().top ?? -1));
  if (order.some((top) => top < 0) || order.some((top, i) => i > 0 && top < order[i - 1])) throw new Error(`${label}: L6 order is wrong: ${order.join(', ')}`);
  // L3.1: at most four counters, red only for late; the calls counter equals its list's total.
  if (await page.locator('.my-work-counter').count() > 4) throw new Error(`${label}: more than four counters`);
  const callsCount = Number(await page.locator('.my-work-counter').first().locator('.my-work-counter__number').textContent());
  const total = (await page.locator('.my-work-total').textContent()).match(/\d+/)?.[0];
  if (String(callsCount) !== total) throw new Error(`${label}: the calls counter says ${callsCount}, its list ${total}`);
  if (await page.locator('.my-work-counter__late').first().evaluate((e) => getComputedStyle(e).color) !== DANGER) throw new Error(`${label}: the late line is not red`);
  const lateCard = page.locator('#my-work-group-late ~ ul .my-work-card').first();
  if (await lateCard.evaluate((e) => getComputedStyle(e).borderInlineStartColor) !== DANGER) throw new Error(`${label}: the late card has no red edge`);
  if (!/(متأخرة|late)/.test(await lateCard.locator('.standard-status-chip--danger').first().textContent())) throw new Error(`${label}: late is not said in words`);
  // The main button is the first card's action.
  const first = await page.locator('button[data-tone="main"]').first().evaluate((e) => e.closest('section')?.id || e.closest('section')?.getAttribute('aria-labelledby'));
  if (first !== 'my-work-calls') throw new Error(`${label}: the main button is in ${first}, not on the first call`);
  // BW-1: the first call already happened (the client called), so its one action records the result.
  if (!/(سجّل النتيجة|Record the result)/.test(await page.locator('button[data-tone="main"]').first().textContent())) throw new Error(`${label}: the first call's main action is not «سجّل النتيجة»`);
  // BW-2: the «متأخرة» header counts the whole group, as the counter's late line does.
  const lateHeader = (await page.locator('#my-work-group-late').textContent()).match(/\d+/)?.[0];
  const lateLine = (await page.locator('.my-work-counter__late').first().textContent()).match(/\d+/)?.[0];
  if (lateHeader !== lateLine) throw new Error(`${label}: the late header says ${lateHeader}, the counter ${lateLine}`);
  const number = await page.locator('.my-work-card__phone').first().textContent();
  if (!/^05\d \d{3} \d{4}$/.test(number)) throw new Error(`${label}: a phone reads ${number}`);
  if (/[٠-٩۰-۹]/.test(await page.locator('body').textContent())) throw new Error(`${label}: Arabic-Indic digits on screen`);
  const basics = await checkBasics(page, label, width, 1);

  if (!ar) {
    for (const text of ['My Work', 'Calls', 'Messages waiting for a reply', 'Call tasks', 'Corrections from your quality reviews']) {
      if (!(await page.locator('body').textContent()).includes(text)) throw new Error(`${label}: English is missing «${text}»`);
    }
    console.log(`ok ${label}: English, LTR, ${basics}`);
    return;
  }

  // F5: the WhatsApp counter opens its lane; a search and a kind stay in the URL; back from a task keeps them.
  await page.locator('.my-work-counter').nth(1).click();
  if (!(await page.locator('#my-work-lane-title').textContent()).includes('رسائل واتساب')) throw new Error(`${label}: the WhatsApp counter did not open its lane`);
  await page.locator('#my-work-group-waiting').waitFor({ state: 'visible' });
  await page.locator('.my-work-counter').first().click();
  await page.locator('.my-work-chips').getByRole('button').nth(1).click();
  const kind = await page.waitForFunction(() => new URLSearchParams(window.location.search).get('work-x-kind')).then((h) => h.jsonValue());
  await page.getByRole('searchbox', { name: 'بحث في العمل', exact: true }).fill('عميل تجريبي');
  await page.waitForFunction(() => new URLSearchParams(window.location.search).get('work-q') === 'عميل تجريبي');
  const name = page.locator('#my-work-lane .my-work-card__name').first();
  await name.click();
  await page.locator('#destination-title').waitFor({ state: 'visible' });
  const returnTo = await page.locator('[data-return-to]').getAttribute('data-return-to');
  if (!returnTo.includes('work-q=') || !returnTo.includes(`work-x-kind=${kind}`)) throw new Error(`${label}: the task's return address lost the list: ${returnTo}`);
  await page.getByRole('button', { name: 'رجوع إلى عملي', exact: true }).click();
  await page.locator('.my-work-counters').waitFor({ state: 'visible' });
  if (await page.getByRole('searchbox', { name: 'بحث في العمل', exact: true }).inputValue() !== 'عميل تجريبي') throw new Error(`${label}: back lost the search`);
  if (await page.locator('.my-work-chips [aria-pressed="true"]').first().textContent() === (await page.locator('.my-work-chips button').first().textContent())) throw new Error(`${label}: back lost the kind`);
  await page.getByRole('button', { name: 'مسح البحث', exact: true }).click();

  // The waiting-message sheet: «لا يحتاج رداً» asks for a reason, then the message leaves the list.
  const messages = page.locator('section[aria-labelledby="my-work-messages"] .my-work-card');
  const before = await messages.count();
  await messages.first().getByRole('button', { name: 'لا يحتاج رداً', exact: true }).click();
  const sheet = page.getByRole('dialog');
  await sheet.waitFor({ state: 'visible' });
  // P1.2: the sheet has its own one main button, beside the page's own (under the dimmed backdrop).
  if (await sheet.locator('button[data-tone="main"]').count() !== 1) throw new Error(`${label}: the sheet has no single main button`);
  await checkBasics(page, `${label}-sheet`, width, 2);
  await sheet.getByRole('button', { name: 'حفظ', exact: true }).click();
  await sheet.getByRole('alert').waitFor({ state: 'visible' });
  await sheet.getByRole('radio').first().click();
  await sheet.getByRole('button', { name: 'حفظ', exact: true }).click();
  await sheet.waitFor({ state: 'detached' });
  await page.waitForFunction((n) => document.querySelectorAll('section[aria-labelledby="my-work-messages"] .my-work-card').length === n - 1, before);

  // Quality: «اطلعت عليها» records it and the section goes.
  await page.getByRole('button', { name: 'اطلعت عليها', exact: true }).click();
  await page.locator('#my-work-quality').waitFor({ state: 'detached' });

  // «كل المتابعات»: a filter from the sheet becomes a removable chip.
  await page.locator('.my-work-counter').nth(3).click();
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  if (phone ? !await page.locator('.standard-data-list__card').count() : !await page.locator('.standard-data-list__table').count()) throw new Error(`${label}: the list is not ${phone ? 'cards' : 'a table'}`);
  await page.getByRole('button', { name: 'المزيد من التصفية', exact: true }).click();
  const filters = page.getByRole('dialog', { name: 'المزيد من التصفية', exact: true });
  await filters.waitFor({ state: 'visible' });
  await filters.getByRole('radio', { name: 'مكتملة', exact: true }).click();
  await filters.getByRole('button', { name: /^عرض النتائج \(\d+\)$/ }).click();
  await filters.waitFor({ state: 'detached' });
  if (new URL(page.url()).searchParams.get('work-x-status') !== 'completed') throw new Error(`${label}: the status filter is not in the URL`);
  await page.getByRole('button', { name: 'إزالة تصفية الحالة: مكتملة', exact: true }).click();
  await page.waitForFunction(() => !new URLSearchParams(window.location.search).get('work-x-status'));
  await checkBasics(page, `${label}-all`, width, 1);
  console.log(`ok ${label}: L6 order (calls, messages, quality, counters, lane: now, late, today), counters match their list with red late lines, red late edge and words, main on the first call, 050 000 1234 phones, ${basics}; counters open lanes, kind and search in the URL and kept by back (F5), no-reply sheet with its error then saved, quality acknowledged, all follow-ups ${phone ? 'cards' : 'table'} with a removable filter chip`);
}

/** BW-3 / RV-MW-1 and RV-MW-2: a refused save says why and the closed message leaves; a board failure is not "empty". */
async function checkFailures(page, origin, width) {
  const label = `mywork-${width}-failures`;
  await open(page, origin, width, '?fail=save');
  const messages = page.locator('section[aria-labelledby="my-work-messages"] .my-work-card');
  await messages.first().waitFor({ state: 'visible' });
  const before = await messages.count();
  await messages.first().getByRole('button', { name: 'لا يحتاج رداً', exact: true }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('radio').first().click();
  await sheet.getByRole('button', { name: 'حفظ', exact: true }).click();
  await sheet.locator('.standard-failure-banner').waitFor({ state: 'visible' });
  if (!(await sheet.getByTestId('save-failure-detail').textContent()).includes('already answered')) throw new Error(`${label}: the server's reason is not shown`);
  await page.waitForFunction((n) => document.querySelectorAll('section[aria-labelledby="my-work-messages"] .my-work-card').length === n - 1, before);
  await sheet.getByRole('button', { name: 'إغلاق', exact: true }).first().click();
  await open(page, origin, width, '?status=empty&fail=board');
  await page.locator('.standard-failure-banner').waitFor({ state: 'visible' });
  if (await page.locator('.standard-screen-state').getAttribute('data-status') !== 'ready') throw new Error(`${label}: a board failure shows as empty`);
  console.log(`ok ${label}: a refused save shows the reason and the closed message leaves; a board failure shows its banner, not the empty state`);
}

async function checkRoles(page, origin, width) {
  const label = `mywork-${width}-roles`;
  await open(page, origin, width, '?role=manager');
  await page.locator('.my-work-counters').waitFor({ state: 'visible' });
  const team = page.getByRole('button', { name: 'الفريق', exact: true });
  if (!await team.count()) throw new Error(`${label}: the manager has no team switch`);
  if ((await page.locator('body').textContent()).includes('عميل تجريبي لدى زميل')) throw new Error(`${label}: team work shows before the switch`);
  await team.click();
  await page.getByText('عميل تجريبي لدى زميل').first().waitFor({ state: 'visible' });
  await checkBasics(page, `${label}-team`, width, 1);
  await open(page, origin, width, '?mode=simple');
  await page.locator('.my-work-counters').waitFor({ state: 'visible' });
  if (await page.getByRole('button', { name: 'الفريق', exact: true }).count() || await page.getByRole('button', { name: 'عميل جديد', exact: true }).count()) {
    throw new Error(`${label}: the simple view shows the team switch or «عميل جديد»`);
  }
  await checkBasics(page, `${label}-simple`, width, 1);
  console.log(`ok ${label}: the manager's team switch shows a colleague's work; the simple view has no team switch and no «عميل جديد»`);
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED My Work rendered checks: no installed Chromium or Edge browser found';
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
    // Reduced motion for the whole context, and checkBasics still waits for every animation to finish (settle).
    const context = await browser.newContext({ reducedMotion: 'reduce' });
    const page = await context.newPage();
    // DESIGN_CPU_THROTTLE=6 slows the CPU as a slow CI machine would (Chromium only), to prove the waits hold.
    const throttle = Number(process.env.DESIGN_CPU_THROTTLE);
    if (Number.isFinite(throttle) && throttle > 1) {
      const cdp = await context.newCDPSession(page);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle });
      console.log(`CPU throttled ${throttle}x`);
    }
    const outside = [];
    page.on('request', (request) => {
      const target = new URL(request.url());
      if (!['http:', 'https:'].includes(target.protocol)) return;
      if (target.origin !== server.origin || target.pathname.startsWith('/api/') || target.pathname.startsWith('/rest/')) outside.push(request.url());
    });
    for (const width of [390, 1366]) {
      for (const lang of ['ar', 'en']) await checkReady(page, server.origin, width, lang);
      await checkRoles(page, server.origin, width);
      await checkFailures(page, server.origin, width);
      for (const status of Object.keys(STATES)) await checkStatus(page, server.origin, width, status);
    }
    if (outside.length) throw new Error(`requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
    console.log('ok mywork preview: no request to another origin, /api or /rest');
    console.log('My Work rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(`FAIL My Work rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
