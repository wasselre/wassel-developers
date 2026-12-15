#!/usr/bin/env node
/*
 * Marketing's top row in the real app frame (marketing-ui-preview.html, sample data only): the seven sections, the project,
 * refresh and settings, with the sections on the page and in the side menu. The side menu takes 280 px, so the row is
 * narrower than the screen says: at every width, in Arabic and English, no control covers another, every section can be
 * pressed, nothing passes the edge, and the tools never make the app's top bar higher. rendered/marketing.mjs runs it.
 *
 *   node scripts/product/marketing-top-row.mjs [--origin http://127.0.0.1:5410]   on its own, or on an open preview
 */
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { startMarketingPreview } from './marketing-ui-preview.mjs';

// With and without a 17 px scrollbar at the common sizes.
const WIDTHS = [768, 820, 1024, 1263, 1280, 1349, 1366];
const SECTIONS = { ar: ['الرئيسية', 'الخطط', 'الحملات', 'المحتوى', 'التفاعل', 'السوق', 'النتائج'], en: ['Home', 'Plans', 'Campaigns', 'Content', 'Engagement', 'Market', 'Results'] };

const read = (sections) => {
  const bar = document.querySelector('.mw-bar'), top = document.querySelector('.shell-bar__row');
  const shown = (e) => { const r = e.getBoundingClientRect(); return r.width > 2 && r.height > 2 && getComputedStyle(e).visibility !== 'hidden'; };
  const name = (e) => (e.getAttribute('aria-label') || e.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 30);
  const controls = [bar, top].filter(Boolean).flatMap((row) => [...row.querySelectorAll('a, button')].filter(shown).map((e) => ({ e, row, r: e.getBoundingClientRect(), name: name(e) })));
  const problems = [];
  for (let i = 0; i < controls.length; i += 1) for (let j = i + 1; j < controls.length; j += 1) {
    const a = controls[i], b = controls[j];
    if (a.e.contains(b.e) || b.e.contains(a.e)) continue;
    const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
    if (x > 2 && y > 2) problems.push(`«${a.name}» and «${b.name}» overlap by ${Math.round(x)} px`);
  }
  for (const { row, r, name: what } of controls) {
    const box = row.getBoundingClientRect();
    if (r.right > box.right + 1 || r.left < box.left - 1) problems.push(`«${what}» passes the end of its row by ${Math.round(Math.max(r.right - box.right, box.left - r.left))} px`);
  }
  if (sections) {
    const tabs = [...(bar?.querySelectorAll('.mw-tabs a') ?? [])];
    for (const section of sections) {
      const tab = tabs.find((e) => e.textContent.trim() === section);
      if (!tab) { problems.push(`no section «${section}»`); continue; }
      const r = tab.getBoundingClientRect();
      for (const at of [0.1, 0.5, 0.9]) if (!tab.contains(document.elementFromPoint(r.left + r.width * at, r.top + r.height / 2))) { problems.push(`«${section}» is covered`); break; }
    }
  }
  for (const want of ['.mw-project button', '.mw-tool']) if (![...document.querySelectorAll(want)].some(shown)) problems.push(`${want} is not on the screen`);
  // The bar may wrap its own title on a narrow screen; Marketing's tools must not make it any higher.
  const host = top?.querySelector('.shell-bar__workspace-tools');
  if (host) {
    const withTools = top.getBoundingClientRect().height;
    host.style.display = 'none';
    const alone = top.getBoundingClientRect().height;
    host.style.display = '';
    if (withTools > alone + 1) problems.push(`Marketing's tools make the app's top bar ${Math.round(withTools)} px high instead of ${Math.round(alone)}`);
  }
  if (document.documentElement.scrollWidth > innerWidth) problems.push(`the page scrolls sideways ${document.documentElement.scrollWidth} > ${innerWidth}`);
  return { problems: [...new Set(problems)], lines: bar ? new Set([...bar.children].map((e) => Math.round((e.getBoundingClientRect().top + e.getBoundingClientRect().bottom) / 2))).size : 0, onTop: Boolean(top?.querySelector('.mw-project')) };
};

/** Every width is read before failing, so one run lists all of them. */
export async function checkTopRow(page, origin) {
  const failures = [];
  for (const lang of ['ar', 'en']) for (const menu of ['page', 'side']) {
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto(`${origin}/marketing-ui-preview.html?lang=${lang}${menu === 'side' ? '&menu=side' : ''}&row=${menu}#/m/calendar`, { waitUntil: 'load', timeout: 180_000 });
    await page.locator('.mw-project button').first().waitFor({ state: 'visible', timeout: 60_000 });
    await page.evaluate(() => document.fonts.ready);
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 150))); }));
      const label = `marketing-top-row-${menu}-${width}-${lang}`;
      const { problems, lines, onTop } = await page.evaluate(read, menu === 'page' ? SECTIONS[lang] : null);
      if (problems.length) { failures.push(`${label}: ${problems.join('; ')}`); console.log(`FAIL ${label}: ${problems.join('; ')}`); }
      else console.log(`ok ${label}: nothing covered, ${onTop ? 'the tools in the top bar' : `${lines} line${lines === 1 ? '' : 's'}`}`);
    }
  }
  return failures;
}

async function main() {
  const at = process.argv.indexOf('--origin');
  const server = at > 0 ? { origin: process.argv[at + 1] } : await startMarketingPreview();
  const browser = await chromium.launch({ executablePath: process.env.DESIGN_BROWSER_EXE || chromium.executablePath(), headless: true });
  try {
    const failures = await checkTopRow(await browser.newPage({ reducedMotion: 'reduce' }), server.origin);
    if (failures.length) { console.error(`${failures.length} top-row checks failed.`); process.exitCode = 1; }
  } finally {
    await browser.close();
    server.child?.kill();
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main();
