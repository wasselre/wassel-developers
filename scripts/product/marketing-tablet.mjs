#!/usr/bin/env node
/*
 * Marketing's pages on a tablet and a small laptop, in the real app frame (marketing-ui-preview.html, sample data only).
 * The side menu takes 280 px, so at 820 a page has about 476 px and at 1200 about 856: in Arabic and English no box that holds a table or a button is wider
 * inside than outside, every button is whole inside the boxes around it, and the page never scrolls sideways.
 * rendered/marketing.mjs runs it.
 *
 *   node scripts/product/marketing-tablet.mjs [--origin http://127.0.0.1:5410]   on its own, or on an open preview
 *
 * Add a page to TABLET_PAGES when it is redesigned. `ready` is a row or a button that shows its data has arrived, so an
 * empty page can't pass; `press` is a button whose message (`said`) appears above the rest, after which the page is read
 * again: Chrome 159 can leave a box that follows its own width blank when something appears before it; `open` is pressed first and leads from `route` to the page; `query` picks a sample state; `box` is the part read when a page has no .mw-page of its own. A wide table of figures may scroll
 * only when the page names its box in `wide`, with the reason; it must hold no button and be reachable with the keyboard.
 */
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { startMarketingPreview } from './marketing-ui-preview.mjs';

const CAMPAIGN = '/m/campaigns/00000000-0000-4000-8000-000000002000';
const SIZES = [[820, 1180], [1200, 900]];

/** @type {Array<{ name: string, route: string, query?: string, box?: string, open?: string, ready: string, press?: string, said?: string, wide?: Array<{ box: string, why: string }> }>} */
export const TABLET_PAGES = [
  { name: 'rules', route: '/m/rules', ready: '.rules-list tbody button', press: '.rules-list tbody button', said: '.mw-page .app-notice[role="alert"]' },
  { name: 'rule', route: '/m/rules', open: '.rules-list tbody a.rules-name', ready: '.rules-results tbody tr' },
  { name: 'post-results', route: '/m/social/results', box: '.app-marketing', ready: '.post-card' },
  { name: 'campaign-plan', route: CAMPAIGN, query: '&campaign=created', box: '.app-marketing', ready: '.campaign-form .campaign-actions button' },
  { name: 'campaign-results', route: CAMPAIGN, query: '&campaign=linked', box: '.app-marketing', ready: '.campaign-fold--figures tbody tr' },
  { name: 'campaigns', route: '/m/campaigns', ready: '.mw-page .pa-actions' },
  { name: 'publishing', route: '/m/publishing', ready: '.publish-agenda button' },
  { name: 'spend', route: '/m/spend', ready: '.spend-statement', press: '.spend-filter > summary', said: '.spend-filter__chosen' },
];

const read = ([box, wide]) => {
  const page = document.querySelector(box);
  if (!page) return [`no ${box} on the screen`];
  const problems = [];
  const CONTROLS = 'button, a[href], [role="button"], select, input';
  // Out of it: what is hidden, the drawn phones (cropped on purpose) and the tab strips (they measure themselves).
  const LEFT_OUT = '.standard-visually-hidden, .standard-post__drawn, .shell-tabs__list, [role="tablist"], [aria-hidden="true"], [inert]';
  const shown = (e) => { const r = e.getBoundingClientRect(); return r.width > 2 && r.height > 2 && e.checkVisibility({ visibilityProperty: true }) && !e.closest(LEFT_OUT); };
  const name = (e) => (e.getAttribute('aria-label') || e.innerText || e.getAttribute('name') || e.tagName).trim().replace(/\s+/g, ' ').slice(0, 40);
  const called = (e) => `${e.tagName.toLowerCase()}${[...e.classList].slice(0, 2).map((c) => `.${c}`).join('')}`;
  const cuts = (e) => getComputedStyle(e).overflowX !== 'visible';
  const edges = (e) => { const r = e.getBoundingClientRect(), left = r.left + e.clientLeft; return { left, right: left + e.clientWidth }; };
  const controls = [...page.querySelectorAll(CONTROLS)].filter(shown);

  for (const box of [page, ...page.querySelectorAll('*')].filter((e) => cuts(e) && shown(e))) {
    const held = controls.filter((c) => c !== box && box.contains(c));
    if (box.scrollWidth <= box.clientWidth + 1 || (!held.length && !box.querySelector('table'))) continue;
    if (wide.some((selector) => box.matches(selector))) {
      if (held.length) problems.push(`${called(box)} may scroll only without buttons, and holds «${name(held[0])}»`);
      if (box.tabIndex < 0) problems.push(`${called(box)} scrolls and can't be reached with the keyboard`);
      continue;
    }
    const { left, right } = edges(box);
    const lost = held.find((c) => { const r = c.getBoundingClientRect(); return r.left < left - 1 || r.right > right + 1; });
    problems.push(`${called(box)} is ${box.scrollWidth} px inside and ${box.clientWidth} px outside${lost ? `; «${name(lost)}» is out of sight` : ''}`);
  }
  for (const control of controls) {
    const r = control.getBoundingClientRect();
    for (let e = control.parentElement; e; e = e === page ? null : e.parentElement) {
      if (!cuts(e)) continue;
      const { left, right } = edges(e);
      if (r.left < left - 1 || r.right > right + 1) { problems.push(`«${name(control)}» is cut by ${called(e)} (${Math.round(Math.max(left - r.left, r.right - right))} px)`); break; }
    }
    if (r.left < -1 || r.right > innerWidth + 1) problems.push(`«${name(control)}» passes the screen's edge`);
  }
  for (const e of [document.documentElement, document.body, document.querySelector('.main-content')].filter(Boolean)) {
    if (e.scrollWidth > e.clientWidth + 1) problems.push(`the page scrolls sideways: ${called(e)} ${e.scrollWidth} > ${e.clientWidth}`);
  }
  return [...new Set(problems)];
};

/** Every page is read before failing, so one run lists all of them. */
export async function checkTablet(page, origin) {
  const failures = [];
  for (const [width, height] of SIZES) for (const lang of ['ar', 'en']) for (const spec of TABLET_PAGES) {
    const label = `marketing-tablet-${spec.name}-${width}-${lang}`;
    let problems;
    try {
      await page.setViewportSize({ width, height });
      // The address differs before the #, so each page starts fresh.
      await page.goto(`${origin}/marketing-ui-preview.html?lang=${lang}&tablet=${spec.name}-${width}${spec.query ?? ''}#${spec.route}`, { waitUntil: 'load', timeout: 180_000 });
      if (spec.open) await page.locator(spec.open).first().click({ timeout: 60_000 });
      await page.locator(spec.ready).first().waitFor({ state: 'visible', timeout: 60_000 });
      const readNow = async () => {
        await page.evaluate(() => document.fonts.ready);
        await page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 300))); }));
        return page.evaluate(read, [spec.box ?? '.mw-page', (spec.wide ?? []).map(({ box }) => box)]);
      };
      problems = await readNow();
      if (spec.press) {
        await page.locator(spec.press).first().click({ timeout: 15_000 }).catch(() => { throw new Error(`${spec.press} could not be pressed`); });
        await page.locator(spec.said).first().waitFor({ state: 'visible', timeout: 15_000 }).catch(() => { throw new Error(`no message after pressing ${spec.press}`); });
        await page.locator(spec.ready).first().waitFor({ state: 'visible', timeout: 15_000 }).catch(() => { throw new Error(`the data is gone from the screen after pressing ${spec.press}`); });
        problems.push(...(await readNow()).map((problem) => `after a press: ${problem}`));
      }
    } catch (error) { problems = [`could not be read: ${error.message.split('\n')[0]}`]; }
    if (problems.length) { failures.push(`${label}: ${problems.join('; ')}`); console.log(`FAIL ${label}: ${problems.join('; ')}`); }
    else console.log(`ok ${label}: no table or list wider than its box, every button whole, no sideways scroll${spec.press ? ', and the same after a press' : ''}`);
  }
  return failures;
}

async function main() {
  const at = process.argv.indexOf('--origin');
  const server = at > 0 ? { origin: process.argv[at + 1] } : await startMarketingPreview();
  const browser = await chromium.launch({ executablePath: process.env.DESIGN_BROWSER_EXE || chromium.executablePath(), headless: true });
  try {
    const failures = await checkTablet(await browser.newPage({ reducedMotion: 'reduce' }), server.origin);
    if (failures.length) { console.error(`${failures.length} tablet checks failed.`); process.exitCode = 1; }
  } finally {
    await browser.close();
    server.child?.kill();
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main();
