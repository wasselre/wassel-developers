#!/usr/bin/env node
/**
 * Rendered check of the real Files pickers and dialogs on synthetic TEST data (design-standard-files-preview.html):
 * phone 390px and computer 1280px, Arabic RTL and English LTR. It checks P4.1 (seven or fewer choices visible),
 * the standard Overlay (dialog role, name, Escape, one main action), 44px tap targets, PDF preview through the
 * standard PdfView, move success and refusal, folder-create refusal, the failed-preview state and view-only access.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const preview = '/design-standard-files-preview.html';
const source = '/src/dev/screens/files/preview.tsx';
const widths = [390, 1280];

function browserExecutable() {
  const configured = process.env.DESIGN_BROWSER_EXE || process.env.REVIEW_BROWSER_EXE;
  if (configured) return configured;
  return [
    chromium.executablePath(),
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge',
    '/usr/bin/google-chrome',
  ].find(candidate => candidate && existsSync(candidate)) || null;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') { server.close(); reject(new Error('Could not allocate a port')); return; }
      server.close(error => error ? reject(error) : resolve(address.port));
    });
  });
}

async function servesPreview(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
    return response.ok && (await response.text()).includes(source);
  } catch {
    return false;
  }
}

async function startServer() {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const ref = 'fakeabcdefghijklmno1';
  const child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: root,
    stdio: 'ignore',
    env: {
      ...process.env,
      APP_PROJECT_REF: ref,
      VITE_APP_PROJECT_REF: ref,
      SUPABASE_URL: `https://${ref}.supabase.co`,
      VITE_SUPABASE_URL: `https://${ref}.supabase.co`,
      VITE_SUPABASE_ANON_KEY: 'synthetic-rendered-key',
      APP_ORIGIN: 'http://localhost:5173',
      APP_ENVIRONMENT: 'development',
      FORCE_COLOR: '0',
    },
  });
  let spawnError = null;
  child.once('error', error => { spawnError = error; });
  try {
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      if (spawnError) throw spawnError;
      if (child.exitCode !== null) throw new Error(`Vite exited with code ${child.exitCode}`);
      if (await servesPreview(`${origin}${preview}`)) return { child, origin };
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    throw new Error('Vite did not serve the Files preview within 30 seconds');
  } catch (error) {
    child.kill('SIGTERM');
    throw error;
  }
}


const fail = (label, message) => { throw new Error(`${label}: ${message}`); };

async function open(page, query) {
  await page.goto(`${page.serverOrigin}${preview}?${query}`, { waitUntil: 'domcontentloaded' });
  await page.locator('[data-preview]').first().waitFor({ state: 'attached' });
}

async function common(page, label, scope = '[role="dialog"]') {
  await page.evaluate(() => document.fonts.ready);
  await settle(page, label);
  const metrics = await page.evaluate((selector) => {
    const root = document.querySelector(selector) ?? document.body;
    // The standard's own tap size: 44px on a phone, the computer token on wider screens (tokens.css).
    const token = getComputedStyle(document.documentElement).getPropertyValue(window.innerWidth <= 768 ? '--standard-tap-phone' : '--standard-tap-computer');
    const minimum = (parseFloat(token) || 44) - 0.5;
    const small = [...root.querySelectorAll('button, [role="radio"]')].filter((element) => {
      const box = element.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && box.height < minimum && !element.closest('[data-files-preview="pdf"]');
    }).map((element) => `${(element.getAttribute('aria-label') || element.textContent || '').trim().slice(0, 30)}=${Math.round(element.getBoundingClientRect().height)}`);
    return {
      viewport: window.innerWidth,
      scroll: document.documentElement.scrollWidth,
      small,
      text: root.textContent ?? '',
      dir: document.documentElement.dir,
      selects: document.querySelectorAll('select, input[type="date"], input[type="datetime-local"]').length,
    };
  }, scope);
  if (metrics.scroll > metrics.viewport + 1) fail(label, `sideways scroll ${metrics.scroll}/${metrics.viewport}`);
  if (metrics.small.length) fail(label, `tap targets under the standard size: ${metrics.small.join(' | ')}`);
  if (/[٠-٩]/.test(metrics.text)) fail(label, 'non-Latin digits rendered');
  if (metrics.selects) fail(label, 'a browser dropdown or date field is on screen');
  return metrics;
}

async function dialog(page, label) {
  const box = page.getByRole('dialog').last();
  await box.waitFor({ state: 'visible' });
  const name = await box.getAttribute('aria-label') || await box.getAttribute('aria-labelledby');
  if (!name) fail(label, 'dialog has no accessible name');
  return box;
}

async function checkPicks(page, lang, width) {
  const label = `files-picks-${width}-${lang}`;
  await open(page, `view=picks&lang=${lang}`);
  const buttons = page.locator('[data-files-pick="buttons"]');
  const search = page.locator('[data-files-pick="search"]');
  if (await buttons.count() !== 2 || await search.count() !== 1) fail(label, `expected 2 visible-choice groups and 1 search picker (P4.1), got ${await buttons.count()}/${await search.count()}`);
  await buttons.first().getByRole('radio', { name: 'TEST archived' }).click();
  const values = await page.locator('[data-preview-values]').textContent();
  if (!values?.startsWith('archived|')) fail(label, `choosing a visible option did not change the value (${values})`);
  const disabledOthers = await buttons.nth(1).locator('[role="radio"][aria-disabled="true"], [role="radio"]:disabled').count();
  if (disabledOthers < 2) fail(label, 'a disabled field still offers other choices');
  await common(page, label, '[data-preview="picks"]');
  console.log(`ok ${label}: short lists visible as choice buttons, long list searchable, disabled field locked`);
}

async function checkMove(page, lang, width, refused) {
  const label = `files-move${refused ? '-refused' : ''}-${width}-${lang}`;
  await open(page, `view=move&lang=${lang}${refused ? '&fail=move' : ''}`);
  const box = await dialog(page, label);
  await box.getByText('TEST كتيّبات تجريبية').click();
  await common(page, label);
  const main = box.getByRole('button', { name: lang === 'ar' ? /نقل/ : /Move/ }).last();
  await main.click();
  await page.waitForTimeout(400);
  const result = await page.locator('[data-preview-result]').textContent();
  if (!refused && result !== 'moved') fail(label, `move did not finish (${result})`);
  if (refused) {
    // A refusal keeps the dialog open with a plain failure and a retry that moves only what did not move.
    const alert = box.getByRole('alert');
    await alert.waitFor({ state: 'visible' });
    if (result === 'moved') fail(label, 'a refused move closed the dialog');
    const again = alert.getByRole('button', { name: lang === 'ar' ? /إعادة/ : /Try again/ });
    if (await again.count() !== 1) fail(label, 'the move failure offers no retry');
    await again.click();
    await page.waitForTimeout(300);
    if (!(await box.isVisible())) fail(label, 'retrying a refused move closed the dialog');
  }
  console.log(`ok ${label}: folders listed from the sample server, move ${refused ? 'refused honestly' : 'completed'}`);
}

async function checkPage(page, lang, width, variant) {
  const label = `files-page-${variant}-${width}-${lang}`;
  await open(page, `view=page&lang=${lang}${variant === 'failed' ? '&fail=load' : ''}${variant === 'viewer' ? '&as=viewer' : ''}`);
  const screen = page.locator('[data-preview="page"]');
  await screen.getByRole('heading', { level: 1 }).waitFor({ state: 'visible' });
  if (variant === 'failed') {
    // A list that did not load is never an empty folder: it says so in place and offers a retry.
    const alert = screen.getByRole('alert');
    await alert.waitFor({ state: 'visible' });
    if (await screen.getByText('TEST ملف تجريبي.pdf').count()) fail(label, 'files shown although the list failed');
    await alert.getByRole('button', { name: lang === 'ar' ? /إعادة/ : /Try again/ }).click();
    await alert.waitFor({ state: 'visible' });
    await common(page, label, '[data-preview="page"]');
    console.log(`ok ${label}: failed load shown in place with a working retry, never as an empty folder`);
    return;
  }
  await screen.getByText('TEST ملف تجريبي.pdf').first().waitFor({ state: 'visible' });
  if (await screen.getByText('TEST عقود تجريبية').count() !== 1) fail(label, 'folders missing from the page');
  // Quick filter: folders only, then clear.
  await screen.getByRole('button', { name: lang === 'ar' ? 'مجلدات' : 'Folders' }).first().click();
  await screen.getByText('TEST ملف تجريبي.pdf').first().waitFor({ state: 'detached', timeout: 5000 }).catch(() => fail(label, 'the folders filter still shows files'));
  // The filter is in the address: a reload (and Back to this entry) returns the same narrowed list.
  if (!new URL(page.url()).searchParams.get('show')?.includes('folders')) fail(label, 'the quick filter is not kept in the address');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await screen.getByText('TEST عقود تجريبية').first().waitFor({ state: 'visible', timeout: 15000 });
  if (await screen.getByText('TEST ملف تجريبي.pdf').count()) fail(label, 'the quick filter was lost on reload');
  await screen.getByRole('button', { name: lang === 'ar' ? 'مجلدات' : 'Folders' }).first().click();
  await screen.getByText('TEST ملف تجريبي.pdf').first().waitFor({ state: 'visible' });
  // The tile action menu: a real menu, keyboard-driven, focus returns to its button.
  const trigger = screen.locator('[aria-haspopup="menu"]').first();
  await trigger.click();
  const menu = page.getByRole('menu');
  await menu.waitFor({ state: 'visible' });
  if (await trigger.getAttribute('aria-expanded') !== 'true') fail(label, 'menu button does not report it is open');
  const first = await page.evaluate(() => document.activeElement?.getAttribute('role'));
  if (first !== 'menuitem') fail(label, 'opening the menu does not focus its first action');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'detached' });
  if (!(await trigger.evaluate((element) => element === document.activeElement))) fail(label, 'Escape did not return focus to the menu button');
  if (width < 768) {
    // Bringing this lower tile into view queues a scroll before the menu opens. It must stay open,
    // but a subsequent real scroll that moves its anchor must still dismiss the detached menu.
    await trigger.click();
    await menu.waitFor({ state: 'visible' });
    const anchorTop = await trigger.evaluate(element => element.getBoundingClientRect().top);
    await page.evaluate(() => window.scrollBy(0, window.scrollY > 0 ? -60 : 60));
    await page.waitForFunction(before => {
      const anchor = document.querySelector('[data-preview="page"] [aria-haspopup="menu"]');
      return anchor && Math.abs(anchor.getBoundingClientRect().top - before) > 1;
    }, anchorTop);
    await menu.waitFor({ state: 'detached' });
  }
  await common(page, label, '[data-preview="page"]');
  console.log(`ok ${label}: real Files page lists the sample folders and files, quick filter, keyboard menu`);
}

async function checkLibrary(page, lang, width, failed) {
  const label = `files-library${failed ? '-failed' : ''}-${width}-${lang}`;
  await open(page, `view=library&lang=${lang}${failed ? '&fail=load' : ''}`);
  const screen = page.locator('[data-preview="library"]');
  if (failed) {
    // A failed search is never "no files": the reason shows above the grid with a retry.
    const alert = screen.getByRole('alert');
    await alert.waitFor({ state: 'visible', timeout: 15000 });
    await alert.getByRole('button', { name: lang === 'ar' ? /إعادة/ : /Try again/ }).click();
    await alert.waitFor({ state: 'visible' });
    await common(page, label, '[data-preview="library"]');
    console.log(`ok ${label}: failed Library search shown with a working retry, not as an empty library`);
    return;
  }
  await screen.getByText('TEST ملف تجريبي', { exact: false }).first().waitFor({ state: 'visible', timeout: 15000 });
  if (/\d+\s?ms\b/.test(await screen.innerText())) fail(label, 'a load time in milliseconds is on screen');
  await common(page, label, '[data-preview="library"]');
  console.log(`ok ${label}: real Library lists the sample files by title, no timer`);
}

async function checkPhoneActions(page, lang, width, view) {
  const label = `files-${view}-actions-${width}-${lang}`;
  await open(page, `view=${view}&lang=${lang}`);
  const screen = page.locator(`[data-preview="${view}"]`);
  await screen.getByText('TEST ملف تجريبي', { exact: false }).first().waitFor({ state: 'visible', timeout: 15000 });
  // The page's actions are reachable at every width: in the title row on a computer, the bottom bar on a phone.
  const upload = page.getByRole('button', { name: lang === 'ar' ? /رفع/ : /Upload/ });
  if (!(await upload.first().isVisible())) fail(label, 'no visible Upload action');
  const box = await upload.first().boundingBox();
  if (!box || box.y + box.height > (page.viewportSize()?.height ?? 900) + 1) fail(label, 'Upload is off the screen');
  if (view === 'page' && !(await page.getByRole('button', { name: lang === 'ar' ? /مستند/ : /document/i }).first().isVisible())) fail(label, 'no visible New document action');
  console.log(`ok ${label}: Upload${view === 'page' ? ' and New document' : ''} visible and on screen`);
}

async function checkLibraryTouchSelection(page, lang, width) {
  const label = `files-library-touch-select-${width}-${lang}`;
  await open(page, `view=library&lang=${lang}`);
  const screen = page.locator('[data-preview="library"]');
  await screen.getByText('TEST ملف تجريبي', { exact: false }).first().waitFor({ state: 'visible', timeout: 15000 });
  // A real touch on the visible select target (not a forced click on a hidden box).
  const target = screen.locator('[data-library-select]').first();
  await target.scrollIntoViewIfNeeded();
  const tbox = await target.boundingBox();
  if (!tbox) fail(label, 'no select target');
  const style = await target.evaluate((el) => getComputedStyle(el).opacity);
  if (Number(style) < 1) fail(label, 'the select target is hidden on a phone');
  if (tbox.height < 43.5 || tbox.width < 43.5) fail(label, `select target ${Math.round(tbox.width)}x${Math.round(tbox.height)} under 44px`);
  await page.touchscreen.tap(tbox.x + tbox.width / 2, tbox.y + tbox.height / 2);
  const bar = page.locator('[data-library-bulk-bar]');
  await bar.waitFor({ state: 'visible', timeout: 5000 });
  const viewport = page.viewportSize();
  const geometry = await bar.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const small = [...el.querySelectorAll('button')].filter((b) => b.getBoundingClientRect().height < 43.5).length;
    return { left: box.left, right: box.right, bottom: box.bottom, small };
  });
  if (geometry.left < 0 || geometry.right > viewport.width || geometry.bottom > viewport.height) fail(label, `bulk bar off screen ${JSON.stringify(geometry)}`);
  if (geometry.small) fail(label, `${geometry.small} bulk bar buttons under 44px`);
  const clear = bar.getByRole('button', { name: lang === 'ar' ? /إلغاء|مسح/ : /Clear/ }).first();
  const cbox = await clear.boundingBox();
  if (!cbox || cbox.x < 0 || cbox.x + cbox.width > viewport.width) fail(label, 'Clear is off the screen');
  // The last row stays reachable above the bar.
  if (!(await screen.locator('[data-library-bulk-spacer]').count())) fail(label, 'no room kept under the last row for the bar');
  await clear.click();
  await bar.waitFor({ state: 'detached', timeout: 5000 });
  console.log(`ok ${label}: touch selects through a visible 44px target; bulk bar and Clear fully on screen`);
}

async function checkDetailsPreviewHandoff(page, lang, width) {
  const label = `files-library-details-preview-${width}-${lang}`;
  await open(page, `view=library&lang=${lang}`);
  const screen = page.locator('[data-preview="library"]');
  const tile = screen.getByText('TEST ملف تجريبي', { exact: false }).first();
  await tile.waitFor({ state: 'visible', timeout: 15000 });
  await tile.click();
  const details = lang === 'ar' ? 'التفاصيل' : 'Details';
  const visibleDialogs = () => page.evaluate(() => [...document.querySelectorAll('[role="dialog"]')]
    .filter((d) => d.getBoundingClientRect().width > 0 && getComputedStyle(d).visibility !== 'hidden' && !d.closest('[aria-hidden="true"]'))
    .map((d) => d.querySelector('h2, [id]')?.textContent?.trim() ?? ''));
  const inline = width > 1600;
  const detailSurface = inline ? screen.locator('aside').last() : page.getByRole('dialog', { name: details });
  await detailSurface.waitFor({ state: 'visible', timeout: 10000 });
  const detailsWidth = (await detailSurface.boundingBox()).width;
  await detailSurface.getByRole('button', { name: lang === 'ar' ? 'معاينة' : 'Preview', exact: true }).first().click();
  // The preview takes Details' place: exactly one active, named dialog, showing the file.
  await page.waitForFunction(() => [...document.querySelectorAll('[data-files-preview-root]')].some((el) => el.getBoundingClientRect().width > 0), null, { timeout: 15000 })
    .catch(() => fail(label, 'the preview never appeared from Details'));
  const during = await visibleDialogs();
  if (during.length !== 1) fail(label, `expected one active dialog during the preview, saw ${during.length}`);
  // A ready PDF can still be unreadable: the desktop links rail once squeezed the main canvas to 26px.
  // Inspect the actual drawn page and its ink, not just the viewer's presence or its thumbnail.
  const canvas = page.locator('[data-files-preview="pdf"] .standard-pdf[data-status="ready"] [data-page="1"][data-drawn="true"] canvas');
  await canvas.waitFor({ state: 'visible', timeout: 20000 });
  await settle(page, label);
  const pdf = await canvas.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const pixels = el.getContext('2d').getImageData(0, 0, el.width, el.height).data;
    let ink = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 3] > 200 && pixels[i] < 100 && pixels[i + 1] < 100 && pixels[i + 2] < 100) ink++;
    }
    return { width: box.width, height: box.height, left: box.left, right: box.right, ink };
  });
  const minimumWidth = width < 768 ? 250 : 500;
  if (pdf.width < minimumWidth || pdf.height < 150 || pdf.ink < 100) fail(label, `main PDF page is not readable: ${JSON.stringify(pdf)}`);
  if (pdf.left < 0 || pdf.right > width + 1) fail(label, `main PDF page is clipped: ${JSON.stringify(pdf)}`);
  await page.keyboard.press('Escape');
  await detailSurface.waitFor({ state: 'visible', timeout: 10000 })
    .catch(() => fail(label, 'closing the preview did not return to Details'));
  if (await page.locator('[data-files-preview-root]').count()) fail(label, 'the preview is still drawn after closing it');
  const returnedWidth = (await detailSurface.boundingBox()).width;
  if (Math.abs(returnedWidth - detailsWidth) > 1) fail(label, `Details did not regain its original width (${detailsWidth} -> ${returnedWidth})`);
  await page.waitForFunction((selector) => Boolean(document.activeElement?.closest(selector)), inline ? 'aside' : '[role="dialog"]', { timeout: 2000 })
    .catch(async () => fail(label, `focus did not return into Details (on ${await page.evaluate(() => document.activeElement?.tagName + '.' + (document.activeElement?.getAttribute('data-library-open-preview') !== null))})`));
  console.log(`ok ${label}: readable main PDF ${Math.round(pdf.width)}x${Math.round(pdf.height)}, ${pdf.ink} ink pixels; one dialog, Escape returns to ${inline ? 'inline ' : ''}Details at original width with focus`);
}

async function checkPicker(page, lang, width) {
  const label = `files-picker-${width}-${lang}`;
  await open(page, `view=picker&lang=${lang}`);
  const box = await dialog(page, label);
  await box.getByText('TEST صورة تجريبية', { exact: false }).first().click();
  await page.waitForFunction(() => document.querySelector('[data-preview-result]')?.textContent?.startsWith('picked:'), null, { timeout: 10000 });
  await common(page, label);
  console.log(`ok ${label}: picker lists Library files and returns the chosen one to its caller`);
}

async function checkPostUpload(page, lang, width, refused) {
  const label = `files-post-upload${refused ? '-refused' : ''}-${width}-${lang}`;
  await open(page, `view=post-upload&lang=${lang}${refused ? '&fail=meta' : ''}`);
  const box = await dialog(page, label);
  await common(page, label);
  const save = page.getByRole('button', { name: lang === 'ar' ? /^حفظ/ : /^Save/ });
  if (await save.count() !== 1) fail(label, `post-upload has no single Save action (${(page.pageErrors ?? []).join(' | ').slice(0, 300)})`);
  if (!refused) {
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('[data-preview-result]')?.textContent === 'skipped', null, { timeout: 5000 });
    if ((await page.evaluate(() => window.__filesSaved.length)) !== 0) fail(label, 'skipping saved details');
    console.log(`ok ${label}: post-upload dialog named, one Save, Escape skips without saving`);
    return;
  }
  // Choose a type for the batch, save (refused once), then retry: the choice is kept and lands on the server.
  await box.getByRole('button', { name: lang === 'ar' ? 'أبقِ النوع كما هو' : 'Keep the inferred type' }).first().click();
  await page.getByText(lang === 'ar' ? 'TEST عقد' : 'TEST contract', { exact: true }).first().click();
  await save.click();
  const alert = box.getByRole('alert');
  await alert.waitFor({ state: 'visible', timeout: 10000 });
  if (await page.locator('[data-preview-result]').textContent() === 'applied') fail(label, 'a refused save closed the dialog');
  if ((await page.evaluate(() => window.__filesSaved.length)) !== 0) fail(label, 'a refused save was stored');
  await alert.getByRole('button', { name: lang === 'ar' ? /إعادة/ : /Try again/ }).click();
  await page.waitForFunction(() => document.querySelector('[data-preview-result]')?.textContent === 'applied', null, { timeout: 10000 })
    .catch(async () => fail(label, `retry did not finish: ${JSON.stringify(await page.evaluate(() => window.__filesSaved)).slice(0, 200)} | ${(await box.innerText().catch(() => '')).slice(0, 300)}`));
  const saved = await page.evaluate(() => window.__filesSaved);
  if (!saved.some((entry) => JSON.stringify(entry.patch).includes('contract'))) fail(label, `the retried save did not carry the chosen type (${JSON.stringify(saved).slice(0, 200)})`);
  console.log(`ok ${label}: refused details save stays open with the choice, retry saves the chosen type and hands back`);
}

async function checkPermissions(page, lang, width, refused) {
  const label = `files-permissions${refused ? '-refused' : ''}-${width}-${lang}`;
  await open(page, `view=permissions&lang=${lang}${refused ? '&fail=grant' : ''}`);
  const box = await dialog(page, label);
  const first = lang === 'ar' ? 'TEST زميل' : 'TEST colleague';
  const second = lang === 'ar' ? 'TEST زميلة ثانية' : 'TEST second colleague';
  await box.getByText(first, { exact: true }).first().waitFor({ state: 'visible', timeout: 10000 });
  await common(page, label);
  // Give the second colleague edit access through the real grant path.
  await box.getByRole('radio', { name: second }).click();
  await box.getByRole('radio', { name: lang === 'ar' ? /تعديل|محرر/ : /Edit/ }).first().click();
  const add = box.getByRole('button', { name: lang === 'ar' ? /إضافة/ : /Add/ }).first();
  await add.click();
  if (refused) {
    const alert = box.getByRole('alert');
    await alert.waitFor({ state: 'visible', timeout: 10000 });
    // The refusal keeps the choice and the existing row, and does not claim the grant happened.
    if (await box.getByRole('radio', { name: second }).getAttribute('aria-checked') !== 'true') fail(label, 'a refused grant lost the chosen person');
    if (!(await box.getByText(first, { exact: true }).count())) fail(label, 'a refused grant lost the existing grant row');
    await alert.getByRole('button', { name: lang === 'ar' ? /إعادة/ : /Try again/ }).click();
    await alert.waitFor({ state: 'detached', timeout: 10000 });
  }
  await box.getByText(second, { exact: true }).first().waitFor({ state: 'visible', timeout: 10000 });
  // Remove the first colleague through the real removal path (refused once, then retried, when refused).
  await box.getByRole('button', { name: new RegExp(`${first}$`) }).click();
  if (refused) {
    const alert = box.getByRole('alert');
    await alert.waitFor({ state: 'visible', timeout: 10000 });
    if (!(await box.getByText(first, { exact: true }).count())) fail(label, 'a refused removal dropped the row anyway');
    await alert.getByRole('button', { name: lang === 'ar' ? /إعادة/ : /Try again/ }).click();
    await alert.waitFor({ state: 'detached', timeout: 10000 });
  }
  await page.waitForFunction((name) => ![...document.querySelectorAll('[role="dialog"] li')].some((li) => li.textContent?.includes(name) && !li.textContent?.includes('ثانية') && !li.textContent?.includes('second')), first, { timeout: 10000 });
  await page.keyboard.press('Escape');
  await box.waitFor({ state: 'detached' });
  console.log(`ok ${label}: real grant and removal${refused ? ' refused once, kept the choice and rows, then retried' : ''}`);
}

async function checkPreview(page, lang, width, variant) {
  const label = `files-preview-${variant}-${width}-${lang}`;
  const query = { pdf: 'kind=pdf', other: 'kind=other', failed: 'kind=pdf&fail=preview', viewer: 'kind=pdf&as=viewer' }[variant];
  await open(page, `view=preview&${query}&lang=${lang}`);
  const box = await dialog(page, label);
  if (variant === 'pdf' || variant === 'viewer') await box.locator('[data-files-preview="pdf"] canvas').first().waitFor({ state: 'visible', timeout: 20000 });
  if (variant === 'other') await box.locator('[data-files-preview="other"]').waitFor({ state: 'visible' });
  if (variant === 'failed') await box.getByRole('alert').first().waitFor({ state: 'visible' });
  const deleteName = lang === 'ar' ? /حذف/ : /Delete/;
  const deletes = await box.getByRole('button', { name: deleteName }).count();
  if (variant === 'viewer' && deletes) fail(label, 'view-only person sees delete');
  if (variant === 'pdf' && !deletes) fail(label, 'editor does not see delete');
  await common(page, label);
  await page.keyboard.press('Escape');
  await page.locator('[data-preview-open="no"]').waitFor({ state: 'attached' });
  console.log(`ok ${label}: standard dialog, ${variant} state drawn, Escape closes`);
}

async function checkNewFolder(page, lang, width) {
  const label = `files-new-folder-refused-${width}-${lang}`;
  await open(page, `view=new-folder&fail=create&lang=${lang}`);
  const box = await dialog(page, label);
  await box.getByRole('textbox').fill('TEST مجلد');
  await box.getByRole('textbox').press('Enter');
  await box.getByRole('alert').first().waitFor({ state: 'visible' });
  if (await page.locator('[data-preview-result]').textContent() === 'created') fail(label, 'a refused create was reported as done');
  await common(page, label);
  console.log(`ok ${label}: refusal shown in the standard failure banner, dialog kept open`);
}

async function checkDuplicate(page, lang, width) {
  const label = `files-duplicate-${width}-${lang}`;
  await open(page, `view=duplicate&lang=${lang}`);
  const box = await dialog(page, label);
  await common(page, label);
  await page.keyboard.press('Escape');
  if (!await box.isVisible()) fail(label, 'Escape dismissed a decision the upload is waiting for');
  await box.getByRole('button', { name: lang === 'ar' ? /الموجود|استخدم/ : /existing/i }).first().click();
  if (await page.locator('[data-preview-result]').textContent() !== 'link') fail(label, 'using the existing file was not reported');
  console.log(`ok ${label}: decision required, one main action`);
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED Files rendered checks: no installed Chromium or Edge browser found';
    if (process.env.CI) throw new Error(message);
    console.log(message);
    return;
  }
  let child = null;
  let browser = null;
  try {
    const server = await startServer();
    child = server.child;
    browser = await chromium.launch({ executablePath, headless: true });
    // Focused correction proof covers both layout boundaries as well as the inline-details path.
    // The normal run below retains every existing state and also exercises these extra desktop widths.
    for (const width of process.argv.includes('--pdf-handoff') ? [390, 1024, 1280, 1600, 1920] : [1024, 1600, 1920]) {
      const { page } = await openSteadyPage(browser, { viewport: { width, height: 900 }, hasTouch: width < 768 });
      page.serverOrigin = server.origin;
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.route(url => url.origin !== server.origin || url.pathname.startsWith('/api/'), route => route.abort());
      for (const lang of ['ar', 'en']) await checkDetailsPreviewHandoff(page, lang, width);
      if (errors.length) throw new Error(`Browser errors at ${width}px: ${errors.join(' | ')}`);
      await page.context().close();
    }
    if (process.argv.includes('--pdf-handoff')) {
      console.log('Files PDF handoff checks passed (10 Arabic/English phone, desktop boundary and inline-details journeys).');
      return;
    }
    let count = 0;
    for (const width of widths) {
      const { page } = await openSteadyPage(browser, { viewport: { width, height: 900 }, hasTouch: width < 768 });
      page.serverOrigin = server.origin;
      const errors = [];
      page.on('pageerror', error => errors.push(error.stack || error.message));
      page.pageErrors = errors;
      await page.route(url => url.origin !== server.origin || url.pathname.startsWith('/api/'), route => route.abort());
      for (const lang of ['ar', 'en']) {
        await checkPicks(page, lang, width);
        await checkPage(page, lang, width, 'list');
        await checkPage(page, lang, width, 'failed');
        await checkLibrary(page, lang, width, false);
        await checkLibrary(page, lang, width, true);
        await checkPicker(page, lang, width);
        await checkPhoneActions(page, lang, width, 'page');
        await checkPhoneActions(page, lang, width, 'library');
        if (width < 768) await checkLibraryTouchSelection(page, lang, width);
        await checkDetailsPreviewHandoff(page, lang, width);
        await checkPostUpload(page, lang, width, false);
        await checkPostUpload(page, lang, width, true);
        await checkPermissions(page, lang, width, false);
        await checkPermissions(page, lang, width, true);
        await checkMove(page, lang, width, false);
        await checkMove(page, lang, width, true);
        for (const variant of ['pdf', 'other', 'failed', 'viewer']) await checkPreview(page, lang, width, variant);
        await checkNewFolder(page, lang, width);
        await checkDuplicate(page, lang, width);
        count += width < 768 ? 22 : 21;
      }
      if (errors.length) throw new Error(`Browser errors at ${width}px: ${errors.join(' | ')}`);
    }
    console.log(`Files rendered checks passed (${count} states at 390px and 1280px, Arabic and English; no request left the page).`);
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch(error => {
    console.error(`FAIL Files rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
