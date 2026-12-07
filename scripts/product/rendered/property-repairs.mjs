#!/usr/bin/env node
/*
 * Rendered check for Prototype 5 (repairs, contractors, expenses) on sample data only: the Maintenance status tabs with
 * their counts (zero included), the repair page's six-step strip, the always-visible owner-approval block with the
 * office button grey and its reason above the limit, the breadcrumb back to the list, one log with a note box whose
 * dropped reply is retried without a second note, the supplier bill's split before saving (owners and office), and the
 * owner statement's summary line, running balance and PDF button. 390×844 and 1366×900, Arabic and English. The
 * helpers are the property check's (scripts/product/rendered/property.mjs). Exits 1 on failure.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const PREVIEW = '/design-standard-property-preview.html';
const SOURCE = '/src/dev/screens/property/preview.tsx';
const DANGER = 'rgb(142, 47, 34)';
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
  const child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--config','src/dev/screens/property/vite.config.mjs', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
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
  throw new Error('Vite did not serve the property preview within 30 seconds');
}

async function open(page, origin, width, query = '') {
  await page.setViewportSize({ width, height: isPhone(width) ? 844 : 900 });
  await page.goto(`${origin}${PREVIEW}${query}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
}

/** Waits for the sample data to answer: the screen leaves its loading shapes. */
async function ready(page) {
  await page.waitForFunction(() => {
    const state = document.querySelector('.standard-screen-state');
    return state && state.getAttribute('data-status') !== 'loading';
  }, null, { timeout: 10000 });
}

/** One main button, tap sizes, no sideways scroll, contrast and no cut-off text. */
async function checkBasics(page, label, width, expectedMain) {
  await settle(page, label);
  const phone = isPhone(width);
  const mainCount = await page.locator('button[data-tone="main"]:visible').count();
  if (mainCount !== expectedMain) throw new Error(`${label}: one-main-button found ${mainCount}, expected ${expectedMain}`);
  const controls = await page.locator('button, a[href], [role="radio"], input[type="checkbox"] + span').evaluateAll((elements) => elements.flatMap((element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    if (style.display === 'none' || style.visibility === 'hidden' || rect.width === 0 || rect.height === 0) return [];
    if (element.closest('.property-preview__note')) return [];
    // A tick's box is drawn inside its whole label, which is the tap target.
    if (element.matches('input[type="checkbox"] + span')) return [];
    return [{ label: element.getAttribute('aria-label') || element.textContent?.trim().slice(0, 40) || element.tagName, width: rect.width, height: rect.height }];
  }));
  const small = controls.filter((c) => c.width < (phone ? 44 : 0) || c.height < (phone ? 44 : 40));
  if (small.length) throw new Error(`${label}: tap-size ${small.slice(0, 6).map((c) => `${c.label} ${Math.round(c.width)}x${Math.round(c.height)}`).join(', ')}`);
  const overflow = await page.evaluate(() => ({ page: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), viewport: window.innerWidth }));
  if (overflow.page > overflow.viewport) {console.log('PM-OVERFLOW-DIAGNOSTIC '+JSON.stringify(await page.evaluate(()=>[...document.querySelectorAll('body *')].flatMap(el=>{const r=el.getBoundingClientRect();if(!r.width||r.left>=-0.5&&r.right<=innerWidth+0.5)return [];return [{tag:el.tagName,class:el.className,text:el.textContent?.trim().slice(0,80),left:r.left,right:r.right,width:r.width,parent:el.parentElement?.className,parentWidth:el.parentElement?.clientWidth}];}).slice(0,18))));if(process.env.PM_GALLERY){mkdirSync(process.env.PM_GALLERY,{recursive:true});await page.screenshot({path:process.env.PM_GALLERY+'/overflow-'+label.replace(/[^a-z0-9-]/gi,'-')+'.png',fullPage:false});}throw new Error(`${label}: no-sideways-scroll ${overflow.page} > ${overflow.viewport}`);}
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
    // While a sheet is open, only the sheet is measured: the page behind it is dimmed on purpose.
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
  // C6: each chip, button or name is measured against its own cell (a table cell, a card fact, a card), not the card.
  const cut = await page.locator('.standard-status-chip, .standard-button, .pm-props__unit-name, .pm-props__next-why, .pm-props__card h2').evaluateAll((elements) => elements
    .filter((element) => {
      const rect = element.getBoundingClientRect();
      if (rect.width === 0) return false;
      const cell = element.parentElement?.closest('td, th, .standard-data-list__card-fact, .standard-data-list__card-chip, .standard-data-list__card, .pm-props__card, .standard-overlay__surface');
      const outer = cell?.getBoundingClientRect();
      return element.scrollWidth > element.clientWidth + 1 || (outer && (rect.left < outer.left - 1 || rect.right > outer.right + 1));
    })
    .map((element) => element.textContent.trim().slice(0, 40)));
  if (cut.length) throw new Error(`${label}: cut-off text ${[...new Set(cut)].slice(0, 5).join(' | ')}`);
  if (await page.locator('select, input[type="date"], input[type="datetime-local"], input[type="time"]').count()) {
    throw new Error(`${label}: a browser dropdown or date box is on the screen`);
  }
  if (/[٠-٩۰-۹]/.test(await page.locator('body').textContent())) throw new Error(`${label}: Arabic-Indic digits on screen`);
  return `one-main-button (${expectedMain}), tap-size (${controls.length}), no-sideways-scroll (${overflow.page}/${overflow.viewport}), contrast (${contrast.checked})`;
}


const t = (lang) => (en, ar) => (lang === 'ar' ? ar : en);
const task = (page) => page.locator('.standard-task-page:visible');
const calls = (page, kind, name) => page.evaluate(([k, n]) => window[k].filter((c) => c.name === n), [kind, name]);
async function asOwner(page) {
  await page.evaluate(async () => { const { useAccessStore } = await import('/src/lib/access/useAccess.ts'); const me = useAccessStore.getState().me; useAccessStore.setState({ me: { ...me, is_owner: true } }); });
}

async function checkTabs(page, origin, width, lang) {
  const w = t(lang), label = `pm-repairs-tabs-${width}-${lang}`;
  await open(page, origin, width, `?screen=maintenance&lang=${lang}`);
  await ready(page);
  // P13.S3.4 (owner, 7 Dec 2026): the first four views are the key-figure boxes and the list's filter; the other four
  // stay on the one filter row. Every one keeps its count, zero included (change 8), and none is offered twice.
  const boxes = page.getByRole('group', { name: w('Maintenance figures', 'أرقام الصيانة'), exact: true }).getByRole('button');
  const boxNames = await boxes.evaluateAll((els) => els.map((el) => el.querySelector('.standard-key-figure__label')?.textContent.trim()));
  const wantedBoxes = [w('Open', 'المفتوحة'), w('Awaiting owner', 'بانتظار المالك'), w('In progress', 'قيد التنفيذ'), w('New', 'جديد')];
  if (JSON.stringify(boxNames) !== JSON.stringify(wantedBoxes)) throw new Error(`${label}: PM-REPAIRS-TABS-1 boxes ${JSON.stringify(boxNames)}`);
  const views = page.locator('.standard-list-controls__view');
  const names = await views.evaluateAll((els) => els.map((el) => el.textContent.trim()));
  const wanted = [w('Quoted', 'عرض سعر'), w('Done', 'منجز'), w('Cancelled', 'ملغى'), w('All', 'الكل')];
  if (names.length !== wanted.length || wanted.some((name, i) => !names[i].startsWith(name))) throw new Error(`${label}: PM-REPAIRS-TABS-1 row views ${JSON.stringify(names)}`);
  if (names.some((name) => wantedBoxes.some((box) => name.startsWith(box)))) throw new Error(`${label}: PM-REPAIRS-TABS-5 a box is offered again on the filter row`);
  const counts = [...await boxes.locator('.standard-key-figure__value').evaluateAll((els) => els.map((el) => el.textContent.trim())), ...await page.locator('.standard-list-controls__view-count').evaluateAll((els) => els.map((el) => el.textContent.trim()))];
  if (counts.length !== 8 || counts.some((count) => !/^\d+$/.test(count))) throw new Error(`${label}: PM-REPAIRS-TABS-2 every view shows its count ${JSON.stringify(counts)}`);
  if (!counts.includes('0')) throw new Error(`${label}: PM-REPAIRS-TABS-2 no view shows a zero count`);
  if ((await boxes.nth(0).getAttribute('aria-pressed')) !== 'true') throw new Error(`${label}: PM-REPAIRS-TABS-6 the open box is not pressed on arrival`);
  console.log(`ok ${label}: ${await checkBasics(page, label, width, 1)}`);
  await boxes.nth(1).click();
  if (new URL(page.url()).searchParams.get('pm-maintenance-view') !== 'owner') throw new Error(`${label}: PM-REPAIRS-TABS-3 box not kept in the URL`);
  await page.getByText(w('No repairs at this stage.', 'لا طلبات في هذه المرحلة.'), { exact: true }).waitFor();
  await page.reload({ waitUntil: 'networkidle' }); await ready(page);
  if ((await boxes.nth(1).getAttribute('aria-pressed')) !== 'true') throw new Error(`${label}: PM-REPAIRS-TABS-4 box lost on reopening`);
  // Choosing a pressed box again goes back to the open work (BW-P13-02); the pressed «المفتوحة» again shows every repair.
  await boxes.nth(1).click();
  if (!['open', null].includes(new URL(page.url()).searchParams.get('pm-maintenance-view')) || (await boxes.nth(0).getAttribute('aria-pressed')) !== 'true') throw new Error(`${label}: PM-REPAIRS-TABS-7 pressing the pressed box again does not go back to the open work`);
  await boxes.nth(0).click();
  if (new URL(page.url()).searchParams.get('pm-maintenance-view') !== 'all' || (await views.last().getAttribute('aria-pressed')) !== 'true') throw new Error(`${label}: PM-REPAIRS-TABS-7 pressing the pressed open box does not show all`);
}

async function checkRepair(page, origin, width, lang) {
  const w = t(lang), label = `pm-repairs-record-${width}-${lang}`;
  await open(page, origin, width, `?screen=maintenance&lang=${lang}&case=quote-owner&pm-maintenance-x-record=maintenance-request-1`);
  await task(page).locator('.standard-task-page__kind').getByText(w('Repair request', 'طلب صيانة'), { exact: true }).waitFor();
  await task(page).getByRole('heading', { name: w('Owner approval', 'موافقة المالك'), exact: true }).waitFor();
  // P13.S4.6: the stages are the shared compact stages box.
  const steps = task(page).locator('.standard-stage-strip-frame--compact .standard-stage-strip__step');
  if (await steps.count() !== 6) throw new Error(`${label}: PM-REPAIRS-STRIP-1 expected six steps`);
  const current = await task(page).locator('.standard-stage-strip__step[aria-current="step"] .standard-stage-strip__name').textContent();
  if (current?.trim() !== w('Owner approval', 'موافقة المالك')) throw new Error(`${label}: PM-REPAIRS-STRIP-2 current step ${current}`);
  const office = task(page).getByRole('button', { name: w('Approve within the office’s limit', 'اعتماد ضمن حد المكتب'), exact: true });
  const owner = task(page).getByRole('button', { name: w('Record the owner’s approval', 'تسجيل موافقة المالك'), exact: true });
  if (!(await office.isDisabled()) || await owner.isDisabled()) throw new Error(`${label}: PM-REPAIRS-APPROVAL-1 office button must be grey and owner button usable above the limit`);
  await task(page).getByText(w('is above the office limit of', 'أعلى من حد المكتب'), { exact: false }).first().waitFor();
  // P13.F3: no breadcrumb row on the record; the path shows once, in the top bar.
  if (await task(page).locator('.pm-repairs__crumbs').count() !== 0) throw new Error(`${label}: PM-REPAIRS-CRUMB-1 breadcrumb row still on the record`);
  // P13.S1/S3: TaskPage's one header row (the repair's name and kind, tags, ≤1 secondary, «إجراءات أخرى»), then four key-figure boxes.
  const head = task(page).locator('.standard-task-page__header');
  await head.getByRole('heading', { name: 'SYNTHETIC repair 001', exact: true }).waitFor();
  if (await head.locator('.standard-task-page__actions > button[data-tone="secondary"]:visible').count() > 1) throw new Error(`${label}: PM-REPAIRS-HEAD-1 the header row holds more than one secondary button`);
  if (await task(page).locator('.standard-task-page__body .standard-actions-menu').count()) throw new Error(`${label}: PM-REPAIRS-HEAD-2 a second «إجراءات أخرى» under the header`);
  const figures = task(page).getByRole('group', { name: w('Repair figures', 'أرقام طلب الصيانة'), exact: true }).locator('.standard-key-figure');
  if (await figures.count() !== 4) throw new Error(`${label}: PM-REPAIRS-FIGURES-1 expected four key figures`);
  if (!(await figures.nth(0).textContent())?.includes('500')) throw new Error(`${label}: PM-REPAIRS-FIGURES-2 the current quote is not in its box`);
  console.log(`ok ${label}: ${await checkBasics(page, label, width, 1)}`);
  // Clear links (owner finding, 6 Dec): the unit, the building and the contractor open their pages, each carrying this
  // page as its return address. The preview cannot follow app routes, so the return trip is checked on the deployment.
  const building = task(page).locator('a.pm-repairs__link', { hasText: 'SYNTHETIC building 001' });
  if (await building.count() !== 1 || !(await building.getAttribute('href'))?.startsWith('/property-management/properties?building=b1')) throw new Error(`${label}: PM-REPAIRS-LINK-1 building is not a link to its page`);
  if (await task(page).locator('a.pm-repairs__link', { hasText: 'SYNTHETIC unit 001' }).count() !== 1) throw new Error(`${label}: PM-REPAIRS-LINK-2 unit is not a link`);
  // Owner rule 7: links carry no underline; earth and bold, a light background on hover and focus.
  const look = await building.evaluate((a) => { const c = getComputedStyle(a); return [c.textDecorationLine, c.color, c.fontWeight]; });
  if (look[0].includes('underline') || look[1] !== 'rgb(107, 66, 38)' || Number(look[2]) < 700) throw new Error(`${label}: PM-REPAIRS-LINK-4 link look ${JSON.stringify(look)}`);
  console.log(`ok ${label}: unit and building links`);
  await owner.click();
  await page.locator('.standard-overlay__surface:visible').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.standard-overlay__surface:visible').waitFor({ state: 'detached' }).catch(() => undefined);
  // The within-limit case: the office button is the usable one.
  await open(page, origin, width, `?screen=maintenance&lang=${lang}&case=quote-office&pm-maintenance-x-record=maintenance-request-1`);
  await task(page).getByRole('heading', { name: w('Owner approval', 'موافقة المالك'), exact: true }).waitFor();
  if (await office.isDisabled()) throw new Error(`${label}: PM-REPAIRS-APPROVAL-2 office button grey within the limit`);
  const within = await task(page).locator('.standard-stage-strip__step[aria-current="step"] .standard-stage-strip__name').textContent();
  if (within?.trim() !== w('Quoted', 'عرض سعر')) throw new Error(`${label}: PM-REPAIRS-STRIP-3 within-limit step ${within}`);
  // Close returns to the list it came from with its view kept (the breadcrumb row is gone, P13.F3).
  await task(page).locator('[data-task-back]').click();
  await page.locator('.standard-list-controls__view').first().waitFor();
  if (new URL(page.url()).searchParams.get('pm-maintenance-x-record')) throw new Error(`${label}: PM-REPAIRS-CRUMB-2 Close kept the record open`);
}

// One task (owner standard, 6 Dec): the request, the contractor, the quote and the office's
// approval are sent as one save; a quote above the office's limit waits for the owner and says so.
async function checkRequest(page, origin, width, lang) {
  const w = t(lang), label = `pm-repairs-request-${width}-${lang}`;
  const picker = (name) => task(page).locator('.standard-search-picker').filter({ hasText: name }).first();
  const choose = async (name) => { await picker(name).locator('[data-picker-trigger]').click(); await page.getByRole('listbox').getByRole('option').first().click(); };
  for (const [amount, within] of [['150', true], ['500', false]]) {
    await open(page, origin, width, `?screen=maintenance&lang=${lang}`);
    await page.getByRole('button', { name: w('Repair request', 'طلب صيانة'), exact: true }).first().click();
    await task(page).getByRole('heading', { name: w('Repair request', 'طلب صيانة'), exact: true }).waitFor();
    await choose(w('Unit', 'الوحدة'));
    await task(page).getByRole('textbox', { name: new RegExp('^' + w('What needs fixing', 'ما المطلوب إصلاحه')) }).fill('SYNTHETIC leaking kitchen tap');
    await choose(w('Contractor', 'المقاول'));
    if (amount === '150') console.log(`ok ${label}: ${await checkBasics(page, label, width, 1)}`);
    await task(page).getByRole('textbox', { name: new RegExp('^' + w('The work’s whole price', 'السعر الكامل للعمل')) }).fill(amount);
    const tick = task(page).getByRole('checkbox', { name: w('Approve the quote within the office’s limit', 'اعتماد العرض ضمن حد المكتب'), exact: false });
    // PM-REPAIRS-LIMIT-1: the office's limit is read before saving and named beside the tick (owner rule 3).
    await task(page).locator('.standard-tick, label').filter({ hasText: /200/ }).first().waitFor();
    if (within) {
      await tick.check({ force: true });
      await task(page).getByRole('button', { name: w('Send the request and approve the quote', 'إرسال الطلب واعتماد العرض'), exact: true }).click();
      await task(page).locator('.standard-task-page__kind').getByText(w('Repair request', 'طلب صيانة'), { exact: true }).or(page.locator('.standard-list-controls__view').first()).first().waitFor();
    } else {
      // Above the limit the tick is greyed with the reason; the request and quote are sent without an approval.
      if (!(await tick.isDisabled())) throw new Error(`${label}: PM-REPAIRS-LIMIT-2 the approval tick must be greyed above the office's limit`);
      await task(page).getByText(w('The quote is above the office’s limit', 'العرض يتجاوز حد المكتب'), { exact: false }).first().waitFor();
      await task(page).getByRole('button', { name: w('Send the repair request', 'إرسال طلب الصيانة'), exact: true }).click();
      await task(page).locator('.standard-task-page__kind').getByText(w('Repair request', 'طلب صيانة'), { exact: true }).or(page.locator('.standard-list-controls__view').first()).first().waitFor();
    }
    const reports = await calls(page, 'propertyMaintenanceCalls', 'report');
    const body = reports.at(-1)?.args[0];
    if (reports.length !== 1 || (within ? body?.approve !== 'office' : body?.approve !== undefined) || body?.quote?.amount !== amount || !String(body?.contractor_party_id).startsWith('maintenance-contractor-')) throw new Error(`${label}: PM-REPAIRS-ONE-1 one save with the contractor and quote, approved only within the limit, got ${JSON.stringify(reports)}`);
  }
  console.log(`ok ${label}: request, contractor, quote and approval in one save; the limit is shown and the tick greyed above it`);
  // S3: a failed units read keeps the form and what was typed, with a plain banner whose retry reads the units again.
  await open(page, origin, width, `?screen=maintenance&lang=${lang}&fail=units`);
  await page.getByRole('button', { name: w('Repair request', 'طلب صيانة'), exact: true }).first().click();
  await task(page).getByText(w('The units could not be read', 'تعذرت قراءة الوحدات'), { exact: false }).first().waitFor();
  const what = task(page).getByRole('textbox', { name: new RegExp('^' + w('What needs fixing', 'ما المطلوب إصلاحه')) });
  await what.fill('SYNTHETIC typed before retry');
  await page.evaluate(() => window.propertyMaintenanceControls.healUnits());
  await task(page).getByRole('button', { name: w('Try again', 'إعادة المحاولة'), exact: true }).first().click();
  await choose(w('Unit', 'الوحدة'));
  if (await what.inputValue() !== 'SYNTHETIC typed before retry') throw new Error(`${label}: PM-REPAIRS-UNITS-1 typed text lost after the units retry`);
  console.log(`ok ${label}: units read failure keeps the form; retry reads them again`);
}

async function checkNotes(page, origin, width, lang) {
  const w = t(lang), label = `pm-repairs-notes-${width}-${lang}`;
  await open(page, origin, width, `?screen=maintenance&lang=${lang}&case=quote-owner&fail=notes-uncertain&pm-maintenance-x-record=maintenance-request-1`);
  await task(page).getByRole('heading', { name: w('Repair log', 'سجل الطلب'), exact: true }).waitFor();
  await task(page).getByRole('radio', { name: w('For tenant', 'للمستأجر'), exact: true }).or(task(page).getByRole('button', { name: w('For tenant', 'للمستأجر'), exact: true })).first().click();
  await task(page).getByText(w('no message is sent', 'لا تُرسل له رسالة'), { exact: false }).waitFor();
  await task(page).getByRole('textbox', { name: w('Note', 'الملاحظة'), exact: true }).fill('SYNTHETIC technician visit 4-6 pm');
  await task(page).getByRole('button', { name: w('Add to log', 'إضافة إلى السجل'), exact: true }).click();
  await task(page).locator('[role=alert]').first().waitFor();
  await task(page).getByRole('button', { name: w('Try again', 'إعادة المحاولة'), exact: true }).first().click();
  await task(page).getByText('SYNTHETIC technician visit 4-6 pm', { exact: true }).waitFor();
  const adds = await calls(page, 'propertyMaintenanceCalls', 'noteAdd');
  const keys = new Set(adds.map((c) => c.args[3]));
  if (adds.length !== 2 || keys.size !== 1 || await task(page).getByText('SYNTHETIC technician visit 4-6 pm', { exact: true }).count() !== 1) throw new Error(`${label}: PM-REPAIRS-NOTE-1 retry added a second note or changed the key`);
  if (adds[0].args[1] !== 'tenant') throw new Error(`${label}: PM-REPAIRS-NOTE-2 audience not sent`);
  console.log(`ok ${label}: one note after a dropped reply; ${await checkBasics(page, label, width, 1)}`);
  // A viewer sees the log but no note box.
  await open(page, origin, width, `?screen=maintenance&lang=${lang}&access=view&case=quote-owner&pm-maintenance-x-record=maintenance-request-1`);
  await task(page).getByRole('heading', { name: w('Repair log', 'سجل الطلب'), exact: true }).waitFor();
  await page.waitForTimeout(150);
  if (await task(page).getByRole('button', { name: w('Add to log', 'إضافة إلى السجل'), exact: true }).count()) throw new Error(`${label}: PM-REPAIRS-NOTE-3 viewer offered the note box`);
  // Without the Properties pages the unit and building are plain names, not links that open a refusal.
  if (await task(page).locator('a.pm-repairs__link', { hasText: /SYNTHETIC (unit|building) 001/ }).count()) throw new Error(`${label}: PM-REPAIRS-LINK-3 place linked without access to its page`);
  await task(page).getByText('SYNTHETIC building 001', { exact: true }).first().waitFor();
}

async function checkBill(page, origin, width, lang) {
  const w = t(lang), label = `pm-repairs-bill-${width}-${lang}`;
  await open(page, origin, width, `?screen=finance&lang=${lang}&pm-finance-view=bills`);
  await page.getByRole('button', { name: w('Bill', 'فاتورة'), exact: true }).click();
  await task(page).getByRole('heading', { name: w('New supplier bill', 'فاتورة مورد جديدة'), exact: true }).waitFor();
  await task(page).getByText(w('Write the amount and date and choose the units', 'اكتب المبلغ والتاريخ واختر الوحدات'), { exact: false }).waitFor();
  await task(page).getByRole('textbox', { name: new RegExp('^' + w('Amount', 'المبلغ')) }).fill('1450');
  await task(page).getByRole('radio', { name: w('Equally', 'بالتساوي'), exact: true }).or(task(page).getByRole('button', { name: w('Equally', 'بالتساوي'), exact: true })).first().click();
  const ticks = task(page).locator('.standard-data-list').first().getByRole('checkbox');
  await ticks.nth(0).check({ force: true }); await ticks.nth(1).check({ force: true });
  const preview = task(page).locator('section').filter({ has: page.getByRole('heading', { name: w('The split before saving', 'التوزيع قبل الحفظ'), exact: true }) });
  await preview.getByText('725', { exact: false }).first().waitFor();
  if (await preview.locator('[data-standard-row]').count() !== 2) throw new Error(`${label}: PM-REPAIRS-SPLIT-1 two units expected in the split`);
  await preview.getByText('SYNTHETIC owner', { exact: false }).first().waitFor();
  await task(page).getByRole('radio', { name: w('The office', 'المكتب'), exact: true }).or(task(page).getByRole('button', { name: w('The office', 'المكتب'), exact: true })).first().click();
  await preview.getByText(w('An office expense', 'مصروف على المكتب'), { exact: false }).waitFor();
  const previews = await calls(page, 'propertyFinanceCalls', 'billSplitPreview').catch(() => []);
  console.log(`ok ${label}: split before saving (${previews.length} preview reads); ${await checkBasics(page, label, width, 1)}`);
}

async function checkStatement(page, origin, width, lang) {
  const w = t(lang), label = `pm-repairs-statement-${width}-${lang}`;
  await open(page, origin, width, `?screen=finance&lang=${lang}&pm-finance-view=owners&pm-finance-x-record=pa`);
  await asOwner(page);
  await task(page).getByRole('button', { name: w('Statement', 'كشف حساب'), exact: true }).click();
  await task(page).getByRole('heading', { name: w('Owner statement', 'كشف حساب المالك'), exact: true }).waitFor();
  const summary = task(page).locator('.pm-repairs__summary');
  await summary.waitFor();
  const text = (await summary.textContent()) ?? '';
  if (!text.includes('=') || !text.includes(w('Opening', 'الرصيد الافتتاحي')) || !text.includes(w('Closing', 'الرصيد الختامي'))) throw new Error(`${label}: PM-REPAIRS-STATEMENT-1 summary line ${text}`);
  await task(page).getByRole('columnheader', { name: new RegExp(w('Balance after', 'الرصيد بعدها')) }).or(task(page).getByText(w('Balance after', 'الرصيد بعدها'), { exact: true })).first().waitFor();
  await task(page).getByRole('button', { name: w('Download PDF', 'تنزيل PDF'), exact: true }).waitFor();
  if (await task(page).locator('.pm-repairs__crumbs a').count() !== 1) throw new Error(`${label}: PM-REPAIRS-CRUMB-3 statement breadcrumb missing`);
  // Sources in words, the opening and closing rows on screen, as on the PDF.
  await task(page).getByText(w('Rent due', 'إيجار مستحق'), { exact: true }).first().waitFor();
  if (await task(page).getByRole('cell', { name: 'due', exact: true }).count()) throw new Error(`${label}: PM-REPAIRS-STATEMENT-2 raw source code shown`);
  const activity = await task(page).getByRole('region', { name: w('Account activity', 'حركة الحساب'), exact: true }).textContent();
  if (!activity?.includes(w('Opening', 'الافتتاحي'))) throw new Error(`${label}: PM-REPAIRS-STATEMENT-3 opening row missing from the activity (the closing row follows the last page): ${activity?.slice(0, 400)}`);
  console.log(`ok ${label}: ${await checkBasics(page, label, width, 1)}`);
  if (width === 1366) {
    const download = page.waitForEvent('download', { timeout: 60_000 });
    await task(page).getByRole('button', { name: w('Download PDF', 'تنزيل PDF'), exact: true }).click();
    const file = await download;
    if (!file.suggestedFilename().endsWith('.pdf')) throw new Error(`${label}: PM-REPAIRS-PDF-1 file ${file.suggestedFilename()}`);
    if ((await calls(page, 'propertyFinanceCalls', 'statementPdf')).length !== 1) throw new Error(`${label}: PM-REPAIRS-PDF-2 the PDF did not use its own permission-checked read`);
    console.log(`ok ${label}: PDF from the permission-checked read`);
  }
}

async function checkContractor(page, origin, width, lang) {
  const w = t(lang), label = `pm-repairs-contractor-${width}-${lang}`;
  const query = `?screen=maintenance&lang=${lang}&pm-maintenance-x-contractor=maintenance-contractor-1`;
  await open(page, origin, width, query);
  await asOwner(page);
  await task(page).getByRole('heading', { name: w('Contractor’s work', 'أعمال المقاول'), exact: true }).waitFor();
  await task(page).getByText(w('Their jobs', 'أعماله'), { exact: true }).waitFor();
  await task(page).getByText('SYNTHETIC plumbing bill', { exact: true }).first().waitFor();
  await task(page).getByText('SYNTHETIC trade licence.pdf', { exact: true }).first().waitFor();
  if (await task(page).locator('.pm-repairs__crumbs a').count() !== 1) throw new Error(`${label}: PM-REPAIRS-CRUMB-4 contractor breadcrumb missing`);
  console.log(`ok ${label}: jobs, bills and documents; ${await checkBasics(page, label, width, 0)}`);
  await page.reload({ waitUntil: 'networkidle' });
  await asOwner(page);
  await task(page).getByRole('heading', { name: w('Contractor’s work', 'أعمال المقاول'), exact: true }).waitFor();
  // Without money permission: jobs, no bills.
  await open(page, origin, width, query + '&access=money-view');
  await asOwner(page);
  await task(page).getByRole('heading', { name: w('Contractor’s work', 'أعمال المقاول'), exact: true }).waitFor();
  await open(page, origin, width, query + '&access=view');
  await asOwner(page);
  await task(page).getByRole('heading', { name: w('Contractor’s work', 'أعمال المقاول'), exact: true }).waitFor();
  if (await task(page).getByText('SYNTHETIC plumbing bill', { exact: true }).count()) throw new Error(`${label}: PM-REPAIRS-CONTRACTOR-1 bills shown without money permission`);
  // A failed read is a failure, not an empty page.
  await open(page, origin, width, query + '&fail=contractor-read');
  await asOwner(page);
  await task(page).getByRole('button', { name: w('Try again', 'إعادة المحاولة'), exact: true }).first().waitFor();
  await task(page).locator('.pm-repairs__crumbs a').click();
  await page.locator('.standard-list-controls__view').first().waitFor();
  if (new URL(page.url()).searchParams.get('pm-maintenance-x-contractor')) throw new Error(`${label}: PM-REPAIRS-CRUMB-5 breadcrumb kept the contractor open`);
}

async function checkNotesRead(page, origin, width, lang) {
  const w = t(lang), label = `pm-repairs-notes-read-${width}-${lang}`;
  await open(page, origin, width, `?screen=maintenance&lang=${lang}&case=quote-owner&fail=notes-read&pm-maintenance-x-record=maintenance-request-1`);
  await task(page).getByRole('heading', { name: w('Repair log', 'سجل الطلب'), exact: true }).waitFor();
  await task(page).getByText(w('The notes could not be read', 'تعذرت قراءة الملاحظات'), { exact: false }).waitFor();
  if (await task(page).getByText(w('Nothing in the log yet.', 'لا شيء في السجل بعد.'), { exact: true }).count()) throw new Error(`${label}: PM-REPAIRS-NOTE-4 a failed read shown as an empty log`);
  console.log(`ok ${label}: failure shown, not empty`);
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED Prototype 5 rendered checks: no installed Chromium or Edge browser found';
    if (process.env.CI) throw new Error(message);
    console.log(message);
    return;
  }
  let child = null, browser = null;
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
    for (const width of [PHONE, 1366]) for (const lang of ['ar', 'en']) {
      await checkTabs(page, server.origin, width, lang);
      await checkRepair(page, server.origin, width, lang);
      await checkRequest(page, server.origin, width, lang);
      await checkNotes(page, server.origin, width, lang);
      await checkNotesRead(page, server.origin, width, lang);
      await checkContractor(page, server.origin, width, lang);
      await checkBill(page, server.origin, width, lang);
      await checkStatement(page, server.origin, width, lang);
    }
    if (outside.length) throw new Error(`requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
    console.log('Prototype 5 rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(`FAIL Prototype 5 rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
