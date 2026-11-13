#!/usr/bin/env node
/*
 * Rendered check for the Projects & Inventory page (InventoryHome) on the design standard, on sample data only.
 * Starts its own Vite on a free port bound to 127.0.0.1, opens design-standard-inventory-preview.html at 390×844 and
 * 1366×900 in Arabic and English, and checks: one main button per state, tap sizes (44 on a phone, 40 on a computer),
 * no sideways scroll, contrast, no cut-off text, no browser dropdown or date box, no request to another origin, /api
 * or /rest, and the key flows (L6 order with the soonest reservation first, counters opening their filtered units,
 * the comparison opening a project's units, the projects list's search and filters kept by back, a project's page and
 * its tabs, the units tab's main button and project filter, the discount threshold saved and refused, the viewer's
 * view, the backend-down banner, a server refusal worded as view-only with no retry and no console error (RV-SI-2),
 * the comparison fitting the app's 1366 content width (UI-SI-15) and the five states). Exits 1 on failure.
 *
 * The shared pieces not yet on the standard (UnitsInventory, the licence card, payment plans, files, partner inventory,
 * project material; PARITY G8, G9) sit in `.inventory-legacy` and are left out of the measurements.
 * INVENTORY_PHONE_WIDTH tries a narrower phone (e.g. 360); DESIGN_CPU_THROTTLE=6 (openSteadyPage) slows the CPU.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const PREVIEW = '/design-standard-inventory-preview.html';
const SOURCE = '/src/dev/screens/inventory/inventoryPreview.tsx';
const PHONE_WIDTH = Number(process.env.INVENTORY_PHONE_WIDTH || 390);
const isPhone = (width) => width < 768;
const WORDS = {
  ar: { sections: 'أقسام المخزون', projects: 'المشاريع', units: 'الوحدات', overview: 'نظرة عامة', openUnit: 'فتح الوحدة', title: 'المشاريع والمخزون', addProject: 'إضافة مشروع', addUnit: 'إضافة وحدة' },
  en: { sections: 'Inventory sections', projects: 'Projects', units: 'Units', overview: 'Overview', openUnit: 'Open unit', title: 'Projects & Inventory', addProject: 'Add Project', addUnit: 'Add Unit' },
};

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
  throw new Error('Vite did not serve the Projects & Inventory preview within 30 seconds');
}

async function open(page, origin, width, query = '') {
  await page.setViewportSize({ width, height: isPhone(width) ? 844 : 900 });
  await page.goto(`${origin}${PREVIEW}${query}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
}

/** One main button, tap sizes, no sideways scroll, contrast and no cut-off text. */
async function checkBasics(page, label, width, expectedMain) {
  await settle(page, label);
  const mainCount = await page.locator('button[data-tone="main"]:visible').evaluateAll((els) => els.filter((e) => !e.closest('.inventory-legacy')).length);
  if (mainCount !== expectedMain) throw new Error(`${label}: one-main-button found ${mainCount}, expected ${expectedMain}`);
  const controls = await page.locator('button, a[href]').evaluateAll((elements) => elements.flatMap((element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    if (style.display === 'none' || style.visibility === 'hidden' || rect.width === 0 || rect.height === 0) return [];
    if (element.closest('.design-inventory__note, .inventory-legacy')) return [];
    return [{ label: element.getAttribute('aria-label') || element.textContent?.trim().slice(0, 40) || element.tagName, width: rect.width, height: rect.height }];
  }));
  const small = controls.filter((c) => c.width < (isPhone(width) ? 44 : 0) || c.height < (isPhone(width) ? 44 : 40));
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
      if (!text || !element || !visible(element) || element.closest('script, style, noscript, .inventory-legacy')) continue;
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
  const cut = await page.locator('.inventory-attention__row, .inventory-counter, .inventory-value, .standard-data-list__card').evaluateAll((cards) => cards.flatMap((card) => {
    const box = card.getBoundingClientRect();
    return [...card.querySelectorAll('.inventory-attention__unit, .inventory-counter__label, .inventory-value__amount, .standard-status-chip, .standard-button')]
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && (element.scrollWidth > element.clientWidth + 1 || rect.left < box.left - 1 || rect.right > box.right + 1);
      })
      .map((element) => element.textContent.trim().slice(0, 40));
  }));
  if (cut.length) throw new Error(`${label}: cut-off text ${[...new Set(cut)].slice(0, 5).join(' | ')}`);
  // Only connected boxes count: a list being replaced (a new project) leaves detached ones for a moment.
  const boxes = await page.locator('select, input[type="date"], input[type="datetime-local"], input[type="time"]').evaluateAll((els) => els
    .filter((e) => e.isConnected && !e.closest('.inventory-legacy'))
    .map((e) => `${e.tagName.toLowerCase()} in ${[...function* up(n) { for (let x = n.parentElement; x; x = x.parentElement) if (x.className) yield String(x.className).split(' ')[0]; }(e)].slice(0, 4).join(' < ')}`));
  if (boxes.length) throw new Error(`${label}: a browser dropdown or date box is on the screen: ${boxes.slice(0, 3).join(', ')}`);
  return `one-main-button (${expectedMain}), tap-size (${controls.length}), no-sideways-scroll (${overflow.page}/${overflow.viewport}), contrast (${contrast.checked})`;
}


/** Opens a section tab wherever it is: in the tab row, or under «المزيد» when the phone has no room (P6.1). */
async function openTab(page, listLabel, name) {
  const row = page.locator(`.standard-tabs__list[aria-label="${listLabel}"]`).first().getByRole('tab', { name: new RegExp(`^${name}`) });
  if (await row.count() && await row.first().isVisible()) {
    await row.first().click();
    return;
  }
  const more = page.locator('.standard-tabs__more').first();
  if (!await more.count()) throw new Error(`the tab «${name}» is neither in the tab row nor under «المزيد»`);
  await more.click();
  const sheet = page.getByRole('dialog');
  await sheet.waitFor({ state: 'visible' });
  await sheet.getByRole('tab', { name: new RegExp(`^${name}`) }).click();
  await sheet.waitFor({ state: 'detached' });
}

const query = (page, name) => new URL(page.url()).searchParams.get(name);

async function checkReady(page, origin, width, lang) {
  const phone = isPhone(width);
  const label = `inventory-${width}-${lang}`;
  const ar = lang === 'ar';
  const w = WORDS[lang];
  await open(page, origin, width, ar ? '' : '?lang=en');
  await page.locator('#inventory-attention-title').waitFor({ state: 'visible' });
  if (await page.locator('h1').count() !== 1) throw new Error(`${label}: expected one h1`);
  if (await page.locator('.inventory-home').getAttribute('dir') !== (ar ? 'rtl' : 'ltr')) throw new Error(`${label}: wrong direction`);
  // L6.1: what needs follow-up first, then the counters (L6.2), then the comparison.
  const order = await page.evaluate(() => ['#inventory-attention-title', '#inventory-expiring-title', '#inventory-offers-title', '#inventory-units-title', '.inventory-counters', '#inventory-comparison-title']
    .map((selector) => document.querySelector(selector)?.getBoundingClientRect().top ?? -1));
  if (order.some((top) => top < 0) || order.some((top, i) => i > 0 && top < order[i - 1])) throw new Error(`${label}: L6 order is wrong: ${order.join(', ')}`);
  if (await page.locator('.inventory-counter').count() !== 4) throw new Error(`${label}: expected four counters (L3.1)`);
  // The soonest reservation (A-107, in 5 hours) is first. UI-SI-15: a row's «فتح الوحدة» is secondary; the discount
  // «حفظ» is the screen's one main button for whoever sets prices.
  const firstRow = page.locator('.inventory-attention__row').first();
  if (!(await firstRow.textContent()).includes('A-107')) throw new Error(`${label}: the soonest reservation is not first`);
  if (await page.locator('.inventory-attention__row button[data-tone="main"]').count()) throw new Error(`${label}: a follow-up row's action is drawn as the main button`);
  if (await page.locator('#inventory-discount-title ~ form button[data-tone="main"]').count() !== 1) throw new Error(`${label}: the discount «حفظ» is not the main button`);
  const counts = await page.locator('.inventory-counter__number').allTextContents();
  if (counts.join(',') !== '12,3,6,2') throw new Error(`${label}: counters read ${counts.join(',')}`);
  if (!/14,855,000/.test(await page.locator('.inventory-value__amount').textContent())) throw new Error(`${label}: sellable value is wrong`);
  if (!(await page.locator('.inventory-value__amount').textContent()).includes(ar ? 'ريال' : 'SAR')) throw new Error(`${label}: money without its unit`);
  if (/[٠-٩۰-۹]/.test(await page.locator('.inventory-overview').textContent())) throw new Error(`${label}: Arabic-Indic digits on screen`);
  if (phone ? !await page.locator('.standard-data-list__card').count() : !await page.locator('.standard-data-list__table').count()) throw new Error(`${label}: the comparison is not ${phone ? 'cards' : 'a table'}`);
  // BW-INV-2: a phone card shows the sales progress and the blocked units.
  if (phone) {
    const card = await page.locator('.standard-data-list__card').first().textContent();
    if (!card.includes('(25%)') || !card.includes(ar ? 'موقوفة' : 'Blocked')) throw new Error(`${label}: the phone comparison card lacks progress or blocked: ${card}`);
  }
  const basics = await checkBasics(page, label, width, 1);
  // UI-SI-15: in the app a 1366 computer leaves about 1020 px beside the side menu; the comparison fits it without
  // scrolling inside the table (it needed 1248). The preview has no side menu, so its content is narrowed to that.
  let fits = '';
  if (width === 1366) {
    const fit = await page.evaluate(() => {
      const main = document.querySelector('.design-inventory__main');
      main.style.maxWidth = '1084px';
      const scroll = document.querySelector('.inventory-comparison .standard-data-list__table-scroll');
      const result = { scroll: scroll?.scrollWidth ?? -1, client: scroll?.clientWidth ?? -1, narrowest: -1 };
      // The table's own narrowest width: with no room it shrinks to it and scrolls by the rest.
      main.style.maxWidth = '400px';
      result.narrowest = scroll?.scrollWidth ?? -1;
      main.style.maxWidth = '';
      return result;
    });
    if (fit.scroll < 0 || fit.scroll > fit.client + 1) throw new Error(`${label}: the comparison scrolls inside its table at the app's 1366 width: ${fit.scroll} > ${fit.client}`);
    // Room to spare, so a machine with wider fallback fonts (CI's Linux needs about 56 px more than a Mac) still fits.
    if (fit.narrowest < 0 || fit.narrowest > fit.client - 40) throw new Error(`${label}: the comparison has under 40 px to spare at the app's 1366 width: needs ${fit.narrowest} of ${fit.client}`);
    fits = `, comparison fits ${fit.scroll}/${fit.client} at the app's 1366 width (needs ${fit.narrowest})`;
  }
  if (!ar) {
    for (const text of ['Projects & Inventory', 'Reservations expiring within 3 days', 'Offers awaiting response', 'Project comparison', 'Sellable inventory value']) {
      if (!(await page.locator('body').textContent()).includes(text)) throw new Error(`${label}: English is missing «${text}»`);
    }
    console.log(`ok ${label}: English, LTR, ${basics}${fits}`);
    return;
  }

  // A counter opens its filtered units; back returns to the home.
  await page.locator('.inventory-counter').nth(1).click();
  await page.waitForURL(/\/projects-inventory\/units\?/);
  if (query(page, 'status') !== 'reserved') throw new Error(`${label}: the reserved counter opened status ${query(page, 'status')}`);
  await page.locator('.inventory-legacy').first().waitFor({ state: 'visible' });
  await checkBasics(page, `${label}-units`, width, 1);
  if (!(await page.locator('button[data-tone="main"]:visible').first().textContent()).includes(w.addUnit)) throw new Error(`${label}: the units tab's main button is not «${w.addUnit}»`);
  await page.goBack();
  await page.locator('#inventory-attention-title').waitFor({ state: 'visible' });
  // The attention row opens its unit.
  await page.locator('.inventory-attention__row').first().getByRole('button').click();
  await page.waitForURL(/\/projects-inventory\/units\?unit=/);
  await page.goBack();
  await page.locator('#inventory-comparison-title').waitFor({ state: 'visible' });
  // The comparison opens a project's units: a sold count on a computer, «الوحدات» on a phone card.
  if (phone) await page.locator('.standard-data-list__card').first().getByRole('button', { name: /وحدات/ }).click();
  else await page.locator('.inventory-count-button[aria-label^="وحدات مشروع تجريبي 1: مباعة"]').click();
  await page.waitForURL(/\/projects-inventory\/units\?/);
  if (!query(page, 'project') || (!phone && query(page, 'status') !== 'sold')) throw new Error(`${label}: the comparison lost its project or status: ${page.url()}`);
  await page.goBack();
  await page.locator('#inventory-comparison-title').waitFor({ state: 'visible' });
  // UI-INV-04: a project opened from the comparison says back goes to the overview, and it does.
  await page.locator('#inventory-comparison-title ~ .standard-data-list .standard-data-list__row-open, #inventory-comparison-title ~ .standard-data-list .standard-data-list__card-open').first().click();
  await page.locator('#inventory-project-title').waitFor({ state: 'visible' });
  const backToOverview = page.getByRole('button', { name: 'العودة إلى نظرة عامة', exact: true });
  if (!await backToOverview.count() || await page.getByRole('button', { name: 'العودة للمشاريع', exact: true }).count()) throw new Error(`${label}: back from a comparison project is not labelled «العودة إلى نظرة عامة»`);
  await backToOverview.click();
  await page.locator('#inventory-comparison-title').waitFor({ state: 'visible' });
  if (!page.url().includes('/projects-inventory/overview')) throw new Error(`${label}: «العودة إلى نظرة عامة» went to ${page.url()}`);
  console.log(`ok ${label}: L6 order (follow-up, expiring, offers, units, counters, comparison), soonest reservation first, row actions secondary and the discount «حفظ» main${fits}, four counters 12/3/6/2, value in ريال, Latin digits, ${basics}; counters, rows and the comparison open their filtered units`);
}

async function checkProjects(page, origin, width) {
  const phone = isPhone(width);
  const label = `inventory-${width}-projects`;
  await open(page, origin, width, '?section=projects');
  await page.locator('.standard-list-controls').waitFor({ state: 'visible' });
  if (!(await page.locator('button[data-tone="main"]:visible').first().textContent()).includes('إضافة مشروع')) throw new Error(`${label}: the main button is not «إضافة مشروع»`);
  if (phone ? !await page.locator('.standard-data-list__card').count() : !await page.locator('.standard-data-list__table').count()) throw new Error(`${label}: the list is not ${phone ? 'cards' : 'a table'}`);
  const basics = await checkBasics(page, label, width, 1);
  // A stage chip filters (one at a time); the city from «المزيد من التصفية» becomes a removable chip.
  await page.getByRole('button', { name: 'جاهز', exact: true }).click();
  await page.waitForFunction(() => new URLSearchParams(window.location.search).get('projects-f') === 'ready');
  if (await page.locator('.standard-data-list__row-open, .standard-data-list__card-open').count() !== 1) throw new Error(`${label}: the stage chip did not filter`);
  await page.getByRole('button', { name: 'جاهز', exact: true }).click();
  await page.getByRole('button', { name: 'المزيد من التصفية', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'المزيد من التصفية' });
  await sheet.waitFor({ state: 'visible' });
  await checkBasics(page, `${label}-sheet`, width, 2);
  await sheet.getByRole('radio', { name: 'جدة', exact: true }).click();
  await sheet.getByRole('button', { name: /^عرض النتائج \(\d+\)$/ }).click();
  await sheet.waitFor({ state: 'detached' });
  if (query(page, 'projects-x-city') !== 'جدة') throw new Error(`${label}: the city is not in the address`);
  await page.getByRole('button', { name: 'إزالة تصفية المدينة: جدة', exact: true }).click();
  await page.waitForFunction(() => !new URLSearchParams(window.location.search).get('projects-x-city'));
  // Search, open a project, back: the search is kept (F5).
  await page.getByRole('searchbox', { name: 'بحث المشاريع', exact: true }).fill('تجريبي 2');
  await page.waitForFunction(() => new URLSearchParams(window.location.search).get('projects-q') === 'تجريبي 2');
  await page.locator('.standard-data-list__row-open, .standard-data-list__card-open').first().click();
  await page.locator('#inventory-project-title').waitFor({ state: 'visible' });
  if (!(await page.locator('#inventory-project-title').textContent()).includes('مشروع تجريبي 2')) throw new Error(`${label}: opened the wrong project`);
  await checkBasics(page, `${label}-project`, width, 1);
  // C2: the project's heading has focus; UI-INV-03: refresh sits in the row with back and edit.
  if (!await page.locator('#inventory-project-title').evaluate((e) => e === document.activeElement)) throw new Error(`${label}: the project heading did not take focus`);
  if (!await page.locator('.inventory-project-head').getByRole('button', { name: 'تحديث' }).count()) throw new Error(`${label}: refresh is not in the row with back and edit`);
  // BW-INV-1: the project's units tab adds a unit to it; «تعديل المشروع» steps back to secondary (P1.2).
  await openTab(page, 'أقسام المشروع', 'الوحدات');
  await page.waitForFunction(() => new URLSearchParams(window.location.search).get('tab') === 'units');
  // The licence card is already a legacy piece on the overview tab, so wait for this tab's own main button.
  await page.locator('button[data-tone="main"]', { hasText: 'إضافة وحدة' }).first().waitFor({ state: 'attached', timeout: 10000 }).catch(() => undefined);
  const projectMain = await page.locator('button[data-tone="main"]').allTextContents();
  if (!projectMain.some((text) => text.includes('إضافة وحدة'))) throw new Error(`${label}: the project's units tab has no «إضافة وحدة» main button: ${projectMain.join(' | ')}`);
  await checkBasics(page, `${label}-project-units`, width, 1);
  // The project's tabs live in ?tab=; its inventory summary opens the project's units with a status.
  await openTab(page, 'أقسام المشروع', 'الملفات');
  await page.waitForFunction(() => new URLSearchParams(window.location.search).get('tab') === 'files');
  await openTab(page, 'أقسام المشروع', 'نظرة عامة');
  await page.waitForFunction(() => !new URLSearchParams(window.location.search).get('tab'));
  await page.getByRole('button', { name: 'العودة للمشاريع' }).click();
  await page.locator('.standard-list-controls').waitFor({ state: 'visible' });
  if (await page.getByRole('searchbox', { name: 'بحث المشاريع', exact: true }).inputValue() !== 'تجريبي 2') throw new Error(`${label}: back lost the search`);
  // C2: back puts focus on the project's open button.
  if (!/مشروع تجريبي 2$/.test(await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? ''))) throw new Error(`${label}: focus did not return to the project's open button`);
  // C1: the system back from a project page returns to the list with its search (a pushed history entry).
  await page.locator('.standard-data-list__row-open, .standard-data-list__card-open').first().click();
  await page.locator('#inventory-project-title').waitFor({ state: 'visible' });
  await page.goBack();
  await page.locator('.standard-list-controls').waitFor({ state: 'visible' });
  if (query(page, 'detail') || await page.getByRole('searchbox', { name: 'بحث المشاريع', exact: true }).inputValue() !== 'تجريبي 2') throw new Error(`${label}: system back did not return to the list with its search`);
  await page.locator('.standard-data-list__row-open, .standard-data-list__card-open').first().click();
  await page.locator('.inventory-summary__row').first().click();
  await page.waitForURL(/\/projects-inventory\/units\?/);
  if (query(page, 'status') !== 'available' || !query(page, 'project')) throw new Error(`${label}: the summary row lost its filter: ${page.url()}`);
  await page.goBack();
  await page.goBack();
  await page.locator('.standard-list-controls').waitFor({ state: 'visible' });
  if (await page.getByRole('searchbox', { name: 'بحث المشاريع', exact: true }).inputValue() !== 'تجريبي 2') throw new Error(`${label}: browser back lost the search`);
  // The section tabs reach every section, in the row or under «المزيد».
  await openTab(page, WORDS.ar.sections, 'مواد المشاريع');
  await page.waitForURL(/\/projects-inventory\/material/);
  console.log(`ok ${label}: ${phone ? 'cards' : 'table'} with «إضافة مشروع» main, stage chip, city chip from the sheet, search kept by back (button and browser), project page with tabs in ?tab= and summary rows opening filtered units, sections reachable; ${basics}`);
}

async function checkUnitsAndDiscount(page, origin, width) {
  const label = `inventory-${width}-units-discount`;
  await open(page, origin, width, '?section=units');
  await page.locator('.inventory-legacy').first().waitFor({ state: 'visible' });
  // The project filter is a search picker; choosing a project puts it in the address.
  await page.locator('.inventory-toolbar__project button').first().click();
  const picker = page.locator('.standard-search-picker__panel, [role="dialog"], [role="listbox"]').last();
  await picker.waitFor({ state: 'visible' });
  await page.getByRole('option', { name: /مشروع تجريبي 3/ }).click();
  await page.waitForFunction(() => new URLSearchParams(window.location.search).get('project'));
  // O1: measure only once the new units list shows the chosen project's units and no other project's.
  await page.waitForFunction(() => {
    const text = document.querySelector('.inventory-legacy')?.textContent ?? '';
    return text.includes('C-301') && !text.includes('A-101');
  }, null, { timeout: 10000 });
  await checkBasics(page, `${label}-units`, width, 1);
  // Discount: a wrong value says how to fix it; a right one saves with «تم الحفظ» on the button (P5.1).
  await open(page, origin, width, '');
  const field = page.getByRole('textbox', { name: /حد الخصم دون اعتماد/ });
  await field.waitFor({ state: 'visible' });
  await page.waitForFunction(() => !document.querySelector('#inventory-discount-title ~ form button[disabled]'));
  await field.fill('150');
  await field.blur();
  await page.getByText('اكتب نسبة من 0 إلى 100').waitFor({ state: 'visible' });
  await field.fill('7.5');
  await page.locator('#inventory-discount-title ~ form button[type="submit"]').click();
  await page.locator('#inventory-discount-title ~ form button[data-result="saved"]').waitFor({ state: 'attached' });
  await open(page, origin, width, '?fail=save');
  await page.waitForFunction(() => !document.querySelector('#inventory-discount-title ~ form button[disabled]'));
  await page.getByRole('textbox', { name: /حد الخصم دون اعتماد/ }).fill('9');
  await page.locator('#inventory-discount-title ~ form button[type="submit"]').click();
  await page.locator('.inventory-panel .standard-failure-banner').waitFor({ state: 'visible' });
  if (await page.getByRole('textbox', { name: /حد الخصم دون اعتماد/ }).inputValue() !== '9') throw new Error(`${label}: the refused value was lost`);
  console.log(`${'ok'} ${label}: project picker sets ?project= on the units tab; discount error with its fix, saved on the button, a refused save keeps the value under a failure banner`);
}

/** RV-SI-2: what the screen asked the sample backend since the page opened, and the console errors it logged. */
const calls = (page) => page.evaluate(() => window.__inventoryCalls ?? []);
const consoleErrors = [];

async function checkRolesAndBackend(page, origin, width) {
  const label = `inventory-${width}-roles`;
  consoleErrors.length = 0;
  await open(page, origin, width, '?role=viewer');
  await page.locator('#inventory-attention-title').waitFor({ state: 'visible' });
  if (await page.locator('#inventory-discount-title').count()) throw new Error(`${label}: the viewer sees the discount threshold`);
  // A viewer has no main button here (PARITY G10); it reads the snapshot without the managers' hold expiry, and no
  // refusal turns into "cannot be reached" or a console error.
  await checkBasics(page, `${label}-viewer`, width, 0);
  await page.waitForFunction(() => (window.__inventoryCalls ?? []).includes('app_inventory_snapshot_lean'));
  const viewerCalls = await calls(page);
  if (viewerCalls.includes('app_inventory_action:refresh')) throw new Error(`${label}: the viewer ran the managers' hold expiry: ${viewerCalls.join(', ')}`);
  if (await page.locator('.standard-failure-banner, .inventory-refused').count()) throw new Error(`${label}: the viewer sees a failure or refusal note with its figures loaded`);
  if (consoleErrors.length) throw new Error(`${label}: the viewer's page logged errors: ${consoleErrors.slice(0, 3).join(' | ')}`);
  await open(page, origin, width, '?role=viewer&section=projects');
  await page.locator('.standard-list-controls').waitFor({ state: 'visible' });
  if (await page.getByRole('button', { name: 'إضافة مشروع', exact: true }).count()) throw new Error(`${label}: the viewer can add a project`);
  await page.locator('.standard-data-list__row-open, .standard-data-list__card-open').first().click();
  await page.locator('#inventory-project-title').waitFor({ state: 'visible' });
  if (await page.getByRole('button', { name: 'تعديل المشروع', exact: true }).count()) throw new Error(`${label}: the viewer can edit a project`);
  await open(page, origin, width, '?fail=backend');
  await page.locator('.standard-failure-banner').first().waitFor({ state: 'visible' });
  const banner = await page.locator('.standard-failure-banner').first().textContent();
  if (!banner.includes('تعذّر الوصول إلى نظام المخزون') || /does not exist|function|قاعدة البيانات|الترحيل/.test(banner)) throw new Error(`${label}: backend banner reads «${banner}»`);
  await page.locator('#inventory-attention-title').waitFor({ state: 'visible' });
  await checkBasics(page, `${label}-backend`, width, 1);
  // RV-SI-2: the server refusing the figures (42501) is view-only in plain words: no failure banner, no retry, no
  // refresh, nothing logged as an error. With records on the screen it is a note over them ...
  for (const role of ['manager', 'viewer']) {
    consoleErrors.length = 0;
    await open(page, origin, width, `?fail=refused${role === 'viewer' ? '&role=viewer' : ''}`);
    await page.locator('.inventory-refused').waitFor({ state: 'visible' });
    const note = await page.locator('.inventory-refused').textContent();
    if (note.trim() !== 'للاطلاع فقط: يغيّر موظفو المخزون الحجوزات والعروض') throw new Error(`${label}-refused-${role}: the refusal reads «${note}»`);
    // BW-FA-2: the note sits where Refresh would be, beside the held actions, not as a page-wide banner.
    if (await page.locator('.inventory-refused').count() !== 1 || !await page.locator('.inventory-toolbar .inventory-refused').count()) throw new Error(`${label}-refused-${role}: the view-only note is not in the toolbar beside the actions, once`);
    if (await page.locator('.standard-failure-banner').count()) throw new Error(`${label}-refused-${role}: a refusal shows the "cannot be reached" banner`);
    if (await page.getByRole('button', { name: /إعادة المحاولة|^تحديث$/ }).count()) throw new Error(`${label}-refused-${role}: a refusal offers Try again or Refresh`);
    if (consoleErrors.length) throw new Error(`${label}-refused-${role}: a refusal was logged as an error: ${consoleErrors.slice(0, 3).join(' | ')}`);
    await checkBasics(page, `${label}-refused-${role}`, width, role === 'manager' ? 1 : 0);
  }
  // ... and with nothing to show it is the no-access state with those words, never the failed state.
  consoleErrors.length = 0;
  await open(page, origin, width, '?fail=refused&status=empty');
  await page.locator('.standard-state--no-access').waitFor({ state: 'visible' });
  const refusedState = await page.locator('.standard-state--no-access').textContent();
  // BW-FA-2: the empty refusal names its next step.
  if (!refusedState.includes('لا يتيح دورك عرض أرقام المخزون') || !refusedState.includes('اطلب من مديرك إضافة المشاريع والمخزون في الفريق والصلاحيات')) throw new Error(`${label}-refused-empty: the no-access state lacks the refusal words or its next step: «${refusedState}»`);
  if (await page.locator('.standard-state--failed').count() || await page.getByRole('button', { name: 'إعادة المحاولة' }).count()) throw new Error(`${label}-refused-empty: a refusal shows the failed state or a retry`);
  if (consoleErrors.length) throw new Error(`${label}-refused-empty: a refusal was logged as an error: ${consoleErrors.slice(0, 3).join(' | ')}`);
  console.log(`ok ${label}: the viewer has no discount, add or edit and runs no hold expiry; backend down shows its plain banner over read-only records; a refusal is a short view-only note in the toolbar or the no-access state with its next step, with no retry and no console error`);
}

const STATES = { loading: 0, empty: 1, failed: 0, 'no-access': 0 };

async function checkStatus(page, origin, width, status) {
  const label = `inventory-${width}-${status}`;
  await open(page, origin, width, `?status=${status}`);
  if (status === 'loading') {
    await page.locator('.standard-loading[data-shown]').first().waitFor({ state: 'attached' });
  } else if (status === 'empty') {
    await page.locator('.standard-state--empty').waitFor({ state: 'visible' });
    if (!(await page.locator('button[data-tone="main"]:visible').textContent()).includes('إضافة مشروع')) throw new Error(`${label}: the first action is not «إضافة مشروع»`);
  } else if (status === 'failed') {
    await page.locator('.standard-state--failed').waitFor({ state: 'visible' });
    if (!await page.getByRole('button', { name: 'إعادة المحاولة' }).count()) throw new Error(`${label}: no retry`);
  } else {
    await page.locator('.standard-state--no-access').waitFor({ state: 'visible' });
  }
  if (await page.locator('h1').count() !== 1) throw new Error(`${label}: expected one h1`);
  console.log(`ok ${label}: ${await checkBasics(page, label, width, STATES[status])}`);
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED Projects & Inventory rendered checks: no installed Chromium or Edge browser found';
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
    // Reduced motion and DESIGN_CPU_THROTTLE come from the shared openSteadyPage; checkBasics settles first (shared).
    const { page } = await openSteadyPage(browser);
    const outside = [];
    page.on('request', (request) => {
      const target = new URL(request.url());
      if (!['http:', 'https:'].includes(target.protocol)) return;
      if (target.origin !== server.origin || target.pathname.startsWith('/api/') || target.pathname.startsWith('/rest/')) outside.push(request.url());
    });
    const errors = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()); });
    for (const width of [PHONE_WIDTH, 1366]) {
      for (const lang of ['ar', 'en']) await checkReady(page, server.origin, width, lang);
      await checkProjects(page, server.origin, width);
      await checkUnitsAndDiscount(page, server.origin, width);
      await checkRolesAndBackend(page, server.origin, width);
      for (const status of Object.keys(STATES)) await checkStatus(page, server.origin, width, status);
    }
    if (outside.length) throw new Error(`requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
    console.log('ok inventory preview: no request to another origin, /api or /rest');
    if (errors.length) throw new Error(`page errors: ${errors.slice(0, 3).join(' | ')}`);
    console.log('Projects & Inventory rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(`FAIL Projects & Inventory rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
