#!/usr/bin/env node
/*
 * Rendered check for Sales V1 S2 on sample data only: the official sign-up readiness card (Settings → WhatsApp →
 * Official lines) and Broadcasts with the Meta spend card (route 3: the client's card pays Meta). Starts its own Vite
 * on a free 127.0.0.1 port, opens whatsapp-official-s2-preview.html at 360×800, 390×844 and 1366×900 in Arabic and
 * English, and checks: no sideways scroll, tap sizes (44 on a phone, 40 on a computer), contrast and text size, no
 * browser dropdown or date box, Latin digits, no request to another origin, and the flows (what remains is counted
 * while the list of checks is closed, the list opens on its button, missing settings are named and wrap, a failed check offers a retry, the Meta link opens in a new tab with
 * noopener, no wallet wording, marketing first and free replies apart, setting names that break only at underscores with a copy button, and a failed count with a retry). Exits 1 on failure.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { freePort, openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const PREVIEW = '/whatsapp-official-s2-preview.html';
const SOURCE = '/src/dev/whatsappOfficialS2Preview.tsx';
const WIDTHS = [360, 390, 1366];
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
  throw new Error('Vite did not serve the S2 preview within 30 seconds');
}

async function open(page, origin, width, query) {
  await page.setViewportSize({ width, height: isPhone(width) ? (width === 360 ? 800 : 844) : 900 });
  await page.goto(`${origin}${PREVIEW}?${query}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
}

/** Tap sizes, no sideways scroll, contrast and size, no browser boxes, Latin digits. */
async function checkBasics(page, label, width) {
  await settle(page, label);
  const phone = isPhone(width);
  const controls = await page.locator('main button, main a[href]').evaluateAll((elements) => elements.flatMap((element) => {
    const rect = element.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return [];
    return [{ label: element.textContent?.trim().slice(0, 40) || element.tagName, width: rect.width, height: rect.height }];
  }));
  const small = controls.filter((c) => c.width < (phone ? 44 : 0) || c.height < (phone ? 44 : 40));
  if (small.length) throw new Error(`${label}: tap-size ${small.slice(0, 6).map((c) => `${c.label} ${Math.round(c.width)}x${Math.round(c.height)}`).join(', ')}`);
  const overflow = await page.evaluate(() => ({ page: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), viewport: window.innerWidth }));
  if (overflow.page > overflow.viewport) throw new Error(`${label}: no-sideways-scroll ${overflow.page} > ${overflow.viewport}`);
  const contrast = await page.evaluate(() => {
    const parse = (value) => { const n = value.match(/[\d.]+/g)?.map(Number) || []; return { r: n[0] || 0, g: n[1] || 0, b: n[2] || 0, a: n.length > 3 ? n[3] : 1 }; };
    const over = (f, b) => ({ r: f.r * f.a + b.r * (1 - f.a), g: f.g * f.a + b.g * (1 - f.a), b: f.b * f.a + b.b * (1 - f.a), a: 1 });
    const lum = ({ r, g, b }) => { const c = (v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b); };
    const failures = [];
    let checked = 0;
    const main = document.querySelector('main');
    const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.nodeValue?.trim();
      const element = node.parentElement;
      if (!text || !element || element.closest('.sr-only, .standard-post__drawn [aria-hidden="true"]')) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const style = getComputedStyle(element);
      if (style.visibility === 'hidden') continue;
      let background = { r: 255, g: 255, b: 255, a: 1 };
      const layers = [];
      for (let e = element; e; e = e.parentElement) layers.push(parse(getComputedStyle(e).backgroundColor));
      for (const layer of layers.reverse()) if (layer.a > 0) background = over(layer, background);
      let opacity = 1;
      for (let e = element; e; e = e.parentElement) opacity *= Number(getComputedStyle(e).opacity);
      const fg = parse(style.color); fg.a *= opacity;
      const a = lum(over(fg, background)); const b = lum(background);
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
  if (await page.locator('select, input[type="date"], input[type="datetime-local"], input[type="time"]').count()) throw new Error(`${label}: a browser dropdown or date box is on the screen`);
  if (/[٠-٩۰-۹]/.test(await page.locator('main').textContent())) throw new Error(`${label}: Arabic-Indic digits on screen`);
  return `tap-size (${controls.length}), no-sideways-scroll (${overflow.page}/${overflow.viewport}), contrast (${contrast.checked})`;
}

/** The card is one compact row (P13.S7.3): its list of checks starts closed and opens on «The checks». */
async function openChecks(page, label, ar) {
  const toggle = page.getByRole('button', { name: ar ? 'البنود' : 'The checks', exact: true });
  await toggle.waitFor({ state: 'visible' });
  if (await toggle.getAttribute('aria-expanded') !== 'false' || await page.locator('.readiness-item').count()) throw new Error(`${label}: the list of checks does not start closed`);
  await toggle.click();
  await page.locator('.readiness-item').first().waitFor({ state: 'visible' });
  if (await page.getByRole('button', { name: ar ? 'إخفاء' : 'Hide', exact: true }).getAttribute('aria-expanded') !== 'true') throw new Error(`${label}: the open list is not announced as open`);
}

async function checkReadiness(page, origin, width, lang) {
  const ar = lang === 'ar';
  const label = `s2-readiness-${width}-${lang}`;
  await open(page, origin, width, `lang=${lang}&state=waiting`);
  const remaining = ar ? 'بقي بندان قبل تفعيل التسجيل.' : '2 items remain before sign-up can be switched on.';
  // What remains is told while the list is still closed (P13.S7.4).
  await page.getByText(remaining).waitFor({ state: 'visible' });
  await checkBasics(page, `${label}-closed`, width);
  await openChecks(page, label, ar);
  const words = await page.locator('main').textContent();
  if (!words.includes(remaining)) throw new Error(`${label}: the summary does not count what remains`);
  if (await page.locator('.readiness-item').count() !== 6) throw new Error(`${label}: expected six readiness items`);
  for (const name of ['APP_WHATSAPP_LINE_SERVICE_KEY', 'VITE_WA_CLOUD_CONFIG_ID', 'APP_WHATSAPP_CONTROL_URL']) {
    if (!words.includes(name)) throw new Error(`${label}: the missing setting ${name} is not named`);
  }
  // The exchange row waiting on those settings does not repeat them.
  const exchange = page.locator('.readiness-item').nth(2);
  if (await exchange.locator('.readiness-name').count()) throw new Error(`${label}: the exchange row repeats setting names`);
  // A setting name breaks only after an underscore, and has its own copy button.
  const names = page.locator('.readiness-name');
  if (await names.count() !== 3) throw new Error(`${label}: expected three named settings, found ${await names.count()}`);
  const wrapping = await names.first().locator('bdi').evaluate((el) => getComputedStyle(el).overflowWrap);
  if (wrapping !== 'normal') throw new Error(`${label}: setting names may break mid-word (${wrapping})`);
  if (await page.getByRole('button', { name: ar ? 'نسخ اسم الإعداد APP_WHATSAPP_LINE_SERVICE_KEY' : 'Copy the setting name APP_WHATSAPP_LINE_SERVICE_KEY' }).count() !== 1) throw new Error(`${label}: no copy button for a setting name`);
  if (/هذا النشر|this deployment/i.test(words)) throw new Error(`${label}: says «this deployment» instead of where to enter settings`);
  // A long setting name wraps inside its card instead of running off a narrow phone.
  const spill = await page.locator('.readiness-item li').evaluateAll((items) => items.filter((item) => {
    const card = item.closest('.readiness-item').getBoundingClientRect();
    const rect = item.getBoundingClientRect();
    return rect.left < card.left - 1 || rect.right > card.right + 1;
  }).length);
  if (spill) throw new Error(`${label}: ${spill} setting names run outside their card`);
  const basics = await checkBasics(page, label, width);

  await open(page, origin, width, `lang=${lang}&state=ready`);
  const ready = ar ? 'كل شيء جاهز. يمكن تفعيل التسجيل بعد موافقة ميتا.' : 'Everything is in place. Sign-up can be switched on once Meta approves.';
  await page.getByText(ready).waitFor({ state: 'visible' });
  await openChecks(page, `${label}-ready`, ar);
  await checkBasics(page, `${label}-ready`, width);

  await open(page, origin, width, `lang=${lang}&state=failed`);
  const failed = ar ? 'تعذّر الفحص. لم يتغيّر شيء. أعد المحاولة.' : 'The check could not run. Nothing was changed. Try again.';
  await page.getByText(failed).waitFor({ state: 'visible' });
  if (await page.getByRole('button', { name: ar ? 'إعادة المحاولة' : 'Try again' }).count() !== 1) throw new Error(`${label}: the failed check offers no retry`);
  await checkBasics(page, `${label}-failed`, width);
  return basics;
}

async function checkBroadcasts(page, origin, width, lang) {
  const ar = lang === 'ar';
  const label = `s2-broadcasts-${width}-${lang}`;
  await open(page, origin, width, `lang=${lang}&screen=broadcasts`);
  const paid = ar ? 'الرسائل المدفوعة لدى ميتا ·' : 'Paid messages at Meta ·';
  await page.getByText(paid).first().waitFor({ state: 'visible' });
  // P13.S3 key-figure boxes: marketing first, then utility, authentication and all paid, with where the cost is.
  const boxes = page.locator('.standard-key-figure');
  await boxes.first().waitFor({ state: 'visible' });
  const figures = await boxes.evaluateAll((items) => items.map((item) => [item.querySelector('.standard-key-figure__label')?.textContent?.trim(), item.querySelector('.standard-key-figure__value')?.textContent?.trim()]));
  const expected = ar ? [['تسويقية', '212'], ['خدمية', '41'], ['تحقق', '0'], ['كل المدفوعة', '253']] : [['Marketing', '212'], ['Utility', '41'], ['Authentication', '0'], ['All paid', '253']];
  if (JSON.stringify(figures) !== JSON.stringify(expected)) throw new Error(`${label}: the paid-message boxes are ${JSON.stringify(figures)}`);
  const tall = await boxes.evaluateAll((items) => items.filter((item) => item.getBoundingClientRect().height > 89).length);
  if (tall) throw new Error(`${label}: ${tall} key-figure boxes are taller than 88 px`);
  const words = await page.locator('main').textContent();
  if (!words.includes(ar ? 'التكلفة لدى ميتا' : 'Cost at Meta')) throw new Error(`${label}: the boxes do not say where the cost is`);
  if (!words.includes(ar ? 'مجانية لا تُحسب (ردود العملاء ورسائل الخدمة): 380' : 'Free, not charged (customer replies and service messages): 380')) throw new Error(`${label}: free replies are not kept apart`);
  if (/(wallet|محفظ)/i.test(words)) throw new Error(`${label}: wallet wording on a route-3 screen`);
  // Route 3 in words, behind the card's ⓘ (P13.S7.1).
  await page.getByRole('button', { name: ar ? /^شرح الرسائل المدفوعة/ : /^About Paid messages/ }).click();
  await page.getByText(ar ? 'لا تحجز وصل أي مبلغ' : 'Wassel holds no amount').first().waitFor({ state: 'visible' });
  await page.keyboard.press('Escape');
  const link = page.locator('a.spend-meta-link');
  if (await link.count() !== 1) throw new Error(`${label}: expected one Meta billing link`);
  const attributes = await link.evaluate((a) => ({ href: a.getAttribute('href'), target: a.target, rel: a.rel }));
  if (!attributes.href.startsWith('https://business.facebook.com/billing_hub/payment_settings/?asset_id=') || attributes.target !== '_blank' || !/noopener/.test(attributes.rel)) {
    throw new Error(`${label}: the Meta link is ${JSON.stringify(attributes)}`);
  }
  const basics = await checkBasics(page, label, width);

  // Results per recipient: the shares of those reached, the groups as chips, each row's state and the reason it failed.
  await page.getByRole('button', { name: ar ? 'النتائج' : 'Results', exact: true }).first().click();
  const sheet = page.getByRole('dialog');
  await sheet.waitFor({ state: 'visible' });
  const resultBoxes = sheet.locator('.standard-key-figure');
  await resultBoxes.first().waitFor({ state: 'visible' });
  const shares = await resultBoxes.evaluateAll((items) => items.map((item) => item.querySelector('.standard-key-figure__value')?.textContent?.trim()));
  if (JSON.stringify(shares) !== JSON.stringify(['97%', '70%', '20%', '6'])) throw new Error(`${label}: the result boxes are ${JSON.stringify(shares)}`);
  const sheetWords = await sheet.textContent();
  for (const part of ar ? ['الوصول', 'القراءة', 'الرد', 'لم تصل', '197 من 204 أُرسلت', 'ردّ 41 بعد وصولها', 'لم تُرسل'] : ['Delivered', 'Read', 'Replied', 'Not delivered', '197 of 204 sent', '41 wrote after it reached them', 'Not sent']) {
    if (!sheetWords.includes(part)) throw new Error(`${label}: the results do not say «${part}»`);
  }
  if (/[٠-٩]/.test(sheetWords)) throw new Error(`${label}: Arabic-Indic digits in the results`);
  // The boxes are the filters; the chips hold only the other groups (three here, all in the row).
  if (await sheet.getByRole('button', { name: ar ? 'المزيد' : 'More', exact: true }).count()) throw new Error(`${label}: three result groups fold into «المزيد»`);
  const failedBox = sheet.locator('.standard-key-figure').filter({ hasText: ar ? 'لم تصل' : 'Not delivered' });
  await failedBox.click();
  if (await failedBox.getAttribute('aria-pressed') !== 'true') throw new Error(`${label}: the «not delivered» box does not show it is the filter`);
  await sheet.getByText(ar ? 'لم ترسلها ميتا كي لا تكثر الرسائل التسويقية' : 'Meta held back this marketing message', { exact: false }).first().waitFor({ state: 'visible' });
  await sheet.getByRole('searchbox').fill('Maria');
  await sheet.getByText('Maria Santos', { exact: false }).first().waitFor({ state: 'visible' });
  const sideways = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) > window.innerWidth);
  if (sideways) throw new Error(`${label}: the results sheet scrolls sideways`);
  const small = await sheet.locator('button, a[href]').evaluateAll((elements, phone) => elements.flatMap((element) => {
    const rect = element.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return [];
    return rect.height < (phone ? 44 : 40) || rect.width < (phone ? 44 : 0) ? [`${element.textContent?.trim().slice(0, 30)} ${Math.round(rect.width)}x${Math.round(rect.height)}`] : [];
  }), isPhone(width));
  if (small.length) throw new Error(`${label}: small controls in the results: ${small.slice(0, 4).join(', ')}`);
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'hidden' });

  // Sending again: the sheet's main button opens a new draft for those not reached for a reason that can pass.
  await page.getByRole('button', { name: ar ? 'النتائج' : 'Results', exact: true }).first().click();
  await sheet.waitFor({ state: 'visible' });
  const again = sheet.getByRole('button', { name: ar ? /^إعادة الإرسال لمن لم تصلهم \(\d+\)$/ : /^Send again to \d+ not reached$/ });
  await again.waitFor({ state: 'visible' });
  await again.click();
  await sheet.waitFor({ state: 'hidden' });
  await page.getByText(ar ? 'مسودة جديدة لمن لم تصلهم، لم تُحفظ بعد. راجع التكلفة لجدولتها.' : 'A new draft for those not reached, not saved yet. Review the cost to schedule it.').waitFor({ state: 'visible' });
  if (await page.locator('.broadcasts-form input').first().inputValue() !== (ar ? 'إعادة إرسال: دعوة المعرض' : 'دعوة المعرض, sent again')) throw new Error(`${label}: sending again did not open a named draft`);
  await page.getByText(ar ? 'من لم تصلهم «دعوة المعرض» لسبب مؤقت' : 'Those "دعوة المعرض" did not reach for a reason that can pass', { exact: false }).waitFor({ state: 'visible' });
  if (await page.locator('.broadcasts-form').getByText(ar ? 'فقط من كتب خلال (أيام)' : 'Only customers who wrote within (days)').count()) throw new Error(`${label}: a resend still offers the days filter`);
  // Who asked to stop is already said in the line above; the count of every stop in the company would mislead here.
  if (await page.locator('.broadcasts-reach__out').count()) throw new Error(`${label}: a resend shows the company's stop count`);
  await checkBasics(page, `${label}-resend`, width);
  await page.getByRole('button', { name: ar ? 'إغلاق' : 'Close', exact: true }).click();

  // A scheduled broadcast goes back to drafts from its menu and opens for editing.
  await page.getByRole('button', { name: ar ? 'إجراءات أخرى لـ إطلاق المرحلة الثانية' : 'More actions for إطلاق المرحلة الثانية' }).click();
  await page.getByRole('menuitem', { name: ar ? 'إعادة إلى المسودات' : 'Back to drafts' }).click();
  await page.getByText(ar ? 'عادت إلى المسودات. عدّلها ثم راجع التكلفة وجدولها من جديد.' : 'Back in drafts. Edit it, then review the cost and schedule it again.').waitFor({ state: 'visible' });
  if (await page.locator('.broadcasts-form input').first().inputValue() !== 'إطلاق المرحلة الثانية') throw new Error(`${label}: the broadcast did not open for editing`);
  await page.getByRole('button', { name: ar ? 'إغلاق' : 'Close', exact: true }).click();

  // New broadcast: the line's templates as cards (name, language, category, text); only approved ones can be picked.
  await page.getByRole('button', { name: ar ? 'رسالة جماعية جديدة' : 'New broadcast' }).click();
  const cards = page.locator('button.broadcasts-template');
  await cards.first().waitFor({ state: 'visible' });
  if (await cards.count() !== 4) throw new Error(`${label}: expected four template cards, found ${await cards.count()}`);
  const enabled = await cards.evaluateAll((items) => items.map((item) => !item.disabled));
  if (JSON.stringify(enabled) !== '[true,true,false,false]') throw new Error(`${label}: approved templates are not the only ones to pick (${JSON.stringify(enabled)})`);
  const first = await cards.first().textContent();
  for (const part of ['open_house_invite', ar ? 'العربية' : 'Arabic', ar ? 'تسويقية' : 'Marketing', 'يسعدنا دعوتك']) {
    if (!first.includes(part)) throw new Error(`${label}: the first template card does not show «${part}»`);
  }
  await cards.nth(1).click();
  if (await cards.nth(1).getAttribute('aria-checked') !== 'true') throw new Error(`${label}: picking a template does not mark it`);
  if (await page.locator('.broadcasts-form input').count() < 3) throw new Error(`${label}: the template values do not appear`);
  await checkBasics(page, `${label}-new`, width);

  await open(page, origin, width, `lang=${lang}&screen=broadcasts&results=failed`);
  await page.getByRole('button', { name: ar ? 'النتائج' : 'Results', exact: true }).first().click();
  await page.getByText(ar ? 'تعذّر تحميل النتائج. لم يتغيّر شيء. أعد المحاولة.' : 'The results could not be loaded. Nothing changed. Try again.').waitFor({ state: 'visible' });
  if (await page.getByRole('dialog').getByRole('button', { name: ar ? 'إعادة المحاولة' : 'Try again' }).count() !== 1) throw new Error(`${label}: failed results offer no retry`);

  // A phone with four groups folds one into «المزيد»: it opens as a layer of the results sheet, and a group picked
  // there filters the list and brings the sheet back.
  if (isPhone(width)) {
    await open(page, origin, width, `lang=${lang}&screen=broadcasts&results=sending`);
    await page.getByRole('button', { name: ar ? 'النتائج' : 'Results', exact: true }).first().click();
    const results = page.getByRole('dialog');
    const moreGroups = results.getByRole('button', { name: ar ? 'المزيد' : 'More', exact: true });
    await moreGroups.waitFor({ state: 'visible' });
    await moreGroups.click();
    await results.getByRole('heading', { name: ar ? 'العروض الأخرى' : 'Other views' }).waitFor({ state: 'visible' });
    await checkBasics(page, `${label}-results-more`, width);
    await results.locator('[data-view-key]:visible').last().click();
    await results.getByRole('heading', { name: ar ? 'نتائج: دعوة المعرض' : 'Results: دعوة المعرض' }).waitFor({ state: 'visible' });
    if (await results.locator('[data-view-key][aria-pressed="true"]').count() !== 1) throw new Error(`${label}: the group picked in «المزيد» is not the filter`);
  }

  // Without the resend key the sheet offers no sending again.
  await open(page, origin, width, `lang=${lang}&screen=broadcasts&resend=off`);
  await page.getByRole('button', { name: ar ? 'النتائج' : 'Results', exact: true }).first().click();
  await page.getByRole('dialog').locator('.standard-key-figure').first().waitFor({ state: 'visible' });
  if (await page.getByRole('dialog').getByRole('button', { name: ar ? /إعادة الإرسال/ : /Send again/ }).count()) throw new Error(`${label}: sending again shows without its key`);

  await open(page, origin, width, `lang=${lang}&screen=broadcasts&spend=failed`);
  const told = ar ? 'تعذّر تحميل رسائل هذا الشهر. لم يتغيّر شيء. أعد المحاولة.' : 'This month’s messages could not be loaded. Nothing changed. Try again.';
  await page.getByText(told).waitFor({ state: 'visible' });
  if (await page.locator('a.spend-meta-link').count() !== 1) throw new Error(`${label}: the Meta link is gone when counts fail`);
  await checkBasics(page, `${label}-spend-failed`, width);
  return basics;
}

const executablePath = browserExecutable();
if (!executablePath) {
  console.error('FAIL s2 rendered check: no Chromium-family browser found (set DESIGN_BROWSER_EXE)');
  process.exit(1);
}
let server = null;
let browser = null;
let failed = false;
try {
  server = await startServer();
  browser = await chromium.launch({ executablePath, headless: true });
  for (const width of WIDTHS) {
    for (const lang of ['ar', 'en']) {
      const { context, page } = await openSteadyPage(browser, { viewport: { width, height: 900 } });
      const outside = [];
      page.on('request', (request) => {
        const url = new URL(request.url());
        if (url.origin !== server.origin && !url.protocol.startsWith('data') && !url.protocol.startsWith('blob')) outside.push(url.href);
      });
      try {
        console.log(`PASS ${width}-${lang} readiness: ${await checkReadiness(page, server.origin, width, lang)}`);
        console.log(`PASS ${width}-${lang} broadcasts: ${await checkBroadcasts(page, server.origin, width, lang)}`);
        if (outside.length) throw new Error(`${width}-${lang}: requests left the preview: ${[...new Set(outside)].slice(0, 3).join(', ')}`);
      } catch (error) {
        failed = true;
        console.error(`FAIL ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        await context.close();
      }
    }
  }
} catch (error) {
  failed = true;
  console.error(`FAIL s2 rendered check: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  await browser?.close();
  server?.child.kill('SIGTERM');
}
process.exit(failed ? 1 : 0);
