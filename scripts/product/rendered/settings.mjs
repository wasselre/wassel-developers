#!/usr/bin/env node
/*
 * Rendered check for the Settings home and the regrouped WhatsApp settings (owner, 17 Nov 2026) on sample data only.
 * Starts its own Vite on a free port bound to 127.0.0.1, opens settings-preview.html at 360, 390 and 1366 wide in
 * Arabic and English, and checks: at most one main button, tap sizes (44 on a phone, 40 on a computer), no sideways
 * scroll, contrast and text size, no cut-off text, no browser dropdown or date box, Latin digits, one h1; and the
 * flows: the home's seven groups with «متقدم» closed until opened, a side list on a computer only, rows that follow
 * each person's pages (two rows, none, only «متقدم»), WhatsApp in five tabs (at most three plus «المزيد» on a phone),
 * every old ?tab= id rewritten to its new tab and section (and «الخطوط» opening the page that holds it), sections that follow their own permission, and no
 * request to another origin, /api or /rest. Exits 1 on failure.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { freePort, openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const PREVIEW = '/settings-preview.html';
const SOURCE = '/src/dev/settingsPreview.tsx';
const WIDTHS = (process.env.SETTINGS_WIDTHS || '360,390,1366').split(',').map(Number);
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
  throw new Error('Vite did not serve the settings preview within 30 seconds');
}

async function checkBasics(page, label, width) {
  await settle(page, label);
  const main = await page.locator('button[data-tone="main"]:visible').count();
  if (main > 1) throw new Error(`${label}: one-main-button found ${main}`);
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
      if (!text || !el || !visible(el) || el.closest('script, style, noscript, .standard-visually-hidden, .standard-post__drawn [aria-hidden="true"]')) continue;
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
  const cut = await page.locator('.standard-button, .settings-std__name, .settings-std__side a, .standard-tabs__tab, h1, h2')
    .evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().width > 0 && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.trim().slice(0, 40)));
  if (cut.length) throw new Error(`${label}: cut-off text ${cut.slice(0, 5).join(' | ')}`);
  if (await page.locator('select, input[type="date"], input[type="datetime-local"], input[type="time"]').count()) throw new Error(`${label}: a browser dropdown or date box`);
  if (/[٠-٩۰-۹]/.test(await page.locator('body').textContent())) throw new Error(`${label}: Arabic-Indic digits on screen`);
  return `tap-size (${controls.length}), no-sideways-scroll (${overflow.page}/${overflow.viewport}), contrast (${contrast.checked})`;
}


const T = {
  ar: { groups: ['الشركة', 'الفريق والصلاحيات', 'واتساب والاتصال', 'الذكاء الاصطناعي والملفات', 'الموقع والتسويق', 'الباقة والفوترة', 'متقدم'],
    show: 'عرض', hide: 'إخفاء', more: 'المزيد', empty: 'لا', tabs: ['الخطوط', 'القوالب والوسوم', 'الرسائل الجماعية', 'المسارات الآلية', 'مساعد واتساب'], workflows: 'سير العمل' },
  en: { groups: ['Company', 'Team & access', 'WhatsApp and calling', 'AI and files', 'Website and marketing', 'Plan and billing', 'Advanced'],
    show: 'Show', hide: 'Hide', more: 'More', empty: '', tabs: ['Lines', 'Templates and tags', 'Broadcasts', 'Flows', 'WhatsApp assistant'], workflows: 'Workflows' },
};
const OLD = { numbers: ['lines', 'numbers'], 'add-line': ['lines', 'add-line'], official: ['lines', 'official'], alerts: ['lines', 'alerts'],
  templates: ['messages', 'templates'], tags: ['messages', 'tags'], broadcasts: ['broadcasts', null], flows: ['flows', null], ai: ['ai', null] };
const where = (page) => page.evaluate(() => window.__settingsLocation);
const h2s = (page) => page.locator('.settings-std__group h2').allTextContents();

async function flows(page, origin, width, lang) {
  const t = T[lang];
  const phone = isPhone(width);
  const label = `settings-${width}-${lang}`;
  const done = [];

  await open(page, origin, width, lang);
  done.push(await checkBasics(page, `${label}-home`, width));
  if (await page.locator('h1').count() !== 1) throw new Error(`${label}: the home has ${await page.locator('h1').count()} h1`);
  const groups = await h2s(page);
  if (JSON.stringify(groups) !== JSON.stringify(t.groups)) throw new Error(`${label}: home groups ${JSON.stringify(groups)}`);
  if (await page.locator('.settings-std__side').count() !== (phone ? 0 : 1)) throw new Error(`${label}: the side list of groups is ${phone ? 'shown on a phone' : 'missing on a computer'}`);
  // «متقدم» stays closed behind «عرض N» when it holds more than two rows; with two or fewer it is simply open (UI-06).
  if (await page.locator('#settings-advanced button[aria-expanded]').count()) {
    if (await page.locator('#settings-advanced-rows').count()) throw new Error(`${label}: «متقدم» is open before it is asked for`);
    await page.locator('#settings-advanced button[aria-expanded="false"]').click();
    await page.locator('#settings-advanced-rows').waitFor();
    if (await page.locator('#settings-advanced-rows a').count() <= 2) throw new Error(`${label}: «متقدم» hides two rows or fewer behind a toggle`);
    done.push(await checkBasics(page, `${label}-home-advanced`, width));
    await page.locator('#settings-advanced button[aria-expanded="true"]').click();
    if (await page.locator('#settings-advanced-rows').count()) throw new Error(`${label}: «متقدم» did not close`);
  } else if ((await page.locator('#settings-advanced-rows a').count()) > 2) {
    throw new Error(`${label}: «متقدم» is open with more than two rows and no toggle`);
  }
  const descs = await page.locator('.settings-std__row').evaluateAll((rows) => rows.filter((r) => !r.querySelector('.settings-std__desc')?.textContent?.trim()).length);
  if (descs) throw new Error(`${label}: ${descs} rows without their one line (L7.2)`);
  done.push('home: seven groups, advanced closed until opened');

  await open(page, origin, width, lang, 'access=limited');
  const limited = await page.locator('.settings-std__row').count();
  if (limited !== 2) throw new Error(`${label}: a person with two pages sees ${limited} rows`);
  await open(page, origin, width, lang, 'access=none');
  if (await page.locator('.settings-std__group').count() || !(await page.locator('.standard-state--empty').count())) throw new Error(`${label}: nothing to open does not show the empty state`);
  await open(page, origin, width, lang, 'access=advanced');
  if (!(await page.locator('#settings-advanced-rows a').count()) || await page.locator('#settings-advanced button').count()) throw new Error(`${label}: only «متقدم» should open by itself`);
  done.push('rows follow pages');

  await open(page, origin, width, lang, 'screen=whatsapp');
  done.push(await checkBasics(page, `${label}-whatsapp`, width));
  const visibleTabs = await page.locator('.standard-tabs__list [role="tab"]').allTextContents();
  const moreButton = await page.locator('.standard-tabs__more').count();
  if (phone) {
    if (visibleTabs.length > 3 || !moreButton) throw new Error(`${label}: phone tabs ${JSON.stringify(visibleTabs)}, more ${moreButton}`);
  } else if (JSON.stringify(visibleTabs.map((s) => s.trim())) !== JSON.stringify(t.tabs) || moreButton) {
    throw new Error(`${label}: computer tabs ${JSON.stringify(visibleTabs)}`);
  }
  // «الخطوط» is two pages behind one switch (12 Dec 2026): the Wassel line (lines, ordering, alerts) and the official line
  // (lines, connecting one, sign-up readiness); no side list of sections.
  const linesPage = async (key, ids) => {
    const tab = page.locator(`#wa-lines-view-tab-${key}`);
    if (!(await tab.count())) throw new Error(`${label}: the «الخطوط» switch has no ${key} page`);
    if (await tab.getAttribute('aria-selected') !== 'true') { await tab.click(); await page.locator(`#wa-lines-view-tab-${key}[aria-selected="true"]`).waitFor(); }
    const shown = await page.locator('.settings-std__section').evaluateAll((els) => els.map((e) => e.id.replace('settings-section-', '')));
    if (JSON.stringify(shown) !== JSON.stringify(ids)) throw new Error(`${label}: «الخطوط» ${key} page holds ${JSON.stringify(shown)}`);
    if (await page.locator('.settings-std__side').count()) throw new Error(`${label}: «الخطوط» still draws a side list of sections`);
  };
  await linesPage('wassel', ['numbers', 'add-line', 'alerts']);
  await linesPage('official', ['official', 'add-official']);
  if (!(await where(page)).includes('view=official')) throw new Error(`${label}: the chosen «الخطوط» page is not in the address`);
  done.push(await checkBasics(page, `${label}-whatsapp-official`, width));
  await linesPage('wassel', ['numbers', 'add-line', 'alerts']);
  for (const [old, [tab, section]] of Object.entries(OLD)) {
    await open(page, origin, width, lang, `screen=whatsapp&tab=${old}`);
    const at = await where(page);
    const want = `/settings/whatsapp?tab=${tab}${section ? `&section=${section}` : ''}`;
    if (at !== want) throw new Error(`${label}: ?tab=${old} landed on ${at}, expected ${want}`);
    if (section && !(await page.locator(`#settings-section-${section}`).count())) throw new Error(`${label}: ?tab=${old} lost its section`);
  }
  done.push('old links');
  await open(page, origin, width, lang, 'screen=whatsapp&wa=sales');
  if (await page.locator('[data-panel="numbers"], [data-panel="alerts"]').count()) throw new Error(`${label}: line sections shown without their keys`);
  if (!(await page.locator('[data-panel="templates"]').count())) throw new Error(`${label}: the first tab for a sales manager is not templates and tags`);
  await open(page, origin, width, lang, 'screen=whatsapp&wa=alerts&tab=numbers');
  if (await page.locator('[role="tab"]').count() || await page.locator('.settings-std__section').count() !== 1 || !(await page.locator('[data-panel="alerts"]').count())) {
    throw new Error(`${label}: a person with line alerts only should see that one section and no tab row`);
  }
  done.push('sections follow their keys');

  // Team & access → Workspaces: a list, and one page per workspace in the address with one tab row of short labels.
  await open(page, origin, width, lang, 'screen=team');
  await page.locator('#settings-workspaces-title').waitFor();
  const rows = page.locator('.settings-std__row');
  if (await rows.count() !== 3) throw new Error(`${label}: the workspace list does not list three workspaces`);
  await rows.first().click();
  await page.waitForFunction(() => /workspace=sales/.test(window.__settingsLocation));
  await page.locator('.standard-tabs').waitFor();
  if (await page.locator('.standard-tabs').count() !== 1) throw new Error(`${label}: a workspace page draws ${await page.locator('.standard-tabs').count()} tab rows`);
  const groupsFor = async () => ({ shown: await page.locator('.standard-tabs__list [role="tab"]').count(), more: await page.locator('.standard-tabs__more').count() });
  const sales = await groupsFor();
  if (phone ? sales.shown > 3 || !sales.more : sales.shown !== 5 || sales.more) throw new Error(`${label}: Sales groups ${JSON.stringify(sales)}`);
  const cutTabs = await page.locator('.standard-tabs__tab').evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().width > 0 && (e.scrollWidth > e.clientWidth + 1 || /…/.test(e.textContent))).map((e) => e.textContent.trim()));
  if (cutTabs.length) throw new Error(`${label}: group labels cut off ${cutTabs.join(' | ')}`);
  if (phone && !(await page.getByRole('tab', { name: lang === 'ar' ? 'الأعضاء' : 'Members', exact: true }).count())) throw new Error(`${label}: phone group labels are not the short ones`);
  const overflow = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth);
  if (overflow > 0) throw new Error(`${label}: workspace settings scroll sideways by ${overflow}`);
  await open(page, origin, width, lang, 'screen=team&workspace=technical&group=general');
  await page.locator('.standard-tabs').waitFor();
  const technical = await groupsFor();
  if (phone ? technical.shown > 3 : technical.shown !== 3 || technical.more) throw new Error(`${label}: Technical groups ${JSON.stringify(technical)}`);
  const link = page.locator('a[href="/settings/whatsapp?tab=lines&section=alerts"]');
  await link.waitFor();
  if (!(await where(page)).includes('group=general')) throw new Error(`${label}: the shared address lost its group`);
  if (await page.getByText(lang === 'ar' ? 'من يُبلَّغ عند انقطاع خط واتساب' : 'Who is told when a WhatsApp line drops').count()) throw new Error(`${label}: line alerts drawn twice`);
  // The sections' own forms are older screens with their own follow-ups; this checks the frame around them.
  const frame = await page.locator('.standard-tabs__list [role="tab"], .standard-tabs__more, .settings-std__link, .settings-std__side a, .standard-page-top a, .settings-std > a')
    .evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().width > 0 && !e.closest('.standard-page-top__breadcrumb')).map((e) => ({ t: e.textContent.trim().slice(0, 30), w: e.getBoundingClientRect().width, h: e.getBoundingClientRect().height })));
  const small = frame.filter((c) => c.h < (phone ? 44 : 40) || (phone && c.w < 44));
  if (small.length) throw new Error(`${label}: workspace frame tap-size ${JSON.stringify(small.slice(0, 4))}`);
  const mains = await page.locator('button[data-tone="main"]:visible, .bg-copper:visible').count();
  if (mains > 1) throw new Error(`${label}: «عام» shows ${mains} main buttons`);
  done.push(`team frame tap-size (${frame.length})`);
  done.push('workspace groups, one home for line alerts');
  return done.join('; ');
}

async function open(page, origin, width, lang, query = '') {
  await page.setViewportSize({ width, height: isPhone(width) ? 844 : 900 });
  const q = new URLSearchParams(query);
  if (lang === 'en') q.set('lang', 'en');
  await page.goto(`${origin}${PREVIEW}${q.size ? `?${q}` : ''}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await page.locator('.settings-std').first().waitFor();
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
        console.log(`ok settings-${width}-${lang}: ${await flows(page, server.origin, width, lang)}`);
      } finally { await context.close(); }
    }
  }
  if (outside.length) throw new Error(`requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
  console.log('ok settings preview: no request to another origin, /api or /rest');
  console.log('Settings rendered checks passed.');
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  if (child) child.kill('SIGTERM');
}
