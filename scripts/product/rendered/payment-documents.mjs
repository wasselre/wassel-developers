#!/usr/bin/env node
/*
 * Rendered check for Settings → Online payments → Payment account documents, on sample data only. Starts its own Vite
 * on a free port bound to 127.0.0.1, opens design-standard-payments-preview.html at 390 and 1366 wide in Arabic and
 * English, and checks: one h1 and the direction; at most one main button that can be pressed; tap sizes (44 on a phone,
 * 40 on a computer); no sideways scroll; contrast and text size; no cut-off text; no browser dropdown or date box;
 * Latin digits; no provider name, fee or price and no reason code or whole personal number on screen; and the states and
 * flows: the prototype's mixed state (the paper that needs a new file says why in words, the missing one is first on a
 * phone, four key figures, the send step greyed with its reason), the upload pop-up in the middle of the page (a text
 * file refused, a PNG saved and the row becoming uploaded), uploading with its progress, sent for review, sign with
 * Nafath, active (accepted), needs a new file with the public page line, empty, failed, no access and loading. No
 * request leaves the page. Exits 1 on failure.
 *
 * With PAYMENT_DOCUMENTS_SHOTS=<folder> it also saves a picture of the mixed state at each width and language.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { freePort, openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const PREVIEW = '/design-standard-payments-preview.html';
const SOURCE = '/src/dev/screens/payments/preview.tsx';
const WIDTHS = (process.env.PAYMENT_DOCUMENTS_WIDTHS || '390,1366').split(',').map(Number);
const SHOTS = process.env.PAYMENT_DOCUMENTS_SHOTS || '';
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
  throw new Error('Vite did not serve the payment documents preview within 30 seconds');
}

async function open(page, origin, width, lang, query = '') {
  await page.setViewportSize({ width, height: isPhone(width) ? 844 : 900 });
  const q = new URLSearchParams(query);
  if (lang === 'en') q.set('lang', 'en');
  await page.goto(`${origin}${PREVIEW}${q.size ? `?${q}` : ''}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
}

const W = {
  ar: { h1: 'مستندات حساب الدفع', needsNew: 'يحتاج ملفاً جديداً', missing: 'ناقص', uploaded: 'تم الرفع', accepted: 'مقبول', send: 'أرسل للمراجعة',
    sign: 'وقّع عبر نفاذ', upload: 'ارفع', reason: 'اسم صاحب الحساب في الشهادة', afterMissing: 'بعد رفع', refused: 'يُقبل ملف PDF', saved: 'تم الحفظ',
    uploading: 'يُرفع 60%', waiting: 'ننتظر رد مزود الدفع', publicPage: 'الصفحة العامة', empty: 'لم يُفتح حساب الدفع بعد', failed: 'تعذّر تحميل',
    noAccess: 'هذه الصفحة لمن يملك', owner2: 'هوية المالك 2', lock: 'تذهب الملفات إلى مزود الدفع فقط للمراجعة.', signQ: 'من يوقّع عن الشركة؟', signedFixed: 'حُدّد عند فتح الحساب', refreshName: 'تحديث', poa: 'وكيل بصك وكالة', owner: 'المالك نفسه',
    poaPaper: 'صك الوكالة', profileLink: 'غيّرها من ملف الشركة', websiteLink: 'عدّلها من إعدادات الموقع', fromProfile: 'من ملف الشركة', noVat: 'لا يوجد الرقم الضريبي في ملف الشركة', cancelUpload: 'إلغاء الرفع', cancelled: 'أُلغي الرفع', replace: 'ارفع بديلاً', iban: 'شهادة الآيبان البنكي', saveUpload: 'حفظ ورفع', id: 'رقم الهوية أو الإقامة', mobile: 'الجوال المرتبط بالهوية' },
  en: { h1: 'Payment account documents', needsNew: 'Needs a new file', missing: 'Missing', uploaded: 'Uploaded', accepted: 'Accepted', send: 'Send for review',
    sign: 'Sign with Nafath', upload: 'Upload', reason: "account holder's name", afterMissing: 'After uploading', refused: 'Only a PDF', saved: 'Saved',
    uploading: 'Uploading 60%', waiting: 'waiting for the payment provider', publicPage: 'Public page', websiteLink: 'Edit in Website settings', empty: 'The payment account is not opened yet', failed: 'could not be loaded',
    noAccess: 'This page is for people', owner2: 'Owner ID 2', lock: 'Files go only to the payment provider for review.', signQ: 'Who signs for the company?', signedFixed: 'Set when the account was opened', refreshName: 'Refresh', poa: 'A power of attorney', owner: 'The owner',
    poaPaper: 'Power of attorney', profileLink: 'Change in Company profile', fromProfile: 'from the Company profile', noVat: 'No VAT number in the Company profile', cancelUpload: 'Cancel the upload', cancelled: 'Upload cancelled', replace: 'Upload new', iban: 'Bank IBAN certificate', saveUpload: 'Save and upload', id: 'National ID or iqama number', mobile: 'Mobile linked to the ID' },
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
  const cut = await page.locator('.standard-button, .standard-status-chip, .pay-docs__name, h1, h2, h3')
    .evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().width > 0 && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.trim().slice(0, 40)));
  if (cut.length) throw new Error(`${label}: cut-off text ${cut.slice(0, 5).join(' | ')}`);
  // Nothing in a table cell spills into the next one (a profile number and its link, a status chip).
  const spill = await page.locator('.pay-docs__table td, .pay-docs__table th').evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().width > 0 && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.trim().slice(0, 40)));
  if (spill.length) throw new Error(`${label}: text spills out of a table cell: ${spill.slice(0, 3).join(' | ')}`);
  if (await page.locator('select, input[type="date"], input[type="datetime-local"], input[type="time"]').count()) throw new Error(`${label}: a browser dropdown or date box`);
  const body = await page.locator('body').innerText();
  if (/[٠-٩۰-۹]/.test(body)) throw new Error(`${label}: Arabic-Indic digits on screen`);
  if (/moyasar|ميسر|رسوم|عمولة|\bfees?\b|⃁|SAR\s?\d|ر\.س/i.test(body)) throw new Error(`${label}: a provider name, fee or price on screen`);
  if (/\b[a-z]+(?:_[a-z]+){1,}\b/.test(body)) throw new Error(`${label}: a code on screen: ${body.match(/\b[a-z]+(?:_[a-z]+){1,}\b/)[0]}`);
  if (/SA11000000|1000000017|0500000017|1980-02-02/.test(body)) throw new Error(`${label}: a personal number shown whole`);
  return `tap-size (${controls.length}), no-sideways-scroll (${overflow.page}/${overflow.viewport}), contrast (${contrast.checked})`;
}

async function flows(page, origin, width, lang) {
  const w = W[lang];
  const label = `payment-documents-${width}-${lang}`;
  const phone = isPhone(width);
  const done = [];

  // The prototype's mixed state.
  await open(page, origin, width, lang);
  await page.locator('h1').waitFor();
  if (await page.locator('h1').count() !== 1 || (await page.locator('h1').innerText()).trim() !== w.h1) throw new Error(`${label}: expected one h1 «${w.h1}»`);
  if (await page.locator('.pay-docs').getAttribute('dir') !== (lang === 'ar' ? 'rtl' : 'ltr')) throw new Error(`${label}: wrong direction`);
  if (await page.locator('.standard-key-figure').count() !== 4) throw new Error(`${label}: expected four key figures`);
  await page.getByText(w.reason).first().waitFor();
  for (const word of [w.needsNew, w.missing, w.uploaded]) if (!await page.locator('.standard-status-chip', { hasText: word }).first().isVisible()) throw new Error(`${label}: no «${word}» chip`);
  if (phone) {
    const first = (await page.locator('.pay-docs__card').first().innerText());
    if (!first.includes(w.needsNew)) throw new Error(`${label}: the paper that needs a new file is not first on a phone`);
    const bar = page.locator('.standard-page-top__phone-bar');
    if (!await bar.getByRole('button', { name: w.send }).isDisabled()) throw new Error(`${label}: send is not greyed in the bottom bar`);
    await bar.getByText(w.afterMissing).waitFor();
  } else {
    const send = page.locator('.standard-stage-strip').getByRole('button', { name: w.send });
    if (!await send.isDisabled()) throw new Error(`${label}: send is not greyed while papers are missing`);
    await page.locator('.standard-stage-strip').getByText(w.afterMissing).first().waitFor();
    const main = page.locator('button[data-tone="main"]:not([disabled])');
    if (await main.count() !== 1 || !(await main.innerText()).trim()) throw new Error(`${label}: the screen's one main button is not the paper to act on`);
  }
  // The lock line, the question of who signs, and the CR and VAT numbers read from the Company profile with the way to change them.
  await page.getByText(w.lock).waitFor();
  // Once opened, who signs is one read-only line: no cards above the list.
  await page.getByText(w.signedFixed).waitFor();
  if (await page.getByRole('radio').count()) throw new Error(`${label}: who-signs cards above the list after opening`);
  if (!await page.locator('.pay-docs__profile', { hasText: '7000000001' }).first().isVisible() || !await page.locator('.pay-docs__profile', { hasText: '300000000000003' }).first().isVisible()) throw new Error(`${label}: the CR and VAT numbers are not read from the Company profile`);
  if (!phone) {
    // On a computer a profile number and its link share one line (the VAT number is the longer one).
    const lines = await page.locator('.pay-docs__table .pay-docs__profile').evaluateAll((els) => els.map((e) => { const [, num, link] = e.children; return num && link ? Math.abs(num.getBoundingClientRect().top - link.getBoundingClientRect().top) < 12 : true; }));
    if (lines.includes(false)) throw new Error(`${label}: a profile number and its link are not on one line`);
  }
  if (await page.getByRole('link', { name: w.profileLink }).count() < 2) throw new Error(`${label}: no way to change a number in the Company profile`);
  // Every step keeps its button on a phone too, greyed with its reason until it can be pressed (owner UI rule 3).
  const signStep = page.locator('.standard-stage-strip').getByRole('button', { name: w.sign });
  if (!await signStep.isVisible() || !await signStep.isDisabled()) throw new Error(`${label}: sign with Nafath is not shown greyed in the steps`);
  if (!await page.locator('.standard-stage-strip').getByRole('button', { name: w.send }).isVisible()) throw new Error(`${label}: the send step lost its button`);
  done.push(`mixed: ${await checkBasics(page, label, width)}`);
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: join(SHOTS, `payment-documents-${lang}-${width}.png`), fullPage: true });
  }

  // Upload the missing owner's ID: the pop-up stands in the middle (a sheet on a phone), refuses a text file, saves a PNG.
  await page.getByRole('button', { name: `${w.upload}: ${w.owner2}` }).click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor();
  const box = await dialog.boundingBox();
  const vw = page.viewportSize().width;
  if (!phone && box && Math.abs((box.x + box.width / 2) - vw / 2) > 4) throw new Error(`${label}: the upload pop-up is not in the middle`);
  const input = dialog.locator('input[type="file"]').last();
  await input.setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('a text file') });
  await dialog.getByText(w.refused).waitFor();
  await dialog.getByLabel(w.id).fill('1000000033');
  await dialog.getByLabel(w.mobile).fill('0500000033');
  done.push(`upload pop-up: ${await checkBasics(page, `${label}-upload`, width)}`);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' }).catch(() => undefined);

  // Uploading: the progress of the file shows (P9.3).
  await open(page, origin, width, lang, 'state=uploading');
  const uploading = page.getByRole('dialog');
  await uploading.waitFor();
  await uploading.locator('input[type="file"]').last().setInputFiles({ name: 'bank-certificate-new.png', mimeType: 'image/png', buffer: PNG });
  await uploading.getByText('bank-certificate-new.png').waitFor();
  await uploading.getByRole('button', { name: w.saveUpload }).click();
  await uploading.getByText(w.uploading).waitFor();
  if (await uploading.getByRole('progressbar').getAttribute('aria-valuenow') !== '60') throw new Error(`${label}: no upload progress`);
  // The upload can be cancelled while it runs, and says so.
  await uploading.getByRole('button', { name: w.cancelUpload }).click();
  await uploading.getByText(w.cancelled).waitFor();
  done.push(`uploading pop-up: ${await checkBasics(page, `${label}-uploading-open`, width)}`);

  // Sent for review: send greyed with what it waits for.
  await open(page, origin, width, lang, 'state=sent');
  await page.locator('h1').waitFor();
  await page.getByText(w.waiting).first().waitFor();
  done.push(`sent: ${await checkBasics(page, `${label}-sent`, width)}`);

  // Sign with Nafath: the one main button.
  await open(page, origin, width, lang, 'state=sign');
  await page.locator('h1').waitFor();
  const sign = page.locator('button[data-tone="main"]:not([disabled])', { hasText: w.sign });
  if (await sign.count() !== 1) throw new Error(`${label}: sign with Nafath is not the main button`);
  done.push(`sign: ${await checkBasics(page, `${label}-sign`, width)}`);

  // Active: every paper accepted.
  await open(page, origin, width, lang, 'state=active');
  await page.locator('h1').waitFor();
  const accepted = await page.locator('.pay-docs .standard-status-chip', { hasText: w.accepted }).count();
  if (accepted < 8) throw new Error(`${label}: expected every paper accepted, saw ${accepted}`);
  done.push(`active: ${await checkBasics(page, `${label}-active`, width)}`);

  // The Company profile has no VAT number: said, with the link, and sending waits for it.
  await open(page, origin, width, lang, 'profile=no-vat');
  await page.getByText(w.noVat).first().waitFor();
  done.push(`no VAT in profile: ${await checkBasics(page, `${label}-no-vat`, width)}`);
  // Without access to the Company profile its link is not offered.
  await open(page, origin, width, lang, 'profileAccess=no');
  await page.locator('h1').waitFor();
  if (await page.getByRole('link', { name: w.profileLink }).count()) throw new Error(`${label}: the Company profile link shows without access`);

  // Needs a new file, with the public page's reasons on their own line.
  await open(page, origin, width, lang, 'state=needs-new');
  await page.locator('.pay-docs__line', { hasText: w.publicPage }).first().waitFor();
  done.push(`needs-new: ${await checkBasics(page, `${label}-needs-new`, width)}`);
  // Owner, 16 Dec: the public page line links to the Website settings, only for people who may open them.
  if (!(await page.getByRole('link', { name: w.websiteLink }).count())) throw new Error(`${label}: the public page line has no Website settings link`);
  await open(page, origin, width, lang, 'state=needs-new&websiteAccess=no');
  await page.locator('.pay-docs__line', { hasText: w.publicPage }).first().waitFor();
  if (await page.getByRole('link', { name: w.websiteLink }).count()) throw new Error(`${label}: the Website settings link shows without access`);

  // View only: uploading greyed with its reason.
  await open(page, origin, width, lang, 'access=view');
  await page.locator('h1').waitFor();
  if (await page.locator('button[data-tone="main"]:not([disabled])').count()) throw new Error(`${label}: view only can press a main button`);
  done.push(`view only: ${await checkBasics(page, `${label}-view`, width)}`);

  // Empty, failed, no access, loading.
  await open(page, origin, width, lang, 'state=empty');
  await page.getByText(w.empty).waitFor();
  // Before opening: who signs is asked (one card per row on a phone), saves on its own, and no refresh is offered.
  await page.getByText(w.signQ).waitFor();
  if (await page.getByRole('button', { name: w.refreshName }).count()) throw new Error(`${label}: a refresh before the account is opened`);
  await page.getByRole('radio', { name: new RegExp(w.poa) }).click();
  await page.getByRole('radio', { name: new RegExp(w.poa), checked: true }).waitFor();
  if (phone) {
    const boxes = await page.locator('.standard-choice-cards__card').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()));
    if (new Set(boxes.map((b) => Math.round(b.left))).size !== 1 || boxes.some((b) => b.height > 72)) throw new Error(`${label}: who-signs cards are not one compact line each`);
  }
  done.push(`empty: ${await checkBasics(page, `${label}-empty`, width)}`);
  await open(page, origin, width, lang, 'state=failed');
  await page.getByText(w.failed).waitFor();
  await open(page, origin, width, lang, 'state=no-access');
  await page.getByText(w.noAccess).waitFor();
  await open(page, origin, width, lang, 'state=loading');
  await page.locator('[class*="standard-loading"]').first().waitFor({ timeout: 5000 });
  done.push('failed, no-access, loading');
  return done.join('; ');
}

async function saveFlow(page, origin, width, lang) {
  const w = W[lang];
  const label = `payment-documents-save-${width}-${lang}`;
  // Replace the paper that needs a new file: its saved details stay (masked, left empty), a PNG goes up, the button
  // says it saved (P5.1) and the row becomes uploaded.
  await open(page, origin, width, lang);
  await page.getByRole('button', { name: `${w.replace}: ${w.iban}` }).click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor();
  await dialog.locator('input[type="file"]').last().setInputFiles({ name: 'bank-certificate-new.png', mimeType: 'image/png', buffer: PNG });
  await dialog.getByText('bank-certificate-new.png').waitFor();
  await dialog.getByRole('button', { name: w.saveUpload }).click();
  await dialog.getByText(w.saved).first().waitFor();
  await dialog.waitFor({ state: 'detached', timeout: 8000 });
  if (await page.locator('.standard-status-chip', { hasText: w.needsNew }).count()) throw new Error(`${label}: the replaced paper still needs a new file`);
  return `saved: ${await checkBasics(page, label, width)}`;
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
    for (const lang of ['ar', 'en']) {
      const { context, page } = await openSteadyPage(browser, { viewport: { width, height: isPhone(width) ? 844 : 900 } });
      page.on('request', (request) => {
        const target = new URL(request.url());
        if (!['http:', 'https:'].includes(target.protocol)) return;
        if (target.origin !== server.origin || target.pathname.startsWith('/api/') || target.pathname.startsWith('/rest/')) outside.push(request.url());
      });
      try {
        console.log(`ok payment-documents-${width}-${lang}: ${await flows(page, server.origin, width, lang)}`);
        console.log(`ok payment-documents-save-${width}-${lang}: ${await saveFlow(page, server.origin, width, lang)}`);
      } finally { await context.close(); }
    }
  }
  if (outside.length) throw new Error(`requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
  console.log('ok payment-documents preview: no request to another origin, /api or /rest');
  console.log('Payment account documents rendered checks passed.');
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  if (child) child.kill('SIGTERM');
}
