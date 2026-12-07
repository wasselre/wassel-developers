#!/usr/bin/env node
/*
 * Rendered check for the eight Property management places (owner decision 2026-12-06, docs/property-management.md
 * «Places»), on synthetic data only. Starts its own Vite on a free 127.0.0.1 port, opens property-management-preview.html
 * at a real address (&at=, so the browser's own history drives redirects, Close and Back) at 390×844 and 1366×900 in
 * Arabic and English, and checks:
 * - the bar is the eight places in the map's order, and nothing links to the four sections that left it;
 * - Today's «اتفاقيات بانتظار الاعتماد» (drafts first) and «طلبات التعاقد» (open requests only) cards, and the
 *   agreement ending soon, open their record over Today; Close returns to Today with the record gone from the address;
 * - «اتفاقية جديدة» opens the editor over Today (blank), over a unit waiting for one (its owner and unit) and over the
 *   owner page (that owner); the agreement record shows its papers card;
 * - old addresses (agreements, a record, a contract request, ejar, what Ejar supports, imports, papers) land on the new
 *   homes, keeping the open record;
 * - Settings carries the moved cards; Leasing's «إيجار» view lists the steps and opens a step;
 * - access (Today opens for pm.today.view, pm.agreements.view or pm.requests.view; each card for its own key): a Today-only
 *   role gets Today's feed with no agreement cards, and an old record link says which permission it needs; a
 *   requests-only role gets Today with «طلبات التعاقد» alone; an import-only person (none of Today's keys) gets no Today,
 *   only Settings with earlier imports and «استيراد جديد»; the seeded contracts officer (no pm.today.view) first lands on
 *   Today and sees only the two cards;
 * - one main button at most, 44 px taps on a phone (40 on a computer), no sideways scroll, contrast and text size, no
 *   browser dropdown or date box, Latin digits, no console error, no request to another origin, /api or /rest.
 * PM_PLACES_PHONE_WIDTH changes the phone width; PM_PLACES_ONLY=390-ar runs one size and language. Exits 1 on failure.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { freePort, openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const PREVIEW = '/property-management-preview.html';
const SOURCE = '/src/dev/propertyManagementPreview.tsx';
const PHONE = Number(process.env.PM_PLACES_PHONE_WIDTH || process.env.DESIGN_PHONE_WIDTH || 390);
const isPhone = (width) => width < 768;
const PM = '/property-management/';
const PLACES = [
  ['today', 'اليوم', 'Today'], ['properties', 'الأملاك', 'Properties'], ['people', 'الأشخاص', 'People'], ['leasing', 'التأجير والعقود', 'Leasing'],
  ['rent', 'التحصيل', 'Collections'], ['finance', 'مالية الأملاك', 'Property finance'], ['maintenance', 'الصيانة', 'Maintenance'], ['settings', 'الإعدادات', 'Settings'],
];
const MOVED = ['agreements', 'ejar', 'papers', 'imports'];
const CONTRACTS_OFFICER = ['pm.agreements.view', 'pm.requests.view', 'pm.requests.manage', 'pm.requests.negotiate', 'pm.parties.view', 'pm.properties.view', 'pm.history.view'];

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

async function servesPreview(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
    return response.ok && (await response.text()).includes(SOURCE.slice(1));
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
  throw new Error('Vite did not serve the property management preview within 30 seconds');
}

/** Opens the preview at a real address: `at` is the app address, `extra` the preview's own switches. */
async function open(page, origin, width, lang, at, extra = '') {
  await page.setViewportSize({ width, height: isPhone(width) ? 844 : 900 });
  await page.goto(`${origin}${PREVIEW}?at=${encodeURIComponent(at)}&lang=${lang}${extra ? '&' + extra : ''}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await ready(page);
}

/** Until no screen shows its loading shapes. */
async function ready(page) {
  await page.waitForFunction(() => ![...document.querySelectorAll('.standard-screen-state')].some((s) => s.getAttribute('data-status') === 'loading'), null, { timeout: 10000 });
}

/**
 * How many «كما في» (the time of Today's own read, which only Today's feed has) the page shows: beside the refresh on a
 * computer, inside Today's ⓘ on a phone (P13.S9.2, the header keeps the title, ⓘ, refresh and views). `wait` waits for one.
 */
async function todayAsOf(page, width, lang, wait = false) {
  const t = (en, ar) => (lang === 'ar' ? ar : en), text = (scope) => scope.getByText(t('As of', 'كما في'), { exact: false });
  if (!isPhone(width)) {
    if (wait) await text(page).first().waitFor();
    return text(page).count();
  }
  // On a phone the time sits in Today's ⓘ: count the page as it stands, then the sheet, so the not-shown checks still
  // cover the whole page (RV-P13P-1) and the shown check needs the time inside the sheet.
  const onPage = await text(page).count();
  const help = page.getByRole('button', { name: t('About Today', 'شرح اليوم'), exact: true });
  if (!(await help.count())) return onPage;
  await help.first().click();
  const sheet = page.getByRole('dialog', { name: t('Today', 'اليوم'), exact: true });
  await sheet.waitFor();
  if (wait) await text(sheet).first().waitFor();
  const shown = await text(sheet).count();
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'hidden' });
  return onPage + shown;
}

const here = (page) => page.evaluate(() => window.location.pathname + window.location.search + window.location.hash);
async function expectAddress(page, label, test, description) {
  await page.waitForFunction((source) => new RegExp(source).test(window.location.pathname + window.location.search + window.location.hash), test.source, { timeout: 5000 })
    .catch(async () => { throw new Error(`${label}: address ${await here(page)} is not ${description}`); });
}
const card = (page, title) => page.locator('section.pm-standard__card:visible', { has: page.getByRole('heading', { name: title, exact: true }) });
const task = (page) => page.locator('.standard-task-page:visible');
/** The value a picker in the open task page shows ('' when it shows its placeholder). */
async function pickerValue(page, label) {
  const trigger = task(page).locator('[data-picker-trigger]', { has: page.locator('.standard-picker-trigger__label', { hasText: label }) }).first();
  await trigger.waitFor();
  const value = trigger.locator('.standard-picker-trigger__value');
  return (await value.evaluate((el) => el.classList.contains('standard-picker-trigger__value--empty'))) ? '' : (await value.innerText()).trim();
}
const rowKeys = (scope) => scope.locator('[data-row-key]').evaluateAll((elements) => [...new Set(elements.map((element) => element.getAttribute('data-row-key')))]);

/** At most one main button, tap sizes, no sideways scroll, contrast, text size, native controls and digits. */
async function checkBasics(page, label, width) {
  await settle(page, label);
  const phone = isPhone(width);
  const mainCount = await page.locator('button[data-tone="main"]:visible').count();
  if (mainCount > 1) throw new Error(`${label}: one-main-button found ${mainCount}`);
  const controls = await page.locator('button, a[href], [role="radio"], [role="tab"]').evaluateAll((elements) => elements.flatMap((element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    if (style.display === 'none' || style.visibility === 'hidden' || rect.width === 0 || rect.height === 0 || element.closest('[hidden],[inert]')) return [];
    return [{ label: element.getAttribute('aria-label') || element.textContent?.trim().slice(0, 40) || element.tagName, width: rect.width, height: rect.height }];
  }));
  const small = controls.filter((c) => c.width < (phone ? 44 : 0) || c.height < (phone ? 44 : 40));
  if (small.length) throw new Error(`${label}: tap-size ${small.slice(0, 6).map((c) => `${c.label} ${Math.round(c.width)}x${Math.round(c.height)}`).join(', ')}`);
  const overflow = await page.evaluate(() => ({ page: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), viewport: window.innerWidth }));
  if (overflow.page > overflow.viewport) throw new Error(`${label}: no-sideways-scroll ${overflow.page} > ${overflow.viewport}`);
  const contrast = await page.evaluate(() => {
    const parse = (value) => { const n = value.match(/[\d.]+/g)?.map(Number) || []; return { r: n[0] || 0, g: n[1] || 0, b: n[2] || 0, a: n.length > 3 ? n[3] : 1 }; };
    const over = (f, b) => ({ r: f.r * f.a + b.r * (1 - f.a), g: f.g * f.a + b.g * (1 - f.a), b: f.b * f.a + b.b * (1 - f.a), a: 1 });
    const lum = ({ r, g, b }) => { const c = (v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b); };
    const visible = (element) => { for (let e = element; e; e = e.parentElement) { const s = getComputedStyle(e); if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0 || e.hasAttribute('hidden')) return false; } return true; };
    const backgroundFor = (element) => {
      const layers = [];
      for (let e = element; e; e = e.parentElement) layers.push(parse(getComputedStyle(e).backgroundColor));
      let background = { r: 255, g: 255, b: 255, a: 1 };
      for (const layer of layers.reverse()) if (layer.a > 0) background = over(layer, background);
      return background;
    };
    const scope = document.querySelector('.standard-overlay__surface') || document.body;
    const failures = [];
    let checked = 0;
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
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
      const ratio = (Math.max(lum(over(fg, background)), lum(background)) + 0.05) / (Math.min(lum(over(fg, background)), lum(background)) + 0.05);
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
  const cut = await page.locator('.standard-status-chip, .standard-button').evaluateAll((elements) => elements
    .filter((element) => {
      const rect = element.getBoundingClientRect();
      if (rect.width === 0) return false;
      const cell = element.parentElement?.closest('td, th, .standard-data-list__card-fact, .standard-data-list__card-chip, .standard-data-list__card, .standard-overlay__surface');
      const outer = cell?.getBoundingClientRect();
      return element.scrollWidth > element.clientWidth + 1 || (outer && (rect.left < outer.left - 1 || rect.right > outer.right + 1));
    })
    .map((element) => element.textContent.trim().slice(0, 40)));
  if (cut.length) throw new Error(`${label}: cut-off text ${[...new Set(cut)].slice(0, 5).join(' | ')}`);
  if (await page.locator('select:visible, input[type="date"], input[type="datetime-local"], input[type="time"]').count()) throw new Error(`${label}: a browser dropdown or date box is on the screen`);
  if (/[٠-٩۰-۹]/.test(await page.locator('body').textContent())) throw new Error(`${label}: Arabic-Indic digits on screen`);
}

/** The place links the bar offers, in order: the shown tabs, then those under «المزيد». */
async function barPlaces(page) {
  const shown = await page.locator('.shell-tabs__nav a.shell-tabs__tab').evaluateAll((links) => links.map((link) => [link.getAttribute('href'), link.textContent.trim()]));
  const more = page.locator('.shell-tabs__more:visible');
  if (!(await more.count())) return shown;
  await more.click();
  const sheet = page.locator('.shell-tabs__sheet:visible');
  await sheet.waitFor();
  const rest = await sheet.locator('a').evaluateAll((links) => links.map((link) => [link.getAttribute('href'), link.textContent.trim()]));
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'hidden' });
  return [...shown, ...rest];
}

async function closeTask(page) {
  await task(page).locator('[data-task-back]').first().click();
  await task(page).waitFor({ state: 'hidden', timeout: 5000 });
}

/** The bar, Today's two agreement cards and the record opened over Today. */
async function checkToday(page, origin, width, lang) {
  const t = (en, ar) => (lang === 'ar' ? ar : en), label = `pm-places-today-${width}-${lang}`;
  await open(page, origin, width, lang, PM + 'today', 'places=1');
  const places = await barPlaces(page);
  const expected = PLACES.map(([key, ar, en]) => [PM + key, lang === 'ar' ? ar : en]);
  if (JSON.stringify(places) !== JSON.stringify(expected)) throw new Error(`${label}: the bar is ${JSON.stringify(places)}, expected the eight places ${JSON.stringify(expected)}`);
  for (const section of MOVED) if (await page.locator(`a[href^="${PM}${section}"]`).count()) throw new Error(`${label}: something still links to the retired section ${section}`);
  const waiting = card(page, t('Agreements waiting for approval', 'اتفاقيات بانتظار الاعتماد'));
  await waiting.waitFor();
  const order = await rowKeys(waiting);
  if (JSON.stringify(order) !== JSON.stringify(['a2', 'a3', 'a1'])) throw new Error(`${label}: waiting agreements are ${order}, expected drafts first (a2, a3) then a1 with terms waiting`);
  const requests = card(page, t('Contract requests', 'طلبات التعاقد'));
  const open_ = await rowKeys(requests);
  if (JSON.stringify(open_) !== JSON.stringify(['cr1', 'cr2'])) throw new Error(`${label}: open contract requests are ${open_}, expected cr1 and cr2 (an approved one is not waiting)`);
  await checkBasics(page, label, width);
  console.log(`ok PM-PLACES-BAR-TODAY ${label}`);

  // A waiting agreement opens over Today, shows its papers, and Close returns to Today.
  await waiting.locator('[data-row-key="a1"]').click();
  await expectAddress(page, label, /^\/property-management\/today\?.*pm-agreements-x-record=a1/, 'Today with the agreement open');
  await task(page).getByRole('heading', { name: 'MA-001', exact: true }).first().waitFor();
  await ready(page);
  if (!(await task(page).getByRole('heading', { name: t('Papers', 'الأوراق'), exact: true }).count())) throw new Error(`${label}: the agreement record has no papers card`);
  await checkBasics(page, `${label}-record`, width);
  await closeTask(page);
  await expectAddress(page, label, /^\/property-management\/today(?!.*pm-agreements-x-record)/, 'Today without the record');
  await waiting.waitFor();

  // The agreement ending soon opens the same record.
  await card(page, t('Agreements ending soon', 'اتفاقيات تنتهي قريباً')).locator('[data-row-key="a1"]').click();
  await task(page).getByRole('heading', { name: 'MA-001', exact: true }).first().waitFor();
  await closeTask(page);

  // An open contract request opens over Today.
  await requests.locator('[data-row-key="cr1"]').click();
  await expectAddress(page, label, /pm-agreements-x-request=cr1/, 'the contract request open');
  await task(page).getByRole('heading', { name: 'CR-0001', exact: true }).first().waitFor();
  await closeTask(page);

  // «جاهزية بدء الإدارة»: an approved request opens over Today, and Close returns to Today (RV-PL-01).
  const readyRequests = card(page, t('Ready to start management', 'جاهزية بدء الإدارة'));
  await readyRequests.locator('[data-row-key="cr3"]').click();
  await expectAddress(page, label, /^\/property-management\/today\?.*pm-agreements-x-request=cr3/, 'Today with the ready request open');
  await task(page).getByRole('heading', { name: 'CR-0001', exact: true }).first().waitFor();
  await closeTask(page);
  await expectAddress(page, label, /^\/property-management\/today(?!.*pm-agreements-x-request)/, 'Today without the ready request');
  await readyRequests.waitFor();

  // «اتفاقية جديدة» opens the editor over Today and closes back to it.
  await waiting.getByRole('button', { name: t('New agreement', 'اتفاقية جديدة'), exact: true }).click();
  await expectAddress(page, label, /pm-agreements-x-adding=new/, 'the new agreement open');
  await task(page).getByRole('heading', { name: t('New management agreement', 'اتفاقية إدارة جديدة'), exact: true }).first().waitFor();
  if (await pickerValue(page, t('The owner who signs', 'المالك الذي يوقّع'))) throw new Error(`${label}: the editor from Today does not start blank`);
  await checkBasics(page, `${label}-new`, width);
  await closeTask(page);
  await expectAddress(page, label, /^\/property-management\/today(?!.*pm-agreements-x-adding)/, 'Today without the editor');
  console.log(`ok PM-PLACES-TODAY-RECORDS ${label}`);
}

/** Old addresses land on the new homes, keeping the open record. */
async function checkRedirects(page, origin, width, lang) {
  const t = (en, ar) => (lang === 'ar' ? ar : en), label = `pm-places-redirects-${width}-${lang}`;
  const cases = [
    [PM + 'agreements', /^\/property-management\/today$/, null],
    [PM + 'agreements?pm-agreements-view=requests', /^\/property-management\/today$/, null],
    [PM + 'agreements?pm-agreements-x-record=a2', /^\/property-management\/properties\?pm-agreements-x-record=a2$/, () => task(page).getByRole('heading', { name: 'MA-002', exact: true }).first()],
    [PM + 'agreements?pm-agreements-x-request=cr2', /^\/property-management\/properties\?pm-agreements-x-request=cr2$/, () => task(page).getByRole('heading', { name: 'CR-0001', exact: true }).first()],
    [PM + 'imports', /^\/property-management\/settings#pm-imports$/, () => card(page, t('Earlier imports', 'الاستيرادات السابقة'))],
    [PM + 'papers', /^\/property-management\/settings#pm-papers$/, () => page.locator('#pm-papers')],
    [PM + 'ejar?pm-ejar-view=capabilities', /^\/property-management\/settings#pm-ejar-supports$/, () => card(page, t('What Ejar supports', 'ما يدعمه إيجار'))],
    [PM + 'ejar', /^\/property-management\/leasing\?pm-leasing-view=ejar$/, () => card(page, t('Ejar steps', 'خطوات إيجار'))],
    [PM + 'ejar?pm-ejar-x-record=op1', /^\/property-management\/leasing\?pm-leasing-view=ejar&pm-ejar-x-record=op1$/, () => task(page).first()],
    [PM + 'ejar?pm-ejar-operations-q=L-004', /^\/property-management\/leasing\?pm-leasing-view=ejar&pm-leasing-ejar-q=L-004$/, () => card(page, t('Ejar steps', 'خطوات إيجار')).locator('[data-row-key="op1"]')],
  ];
  for (const [at, expected, shown] of cases) {
    await open(page, origin, width, lang, at, 'places=1');
    await expectAddress(page, `${label} ${at}`, expected, expected.source);
    if (shown) await shown().waitFor({ timeout: 5000 }).catch(() => { throw new Error(`${label}: ${at} landed but its content did not show`); });
  }
  // An old paper link goes to its record with the return address (RV-PL-03); without the record's place it opens in
  // Settings' all-papers list with the paper.
  await open(page, origin, width, lang, PM + 'papers?pm-papers-x-paper=unit:u1:f1&returnTo=%2Fproperty-management%2Ftoday', 'places=1');
  await expectAddress(page, `${label} paper`, /^\/property-management\/properties\?unit=u1&returnTo=%2Fproperty-management%2Ftoday$/, 'the unit page with the return address');
  // The owner's picture (&places=1); without People it opens over Settings' list, which keeps it open.
  await open(page, origin, width, lang, PM + 'papers?pm-papers-x-paper=party:pa:qa-file-owner-id.svg', 'places=1&only=pm.papers.view');
  const paperInSettings = /^\/property-management\/settings\?pm-papers-x-paper=party%3Apa%3Aqa-file-owner-id\.svg#pm-papers$/;
  await expectAddress(page, `${label} paper-no-place`, paperInSettings, 'Settings with the paper (no People)');
  await page.locator('#pm-papers').waitFor({ timeout: 5000 });
  await ready(page);
  await expectAddress(page, `${label} paper-no-place`, paperInSettings, 'Settings still with the paper open');
  console.log(`ok PM-PLACES-REDIRECTS ${label}`);
}

/** Settings carries the moved cards; Leasing's Ejar view lists the steps and opens what Ejar supports read-only. */
async function checkHomes(page, origin, width, lang) {
  const t = (en, ar) => (lang === 'ar' ? ar : en), label = `pm-places-homes-${width}-${lang}`;
  await open(page, origin, width, lang, PM + 'settings', 'places=1');
  for (const title of [t('Office link to Ejar', 'ربط المكتب بإيجار'), t('Leases ready for Ejar', 'جاهزية العقود لإيجار'), t('What Ejar supports', 'ما يدعمه إيجار'), t('Earlier imports', 'الاستيرادات السابقة')]) {
    if (!(await page.getByRole('heading', { name: title, exact: true }).count())) throw new Error(`${label}: Settings has no «${title}»`);
  }
  if (!(await page.locator('#pm-papers').getByRole('heading', { name: new RegExp('^' + t('Papers', 'الأوراق')) }).count())) throw new Error(`${label}: Settings has no papers card`);
  await checkBasics(page, `${label}-settings`, width);
  await open(page, origin, width, lang, PM + 'leasing?pm-leasing-view=ejar', 'places=1');
  const steps = card(page, t('Ejar steps', 'خطوات إيجار'));
  await steps.waitFor();
  await steps.locator('[data-row-key="op1"]').waitFor();
  // «إيجار» is one of Leasing's views: chosen in the view row (or its More sheet on a phone), with Leasing's search box.
  if (!(await page.locator('.standard-list-controls [aria-pressed="true"]').filter({ hasText: t('Ejar', 'إيجار') }).count())) throw new Error(`${label}: Leasing's «إيجار» view is not the chosen view`);
  await checkBasics(page, `${label}-ejar`, width);
  const search = page.getByRole('searchbox', { name: t('Search the Ejar steps', 'ابحث في خطوات إيجار') }).or(page.getByLabel(t('Search the Ejar steps', 'ابحث في خطوات إيجار'), { exact: true })).first();
  await search.fill('zzz-none');
  await page.locator('.standard-list-controls__count').filter({ hasText: /\b0\b|٠/ }).first().waitFor();
  if (await steps.locator('[data-row-key="op1"]').count()) throw new Error(`${label}: the Ejar search did not narrow the steps`);
  await search.fill('');
  await steps.locator('[data-row-key="op1"]').waitFor();
  await steps.getByRole('button', { name: t('What Ejar supports', 'ما يدعمه إيجار'), exact: true }).click();
  await task(page).getByRole('heading', { name: t('What Ejar supports', 'ما يدعمه إيجار'), exact: true }).first().waitFor();
  await task(page).locator('[data-standard-row="create_contract"]').first().waitFor();
  if (await task(page).locator('[data-standard-row="create_contract"]').getByRole('button', { name: t('Update', 'تحديث'), exact: true }).count()) throw new Error(`${label}: what Ejar supports is not read-only from Leasing`);
  await closeTask(page);
  console.log(`ok PM-PLACES-HOMES ${label}`);
}

/** «اتفاقية جديدة» from a unit waiting for one, or from an owner's page, starts with that owner (and that unit); Close returns there. */
async function checkAgreementStart(page, origin, width, lang) {
  const t = (en, ar) => (lang === 'ar' ? ar : en), label = `pm-places-agreement-start-${width}-${lang}`;
  const owner = () => pickerValue(page, t('The owner who signs', 'المالك الذي يوقّع'));
  const unitsCovered = () => task(page).locator('section.pm-standard__card', { has: page.getByRole('heading', { name: t('Units covered', 'الوحدات المشمولة'), exact: true }) });
  await open(page, origin, width, lang, PM + 'properties?unit=u4', 'places=1');
  const next = page.locator('section[aria-labelledby="pm-unit-next"]');
  await next.getByRole('button', { name: t('New agreement', 'اتفاقية جديدة'), exact: true }).click();
  await expectAddress(page, label, /^\/property-management\/properties\?unit=u4&pm-agreements-x-adding=new$/, 'the new agreement over the unit');
  await task(page).getByRole('heading', { name: t('New management agreement', 'اتفاقية إدارة جديدة'), exact: true }).first().waitFor();
  if (await owner() !== 'مالك أ') throw new Error(`${label}: the editor from the unit does not start with its owner`);
  // A unit's tick names its building after it (RV6-1, pmUnitChoices: two units may share a name in different buildings).
  const court = unitsCovered().getByRole('checkbox', { name: /^Court 5(?: · .+)?$/ });
  await court.waitFor();
  if (!(await court.isChecked())) throw new Error(`${label}: the editor from the unit does not start with that unit`);
  if (await unitsCovered().getByRole('checkbox', { checked: true }).count() !== 1) throw new Error(`${label}: the editor from the unit ticks other units too`);
  await checkBasics(page, `${label}-unit`, width);
  // A draft left open is kept for the same start, with the edits made in it (BW-PL-10a): type a number, untick the unit,
  // Close, open the same «اتفاقية جديدة» again.
  const number = () => task(page).getByRole('textbox', { name: new RegExp('^' + t('Agreement number', 'رقم الاتفاقية')) }).first();
  await number().fill('MA-KEEP');
  await unitsCovered().locator('label', { hasText: 'Court 5' }).click();
  if (await court.isChecked()) throw new Error(`${label}: Court 5 did not untick`);
  await closeTask(page);
  await expectAddress(page, label, /^\/property-management\/properties\?unit=u4$/, 'the unit again');
  await next.getByRole('button', { name: t('New agreement', 'اتفاقية جديدة'), exact: true }).click();
  await task(page).getByRole('heading', { name: t('New management agreement', 'اتفاقية إدارة جديدة'), exact: true }).first().waitFor();
  if (await number().inputValue() !== 'MA-KEEP') throw new Error(`${label}: the same start did not keep the draft left open`);
  await court.waitFor();
  if (await court.isChecked()) throw new Error(`${label}: the same start did not keep the unit unticked in the draft left open`);
  await closeTask(page);
  // A different start (the owner page, reached without reloading) begins a fresh draft: nothing typed for the unit stays (BW-PL-10).
  await page.evaluate((to) => { window.history.pushState({}, '', to); window.dispatchEvent(new PopStateEvent('popstate')); }, PM + 'people?pm-people-x-record=pa&pm-people-x-role=owner');
  const agreementsCard = card(page, t('Management agreements', 'اتفاقيات الإدارة'));
  await agreementsCard.waitFor();
  await agreementsCard.getByRole('button', { name: t('New agreement', 'اتفاقية جديدة'), exact: true }).click();
  await task(page).getByRole('heading', { name: t('New management agreement', 'اتفاقية إدارة جديدة'), exact: true }).first().waitFor();
  if (await number().inputValue()) throw new Error(`${label}: a draft typed for the unit carried over to the owner page's start`);
  await unitsCovered().getByRole('checkbox').first().waitFor();
  if (await unitsCovered().getByRole('checkbox', { checked: true }).count()) throw new Error(`${label}: the unit's tick carried over to the owner page's start`);

  // A unit the editor's read does not list (past the first 200) still shows, first and ticked, with its name (BW-PL-10).
  await open(page, origin, width, lang, PM + 'properties?unit=u9', 'places=1');
  await next.getByRole('button', { name: t('New agreement', 'اتفاقية جديدة'), exact: true }).click();
  await task(page).getByRole('heading', { name: t('New management agreement', 'اتفاقية إدارة جديدة'), exact: true }).first().waitFor();
  const villa = unitsCovered().getByRole('checkbox', { name: /^Villa 9(?: · .+)?$/ });
  await villa.waitFor();
  if (!(await villa.isChecked())) throw new Error(`${label}: a started unit outside the read is not shown ticked`);
  const firstTick = await unitsCovered().getByRole('checkbox').first().evaluate((el) => el.closest('label')?.textContent ?? el.getAttribute('aria-label') ?? '');
  if (!firstTick.includes('Villa 9')) throw new Error(`${label}: the started unit outside the read is not shown first`);
  await checkBasics(page, `${label}-outside`, width);
  await closeTask(page);
  await expectAddress(page, label, /^\/property-management\/properties\?unit=u9$/, 'unit u9 again');

  await open(page, origin, width, lang, PM + 'people?pm-people-x-record=pa&pm-people-x-role=owner', 'places=1');
  const agreements = card(page, t('Management agreements', 'اتفاقيات الإدارة'));
  await agreements.waitFor();
  await agreements.getByRole('button', { name: t('New agreement', 'اتفاقية جديدة'), exact: true }).click();
  await expectAddress(page, label, /pm-people-x-record=pa.*pm-agreements-x-adding=new/, 'the new agreement over the owner page');
  await task(page).getByRole('heading', { name: t('New management agreement', 'اتفاقية إدارة جديدة'), exact: true }).first().waitFor();
  if (await owner() !== 'مالك أ') throw new Error(`${label}: the editor from the owner page does not start with that owner`);
  await unitsCovered().getByRole('checkbox').first().waitFor();
  if (await unitsCovered().getByRole('checkbox', { checked: true }).count()) throw new Error(`${label}: the editor from the owner page ticks units`);
  // The person record is a task page too; the editor stacks over it, and its own Close returns to the owner page.
  const editor = page.getByRole('region', { name: t('New management agreement', 'اتفاقية إدارة جديدة'), exact: true });
  await editor.locator('[data-task-back]').first().click();
  await editor.waitFor({ state: 'hidden', timeout: 5000 });
  await expectAddress(page, label, /^\/property-management\/people\?pm-people-x-record=pa&pm-people-x-role=owner$/, 'the owner page again');
  console.log(`ok PM-PLACES-AGREEMENT-START ${label}`);
}

/** Each moved view keeps its own permission; Today and Settings open for any of their cards' keys. */
async function checkAccess(page, origin, width, lang) {
  const t = (en, ar) => (lang === 'ar' ? ar : en), label = `pm-places-access-${width}-${lang}`;
  // A Today-only role (pm.today.view, neither pm.agreements.view nor pm.requests.view): Today with its feed, no agreement
  // or contract-request card, and an old record link says which permission it needs.
  const TODAY_ONLY = 'places=1&deny=pm.agreements.view,pm.requests.view';
  await open(page, origin, width, lang, PM + 'today', TODAY_ONLY);
  await expectAddress(page, label, /^\/property-management\/today/, 'Today for a Today-only role');
  if (!(await todayAsOf(page, width, lang, true))) throw new Error(`${label}: Today's read time is missing for a Today-only role`);
  for (const title of [t('Agreements waiting for approval', 'اتفاقيات بانتظار الاعتماد'), t('Contract requests', 'طلبات التعاقد')]) {
    if (await page.getByRole('heading', { name: title, exact: true }).count()) throw new Error(`${label}: «${title}» shows for a Today-only role`);
  }
  await open(page, origin, width, lang, PM + 'agreements?pm-agreements-x-record=a1', TODAY_ONLY);
  await expectAddress(page, label, /^\/property-management\/properties\?pm-agreements-x-record=a1$/, 'the record address over Properties');
  // The refusal is the standard no-access state on its own task page (S4, UI-PL-05), and the record is not shown.
  await task(page).locator('.standard-state--no-access').getByText(t('See management agreements', 'عرض اتفاقيات الإدارة'), { exact: false }).first().waitFor();
  if (await page.getByRole('heading', { name: 'MA-001', exact: true }).count()) throw new Error(`${label}: the agreement opened without pm.agreements.view`);
  // The refusal's own layout over Today, and its Close returns to Today.
  await open(page, origin, width, lang, PM + 'today?pm-agreements-x-record=a1', TODAY_ONLY);
  await task(page).locator('.standard-state--no-access').getByText(t('See management agreements', 'عرض اتفاقيات الإدارة'), { exact: false }).first().waitFor();
  if (await page.getByRole('heading', { name: 'MA-001', exact: true }).count()) throw new Error(`${label}: the agreement opened over Today without pm.agreements.view`);
  await checkBasics(page, `${label}-refused`, width);
  await closeTask(page);
  await expectAddress(page, label, /^\/property-management\/today(?!.*pm-agreements-x-record)/, 'Today after the refusal');

  // The responsible person with pm.agreements.view but not pm.requests.view still opens their ready request from Today,
  // as inside the old Agreements section (RV-PL-01).
  await open(page, origin, width, lang, PM + 'today', 'places=1&deny=pm.requests.view');
  await card(page, t('Ready to start management', 'جاهزية بدء الإدارة')).locator('[data-row-key="cr3"]').click();
  await task(page).getByRole('heading', { name: 'CR-0001', exact: true }).first().waitFor();
  await closeTask(page);
  await expectAddress(page, label, /^\/property-management\/today(?!.*pm-agreements-x-request)/, 'Today after the ready request');

  // A requests-only role: Today opens with «طلبات التعاقد» alone, its own key; no feed, money or agreements card.
  await open(page, origin, width, lang, PM + 'today', 'places=1&only=pm.requests.view');
  await expectAddress(page, label, /^\/property-management\/today/, 'Today for a requests-only role');
  await card(page, t('Contract requests', 'طلبات التعاقد')).waitFor();
  if (await page.getByRole('heading', { name: t('Agreements waiting for approval', 'اتفاقيات بانتظار الاعتماد'), exact: true }).count()) throw new Error(`${label}: the agreements card shows for a requests-only role`);
  if (await todayAsOf(page, width, lang)) throw new Error(`${label}: Today's feed shows without pm.today.view`);
  if (JSON.stringify((await barPlaces(page)).map(([href]) => href)) !== JSON.stringify([PM + 'today'])) throw new Error(`${label}: a requests-only role sees more than Today`);
  await checkBasics(page, `${label}-requests`, width);

  // An import-only person (none of Today's keys): no Today in the bar; Settings alone, earlier imports and a new import.
  await open(page, origin, width, lang, PM + 'today', 'only=pm.import');
  await expectAddress(page, label, /^\/property-management\/settings/, 'Settings (the only place an import-only person has)');
  const places = await barPlaces(page);
  if (JSON.stringify(places.map(([href]) => href)) !== JSON.stringify([PM + 'settings'])) throw new Error(`${label}: an import-only person sees ${JSON.stringify(places)}`);
  const imports = card(page, t('Earlier imports', 'الاستيرادات السابقة'));
  await imports.waitFor();
  if (await page.getByRole('heading', { name: t('Office link to Ejar', 'ربط المكتب بإيجار'), exact: true }).count()) throw new Error(`${label}: an import-only person sees the Ejar office card`);
  await checkBasics(page, `${label}-imports`, width);
  await imports.getByRole('button', { name: t('New import', 'استيراد جديد'), exact: true }).click();
  await task(page).getByRole('heading', { name: t('Import a portfolio', 'استيراد محفظة'), exact: true }).first().waitFor();

  // The seeded contracts officer (no pm.today.view): the first open of Property management lands on Today, which shows
  // only the two cards.
  await open(page, origin, width, lang, '/property-management', `places=1&only=${CONTRACTS_OFFICER.join(',')}`);
  await expectAddress(page, label, /^\/property-management\/today/, 'Today for the contracts officer');
  await card(page, t('Agreements waiting for approval', 'اتفاقيات بانتظار الاعتماد')).waitFor();
  await card(page, t('Contract requests', 'طلبات التعاقد')).waitFor();
  if (await todayAsOf(page, width, lang)) throw new Error(`${label}: Today's feed shows without pm.today.view`);
  if (await page.locator('.standard-screen-state[data-status="failed"]').count()) throw new Error(`${label}: Today shows a failed read for the contracts officer`);
  await checkBasics(page, `${label}-officer`, width);
  console.log(`ok PM-PLACES-ACCESS ${label}`);
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED pm-places rendered checks: no installed Chromium or Edge browser found';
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
    const outside = [];
    page.on('request', (request) => {
      const target = new URL(request.url());
      if (!['http:', 'https:'].includes(target.protocol)) return;
      if (target.origin !== server.origin || target.pathname.startsWith('/api/') || target.pathname.startsWith('/rest/')) outside.push(request.url());
    });
    const warnings = [];
    page.on('console', (message) => { if (['error', 'warning'].includes(message.type()) && !/favicon\.ico|Failed to load resource/.test(message.text())) warnings.push(message.text().slice(0, 200)); });
    page.on('pageerror', (error) => warnings.push(String(error).slice(0, 200)));
    for (const width of [PHONE, 1366]) {
      for (const lang of ['ar', 'en']) {
        if (process.env.PM_PLACES_ONLY && process.env.PM_PLACES_ONLY !== `${width}-${lang}`) continue;
        await checkToday(page, server.origin, width, lang);
        await checkRedirects(page, server.origin, width, lang);
        await checkHomes(page, server.origin, width, lang);
        await checkAgreementStart(page, server.origin, width, lang);
        await checkAccess(page, server.origin, width, lang);
      }
    }
    const real = warnings.filter((w) => !/SYNTHETIC|React Router Future Flag|\[preview\]/.test(w));
    if (real.length) throw new Error(`console warnings or errors: ${[...new Set(real)].slice(0, 5).join(' | ')}`);
    if (outside.length) throw new Error(`requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
    console.log('ok pm-places preview: no request to another origin, /api or /rest');
    console.log('pm-places rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(`FAIL pm-places rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
