#!/usr/bin/env node
/*
 * Rendered check for the owner money flows on sample data only (docs/pm-owner-money.md):
 * - owner statement → owner payment as one task page: three stages, the closing balance filled in, someone else
 *   approves and records the bank transfer in one step, the proposer's own approval greyed with its reason, a dropped
 *   reply checked once without a second proposal, view-only access greyed with reasons;
 * - the owner record's issued statements: failed read with retry;
 * - month close as one task page: book due rent → reconciliation → close, close greyed with its reason until both pass.
 * 390×844 and 1366×900, Arabic and English. The helpers are the property check's. Exits 1 on failure.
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
  // A preview this worktree already serves (PROPERTY_PREVIEW_ORIGIN) is reused: its modules are already built.
  const reuse = process.env.PROPERTY_PREVIEW_ORIGIN?.trim();
  if (reuse && await servesPreview(`${reuse}${PREVIEW}`)) return { child: null, origin: reuse };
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
/** A section's own button: every action stays in view in its section, greyed with its reason (owner rule 3). */
const inSection = (page, name) => task(page).locator('.standard-task-page__body').getByRole('button', { name, exact: true }).first();
/** The page's main button, the current stage's action: in the title row on a computer, at the bottom on a phone. */
const mainAction = (page, name) => task(page).locator('.standard-task-page__header, .standard-frame__phone-action').getByRole('button', { name, exact: true });
/** Refresh on a record page: its button where it has one, else the «إجراءات أخرى» menu item (P13.S1.2). */
async function refreshRecord(page, w) {
  const own = task(page).getByRole('button', { name: w('Refresh', 'تحديث'), exact: true }).first();
  if (await own.count() && await own.isVisible()) return own.click();
  await page.getByRole('button', { name: w('More actions', 'إجراءات أخرى'), exact: true }).last().click();
  await page.getByRole('menuitem', { name: w('Refresh', 'تحديث'), exact: true }).click();
}
const calls = (page, name) => page.evaluate((n) => window.propertyOwnerMoneyCalls.filter((c) => c.name === n), name);
const financeCalls = (page, action) => page.evaluate((a) => window.propertyFinanceCalls.filter((c) => c.name === 'financeAction' && c.args[0] === a), action);
/** A greyed button's reason, read the way a screen reader reads it (aria-describedby). */
const reasonOf = (locator) => locator.evaluate((element) => (element.getAttribute('aria-describedby') || '').split(' ').map((id) => document.getElementById(id)?.textContent || '').join(' ').trim());
/** The current stage's index on the page's progress strip; -1 once every stage is done. */
const stageOf = (page) => task(page).locator('.standard-stage-strip').first().locator('.standard-stage-strip__step').evaluateAll((steps) => steps.findIndex((step) => step.getAttribute('aria-current') === 'step'));
/** Waits for the strip, then up to 8 s for the expected stage: a saved step reads the flow again before it moves. */
async function expectStage(page, label, code, expected) {
  await task(page).locator('.standard-stage-strip__step').first().waitFor();
  let stage = await stageOf(page);
  for (let n = 0; stage !== expected && n < 80; n += 1) { await page.waitForTimeout(100); stage = await stageOf(page); }
  if (stage !== expected) throw new Error(`${label}: ${code} current stage ${stage}, expected ${expected}`);
}
async function expectReason(locator, label, code, words) {
  const reason = await reasonOf(locator);
  if (!reason.includes(words)) throw new Error(`${label}: ${code} greyed reason "${reason}", expected "${words}"`);
}

async function openOwner(page, origin, width, lang, query = '') {
  const w = t(lang);
  await open(page, origin, width, `?screen=finance&lang=${lang}&pm-finance-view=owners&pm-finance-x-record=pa${query}`);
  await task(page).locator('.standard-task-page__kind').getByText(w('Owner finances', 'مالية المالك'), { exact: true }).waitFor(); // P13.S1.5: the kind beside the record's name
  await task(page).getByRole('heading', { name: w('Issued statements and their payments', 'كشوف الحساب الصادرة ودفعاتها'), exact: true }).waitFor();
}

/** From the owner's issued statement to the payment someone else proposed: approve and record the transfer in one step. */
async function checkApprove(page, origin, width, lang) {
  const w = t(lang), label = `pm-owner-payment-approve-${width}-${lang}`;
  await openOwner(page, origin, width, lang);
  const row = task(page).locator('[data-standard-row="owner-statement-1"]');
  await row.waitFor();
  if (!(await row.innerText()).includes(w('Proposed', 'مقترح'))) throw new Error(`${label}: PM-OWNER-LIST-1 the statement row does not show its payment's status`);
  await row.getByRole('button').first().click();
  await task(page).getByRole('heading', { name: w('Owner payment', 'دفعة المالك'), exact: true }).waitFor();
  await task(page).locator('.pm-owner-money__closing').waitFor();
  await expectStage(page, label, 'PM-OWNER-STAGE-1', 2);
  await expectReason(inSection(page, w('Propose the payment', 'اقتراح الدفعة')), label, 'PM-OWNER-GREY-1', w('The payment is proposed.', 'اقتُرحت الدفعة.'));
  if (await task(page).locator('.pm-owner-money__closing dd').innerText().then((text) => !text.includes('760'))) throw new Error(`${label}: PM-OWNER-VALUES-1 issued closing balance not shown`);
  console.log(`ok ${label}: ${await checkBasics(page, label, width, 1)}`);
  await task(page).getByRole('textbox', { name: w('Bank transfer reference', 'مرجع التحويل البنكي'), exact: true }).fill('SYNTHETIC-TRANSFER-001');
  await mainAction(page, w('Approve and record the transfer', 'اعتماد وتسجيل التحويل')).click();
  await task(page).getByText(w('The payment is approved and the transfer recorded.', 'اعتُمدت الدفعة وسُجّل التحويل.'), { exact: true }).waitFor();
  await expectStage(page, label, 'PM-OWNER-DONE-1', -1);
  const writes = await calls(page, 'ownerPaymentAction');
  if (writes.length !== 1 || writes[0].args[0] !== 'approve_record' || writes[0].args[1].id !== 'owner-payment-1' || writes[0].args[1].reference !== 'SYNTHETIC-TRANSFER-001' || !/^\d{4}-\d{2}-\d{2}$/.test(writes[0].args[1].paid_on)) {
    throw new Error(`${label}: PM-OWNER-WRITE-1 ${JSON.stringify(writes)}`);
  }
  console.log(`ok ${label}-recorded: ${await checkBasics(page, `${label}-recorded`, width, 0)}`);
  // Back on the owner's record, the statement shows its payment recorded.
  await task(page).locator('[data-task-back]').first().click();
  await task(page).locator('.standard-task-page__kind').getByText(w('Owner finances', 'مالية المالك'), { exact: true }).waitFor(); // P13.S1.5: the kind beside the record's name
  await page.waitForFunction((words) => document.querySelector('.standard-task-page [data-standard-row="owner-statement-1"]')?.textContent?.includes(words), w('Recorded', 'مسجّل'));
}

/** Issuing a statement continues into its payment; the proposer cannot approve their own proposal. */
async function checkProposeOwn(page, origin, width, lang, fail = '') {
  const w = t(lang), label = `pm-owner-payment-propose${fail ? '-lost' : ''}-${width}-${lang}`;
  await openOwner(page, origin, width, lang, fail ? `&fail=${fail}` : '');
  await task(page).getByRole('button', { name: w('Statement', 'كشف حساب'), exact: true }).click();
  await task(page).getByRole('heading', { name: w('Owner statement', 'كشف حساب المالك'), exact: true }).waitFor();
  await task(page).locator('[data-standard-row="closing"]').waitFor();
  if (await task(page).getByRole('list', { name: w('Owner payment stages', 'مراحل دفعة المالك'), exact: true }).count() !== 1) throw new Error(`${label}: PM-OWNER-BEFORE-1 the statement page does not show the payment's stages`);
  await task(page).getByRole('button', { name: w('Issue a version', 'إصدار نسخة'), exact: true }).click();
  await task(page).getByRole('heading', { name: w('Owner payment', 'دفعة المالك'), exact: true }).waitFor();
  await expectStage(page, label, 'PM-OWNER-STAGE-2', 1);
  const amount = await task(page).getByRole('textbox', { name: w('Amount', 'المبلغ'), exact: true }).inputValue();
  if (!/^760(\.00)?$/.test(amount)) throw new Error(`${label}: PM-OWNER-PREFILL-1 amount "${amount}" is not the statement's closing balance`);
  await expectReason(inSection(page, w('Approve and record the transfer', 'اعتماد وتسجيل التحويل')), label, 'PM-OWNER-GREY-2', w('Waits for the payment to be proposed.', 'ينتظر اقتراح الدفعة.'));
  console.log(`ok ${label}: ${await checkBasics(page, label, width, 1)}`);
  await mainAction(page, w('Propose the payment', 'اقتراح الدفعة')).click();
  if (fail) {
    // The reply is lost after the proposal landed: checking finds it and sends nothing again.
    await mainAction(page, w('Check the earlier proposal', 'التحقق من الاقتراح السابق')).click();
  }
  await task(page).getByText(w('The payment is proposed. Someone else approves it and records the transfer.', 'اقتُرحت الدفعة. يعتمدها شخص آخر ويسجل التحويل.'), { exact: true }).waitFor();
  await expectStage(page, label, 'PM-OWNER-STAGE-3', 2);
  await expectReason(inSection(page, w('Approve and record the transfer', 'اعتماد وتسجيل التحويل')), label, 'PM-OWNER-FOUR-EYES-1', w('Someone else approves the payment you proposed and records its transfer.', 'يعتمد شخص آخر الدفعة التي اقترحتها ويسجل تحويلها.'));
  const writes = await calls(page, 'ownerPaymentAction');
  const issued = await financeCalls(page, 'statement_issue');
  if (issued.length !== 1 || writes.length !== 1 || writes[0].args[0] !== 'propose' || !/^760(\.00)?$/.test(String(writes[0].args[1].amount)) || !String(writes[0].args[1].statement_id).startsWith('finance-statement-')) {
    throw new Error(`${label}: PM-OWNER-WRITE-2 one issue and one proposal expected ${JSON.stringify({ issued: issued.length, writes })}`);
  }
  console.log(`ok ${label}-proposed: ${await checkBasics(page, `${label}-proposed`, width, 1)}`);
  if (fail) return;
  // A system owner may approve their own proposal, as before; the flag comes from the server's read.
  await page.evaluate(() => window.propertyOwnerMoneyControls.setCan({ system_owner: true }));
  await refreshRecord(page, w);
  const approve = inSection(page, w('Approve and record the transfer', 'اعتماد وتسجيل التحويل'));
  for (let n = 0; await reasonOf(approve); n += 1) {
    if (n > 50) throw new Error(`${label}: PM-OWNER-SYSTEM-OWNER-1 approval still greyed for a system owner: ${await reasonOf(approve)}`);
    await page.waitForTimeout(100);
  }
}

/** Dropped replies on approve-and-record and on cancel: checking confirms by a read and sends nothing again (S5). */
async function checkPaymentLost(page, origin, width, lang) {
  const w = t(lang), label = `pm-owner-payment-lost-${width}-${lang}`;
  await openOwner(page, origin, width, lang, '&fail=lost-approve_record');
  await task(page).locator('[data-standard-row="owner-statement-1"]').getByRole('button').first().click();
  await task(page).getByRole('heading', { name: w('Owner payment', 'دفعة المالك'), exact: true }).waitFor();
  await task(page).getByRole('textbox', { name: w('Bank transfer reference', 'مرجع التحويل البنكي'), exact: true }).fill('SYNTHETIC-TRANSFER-LOST');
  await mainAction(page, w('Approve and record the transfer', 'اعتماد وتسجيل التحويل')).click();
  await mainAction(page, w('Check the earlier approval', 'التحقق من الاعتماد السابق')).click();
  await task(page).getByText(w('The payment is approved and the transfer recorded.', 'اعتُمدت الدفعة وسُجّل التحويل.'), { exact: true }).waitFor();
  const approvals = (await calls(page, 'ownerPaymentAction')).filter((c) => c.args[0] === 'approve_record');
  if (approvals.length !== 1) throw new Error(`${label}: PM-OWNER-LOST-2 approve-and-record sent ${approvals.length} times`);
  await openOwner(page, origin, width, lang, '&fail=lost-cancel');
  await task(page).locator('[data-standard-row="owner-statement-1"]').getByRole('button').first().click();
  await task(page).getByRole('heading', { name: w('Owner payment', 'دفعة المالك'), exact: true }).waitFor();
  await inSection(page, w('Cancel the proposal', 'إلغاء الاقتراح')).click();
  const sheet = page.locator('.standard-overlay__surface');
  await sheet.getByLabel(w('Why it is cancelled', 'سبب الإلغاء')).fill('SYNTHETIC wrong amount');
  await sheet.getByRole('button', { name: w('Cancel the proposal', 'إلغاء الاقتراح'), exact: true }).click();
  await sheet.getByRole('button', { name: w('Check the earlier cancellation', 'التحقق من الإلغاء السابق'), exact: true }).click();
  await task(page).getByText(w('The proposal is cancelled. A new payment can be proposed from the statement.', 'أُلغي الاقتراح. يمكن اقتراح دفعة جديدة من الكشف.'), { exact: true }).waitFor();
  const cancels = (await calls(page, 'ownerPaymentAction')).filter((c) => c.args[0] === 'cancel');
  if (cancels.length !== 1 || cancels[0].args[1].reason !== 'SYNTHETIC wrong amount') throw new Error(`${label}: PM-OWNER-LOST-3 cancel sent ${cancels.length} times`);
  console.log(`ok ${label}: approve-and-record and cancel confirmed once each after a dropped reply`);
}

/** View-only: every section shows, each action greyed with its reason; nothing is written. */
async function checkViewOnly(page, origin, width, lang) {
  const w = t(lang), label = `pm-owner-payment-view-${width}-${lang}`;
  await openOwner(page, origin, width, lang, '&access=view');
  await task(page).locator('[data-standard-row="owner-statement-1"]').getByRole('button').first().click();
  await task(page).getByRole('heading', { name: w('Owner payment', 'دفعة المالك'), exact: true }).waitFor();
  await expectStage(page, label, 'PM-OWNER-STAGE-4', 2);
  await expectReason(inSection(page, w('Approve and record the transfer', 'اعتماد وتسجيل التحويل')), label, 'PM-OWNER-NO-ACCESS-1', w('permission to approve owner payments', 'صلاحية اعتماد دفعات الملاك'));
  await expectReason(inSection(page, w('Cancel the proposal', 'إلغاء الاقتراح')), label, 'PM-OWNER-NO-ACCESS-2', w('permission to propose or approve owner payments', 'صلاحية اقتراح دفعات الملاك أو اعتمادها'));
  console.log(`ok ${label}: ${await checkBasics(page, label, width, 1)}`);
  if ((await calls(page, 'ownerPaymentAction')).length) throw new Error(`${label}: PM-OWNER-NO-ACCESS-3 a write was sent`);
}

/** The owner's statements: none issued yet, and a failed read kept on screen with a retry. */
async function checkStatementsStates(page, origin, width, lang) {
  const w = t(lang), label = `pm-owner-statements-${width}-${lang}`;
  await openOwner(page, origin, width, lang, '&statements=none');
  await task(page).getByText(w('No statement has been issued for this owner yet. Issue one to propose its payment from it.', 'لم يصدر كشف حساب لهذا المالك بعد. أصدر كشفاً لتقترح دفعته منه.'), { exact: true }).waitFor();
  console.log(`ok ${label}-empty: ${await checkBasics(page, `${label}-empty`, width, 1)}`);
  await openOwner(page, origin, width, lang);
  await task(page).locator('[data-standard-row="owner-statement-1"]').waitFor();
  await page.evaluate(() => window.propertyOwnerMoneyControls.failReads());
  await refreshRecord(page, w);
  const banner = task(page).locator('[role=alert]').filter({ hasText: w('The last read is shown.', 'آخر قراءة ظاهرة.') });
  await banner.waitFor();
  if (!(await task(page).locator('[data-standard-row="owner-statement-1"]').count())) throw new Error(`${label}: PM-OWNER-READ-1 the last read was not kept on screen`);
  console.log(`ok ${label}-failed: ${await checkBasics(page, `${label}-failed`, width, 1)}`);
  await page.evaluate(() => window.propertyOwnerMoneyControls.failReads(false));
  await banner.getByRole('button').first().click();
  await banner.waitFor({ state: 'detached' });
}

/** A saved bill names each unit with its building, never its id (BW-D-04). */
async function checkBillUnits(page, origin, width, lang) {
  const w = t(lang), label = `pm-bill-units-${width}-${lang}`;
  await open(page, origin, width, `?screen=finance&lang=${lang}&pm-finance-view=bills&pm-finance-x-record=finance-bill-posted`);
  await task(page).locator('.standard-task-page__kind').getByText(w('Bill details', 'تفاصيل الفاتورة'), { exact: true }).waitFor(); // P13.S1.5: the kind beside the record's name
  await task(page).getByText(w('شقة تجريبية 12 · Sample Tower', 'شقة تجريبية 12 · برج تجريبي'), { exact: true }).first().waitFor();
  if (await task(page).getByText('u1', { exact: true }).count()) throw new Error(`${label}: PM-BILL-UNIT-1 a unit id is shown`);
  console.log(`ok ${label}: ${await checkBasics(page, label, width, 1)}`);
}

/** Last month, as the task defaults to it: its year and the picker's month name. */
function lastMonth(lang) {
  const now = new Date(Date.now() + 3 * 3600 * 1000), year = now.getUTCMonth() === 0 ? now.getUTCFullYear() - 1 : now.getUTCFullYear(), month = now.getUTCMonth() === 0 ? 12 : now.getUTCMonth();
  return { year: String(year), name: new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB-u-nu-latn', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2000, month - 1, 1))) };
}

/**
 * Opens month close from Finance → "Close a month" (last month), or with via 'record' from the Months row of the
 * closed September (its Reopen shown), then the picker moves to last month.
 */
async function openMonthClose(page, origin, width, lang, query = '', via = process.env.PM_MONTH_ENTRY || 'page') {
  const w = t(lang);
  if (via === 'record') {
    await open(page, origin, width, `?screen=finance&lang=${lang}&pm-finance-view=periods&pm-finance-x-record=2026-09${query}`);
    await task(page).getByRole('heading', { name: w('Close a month', 'إقفال شهر'), exact: true }).waitFor();
    await expectStage(page, `pm-month-close-record-${width}-${lang}`, 'PM-MONTH-RECORD-1', -1);
    if (!query) await inSection(page, w('Reopen the month', 'إعادة فتح الشهر')).waitFor();
    const target = lastMonth(lang);
    await task(page).getByRole('button', { name: new RegExp(`^${w('Month', 'الشهر')}`) }).first().click();
    await page.getByRole('textbox', { name: w('Year', 'السنة'), exact: true }).fill(target.year);
    await page.getByRole('group', { name: w('Months of the year', 'أشهر السنة'), exact: true }).getByRole('button', { name: target.name, exact: true }).click();
  } else {
    await open(page, origin, width, `?screen=finance&lang=${lang}${query}`);
    await ready(page);
    // Owner-approved map (6 Dec) with P13.S1.6 (7 Dec): Property finance opens on an overview, and its four sections are
    // the header's view switch.
    if (width >= 1000 && !query) {
      const names = [w('Overview', 'نظرة عامة'), w('Owners', 'الملاك'), w('Bills', 'الفواتير'), w('Months', 'الشهور'), w('Ledgers', 'الدفاتر')];
      if (await page.getByRole('tab').count() !== 5) throw new Error(`pm-finance-tabs-${width}-${lang}: PM-FINANCE-TABS-1 expected the overview and four sections`);
      for (const name of names) if (await page.getByRole('tab', { name, exact: true }).count() !== 1) throw new Error(`pm-finance-tabs-${width}-${lang}: PM-FINANCE-TABS-1 no «${name}» tab`);
      if (await page.getByRole('tab', { name: names[0], exact: true }).getAttribute('aria-selected') !== 'true') throw new Error(`pm-finance-tabs-${width}-${lang}: PM-FINANCE-TABS-1 does not open on «${names[0]}»`);
      if (await page.locator('.standard-page-top').getByRole('tablist').count() !== 1) throw new Error(`pm-finance-tabs-${width}-${lang}: PM-FINANCE-TABS-1 the view switch is not in the header row`);
    }
    // The page's other actions are «إجراءات أخرى» / More actions menu items (P13.S1.2), on a phone in the bottom bar.
    const action = page.getByRole('button', { name: w('Close a month', 'إقفال شهر'), exact: true });
    if (await action.first().isVisible()) await action.first().click();
    else {
      await page.getByRole('button', { name: w('More actions', 'إجراءات أخرى'), exact: true }).last().click();
      await page.getByRole('menuitem', { name: w('Close a month', 'إقفال شهر'), exact: true }).click();
    }
    await task(page).getByRole('heading', { name: w('Close a month', 'إقفال شهر'), exact: true }).waitFor();
  }
  await task(page).getByRole('list', { name: w('Month close stages', 'مراحل إقفال الشهر'), exact: true }).waitFor();
  await expectStage(page, `pm-month-close-open-${width}-${lang}`, 'PM-MONTH-OPEN-1', 0);
}

/** Book due rent → reconciliation → close on one page; close greyed with its reason until both earlier stages pass. */
async function checkMonthClose(page, origin, width, lang) {
  const w = t(lang), label = `pm-month-close-${width}-${lang}`;
  await openMonthClose(page, origin, width, lang);
  const closeButton = () => inSection(page, w('Close the month', 'إقفال الشهر'));
  await expectStage(page, label, 'PM-MONTH-STAGE-1', 0);
  await expectReason(closeButton(), label, 'PM-MONTH-GREY-1', w('Book the due rent first (section 1).', 'قيّد الإيجار المستحق أولاً (القسم 1).'));
  console.log(`ok ${label}-book: ${await checkBasics(page, `${label}-book`, width, 1)}`);
  await page.evaluate(() => window.propertyOwnerMoneyControls.badReconcile());
  await mainAction(page, w('Book due rent', 'قيد الإيجار المستحق')).click();
  await task(page).getByText(w('The due rent is booked.', 'قُيّد الإيجار المستحق.'), { exact: true }).waitFor();
  await expectStage(page, label, 'PM-MONTH-STAGE-2', 1);
  await expectReason(closeButton(), label, 'PM-MONTH-GREY-2', w('The reconciliation has differences. Resolve them first (section 2).', 'المطابقة بها فروقات. عالجها أولاً (القسم 2).'));
  await task(page).getByRole('link', { name: w('Lease L-910 · SYNTHETIC unit 12', 'عقد L-910 · SYNTHETIC unit 12'), exact: true }).waitFor();
  console.log(`ok ${label}-differences: ${await checkBasics(page, `${label}-differences`, width, 1)}`);
  await page.evaluate(() => window.propertyOwnerMoneyControls.badReconcile(false));
  await mainAction(page, w('Check again', 'إعادة الفحص')).click();
  await task(page).getByText(w('The month is ready to close.', 'الشهر جاهز للإقفال.'), { exact: true }).waitFor();
  await expectStage(page, label, 'PM-MONTH-STAGE-3', 2);
  if (await reasonOf(closeButton())) throw new Error(`${label}: PM-MONTH-READY-1 close still greyed`);
  console.log(`ok ${label}-ready: ${await checkBasics(page, `${label}-ready`, width, 1)}`);
  await mainAction(page, w('Close the month', 'إقفال الشهر')).click();
  await task(page).getByText(w('The month is closed. Nothing posts to it until it is reopened with a recorded reason.', 'أُقفل الشهر. لا قيد عليه حتى يُعاد فتحه بسبب محفوظ.'), { exact: true }).waitFor();
  await expectStage(page, label, 'PM-MONTH-DONE-1', -1);
  const booked = await calls(page, 'financeAction');
  const actions = booked.map((c) => c.args[0]);
  if (actions.join(',') !== 'accrue_dues,period_close' || !/^\d{4}-\d{2}$/.test(booked[1].args[1].period) || !/^\d{4}-\d{2}-\d{2}$/.test(booked[0].args[1].until)) throw new Error(`${label}: PM-MONTH-WRITE-1 ${JSON.stringify(booked)}`);
  console.log(`ok ${label}-closed: ${await checkBasics(page, `${label}-closed`, width, 0)}`);
  await inSection(page, w('Reopen the month', 'إعادة فتح الشهر')).click();
  const sheet = page.locator('.standard-overlay__surface');
  await sheet.getByLabel(w('Why the month reopens', 'سبب إعادة الفتح')).fill('SYNTHETIC correction after close');
  await sheet.getByRole('button', { name: w('Reopen the month', 'إعادة فتح الشهر'), exact: true }).click();
  await task(page).getByText(w('The month is reopened.', 'أُعيد فتح الشهر.'), { exact: true }).waitFor();
  const reopen = (await calls(page, 'financeAction')).filter((c) => c.args[0] === 'period_reopen');
  if (reopen.length !== 1 || reopen[0].args[1].reason !== 'SYNTHETIC correction after close') throw new Error(`${label}: PM-MONTH-REOPEN-1 ${JSON.stringify(reopen)}`);
}

/** A dropped close reply: checking finds the month closed and sends nothing again. View-only: greyed with reasons. */
async function checkMonthCloseEdges(page, origin, width, lang) {
  const w = t(lang), label = `pm-month-close-edges-${width}-${lang}`;
  await openMonthClose(page, origin, width, lang, '&fail=lost-period_close');
  await mainAction(page, w('Book due rent', 'قيد الإيجار المستحق')).click();
  await task(page).getByText(w('The month is ready to close.', 'الشهر جاهز للإقفال.'), { exact: true }).waitFor();
  await mainAction(page, w('Close the month', 'إقفال الشهر')).click();
  await mainAction(page, w('Check the earlier close', 'التحقق من الإقفال السابق')).click();
  await task(page).getByText(w('The month is closed. Nothing posts to it until it is reopened with a recorded reason.', 'أُقفل الشهر. لا قيد عليه حتى يُعاد فتحه بسبب محفوظ.'), { exact: true }).waitFor();
  const closes = (await calls(page, 'financeAction')).filter((c) => c.args[0] === 'period_close');
  if (closes.length !== 1) throw new Error(`${label}: PM-MONTH-LOST-1 close sent ${closes.length} times`);
  // A dropped reopen reply: checking finds the month reopened with this reason and sends nothing again (BW-RG-02).
  await open(page, origin, width, `?screen=finance&lang=${lang}&pm-finance-view=periods&pm-finance-x-record=2026-09&fail=lost-period_reopen`);
  await task(page).getByRole('heading', { name: w('Close a month', 'إقفال شهر'), exact: true }).waitFor();
  await inSection(page, w('Reopen the month', 'إعادة فتح الشهر')).click();
  const sheet = page.locator('.standard-overlay__surface');
  await sheet.getByLabel(w('Why the month reopens', 'سبب إعادة الفتح')).fill('SYNTHETIC lost reopen reply');
  await sheet.getByRole('button', { name: w('Reopen the month', 'إعادة فتح الشهر'), exact: true }).click();
  await sheet.getByRole('button', { name: w('Check the earlier reopening', 'التحقق من إعادة الفتح السابقة'), exact: true }).click();
  await task(page).getByText(w('The month is reopened.', 'أُعيد فتح الشهر.'), { exact: true }).waitFor();
  const reopens = (await calls(page, 'financeAction')).filter((c) => c.args[0] === 'period_reopen');
  if (reopens.length !== 1 || reopens[0].args[1].reason !== 'SYNTHETIC lost reopen reply') throw new Error(`${label}: PM-MONTH-REOPEN-LOST-1 ${JSON.stringify(reopens)}`);
  await openMonthClose(page, origin, width, lang, '&access=view', 'record');
  await expectReason(inSection(page, w('Book due rent', 'قيد الإيجار المستحق')), label, 'PM-MONTH-NO-ACCESS-1', w('permission to manage finance', 'صلاحية إدارة المالية'));
  await expectReason(inSection(page, w('Close the month', 'إقفال الشهر')), label, 'PM-MONTH-NO-ACCESS-2', w('permission to manage finance', 'صلاحية إدارة المالية'));
  // The current step stays the main button, greyed with its reason (owner rule 3), as on the payment page.
  if (!(await mainAction(page, w('Book due rent', 'قيد الإيجار المستحق')).isDisabled())) throw new Error(`${label}: PM-MONTH-NO-ACCESS-3 main button not greyed for view-only`);
  console.log(`ok ${label}-view: ${await checkBasics(page, `${label}-view`, width, 1)}`);
}

/** A dropped booking reply: checking finds the due rent booked and books nothing again (S5). */
async function checkBookLost(page, origin, width, lang) {
  const w = t(lang), label = `pm-month-book-lost-${width}-${lang}`;
  await openMonthClose(page, origin, width, lang, '&fail=lost-accrue_dues');
  await mainAction(page, w('Book due rent', 'قيد الإيجار المستحق')).click();
  await mainAction(page, w('Check the earlier booking', 'التحقق من القيد السابق')).click();
  await task(page).getByText(w('The due rent is booked.', 'قُيّد الإيجار المستحق.'), { exact: true }).waitFor();
  const books = (await calls(page, 'financeAction')).filter((c) => c.args[0] === 'accrue_dues');
  if (books.length !== 1) throw new Error(`${label}: PM-MONTH-LOST-2 booking sent ${books.length} times`);
  console.log(`ok ${label}: booking confirmed once after a dropped reply`);
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED owner money rendered checks: no installed Chromium or Edge browser found';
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
    // A busy machine builds the preview's modules slowly on the first load.
    page.setDefaultNavigationTimeout(Number(process.env.PM_NAVIGATION_TIMEOUT || 120000));
    const outside = [];
    page.on('request', (request) => {
      const target = new URL(request.url());
      if (!['http:', 'https:'].includes(target.protocol)) return;
      if (target.origin !== server.origin || target.pathname.startsWith('/api/') || target.pathname.startsWith('/rest/')) outside.push(request.url());
    });
    const only = (process.env.PM_OWNER_MONEY_ONLY || '').split(',').filter(Boolean);
    const checks = { checkApprove, checkProposeOwn, checkProposeLost: (p, o, w, l) => checkProposeOwn(p, o, w, l, 'lost-propose'), checkPaymentLost, checkViewOnly, checkStatementsStates, checkBillUnits, checkMonthClose, checkMonthCloseEdges, checkBookLost };
    for (const width of [PHONE, 1366]) for (const lang of ['ar', 'en']) {
      for (const [name, check] of Object.entries(checks)) if (!only.length || only.includes(name)) await check(page, server.origin, width, lang);
    }
    if (outside.length) throw new Error(`requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
    console.log('Owner money rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(`FAIL owner money rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
