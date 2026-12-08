#!/usr/bin/env node
/*
 * Rendered check for HR on the design standard: My HR («شؤوني», MyHrPage, L6) and People («الموظفون», PeoplePage,
 * L1), on sample data only. Starts its own Vite on a free port bound to 127.0.0.1, opens
 * design-standard-hr-preview.html at 390×844 and 1366×900 in Arabic and English, and checks: one main button per
 * state, tap sizes (44 on a phone, 40 on a computer), no sideways scroll, contrast, no cut-off text, no browser
 * dropdown or date box, no request to another origin, /api or /rest, and the key flows (My HR: items first with the
 * late one red and its one action, counters opening their list and kept in the URL, marking an item done after the
 * question, asking for leave, cancelling a leave with its reason, asking for a correction, a refused save keeping
 * what was typed; People: saved views with counts, search, cards or table, opening a record and back keeping the list,
 * removing a paper with its reason, recording leaving, editing and adding; the five states). Exits 1 on failure.
 * The screens have no tab rows, so no «المزيد» opener is needed. DESIGN_CPU_THROTTLE=6 slows the CPU as CI might
 * (openSteadyPage); DESIGN_WIDTHS=360 runs other widths.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const PREVIEW = '/design-standard-hr-preview.html';
const SOURCE = '/src/dev/screens/hr/preview.tsx';
const DANGER = 'rgb(142, 47, 34)';
const INDIC = /[٠-٩۰-۹]/;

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
  throw new Error('Vite did not serve the HR preview within 30 seconds');
}

async function open(page, origin, width, query = '') {
  await page.setViewportSize({ width, height: width < 768 ? 844 : 900 });
  await page.goto(`${origin}${PREVIEW}${query}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
}


/** (b) P13.S7.1: the page's explanation, once a line under its title, is behind the header's ⓘ, word for word. */
async function expectHeaderHelp(page, label, words) {
  const help = page.locator('.standard-page-top .standard-page-top__help').first();
  await help.click();
  const dialog = page.getByRole('dialog').last();
  await dialog.waitFor({ state: 'visible' });
  const text = await dialog.innerText();
  if (!text.includes(words)) throw new Error(`${label}: the header's ⓘ does not say «${words}» («${text.replace(/\s+/g, ' ').slice(0, 120)}»)`);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
}
/** One main button, tap sizes, no sideways scroll, contrast and no cut-off text. */
async function checkBasics(page, label, width, expectedMain) {
  await settle(page, label);
  const mainCount = await page.locator('button[data-tone="main"]:visible').count();
  if (mainCount !== expectedMain) throw new Error(`${label}: one-main-button found ${mainCount}, expected ${expectedMain}`);
  const controls = await page.locator('button, a[href]').evaluateAll((elements) => elements.flatMap((element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    if (style.display === 'none' || style.visibility === 'hidden' || rect.width === 0 || rect.height === 0) return [];
    if (element.closest('.design-hr__note')) return [];
    return [{ label: element.getAttribute('aria-label') || element.textContent?.trim().slice(0, 40) || element.tagName, width: rect.width, height: rect.height }];
  }));
  const small = controls.filter((c) => c.width < (width < 768 ? 44 : 0) || c.height < (width < 768 ? 44 : 40));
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
  // C6: each chip, fact and button is measured against its own cell (its parent), not the whole card.
  const cut = await page.locator('.hr-card, .standard-data-list__card, .standard-data-list__table, .hr-panel').evaluateAll((cards) => cards.flatMap((card) => {
    return [...card.querySelectorAll('.hr-card__title, .hr-card__meta, .standard-status-chip, .standard-button, .hr-facts dd')]
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        const cell = element.parentElement.getBoundingClientRect();
        return rect.width > 0 && (element.scrollWidth > element.clientWidth + 1 || rect.left < cell.left - 1 || rect.right > cell.right + 1);
      })
      .map((element) => element.textContent.trim().slice(0, 40));
  }));
  if (cut.length) throw new Error(`${label}: cut-off text ${[...new Set(cut)].slice(0, 5).join(' | ')}`);
  if (await page.locator('select, input[type="date"], input[type="datetime-local"], input[type="time"]').count()) {
    throw new Error(`${label}: a browser dropdown or date box is on the screen`);
  }
  return `one-main-button (${expectedMain}), tap-size (${controls.length}), no-sideways-scroll (${overflow.page}/${overflow.viewport}), contrast (${contrast.checked})`;
}

const STATES = {
  my: { loading: 0, empty: 0, failed: 0, 'no-access': 0 },
  people: { loading: 0, empty: 1, failed: 0, 'no-access': 0 },
};

async function noIndic(page, label) {
  if (INDIC.test(await page.locator('body').textContent())) throw new Error(`${label}: Arabic-Indic digits on screen`);
}

async function checkStatus(page, origin, width, screen, status) {
  const label = `hr-${screen}-${width}-${status}`;
  await open(page, origin, width, `?screen=${screen}&status=${status}`);
  if (status === 'loading') {
    await page.locator('.standard-loading[data-shown]').waitFor({ state: 'attached' });
    if (await page.locator('.standard-loading').first().getAttribute('aria-busy') !== 'true') throw new Error(`${label}: loading is not busy`);
  } else if (status === 'empty') {
    const box = page.locator('.standard-state--empty');
    await box.waitFor({ state: 'visible' });
    const text = await box.textContent();
    if (screen === 'my' && !text.includes('حسابك غير مربوط بسجل موظف بعد')) throw new Error(`${label}: «${text}»`);
    if (screen === 'people' && !(await page.locator('button[data-tone="main"]:visible').textContent()).includes('إضافة موظف')) throw new Error(`${label}: the first action is not «إضافة موظف»`);
  } else if (status === 'failed') {
    const box = page.locator('.standard-state--failed');
    await box.waitFor({ state: 'visible' });
    if (!(await box.textContent()).includes('تعذّر الاتصال')) throw new Error(`${label}: the failure does not say what went wrong`);
    if (!await box.getByRole('button', { name: 'إعادة المحاولة', exact: true }).count()) throw new Error(`${label}: no «إعادة المحاولة»`);
  } else {
    const box = page.locator('.standard-state--no-access');
    await box.waitFor({ state: 'visible' });
    if (!(await box.textContent()).includes('يمنح')) throw new Error(`${label}: no-access does not say who gives access`);
  }
  if (await page.locator('h1').count() !== 1) throw new Error(`${label}: expected one h1`);
  console.log(`ok ${label}: ${await checkBasics(page, label, width, STATES[screen][status])}`);
  if (screen === 'my' && status === 'empty') {
    // UI-SI-14: the employee has no button (HR links them); whoever links sign-ins gets the way to People.
    if (await page.locator('.standard-state--empty button').count()) throw new Error(`${label}: an employee is offered a step they cannot take`);
    await open(page, origin, width, '?screen=my&status=empty&role=manager');
    const link = page.locator('.standard-state--empty button[data-tone="main"]');
    await link.waitFor({ state: 'visible' });
    if ((await link.textContent()).trim() !== 'افتح «الموظفون» لربطه') throw new Error(`${label}: HR has no way from the empty My HR to People`);
    await checkBasics(page, `${label}-hr`, width, 1);
    await link.click();
    await page.waitForFunction(() => window.location.pathname.endsWith('/hr/people'));
    console.log(`ok ${label}: an unlinked employee is told HR links them; HR gets «افتح «الموظفون» لربطه», which opens People`);
  }
}

async function counter(page, index) {
  return Number(await page.locator('.hr-counter').nth(index).locator('.hr-counter__number').textContent());
}

async function checkMyHr(page, origin, width, lang) {
  const label = `hr-my-${width}-${lang}`;
  const ar = lang === 'ar';
  await open(page, origin, width, ar ? '' : '?lang=en');
  await page.locator('.hr-counters').waitFor({ state: 'visible' });
  if (await page.locator('h1').count() !== 1) throw new Error(`${label}: expected one h1`);
  if (await page.locator('.hr-screen').first().getAttribute('dir') !== (ar ? 'rtl' : 'ltr')) throw new Error(`${label}: wrong direction`);
  // L6.1: the items given to me first, then the counters, the chosen list, the record.
  const order = await page.evaluate(() => ['#my-hr-items', '.hr-counters', '#my-hr-leave', '#my-hr-record']
    .map((selector) => document.querySelector(selector)?.getBoundingClientRect().top ?? -1));
  if (order.some((top) => top < 0) || order.some((top, i) => i > 0 && top < order[i - 1])) throw new Error(`${label}: L6 order is wrong: ${order.join(', ')}`);
  if (await page.locator('.hr-counter').count() > 4) throw new Error(`${label}: more than four counters`);
  const late = page.locator('#my-hr-items .hr-card').first();
  if (await late.evaluate((e) => getComputedStyle(e).borderInlineStartColor) !== DANGER) throw new Error(`${label}: the late item has no red edge`);
  if (!/(متأخرة|late)/i.test(await late.locator('.standard-status-chip--danger').textContent())) throw new Error(`${label}: late is not said in words`);
  const mainSection = await page.locator('button[data-tone="main"]').first().evaluate((e) => e.closest('section')?.id);
  if (mainSection !== 'my-hr-items') throw new Error(`${label}: the main button is in ${mainSection}, not on the first item`);
  await noIndic(page, label);
  const basics = await checkBasics(page, label, width, 1);
  if (!ar) {
    for (const text of ['My HR', 'Items given to me', 'My leave', 'My record', 'Ask for leave', 'Record time', 'Annual leave']) {
      if (!(await page.locator('body').textContent()).includes(text)) throw new Error(`${label}: English is missing «${text}»`);
    }
    console.log(`ok ${label}: English, LTR, ${basics}`);
    return;
  }

  // Counters open their list; the list chosen is in the URL and survives a reload (F5).
  await page.locator('.hr-counter').nth(1).click();
  await page.locator('#my-hr-time').waitFor({ state: 'visible' });
  if (new URL(page.url()).searchParams.get('my-hr-view') !== 'time') throw new Error(`${label}: the list chosen is not in the URL`);
  await page.reload({ waitUntil: 'networkidle' });
  await page.locator('#my-hr-time').waitFor({ state: 'visible' });

  // A correction: the sheet asks for the hours and why, then the day shows it waiting.
  const before = await page.locator('#my-hr-time .hr-card').filter({ hasText: 'تصحيح إلى' }).count();
  await page.locator('#my-hr-time').getByRole('button', { name: 'طلب تصحيح', exact: true }).first().click();
  let sheet = page.getByRole('dialog');
  await sheet.waitFor({ state: 'visible' });
  await checkBasics(page, `${label}-correction`, width, 2);
  await sheet.getByRole('button', { name: 'إرسال', exact: true }).click();
  await sheet.locator('.standard-field__error').first().waitFor({ state: 'visible' });
  await sheet.getByLabel('الساعات الصحيحة').fill('7:00');
  await sheet.getByLabel('السبب').fill('غادرت مبكراً لموعد');
  await sheet.getByRole('button', { name: 'إرسال', exact: true }).click();
  await sheet.waitFor({ state: 'detached' });
  await page.waitForFunction((n) => [...document.querySelectorAll('#my-hr-time .hr-card')].filter((c) => c.textContent.includes('تصحيح إلى')).length === n + 1, before);

  // «تم» asks first (it cannot be undone by the employee), then the item leaves.
  await page.locator('#my-hr-items').getByRole('button', { name: 'تم', exact: true }).click();
  const confirm = page.getByRole('dialog');
  await confirm.waitFor({ state: 'visible' });
  if (!(await confirm.textContent()).includes('لا تستطيع إعادة فتحه')) throw new Error(`${label}: the question does not say what is lost`);
  await checkBasics(page, `${label}-confirm`, width, 1);
  await confirm.getByRole('button', { name: 'إنجاز البند', exact: true }).click();
  await confirm.waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.querySelectorAll('#my-hr-items .hr-card').length === 1);

  // Asking for leave from the time list: the type picker keeps nothing on the device (BW-1), the medical paper is asked
  // for on screen (UI-HR-2), and after sending the list switches to leave (BW-2) with the counter grown.
  await page.locator('.hr-counter').nth(1).click();
  const leaveCount = await counter(page, 0);
  await page.getByRole('button', { name: 'طلب إجازة', exact: true }).click();
  sheet = page.getByRole('dialog');
  await sheet.waitFor({ state: 'visible' });
  await checkBasics(page, `${label}-leave`, width, 2);
  await sheet.locator('.standard-search-picker [data-picker-trigger]').first().click();
  await page.getByRole('option', { name: /الإجازة المرضية/ }).first().click();
  // BW-1: the picker runs with noRecent, so choosing writes no recent key at all, neither the old standard-search:*
  // nor the per-person …:standard-recent:*. The picker's sheet closes on the choice; once it has, nothing may be kept.
  await page.getByRole('option').first().waitFor({ state: 'detached', timeout: 10000 });
  const kept = await page.evaluate(() => Object.keys(window.localStorage).filter((key) => key.startsWith('standard-search:') || key.includes('standard-recent:')));
  if (kept.length) throw new Error(`${label}: the leave type was kept on the device: ${kept.join(', ')}`);
  if (!(await sheet.locator('.hr-attach').textContent()).includes('أرفق التقرير الطبي')) throw new Error(`${label}: the medical paper is not asked for on screen`);
  await sheet.getByRole('button', { name: 'احسب الأيام', exact: true }).click();
  await sheet.locator('.hr-check').waitFor({ state: 'visible' });
  await sheet.getByRole('button', { name: 'إرسال الطلب', exact: true }).click();
  await sheet.waitFor({ state: 'detached' });
  await page.locator('#my-hr-leave').waitFor({ state: 'visible' });
  await page.waitForFunction((n) => Number(document.querySelector('.hr-counter .hr-counter__number')?.textContent) === n + 1, leaveCount);

  // Cancelling a leave asks why and says it is for good; without a reason it says what is missing.
  await page.locator('#my-hr-leave').getByRole('button', { name: 'إلغاء', exact: true }).first().click();
  const cancel = page.getByRole('dialog');
  await cancel.waitFor({ state: 'visible' });
  if (!(await cancel.textContent()).includes('نهائياً')) throw new Error(`${label}: the cancel question does not say it is for good`);
  // BW-3: the way out reads «تراجع», never a second «إلغاء».
  if (!await cancel.getByRole('button', { name: 'تراجع', exact: true }).count()) throw new Error(`${label}: the cancel sheet's way out is not «تراجع»`);
  await cancel.getByRole('button', { name: 'إلغاء الإجازة', exact: true }).click();
  await cancel.locator('.standard-field__error').waitFor({ state: 'visible' });
  await cancel.getByLabel('لماذا تُلغى؟').fill('تغيّرت الخطة');
  await cancel.getByRole('button', { name: 'إلغاء الإجازة', exact: true }).click();
  await cancel.waitFor({ state: 'detached' });
  await page.locator('#my-hr-leave').getByText('ملغاة', { exact: true }).first().waitFor({ state: 'visible' });
  // BW-2: recording time from the leave list switches to the time list.
  await page.getByRole('button', { name: 'تسجيل وقت', exact: true }).click();
  sheet = page.getByRole('dialog');
  await sheet.getByRole('button', { name: 'تسجيل', exact: true }).click();
  await sheet.waitFor({ state: 'detached' });
  await page.locator('#my-hr-time').waitFor({ state: 'visible' });
  await noIndic(page, label);
  console.log(`ok ${label}: L6 order (items, counters, list, record), late item first with red edge and words, main on its action, ${basics}; counter opens its list kept in the URL after reload (F5), correction sheet with its errors then sent, «تم» asks then the item leaves, leave worked out and sent, cancel asks why («تراجع» to keep it) then shows «ملغاة»; the leave type is not kept on the device, the medical paper is asked for on screen, sending leave or time switches to its list`);
}

async function checkMyHrFailures(page, origin, width) {
  const label = `hr-my-${width}-failures`;
  await open(page, origin, width, '?fail=save');
  await page.locator('.hr-counters').waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'طلب إجازة', exact: true }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('السبب (يراه أنت والموارد البشرية فقط)').fill('سفر عائلي');
  await sheet.getByRole('button', { name: 'إرسال الطلب', exact: true }).click();
  const banner = sheet.locator('.standard-failure-banner');
  await banner.waitFor({ state: 'visible' });
  if (!(await banner.textContent()).includes('ما كتبته باقٍ هنا')) throw new Error(`${label}: the failure does not say what is safe`);
  if (await sheet.getByLabel('السبب (يراه أنت والموارد البشرية فقط)').inputValue() !== 'سفر عائلي') throw new Error(`${label}: the typed reason was lost`);
  console.log(`ok ${label}: a refused leave request shows what went wrong and keeps what was typed`);
}

/** O1: an upload that worked but whose item was refused is said so, and a retry links it without uploading again. */
async function checkUploadLink(page, origin, width) {
  const label = `hr-my-${width}-upload-link`;
  await open(page, origin, width, '?fail=link');
  await page.locator('#my-hr-items').waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'إرفاق الإثبات وإنجاز البند', exact: true }).click();
  const sheet = page.getByRole('dialog');
  await sheet.waitFor({ state: 'visible' });
  await sheet.locator('.hr-attach input[type="file"]').last().setInputFiles({ name: 'proof.pdf', mimeType: 'application/pdf', buffer: Buffer.from('sample') });
  const banner = sheet.locator('.standard-failure-banner');
  await banner.waitFor({ state: 'visible' });
  if (!(await banner.textContent()).includes('رُفع «proof.pdf» ولم يتأكد تسجيله')) throw new Error(`${label}: the failure does not say the file was uploaded`);
  // The retry swaps the banner for the progress row, then the refusal shows again in a new banner: mark this one and
  // wait for the next, so the uploads are counted only once the link call has finished.
  await banner.evaluate((element) => { element.dataset.seen = 'true'; });
  await banner.getByRole('button', { name: 'إعادة المحاولة', exact: true }).click();
  await sheet.locator('.standard-failure-banner:not([data-seen])').waitFor({ state: 'visible', timeout: 10000 });
  const uploads = await page.evaluate(() => window.hrPreviewUploads.count);
  if (uploads !== 1) throw new Error(`${label}: the retry uploaded again (${uploads} uploads)`);
  console.log(`ok ${label}: a refused link step says the file was uploaded, and the retry does not upload it again`);
}

/** UI-HR-1 / C3: a refused save at the end of a long form brings its failure into view and focus. */
async function checkFormFailure(page, origin, width) {
  const label = `hr-people-${width}-form-failure`;
  for (const query of ['hr-person=new', 'hr-person=e2&hr-mode=edit', 'hr-person=e2&hr-mode=sensitive']) {
    await open(page, origin, width, `?screen=people&fail=save&${query}`);
    await page.locator('.hr-form').waitFor({ state: 'visible' });
    if (query === 'hr-person=new') await page.getByLabel('رقم الموظف').fill('E-960');
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.locator('button[data-tone="main"]:visible').filter({ hasText: 'حفظ' }).click();
    const box = page.locator('[data-failure-in-view]');
    await box.waitFor({ state: 'visible' });
    await settle(page, label);
    const seen = await box.evaluate((e) => {
      const rect = e.getBoundingClientRect();
      return { inView: rect.top >= 0 && rect.bottom <= window.innerHeight, focused: e.contains(document.activeElement) };
    });
    if (!seen.inView || !seen.focused) throw new Error(`${label} ${query}: the failure is not in view and focused ${JSON.stringify(seen)}`);
  }
  console.log(`${'ok'} ${label}: add, edit and salary forms bring a refused save into view and focus`);
}

async function checkPeople(page, origin, width, lang) {
  const phone = width < 768;
  const label = `hr-people-${width}-${lang}`;
  const ar = lang === 'ar';
  await open(page, origin, width, `?screen=people${ar ? '' : '&lang=en'}`);
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  if (await page.locator('h1').count() !== 1) throw new Error(`${label}: expected one h1`);
  if (phone ? !await page.locator('.standard-data-list__card').count() : !await page.locator('.standard-data-list__table').count()) throw new Error(`${label}: the list is not ${phone ? 'cards' : 'a table'}`);
  // L1.1 (owner decision 2026-12-06): title with count, search, the one filter row (views with counts, chips), the list.
  const order = await page.evaluate(() => ['h1', '.standard-list-controls__search', '.standard-list-controls__filters', '.standard-data-list']
    .map((selector) => document.querySelector(selector)?.getBoundingClientRect().top ?? -1));
  if (order.some((top) => top < 0) || order.some((top, i) => i > 0 && top < order[i - 1])) throw new Error(`${label}: L1 order is wrong: ${order.join(', ')}`);
  // Five saved views with counts. On a phone P6.1 shows three in the row and the other two behind «المزيد» / More.
  if (phone) {
    const row = page.locator('.standard-list-controls__views:not(.standard-list-controls__views--sheet) .standard-list-controls__view');
    if (await row.locator(':scope:not(.standard-list-controls__view--more)').count() !== 3) throw new Error(`${label}: expected three saved views in the phone row`);
    await row.locator(':scope.standard-list-controls__view--more').click();
    const sheet = page.locator('.standard-list-controls__views--sheet .standard-list-controls__view');
    await sheet.first().waitFor({ state: 'visible' });
    if (await sheet.count() !== 2) throw new Error(`${label}: expected the other two saved views in the More sheet`);
    await page.keyboard.press('Escape');
    await sheet.first().waitFor({ state: 'detached' });
  } else if (await page.locator('.standard-list-controls__view').count() !== 5) throw new Error(`${label}: expected five saved views`);
  await noIndic(page, label);
  const basics = await checkBasics(page, label, width, 1);
  if (!ar) {
    for (const text of ['People', 'Current', 'Working', 'Linked to a sign-in']) {
      if (!(await page.locator('body').textContent()).includes(text)) throw new Error(`${label}: English is missing «${text}»`);
    }
    // The explanation moved from the line under the title to the header's ⓘ (P13.S7.1); it is checked there.
    await expectHeaderHelp(page, label, 'One record per employee. A record never creates a sign-in, and linking one grants nothing.');
    console.log(`ok ${label}: English, LTR, ${basics}`);
    return;
  }
  // A view and a search are kept in the URL; opening a record and coming back keeps them (F5).
  const working = page.locator('.standard-list-controls__view').filter({ hasText: 'على رأس العمل' });
  if (!await working.count()) await page.locator('.standard-list-controls__view--more').click();
  await page.locator('.standard-list-controls__view').filter({ hasText: 'على رأس العمل' }).click();
  await page.getByRole('searchbox', { name: 'بحث في الموظفين', exact: true }).fill('فهد');
  await page.waitForFunction(() => new URLSearchParams(window.location.search).get('people-q') === 'فهد');
  await page.getByRole('button', { name: 'فتح فهد تجريبي', exact: true }).first().click();
  await page.getByRole('heading', { level: 1, name: 'فهد تجريبي' }).waitFor({ state: 'visible' });
  if (await page.locator('h1').count() !== 1) throw new Error(`${label}: the record has more than one h1`);
  if (await page.locator('a[href^="tel:"]').first().getAttribute('href') !== 'tel:+966550000101') throw new Error(`${label}: the mobile is not a call link`);
  if (!/^05\d \d{3} \d{4}$/.test((await page.locator('a[href^="tel:"]').first().textContent()).trim())) throw new Error(`${label}: the mobile does not read 050 000 1234`);
  if (!await page.evaluate(() => document.activeElement?.tagName === 'H1')) throw new Error(`${label}: the record's title does not take focus (C2)`);
  // UI-HR-3: the history says the action, then what changed after a colon.
  if (!(await page.locator('.hr-history__item').first().textContent()).includes('تغيّرت البيانات الحساسة: الراتب الأساسي')) throw new Error(`${label}: the history action and fields run together`);
  await checkBasics(page, `${label}-record`, width, 1);
  // C1: the browser's back returns to the list with its view and search, focus on the row opened (C2); then forward.
  await page.goBack();
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  if (await page.getByRole('searchbox', { name: 'بحث في الموظفين', exact: true }).inputValue() !== 'فهد') throw new Error(`${label}: system back lost the search`);
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'فتح فهد تجريبي');
  await page.goForward();
  await page.getByRole('heading', { level: 1, name: 'فهد تجريبي' }).waitFor({ state: 'visible' });

  // Removing a paper asks why and says what happens.
  const papers = page.locator('#hr-person-papers .hr-card');
  const paperCount = await papers.count();
  await papers.first().getByRole('button', { name: 'إزالة', exact: true }).click();
  const remove = page.getByRole('dialog');
  await remove.waitFor({ state: 'visible' });
  await remove.getByLabel('سبب الإزالة').fill('نسخة قديمة');
  await remove.getByRole('button', { name: 'إزالة المستند', exact: true }).click();
  await remove.waitFor({ state: 'detached' });
  await page.waitForFunction((n) => document.querySelectorAll('#hr-person-papers .hr-card').length === n - 1, paperCount);

  // Recording leaving opens the checklist and the status follows.
  await page.getByRole('button', { name: 'تسجيل مغادرة', exact: true }).click();
  const leaving = page.getByRole('dialog');
  await leaving.waitFor({ state: 'visible' });
  await checkBasics(page, `${label}-leaving`, width, 2);
  await leaving.getByRole('button', { name: 'فتح القائمة', exact: true }).click();
  await leaving.waitFor({ state: 'detached' });
  await page.locator('.hr-chips').getByText('قيد المغادرة', { exact: true }).waitFor({ state: 'visible' });

  // Editing is its own view; the save shows «تم الحفظ», then the record comes back.
  await page.getByRole('button', { name: 'تعديل', exact: true }).click();
  await page.getByRole('heading', { level: 1, name: 'تعديل' }).waitFor({ state: 'visible' });
  await checkBasics(page, `${label}-edit`, width, 1);
  await page.getByLabel('المسمى الوظيفي').fill('مهندس موقع أول');
  await page.getByRole('button', { name: 'حفظ', exact: true }).click();
  await page.locator('button[data-result="saved"]').first().waitFor({ state: 'attached' });
  await page.getByRole('heading', { level: 1, name: 'فهد تجريبي' }).waitFor({ state: 'visible', timeout: 10000 });

  // Back to the list keeps the view and the search.
  if (phone) await page.getByRole('button', { name: 'الموظفون', exact: true }).click();
  else await page.locator('.standard-page-top__breadcrumb').getByRole('link', { name: 'الموظفون', exact: true }).click();
  // Fahad is now leaving, so the «على رأس العمل» view searched for him is empty: the list says so and offers to clear.
  await page.locator('.standard-list-controls__empty').waitFor({ state: 'visible' });
  if (await page.getByRole('searchbox', { name: 'بحث في الموظفين', exact: true }).inputValue() !== 'فهد') throw new Error(`${label}: back lost the search`);
  if (await page.locator('.standard-list-controls__view[aria-pressed="true"]').textContent().then((t) => !t.includes('على رأس العمل'))) throw new Error(`${label}: back lost the view`);

  // Adding: the number is asked for, then the new record opens.
  await page.getByRole('button', { name: 'مسح البحث', exact: true }).click();
  await page.locator('button[data-tone="main"]:visible').filter({ hasText: 'إضافة موظف' }).click();
  await page.getByRole('heading', { level: 1, name: 'إضافة موظف' }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'حفظ', exact: true }).click();
  await page.locator('.standard-field__error').first().waitFor({ state: 'visible' });
  await page.getByLabel('رقم الموظف').fill('E-950');
  await page.getByLabel('الاسم بالعربية').fill('موظف جديد تجريبي');
  await page.getByRole('button', { name: 'حفظ', exact: true }).click();
  await page.getByRole('heading', { level: 1, name: 'موظف جديد تجريبي' }).waitFor({ state: 'visible', timeout: 10000 });
  await noIndic(page, label);
  console.log(`ok ${label}: L1 order, five saved views with counts, ${phone ? 'cards' : 'table'}, ${basics}; view and search in the URL and kept by back (F5), record with a 050 000 1234 call link, paper removed after its reason, leaving recorded, edit saved with «تم الحفظ», add asks for the number then opens the new record; system back returns to the list with its search and focus on the row (C1, C2), the record's title takes focus, history reads «action: fields»`);
}

async function checkPeopleRoles(page, origin, width) {
  const label = `hr-people-${width}-roles`;
  await open(page, origin, width, '?screen=people&role=employee');
  await page.locator('.standard-data-list').waitFor({ state: 'visible' });
  if (await page.getByRole('button', { name: 'إضافة موظف', exact: true }).count()) throw new Error(`${label}: an employee sees «إضافة موظف»`);
  if (await page.getByRole('button', { name: /^فتح / }).count() !== 1) throw new Error(`${label}: an employee sees more than themself`);
  await page.getByRole('button', { name: 'فتح فهد تجريبي', exact: true }).click();
  await page.getByRole('heading', { level: 1, name: 'فهد تجريبي' }).waitFor({ state: 'visible' });
  for (const name of ['تعديل', 'الراتب والبنك والهوية', 'تسجيل مغادرة', 'إضافة مستند']) {
    if (await page.getByRole('button', { name, exact: true }).count()) throw new Error(`${label}: an employee sees «${name}»`);
  }
  if ((await page.locator('body').textContent()).includes('الراتب الأساسي')) throw new Error(`${label}: an employee sees the salary`);
  await checkBasics(page, `${label}-record`, width, 0);
  console.log(`ok ${label}: an employee sees only themself, no add, edit, salary, leaving or papers`);
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED HR rendered checks: no installed Chromium or Edge browser found';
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
    // Reduced motion, the optional CPU throttle (DESIGN_CPU_THROTTLE), and checkBasics waits until nothing moves.
    const { page } = await openSteadyPage(browser);
    const outside = [];
    page.on('request', (request) => {
      const target = new URL(request.url());
      if (!['http:', 'https:'].includes(target.protocol)) return;
      if (target.origin !== server.origin || target.pathname.startsWith('/api/') || target.pathname.startsWith('/rest/')) outside.push(request.url());
    });
    const widths = process.env.DESIGN_WIDTHS ? process.env.DESIGN_WIDTHS.split(',').map(Number) : [390, 1366];
    for (const width of widths) {
      for (const lang of ['ar', 'en']) await checkMyHr(page, server.origin, width, lang);
      await checkMyHrFailures(page, server.origin, width);
      await checkUploadLink(page, server.origin, width);
      await checkFormFailure(page, server.origin, width);
      for (const lang of ['ar', 'en']) await checkPeople(page, server.origin, width, lang);
      await checkPeopleRoles(page, server.origin, width);
      for (const screen of ['my', 'people']) for (const status of Object.keys(STATES[screen])) await checkStatus(page, server.origin, width, screen, status);
    }
    if (outside.length) throw new Error(`requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
    console.log('ok hr preview: no request to another origin, /api or /rest');
    console.log('HR rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(`FAIL HR rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
