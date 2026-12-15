#!/usr/bin/env node
/*
 * Rendered check for WhatsApp → Templates on sample data only (step 3, 15 Dec 2026). Starts its own Vite on a free
 * 127.0.0.1 port, opens whatsapp-templates-preview.html at 360×800, 390×844 and 1366×900 in Arabic and English, and
 * checks: no sideways scroll, tap sizes (44 on a phone, 40 on a computer), contrast and text size, no browser dropdown
 * or date box, Latin digits, no request to another origin; and the flows: the list, a new template with a picture
 * header and a link button (the send button says what is missing), a verification-code template, and editing a
 * template whose header file is not kept here, with what sends it listed first. Exits 1 on failure.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { freePort, openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const PREVIEW = '/whatsapp-templates-preview.html';
const SOURCE = '/src/dev/whatsappTemplatesPreview.tsx';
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
  throw new Error('Vite did not serve the WhatsApp templates preview within 30 seconds');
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

async function checkTemplates(page, origin, width, lang) {
  const ar = lang === 'ar';
  const w = (en, arText) => (ar ? arText : en);
  const label = `${width}-${lang}`;
  const results = [];
  await open(page, origin, width, `lang=${lang}`);
  await page.getByText('open_house_invite').first().waitFor({ state: 'visible' });
  results.push(await checkBasics(page, `${label}-list`, width));

  // A new template: a picture header asks for its file, a link button takes its address, the send button says why it waits.
  await page.getByRole('button', { name: w('New template', 'قالب جديد') }).first().click();
  const editor = page.locator('.wa-tpl');
  await editor.waitFor({ state: 'visible' });
  await must(page, `${label}-new-name`, [w('Write the name for Meta.', 'اكتب الاسم لدى ميتا.')]);
  await editor.getByLabel(w('Name for Meta', 'الاسم لدى ميتا')).fill('spring_offer');
  await editor.getByRole('radiogroup', { name: w('Header', 'العنوان') }).getByRole('radio', { name: w('Picture', 'صورة') }).click();
  await editor.getByText(w('sent with every message', 'يُرسل مع كل رسالة'), { exact: false }).first().waitFor({ state: 'visible' });
  await editor.getByRole('button', { name: w('Link button', 'زر رابط') }).click();
  await editor.getByLabel(w('Address', 'الرابط')).fill('https://example.invalid/u/{{1}}');
  await editor.getByLabel(w('Example ending', 'مثال لنهاية الرابط')).waitFor({ state: 'visible' });
  await must(page, `${label}-new`, [w('Choose the header file', 'اختر ملف العنوان')]);
  results.push(await checkBasics(page, `${label}-new`, width));

  // A verification-code template: Meta writes the message.
  await editor.getByRole('radiogroup', { name: w('Kind', 'النوع') }).getByRole('radio', { name: w('Verification code', 'رمز تحقق') }).click();
  await must(page, `${label}-auth`, [w('Meta writes this message itself', 'تكتب ميتا هذه الرسالة بنفسها')]);
  results.push(await checkBasics(page, `${label}-auth`, width));
  await editor.getByRole('button', { name: w('Cancel', 'إلغاء') }).click();
  await editor.waitFor({ state: 'detached' });

  // Editing a template made at Meta whose video is not kept: the sheet says so, and the editor asks for the file.
  await page.getByText('visit_reminder').first().click();
  await page.getByText(w('Its header file is not kept here', 'ملف العنوان غير محفوظ هنا'), { exact: false }).first().waitFor({ state: 'visible' });
  // The sheet is drawn outside <main>: look on the whole page.
  for (const words of [w('Add the header file', 'إضافة ملف العنوان'), w('Meta does not review it again', 'لن تراجعه ميتا من جديد')]) {
    await page.getByText(words, { exact: false }).first().waitFor({ state: 'visible', timeout: 5000 }).catch(() => { throw new Error(`${label}-sheet: missing «${words}»`); });
  }
  results.push(await checkBasics(page, `${label}-sheet`, width));
  await page.getByRole('button', { name: w('Edit', 'تعديل'), exact: true }).last().click();
  await editor.waitFor({ state: 'visible' });
  await page.getByText(w('What sends this template', 'ما يرسل هذا القالب'), { exact: true }).first().waitFor({ state: 'visible' });
  await must(page, `${label}-edit`, [w('Meta keeps the name.', 'تحتفظ ميتا بالاسم.'), w('Choose the header file', 'اختر ملف العنوان'),
    'Weekend visits', w('Visit follow-up', 'متابعة الزيارة'), w('Changing the wording leaves them as they are.', 'تغيير النص لا يؤثر فيها.'), w('up to 16 MB', 'حتى 16 ميجابايت')]);
  // The editor opened above the list comes into view and takes the keyboard (review M2).
  await page.waitForTimeout(700);
  if (!(await page.evaluate(() => { const r = document.querySelector('.wa-tpl')?.getBoundingClientRect(); return Boolean(r && r.top < window.innerHeight && r.bottom > 0) && document.activeElement?.contains(document.querySelector('.wa-tpl')); }))) throw new Error(`${label}-edit: the editor is not in view with focus`);
  results.push(await checkBasics(page, `${label}-edit`, width));
  // Choosing another header kind asks for a new file (review M1).
  await editor.getByRole('radiogroup', { name: w('Header', 'العنوان') }).getByRole('radio', { name: w('Document', 'مستند') }).click();
  await must(page, `${label}-kind`, [w('Choose the header file', 'اختر ملف العنوان'), w('up to 100 MB', 'حتى 100 ميجابايت')]);
  return results.at(-1);
}

const executablePath = browserExecutable();
if (!executablePath) {
  console.error('FAIL WhatsApp templates rendered check: no Chromium-family browser found (set DESIGN_BROWSER_EXE)');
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
        console.log(`PASS ${width}-${lang} templates: ${await checkTemplates(page, server.origin, width, lang)}`);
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
  console.error(`FAIL WhatsApp templates rendered check: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  await browser?.close();
  server?.child.kill('SIGTERM');
}
process.exit(failed ? 1 : 0);
