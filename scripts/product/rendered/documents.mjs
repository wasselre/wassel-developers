#!/usr/bin/env node
/**
 * Rendered check of the real document editor page on one synthetic TEST document (design-standard-documents-preview.html):
 * phone 390px and computer 1280px, Arabic RTL and English LTR. The owner renames the document (name and Library title
 * stay one, DS4-DOC-TITLE-1), edits, autosaves and reopens it with its bold centred paragraph, heading and list kept;
 * a refused save says so; a viewer (simulated) cannot type or rename; someone without access and a failed load each
 * get an honest screen with a way on; the standard dialogs (page setup, versions, export, links) open with a name and
 * close with Escape. No request leaves the page.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const preview = '/design-standard-documents-preview.html';
const source = '/src/dev/screens/documents/preview.tsx';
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
    throw new Error('Vite did not serve the Documents preview within 30 seconds');
  } catch (error) {
    child.kill('SIGTERM');
    throw error;
  }
}


const fail = (label, message) => { throw new Error(`${label}: ${message}`); };

async function open(page, query) {
  await page.goto(`${page.serverOrigin}${preview}?${query}`, { waitUntil: 'domcontentloaded' });
  await page.locator('[data-preview="document"]').waitFor({ state: 'attached' });
}

const T = {
  ar: { links: 'السجلات المرتبطة', page: 'إعدادات الصفحة', export: 'تصدير المستند', versions: 'سجل الإصدارات', saved: 'تم الحفظ', failed: 'فشل الحفظ', title: 'عنوان المستند', back: 'العودة إلى الملفات', retry: /إعادة/ },
  en: { links: 'Linked records', page: 'Page setup', export: 'Export document', versions: 'Version history', saved: 'Saved', failed: 'Save failed', title: 'Document title', back: 'Back to files', retry: /Try again/ },
};

async function common(page, label) {
  await page.evaluate(() => document.fonts.ready);
  await settle(page, label);
  const metrics = await page.evaluate(() => {
    const token = getComputedStyle(document.documentElement).getPropertyValue(window.innerWidth <= 768 ? '--standard-tap-phone' : '--standard-tap-computer');
    const minimum = (parseFloat(token) || 44) - 0.5;
    const small = [...document.querySelectorAll('[data-preview="document"] button')].filter((element) => {
      const box = element.getBoundingClientRect();
      // Buttons inside the authored document (none today) would be content, not chrome.
      return box.width > 0 && box.height > 0 && box.height < minimum && !element.closest('.ProseMirror');
    }).map((element) => `${(element.getAttribute('aria-label') || element.textContent || '').trim().slice(0, 30)}=${Math.round(element.getBoundingClientRect().height)}`);
    const wide = [...document.querySelectorAll('[data-preview="document"] *')].filter((element) => {
      const box = element.getBoundingClientRect();
      return box.width > 0 && (box.right > window.innerWidth + 1 || box.left < -1) && !element.closest('.ProseMirror');
    }).slice(0, 4).map((element) => `${element.tagName.toLowerCase()}.${String(element.className).slice(0, 60)}`);
    return { viewport: window.innerWidth, scroll: document.documentElement.scrollWidth, small, wide,
      selects: document.querySelectorAll('select, input[type="date"], input[type="datetime-local"]').length,
      unnamed: [...document.querySelectorAll('[data-preview="document"] button, [data-preview="document"] input:not([type="hidden"]):not([hidden])')]
        .filter((element) => element.getBoundingClientRect().width > 0 && !(element.getAttribute('aria-label') || element.textContent?.trim() || element.labels?.length)).length };
  });
  if (metrics.scroll > metrics.viewport + 1) fail(label, `sideways scroll ${metrics.scroll}/${metrics.viewport}: ${metrics.wide.join(' | ')}`);
  if (metrics.small.length) fail(label, `tap targets under the standard size: ${metrics.small.join(' | ')}`);
  if (metrics.selects) fail(label, 'a browser dropdown or date field is on screen');
  if (metrics.unnamed) fail(label, `${metrics.unnamed} controls have no accessible name`);
}

const store = (page) => page.evaluate(() => window.__docStore());
const editor = (page) => page.locator('[data-preview="document"] .ProseMirror').first();

async function formatKept(page, label) {
  const kept = await page.evaluate(() => {
    const root = document.querySelector('.ProseMirror');
    const centred = [...root.querySelectorAll('p')].find((p) => p.textContent.includes('TEST فقرة عريضة في الوسط'));
    return {
      bold: Boolean(centred?.querySelector('strong')),
      centred: centred ? getComputedStyle(centred).textAlign === 'center' : false,
      heading: Boolean(root.querySelector('h1')?.textContent.includes('TEST عنوان المستند')),
      list: Boolean(root.querySelector('ul li')?.textContent.includes('TEST بند أول')),
      font: centred ? getComputedStyle(centred).fontFamily : '',
    };
  });
  if (!kept.bold || !kept.centred || !kept.heading || !kept.list) fail(label, `authored formatting lost: ${JSON.stringify(kept)}`);
  if (!/Tajawal/i.test(kept.font)) fail(label, `document font is not the brand font (${kept.font})`);
}

// Put the caret at the very end of the document before typing. ControlOrMeta+End is not portable: on macOS Meta+End
// only scrolls, so the caret stayed wherever the click landed in the first list item and Enter split "TEST بند أول"
// (a harness fault, not lost data). Focus by a real click, place the caret at the end of the last block, and check
// that both the browser and the editor's own selection are collapsed there before any key is pressed.
// The caret is placed through the editor's own selection. ProseMirror answers a new focus 20 ms later by writing its
// selection back to the page whenever the page's selection differs from the last one it read (prosemirror-view's focus
// handler), so a range set through the page inside that window went back to the click's spot on a busy machine: the
// editor focused, the caret at offset 7 of "TEST بند أول" (cloud builds 72d70d9f and ccbf20d1, 7 Dec 2026). The
// editor's selection is what that write-back puts on the page, so it stays; the page range is only for an editor
// without its handle.
async function caretAtEnd(page, label) {
  await page.locator('.ProseMirror ul li').first().click();
  await page.waitForFunction(() => {
    const root = document.querySelector('[data-preview="document"] .ProseMirror');
    return document.activeElement === root && (!root.editor || root.editor.view.hasFocus());
  }, null, { timeout: 5000 }).catch(() => fail(label, 'the click did not focus the document before typing'));
  await page.evaluate(() => {
    const root = document.querySelector('[data-preview="document"] .ProseMirror');
    if (root.editor) { root.editor.commands.focus('end'); return; }
    const range = document.createRange();
    range.selectNodeContents(root.lastElementChild ?? root);
    range.collapse(false);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await page.waitForFunction(() => {
    const root = document.querySelector('[data-preview="document"] .ProseMirror');
    const selection = window.getSelection();
    if (document.activeElement !== root || !selection.isCollapsed || !root.contains(selection.focusNode)) return false;
    const rest = document.createRange();
    rest.setStart(selection.focusNode, selection.focusOffset);
    rest.setEnd(root, root.childNodes.length);
    if (rest.toString() !== '') return false;
    const view = root.editor?.view;
    if (!view) return true;
    const { from, to } = view.state.selection;
    return from === to && to === view.state.doc.content.size - 1;
  }, null, { timeout: 5000 }).catch(() => fail(label, 'could not place the caret at the end of the document before typing'));
}

async function checkOwner(page, lang, width) {
  const label = `documents-owner-${width}-${lang}`;
  const text = T[lang];
  await open(page, `fresh=1&lang=${lang}`);
  await editor(page).waitFor({ state: 'visible', timeout: 20000 });
  await formatKept(page, label);
  // Rename: the name and the Library title stay one (DS4-DOC-TITLE-1).
  const newName = `TEST مستند ${lang} ${width}`;
  const title = page.getByRole('textbox', { name: text.title });
  await title.fill(newName);
  await title.press('Enter');
  await page.waitForFunction((name) => { const s = window.__docStore(); return s.file.original_name === name; }, newName, { timeout: 10000 });
  const renamed = await store(page);
  if (renamed.file.title !== newName) fail(label, `renamed document still listed as "${renamed.file.title}" in the Library`);
  // Edit and autosave.
  await caretAtEnd(page, label);
  await page.keyboard.press('Enter');
  await page.keyboard.type('TEST added');
  await page.waitForFunction(() => JSON.stringify(window.__docStore().doc.content_json).includes('TEST added'), null, { timeout: 15000 });
  // On a phone the save status is its icon with the words kept for screen readers.
  await page.getByText(text.saved, { exact: true }).first().waitFor({ state: 'attached', timeout: 10000 });
  await common(page, label);
  // Standard dialogs open with a name and close with Escape, leaving the document as it was.
  if (width >= 768) {
    for (const name of [text.page, text.versions, text.export, text.links]) {
      await page.getByRole('button', { name, exact: true }).first().click();
      const box = page.getByRole('dialog').last();
      await box.waitFor({ state: 'visible' });
      if (!(await box.getAttribute('aria-labelledby')) && !(await box.getAttribute('aria-label'))) fail(label, `${name}: dialog has no accessible name`);
      await page.keyboard.press('Escape');
      await box.waitFor({ state: 'detached' });
    }
  }
  // Approval: moving the draft to review goes through the real status save and is shown on the pill.
  const review = lang === 'ar' ? 'قيد المراجعة' : 'In review';
  await page.getByRole('button', { name: lang === 'ar' ? /مسودة/ : /Draft/ }).first().click();
  await page.getByRole('button', { name: review }).or(page.getByRole('menuitem', { name: review })).first().click();
  await page.waitForFunction(() => window.__docStore().doc.approval_status === 'review', null, { timeout: 10000 })
    .catch(() => fail(label, 'choosing In review did not save the approval status'));
  await page.getByRole('button', { name: new RegExp(review) }).first().waitFor({ state: 'visible', timeout: 5000 });
  // Reopen: what was saved comes back, formatting and name included.
  await open(page, `lang=${lang}`);
  await editor(page).waitFor({ state: 'visible', timeout: 20000 });
  if (!(await editor(page).textContent()).includes('TEST added')) fail(label, 'reopened document lost the saved edit');
  await formatKept(page, `${label}-reopened`);
  if (await page.getByRole('textbox', { name: text.title }).inputValue() !== newName) fail(label, 'reopened document lost its name');
  if (!(await page.getByRole('button', { name: new RegExp(review) }).count())) fail(label, 'reopened document lost its approval status');
  console.log(`ok ${label}: rename keeps name and Library title one, edit autosaves, reopens with bold/centred/heading/list in Tajawal`);
}

async function checkSaveRefused(page, lang, width) {
  const label = `documents-save-refused-${width}-${lang}`;
  await open(page, `fresh=1&fail=save&lang=${lang}`);
  await editor(page).waitFor({ state: 'visible', timeout: 20000 });
  await caretAtEnd(page, label);
  await page.keyboard.press('Enter');
  await page.keyboard.type('TEST unsaved');
  await page.getByText(T[lang].failed, { exact: true }).first().waitFor({ state: 'attached', timeout: 15000 });
  if (JSON.stringify((await store(page)).doc.content_json).includes('TEST unsaved')) fail(label, 'a refused save was stored');
  if (!(await editor(page).textContent()).includes('TEST unsaved')) fail(label, 'the unsaved edit was thrown away on screen');
  console.log(`ok ${label}: refused save says so and keeps the edit on screen`);
}

async function checkViewer(page, lang, width) {
  const label = `documents-viewer-${width}-${lang}`;
  await open(page, `fresh=1&as=viewer&lang=${lang}`);
  await editor(page).waitFor({ state: 'visible', timeout: 20000 });
  if (await editor(page).getAttribute('contenteditable') !== 'false') fail(label, 'a viewer can type in the document');
  if (!(await page.getByRole('textbox', { name: T[lang].title }).isDisabled())) fail(label, 'a viewer can rename the document');
  await formatKept(page, label);
  await common(page, label);
  console.log(`ok ${label}: simulated view-only cannot type or rename, formatting shown as authored`);
}

async function checkNoAccess(page, lang, width) {
  const label = `documents-no-access-${width}-${lang}`;
  await open(page, `fresh=1&as=none&lang=${lang}`);
  const back = page.getByRole('button', { name: T[lang].back });
  await back.waitFor({ state: 'visible', timeout: 15000 });
  if (await editor(page).count()) fail(label, 'the editor opened without access');
  await common(page, label);
  await back.click();
  await page.locator('[data-preview-left]').waitFor({ state: 'visible' });
  console.log(`ok ${label}: no access shows an honest screen with the way back, no editor`);
}

async function checkRestoreRefused(page, lang, width) {
  const label = `documents-restore-refused-${width}-${lang}`;
  const restore = lang === 'ar' ? 'استعادة' : 'Restore';
  await open(page, `fresh=1&fail=restore&lang=${lang}`);
  await editor(page).waitFor({ state: 'visible', timeout: 20000 });
  await page.getByRole('button', { name: T[lang].versions, exact: true }).first().click();
  const box = page.getByRole('dialog').last();
  await box.getByRole('button', { name: new RegExp(lang === 'ar' ? 'معاينة' : 'Preview') }).first().click();
  await box.getByText('TEST النسخة القديمة').first().waitFor({ state: 'visible', timeout: 10000 });
  await page.getByRole('button', { name: restore, exact: true }).click();   // the version step's Restore
  await page.getByRole('button', { name: restore, exact: true }).click();   // confirm
  // The backup was made, the body save was refused: the confirmation stays with its failure, nothing stored.
  const alert = page.getByRole('dialog').last().getByRole('alert');
  await alert.waitFor({ state: 'visible', timeout: 15000 });
  if (/\[object Object\]/.test(await alert.innerText())) fail(label, 'the failure shows a raw error object');
  const before = await store(page);
  if (!before.versions.some((v) => v.kind === 'restore')) fail(label, 'no backup of the current text was made before restoring');
  if (JSON.stringify(before.doc.content_json).includes('TEST النسخة القديمة')) fail(label, 'a refused restore was stored');
  if (await page.getByRole('button', { name: restore, exact: true }).count() !== 1) fail(label, 'the confirmation did not stay open after the refusal');
  await alert.getByRole('button', { name: T[lang].retry }).click();
  await page.waitForFunction(() => JSON.stringify(window.__docStore().doc.content_json).includes('TEST النسخة القديمة'), null, { timeout: 15000 })
    .catch(() => fail(label, 'the retried restore was not stored'));
  const after = await store(page);
  if (after.versions.filter((v) => v.kind === 'restore').length !== 1) fail(label, 'the retry made a second backup over the real one');
  // Reopen: the restored body is what the document holds now.
  await open(page, `lang=${lang}`);
  await editor(page).waitFor({ state: 'visible', timeout: 20000 });
  if (!(await editor(page).textContent()).includes('TEST النسخة القديمة')) fail(label, 'the reopened document is not the restored version');
  console.log(`ok ${label}: refused save after the backup keeps the confirmation and retry, one backup, reopen shows the restored body`);
}

async function checkLoadFailed(page, lang, width) {
  const label = `documents-load-failed-${width}-${lang}`;
  await open(page, `fresh=1&fail=load&lang=${lang}`);
  const alert = page.getByRole('alert');
  await alert.waitFor({ state: 'visible', timeout: 15000 });
  if (/\[object Object\]/.test(await alert.innerText())) fail(label, 'the load failure shows a raw error object');
  await alert.getByRole('button', { name: T[lang].retry }).click();
  await alert.waitFor({ state: 'visible' });
  if (await editor(page).count()) fail(label, 'the editor opened although loading failed');
  await common(page, label);
  console.log(`ok ${label}: failed load in place with a retry`);
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED Documents rendered checks: no installed Chromium or Edge browser found';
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
    let count = 0;
    for (const width of [390, 1280]) {
      const { page } = await openSteadyPage(browser, { viewport: { width, height: 900 } });
      page.serverOrigin = server.origin;
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      // React's render-phase update warning is a real defect here (an editor handed over during render).
      page.on('console', async message => { if (/Cannot update a component .*while rendering a different component/.test(message.text())) { const args = await Promise.all(message.args().slice(1, 4).map((a) => a.jsonValue().catch(() => '?'))); errors.push(`console: render-phase update of ${args[0]} while rendering ${args[1]}`); } });
      await page.route(url => url.origin !== server.origin || url.pathname.startsWith('/api/'), route => route.abort());
      if (typeof page.routeWebSocket === 'function') await page.routeWebSocket(() => true, ws => ws.close());
      for (const lang of ['ar', 'en']) {
        await checkOwner(page, lang, width);
        await checkSaveRefused(page, lang, width);
        await checkViewer(page, lang, width);
        await checkNoAccess(page, lang, width);
        await checkLoadFailed(page, lang, width);
        if (width >= 768) await checkRestoreRefused(page, lang, width);
        count += width >= 768 ? 6 : 5;
      }
      if (errors.length) throw new Error(`Browser errors at ${width}px: ${errors.join(' | ')}`);
    }
    console.log(`Documents rendered checks passed (${count} states at 390px and 1280px, Arabic and English; no request left the page).`);
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch(error => {
    console.error(`FAIL Documents rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
