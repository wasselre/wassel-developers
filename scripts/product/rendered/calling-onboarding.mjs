#!/usr/bin/env node
/*
 * Rendered check for Settings → Calling's automatic Hatif onboarding (Sales V1 S6), on the local preview
 * (calling-onboarding-preview.html) with the fake Hatif partner. Starts its own Vite on a free 127.0.0.1 port and,
 * at 360, 390 and 1366 wide, in Arabic and English:
 *   - walks the whole flow a client would: offer → company details (terms required) → wrong then right mobile code →
 *     email code → key saved → plan → number → payment link (opens Hatif's page in a new tab, https, noopener) →
 *     payment seen by polling → contract link → signature seen → hand-over to the manual webhook step;
 *   - after a remount mid-flow the screen resumes the same step (state comes from the server);
 *   - on every screen state: the page never scrolls sideways and nothing is drawn past the screen (A4, F7), at most one
 *     main button in the onboarding card (P1.2), every button and link there is at least 44 px tall on a phone (B3.2),
 *     only Latin digits (B6.1), and no technical code on screen (W5);
 *   - honest states: "needs help", "waiting for Hatif", a refused detail, and a disabled step with its reason (W7).
 * Requests to any other origin are refused, so nothing leaves the machine. Exits 1 on failure.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { openSteadyPage } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const PREVIEW = '/calling-onboarding-preview.html';
const SOURCE = '/src/dev/callingOnboardingPreview.tsx';
const T = {
  ar: { english: null, offer: 'افتح حساب هاتف', companyAr: 'اسم الشركة بالعربية', owner: 'اسم صاحب الحساب', email: 'بريد صاحب الحساب', mobile: 'جوال صاحب الحساب',
    size: '10 إلى 50', sendMobile: 'إرسال رمز الجوال', termsError: 'لا يفتح هاتف الحساب قبل الموافقة على شروطه.', code: 'الرمز', confirmMobile: 'تأكيد رمز الجوال',
    wrongCode: 'الرمز غير صحيح', confirmEmail: 'تأكيد الرمز وإنشاء الحساب', step2: 'الخطوة 2 من 9', choosePlan: 'اختيار هذه الباقة',
    chooseNumber: 'اختيار هذا الرقم', makeNewLink: 'إنشاء رابط دفع جديد', earlier: 'روابط دفع سابقة ما زالت صالحة', restart: 'إعادة إرسال رمز الجوال',
    leave: 'التوقف هنا والمتابعة يدوياً', confirmLeave: 'المتابعة يدوياً', wizardCheck: 'فحص', stopStart: 'التوقف والبدء من جديد', changeNumber: 'تغيير الرقم', pay: 'ادفع في صفحة هاتف', simulatePay: 'محاكاة الدفع', contractLink: 'تجهيز رابط العقد',
    sign: 'وقّع العقد في صفحة هاتف', simulateSign: 'محاكاة توقيع العقد', signed: 'وُقِّع العقد', reload: 'إعادة التحميل', needsHelp: 'يحتاج مساعدة', waiting: 'بانتظار هاتف',
    refused: 'رفض هاتف أحد البيانات', permission: 'تحتاج صلاحية «اختيار باقة هاتف وفتح رابط الدفع»', registerOnly: 'صلاحية التسجيل فقط' },
  en: { english: 'English', offer: 'Open a Hatif account', companyAr: 'Company name in Arabic', owner: 'Account owner’s name', email: 'Account owner’s email', mobile: 'Account owner’s mobile',
    size: '10 to 50', sendMobile: 'Send the mobile code', termsError: 'Hatif opens the account only after its terms are accepted.', code: 'Code', confirmMobile: 'Confirm the mobile code',
    wrongCode: 'That code is wrong', confirmEmail: 'Confirm and create the account', step2: 'Step 2 of 9', choosePlan: 'Choose this plan',
    chooseNumber: 'Choose this number', makeNewLink: 'Make a new payment link', earlier: 'Earlier payment links are still payable', restart: 'Send the mobile code again',
    leave: 'Stop here and continue by hand', confirmLeave: 'Continue by hand', wizardCheck: 'Check', stopStart: 'Stop and start again', changeNumber: 'Change the number', pay: 'Pay on Hatif’s page', simulatePay: 'Simulate payment', contractLink: 'Get the contract link',
    sign: 'Sign the contract on Hatif’s page', simulateSign: 'Simulate signing', signed: 'contract signed', reload: 'Reload', needsHelp: 'Needs help', waiting: 'Waiting for Hatif',
    refused: 'Hatif refused a detail', permission: 'You need the “Choose the Hatif plan and open its payment link” permission', registerOnly: 'Register permission only' },
};

function browserExecutable() {
  const configured = process.env.DESIGN_BROWSER_EXE || process.env.REVIEW_BROWSER_EXE;
  if (configured) return configured;
  return [chromium.executablePath(), '/Applications/Chromium.app/Contents/MacOS/Chromium', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge', '/usr/bin/google-chrome',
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
  throw new Error('Vite did not serve the onboarding preview within 30 seconds');
}

async function open(page, origin, width, lang, query) {
  await page.setViewportSize({ width, height: width >= 768 ? 900 : 844 });
  await page.goto(`${origin}${PREVIEW}?${query}`, { waitUntil: 'networkidle' });
  if (lang === 'en') await page.getByRole('button', { name: 'English', exact: true }).click();
  await page.evaluate(() => document.fonts.ready);
}

/** Layout and wording rules on whatever the onboarding card shows now. */
async function inspect(page, label, width) {
  const card = page.locator('section.hatif-onboarding').first();
  await card.waitFor({ state: 'visible' });
  const result = await page.evaluate((phone) => {
    const vw = window.innerWidth;
    const out = { scroll: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), clipped: [], small: [], mains: 0, digits: '', code: '' };
    const section = document.querySelector('section.hatif-onboarding');
    const scrollsItself = (element) => {
      for (let e = element.parentElement; e && e !== document.body; e = e.parentElement) if (['auto', 'scroll', 'hidden', 'clip'].includes(getComputedStyle(e).overflowX)) return true;
      return false;
    };
    for (const element of document.querySelectorAll('#root *')) {
      if (element.closest('[data-testid="preview-bar"]')) continue;
      const box = element.getBoundingClientRect();
      if (box.width && box.height && (box.left < -1 || box.right > vw + 1) && !scrollsItself(element)) out.clipped.push(`${element.tagName.toLowerCase()}.${String(element.className).split(' ')[0]}`);
    }
    for (const control of section.querySelectorAll('button, a')) {
      const box = control.getBoundingClientRect();
      if (!box.width) continue;
      if (control.matches('.standard-button--main')) out.mains += 1;
      if (phone && box.height < 44 && !control.closest('.hatif-onboarding__terms label')) out.small.push(`${control.textContent.trim().slice(0, 30)} ${Math.round(box.height)}`);
    }
    const text = section.innerText;
    out.digits = (text.match(/[٠-٩۰-۹]/g) || []).join('');
    out.code = (text.match(/\b(?:[a-z]+_[a-z_]+|Voxa:\w+|calls\.[a-z_.]+)\b/g) || []).join(',');
    return out;
  }, width < 768);
  if (result.scroll > width) throw new Error(`${label}: the page scrolls sideways ${result.scroll} > ${width}`);
  if (result.clipped.length) throw new Error(`${label}: drawn past the screen: ${result.clipped.slice(0, 5).join(' | ')}`);
  if (result.mains > 1) throw new Error(`${label}: ${result.mains} main buttons in one state`);
  if (result.small.length) throw new Error(`${label}: tap targets under 44 px: ${result.small.join(' | ')}`);
  if (result.digits) throw new Error(`${label}: Arabic-Indic digits on screen`);
  if (result.code) throw new Error(`${label}: technical words on screen: ${result.code}`);
}

async function walk(page, origin, width, lang) {
  const t = T[lang];
  const card = page.locator('section.hatif-onboarding').first();
  const label = (step) => `onboarding-${width}-${lang}-${step}`;
  await open(page, origin, width, lang, 'state=none');
  await inspect(page, label('offer'), width);
  await card.getByRole('button', { name: t.offer, exact: true }).click();
  await card.getByLabel(t.companyAr, { exact: true }).fill(lang === 'ar' ? 'شركة الأفق' : 'Horizon');
  await card.getByLabel(t.owner).fill(lang === 'ar' ? 'سارة' : 'Sara');
  await card.getByLabel(t.email).fill('owner@example.invalid');
  await card.getByLabel(t.mobile).fill('0500000001');
  await card.getByRole('radio', { name: t.size, exact: true }).click();
  await inspect(page, label('details'), width);
  await card.getByRole('button', { name: t.sendMobile, exact: true }).click();
  await card.getByText(t.termsError, { exact: true }).waitFor();
  await card.locator('#hatif-terms').check();
  await card.getByRole('button', { name: t.sendMobile, exact: true }).click();
  await card.getByLabel(t.code).waitFor();
  await inspect(page, label('mobile-code'), width);

  // Resume: remounting the page reads the same step back from the server.
  await page.getByRole('button', { name: t.reload, exact: true }).click();
  await card.getByLabel(t.code).waitFor();
  if (width < 768 && !(await card.getByText(t.step2).isVisible())) throw new Error(`${label('resume')}: did not resume at step 2`);

  await card.getByLabel(t.code).fill('9999');
  await card.getByRole('button', { name: t.confirmMobile, exact: true }).click();
  await card.getByText(t.wrongCode).first().waitFor();
  // A wrong code is said at the code box, keeps what was typed, and offers no banner retry (UI-S6-03).
  if (await card.getByLabel(t.code).inputValue() !== '9999') throw new Error(`${label('wrong-code')}: the typed code was cleared`);
  if (await card.locator('.standard-failure-banner, [class*="failure-banner"]').count()) throw new Error(`${label('wrong-code')}: a banner offers to resend the wrong code`);
  await inspect(page, label('wrong-code'), width);
  await card.getByLabel(t.code).fill('1234');
  await card.getByRole('button', { name: t.confirmMobile, exact: true }).click();
  await card.getByRole('button', { name: t.confirmEmail, exact: true }).waitFor();
  await inspect(page, label('email-code'), width);
  await card.getByLabel(t.code).fill('1234');
  await card.getByRole('button', { name: t.confirmEmail, exact: true }).click();
  await card.getByRole('button', { name: t.choosePlan, exact: true }).waitFor();
  await inspect(page, label('plan'), width);
  await card.getByRole('button', { name: t.choosePlan, exact: true }).click();
  await card.getByRole('button', { name: t.chooseNumber, exact: true }).waitFor();
  await card.locator('.hatif-onboarding__choice').first().click();
  await inspect(page, label('number'), width);
  // Choosing the number makes the payment link at once (BW-9).
  await card.getByRole('button', { name: t.chooseNumber, exact: true }).click();
  const pay = card.getByRole('link', { name: t.pay });
  await pay.waitFor();
  const attrs = await pay.evaluate((a) => ({ href: a.href, target: a.target, rel: a.rel }));
  if (!attrs.href.startsWith('https://') || attrs.target !== '_blank' || !/noopener/.test(attrs.rel)) throw new Error(`${label('payment')}: payment link ${JSON.stringify(attrs)}`);
  await inspect(page, label('payment'), width);
  await page.getByRole('button', { name: t.simulatePay, exact: true }).click();
  // The contract link follows the payment by itself (BW-9).
  await card.getByRole('link', { name: t.sign }).waitFor({ timeout: 8000 });
  await inspect(page, label('contract-link'), width);
  await page.getByRole('button', { name: t.simulateSign, exact: true }).click();
  await card.getByText(t.signed).first().waitFor({ timeout: 8000 });
  await inspect(page, label('webhook'), width);
  // The hand-over is one short card; the manual wizard's own «Check» follows (UI-S6-04).
  if (await card.locator('.hatif-onboarding__steps, .hatif-onboarding__progress').count()) throw new Error(`${label('webhook')}: the step counter is still shown beside the wizard`);
  await page.getByRole('button', { name: t.wizardCheck, exact: true }).waitFor();
  console.log(`ok ${label('flow')}: offer → details → codes → key → plan → number → payment → contract → webhook, resumed after remount`);
}

async function states(page, origin, width, lang) {
  const t = T[lang];
  const card = page.locator('section.hatif-onboarding').first();
  for (const [state, text] of [['needs_help', t.needsHelp], ['no_agreement', t.waiting], ['email_refused', t.refused], ['registration_expired', t.restart],
    ['payment_expired', t.makeNewLink], ['payment_earlier', t.earlier]]) {
    await open(page, origin, width, lang, `state=${state}`);
    await card.locator('.hatif-onboarding__panel').getByText(text).first().waitFor();
    await inspect(page, `onboarding-${width}-${lang}-${state}`, width);
  }
  // Waiting for Hatif is said before anything is sent, and the send button says why it is shut.
  await open(page, origin, width, lang, 'state=waiting');
  await card.getByRole('button', { name: t.offer, exact: true }).click();
  await card.locator('.hatif-onboarding__panel').getByText(t.waiting).first().waitFor();
  if (!(await card.getByRole('button', { name: t.sendMobile, exact: true }).isDisabled())) throw new Error(`onboarding-${width}-${lang}-waiting: sending is offered while Hatif is not set up`);
  await inspect(page, `onboarding-${width}-${lang}-waiting`, width);
  // Leaving after the account exists keeps the key and hands over to the manual wizard (BW-1).
  await open(page, origin, width, lang, 'state=plan');
  await card.getByRole('button', { name: t.leave, exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: t.confirmLeave, exact: true }).click();
  await page.getByRole('button', { name: t.wizardCheck, exact: true }).waitFor();
  if (await page.locator('section.hatif-onboarding').count()) throw new Error(`onboarding-${width}-${lang}-leave: the card stayed after continuing by hand`);
  // Before the account exists the way out is to stop and start again.
  await open(page, origin, width, lang, 'state=mobile_code');
  await card.getByRole('button', { name: t.stopStart, exact: true }).click();
  await card.getByRole('button', { name: t.offer, exact: true }).waitFor();
  // A person with only the register step reads and pays, but cannot change the number (UI-S6-05).
  await open(page, origin, width, lang, 'state=payment&role=register_only');
  await card.getByRole('link', { name: t.pay }).waitFor();
  if (!(await card.getByRole('button', { name: t.changeNumber, exact: true }).isDisabled())) throw new Error(`onboarding-${width}-${lang}-register-only: changing the number is open`);
  await inspect(page, `onboarding-${width}-${lang}-register-only-payment`, width);
  await open(page, origin, width, lang, 'state=plan&role=register_only');
  const reason = card.getByText(t.permission).first();
  await reason.waitFor();
  const button = card.getByRole('button', { name: t.choosePlan, exact: true });
  if (!(await button.isDisabled())) throw new Error(`onboarding-${width}-${lang}-permission: the plan button is not disabled`);
  await inspect(page, `onboarding-${width}-${lang}-permission`, width);
  console.log(`ok onboarding-${width}-${lang}-states: needs help, waiting for Hatif, refused detail, expired registration and link, earlier link, leave by hand, stop and start again, register-only payment, a disabled step with its reason`);
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED Calling onboarding rendered checks: no installed Chromium or Edge browser found';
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
    // The fake partner is served as a source module from api/_lib; any real /api or /rest call is refused.
    const sourceModule = (url) => /^\/api\/_lib\/.+\.ts$/.test(url.pathname);
    await page.route((url) => url.origin !== server.origin || (url.pathname.startsWith('/api/') && !sourceModule(url)) || url.pathname.startsWith('/rest/'), (route) => route.abort());
    for (const lang of ['ar', 'en']) {
      for (const width of [360, 390, 1366]) {
        await walk(page, server.origin, width, lang);
        await states(page, server.origin, width, lang);
      }
    }
    console.log('Calling onboarding rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(`FAIL Calling onboarding rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
