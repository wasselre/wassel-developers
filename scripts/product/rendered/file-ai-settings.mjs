#!/usr/bin/env node
/*
 * Rendered check for Settings → File AI (Sales V1 S5) on sample data only. Starts its own Vite on a free port bound
 * to 127.0.0.1, opens file-ai-settings-preview.html at 360, 390 and 1366 wide in Arabic and English, and checks: no
 * main button (every change saves on its own, L7.3), tap sizes (44 on a phone, 40 on a computer), no sideways scroll,
 * contrast and text size, no cut-off text, no browser dropdown or date box, Latin digits, one h1, the direction, no
 * request to another origin, /api or /rest; and the flows: a change saves and says so, a refused save is put back
 * with a plain banner, view-only controls are disabled with their reason, removing a tag shows the undo bar and undo
 * brings it back, adding a category, reading stuck files again, and the loading, failed and no-access states.
 * Exits 1 on failure.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { freePort, openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const PREVIEW = '/file-ai-settings-preview.html';
const SOURCE = '/src/dev/fileAiSettingsPreview.tsx';
const WIDTHS = (process.env.FILE_AI_WIDTHS || '360,390,1366').split(',').map(Number);
const isPhone = (width) => width < 768;

function browserExecutable() {
  const configured = process.env.DESIGN_BROWSER_EXE || process.env.REVIEW_BROWSER_EXE;
  if (configured) return configured;
  return [chromium.executablePath(), '/Applications/Chromium.app/Contents/MacOS/Chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/usr/bin/chromium', '/usr/bin/google-chrome'].find((c) => c && existsSync(c)) || null;
}

async function servesPreview(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
    return response.ok && (await response.text()).includes(SOURCE);
  } catch { return false; }
}

async function startServer() {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    { cwd: root, stdio: 'ignore', env: { ...process.env, FORCE_COLOR: '0' } });
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Vite exited with code ${child.exitCode}`);
    if (await servesPreview(`${origin}${PREVIEW}`)) return { child, origin };
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  child.kill('SIGTERM');
  throw new Error('Vite did not serve the File AI settings preview within 30 seconds');
}

async function open(page, origin, width, lang, query = '') {
  await page.setViewportSize({ width, height: isPhone(width) ? 844 : 900 });
  const q = new URLSearchParams(query);
  if (lang === 'en') q.set('lang', 'en');
  await page.goto(`${origin}${PREVIEW}${q.size ? `?${q}` : ''}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
}

async function checkBasics(page, label, width) {
  await settle(page, label);
  const main = await page.locator('button[data-tone="main"]:visible').count();
  if (main !== 0) throw new Error(`${label}: found ${main} main buttons; changes save on their own`);
  const phone = isPhone(width);
  const controls = await page.locator('button, a[href], [role="switch"], label.standard-tick').evaluateAll((elements) => elements.flatMap((element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    if (style.display === 'none' || style.visibility === 'hidden' || rect.width === 0 || rect.height === 0) return [];
    if (element.closest('.standard-page-top__breadcrumb')) return [];
    return [{ label: element.getAttribute('aria-label') || element.textContent?.trim().slice(0, 40) || element.tagName, width: rect.width, height: rect.height }];
  }));
  const small = controls.filter((c) => c.width < (phone ? 44 : 0) || c.height < (phone ? 44 : 40));
  if (small.length) throw new Error(`${label}: tap-size ${small.slice(0, 6).map((c) => `${c.label} ${Math.round(c.width)}x${Math.round(c.height)}`).join(', ')}`);
  const overflow = await page.evaluate(() => ({ page: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), viewport: window.innerWidth }));
  if (overflow.page > overflow.viewport) throw new Error(`${label}: no-sideways-scroll ${overflow.page} > ${overflow.viewport}`);
  const contrast = await page.evaluate(() => {
    const parse = (v) => { const n = v.match(/[\d.]+/g)?.map(Number) || []; return { r: n[0] || 0, g: n[1] || 0, b: n[2] || 0, a: n.length > 3 ? n[3] : 1 }; };
    const over = (f, b) => ({ r: f.r * f.a + b.r * (1 - f.a), g: f.g * f.a + b.g * (1 - f.a), b: f.b * f.a + b.b * (1 - f.a), a: 1 });
    const lum = ({ r, g, b }) => { const c = (v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b); };
    const visible = (el) => { for (let e = el; e; e = e.parentElement) { const s = getComputedStyle(e); if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false; } return true; };
    const bg = (el) => { const layers = []; for (let e = el; e; e = e.parentElement) layers.push(parse(getComputedStyle(e).backgroundColor)); let b = { r: 255, g: 255, b: 255, a: 1 }; for (const l of layers.reverse()) if (l.a > 0) b = over(l, b); return b; };
    const failures = []; let checked = 0;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.nodeValue?.trim(); const el = node.parentElement;
      if (!text || !el || !visible(el) || el.closest('script, style, noscript, .standard-visually-hidden')) continue;
      const range = document.createRange(); range.selectNodeContents(node); const rect = range.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const style = getComputedStyle(el); let opacity = 1; for (let e = el; e; e = e.parentElement) opacity *= Number(getComputedStyle(e).opacity);
      const back = bg(el); const fg = parse(style.color); fg.a *= opacity;
      const ratio = (Math.max(lum(over(fg, back)), lum(back)) + 0.05) / (Math.min(lum(over(fg, back)), lum(back)) + 0.05);
      const size = parseFloat(style.fontSize); const weight = Number(style.fontWeight) || 400;
      const required = el.closest('button:disabled, [aria-disabled="true"], .standard-tick:has(input:disabled)') ? 0 : size >= 24 || (size >= 18.66 && weight >= 700) ? 3 : 4.5;
      checked += 1;
      if (size < 13) failures.push({ text: text.slice(0, 40), size });
      if (ratio + 0.001 < required) failures.push({ text: text.slice(0, 40), ratio: ratio.toFixed(2), required });
    }
    return { checked, failures };
  });
  if (contrast.failures.length) throw new Error(`${label}: contrast or size ${JSON.stringify(contrast.failures.slice(0, 5))}`);
  const cut = await page.locator('.standard-button, .standard-status-chip, .file-ai__target-name, .file-ai__tag, h1, h2')
    .evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().width > 0 && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.trim().slice(0, 40)));
  if (cut.length) throw new Error(`${label}: cut-off text ${cut.slice(0, 5).join(' | ')}`);
  if (await page.locator('select, input[type="date"], input[type="datetime-local"], input[type="time"]').count()) throw new Error(`${label}: a browser dropdown or date box`);
  if (/[٠-٩۰-۹]/.test(await page.locator('body').textContent())) throw new Error(`${label}: Arabic-Indic digits on screen`);
  return `tap-size (${controls.length}), no-sideways-scroll (${overflow.page}/${overflow.viewport}), contrast (${contrast.checked})`;
}

const W = {
  ar: { pdf: 'ملفات PDF', saved: 'تم الحفظ', notSaved: 'لم يُحفظ التغيير', viewOnly: 'للعرض فقط', undo: 'تراجع', removeTag: 'إزالة الوسم مسبح', tag: 'مسبح',
    nameAr: 'الاسم بالعربية', addCategory: 'إضافة تصنيف', retry: 'إعادة قراءة الملفات المتعثرة', retried: 'أعدنا 2 ملف إلى الطابور', failed: 'تعذّر تحميل الإعدادات', noAccess: 'هذه الصفحة لمن يملك', plan: 'ليست ضمن باقتك', h1: 'قراءة الملفات بالذكاء الاصطناعي' },
  en: { pdf: 'PDF files', saved: 'Saved', notSaved: 'The change was not saved', viewOnly: 'View only', undo: 'Undo', removeTag: 'Remove the tag مسبح', tag: 'مسبح',
    nameAr: 'Name in Arabic', addCategory: 'Add a category', retry: 'Read the stuck files again', retried: 'Put 2 files back in the queue', failed: 'could not be loaded', noAccess: 'This page is for people', plan: 'not in your plan', h1: 'File AI' },
};

async function flows(page, origin, width, lang) {
  const w = W[lang];
  const label = `file-ai-${width}-${lang}`;
  const done = [];
  await open(page, origin, width, lang);
  await page.locator('h1').waitFor();
  if (await page.locator('h1').count() !== 1 || (await page.locator('h1').textContent()).trim() !== w.h1) throw new Error(`${label}: expected one h1 «${w.h1}»`);
  if (await page.locator('.file-ai').getAttribute('dir') !== (lang === 'ar' ? 'rtl' : 'ltr')) throw new Error(`${label}: wrong direction`);
  done.push(await checkBasics(page, label, width));
  // A change saves on its own and says so (L7.3, P5.1).
  const pdf = page.getByRole('button', { name: w.pdf, exact: true });
  const before = await pdf.getAttribute('aria-pressed');
  await pdf.click();
  await page.locator('#file-ai-run .file-ai__saved', { hasText: w.saved }).waitFor();
  if (await pdf.getAttribute('aria-pressed') === before) throw new Error(`${label}: the file type did not change`);
  done.push('saves on its own');
  // Removing a tag can be undone (P3.1, P5.2).
  await page.getByRole('button', { name: w.removeTag }).click();
  await page.locator('.standard-undo-bar').waitFor();
  if (await page.locator('.file-ai__tag', { hasText: w.tag }).count()) throw new Error(`${label}: the tag stayed`);
  await page.locator('.standard-undo-bar').getByRole('button', { name: w.undo }).click();
  await page.locator('.file-ai__tag', { hasText: w.tag }).waitFor();
  done.push('tag undo');
  // Adding a category.
  const card = page.locator('#file-ai-lists');
  await card.getByLabel(w.nameAr).first().fill('مخطط موقع');
  await card.getByRole('button', { name: w.addCategory, exact: true }).click();
  await card.locator('label.standard-tick', { hasText: 'مخطط موقع' }).waitFor();
  done.push('category added');
  // Reading stuck files again.
  await page.getByRole('button', { name: new RegExp(w.retry) }).click();
  await page.getByText(w.retried).waitFor();
  done.push('retry');
  // A refused save is put back with a plain banner (P5.3, W4).
  await open(page, origin, width, lang, 'save=fail');
  const pdf2 = page.getByRole('button', { name: w.pdf, exact: true });
  const was = await pdf2.getAttribute('aria-pressed');
  await pdf2.click();
  await page.getByText(w.notSaved).waitFor();
  if (await pdf2.getAttribute('aria-pressed') !== was) throw new Error(`${label}: a refused change was not put back`);
  // UI-S7-3: the failure is said inside the group that changed, with «إعادة المحاولة», not only at the page top.
  if (!await page.locator('#file-ai-run').getByText(w.notSaved).isVisible()) throw new Error(`${label}: the refused save is not said inside its group`);
  // Recheck: it is on screen (a phone scrolls it into view), not above the viewport.
  const box = await page.locator('#file-ai-run .file-ai__group-failure').boundingBox();
  const vh = await page.evaluate(() => window.innerHeight);
  if (!box || box.y < 0 || box.y + Math.min(box.height, 40) > vh) throw new Error(`${label}: the refused save is off screen (${box ? Math.round(box.y) : 'none'} of ${vh})`);
  done.push(`refused save: ${await checkBasics(page, `${label}-refused`, width)}`);
  // View only: disabled with the reason (W7).
  await open(page, origin, width, lang, 'access=view');
  await page.locator('h1').waitFor();
  if (!await page.getByRole('button', { name: w.pdf, exact: true }).isDisabled()) throw new Error(`${label}: view-only can change file types`);
  if (!await page.getByText(w.viewOnly).first().isVisible()) throw new Error(`${label}: no reason for the disabled controls`);
  if (await page.getByLabel(w.nameAr).count()) throw new Error(`${label}: view-only can add a category`);
  done.push(`view only: ${await checkBasics(page, `${label}-view`, width)}`);
  // Not in the plan, empty, and the page's own states.
  await open(page, origin, width, lang, 'plan=off&empty=1');
  await page.getByText(w.plan).waitFor();
  done.push(`not in plan + empty: ${await checkBasics(page, `${label}-empty`, width)}`);
  await open(page, origin, width, lang, 'state=failed');
  await page.getByText(w.failed).waitFor();
  await open(page, origin, width, lang, 'state=no-access');
  await page.getByText(w.noAccess).waitFor();
  await open(page, origin, width, lang, 'state=loading');
  await page.locator('[class*="standard-loading"]').first().waitFor({ timeout: 5000 });
  done.push('loading, failed, no-access');
  return done.join('; ');
}

const executablePath = browserExecutable();
if (!executablePath) { console.error('No Chromium-family browser found: set DESIGN_BROWSER_EXE'); process.exit(1); }
let child = null;
let browser = null;
try {
  const server = await startServer();
  child = server.child;
  browser = await chromium.launch({ executablePath, headless: true });
  const outside = [];
  for (const width of WIDTHS) {
    for (const lang of ['ar', 'en']) {
      const { context, page } = await openSteadyPage(browser, { viewport: { width, height: isPhone(width) ? 844 : 900 } });
      page.on('request', (request) => {
        const target = new URL(request.url());
        if (!['http:', 'https:'].includes(target.protocol)) return;
        if (target.origin !== server.origin || target.pathname.startsWith('/api/') || target.pathname.startsWith('/rest/')) outside.push(request.url());
      });
      try {
        console.log(`ok file-ai-${width}-${lang}: ${await flows(page, server.origin, width, lang)}`);
      } finally { await context.close(); }
    }
  }
  if (outside.length) throw new Error(`requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
  console.log('ok file-ai preview: no request to another origin, /api or /rest');
  console.log('File AI settings rendered checks passed.');
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  if (child) child.kill('SIGTERM');
}
