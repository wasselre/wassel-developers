#!/usr/bin/env node
/*
 * Rendered check for Settings → Online payments → Card payments (dispute evidence), on sample data only. Starts its own
 * Vite on a free port bound to 127.0.0.1, opens design-standard-payment-disputes-preview.html at 390 and 1366 wide in
 * Arabic and English, and checks: one h1 and the direction; at most one main button that can be pressed; tap sizes (44 on
 * a phone, 40 on a computer); no sideways scroll; contrast and text size; no cut-off text; no browser dropdown or date box;
 * Latin digits; no provider name or fee, no code and no whole personal detail on screen; money with the riyal unit; and the
 * states and flows: the mixed list (four key figures that filter, the payment that misses most first, its missing items
 * named in their own column), the evidence checklist pop-up, "Add proof of delivery" in the middle of the page (a text file
 * refused, an empty save refused, a PNG and a note saved with the receipt on the button and the row no longer missing its
 * proof), "Download dispute pack" (the file handed over and the line saying what it misses), a refused pack with its retry,
 * view only (both actions greyed with their reason), all complete, empty with its one main button, failed, no access and
 * loading. No request leaves the page. Exits 1 on failure.
 *
 * With PAYMENT_DISPUTES_SHOTS=<folder> it also saves a picture of the mixed list at each width and language.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { freePort, openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const PREVIEW = '/design-standard-payment-disputes-preview.html';
const SOURCE = '/src/dev/screens/payment-disputes/preview.tsx';
const WIDTHS = (process.env.PAYMENT_DISPUTES_WIDTHS || '390,1366').split(',').map(Number);
const LANGS = (process.env.PAYMENT_DISPUTES_LANGS || 'ar,en').split(',');
const SHOTS = process.env.PAYMENT_DISPUTES_SHOTS || '';
const isPhone = (width) => width < 768;
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');

function browserExecutable() {
  const configured = process.env.DESIGN_BROWSER_EXE || process.env.REVIEW_BROWSER_EXE;
  if (configured) return configured;
  return [chromium.executablePath(), '/Applications/Chromium.app/Contents/MacOS/Chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/chromium', '/usr/bin/google-chrome'].find((c) => c && existsSync(c)) || null;
}

async function servesPreview(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
    return response.ok && (await response.text()).includes(SOURCE);
  } catch { return false; }
}

async function startServer() {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    { cwd: root, stdio: 'ignore', env: { ...process.env, FORCE_COLOR: '0' } });
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Vite exited with code ${child.exitCode}`);
    if (await servesPreview(`${origin}${PREVIEW}`)) return { child, origin };
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  child.kill('SIGTERM');
  throw new Error('Vite did not serve the card payments preview within 30 seconds');
}

async function open(page, origin, width, lang, query = '') {
  await page.setViewportSize({ width, height: isPhone(width) ? 844 : 900 });
  const q = new URLSearchParams(query);
  if (lang === 'en') q.set('lang', 'en');
  await page.goto(`${origin}${PREVIEW}${q.size ? `?${q}` : ''}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
}

const W = {
  ar: { h1: 'المدفوعات بالبطاقة', all: 'الكل', missing: 'ينقصها إثبات', complete: 'مكتملة', addProof: 'إضافة إثبات التسليم', pack: 'تنزيل ملف الاعتراض',
    eightMissing: 'ينقص 8 بنود', firstMissing: 'رقم البطاقة المخفي', refused: 'يُقبل ملف', needSomething: 'اكتب ملاحظة أو أرفق ملفاً',
    note: 'ملاحظة', save: 'حفظ الإثبات', saved: 'تم الحفظ', downloaded: 'نزّلنا ملف الاعتراض', packFailed: 'لم يكتمل الطلب', retry: 'إعادة المحاولة',
    viewOnly: 'يمنحها مدير الإعدادات التقنية', search: 'ابحث في المدفوعات', year: '2026', card: '•••• 0010', reread: 'قراءة الدفعة مرة أخرى', rereadDone: 'قرأنا الدفعة مرة أخرى', rereadFailed: 'لم نصل إلى مزود الدفع', empty: 'لا توجد دفعات بالبطاقة بعد', openPlan: 'فتح الباقة والاستخدام', failed: 'تعذّر تحميل المدفوعات',
    noAccess: 'هذه الصفحة لمن يملك', checklist: 'إثباتات الدفعة', kept: 'موجود', absent: 'ناقص', amount: '1,150.00' },
  en: { h1: 'Card payments', all: 'All', missing: 'Evidence missing', complete: 'Complete', addProof: 'Add proof of delivery', pack: 'Download dispute pack',
    eightMissing: '8 items missing', firstMissing: 'Masked card number', refused: 'Only a PDF', needSomething: 'Write a note or attach a file',
    note: 'Note', save: 'Save proof', saved: 'Saved', downloaded: 'Dispute pack downloaded', packFailed: 'The request did not complete', retry: 'Try again',
    viewOnly: 'The technical settings admin grants it', search: 'Search the payments', year: '2026', card: '•••• 0010', reread: 'Read the payment again', rereadDone: 'We read the payment again', rereadFailed: 'We could not reach the payment provider', empty: 'There are no card payments yet', openPlan: 'Open Plan and usage', failed: 'could not be loaded',
    noAccess: 'This page is for people', checklist: 'Evidence:', kept: 'Kept', absent: 'Missing', amount: '1,150.00' },
};

async function checkBasics(page, label, width) {
  await settle(page, label);
  const phone = isPhone(width);
  // A pop-up may have its own one main button (P1.2): while one is open, count inside it.
  const scope = (await page.getByRole('dialog').count()) ? page.getByRole('dialog') : page.locator('body');
  const mains = await scope.locator('button[data-tone="main"]:visible:not([disabled])').count();
  if (mains > 1) throw new Error(`${label}: ${mains} main buttons can be pressed (P1.2)`);
  const controls = await page.locator('button, a[href], label.standard-file-input').evaluateAll((elements) => elements.flatMap((element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    if (style.display === 'none' || style.visibility === 'hidden' || rect.width === 0 || rect.height === 0) return [];
    if (element.closest('.standard-page-top__breadcrumb')) return [];
    return [{ label: element.getAttribute('aria-label') || element.textContent?.trim().slice(0, 40) || element.tagName, width: rect.width, height: rect.height }];
  }));
  const small = controls.filter((c) => c.width < (phone ? 44 : 0) || c.height < (phone ? 44 : 40));
  if (small.length) throw new Error(`${label}: tap-size ${small.slice(0, 6).map((c) => `${c.label} ${Math.round(c.width)}x${Math.round(c.height)}`).join(', ')}`);
  const overflow = await page.evaluate(() => ({ page: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), viewport: window.innerWidth }));
  if (overflow.page > overflow.viewport) throw new Error(`${label}: no-sideways-scroll ${overflow.page} > ${overflow.viewport}`);
  const contrast = await page.evaluate(() => {
    const parse = (v) => { const n = v.match(/[\d.]+/g)?.map(Number) || []; return { r: n[0] || 0, g: n[1] || 0, b: n[2] || 0, a: n.length > 3 ? n[3] : 1 }; };
    const over = (f, b) => ({ r: f.r * f.a + b.r * (1 - f.a), g: f.g * f.a + b.g * (1 - f.a), b: f.b * f.a + b.b * (1 - f.a), a: 1 });
    const lum = ({ r, g, b }) => { const c = (v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b); };
    const visible = (el) => { for (let e = el; e; e = e.parentElement) { const s = getComputedStyle(e); if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false; } return true; };
    const bg = (el) => { const layers = []; for (let e = el; e; e = e.parentElement) layers.push(parse(getComputedStyle(e).backgroundColor)); let b = { r: 255, g: 255, b: 255, a: 1 }; for (const l of layers.reverse()) if (l.a > 0) b = over(l, b); return b; };
    const failures = []; let checked = 0;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.nodeValue?.trim(); const el = node.parentElement;
      if (!text || !el || !visible(el) || el.closest('script, style, noscript, .standard-visually-hidden, .standard-overlay__backdrop')) continue;
      const range = document.createRange(); range.selectNodeContents(node); const rect = range.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const style = getComputedStyle(el); let opacity = 1; for (let e = el; e; e = e.parentElement) opacity *= Number(getComputedStyle(e).opacity);
      const back = bg(el); const fg = parse(style.color); fg.a *= opacity;
      const ratio = (Math.max(lum(over(fg, back)), lum(back)) + 0.05) / (Math.min(lum(over(fg, back)), lum(back)) + 0.05);
      const size = parseFloat(style.fontSize); const weight = Number(style.fontWeight) || 400;
      const required = el.closest('button:disabled, [aria-disabled="true"]') ? 0 : size >= 24 || (size >= 18.66 && weight >= 700) ? 3 : 4.5;
      checked += 1;
      if (size < 13) failures.push({ text: text.slice(0, 40), size });
      if (ratio + 0.001 < required) failures.push({ text: text.slice(0, 40), ratio: ratio.toFixed(2), required });
    }
    return { checked, failures };
  });
  if (contrast.failures.length) throw new Error(`${label}: contrast or size ${JSON.stringify(contrast.failures.slice(0, 5))}`);
  const cut = await page.locator('.standard-button, .standard-status-chip, h1, h2, h3')
    .evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().width > 0 && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.trim().slice(0, 40)));
  if (cut.length) throw new Error(`${label}: cut-off text ${cut.slice(0, 5).join(' | ')}`);
  // Nothing in a table cell spills into the next one (a profile number and its link, a status chip).
  const spill = await page.locator('.standard-data-list td, .standard-data-list th').evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().width > 0 && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.trim().slice(0, 40)));
  if (spill.length) throw new Error(`${label}: text spills out of a table cell: ${spill.slice(0, 3).join(' | ')}`);
  if (await page.locator('select, input[type="date"], input[type="datetime-local"], input[type="time"]').count()) throw new Error(`${label}: a browser dropdown or date box`);
  const body = await page.locator('body').innerText();
  if (/[٠-٩۰-۹]/.test(body)) throw new Error(`${label}: Arabic-Indic digits on screen`);
  if (/moyasar|ميسر|رسوم|عمولة|\bfees?\b/i.test(body)) throw new Error(`${label}: a provider name or fee on screen`);
  if (/\b[a-z]+(?:_[a-z]+){1,}\b/.test(body)) throw new Error(`${label}: a code on screen: ${body.match(/\b[a-z]+(?:_[a-z]+){1,}\b/)[0]}`);
  // The sample's whole personal details never show; the database sends them masked.
  if (/billing@example\.com|شركة المثال|Test Cardholder|4406470000000010/.test(body)) throw new Error(`${label}: a personal detail shown whole`);
  // The card shows its brand and last four only, never the first six (U2).
  if (/440647|411111/.test(body)) throw new Error(`${label}: a card's first six digits on screen`);
  // Neutral words: the page never tells the company to answer a dispute or send the pack to the provider (B2).
  if (/أرسله إلى مزود الدفع|send it to the payment provider|3 business days|3 أيام عمل/.test(body)) throw new Error(`${label}: tells the company to answer disputes`);
  return `tap-size (${controls.length}), no-sideways-scroll (${overflow.page}/${overflow.viewport}), contrast (${contrast.checked})`;
}

async function flows(page, origin, width, lang) {
  const w = W[lang];
  const label = `payment-disputes-${width}-${lang}`;
  const phone = isPhone(width);
  const done = [];

  // The mixed list.
  await open(page, origin, width, lang);
  await page.locator('h1').waitFor();
  if (await page.locator('h1').count() !== 1 || (await page.locator('h1').innerText()).trim() !== w.h1) throw new Error(`${label}: expected one h1 «${w.h1}»`);
  if (await page.locator('.pay-disputes').getAttribute('dir') !== (lang === 'ar' ? 'rtl' : 'ltr')) throw new Error(`${label}: wrong direction`);
  if (await page.locator('.standard-key-figure').count() !== 4) throw new Error(`${label}: expected four key figures`);
  await page.getByText(w.amount).first().waitFor();
  // The payment missing most is first, its status a chip and its missing items named in words.
  const firstRow = phone ? page.locator('article.standard-data-list__card').first() : page.locator('.standard-data-list tbody tr').first();
  const firstText = await firstRow.innerText();
  if (!(await page.locator('body').innerText()).includes(w.card)) throw new Error(`${label}: the card is not shown as its brand and last four`);
  if (!firstText.includes(w.year)) throw new Error(`${label}: the date has no year`);
  if (!firstText.includes(w.eightMissing)) throw new Error(`${label}: the payment missing most evidence is not first (${firstText.slice(0, 80)})`);
  if (!firstText.includes(w.firstMissing)) throw new Error(`${label}: the missing items are not named`);
  if (!await page.locator('.standard-status-chip', { hasText: w.complete }).first().isVisible()) throw new Error(`${label}: no complete chip`);
  if (await page.locator('button[data-tone="main"]:not([disabled])').count() > 1) throw new Error(`${label}: more than one main button`);
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: join(SHOTS, `payment-disputes-${lang}-${width}.png`), fullPage: false });
  }
  done.push(`mixed: ${await checkBasics(page, label, width)}`);
  // A box filters the list (P13.S3.4): "evidence missing" keeps three, pressing it again shows all four.
  await page.locator('.standard-key-figure', { hasText: w.missing }).first().click();
  await page.waitForFunction((n) => document.querySelectorAll(n.phone ? 'article.standard-data-list__card' : '.standard-data-list tbody tr').length === 3, { phone });
  await page.locator('.standard-key-figure', { hasText: w.missing }).first().click();
  await page.waitForFunction((n) => document.querySelectorAll(n.phone ? 'article.standard-data-list__card' : '.standard-data-list tbody tr').length === 4, { phone });

  // Search: by the card's last four, by the amount; the count shows only while searching (P13.S5.6).
  const rowSel = phone ? 'article.standard-data-list__card' : '.standard-data-list tbody tr';
  const searchBox = page.getByLabel(w.search).first();
  await searchBox.fill('4242');
  await page.waitForFunction((sel) => document.querySelectorAll(sel).length === 1, rowSel);
  await searchBox.fill('1,150');
  await page.waitForFunction((sel) => document.querySelectorAll(sel).length === 1, rowSel);
  await searchBox.fill('');
  await page.waitForFunction((sel) => document.querySelectorAll(sel).length === 4, rowSel);

  // The evidence checklist opens in the middle (a sheet on a phone) with the ten items.
  await open(page, origin, width, lang, 'open=details');
  const checklist = page.getByRole('dialog');
  await checklist.waitFor();
  if (await checklist.locator('.pay-disputes__checklist li').count() !== 10) throw new Error(`${label}: the checklist does not list the ten items`);
  await checklist.locator('.standard-status-chip', { hasText: w.absent }).first().waitFor();
  done.push(`checklist: ${await checkBasics(page, `${label}-checklist`, width)}`);
  // Capture again: offered while the card or approval code is missing; reading back fills them.
  await checklist.getByRole('button', { name: w.reread }).click();
  await checklist.getByText(w.rereadDone).waitFor();
  if (await checklist.getByRole('button', { name: w.reread }).count()) throw new Error(`${label}: capture again still offered after it filled the gaps`);
  await open(page, origin, width, lang, 'open=details&reread=fail');
  await page.getByRole('dialog').getByRole('button', { name: w.reread }).click();
  await page.getByRole('dialog').getByText(w.rereadFailed).first().waitFor();
  done.push(`reread failed: ${await checkBasics(page, `${label}-reread-failed`, width)}`);

  // Add proof of delivery: refuses an empty save and a text file, saves a PNG and a note, and the row gets its proof.
  await open(page, origin, width, lang);
  await page.getByRole('button', { name: new RegExp(`^${w.addProof}`) }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor();
  const box = await dialog.boundingBox();
  const vw = page.viewportSize().width;
  if (!phone && box && Math.abs((box.x + box.width / 2) - vw / 2) > 4) throw new Error(`${label}: the proof pop-up is not in the middle`);
  await dialog.getByRole('button', { name: w.save }).click();
  await dialog.getByText(w.needSomething).first().waitFor();
  const input = dialog.locator('input[type="file"]').last();
  await input.setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('a text file') });
  await dialog.getByText(w.refused).waitFor();
  await dialog.locator('input[type="file"]').last().setInputFiles({ name: 'delivery-proof.png', mimeType: 'image/png', buffer: PNG });
  await dialog.getByText('delivery-proof.png').waitFor();
  await dialog.getByLabel(w.note).fill(lang === 'ar' ? 'سُلّم الرصيد وأكده العميل' : 'Credit delivered and confirmed by the customer');
  done.push(`proof pop-up: ${await checkBasics(page, `${label}-proof`, width)}`);
  await dialog.getByRole('button', { name: w.save }).click();
  await dialog.getByText(w.saved).first().waitFor();
  await dialog.waitFor({ state: 'detached', timeout: 8000 });
  const after = await (phone ? page.locator('article.standard-data-list__card') : page.locator('.standard-data-list tbody tr')).first().innerText();
  if (after.includes(w.eightMissing)) throw new Error(`${label}: the saved proof did not count`);
  done.push(`saved: ${await checkBasics(page, `${label}-saved`, width)}`);

  // Download the dispute pack: the file is handed over and the line says what it misses.
  await page.getByRole('button', { name: new RegExp(`^${w.pack}`) }).first().click();
  await page.getByText(w.downloaded).waitFor();
  if ((await page.evaluate(() => window.__packs.length)) !== 1) throw new Error(`${label}: no pack was built`);
  done.push(`downloaded: ${await checkBasics(page, `${label}-downloaded`, width)}`);

  // A refused pack: the failure banner with its retry.
  await open(page, origin, width, lang, 'pack=fail');
  await page.getByRole('button', { name: new RegExp(`^${w.pack}`) }).first().click();
  await page.getByText(w.packFailed).first().waitFor();
  await page.getByRole('button', { name: w.retry }).first().waitFor();
  done.push(`pack failed: ${await checkBasics(page, `${label}-pack-failed`, width)}`);

  // View only: both actions greyed with their reason.
  await open(page, origin, width, lang, 'state=view');
  await page.locator('h1').waitFor();
  // Only a missing permission removes an action (P1.5): no add or download, and the line above the list says why.
  if (await page.getByRole('button', { name: new RegExp(`^(${w.pack}|${w.addProof})`) }).count()) throw new Error(`${label}: view only can add proof or download a pack`);
  await page.getByText(w.viewOnly).first().waitFor();
  done.push(`view only: ${await checkBasics(page, `${label}-view`, width)}`);

  // Every payment complete.
  await open(page, origin, width, lang, 'state=complete');
  await page.locator('h1').waitFor();
  if (await page.locator('.standard-status-chip', { hasText: w.complete }).count() < 4) throw new Error(`${label}: expected every payment complete`);
  done.push(`complete: ${await checkBasics(page, `${label}-complete`, width)}`);

  // Empty (one main button), failed, no access, loading.
  await open(page, origin, width, lang, 'state=empty');
  await page.getByText(w.empty).waitFor();
  if (await page.locator('button[data-tone="main"]:not([disabled])', { hasText: w.openPlan }).count() !== 1) throw new Error(`${label}: the empty state has no main button`);
  done.push(`empty: ${await checkBasics(page, `${label}-empty`, width)}`);
  await open(page, origin, width, lang, 'state=failed');
  await page.getByText(w.failed).waitFor();
  await page.getByRole('button', { name: w.retry }).first().waitFor();
  done.push(`failed: ${await checkBasics(page, `${label}-failed`, width)}`);
  await open(page, origin, width, lang, 'state=no-access');
  await page.getByText(w.noAccess).waitFor();
  done.push(`no access: ${await checkBasics(page, `${label}-no-access`, width)}`);
  await open(page, origin, width, lang, 'state=loading');
  await page.locator('[class*="standard-loading"]').first().waitFor({ timeout: 5000 });
  done.push('loading');
  return done.join('; ');
}

const executablePath = browserExecutable();
if (!executablePath) { console.error('No Chromium-family browser found: set DESIGN_BROWSER_EXE'); process.exit(1); }
let child = null;
let browser = null;
try {
  const server = await startServer();
  child = server.child;
  browser = await chromium.launch({ executablePath, headless: true });
  const outside = [];
  for (const width of WIDTHS) {
    for (const lang of LANGS) {
      const { context, page } = await openSteadyPage(browser, { viewport: { width, height: isPhone(width) ? 844 : 900 }, acceptDownloads: true });
      page.on('request', (request) => {
        const target = new URL(request.url());
        if (!['http:', 'https:'].includes(target.protocol)) return;
        if (target.origin !== server.origin || target.pathname.startsWith('/api/') || target.pathname.startsWith('/rest/')) outside.push(request.url());
      });
      try {
        console.log(`ok payment-disputes-${width}-${lang}: ${await flows(page, server.origin, width, lang)}`);
      } finally { await context.close(); }
    }
  }
  if (outside.length) throw new Error(`requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
  console.log('ok payment-disputes preview: no request to another origin, /api or /rest');
  console.log('Card payments rendered checks passed.');
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  if (child) child.kill('SIGTERM');
}
