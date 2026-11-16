#!/usr/bin/env node
/*
 * Rendered check for the Marketing screens the design review flagged, on sample data only (marketing-preview.html).
 * Starts its own Vite on a free port bound to 127.0.0.1 and checks, in Arabic and English:
 *   - Paid ads (/m/campaigns) at 390×844, 350×844 (40 px of slack for wider fonts) and 1366×900: the page never
 *     scrolls sideways and nothing is drawn past the screen, with Meta's numbers and with the notices; every header
 *     action and every tab sits inside its own row (A4, F7); the three notices and the tab track are earth on sand,
 *     nothing lilac (B1.3, B1.8);
 *   - the content list's dates are the Riyadh day written "الأحد 1 نوفمبر" in Latin digits (B6.1, B6.3);
 *   - Social › Accounts shows all six platforms in order, each with its route chip, without naming the partner
 *     service, and offers Connections where that is the fix;
 *   - the schedule pop-up's disabled «جدولة النشر التلقائي» has its reason written under it and tied to it (P1.5, W7);
 *   - Social › Post results refreshes synthetic automatic-publishing and Meta numbers through one action and shows
 *     their combined note, source and Riyadh as-of time in Latin digits; the workspace preview opens that same real
 *     screen with only performance.view.
 * Requests to any other origin are refused, so nothing leaves the machine. Exits 1 on failure.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const PREVIEW = '/marketing-preview.html';
const SOURCE = '/src/dev/marketingPreview.tsx';
const SAND = 'rgb(232, 217, 192)';
const EARTH = 'rgb(107, 66, 38)';
const PLATFORMS = ['instagram', 'facebook', 'tiktok', 'snapchat', 'linkedin', 'x'];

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
  throw new Error('Vite did not serve the Marketing preview within 30 seconds');
}

async function open(page, origin, width, lang, query, hash) {
  await page.setViewportSize({ width, height: width >= 768 ? 900 : 844 });
  await page.goto(`${origin}${PREVIEW}${query}#${hash}`, { waitUntil: 'networkidle' });
  if (lang === 'en') await page.getByRole('button', { name: 'English', exact: true }).click();
  await page.evaluate(() => document.fonts.ready);
}

async function noSidewaysScroll(page, label) {
  const overflow = await page.evaluate(() => ({ page: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), viewport: window.innerWidth }));
  if (overflow.page > overflow.viewport) throw new Error(`${label}: the page scrolls sideways ${overflow.page} > ${overflow.viewport}`);
  return `${overflow.page}/${overflow.viewport}`;
}

/** Anything drawn past the screen's edge, except inside a box that scrolls or clips on its own (a wide table, P10.3). */
async function nothingClipped(page, label) {
  const clipped = await page.evaluate(() => {
    const vw = window.innerWidth;
    const scrollsItself = (element) => {
      for (let e = element.parentElement; e && e !== document.body; e = e.parentElement) {
        if (['auto', 'scroll', 'hidden', 'clip'].includes(getComputedStyle(e).overflowX)) return true;
      }
      return false;
    };
    return [...document.querySelectorAll('#root *')].flatMap((element) => {
      if (element.closest('[data-testid="preview-bar"]')) return [];
      const box = element.getBoundingClientRect();
      if (!box.width || !box.height || (box.left >= -1 && box.right <= vw + 1) || scrollsItself(element)) return [];
      return [`${element.tagName.toLowerCase()}.${String(element.className).split(' ')[0]} ${Math.round(box.left)}..${Math.round(box.right)}`];
    });
  });
  if (clipped.length) throw new Error(`${label}: drawn past the screen: ${clipped.slice(0, 6).join(' | ')}`);
}

async function checkPaidAds(page, origin, width, lang) {
  const label = `marketing-campaigns-${width}-${lang}`;
  // With Meta's numbers (the counters at full length), then with Meta not set up so the three notices show.
  await open(page, origin, width, lang, '', '/m/campaigns');
  await page.locator('.app-kpis').waitFor({ state: 'visible' });
  await settle(page, `${label}-numbers`);
  await noSidewaysScroll(page, `${label}-numbers`);
  await nothingClipped(page, `${label}-numbers`);
  await open(page, origin, width, lang, '?notices=1&coverage=partial', '/m/campaigns');
  await page.locator('.pa-bar [role="tab"]').first().waitFor({ state: 'visible' });
  await page.locator('.app-notice').nth(2).waitFor({ state: 'visible' });
  await settle(page, label);
  const scroll = await noSidewaysScroll(page, label);
  await nothingClipped(page, label);
  const outside = await page.evaluate(() => {
    const vw = window.innerWidth;
    const rows = [['.app-section-head', '.app-section-head .app-actions > *'], ['.pa-bar', '.pa-bar [role="tab"]']];
    const out = [];
    for (const [rowSelector, itemSelector] of rows) {
      const row = document.querySelector(rowSelector)?.getBoundingClientRect();
      for (const item of document.querySelectorAll(itemSelector)) {
        const box = item.getBoundingClientRect();
        if (!row || box.left < Math.max(0, row.left) - 1 || box.right > Math.min(vw, row.right) + 1) {
          out.push(`${item.textContent.trim().slice(0, 24)} ${Math.round(box.left)}..${Math.round(box.right)}`);
        }
      }
    }
    return out;
  });
  if (outside.length) throw new Error(`${label}: clipped header action or tab: ${outside.join(' | ')}`);
  const tabs = await page.locator('.pa-bar [role="tab"]').count();
  if (tabs < 5) throw new Error(`${label}: expected the five tabs, found ${tabs}`);
  const notices = await page.locator('.app-notice').evaluateAll((elements) => elements.map((e) => {
    const style = getComputedStyle(e);
    return { background: style.backgroundColor, color: style.color, size: parseFloat(style.fontSize), text: e.textContent.trim().slice(0, 30) };
  }));
  if (notices.length !== 3) throw new Error(`${label}: expected the three notices, found ${notices.length}`);
  const off = notices.filter((n) => n.background !== 'rgb(232, 217, 192)' || n.color !== 'rgb(107, 66, 38)' || n.size < 13);
  if (off.length) throw new Error(`${label}: a notice is off the B1 palette: ${JSON.stringify(off)}`);
  const raw = (await page.locator('.app-notice').allTextContents()).find((t) => /\d{4}-\d{2}-\d{2}|[٠-٩]/.test(t));
  if (raw) throw new Error(`${label}: a notice prints a raw or Arabic-Indic date: «${raw.trim()}»`);
  const track = await page.locator('.pa-bar .app-switch').evaluate((e) => getComputedStyle(e).backgroundColor);
  if (track !== SAND) throw new Error(`${label}: the tab track is ${track}, not sand`);
  console.log(`ok ${label}: no-sideways-scroll (${scroll}), nothing past the screen with or without the numbers, ${tabs} tabs and the header actions inside their rows, 3 notices earth on sand with standard dates`);
}

async function checkContentDates(page, origin, width, lang) {
  const label = `marketing-content-dates-${width}-${lang}`;
  await open(page, origin, width, lang, '', '/m/content');
  const cell = page.locator('table td span', { hasText: lang === 'ar' ? 'نوفمبر' : 'November' }).first();
  await cell.waitFor({ state: 'visible' });
  const value = (await cell.textContent()).trim();
  const expected = lang === 'ar' ? /^الأحد 1 نوفمبر( 2026)?$/ : /^Sunday 1 November( 2026)?$/;
  if (!expected.test(value)) throw new Error(`${label}: the due date reads «${value}»`);
  if (/[٠-٩۰-۹]/.test(value)) throw new Error(`${label}: Arabic-Indic digits in «${value}»`);
  console.log(`ok ${label}: «${value}»`);
}

async function checkSocialAccounts(page, origin, width, lang) {
  const label = `marketing-social-${width}-${lang}`;
  await open(page, origin, width, lang, '', '/m/social');
  await page.locator('[data-platform]').nth(5).waitFor({ state: 'visible' });
  const order = await page.locator('[data-platform]').evaluateAll((cards) => cards.map((c) => c.getAttribute('data-platform')));
  if (order.join() !== PLATFORMS.join()) throw new Error(`${label}: platforms ${order.join()}`);
  const chips = await page.locator('[data-platform] .app-status').count();
  if (chips !== 6) throw new Error(`${label}: ${chips} route chips, expected 6`);
  const text = await page.locator('main, #root').first().textContent();
  if (/bundle|bridge/i.test(text)) throw new Error(`${label}: the partner service is named`);
  const lines = await page.locator('[data-platform] .social-account__line').evaluateAll((elements) => elements.map((e) => ({ color: getComputedStyle(e).color, size: parseFloat(getComputedStyle(e).fontSize), text: e.textContent.trim().slice(0, 30) })));
  const faint = lines.filter((line) => line.color !== EARTH || line.size < 14);
  if (lines.length < 6 || faint.length) throw new Error(`${label}: route lines are not earth 14 px: ${JSON.stringify(faint.length ? faint : lines)}`);
  const connections = await page.locator('[data-platform="facebook"] a[href*="/m/connections"]').count();
  if (connections !== 1) throw new Error(`${label}: Facebook does not offer Connections`);
  const scroll = await noSidewaysScroll(page, label);
  console.log(`ok ${label}: six platforms in order with route chips and earth 14 px route lines, Connections offered for Facebook, no-sideways-scroll (${scroll})`);
}

async function checkScheduleReason(page, origin, width, lang) {
  const label = `marketing-schedule-${width}-${lang}`;
  await open(page, origin, width, lang, '', '/m/publishing');
  await page.getByRole('button', { name: lang === 'ar' ? 'جدولة منشور' : 'Schedule publication', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor({ state: 'visible' });
  const button = dialog.getByRole('button', { name: lang === 'ar' ? 'جدولة النشر التلقائي' : 'Schedule automatic publishing', exact: true });
  await button.waitFor({ state: 'visible' });
  if (!(await button.isDisabled())) throw new Error(`${label}: the schedule button is not disabled in the preview`);
  const described = await button.getAttribute('aria-describedby');
  const reason = dialog.locator(`#${described}`);
  if (!described || !(await reason.isVisible())) throw new Error(`${label}: the disabled button has no visible reason`);
  const said = (await reason.textContent()).trim();
  const expected = lang === 'ar' ? 'النشر التلقائي غير مفعّل لهذه الشركة بعد.' : 'Automatic publishing is not switched on for this company yet.';
  if (said !== expected) throw new Error(`${label}: the reason reads «${said}»`);
  const [b, r] = await Promise.all([button.boundingBox(), reason.boundingBox()]);
  if (!b || !r || r.y < b.y + b.height - 1) throw new Error(`${label}: the reason is not under the button`);
  if (r.x < -1 || r.x + r.width > width + 1) throw new Error(`${label}: the reason runs off the screen`);
  const cancel = await dialog.getByRole('button', { name: lang === 'ar' ? 'إلغاء' : 'Cancel', exact: true }).boundingBox();
  if (!cancel || cancel.height > b.height + 1) throw new Error(`${label}: Cancel stretches to ${Math.round(cancel?.height ?? 0)} px beside a ${Math.round(b.height)} px button`);
  const style = await reason.evaluate((e) => ({ color: getComputedStyle(e).color, size: parseFloat(getComputedStyle(e).fontSize) }));
  if (style.color !== EARTH || style.size < 14) throw new Error(`${label}: the reason is ${JSON.stringify(style)}`);
  console.log(`ok ${label}: disabled with «${said}» under it, tied by aria-describedby; Cancel keeps its height`);
}

async function checkPostResults(page, origin, width, lang) {
  const label = `marketing-post-results-${width}-${lang}`;
  await open(page, origin, width, lang, '', '/m/social/results');
  const refresh = page.getByRole('button', { name: lang === 'ar' ? 'تحديث الأرقام' : 'Update numbers', exact: true });
  await refresh.waitFor({ state: 'visible' });
  const table = page.locator('table');
  await table.waitFor({ state: 'visible' });
  const text = await table.textContent();
  for (const expected of ['12,400', '10,200', '35', '12:00', lang === 'ar' ? 'ميتا' : 'Meta']) {
    if (!text.includes(expected)) throw new Error(`${label}: missing «${expected}» in the post results`);
  }
  if (/[٠-٩۰-۹]/.test(text)) throw new Error(`${label}: Arabic-Indic digits in the post results`);
  await refresh.click();
  const summary = lang === 'ar' ? 'حُدّثت أرقام 1 من منشور واحد (ميتا 1، النشر التلقائي 0)' : 'Updated 1 of 1 post (Meta 1, automatic publishing 0).';
  const scope = lang === 'ar' ? 'قرأنا أحدث 1 من المنشورات التي نشرها وصل على فيسبوك وإنستغرام في آخر 30 يوماً (حتى 50)' : 'Read the newest 1 of the posts Wassel published to Facebook/Instagram in the last 30 days (up to 50)';
  const note = page.locator('.app-notice').filter({ hasText: summary });
  await note.waitFor({ state: 'visible' });
  if (!(await note.textContent()).includes(scope)) throw new Error(`${label}: the combined note omits the Meta read scope`);
  await settle(page, label);
  const scroll = await noSidewaysScroll(page, label);
  await nothingClipped(page, label);
  console.log(`ok ${label}: real results UI, one combined refresh, source and Riyadh as-of time, Latin digits, no-sideways-scroll (${scroll})`);
}

async function checkWorkspacePostResults(page, origin, lang) {
  const label = `marketing-workspace-post-results-${lang}`;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${origin}/marketing-workspace-preview.html#/m/social/results`, { waitUntil: 'networkidle' });
  if (lang === 'en') await page.getByRole('button', { name: 'English', exact: true }).click();
  await page.getByLabel('Role', { exact: true }).selectOption('postResultsOnly');
  await page.getByRole('button', { name: lang === 'ar' ? 'تحديث الأرقام' : 'Update numbers', exact: true }).waitFor({ state: 'visible' });
  await page.locator('table').waitFor({ state: 'visible' });
  await settle(page, label);
  await noSidewaysScroll(page, label);
  await nothingClipped(page, label);
  console.log(`ok ${label}: the results-only role opens the real results UI with performance.view`);
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED Marketing rendered checks: no installed Chromium or Edge browser found';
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
    const { page } = await openSteadyPage(browser);
    // The preview's pages read some services they cannot reach here; nothing leaves the machine.
    await page.route((url) => url.origin !== server.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/rest/'), (route) => route.abort());
    for (const lang of ['ar', 'en']) {
      for (const width of [390, 350, 1366]) await checkPaidAds(page, server.origin, width, lang);
      for (const width of [390, 1366]) {
        await checkContentDates(page, server.origin, width, lang);
        await checkSocialAccounts(page, server.origin, width, lang);
        await checkScheduleReason(page, server.origin, width, lang);
        await checkPostResults(page, server.origin, width, lang);
      }
      await checkWorkspacePostResults(page, server.origin, lang);
    }
    console.log('Marketing rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(`FAIL Marketing rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
