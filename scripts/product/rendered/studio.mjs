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
 *   - the strip itself: one row, nothing cut, 44 px on a phone (3 + «المزيد», P6.1) with the open section always on
 *     screen (in the last slot when it comes later); on a computer 16 px bold, 40 px,
 *     the open section a sand fill with a 12 px corner and no underline, so only a page's own tabs are underlined;
 *   - the writer and the designer: their one sub-view switch (البطاقات | ملفات الكتابة; التصاميم | ملفات التصميم)
 *     with the open view marked: underlined on a computer; on a phone the strip's own segmented style (a white
 *     track, the open segment sand with an earth ring, the others flat), 44 px tall there;
 *     a design profile's own tabs are marked the same way on a phone;
 *   - record and learning pages: the way back is 44 px on a phone (40 on a computer), 14–16 px, a 20 px icon; the
 *     shared head's square arrow is as wide as that too, and says where it goes to a screen reader;
 *   - the status rows are standard filter chips (P8.2, P11.3) with each status's count that toggle at once, with the
 *     result count in Arabic number agreement and «مسح التصفية» while a chip is on; 44 px on a phone;
 *   - a deep link to ملفات الكتابة opens it under الكاتب, and Back from a sub-view returns to the one before (F5);
 *   - the «الكاتب غير مفعّل» notice is the standard note: earth on sand (B1.3), announced as a status;
 *   - the designer's pages (fix-mkt-chips): earth fills only the one main button, never a chosen size or setting; a
 *     chosen size is the standard choice button, sand with an earth border; «منشور 4:5» and every other digit on the
 *     page are Latin (B1.2, B1.3, B6.1, P1.2).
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
const CREAM = 'rgb(248, 245, 233)';
const PHONE = Number(process.env.DESIGN_PHONE_WIDTH || 390);
const WIDTHS = [...new Set([320, 360, 390, PHONE, 1366])].sort((a, b) => a - b);
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const WRITER_VIEWS = { ar: ['البطاقات', 'ملفات الكتابة'], en: ['Cards', 'Writing profiles'] };
const DESIGNER_VIEWS = { ar: ['التصاميم', 'ملفات التصميم'], en: ['Designs', 'Design profiles'] };
const SECTION = {
  writer: { ar: 'الكاتب', en: 'Writer' },
  designer: { ar: 'المصمم', en: 'Designer' },
  brochures: { ar: 'البروشورات', en: 'Brochures' },
  brand: { ar: 'الهوية', en: 'Brand' },
};
// Every Studio page, the strip section it sits under, and its own sub-view switch when it has one.
const PAGES = [
  { hash: '/m/studio', section: 'writer', views: WRITER_VIEWS, current: 0, compact: true },
  { hash: '/m/studio/profiles', section: 'writer', views: WRITER_VIEWS, current: 1, compact: true },
  { hash: `/m/studio/cards/${uuid(80)}`, section: 'writer', back: true },
  { hash: `/m/studio/profiles/${uuid(60)}`, section: 'writer', back: true },
  { hash: '/m/studio/learn', section: 'writer', back: true },
  { hash: '/m/studio/brand', section: 'brand' },
  { hash: '/m/studio/designer', section: 'designer', views: DESIGNER_VIEWS, current: 0, compact: true },
  { hash: '/m/studio/designer/profiles', section: 'designer', views: DESIGNER_VIEWS, current: 1, compact: true },
  { hash: `/m/studio/designer/profiles/${uuid(100)}`, section: 'designer', back: true, recordTabs: true },
  { hash: '/m/studio/designer/learn', section: 'designer', back: true },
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
  await page.locator('.mf-bar .shell-tabs').waitFor({ state: 'visible' });
  // A new width reaches the strip through a media-query event: wait for its layout at this width, measured.
  await page.waitForFunction((phone) => {
    const bar = document.querySelector('.mf-bar .shell-tabs');
    return !bar || (bar.classList.contains(phone ? 'shell-tabs--phone' : 'shell-tabs--computer') && !bar.classList.contains('shell-tabs--measuring'));
  }, width < 768);
  // The page's own heading or its way back: the page has drawn under the strip.
  await page.locator('.standard-page-top h1, .app-section-head h1, .app-section-head h2, .app-back, .standard-task-page h1').first().waitFor({ state: 'visible' });
}

/**
 * The navigation under the strip, read from the page: rows that repeat the strip's other sections, tab-like rows,
 * and what the strip marks as open.
 */
function readNavigation(page) {
  return page.evaluate(() => {
    const strip = document.querySelector('.mf-bar .shell-tabs');
    const path = (a) => (a.getAttribute('href') || '').replace(/^#/, '').split('?')[0];
    const shown = (e) => {
      const box = e.getBoundingClientRect();
      const style = getComputedStyle(e);
      return box.width > 0 && box.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
    };
    const describe = (e) => `${e.tagName.toLowerCase()}.${String(e.className).split(' ').filter(Boolean).join('.')} «${e.textContent.trim().replace(/\s+/g, ' ').slice(0, 60)}»`;
    const stripLinks = [...strip.querySelectorAll('a')].filter(shown);
    const open = stripLinks.find((a) => a.classList.contains('active') || a.getAttribute('aria-current') === 'page');
    // On a phone the strip is 3 + «المزيد»; an open section inside the sheet marks «المزيد» instead (P6.1).
    const more = strip.querySelector('.shell-tabs__more');
    const siblings = new Set(stripLinks.filter((a) => a !== open).map(path));
    const outside = [...document.querySelectorAll('#root *')].filter((e) => !strip.contains(e)
      && !e.closest('[data-testid="preview-bar"], .mf-bar, [role="dialog"]') && shown(e));
    // A row repeating the strip: one box holding two or more links to the strip's other sections.
    const repeats = outside.filter((e) => [...e.children].filter((c) => c.tagName === 'A' && siblings.has(path(c))).length >= 2).map(describe);
    // A tab-like row: a nav, a tablist or a row of pills, outside a form's own boxes; nested rows count once.
    const TABLIKE = 'nav, [role="tablist"], .sec-nav, .sec-pills, .dz-nav, .standard-tabs__list, .app-tabs';
    // «شبكة | قائمة» beside a list's filters says how the list is drawn and leads nowhere, so it is read on its own.
    const LAYOUT = '.standard-view-switch[role="tablist"]:not(.studio-view-switch)';
    const words = (e) => [...e.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent.trim()).join(' | ');
    const isLayout = (e) => e.matches(LAYOUT) && ['شبكة | قائمة', 'Grid | List'].includes(words(e));
    const layouts = outside.filter(isLayout).map((e) => ({
      links: e.querySelectorAll('a').length,
      open: e.querySelectorAll('[role="tab"][aria-selected="true"]').length,
      panel: [...e.querySelectorAll('[role="tab"]')].every((tab) => Boolean(document.getElementById(tab.getAttribute('aria-controls')))),
      heights: [...e.querySelectorAll('[role="tab"]')].map((tab) => Math.round(tab.getBoundingClientRect().height)),
    }));
    const rows = outside.filter((e) => e.matches(TABLIKE) && !isLayout(e) && !e.closest('.app-fields, form, label')
      && !e.parentElement?.closest(TABLIKE)).map((e) => ({
      text: describe(e),
      links: [...e.querySelectorAll('a, button, [role="tab"]')].filter(shown).map((c) => ({
        label: c.textContent.trim().replace(/\s+/g, ' '),
        current: c.getAttribute('aria-current') === 'page' || c.getAttribute('aria-selected') === 'true',
        height: c.getBoundingClientRect().height,
      })),
    }));
    const px = (value) => parseFloat(value) || 0;
    const underlined = (e) => {
      if (!e) return false;
      const after = getComputedStyle(e, '::after');
      const own = getComputedStyle(e);
      return (after.content !== 'none' && px(after.borderBottomWidth) >= 2 && after.borderBottomColor !== 'rgba(0, 0, 0, 0)')
        || (px(own.borderBottomWidth) >= 2 && own.borderBottomColor !== 'rgba(0, 0, 0, 0)')
        || (/inset/.test(own.boxShadow) && /0px -[2-9]px/.test(own.boxShadow));
    };
    const tops = stripLinks.map((a) => Math.round(a.getBoundingClientRect().top));
    const list = strip.querySelector('ul, nav');
    const compact = document.querySelector('.studio-view-switch');
    const views = compact ?? document.querySelector('.studio-views');
    const viewLinks = views ? [...views.querySelectorAll('a')] : [];
    const back = document.querySelector('.app-back, .marketing-head__row > a.standard-icon-button');
    return {
      open: open ? open.textContent.trim() : null,
      openInMore: more?.getAttribute('aria-current') === 'page',
      stripLabels: stripLinks.map((a) => a.textContent.trim()),
      strip: {
        heights: stripLinks.map((a) => Math.round(a.getBoundingClientRect().height)).concat(more && shown(more) ? [Math.round(more.getBoundingClientRect().height)] : []),
        rows: new Set(tops).size,
        cut: stripLinks.some((a) => { const b = a.getBoundingClientRect(); return b.left < -1 || b.right > window.innerWidth + 1 || a.scrollWidth > a.clientWidth + 1; })
          || (list ? list.scrollWidth > list.clientWidth + 1 : false),
        openUnderlined: underlined(open),
        openFill: open ? getComputedStyle(open).backgroundColor : null,
        openRadius: open ? px(getComputedStyle(open).borderTopLeftRadius) : 0,
        size: open ? { font: px(getComputedStyle(open).fontSize), weight: Number(getComputedStyle(open).fontWeight), height: open.getBoundingClientRect().height } : null,
      },
      compactViews: Boolean(compact),
      views: viewLinks.map((a) => ({ current: a.getAttribute('aria-current') === 'page', underlined: underlined(a), background: getComputedStyle(a).backgroundColor, ring: getComputedStyle(a).boxShadow })),
      back: back && shown(back) ? {
        height: back.getBoundingClientRect().height,
        font: px(getComputedStyle(back).fontSize),
        icon: back.querySelector('svg')?.getBoundingClientRect().width ?? 0,
        width: back.getBoundingClientRect().width,
        name: (back.getAttribute('aria-label') ?? back.textContent).trim(),
      } : null,
      repeats,
      layouts,
      rows,
      dir: document.documentElement.dir,
      scroll: { page: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), viewport: window.innerWidth },
    };
  });
}

/** "Open" on a phone, as the strip draws it: sand with an earth inset ring. */
const openSegment = (v) => v.background === SAND && /rgb\(107, 66, 38\).*inset|inset.*rgb\(107, 66, 38\)/.test(v.ring || '');

async function checkPage(page, origin, width, lang, spec) {
  const label = `studio${spec.hash.replace(/\/m\/studio/, '').replace(/\//g, '-').replace(/-0{8}-[\d-]+$/, '-one') || '-writer'}-${width}-${lang}`;
  await open(page, origin, width, lang, '', spec.hash);
  await settle(page, label);
  const nav = await readNavigation(page);
  const problems = [];
  if (nav.dir !== (lang === 'ar' ? 'rtl' : 'ltr')) problems.push(`drawn ${nav.dir || 'without a direction'}`);
  const section = SECTION[spec.section][lang];
  // The open section is always on the strip, at 320 too, never behind «المزيد» (ST-UI-10, ST-BW-5).
  if (nav.open !== section || nav.openInMore) problems.push(`the strip marks «${nav.open ?? (nav.openInMore ? 'المزيد' : 'nothing')}», not «${section}» on screen`);
  const phone = width < 768;
  // The strip: one row, nothing cut, 44 px on a phone (B3.2, P6.1, P6.3); on a computer 16 px bold, 40 px, its open
  // section a sand fill with a 12 px corner and no underline, so only a page's own tabs are underlined (B1.3, P6.4).
  if (phone && nav.strip.rows > 1) problems.push(`the strip wraps onto ${nav.strip.rows} lines`);
  if (nav.strip.cut) problems.push('the strip cuts a section or scrolls');
  const low = nav.strip.heights.filter((h) => h < (phone ? 44 : 40));
  if (low.length) problems.push(`strip items under ${phone ? 44 : 40} px: ${low.join(', ')}`);
  if (!phone && nav.open) {
    if (nav.strip.openUnderlined) problems.push('the strip marks its open section with an underline, as a page\'s tabs do');
    if (nav.strip.openFill !== SAND || nav.strip.openRadius < 12) problems.push(`the strip's open section is ${nav.strip.openFill} with a ${nav.strip.openRadius} px corner, not a sand fill with a 12 px corner`);
    if (nav.strip.size.font < 16 || nav.strip.size.weight < 700) problems.push(`strip items are ${nav.strip.size.font} px / ${nav.strip.size.weight}`);
  }
  if (spec.back) {
    const b = nav.back;
    if (!b || b.height < (phone ? 44 : 40) || b.font < 14 || b.font > 16 || b.icon < 20 || b.width < (phone ? 44 : 40) || !b.name) problems.push(`the way back is ${JSON.stringify(b)}, not ${phone ? 44 : 40} px tall and wide with 14–16 px text, a 20 px icon and a name`);
  }
  if (nav.repeats.length) problems.push(`a second row of links to the strip's sections: ${nav.repeats.join(' | ')}`);
  if (nav.rows.length > 1) problems.push(`${nav.rows.length} tab-like rows under the strip: ${nav.rows.map((r) => r.text).join(' | ')}`);
  const badLayout = nav.layouts.filter((l) => l.links || l.open !== 1 || !l.panel || l.heights.some((h) => h < (phone ? 44 : 40)));
  if (nav.layouts.length > 1 || badLayout.length) problems.push(`the list's layout switch is ${JSON.stringify(nav.layouts)}, not one switch with one open choice, no links, its list on the page and ${phone ? 44 : 40} px`);
  if (nav.scroll.page > nav.scroll.viewport) problems.push(`the page scrolls sideways ${nav.scroll.page} > ${nav.scroll.viewport}`);
  if (spec.views) {
    const row = nav.rows[0];
    const labels = row?.links.map((l) => l.label) ?? [];
    if (labels.join(' | ') !== spec.views[lang].join(' | ')) problems.push(`the sub-views read «${labels.join(' | ')}», not «${spec.views[lang].join(' | ')}»`);
    const current = row?.links.findIndex((l) => l.current);
    if (current !== spec.current) problems.push(`the open sub-view is #${current}, not «${spec.views[lang][spec.current]}»`);
    const short = width < 768 ? (row?.links ?? []).filter((l) => l.height < 44) : [];
    if (short.length) problems.push(`sub-views under 44 px on a phone: ${short.map((l) => `${l.label} ${Math.round(l.height)}`).join(', ')}`);
    const open = nav.views.find((v) => v.current);
    const others = nav.views.filter((v) => !v.current);
    // A page with the shared head has its views as the compact switch in the head's row (P13.S1.6): the open one a sand
    // fill, the others flat, at any width. The pages not redesigned yet keep the row under the strip.
    if (nav.compactViews !== Boolean(spec.compact)) problems.push(`the sub-views are ${nav.compactViews ? 'the compact switch' : 'the older row'}, not ${spec.compact ? 'the compact switch' : 'the older row'}`);
    if (spec.compact) {
      if (!open || open.background !== SAND || open.underlined || others.some((v) => v.background !== 'rgba(0, 0, 0, 0)' || v.underlined)) problems.push(`the compact switch does not mark its open view with a sand fill alone: ${JSON.stringify(nav.views)}`);
      if (row?.links.length !== spec.views[lang].length) problems.push(`${row?.links.length ?? 0} compact views measured, not ${spec.views[lang].length}`);
      const small = (row?.links ?? []).filter((l) => l.height < (phone ? 44 : 40));
      if (small.length) problems.push(`compact views under ${phone ? 44 : 40} px: ${small.map((l) => `${l.label} ${Math.round(l.height)}`).join(', ')}`);
    } else if (phone) {
      // As the strip marks its open section: sand with an earth ring; the others flat on a white track (ST-UI-9).
      if (!open || !openSegment(open) || others.some((v) => v.background !== 'rgba(0, 0, 0, 0)')) {
        problems.push(`the open phone segment is not marked as the strip marks it: ${JSON.stringify(nav.views)}`);
      }
    } else if (!open?.underlined) problems.push('the open sub-view has no underline');
  } else if (nav.rows.length && !spec.recordTabs) {
    // Only a record with sections of its own (a design profile) has a row under the strip besides the switches.
    problems.push(`a page without sub-views draws a tab-like row: ${nav.rows.map((r) => r.text).join(' | ')}`);
  }
  if (spec.recordTabs && phone) {
    const segments = await page.locator('.standard-tabs--phone .standard-tabs__list [role="tab"]').evaluateAll((tabs) => tabs.map((t) => ({
      selected: t.getAttribute('aria-selected') === 'true', background: getComputedStyle(t).backgroundColor, ring: getComputedStyle(t).boxShadow })));
    const track = await page.locator('.standard-tabs--phone .standard-tabs__list').first().evaluate((e) => getComputedStyle(e).backgroundColor);
    const more = await page.locator('.standard-tabs--phone .standard-tabs__more').first().evaluate((e) => ({ background: getComputedStyle(e).backgroundColor, ring: getComputedStyle(e).boxShadow })).catch(() => null);
    if (!segments.some((t) => t.selected && openSegment(t)) || segments.some((t) => !t.selected && t.background !== 'rgba(0, 0, 0, 0)')
      || track !== 'rgb(255, 255, 255)' || (more && openSegment(more))) {
      problems.push(`the phone tabs do not mark "open" as the strip does: ${JSON.stringify({ segments, track, more })}`);
    }
  }
  if (problems.length) throw new Error(`${label}: ${problems.join('; ')}`);
  console.log(`ok ${label}: one strip («${nav.open}» open), ${nav.rows.length} row under it${spec.views ? ` («${spec.views[lang][spec.current]}» open)` : ''}, nothing repeats the strip, no-sideways-scroll (${nav.scroll.page}/${nav.scroll.viewport})`);
}

async function checkWriterFilters(page, origin, width, lang) {
  const label = `studio-writer-filters-${width}-${lang}`;
  await open(page, origin, width, lang, '', '/m/studio');
  // The four statuses are the page's key-figure boxes, pressed to filter (P13.S3.4); the name and its number are two lines.
  const chips = page.locator('.standard-key-figure--filter');
  await chips.first().waitFor({ state: 'visible' });
  const read = () => chips.evaluateAll((elements) => elements.map((e) => ({
    text: e.innerText.trim().replace(/\s+/g, ' '), pressed: e.getAttribute('aria-pressed'), height: e.getBoundingClientRect().height,
  })));
  const before = await read();
  const expected = lang === 'ar' ? ['تنتظر المراجعة 1', 'يُكتب الآن 0', 'موجز 1', 'معتمدة 0'] : ['Waiting for review 1', 'Being written 0', 'Brief 1', 'Approved 0'];
  if (before.map((c) => c.text).join(' | ') !== expected.join(' | ')) throw new Error(`${label}: the status boxes read «${before.map((c) => c.text).join(' | ')}»`);
  if (before.some((c) => c.pressed !== 'false')) throw new Error(`${label}: a status is on before anyone chose one`);
  if (width < 768 && before.some((c) => c.height < 44)) throw new Error(`${label}: a status box is under 44 px: ${JSON.stringify(before)}`);
  const count = page.locator('.wr-count > span[role="status"]');
  const clear = page.getByRole('button', { name: lang === 'ar' ? 'مسح التصفية' : 'Clear the filter', exact: true });
  const cards = page.locator('a.wr-card');
  // With no box on, every card shows and nothing repeats the boxes' own numbers: the count belongs to a filter (P13.S3.4).
  if ((await cards.count()) !== 2) throw new Error(`${label}: ${await cards.count()} cards before a filter, not 2`);
  if (await count.count()) throw new Error(`${label}: a result count shows with no box on`);
  // Arabic number agreement: «بطاقة واحدة من 2», then «بطاقتان من 2» with both boxes on (ST-UI-7).
  const counts = lang === 'ar' ? ['بطاقتان من 2', 'بطاقة واحدة من 2'] : ['2 of 2 cards', '1 of 2 cards'];
  if (await clear.count()) throw new Error(`${label}: «مسح التصفية» shows with no box on`);
  await chips.first().click();
  const after = await read();
  if (after[0].pressed !== 'true') throw new Error(`${label}: «${after[0].text}» did not turn on`);
  const tiles = await cards.count();
  if (tiles !== 1) throw new Error(`${label}: «${after[0].text}» shows ${tiles} cards, not 1`);
  const filtered = (await count.textContent()).trim();
  if (filtered !== counts[1]) throw new Error(`${label}: the result count reads «${filtered}», not «${counts[1]}»`);
  const box = await clear.boundingBox();
  if (!box || box.height < (width < 768 ? 44 : 40)) throw new Error(`${label}: «مسح التصفية» is missing or under the tap size while a box is on`);
  // The box is shade and its words are cream: the status and its number, each read on its own element.
  const style = await chips.first().evaluate((e) => ({ background: getComputedStyle(e).backgroundColor, words: [...e.querySelectorAll('.standard-key-figure__label, .standard-key-figure__value')].map((w) => getComputedStyle(w).color) }));
  if (style.background !== 'rgb(48, 40, 32)' || style.words.length !== 2 || style.words.some((color) => color !== 'rgb(248, 245, 233)')) throw new Error(`${label}: an on box is ${JSON.stringify(style)}, not shade with cream text`);
  await chips.nth(2).click();
  const all = (await count.textContent()).trim();
  if (all !== counts[0] || (await cards.count()) !== 2) throw new Error(`${label}: with two boxes on the count reads «${all}», not «${counts[0]}», over ${await cards.count()} cards`);
  await clear.click();
  if ((await read()).some((c) => c.pressed !== 'false') || (await cards.count()) !== 2) throw new Error(`${label}: «مسح التصفية» did not show every card again`);
  // A status with no cards: «0 من 2», and one «مسح التصفية» on the screen, not a second in the empty state (ST-RV-2).
  await chips.nth(1).click();
  const none = (await count.textContent()).trim();
  const expectedNone = lang === 'ar' ? '0 من 2' : '0 of 2 cards';
  if (none !== expectedNone) throw new Error(`${label}: with no card matching the count reads «${none}», not «${expectedNone}»`);
  const clears = await page.getByRole('button', { name: lang === 'ar' ? 'مسح التصفية' : 'Clear the filter', exact: true }).count();
  if (clears !== 1) throw new Error(`${label}: ${clears} «مسح التصفية» buttons with no card matching`);
  await clear.click();
  console.log(`ok ${label}: ${before.length} status boxes with counts, «${after[0].text}» filters to 1 card («${filtered}», then «${all}»)`);
}

/** The profiles' chips toggle as the cards' do: «تنتظر موافقتك» starts on, a press turns it off (ST-UI-6, ST-BW-1). */
async function checkProfileFilters(page, origin, width, lang) {
  const label = `studio-profile-filters-${width}-${lang}`;
  await open(page, origin, width, lang, '', '/m/studio/profiles');
  const waiting = page.locator('.standard-filter-chip').first();
  await waiting.waitFor({ state: 'visible' });
  if (await waiting.getAttribute('aria-pressed') !== 'true') throw new Error(`${label}: «تنتظر موافقتك» is not on while a profile waits`);
  if ((await page.locator('.app-grid.cards > a').count()) !== 1) throw new Error(`${label}: the waiting profile is not the only one shown`);
  await waiting.click();
  if (await waiting.getAttribute('aria-pressed') !== 'false') throw new Error(`${label}: pressing the on chip did not turn it off`);
  const tiles = await page.locator('.app-grid.cards > a').count();
  if (tiles !== 3) throw new Error(`${label}: with no chip on ${tiles} profiles show, not the 3 that are not archived`);
  const said = (await page.locator('.studio-filters__count').textContent()).trim();
  const expected = lang === 'ar' ? '3 ملفات' : '3 profiles';
  if (said !== expected) throw new Error(`${label}: the result count reads «${said}», not «${expected}»`);
  console.log(`ok ${label}: «تنتظر موافقتك» starts on and turns off; none on shows the 3 profiles not archived («${said}»)`);
}

async function checkDeepLinkAndBack(page, origin, width, lang) {
  const label = `studio-back-${width}-${lang}`;
  await open(page, origin, width, lang, '', '/m/studio/profiles');
  let nav = await readNavigation(page);
  if (nav.open !== SECTION.writer[lang]) throw new Error(`${label}: a deep link to the profiles opens under «${nav.open}»`);
  await open(page, origin, width, lang, '', '/m/studio');
  await page.locator('.studio-views a, .studio-view-switch a', { hasText: WRITER_VIEWS[lang][1] }).click();
  await page.waitForURL((url) => url.hash === '#/m/studio/profiles');
  // Press Back only once the profiles have drawn, as a person would: on a throttled CPU the address changes well
  // before the page does, and a Back pressed in between lands on a render that is still catching up.
  await page.waitForFunction((name) => document.querySelector('.studio-views a[aria-current="page"], .studio-view-switch a[aria-current="page"]')?.textContent?.trim() === name,
    WRITER_VIEWS[lang][1], { timeout: 15000 });
  await page.goBack();
  await page.waitForURL((url) => url.hash === '#/m/studio');
  // Wait for the switch itself to mark «البطاقات» (the profiles page has filter chips too).
  const returned = await page.waitForFunction((name) => document.querySelector('.studio-views a[aria-current="page"], .studio-view-switch a[aria-current="page"]')?.textContent?.trim() === name,
    WRITER_VIEWS[lang][0], { timeout: 15000 }).then(() => true, () => false);
  nav = await readNavigation(page);
  if (!returned || nav.rows[0]?.links.findIndex((l) => l.current) !== 0) throw new Error(`${label}: Back did not return to «${WRITER_VIEWS[lang][0]}» (${await page.evaluate(() => location.hash)}, waited: ${returned}, rows: ${JSON.stringify(nav.rows.map((r) => r.links.map((l) => `${l.label}${l.current ? '*' : ''}`)))})`);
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

// The main button's classes in the Studio (the standard Button and the older Studio button).
const MAIN_BUTTON = '.standard-button--main, .app-btn.primary';
const CHOSEN = '[aria-pressed], [aria-checked], [aria-selected], [role="radio"], [role="tab"]';
const ARABIC_INDIC = /[٠-٩]/;

/**
 * Every earth fill on the screen and every Arabic-Indic digit in what it says (B1.2, B1.3, B6.1, P1.2): earth fills only
 * the main button, at most one, never a chosen chip or tab; the text, labels, titles and placeholders carry Latin
 * digits only. Exported for marketing.mjs, which checks the workspace's pages the same way.
 */
export function readFillsAndDigits(page) {
  return page.evaluate(({ mainButton, chosen, earth }) => {
    const shown = (e) => { const b = e.getBoundingClientRect(); const st = getComputedStyle(e); return b.width > 0 && b.height > 0 && st.visibility !== 'hidden' && st.display !== 'none'; };
    const inPage = [...document.querySelectorAll('#root *')].filter((e) => !e.closest('[data-testid="preview-bar"]') && shown(e));
    const name = (e) => `${e.tagName.toLowerCase()}${String(e.className || '').split(' ').filter(Boolean).map((c) => `.${c}`).join('')} «${(e.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 24)}»`;
    const fills = inPage.filter((e) => getComputedStyle(e).backgroundColor === earth);
    const mains = fills.filter((e) => e.matches(mainButton) && !e.matches(chosen));
    // The shared size picker marks a chosen size with one small earth tick: that mark alone, and only on a chosen size.
    const others = fills.filter((e) => !mains.some((m) => m === e || m.contains(e)) && !e.matches('.standard-formats__choice[aria-pressed="true"] > .standard-formats__tick'));
    const digit = /[٠-٩]/;
    const texts = [];
    for (const root of document.querySelectorAll('#root > *')) {
      if (root.matches('[data-testid="preview-bar"]')) continue;
      for (const line of (root.innerText || '').split('\n')) if (digit.test(line)) texts.push(line.trim().slice(0, 60));
    }
    for (const e of inPage) {
      for (const attr of ['aria-label', 'title', 'placeholder', 'alt']) {
        const v = e.getAttribute(attr);
        if (v && digit.test(v)) texts.push(`${attr}=«${v.slice(0, 50)}»`);
      }
    }
    return { mains: mains.map(name), others: others.map(name), digits: [...new Set(texts)] };
  }, { mainButton: MAIN_BUTTON, chosen: CHOSEN, earth: EARTH });
}

/** The problems readFillsAndDigits found, in words; empty when the screen keeps to the rules. */
export function fillAndDigitProblems(read) {
  const problems = [];
  if (read.others.length) problems.push(`earth fills besides the main button: ${read.others.slice(0, 5).join(' | ')}`);
  if (read.mains.length > 1) problems.push(`${read.mains.length} main buttons: ${read.mains.slice(0, 4).join(' | ')}`);
  if (read.digits.length) problems.push(`Arabic-Indic digits: ${read.digits.slice(0, 5).map((t) => `«${t}»`).join(' | ')}`);
  return problems;
}

const DESIGNER_PAGES = [
  { hash: '/m/studio/designer' },
  { hash: '/m/studio/designer?new=design', sizes: true },
  { hash: '/m/studio/designer/profiles' },
  { hash: `/m/studio/designer/profiles/${uuid(100)}` },
  { hash: '/m/studio/designer/learn', learn: true },
];
// A size's card: its name, its shape and its pixels. 16:19 is a post's size and never an ad's.
const SIZE_WORDS = {
  ar: ['منشور 4:5 1080 × 1350', 'عمودي 9:16 1080 × 1920', 'منشور، ليس للإعلانات 16:19 1280 × 1520'],
  en: ['Post 4:5 1080 × 1350', 'Vertical 9:16 1080 × 1920', 'Post, not for ads 16:19 1280 × 1520'],
};

/**
 * fix-mkt-chips: the designer's pages. Only the main button («أنشئ التصميم») is earth; a chosen size is the shared
 * size picker's card, cream with a 2 px earth ring and its small earth tick; the size names read «منشور 4:5» in Latin digits, and nothing on the
 * page carries an Arabic-Indic digit. Choosing and unchoosing a size keeps it so, and the last size cannot be unchosen.
 */
async function checkDesignerChoices(page, origin, width, lang, spec) {
  const label = `studio-designer-choices${spec.hash.replace(/\//g, '-').replace(/-m-studio-designer/, '')}-${width}-${lang}`;
  await open(page, origin, width, lang, '', spec.hash);
  if (spec.sizes) await page.locator('.app-btn.primary, .standard-button--main').first().waitFor({ state: 'visible' });
  await settle(page, label);
  const problems = fillAndDigitProblems(await readFillsAndDigits(page));
  let said = '';
  const group = page.getByRole('group', { name: lang === 'ar' ? 'المقاسات' : 'The sizes', exact: true });
  const hasGroup = spec.sizes && await group.waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false);
  if (spec.sizes && !hasGroup) problems.push('the sizes are not the standard choice buttons (no group named for them)');
  if (hasGroup) {
    const readSizes = () => group.locator('button').evaluateAll((buttons) => buttons.map((b) => {
      const st = getComputedStyle(b);
      return { text: b.innerText.replace(/[\u200e\u200f\u2066-\u2069]/g, '').trim().replace(/\s+/g, ' '), pressed: b.getAttribute('aria-pressed') === 'true', background: st.backgroundColor, border: `${st.borderTopWidth} ${st.borderTopColor}`, height: b.getBoundingClientRect().height,
        ring: st.boxShadow, tick: [...b.querySelectorAll('.standard-formats__tick')].map((t) => `${Math.round(t.getBoundingClientRect().width)} ${getComputedStyle(t).backgroundColor}`).join(' + ') };
    }));
    const look = (sizes) => {
      if (sizes.map((x) => x.text).join('|') !== SIZE_WORDS[lang].join('|')) problems.push(`the sizes read «${sizes.map((x) => x.text).join(' | ')}»`);
      for (const x of sizes) {
        if (x.pressed && (x.background !== CREAM || x.border !== `1px ${EARTH}` || !/^rgb\(107, 66, 38\) 0px 0px 0px 1px inset$/.test(x.ring) || x.tick !== `20 ${EARTH}`)) problems.push(`chosen «${x.text}» is ${x.background} with a ${x.border} border, the ring «${x.ring}» and the tick «${x.tick}», not cream with a 2 px earth ring and one 20 px earth tick`);
        if (!x.pressed && x.tick) problems.push(`unchosen «${x.text}» carries a tick`);
        if (!x.pressed && (x.background === EARTH || x.background === SAND)) problems.push(`unchosen «${x.text}» is ${x.background}`);
        if (x.height + 0.5 < (width < 768 ? 44 : 40)) problems.push(`«${x.text}» is ${Math.round(x.height)} px tall`);
      }
    };
    const before = await readSizes();
    look(before);
    if (before.filter((x) => x.pressed).map((x) => x.text).join('|') !== SIZE_WORDS[lang].slice(0, 2).join('|')) problems.push(`the sizes chosen at first are «${before.filter((x) => x.pressed).map((x) => x.text).join(' | ')}»`);
    // Choose the third, then unchoose all but one: the last stays chosen.
    await group.locator('button').nth(2).click();
    await group.locator('button').nth(0).click();
    await group.locator('button').nth(1).click();
    await group.locator('button').nth(2).click();
    const after = await readSizes();
    look(after);
    const chosenAfter = after.filter((x) => x.pressed).map((x) => x.text);
    if (chosenAfter.join('|') !== SIZE_WORDS[lang][2]) problems.push(`after the clicks «${chosenAfter.join(' | ')}» are chosen, not «${SIZE_WORDS[lang][2]}» alone`);
    // Unchoosing the last size says why it stays (W7).
    const keptNote = lang === 'ar' ? 'اختر مقاسًا واحدًا على الأقل.' : 'Choose at least one size.';
    if (!(await page.getByText(keptNote, { exact: true }).isVisible())) problems.push(`no «${keptNote}» after unchoosing the last size`);
    problems.push(...fillAndDigitProblems(await readFillsAndDigits(page)).map((p) => `after choosing: ${p}`));
    said = `; sizes «${before.map((x) => `${x.text}${x.pressed ? '*' : ''}`).join(' | ')}» cream with an earth ring and a tick when chosen, the last one stays chosen`;
  }
  if (spec.learn) {
    // MC-BW-2: below three designs the disabled reading button says why, tied to it.
    const read = page.getByRole('button', { name: lang === 'ar' ? 'اقرأ وابحث عن الأنواع' : 'Read and find the types', exact: true });
    const need = lang === 'ar' ? /^ارفع 3 تصاميم على الأقل لتبدأ القراءة \(لديك \d+\)\.$/ : /^Upload at least 3 designs to start the reading \(you have \d+\)\.$/;
    if (await read.count() && await read.isDisabled()) {
      const id = await read.getAttribute('aria-describedby');
      const line = id ? (await page.locator(`#${id}`).textContent())?.trim() ?? '' : '';
      if (!need.test(line)) problems.push(`the disabled reading button gives no reason (describedby ${id}: «${line}»)`);
      else said += `; reason «${line}»`;
    }
  }
  if (problems.length) throw new Error(`${label}: ${[...new Set(problems)].join('; ')}`);
  console.log(`ok ${label}: earth only on the main button, Latin digits${said}`);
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
        await attempt(() => checkProfileFilters(page, server.origin, width, lang));
      }
      for (const width of [...new Set([PHONE, 1366])]) {
        for (const spec of DESIGNER_PAGES) await attempt(() => checkDesignerChoices(page, server.origin, width, lang, spec));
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
