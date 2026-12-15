#!/usr/bin/env node
/**
 * Marketing «الخطط» and «الرئيسية» on the workspace preview's synthetic plans (src/dev/screens/mktplans/plansFixture.ts),
 * at 390 × 844 and 1366 × 900, in Arabic and English (docs/marketing/plans.md, docs/marketing/home.md):
 *   - /m/plans: the timeline on a computer, the list as cards on a phone; the period heading never pushes the page
 *     sideways; the agent's warnings and the latest changes are drawn;
 *   - the four plan pages (annual, launch, seasonal, monthly) open with their figures and back link;
 *   - «خطة جديدة» opens one dialog with a field-level error for a missing name, and closes on Escape;
 *   - Home (/m) draws work sent back to the viewer, its approvals list, Market's open opportunities and the agent's log;
 *   - every state: no sideways scroll, touch targets at least 44 px on a phone and 40 on a computer, earth fills only the
 *     main button (B3.2), Latin digits, no page error.
 * Reads only the fixture; it sends nothing anywhere.
 */
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { startMarketingPreview } from '../marketing-ui-preview.mjs';

const PREVIEW = '/marketing-workspace-preview.html';
const EARTH_FILL = 'rgb(107, 66, 38)';
const MAIN_BUTTON = '.standard-button--main, .app-btn.primary';
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PLANS = { annual: uuid(500), launch: uuid(501), seasonal: uuid(502), monthly: uuid(503) };
const assert = (condition, message) => { if (!condition) throw new Error(message); };

async function measure(page, label) {
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const m = await page.evaluate(({ earth, mainButton }) => {
    const shown = (e) => { const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1 && !e.closest('[inert],[hidden],[aria-hidden=true]') && getComputedStyle(e).visibility !== 'hidden'; };
    const root = document.querySelector('#root');
    const scope = [...document.querySelectorAll('[role=dialog]')].filter(shown).at(-1) ?? root.querySelector('main') ?? root;
    const min = innerWidth < 768 ? 43.5 : 39.5;
    const tiny = [...scope.querySelectorAll('button, a[href], [role=radio], [role=tab]')].filter(shown)
      .filter((e) => !e.closest('[data-testid="preview-bar"]') && !e.closest('.standard-visually-hidden') && e.getBoundingClientRect().height < min)
      .map((e) => `${e.tagName.toLowerCase()} «${e.textContent.trim().slice(0, 30)}» ${Math.round(e.getBoundingClientRect().height)}px`);
    const earthFills = [...root.querySelectorAll('*')].filter((e) => shown(e) && !e.closest('[data-testid="preview-bar"]')
      && getComputedStyle(e).backgroundColor === earth && !e.matches(mainButton) && !e.closest(mainButton))
      .map((e) => `${e.tagName.toLowerCase()}.${String(e.className).split(' ')[0]} «${e.textContent.trim().slice(0, 24)}»`);
    return {
      page: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), viewport: innerWidth,
      tiny, earthFills, arabicDigits: /[٠-٩]/.test(scope.innerText),
    };
  }, { earth: EARTH_FILL, mainButton: MAIN_BUTTON });
  const problems = [];
  if (m.page > m.viewport + 1) problems.push(`the page scrolls sideways ${m.page} > ${m.viewport}`);
  if (m.tiny.length) problems.push(`small targets: ${m.tiny.slice(0, 4).join(', ')}`);
  if (m.earthFills.length) problems.push(`earth fills besides the main button: ${m.earthFills.slice(0, 3).join(', ')}`);
  if (m.arabicDigits) problems.push('Arabic-Indic digits');
  assert(!problems.length, `${label}: ${problems.join('; ')}`);
  console.log(`ok ${label}: no sideways scroll (${m.page}/${m.viewport}), targets, earth only on the main button, Latin digits`);
}

async function run(browser, origin, width, lang) {
  const page = await browser.newPage({ viewport: { width, height: width < 768 ? 844 : 900 }, timezoneId: 'Asia/Riyadh' });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // The preview's other areas reach for a database that does not exist; a failed load is theirs, a script error is ours.
  page.on('console', (m) => { if (m.type() === 'error' && !/^Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.setDefaultTimeout(15000);
  const t = (en, ar) => (lang === 'ar' ? ar : en);
  const tag = `${width}-${lang}`;
  const open = async (hash) => {
    await page.goto(`${origin}${PREVIEW}#${hash}`, { waitUntil: 'networkidle' });
    if (lang === 'en') await page.getByRole('button', { name: 'English', exact: true }).click();
    await page.evaluate(() => document.fonts.ready);
  };
  try {
    // The plans page: the timeline on a computer, cards on a phone.
    await open('/m/plans');
    await page.getByRole('heading', { level: 1, name: t('Plans', 'الخطط') }).waitFor();
    if (width < 768) await page.locator('.mp-cards .mp-cardrow').first().waitFor();
    else await page.locator('.mp-time .mp-bar').first().waitFor();
    await page.getByText(t('The agent’s warnings', 'تنبيهات الوكيل')).first().waitFor();
    await measure(page, `marketing-plans-list-${tag}`);
    if (width >= 768) {
      const rows = await page.locator('.mp-time__row').evaluateAll((rs) => rs.map((r) => r.getBoundingClientRect()));
      const overlap = rows.some((a, i) => rows.some((b, j) => j > i && a.top < b.bottom - 1 && b.top < a.bottom - 1 && Math.abs(a.left - b.left) < 1));
      assert(!overlap, `marketing-plans-timeline-${tag}: timeline rows overlap`);
      await page.getByRole('tab', { name: t('List', 'القائمة') }).click();
      await page.locator('.mp-table tbody tr').first().waitFor();
      await measure(page, `marketing-plans-table-${tag}`);
    }
    // A new plan: one dialog, the missing name said under its field, Escape closes it.
    await page.getByRole('button', { name: t('New plan', 'خطة جديدة') }).first().click();
    const dialog = page.getByRole('dialog', { name: t('New plan', 'خطة جديدة') });
    await dialog.waitFor();
    await dialog.getByRole('radio', { name: t('Seasonal', 'موسمية') }).click();
    await dialog.getByRole('button', { name: t('Create plan', 'إنشاء الخطة'), exact: true }).click();
    await dialog.getByText(t('Enter the plan’s name.', 'اكتب اسم الخطة.')).first().waitFor();
    await measure(page, `marketing-plans-new-${tag}`);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    console.log(`ok marketing-plans-new-error-${tag}: a missing name shows under its field; Escape closes the dialog`);
    // With two clients, New plan opened on a project keeps it while it asks which projects are the client's, and keeps it
    // once the answer says it is theirs.
    await page.goto(`${origin}${PREVIEW}?clients=two#/m/plans?project=${uuid(1)}`, { waitUntil: 'networkidle' });
    if (lang === 'en') await page.getByRole('button', { name: 'English', exact: true }).click();
    await page.getByRole('button', { name: t('New plan', 'خطة جديدة') }).first().click();
    const two = page.getByRole('dialog', { name: t('New plan', 'خطة جديدة') });
    await two.waitFor();
    const chosen = async () => two.getByRole('radio', { name: 'مشروع الواحة' }).first().getAttribute('aria-checked');
    assert(await chosen() === 'true', `marketing-plans-new-two-${tag}: the project the dialog opened with is not chosen`);
    await page.waitForTimeout(1500);
    assert(await chosen() === 'true', `marketing-plans-new-two-${tag}: the chosen project was dropped while the client's projects loaded`);
    await measure(page, `marketing-plans-new-two-clients-${tag}`);
    // Choosing the agency client offers its own project only, and drops the one that is not theirs.
    await two.getByRole('radio', { name: 'أمواج للتطوير' }).click();
    await two.getByRole('radio', { name: 'مشروع الواحة' }).waitFor({ state: 'detached', timeout: 5000 });
    assert(await two.getByRole('radio', { name: 'مشروع النخيل' }).count() === 1, `marketing-plans-new-two-${tag}: the agency client's own project is not offered`);
    await measure(page, `marketing-plans-new-agency-client-${tag}`);
    await page.keyboard.press('Escape');
    await two.waitFor({ state: 'hidden' });
    console.log(`ok marketing-plans-new-two-${tag}: with two clients the chosen project stays chosen`);
    // Each kind of plan opens with its figures and a way back.
    for (const [kind, id] of Object.entries(PLANS)) {
      await open(`/m/plans/${id}`);
      await page.getByRole('group', { name: t('Plan figures', 'أرقام الخطة') }).waitFor();
      await page.getByText(t('Versions and changes', 'النسخ والتغييرات')).first().waitFor();
      assert(await page.locator(`a[href$="/m/plans"]`).count() >= 1, `marketing-plans-${kind}-${tag}: no way back to the plans`);
      await measure(page, `marketing-plans-${kind}-${tag}`);
    }
    // Home: the approvals list and the agent's log.
    await open('/m');
    await page.getByRole('heading', { name: t('Approvals', 'الاعتمادات') }).first().waitFor();
    await page.locator('#mw-agent').waitFor();
    await page.locator('#mw-opportunities').waitFor();
    await page.locator('section[aria-labelledby="mw-opportunities"] .mp-agent__entry').first().waitFor();
    await measure(page, `marketing-home-approvals-opportunities-agent-${tag}`);
    // Work sent back to the person viewing: its note shows, it opens the work, and Done clears it.
    const returned = page.locator('section[aria-labelledby="mw-returned"]');
    await returned.locator('.mp-agent__why').first().waitFor();
    assert(await returned.locator('a[href*="/m/content/"]').count() === 1, `marketing-home-returned-${tag}: no link to the returned post`);
    await returned.getByRole('button', { name: t('Done', 'تم') }).click();
    await returned.waitFor({ state: 'detached' });
    assert(!errors.length, `marketing-plans-${tag}: page errors: ${errors.slice(0, 3).join(' | ')}`);
  } finally {
    await page.close();
  }
}

async function main() {
  const executablePath = [process.env.DESIGN_BROWSER_EXE, chromium.executablePath(), '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium']
    .find((p) => p && existsSync(p));
  assert(executablePath, 'No private browser.');
  const server = await startMarketingPreview();
  const browser = await chromium.launch({ executablePath, headless: true });
  const failures = [];
  try {
    for (const width of [390, 1366]) for (const lang of ['ar', 'en']) {
      try { await run(browser, server.origin, width, lang); } catch (e) { failures.push(e.message.split('\n')[0]); console.log(`FAIL ${e.message.split('\n')[0]}`); }
    }
  } finally {
    await browser.close();
    server.child.kill('SIGTERM');
  }
  if (failures.length) throw new Error(`${failures.length} plans layout(s) failed`);
  console.log('Marketing plans rendered checks passed.');
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((e) => { console.error(e.message); process.exitCode = 1; });
}
