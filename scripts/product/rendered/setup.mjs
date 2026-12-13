#!/usr/bin/env node
/** Actual Setup components, entirely SIMULATED local receipts. No RLS or actual delivery claims. */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { freePort } from '../check-design-rendered.mjs';
const root = fileURLToPath(new URL('../../..', import.meta.url)), preview = '/design-standard-setup-preview.html';
const evidence = { kind: 'SIMULATED actual Setup components; local fake receipts, external/API traffic blocked', runs: [] };
const dir = process.env.SETUP_EVIDENCE_DIR;
const assert = (condition, message) => { if (!condition) throw new Error(message); };
async function main() {
  const executablePath = [process.env.DESIGN_BROWSER_EXE, chromium.executablePath(), '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium'].find((path) => path && existsSync(path));
  assert(executablePath, 'Private headless browser unavailable.');
  const port = await freePort(), origin = `http://127.0.0.1:${port}`, ref = 'fakeabcdefghijklmno1';
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--config', 'src/dev/screens/setup/vite.config.mjs', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: root, stdio: 'ignore', env: { ...process.env, APP_PROJECT_REF: ref, VITE_APP_PROJECT_REF: ref, SUPABASE_URL: `https://${ref}.supabase.co`, VITE_SUPABASE_URL: `https://${ref}.supabase.co`, VITE_SUPABASE_ANON_KEY: 'synthetic-setup-key', APP_ORIGIN: origin, APP_ENVIRONMENT: 'development' } });
  let browser;
  try {
    let ready = false;
    for (let n = 0; n < 120; n++) { assert(server.exitCode === null, 'Private Setup server stopped.'); try { if ((await fetch(origin + preview)).ok) { ready = true; break; } } catch {} await new Promise((resolve) => setTimeout(resolve, 250)); }
    assert(ready, 'Private Setup server unavailable.'); browser = await chromium.launch({ executablePath, headless: true });
    for (const width of (process.argv.includes('--desktop-ar') ? [1366] : [390, 1366])) for (const lang of (process.argv.includes('--desktop-ar') ? ['ar'] : ['ar', 'en'])) {
      const page = await browser.newPage({ viewport: { width, height: width < 768 ? 844 : 900 } });
      const errors = [], external = [], run = { width, lang, scenarios: [] }; evidence.runs.push(run);
      page.on('pageerror', (error) => errors.push(error.message));
      await page.route('**/*', (route) => { const url = new URL(route.request().url()); if (url.origin !== origin || url.pathname.startsWith('/api/')) { external.push(url.origin + url.pathname); return route.abort(); } return route.continue(); });
      const t = (en, ar) => lang === 'ar' ? ar : en;
      const open = async (query = '') => { const url = `${origin}${preview}?lang=${lang}&${query}`; await page.goto(url, { waitUntil: 'networkidle' }); await page.evaluate(() => localStorage.clear()); await page.reload({ waitUntil: 'networkidle' }); await page.locator('h1').waitFor(); await page.evaluate(() => document.fonts.ready); assert(await page.evaluate(() => [...document.fonts].some((font) => /Tajawal/.test(font.family) && font.status === 'loaded')), 'Real app Tajawal face did not load.'); };
      const calls = (action) => page.evaluate((name) => window.setupCalls.filter((entry) => entry.action === name), action);
      const company = page.locator('#company-details'), team = page.locator('#invite-team');
      const name = () => company.getByRole('textbox', { name: t('Display name in English', 'الاسم التجاري بالإنجليزية'), exact: true });
      const save = () => company.getByRole('button', { name: t('Save company details', 'حفظ بيانات الشركة'), exact: true });
      const retry = (scope = page) => scope.getByRole('button', { name: t('Try again', 'إعادة المحاولة'), exact: true }).first();
      const layout = async (state) => {
        const metric = await page.evaluate(() => {
          const visible = (node) => { const rect = node.getBoundingClientRect(); return rect.width > 1 && rect.height > 1 && !node.closest('[inert],[aria-hidden=true],.sr-only'); };
          const scope = document.querySelector('main');
          return { overflow: document.documentElement.scrollWidth - innerWidth, h1: scope.querySelectorAll('h1').length,
            tiny: [...scope.querySelectorAll('button,a[href]')].filter(visible).filter((node) => node.getBoundingClientRect().height < (innerWidth < 768 ? 43.5 : 39.5)).map((node) => node.textContent.trim() || node.getAttribute('aria-label')),
            pickerBounds: [...document.querySelectorAll('.standard-picker-panel')].filter(visible).map((node) => { const r = node.getBoundingClientRect(); return { left: r.left, right: r.right, viewport: innerWidth }; }),
            native: scope.querySelectorAll('select,input[type=date],input[type=time],input[type=datetime-local]').length,
            unnamed: [...scope.querySelectorAll('input:not([type=hidden])')].filter(visible).filter((node) => !node.labels?.length && !node.getAttribute('aria-label')).length,
            primary: [...scope.querySelectorAll('.standard-button--main')].filter(visible).length,
            fonts: [...scope.querySelectorAll('h1,h2,h3,label,p,input,button')].filter(visible).filter((node) => !getComputedStyle(node).fontFamily.includes('Tajawal')).map((node) => node.tagName),
            raw: /SIMULATED (?:private|network) refusal|42501|permission_required/.test(scope.innerText), eastern: /[٠-٩]/.test(scope.innerText),
            hiddenText: [...scope.querySelectorAll('.standard-field__label,.standard-choice-buttons__label')].filter(visible).filter((node) => node.scrollWidth > node.clientWidth + 2).map((node) => node.textContent),
          };
        });
        assert(metric.overflow <= 1 && metric.h1 === 1 && !metric.tiny.length && !metric.native && !metric.unnamed && metric.primary <= 1 && !metric.fonts.length && !metric.raw && !metric.eastern && !metric.hiddenText.length, `${state}/${width}/${lang}: ${JSON.stringify(metric)}`);
        assert(metric.pickerBounds.every((rect) => rect.left >= 0 && rect.right <= rect.viewport), `${state}: picker outside viewport`);
        run.scenarios.push({ state, ...metric }); if (dir) { mkdirSync(dir, { recursive: true }); await page.screenshot({ path: join(dir, `${width}-${lang}-${state}.png`), fullPage: true, animations: 'disabled' }); }
      };
      try {
        await open(); await name().waitFor(); assert(await team.getByRole('alert').count() === 0 && (await calls('roles-read')).length === 0, 'An untouched invitation row invented a role-read failure.'); await layout('initial');
        assert(await save().isDisabled(), 'Unchanged company can be saved.');
        await name().fill('TEST retained Setup draft'); await layout('company-dirty'); await page.reload({ waitUntil: 'networkidle' });
        assert(await name().inputValue() === 'TEST retained Setup draft', 'Reload lost company draft.');
        await company.getByRole('button', { name: t('Discard changes', 'تراجع عن التغييرات'), exact: true }).click(); assert(await name().inputValue() === 'TEST company', 'Discard did not restore acknowledged company.');
        await name().fill('TEST saved Setup company'); await save().click(); await page.waitForFunction(() => JSON.parse(localStorage.getItem('setup-fixture-company'))?.display_name_en === 'TEST saved Setup company');
        await company.getByRole('button', { name: t('Saved', 'تم الحفظ'), exact: true }).waitFor(); await layout('company-acknowledged');
        assert(!await page.evaluate(() => Object.keys(localStorage).some((key) => key.endsWith(':standard-draft:setup-company-details'))), 'Acknowledged company draft remained.');
        await page.reload({ waitUntil: 'networkidle' }); assert(await name().inputValue() === 'TEST saved Setup company', 'Acknowledged company did not read back.');
        await open('fail=company-save'); await name().waitFor(); await name().fill('TEST refused draft'); await save().click(); await company.getByRole('alert').waitFor(); await layout('company-refused');
        assert(await name().inputValue() === 'TEST refused draft', 'Refused company lost draft.'); await name().fill('TEST latest retry'); await retry(company).click(); await page.waitForFunction(() => JSON.parse(localStorage.getItem('setup-fixture-company'))?.display_name_en === 'TEST latest retry');
        assert((await calls('company-save')).length === 2, 'Company retry did not issue exactly one fresh save.');
        await open('fail=refresh'); await name().waitFor(); await name().fill('TEST ack then read failure'); await save().click(); await company.getByText(t('Company details were saved, but setup progress could not be read. Refresh progress.', 'حُفظت بيانات الشركة، لكن لم يُقرأ تقدم الإعداد. أعد تحميل التقدم.'), { exact: true }).waitFor(); await layout('company-ack-refresh-failure');
        await retry(company).click(); await company.getByRole('alert').waitFor({ state: 'hidden' }); assert((await calls('company-save')).length === 1, 'Progress retry repeated an acknowledged billing save.');
        await open(); await name().waitFor(); await company.getByRole('textbox', { name: t('VAT number (15 digits)', 'الرقم الضريبي (15 رقماً)'), exact: true }).fill('123'); await save().click();
        await page.waitForFunction(() => document.activeElement?.id === 'setup-company-vat_number'); assert((await calls('company-save')).length === 0, 'Invalid VAT reached save.'); await layout('company-invalid');
        await company.getByRole('button', { name: t('More details', 'تفاصيل إضافية'), exact: true }).click(); await layout('company-more');
        await open('fail=company-upload'); await name().waitFor(); await company.getByRole('button', { name: t('More details', 'تفاصيل إضافية'), exact: true }).click();
        await company.locator('input[type=file]').setInputFiles({ name: 'synthetic.png', mimeType: 'image/png', buffer: Buffer.from('synthetic fixture') }); await company.getByRole('alert').waitFor(); await name().fill('TEST retained during upload'); await retry(company).click(); await company.locator('img').waitFor(); assert(await name().inputValue() === 'TEST retained during upload' && (await calls('company-upload')).length === 2, 'Upload retry lost fields or did not reuse file.'); await layout('company-upload-retried');
        await open('role=viewer'); await name().waitFor(); assert(await name().isDisabled() && !await save().count() && !await team.count(), 'Read-only Setup offers company save or invitations.'); await layout('readonly');
        await open('scenario=company-denied'); await page.getByText(t('You do not have access to company details. Ask a system administrator.', 'لا تملك صلاحية قراءة بيانات الشركة. اطلب الوصول من مدير النظام.'), { exact: true }).waitFor(); await layout('company-no-access');
        await open('fail=status'); await page.getByRole('alert').waitFor(); await layout('progress-read-refused'); await retry().click(); await name().waitFor();
        await open('role=none'); await page.getByText(t('You do not have access to Get started. Ask a system administrator.', 'لا تملك صلاحية قراءة دليل البدء. اطلب الوصول من مدير النظام.'), { exact: true }).waitFor(); await layout('progress-no-access');
        await open('scenario=empty'); await page.getByRole('button', { name: t('Copy access request', 'نسخ طلب الصلاحية'), exact: true }).waitFor();
        await page.evaluate(() => { let attempt = 0; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (value) => { if (!attempt++) throw new Error('clipboard fixture refusal'); window.setupCopied = value; } } }); });
        await page.getByRole('button', { name: t('Copy access request', 'نسخ طلب الصلاحية'), exact: true }).click(); await page.getByRole('alert').waitFor(); await layout('access-copy-refused'); await retry().click(); await page.getByRole('button', { name: t('Access request copied', 'نُسخ طلب الصلاحية'), exact: true }).waitFor(); assert(await page.evaluate(() => Boolean(window.setupCopied)), 'Access request falsely reported copied.');
        await open('fail=skip'); await name().waitFor();
        const project = () => page.locator('article').filter({ has: page.getByRole('heading', { name: t('A project to sell', 'مشروع للبيع'), exact: true }) });
        await project().getByRole('textbox').fill('TEST retained skip reason'); await project().getByRole('button', { name: t('Not needed', 'غير مطلوب'), exact: true }).click(); await page.getByRole('alert').waitFor(); await layout('skip-refused'); assert(await project().getByRole('textbox').inputValue() === 'TEST retained skip reason', 'Refused skip lost its reason.');
        await project().getByRole('textbox').fill('TEST latest reason'); await retry().click(); await page.locator('.standard-undo-bar').waitFor(); assert((await calls('skip')).at(-1).value.reason === 'TEST latest reason', 'Skip retry used stale reason.'); await layout('skip-acknowledged');
        await page.locator('.standard-undo-bar').getByRole('button', { name: t('Undo', 'تراجع'), exact: true }).click(); await page.locator('.standard-undo-bar').waitFor({ state: 'hidden' }); assert((await calls('unskip')).length === 1, 'Undo did not unskip.'); await layout('skip-undone');
        await open('hold=refresh&fail=unskip'); await name().waitFor(); await project().getByRole('textbox').fill('TEST undo while refresh pending'); await project().getByRole('button', { name: t('Not needed', 'غير مطلوب'), exact: true }).click(); await page.locator('.standard-undo-bar').waitFor(); await page.waitForFunction(() => window.setupCalls.some((entry) => entry.action === 'refresh'));
        await page.locator('.standard-undo-bar').getByRole('button', { name: t('Undo', 'تراجع'), exact: true }).click(); await page.locator('.standard-undo-bar [role=alert]').waitFor(); assert((await calls('unskip')).length === 1, 'Undo was blocked by a read-only progress refresh.'); await layout('undo-refused');
        await page.locator('.standard-undo-bar').getByRole('button', { name: t('Undo', 'تراجع'), exact: true }).click(); await page.waitForFunction(() => window.setupCalls.filter((entry) => entry.action === 'unskip').length === 2); await page.evaluate(() => window.setupRelease('refresh')); await page.locator('.standard-undo-bar').waitFor({ state: 'hidden' });
        await open('hold=refresh'); await name().waitFor();
        await project().getByRole('textbox').fill('TEST original acknowledged reason'); await project().getByRole('button', { name: t('Not needed', 'غير مطلوب'), exact: true }).click();
        await page.locator('.standard-undo-bar').waitFor(); await page.locator('.standard-undo-bar').waitFor({ state: 'hidden', timeout: 10000 });
        await project().getByRole('button', { name: t('Needed after all', 'مطلوب مرة أخرى'), exact: true }).click(); await page.locator('.standard-undo-bar').waitFor(); await layout('normal-unskip-undo-available');
        await page.locator('.standard-undo-bar').getByRole('button', { name: t('Undo', 'تراجع'), exact: true }).click(); await page.locator('.standard-undo-bar').waitFor({ state: 'hidden' });
        assert((await calls('skip')).length === 2 && (await calls('skip')).at(-1).value.reason === 'TEST original acknowledged reason', 'Unskip Undo did not restore the acknowledged skip reason.');
        await project().getByText('TEST original acknowledged reason', { exact: true }).waitFor(); await layout('normal-unskip-undone'); await page.evaluate(() => window.setupRelease('refresh'));
        await open('fail=roles-read'); await name().waitFor();
        const entry = (index = 0) => team.locator('article').nth(index);
        const fillEntry = async (index, email) => { const row = entry(index); await row.getByRole('textbox', { name: t('Name', 'الاسم'), exact: true }).fill(`TEST person ${index + 1}`); await row.getByRole('textbox', { name: t('Email', 'البريد الإلكتروني'), exact: true }).fill(email); await row.getByRole('radiogroup', { name: t('Workspace', 'مساحة العمل'), exact: true }).getByRole('radio', { name: t('TEST workspace 1', 'مساحة تجريبية 1'), exact: true }).click(); };
        const role = (index = 0) => entry(index).getByRole('radiogroup', { name: t('Role', 'الدور'), exact: true }).getByRole('radio', { name: t('TEST role 1', 'دور تجريبي 1'), exact: true });
        const send = () => team.getByRole('button', { name: t('Save members and send invitations', 'حفظ الأعضاء وإرسال الدعوات'), exact: true });
        await fillEntry(0, 'link@example.invalid'); await entry().getByRole('alert').waitFor(); assert(await send().isDisabled(), 'Unread roles allowed invitations.'); await layout('invitation-roles-refused'); await retry(entry()).click(); await role().click();
        const stableId = (await entry().getByRole('textbox', { name: t('Name', 'الاسم'), exact: true }).getAttribute('id')).replace('invite-name-', '');
        await page.reload({ waitUntil: 'networkidle' }); await role().or(entry().getByRole('alert')).first().waitFor(); assert(await entry().getByRole('textbox', { name: t('Email', 'البريد الإلكتروني'), exact: true }).inputValue() === 'link@example.invalid', 'Reload lost invitation draft.'); assert((await entry().getByRole('textbox', { name: t('Name', 'الاسم'), exact: true }).getAttribute('id')).endsWith(stableId), 'Reload replaced stable invitation identity.');
        // Failure is per browser load; explicitly retry the newly failed fresh role read.
        if (await entry().getByRole('alert').count()) await retry(entry()).click(); await role().waitFor();
        await team.getByRole('button', { name: t('Add another person', 'إضافة شخص آخر'), exact: true }).click(); await fillEntry(1, 'fail@example.invalid'); await role(1).click();
        await send().click(); await entry(0).getByRole('textbox', { name: t('One-use invitation link', 'رابط الدعوة لاستخدام واحد'), exact: true }).waitFor(); await entry(1).getByText(t('The invitation was not completed. The person and role may be saved; review the team before retrying.', 'لم تكتمل الدعوة. قد يكون الشخص والدور محفوظين؛ راجع الفريق ثم أعد المحاولة.'), { exact: true }).waitFor(); await layout('invitations-partial');
        assert((await calls('invite')).length === 2, 'Partial invitation batch did not process exactly its complete rows.'); await send().click(); await entry(1).getByRole('textbox', { name: t('One-use invitation link', 'رابط الدعوة لاستخدام واحد'), exact: true }).waitFor(); assert((await calls('invite')).length === 3, 'Retry repeated an acknowledged invitation.');
        assert(!await page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes('standard-draft:setup-team-entries')).some((key) => /invite.invalid/.test(localStorage.getItem(key)))), 'An invitation URL leaked into persistent drafts.');
        await page.evaluate(() => { let attempt = 0; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (value) => { if (!attempt++) throw new Error('clipboard fixture refusal'); window.setupCopied = value; } } }); });
        await entry(0).getByRole('button', { name: t('Copy link', 'نسخ الرابط'), exact: true }).click(); await team.getByRole('alert').waitFor(); await layout('invitation-copy-refused'); await retry(team).click(); await entry(0).getByRole('button', { name: t('Copied', 'تم النسخ'), exact: true }).waitFor();
        await open('role=no-members'); await name().waitFor(); await fillEntry(0, 'not-allowed@example.invalid'); await role().click(); assert(await send().isDisabled(), 'Missing member-management permission allowed invitations.'); await layout('invitation-permission-guard');
        await open(); await name().waitFor(); await team.getByRole('button', { name: t('Add another person', 'إضافة شخص آخر'), exact: true }).click(); await entry(1).getByRole('textbox', { name: t('Name', 'الاسم'), exact: true }).fill('TEST removed draft'); await entry(1).getByRole('button', { name: t('Remove person 2', 'حذف صف الشخص 2'), exact: true }).click(); await page.locator('.standard-undo-bar').getByRole('button', { name: t('Undo', 'تراجع'), exact: true }).click(); assert(await entry(1).getByRole('textbox', { name: t('Name', 'الاسم'), exact: true }).inputValue() === 'TEST removed draft', 'Draft row Undo did not restore its values.'); await layout('invitation-row-undone');
        await open('hold=company-save'); await name().waitFor(); await name().fill('TEST previous identity pending'); await save().click(); await page.waitForFunction(() => window.setupCalls.some((entry) => entry.action === 'company-save'));
        await page.evaluate(() => window.setupSwitchIdentity()); await page.waitForFunction(() => window.setupCalls.filter((entry) => entry.action === 'company-read').length === 2); await page.waitForTimeout(250);
        assert(await name().inputValue() === 'TEST company', 'A new identity restored the previous identity company draft.'); await page.evaluate(() => window.setupRelease('company-save')); await page.waitForTimeout(300);
        assert(await name().inputValue() === 'TEST company' && !await company.getByRole('button', { name: t('Saved', 'تم الحفظ'), exact: true }).count(), 'A previous identity save response overwrote the new screen or reported Saved.'); await layout('company-old-identity-response-ignored');
        await open('fail=refresh'); await name().waitFor(); await fillEntry(0, 'emailed@example.invalid'); await role().click(); await send().click();
        await team.getByText(t('Invitation results were saved, but setup progress could not be read. Refresh progress.', 'حُفظت نتائج الدعوات، لكن لم يُقرأ تقدم الإعداد. أعد تحميل التقدم.'), { exact: true }).waitFor(); await layout('invitation-ack-refresh-refused');
        await retry(team).click(); await team.getByRole('alert').waitFor({ state: 'hidden' }); assert((await calls('invite')).length === 1, 'Invitation progress retry repeated an acknowledged invitation.');
        assert(!await page.evaluate(() => Object.keys(localStorage).some((key) => key.endsWith(':standard-draft:setup-team-entries'))), 'An entirely acknowledged invitation batch retained its draft.');
        await layout('invitation-ack-refresh-retried');
        await open('scenario=long-choices'); await name().waitFor();
        // Every control the keyboard reaches shows its focus, with one frame: a text box once had its own and the app-wide one.
        const frames = () => page.evaluate(() => {
          const ring = (element) => { const style = getComputedStyle(element); return style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2; };
          const now = document.activeElement; if (!now || now === document.body) return null;
          const around = [now]; for (let up = now.parentElement; up && around.length < 4; up = up.parentElement) around.push(up);
          return { control: `${now.tagName} ${now.className} ${now.getAttribute('aria-label') ?? now.textContent?.slice(0, 30)}`, text: now.matches('.standard-field__input'), count: [...around, ...now.querySelectorAll('*')].filter(ring).length };
        });
        let textBoxes = 0; for (let step = 0; step < 40; step += 1) { await page.keyboard.press('Tab'); const focus = await frames(); if (!focus) continue; textBoxes += Number(focus.text); assert(focus.count === 1, `The focused control shows ${focus.count} frames, expected one: ${focus.control}`); }
        assert(textBoxes >= 3, `The keyboard reached ${textBoxes} text boxes, expected three or more.`);
        await entry(0).getByRole('button', { name: new RegExp(t('Workspace', 'مساحة العمل')) }).click(); await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'combobox'); await layout('workspace-long-picker');
        await page.getByRole('option', { name: t('TEST workspace 1', 'مساحة تجريبية 1'), exact: true }).click();
        const roleTrigger = entry(0).getByRole('button', { name: new RegExp(t('Role', 'الدور')) }); await roleTrigger.waitFor(); await page.waitForTimeout(250); await roleTrigger.click(); await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'combobox'); await layout('role-long-picker'); await page.keyboard.press('Escape');
        await open('scenario=no-roles'); await name().waitFor(); await fillEntry(0, 'no-role@example.invalid');
        await team.getByText(t('This workspace has no available roles. Ask its manager to set up a role before sending the invitation.', 'لا توجد أدوار متاحة في هذه المساحة. اطلب من مدير مساحة العمل تجهيز دور قبل إرسال الدعوة.'), { exact: true }).waitFor(); assert(await send().isDisabled(), 'A roleless workspace allowed an invitation.'); await layout('invitation-no-roles');
        assert(!errors.length && !external.length, `Unexpected errors/external traffic: ${JSON.stringify({ errors, external })}`); run.errors = errors; run.external = external;
      } catch (error) { if (dir) { mkdirSync(dir, { recursive: true }); await page.screenshot({ path: join(dir, `${width}-${lang}-FAILED.png`), fullPage: true, animations: 'disabled' }); writeFileSync(join(dir, `${width}-${lang}-FAILED.txt`), await page.locator('body').innerText()); } throw error; }
      finally { await page.close(); }
    }
    console.log(`Setup rendered checks passed (${evidence.runs.reduce((sum, run) => sum + run.scenarios.length, 0)} states, ${evidence.runs.length} layouts).`);
  } finally { if (dir) { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'evidence.json'), JSON.stringify(evidence, null, 2)); } await browser?.close(); server.kill('SIGTERM'); }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
