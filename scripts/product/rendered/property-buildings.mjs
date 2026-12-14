#!/usr/bin/env node
/*
 * Rendered check for «الأملاك» buildings first (prototype 2, changes 1, 2 and 4), on sample data only.
 * Starts its own Vite on a free 127.0.0.1 port, opens design-standard-property-preview.html?first=buildings at 390×844
 * and 1366×900 in Arabic and English, and checks: one main button at most, tap sizes (44 on a phone, 40 on a computer),
 * no sideways scroll, no browser dropdown or date box, no Arabic-Indic digits, no request to another origin, /api or
 * /rest; the buildings view (four numbers, problems first with their reason, the units-with-no-building row last,
 * a number opening the units view, back keeping the view (F5)); the building page (breadcrumb, units with tenant and
 * lease links, owners, maintenance, papers); editing a building with the New-building form, returning with «حُفظ», and
 * a stale save that keeps the person's change and takes the other one; the unit page (current lease, late payments as
 * a link, «لا عقد» on a vacant unit, editing the unit); money hidden by permission or by rent being off;
 * view-only access; the units-with-no-building page; the loading, empty, failed and no-access states. Exits 1 on failure.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const PREVIEW = '/design-standard-property-preview.html';
const SOURCE = '/src/dev/screens/property/preview.tsx';
const PHONE = Number(process.env.PROPERTY_PHONE_WIDTH || process.env.DESIGN_PHONE_WIDTH || 390);
const isPhone = (width) => width < 768;

function browserExecutable() {
  const configured = process.env.DESIGN_BROWSER_EXE || process.env.REVIEW_BROWSER_EXE;
  if (configured) return configured;
  return [
    chromium.executablePath(),
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge', '/usr/bin/google-chrome',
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
  const child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--config', 'src/dev/screens/property/vite.config.mjs', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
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
  throw new Error('Vite did not serve the properties preview within 30 seconds');
}

async function open(page, origin, width, query = '') {
  await page.setViewportSize({ width, height: isPhone(width) ? 844 : 900 });
  await page.goto(`${origin}${PREVIEW}?first=buildings${query ? `&${query}` : ''}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
}

async function ready(page) {
  await page.waitForFunction(() => {
    const states = [...document.querySelectorAll('.standard-screen-state')];
    return states.length > 0 && states.every((s) => s.getAttribute('data-status') !== 'loading');
  }, null, { timeout: 10000 });
}

/** At most one main button, tap sizes, no sideways scroll, no browser controls, Western digits. */
async function basics(page, label, width, mainAtMost = 1, surface = 'body') {
  await settle(page, label);
  const phone = isPhone(width);
  // One main button on the surface in front of the person: the page, or the open dialog when one is on top.
  const main = await page.locator(`${surface} button[data-tone="main"]:visible`).count();
  if (main > mainAtMost) throw new Error(`${label}: one-main-button found ${main}`);
  // UI-SP-02 / RV-DC-1 (P13.S9.4): a phone list card's text stays compact (three lines, four at most with a long English
  // state), not counting the shared card's row of outlined actions.
  if (phone) {
    const tall = await page.locator(`${surface} .standard-data-list__card`).evaluateAll((cards) => cards.map((card) => {
      const actions = card.querySelector('.standard-data-list__card-actions');
      return Math.round(card.getBoundingClientRect().height - (actions ? actions.getBoundingClientRect().height : 0));
    }).filter((h) => h > 140));
    if (tall.length) throw new Error(`${label}: phone cards are too tall without their actions (${tall.join(', ')} px; at most 140)`);
  }
  const small = await page.locator('button, a[href]').evaluateAll((elements, isPhoneWidth) => elements.flatMap((element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    if (style.display === 'none' || style.visibility === 'hidden' || rect.width === 0 || rect.height === 0) return [];
    if (element.closest('.property-preview__note')) return [];
    // A record link is a tap target on a phone (44 px); on a computer a link inside a table cell or running text is read
    // as text. Breadcrumb links are the shared PageTop's.
    if (element.matches('a') && element.closest('nav')) return [];
    if (element.matches('a') && !isPhoneWidth && element.closest('p, td, .pm-props__lines, .pm-props__facts')) return [];
    if (element.matches('a:not(.pm-props__link)') && element.closest('p, td, .standard-data-list__card')) return [];
    const tooSmall = rect.height < (isPhoneWidth ? 44 : 40) || (isPhoneWidth && rect.width < 44);
    return tooSmall ? [`${element.textContent?.trim().slice(0, 30)} ${Math.round(rect.width)}x${Math.round(rect.height)}`] : [];
  }), phone);
  if (small.length) throw new Error(`${label}: tap-size ${small.slice(0, 5).join(', ')}`);
  const overflow = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth);
  if (overflow > 0) throw new Error(`${label}: no-sideways-scroll overflow ${overflow}px`);
  if (await page.locator('select, input[type="date"], input[type="datetime-local"], input[type="time"]').count()) throw new Error(`${label}: a browser dropdown or date box is on the screen`);
  if (/[٠-٩۰-۹]/.test(await page.locator('main').textContent())) throw new Error(`${label}: Arabic-Indic digits on screen`);
}

const calls = (page) => page.evaluate(() => window.propertyBuildingsCalls.map((c) => ({ ...c })));
const text = (page) => page.locator('main').textContent();
const expectText = async (page, label, words) => {
  const body = await text(page);
  for (const w of words) if (!body.includes(w)) throw new Error(`${label}: «${w}» is not on the screen`);
};
const W = (ar, en, lang) => (lang === 'ar' ? ar : en);

/**
 * A header action (P13.S1.2, S9.2): a button in the header row on a computer; on a phone the secondary action and the
 * rest sit in the bottom bar's «إجراءات أخرى» sheet, and the action must be there.
 */
async function headerAction(page, width, name, label) {
  if (!isPhone(width)) return page.getByRole('button', { name, exact: true }).click();
  const more = page.locator('.standard-page-top__phone-bar .standard-actions-menu__trigger');
  if (!await more.count()) throw new Error(`${label}: the phone bottom bar has no «إجراءات أخرى» for «${name}»`);
  await more.click();
  const item = page.getByRole('menuitem', { name, exact: true });
  await item.waitFor({ state: 'visible' });
  await item.click();
}

/** P5.1: the shared «تم الحفظ» receipt after an edit: on the edit button on a computer; as the header's status line on a phone, where the edit sits in the menu. */
async function savedShown(page, width, text) {
  if (!isPhone(width)) return page.getByRole('button', { name: text, exact: true }).waitFor({ state: 'visible' });
  await page.locator('.pm-props__head [role="status"]', { hasText: text }).waitFor({ state: 'visible' });
}

async function checkBuildingsView(page, origin, width, lang) {
  const label = `buildings-${width}-${lang}`;
  await open(page, origin, width, lang === 'en' ? 'lang=en' : '');
  await ready(page);
  if (await page.locator('.pm-props').first().getAttribute('dir') !== (lang === 'ar' ? 'rtl' : 'ltr')) throw new Error(`${label}: wrong direction`);
  const figures = page.getByRole('group', { name: W('أرقام المحفظة', 'Portfolio numbers', lang), exact: true });
  if (await figures.locator('.standard-key-figure').count() !== 4) throw new Error(`${label}: expected four portfolio numbers`);
  // G1 (owner, 7 Dec): the boxes open their lists and never filter: a chevron, never pressed.
  if (await figures.locator('.standard-key-figure--open').count() !== 4) throw new Error(`${label}: a portfolio number does not open its list`);
  if (await figures.locator('[aria-pressed]').count()) throw new Error(`${label}: a portfolio number acts as a filter`);
  if (await figures.locator('.standard-key-figure__chevron').count() !== 4) throw new Error(`${label}: a portfolio number has no chevron`);
  const tab = page.getByRole('tab', { name: W('المباني', 'Buildings', lang) });
  if (await tab.getAttribute('aria-selected') !== 'true') throw new Error(`${label}: Buildings is not the opening view`);
  // P13.S1.6: the page's views are a compact switch in the header row, never a row of their own.
  if (!await page.locator('.pm-props__head .standard-view-switch').count()) throw new Error(`${label}: the view switch is not in the header row`);
  // P13.S9.2: on a phone the main button sits in the fixed bottom bar.
  if (isPhone(width) && !await page.locator('.standard-page-top__phone-bar').getByRole('button', { name: W('إضافة وحدة', 'Add a unit', lang) }).count()) throw new Error(`${label}: the phone bottom bar has no «إضافة وحدة»`);
  const names = await page.locator('.standard-data-list [data-standard-row], .standard-data-list__card').evaluateAll((rows) => rows.map((r) => r.textContent));
  if (!names.length) throw new Error(`${label}: no building rows`);
  if (!names[0].includes(W('برج تجريبي', 'Sample Tower', lang))) throw new Error(`${label}: the building with late rent is not first`);
  if (!names.at(-1).includes(W('وحدات بلا مبنى', 'Units with no building', lang))) throw new Error(`${label}: the units-with-no-building row is not last`);
  const reason = await page.locator('.standard-data-list__late-reason').first().textContent();
  if (!reason.includes(W('إيجار متأخر', 'Rent', lang))) throw new Error(`${label}: the first problem is not late rent (${reason})`);
  await basics(page, label, width);
  // A number opens its list; the Buildings tab comes back. Opening a building and going back returns here (F5).
  await figures.locator('.standard-key-figure--open').first().click();
  await page.waitForFunction(() => new URL(location.href).searchParams.get('pm-props-view') === 'units');
  await page.locator('.standard-data-list').first().waitFor({ state: 'visible' });
  await page.goBack();
  await page.waitForFunction(() => new URL(location.href).searchParams.get('pm-props-view') !== 'units');
  await page.getByRole('group', { name: W('أرقام المحفظة', 'Portfolio numbers', lang), exact: true }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: W('فتح برج تجريبي', 'Open Sample Tower', lang) }).first().click();
  await page.waitForFunction(() => new URL(location.href).searchParams.get('building') === 'b1');
  await page.goBack();
  await page.waitForFunction(() => !new URL(location.href).searchParams.get('building'));
  await page.getByRole('group', { name: W('أرقام المحفظة', 'Portfolio numbers', lang), exact: true }).waitFor({ state: 'visible' });
  console.log(`ok ${label}: four numbers, problems first, no-building row last, number opens units and Back returns, back from a building returns to the buildings`);
}

/**
 * RV-SP-D1 (deployed check, 8 Dec): TEST's buildings carry long late days, all three alert tags and long place lines,
 * which the short sample rows never showed. Inside the app frame at 1366 (about 970 px for the list) the table must
 * fit its card with no sideways scroll, every row's «عرض الوحدات» must be in sight, every alert tag whole, and the
 * place line must stay inside its own cell (cut with «…», whole on hover).
 */
async function checkFullRows(page, origin, width, lang) {
  const label = `buildings-${width}-${lang}-full-rows`;
  await open(page, origin, width, `rows=full&frame=app${lang === 'en' ? '&lang=en' : ''}`);
  await ready(page);
  const m = await page.locator('.pm-props__list--buildings .standard-data-list__table').first().evaluate((table) => {
    let box = table.parentElement;
    while (box && box.scrollWidth <= box.clientWidth + 1 && getComputedStyle(box).overflowX === 'visible') box = box.parentElement;
    const wrap = table.closest('.standard-data-list') ?? table.parentElement;
    const area = wrap.getBoundingClientRect();
    const inside = (r) => r.left >= area.left - 1 && r.right <= area.right + 1;
    const rows = [...table.querySelectorAll('tbody tr')];
    const out = [];
    for (const row of rows) {
      const act = row.querySelector('.standard-data-list__actions-cell button, .standard-data-list__actions-cell a');
      if (act && !inside(act.getBoundingClientRect())) out.push(`action out of sight: ${row.textContent.slice(0, 40)}`);
      for (const chip of row.querySelectorAll('.pm-props__tags > *')) {
        const r = chip.getBoundingClientRect();
        if (!inside(r)) out.push(`tag out of sight: ${chip.textContent}`);
        if (chip.scrollWidth > chip.clientWidth + 1) out.push(`tag cut: ${chip.textContent}`);
      }
      // The name stays inside its own cell (RV-SP-D1 recheck: a long English name ran over the Units number) and the
      // place line keeps some width (it was squeezed to 0 px).
      const nameEl = row.querySelector('.pm-props__unit-name');
      if (nameEl) {
        const cell = nameEl.closest('td, th').getBoundingClientRect();
        const r = nameEl.getBoundingClientRect();
        if (r.left < cell.left - 1 || r.right > cell.right + 1 || nameEl.scrollWidth > nameEl.clientWidth + 1) out.push(`name leaves its cell: ${nameEl.textContent}`);
      }
      const ctx = row.querySelector('.pm-props__unit-context');
      if (ctx && ctx.getBoundingClientRect().width < 24) out.push(`place line squeezed to ${Math.round(ctx.getBoundingClientRect().width)} px: ${ctx.textContent}`);
      if (ctx) {
        const cell = ctx.closest('td, th').getBoundingClientRect();
        const r = ctx.getBoundingClientRect();
        if (r.left < cell.left - 1 || r.right > cell.right + 1) out.push(`place line leaves its cell: ${ctx.textContent}`);
      }
    }
    return { tableW: Math.round(table.getBoundingClientRect().width), wrapW: Math.round(area.width), rows: rows.length, out };
  });
  if (!m.rows) throw new Error(`${label}: no rows`);
  if (m.tableW > m.wrapW + 1) throw new Error(`${label}: the table is ${m.tableW} px in a ${m.wrapW} px card (RV-SP-D1)`);
  if (m.out.length) throw new Error(`${label}: ${m.out.slice(0, 4).join('; ')}`);
  // The same room on a building's record: its main column (about 600 px) holds the units, maintenance and papers
  // tables, each whole in its card with no sideways scroll (width check, coordinator 8 Dec).
  await open(page, origin, width, `building=b1&frame=app${lang === 'en' ? '&lang=en' : ''}`);
  await page.locator('.pm-props__main .standard-data-list__table').nth(2).waitFor({ state: 'visible' });
  const tables = await page.locator('.pm-props__main .standard-data-list__table').evaluateAll((list) => list.map((table) => {
    const scroll = table.closest('.standard-data-list__table-scroll') ?? table.parentElement;
    const card = table.closest('.pm-props__card').getBoundingClientRect();
    const r = table.getBoundingClientRect();
    return { head: table.querySelector('th')?.textContent ?? '', w: Math.round(table.scrollWidth), box: scroll.clientWidth,
      inCard: r.left >= card.left - 1 && r.right <= card.right + 1 };
  }));
  if (tables.length < 3) throw new Error(`${label}: expected the units, maintenance and papers tables on the building record (${tables.length})`);
  const wide = tables.filter((x) => x.w > x.box + 1 || !x.inCard);
  if (wide.length) throw new Error(`${label}: building record tables wider than their card: ${wide.map((x) => `${x.head} ${x.w}/${x.box}`).join(', ')}`);
  console.log(`ok ${label}: TEST-length rows fit the ${m.wrapW} px card (table ${m.tableW} px): every «عرض الوحدات» in sight, tags whole, the place line inside its cell; the building record's ${tables.length} tables fit its main column`);
}

async function checkBuildingPage(page, origin, width, lang) {
  const label = `building-${width}-${lang}`;
  await open(page, origin, width, lang === 'en' ? 'lang=en' : '');
  await ready(page);
  await page.getByRole('button', { name: W('فتح برج تجريبي', 'Open Sample Tower', lang) }).first().click();
  await page.waitForFunction(() => new URL(location.href).searchParams.get('building') === 'b1');
  await page.locator('#pm-building-units').waitFor({ state: 'visible' });
  await expectText(page, label, [W('وحدات المبنى', 'Units in the building', lang), W('ملاك المبنى', 'Owners in the building', lang),
    W('الصيانة', 'Repairs', lang), W('المستحق هذا الشهر', 'Due this month', lang)]);
  if (!isPhone(width) && !await page.locator('nav .standard-page-top__crumbs, nav[aria-label]').count()) throw new Error(`${label}: no breadcrumb`);
  // No link inside an open control (a phone card is one button); on a computer the tenant and lease end are links.
  if (await page.locator('button a').count()) throw new Error(`${label}: a link sits inside a button`);
  if (!isPhone(width)) {
    const tenantHref = await page.locator('a[href*="pm-people-x-role=tenant"]').first().getAttribute('href');
    if (!tenantHref?.includes('pm-people-x-role=tenant')) throw new Error(`${label}: the tenant is not a link to People`);
    if (!await page.locator('a[href*="pm-leasing-x-record"]').count()) throw new Error(`${label}: the lease end is not a link to the lease`);
  }
  if (!await page.locator('a[href*="pm-people-x-role=owner"]').count()) throw new Error(`${label}: the owner is not a link`);
  // Places (2026-12-06): each owner's management agreement opens over this page.
  const owners = page.locator('section[aria-labelledby="pm-building-owners"]');
  // P13.S4.3: owners are a short side list; each line names its agreement and links it, on a phone as on a computer.
  await owners.locator('.pm-props__owner-agreement').first().waitFor({ state: 'visible' });
  if (!(await owners.locator('.pm-props__owner-agreement').first().textContent())?.includes(W('اتفاقية الإدارة', 'Management agreement', lang))) throw new Error(`${label}: the owner's line does not name the management agreement`);
  const agreement = owners.locator('a[href*="pm-agreements-x-record=agr-pa"]').first();
  await agreement.waitFor({ state: 'visible' });
  if ((await agreement.innerText()).trim() !== 'MA-2026-001') throw new Error(`${label}: the owner's agreement link reads ${await agreement.innerText()}`);
  // An owner who has an agreement here gets no «اتفاقية جديدة» on their row.
  if (await owners.getByRole('button', { name: new RegExp(`^${W('اتفاقية جديدة', 'New agreement', lang)}`) }).count()) throw new Error(`${label}: «اتفاقية جديدة» shows for an owner who has an agreement`);
  // The building's papers are listed here from the record papers read, with no failed state.
  const papers = page.locator('section[aria-labelledby="pm-building-papers"]');
  await papers.getByText('مخطط المبنى.pdf', { exact: false }).first().waitFor({ state: 'visible' });
  if (await papers.locator('.standard-screen-state[data-status="failed"]').count()) throw new Error(`${label}: the building's papers failed to load`);
  // UI-SP-06 (P13.S4.4): «إرفاق ورقة» sits in the card's head beside «بيانات إيجار للمبنى», not on a row of its own under
  // the list; the Ejar coverage line moved behind the card's ⓘ.
  const papersHead = papers.locator('.pm-props__card-head').first();
  if (!await papersHead.getByRole('button', { name: W('إرفاق ورقة', 'Attach a paper', lang), exact: true }).count()) throw new Error(`${label}: «إرفاق ورقة» is not in the papers card's head`);
  if (await papers.getByRole('button', { name: W('إرفاق ورقة', 'Attach a paper', lang), exact: true }).count() !== 1) throw new Error(`${label}: «إرفاق ورقة» shows more than once on the papers card`);
  if (!await papersHead.getByRole('button', { name: W('بيانات إيجار للمبنى', 'The building\'s Ejar details', lang), exact: true }).count()) throw new Error(`${label}: the Ejar details button left the papers card's head`);
  if ((await papers.textContent()).includes(W('عقود لها رقم إيجار', 'leases have an Ejar number', lang))) throw new Error(`${label}: the Ejar coverage line still sits in the papers card's body`);
  await basics(page, label, width);
  // Without pm.agreements.view (app_pm_building returns no agreements): no agreement column and no «اتفاقية جديدة».
  await open(page, origin, width, `building=b1&agreements=off${lang === 'en' ? '&lang=en' : ''}`);
  await page.locator('#pm-building-units').waitFor({ state: 'visible' });
  const ownersOff = page.locator('section[aria-labelledby="pm-building-owners"]');
  if (await ownersOff.locator('a[href*="pm-agreements-x-record"]').count()) throw new Error(`${label}: an agreement shows without pm.agreements.view`);
  if (await ownersOff.getByRole('button', { name: W('اتفاقية جديدة', 'New agreement', lang), exact: true }).count()) throw new Error(`${label}: «اتفاقية جديدة» shows without pm.agreements.view`);
  // An owner with no agreement here: «اتفاقية جديدة» on that owner's row, a bordered next-step button (owner rule 8).
  await open(page, origin, width, `building=b1&agreements=missing${lang === 'en' ? '&lang=en' : ''}`);
  await page.locator('#pm-building-units').waitFor({ state: 'visible' });
  const ownersMissing = page.locator('section[aria-labelledby="pm-building-owners"]');
  if (!(await ownersMissing.textContent())?.includes(W('بلا اتفاقية', 'No agreement', lang))) throw new Error(`${label}: the owner without an agreement does not say so`);
  const rowAgreement = ownersMissing.getByRole('button', { name: `${W('اتفاقية جديدة', 'New agreement', lang)} · مالك تجريبي`, exact: true });
  await rowAgreement.waitFor({ state: 'visible' });
  if (await rowAgreement.getAttribute('data-tone') !== 'secondary') throw new Error(`${label}: the owner's «اتفاقية جديدة» is not a bordered secondary button`);
  await open(page, origin, width, `building=b1${lang === 'en' ? '&lang=en' : ''}`);
  await page.locator('#pm-building-units').waitFor({ state: 'visible' });
  // Edit building: the same form, prefilled; it returns to the page with «حُفظ».
  await headerAction(page, width, W('تعديل المبنى', 'Edit building', lang), label);
  await page.waitForFunction(() => new URL(location.href).searchParams.get('edit') === 'building');
  await ready(page);
  const district = page.getByLabel(W('الحي', 'District', lang), { exact: true });
  if (!(await district.inputValue())) throw new Error(`${label}: the edit form is not prefilled`);
  await district.fill(W('حي معدّل', 'Edited district', lang));
  await basics(page, `${label}-edit`, width);
  await page.getByRole('button', { name: W('حفظ التغييرات', 'Save changes', lang) }).click();
  await page.waitForFunction(() => !new URL(location.href).searchParams.get('edit'));
  await savedShown(page, width, W('تم الحفظ', 'Saved', lang));
  const edit = (await calls(page)).filter((c) => c.name === 'buildingEdit').at(-1);
  if (!edit || edit.payload.expected_version === undefined || !edit.payload.request_key) throw new Error(`${label}: the save did not send expected_version and request_key`);
  await expectText(page, label, [W('حي معدّل', 'Edited district', lang)]);
  console.log(`ok ${label}: page sections, links, breadcrumb, edit with the same form returns with Saved`);
}

async function checkStale(page, origin, width, lang) {
  const label = `building-stale-${width}-${lang}`;
  await open(page, origin, width, `building=b1&edit=building&stale=1${lang === 'en' ? '&lang=en' : ''}`);
  await ready(page);
  const address = page.getByLabel(W('العنوان', 'Address', lang), { exact: true });
  await address.fill('Mine 12');
  await page.getByRole('button', { name: W('حفظ التغييرات', 'Save changes', lang) }).click();
  await page.locator('.pm-props__stale, [role="alert"]').first().waitFor({ state: 'visible' });
  if (await address.inputValue() !== 'Mine 12') throw new Error(`${label}: the person's change was lost after the stale refusal`);
  await basics(page, label, width);
  await page.getByRole('button', { name: W('حفظ التغييرات', 'Save changes', lang) }).click();
  await savedShown(page, width, W('تم الحفظ', 'Saved', lang));
  console.log(`ok ${label}: a stale save keeps the person's change, shows what changed, saves on the second try`);
}

async function checkUnitPage(page, origin, width, lang) {
  const label = `unit-${width}-${lang}`;
  const en = lang === 'en' ? '&lang=en' : '';
  await open(page, origin, width, `unit=u2${en}`);
  await page.locator('a[href*="pm-rent-x-lease"]').first().waitFor({ state: 'visible' });
  await expectText(page, label, [W('العقد الحالي', 'Current lease', lang), 'L-2026-0142', W('متأخرة 12 يوماً', '12 days late', lang)]);
  if (!await page.locator('a[href*="pm-rent-x-lease=lease-2"]').count()) throw new Error(`${label}: late payments are not a link to Rent`);
  if (!await page.locator('a[href*="pm-people-x-record=pa-t2"]').count()) throw new Error(`${label}: the tenant is not a link`);
  // O-1/O-2/O-3: values in one row of facts start on one line even when a link or a label wraps, and Back sits on the
  // title's line. The check lengthens one link and one label in place, then measures each row's first-line centres.
  const facts = await page.evaluate(() => {
    // The first line of text in a value (a text node's own rectangles, not a link's padded box).
    const first = (el) => {
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.textContent.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP) });
      const node = walk.nextNode(); if (!node) return null;
      const rg = document.createRange(); rg.selectNodeContents(node); const r = rg.getClientRects()[0];
      return r ? r.top + r.height / 2 : null;
    };
    const list = [...document.querySelectorAll('.pm-props__facts')].find((f) => f.querySelector('.pm-props__link') && f.children.length > 2);
    if (!list) return 'no facts list with a link';
    const link = list.querySelector('.pm-props__link bdi') ?? list.querySelector('.pm-props__link');
    link.textContent = `${link.textContent} ${link.textContent} ${link.textContent} ${link.textContent}`;
    const linkItem = link.closest('dl > div');
    const items = [...list.children];
    const other = items.find((d) => d !== linkItem && !d.querySelector('.pm-props__link'));
    other.querySelector('dt').textContent += ' — a label long enough to wrap onto a second line here';
    const rows = {};
    for (const d of items) (rows[Math.round(d.getBoundingClientRect().top)] ??= []).push(first(d.querySelector('dd')));
    const off = Object.values(rows).filter((r) => r.length > 1).map((r) => Math.max(...r) - Math.min(...r)).filter((x) => x > 1);
    const back = document.querySelector('.pm-props__back')?.getBoundingClientRect();
    const h1 = document.querySelector('.pm-props__head h1')?.getBoundingClientRect();
    const backOff = back && h1 ? Math.abs((back.top + back.height / 2) - (h1.top + h1.height / 2)) : 0;
    return off.length ? `values ${off.map(Math.round).join(', ')} px off their row's line` : backOff > 2 ? `Back ${Math.round(backOff)} px off the title` : null;
  });
  if (facts) throw new Error(`${label}: ${facts}`);
  await basics(page, label, width);
  await open(page, origin, width, `unit=u4${en}`);
  await page.locator('#pm-unit-lease').waitFor({ state: 'visible' });
  await expectText(page, label, [W('لا عقد على هذه الوحدة.', 'No lease on this unit.', lang)]);
  // «إنشاء عقد لهذه الوحدة» on a vacant unit free for a lease, for whoever may create leases; it opens Leasing with the unit.
  const leaseCard = page.locator('section[aria-labelledby="pm-unit-lease"]');
  const createLease = leaseCard.getByRole('button', { name: W('إنشاء عقد لهذه الوحدة', 'Create a lease for this unit', lang), exact: true });
  if (!await createLease.count()) throw new Error(`${label}: no «إنشاء عقد لهذه الوحدة» on a vacant unit`);
  // UI-SP-06 (P13.S4.5): no papers is one quiet line ending in «إرفاق ورقة».
  const unitPapers = page.locator('section[aria-labelledby="pm-unit-papers"]');
  await unitPapers.locator('.standard-empty-line').waitFor({ state: 'visible' });
  if (!await unitPapers.locator('.standard-empty-line').getByRole('button', { name: W('إرفاق ورقة', 'Attach a paper', lang), exact: true }).count()) throw new Error(`${label}: the empty papers line does not end in «إرفاق ورقة»`);
  if (await unitPapers.getByRole('button', { name: W('إرفاق ورقة', 'Attach a paper', lang), exact: true }).count() !== 1) throw new Error(`${label}: «إرفاق ورقة» shows twice on an empty papers card`);
  await basics(page, `${label}-vacant`, width);
  await createLease.click();
  await page.waitForFunction(() => location.pathname.endsWith('/leasing') || new URL(location.href).searchParams.has('pm-leasing-x-from_unit'));
  // Edit unit returns with «حُفظ».
  await open(page, origin, width, `unit=u2${en}`);
  await ready(page);
  await headerAction(page, width, W('تعديل الوحدة', 'Edit unit', lang), label);
  await page.waitForFunction(() => new URL(location.href).searchParams.get('edit') === 'unit');
  await ready(page);
  await page.getByLabel(W('الدور', 'Floor', lang), { exact: true }).fill('3');
  await basics(page, `${label}-edit`, width);
  await page.getByRole('button', { name: W('حفظ التغييرات', 'Save changes', lang) }).click();
  await savedShown(page, width, W('تم الحفظ', 'Saved', lang));
  console.log(`ok ${label}: current lease, late payments link, no lease on a vacant unit, edit returns with Saved`);
}

/**
 * The unit's asking rent (owner decision #3; pm-buildings, 8 Dec 2026): read in «تفاصيل الوحدة» by whoever sees the unit,
 * edited in place there (owner rule 10) by whoever holds pm.properties.asking_rent_manage, also without the lease keys
 * (BW-1); saved at the version read; an amount not above 0 is said once by the field and not sent, and the message goes
 * when the amount is changed (BW-3, UI-AR-2); another failure is the shared banner with «إعادة المحاولة» (UI-AR-3); a
 * stale save names what is saved now and goes through on «حفظ» again; the history says «من … إلى …» in money; an empty
 * field clears it; an asking rent set before the latest lease was approved says the next lease starts from that lease's
 * rent (BW-2, RV-ASK-1: approval, not the start);
 * beside a lease it is the next lease's (UI-AR-4); a reader without the key sees the rent and no edit.
 */
async function checkAskingRent(page, origin, width, lang) {
  const label = `buildings-${width}-${lang}-asking-rent`;
  const en = lang === 'en' ? '&lang=en' : '';
  const full = (n) => (n.includes('.') ? n.padEnd(n.indexOf('.') + 3, '0') : `${n}.00`);
  const money = (n) => (lang === 'ar' ? `\u2067\u2066${full(n)}\u2069\u00a0ر.س\u061c\u2069` : `SAR\u00a0${full(n)}`);
  const card = 'section[aria-labelledby="pm-unit-details"]';
  const line = () => page.locator(`${card} .pm-props__asking`);
  const editName = W('تعديل الإيجار المطلوب', 'Edit the asking rent', lang), setName = W('تحديد الإيجار المطلوب', 'Set the asking rent', lang);
  const sentCount = async () => (await calls(page)).filter((c) => c.name === 'askingRentSet').length;
  await open(page, origin, width, `unit=u4${en}`);
  await line().waitFor({ state: 'visible' });
  for (const w of [W('الإيجار المطلوب (سنوياً)', 'Asking rent (yearly)', lang), money('62,000')]) {
    if (!(await line().textContent())?.includes(w)) throw new Error(`${label}: the asking rent line does not say «${w}»`);
  }
  if (await page.locator('section[aria-labelledby="pm-unit-lease"] .pm-props__asking').count()) throw new Error(`${label}: the asking rent is still inside the lease card`);
  const edit = line().getByRole('button', { name: editName, exact: true });
  if (!await edit.count()) throw new Error(`${label}: no «تعديل» beside the asking rent for whoever holds the key`);
  await basics(page, `${label}-read`, width);
  // In place: the field opens in the same card with the rent in it and the focus on it; Escape puts it back, focus on «تعديل».
  await edit.click();
  const editing = page.locator(`${card} .pm-props__asking--editing`);
  const input = editing.locator('input:not([type="hidden"])');
  await input.waitFor({ state: 'visible' });
  if (await input.inputValue() !== '62,000') throw new Error(`${label}: the field does not start from the saved rent (${await input.inputValue()})`);
  if (!await input.evaluate((el) => el === document.activeElement)) throw new Error(`${label}: the field does not take the focus`);
  if (await page.locator('[role="dialog"]').count()) throw new Error(`${label}: the asking rent opens a pop-up, not in place`);
  await basics(page, `${label}-editing`, width, 1, card);
  await input.press('Escape');
  await edit.waitFor({ state: 'visible' });
  if (!await edit.evaluate((el) => el === document.activeElement)) throw new Error(`${label}: Escape does not put the focus back on «تعديل»`);
  // An amount not above 0 is said once, by the field, and nothing is sent; changing it takes the message away.
  await edit.click();
  const before = await sentCount();
  for (const bad of ['0', '-5', 'abc']) {
    await input.fill(bad);
    await input.press('Enter');
    const words = (await editing.textContent()) ?? '';
    if (!words.includes(W('أكبر من صفر', 'above 0', lang))) throw new Error(`${label}: «${bad}» is not refused beside the field in the person's words`);
    if (words.includes(W('غير سالب', 'non-negative', lang))) throw new Error(`${label}: «${bad}» shows two contradicting messages`);
    if (await input.inputValue() !== bad) throw new Error(`${label}: the refused value was not kept`);
  }
  if (await sentCount() !== before) throw new Error(`${label}: a refused amount was sent to the database`);
  // Saved at the version read, with halalas; «تم الحفظ» on «تعديل» (P5.1); the history says from → to in money.
  await input.fill('64500.5');
  if ((await editing.textContent())?.includes(W('أكبر من صفر', 'above 0', lang))) throw new Error(`${label}: the message stays after the amount is fixed`);
  await input.press('Enter');
  await line().locator('[data-result="saved"]').waitFor({ state: 'visible' });
  if (!(await line().textContent())?.includes(money('64,500.5'))) throw new Error(`${label}: the saved rent is not shown`);
  const sent = (await calls(page)).filter((c) => c.name === 'askingRentSet');
  const last = sent[sent.length - 1]?.payload;
  if (!last || last.asking_rent !== '64500.5' || last.id !== 'u4' || last.expected_version == null || !last.request_key) throw new Error(`${label}: the save did not send the unit, its version, the rent and a request key: ${JSON.stringify(last)}`);
  const history = page.locator('section[aria-labelledby="pm-unit-history"]');
  await history.getByRole('button', { name: W('عرض', 'Show', lang), exact: true }).click();
  const change = W(`من ${money('62,000')} إلى ${money('64,500.5')}`, `From ${money('62,000')} to ${money('64,500.5')}`, lang);
  await history.locator('.pm-props__history-fields', { hasText: change }).waitFor({ state: 'visible' });
  // A new save while the history is open shows in it at once.
  await line().getByRole('button', { name: editName, exact: true }).click();
  await input.fill('');
  await input.press('Enter');
  const set = line().getByRole('button', { name: setName, exact: true });
  await set.waitFor({ state: 'visible' });
  if (!(await line().textContent())?.includes(W('لم يُحدَّد', 'Not set', lang))) throw new Error(`${label}: a cleared rent does not read «لم يُحدَّد»`);
  if ((await calls(page)).filter((c) => c.name === 'askingRentSet').pop()?.payload.asking_rent !== '') throw new Error(`${label}: clearing did not send an empty rent`);
  await history.locator('.pm-props__history-fields', { hasText: W(`من ${money('64,500.5')} إلى غير محدد`, `From ${money('64,500.5')} to not set`, lang) }).waitFor({ state: 'visible' });
  // Someone else saved first: the page reads the unit again, names what is saved now, keeps what was typed; «حفظ» again saves.
  await open(page, origin, width, `unit=u4&stale=1${en}`);
  await line().getByRole('button', { name: editName, exact: true }).click();
  await input.fill('65000');
  await input.press('Enter');
  const alert = editing.locator('.pm-props__error[role="alert"]');
  await alert.waitFor({ state: 'visible' });
  if (!(await alert.textContent())?.includes(money('70,000'))) throw new Error(`${label}: the stale refusal does not name the rent saved now: ${await alert.textContent()}`);
  if (await input.inputValue() !== '65,000') throw new Error(`${label}: the stale refusal lost what was typed`);
  await input.press('Enter');
  await line().locator('[data-result="saved"]').waitFor({ state: 'visible' });
  if (!(await line().textContent())?.includes(money('65,000'))) throw new Error(`${label}: the second save after a stale refusal did not go through`);
  // Another failure: the shared banner with «إعادة المحاولة», what was typed kept.
  await open(page, origin, width, `unit=u4&save=fail${en}`);
  await line().getByRole('button', { name: editName, exact: true }).click();
  await input.fill('63000');
  await input.press('Enter');
  const banner = editing.locator('.standard-failure-banner');
  await banner.waitFor({ state: 'visible' });
  if (!await banner.getByRole('button', { name: W('إعادة المحاولة', 'Try again', lang) }).count()) throw new Error(`${label}: the failure banner has no «إعادة المحاولة»`);
  if (await input.inputValue() !== '63,000') throw new Error(`${label}: a failed save lost what was typed`);
  // Beside a running lease it is the next lease's, and one set before that lease started says the next lease starts from its rent.
  await open(page, origin, width, `unit=u1${en}`);
  await line().waitFor({ state: 'visible' });
  const u1 = (await line().textContent()) ?? '';
  if (!u1.includes(W('الإيجار المطلوب للعقد القادم', 'Asking rent for the next lease', lang))) throw new Error(`${label}: beside a lease the asking rent is not named for the next lease`);
  if (!u1.includes(W('حُدّد قبل اعتماد آخر عقد', 'Set before the latest lease was approved', lang))) throw new Error(`${label}: an asking rent set before the latest lease was approved does not say so`);
  // RV-ASK-1: set after the lease was approved, though before it starts, is still current.
  await open(page, origin, width, `unit=u2${en}`);
  await line().waitFor({ state: 'visible' });
  const u2 = (await line().textContent()) ?? '';
  if (!u2.includes(money('58,000'))) throw new Error(`${label}: u2's asking rent is not shown`);
  if (u2.includes(W('حُدّد قبل', 'Set before', lang))) throw new Error(`${label}: an asking rent set after the lease was approved is called out of date (RV-ASK-1)`);
  await open(page, origin, width, `unit=u4${en}`);
  await line().waitFor({ state: 'visible' });
  if ((await line().textContent())?.includes(W('حُدّد قبل', 'Set before', lang))) throw new Error(`${label}: a current asking rent says it is out of date`);
  // The key alone opens it: no lease keys (no lease card), the line and «تعديل» are there.
  await open(page, origin, width, `unit=u4&tenancy=off${en}`);
  await line().getByRole('button', { name: editName, exact: true }).waitFor({ state: 'visible' });
  if (await page.locator('section[aria-labelledby="pm-unit-lease"]').count()) throw new Error(`${label}: tenancy off still draws the lease card`);
  // A reader without pm.properties.asking_rent_manage sees the rent and no edit.
  await open(page, origin, width, `unit=u4&access=view${en}`);
  await line().waitFor({ state: 'visible' });
  if (!(await line().textContent())?.includes(money('62,000'))) throw new Error(`${label}: a reader does not see the asking rent`);
  if (await line().getByRole('button').count()) throw new Error(`${label}: the asking rent is editable without its permission`);
  console.log(`ok ${label}: read in the details, in-place edit, one refusal not sent, banner, saved with version, history from → to, clear, stale, older than the lease, key alone, view-only`);
}

/**
 * «مبنى جديد» as one task screen (BuildingSetup.tsx): the four parts with a progress row; the units as a grid on a
 * computer and one card per unit on a phone, 20 rows usable without sideways scroll; a new row counts its number on;
 * a likely duplicate asks for the reason, nobody in charge asks for the confirmation; then one save sends the owner,
 * the units with the asking rent and the agreement to activate, and the new building opens.
 */
async function checkBuildingSetup(page, origin, width, lang) {
  const label = `buildings-${width}-${lang}-setup`;
  const phone = isPhone(width);
  await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.includes('pm-building-setup')) localStorage.removeItem(k); }).catch(() => {});
  await open(page, origin, width, `add=building${lang === 'en' ? '&lang=en' : ''}`);
  const main = page.locator('main');
  for (const part of [W('المالك', 'Owner', lang), W('المبنى', 'Building', lang), W('الوحدات', 'Units', lang), W('اتفاقية الإدارة', 'Management agreement', lang)]) {
    if (!await page.getByRole('heading', { name: part, exact: true }).count()) throw new Error(`${label}: no «${part}» part`);
  }
  const unitCount = W('الوحدة', 'Unit', lang);
  const esc = (v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const field = (name, n) => (phone ? page.locator('.pm-props__setup-card').nth(n - 1).getByLabel(new RegExp(`^${esc(name)}`))
    : page.getByLabel(new RegExp(`^${esc(`${name} · ${unitCount} ${n}`)}(?: \\*)?$`)));
  if (phone ? !await page.locator('.pm-props__setup-card').count() : !await page.getByRole('table').count()) throw new Error(`${label}: the units are not ${phone ? 'cards' : 'a grid'}`);
  await page.getByRole('radio', { name: W('مالك جديد', 'New owner', lang), exact: true }).click();
  await page.getByLabel(W('الاسم بالعربية', 'Name in Arabic', lang), { exact: true }).first().fill('مالك تجريبي');
  await page.getByLabel(W('رقم الهوية', 'Identity number', lang)).fill('1000000001');
  await page.getByRole('radio', { name: W('هوية وطنية', 'National ID', lang), exact: true }).click();
  await page.getByLabel(W('الاسم بالعربية', 'Name in Arabic', lang), { exact: true }).nth(1).fill('برج تجريبي');
  await field(W('اسم الوحدة', 'Unit name', lang), 1).fill('A-101');
  await field(W('الرقم', 'Number', lang), 1).fill('101');
  await field(W('الإيجار المطلوب سنوياً (ر.س)', 'Asking rent a year (SAR)', lang), 1).fill('45000');
  const add = page.getByRole('button', { name: W('إضافة وحدة', 'Add a unit', lang), exact: true });
  for (let i = 0; i < 19; i += 1) await add.click();
  if (await field(W('اسم الوحدة', 'Unit name', lang), 20).inputValue() !== 'A-120') throw new Error(`${label}: the 20th row does not count on to A-120`);
  if (phone && await page.locator('.pm-props__setup-card--folded').count() !== 19) throw new Error(`${label}: the 19 finished phone cards are not folded to one line`);
  // RV-1: a repeated name is marked on its row before anything is sent; on a phone its folded card opens.
  await field(W('اسم الوحدة', 'Unit name', lang), 20).fill('A-101');
  await page.getByLabel(W('رقم الاتفاقية', 'Agreement number', lang)).fill('MA-SAMPLE-1');
  await page.getByRole('button', { name: W('حفظ وتفعيل الاتفاقية', 'Save and activate the agreement', lang), exact: true }).click();
  await main.getByText(W('يتكرر في الوحدة 1.', 'Same as unit 1.', lang)).first().waitFor({ state: 'visible' });
  if ((await calls(page)).some((c) => c.name === 'buildingSetup')) throw new Error(`${label}: a repeated unit name was sent`);
  await field(W('اسم الوحدة', 'Unit name', lang), 20).fill('A-120');
  await page.getByLabel(new RegExp(`^${W('نسبة الأتعاب', 'Fee percent', lang)}`)).fill('8');
  // BW-1: a developer's unit joins the grid from the inventory; a sold one starts at a share of 0 (its buyer owns it).
  await page.getByRole('button', { name: new RegExp(W('إضافة وحدة من مخزون المطور', 'Add a developer\'s unit', lang)) }).first().click();
  await page.getByRole('combobox').last().fill('NT');
  await page.getByRole('option', { name: /NT-109/ }).first().click();
  await main.getByText(/NT-109/).first().waitFor({ state: 'visible' });
  // BW-2: the building's Ejar details fold open, check the National Address whole, and go with the save.
  await page.getByRole('button', { name: new RegExp(W('تفاصيل إيجار للمبنى', 'The building\'s Ejar details', lang)) }).click();
  await page.getByLabel(new RegExp(`^${W('الرمز البريدي', 'Postal code', lang)}`)).fill('12345');
  await page.getByLabel(new RegExp(`^${W('رقم المبنى الوطني', 'National building number', lang)}`)).fill('1234');
  await page.getByLabel(new RegExp(`^${W('الرقم الإضافي', 'Additional number', lang)}`)).fill('5678');
  await page.getByLabel(new RegExp(`^${W('رقم الصك', 'Deed number', lang)}`)).fill('310112233445');
  await basics(page, `${label}-20-rows`, width);
  const save = page.getByRole('button', { name: W('حفظ وتفعيل الاتفاقية', 'Save and activate the agreement', lang), exact: true });
  await save.click();
  await main.getByText(W('اكتب لماذا', 'write why', lang)).first().waitFor({ state: 'visible' }).catch(async () => { throw new Error(`${label}: a likely duplicate does not ask for the reason`); });
  // UI-2: the stop comes into view with the focus on its reason box.
  if (!await page.getByLabel(new RegExp(W('اكتب لماذا', 'write why', lang))).evaluate((el) => el === document.activeElement)) throw new Error(`${label}: the likely-duplicate stop does not take the focus`);
  await page.getByLabel(new RegExp(W('اكتب لماذا', 'write why', lang))).fill(W('برج ثانٍ بالاسم نفسه', 'A second tower of that name', lang));
  await page.getByRole('button', { name: W('حفظه مبنىً جديداً', 'Save it as a new building', lang), exact: true }).click();
  const confirm = page.locator('[role="status"] input[type="checkbox"]');
  await confirm.waitFor({ state: 'attached' });
  if (!await confirm.evaluate((el) => el === document.activeElement)) throw new Error(`${label}: the nobody-in-charge stop does not take the focus`);
  await confirm.check({ force: true });
  if ((await calls(page)).some((c) => c.name === 'buildingSetup')) throw new Error(`${label}: saved before the nobody-in-charge confirmation`);
  await page.getByRole('button', { name: W('حفظه مبنىً جديداً', 'Save it as a new building', lang), exact: true }).click();
  await page.waitForURL(/building=/, { timeout: 8000 });
  await main.getByText(W('حُفظ المبنى', 'The building and', lang)).first().waitFor({ state: 'visible' }).catch(() => { throw new Error(`${label}: the new building opened without the save's message`); });
  const sent = (await calls(page)).filter((c) => c.name === 'buildingSetup').pop()?.payload;
  if (!sent || sent.units.length !== 21 || sent.units[20].inventory_unit_id !== 'inv9' || sent.units[20].share !== '0' || sent.ejar?.na_postal_code !== '12345' || sent.ejar?.deed_number !== '310112233445' || sent.units[0].asking_rent !== '45000' || !sent.owner?.id_number || sent.agreement?.approve !== true || sent.confirm_no_manager !== 'true') {
    throw new Error(`${label}: the save did not send the owner, Ejar details, 20 units with the asking rent, the inventory unit and the agreement to activate (${JSON.stringify(sent)?.slice(0, 300)})`);
  }
  // UI-1 / RV-2: a reader without pm.properties.manage gets the no-access state, not a live form.
  await open(page, origin, width, `add=building&access=view${lang === 'en' ? '&lang=en' : ''}`);
  await main.getByText(W('إضافة المباني والوحدات تحتاج صلاحية إدارة الأملاك.', 'Adding buildings and units needs the permission to manage properties.', lang)).waitFor({ state: 'visible' });
  if (await page.getByRole('button', { name: W('حفظ المبنى', 'Save the building', lang), exact: true }).count()) throw new Error(`${label}: a reader is offered the save`);
  console.log(`ok ${label}`);
}

/** Daily polish, 14 Dec (phone): a units card's reason stays on one line («…»), «+n» reads left to right in Arabic,
 *  a building's units card says the tenant and the rent as one fact, and back from an opened building or unit returns
 *  to the list at the same place with the focus on what was opened. */
async function checkPhonePolish(page, origin, lang) {
  const label = `buildings-${PHONE}-${lang}-polish`;
  const plus = (texts) => texts.filter((x) => /\+\d/.test(x) && !/⁦\+\d+⁩/.test(x));
  // Units list (no first=buildings): reasons are one line and «+n» is isolated.
  await page.setViewportSize({ width: PHONE, height: 844 });
  await page.goto(`${origin}${PREVIEW}?rows=full&buildings=many${lang === 'en' ? '&lang=en' : ''}`, { waitUntil: 'networkidle' });
  await ready(page);
  const reasons = await page.locator('.pm-props__units-cards .standard-data-list__late-reason').evaluateAll((els) => els.map((el) => ({
    text: el.textContent ?? '', lines: Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)),
    cut: el.scrollWidth > el.clientWidth + 1 })));
  if (!reasons.length) throw new Error(`${label}: no units reason to check`);
  const wrapped = reasons.filter((r) => r.lines > 1);
  if (wrapped.length) throw new Error(`${label}: a units reason wraps (${wrapped.map((r) => r.text).join(' | ')})`);
  // UI-PB-01: a reason is never cut: its warning and «+n» stay readable on a phone, where there is no hover.
  const cut = reasons.filter((r) => r.cut);
  if (cut.length) throw new Error(`${label}: a units reason is cut (${cut.map((r) => r.text).join(' | ')})`);
  // Arabic stays at three lines; long English states («Lease ended · Needs inspection») may take a fourth rather than
  // cut a warning (owner rule 16), within the 140 px every phone card keeps (basics).
  const tall = await page.locator('.pm-props__units-cards .standard-data-list__card-open').evaluateAll((els) => els.filter((el) => el.getBoundingClientRect().height > 120).length);
  if (lang === 'ar' && tall) throw new Error(`${label}: ${tall} units card(s) are over three lines`);
  if (plus(reasons.map((r) => r.text)).length) throw new Error(`${label}: «+n» is not isolated left to right in ${plus(reasons.map((r) => r.text)).join(' | ')}`);
  // Back from a unit: same scroll, focus on its card.
  await backKeepsPlace(page, `${label}-unit`, /unit=/);
  // Buildings list: «+n» isolated; back from a building keeps the place and the focus.
  await open(page, origin, PHONE, `buildings=many&rows=full${lang === 'en' ? '&lang=en' : ''}`);
  await ready(page);
  const buildingReasons = await page.locator('.standard-data-list__late-reason').allTextContents();
  if (plus(buildingReasons).length) throw new Error(`${label}: a building's «+n» is not isolated (${plus(buildingReasons).join(' | ')})`);
  await backKeepsPlace(page, `${label}-building`, /building=/);
  // A building's units: tenant and rent are one unlabelled fact, not two labelled ones.
  await open(page, origin, PHONE, `building=b1${lang === 'en' ? '&lang=en' : ''}`);
  await ready(page);
  const facts = await page.locator('.standard-data-list__card-fact > span:first-child').allTextContents();
  if (facts.some((f) => /المستأجر|Tenant|الإيجار السنوي|Annual rent/.test(f))) throw new Error(`${label}: a building's units card still labels the tenant or rent apart (${facts.join(', ')})`);
  // UI-PB-02 / -03: English reads the name before the rent; a unit with no lease says so instead of a bare «—».
  const tenancy = await page.locator('.standard-data-list__card-fact strong').allTextContents();
  if (lang === 'en' && tenancy.some((x) => /^SAR/.test(x.trim()))) throw new Error(`${label}: the rent comes before the tenant (${tenancy.join(' | ')})`);
  if (tenancy.some((x) => x.trim() === '—')) throw new Error(`${label}: a building's units card shows a bare «—» (${tenancy.join(' | ')})`);
  console.log(`ok ${label}`);
}

async function backKeepsPlace(page, label, opened) {
  const cards = page.locator('.standard-data-list__card-open');
  const target = cards.nth(Math.max(0, (await cards.count()) - 2));
  await target.scrollIntoViewIfNeeded();
  const key = await target.getAttribute('data-row-key');
  // The list saves its scroll on the history entry a frame after scrolling (useBackWithState); a person never taps
  // within that frame, so the check waits for it rather than racing it on a slow runner.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(undefined)))));
  const y = await page.evaluate(() => Math.round(window.scrollY));
  // What moved the page, kept for the failure message only: scroll events, history writes and pops, with the saved
  // scroll each write carries (the list's restore reads standardScrollY from its entry, useBackWithState).
  await page.evaluate(() => {
    const log = [];
    const at = () => Math.round(performance.now());
    window.__backTrail = log;
    addEventListener('scroll', () => log.push(`${at()} scroll ${Math.round(scrollY)}/${document.documentElement.scrollHeight}`), { passive: true });
    addEventListener('popstate', () => log.push(`${at()} pop ${JSON.stringify(history.state)}`));
    for (const name of ['pushState', 'replaceState']) {
      const original = history[name].bind(history);
      history[name] = (state, ...rest) => { log.push(`${at()} ${name} y=${state?.standardScrollY} ${String(rest[1] ?? '').slice(-30)} restoration=${history.scrollRestoration}`); return original(state, ...rest); };
    }
  });
  await target.click();
  await page.waitForURL(opened, { timeout: 8000 });
  await page.goBack();
  await page.waitForFunction((k) => document.activeElement?.getAttribute('data-row-key') === k, key, { timeout: 8000 })
    .catch(() => { throw new Error(`${label}: back did not return the focus to the opened card ${key}`); });
  // The kept scroll returns once the list has loaded (up to 1.5 s by design).
  await page.waitForFunction((top) => Math.abs(window.scrollY - top) <= 4, y, { timeout: 4000 }).catch(() => undefined);
  const after = await page.evaluate(() => Math.round(window.scrollY));
  if (Math.abs(after - y) > 4) {
    const trail = await page.evaluate(() => [...(window.__backTrail ?? []), `now state ${JSON.stringify(history.state)} restoration=${history.scrollRestoration}`]);
    throw new Error(`${label}: back moved the list from ${y} to ${after} px\n  ${trail.slice(-40).join('\n  ')}`);
  }
}

/** RV-D87-1 (F5): on a computer the buildings table scrolls inside its own box; Back brings that box back to where it
 *  was, with the focus on the opened building's row and the row in view. */
async function checkTablePlace(page, origin, lang) {
  const label = `buildings-1366-${lang}-table-place`;
  await open(page, origin, 1366, `buildings=many&rows=full${lang === 'en' ? '&lang=en' : ''}`);
  await ready(page);
  const box = page.locator('.standard-data-list__table-scroll').first();
  const room = await box.evaluate((el) => el.scrollHeight - el.clientHeight);
  if (room < 40) throw new Error(`${label}: the table box has no room to scroll (${room} px); the check needs a longer list`);
  const top = Math.min(room, 200);
  await box.evaluate((el, y) => { el.scrollTop = y; }, top);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(undefined)))));
  const row = box.locator('.standard-data-list__row-open').nth(6);
  const key = await row.getAttribute('data-row-key');
  await row.click();
  await page.waitForURL(/building=/, { timeout: 8000 });
  await page.waitForFunction(() => !document.querySelector('.standard-data-list__table-scroll .standard-data-list__row-open'), null, { timeout: 8000 });
  await page.goBack();
  await page.waitForFunction((k) => document.activeElement?.getAttribute('data-row-key') === k, key, { timeout: 8000 })
    .catch(() => { throw new Error(`${label}: back did not return the focus to the opened row ${key}`); });
  await page.waitForFunction((y) => Math.abs((document.querySelector('.standard-data-list__table-scroll')?.scrollTop ?? -1) - y) <= 4, top, { timeout: 4000 }).catch(() => undefined);
  const after = await box.evaluate((el) => Math.round(el.scrollTop));
  if (Math.abs(after - top) > 4) throw new Error(`${label}: back moved the table box from ${top} to ${after} px`);
  const inView = await page.evaluate((k) => { const row = document.querySelector(`[data-row-key="${k}"]`); const box = document.querySelector('.standard-data-list__table-scroll'); if (!row || !box) return false; const r = row.getBoundingClientRect(), b = box.getBoundingClientRect(); return r.bottom > b.top && r.top < b.bottom; }, key);
  if (!inView) throw new Error(`${label}: the focused row ${key} is out of the table's view after back`);
  console.log(`ok ${label}`);
}

/** RV-451-1 (F5, C2): on a computer the units table keeps its own scroll with Back, and the focus returns to the unit
 *  that was opened, found by its id: «شقة 201» is in two buildings. */
async function checkUnitsTablePlace(page, origin, lang) {
  const label = `units-1366-${lang}-table-place`;
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto(`${origin}${PREVIEW}?units=twins${lang === 'en' ? '&lang=en' : ''}`, { waitUntil: 'networkidle' });
  await ready(page);
  const box = page.locator('.standard-data-list__table-scroll').first();
  const room = await box.evaluate((el) => el.scrollHeight - el.clientHeight);
  if (room < 40) throw new Error(`${label}: the units table box has no room to scroll (${room} px)`);
  const rows = box.locator('.standard-data-list__row-open');
  const names = await rows.evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')));
  // The later of a name's two rows: a match by name would land on the earlier one.
  const at = names.findIndex((n, i) => i > 16 && names.indexOf(n) < i);
  if (at < 0) throw new Error(`${label}: the preview has no second unit of the same name to open`);
  const row = rows.nth(at);
  await row.scrollIntoViewIfNeeded();
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(undefined)))));
  const top = await box.evaluate((el) => Math.round(el.scrollTop));
  if (top < 20) throw new Error(`${label}: the opened row is not down the table (box at ${top} px)`);
  const key = await row.getAttribute('data-row-key');
  await row.click();
  await page.waitForURL(/unit=/, { timeout: 8000 });
  // The unit's page has replaced the list, so the focus has really left the row and back has to bring it back.
  await page.waitForFunction(() => !document.querySelector('.standard-data-list__table-scroll .standard-data-list__row-open'), null, { timeout: 8000 });
  await page.goBack();
  await page.waitForFunction((k) => document.activeElement?.getAttribute('data-row-key') === k, key, { timeout: 8000 })
    .catch(async () => { throw new Error(`${label}: back put the focus on ${await page.evaluate(() => document.activeElement?.getAttribute('data-row-key'))}, not the opened unit ${key}`); });
  await page.waitForFunction((y) => Math.abs((document.querySelector('.standard-data-list__table-scroll')?.scrollTop ?? -1) - y) <= 4, top, { timeout: 4000 }).catch(() => undefined);
  const after = await box.evaluate((el) => Math.round(el.scrollTop));
  if (Math.abs(after - top) > 4) throw new Error(`${label}: back moved the units table box from ${top} to ${after} px`);
  const inView = await page.evaluate((k) => { const r = document.querySelector(`[data-row-key="${k}"]`)?.getBoundingClientRect(); const b = document.querySelector('.standard-data-list__table-scroll')?.getBoundingClientRect(); return Boolean(r && b && r.bottom > b.top && r.top < b.bottom); }, key);
  if (!inView) throw new Error(`${label}: the focused unit ${key} is out of the table's view after back`);
  console.log(`ok ${label}`);
}

async function checkHiddenAndViewOnly(page, origin, width) {
  const label = `hidden-${width}`;
  await open(page, origin, width, 'building=b1&money=permission&access=view&lang=en');
  await page.locator('#pm-building-units').waitFor({ state: 'visible' });
  await expectText(page, label, ['Amounts show to roles with both']);
  if (await page.getByRole('button', { name: 'Edit building' }).count()) throw new Error(`${label}: view-only access still offers Edit building`);
  if (await page.locator('main').textContent().then((t) => /SAR\s\d/.test(t))) throw new Error(`${label}: an amount shows without the rent permission`);
  await basics(page, label, width, 1);
  await open(page, origin, width, 'unit=u2&money=rent_off&lang=en');
  await page.getByText('Rent is not switched on yet.').first().waitFor({ state: 'visible' });
  await expectText(page, `${label}-rent-off`, ['Rent is not switched on yet.']);
  await open(page, origin, width, 'building=none&lang=en');
  await page.locator('#pm-building-units').waitFor({ state: 'visible' });
  await expectText(page, `${label}-none`, ['Units with no building']);
  if (await page.getByRole('button', { name: 'Edit building' }).count()) throw new Error(`${label}: the no-building page offers Edit building`);
  await basics(page, `${label}-none`, width);
  console.log(`ok ${label}: money hidden by permission and by rent off, view-only, units with no building`);
}

async function checkStates(page, origin, width) {
  for (const status of ['loading', 'empty', 'failed', 'no-access']) {
    const label = `buildings-${width}-${status}`;
    await open(page, origin, width, `status=${status}`);
    if (status === 'loading') {
      await page.locator('.standard-loading[data-shown]').first().waitFor({ state: 'attached' });
    } else if (status === 'empty') {
      await page.locator('.standard-state--empty').waitFor({ state: 'visible' });
      if (!await page.getByRole('button', { name: 'إضافة مبنى' }).count()) throw new Error(`${label}: the empty view does not offer «إضافة مبنى»`);
      // Both first steps the empty line names are offered (BW-SP-04): «إضافة مبنى» in sight on every width, «إضافة وحدة»
      // as the header's secondary action, in the bottom bar's menu on a phone (P13.S9.2).
      if (!isPhone(width)) {
        if (!await page.getByRole('button', { name: 'إضافة وحدة' }).count()) throw new Error(`${label}: the empty view does not offer «إضافة وحدة»`);
      } else {
        await page.locator('.standard-page-top__phone-bar .standard-actions-menu__trigger').click();
        await page.getByRole('menuitem', { name: 'إضافة وحدة', exact: true }).waitFor({ state: 'visible' });
        await page.keyboard.press('Escape');
        await page.getByRole('menuitem', { name: 'إضافة وحدة', exact: true }).waitFor({ state: 'hidden' });
      }
      await basics(page, label, width);
    } else if (status === 'failed') {
      await page.getByRole('button', { name: 'إعادة المحاولة', exact: true }).first().waitFor({ state: 'visible' });
    } else {
      await page.locator('[data-status="no-access"]').first().waitFor({ state: 'visible' });
    }
    console.log(`ok ${label}`);
  }
}

/** The owner's test findings of 6 Dec: clear links, back to the record, units peek, structured owners and repairs, unit search. */
async function checkOwnerFindings(page, origin, width, lang) {
  const label = `owner-findings-${width}-${lang}`;
  const en = lang === 'en' ? 'lang=en' : '';
  // 3: peek at a building's units from the list, search them, open the building from the panel.
  await open(page, origin, width, en);
  await ready(page);
  await page.getByRole('button', { name: W('عرض وحدات برج تجريبي', 'Show the units in Sample Tower', lang) }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor({ state: 'visible' });
  await ready(page);
  const before = await dialog.locator('.standard-data-list__row, .standard-data-list__card, tbody tr').count();
  if (before < 2) throw new Error(`${label}: the units peek lists ${before} units`);
  await dialog.getByRole('searchbox').fill('12');
  await page.waitForFunction(() => document.querySelectorAll('[role="dialog"] .standard-data-list__row, [role="dialog"] .standard-data-list__card, [role="dialog"] tbody tr').length >= 1);
  const after = await dialog.locator('.standard-data-list__row, .standard-data-list__card, tbody tr').count();
  if (after >= before) throw new Error(`${label}: the peek search did not narrow the units (${before} -> ${after})`);
  await basics(page, `${label}-peek`, width, 1, '[role="dialog"]');
  if (new URL(page.url()).searchParams.get('building')) throw new Error(`${label}: the peek left the list`);
  await dialog.getByRole('button', { name: W('فتح المبنى', 'Open the building', lang) }).click();
  await page.waitForFunction(() => new URL(location.href).searchParams.get('building') === 'b1');
  await page.locator('#pm-building-units').waitFor({ state: 'visible' });
  // 1 (crumbs, shared PageTop): a link crumb is earth with no underline; the current crumb is shade at 500 and no link.
  const crumbs = await page.evaluate(() => {
    const nav = document.querySelector('.standard-page-top__breadcrumb');
    if (!nav) return null;
    const a = nav.querySelector('a'); const cur = nav.querySelector('[aria-current="page"]');
    const sa = a && getComputedStyle(a); const sc = cur && getComputedStyle(cur);
    return { link: sa ? [sa.color, sa.textDecorationLine] : null, current: sc ? [sc.color, sc.fontWeight] : null, height: a?.getBoundingClientRect().height ?? 0 };
  });
  if (crumbs) {
    if (!crumbs.link || crumbs.link[0] !== 'rgb(107, 66, 38)' || crumbs.link[1].includes('underline')) throw new Error(`${label}: a link crumb is not earth without an underline (${JSON.stringify(crumbs.link)})`);
    if (!crumbs.current || crumbs.current[1] !== '500') throw new Error(`${label}: the current crumb is not weight 500 (${JSON.stringify(crumbs.current)})`);
  } else if (!isPhone(width)) throw new Error(`${label}: no breadcrumb on the building page`);
  // 5: the building's units have the standard list search.
  const units = page.locator('section[aria-labelledby="pm-building-units"]');
  await units.getByRole('searchbox').fill('12');
  await page.waitForFunction(() => document.querySelector('section[aria-labelledby="pm-building-units"]')?.textContent?.includes('12'));
  // 4: owners as a list with a share; maintenance as counts and rows with a status, linked to the repair.
  const owners = page.locator('section[aria-labelledby="pm-building-owners"]');
  if (!await owners.locator('a[href*="pm-people-x-role=owner"]').count()) throw new Error(`${label}: an owner is not a link`);
  if (!(await owners.textContent())?.includes('%')) throw new Error(`${label}: the owners list shows no share`);
  const repairs = page.locator('section[aria-labelledby="pm-building-repairs"]');
  await expectText(page, label, [W('طارئة أو عاجلة', 'Emergency or urgent', lang), W('جديد', 'New', lang)]);
  // The counts are tags in the card's head (RV-SP-03): «مفتوحة · n», not the rows' own status chips.
  if (!await repairs.locator('.pm-props__tags .standard-status-chip', { hasText: W('مفتوحة', 'Open', lang) }).count()) throw new Error(`${label}: maintenance has no open count`);
  // 1: a record link is earth (B1.2) and bold, with no underline at rest (owner, 6 Dec).
  const style = await owners.locator('a.pm-props__link').first().evaluate((a) => { const s = getComputedStyle(a); return { color: s.color, line: s.textDecorationLine }; });
  if (style.color !== 'rgb(107, 66, 38)' || style.line.includes('underline')) throw new Error(`${label}: a record link is not earth without an underline (${style.color}, ${style.line})`);
  // 2: a link to another record carries where it came from (the shared return contract).
  const ownerLink = owners.locator('a.pm-props__link').first();
  await ownerLink.click();
  await page.waitForFunction(() => new URL(location.href).search.includes('pm-people'));
  const from = await page.evaluate(() => window.history.state?.usr?.from);
  if (!String(from).includes('building=b1')) throw new Error(`${label}: the owner link carried no state.from (${from})`);
  // The receiving side on my own pages: a building opened from a record shows Back, and Back returns to that record.
  await open(page, origin, width, `unit=u2${en ? `&${en}` : ''}`);
  await page.locator('#pm-unit-lease').waitFor({ state: 'visible' });
  await page.evaluate(() => {
    const from = `/${location.search}`; // the router's own path: the preview's basename is not part of it
    const next = new URL(location.href); next.searchParams.delete('unit'); next.searchParams.set('building', 'b1');
    window.history.pushState({ usr: { from }, key: 'from-test', idx: (window.history.state?.idx ?? 0) + 1 }, '', next.pathname + next.search);
    window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
  });
  await page.locator('#pm-building-units').waitFor({ state: 'visible' });
  // The Back button names the page it returns to (pm-money's finding, 6 Dec), and returns there.
  await page.getByRole('button', { name: W('رجوع إلى الوحدة', 'Back to the unit', lang), exact: true }).first().click();
  await page.waitForFunction(() => new URL(location.href).searchParams.get('unit') === 'u2');
  // Opened from another section (Collections → a unit), Back names that section, not Properties.
  await page.evaluate(() => {
    const next = new URL(location.href);
    window.history.pushState({ usr: { from: '/property-management/rent' }, key: 'from-rent', idx: (window.history.state?.idx ?? 0) + 1 }, '', next.pathname + next.search);
    window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
  });
  await page.getByRole('button', { name: W('رجوع إلى التحصيل', 'Back to Collections', lang), exact: true }).first().waitFor({ state: 'visible' });
  // While a return address is set, the trail's first crumb names that page instead of claiming Properties.
  if (!isPhone(width)) {
    const first = page.locator('.standard-page-top__breadcrumb a').first();
    if ((await first.innerText()).trim() !== W('التحصيل', 'Collections', lang)) throw new Error(`${label}: the first crumb does not name the return page (${await first.innerText()})`);
  }
  // Collections → unit → its building → Back → Back: history keeps each page's own return address (UI-PB-BK-05).
  await page.evaluate(() => {
    const from = `/${location.search}`;
    const next = new URL(location.href); next.searchParams.delete('unit'); next.searchParams.set('building', 'b1');
    window.history.pushState({ usr: { from }, key: 'from-unit', idx: (window.history.state?.idx ?? 0) + 1 }, '', next.pathname + next.search);
    window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
  });
  await page.getByRole('button', { name: W('رجوع إلى الوحدة', 'Back to the unit', lang), exact: true }).first().click();
  await page.getByRole('button', { name: W('رجوع إلى التحصيل', 'Back to Collections', lang), exact: true }).first().waitFor({ state: 'visible' });
  // A ?returnTo= address belongs to the record it came with: a step inside the page drops it (UI-PB-BK-01).
  const back = encodeURIComponent('/property-management/maintenance?pm-maintenance-x-record=r1');
  await open(page, origin, width, `building=b1&returnTo=${back}${en ? `&${en}` : ''}`);
  await page.getByRole('button', { name: W('رجوع إلى طلب الصيانة', 'Back to the maintenance request', lang), exact: true }).first().waitFor({ state: 'visible' });
  const buildingUnits = page.locator('section[aria-labelledby="pm-building-units"]');
  await buildingUnits.getByRole('button', { name: lang === 'ar' ? /^فتح / : /^Open / }).first().click();
  await page.waitForFunction(() => new URL(location.href).searchParams.get('unit'));
  await page.locator('section[aria-labelledby="pm-unit-lease"]').waitFor({ state: 'visible' });
  if (await page.evaluate(() => new URL(location.href).searchParams.has('returnTo'))) throw new Error(`${label}: returnTo followed a step inside Properties`);
  if (await page.getByRole('button', { name: W('رجوع إلى طلب الصيانة', 'Back to the maintenance request', lang) }).count()) throw new Error(`${label}: a unit opened inside Properties still names the repair (${await page.evaluate(() => location.search)} ${JSON.stringify(await page.evaluate(() => history.state))})`);
  // RV-SP-01 / BW-SP-01..02: a unit opened from another page (its path then lacks the building) still shows its building
  // and project in «تفاصيل الوحدة», on a computer as on a phone.
  await open(page, origin, width, `unit=u1&returnTo=${encodeURIComponent('/property-management/leases')}${en ? `&${en}` : ''}`);
  const unitDetails = page.locator('section[aria-labelledby="pm-unit-details"]');
  await unitDetails.waitFor({ state: 'visible' });
  if (!await unitDetails.locator('a[href*="building=b1"]').count()) throw new Error(`${label}: a unit opened from another page does not link its building`);
  if (!(await unitDetails.textContent())?.includes('مشروع تجريبي')) throw new Error(`${label}: the unit's project is not shown`);
  // D3: «إنشاء عقد لهذه الوحدة» follows pm.leasing.create_lease (or the leasing request keys): a reader without them sees none.
  await open(page, origin, width, `unit=u4&access=view${en ? `&${en}` : ''}`);
  await page.locator('section[aria-labelledby="pm-unit-lease"]').waitFor({ state: 'visible' });
  if (await page.getByRole('button', { name: W('إنشاء عقد لهذه الوحدة', 'Create a lease for this unit', lang) }).count()) throw new Error(`${label}: a lease button shows without the permission to create a lease`);
  console.log(`ok ${label}: units peek with search, unit search, structured owners and repairs, earth links, state.from out and back`);
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED Properties buildings rendered checks: no installed Chromium or Edge browser found';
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
    // --asking-only: just the unit's asking rent, at both widths and in both languages.
    if (process.argv.includes('--asking-only')) {
      for (const width of [PHONE, 1366]) for (const lang of ['ar', 'en']) await checkAskingRent(page, server.origin, width, lang);
      console.log('Properties buildings asking-rent check passed.');
      return;
    }
    // --table-place-only: just RV-D87-1, the computer table's own scroll kept with Back.
    if (process.argv.includes('--table-place-only')) {
      for (const lang of ['ar', 'en']) { await checkTablePlace(page, server.origin, lang); await checkUnitsTablePlace(page, server.origin, lang); }
      console.log('Properties buildings table place check passed.');
      return;
    }
    // --polish-only: just the phone polish of 14 Dec (one-line reasons, «+n», tenant and rent, back keeps the place).
    if (process.argv.includes('--polish-only')) {
      for (const lang of ['ar', 'en']) await checkPhonePolish(page, server.origin, lang);
      console.log('Properties buildings phone polish check passed.');
      return;
    }
    // --setup-only: just «مبنى جديد», at both widths and in both languages.
    if (process.argv.includes('--setup-only')) {
      for (const width of [PHONE, 1366]) for (const lang of ['ar', 'en']) await checkBuildingSetup(page, server.origin, width, lang);
      console.log('Properties buildings setup check passed.');
      return;
    }
    // --full-rows-only: just the TEST-length rows check (RV-SP-D1), for a quick rerun after a layout change.
    if (process.argv.includes('--full-rows-only')) {
      for (const lang of ['ar', 'en']) await checkFullRows(page, server.origin, 1366, lang);
      console.log('Properties buildings full-rows check passed.');
      return;
    }
    for (const width of [PHONE, 1366]) {
      for (const lang of ['ar', 'en']) {
        await checkBuildingsView(page, server.origin, width, lang);
        await checkBuildingPage(page, server.origin, width, lang);
        await checkStale(page, server.origin, width, lang);
        await checkUnitPage(page, server.origin, width, lang);
        await checkAskingRent(page, server.origin, width, lang);
        await checkBuildingSetup(page, server.origin, width, lang);
        await checkOwnerFindings(page, server.origin, width, lang);
        if (!isPhone(width)) await checkFullRows(page, server.origin, width, lang);
        if (!isPhone(width)) await checkTablePlace(page, server.origin, lang);
        if (!isPhone(width)) await checkUnitsTablePlace(page, server.origin, lang);
        if (isPhone(width)) await checkPhonePolish(page, server.origin, lang);
      }
      await checkHiddenAndViewOnly(page, server.origin, width);
      await checkStates(page, server.origin, width);
    }
    if (outside.length) throw new Error(`requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
    console.log('ok buildings preview: no request to another origin, /api or /rest');
    console.log('Properties buildings rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(`FAIL Properties buildings rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
