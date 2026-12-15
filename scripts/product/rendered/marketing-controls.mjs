#!/usr/bin/env node
/**
 * Actual Marketing components, entirely SIMULATED typed receipts; all API/off-origin traffic blocked.
 * MARKETING_CONTROLS_WIDTHS=phone or computer and MARKETING_CONTROLS_LANGS=ar or en run only that width's or language's
 * layouts (unset: all four). GitHub runs the four as parts at once (scripts/ci/screens.mjs SPLIT; owner, 14 Dec 2026:
 * parts of about 8 minutes or less), so together they are this whole check, each layout once.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { freePort } from '../check-design-rendered.mjs';
const root = fileURLToPath(new URL('../../..', import.meta.url)), preview = '/design-standard-marketing-controls-preview.html';
const dir = process.env.MARKETING_CONTROLS_EVIDENCE_DIR;
const evidence = { kind: 'SIMULATED actual Marketing components; typed synthetic APIs, no actual provider/business/role writes', diagnostic: process.argv.includes('--smoke'), runs: [] };
const focusedOnly = process.argv.some((value) => /--(?:adverse|card|settings|forms|campaign|missing|corrections)-only/.test(value));
const full = !focusedOnly;
const assert = (condition, message) => { if (!condition) throw new Error(message); };
/** Only the part an environment variable names (unset: all of them). */
const only = (variable, named) => {
  const value = process.env[variable];
  if (!value) return Object.values(named);
  assert(value in named, `${variable} takes ${Object.keys(named).join(' or ')}, not ${value}`);
  return [named[value]];
};
async function main() {
  const executablePath = [process.env.DESIGN_BROWSER_EXE, chromium.executablePath(), '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium'].find((path) => path && existsSync(path));
  assert(executablePath, 'No private headless browser.');
  const port = await freePort(), origin = `http://127.0.0.1:${port}`, ref = 'fakeabcdefghijklmno1';
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--config', 'src/dev/screens/marketing-controls/vite.config.mjs', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: root, stdio: 'ignore', env: { ...process.env, APP_PROJECT_REF: ref, VITE_APP_PROJECT_REF: ref, SUPABASE_URL: `https://${ref}.supabase.co`, VITE_SUPABASE_URL: `https://${ref}.supabase.co`, VITE_SUPABASE_ANON_KEY: 'synthetic-marketing-controls-key', APP_ORIGIN: origin, APP_ENVIRONMENT: 'development' } });
  let browser;
  try {
    let ready = false; for (let n = 0; n < 120; n++) { assert(server.exitCode === null, 'Private Marketing server stopped.'); try { if ((await fetch(origin + preview)).ok) { ready = true; break; } } catch {} await new Promise((resolve) => setTimeout(resolve, 250)); }
    assert(ready, 'Private Marketing server unavailable.'); browser = await chromium.launch({ executablePath, headless: true });
    for (const width of (process.argv.some((arg) => ['--desktop-en', '--desktop-ar'].includes(arg)) ? [1366] : only('MARKETING_CONTROLS_WIDTHS', { phone: 390, computer: 1366 }))) for (const lang of (process.argv.includes('--desktop-en') ? ['en'] : process.argv.includes('--desktop-ar') ? ['ar'] : only('MARKETING_CONTROLS_LANGS', { ar: 'ar', en: 'en' }))) {
      const page = await browser.newPage({ viewport: { width, height: width < 768 ? 844 : 900 } }), errors = [], external = [];
      const run = { width, lang, scenarios: [] }; evidence.runs.push(run);
      page.on('pageerror', (error) => errors.push(error.message));
      await page.route('**/*', (route) => { const url = new URL(route.request().url()); if (url.origin !== origin || url.pathname.startsWith('/api/')) { external.push(url.origin + url.pathname); return route.abort(); } return route.continue(); });
      const t = (en, ar) => lang === 'ar' ? ar : en;
      const open = async (path, query = '') => { await page.goto(`${origin}${path}?lang=${lang}&${query}`, { waitUntil: 'networkidle' }); await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(250); assert(await page.evaluate(() => [...document.fonts].some((font) => /Tajawal/.test(font.family) && font.status === 'loaded')), 'Real Tajawal font did not load.'); };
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
        if (full) {
          // The project page's «التسويق» tab: the units line names units with a price offer sent and with a reservation request.
          await open('/m/fixture/project-tab');
          const line = t('6 of 12 available; 2 with a price offer sent; 3 with a reservation request', '6 متاحة من 12، ووحدتان عليهما عرض سعر، و3 وحدات عليها طلب حجز');
          await page.getByText(line, { exact: false }).first().waitFor();
          await layout('project-tab');
        }
        if (full || process.argv.includes('--campaign-only')) {
          const chooseTab = async (name) => { const tabs = page.locator('.app-camp > .standard-tabs'), item = tabs.getByRole('tab', { name, exact: true }); if (!await item.count()) { await tabs.getByRole('button', { name: new RegExp(t('^More:', '^المزيد:')) }).click(); await page.getByRole('dialog').getByRole('tab', { name, exact: true }).click(); await page.getByRole('dialog').waitFor({ state: 'hidden' }); } else await item.click(); await item.waitFor(); assert(await item.getAttribute('aria-selected') === 'true', 'Campaign group selection must remain visible after using tabs or More.'); };

          await open('/m/fixture/linked-campaign'); await page.locator('.app-camp > .standard-tabs').getByRole('tab', { name: t('Results', 'النتائج'), exact: true }).waitFor(); await page.locator('.app-camp-status .app-run').waitFor({ state: 'visible' }); await layout('campaign-results');
          await chooseTab(t('Ad sets (2)', 'المجموعات الإعلانية (2)')); await layout('campaign-ad-sets');
          if (width < 768) { assert(await page.locator('.marketing-campaign-card').count() === 2 && await page.locator('.app-camp-table').count() === 0, 'Phone ad sets are not readable cards.'); await page.locator('.marketing-campaign-controls summary').click(); }
          await page.getByRole('button', { name: t('Filter Spend', 'فلتر الصرف'), exact: true }).first().click(); await page.getByRole('dialog').waitFor();
          const minimum = page.getByRole('textbox', { name: t('From', 'من'), exact: true }); await minimum.fill('100.25'); assert(await minimum.inputValue() === '100.25', 'The campaign number filter rounded an entered decimal.'); await layout('campaign-decimal-filter');
          await page.getByRole('button', { name: t('Done', 'تم'), exact: true }).click(); await page.getByRole('dialog').waitFor({ state: 'hidden' }); await page.getByRole('button', { name: t('Clear filters', 'مسح الفلاتر'), exact: true }).click();
          await chooseTab(t('Ads (10)', 'الإعلانات (10)')); await layout('campaign-ads');
          if (width < 768) {
            assert(await page.locator('.marketing-campaign-card').count() === 10 && await page.locator('.app-camp-table').count() === 0, 'Phone ads are not readable cards.');
            await page.locator('.marketing-campaign-card').first().getByRole('button', { name: t('All numbers', 'كل الأرقام'), exact: true }).click(); await layout('campaign-phone-all-numbers');
            await page.locator('.marketing-campaign-card').first().getByRole('button', { name: t('Close', 'إغلاق'), exact: true }).click();
            await page.locator('.marketing-campaign-controls summary').click();
          }
          for (let iteration = 0; iteration < 3; iteration++) {
          await page.getByRole('button', { name: t('Filter Ad', 'فلتر الإعلان'), exact: true }).click(); await page.getByRole('textbox', { name: t('Search the name', 'ابحث في الاسم'), exact: true }).fill('Ad7'); await layout(`campaign-name-filter-${iteration}`); await page.keyboard.press('Escape'); await page.getByRole('dialog').waitFor({ state: 'hidden' });
          await page.waitForFunction((label) => document.activeElement?.getAttribute('aria-label') === label, t('Filter Ad', 'فلتر الإعلان'), { timeout: 2000 });
          assert(await page.getByRole('button', { name: t('Filter Ad', 'فلتر الإعلان'), exact: true }).evaluate((node) => document.activeElement === node), 'Closing campaign filter did not return focus to its opener.');
          await page.getByRole('button', { name: t('Clear filters', 'مسح الفلاتر'), exact: true }).click();
          }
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
          await page.evaluate(() => window.marketingControlRelease('form.placements')); await page.waitForFunction(() => [...document.querySelectorAll('[data-task-page] input')].find((node) => node.id && document.querySelector(`label[for="${node.id}"]`)?.textContent.includes(document.documentElement.lang === 'ar' ? 'عنوان المحتوى' : 'Content title'))?.disabled === false);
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
          // A tick's hidden input must stay inside the tick: placed on the dialog surface it made the surface scroll, and a click scrolled the title away.
          const surfaceStill = () => dialog.evaluate((node) => { const surface = node.closest('.standard-overlay__surface') ?? node, body = surface.querySelector('.standard-overlay__body'), header = surface.querySelector('.standard-overlay__header'); return { scrollTop: surface.scrollTop, scrollHeight: surface.scrollHeight, clientHeight: surface.clientHeight, headerTop: Math.round(header.getBoundingClientRect().top - surface.getBoundingClientRect().top), bodyScrolls: body ? body.scrollHeight > body.clientHeight : null }; });
          const stillOk = (m) => m.scrollTop === 0 && m.scrollHeight <= m.clientHeight + 1 && m.headerTop >= 0;
          const placementTick = dialog.locator('.marketing-standard-tick').last(); await placementTick.waitFor(); const startMetric = await surfaceStill();
          assert(startMetric.bodyScrolls, `campaign-placement-tick/${width}/${lang}: the settings step no longer scrolls, so this check proves nothing; use a longer dialog: ${JSON.stringify(startMetric)}`);
          assert(stillOk(startMetric), `campaign-placement-tick/${width}/${lang}: the dialog surface scrolls before any click: ${JSON.stringify(startMetric)}`);
          const ticked = await placementTick.locator('input').isChecked(); await placementTick.click(); assert(await placementTick.locator('input').isChecked() !== ticked, 'The placement tick did not change.'); await page.waitForTimeout(150);
          const tickMetric = await surfaceStill(); assert(stillOk(tickMetric), `campaign-placement-tick/${width}/${lang}: clicking a tick moved the dialog: ${JSON.stringify(tickMetric)}`);
          run.scenarios.push({ name: 'campaign-placement-tick', before: startMetric, after: tickMetric });
          await placementTick.click(); assert(await placementTick.locator('input').isChecked() === ticked, 'The placement tick did not change back.'); assert(stillOk(await surfaceStill()), 'Unticking moved the dialog.');
          await dialog.getByRole('button', { name: t('Continue', 'التالي'), exact: true }).click(); await layout('campaign-review');
          await dialog.getByRole('button', { name: t('Confirm & create campaign', 'تأكيد وإنشاء الحملة'), exact: true }).click(); await page.locator('.standard-failure-banner[role=alert]').waitFor(); await layout('campaign-refused');
          await dialog.getByRole('button', { name: t('Back', 'السابق'), exact: true }).click(); await campaignName().fill('TEST latest campaign'); await dialog.getByRole('button', { name: t('Continue', 'التالي'), exact: true }).click(); await retry().click(); await page.getByRole('dialog').waitFor({ state: 'hidden' });
          const campaigns = await calls('shell.action'); assert(campaigns.length === 2 && campaigns[0].args[1].id === campaigns[1].args[1].id && campaigns[1].args[1].name === 'TEST latest campaign' && campaigns.every((entry) => entry.args[0] === 'campaign_create'), 'Campaign Retry lost latest values or duplicated its idempotency key.');
          await page.getByRole('heading', { name: 'TEST latest campaign', exact: true }).waitFor(); await layout('campaign-local-acknowledged');
          await fresh('/m/fixture/batches', 'fail=form.previewBatch,form.createBatch,form.undoBatch'); await page.getByRole('button', { name: t('Plan a batch', 'تخطيط دفعة'), exact: true }).click();
          const batchName = () => page.getByRole('textbox', { name: t('Batch name', 'اسم الدفعة'), exact: true }); await batchName().waitFor(); await batchName().fill('TEST refused batch');
          await page.getByRole('button', { name: t('Preview capacity', 'معاينة الطاقة'), exact: true }).click(); await page.locator('.standard-failure-banner[role=alert]').waitFor(); await layout('batch-preview-refused'); await batchName().fill('TEST latest batch'); await retry().click(); await page.locator('.standard-failure-banner[role=alert]').waitFor({ state: 'hidden' }); await layout('batch-capacity-preview');
          await page.getByRole('button', { name: new RegExp(t('^Create [0-9]+ items$', '^إنشاء ([0-9]+ (عناصر|عنصراً|عنصر)|عنصراً واحداً|عنصرين)$')) }).click(); await page.locator('.standard-failure-banner[role=alert]').waitFor(); await layout('batch-create-refused'); await retry().click(); await page.getByRole('dialog').waitFor({ state: 'hidden' });
          const batches = await calls('form.createBatch'); assert(batches.length === 2 && batches[0].args[0].id === batches[1].args[0].id, 'Batch retry duplicated its idempotency key.');
          await page.getByRole('heading', { name: 'TEST latest batch', exact: true }).waitFor(); await layout('batch-acknowledged-list');
          await page.getByRole('button', { name: t('Undo batch', 'تراجع عن الدفعة'), exact: true }).click(); await page.getByRole('heading', { name: t('Undo this batch', 'التراجع عن الدفعة'), exact: true }).waitFor(); await layout('batch-undo-question'); await page.getByRole('button', { name: t('Archive unstarted items', 'أرشفة العناصر التي لم تبدأ'), exact: true }).click(); await page.locator('.standard-failure-banner[role=alert]').waitFor(); await layout('batch-undo-refused');
          await page.getByRole('button', { name: t('Archive unstarted items', 'أرشفة العناصر التي لم تبدأ'), exact: true }).click(); await page.getByRole('heading', { name: t('Undo this batch', 'التراجع عن الدفعة'), exact: true }).waitFor({ state: 'hidden' }); assert((await calls('form.undoBatch')).length === 2, 'Batch undo acknowledgement missing or duplicated.'); await layout('batch-undo-acknowledged');
          // The batch list is part of the page, not a pop-up: after the undo the batch is still listed and nothing is over it.
          assert(await page.getByRole('dialog').count() === 0 && await page.getByRole('heading', { name: 'TEST latest batch', exact: true }).isVisible(), 'After the undo the batch list did not stay with its batch.');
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
          await page.getByRole('switch').first().waitFor(); assert(await page.getByRole('switch').first().isDisabled(), 'Unknown plan allowed switching a stopped designer on.'); await layout('designer-plan-pending');
          await page.evaluate(() => window.marketingControlRelease('designer.act:designer_plan')); await page.waitForFunction(() => !document.querySelector('main [role=switch]').disabled);
          await layout('designer-plan-known');
          await fresh(`/m/studio/designer/profiles/${uuid(100)}`); await page.getByRole('tab', { name: t('Settings', 'الإعدادات'), exact: true }).click();
          await page.getByRole('slider').first().waitFor(); await layout('design-profile-settings');
        }
        if (!focusedOnly) { await open('/m/studio'); await page.getByRole('button', { name: t('New card', 'بطاقة جديدة'), exact: true }).click(); await page.locator('[data-task-page]').waitFor(); await layout('new-card-form'); await page.getByRole('button', { name: t('Close', 'إغلاق'), exact: true }).click(); await page.locator('[data-task-page]').waitFor({ state: 'detached' }); await page.waitForFunction((label) => document.activeElement?.textContent?.trim() === label, t('New card', 'بطاقة جديدة'), { timeout: 2000 }); }
        if (full || process.argv.includes('--adverse') || process.argv.includes('--adverse-only')) {
          const fresh = async (path, query = '') => { await open(path, query); await page.evaluate(() => localStorage.clear()); await page.reload({ waitUntil: 'networkidle' }); await page.evaluate(() => document.fonts.ready); };
          const calls = (action) => page.evaluate((name) => window.marketingControlCalls.filter((entry) => entry.action === name), action);
          const retry = () => page.getByRole('button', { name: t('Try again', 'إعادة المحاولة'), exact: true }).first();
          const brandName = () => page.getByRole('textbox', { name: t('Name in English', 'الاسم بالإنجليزية'), exact: true });
          const brandSave = () => page.getByRole('button', { name: t('Save the brand', 'حفظ الهوية'), exact: true });
          await fresh('/m/studio/brand', 'fail=writer.saveBrand'); await page.getByRole('button', { name: t('Edit: The company', 'تعديل: الشركة'), exact: true }).click(); await brandName().waitFor(); assert(await brandSave().isDisabled(), 'Unchanged brand enabled Save.');
          await brandName().fill('TEST refused brand'); await brandSave().click(); await page.getByRole('alert').waitFor(); await layout('brand-refused');
          await brandName().fill('TEST latest brand'); await retry().click();
          await page.waitForFunction(() => JSON.parse(localStorage.getItem('marketing-controls-studio'))?.brand?.name_en === 'TEST latest brand');
          assert((await calls('writer.saveBrand')).length === 2 && (await calls('writer.saveBrand'))[1].args[0].name_en === 'TEST latest brand', 'Brand retry did not use latest fields.');
          await page.getByRole('button', { name: t('Saved', 'تم الحفظ'), exact: true }).waitFor(); await layout('brand-acknowledged');
          await page.waitForTimeout(2200); assert(await brandSave().isDisabled(), 'Acknowledged brand remained dirty.');
          await page.getByRole('button', { name: t('Edit: The company', 'تعديل: الشركة'), exact: true }).click(); await brandName().fill('TEST unfinished brand'); await open('/m/studio'); await open('/m/studio/brand'); await brandName().waitFor(); assert(await brandName().inputValue() === 'TEST unfinished brand', 'Reopening lost brand draft.');
          await page.getByRole('button', { name: t('Discard changes', 'تجاهل التغييرات'), exact: true }).click(); await page.getByRole('button', { name: t('Edit: The company', 'تعديل: الشركة'), exact: true }).click(); assert(await brandName().inputValue() === 'TEST latest brand', 'Discard lost acknowledged brand.'); await layout('brand-draft-discarded');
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
        if (full || process.argv.includes('--corrections-only')) {
          const fresh = async (path, query = '') => { await open(path, query); await page.evaluate(() => localStorage.clear()); await page.reload({ waitUntil: 'networkidle' }); };
          await fresh('/m/studio/brand');
          const rule = page.getByRole('textbox', { name: t('Rule in Arabic', 'القاعدة بالعربية'), exact: true }).first(); await page.getByRole('button', { name: t('Edit: Voice: house rules', 'تعديل: النبرة: قواعد الشركة'), exact: true }).click(); await rule.waitFor();
          await rule.fill('قاعدة عربية طويلة للاختبار'); await rule.focus(); await page.waitForTimeout(180);
          const labels = await page.locator('.br-words .standard-field__label').evaluateAll((nodes) => nodes.map((node) => ({ text: node.textContent, height: node.getBoundingClientRect().height, line: parseFloat(getComputedStyle(node).lineHeight) })));
          assert(labels.length >= 2 && labels.every((label) => label.height <= label.line + 1), `Brand paired label still wraps over its value: ${JSON.stringify(labels)}`); await layout('brand-readable-paired-labels');
          await fresh('/m/studio/brand'); await page.getByRole('button', { name: t('Edit: Type', 'تعديل: الخطوط'), exact: true }).click(); await page.getByRole('button', { name: t('Edit: Voice: house rules', 'تعديل: النبرة: قواعد الشركة'), exact: true }).click(); await page.getByRole('button', { name: t('Edit: Calls to action', 'تعديل: الدعوات إلى الإجراء'), exact: true }).click(); await rule.waitFor();
          await page.getByRole('textbox', { name: t('Heading font', 'خط العناوين'), exact: true }).focus();
          for (let step = 0; step < 16; step++) { await page.keyboard.press('Tab'); if (await rule.evaluate((node) => document.activeElement === node)) break; }
          assert(await rule.evaluate((node) => document.activeElement === node), 'Normal keyboard navigation never reached the rule.');
          const focusVisible = async () => {
            await page.waitForTimeout(80);
            const bounds = await page.evaluate(() => { const field = document.activeElement, rect = field.getBoundingClientRect(), footer = document.querySelector('.standard-frame__bottom')?.getBoundingClientRect(); return { top: rect.top, bottom: rect.bottom, footer: footer?.top ?? innerHeight, hit: document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) === field }; });
            assert(bounds.top >= 4 && bounds.bottom <= bounds.footer - 4 && bounds.hit, `Focused Marketing field is hidden: ${JSON.stringify(bounds)}`);
          };
          await focusVisible(); await rule.fill('TEST dirty keyboard rule'); await focusVisible();
          const cta = page.getByRole('textbox', { name: t('In Arabic', 'بالعربية'), exact: true }).first();
          let checkedFields = 0;
          for (let step = 0; step < 60; step++) {
            await page.keyboard.press('Tab');
            if (await page.evaluate(() => document.activeElement?.matches('.br-words input.standard-field__input'))) { await focusVisible(); checkedFields++; }
            if (await cta.evaluate((node) => document.activeElement === node)) break;
          }
          assert(await cta.evaluate((node) => document.activeElement === node), 'Keyboard did not reach the later CTA field.'); assert(checkedFields >= 1, 'The keyboard walk checked no Brand field behind the save bar.'); await layout('brand-keyboard-visible-fields');
          await fresh('/m/rules/new'); const ruleSave = page.getByRole('button', { name: t('Save the rule', 'احفظ القاعدة'), exact: true }); await ruleSave.waitFor();
          assert(await ruleSave.isDisabled(), 'Empty rule enabled Save.');
          await page.getByRole('textbox', { name: t('Name', 'الاسم'), exact: true }).fill('TEST unsaved phone rule');
          if (width < 768) {
            const bounds = await ruleSave.evaluate((node) => { const r = node.getBoundingClientRect(); return { width: r.width, height: r.height, top: r.top, bottom: r.bottom, fixed: getComputedStyle(node.closest('.standard-frame__bottom')).position, viewport: innerHeight }; });
            assert(bounds.fixed === 'fixed' && bounds.width >= width - 64 && bounds.height >= 48 && bounds.top >= 0 && bounds.bottom <= bounds.viewport, `Rule phone save not fixed/full width: ${JSON.stringify(bounds)}`);
          }
          await layout('rule-phone-action');
          await fresh(`/m/studio/profiles/${uuid(62)}`);
          const name = page.getByRole('textbox', { name: t('Name in English', 'الاسم بالإنجليزية'), exact: true }); await name.waitFor(); await name.fill('TEST unrelated name retained');
          const before = await page.locator('.sec-piece').count(); await page.getByRole('button', { name: t('Remove the piece', 'حذف القطعة'), exact: true }).first().click();
          assert(await page.locator('.sec-piece').count() === before - 1, 'Piece was not removed.');
          await page.locator('.standard-undo-bar__undo').click();
          assert(await page.locator('.sec-piece').count() === before && await name.inputValue() === 'TEST unrelated name retained', 'Piece Undo lost settings or unrelated edits.'); await layout('profile-piece-undo');
          await fresh('/m/settings', 'tab=writer&fail=writer.act:default_profile');
          const quality = () => page.getByRole('radiogroup', { name: t('Writing quality', 'جودة الكتابة'), exact: true });
          const profiles = () => page.getByRole('radiogroup', { name: t('The profile new cards start with', 'الملف الذي تبدأ به البطاقات الجديدة'), exact: true });
          const second = () => profiles().getByRole('radio', { name: t('2 · Location and nearby', '2 · الموقع والقرب'), exact: true });
          await quality().waitFor(); await quality().getByRole('radio', { name: t('Faster, costs less', 'أسرع وأقل تكلفة'), exact: true }).click(); await second().click();
          await page.locator('.standard-failure-banner[role=alert]').waitFor(); await layout('settings-partial-before-reopen');
          const originalCalls = await page.evaluate(() => window.marketingControlCalls); assert(originalCalls.filter((c) => c.action === 'writer.act:writer_switch').length === 1 && originalCalls.filter((c) => c.action === 'writer.act:default_profile').length === 1, 'Partial ACK did not cover both groups.');
          await open('/m/settings', 'tab=writer&hold=writer.profiles'); await page.waitForTimeout(500);
          assert(await profiles().count() === 0, 'Dependent settings field was restored before its catalog was ready.');
          await page.evaluate(() => window.marketingControlRelease('writer.profiles')); await second().waitFor();
          assert(await second().getAttribute('aria-checked') === 'true' && await quality().getByRole('radio', { name: t('Faster, costs less', 'أسرع وأقل تكلفة'), exact: true }).getAttribute('aria-checked') === 'true', 'Partial ACK lost the unfinished choice or acknowledged value after reopening.');
          await page.waitForTimeout(900); assert(await page.evaluate(() => window.marketingControlCalls.filter((c) => c.action.startsWith('writer.act:')).length) === 0, 'Restored settings auto-saved.'); await layout('settings-partial-reopened');
          await page.getByRole('button', { name: t('Save pending changes', 'حفظ التغييرات المعلقة'), exact: true }).click();
          await page.getByRole('button', { name: t('Save pending changes', 'حفظ التغييرات المعلقة'), exact: true }).waitFor({ state: 'hidden' });
          const remaining = await page.evaluate(() => window.marketingControlCalls.filter((c) => c.action.startsWith('writer.act:'))); assert(remaining.length === 1 && remaining[0].action === 'writer.act:default_profile', 'Reopened Retry repeated acknowledged settings.'); await layout('settings-partial-saved');
        }
        assert(!errors.length && !external.length, JSON.stringify({ errors, external })); run.errors = errors; run.external = external;
      } catch (error) { if (dir) { mkdirSync(dir, { recursive: true }); await page.screenshot({ path: join(dir, `${width}-${lang}-FAILED.png`), fullPage: true, animations: 'disabled' }); writeFileSync(join(dir, `${width}-${lang}-FAILED.txt`), await page.locator('body').innerText()); writeFileSync(join(dir, `${width}-${lang}-FAILED-calls.json`), JSON.stringify(await page.evaluate(() => window.marketingControlCalls), null, 2)); writeFileSync(join(dir, `${width}-${lang}-FAILED-focus.json`), JSON.stringify(await page.evaluate(() => ({ active: document.activeElement?.outerHTML, filters: [...document.querySelectorAll('button[aria-label]')].filter((node) => /Filter|فلتر/.test(node.getAttribute('aria-label'))).map((node) => ({ label: node.getAttribute('aria-label'), connected: node.isConnected, disabled: node.disabled, inert: !!node.closest('[inert]'), visible: node.getBoundingClientRect().width > 0 })) })), null, 2)); } throw error; }
      finally { await page.close(); }
    }
    console.log(`${evidence.diagnostic ? 'DIAGNOSTIC only, not acceptance:' : 'Marketing controls PASS:'} ${evidence.runs.length} layouts, ${evidence.runs.reduce((sum, run) => sum + run.scenarios.length, 0)} states.`);
  } finally { if (dir) { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'evidence.json'), JSON.stringify(evidence, null, 2)); } await browser?.close(); server.kill('SIGTERM'); }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
