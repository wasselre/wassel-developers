#!/usr/bin/env node
/*
 * Property management on a tablet and a phone, in the app's own frame (?frame=shell, sample data only).
 * The side menu takes 280 px, so at 820 a page has about 476 px; folded it has about 690. For every page, in Arabic and
 * English, it names:
 * - a box that scrolls sideways and holds a table or a button, and a button that is not whole;
 * - a card or a box of text squeezed until its words break into letters;
 * - a page that scrolls sideways, or on past its end.
 * "turned" opens the page wide (1180) and then turns the tablet upright, as a person does.
 *
 *   node scripts/product/pm-tablet.mjs [--out <folder>] [--pages rent,units] [--modes open,turned,landscape,closed,phone,wide] [--langs en,ar]
 *     [--origin http://127.0.0.1:5430] [--list] [--now 2026-12-13T12:00:00+03:00]
 * --now stops the clock, so two versions' pictures can be compared pixel by pixel.
 * --out also writes a full-height picture of each page and findings.json. --list reports without failing.
 * Words that end in «…» are listed as notes, never as failures: a row of a table may end so when the whole is in its title.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { freePort } from './check-design-rendered.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const PROPERTY = '/design-standard-property-preview.html', LEASE = '/design-standard-pm-lease-preview.html', DASHBOARD = '/pm-dashboard-preview.html';
const screen = (name, query = '') => `${PROPERTY}?screen=${name}${query && `&${query}`}`;

/** Every page of the workspace and its main records and tasks. */
export const PM_PAGES = [
  ['dashboard', `${DASHBOARD}?x=1`],
  ['today', screen('today')],
  ['today-assigned', screen('today', 'pm-today-view=assigned')],
  ['units', `${PROPERTY}?first=units`],
  ['unit', `${PROPERTY}?first=units&unit=u1`],
  ['unit-add', `${PROPERTY}?first=units&add=unit`],
  ['buildings', `${PROPERTY}?first=buildings&buildings=many`],
  ['building', `${PROPERTY}?first=buildings&building=b1`],
  ['building-unit', `${PROPERTY}?first=buildings&building=b1&unit=u1`],
  ['building-add', `${PROPERTY}?first=buildings&add=building`],
  ['people', screen('people')],
  ['person', screen('people', 'pm-people-x-record=synthetic-person-1')],
  ['tenant', `${LEASE}?view=person&id=pt`],
  ['owner', `${LEASE}?view=person&id=po`],
  ['leasing', screen('leasing')],
  ['leasing-enquiries', screen('leasing', 'pm-leasing-view=enquiries')],
  ['leasing-enquiry', screen('leasing', 'pm-leasing-view=enquiries&pm-leasing-x-record=enquiry-3')],
  ['lease', `${LEASE}?view=lease&id=la`],
  ['lease-approved', `${LEASE}?view=lease&id=lp`],
  ['lease-create', `${LEASE}?view=create&unit=u2`],
  ['inspection', screen('inspection')],
  ['agreements', screen('agreements')],
  ['agreement', screen('agreements', 'pm-agreements-x-record=agreement-1')],
  ['contract-requests', screen('agreements', 'requests=on&pm-agreements-view=requests')],
  ['ejar', screen('ejar')],
  ['ejar-capabilities', screen('ejar', 'pm-ejar-view=capabilities')],
  ['rent', screen('rent')],
  ['rent-deposits', screen('rent', 'pm-rent-view=deposits')],
  ['rent-deposit', screen('rent', 'pm-rent-view=deposits&pm-rent-x-settlement=settlement-1')],
  ['rent-refunds', screen('rent', 'refunds=1&pm-rent-view=refunds')],
  ['rent-lease', screen('rent', 'pm-rent-x-lease=rent-lease-1')],
  ['finance', screen('finance')],
  ...['balances', 'owners', 'bills', 'settlements', 'openings', 'periods', 'journals'].map((view) => [`finance-${view}`, screen('finance', `pm-finance-view=${view}`)]),
  ['finance-owner', screen('finance', 'pm-finance-view=owners&pm-finance-x-record=pa')],
  ['finance-bill', screen('finance', 'pm-finance-view=bills&pm-finance-x-record=finance-bill-posted')],
  ['finance-month', screen('finance', 'pm-finance-view=periods&pm-finance-x-record=2026-09')],
  ['repairs', screen('maintenance')],
  ['repair', screen('maintenance', 'case=quote-owner&pm-maintenance-x-record=maintenance-request-1')],
  ['contractor', screen('maintenance', 'pm-maintenance-x-contractor=maintenance-contractor-1')],
  ['settings', screen('settings')],
  ['imports', screen('imports')],
  ['import', screen('imports', 'pm-import-x-record=import-original-1')],
  ['papers', screen('papers')],
  ['portal-owner', screen('portal', 'role=owner')],
  ['portal-tenant', screen('portal', 'role=tenant')],
  ['portal-contractor', screen('portal', 'role=contractor')],
].map(([name, path]) => ({ name, path }));

const MODES = {
  open: { size: [820, 1180] },
  turned: { from: [1180, 820], size: [820, 1180] },
  landscape: { size: [1180, 820] },
  closed: { size: [820, 1180], query: '&menu=closed' },
  phone: { size: [390, 844] },
  wide: { size: [1366, 900] },
};

function read() {
  // An open record or task covers the page: then it is the page. Else the section's own content.
  const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 2 && r.height > 2 && e.checkVisibility({ visibilityProperty: true }); };
  const tasks = [...document.querySelectorAll('.standard-task-page, [role="dialog"]')].filter(seen);
  const page = tasks.at(-1) ?? document.querySelector('main');
  const problems = [], notes = [];
  if (!page) return { problems: ['nothing on the screen'], notes, room: 0 };
  const CONTROLS = 'button, a[href], [role="button"], select, input, textarea';
  // Left out: hidden things, and the tab strips and view switches, which measure themselves.
  const LEFT_OUT = '.standard-visually-hidden, .pm-money__sr, .shell-tabs__list, [role="tablist"], .standard-view-switch, [aria-hidden="true"], [inert]';
  const shown = (e) => seen(e) && !e.closest(LEFT_OUT);
  const words = (e) => (e.innerText || '').trim().replace(/\s+/g, ' ');
  const name = (e) => (e.getAttribute('aria-label') || words(e) || e.getAttribute('name') || e.tagName).trim().slice(0, 40);
  const called = (e) => `${e.tagName.toLowerCase()}${[...e.classList].filter((c) => !/[:[]/.test(c)).slice(0, 2).map((c) => `.${c}`).join('')}`;
  const cuts = (e) => getComputedStyle(e).overflowX !== 'visible';
  const edges = (e) => { const r = e.getBoundingClientRect(), left = r.left + e.clientLeft; return { left, right: left + e.clientWidth }; };
  const all = [page, ...page.querySelectorAll('*')].filter(shown);
  const controls = all.filter((e) => e.matches(CONTROLS));

  for (const box of all.filter(cuts)) {
    if (box.scrollWidth <= box.clientWidth + 1 || box.matches('input, textarea, select')) continue;
    const held = controls.filter((c) => c !== box && box.contains(c));
    if (!held.length && !box.querySelector('table')) continue;
    if (getComputedStyle(box).textOverflow === 'ellipsis') continue;
    const { left, right } = edges(box);
    const lost = held.find((c) => { const r = c.getBoundingClientRect(); return r.left < left - 1 || r.right > right + 1; });
    const heads = [...box.querySelectorAll('thead th')].filter((h) => { const r = h.getBoundingClientRect(); return r.left < left - 1 || r.right > right + 1; }).map(words).filter(Boolean);
    problems.push(`SWIPE ${called(box)} needs ${box.scrollWidth - box.clientWidth} px more${heads.length ? `; columns cut or out of sight: ${heads.join(', ')}` : ''}${lost && !heads.length ? `; «${name(lost)}» is out of sight` : ''}`);
  }
  const swiped = (e) => { for (let p = e.parentElement; p && p !== page.parentElement; p = p.parentElement) if (cuts(p) && p.scrollWidth > p.clientWidth + 1) return true; return false; };
  for (const control of controls) {
    if (swiped(control)) continue;
    const r = control.getBoundingClientRect();
    for (let e = control.parentElement; e; e = e === page ? null : e.parentElement) {
      if (!cuts(e)) continue;
      const { left, right } = edges(e);
      if (r.left < left - 1 || r.right > right + 1) { problems.push(`CUT «${name(control)}» by ${called(e)} (${Math.round(Math.max(left - r.left, r.right - right))} px)`); break; }
    }
    if (r.left < -1 || r.right > innerWidth + 1) problems.push(`CUT «${name(control)}» passes the screen's edge`);
  }
  // Squeezed: a word broken over two lines, or a card too thin to read. Long file names and codes may break.
  for (const e of all) {
    if (e.matches('textarea, input, option, select')) continue;
    for (const node of [...e.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim())) {
      for (const { 0: word, index } of node.textContent.matchAll(/[\p{L}\p{M}]{3,20}/gu)) {
        const range = document.createRange(); range.setStart(node, index); range.setEnd(node, index + word.length);
        const tops = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top / 4)));
        if (tops.size > 1 && !swiped(e)) { problems.push(`SQUEEZED «${word}» is broken over ${tops.size} lines in ${called(e.closest('h1, h2, h3, button, a, td, th, dd, dt, p, span') ?? e)}`); break; }
      }
    }
    const own = [...e.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim()).map((n) => n.textContent).join(' ').trim();
    if (own && cuts(e) && e.scrollWidth > e.clientWidth + 1) notes.push(`${own.slice(0, 50)}${e.closest('[title]') ? ' (whole in its title)' : ' (NOT in a title)'}`);
  }
  for (const card of all.filter((e) => e.matches('.pm-standard__card, .standard-key-figure, .standard-data-list__card'))) {
    const width = card.getBoundingClientRect().width;
    if (width < 120) problems.push(`SQUEEZED card «${name(card).slice(0, 30)}» is ${Math.round(width)} px wide`);
  }
  for (const e of [document.documentElement, document.body, document.querySelector('.main-content')].filter(Boolean)) {
    if (e.scrollWidth > e.clientWidth + 1) problems.push(`PAGE scrolls ${e.scrollWidth - e.clientWidth} px sideways (${called(e)})`);
  }
  if (page.matches('main')) {
    const spare = Math.round(document.documentElement.scrollHeight - Math.max(page.getBoundingClientRect().bottom + scrollY, innerHeight));
    if (spare > 40) problems.push(`EMPTY the page scrolls ${spare} px past its end`);
  }
  const inner = page.matches('main') ? page.querySelector('.pm-standard') ?? page : page;
  return { problems: [...new Set(problems)], notes: [...new Set(notes)], room: Math.round(inner.getBoundingClientRect().width) };
}

async function settle(page) {
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => new Promise((done) => {
    let timer; const end = () => { watch.disconnect(); clearTimeout(cap); done(); };
    const watch = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(end, 350); });
    watch.observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true });
    timer = setTimeout(end, 350); const cap = setTimeout(end, 6000);
  }));
}

async function start() {
  const port = await freePort();
  const child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--config', 'src/dev/screens/property/vite.config.mjs', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, FORCE_COLOR: '0' } });
  const origin = `http://127.0.0.1:${port}`;
  for (const end = Date.now() + 90_000; Date.now() < end;) {
    if (child.exitCode !== null) throw new Error(`Vite exited with code ${child.exitCode}`);
    try { if ((await fetch(origin + PROPERTY)).ok) return { origin, child }; } catch { /* not up yet */ }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  child.kill(); throw new Error('The preview did not start.');
}

async function main() {
  const wanted = arg('pages')?.split(','), out = arg('out');
  const pages = PM_PAGES.filter((p) => !wanted || wanted.includes(p.name));
  const modes = (arg('modes') ?? 'open,turned,landscape,closed,phone').split(','), langs = (arg('langs') ?? 'en,ar').split(',');
  const server = arg('origin') ? { origin: arg('origin') } : await start();
  const browser = await chromium.launch({ executablePath: process.env.DESIGN_BROWSER_EXE || chromium.executablePath(), headless: true });
  const found = [];
  if (out) mkdirSync(out, { recursive: true });
  try {
    for (const spec of pages) for (const mode of modes) for (const lang of langs) {
      const { size, from, query = '' } = MODES[mode], label = `${spec.name}-${mode}-${lang}`;
      const context = await browser.newContext({ viewport: { width: (from ?? size)[0], height: (from ?? size)[1] }, reducedMotion: 'reduce' });
      if (arg('now')) await context.clock.setFixedTime(new Date(arg('now')));
      const page = await context.newPage(), errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      let result;
      try {
        await page.goto(`${server.origin}${spec.path}&frame=shell&lang=${lang}${query}`, { waitUntil: 'load', timeout: 180_000 });
        await page.locator('main .pm-standard, main .pm-dashboard__panel, .standard-task-page, .pm-props').first().waitFor({ state: 'visible', timeout: 60_000 });
        await settle(page);
        if (from) { await page.setViewportSize({ width: size[0], height: size[1] }); await settle(page); }
        result = await page.evaluate(read);
        if (out) {
          const height = await page.evaluate(() => Math.max(document.documentElement.scrollHeight, ...[...document.querySelectorAll('.standard-task-page, .standard-task-page *')].filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowY)).map((e) => e.scrollHeight + 80)));
          await page.setViewportSize({ width: size[0], height: Math.min(Math.max(height, size[1]), 6000) });
          await settle(page);
          await page.screenshot({ path: join(out, `${label}.png`) });
        }
      } catch (error) { result = { problems: [`NOT READ: ${error.message.split('\n')[0]}`], notes: [], room: 0 }; }
      if (errors.length) result.problems.push(`ERROR ${errors[0]}`);
      found.push({ page: spec.name, mode, lang, ...result });
      console.log(`${result.problems.length ? 'FAIL' : 'ok  '} ${label} (${result.room} px)${result.problems.length ? `: ${result.problems.join('; ')}` : ''}`);
      await context.close();
    }
  } finally {
    if (out) writeFileSync(join(out, 'findings.json'), JSON.stringify(found, null, 1));
    await browser.close();
    server.child?.kill();
  }
  const bad = found.filter((f) => f.problems.length).length;
  console.log(`${found.length - bad} of ${found.length} are whole.`);
  if (bad && !process.argv.includes('--list')) process.exitCode = 1;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main();
