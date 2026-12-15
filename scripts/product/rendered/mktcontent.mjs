#!/usr/bin/env node
/**
 * The Content pages (docs/marketing/content.md) as rendered: packages, outdated materials, styles and the library's
 * versions panel, on the typed synthetic preview src/dev/screens/mktcontent (no network; every off-origin and /api
 * request is aborted). At 390 × 844 and 1366 × 900, in Arabic and English, it checks every state (loaded, loading,
 * empty, failed, no access, read-only) for overflow, one h1, no native pickers, touch targets, named fields, one main
 * button, the Tajawal font, Latin digits and no raw error text, and walks the journeys: requesting a package,
 * preparing an update, recording that a material still holds, closing a warning, choosing a default style, a refused
 * write keeping what was typed, and the picture editor opening. MKTCONTENT_EVIDENCE_DIR saves a screenshot of each.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { freePort } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const dir = process.env.MKTCONTENT_EVIDENCE_DIR;
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const evidence = { kind: 'SIMULATED real Content components on typed synthetic data; no network', runs: [] };

async function main() {
  const executablePath = [process.env.DESIGN_BROWSER_EXE, chromium.executablePath(), '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium'].find((p) => p && existsSync(p));
  assert(executablePath, 'No private headless browser.');
  const port = await freePort(), origin = `http://127.0.0.1:${port}`, ref = 'fakeabcdefghijklmno1';
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--config', 'src/dev/screens/mktcontent/vite.config.mjs', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    { cwd: root, stdio: 'ignore', env: { ...process.env, APP_PROJECT_REF: ref, VITE_APP_PROJECT_REF: ref, SUPABASE_URL: `https://${ref}.supabase.co`, VITE_SUPABASE_URL: `https://${ref}.supabase.co`, VITE_SUPABASE_ANON_KEY: 'synthetic-mktcontent-key', APP_ORIGIN: origin, APP_ENVIRONMENT: 'development' } });
  let browser;
  try {
    let ready = false;
    for (let n = 0; n < 160; n++) { assert(server.exitCode === null, 'Preview server stopped.'); try { if ((await fetch(`${origin}/design-standard-mktcontent-preview.html`)).ok) { ready = true; break; } } catch {} await new Promise((r) => setTimeout(r, 250)); }
    assert(ready, 'Preview server unavailable.');
    browser = await chromium.launch({ executablePath, headless: true });
    for (const width of [390, 1366]) for (const lang of ['ar', 'en']) {
      const page = await browser.newPage({ viewport: { width, height: width < 768 ? 844 : 900 } }), errors = [], external = [];
      const run = { width, lang, scenarios: [] }; evidence.runs.push(run);
      page.on('pageerror', (e) => errors.push(e.message));
      await page.route('**/*', (route) => { const url = new URL(route.request().url()); if (url.origin !== origin || url.pathname.startsWith('/api/')) { external.push(url.origin + url.pathname); return route.abort(); } return route.continue(); });
      const t = (en, ar) => (lang === 'ar' ? ar : en);
      const open = async (path, query = '') => {
        await page.goto(`${origin}${path}?lang=${lang}${query ? `&${query}` : ''}`, { waitUntil: 'networkidle' });
        await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(400);
      };
      const layout = async (name, { loading = false } = {}) => {
        const m = await page.evaluate(() => {
          const visible = (node) => { const r = node.getBoundingClientRect(); return r.width > 1 && r.height > 1 && !node.closest('[inert],[aria-hidden=true],.sr-only,[hidden]'); };
          const dialogs = [...document.querySelectorAll('[role=dialog]')].filter(visible), scope = dialogs.at(-1) ?? document.querySelector('main');
          return {
            overflow: document.documentElement.scrollWidth - innerWidth, h1: document.querySelectorAll('main h1').length, modals: dialogs.filter((n) => n.getAttribute('aria-modal') === 'true').length,
            native: scope.querySelectorAll('select,input[type=date],input[type=time],input[type=datetime-local]').length,
            tiny: [...scope.querySelectorAll('button,a[href]')].filter(visible).filter((n) => n.getBoundingClientRect().height < (innerWidth < 768 ? 43.5 : 39.5)).map((n) => n.textContent.trim() || n.getAttribute('aria-label')),
            unnamed: [...scope.querySelectorAll('input:not([type=hidden]):not([type=range]),textarea')].filter(visible).filter((n) => !n.labels?.length && !n.getAttribute('aria-label')).length,
            primary: [...scope.querySelectorAll('.standard-button--main')].filter(visible).length,
            fonts: [...scope.querySelectorAll('h1,h2,h3,label,p,button')].filter(visible).filter((n) => !getComputedStyle(n).fontFamily.includes('Tajawal')).map((n) => n.tagName),
            raw: /SIMULATED private network refusal|permission_required|42501|undefined|NaN|\[object/.test(scope.innerText), eastern: /[٠-٩]/.test(scope.innerText),
            clipped: [...scope.querySelectorAll('.mct-list button,.mct-list a[href],.mct-list .mct-row__title')].filter(visible).filter((n) => { const r = n.getBoundingClientRect(), box = n.closest('.mct-list').getBoundingClientRect(); return r.left < box.left - 1 || r.right > box.right + 1 || (n.classList.contains('mct-row__title') && r.width < 60); }).map((n) => n.textContent.trim().slice(0, 30) || n.getAttribute('aria-label')),
            small: [...scope.querySelectorAll('p,span,dd,dt,li')].filter(visible).filter((n) => n.childElementCount === 0 && n.textContent.trim() && parseFloat(getComputedStyle(n).fontSize) < 12.5).map((n) => n.textContent.trim().slice(0, 30)),
          };
        });
        run.scenarios.push({ name, ...m });
        if (dir) { mkdirSync(dir, { recursive: true }); await page.screenshot({ path: join(dir, `${width}-${lang}-${name}.png`), fullPage: true, animations: 'disabled' }); }
        const ok = m.overflow <= 1 && (loading || m.h1 === 1) && m.modals <= 1 && !m.native && !m.tiny.length && !m.unnamed && m.primary <= 1 && !m.fonts.length && !m.raw && !m.eastern && !m.small.length && !m.clipped.length;
        assert(ok, `${name}/${width}/${lang}: ${JSON.stringify(m)}`);
      };
      const dialog = () => page.getByRole('dialog').last();

      // Every page in every state.
      for (const [name, path] of [['packages', '/m/packages'], ['outdated', '/m/outdated'], ['styles', '/m/styles'], ['versions', '/m/library-panel']]) {
        await open(path); await layout(name);
        if (name !== 'versions') {
          await open(path, 'status=empty'); await layout(`${name}-empty`);
          await open(path, 'status=failed'); await layout(`${name}-failed`);
          assert(await page.getByRole('button', { name: t('Try again', 'إعادة المحاولة') }).count() > 0 || await page.getByRole('button', { name: /retry|إعادة/i }).count() > 0, `${name}: the failed state offers no retry.`);
          await open(path, 'role=none'); await layout(`${name}-no-access`);
          await open(path, 'role=viewer'); await layout(`${name}-viewer`);
        }
      }
      await page.goto(`${origin}/m/packages?lang=${lang}&status=loading`, { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(600); await layout('packages-loading', { loading: true });

      // A viewer is offered no write.
      await open('/m/packages', 'role=viewer');
      assert(!await page.getByRole('button', { name: t('Request a package', 'طلب حزمة') }).count(), 'A viewer is offered Request a package.');
      await open('/m/outdated', 'role=viewer');
      assert(!await page.getByRole('button', { name: t('Prepare the update', 'جهّز التحديث') }).count(), 'A viewer is offered Prepare the update.');

      // Requesting a package; a refused send keeps what was typed, the retry sends it.
      await open('/m/packages', 'fail=createPackage');
      await page.getByRole('button', { name: t('Request a package', 'طلب حزمة') }).first().click();
      await dialog().waitFor(); await layout('package-request');
      await dialog().getByRole('textbox', { name: t('Title *', 'العنوان *') }).fill(t('Spring launch', 'إطلاق الربيع'));
      await dialog().getByRole('radio', { name: 'مشروع النخيل' }).click();
      const before = await page.getByRole('dialog').count();
      await dialog().getByRole('button', { name: new RegExp(t('Goals', 'الأهداف')) }).first().click();
      await page.waitForTimeout(300);
      await page.getByRole('dialog').last().getByRole('option').first().click().catch(async () => { await page.getByRole('dialog').last().getByRole('checkbox').first().click(); });
      await page.waitForTimeout(200);
      if (await page.getByRole('dialog').count() > before) {
        const done = page.getByRole('dialog').last().getByRole('button', { name: /^(تم|Done|اعتماد|Apply|حفظ|Save)$/ });
        if (await done.count()) await done.first().click(); else await page.keyboard.press('Escape');
      }
      await page.waitForTimeout(200);
      await dialog().getByRole('button', { name: t('Send the request', 'إرسال الطلب') }).click();
      const cost = page.getByRole('dialog').last();
      await cost.getByRole('button').filter({ hasText: /متابعة|Continue|موافق|نعم|Go ahead|ابدأ|Start/ }).first().click();
      await page.getByRole('alert').first().waitFor();
      assert(await dialog().getByRole('textbox', { name: t('Title *', 'العنوان *') }).inputValue() === t('Spring launch', 'إطلاق الربيع'), 'A refused package request lost the title.');
      await layout('package-request-refused');
      await dialog().getByRole('button', { name: t('Send the request', 'إرسال الطلب') }).click();
      await page.getByRole('dialog').last().getByRole('button').filter({ hasText: /متابعة|Continue|موافق|نعم|Go ahead|ابدأ|Start/ }).first().click();
      await page.getByRole('button', { name: new RegExp(t('Spring launch', 'إطلاق الربيع')) }).waitFor();
      assert(await page.getByRole('button', { name: new RegExp(t('Spring launch', 'إطلاق الربيع')) }).getAttribute('aria-expanded') === 'true', 'The new package does not open.');
      await layout('package-open');

      // A package that waits moves on by its own button, after the likely cost.
      await open('/m/packages');
      await page.getByRole('button', { name: /عرض نهاية السنة/ }).first().click();
      await page.getByRole('button', { name: t('Start the held parts', 'شغّل الأجزاء المتوقفة') }).click();
      await page.getByRole('dialog').last().getByRole('button').filter({ hasText: /متابعة|Continue|موافق|نعم|Go ahead|ابدأ|Start/ }).first().click();
      await page.getByRole('dialog').waitFor({ state: 'hidden' });
      assert((await page.evaluate(() => window.__calls?.map((c) => c.method) ?? [])).includes('advancePackage'), 'Moving the package on sent nothing.');
      await page.getByRole('button', { name: t('Start the held parts', 'شغّل الأجزاء المتوقفة') }).waitFor();
      await page.waitForTimeout(300);
      await layout('package-advanced');

      // A material with no saved goal asks for one before its update is prepared.
      await open('/m/outdated');
      await page.locator('li', { hasText: t('تصميم واجهة النوع (أ)', 'تصميم واجهة النوع (أ)') }).getByRole('button', { name: t('Prepare the update', 'جهّز التحديث') }).first().click();
      await page.getByRole('dialog').last().getByRole('button').filter({ hasText: /متابعة|Continue|موافق|نعم|Go ahead|ابدأ|Start/ }).first().click();
      await dialog().getByRole('heading', { name: t('Goal of the new words', 'هدف الكلمات الجديدة') }).waitFor();
      await layout('update-goal');
      const goalDialogs = await page.getByRole('dialog').count();
      await dialog().getByRole('button', { name: new RegExp(t('Goals', 'الأهداف')) }).first().click();
      await page.waitForTimeout(300);
      await page.getByRole('dialog').last().getByRole('option').first().click().catch(async () => { await page.getByRole('dialog').last().getByRole('checkbox').first().click(); });
      await page.waitForTimeout(200);
      if (await page.getByRole('dialog').count() > goalDialogs) {
        const done = page.getByRole('dialog').last().getByRole('button', { name: /^(تم|Done|اعتماد|Apply|حفظ|Save)$/ });
        if (await done.count()) await done.first().click(); else await page.keyboard.press('Escape');
      }
      await page.waitForTimeout(200);
      await dialog().getByRole('button', { name: t('Prepare the update', 'جهّز التحديث') }).click();
      await page.waitForURL(/\/m\/packages\?.*open=/);

      // Preparing an update opens its package.
      await open('/m/outdated');
      await page.getByRole('button', { name: t('Prepare the update', 'جهّز التحديث') }).first().click();
      await page.getByRole('dialog').last().getByRole('button').filter({ hasText: /متابعة|Continue|موافق|نعم|Go ahead|ابدأ|Start/ }).first().click();
      await page.waitForURL(/\/m\/packages\?.*open=/);
      await page.getByRole('button', { expanded: true }).first().waitFor(); await layout('update-prepared');

      // Still holds needs a reason; no longer used asks first.
      await open('/m/outdated');
      const more = page.getByRole('button', { name: new RegExp(`^${t('More actions', 'إجراءات أخرى')}`) });
      await more.first().click(); await page.locator('[role=menuitem]:visible', { hasText: t('It still holds', 'ما زالت صحيحة') }).click();
      await dialog().waitFor(); await layout('still-holds');
      // The other open warning from the same change can take the same reason.
      await dialog().getByRole('switch', { name: new RegExp(t('Save the same decision', 'احفظ القرار نفسه')) }).waitFor();
      await dialog().getByRole('textbox').fill(t('The post does not mention the price', 'المنشور لا يذكر السعر'));
      await dialog().getByRole('button', { name: t('Save the decision', 'حفظ القرار') }).click();
      await page.getByRole('dialog').waitFor({ state: 'hidden' });
      await page.waitForTimeout(600);
      const drop = page.locator('[role=menuitem]:visible', { hasText: t('No longer used', 'لم تعد مستخدمة') });
      for (let n = 0; n < 3 && !await drop.count(); n++) { await more.first().click(); await page.waitForTimeout(400); }
      await drop.click({ timeout: 5000 });
      await dialog().waitFor(); await layout('no-longer-used');
      await dialog().getByRole('button', { name: t('Close the warning', 'إغلاق التنبيه') }).click();
      await page.getByRole('dialog').waitFor({ state: 'hidden' });
      await page.getByRole('button', { name: new RegExp(t('Settled', 'حُسمت')) }).click(); await layout('settled');
      // Rows with an update in progress keep their actions, greyed with the reason.
      await page.getByRole('button', { name: new RegExp(t('Updates in progress', 'تحديثات قيد العمل')) }).click(); await layout('outdated-working');

      // Choosing a default style.
      // One client: the three styles side by side on a computer, stacked on the phone.
      await open('/m/styles', 'client=00000000-0000-4000-8000-000000000002'); await layout('styles-one-client');
      await open('/m/styles');
      await page.getByRole('radio', { name: t('Short and lively', 'حماسي قصير') }).first().click();
      await page.getByRole('status').filter({ hasText: t('Saved', 'حُفظ') }).first().waitFor(); await layout('style-chosen');

      // The picture editor opens on the panel.
      await open('/m/library-panel');
      await page.getByRole('button', { name: t('Edit the picture', 'تعديل الصورة') }).click();
      await dialog().waitFor(); await layout('picture-editor');

      const calls = await page.evaluate(() => window.__calls?.map((c) => c.method) ?? []);
      assert(!errors.length, `Page errors ${width}/${lang}: ${errors.join(' | ')}`);
      assert(!external.some((u) => !/\.(?:woff2?|ttf)$/.test(u) && !/fonts\.g/.test(u) && !/supabase\.co/.test(u)), `Unexpected requests: ${[...new Set(external)].join(', ')}`);
      run.calls = calls.length;
      await page.close();
    }
    if (dir) writeFileSync(join(dir, 'evidence.json'), JSON.stringify(evidence, null, 2));
    console.log(`Content rendered check passed: ${evidence.runs.reduce((n, r) => n + r.scenarios.length, 0)} layouts at 390 and 1366, Arabic and English.`);
  } finally {
    await browser?.close();
    server.kill('SIGTERM');
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
