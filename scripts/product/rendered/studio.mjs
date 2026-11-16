#!/usr/bin/env node
/*
 * Rendered check for Marketing › Studio's navigation, on sample data only (marketing-preview.html, the Studio inside
 * the real workspace frame). One navigation row: the frame's section strip (الطلبات / الكاتب / المصمم / البروشورات /
 * الهوية / مواد تسويقية). Under it a page has at most one tab-like row of its own, and nothing repeats the strip
 * (SPEC P6.4). Starts its own Vite on a free port bound to 127.0.0.1 and checks, in Arabic and English, at 320, 360,
 * 390 and 1366 px (DESIGN_PHONE_WIDTH adds another phone width):
 *   - every Studio page: no row of two or more links to the strip's other sections outside the strip; at most one
 *     tab-like row (a nav, tablist or pill row) under the strip; the strip marks the page's own section; the page
 *     never scrolls sideways (F7) and is drawn in the language's direction (A3);
 *   - the writer and the designer: their one sub-view switch (البطاقات | ملفات الكتابة; التصاميم | ملفات التصميم |
 *     تعلّم من تصاميمنا) with the open view marked, at least 44 px tall on a phone;
 *   - the writer's cards: the status row is standard filter chips (P8.2, P11.3) with each status's count, which
 *     filter at once and give the result count; 44 px on a phone;
 *   - a deep link to ملفات الكتابة opens it under الكاتب, and Back from a sub-view returns to the one before (F5);
 *   - the «الكاتب غير مفعّل» notice is the standard note: earth on sand (B1.3), announced as a status.
 * DESIGN_CPU_THROTTLE=<rate> slows the page (openSteadyPage). Requests to any other origin are refused, so nothing
 * leaves the machine. Exits 1 on failure.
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
const PHONE = Number(process.env.DESIGN_PHONE_WIDTH || 390);
const WIDTHS = [...new Set([320, 360, 390, PHONE, 1366])].sort((a, b) => a - b);
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const WRITER_VIEWS = { ar: ['البطاقات', 'ملفات الكتابة'], en: ['Cards', 'Writing profiles'] };
const DESIGNER_VIEWS = { ar: ['التصاميم', 'ملفات التصميم', 'تعلّم من تصاميمنا'], en: ['Designs', 'Design profiles', 'Learn from our designs'] };
const SECTION = {
  writer: { ar: 'الكاتب', en: 'Writer' },
  designer: { ar: 'المصمم', en: 'Designer' },
  brochures: { ar: 'البروشورات', en: 'Brochures' },
  brand: { ar: 'الهوية', en: 'Brand' },
};
// Every Studio page, the strip section it sits under, and its own sub-view switch when it has one.
const PAGES = [
  { hash: '/m/studio', section: 'writer', views: WRITER_VIEWS, current: 0 },
  { hash: '/m/studio/profiles', section: 'writer', views: WRITER_VIEWS, current: 1 },
  { hash: `/m/studio/cards/${uuid(80)}`, section: 'writer' },
  { hash: `/m/studio/profiles/${uuid(60)}`, section: 'writer' },
  { hash: '/m/studio/learn', section: 'writer' },
  { hash: '/m/studio/brand', section: 'brand' },
  { hash: '/m/studio/designer', section: 'designer', views: DESIGNER_VIEWS, current: 0 },
  { hash: '/m/studio/designer/profiles', section: 'designer', views: DESIGNER_VIEWS, current: 1 },
  { hash: `/m/studio/designer/profiles/${uuid(100)}`, section: 'designer' },
  { hash: '/m/studio/designer/learn', section: 'designer', views: DESIGNER_VIEWS, current: 2 },
  { hash: '/m/studio/brochures', section: 'brochures' },
];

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
  await page.locator('.mw-links').waitFor({ state: 'visible' });
  // The page's own heading or its way back: the page has drawn under the strip.
  await page.locator('.app-section-head h1, .app-section-head h2, .app-back').first().waitFor({ state: 'visible' });
}

/**
 * The navigation under the strip, read from the page: rows that repeat the strip's other sections, tab-like rows,
 * and what the strip marks as open.
 */
function readNavigation(page) {
  return page.evaluate(() => {
    const strip = document.querySelector('.mw-links');
    const path = (a) => (a.getAttribute('href') || '').replace(/^#/, '').split('?')[0];
    const shown = (e) => {
      const box = e.getBoundingClientRect();
      const style = getComputedStyle(e);
      return box.width > 0 && box.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
    };
    const describe = (e) => `${e.tagName.toLowerCase()}.${String(e.className).split(' ').filter(Boolean).join('.')} «${e.textContent.trim().replace(/\s+/g, ' ').slice(0, 60)}»`;
    const stripLinks = [...strip.querySelectorAll('a')];
    const open = stripLinks.find((a) => a.classList.contains('active') || a.getAttribute('aria-current') === 'page');
    const siblings = new Set(stripLinks.filter((a) => a !== open).map(path));
    const outside = [...document.querySelectorAll('#root *')].filter((e) => !strip.contains(e)
      && !e.closest('[data-testid="preview-bar"], .mw-bar, [role="dialog"]') && shown(e));
    // A row repeating the strip: one box holding two or more links to the strip's other sections.
    const repeats = outside.filter((e) => [...e.children].filter((c) => c.tagName === 'A' && siblings.has(path(c))).length >= 2).map(describe);
    // A tab-like row: a nav, a tablist or a row of pills, outside a form's own boxes; nested rows count once.
    const TABLIKE = 'nav, [role="tablist"], .sec-nav, .sec-pills, .dz-nav, .standard-tabs__list, .app-tabs';
    const rows = outside.filter((e) => e.matches(TABLIKE) && !e.closest('.app-fields, form, label')
      && !e.parentElement?.closest(TABLIKE)).map((e) => ({
      text: describe(e),
      links: [...e.querySelectorAll('a, button, [role="tab"]')].filter(shown).map((c) => ({
        label: c.textContent.trim().replace(/\s+/g, ' '),
        current: c.getAttribute('aria-current') === 'page' || c.getAttribute('aria-selected') === 'true',
        height: c.getBoundingClientRect().height,
      })),
    }));
    return {
      open: open ? open.textContent.trim() : null,
      repeats,
      rows,
      dir: document.documentElement.dir,
      scroll: { page: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), viewport: window.innerWidth },
    };
  });
}

async function checkPage(page, origin, width, lang, spec) {
  const label = `studio${spec.hash.replace(/\/m\/studio/, '').replace(/\//g, '-').replace(/-0{8}-[\d-]+$/, '-one') || '-writer'}-${width}-${lang}`;
  await open(page, origin, width, lang, '', spec.hash);
  await settle(page, label);
  const nav = await readNavigation(page);
  const problems = [];
  if (nav.dir !== (lang === 'ar' ? 'rtl' : 'ltr')) problems.push(`drawn ${nav.dir || 'without a direction'}`);
  if (nav.open !== SECTION[spec.section][lang]) problems.push(`the strip marks «${nav.open}», not «${SECTION[spec.section][lang]}»`);
  if (nav.repeats.length) problems.push(`a second row of links to the strip's sections: ${nav.repeats.join(' | ')}`);
  if (nav.rows.length > 1) problems.push(`${nav.rows.length} tab-like rows under the strip: ${nav.rows.map((r) => r.text).join(' | ')}`);
  if (nav.scroll.page > nav.scroll.viewport) problems.push(`the page scrolls sideways ${nav.scroll.page} > ${nav.scroll.viewport}`);
  if (spec.views) {
    const row = nav.rows[0];
    const labels = row?.links.map((l) => l.label) ?? [];
    if (labels.join(' | ') !== spec.views[lang].join(' | ')) problems.push(`the sub-views read «${labels.join(' | ')}», not «${spec.views[lang].join(' | ')}»`);
    const current = row?.links.findIndex((l) => l.current);
    if (current !== spec.current) problems.push(`the open sub-view is #${current}, not «${spec.views[lang][spec.current]}»`);
    const short = width < 768 ? (row?.links ?? []).filter((l) => l.height < 44) : [];
    if (short.length) problems.push(`sub-views under 44 px on a phone: ${short.map((l) => `${l.label} ${Math.round(l.height)}`).join(', ')}`);
  } else if (nav.rows.length && !spec.hash.includes('/designer/profiles/')) {
    // Only a record with sections of its own (a design profile) has a row under the strip besides the switches.
    problems.push(`a page without sub-views draws a tab-like row: ${nav.rows.map((r) => r.text).join(' | ')}`);
  }
  if (problems.length) throw new Error(`${label}: ${problems.join('; ')}`);
  console.log(`ok ${label}: one strip («${nav.open}» open), ${nav.rows.length} row under it${spec.views ? ` («${spec.views[lang][spec.current]}» open)` : ''}, nothing repeats the strip, no-sideways-scroll (${nav.scroll.page}/${nav.scroll.viewport})`);
}

async function checkWriterFilters(page, origin, width, lang) {
  const label = `studio-writer-filters-${width}-${lang}`;
  await open(page, origin, width, lang, '', '/m/studio');
  const chips = page.locator('.standard-filter-chip');
  await chips.first().waitFor({ state: 'visible' });
  const read = () => chips.evaluateAll((elements) => elements.map((e) => ({
    text: e.textContent.trim().replace(/\s+/g, ' '), pressed: e.getAttribute('aria-pressed'), height: e.getBoundingClientRect().height,
  })));
  const before = await read();
  const expected = lang === 'ar' ? ['تنتظر المراجعة 1', 'يُكتب الآن 0', 'موجز 1', 'معتمدة 0'] : ['Waiting for review 1', 'Being written 0', 'Brief 1', 'Approved 0'];
  if (before.map((c) => c.text).join(' | ') !== expected.join(' | ')) throw new Error(`${label}: the status chips read «${before.map((c) => c.text).join(' | ')}»`);
  if (before.some((c) => c.pressed !== 'false')) throw new Error(`${label}: a status is on before anyone chose one`);
  if (width < 768 && before.some((c) => c.height < 44)) throw new Error(`${label}: a filter chip is under 44 px: ${JSON.stringify(before)}`);
  const count = page.locator('.studio-filters__count');
  const all = (await count.textContent()).trim();
  await chips.first().click();
  const after = await read();
  if (after[0].pressed !== 'true') throw new Error(`${label}: «${after[0].text}» did not turn on`);
  const tiles = await page.locator('.app-grid.cards > a').count();
  if (tiles !== 1) throw new Error(`${label}: «${after[0].text}» shows ${tiles} cards, not 1`);
  const filtered = (await count.textContent()).trim();
  if (filtered === all || !/1/.test(filtered)) throw new Error(`${label}: the result count reads «${filtered}» (all: «${all}»)`);
  const style = await chips.first().evaluate((e) => ({ background: getComputedStyle(e).backgroundColor, color: getComputedStyle(e).color }));
  if (style.background !== 'rgb(48, 40, 32)' || style.color !== 'rgb(248, 245, 233)') throw new Error(`${label}: an on chip is ${JSON.stringify(style)}, not shade with cream text`);
  console.log(`ok ${label}: ${before.length} standard filter chips with counts, «${after[0].text}» filters to 1 card («${all}» → «${filtered}»)`);
}

async function checkDeepLinkAndBack(page, origin, width, lang) {
  const label = `studio-back-${width}-${lang}`;
  await open(page, origin, width, lang, '', '/m/studio/profiles');
  let nav = await readNavigation(page);
  if (nav.open !== SECTION.writer[lang]) throw new Error(`${label}: a deep link to the profiles opens under «${nav.open}»`);
  await open(page, origin, width, lang, '', '/m/studio');
  await page.locator('.studio-views a', { hasText: WRITER_VIEWS[lang][1] }).click();
  await page.waitForURL((url) => url.hash === '#/m/studio/profiles');
  await page.goBack();
  await page.waitForURL((url) => url.hash === '#/m/studio');
  await page.locator('.standard-filter-chip').first().waitFor({ state: 'visible' });
  nav = await readNavigation(page);
  if (nav.rows[0]?.links.findIndex((l) => l.current) !== 0) throw new Error(`${label}: Back did not return to «${WRITER_VIEWS[lang][0]}»`);
  console.log(`ok ${label}: the deep link opens under «${nav.open}»; Back from «${WRITER_VIEWS[lang][1]}» returns to «${WRITER_VIEWS[lang][0]}»`);
}

async function checkNotice(page, origin, width, lang) {
  const label = `studio-notice-${width}-${lang}`;
  await open(page, origin, width, lang, '?writer=off', '/m/studio');
  const notice = page.locator('.app-notice', { hasText: lang === 'ar' ? 'الكاتب غير مفعّل' : 'not switched on' });
  await notice.waitFor({ state: 'visible' });
  const style = await notice.evaluate((e) => ({ background: getComputedStyle(e).backgroundColor, color: getComputedStyle(e).color, size: parseFloat(getComputedStyle(e).fontSize), role: e.getAttribute('role') }));
  if (style.background !== SAND || style.color !== EARTH || style.size < 14 || style.role !== 'status') throw new Error(`${label}: the notice is ${JSON.stringify(style)}`);
  console.log(`ok ${label}: earth on sand, ${style.size} px, role=status`);
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED Studio rendered checks: no installed Chromium or Edge browser found';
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
    // Every page is checked before failing, so one run lists everything that is wrong.
    const failures = [];
    const attempt = async (work) => {
      try { await work(); } catch (error) { failures.push(error.message); console.log(`FAIL ${error.message}`); }
    };
    for (const lang of ['ar', 'en']) {
      for (const width of WIDTHS) {
        for (const spec of PAGES) await attempt(() => checkPage(page, server.origin, width, lang, spec));
        await attempt(() => checkWriterFilters(page, server.origin, width, lang));
      }
      for (const width of [WIDTHS[0], 1366]) {
        await attempt(() => checkDeepLinkAndBack(page, server.origin, width, lang));
        await attempt(() => checkNotice(page, server.origin, width, lang));
      }
    }
    if (failures.length) throw new Error(`${failures.length} failed:\n  ${failures.join('\n  ')}`);
    console.log('Studio rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(`FAIL Studio rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
