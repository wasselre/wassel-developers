#!/usr/bin/env node
/*
 * Rendered check for a picker opened inside another picker's sheet (RV6-2, 7 Dec 2026), on sample data only.
 * The path the owner takes: Leasing → «استفسار» pop-up → the unit field → type a unit that does not exist →
 * «إضافة وحدة جديدة» → in the unit's short form, «اختر المبنى». On a phone (390×844) the building sheet must open over
 * the unit's short form without closing it, and choosing a building must bring the person back to the short form with
 * the typed unit number still there and the building filled in; saving then chooses the new unit in the enquiry. The
 * same with Enter on «اختر المبنى» (keyboard), and with the header's back button, which returns to the short form
 * without choosing. At 1366×900 the nested building panel opens fully visible over the outer panel. Arabic and English.
 * Starts its own Vite on a free 127.0.0.1 port, opens design-standard-property-preview.html?screen=leasing&quickadd=on
 * (synthetic data, no backend). PM_NESTED_PHONE_WIDTH changes the phone width. Exits 1 on failure.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { freePort, openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const PREVIEW = '/design-standard-property-preview.html';
const SOURCE = '/src/dev/screens/property/preview.tsx';
const PHONE = Number(process.env.PM_NESTED_PHONE_WIDTH || process.env.DESIGN_PHONE_WIDTH || 390);
const isPhone = (width) => width < 768;

function browserExecutable() {
  const configured = process.env.DESIGN_BROWSER_EXE || process.env.REVIEW_BROWSER_EXE;
  if (configured) return configured;
  return [
    chromium.executablePath(),
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge', '/usr/bin/google-chrome',
  ].find((candidate) => candidate && existsSync(candidate)) || null;
}

async function servesPreview(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
    return response.ok && (await response.text()).includes(SOURCE);
  } catch {
    return false;
  }
}

async function startServer() {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--config', 'src/dev/screens/property/vite.config.mjs', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    { cwd: root, stdio: 'ignore', env: { ...process.env, FORCE_COLOR: '0' } });
  let spawnError = null;
  child.once('error', (error) => { spawnError = error; });
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (spawnError) { child.kill('SIGTERM'); throw spawnError; }
    if (child.exitCode !== null) throw new Error(`Vite exited with code ${child.exitCode}`);
    if (await servesPreview(`${origin}${PREVIEW}`)) return { child, origin };
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  child.kill('SIGTERM');
  throw new Error('Vite did not serve the properties preview within 30 seconds');
}

/** Opens the enquiry pop-up, types a unit that does not exist and opens the unit's short form. */
async function openShortForm(page, origin, width, lang, unitName) {
  const t = (en, ar) => (lang === 'ar' ? ar : en);
  await page.setViewportSize({ width, height: isPhone(width) ? 844 : 900 });
  await page.goto(`${origin}${PREVIEW}?screen=leasing&lang=${lang}&pm-leasing-view=enquiries&quickadd=on`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await page.getByRole('button', { name: t('Enquiry', 'استفسار'), exact: true }).click();
  const popup = page.locator('.standard-overlay__surface:visible');
  await popup.waitFor();
  await popup.getByRole('textbox', { name: t('Name', 'الاسم'), exact: true }).fill('SYNTHETIC nested enquiry');
  await popup.locator('[data-picker-trigger]').first().click();
  // The unit picker's own search box: a panel on a computer, the pop-up's sheet on a phone.
  await page.locator('.standard-picker-panel:visible input, .standard-picker-panel__embedded:visible input').first().fill(unitName);
  await page.getByRole('button', { name: new RegExp(`^${t('Add new unit', 'إضافة وحدة جديدة')}`) }).click();
  const form = page.locator('.standard-quick-add:visible');
  await form.waitFor();
  const number = form.getByRole('textbox').first();
  if ((await number.inputValue()) !== unitName) throw new Error(`the short form's unit number reads «${await number.inputValue()}», not «${unitName}»`);
  return { popup, form, number, t };
}

/** The short form's building field: its trigger, and what it shows. */
const buildingTrigger = (form) => form.locator('[data-picker-trigger]').first();

/** The building list is shown, fully on screen, and its first choice can be tapped where it is drawn. */
async function assertBuildingsShown(page, label, width) {
  const choice = page.getByRole('option', { name: /برج تجريبي|Sample Tower/ }).or(page.getByRole('button', { name: /برج تجريبي|Sample Tower/ })).first();
  await choice.waitFor({ timeout: 5000 }).catch(() => { throw new Error(`${label}: no building sheet opened (the unit's short form closed instead?)`); });
  await settle(page, label);
  const box = await choice.boundingBox();
  if (!box || box.y < 0 || box.y + box.height > (isPhone(width) ? 844 : 900) || box.x < 0 || box.x + box.width > width) {
    throw new Error(`${label}: the first building is off screen (${JSON.stringify(box)})`);
  }
  const hit = await page.evaluate(({ x, y }) => {
    const element = document.elementFromPoint(x, y);
    return element ? (element.closest('[role="option"], button')?.textContent ?? element.textContent ?? '') : '';
  }, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
  if (!/برج تجريبي|Sample Tower/.test(hit)) throw new Error(`${label}: the first building is covered at its centre by «${hit.trim().slice(0, 60)}»`);
  return choice;
}

async function checkPath(browser, origin, width, lang) {
  const label = `pm-nested-picker-${width}-${lang}`;
  const { context, page } = await openSteadyPage(browser, { viewport: { width, height: isPhone(width) ? 844 : 900 } });
  const failures = [];
  page.on('pageerror', (error) => failures.push(error.message));
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.origin !== origin || url.pathname.startsWith('/api') || url.pathname.startsWith('/rest')) failures.push(`request to ${request.url()}`);
  });
  try {
    // 1. Tap «اختر المبنى»: the building sheet opens over the short form; choosing returns to it, filled in.
    const unitName = lang === 'ar' ? 'وحدة متداخلة ٢٠١' : 'Nested unit 201';
    let { popup, form, number, t } = await openShortForm(page, origin, width, lang, unitName);
    await buildingTrigger(form).click();
    let choice = await assertBuildingsShown(page, `${label} tap`, width);
    if (isPhone(width)) {
      const title = await popup.locator('.standard-overlay__header h2').textContent();
      if (!/المبنى|Building/.test(title ?? '')) throw new Error(`${label}: the sheet's title reads «${title}», not the building field`);
      if (await page.getByText(/إضافة لم تكتمل|not finished/).count()) throw new Error(`${label}: opening the building sheet abandoned the unit's short form`);
    }
    const chosen = ((await choice.textContent()) ?? '').match(/برج تجريبي|Sample Tower/)[0];
    await choice.click();
    await form.waitFor({ timeout: 5000 }).catch(() => { throw new Error(`${label}: choosing a building did not bring back the unit's short form`); });
    if ((await number.inputValue()) !== unitName) throw new Error(`${label}: the typed unit number was lost («${await number.inputValue()}»)`);
    if (!((await buildingTrigger(form).textContent()) ?? '').includes(chosen)) throw new Error(`${label}: the building field does not show «${chosen}»`);

    // 2. The back button on the building sheet returns to the short form without changing the choice.
    if (isPhone(width)) {
      await buildingTrigger(form).click();
      await assertBuildingsShown(page, `${label} back`, width);
      await popup.locator('.standard-overlay__header-close button').click();
      await form.waitFor({ timeout: 5000 }).catch(() => { throw new Error(`${label}: back on the building sheet closed the unit's short form`); });
      if ((await number.inputValue()) !== unitName || !((await buildingTrigger(form).textContent()) ?? '').includes(chosen)) {
        throw new Error(`${label}: back on the building sheet changed the short form`);
      }
    }

    // 3. Saving chooses the new unit in the enquiry, which still has its name. The sample buildings have no manager, so
    // the form asks to confirm that first.
    const confirmNoManager = form.getByRole('checkbox');
    if (await confirmNoManager.count()) await confirmNoManager.first().check();
    await form.getByRole('button', { name: t('Add the unit and choose it', 'إضافة الوحدة واختيارها'), exact: true }).click();
    await form.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => { throw new Error(`${label}: saving the unit did not close its short form`); });
    await popup.getByRole('textbox', { name: t('Name', 'الاسم'), exact: true }).waitFor();
    if ((await popup.getByRole('textbox', { name: t('Name', 'الاسم'), exact: true }).inputValue()) !== 'SYNTHETIC nested enquiry') throw new Error(`${label}: the enquiry lost its name`);
    if (!((await popup.locator('[data-picker-trigger]').first().textContent()) ?? '').includes(unitName)) throw new Error(`${label}: the enquiry's unit field does not show the new unit`);

    // 4. Keyboard: Enter on «اختر المبنى» opens the building list the same way, and Enter on a building chooses it.
    ({ popup, form, number } = await openShortForm(page, origin, width, lang, `${unitName}b`));
    await buildingTrigger(form).focus();
    await page.keyboard.press('Enter');
    choice = await assertBuildingsShown(page, `${label} enter`, width);
    await choice.focus();
    await page.keyboard.press('Enter');
    await form.waitFor({ timeout: 5000 }).catch(() => { throw new Error(`${label}: Enter on a building did not bring back the unit's short form`); });
    if ((await number.inputValue()) !== `${unitName}b`) throw new Error(`${label}: Enter lost the typed unit number`);
    if (!/برج تجريبي|Sample Tower/.test((await buildingTrigger(form).textContent()) ?? '')) throw new Error(`${label}: Enter on a building did not fill the field`);

    if (failures.length) throw new Error(`${label}: ${failures.join('; ')}`);
    console.log(`ok ${label}: the building ${isPhone(width) ? 'sheet' : 'panel'} opens over the unit's short form, fully visible; choosing (tap and Enter) returns with the typed number kept and the building filled${isPhone(width) ? '; back returns without a change' : ''}; saving chooses the new unit in the enquiry`);
  } finally {
    await context.close();
  }
}

export async function run() {
  const executablePath = browserExecutable();
  if (!executablePath) throw new Error('No Chromium-family browser found; set DESIGN_BROWSER_EXE');
  const { child, origin } = await startServer();
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    for (const width of [PHONE, 1366]) for (const lang of ['ar', 'en']) await checkPath(browser, origin, width, lang);
  } finally {
    await browser.close();
    child.kill('SIGTERM');
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  run().catch((error) => { console.error(error.message || error); process.exit(1); });
}
