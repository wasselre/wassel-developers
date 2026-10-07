import assert from 'node:assert/strict';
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
  await page.goto(`${origin}?lang=en&recordfiles=0${query}#/model/clients/${clientId}${tab ? `?tab=${tab}` : ''}`);
  if (query.includes('denied=1')) await page.getByText('You do not have permission to view this client', { exact: true }).waitFor();
  else await page.getByRole('navigation', { name: 'Client profile sections' }).waitFor();
};
const state = () => page.evaluate(() => ({ saves: window.clientProfilePreview.saves, client: window.clientProfilePreview.getClient() }));
try {
  await open();
  console.log('Checking profile and saves…');
  const nav = page.getByRole('navigation', { name: 'Client profile sections' });
  ok(await nav.getByRole('button').count() === 3, 'Exactly three primary tabs');
  ok(!await page.getByText('Preferred Bedrooms', { exact: true }).isVisible(), 'Extra preferences start collapsed');
  ok(await page.getByText('Appointment Booking Call', { exact: true }).count() > 0, 'Next action uses a readable sales-process label');

  const basics = page.getByRole('region', { name: 'Client details' });
  await basics.locator('input').first().fill('Client details test');
  await basics.locator('input').first().press('Tab');
  await basics.getByRole('button', { name: 'Save client details', exact: true }).click();
  await page.getByText('Client details saved.', { exact: true }).waitFor();
  let snapshot = await state();
  ok(snapshot.saves.at(-1).expectedVersion === 1, 'Basics save uses loaded version');
  ok(snapshot.client.data.untouched_marker === 'preserve-me', 'Basics preserve unrelated data');
  ok(snapshot.client.data.notes.length === 1, 'Basics preserve existing note history');

  await page.locator('#profile-preferences select').first().selectOption('1100000');
  await page.getByRole('button', { name: 'Save preferences', exact: true }).click();
  await page.getByText('Preferences saved', { exact: true }).waitFor();
  snapshot = await state();
  ok(snapshot.saves.at(-1).expectedVersion === 2, 'Preferences adopt preceding basics save version');
  ok(snapshot.client.data.budget.min === 1100000, 'Budget save reaches existing field');
  ok(snapshot.client.data.preference_constraints.budget.strictness === 'soft', 'Preference sidecars preserved');

  await basics.locator('input').first().fill('Second details save');
  await basics.locator('input').first().press('Tab');
  await basics.getByRole('button', { name: 'Save client details', exact: true }).click();
  await page.waitForFunction(() => window.clientProfilePreview.getClient().data.client_name === 'Second details save');
  snapshot = await state();
  ok(snapshot.saves.at(-1).expectedVersion === 3, 'Basics adopt preceding preference save version');
  ok(snapshot.client.data.budget.min === 1100000, 'Basics do not overwrite saved preference changes');

  await basics.locator('textarea').fill('New sales context');
  await basics.locator('textarea').locator('..').getByRole('button').click();
  await basics.getByRole('button', { name: 'Save client details', exact: true }).click();
  await page.waitForFunction(() => window.clientProfilePreview.getClient().data.notes.length === 2);
  snapshot = await state();
  ok(snapshot.client.data.notes[0].text.includes('والديه'), 'Appending a note preserves the original note');
  ok(snapshot.client.data.notes[1].text === 'New sales context', 'Sales note saved using existing note structure');

  await page.getByRole('combobox', { name: 'Client interest: مساكن الروضة · نموذج' }).selectOption('interested');
  await page.getByText('Interest updated.', { exact: true }).waitFor();
  snapshot = await state();
  ok(snapshot.saves.at(-1).id.endsWith('502') && snapshot.saves.at(-1).data.status === 'interested', 'Presented and interested are independently saved statuses');

  await nav.getByRole('button', { name: 'Activity', exact: true }).click();
  await page.getByRole('button', { name: 'Calls', exact: true }).click();
  await page.getByRole('button', { name: 'WhatsApp', exact: true }).last().click();
  ok(await nav.getByRole('button', { name: 'Activity', exact: true }).getAttribute('aria-current') === 'page', 'Communication history stays within Activity');
  await nav.getByRole('button', { name: 'Linked records', exact: true }).click();
  ok(await page.getByRole('heading', { name: 'Linked records', exact: true }).isVisible(), 'Related records remain accessible');

  for (const [legacy, primary] of [['calls', 'Activity'], ['whatsapp', 'Activity'], ['preferences', 'Profile'], ['related', 'Linked records']]) {
    await open('', legacy);
    ok(await page.getByRole('navigation').getByRole('button', { name: primary, exact: true }).getAttribute('aria-current') === 'page', `Legacy ${legacy} link resolves`);
  }
  console.log('Checking blank preferences, permissions and save outcomes…');

  await open();
  await page.getByRole('link', { name: 'New client', exact: true }).click();
  await page.getByRole('heading', { name: 'Client details', exact: true }).waitFor();
  ok(await page.locator('#profile-preferences select').first().inputValue() === '', 'Unknown budget has no assumed minimum');
  ok(await page.locator('#profile-preferences select').nth(1).inputValue() === '', 'Unknown budget has no assumed maximum');

  await open('&readonly=1');
  ok(await page.getByText('Read-only', { exact: true }).count() >= 1, 'Read-only profile is labelled');
  ok(await page.getByRole('combobox', { name: 'Assigned salesperson' }).isDisabled(), 'Read-only salesperson cannot be edited');
  ok(await page.getByRole('button', { name: 'Add project or unit', exact: true }).count() === 0, 'Read-only profile cannot add shortlist options');
  ok(await page.getByRole('button', { name: 'Save client details', exact: true }).count() === 0, 'Read-only profile cannot save basics');

  await open('&denied=1');
  await page.getByText('You do not have permission to view this client', { exact: true }).waitFor();
  ok(await page.getByRole('heading', { name: 'Client details', exact: true }).count() === 0, 'View denial does not render profile details');

  await open('&conflict=1');
  await page.getByRole('region', { name: 'Client details' }).locator('input').first().fill('Conflict draft');
  await page.getByRole('region', { name: 'Client details' }).locator('input').first().press('Tab');
  await page.getByRole('button', { name: 'Save client details', exact: true }).click();
  await page.getByText('Client was edited elsewhere — reload the profile before saving.', { exact: true }).waitFor();
  ok((await state()).client.data.client_name !== 'Conflict draft', 'Conflict does not pretend the change saved');

  await open();
  await page.getByRole('region', { name: 'Client details' }).locator('input').first().fill('Pending edit');
  await page.getByRole('region', { name: 'Client details' }).locator('input').first().press('Tab');
  await page.evaluate(() => window.clientProfilePreview.externalEdit());
  await page.getByRole('button', { name: 'Save client details', exact: true }).click();
  await page.getByText('Client was edited elsewhere — reload the profile before saving.', { exact: true }).waitFor();
  ok((await state()).saves.at(-1).expectedVersion === 1, 'An in-progress edit retains its loaded version across an external update');
  ok((await state()).client.data.untouched_marker === 'external-edit', 'A genuine concurrent edit is not overwritten');

  await open('&queued=1');
  await page.getByRole('region', { name: 'Client details' }).locator('input').first().fill('Offline draft');
  await page.getByRole('region', { name: 'Client details' }).locator('input').first().press('Tab');
  await page.getByRole('button', { name: 'Save client details', exact: true }).click();
  await page.getByText('Saved locally — awaiting sync.', { exact: true }).waitFor();
  ok((await state()).client.version === 1, 'Queued save does not claim a new database version');

  await page.setViewportSize({ width: 390, height: 844 });
  await open();
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'English mobile profile fits the viewport');
  await page.screenshot({ path: 'scripts/client-profile-qa/mobile-en.png', fullPage: true });
  await page.getByRole('button', { name: 'العربية / English', exact: true }).click();
  await page.getByRole('heading', { name: 'بيانات العميل', exact: true }).waitFor();
  ok(await page.evaluate(() => document.documentElement.dir === 'rtl'), 'Arabic uses RTL');
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Arabic mobile profile fits the viewport');
  await page.screenshot({ path: 'scripts/client-profile-qa/mobile-ar.png', fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: 'scripts/client-profile-qa/desktop-ar.png', fullPage: true });
  ok(errors.length === 0, `Browser errors: ${errors.join('; ')}`);
  console.log(`PASS ${checks} client profile browser checks; Arabic/English, mobile, old links, edits, conflicts, offline and permissions.`);
} finally { await browser.close(); }
