#!/usr/bin/env node
/*
 * Rendered check for Sales V1 S3 on sample data only: Settings → WhatsApp → Add a line with the automatic
 * Wassel-line setup. Starts its own Vite on a free 127.0.0.1 port, opens whatsapp-line-order-preview.html at
 * 360×800, 390×844 and 1366×900 in Arabic and English, and checks: no sideways scroll, tap sizes (44 on a phone,
 * 40 on a computer), contrast and text size, no browser dropdown or date box, Latin digits, no request to another
 * origin, and the flows (the client types the SMS code in the app and the box empties and the order moves on, no
 * code box between codes, the PIN box, the step where the automation stopped and no code box when a Wassel person
 * takes over, the line's own limits, and ordering a new line). Exits 1 on failure.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { freePort, openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const PREVIEW = '/whatsapp-line-order-preview.html';
const SOURCE = '/src/dev/whatsappLineOrderPreview.tsx';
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
  throw new Error('Vite did not serve the S3 preview within 30 seconds');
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
      if (!text || !element || element.closest('.sr-only') || element.closest('button:disabled')) continue;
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

async function checkLineOrder(page, origin, width, lang) {
  const ar = lang === 'ar';
  const label = `s3-line-${width}-${lang}`;
  const codeLabel = ar ? 'رمز واتساب' : 'WhatsApp code';
  const results = [];

  await open(page, origin, width, `lang=${lang}&state=waiting`);
  const code = page.getByLabel(codeLabel, { exact: true });
  await code.waitFor({ state: 'visible' });
  await must(page, `${label}-waiting`, [
    ar ? 'وسيُدخله الهاتف السحابي في واتساب نيابةً عنك' : 'the cloud phone enters it in WhatsApp for you',
    ar ? 'حدود هذا الخط' : 'Limits for this line', '20', '30',
  ]);
  if (/سيتصل بك|will call you/.test(await text(page))) throw new Error(`${label}-waiting: still says a person will call`);
  await must(page, `${label}-waiting`, [ar ? 'اكتب الأرقام الستة أولاً.' : 'Type all 6 digits first.']);
  results.push(await checkBasics(page, `${label}-waiting`, width));
  await code.fill('123456');
  await page.getByRole('button', { name: ar ? 'إرسال الرمز' : 'Send code' }).click();
  await page.getByText(ar ? 'يُدخل الهاتف السحابي الرمز في واتساب الآن.' : 'The cloud phone is entering the code in WhatsApp now.').first().waitFor({ state: 'visible' });
  if (await page.getByLabel(codeLabel, { exact: true }).count()) throw new Error(`${label}: the code box stays after sending`);
  if ((await text(page)).includes('123456')) throw new Error(`${label}: the code is still on the screen`);

  for (const state of ['wrong', 'expired', 'checking']) {
    await open(page, origin, width, `lang=${lang}&state=${state}`);
    await page.locator('[data-order-state]').waitFor({ state: 'visible' });
    if (await page.getByLabel(codeLabel, { exact: true }).count()) throw new Error(`${label}-${state}: a code box between codes`);
    results.push(await checkBasics(page, `${label}-${state}`, width));
  }

  await open(page, origin, width, `lang=${lang}&state=wrongcode`);
  await page.getByLabel(codeLabel, { exact: true }).waitFor({ state: 'visible' });
  await must(page, `${label}-wrongcode`, [ar ? 'لم يقبل واتساب الرمز الأخير (المحاولة 1 من 3)' : 'WhatsApp did not accept the last code (attempt 1 of 3)']);
  results.push(await checkBasics(page, `${label}-wrongcode`, width));

  await open(page, origin, width, `lang=${lang}&state=wrongpin`);
  await page.getByText(ar ? 'لم يقبل واتساب الرمز السري (المحاولة 1 من 2)' : 'WhatsApp did not accept the PIN (attempt 1 of 2)', { exact: false }).waitFor({ state: 'visible' });
  results.push(await checkBasics(page, `${label}-wrongpin`, width));
  await page.getByRole('button', { name: ar ? 'لا أتذكر الرمز السري' : 'I do not remember the PIN' }).click();
  await page.getByText(ar ? 'توقّف الإعداد التلقائي أثناء إدخال رمز PIN' : 'The automatic setup stopped while entering the PIN', { exact: false }).waitFor({ state: 'visible' });

  await open(page, origin, width, `lang=${lang}&state=pin`);
  await page.getByLabel(ar ? 'رمز PIN لواتساب' : 'WhatsApp PIN', { exact: true }).waitFor({ state: 'visible' });
  results.push(await checkBasics(page, `${label}-pin`, width));

  await open(page, origin, width, `lang=${lang}&state=help`);
  await page.locator('[data-order-state="needs_help"]').waitFor({ state: 'visible' });
  await must(page, `${label}-help`, [ar ? 'توقّف الإعداد التلقائي أثناء إدخال رقمك في واتساب' : 'The automatic setup stopped while entering your number in WhatsApp']);
  if (/unexpected_screen|automation:/.test(await text(page))) throw new Error(`${label}-help: a raw reason is on the screen`);
  if (await page.getByLabel(codeLabel, { exact: true }).count()) throw new Error(`${label}-help: a code box while a person takes over`);
  results.push(await checkBasics(page, `${label}-help`, width));

  await open(page, origin, width, `lang=${lang}&state=live`);
  await page.locator('[data-order-state="live"]').waitFor({ state: 'visible' });
  const limits = page.getByRole('region', { name: ar ? 'حدود هذا الخط' : 'Limits for this line' });
  const limitWords = (await limits.textContent()) ?? '';
  if (!limitWords.includes('12') || !limitWords.includes('10')) throw new Error(`${label}-live: the line's own limits are not shown (${limitWords})`);
  results.push(await checkBasics(page, `${label}-live`, width));

  await open(page, origin, width, `lang=${lang}&state=new`);
  await page.getByText(ar ? 'ماذا سيحدث' : 'What happens next', { exact: true }).waitFor({ state: 'visible' });
  await page.getByLabel(ar ? 'رقم الهاتف مع رمز الدولة' : 'Phone number with country code', { exact: true }).waitFor({ state: 'visible' });
  results.push(await checkBasics(page, `${label}-new`, width));
  return results[0];
}

const executablePath = browserExecutable();
if (!executablePath) {
  console.error('FAIL s3 rendered check: no Chromium-family browser found (set DESIGN_BROWSER_EXE)');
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
        console.log(`PASS ${width}-${lang} line order: ${await checkLineOrder(page, server.origin, width, lang)}`);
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
  console.error(`FAIL s3 rendered check: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  await browser?.close();
  server?.child.kill('SIGTERM');
}
process.exit(failed ? 1 : 0);
