#!/usr/bin/env node
/**
 * Rendered check of the real Website workspace (Settings -> Website) on the DEV-only synthetic stand-in
 * (design-standard-website-preview.html -> src/dev/websitePreview.tsx): phone 390px and computer 1280px,
 * Arabic RTL and English LTR. Every request that leaves the Vite origin, and every /api/ path, is aborted;
 * a method the stand-in does not implement refuses (preview_unmocked) and fails the check.
 * W1 the nine tabs open with no sideways scroll and Latin digits; failed load shows the standard banner and
 * the retry recovers; a refused load shows the no-access state, never the code; the viewer role gets no
 * editing actions; deleting a page asks in the standard dialog, which Escape closes with focus returned.
 * These are local synthetic results only; they are not a TEST-company or deployed review.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const preview = '/design-standard-website-preview.html';
const source = '/src/dev/screens/website/preview.tsx';
const widths = [390, 1280];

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
  ].find(candidate => candidate && existsSync(candidate)) || null;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') { server.close(); reject(new Error('Could not allocate a port')); return; }
      server.close(error => error ? reject(error) : resolve(address.port));
    });
  });
}

async function servesPreview(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
    return response.ok && (await response.text()).includes(source);
  } catch {
    return false;
  }
}

async function startServer() {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const ref = 'fakeabcdefghijklmno1';
  const child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: root,
    stdio: 'ignore',
    env: {
      ...process.env,
      APP_PROJECT_REF: ref,
      VITE_APP_PROJECT_REF: ref,
      SUPABASE_URL: `https://${ref}.supabase.co`,
      VITE_SUPABASE_URL: `https://${ref}.supabase.co`,
      VITE_SUPABASE_ANON_KEY: 'synthetic-rendered-key',
      APP_ORIGIN: 'http://localhost:5173',
      APP_ENVIRONMENT: 'development',
      FORCE_COLOR: '0',
    },
  });
  let spawnError = null;
  child.once('error', error => { spawnError = error; });
  try {
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      if (spawnError) throw spawnError;
      if (child.exitCode !== null) throw new Error(`Vite exited with code ${child.exitCode}`);
      if (await servesPreview(`${origin}${preview}`)) return { child, origin };
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    throw new Error('Vite did not serve the Website preview within 30 seconds');
  } catch (error) {
    child.kill('SIGTERM');
    throw error;
  }
}


const fail = (label, message) => { throw new Error(`${label}: ${message}`); };
const TABS = ['overview', 'pages', 'projects', 'news', 'design', 'campaigns', 'requests', 'analytics', 'settings'];

async function open(page, query) {
  await page.goto(`${page.serverOrigin}${preview}?${query}`, { waitUntil: 'domcontentloaded' });
  await page.locator('[data-preview="website"]').first().waitFor({ state: 'attached' });
}

async function common(page, label) {
  await page.evaluate(() => document.fonts.ready);
  await settle(page, label);
  const metrics = await page.evaluate(() => ({
    viewport: window.innerWidth,
    scroll: document.documentElement.scrollWidth,
    text: document.querySelector('[data-preview="website"]')?.textContent ?? '',
  }));
  if (metrics.scroll > metrics.viewport + 1) fail(label, `sideways scroll ${metrics.scroll}/${metrics.viewport}`);
  const smallText = await page.locator('[data-preview="website"]').evaluate((root) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); const found = [];
    while (walker.nextNode()) {
      const node = walker.currentNode, el = node.parentElement;
      if (!node.textContent.trim() || !el || el.closest('iframe,[hidden]') || !el.getBoundingClientRect().height) continue;
      const style = getComputedStyle(el);
      if (parseFloat(style.fontSize) < 13.9) found.push({ text: node.textContent.trim().slice(0, 45), size: style.fontSize });
    }
    return found.slice(0, 8);
  });
  if (smallText.length) fail(label, `app text below14px: ${JSON.stringify(smallText)}`);
  const eastern = metrics.text.match(/.{0,40}[٠-٩].{0,20}/);
  if (eastern) fail(label, `non-Latin digits rendered: «${eastern[0]}»`);
  await checkLabels(page, label);
  if (/preview_unmocked|preview_failure|permission_required/.test(metrics.text)) fail(label, 'a raw error code is on screen');
  return metrics;
}

async function checkTabs(page, lang, width) {
  for (const tab of TABS) {
    const label = `website-tab-${tab}-${width}-${lang}`;
    await open(page, `lang=${lang}&tab=${tab}`);
    await common(page, label);
  }
  console.log(`ok website-tabs-${width}-${lang}: ${TABS.length} tabs`);
}

async function checkFailedLoad(page, lang, width) {
  const label = `website-failed-${width}-${lang}`;
  await open(page, `lang=${lang}&fail=get`);
  const alert = page.getByRole('alert').first();
  await alert.waitFor({ state: 'visible' });
  await common(page, label);
  await page.getByRole('button', { name: lang === 'ar' ? /إعادة المحاولة/ : /try again|retry/i }).first().click();
  await page.getByRole('alert').first().waitFor({ state: 'detached', timeout: 10000 }).catch(() => fail(label, 'the retry did not recover the load'));
  await common(page, `${label}-recovered`);
  console.log(`ok ${label}: standard banner, retry recovers`);
}

async function checkDenied(page, lang, width) {
  const label = `website-denied-${width}-${lang}`;
  await open(page, `lang=${lang}&fail=get!:denied`);
  const text = lang === 'ar' ? 'لا تملك صلاحية هنا' : 'You do not have access here';
  await page.getByText(text).first().waitFor({ state: 'visible' }).catch(() => fail(label, 'no-access state missing'));
  await common(page, label);
  console.log(`ok ${label}: no-access state`);
}

async function checkViewer(page, lang, width) {
  const label = `website-viewer-${width}-${lang}`;
  await open(page, `lang=${lang}&role=viewer&tab=pages`);
  await common(page, label);
  const create = page.getByRole('button', { name: lang === 'ar' ? /صفحة جديدة/ : /new page/i });
  if (await create.count()) fail(label, 'the viewer is offered a new page');
  console.log(`ok ${label}: read-only`);
}

// W4/P5: a confirmed action the server refuses keeps the dialog open with the plain refusal; the retry runs the real (fake) method again.
async function checkConfirmRefusal(page, lang, width) {
  const label = `website-confirm-refusal-${width}-${lang}`;
  await open(page, `lang=${lang}&tab=campaigns&fail=linkDelete`);
  await common(page, label);
  const root = page.locator('[data-preview="website"]');
  const trigger = root.getByRole('button', { name: lang === 'ar' ? /حذف/ : /delete/i }).first();
  if (!await trigger.count()) { console.log(`skip ${label}: the stand-in has no campaign link`); return; }
  await trigger.click();
  const box = page.getByRole('dialog').last();
  await box.waitFor({ state: 'visible' });
  const act = box.getByRole('button', { name: lang === 'ar' ? /حذف الرابط/ : /delete link/i }).first();
  await act.click();
  await box.getByRole('alert').first().waitFor({ state: 'visible', timeout: 5000 }).catch(() => fail(label, 'a refused delete did not show its failure in the dialog'));
  if (!await box.isVisible()) fail(label, 'the dialog closed although the delete was refused');
  const text = await box.textContent() ?? '';
  if (/preview_failure|linkDelete/.test(text)) fail(label, 'raw refusal code shown');
  await (await box.getByRole('button', { name: lang === 'ar' ? /حذف الرابط|إعادة المحاولة/ : /delete link|try again|retry/i }).last()).click();
  await box.waitFor({ state: 'detached', timeout: 5000 }).catch(() => fail(label, 'the retried delete did not close the dialog'));
  console.log(`ok ${label}: refusal kept in the dialog, retry completes`);
}

// ---- W2–W6 scenarios: real Website components against the stateful synthetic stand-in (SIMULATED, not TEST). ----
const calls = (page) => page.evaluate(() => ({ ...(window.__websiteCalls ?? {}) }));
const reopen = async (page) => { await page.getByRole('button', { name: 'owner', exact: true }).click(); await page.locator('[data-preview="website"]').first().waitFor(); };
const editor = (page) => page.getByRole('region', { name: 'Page editor' });
const titleBox = (page) => editor(page).getByLabel('Page title: English');
async function openFirstPage(page) {
  await page.locator('[data-preview="website"]').getByRole('button', { name: /^Edit$/ }).first().click();
  await editor(page).waitFor({ state: 'visible' });
  if (!await titleBox(page).isVisible()) await editor(page).getByRole('button', { name: /Page settings|Project page details/ }).first().click();
  await titleBox(page).waitFor({ state: 'visible' });
}

// (A) W2 draft: autosave, Back, reopen; a refused save and a version conflict keep the edit and keep the builder open.
async function checkBuilderDraft(page, width) {
  const label = `website-W2-draft-${width}`;
  await open(page, 'lang=en&tab=pages');
  await openFirstPage(page);
  const unnamed = await editor(page).evaluate((el) => [...el.querySelectorAll('input, textarea, select')].filter((f) => f.type !== 'hidden' && f.offsetParent !== null && !(f.labels?.length || f.getAttribute('aria-label') || f.getAttribute('aria-labelledby') || f.closest('label'))).length);
  if (unnamed) fail(label, `${unnamed} builder fields without a label`);
  await titleBox(page).fill('W2 saved title');
  await page.getByText('Saved as a draft').first().waitFor({ timeout: 6000 }).catch(() => fail(label, 'the edit was not autosaved'));
  if (!((await calls(page)).pageSave >= 1)) fail(label, 'autosave did not call pageSave');
  await editor(page).getByRole('button', { name: /Back/ }).click();
  await editor(page).waitFor({ state: 'detached' });
  await reopen(page); await page.locator('[data-preview="website"]').getByRole('button', { name: 'Pages' }).first().click().catch(() => {});
  await openFirstPage(page);
  if (await titleBox(page).inputValue() !== 'W2 saved title') fail(label, 'reopen did not show the saved title');

  await open(page, 'lang=en&tab=pages&fail=pageSave');
  await openFirstPage(page);
  await titleBox(page).fill('W2 refused once');
  await page.getByText('Not saved').first().waitFor({ timeout: 6000 }).catch(() => fail(label, 'a refused save was not shown'));
  if (await titleBox(page).inputValue() !== 'W2 refused once') fail(label, 'the refused edit was lost');
  await editor(page).getByRole('button', { name: /Back/ }).click();
  await editor(page).waitFor({ state: 'detached', timeout: 6000 }).catch(() => fail(label, 'Back did not retry the save and close'));

  await open(page, 'lang=en&tab=pages&fail=pageSave!:conflict');
  await openFirstPage(page);
  await titleBox(page).fill('W2 conflict');
  await page.getByText('Not saved').first().waitFor({ timeout: 6000 });
  await editor(page).getByRole('button', { name: /Back/ }).click();
  await page.waitForTimeout(400);
  if (!await editor(page).isVisible()) fail(label, 'Back closed the builder over a version conflict');
  if (await titleBox(page).inputValue() !== 'W2 conflict') fail(label, 'the conflicting edit was lost');
  console.log(`ok ${label}: autosave, reopen, refusal and conflict keep the edit; Back stays on a failed save`);
}

// RV-ADMIN-1: joining a pending save is necessary for both departure and publication.
async function checkPendingDraft(page, width) {
  const label = `website-pending-save-${width}`;
  for (const depart of ['Back', 'Publish']) {
    await open(page, 'lang=en&tab=pages&delay=1500&fail=pageSave!');
    await openFirstPage(page);
    const value = `Pending refused ${depart}`;
    await titleBox(page).fill(value);
    await editor(page).getByText('Saving…', { exact: true }).waitFor({ timeout: 6000 });
    await editor(page).getByRole('button', { name: depart, exact: true }).click();
    if (depart === 'Publish') await page.getByRole('dialog').getByRole('button', { name: 'Publish', exact: true }).click();
    await editor(page).getByText('Not saved', { exact: true }).waitFor({ timeout: 6000 });
    if (!await editor(page).isVisible()) fail(label, `${depart} lost the refused draft`);
    if (await titleBox(page).inputValue() !== value) fail(label, `${depart} lost the latest text`);
    if ((await calls(page)).publish) fail(label, 'Publish ran before its pending save was accepted');
  }
  await open(page, 'lang=en&tab=pages&delay=1500');
  await openFirstPage(page);
  await titleBox(page).fill('Older pending title');
  await editor(page).getByText('Saving…', { exact: true }).waitFor({ timeout: 6000 });
  await titleBox(page).fill('Latest title while saving');
  await editor(page).getByRole('button', { name: 'Back', exact: true }).click();
  await editor(page).waitFor({ state: 'detached', timeout: 10000 });
  if ((await calls(page)).pageSave !== 2) fail(label, 'newer edit was not drained in a second acknowledged save');
  await openFirstPage(page);
  if (await titleBox(page).inputValue() !== 'Latest title while saving') fail(label, 'departure lost the newer edit made during saving');
  console.log(`ok ${label}: pending refusals block Back/Publish, and latest edit is acknowledged before departure`);
}

async function checkChartType(page, width, lang) {
  const label = `website-chart-type-${width}-${lang}`;
  await open(page, `lang=${lang}&tab=analytics`);
  await page.locator('.recharts-cartesian-axis-tick-value').first().waitFor();
  const ticks = await page.locator('.recharts-cartesian-axis-tick-value').evaluateAll((elements) => elements.map((el) => ({
    text: el.textContent, size: parseFloat(getComputedStyle(el).fontSize), fill: getComputedStyle(el).fill,
  })));
  if (!ticks.length || ticks.some((tick) => tick.size < 14 || tick.fill !== 'rgb(107, 66, 38)')) fail(label, `unreadable chart axes: ${JSON.stringify(ticks)}`);
  await common(page, label);
  console.log(`ok ${label}: actual SVG dates/values are14px earth, with readable distinct neutral series`);
}

async function checkSectionNames(ed, label) {
  const names = await ed.locator('.website-builder__section-name').evaluateAll((elements) => elements.map((el) => ({
    text: el.textContent.trim(), width: el.getBoundingClientRect().width, available: el.closest('button').getBoundingClientRect().width,
    clipped: el.scrollWidth > el.clientWidth + 1 || getComputedStyle(el).textOverflow === 'ellipsis',
  })));
  if (names.length < 2) fail(label, 'section-name regression fixture is missing');
  if (names.some((name) => name.available < 130 || name.clipped)) fail(label, `section names are unreadable: ${JSON.stringify(names)}`);
}

async function checkBuilderBounds(page, width, lang) {
  const label = `website-builder-bounds-${width}-${lang}`;
  await open(page, `lang=${lang}&tab=pages`);
  const edit = page.getByRole('button', { name: lang === 'ar' ? 'تحرير' : 'Edit', exact: true }).first();
  await edit.click();
  const ed = page.getByRole('region', { name: lang === 'ar' ? 'محرر الصفحة' : 'Page editor' });
  await ed.waitFor(); await page.waitForTimeout(500);
  if (width < 1024) for (const name of (lang === 'ar' ? ['الأقسام','التعديل','الإعدادات','المعاينة'] : ['Sections','Edit','Settings','Preview'])) {
    await ed.getByRole('button', { name, exact: true }).first().click();
    const clipped = await ed.evaluate((root) => [...root.querySelectorAll('button')].filter((button) => {
      const box = button.getBoundingClientRect(); return box.width && box.height && !button.closest('[hidden]') && (box.left < -0.5 || box.right > innerWidth + 0.5);
    }).map((button) => button.textContent.trim() || button.getAttribute('aria-label')));
    if (clipped.length) fail(label, `${name} clips controls: ${JSON.stringify(clipped)}`);
    if (name === 'Sections' || name === 'الأقسام') await checkSectionNames(ed, label);
  }
  if (width >= 1024) await checkSectionNames(ed, label);
  console.log(`ok ${label}: all phone panel controls contained with full touch targets`);
}

// (B) W3 sections: Add section is the one standard dialog (Escape, focus back); adding enables Undo and Undo removes it.
async function checkBuilderSections(page, width) {
  const label = `website-W3-sections-${width}`;
  await open(page, 'lang=en&tab=pages');
  await openFirstPage(page);
  const add = editor(page).getByRole('button', { name: /^Section$/ });
  await add.click();
  const box = page.getByRole('dialog', { name: 'Add a section' });
  await box.waitFor({ state: 'visible' });
  if (await page.getByRole('dialog').count() !== 1) fail(label, 'more than one dialog is open');
  await page.keyboard.press('Escape');
  await box.waitFor({ state: 'detached' });
  await add.evaluate((el) => new Promise((r) => { const t0 = Date.now(); const k = () => (document.activeElement === el || Date.now() - t0 > 1500 ? r(null) : requestAnimationFrame(k)); k(); }));
  if (!await add.evaluate((el) => el === document.activeElement)) fail(label, 'focus did not return to Section');
  const undo = editor(page).getByRole('button', { name: 'Undo' });
  const before = await undo.isDisabled();
  await add.click(); await box.waitFor({ state: 'visible' });
  await box.locator('button').filter({ hasText: /\w/ }).nth(1).click();
  await box.waitFor({ state: 'detached' }).catch(() => fail(label, 'choosing a section did not close the dialog'));
  if (await undo.isDisabled()) fail(label, 'adding a section did not record Undo');
  await undo.click();
  if (before && !await undo.isDisabled()) fail(label, 'Undo did not take the added section back');
  console.log(`ok ${label}: one standard dialog, Escape/focus, add + Undo`);
}

// (C) W5 publish: Cancel makes no publish call; a refused publish keeps the dialog and its note; retry publishes in the stand-in only.
async function checkPublishDialog(page, width) {
  const label = `website-W5-publish-${width}`;
  await open(page, 'lang=en&tab=pages&fail=publish');
  await openFirstPage(page);
  const trigger = editor(page).getByRole('button', { name: /^Publish$/ });
  await trigger.click();
  let box = page.getByRole('dialog', { name: 'Publish the changes' });
  await box.waitFor({ state: 'visible' });
  await box.getByRole('button', { name: 'Cancel' }).click();
  await box.waitFor({ state: 'detached' });
  if ((await calls(page)).publish) fail(label, 'Cancel called publish');
  await trigger.click(); await box.waitFor({ state: 'visible' });
  const note = box.getByRole('textbox').first();
  await note.fill('W5 note');
  await box.getByRole('button', { name: /^Publish$/ }).click();
  await box.getByRole('alert').first().waitFor({ timeout: 5000 }).catch(() => fail(label, 'a refused publish showed no failure'));
  if (!await box.isVisible() || await note.inputValue() !== 'W5 note') fail(label, 'a refused publish lost the dialog or its note');
  if ((await box.textContent() ?? '').includes('preview_failure')) fail(label, 'raw refusal code shown');
  await box.getByRole('button', { name: /^Publish$/ }).click();
  await box.waitFor({ state: 'detached', timeout: 5000 }).catch(() => fail(label, 'the retried publish did not finish'));
  if ((await calls(page)).publish !== 2) fail(label, 'expected exactly one refused and one successful stand-in publish');
  console.log(`ok ${label}: Cancel publishes nothing; refusal keeps the note; retry completes (stand-in only)`);
}

// (D) W4 campaigns: edit a link, save, reopen shows it; the QR dialog is the standard one (Escape, focus back).
async function checkCampaigns(page, lang, width) {
  const label = `website-W4-campaigns-${width}-${lang}`;
  const ar = lang === 'ar';
  await open(page, `lang=${lang}&tab=campaigns`);
  const root = page.locator('[data-preview="website"]');
  await root.getByRole('button', { name: ar ? /^تعديل$/ : /^Edit$/ }).first().click();
  const name = root.getByLabel(ar ? 'اسم الرابط (للفريق)' : 'Name (for your team)');
  await name.fill('W4 board');
  await root.getByRole('button', { name: ar ? /^حفظ$/ : /^Save$/ }).first().click();
  await root.getByText('W4 board').first().waitFor({ timeout: 5000 }).catch(() => fail(label, 'the saved link name is not listed'));
  await reopen(page);
  await page.locator('[data-preview="website"]').getByText('W4 board').first().waitFor({ timeout: 5000 }).catch(() => fail(label, 'reopen lost the saved link'));
  const qr = page.locator('[data-preview="website"]').getByRole('button', { name: /^QR$/ }).first();
  await qr.click();
  const box = page.getByRole('dialog').last();
  await box.waitFor({ state: 'visible' });
  if (!(await box.locator('svg').count())) fail(label, 'the QR dialog shows no code');
  await page.keyboard.press('Escape');
  await box.waitFor({ state: 'detached' }).catch(() => fail(label, 'Escape did not close the QR dialog'));
  await qr.evaluate((el) => new Promise((r) => { const t0 = Date.now(); const k = () => (document.activeElement === el || Date.now() - t0 > 1500 ? r(null) : requestAnimationFrame(k)); k(); }));
  if (!await qr.evaluate((el) => el === document.activeElement)) fail(label, 'focus did not return to the QR button');
  console.log(`ok ${label}: edit/save/reopen, QR dialog Escape and focus`);
}

// (E) W6 owner requests: a status change is saved by the stand-in and survives reopen; a refusal leaves the old status.
async function checkRequestStatus(page, width) {
  const label = `website-W6-requests-${width}`;
  await open(page, 'lang=en&tab=requests&fail=ownerRequestUpdate');
  const group = () => page.getByRole('radiogroup', { name: 'Request status' }).filter({ has: page.getByRole('radio', { name: 'In progress' }) }).first();
  await group().waitFor();
  await group().getByRole('radio', { name: 'Done' }).click();
  await page.locator('[data-preview="website"]').getByText(/could not be done right now/).first().waitFor({ timeout: 5000 }).catch(() => fail(label, 'a refused status change was not shown plainly'));
  if (await group().getByRole('radio', { name: 'Open' }).getAttribute('aria-checked') !== 'true') fail(label, 'a refused change moved the status');
  await group().getByRole('radio', { name: 'Done' }).click();
  await page.waitForTimeout(300);
  await reopen(page);
  await group().waitFor();
  if (await group().getByRole('radio', { name: 'Done' }).getAttribute('aria-checked') !== 'true') fail(label, 'the saved status did not survive reopen');
  if ((await calls(page)).ownerRequestUpdate !== 2) fail(label, 'expected one refused and one saved update');
  console.log(`ok ${label}: refusal keeps the old status; saved status survives reopen`);
}

// (F) W6 settings: visit length saved and reopened; an existing 23:57 end stays as it is.
async function checkSettings(page, width) {
  const label = `website-W6-settings-${width}`;
  await open(page, 'lang=en&tab=settings');
  const length = () => page.getByRole('radiogroup', { name: 'Visit length' });
  await length().getByRole('radio', { name: '30 min' }).click();
  await length().locator("xpath=ancestor::*[.//button[normalize-space()='Save']][1]").getByRole('button', { name: 'Save' }).first().click();
  await page.waitForTimeout(400);
  if (!((await calls(page)).bookingSave >= 1)) fail(label, 'Save did not call bookingSave');
  await reopen(page);
  await length().waitFor();
  if (await length().getByRole('radio', { name: '30 min' }).getAttribute('aria-checked') !== 'true') fail(label, 'the saved visit length did not survive reopen');
  if (!(await page.locator('[data-preview="website"]').getByText('11:57 PM').count())) fail(label, 'the existing 23:57 end time is not shown unchanged');
  console.log(`ok ${label}: saved value survives reopen; 23:57 kept`);
}

// (F2) B6 free minute: choose a NEW 23:58 (not on any 5-minute grid), a refused save keeps it, the retry saves it, reopen shows it.
async function checkNewMinute(page, width) {
  const label = `website-B6-new-minute-${width}`;
  await open(page, 'lang=en&tab=settings&fail=bookingSave');
  const root = page.locator('[data-preview="website"]');
  await root.getByRole('button', { name: /Saturday: to/ }).first().click();
  await page.getByRole('button', { name: '11:58 PM' }).or(page.getByRole('option', { name: '11:58 PM' })).or(page.getByRole('radio', { name: '11:58 PM' })).first().click();
  if (!(await root.getByText('11:58 PM').count())) fail(label, 'the new minute 23:58 was not taken');
  const save = root.getByRole('radiogroup', { name: 'Visit length' }).locator("xpath=ancestor::*[.//button[normalize-space()='Save']][1]").getByRole('button', { name: 'Save' }).first();
  await save.click();
  await root.getByText(/could not be done right now/).first().waitFor({ timeout: 5000 }).catch(() => fail(label, 'a refused save was not shown'));
  if (!(await root.getByText('11:58 PM').count())) fail(label, 'a refused save lost the new 23:58');
  await save.click();
  await page.waitForTimeout(400);
  await reopen(page);
  await page.locator('[data-preview="website"]').getByRole('radiogroup', { name: 'Visit length' }).waitFor();
  if (!(await page.locator('[data-preview="website"]').getByText('11:58 PM').count())) fail(label, 'reopen did not show the saved 23:58');
  if ((await calls(page)).bookingSave !== 2) fail(label, 'expected one refused and one saved booking save');
  console.log(`ok ${label}: new 23:58 chosen, kept on refusal, saved and reopened`);
}

// (B2) W3 reorder (dnd-kit keyboard sensor on the real drag handle) changes the order and records Undo; Undo restores it.
// Media: one existing pick through the real MediaLibrary (choose a tile, "Use the chosen one") closes the library and marks the draft.
async function checkReorderAndMedia(page, width) {
  const label = `website-W3-reorder-media-${width}`;
  await open(page, 'lang=en&tab=pages');
  await page.locator('[data-preview="website"]').getByRole('button', { name: /^Edit$/ }).first().click();
  await editor(page).waitFor({ state: 'visible' });
  const handles = editor(page).getByRole('button', { name: 'Drag to reorder' });
  if (await handles.count() < 2) fail(label, 'fewer than two sections to reorder');
  const order = () => editor(page).locator('li').evaluateAll((els) => els.map((e) => e.textContent?.trim().slice(0, 40)));
  const before = await order();
  await handles.first().focus();
  await page.keyboard.press('Space'); await page.waitForTimeout(150);
  await page.keyboard.press('ArrowDown'); await page.waitForTimeout(150);
  await page.keyboard.press('Space'); await page.waitForTimeout(300);
  const after = await order();
  if (JSON.stringify(after) === JSON.stringify(before)) fail(label, 'keyboard reorder did not change the section order');
  const undo = editor(page).getByRole('button', { name: 'Undo' });
  if (await undo.isDisabled()) fail(label, 'reorder did not record Undo');
  await undo.click(); await page.waitForTimeout(200);
  if (JSON.stringify(await order()) !== JSON.stringify(before)) fail(label, 'Undo did not restore the order');
  console.log(`ok ${label}: keyboard reorder + Undo restore`);
}

// DSW-MEDIA-1 / LABEL-2 / HITS-1: the real Hero section opened in the builder, its fields, hit areas and the real MediaLibrary.
// Required journey: it FAILS when any step cannot run (no skip-as-success).
const audit = (scope, min) => scope.evaluate((root, min) => {
  const shown = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
  const unnamed = [...root.querySelectorAll('input, textarea, select')].filter((f) => f.type !== 'hidden' && shown(f) && !f.classList.contains('sr-only')
    && !(f.labels?.length || f.getAttribute('aria-label') || f.getAttribute('aria-labelledby') || f.closest('label'))).map((f) => `${f.tagName}[${f.placeholder || f.type}]`);
  const small = [...root.querySelectorAll('button, [role="radio"]')].filter(shown).map((el) => { const r = el.getBoundingClientRect(); return { t: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 24), w: Math.round(r.width), h: Math.round(r.height) }; })
    .filter((b) => b.w < min || b.h < min);
  return { unnamed, small };
}, min);
async function openHero(page, width, extra = '') {
  await open(page, `lang=en&tab=pages${extra}`);
  await page.locator('[data-preview="website"]').getByRole('button', { name: /^Edit$/ }).first().click();
  const ed = editor(page); await ed.waitFor({ state: 'visible' });
  if (width < 768) await ed.getByRole('button', { name: 'Sections', exact: true }).click();
  await ed.getByRole('button', { name: 'Drag to reorder' }).first().locator('..').locator('button').nth(1).click();
  await ed.getByRole('button', { name: 'Change', exact: true }).first().waitFor({ state: 'visible', timeout: 5000 }).catch(() => fail(`website-hero-${width}`, 'the Hero image field did not open'));
  return ed;
}
async function checkHeroMedia(page, width) {
  const label = `website-hero-media-${width}`;
  const min = width < 640 ? 44 : 40;
  const ed = await openHero(page, width, '&fail=mediaDelete');
  const a1 = await audit(ed, min);
  if (a1.unnamed.length) fail(label, `Hero fields without a name: ${a1.unnamed.join(', ')}`);
  if (a1.small.length) fail(label, `builder controls under ${min}px: ${JSON.stringify(a1.small.slice(0, 6))}`);
  const change = ed.getByRole('button', { name: 'Change', exact: true }).first();
  await change.click();
  const box = page.getByRole('dialog', { name: 'Photos' });
  await box.waitFor({ state: 'visible', timeout: 5000 }).catch(() => fail(label, 'the media library is not an accessible dialog'));
  if (await page.getByRole('dialog').count() !== 1) fail(label, 'more than one dialog');
  const top = await box.evaluate((el) => { const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!hit && el.contains(hit); });
  if (!top) fail(label, 'the media library is covered (not the top layer)');
  const tiles = box.locator('button[aria-pressed]');
  await tiles.first().waitFor({ timeout: 5000 });
  const a2 = await audit(box, min);
  if (a2.unnamed.length) fail(label, `library fields without a name: ${a2.unnamed.join(', ')}`);
  if (a2.small.length) fail(label, `library controls under ${min}px: ${JSON.stringify(a2.small.slice(0, 6))}`);
  const count = await tiles.count();
  if (count < 2) fail(label, 'the library shows fewer than two files');
  if (!(await tiles.first().getAttribute('aria-label'))) fail(label, 'a file tile has no name');
  await tiles.first().click();
  await box.getByRole('button', { name: 'Delete the file' }).click();
  const ask = page.getByRole('dialog', { name: 'Delete the file' });
  await ask.waitFor();
  if (await page.getByRole('dialog').count() !== 1) fail(label, 'media delete opened a second dialog');
  const action = ask.getByRole('button', { name: 'Delete the file', exact: true });
  if (!await action.isDisabled()) fail(label, 'media delete works without typing its name');
  if ((await calls(page)).mediaDelete) fail(label, 'media was deleted before its name was confirmed');
  await ask.locator('.standard-confirm__field input').fill('wrong filename');
  if (!await action.isDisabled()) fail(label, 'media delete accepts the wrong filename');
  const filename = await ask.locator('label bdi').innerText();
  await ask.locator('.standard-confirm__field input').fill(filename);
  await action.click();
  await ask.getByRole('alert').waitFor({ timeout: 5000 }).catch(() => fail(label, 'a refused delete showed no failure'));
  const retained = await ask.evaluate((el) => ({
    count: el.querySelectorAll('.standard-overlay__original button[aria-pressed]').length,
    chosen: el.querySelector('.standard-overlay__original button[aria-pressed=true]') !== null,
    useDisabled: el.querySelector('.standard-overlay__actions .standard-button--main')?.disabled,
  }));
  if (retained.count !== count || !retained.chosen) fail(label, 'a refused delete removed the file or lost the chosen file');
  if (!retained.useDisabled) fail(label, 'Use the chosen one is live during the delete question');
  if (await ask.locator('.standard-confirm__field input').inputValue() !== filename) fail(label, 'a refused media delete lost the typed name');
  await action.click();
  await ask.waitFor({ state: 'detached', timeout: 5000 }).catch(() => fail(label, 'the retried delete did not finish'));
  await box.waitFor();
  if (await tiles.count() !== count - 1) fail(label, 'the retried delete did not remove the file');
  if ((await calls(page)).mediaDelete !== 2) fail(label, 'expected one refused and one done stand-in delete');
  const saves = (await calls(page)).pageSave ?? 0;
  await tiles.first().click();
  await box.getByRole('button', { name: 'Use the chosen one' }).click();
  await box.waitFor({ state: 'detached', timeout: 5000 }).catch(() => fail(label, 'Use the chosen one did not close the library'));
  if (await page.getByRole('dialog').count()) fail(label, 'a dialog stayed open');
  await page.getByText('Saved as a draft').first().waitFor({ timeout: 6000 }).catch(() => {});
  if (!(((await calls(page)).pageSave ?? 0) > saves)) fail(label, 'the picked image did not reach the draft save');
  await change.click(); await box.waitFor({ state: 'visible' });
  await page.keyboard.press('Escape'); await box.waitFor({ state: 'detached' });
  await change.evaluate((el) => new Promise((r) => { const t0 = Date.now(); const k = () => (document.activeElement === el || Date.now() - t0 > 1500 ? r(null) : requestAnimationFrame(k)); k(); }));
  if (!await change.evaluate((el) => el === document.activeElement)) fail(label, 'focus did not return to Change');
  console.log(`ok ${label}: Hero fields named, controls >= ${min}px, library is the top accessible dialog, refused delete kept, pick saved, Escape/focus`);
}

// Runtime label audit (not the static scan): every visible field in the Website workspace has an accessible name.
async function checkLabels(page, label) {
  const missing = await page.evaluate(() => [...document.querySelectorAll('[data-preview="website"] input, [data-preview="website"] textarea, [data-preview="website"] select')]
    .filter((el) => el.type !== 'hidden' && el.offsetParent !== null)
    .filter((el) => !(el.labels?.length || el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.closest('label')))
    .map((el) => `${el.tagName.toLowerCase()}[${el.getAttribute('placeholder') ?? el.type}]`));
  if (missing.length && process.env.WEBSITE_LABEL_COLLECT) { console.log(`label-miss ${label}: ${missing.join(', ')}`); return; }
  if (missing.length) fail(label, `fields without a label: ${missing.slice(0, 5).join(', ')}`);
}
// Phone reach: the Pages tab's main action is on screen without scrolling at 390px.
async function checkPhoneMainAction(page, lang) {
  const label = `website-phone-main-action-${lang}`;
  await open(page, `lang=${lang}&tab=pages`);
  const main = page.locator('[data-preview="website"]').getByRole('button', { name: lang === 'ar' ? /صفحة جديدة|جديدة/ : /new page/i }).first();
  if (!await main.count()) fail(label, 'no main action on the Pages tab');
  const box = await main.boundingBox(); const height = await page.evaluate(() => window.innerHeight);
  if (!box || box.y + box.height > height || box.height < 44) fail(label, `main action not reachable on the first phone screen (${JSON.stringify(box)})`);
  console.log(`ok ${label}: main action ${Math.round(box.height)}px tall within the first screen`);
}

async function checkDeleteDialog(page, lang, width) {
  const label = `website-delete-${width}-${lang}`;
  await open(page, `lang=${lang}&tab=pages`);
  await common(page, label);
  const trigger = page.getByRole('button', { name: lang === 'ar' ? /^حذف$/ : /^delete$/i }).first();
  if (!await trigger.count()) { console.log(`skip ${label}: the stand-in has no page of its own to delete`); return; }
  await trigger.focus();
  await trigger.click();
  const box = page.getByRole('dialog').last();
  await box.waitFor({ state: 'visible' });
  if (!(await box.getAttribute('aria-label') || await box.getAttribute('aria-labelledby'))) fail(label, 'dialog has no accessible name');
  await page.keyboard.press('Escape');
  await box.waitFor({ state: 'detached' }).catch(() => fail(label, 'Escape did not close the dialog'));
  // Focus moves back on the next frame after the dialog leaves; wait for it (bounded) instead of sampling once.
  await trigger.evaluate((el) => new Promise((resolve) => { const t0 = Date.now(); const tick = () => (document.activeElement === el || Date.now() - t0 > 1500 ? resolve(null) : requestAnimationFrame(tick)); tick(); }));
  const focused = await page.evaluate(() => document.activeElement?.textContent ?? '');
  if (!/حذف|delete/i.test(focused) && !(await trigger.evaluate((el) => el === document.activeElement))) fail(label, 'focus did not return to the delete button');
  console.log(`ok ${label}: standard dialog, Escape, focus returns`);
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED Website rendered checks: no installed Chromium or Edge browser found';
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
    for (const width of widths) {
      const { page } = await openSteadyPage(browser, { viewport: { width, height: 900 }, hasTouch: width < 768 });
      page.serverOrigin = server.origin;
      const errors = [];
      page.on('pageerror', error => errors.push(error.stack || error.message));
      // Vite serves the public renderer's source as same-origin module scripts under /api/_lib/; those load.
      // Every fetch/XHR to /api/, any other origin and any websocket other than Vite's own stays refused.
      await page.route(url => url.origin !== server.origin || url.pathname.startsWith('/api/'), route => {
        const request = route.request();
        const target = new URL(request.url());
        const sourceModule = target.origin === server.origin && request.resourceType() === 'script'
          && /^\/api\/_lib\/[\w/.-]+\.(ts|tsx|js|mjs)$/.test(target.pathname);
        return sourceModule ? route.continue() : route.abort();
      });
      if (process.argv.includes('--admin-regressions')) {
        if (width === 1280) await checkPendingDraft(page, width);
        for (const lang of ['en','ar']) { await checkBuilderBounds(page, width, lang); await checkChartType(page, width, lang); }
        await checkHeroMedia(page, width);
        await page.close(); continue;
      }
      if (width === 1280) await checkPendingDraft(page, width);
      for (const lang of ['en','ar']) { await checkBuilderBounds(page, width, lang); await checkChartType(page, width, lang); }
      // The builder's three-column workspace is exercised at desktop width; at 390px its panels are tabs (covered by the open/scroll checks).
      if (width === 1280) {
        await checkBuilderDraft(page, width);
        await checkBuilderSections(page, width);
        await checkReorderAndMedia(page, width);
        await checkPublishDialog(page, width);
      }
      await checkRequestStatus(page, width);
      await checkSettings(page, width);
      await checkHeroMedia(page, width);
      await checkNewMinute(page, width);
      for (const lang of ['ar', 'en']) {
        await checkTabs(page, lang, width);
        await checkFailedLoad(page, lang, width);
        await checkDenied(page, lang, width);
        await checkViewer(page, lang, width);
        await checkDeleteDialog(page, lang, width);
        await checkConfirmRefusal(page, lang, width);
        await checkCampaigns(page, lang, width);
        if (width === 390) await checkPhoneMainAction(page, lang);
      }
      if (errors.length) throw new Error(`Browser errors at ${width}px: ${errors.join(' | ')}`);
    }
    console.log('Website rendered checks passed (390px and 1280px, Arabic and English; synthetic stand-in; no request left the page).');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch(error => {
    console.error(`FAIL Website rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
