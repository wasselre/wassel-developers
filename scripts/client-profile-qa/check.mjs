import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright-core';

const origin = 'http://localhost:5203/client-profile-preview.html';
const clientId = '00000000-0000-4000-8000-000000000201';
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const errors = [];
let checks = 0;
const ok = (condition, message) => { assert(condition, message); checks++; };
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error' && !m.text().includes('404')) errors.push(m.text()); });
const open = async (query = '', tab = '') => {
  await page.goto(`${origin}?lang=en&recordfiles=0&fixture=${Date.now()}${query}#/model/clients/${clientId}${tab ? `?tab=${tab}` : ''}`);
  if (query.includes('denied=1')) await page.getByText('You do not have permission to view this client', { exact: true }).waitFor();
  else await page.getByRole('navigation', { name: 'Client profile sections' }).waitFor();
};
const state = () => page.evaluate(() => ({ saves: window.clientProfilePreview.saves, client: window.clientProfilePreview.getClient() }));
try {
  const baseline = execFileSync('git', ['merge-base', 'origin/main', 'HEAD'], { encoding: 'utf8' }).trim();
  const unchanged = execFileSync('git', ['diff', baseline, '--', 'src/data/seedModels.ts', 'src/lib/schemaMigrations.ts', 'supabase', 'src/pages/Records/RecordFormPage.tsx', 'src/pages/Clients/components/tabs/PreferencesTab.tsx'], { encoding: 'utf8' });
  ok(unchanged === '', 'Field definitions, migrations, full form and original preference editor are unchanged');
  await open();
  console.log('Checking simplified 360 summaries and original editors…');
  const nav = page.getByRole('navigation', { name: 'Client profile sections' });
  const tools = page.getByRole('button', { name: 'Tools', exact: true });
  ok(await tools.count() === 1 && await tools.getAttribute('aria-expanded') === 'false', 'Header starts with one collapsed Tools button');
  ok(await page.getByRole('group', { name: 'Client tools', exact: true }).count() === 0, 'Header actions are hidden initially');
  await tools.click();
  const tray = page.getByRole('group', { name: 'Client tools', exact: true });
  ok(await tray.isVisible() && await tools.getAttribute('aria-expanded') === 'true', 'Tools reveals the action tray');
  for (const action of ['Next follow-up', 'WhatsApp', 'Financing', 'Find projects', 'Follow-up', 'Appointment', 'Advanced view', 'Retire']) {
    ok(await tray.getByRole('button', { name: action, exact: true }).isVisible(), `${action} is available inside Tools`);
  }
  ok(await tray.getByRole('link', { name: /Call with Maqsam/ }).isVisible(), 'Maqsam action stays available inside Tools');
  await tools.click();
  ok(await page.getByRole('group', { name: 'Client tools', exact: true }).count() === 0, 'Tools collapses the tray again');
  ok(await nav.getByRole('button').count() === 3, 'Exactly three primary tabs');
  const before = (await state()).client;
  const summary = page.getByRole('region', { name: 'Client summary' });
  ok(await summary.locator('input,select,textarea').count() === 0, '360 uses a summary rather than a replacement client form');
  ok(await page.locator('#profile-preferences input,#profile-preferences select').count() === 0, 'Preferences are summarised by default');
  ok(await page.locator('#profile-options select').count() === 0, 'Shortlist uses status badges rather than replacement fields');
  ok(await page.getByText('Appointment Booking Call', { exact: true }).count() > 0, 'Next action is readable');
  ok(await page.getByText('يشتري لوالديه؛ يحتاج مناقشة الخيارات مع أخيه.', { exact: true }).isVisible(), 'Sales context stays visible');
  ok(await page.locator('#profile-options').getByText('Presented', { exact: true }).isVisible(), 'Presented stays distinct from Interested');
  ok(await page.locator('#profile-options').getByText('Interested', { exact: true }).isVisible(), 'Existing shortlist statuses stay visible');

  await page.getByRole('button', { name: 'Edit preferences', exact: true }).click();
  const editor = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Client preferences', exact: true }) });
  await editor.waitFor();
  for (const label of ['Preferred Bedrooms', 'Preferred Area', 'Preferred Amenities', 'Preferred Language', 'Preference Notes']) {
    ok(await editor.getByText(label, { exact: true }).count() > 0, `Original ${label} field is available`);
  }
  await editor.locator('select:has(option[value="1000000"])').first().selectOption('1100000');
  await editor.getByRole('button', { name: 'Save preferences', exact: true }).click();
  await page.getByText('Preferences saved', { exact: true }).waitFor();
  const saved = await state();
  ok(saved.saves.at(-1).expectedVersion === 1, 'Original preference save uses loaded version');
  ok(saved.client.data.budget.min === 1100000, 'Original editor saves the same budget field');
  ok(saved.client.data.preference_constraints.budget.strictness === 'soft', 'Constraint sidecar is preserved');
  ok(saved.client.data.notes.length === before.data.notes.length && saved.client.data.untouched_marker === 'preserve-me', 'Notes and unrelated data are preserved');
  await page.getByRole('button', { name: 'Hide full fields', exact: true }).click();
  ok(await page.getByRole('heading', { name: 'Client preferences', exact: true }).count() === 0, 'Editor collapses back to summary');

  await page.getByRole('button', { name: 'Edit client details', exact: true }).click();
  await page.getByRole('button', { name: 'Back to client workspace', exact: true }).waitFor();
  await page.locator('input').first().waitFor();
  ok(page.url().includes('generic=1'), 'Client editing opens original full record form');
  ok(await page.getByText('Preferred Amenities', { exact: true }).count() > 0, 'Additional original fields remain in the full form');
  await page.getByRole('button', { name: 'Back to client workspace', exact: true }).click();
  await page.getByRole('heading', { name: 'Client summary', exact: true }).waitFor();
  await nav.getByRole('button', { name: 'Activity', exact: true }).click();
  await page.getByRole('button', { name: 'Calls', exact: true }).click();
  await page.getByRole('button', { name: 'WhatsApp', exact: true }).last().click();
  ok(await nav.getByRole('button', { name: 'Activity', exact: true }).getAttribute('aria-current') === 'page', 'Communication stays within Activity');
  await nav.getByRole('button', { name: 'Linked records', exact: true }).click();
  ok(await page.getByRole('heading', { name: 'Linked records', exact: true }).isVisible(), 'Linked records stay accessible');
  for (const [legacy, primary] of [['calls', 'Activity'], ['whatsapp', 'Activity'], ['preferences', 'Profile'], ['related', 'Linked records']]) {
    await open('', legacy);
    ok(await page.getByRole('navigation').getByRole('button', { name: primary, exact: true }).getAttribute('aria-current') === 'page', `Legacy ${legacy} link resolves`);
  }
  await open();
  await page.getByRole('link', { name: 'New client', exact: true }).click();
  await page.getByRole('heading', { name: 'Client summary', exact: true }).waitFor();
  ok(await page.locator('#profile-preferences').getByText('Not specified', { exact: true }).count() >= 2, 'Unknown preferences stay visibly unknown');
  ok((await state()).saves.length === 0, 'Opening the simplified view writes no data');
  await open('&readonly=1');
  ok(await page.getByRole('button', { name: 'View all fields', exact: true }).isVisible(), 'Read-only users can access all original fields');
  ok(await page.getByRole('button', { name: 'Add project or unit', exact: true }).count() === 0, 'Read-only users cannot add options');
  await page.getByRole('button', { name: 'View all preferences', exact: true }).click();
  ok(await page.getByText('Read-only', { exact: true }).count() >= 1, 'Original editor preserves read-only behavior');
  ok(await page.getByRole('button', { name: 'Save preferences', exact: true }).count() === 0, 'Read-only preferences cannot save');
  await open('&denied=1');
  ok(await page.getByRole('heading', { name: 'Client summary', exact: true }).count() === 0, 'View denial hides the client summary');

  await page.setViewportSize({ width: 390, height: 844 });
  await open();
  await page.getByRole('button', { name: 'Tools', exact: true }).click();
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Expanded Tools fits the English mobile viewport');
  await page.getByRole('button', { name: 'Tools', exact: true }).click();
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'English mobile summary fits');
  await page.screenshot({ path: 'scripts/client-profile-qa/mobile-en.png', fullPage: true });
  await page.getByRole('button', { name: 'العربية / English', exact: true }).click();
  await page.getByRole('heading', { name: 'ملخص العميل', exact: true }).waitFor();
  await page.getByRole('button', { name: 'الأدوات', exact: true }).click();
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Expanded Tools fits the Arabic mobile viewport');
  await page.getByRole('button', { name: 'الأدوات', exact: true }).click();
  ok(await page.evaluate(() => document.documentElement.dir === 'rtl'), 'Arabic uses RTL');
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Arabic mobile summary fits');
  await page.screenshot({ path: 'scripts/client-profile-qa/mobile-ar.png', fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: 'scripts/client-profile-qa/desktop-ar.png', fullPage: true });
  ok(errors.length === 0, `Browser errors: ${errors.join('; ')}`);
  console.log(`PASS ${checks} Client 360 checks; original fields/forms preserved, summaries, Arabic/English and mobile.`);
} finally { await browser.close(); }
