#!/usr/bin/env node
/** Real company/audit components over isolated synthetic APIs. Never reads/writes a company. */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { freePort } from '../check-design-rendered.mjs';
const root = fileURLToPath(new URL('../../..', import.meta.url));
const preview = '/design-standard-company-admin-preview.html';
const evidence = { kind: 'SIMULATED real company/audit components; fake REST and local state only', runs: [] };
const assert = (condition, message) => { if (!condition) throw new Error(message); };
async function main() {
  const executablePath = [process.env.DESIGN_BROWSER_EXE, chromium.executablePath(), '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium'].find((path) => path && existsSync(path));
  assert(executablePath, 'No private headless browser available.');
  const port = await freePort(), origin = `http://127.0.0.1:${port}`, ref = 'fakeabcdefghijklmno1';
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js','--config','src/dev/screens/company-admin/vite.config.mjs','--host','127.0.0.1','--port',String(port),'--strictPort'], {
    cwd: root, stdio: 'ignore', env: { ...process.env, APP_PROJECT_REF: ref, VITE_APP_PROJECT_REF: ref, SUPABASE_URL: `https://${ref}.supabase.co`, VITE_SUPABASE_URL: `https://${ref}.supabase.co`, VITE_SUPABASE_ANON_KEY: 'synthetic-company-admin-key', APP_ORIGIN: origin, APP_ENVIRONMENT: 'development' },
  });
  let browser;
  try {
    let ready = false;
    for (let i = 0; i < 100; i++) {
      assert(server.exitCode === null, 'Private Vite stopped.');
      try { const response = await fetch(origin + preview); if (response.ok) { ready = true; break; } } catch { /* starting */ }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    assert(ready, 'Company administration preview did not start.');
    browser = await chromium.launch({ executablePath, headless: true });
    for (const width of (process.argv.includes('--paging') ? [] : [390,1366])) for (const lang of ['ar','en']) {
      const page = await browser.newPage({ viewport: { width, height: width < 768 ? 844 : 900 } });
      const errors = [], external = [], run = { width, lang, scenarios: [] };
      page.on('pageerror', (error) => errors.push(error.message));
      await page.route('**/*', (route) => { const url = new URL(route.request().url()); if (url.origin !== origin || url.pathname.startsWith('/api/')) { external.push(url.origin + url.pathname); return route.abort(); } return route.continue(); });
      const open = async (query) => { await page.goto(`${origin}${preview}?lang=${lang}&${query}`, { waitUntil: 'networkidle' }); await page.locator('h1').waitFor(); await page.evaluate(() => document.fonts.ready); };
      const retry = () => page.getByRole('button', { name: lang === 'ar' ? 'إعادة المحاولة' : 'Try again', exact: true }).first();
      const layout = async (name) => {
        const metrics = await page.evaluate(() => {
          const visible = (el) => { const r = el.getBoundingClientRect(); return r.width && r.height && !el.closest('[hidden]'); };
          return { overflow: document.documentElement.scrollWidth - innerWidth,
            tiny: [...document.querySelectorAll('button,a[href]')].filter(visible).filter((el) => { const r = el.getBoundingClientRect(); return r.height < (innerWidth < 768 ? 43.5 : 39.5) || (innerWidth < 768 && r.width < 43.5); }).map((el) => el.textContent.trim() || el.getAttribute('aria-label')),
            native: document.querySelectorAll('select,input[type=date],input[type=time],input[type=datetime-local]').length,
            unnamed: [...document.querySelectorAll('input:not([type=hidden])')].filter(visible).filter((el) => !el.labels?.length && !el.getAttribute('aria-label')).length,
            primary: [...document.querySelectorAll('.standard-button--main')].filter(visible).length, h1: document.querySelectorAll('h1').length,
            wrongFonts: [...document.querySelectorAll('button,input,h1,h2,h3,p,pre,code,td,th,label')].filter(visible).filter((el) => !el.closest('[data-company-preview]')).filter((el) => !getComputedStyle(el).fontFamily.toLowerCase().includes('tajawal')).map((el) => ({ text: el.textContent.trim().slice(0,40), font: getComputedStyle(el).fontFamily })),
            eastern: /[٠-٩۰-۹]/.test(document.body.innerText), raw: /42501|private fixture/.test(document.body.innerText) };
        });
        if (process.env.COMPANY_ADMIN_EVIDENCE_DIR) { mkdirSync(process.env.COMPANY_ADMIN_EVIDENCE_DIR, { recursive: true }); await page.screenshot({ path: join(process.env.COMPANY_ADMIN_EVIDENCE_DIR, `${name}-${width}-${lang}.png`), fullPage: true }); }
        assert(metrics.overflow <= 1 && !metrics.tiny.length && !metrics.native && !metrics.unnamed && metrics.primary <= 1 && metrics.h1 === 1 && !metrics.wrongFonts.length && !metrics.eastern && !metrics.raw, `${name}/${width}/${lang}: ${JSON.stringify(metrics)}`);
        run.scenarios.push({ name, ...metrics });
      };
      await open('view=company&fail=company-get');
      await page.getByRole('alert').waitFor(); await layout('company-load-failure'); await retry().click();
      const name = page.getByLabel(lang === 'ar' ? 'الاسم التجاري بالإنجليزية' : 'Display name in English', { exact: true });
      await name.waitFor();
      await open('view=company&fail=company-save');
      await name.fill('TEST refused company');
      await page.getByRole('button', { name: lang === 'ar' ? 'حفظ ملف الشركة' : 'Save company profile', exact: true }).click();
      assert(await name.isDisabled(), 'Company fields remain editable during save.');
      await page.getByRole('alert').waitFor();
      assert(await name.inputValue() === 'TEST refused company', 'Refused company save lost typed values.');
      await layout('company-save-refused');
      const latest = `TEST latest ${width} ${lang}`; await name.fill(latest); await retry().click();
      await page.waitForFunction((value) => JSON.parse(localStorage.getItem('company-admin-fixture') || 'null')?.display_name_en === value, latest);
      await page.reload({ waitUntil: 'networkidle' }); assert(await name.inputValue() === latest, 'Retry/reopen did not save the latest edited company draft.');
      assert(await page.locator('[data-company-preview] span').evaluate((el) => getComputedStyle(el).color) === 'rgb(29, 78, 216)', 'Company branded preview lost its own colour.');
      await layout('company-reopened');
      await open('view=company&fail=company-upload');
      await name.waitFor();
      await page.getByLabel(lang === 'ar' ? 'رفع الشعار' : 'Upload logo', { exact: true }).setInputFiles({ name: 'TEST-brand.png', mimeType: 'image/png',
        buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64') });
      await page.getByRole('alert').waitFor();
      const postFailureName = `TEST upload retry ${width} ${lang}`; await name.fill(postFailureName); await retry().click();
      await page.getByRole('img', { name: lang === 'ar' ? 'الشعار' : 'Logo', exact: true }).waitFor();
      assert(await page.getByRole('img', { name: lang === 'ar' ? 'الشعار' : 'Logo', exact: true }).evaluate(async (image) => { await image.decode(); return image.naturalWidth > 0 && image.naturalHeight > 0; }), 'The uploaded logo is visible but has no decodable image content.');
      assert(await name.inputValue() === postFailureName, 'Retried upload overwrote a later company draft edit.');
      await page.getByRole('button', { name: lang === 'ar' ? 'حفظ ملف الشركة' : 'Save company profile', exact: true }).click();
      await page.waitForFunction(() => JSON.parse(localStorage.getItem('company-admin-fixture') || 'null')?.logo_path?.startsWith('data:image/png'));
      await page.reload({ waitUntil: 'networkidle' }); await page.getByRole('img', { name: lang === 'ar' ? 'الشعار' : 'Logo', exact: true }).waitFor();
      assert(await page.getByRole('img', { name: lang === 'ar' ? 'الشعار' : 'Logo', exact: true }).evaluate(async (image) => { await image.decode(); return image.naturalWidth > 0 && image.naturalHeight > 0; }), 'The uploaded logo is visible but has no decodable image content.');
      assert(await name.inputValue() === postFailureName, 'Uploaded company image/name did not reopen from the accepted local row.');
      await layout('company-upload-reopened');
      await open('view=company&scenario=stamp&fail=stamp-read');
      await page.getByRole('alert').waitFor(); await layout('stamp-load-refused'); await retry().click();
      await page.getByRole('img', { name: lang === 'ar' ? 'الختم' : 'Stamp', exact: true }).waitFor();
      await open('view=company&role=viewer'); await name.waitFor();
      assert(await name.isDisabled() && await page.getByRole('button', { name: lang === 'ar' ? 'حفظ ملف الشركة' : 'Save company profile', exact: true }).count() === 0, 'Readonly company data offers a write.');
      await layout('company-readonly');
      await open('view=company');
      const originalName = await name.inputValue();
      const draftName = `TEST kept draft ${width} ${lang}`;
      await name.fill(draftName);
      assert(await page.evaluate((expected) => JSON.parse(localStorage.getItem('company-admin-fixture') || 'null')?.display_name_en !== expected, draftName), 'Draft typing silently saved company facts.');
      await open('view=audit');
      await open('view=company');
      assert(await name.inputValue() === draftName, 'UI-CA-1: Leaving and reopening lost the unsaved company draft.');
      await open('view=company&identity=synthetic-other');
      assert(await name.inputValue() === originalName, 'UI-CA-1: A company draft crossed signed-in identities.');
      await open('view=company');
      assert(await name.inputValue() === draftName, 'Returning to the owner did not restore their own draft.');
      await open('view=company&role=viewer');
      assert(await name.inputValue() === originalName && await name.isDisabled(), 'A stored editor draft overrode current server permissions.');
      await open('view=company');
      await page.getByRole('button', { name: lang === 'ar' ? 'تراجع عن التغييرات' : 'Discard changes', exact: true }).click();
      assert(await name.inputValue() === originalName, 'Explicit Discard did not restore acknowledged company facts.');
      await page.reload({ waitUntil: 'networkidle' });
      assert(await name.inputValue() === originalName, 'Discarded draft returned after reopening.');
      await name.fill(draftName);
      await page.getByRole('button', { name: lang === 'ar' ? 'حفظ ملف الشركة' : 'Save company profile', exact: true }).click();
      await page.waitForFunction((expected) => JSON.parse(localStorage.getItem('company-admin-fixture') || 'null')?.display_name_en === expected, draftName);
      assert(await page.evaluate(() => !Object.keys(localStorage).some((key) => key.endsWith(':standard-draft:company-profile'))), 'Acknowledged company save left an obsolete draft.');
      await layout('company-draft-identity-discard-saved');
      await open('view=company&role=none'); await page.getByText(lang === 'ar' ? /لا تملك صلاحية قراءة ملف الشركة/ : /You do not have access to the company profile/).waitFor();
      assert(await page.locator('input').count() === 0, 'Denied company read exposed editable fields.'); await layout('company-no-access');
      await open('view=audit&fail=audit-workspaces');
      await page.getByRole('alert').waitFor(); await layout('audit-partial-read-failure');
      assert(await page.locator('.standard-data-list').count() === 0, 'Partial initial audit read claims a complete combined list.');
      await page.getByRole('button', { name: lang === 'ar' ? /^الحسابات/ : /^Accounts/ }).click();
      await page.getByText('TEST account change 1', { exact: true }).waitFor();
      await retry().click(); await page.getByRole('alert').waitFor({ state: 'hidden' });
      await page.getByRole('button', { name: lang === 'ar' ? /^الكل/ : /^All/ }).click();
      // A change the database recorded with no one signed in names the system, in the page's language.
      const systemRow = page.locator('.standard-data-list__card,.standard-data-list__table tbody tr').filter({ hasText: 'TEST account change 2' }).first();
      assert((await systemRow.innerText()).includes(lang === 'ar' ? 'النظام' : 'System') && !(await systemRow.innerText()).includes('system'), 'A system change did not name the system in the page language.');
      const search = page.getByLabel(lang === 'ar' ? 'بحث في سجل المراجعة' : 'Search audit log', { exact: true });
      await search.fill('TEST account change 1'); await page.waitForTimeout(400); const filteredUrl = page.url();
      await page.evaluate(() => { const url = new URL(location.href); url.searchParams.delete('fail'); history.replaceState(null, '', url); });
      await page.reload({ waitUntil: 'networkidle' }); await page.getByText('TEST account change 1', { exact: true }).waitFor();
      assert(await search.inputValue() === 'TEST account change 1' && new URL(filteredUrl).searchParams.has('view'), 'Audit query did not survive reload.');
      const row = page.locator('.standard-data-list__card-open,.standard-data-list__row-open').first(); await row.click();
      const details = page.getByRole('dialog'); await details.waitFor(); assert(await details.count() === 1, 'Audit opened competing detail dialogs.');
      await details.getByText('TEST before', { exact: false }).waitFor(); await layout('audit-details');
      await page.keyboard.press('Escape'); await details.waitFor({ state: 'hidden' });
      await row.evaluate((el) => new Promise((resolve) => { const until = performance.now() + 1500; const check = () => document.activeElement === el || performance.now() >= until ? resolve(null) : requestAnimationFrame(check); check(); }));
      assert(await row.evaluate((el) => el === document.activeElement), 'Audit Escape did not restore row focus.');
      await open('view=audit&scenario=empty');
      await page.getByText(lang === 'ar' ? 'ستظهر تغييرات الحسابات ومساحات العمل هنا عند حدوثها.' : 'Account and workspace changes will appear here as they happen.', { exact: true }).waitFor(); await layout('audit-empty');
      await open('view=audit&role=none'); await page.getByText(lang === 'ar' ? /لا تملك صلاحية قراءة بعض السجلات/ : /You do not have access to some selected logs/).waitFor();
      assert(await page.locator('.standard-data-list').count() === 0, 'Denied reads claim an empty successful audit.'); await layout('audit-refused');
      assert(!errors.length && !external.length, `${width}/${lang}: errors=${errors.join('|')} external=${external.join('|')}`);
      evidence.runs.push(run); await page.close(); console.log(`ok company administration ${width}/${lang}: Company load/save/refusal/latest Retry/reopen, private stamp failure, readonly, merged audit recovery/query/details/empty/refusal`);
    }
    // The merged stream must keep its per-source cursor on partial load-more refusal.
    const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
    const errors = [], external = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/*', (route) => { const url = new URL(route.request().url()); if (url.origin !== origin || url.pathname.startsWith('/api/')) { external.push(url.origin + url.pathname); return route.abort(); } return route.continue(); });
    await page.goto(`${origin}${preview}?view=audit&lang=en&scenario=paging&fail=audit-more-workspaces`, { waitUntil: 'networkidle' });
    const rows = page.locator('tbody tr');
    await rows.first().waitFor();
    await page.getByRole('button', { name: 'Show more', exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 199);
    await page.getByRole('button', { name: 'Load older entries', exact: true }).click();
    await page.getByRole('alert').waitFor();
    // The first local Show more retains its exact visible limit199; the accepted stream adds one safe row.
    assert(await rows.count() === 199 && /Total: 200/.test(await page.locator('main').innerText()), 'Partial retry hid previously visible rows or its accepted merged total.');
    await page.getByRole('button', { name: 'Show more', exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 200);
    assert(await rows.count() === 200, `A failed next page lost acknowledged rows or broke the merged stream boundary: ${JSON.stringify(await page.evaluate(() => ({ rows: document.querySelectorAll('tbody tr').length, calls: window.companyAdminCalls, text: document.querySelector('main')?.innerText.slice(-1600) })))}`);
    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    await page.getByRole('alert').waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'Show more', exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 206);
    const rendered = await rows.allTextContents();
    assert(new Set(rendered).size === 206, 'Partial audit retry duplicated already accepted rows.');
    const reads = await page.evaluate(() => window.companyAdminCalls.filter((call) => call.action === 'audit-read'));
    assert(reads.filter((call) => call.source === 'accounts' && call.from === 100).length === 1 && reads.filter((call) => call.source === 'workspaces' && call.from === 100).length === 2,
      `Retry did not keep the failed source/cursor: ${JSON.stringify(reads)}`);
    assert(await page.getByRole('button', { name: 'Load older entries', exact: true }).count() === 0, 'The acknowledged end of both audit streams still offers older rows.');
    evidence.runs.push({ name: 'audit-partial-pagination', rows: rendered.length, distinct: new Set(rendered).size, reads });
    await page.goto(`${origin}${preview}?view=audit&lang=en&scenario=identity&delay=1000`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.companyAdminCalls?.filter((call) => call.action === 'audit-read').length >= 2);
    await page.evaluate(() => {
      window.companyAdminLeaks = [];
      new MutationObserver(() => { if (/OLD account entry|OLD workspace/.test(document.body.innerText)) window.companyAdminLeaks.push('old identity appeared'); }).observe(document.body,{ subtree:true,childList:true,characterData:true });
      window.companyAdminSwitchIdentity('new-reviewer');
    });
    await page.getByText('NEW account entry', { exact: true }).first().waitFor();
    assert((await page.evaluate(() => window.companyAdminLeaks.length)) === 0 && !/OLD account entry|OLD workspace/.test(await page.locator('body').innerText()), 'An older identity response appeared after switching identity.');
    assert(!errors.length && !external.length, `Audit pagination/identity errors=${errors.join('|')}, external=${external.join('|')}`);
    evidence.runs.push({ name: 'audit-late-old-identity-response-rejected' });
    await page.close();
    console.log('ok audit partial pagination: 206 distinct rows, only failed source retried at same cursor; late old-identity response never displayed');
    if (process.env.COMPANY_ADMIN_EVIDENCE_DIR) writeFileSync(join(process.env.COMPANY_ADMIN_EVIDENCE_DIR,'results.json'),JSON.stringify(evidence,null,2));
    console.log(`Company administration rendered checks passed (${evidence.runs.filter((run) => run.width).length} layout runs plus pagination/identity; SIMULATED only).`);
  } finally { if (browser) await browser.close(); server.kill('SIGTERM'); }
}
main().catch((error) => { console.error(error.stack || error.message); process.exitCode = 1; });
