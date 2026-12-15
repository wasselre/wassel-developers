#!/usr/bin/env node
/*
 * Rendered check for Settings → WhatsApp → Lines under the owner UI rules (10 Dec 2026) on sample data only. Starts its
 * own Vite on a free 127.0.0.1 port, opens whatsapp-lines-preview.html at 360×800, 390×844 and 1366×900 in Arabic and
 * English, and checks: no sideways scroll, tap sizes (44 on a phone, 40 on a computer), contrast and text size, no
 * browser dropdown or date box, Latin digits, no request to another origin; and the flows: the figure boxes in the
 * first screen, every line step on screen at once with the greyed ones giving their reason (owner rule 3), the next
 * step beside the lines on a computer, a line moved through open and confirm to «Working», and the line alerts card
 * (who is told when nobody is chosen, removing a person, saving); the official page with its line picker (one line at a
 * time, checked with Meta), the business profile under an active one (read, saved, a refused save, an unread profile)
 * and the add-a-line checklist (an item not ready says what to do).
 * Exits 1 on failure.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { freePort, openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const PREVIEW = '/whatsapp-lines-preview.html';
const SOURCE = '/src/dev/whatsappLinesPreview.tsx';
const WIDTHS = [360, 390, 1366];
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
  const child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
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
  throw new Error('Vite did not serve the WhatsApp lines preview within 30 seconds');
}

async function open(page, origin, width, query) {
  await page.setViewportSize({ width, height: isPhone(width) ? (width === 360 ? 800 : 844) : 900 });
  await page.goto(`${origin}${PREVIEW}?${query}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
}

/** Tap sizes, no sideways scroll, contrast and size, no browser boxes, Latin digits. */
async function checkBasics(page, label, width) {
  await settle(page, label);
  const phone = isPhone(width);
  const controls = await page.locator('main button, main a[href]').evaluateAll((elements) => elements.flatMap((element) => {
    const rect = element.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return [];
    return [{ label: element.textContent?.trim().slice(0, 40) || element.tagName, width: rect.width, height: rect.height }];
  }));
  const small = controls.filter((c) => c.width < (phone ? 44 : 0) || c.height < (phone ? 44 : 40));
  if (small.length) throw new Error(`${label}: tap-size ${small.slice(0, 6).map((c) => `${c.label} ${Math.round(c.width)}x${Math.round(c.height)}`).join(', ')}`);
  const overflow = await page.evaluate(() => ({ page: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), viewport: window.innerWidth }));
  if (overflow.page > overflow.viewport) throw new Error(`${label}: no-sideways-scroll ${overflow.page} > ${overflow.viewport}`);
  const contrast = await page.evaluate(() => {
    const parse = (value) => { const n = value.match(/[\d.]+/g)?.map(Number) || []; return { r: n[0] || 0, g: n[1] || 0, b: n[2] || 0, a: n.length > 3 ? n[3] : 1 }; };
    const over = (f, b) => ({ r: f.r * f.a + b.r * (1 - f.a), g: f.g * f.a + b.g * (1 - f.a), b: f.b * f.a + b.b * (1 - f.a), a: 1 });
    const lum = ({ r, g, b }) => { const c = (v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b); };
    const failures = [];
    let checked = 0;
    const main = document.querySelector('main');
    const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.nodeValue?.trim();
      const element = node.parentElement;
      // A disabled button is exempt (WCAG 1.4.3); SPEC W7 asks for its reason under it instead, which is checked.
      if (!text || !element || element.closest('.sr-only, .standard-post__drawn [aria-hidden="true"]') || element.closest('button:disabled')) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const style = getComputedStyle(element);
      if (style.visibility === 'hidden') continue;
      let background = { r: 255, g: 255, b: 255, a: 1 };
      const layers = [];
      for (let e = element; e; e = e.parentElement) layers.push(parse(getComputedStyle(e).backgroundColor));
      for (const layer of layers.reverse()) if (layer.a > 0) background = over(layer, background);
      let opacity = 1;
      for (let e = element; e; e = e.parentElement) opacity *= Number(getComputedStyle(e).opacity);
      // Text drawn fully transparent is not on screen (a button's reserved «تم الحفظ» between saves): nothing to read.
      if (opacity === 0) continue;
      const fg = parse(style.color); fg.a *= opacity;
      const a = lum(over(fg, background)); const b = lum(background);
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      const size = parseFloat(style.fontSize);
      const weight = Number(style.fontWeight) || 400;
      const required = size >= 24 || (size >= 18.66 && weight >= 700) ? 3 : 4.5;
      checked += 1;
      if (size < 13) failures.push({ text: text.slice(0, 40), size });
      if (ratio + 0.001 < required) failures.push({ text: text.slice(0, 40), ratio: ratio.toFixed(2), required });
    }
    return { checked, failures };
  });
  if (contrast.failures.length) throw new Error(`${label}: contrast or size ${JSON.stringify(contrast.failures.slice(0, 5))}`);
  if (await page.locator('select, input[type="date"], input[type="datetime-local"], input[type="time"]').count()) throw new Error(`${label}: a browser dropdown or date box is on the screen`);
  if (/[٠-٩۰-۹]/.test(await page.locator('main').textContent())) throw new Error(`${label}: Arabic-Indic digits on screen`);
  return `tap-size (${controls.length}), no-sideways-scroll (${overflow.page}/${overflow.viewport}), contrast (${contrast.checked})`;
}


const text = async (page) => (await page.locator('main').textContent()) ?? '';
async function must(page, label, words) {
  const all = await text(page);
  for (const word of words) if (!all.includes(word)) throw new Error(`${label}: missing «${word}»`);
}

async function checkLines(page, origin, width, lang) {
  const ar = lang === 'ar';
  const label = `wa-lines-${width}-${lang}`;
  const results = [];
  const step = (name) => page.locator('.wa-stages').getByRole('button', { name, exact: false });

  // A saved draft: the figures in the first screen, every step at once, the greyed ones with their reason.
  await open(page, origin, width, `lang=${lang}&lines=draft`);
  await page.locator('.wa-stages').first().waitFor({ state: 'visible' });
  const figures = await page.locator('.standard-key-figures').first().boundingBox();
  if (!figures || figures.y > (isPhone(width) ? 844 : 900) * 0.5) throw new Error(`${label}: the figure boxes are not in the top half of the first screen (${figures?.y})`);
  const steps = [ar ? 'حفظ مسودة الخط' : 'Save line draft', ar ? 'فتح الخط للربط' : 'Open line for pairing', ar ? 'تأكيد الربط وتفعيل الخط' : 'Confirm link and activate line', ar ? 'إيقاف الخط' : 'Pause line'];
  for (const name of steps) if (!(await step(name).count())) throw new Error(`${label}: the step «${name}» is not on the screen`);
  await must(page, `${label}-draft`, [ar ? 'افتح الخط للربط واربط الهاتف أولاً' : 'Open the line for pairing and link the phone first', ar ? 'الخط غير مفتوح' : 'The line is not open']);
  if (!isPhone(width)) {
    const lines = await page.locator('.wa-lines__col').first().boundingBox();
    const next = await page.locator('.wa-lines__col').nth(1).boundingBox();
    if (!lines || !next || Math.abs(lines.y - next.y) > 4) throw new Error(`${label}: the next step is not beside the lines on a computer`);
  }
  results.push(await checkBasics(page, `${label}-draft`, width));

  // Open, then confirm: the line reads «Working» and the next step says there is nothing to do.
  await step(steps[1]).click();
  await page.getByText(ar ? 'بانتظار الربط' : 'Waiting to link', { exact: true }).first().waitFor({ state: 'visible' });
  await step(steps[2]).click();
  await page.getByText(ar ? 'يعمل' : 'Working', { exact: true }).first().waitFor({ state: 'visible' });
  await must(page, `${label}-working`, [ar ? 'لا شيء الآن: كل الخطوط تعمل.' : 'Nothing to do now: every line works.']);

  // Line alerts: nobody chosen says who is told; a chosen person is removed and the list saved.
  await open(page, origin, width, `lang=${lang}&alerts=none&section=alerts`);
  await page.getByText(ar ? 'لم تختر أحداً: يُبلَّغ مشرف المبيعات.' : 'Nobody chosen: the Sales supervisor is told.', { exact: true }).waitFor({ state: 'visible' });
  await open(page, origin, width, `lang=${lang}&alerts=some&section=alerts`);
  const remove = page.getByRole('button', { name: ar ? 'إزالة مشرف المبيعات · نموذج' : 'Remove Sales supervisor · sample' });
  await remove.waitFor({ state: 'visible' });
  results.push(await checkBasics(page, `${label}-alerts`, width));
  await remove.click();
  if (await remove.count()) throw new Error(`${label}: the removed person is still chosen`);
  await page.locator('.wa-alerts__wait').getByRole('button', { name: ar ? 'حفظ' : 'Save' }).click();
  await page.getByText(ar ? 'تم الحفظ' : 'Saved', { exact: false }).first().waitFor({ state: 'visible' });

  // The official page (12 Dec 2026): one line at a time, picked at the top of its card; the switch keeps the page.
  await open(page, origin, width, `lang=${lang}&official=two`);
  await page.locator('#wa-lines-view-tab-official').click();
  await page.locator('#wa-official-pick-tab-0[aria-selected="true"]').waitFor({ state: 'visible' });
  const picks = await page.locator('#wa-official-pick-tab-0, #wa-official-pick-tab-1').allTextContents();
  const wantPicks = ar ? ['الخط الرسمي 1', 'الخط الرسمي 2'] : ['Official line 1', 'Official line 2'];
  if (JSON.stringify(picks.map((x) => x.trim())) !== JSON.stringify(wantPicks)) throw new Error(`${label}: official picker ${JSON.stringify(picks)}`);
  if (await page.locator('.wa-official__line .wa-stages').count() !== 1) throw new Error(`${label}: more than one official line drawn at once`);
  const pickBox = await page.locator('#wa-official-pick-tab-0').boundingBox();
  const cardBox = await page.locator('.wa-official__line').boundingBox();
  if (!pickBox || !cardBox || pickBox.y > cardBox.y) throw new Error(`${label}: the official picker is not at the top of its card`);
  results.push(await checkBasics(page, `${label}-official`, width));

  // The business profile (15 Dec 2026): read from Meta under the active line, saved in place, refusals in plain words.
  const profile = page.locator('.wa-profile');
  const about = profile.getByLabel(ar ? 'النبذة' : 'About');
  await about.waitFor({ state: 'visible' });
  await profile.scrollIntoViewIfNeeded();
  results.push(await checkBasics(page, `${label}-profile`, width));
  await about.fill(ar ? 'شقق وفلل جاهزة في الرياض' : 'Ready homes in Riyadh');
  await profile.getByRole('button', { name: ar ? 'حفظ لدى ميتا' : 'Save at Meta' }).click();
  await profile.getByText(ar ? 'يرى العملاء التغيير على واتساب خلال دقائق.' : 'Customers see the change on WhatsApp within minutes.', { exact: true }).waitFor({ state: 'visible' });
  // The button shows «تم الحفظ» over its own words for two seconds; it is measured once it is itself again.
  await page.locator('.wa-profile button[data-result="saved"]').waitFor({ state: 'detached', timeout: 5000 });
  results.push(await checkBasics(page, `${label}-profile-saved`, width));
  await open(page, origin, width, `lang=${lang}&official=two&profile=savefail`);
  await page.locator('#wa-lines-view-tab-official').click();
  await page.locator('.wa-profile').getByLabel(ar ? 'النبذة' : 'About').fill(ar ? 'نبذة جديدة' : 'A new line');
  await page.locator('.wa-profile').getByRole('button', { name: ar ? 'حفظ لدى ميتا' : 'Save at Meta' }).click();
  await page.locator('.wa-profile [role="alert"]').getByText(ar ? 'ما كتبته باقٍ' : 'Your entries are kept', { exact: false }).waitFor({ state: 'visible' });
  results.push(await checkBasics(page, `${label}-profile-refused`, width));
  await open(page, origin, width, `lang=${lang}&official=two&profile=readfail`);
  await page.locator('#wa-lines-view-tab-official').click();
  await page.locator('.wa-profile').getByRole('button', { name: ar ? 'إعادة المحاولة' : 'Try again' }).waitFor({ state: 'visible' });
  results.push(await checkBasics(page, `${label}-profile-unread`, width));

  // The add-a-line checklist (15 Dec 2026): an item answered «not yet» says what to do, in plain words.
  const checklist = page.locator('.wa-checklist');
  await checklist.waitFor({ state: 'visible' });
  await checklist.getByRole('radiogroup', { name: ar ? 'رقم تملكه وغير مستخدم في واتساب' : 'A number you own, free of WhatsApp' })
    .getByRole('radio', { name: ar ? 'ليس بعد' : 'Not yet' }).click();
  await checklist.getByText(ar ? 'فاحذف الحساب من التطبيق أولاً' : 'delete the account from the app first', { exact: false }).waitFor({ state: 'visible' });
  await checklist.scrollIntoViewIfNeeded();
  results.push(await checkBasics(page, `${label}-checklist`, width));
  await open(page, origin, width, `lang=${lang}&official=two`);
  await page.locator('#wa-lines-view-tab-official').click();
  await page.locator('#wa-official-pick-tab-0[aria-selected="true"]').waitFor({ state: 'visible' });
  await page.locator('#wa-official-pick-tab-1').click();
  await page.getByText(ar ? 'خدمة العملاء' : 'Customer care', { exact: true }).first().waitFor({ state: 'visible' });
  await must(page, `${label}-official-2`, [ar ? 'مفتوح وبانتظار التحقق' : 'Open, not checked']);
  await page.locator('.wa-official__line .wa-stages').getByRole('button', { name: ar ? 'التحقق مع ميتا والتفعيل' : 'Check with Meta and activate' }).click();
  await page.getByText(ar ? 'أكدت ميتا الرقم، والخط مفعّل.' : 'Meta confirmed the number. The line is active.', { exact: true }).waitFor({ state: 'visible' });
  results.push(await checkBasics(page, `${label}-official-2`, width));
  return results[0];
}

const executablePath = browserExecutable();
if (!executablePath) {
  console.error('FAIL WhatsApp lines rendered check: no Chromium-family browser found (set DESIGN_BROWSER_EXE)');
  process.exit(1);
}
let server = null;
let browser = null;
let failed = false;
try {
  server = await startServer();
  browser = await chromium.launch({ executablePath, headless: true });
  for (const width of WIDTHS) {
    for (const lang of ['ar', 'en']) {
      const { context, page } = await openSteadyPage(browser, { viewport: { width, height: 900 } });
      const outside = [];
      page.on('request', (request) => {
        const url = new URL(request.url());
        if (url.origin !== server.origin && !url.protocol.startsWith('data') && !url.protocol.startsWith('blob')) outside.push(url.href);
      });
      try {
        console.log(`PASS ${width}-${lang} lines: ${await checkLines(page, server.origin, width, lang)}`);
        if (outside.length) throw new Error(`${width}-${lang}: requests left the preview: ${[...new Set(outside)].slice(0, 3).join(', ')}`);
      } catch (error) {
        failed = true;
        console.error(`FAIL ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        await context.close();
      }
    }
  }
} catch (error) {
  failed = true;
  console.error(`FAIL WhatsApp lines rendered check: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  await browser?.close();
  server?.child.kill('SIGTERM');
}
process.exit(failed ? 1 : 0);
