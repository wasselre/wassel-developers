#!/usr/bin/env node
/** Actual Marketing components, entirely SIMULATED typed receipts; all API/off-origin traffic blocked. */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { freePort } from '../check-design-rendered.mjs';
const root = fileURLToPath(new URL('../../..', import.meta.url)), preview = '/design-standard-marketing-controls-preview.html';
const dir = process.env.MARKETING_CONTROLS_EVIDENCE_DIR;
const evidence = { kind: 'SIMULATED actual Marketing components; typed synthetic APIs, no actual provider/business/role writes', diagnostic: process.argv.includes('--smoke'), runs: [] };
const focusedOnly = process.argv.some((value) => /--(?:adverse|card|settings|forms|campaign|missing)-only/.test(value));
const full = !focusedOnly;
const assert = (condition, message) => { if (!condition) throw new Error(message); };
async function main() {
  const executablePath = [process.env.DESIGN_BROWSER_EXE, chromium.executablePath(), '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium'].find((path) => path && existsSync(path));
  assert(executablePath, 'No private headless browser.');
  const port = await freePort(), origin = `http://127.0.0.1:${port}`, ref = 'fakeabcdefghijklmno1';
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--config', 'src/dev/screens/marketing-controls/vite.config.mjs', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: root, stdio: 'ignore', env: { ...process.env, APP_PROJECT_REF: ref, VITE_APP_PROJECT_REF: ref, SUPABASE_URL: `https://${ref}.supabase.co`, VITE_SUPABASE_URL: `https://${ref}.supabase.co`, VITE_SUPABASE_ANON_KEY: 'synthetic-marketing-controls-key', APP_ORIGIN: origin, APP_ENVIRONMENT: 'development' } });
  let browser;
  try {
    let ready = false; for (let n = 0; n < 120; n++) { assert(server.exitCode === null, 'Private Marketing server stopped.'); try { if ((await fetch(origin + preview)).ok) { ready = true; break; } } catch {} await new Promise((resolve) => setTimeout(resolve, 250)); }
    assert(ready, 'Private Marketing server unavailable.'); browser = await chromium.launch({ executablePath, headless: true });
    for (const width of (process.argv.includes('--desktop-en') ? [1366] : [390, 1366])) for (const lang of (process.argv.includes('--desktop-en') ? ['en'] : ['ar', 'en'])) {
      const page = await browser.newPage({ viewport: { width, height: width < 768 ? 844 : 900 } }), errors = [], external = [];
      const run = { width, lang, scenarios: [] }; evidence.runs.push(run);
      page.on('pageerror', (error) => errors.push(error.message));
      await page.route('**/*', (route) => { const url = new URL(route.request().url()); if (url.origin !== origin || url.pathname.startsWith('/api/')) { external.push(url.origin + url.pathname); return route.abort(); } return route.continue(); });
      const t = (en, ar) => lang === 'ar' ? ar : en;
      const open = async (path, query = '') => { await page.goto(`${origin}${path}?lang=${lang}&${query}`, { waitUntil: 'networkidle' }); await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(250); assert(await page.evaluate(() => [...document.fonts].some((font) => font.family === 'Tajawal' && font.status === 'loaded')), 'Real Tajawal font did not load.'); };
      const layout = async (name) => {
        const metric = await page.evaluate(() => {
          const visible = (node) => { const rect = node.getBoundingClientRect(); return rect.width > 1 && rect.height > 1 && !node.closest('[inert],[aria-hidden=true],.sr-only,[hidden]'); };
          const dialogs = [...document.querySelectorAll('[role=dialog]')].filter(visible), scope = dialogs.at(-1) ?? document.querySelector('main');
          return { overflow: document.documentElement.scrollWidth - innerWidth, h1: document.querySelectorAll('main h1').length, dialogs: dialogs.length, modals: dialogs.filter((node) => node.getAttribute('aria-modal') === 'true').length,
            native: scope.querySelectorAll('select,input[type=date],input[type=time],input[type=datetime-local]').length,
            tiny: [...scope.querySelectorAll('button,a[href]')].filter(visible).filter((node) => node.getBoundingClientRect().height < (innerWidth < 768 ? 43.5 : 39.5)).map((node) => node.textContent.trim() || node.getAttribute('aria-label')),
            unnamed: [...scope.querySelectorAll('input:not([type=hidden]),textarea')].filter(visible).filter((node) => !node.labels?.length && !node.getAttribute('aria-label')).length,
            primary: [...scope.querySelectorAll('.standard-button--main,.app-btn.primary')].filter(visible).length,
            fonts: [...scope.querySelectorAll('h1,h2,h3,label,p,input,button')].filter(visible).filter((node) => !getComputedStyle(node).fontFamily.includes('Tajawal')).map((node) => node.tagName),
            raw: /SIMULATED private network refusal|permission_required|42501/.test(scope.innerText), eastern: /[٠-٩]/.test(scope.innerText),
          };
        });
        run.scenarios.push({ name, ...metric });
        if (dir) { mkdirSync(dir, { recursive: true }); await page.screenshot({ path: join(dir, `${width}-${lang}-${name}.png`), fullPage: true, animations: 'disabled' }); }
        if (!evidence.diagnostic) assert(metric.overflow <= 1 && metric.h1 === 1 && metric.modals <= 1 && !metric.native && !metric.tiny.length && !metric.unnamed && metric.primary <= 1 && !metric.fonts.length && !metric.raw && !metric.eastern, `${name}/${width}/${lang}: ${JSON.stringify(metric)}`);
      };
      try {
        const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
        if (!focusedOnly || process.argv.includes('--missing-only')) for (const [name, path, query = ''] of [['campaign-missing', `/m/campaigns/${uuid(9999)}`], ['home', '/m'], ['projects', '/m/projects'], ['project', `/m/projects/${uuid(1)}`], ['calendar', '/m/calendar'], ['rules', '/m/rules'], ['rule-new', '/m/rules/new'], ['results', '/m/results'], ['readiness', '/m/readiness'], ['writer', '/m/studio'], ['writing-profiles', '/m/studio/profiles'], ['writing-profile', `/m/studio/profiles/${uuid(60)}`], ['writing-card-brief', `/m/studio/cards/${uuid(81)}`], ['writing-card-words', `/m/studio/cards/${uuid(80)}`], ['writer-learn', '/m/studio/learn'], ['brand', '/m/studio/brand'], ['designer', '/m/studio/designer'], ['design', `/m/studio/designer/designs/${uuid(110)}`], ['design-profiles', '/m/studio/designer/profiles'], ['design-profile', `/m/studio/designer/profiles/${uuid(100)}`], ['design-learn', '/m/studio/designer/learn'], ['writer-settings', '/m/settings', 'tab=writer'], ['designer-settings', '/m/settings', 'tab=designer'], ['content', '/m/content'], ['content-detail', `/m/content/${uuid(22)}`], ['publishing', '/m/publishing']].filter(([name]) => !process.argv.includes('--missing-only') || name === 'campaign-missing')) {
          await open(path, query); await layout(name);
        }
        if (full || process.argv.includes('--campaign-only')) {
          const chooseTab = async (name) => { const tabs = page.locator('.app-camp > .standard-tabs'), item = tabs.getByRole('tab', { name, exact: true }); if (!await item.count()) { await tabs.getByRole('button', { name: new RegExp(t('^More:', '^المزيد:')) }).click(); await page.getByRole('dialog').getByRole('tab', { name, exact: true }).click(); await page.getByRole('dialog').waitFor({ state: 'hidden' }); } else await item.click(); };

          await open('/m/fixture/linked-campaign'); await page.getByRole('tab', { name: t('Ad sets (2)', 'المجموعات الإعلانية (2)'), exact: true }).waitFor(); await layout('campaign-results');
          await chooseTab(t('Ad sets (2)', 'المجموعات الإعلانية (2)')); await layout('campaign-ad-sets');
          await page.getByRole('button', { name: t('Filter Spend', 'فلتر الصرف'), exact: true }).first().click(); await page.getByRole('dialog').waitFor();
          const minimum = page.getByRole('textbox', { name: t('From', 'من'), exact: true }); await minimum.fill('100.25'); assert(await minimum.inputValue() === '100.25', 'The campaign number filter rounded an entered decimal.'); await layout('campaign-decimal-filter');
          await page.getByRole('button', { name: t('Done', 'تم'), exact: true }).click(); await page.getByRole('dialog').waitFor({ state: 'hidden' }); await page.getByRole('button', { name: t('Clear filters', 'مسح الفلاتر'), exact: true }).click();
          await chooseTab(t('Ads (10)', 'الإعلانات (10)')); await layout('campaign-ads');
          await page.getByRole('button', { name: t('Filter Ad', 'فلتر الإعلان'), exact: true }).click(); await page.getByRole('textbox', { name: t('Search the name', 'ابحث في الاسم'), exact: true }).fill('Ad7'); await layout('campaign-name-filter'); await page.keyboard.press('Escape'); await page.getByRole('dialog').waitFor({ state: 'hidden' });
          assert(await page.getByRole('button', { name: t('Filter Ad', 'فلتر الإعلان'), exact: true }).evaluate((node) => document.activeElement === node), 'Closing campaign filter did not return focus to its opener.');
          await page.getByRole('button', { name: t('Clear filters', 'مسح الفلاتر'), exact: true }).click();
          await page.getByRole('button', { name: new RegExp(t('^Show the design of ', '^اعرض تصميم ')) }).first().click(); await page.getByRole('dialog').waitFor(); await layout('campaign-design-view'); assert(await page.getByRole('dialog').locator('img').count() === 2, 'The ad image view lost a customer design variant.'); await page.keyboard.press('Escape'); await page.getByRole('dialog').waitFor({ state: 'hidden' });
          await chooseTab(t('Latest arrivals', 'آخر الواصلين')); await layout('campaign-arrivals');
        }
        if (full || process.argv.includes('--forms-only')) {
          const fresh = async (path, query = '') => { await open(path, query); await page.evaluate(() => localStorage.clear()); await page.reload({ waitUntil: 'networkidle' }); };
          const calls = (action) => page.evaluate((name) => window.marketingControlCalls.filter((entry) => entry.action === name), action);
          const newContent = () => page.getByRole('button', { name: t('New content', 'محتوى جديد'), exact: true });
          const title = () => page.getByRole('textbox', { name: t('Content title', 'عنوان المحتوى'), exact: true });
          const brief = () => page.getByRole('textbox', { name: t('Brief', 'الموجز'), exact: true });
          const create = () => page.getByRole('button', { name: t('Create & schedule tasks', 'إنشاء وجدولة المهام'), exact: true });
          const cancel = () => page.getByRole('button', { name: t('Cancel', 'إلغاء'), exact: true });
          const retry = () => page.getByRole('button', { name: t('Try again', 'إعادة المحاولة'), exact: true }).first();
          await fresh('/m/content', 'hold=form.placements'); await newContent().click(); await title().waitFor();
          assert(await title().isDisabled() && !await cancel().isDisabled(), 'Pending content configuration did not disable dependent fields or blocked Cancel.'); await layout('content-configuration-pending');
          await page.evaluate(() => window.marketingControlRelease('form.placements')); await page.waitForFunction(() => ![...document.querySelectorAll('[role=dialog] input')].find((node) => node.id && document.querySelector(`label[for="${node.id}"]`)?.textContent.includes(document.documentElement.lang === 'ar' ? 'عنوان المحتوى' : 'Content title'))?.disabled);
          await title().fill('TEST unfinished content'); await brief().fill('TEST content brief'); await page.waitForTimeout(200); await page.reload({ waitUntil: 'networkidle' }); await newContent().click(); await title().waitFor();
          await page.evaluate(() => window.marketingControlRelease('form.placements')); await page.waitForFunction(() => window.marketingControlCalls.some((entry) => entry.action === 'form.steps')); await page.waitForTimeout(300);
          assert(await title().inputValue() === 'TEST unfinished content', 'Reopening lost unsaved content.'); await layout('content-draft-reopened'); await cancel().click(); await newContent().click(); await title().waitFor(); assert(await title().inputValue() === '', 'Explicit content Cancel kept the discarded draft.'); await cancel().click();
          await fresh('/m/content', 'fail=form.create'); await newContent().click(); await title().waitFor(); await title().fill('TEST refused content'); await brief().fill('TEST brief'); await create().click(); await page.locator('.standard-failure-banner[role=alert]').waitFor(); await layout('content-create-refused');
          await title().fill('TEST latest content'); await retry().click(); await page.getByRole('dialog').waitFor({ state: 'hidden' });
          const writes = await calls('form.create'); assert(writes.length === 2 && writes[0].args[0].id === writes[1].args[0].id && writes[1].args[0].title === 'TEST latest content', 'Create retry lost its idempotency key or latest entries.');
          await page.getByRole('heading', { name: 'TEST latest content', exact: true }).waitFor(); await layout('content-acknowledged-detail'); await page.reload({ waitUntil: 'networkidle' }); await page.getByRole('heading', { name: 'TEST latest content', exact: true }).waitFor(); await layout('content-acknowledged-reopened');
          await fresh('/m/fixture/preset', 'fail=shell.action'); const presetAr = () => page.getByRole('textbox', { name: t('Arabic name', 'الاسم بالعربية'), exact: true }), presetEn = () => page.getByRole('textbox', { name: t('English name', 'الاسم بالإنجليزية'), exact: true });
          await presetAr().fill('قالب تجريبي'); await presetEn().fill('TEST refused preset'); await page.getByRole('button', { name: t('Save preset', 'حفظ القالب'), exact: true }).click(); await page.locator('.standard-failure-banner[role=alert]').waitFor(); await layout('preset-refused');
          await presetEn().fill('TEST latest preset'); await retry().click(); await page.getByRole('dialog').waitFor({ state: 'hidden' }); const presetWrites = await calls('shell.action'); assert(presetWrites.length === 2 && presetWrites[1].args[1].name_en === 'TEST latest preset', 'Preset Retry did not resolve latest entries.');
          await fresh('/m/fixture/campaign', 'campaign-fixture=1&fail=shell.action');
          const dialog = page.getByRole('dialog'); await dialog.getByRole('radiogroup', { name: t('Project', 'المشروع'), exact: true }).getByRole('radio').nth(1).click();
          await dialog.getByRole('button', { name: t('Continue', 'التالي'), exact: true }).click();
          const campaignName = () => page.getByRole('textbox', { name: t('Campaign name', 'اسم الحملة'), exact: true }); await campaignName().fill('TEST refused campaign'); await layout('campaign-settings');
          await dialog.getByRole('button', { name: t('Continue', 'التالي'), exact: true }).click(); await layout('campaign-review');
          await dialog.getByRole('button', { name: t('Confirm & create campaign', 'تأكيد وإنشاء الحملة'), exact: true }).click(); await page.locator('.standard-failure-banner[role=alert]').waitFor(); await layout('campaign-refused');
          await dialog.getByRole('button', { name: t('Back', 'السابق'), exact: true }).click(); await campaignName().fill('TEST latest campaign'); await dialog.getByRole('button', { name: t('Continue', 'التالي'), exact: true }).click(); await retry().click(); await page.getByRole('dialog').waitFor({ state: 'hidden' });
          const campaigns = await calls('shell.action'); assert(campaigns.length === 2 && campaigns[0].args[1].id === campaigns[1].args[1].id && campaigns[1].args[1].name === 'TEST latest campaign' && campaigns.every((entry) => entry.args[0] === 'campaign_create'), 'Campaign Retry lost latest values or duplicated its idempotency key.');
          await page.getByRole('heading', { name: 'TEST latest campaign', exact: true }).waitFor(); await layout('campaign-local-acknowledged');
          await fresh('/m/content', 'fail=form.previewBatch,form.createBatch,form.undoBatch'); await page.getByRole('button', { name: t('Plan a batch', 'تخطيط دفعة'), exact: true }).click();
          const batchName = () => page.getByRole('textbox', { name: t('Batch name', 'اسم الدفعة'), exact: true }); await batchName().waitFor(); await batchName().fill('TEST refused batch');
          await page.getByRole('button', { name: t('Preview capacity', 'معاينة الطاقة'), exact: true }).click(); await page.locator('.standard-failure-banner[role=alert]').waitFor(); await layout('batch-preview-refused'); await batchName().fill('TEST latest batch'); await retry().click(); await page.locator('.standard-failure-banner[role=alert]').waitFor({ state: 'hidden' }); await layout('batch-capacity-preview');
          await page.getByRole('button', { name: new RegExp(t('^Create [0-9]+ items$', '^إنشاء [0-9]+ عنصر$')) }).click(); await page.locator('.standard-failure-banner[role=alert]').waitFor(); await layout('batch-create-refused'); await retry().click(); await page.getByRole('dialog').waitFor({ state: 'hidden' });
          const batches = await calls('form.createBatch'); assert(batches.length === 2 && batches[0].args[0].id === batches[1].args[0].id, 'Batch retry duplicated its idempotency key.');
          await page.getByRole('button', { name: t('Batches', 'الدفعات'), exact: true }).click(); await page.getByRole('heading', { name: 'TEST latest batch', exact: true }).waitFor(); await layout('batch-acknowledged-list');
          await page.getByRole('button', { name: t('Undo batch', 'تراجع عن الدفعة'), exact: true }).click(); await page.getByRole('heading', { name: t('Undo this batch', 'التراجع عن الدفعة'), exact: true }).waitFor(); await layout('batch-undo-question'); await page.getByRole('button', { name: t('Archive unstarted items', 'أرشفة العناصر التي لم تبدأ'), exact: true }).click(); await page.locator('.standard-failure-banner[role=alert]').waitFor(); await layout('batch-undo-refused');
          await page.getByRole('button', { name: t('Archive unstarted items', 'أرشفة العناصر التي لم تبدأ'), exact: true }).click(); await page.getByRole('heading', { name: t('Undo this batch', 'التراجع عن الدفعة'), exact: true }).waitFor({ state: 'hidden' }); assert((await calls('form.undoBatch')).length === 2, 'Batch undo acknowledgement missing or duplicated.'); await layout('batch-undo-acknowledged');
          await page.locator('.marketing-modal-actions').getByRole('button', { name: t('Close', 'إغلاق'), exact: true }).click();
        }
        if (full || process.argv.includes('--settings') || process.argv.includes('--settings-only')) {
          const fresh = async (path, query = '') => { await open(path, query); await page.evaluate(() => localStorage.clear()); await page.reload({ waitUntil: 'networkidle' }); };
          const calls = (action) => page.evaluate((name) => window.marketingControlCalls.filter((entry) => entry.action === name), action);
          await fresh('/m/settings', 'tab=writer&fail=writer.act:writer_switch');
          const writerQuality = () => page.getByRole('radiogroup', { name: t('Writing quality', 'جودة الكتابة'), exact: true });
          const readerQuality = () => page.getByRole('radiogroup', { name: t('Reading and checking quality', 'جودة القراءة والفحص'), exact: true });
          await writerQuality().waitFor(); await writerQuality().getByRole('radio', { name: t('Faster, costs less', 'أسرع وأقل تكلفة'), exact: true }).click();
          await readerQuality().getByRole('radio', { name: t('Highest quality', 'أعلى جودة'), exact: true }).click(); await page.locator('.standard-failure-banner[role=alert]').waitFor();
          assert(await writerQuality().getByRole('radio', { name: t('Faster, costs less', 'أسرع وأقل تكلفة'), exact: true }).getAttribute('aria-checked') === 'true', 'Refused settings lost the chosen value.'); await layout('writer-settings-refused');
          await writerQuality().getByRole('radio', { name: t('Highest quality', 'أعلى جودة'), exact: true }).click();
          await page.getByRole('button', { name: t('Try again', 'إعادة المحاولة'), exact: true }).first().click(); await page.locator('.standard-failure-banner[role=alert]').waitFor({ state: 'hidden' });
          await page.waitForTimeout(900); assert((await calls('writer.act:writer_switch')).length === 2, 'Settings retry duplicated a command.');
          const latest = (await calls('writer.act:writer_switch'))[1].args[1]; assert(!Object.hasOwn(latest, 'writer_model') && latest.reader_model === 'claude-opus-5-5', 'Settings Retry did not resolve latest changed fields.'); await layout('writer-settings-retried');
          await page.reload({ waitUntil: 'networkidle' }); await readerQuality().waitFor(); assert(await readerQuality().getByRole('radio', { name: t('Highest quality', 'أعلى جودة'), exact: true }).getAttribute('aria-checked') === 'true', 'Acknowledged settings did not survive reopening.'); await layout('writer-settings-reopened');
          await fresh('/m/settings', 'tab=designer&hold=designer.act:designer_plan');
          await page.getByRole('checkbox').first().waitFor(); assert(await page.getByRole('checkbox').first().isDisabled(), 'Unknown plan allowed switching a stopped designer on.'); await layout('designer-plan-pending');
          await page.evaluate(() => window.marketingControlRelease('designer.act:designer_plan')); await page.waitForFunction(() => !document.querySelector('main input[type=checkbox]').disabled);
          await layout('designer-plan-known');
          await fresh(`/m/studio/designer/profiles/${uuid(100)}`); await page.getByRole('tab', { name: t('Settings', 'الإعدادات'), exact: true }).click();
          await page.getByRole('slider').first().waitFor(); await layout('design-profile-settings');
        }
        if (!focusedOnly) { await open('/m/studio'); await page.getByRole('button', { name: t('New card', 'بطاقة جديدة'), exact: true }).click(); await page.getByRole('dialog').waitFor(); await layout('new-card-form'); await page.keyboard.press('Escape'); await page.getByRole('dialog').waitFor({ state: 'hidden' }); }
        if (full || process.argv.includes('--adverse') || process.argv.includes('--adverse-only')) {
          const fresh = async (path, query = '') => { await open(path, query); await page.evaluate(() => localStorage.clear()); await page.reload({ waitUntil: 'networkidle' }); await page.evaluate(() => document.fonts.ready); };
          const calls = (action) => page.evaluate((name) => window.marketingControlCalls.filter((entry) => entry.action === name), action);
          const retry = () => page.getByRole('button', { name: t('Try again', 'إعادة المحاولة'), exact: true }).first();
          const brandName = () => page.getByRole('textbox', { name: t('Name in English', 'الاسم بالإنجليزية'), exact: true });
          const brandSave = () => page.getByRole('button', { name: t('Save the brand', 'حفظ الهوية'), exact: true });
          await fresh('/m/studio/brand', 'fail=writer.saveBrand'); await brandName().waitFor(); assert(await brandSave().isDisabled(), 'Unchanged brand enabled Save.');
          await brandName().fill('TEST refused brand'); await brandSave().click(); await page.getByRole('alert').waitFor(); await layout('brand-refused');
          await brandName().fill('TEST latest brand'); await retry().click();
          await page.waitForFunction(() => JSON.parse(localStorage.getItem('marketing-controls-studio'))?.brand?.name_en === 'TEST latest brand');
          assert((await calls('writer.saveBrand')).length === 2 && (await calls('writer.saveBrand'))[1].args[0].name_en === 'TEST latest brand', 'Brand retry did not use latest fields.');
          await page.getByRole('button', { name: t('Saved', 'تم الحفظ'), exact: true }).waitFor(); await layout('brand-acknowledged');
          await page.waitForTimeout(2200); assert(await brandSave().isDisabled(), 'Acknowledged brand remained dirty.');
          await brandName().fill('TEST unfinished brand'); await open('/m/studio'); await open('/m/studio/brand'); await brandName().waitFor(); assert(await brandName().inputValue() === 'TEST unfinished brand', 'Reopening lost brand draft.');
          await page.getByRole('button', { name: t('Discard changes', 'تجاهل التغييرات'), exact: true }).click(); assert(await brandName().inputValue() === 'TEST latest brand', 'Discard lost acknowledged brand.'); await layout('brand-draft-discarded');
          await fresh('/m/studio', 'fail=writer.cards'); await page.getByRole('alert').waitFor(); await layout('writer-read-refused'); await retry().click(); await page.getByRole('alert').waitFor({ state: 'hidden' }); assert((await calls('writer.cards')).length === 2, 'Read Retry did not await a fresh read.'); await layout('writer-read-recovered');
          await fresh(`/m/studio/profiles/${uuid(60)}`, 'after=writer.act:profile_save&fail=writer.profile&fail-count=2');
          const profileName = () => page.getByRole('textbox', { name: t('Name in English', 'الاسم بالإنجليزية'), exact: true }); await profileName().waitFor(); await profileName().fill('TEST saved profile version');
          await page.getByRole('button', { name: t('Save a new version', 'حفظ نسخة جديدة'), exact: true }).click(); await page.getByRole('alert').waitFor(); await layout('profile-ack-read-refused');
          assert((await calls('writer.act:profile_save')).length === 1, 'Profile save missing or duplicated.'); await retry().click(); await page.getByRole('alert').waitFor({ state: 'hidden' });
          assert((await calls('writer.act:profile_save')).length === 1, 'Read Retry repeated acknowledged profile version.');
          await page.reload({ waitUntil: 'networkidle' }); await profileName().waitFor(); assert(await profileName().inputValue() === 'TEST saved profile version', 'Acknowledged profile did not survive reopening.'); await layout('profile-version-reopened');
        }
        if (full || process.argv.includes('--card-only') || process.argv.includes('--adverse')) {
          await open(`/m/studio/cards/${uuid(81)}`, 'fail=writer.act:card_write'); await page.evaluate(() => localStorage.clear()); await page.reload({ waitUntil: 'networkidle' });
          const goals = page.locator('.standard-select-field--multiple').first(); await goals.getByRole('button').first().click(); await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'combobox'); await page.getByRole('option').first().click();
          await page.getByRole('radiogroup', { name: t('Writing profile', 'ملف الكتابة'), exact: true }).getByRole('radio').nth(1).click();
          await page.getByRole('button', { name: t('Write', 'اكتب'), exact: true }).click(); await page.waitForFunction(() => window.marketingControlCalls.some((entry) => entry.action === 'writer.act:card_write')); await page.waitForTimeout(500);
          assert(await page.locator('.standard-failure-banner[role=alert]').count() > 0, 'A refused second card step lost its failure after the acknowledged brief refreshed.'); await layout('card-second-step-refused');
          await page.getByRole('button', { name: t('Try again', 'إعادة المحاولة'), exact: true }).first().click(); await page.waitForFunction(() => window.marketingControlCalls.filter((entry) => entry.action === 'writer.act:card_write').length === 2);
          assert(await page.evaluate(() => window.marketingControlCalls.filter((entry) => entry.action === 'writer.act:card_brief').length) === 1, 'Second-step retry repeated the already acknowledged card brief.'); await layout('card-second-step-retried');
        }
        assert(!errors.length && !external.length, JSON.stringify({ errors, external })); run.errors = errors; run.external = external;
      } catch (error) { if (dir) { mkdirSync(dir, { recursive: true }); await page.screenshot({ path: join(dir, `${width}-${lang}-FAILED.png`), fullPage: true, animations: 'disabled' }); writeFileSync(join(dir, `${width}-${lang}-FAILED.txt`), await page.locator('body').innerText()); writeFileSync(join(dir, `${width}-${lang}-FAILED-calls.json`), JSON.stringify(await page.evaluate(() => window.marketingControlCalls), null, 2)); } throw error; }
      finally { await page.close(); }
    }
    console.log(`${evidence.diagnostic ? 'DIAGNOSTIC only, not acceptance:' : 'Marketing controls PASS:'} ${evidence.runs.length} layouts, ${evidence.runs.reduce((sum, run) => sum + run.scenarios.length, 0)} states.`);
  } finally { if (dir) { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'evidence.json'), JSON.stringify(evidence, null, 2)); } await browser?.close(); server.kill('SIGTERM'); }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
