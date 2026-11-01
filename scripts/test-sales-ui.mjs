// Requires the dev server in this worktree on port 5184. Synthetic records only.
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const browser = await chromium.launch({ executablePath: process.env.SALES_TEST_BROWSER ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1080 } });
const errors = []; page.on('pageerror', e => errors.push(e.message));
const root = 'http://127.0.0.1:5184/sales-preview.html';
mkdirSync('docs/sales/screenshots', { recursive: true });
const capture = name => page.screenshot({ path: `docs/sales/screenshots/${name}.png`, fullPage: true });
async function screen(path) {
  await page.goto(`${root}#${path}`, { waitUntil: 'networkidle' });
  await page.getByText('LOCAL PREVIEW · SYNTHETIC DATA · NO LIVE ACTIONS', { exact: true }).waitFor();
}
try {
await screen('/sales-workspace/work-queue');
assert.equal(await page.getByRole('button', { name: /Project Finder/ }).count(), 0);
await capture('my-work-desktop');
await page.getByRole('button', { name: /المكالمات الفائتة/ }).click();
assert.match(await page.locator('.app-task-list').innerText(), /خالد/);
assert.doesNotMatch(await page.locator('.app-task-list').innerText(), /عبدالله/);
await screen('/sales-workspace/overview'); await capture('overview-desktop');
await page.locator('.app-metric').filter({ hasText: 'مكالمات فائتة تنتظر الرد' }).click();
await page.getByText('خالد · نموذج', { exact: true }).waitFor();
await screen('/sales-workspace/settings'); await capture('settings-desktop');
assert.equal(await page.locator('.app-agent-setting').count(), 2);
await screen('/model/followups/00000000-0000-4000-8000-000000000301');
await page.getByRole('button', { name: /التفضيلات/ }).first().click();
assert.doesNotMatch(await page.locator('body').innerText(), /محذوف|Deleted/, 'Empty preferences must not display unresolved imported geography defaults');
await capture('guided-preferences-desktop');
assert.equal(await page.getByRole('button', { name: /Project Finder|مطابقة/ }).count(), 0);
await page.getByRole('button', { name: /النتيجة/ }).first().click();
assert.match(await page.locator('body').innerText(), /لا يوجد رد|No answer/);
await page.getByRole('button', { name: 'لا يوجد رد', exact: true }).click();
await capture('guided-outcome-desktop');
await screen('/model/clients/00000000-0000-4000-8000-000000000201'); await capture('client-desktop');
await page.setViewportSize({ width: 390, height: 844 });
await screen('/sales-workspace/work-queue'); await capture('my-work-mobile');
assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'My Work has horizontal overflow');
await screen('/sales-workspace/settings'); await capture('settings-mobile');
assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Settings has horizontal overflow');
await screen('/sales-workspace/overview'); await capture('overview-mobile');
assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Overview has horizontal overflow');
await page.setViewportSize({ width: 1440, height: 1080 });
await screen('/sales-workspace/work-queue'); await page.getByRole('button', { name: 'العربية / English', exact: true }).click();
await page.getByRole('heading', { name: 'Sales', exact: true }).waitFor(); await capture('my-work-english');
assert.deepEqual(errors, []);
writeFileSync('docs/sales/screenshots/validation.json', JSON.stringify({ synthetic: true, desktop: '1440 × 1080', mobile: '390 × 844', pageErrors: errors, checked: ['queue filtering', 'metric drill-in', 'manager settings', 'guided preferences', 'original outcomes without Finder', 'client cockpit', 'mobile horizontal overflow', 'Arabic and English'] }, null, 2));
console.log('PASS sales UI: queue, drill-in, settings, guidance, client record, mobile layouts and English. Synthetic preview only.');
} finally { await browser.close(); }
