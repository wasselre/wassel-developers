#!/usr/bin/env node
/** Real account components with a DEV-only synthetic auth adapter. Never signs in, sends mail or changes real security settings. */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { freePort } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const preview = '/design-standard-account-preview.html';
const operationsOnly = process.argv.includes('--operations');
const mfaControlOnly = process.argv.includes('--mfa-negative-control');
const evidence = { kind: 'SIMULATED real-component account flows; no real authentication or company data', runs: [] };
const assert = (value, message) => { if (!value) throw new Error(message); };

async function main() {
  const executablePath = [process.env.DESIGN_BROWSER_EXE, chromium.executablePath(), '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium']
    .find((candidate) => candidate && existsSync(candidate));
  if (!executablePath) throw new Error('No headless Chromium executable for account checks.');
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const ref = 'fakeabcdefghijklmno1';
  const child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--config', 'src/dev/screens/account/vite.config.mjs', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, APP_PROJECT_REF: ref, VITE_APP_PROJECT_REF: ref,
      SUPABASE_URL: `https://${ref}.supabase.co`, VITE_SUPABASE_URL: `https://${ref}.supabase.co`, VITE_SUPABASE_ANON_KEY: 'synthetic-account-key',
      APP_ORIGIN: origin, APP_ENVIRONMENT: 'development' },
  });
  let serverLog = '';
  child.stdout.on('data', (data) => { serverLog = (serverLog + data).slice(-6000); });
  child.stderr.on('data', (data) => { serverLog = (serverLog + data).slice(-6000); });
  let browser;
  try {
    const end = Date.now() + 30000;
    let ready = false;
    while (Date.now() < end) {
      if (child.exitCode !== null) throw new Error(`Account Vite exited: ${serverLog}`);
      try { const r = await fetch(origin + preview); if (r.ok) { ready = true; break; } } catch { /* server starting */ }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    assert(ready, `Account preview not ready: ${serverLog}`);
    browser = await chromium.launch({ executablePath, headless: true });
    for (const width of [390, 1366]) for (const lang of ['ar', 'en']) {
      const page = await browser.newPage({ viewport: { width, height: width < 768 ? 844 : 900 } });
      const errors = [], external = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.route('**/*', (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== origin || url.pathname.startsWith('/api/')) { external.push(url.origin + url.pathname); return route.abort(); }
        return route.continue();
      });
      const run = { width, lang, scenarios: [] };
      const open = async (query) => {
        await page.goto(`${origin}${preview}?lang=${lang}&${query}`, { waitUntil: 'networkidle' });
        await page.locator('h1').waitFor();
        await page.evaluate(() => document.fonts.ready);
      };
      const layout = async (name) => {
        const result = await page.evaluate(() => {
          const visible = (el) => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
          const buttons = [...document.querySelectorAll('button')].filter(visible);
          return { overflow: document.documentElement.scrollWidth - innerWidth,
            tiny: buttons.filter((el) => el.getBoundingClientRect().height < (innerWidth < 768 ? 43.5 : 39.5)).map((el) => el.textContent?.trim()),
            primary: buttons.filter((el) => el.classList.contains('standard-button--main')).length,
            native: document.querySelectorAll('select,input[type=date],input[type=time],input[type=datetime-local]').length,
            unlabelled: [...document.querySelectorAll('input:not([type=hidden])')].filter(visible).filter((el) => !el.labels?.length && !el.getAttribute('aria-label')).length,
            wrongFonts: [...document.querySelectorAll('button,input,h1,h2,h3,p,pre,code,td,th,label')].filter(visible).filter((el) => !getComputedStyle(el).fontFamily.toLowerCase().includes('tajawal')).map((el) => ({ text: el.textContent.trim().slice(0,40), font: getComputedStyle(el).fontFamily })),
            eastern: /[٠-٩]/.test(document.body.innerText),
            overflowing: [...document.querySelectorAll('body *')].filter(visible).filter((el) => { const r = el.getBoundingClientRect(); return r.left < -1 || r.right > innerWidth + 1; }).slice(0, 12).map((el) => ({ tag: el.tagName, cls: el.className, text: el.textContent?.trim().slice(0, 50), box: { left: el.getBoundingClientRect().left, right: el.getBoundingClientRect().right } })) };
        });
        if (process.env.ACCOUNT_EVIDENCE_DIR) {
          mkdirSync(process.env.ACCOUNT_EVIDENCE_DIR, { recursive: true });
          await page.screenshot({ path: join(process.env.ACCOUNT_EVIDENCE_DIR, `${name}-${width}-${lang}.png`), fullPage: true });
        }
        assert(result.overflow <= 1 && !result.tiny.length && result.primary <= 1 && !result.native && !result.unlabelled && !result.wrongFonts.length && !result.eastern,
          `${name}/${width}/${lang}: ${JSON.stringify(result)}`);
        run.scenarios.push({ name, ...result });
      };
      const retry = () => page.getByRole('button', { name: lang === 'ar' ? /إعادة المحاولة/ : /Try again/ }).first();
      if (mfaControlOnly) {
        await open('view=mfa&fail=enroll');
        await page.waitForFunction(() => window.accountCalls.some((call) => call.action === 'enroll'));
        await page.waitForTimeout(500);
        if (await page.locator('input[autocomplete=one-time-code]').count()) {
          await page.locator('input[autocomplete=one-time-code]').fill('123456');
          await page.locator('form button[type=submit]').click();
          await page.waitForTimeout(900);
        }
        assert(await page.locator('[data-account-result=home]').count() === 0,
          'DS-AUTH-1: Failed enrollment reported verified without an enrollment factor.');
        assert((await page.evaluate(() => window.accountCalls.filter((call) => call.action === 'verify').length)) === 0,
          'DS-AUTH-1: Failed enrollment attempted verification.');
        run.scenarios.push({ name: 'failed-enrollment-cannot-report-verified' });
      } else {
      if (!operationsOnly) {
      await open('view=login&fail=sign-in');
      await page.getByRole('button', { name: lang === 'ar' ? 'تسجيل الدخول' : 'Sign in', exact: true }).click();
      assert((await page.evaluate(() => window.accountCalls.length)) === 0, 'Missing credentials reached the auth adapter.');
      await page.getByLabel(lang === 'ar' ? 'البريد الإلكتروني' : 'Email', { exact: true }).fill('account@example.invalid');
      await page.getByLabel(lang === 'ar' ? 'كلمة المرور' : 'Password', { exact: true }).fill('Synthetic-Password-19');
      await page.getByRole('button', { name: lang === 'ar' ? 'تسجيل الدخول' : 'Sign in', exact: true }).click();
      await page.getByRole('alert').filter({ hasText: lang === 'ar' ? /لم يكتمل الطلب/ : /The request did not complete/ }).waitFor();
      await layout('sign-in-refused');
      assert(await page.getByLabel(lang === 'ar' ? 'البريد الإلكتروني' : 'Email', { exact: true }).inputValue() === 'account@example.invalid', 'Refused sign-in lost email.');
      await retry().click(); await page.locator('[data-account-result=home]').waitFor();

      await open('view=login&fail=reset-email');
      await page.getByRole('button', { name: lang === 'ar' ? 'نسيت كلمة المرور؟' : 'Forgot password?', exact: true }).click();
      await page.getByLabel(lang === 'ar' ? 'البريد الإلكتروني' : 'Email', { exact: true }).fill('account@example.invalid');
      await page.getByRole('button', { name: lang === 'ar' ? 'إرسال الرابط' : 'Send reset link', exact: true }).click();
      await page.getByRole('alert').waitFor(); await retry().click();
      await page.locator('.standard-account__notice').waitFor(); await layout('reset-email-sent');
      assert((await page.evaluate(() => window.accountCalls.filter((call) => call.action === 'reset-email').length)) === 2, 'Reset email refusal/retry contract changed.');

      await open('view=reset&scenario=expired');
      await page.getByRole('alert').waitFor(); await layout('reset-expired');
      assert(await page.locator('input[type=password]').count() === 0, 'Expired recovery offers a password form.');
      await open('view=reset&fail=password');
      await page.locator('input[type=password]').first().waitFor();
      await page.locator('input[type=password]').nth(0).fill('Synthetic-Password-19');
      await page.locator('input[type=password]').nth(1).fill('Synthetic-Password-19');
      await page.getByRole('button', { name: lang === 'ar' ? 'تحديث كلمة المرور' : 'Update password', exact: true }).click();
      await page.getByRole('alert').waitFor(); await layout('password-refused');
      assert(await page.locator('input[type=password]').first().inputValue() === 'Synthetic-Password-19', 'Refused password update lost the typed value.');
      await retry().click(); await page.locator('.standard-account__notice').waitFor();

      await open('view=mfa&fail=enroll');
      await page.getByRole('alert').waitFor(); await layout('mfa-setup-refused');
      // Negative control: the old failed-enrollment screen offered a code form and reported Verified without a factor.
      if (await page.locator('input[autocomplete=one-time-code]').count()) {
        await page.locator('input[autocomplete=one-time-code]').fill('123456');
        await page.locator('form button[type=submit]').click();
        await page.waitForTimeout(900);
      }
      assert(await page.locator('[data-account-result=home]').count() === 0, 'Failed enrollment reported verified without an enrollment factor.');
      assert((await page.evaluate(() => window.accountCalls.filter((call) => call.action === 'verify').length)) === 0, 'Failed enrollment tried to verify.');
      await retry().click(); await page.locator('input[autocomplete=one-time-code]').waitFor(); await layout('mfa-enroll-ready');
      await open('view=mfa&scenario=challenge&fail=verify');
      await page.getByLabel(lang === 'ar' ? 'رمز التحقق المكوّن من 6 أرقام' : '6-digit verification code').fill('123456');
      await page.getByRole('button', { name: lang === 'ar' ? 'التحقق من الرمز' : 'Verify code', exact: true }).click();
      await page.getByRole('alert').waitFor(); await layout('mfa-code-refused');
      assert(await page.locator('input[autocomplete=one-time-code]').inputValue() === '123456', 'Failed verification lost the entered code.');
      await retry().click(); await page.locator('[data-account-result=home]').waitFor();
      assert((await page.evaluate(() => window.accountCalls.filter((call) => call.action === 'verify').length)) === 2, 'Verification retry did not finish exactly once.');
      }
      // The real store waits for acknowledged writes. Synthetic REST is confined to this preview.
      const nameLabel = lang === 'ar' ? 'الاسم بالإنجليزية' : 'Name (English)';
      const saveLabel = lang === 'ar' ? 'حفظ البيانات' : 'Save details';
      const typedName = `TEST durable ${width} ${lang}`;
      await open('view=profile&fail=profile');
      await page.getByLabel(nameLabel, { exact: true }).fill(typedName);
      await open('view=health');
      await open('view=profile&fail=profile');
      assert(await page.getByLabel(nameLabel, { exact: true }).inputValue() === typedName, 'Profile leaving/reopening lost its non-secret name draft.');
      await page.getByRole('button', { name: saveLabel, exact: true }).click();
      assert(await page.getByLabel(nameLabel, { exact: true }).isDisabled(), 'Profile allows overwrite while its save is pending.');
      await page.getByRole('alert').filter({ hasText: lang === 'ar' ? /لم تُحفظ بياناتك/ : /were not saved/ }).waitFor();
      assert(await page.getByLabel(nameLabel, { exact: true }).inputValue() === typedName, 'Refused profile save lost the typed name.');
      assert(await page.getByRole('button', { name: saveLabel, exact: true }).isEnabled(), 'Refused optimistic profile save cannot retry.');
      const primarySave = await page.getByRole('button', { name: saveLabel, exact: true }).evaluate((el) => {
        const rect = el.getBoundingClientRect(), bar = el.closest('.standard-frame__bottom');
        return { main: el.classList.contains('standard-button--main'), height: rect.height, width: rect.width,
          fixed: bar ? getComputedStyle(bar).position === 'fixed' : false, top: rect.top, bottom: rect.bottom };
      });
      assert(primarySave.main, 'UI-AC-2: Profile has no main save action.');
      if (width < 768) assert(primarySave.fixed && primarySave.height >= 48 && primarySave.height <= 52 && primarySave.width >= width - 40 && primarySave.bottom <= 844 && primarySave.top > 650, `UI-AC-2: Phone save is not within thumb reach: ${JSON.stringify(primarySave)}`);
      await layout('profile-save-refused');
      await page.locator('.standard-failure-banner__close').click();
      assert(await page.getByRole('button', { name: saveLabel, exact: true }).isEnabled(), 'Dismissed refusal incorrectly marks an unacknowledged optimistic name as saved (BW-AC-1).');
      assert((await page.evaluate(() => window.accountCalls.filter((call) => call.action === 'profile-save').length)) === 1, 'Closing the failure banner silently retried a profile write.');
      await page.getByRole('button', { name: saveLabel, exact: true }).click();
      await page.waitForFunction(() => window.accountCalls.filter((call) => call.action === 'profile-save').length === 2);
      await page.waitForFunction((name) => JSON.parse(localStorage.getItem('account-preview-user') || 'null')?.name_en === name, typedName);
      await page.waitForFunction(() => !document.querySelector('input[disabled]'));
      await page.reload({ waitUntil: 'networkidle' });
      assert(await page.getByLabel(nameLabel, { exact: true }).inputValue() === typedName, 'Acknowledged profile name was not retained after reopen.');
      await layout('profile-reopened');
      await open('view=profile&fail=factors');
      await page.getByRole('alert').filter({ hasText: lang === 'ar' ? /تحميل طرق التحقق/ : /load verification methods/ }).waitFor();
      await retry().click();
      await page.getByRole('button', { name: lang === 'ar' ? 'حذف طريقة التحقق' : 'Remove method', exact: true }).waitFor();
      await open('view=profile&fail=unenroll');
      await page.getByRole('button', { name: lang === 'ar' ? 'حذف طريقة التحقق' : 'Remove method', exact: true }).click();
      let dialog = page.getByRole('dialog');
      await dialog.locator('input').fill('TEST authenticator');
      await dialog.getByRole('button', { name: lang === 'ar' ? 'حذف طريقة التحقق' : 'Remove verification method', exact: true }).click();
      await dialog.getByRole('alert').waitFor();
      assert(await dialog.locator('input').inputValue() === 'TEST authenticator', 'Failed method removal lost its typed confirmation.');
      await layout('verification-removal-refused');
      await dialog.getByRole('button', { name: lang === 'ar' ? 'حذف طريقة التحقق' : 'Remove verification method', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
      await page.getByRole('button', { name: lang === 'ar' ? 'تفعيل التحقق بخطوتين' : 'Set up two-step verification', exact: true }).waitFor();
      await open('view=profile&fail=refresh-factors');
      await page.getByRole('button', { name: lang === 'ar' ? 'حذف طريقة التحقق' : 'Remove method', exact: true }).click();
      dialog = page.getByRole('dialog');
      await dialog.locator('input').fill('TEST authenticator');
      await dialog.getByRole('button', { name: lang === 'ar' ? 'حذف طريقة التحقق' : 'Remove verification method', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
      await page.getByRole('alert').filter({ hasText: lang === 'ar' ? /تحميل طرق التحقق/ : /load verification methods/ }).waitFor();
      assert((await page.evaluate(() => window.accountCalls.filter((call) => call.action === 'unenroll').length)) === 1, 'An acknowledged removal was attempted twice after refresh failed.');
      await retry().click();
      await page.getByRole('button', { name: lang === 'ar' ? 'تفعيل التحقق بخطوتين' : 'Set up two-step verification', exact: true }).waitFor();
      await open('view=health&fail=health');
      await page.getByRole('alert').waitFor(); await layout('health-load-refused');
      await retry().click();
      await page.getByText('TEST-read-only-job', { exact: true }).waitFor();
      const healthHeadings = await page.locator('h2').evaluateAll((nodes) => nodes.map((node) => ({ font: getComputedStyle(node).fontSize, weight: getComputedStyle(node).fontWeight })));
      assert(healthHeadings.length >= 7 && healthHeadings.every((heading) => heading.font === '20px' && Number(heading.weight) >= 700), `UI-AC-1 Health hierarchy: ${JSON.stringify(healthHeadings)}`);
      await layout('health-read-only');
      await open('view=logs&fail=log-load');
      await page.getByRole('alert').waitFor(); await layout('activity-load-refused');
      await retry().click();
      const activity = lang === 'ar' ? 'نشاط تجريبي 1' : 'TEST activity 1';
      const search = page.getByLabel(lang === 'ar' ? 'بحث في سجل النشاط' : 'Search activity log', { exact: true });
      await page.getByText(activity, { exact: true }).first().waitFor();
      await search.fill(activity);
      await page.waitForTimeout(450);
      // Retain the real list query while removing only the synthetic one-shot failure before reopen.
      await page.evaluate(() => { const url = new URL(location.href); url.searchParams.delete('fail'); history.replaceState(null, '', url); });
      const urlAfterFilter = page.url();
      await page.reload({ waitUntil: 'networkidle' });
      await page.locator('.standard-data-list__card-open, .standard-data-list__row-open').first().waitFor();
      assert(await search.inputValue() === activity && page.url() === urlAfterFilter, 'Activity search did not survive reload.');
      assert(await page.getByText(activity, { exact: true }).count() > 0 && await page.getByRole('alert').count() === 0, 'Filtered activity was not available after reopen.');
      await layout('activity-filter-reopened');
      await search.fill(''); await page.waitForTimeout(400);
      await open('view=logs&fail=log-delete');
      await page.getByText(activity, { exact: true }).first().waitFor();
      if (width < 768) await page.locator('.standard-data-list__card-open').first().click();
      await page.getByRole('button', { name: lang === 'ar' ? 'حذف هذا السجل' : 'Delete this entry', exact: true }).click();
      dialog = page.getByRole('dialog');
      assert(await dialog.count() === 1, 'Deleting activity created competing dialogs.');
      await dialog.locator('input').fill(activity);
      await dialog.getByRole('button', { name: lang === 'ar' ? 'حذف السجلات المحددة' : 'Delete confirmed entries', exact: true }).click();
      await dialog.getByRole('alert').waitFor();
      assert(await dialog.locator('input').inputValue() === activity, 'Refused activity delete lost its confirmation.');
      await layout('activity-delete-refused');
      await dialog.getByRole('button', { name: lang === 'ar' ? 'حذف السجلات المحددة' : 'Delete confirmed entries', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
      await page.reload({ waitUntil: 'networkidle' });
      await page.getByText(lang === 'ar' ? 'نشاط تجريبي 2' : 'TEST activity 2', { exact: true }).first().waitFor();
      assert(await page.getByText(activity, { exact: true }).count() === 0, 'Deleted activity returned after reload.');
      await layout('activity-delete-reopened');
      const laterActivity = lang === 'ar' ? 'نشاط تجريبي 2' : 'TEST activity 2';
      // This case has its own successful DELETE, separate from the earlier one-shot refusal URL.
      await open('view=logs');
      await page.getByText(laterActivity, { exact: true }).first().waitFor();
      // A WhatsApp row and a row of a category the screen doesn't know draw as labels; neither breaks the page.
      for (const label of lang === 'ar' ? ['واتساب', 'أخرى'] : ['WhatsApp', 'Other']) await page.getByText(label, { exact: true }).first().waitFor();
      await page.evaluate(() => window.accountHoldNextLogRead());
      await page.getByRole('button', { name: lang === 'ar' ? 'تحديث' : 'Refresh', exact: true }).click();
      await page.waitForFunction(() => window.accountHeldRead.pending);
      if (width < 768) await page.locator('.standard-data-list__card-open').first().click();
      await page.getByRole('button', { name: lang === 'ar' ? 'حذف هذا السجل' : 'Delete this entry', exact: true }).click();
      dialog = page.getByRole('dialog');
      await dialog.locator('input').fill(laterActivity);
      await dialog.getByRole('button', { name: lang === 'ar' ? 'حذف السجلات المحددة' : 'Delete confirmed entries', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
      assert(await page.getByText(laterActivity, { exact: true }).count() === 0, 'Acknowledged deletion did not remove the later row.');
      await page.evaluate(() => window.accountReleaseLogRead());
      await page.waitForFunction(() => !window.accountHeldRead.pending);
      await page.waitForTimeout(300);
      assert(await page.getByText(laterActivity, { exact: true }).count() === 0, 'RV-AC-1: Delayed refresh restored an acknowledged deleted row.');
      assert(await page.evaluate(() => !JSON.parse(localStorage.getItem('account-preview-logs') || '[]').some((row) => row.id.endsWith('21'))), 'Synthetic backend retained the deleted row.');
      await layout('activity-delayed-read-after-delete');

      await open('view=logs&scenario=empty');
      await page.getByText(lang === 'ar' ? 'ستظهر سجلات النشاط هنا تلقائياً عند حدوثها.' : 'Activity entries will appear here as they happen.', { exact: true }).waitFor();
      await layout('activity-empty');
      }
      assert(errors.length === 0, `${width}/${lang}: browser errors ${errors.join(' | ')}`);
      assert(external.length === 0, `${width}/${lang}: external/API requests ${external.join(' | ')}`);
      evidence.runs.push(run); await page.close();
      console.log(`ok accounts ${width}/${lang}: ${mfaControlOnly ? 'MFA negative control' : operationsOnly ? 'profile, verification removal, health and activity persistence/refusal/retry' : 'auth and account operations'}; no external requests`);
    }
    if (process.env.ACCOUNT_EVIDENCE_DIR) writeFileSync(join(process.env.ACCOUNT_EVIDENCE_DIR, 'results.json'), JSON.stringify(evidence, null, 2));
    console.log('Account rendered checks passed (Arabic/English at phone390 and desktop1366; simulated authentication only).');
  } finally { if (browser) await browser.close(); child.kill('SIGTERM'); }
}
main().catch((error) => { console.error(error.stack || error.message); process.exitCode = 1; });
