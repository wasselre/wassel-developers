#!/usr/bin/env node
/**
 * Rendered check of Wassel HQ's product area (docs/hq/products.md) on its sample data: the real control migrations in
 * the page, so every save goes through the real database rules. Starts HQ on a free port bound to 127.0.0.1 (or uses
 * HQ_PREVIEW_URL) and:
 *   - walks one goal from an idea to live in English: "+", a goal, its plan proposed and agreed, "Done when", building,
 *     sent for checking, a line that fails and comes back, works, live; a discussion with a comment on a chosen line and
 *     a decision; a document in two versions with their difference; postponing with who it holds up; a problem report;
 *   - opens every page of the area at 390×844 and 1366×900 in Arabic and English: no sideways scroll, no text under
 *     14 px, no button under 40 px (44 on a phone), no page error, no request leaving the preview;
 *   HQ_SHOTS=<folder> keeps a picture of each page; HQ_WALK_ONLY=1 runs only the walk. Failed and refused reads are in
 *   control/test/hq-products-view.test.tsx.
 * Exits 1 on failure.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { openSteadyPage, settle } from '../../../scripts/product/check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const shots = process.env.HQ_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const problems = [];
const fail = (where, what) => { problems.push(`${where}: ${what}`); console.log(`FAIL ${where}: ${what}`); };

const executable = [process.env.DESIGN_BROWSER_EXE, chromium.executablePath(), '/Applications/Chromium.app/Contents/MacOS/Chromium', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'].find((path) => path && existsSync(path));
if (!executable) throw new Error('No Chromium found: set DESIGN_BROWSER_EXE');

const freePort = () => new Promise((resolve, reject) => {
  const server = createServer(); server.once('error', reject);
  server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); });
});
let origin = process.env.HQ_PREVIEW_URL?.replace(/\/$/, '');
let vite;
if (!origin) {
  const port = await freePort(); origin = `http://127.0.0.1:${port}`;
  vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--config', 'control/app/vite.config.ts', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: root, env: { ...process.env, VITE_CONTROL_FAKE: '1' }, stdio: 'ignore' });
  for (let tries = 0; ; tries += 1) {
    try { if ((await fetch(origin)).ok) break; } catch { /* still starting */ }
    if (tries > 100) throw new Error('HQ did not start');
    await new Promise((done) => setTimeout(done, 300));
  }
}

const browser = await chromium.launch({ executablePath: executable });
async function open(where, size, language) {
  const { context, page } = await openSteadyPage(browser, { viewport: { width: size[0], height: size[1] }, hasTouch: size[0] < 768 });
  page.setDefaultTimeout(20_000);
  page.on('pageerror', (error) => fail(where.name, `page error: ${error.message}`));
  page.on('request', (request) => { const url = request.url(); if (!url.startsWith(origin) && !/^(data|blob|about):/.test(url)) fail(where.name, `request left the preview: ${new URL(url).origin}`); });
  // Drawn before React mounts, so the sample opens in the asked language.
  await page.goto(`${origin}/#/turn`);
  await page.getByRole('heading', { name: 'المطلوب مني', level: 1 }).waitFor({ timeout: 90_000 });
  if (language === 'en') {
    if (size[0] < 768) await page.getByRole('button', { name: 'المزيد' }).last().click();
    await page.getByRole('button', { name: 'English' }).last().click();
    if (size[0] < 768) await page.keyboard.press('Escape');
    await page.getByRole('heading', { name: 'My turn', level: 1 }).waitFor();
  }
  return { context, page };
}
const go = async (page, hash) => { await page.evaluate((next) => { window.location.hash = next; }, hash); };

async function step(name, page, work) {
  try { await work(); console.log(`ok   ${name}`); } catch (error) {
    fail(name, error.message.split('\n').slice(0, 3).join(' '));
    if (shots) await page.screenshot({ path: join(shots, `fail-${name.replace(/\W+/g, '-')}.png`) }).catch(() => undefined);
    await page.keyboard.press('Escape').catch(() => undefined);
  }
}

async function walk() {
  const where = { name: 'walk' };
  const { context, page } = await open(where, [1366, 900], 'en');
  const button = (name, exact = true) => page.getByRole('button', { name, exact });
  const dialog = () => page.getByRole('dialog').last();
  const inside = (name, exact = true) => dialog().getByRole('button', { name, exact });
  const gone = () => page.waitForFunction(() => !document.querySelector('[role="dialog"]'));
  const heading = (name) => page.getByRole('heading', { name, level: 1 }).waitFor();
  const plus = async (what) => { await button('Add').first().click(); await dialog().getByRole('button', { name: what }).click(); };
  const write = (label, text) => dialog().getByRole('textbox', { name: label }).first().fill(text);
  const pick = async (label, search, option) => {
    await dialog().getByRole('button', { name: label }).or(dialog().getByRole('combobox', { name: label })).first().click();
    await page.getByPlaceholder('Search the list').fill(search);
    await page.getByRole('option', { name: option }).first().click();
  };
  const closed = async (name) => { const it = button(name).first(); await it.waitFor(); if ((await it.getAttribute('aria-disabled')) !== 'true' && !(await it.isDisabled())) throw new Error(`"${name}" is open too early`); };
  const closedIn = async (name) => { const it = inside(name); if ((await it.getAttribute('aria-disabled')) !== 'true' && !(await it.isDisabled())) throw new Error(`"${name}" is open before the plan is chosen`); };
  const menu = async (name) => { await page.getByRole('button', { name: /^(More|Actions|More actions)$/ }).first().click(); await page.getByRole('menuitem', { name }).click(); };
  const shot = async (name) => { if (shots) await page.screenshot({ path: join(shots, `walk-${name}.png`) }); };
  const place = () => page.evaluate(() => window.location.hash);
  let goal = '';

  await step('a product with its two leads', page, async () => {
    await go(page, '#/products'); await heading('Products');
    await button('New product').click();
    await write('Arabic name', 'منتج التجربة'); await write('English name', 'Walk product');
    for (const name of ['Product manager', 'Technical lead']) await dialog().getByRole('group', { name }).or(dialog().getByRole('radiogroup', { name })).getByText(/المالك/).click();
    await shot('product-form');
    await inside('Save').click(); await gone();
  });
  await step('the products table answers at a glance, and its cells open their own places', page, async () => {
    await go(page, '#/products'); await heading('Products');
    const row = (name) => page.getByRole('row').filter({ has: page.getByRole('link', { name, exact: true }) });
    const fresh = row('Walk product'); await fresh.waitFor();
    if ((await fresh.getByText('None', { exact: true }).count()) !== 2) throw new Error('a new product does not say that it has no plans');
    await fresh.getByText('No goals yet').waitFor(); await shot('glance');
    const part = row('Engineering agent');
    await part.getByRole('link', { name: /^Business plan: Engineering agent, Agreed$/ }).click(); await page.waitForFunction(() => window.location.hash.startsWith('#/doc/'));
    await go(page, '#/products'); await part.getByRole('link', { name: /^Discussions: Engineering agent, \d+, \d+ new message/ }).click();
    await page.waitForFunction(() => /^#\/product\/.+tab=discussions/.test(window.location.hash));
    await go(page, '#/products'); await part.click({ position: { x: 300, y: 4 } }); await heading('Engineering agent');
  });
  await step('+ makes a goal under it', page, async () => {
    await plus(/New goal/);
    await write('Goal name', 'Sample walk goal'); await write('What do we want?', 'A person can finish the whole walk');
    await dialog().getByLabel(/Done when/).fill('The first thing works');
    await pick(/^Product/, 'Walk', /Walk product/);
    await dialog().getByRole('group', { name: 'Responsible' }).or(dialog().getByRole('radiogroup', { name: 'Responsible' })).getByText(/التقني/).click();
    await inside('Create the goal').click();
    await heading('Sample walk goal'); goal = await place();
  });
  await step('no building without an agreed plan', page, async () => { await button('Start planning').click(); await closed('Start building'); });
  await step('the plan is written and agreed', page, async () => {
    await button('Write the technical plan').first().click();
    await write('Summary in three lines', 'One short way through.');
    await write('The plan', '## Steps\n1. Open the page\n2. Try the button\n3. Read the answer');
    await inside('Send to be agreed').click(); await gone();
    await page.getByText('One short way through.').first().waitFor(); await shot('plan');
  });
  await step('a line of the plan is chosen by keyboard and commented on', page, async () => {
    await plus(/discussion/i); await write('Title', 'Walk talk'); await dialog().getByRole('textbox').last().fill('About the plan'); await closedIn('Send');
    await dialog().getByText('Technical plan of the goal «Sample walk goal»').click(); await inside(/Start|Send|Post|Save/).click(); await heading('Walk talk');
    await page.locator('.pr-place').getByRole('link', { name: 'Technical plan of the goal' }).waitFor(); await page.getByRole('link', { name: 'Walk product' }).waitFor(); await shot('talk-place');
    await page.getByRole('button', { name: 'More actions' }).first().click(); await page.getByRole('menuitem', { name: 'Plan beside it' }).click();
    await page.locator('.pr-choose').first().focus(); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
    await page.getByRole('button', { name: /Comment on this/ }).click(); await page.locator('blockquote, .pr-quote').getByText('Open the page').first().waitFor();
    await go(page, goal);
  });
  await step('a business plan changes, its first version stays, and the technical plan is looked at again', page, async () => {
    await button('Write the business plan').click(); await write('Summary in three lines', 'Anyone can finish it.'); await write('The plan', '## Who\nA new employee');
    await inside('Send to be agreed').click(); await gone();
    await page.getByText('Anyone can finish it.').first().waitFor();
    await closed('Start building'); await shot('two-plans');
    await button('It still fits').click(); await button('It still fits').waitFor({ state: 'detached' });
    await page.goto(`${origin}/${goal}`); await heading('Sample walk goal');
    await page.getByRole('button', { name: 'Full view' }).first().click(); await inside('Open the plan’s page').click(); await heading(/^Business plan/);
    await button('Propose a change').click(); await write('What changed and why?', 'Two people now'); await write('The plan', '## Who\nTwo new employees'); await inside('Send to be agreed').click(); await gone();
    await go(page, goal); await heading('Sample walk goal'); await button('Versions (2)').click(); await shot('versions');
    await dialog().getByRole('button', { name: /Version 1/ }).click();
    await page.getByText('This is an earlier version, kept as it was.').waitFor(); await page.getByText('A new employee').first().waitFor(); await shot('old-version');
    await go(page, goal); await heading('Sample walk goal'); await button('It still fits').click(); await button('It still fits').waitFor({ state: 'detached' });
  });
  await step('building, then sent for checking', page, async () => {
    await button('Start building').click();
    await button('Send for checking').click();
    await write('Link on TEST', 'https://example.test/walk'); await write('How to try it', 'Open it and press the button');
    await inside('Send for checking').click(); await gone();
    await closed('Mark it live');
  });
  await step('a line that does not work goes back, then works', page, async () => {
    await button('Doesn’t work').click(); await write('What happened?', 'The button does nothing');
    await inside('Return to the builder').click(); await gone();
    await page.getByText('The button does nothing').first().waitFor(); await shot('failed-line');
    await button('Send for checking').first().click(); await inside('Send for checking').click(); await gone();
    await button('Works').click(); await button('Mark it live').click(); await inside(/Yes|live/i, false).last().click(); await gone();
    await page.getByText('Live', { exact: true }).first().waitFor();
  });
  await step('+ reports a problem on it, and a decision', page, async () => {
    await go(page, goal); await heading('Sample walk goal');
    await plus(/Report a problem/); await write('Title', 'Walk problem'); await write('Message', 'It is slow **today**');
    await inside('Send').click(); await heading('Walk problem');
    await page.getByRole('textbox', { name: 'Your message' }).fill('It is faster now'); await button('Send').click();
    await page.getByText('It is faster now').first().waitFor(); await shot('discussion');
    await plus(/Save a decision/); await write('What did we decide?', 'We keep it as it is'); await inside('Save the decision').click(); await gone();
    await go(page, `${goal.split('?')[0]}?tab=decisions`); await page.getByText('We keep it as it is').first().waitFor();
  });
  await step('+ keeps a document, and its versions differ', page, async () => {
    await plus(/Upload a document/); await write('Document name', 'Walk notes'); await write('Text', 'First line\nSecond line');
    await inside('Save').click(); await heading('Walk notes');
    await button('New version').click(); await write('What changed and why?', 'A clearer second line'); await write('Text', 'First line\nA better second line');
    await inside('Save').click(); await gone();
    await button(/difference|what changed|compare/i, false).first().click();
    await page.locator('.pr-diff').getByText('A better second line').waitFor(); await shot('difference');
  });
  await step('+ updates “Now”', page, async () => {
    await go(page, goal); await heading('Sample walk goal');
    await plus(/Update “Now”/); await inside('Next').click();
    await write('Where do things stand?', 'Everything works.\nNothing is waiting.'); await inside('Save').click(); await gone();
    await page.getByText('Nothing is waiting.').first().waitFor();
  });
  await step('postponing shows what it holds up', page, async () => {
    await go(page, '#/products'); await heading('Products');
    const target = await page.evaluate(() => [...document.querySelectorAll('a[href^="#/goal/"]')].map((a) => a.getAttribute('href'))[0]);
    await go(page, target ?? '#/turn'); if (!target) await page.locator('a[href^="#/goal/"]').first().click();
    await button('Send for checking').or(button('Mark it live')).or(button('Start building')).or(button('Start planning')).first().waitFor();
    await menu(/Change state or postpone/); await dialog().getByText('Postponed').click(); await shot('postpone');
    await write('Reason', 'Waiting for the walk'); await inside('Save').click(); await gone();
    await page.getByText('Postponed').first().waitFor();
  });
  await step('My turn is settled by Seen', page, async () => {
    await go(page, '#/turn'); await heading('My turn'); await button(/^Seen:/, false).first().waitFor();
    const name = await button(/^Seen:/, false).first().getAttribute('aria-label');
    await button(name).click(); await button(name).waitFor({ state: 'detached' });
    await button('Undo').click(); await button(name).waitFor();
  });
  await context.close();
}

const PAGES = ['turn', 'products', 'dashboard', 'account', 'account/notifications', 'account/claude'];
async function sweep(size, language) {
  const phone = size[0] < 768;
  const where = { name: `${language} ${size.join('x')}` };
  const { context, page } = await open(where, size, language);
  await go(page, '#/products'); await page.locator('main a[href^="#/product/"], main [data-product]').first().waitFor().catch(() => undefined);
  const list = [...PAGES];
  // One of each kind of page, found through the pages themselves.
  for (const [from, kind] of [['products', 'product'], ['turn', 'goal'], ['turn', 'discussion']]) {
    await go(page, `#/${from}`); await settle(page, from);
    const href = await page.evaluate((name) => [...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')).find((h) => h.startsWith(`#/${name}/`)), kind);
    if (href) list.push(href.slice(2)); else fail(where.name, `no ${kind} to open from ${from}`);
  }
  // A plan's own page, and a goal whose plans changed, reached the way a person does.
  const goalPath = list.find((path) => path.startsWith('goal/'));
  if (goalPath) {
    const ar = language === 'ar';
    await go(page, `#/${goalPath}`); await page.getByRole('button', { name: ar ? 'عرض كامل' : 'Full view', exact: true }).first().click();
    await page.getByRole('dialog').getByRole('button', { name: ar ? 'فتح صفحة الخطة' : 'Open the plan’s page' }).click(); await page.waitForFunction(() => window.location.hash.startsWith('#/doc/'));
    list.push((await page.evaluate(() => window.location.hash)).slice(2));
    await go(page, `#/${goalPath}?tab=relations`); await page.locator('main a[href^="#/goal/"]').filter({ hasText: 'قراءة قوائم الأسعار' }).first().click();
    await page.getByRole('heading', { name: 'قراءة قوائم الأسعار', level: 1 }).waitFor();
    const talk = page.locator('main a[href^="#/discussion/"]').first(); await talk.waitFor();
    list.push(`${(await talk.getAttribute('href')).slice(2)}#beside`);
  }
  for (const spot of list) {
    const [path, beside] = spot.split('#');
    const label = `${where.name} ${path.split('/')[0]}${path.startsWith('account/') ? `-${path.split('/')[1]}` : ''}${beside ? ' beside' : ''}`;
    await go(page, `#/${path}`);
    await page.waitForTimeout(700); await settle(page, label);
    if (beside) {
      await page.getByRole('button', { name: /^(More actions|إجراءات أخرى)$/ }).filter({ visible: true }).first().click();
      await page.getByRole('menuitem', { name: /Plan beside it|عرض الخطة بجانب النقاش/ }).click(); await page.locator('.pr-side-by-side--two .pr-choose, .pr-side-by-side--two .pr-rich').first().waitFor(); await settle(page, label);
    }
    const found = await page.evaluate((min) => {
      const seen = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.opacity !== '0' && !el.closest('.sr-only'); };
      const words = (el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      const main = document.querySelector('main') ?? document.body;
      return {
        wide: document.documentElement.scrollWidth - window.innerWidth,
        heading: document.querySelector('h1')?.textContent ?? '',
        // The shared step bar keeps its own small size on every page of the product.
        small: [...main.querySelectorAll('*')].filter((el) => words(el) && seen(el) && !el.closest('.standard-stage-bar') && parseFloat(getComputedStyle(el).fontSize) < 14).slice(0, 4).map((el) => `${getComputedStyle(el).fontSize} "${el.textContent.trim().slice(0, 40)}"`),
        short: [...main.querySelectorAll('button, [role="tab"], a[href^="#/"]')].filter((el) => seen(el) && !el.closest('p, li p, .pr-text, nav[aria-label]') && el.getBoundingClientRect().height < min - 0.5).slice(0, 4).map((el) => `${Math.round(el.getBoundingClientRect().height)}px "${(el.getAttribute('aria-label') ?? el.textContent).trim().slice(0, 40)}"`),
        logo: [...document.querySelectorAll('img[src="/hq/logo.svg"]')].some((img) => { const box = img.closest('a')?.getBoundingClientRect(); return seen(img) && img.naturalWidth > 0 && box?.width >= min && box.height >= min; }),
        underlined: [...main.querySelectorAll('a')].filter((el) => seen(el) && getComputedStyle(el).textDecorationLine.includes('underline')).length,
      };
    }, phone ? 44 : 40);
    if (!found.heading) fail(label, 'no page heading');
    if (!found.logo) fail(label, 'the HQ logo does not show, or is too small to tap');
    if (found.wide > 1) fail(label, `scrolls sideways by ${found.wide}px`);
    for (const item of found.small) fail(label, `small text ${item}`);
    for (const item of found.short) fail(label, `low button ${item}`);
    if (found.underlined) fail(label, `${found.underlined} underlined links`);
    if (shots) await page.screenshot({ path: join(shots, `${label.replace(/\W+/g, '-')}.png`), fullPage: true });
  }
  await context.close();
}

try {
  // Each part has a browser context, and so a sample database, of its own: they run side by side.
  const sweeps = process.env.HQ_WALK_ONLY ? [] : [[1366, 900], [390, 844]].flatMap((size) => ['ar', 'en'].map((language) => sweep(size, language)));
  const ended = await Promise.allSettled([walk(), ...sweeps]);
  for (const part of ended) if (part.status === 'rejected') fail('run', String(part.reason?.message ?? part.reason).split('\n')[0]);
} finally {
  await browser.close();
  vite?.kill();
}
console.log(problems.length ? `\n${problems.length} problems` : '\nHQ products: all checks pass');
process.exitCode = problems.length ? 1 : 0;
