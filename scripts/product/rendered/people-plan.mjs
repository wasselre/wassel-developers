#!/usr/bin/env node
/** Real People/Plan components; SIMULATED fake receipts only, all external traffic blocked. */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { freePort } from '../check-design-rendered.mjs';
const root = fileURLToPath(new URL('../../..', import.meta.url));
const preview = '/design-standard-people-plan-preview.html';
const evidence = { kind: 'SIMULATED People/Plan real components, local fake SDK receipts; no actual business or security changes', runs: [] };
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const evidenceDir = process.env.PEOPLE_PLAN_EVIDENCE_DIR;
async function main() {
  const executablePath = [process.env.DESIGN_BROWSER_EXE, chromium.executablePath(), '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium'].find((p) => p && existsSync(p));
  assert(executablePath, 'No private headless browser.');
  const port = await freePort(), origin = `http://127.0.0.1:${port}`, ref = 'fakeabcdefghijklmno1';
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--config', 'src/dev/screens/people-plan/vite.config.mjs', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: root, stdio: 'ignore', env: { ...process.env, APP_PROJECT_REF: ref, VITE_APP_PROJECT_REF: ref, SUPABASE_URL: `https://${ref}.supabase.co`, VITE_SUPABASE_URL: `https://${ref}.supabase.co`, VITE_SUPABASE_ANON_KEY: 'synthetic-people-plan-key', APP_ORIGIN: origin, APP_ENVIRONMENT: 'development' },
  });
  let browser;
  try {
    let ready = false;
    for (let i = 0; i < 120; i++) { assert(server.exitCode === null, 'Private Vite stopped.'); try { if ((await fetch(origin + preview)).ok) { ready = true; break; } } catch {} await new Promise((resolve) => setTimeout(resolve, 250)); }
    assert(ready, 'People/plan preview did not start.');
    browser = await chromium.launch({ executablePath, headless: true });
    for (const width of (process.argv.includes('--desktop-ar') ? [1366] : [390, 1366])) for (const lang of (process.argv.includes('--desktop-ar') ? ['ar'] : ['ar', 'en'])) {
      const page = await browser.newPage({ viewport: { width, height: width < 768 ? 844 : 900 } });
      const errors = [], external = [], run = { width, lang, scenarios: [] };
      page.on('pageerror', (error) => errors.push(error.message));
      await page.route('**/*', (route) => { const url = new URL(route.request().url()); if (url.origin !== origin || url.pathname.startsWith('/api/')) { external.push(url.origin + url.pathname); return route.abort(); } return route.continue(); });
      const t = (en, ar) => lang === 'ar' ? ar : en;
      const open = async (query = '') => { await page.goto(`${origin}${preview}?lang=${lang}&${query}`, { waitUntil: 'networkidle' }); await page.locator('h1').waitFor(); await page.evaluate(() => document.fonts.ready); };
      const layout = async (name) => {
        const result = await page.evaluate(() => {
          const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !el.closest('[inert],[aria-hidden=true]'); };
          const dialogs = [...document.querySelectorAll('[role=dialog]')].filter(visible), scope = dialogs.at(-1) ?? document.querySelector('main');
          return { overflow: document.documentElement.scrollWidth - innerWidth, dialogs: dialogs.length, modals: dialogs.filter((node) => node.getAttribute('aria-modal') === 'true').length, anchoredPickers: dialogs.filter((node) => node.classList.contains('standard-picker-panel')).length,
            tiny: [...scope.querySelectorAll('button,a[href]')].filter(visible).filter((el) => el.getBoundingClientRect().height < (innerWidth < 768 ? 43.5 : 39.5)).map((el) => el.textContent.trim() || el.getAttribute('aria-label')),
            h1Count: document.querySelectorAll('main h1').length,
            phoneTask: innerWidth < 768 ? [...document.querySelectorAll('.standard-frame__phone-action .standard-button--main')].filter(visible).map((button) => ({ width: button.getBoundingClientRect().width, height: button.getBoundingClientRect().height })) : [],
            primary: [...scope.querySelectorAll('.standard-button--main')].filter(visible).length,
            descriptions: [...scope.querySelectorAll('.standard-tick__description')].filter(visible).map((node) => ({ text: node.textContent, width: node.clientWidth, scrollWidth: node.scrollWidth, height: node.clientHeight, scrollHeight: node.scrollHeight })),
            pickerBounds: [...document.querySelectorAll('.standard-picker-panel')].filter(visible).map((node) => {
              const bounds = (element) => { const rect = element.getBoundingClientRect(); return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }; };
              return { panel: bounds(node), search: node.querySelector('input') ? bounds(node.querySelector('input')) : null, close: node.querySelector('.standard-picker-panel__header button') ? bounds(node.querySelector('.standard-picker-panel__header button')) : null, viewport: innerWidth };
            }),
            native: scope.querySelectorAll('select,input[type=date],input[type=time],input[type=datetime-local]').length,
            unnamed: [...scope.querySelectorAll('input:not([type=hidden])')].filter(visible).filter((el) => !el.labels?.length && !el.getAttribute('aria-label')).length,
            fonts: [...scope.querySelectorAll('h1,h2,p,label,input,button,td,th')].filter(visible).filter((el) => !getComputedStyle(el).fontFamily.toLowerCase().includes('tajawal')).map((el) => el.textContent.trim().slice(0,40)),
            eastern: /[٠-٩۰-۹]/.test(scope.innerText), raw: /42501|private fixture refusal/.test(scope.innerText) };
        });
        if (evidenceDir) { mkdirSync(evidenceDir, { recursive: true }); await page.screenshot({ path: join(evidenceDir, `${name}-${width}-${lang}.png`), fullPage: result.modals === 0 && result.anchoredPickers === 0, animations: 'disabled' }); }
        assert(result.overflow <= 1 && result.modals <= 1 && result.anchoredPickers <= 1 && result.dialogs <= result.modals + result.anchoredPickers && !result.tiny.length && result.primary <= 1 && result.h1Count === 1 && result.descriptions.every((description) => description.scrollWidth <= description.width + 1 && description.scrollHeight <= description.height + 1) && result.phoneTask.every((button) => button.width >= width - 33 && button.height >= 48 && button.height <= 52) && !result.native && !result.unnamed && !result.fonts.length && !result.eastern && !result.raw, `${name}/${width}/${lang}: ${JSON.stringify(result)}`);
        assert(result.pickerBounds.every((picker) => [picker.panel, picker.search, picker.close].filter(Boolean).every((rect) => rect.left >= -1 && rect.right <= picker.viewport + 1)), `${name}/${width}/${lang}: picker essential controls outside viewport ${JSON.stringify(result.pickerBounds)}`);
        run.scenarios.push({ name, ...result });
      };
      const retry = () => page.getByRole('button', { name: lang === 'ar' ? /^إعادة المحاولة$/ : /^(Try again|Retry)$/, exact: true }).first();
      const calls = (action) => page.evaluate((name) => window.peoplePlanCalls.filter((entry) => entry.action === name), action);
      const dialog = () => page.getByRole('dialog');
      const editPerson = async (n = 1) => { await page.getByRole('group', { name: t(`Actions for TEST person ${n}`, `إجراءات شخص تجريبي ${n}`), exact: true }).getByRole('button', { name: t('Edit person', 'تعديل الشخص'), exact: true }).click(); await dialog().waitFor(); };
      const nameField = () => page.getByRole('textbox', { name: t('Name (English)', 'الاسم (العربية)'), exact: true });
      const longFeaturePicker = async () => {
        await open('view=ai'); await page.getByRole('heading', { name: t('Each AI action', 'كل عملية ذكاء اصطناعي'), exact: true }).waitFor();
        await page.getByRole('button', { name: new RegExp(t('Feature', 'الميزة')) }).click(); await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'combobox');
        assert(await page.getByRole('option').count() === 14, 'AI fixture must match actual13features plusAll, exercising searchable14option path.');
        await layout('ai-realistic-long-feature-picker');
        if (width >= 768) {
          await page.setViewportSize({ width: 1280, height: 900 }); await page.waitForTimeout(80); await layout('ai-long-picker-resized');
          await page.setViewportSize({ width, height: 900 }); await page.waitForTimeout(80); await layout('ai-long-picker-restored');
          await page.locator('.standard-picker-panel__header button').click(); assert(await page.getByRole('dialog').count() === 0, 'Visible long-picker Close did not close it.');
          await page.getByRole('button', { name: new RegExp(t('Feature', 'الميزة')) }).click(); await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'combobox');
        }
        await page.keyboard.press('Escape'); assert(await page.getByRole('dialog').count() === 0, 'Long feature picker did not close with Escape.');
        if (width >= 768) { await page.waitForFunction(() => document.activeElement?.hasAttribute('data-picker-trigger')); }

      };
      if (process.argv.includes('--picker-only')) { await longFeaturePicker(); assert(!errors.length && !external.length, JSON.stringify({ errors, external })); await page.close(); evidence.runs.push(run); continue; }
      await longFeaturePicker();
      await open('embedded=1'); await layout('people-embedded-list'); await editPerson(); await layout('person-embedded-editor'); await page.keyboard.press('Escape');
      await open(); await layout('people-list');
      await editPerson(); await nameField().fill('TEST kept person draft'); await layout('person-editor');
      await page.keyboard.press('Escape'); await dialog().waitFor({ state: 'hidden' });
      await page.waitForTimeout(80); const returnedFocus = await page.evaluate(() => ({ text: document.activeElement?.textContent.trim(), html: document.activeElement?.outerHTML?.slice(0,500), group: document.activeElement?.closest('[role=group]')?.getAttribute('aria-label') })); assert(returnedFocus.text === t('Edit person', 'تعديل الشخص'), `Editor focus: ${JSON.stringify(returnedFocus)}`);
      await editPerson(); assert(await nameField().inputValue() === 'TEST kept person draft', 'Closing discarded a person draft.');
      await page.keyboard.press('Escape');
      await open('fail=person-save'); await editPerson(); await nameField().fill('TEST refused person draft');
      await dialog().getByRole('button', { name: t('Save', 'حفظ'), exact: true }).click();
      await page.getByRole('alert').waitFor(); assert(await nameField().inputValue() === 'TEST refused person draft', 'A refused person write lost values.');
      assert((await calls('invite')).length === 0, 'An invitation ran before a roster acknowledgement.');
      await layout('person-save-refused'); await nameField().fill('TEST latest accepted person'); await retry().click();
      await page.waitForFunction(() => (JSON.parse(localStorage.getItem('people-plan-fixture-users')) ?? []).some((row) => row.name_en === 'TEST latest accepted person' || row.name_ar === 'TEST latest accepted person'));
      await dialog().waitFor({ state: 'hidden' }); await page.reload({ waitUntil: 'networkidle' });
      assert(await page.getByText('TEST latest accepted person', { exact: true }).count() > 0, 'Acknowledged person name did not reopen.');
      await layout('person-saved-reloaded');
      await open('fail=invite'); await page.getByRole('button', { name: t('New person', 'شخص جديد'), exact: true }).click();
      await nameField().fill('TEST invite once'); await page.getByRole('textbox', { name: t('Email', 'البريد الإلكتروني'), exact: true }).fill('new-person@example.invalid');
      await dialog().getByRole('button', { name: t('Save', 'حفظ'), exact: true }).click(); await page.getByRole('alert').waitFor();
      const writesBefore = (await calls('person-save')).length;
      await retry().click(); await page.getByRole('textbox', { name: t('Invitation link', 'رابط الدعوة'), exact: true }).waitFor();
      assert((await calls('person-save')).length === writesBefore && (await calls('invite')).length === 2, 'Invitation retry repeated an acknowledged roster write or omitted retry.');
      await layout('invitation-ready');
      const invitationLink = page.getByRole('textbox', { name: t('Invitation link', 'رابط الدعوة'), exact: true });
      assert(await invitationLink.evaluate((node) => node.readOnly && node.selectionStart === 0 && node.selectionEnd === node.value.length), 'Manual invitation link is not readonly/selectable.');
      await page.evaluate(() => { let attempts = 0; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (value) => { if (!attempts++) throw new Error('SIMULATED clipboard refusal'); window.syntheticCopiedLink = value; } } }); });
      await page.getByRole('button', { name: t('Copy invitation link', 'نسخ رابط الدعوة'), exact: true }).click(); await page.getByRole('alert').waitFor(); await layout('invitation-copy-refused');
      await retry().click(); assert(await page.evaluate(() => window.syntheticCopiedLink === 'https://invite.invalid/synthetic-only'), 'Clipboard retry did not use the retained invitation link.');
      await page.getByRole('button', { name: t('Copied', 'تم النسخ'), exact: true }).waitFor(); await page.keyboard.press('Escape');
      await open('fail=person-delete,identity-delete');
      await page.getByRole('group', { name: t('Actions for TEST person 3', 'إجراءات شخص تجريبي 3'), exact: true }).getByRole('button', { name: t('Delete person', 'حذف الشخص'), exact: true }).click();
      const typed = page.locator('.standard-confirm__field input'); await typed.fill('wrong');
      const remove = () => dialog().getByRole('button', { name: t('Delete person and login identity', 'حذف الشخص وهوية دخوله'), exact: true });
      assert(await remove().isDisabled(), 'Wrong typed name enabled permanent deletion.'); await layout('person-delete-wrong-name');
      await typed.fill(t('TEST person 3', 'شخص تجريبي 3')); await remove().click(); await page.getByRole('alert').waitFor();
      assert((await calls('identity-delete')).length === 0, 'Login identity deletion ran before refused roster deletion.');
      assert(await page.evaluate(() => (JSON.parse(localStorage.getItem('people-plan-fixture-users')) ?? []).some((row) => row.email === 'person-3@example.invalid')), 'Refused roster removal deleted the person.');
      await remove().click(); await page.getByText(t('The person left the roster, but the login identity was not deleted. Retry removes only the login identity.', 'حُذف الشخص من القائمة، لكن لم تُحذف هوية الدخول. إعادة المحاولة تحذف هوية الدخول فقط.'), { exact: true }).waitFor();
      assert((await calls('person-delete')).length === 2 && (await calls('identity-delete')).length === 1, 'Partial removal did not stop at the unfinished identity step.');
      await page.keyboard.press('Escape');
      await page.evaluate(() => { const url = new URL(location.href); url.searchParams.delete('fail'); history.replaceState(null, '', url); });
      await page.reload({ waitUntil: 'networkidle' });
      await page.getByRole('button', { name: t('Open delete question', 'فتح سؤال الحذف'), exact: true }).click(); await typed.fill(t('TEST person 3', 'شخص تجريبي 3')); await remove().click(); await dialog().waitFor({ state: 'hidden' });
      assert((await calls('person-delete')).length === 0 && (await calls('identity-delete')).length === 1, 'Reloaded cleanup repeated acknowledged roster removal instead of only finishing identity cleanup.');
      assert(await page.evaluate(() => !Object.keys(localStorage).some((key) => key.endsWith(':standard-draft:people-login-cleanup'))), 'Acknowledged cleanup receipt was not cleared.');
      await layout('person-delete-partial-recovered');
      await open('role=viewer'); await editPerson(4);
      const accountChoices = dialog().getByRole('radiogroup', { name: t('Account type', 'نوع الحساب'), exact: true }).getByRole('radio');
      assert(await accountChoices.count() > 0 && await accountChoices.evaluateAll((nodes) => nodes.every((node) => node.disabled)), 'A non-owner editor can change an existing account type.'); await layout('person-existing-type-guard'); await page.keyboard.press('Escape');
      await open('scenario=many-profiles'); await page.getByRole('button', { name: t('New person', 'شخص جديد'), exact: true }).click(); await nameField().fill('TEST nested picker draft');
      await dialog().getByRole('button', { name: new RegExp(t('Account type', 'نوع الحساب')) }).click(); await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'combobox'); await layout('person-profile-search-picker');
      await page.keyboard.press('Escape'); assert(await nameField().inputValue() === 'TEST nested picker draft' && await dialog().count() === 1, 'Picker Back lost the parent editor or typed values.'); await page.keyboard.press('Escape');
      await open('view=plan&fail=summary'); await page.getByRole('alert').waitFor(); await layout('plan-read-failure'); await retry().click();
      await page.getByText(t('For information only; nothing is charged.', 'للعلم فقط، لا يُخصم شيء.'), { exact: false }).waitFor(); await layout('plan-shadow-gate');
      for (const tab of ['subscriptions', 'usage', 'storage', 'statements', 'settings']) {
        await open(`view=plan&tab=${tab}`); await page.waitForTimeout(450); await layout(`plan-${tab}`);
      }
      await open('view=plan&tab=usage&fail=usage'); await page.getByRole('alert').waitFor(); await retry().click();
      await page.getByRole('heading', { name: t('Usage by service', 'الاستخدام حسب الخدمة'), exact: true }).waitFor();
      const month = page.getByRole('button', { name: t('Usage month', 'شهر الاستخدام'), exact: false });
      await month.click(); await dialog().waitFor(); await layout('plan-month-picker'); await page.keyboard.press('Escape');
      await open('view=plan&tab=settings&fail=settings-save');
      const low = page.getByLabel(t('Low-balance amount', 'مبلغ انخفاض الرصيد'), { exact: true }); await low.fill('500.25');
      await page.getByRole('alert').waitFor(); assert((await low.inputValue()).replaceAll(',', '') === '500.25', 'Settings refusal lost amount.');
      await layout('plan-settings-save-refused'); await low.fill('550.75');
      await page.getByRole('button', { name: t('Save now', 'حفظ الآن'), exact: true }).click();
      await page.waitForFunction(() => JSON.parse(localStorage.getItem('people-plan-fixture-settings'))?.low_balance_sar === 550.75);
      await page.reload({ waitUntil: 'networkidle' }); assert((await low.inputValue()).replaceAll(',', '') === '550.75', 'Retried settings did not read back latest amount.');
      await layout('plan-settings-reloaded');
      await open('view=plan&simulated-billing=1&fail=topup&delay=700');
      await page.getByRole('button', { name: t('Top up', 'شحن المحفظة'), exact: true }).click();
      const amount = dialog().getByLabel(t('Amount before VAT (SAR)', 'المبلغ قبل الضريبة (ر.س)'), { exact: true });
      await amount.fill('100.001'); await dialog().getByRole('button', { name: t('Continue to payment', 'المتابعة إلى الدفع'), exact: true }).click();
      assert((await calls('topup')).length === 0, 'Invalid halala precision reached the payment API.');
      await amount.fill('100.01'); await dialog().getByRole('button', { name: t('Continue to payment', 'المتابعة إلى الدفع'), exact: true }).click(); await page.keyboard.press('Escape');
      assert(await dialog().count() === 1 && await amount.isDisabled(), 'Pending payment allowed dismissal or edits.'); await page.getByRole('alert').waitFor();
      assert((await amount.inputValue()).replaceAll(',', '') === '100.01', 'Payment refusal lost amount.'); await layout('plan-payment-refused');
      await amount.fill('200.02'); await retry().click(); await page.waitForURL((url) => url.searchParams.get('synthetic-payment') === '1');
      await open('view=plan&tab=subscriptions&simulated-billing=1&fail=request,cancel'); await page.getByRole('button', { name: t('Add pack', 'إضافة الحزمة'), exact: true }).click();
      assert(await dialog().getByRole('button', { name: t('Not now', 'ليس الآن'), exact: true }).evaluate((node) => document.activeElement === node), 'Financial question did not focus its safe choice.');
      const addPack = () => dialog().getByRole('button', { name: t('Add pack; nothing is charged now', 'إضافة الحزمة، لن يُخصم شيء الآن'), exact: true });
      await addPack().click(); await page.getByRole('alert').waitFor(); assert(await dialog().count() === 1 && (await calls('request')).length === 1, 'Refused pack addition closed its financial question.'); await layout('plan-pack-refused');
      await addPack().click(); await dialog().waitFor({ state: 'hidden' }); assert((await calls('request')).length === 2, 'Pack retry duplicated commands.');
      await page.getByRole('button', { name: t('Cancel at period end', 'إلغاء في نهاية الفترة'), exact: true }).click();
      await dialog().getByRole('button', { name: t('Cancel subscription', 'إلغاء الاشتراك'), exact: true }).click(); await page.getByRole('alert').waitFor(); await layout('plan-cancellation-refused');
      await dialog().getByRole('button', { name: t('Cancel subscription', 'إلغاء الاشتراك'), exact: true }).click(); await dialog().waitFor({ state: 'hidden' });
      assert((await calls('cancel')).length === 2 && await page.getByText(t('Ends this period', 'ينتهي في نهاية الفترة'), { exact: true }).count() === 1, 'Confirmed cancellation did not read back its end-period state.');
      await open('view=ai&fail=ai-load'); await page.getByRole('alert').first().waitFor(); await layout('ai-read-failure'); await retry().click();
      await page.getByRole('heading', { name: t('This month', 'هذا الشهر'), exact: true }).waitFor(); await layout('ai-loaded');
      await page.getByRole('button', { name: new RegExp(t('Month', 'الشهر')) }).first().click(); await dialog().waitFor(); await layout('ai-month-picker'); await page.keyboard.press('Escape');
      await open('view=ai&fail=ai-feature');
      await page.getByRole('button', { name: t('Pause WhatsApp assistant', 'إيقاف مساعد واتساب'), exact: true }).click(); await dialog().waitFor();
      assert(await dialog().getByRole('button', { name: t('Keep it on', 'إبقاؤه يعمل'), exact: true }).evaluate((node) => document.activeElement === node), 'AI pause question did not focus the visible safe choice.');
      await layout('ai-pause-question'); await dialog().getByRole('button', { name: t('Pause the assistant', 'إيقاف المساعد'), exact: true }).click();
      await page.getByRole('alert').waitFor(); assert(await dialog().count() === 1, 'Failed AI pause closed its question.'); await retry().click(); await dialog().waitFor({ state: 'hidden' });
      assert((await calls('ai-feature')).length === 2, 'AI feature failure/retry made unexpected writes.'); await layout('ai-pause-recovered');
      await open('view=ai&fail=ai-save');
      const ceiling = page.getByLabel(t('Monthly ceiling (SAR, before VAT)', 'السقف الشهري (ريال، قبل الضريبة)'), { exact: true });
      await ceiling.fill('350'); await page.getByRole('button', { name: t('Save', 'حفظ'), exact: true }).click(); await page.getByRole('alert').waitFor();
      assert(await ceiling.inputValue() === '350', 'AI refusal lost raw configured ceiling.'); await layout('ai-settings-refused');
      await ceiling.fill('375.25'); await retry().click(); await page.waitForFunction(() => JSON.parse(localStorage.getItem('people-plan-fixture-ai'))?.settings.ceiling_sar === 375.25);
      assert((await calls('ai-save')).map((entry) => entry.value.ceiling).join(',') === '350,375.25', 'AI retry used an earlier or effective-credit ceiling.');
      await page.reload({ waitUntil: 'networkidle' }); assert(await ceiling.inputValue() === '375.25', 'AI configured ceiling did not read back after reload.'); await layout('ai-settings-reloaded');
      await page.goto(`${origin}/settings/ai-usage/invoice/synthetic-A?lang=${lang}&view=ai`, { waitUntil: 'networkidle' }); await page.locator('article.ai-invoice').waitFor(); await layout('ai-invoice-chrome');
      const article = await page.locator('article.ai-invoice').innerText(); await page.emulateMedia({ media: 'print' });
      assert(await page.locator('.ai-noprint').first().isVisible() === false && await page.locator('article.ai-invoice').isVisible(), 'Print exposes app chrome or hides company invoice.');
      assert(await page.locator('article.ai-invoice').innerText() === article, 'Printing changed invoice content.'); await page.emulateMedia({ media: 'screen' });
      assert(errors.length === 0 && external.length === 0, `Browser errors/external requests: ${JSON.stringify({ errors, external })}`);
      evidence.runs.push(run); await page.close();
    }
    if (evidenceDir) writeFileSync(join(evidenceDir, 'results.json'), JSON.stringify(evidence, null, 2));
    console.log(`People/Plan: PASS ${evidence.runs.length} layouts, ${evidence.runs.reduce((n, r) => n + r.scenarios.length, 0)} states; all persistence is SIMULATED.`);
  } finally { await browser?.close(); server.kill('SIGTERM'); }
}
main().catch((error) => { console.error(error.stack ?? error); process.exitCode = 1; });
