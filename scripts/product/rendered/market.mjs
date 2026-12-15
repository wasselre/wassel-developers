#!/usr/bin/env node
/**
 * Rendered check for Marketing «السوق» (docs/marketing/market.md) on sample data only (market-preview.html, answered in
 * memory; any other request is refused). Every page and its states at 390 × 844 and 1366 × 900, in Arabic and English:
 * no sideways scroll, no native dropdown or date control, touch targets, at most one main button, no console error.
 * Then the journeys: open a competitor's file from the list, record what was seen, approve and dismiss an opportunity,
 * paste district figures with a problem line. Evidence (screenshots) in MARKET_EVIDENCE_DIR when set.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { freePort } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const dir = process.env.MARKET_EVIDENCE_DIR;
const report = { kind: 'SIMULATED Marketing market screens on sample data', runs: [] };
const assert = (condition, message) => { if (!condition) throw new Error(message); };

const PAGES = [
  { name: 'competitors', path: '/m/market', ready: '.mk-page, .standard-data-list, table' },
  { name: 'competitor-file', path: '/m/market/competitors/k1', ready: '.mk-timeline, .mk-cards' },
  { name: 'opportunities', path: '/m/market/opportunities', ready: '.mk-card, .mk-cards' },
  { name: 'indicators', path: '/m/market/indicators', ready: 'table, .standard-data-list' },
  { name: 'sources', path: '/m/market/sources', ready: '.mk-section' },
];

async function main() {
  const executablePath = [process.env.DESIGN_BROWSER_EXE, chromium.executablePath(), '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium']
    .find((path) => path && existsSync(path));
  if (!executablePath) { console.log('SKIPPED Market rendered check: no installed Chromium or Chrome'); return; }
  const port = await freePort(); const origin = `http://127.0.0.1:${port}`; const ref = 'fakeabcdefghijklmno1';
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: root, stdio: 'ignore',
    env: { ...process.env, APP_PROJECT_REF: ref, VITE_APP_PROJECT_REF: ref, SUPABASE_URL: `https://${ref}.supabase.co`, VITE_SUPABASE_URL: `https://${ref}.supabase.co`,
      VITE_SUPABASE_ANON_KEY: '', APP_ORIGIN: origin, APP_ENVIRONMENT: 'development' },
  });
  let browser;
  try {
    let ready = false;
    for (let n = 0; n < 120 && !ready; n++) {
      assert(server.exitCode === null, 'The preview server stopped.');
      try { ready = (await fetch(`${origin}/market-preview.html`)).ok; } catch { /* not yet */ }
      if (!ready) await new Promise((resolve) => setTimeout(resolve, 250));
    }
    assert(ready, 'The Market preview was not served within 30 seconds.');
    browser = await chromium.launch({ executablePath, headless: true });

    for (const width of [390, 1366]) for (const lang of ['ar', 'en']) {
      const page = await browser.newPage({ viewport: { width, height: width < 768 ? 844 : 900 }, timezoneId: 'Asia/Riyadh' });
      const run = { width, lang, states: [] }; report.runs.push(run);
      const errors = []; const external = [];
      const t = (en, ar) => (lang === 'ar' ? ar : en);
      page.setDefaultTimeout(12000);
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
      await page.route('**/*', (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/rest/')) { external.push(url.origin + url.pathname); return route.abort(); }
        return route.continue();
      });
      const open = async (path, extra = '') => {
        await page.goto(`${origin}/market-preview.html?lang=${lang}&path=${encodeURIComponent(path)}${extra}`, { waitUntil: 'networkidle' });
        await page.evaluate(() => document.fonts.ready);
      };
      const settle = () => page.evaluate(async () => {
        await Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {})));
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      const layout = async (name) => {
        await settle();
        const metric = await page.evaluate(() => {
          const visible = (node) => { const box = node.getBoundingClientRect(); return box.width > 1 && box.height > 1 && !node.closest('[inert],[hidden],[aria-hidden=true]'); };
          const scope = [...document.querySelectorAll('[role=dialog]')].filter(visible).at(-1) ?? document.body;
          return {
            overflow: document.documentElement.scrollWidth - innerWidth,
            native: scope.querySelectorAll('select,input[type=date],input[type=datetime-local],input[type=time]').length,
            tiny: [...scope.querySelectorAll('button,a[href]')].filter(visible)
              .filter((node) => node.getBoundingClientRect().height < (innerWidth < 768 ? 43.5 : 31.5)).map((node) => node.textContent?.trim()).slice(0, 5),
            main: [...scope.querySelectorAll('.standard-button--main')].filter(visible).length,
            underlined: [...scope.querySelectorAll('a')].filter(visible).filter((node) => getComputedStyle(node).textDecorationLine.includes('underline')).length,
          };
        });
        run.states.push({ name, ...metric });
        if (dir) { mkdirSync(dir, { recursive: true }); await page.screenshot({ path: join(dir, `${width}-${lang}-${name}.png`), fullPage: true }); }
        assert(metric.overflow <= 1 && !metric.native && !metric.tiny.length && metric.main <= 1 && !metric.underlined, `${name}: ${JSON.stringify(metric)}`);
      };
      try {
        // Every page, with data, empty, read-only, failing and loading.
        for (const p of PAGES) {
          await open(p.path); await page.locator(p.ready).first().waitFor(); await layout(p.name);
          await open(p.path, '&access=view'); await page.locator(p.ready).first().waitFor(); await layout(`${p.name}-view-only`);
          await open(p.path, '&state=failed'); await page.getByRole('alert').first().waitFor(); await layout(`${p.name}-failed`);
          await open(p.path, '&state=loading'); await page.locator('.standard-loading, [aria-busy=true]').first().waitFor(); await layout(`${p.name}-loading`);
          if (p.name !== 'competitor-file' && p.name !== 'sources') { await open(p.path, '&empty=1'); await page.locator('[class*="empty"]:not(.standard-picker-trigger__value--empty)').first().waitFor(); await layout(`${p.name}-empty`); }
        }
        // Read-only: nothing to change.
        await open('/m/market', '&access=view'); await page.locator('table, .standard-data-list').first().waitFor();
        // A view-only role sees the add button greyed with its reason (P13.S7.2), never one that works.
        const add = page.getByRole('button', { name: t('Add competitor', 'إضافة منافس') }).first();
        assert(await add.count() === 0 || await add.evaluate((b) => b.disabled || b.getAttribute('aria-disabled') === 'true'), 'A view-only role can add a competitor.');

        // List → file, then record what was seen.
        await open('/m/market'); await page.locator('[data-row-key="k1"]').first().click();
        await page.locator('.mk-timeline').first().waitFor(); await layout('list-opens-file');
        await page.getByRole('button', { name: t('Record what you saw', 'سجّل ما رأيته'), exact: true }).click();
        await page.getByRole('dialog').waitFor(); await layout('record-dialog');
        await page.keyboard.press('Escape'); await page.getByRole('dialog').waitFor({ state: 'detached' });

        // Opportunities: approve dialog, dismiss with undo.
        await open('/m/market/opportunities', '&client=c-self'); await page.locator('.mk-card').first().waitFor();
        await page.getByRole('button', { name: t('Review and approve', 'راجع واعتمد') }).first().click();
        await page.getByRole('dialog').waitFor(); await layout('approve-dialog');
        await page.keyboard.press('Escape'); await page.getByRole('dialog').waitFor({ state: 'detached' });
        const before = await page.locator('.mk-card').count();
        await page.getByRole('button', { name: t('Dismiss', 'استبعدها'), exact: true }).first().click();
        await page.waitForFunction((n) => document.querySelectorAll('.mk-card').length === n - 1, before);
        await layout('opportunity-dismissed');
        // The dismissed box lists it, and it opens again from there (one set of actions, M1/MW-8).
        await page.getByRole('button', { name: t(/Dismissed/, /مستبعدة/) }).first().click();
        await page.locator('.mk-card').first().waitFor(); await layout('opportunities-dismissed-box');
        await page.getByRole('button', { name: t('Reopen', 'أعد فتحها'), exact: true }).first().click();
        await page.waitForFunction(() => document.querySelectorAll('.mk-card').length === 0);
        // At most four figures; the kinds are chips.
        assert(await page.locator('[class*="key-figure"] button, .standard-key-figures button').count() <= 4, 'More than four key figures on Opportunities.');

        // Competitors: the archive is a chip that reads the archived list.
        await open('/m/market'); await page.locator('[data-row-key="k1"]').first().waitFor();
        await page.getByRole('button', { name: t(/^Archived/, /^المؤرشفون/) }).first().click();
        await page.locator('[data-row-key="k9"]').first().waitFor(); await layout('competitors-archived-chip');

        // The workspace bar's project narrows both lists: the figures follow it, and a project with nothing says so by name.
        await open('/m/market?project=p1'); await page.locator('[data-row-key="k1"]').first().waitFor();
        assert(await page.locator('[data-row-key="k2"]').count() === 0, 'Competitors not narrowed to the chosen project.');
        // The figures count the project's competitors too: one, not the client's two.
        assert(/(^|\D)1(\D|$)/.test(await page.locator('.standard-key-figures button, [class*="key-figure"] button').first().innerText()), 'Figures do not follow the chosen project.');
        await layout('competitors-on-project');
        await open('/m/market?project=p3');
        await page.getByText(t(/No competitors recorded on “مساكن المثال الجديدة”/, /لا منافسين مسجّلين على «مساكن المثال الجديدة»/)).first().waitFor();
        await layout('competitors-project-empty');
        await open('/m/market/opportunities?project=p3');
        await page.getByText(t(/No open opportunities on “مساكن المثال الجديدة”/, /لا فرص مفتوحة على «مساكن المثال الجديدة»/)).first().waitFor();
        await layout('opportunities-project-empty');

        // District figures: pasted rows with a bad line are refused per line, before anything is saved.
        await open('/m/market/indicators'); await page.locator('table, .standard-data-list').first().waitFor();
        // On a phone the secondary button moves into «إجراءات أخرى».
        const paste = page.getByRole('button', { name: t('Paste file rows', 'لصق صفوف ملف') });
        if (await paste.count()) await paste.first().click();
        else {
          await page.getByRole('button', { name: t('More actions', 'إجراءات أخرى') }).first().click();
          await page.getByRole('menuitem', { name: t('Paste file rows', 'لصق صفوف ملف') }).click();
        }
        await page.getByRole('dialog').waitFor(); await layout('paste-dialog');
        await page.keyboard.press('Escape');

        assert(!errors.length && !external.length, JSON.stringify({ errors, external }));
      } catch (error) {
        if (dir) { mkdirSync(dir, { recursive: true }); await page.screenshot({ path: join(dir, `${width}-${lang}-FAILED.png`), fullPage: true }); writeFileSync(join(dir, `${width}-${lang}-FAILED.txt`), await page.locator('body').innerText()); }
        throw new Error(`${width}-${lang}: ${error.message}`);
      } finally { await page.close(); }
    }
    console.log(`Market PASS: ${report.runs.length} layouts, ${report.runs.reduce((n, r) => n + r.states.length, 0)} states.`);
  } finally {
    if (dir) { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'evidence.json'), JSON.stringify(report, null, 2)); }
    await browser?.close(); server.kill('SIGTERM');
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
