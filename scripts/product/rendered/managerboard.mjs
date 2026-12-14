#!/usr/bin/env node
/*
 * Rendered check of the Sales manager board («لوحة المدير») on the design standard (SPEC L3), on sample data.
 * Starts its own Vite on a free 127.0.0.1 port, opens design-standard-managerboard-preview.html at 390×844 and
 * 1366×900 in Arabic and English, and checks one main button, tap sizes, no sideways scroll, contrast, no cut-off
 * text, no request to another origin, /api or /rest, the five states and the board's key flows. Exits 1 on failure.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const previewPath = '/design-standard-managerboard-preview.html';
// MANAGERBOARD_PHONE_WIDTH tries a narrower phone (e.g. 360); MANAGERBOARD_FALLBACK_FONT=1 forces a wide fallback
// font, as on CI machines without Tajawal, so a tab that moves under «المزيد» is still reached (CI fix after b4200077).
const PHONE_WIDTH = Number(process.env.MANAGERBOARD_PHONE_WIDTH || process.env.DESIGN_PHONE_WIDTH || 390);
const SIZES = [[PHONE_WIDTH, 844], [1366, 900]];
const FALLBACK_FONT_CSS = "* { font-family: 'DejaVu Sans', Verdana, sans-serif !important; letter-spacing: 0.5px }";
const isPhone = (width) => width < 768;
const WORDS = {
  ar: { owner: 'المسؤول', overdue: 'مهام تأخرت عن الحد', deals: 'الصفقات', performance: 'كيف تسير المبيعات', alarms: 'التنبيهات', exception: 'استثناء', refresh: 'تحديث', back: 'رجوع إلى لوحة المدير', open: 'فتح', views: 'عروض اللوحة', person: 'فهد · نموذج', other: 'هند · نموذج', all: 'كل الموظفين', rule: 'احكم', byPerson: 'حسب الموظف', pipeline: 'مسار البيع، بعملاء فريدين', everyone: 'كل من في نطاقي', nothing: 'لا شيء يحتاجك الآن', settings: 'القواعد والأهداف', grant: 'يمنحك الوصول مدير مساحة العمل من إعدادات الأدوار', retry: 'إعادة المحاولة', choose: 'اختر السبب', tick: 'توقّف الفحص الدوري للمكالمات والردود والخطوات التالية', general: 'تعذّر على جزء من النظام إكمال عمله', reply: 'افتح العميل ورد عليه بنفسك', openClient: 'افتح العميل', channel: 'لا يعمل، فلا تصل المكالمات أو الرسائل الجديدة', reconnect: 'اطلب ممن يدير ربط الشركة إعادة توصيله' },
  en: { owner: 'Owner', overdue: 'Tasks overdue past the line', deals: 'Deals', performance: 'How sales is going', alarms: 'Alarms', exception: 'Exception', refresh: 'Refresh', back: 'Back to the manager board', open: 'Open', views: 'Board views', person: 'Fahad · sample', other: 'Hind · sample', all: 'All salespeople', rule: 'Rule', byPerson: 'By salesperson', pipeline: 'Pipeline, in unique clients', everyone: 'Everyone in my view', nothing: 'Nothing needs you', settings: 'Rules and targets', grant: 'The workspace manager gives access in the roles settings', retry: 'Try again', choose: 'Choose a reason', tick: 'The regular check of calls, replies and next steps stopped partway', general: 'Part of the system could not finish its work', reply: 'Open the client and reply to them yourself', openClient: 'Open the client', channel: 'It is not working, so new calls or messages are not reaching the app', reconnect: "Ask whoever manages the company's connections to reconnect it" },
};

function browserExecutable() {
  const configured = process.env.DESIGN_BROWSER_EXE || process.env.REVIEW_BROWSER_EXE;
  if (configured) return configured;
  return [chromium.executablePath(), '/Applications/Chromium.app/Contents/MacOS/Chromium', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge', '/usr/bin/google-chrome']
    .find((candidate) => candidate && existsSync(candidate)) || null;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

async function startServer() {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    { cwd: root, stdio: 'ignore', env: { ...process.env, FORCE_COLOR: '0' } });
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Vite exited with code ${child.exitCode}`);
    try {
      const response = await fetch(`${origin}${previewPath}`, { signal: AbortSignal.timeout(1500) });
      if (response.ok && (await response.text()).includes('/src/dev/screens/managerboard/preview.tsx')) return { child, origin };
    } catch { /* not up yet */ }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  child.kill('SIGTERM');
  throw new Error('Vite did not serve the manager board preview within 30 seconds');
}

/** One main button, tap sizes, no sideways scroll, contrast and no cut-off text, as the shared rendered check does, once nothing moves. */
async function checkBasics(page, label, width, expectedMain) {
  await settle(page, label);
  const mainCount = await page.locator('button[data-tone="main"]:visible').count();
  if (mainCount !== expectedMain) throw new Error(`${label}: one-main-button found ${mainCount}, expected ${expectedMain}`);
  const controls = await page.locator('button, a[href]').evaluateAll((elements) => elements.flatMap((element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    if (style.display === 'none' || style.visibility === 'hidden' || rect.width === 0 || rect.height === 0) return [];
    return [{ label: element.getAttribute('aria-label') || element.textContent?.trim() || element.tagName, width: rect.width, height: rect.height }];
  }));
  const small = controls.filter((c) => c.width < (isPhone(width) ? 44 : 0) || c.height < (isPhone(width) ? 44 : 40));
  if (small.length) throw new Error(`${label}: tap-size ${small.slice(0, 6).map((c) => `${c.label.slice(0, 30)} ${Math.round(c.width)}x${Math.round(c.height)}`).join(', ')}`);
  const overflow = await page.evaluate(() => ({ page: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), viewport: window.innerWidth }));
  if (overflow.page > overflow.viewport) throw new Error(`${label}: no-sideways-scroll scrollWidth ${overflow.page} exceeds ${overflow.viewport}`);
  const contrast = await page.evaluate(() => {
    const parse = (value) => { const n = value.match(/[\d.]+/g)?.map(Number) || []; return { r: n[0] || 0, g: n[1] || 0, b: n[2] || 0, a: n.length > 3 ? n[3] : 1 }; };
    const over = (f, b) => ({ r: f.r * f.a + b.r * (1 - f.a), g: f.g * f.a + b.g * (1 - f.a), b: f.b * f.a + b.b * (1 - f.a), a: 1 });
    const lum = ({ r, g, b }) => { const c = (v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b); };
    const visible = (el) => { for (let c = el; c; c = c.parentElement) { const s = getComputedStyle(c); if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false; } return true; };
    const background = (el) => { const layers = []; for (let c = el; c; c = c.parentElement) layers.push(parse(getComputedStyle(c).backgroundColor)); let bg = { r: 255, g: 255, b: 255, a: 1 }; for (const l of layers.reverse()) if (l.a > 0) bg = over(l, bg); return bg; };
    const failures = []; let checked = 0;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.nodeValue?.trim(); const el = node.parentElement;
      if (!text || !el || !visible(el) || el.closest('script, style, noscript')) continue;
      const range = document.createRange(); range.selectNodeContents(node); const rect = range.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const style = getComputedStyle(el); let opacity = 1; for (let c = el; c; c = c.parentElement) opacity *= Number(getComputedStyle(c).opacity);
      const bg = background(el); const fg = parse(style.color); fg.a *= opacity;
      const a = lum(over(fg, bg)); const b = lum(bg); const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      const size = parseFloat(style.fontSize); const weight = Number(style.fontWeight) || 400;
      const required = size >= 24 || (size >= 18.66 && weight >= 700) ? 3 : 4.5; checked += 1;
      if (ratio + 0.001 < required) failures.push({ text: text.slice(0, 40), ratio: ratio.toFixed(2), required });
    }
    return { checked, failures };
  });
  if (contrast.failures.length) throw new Error(`${label}: contrast ${JSON.stringify(contrast.failures.slice(0, 5))}`);
  const cut = await page.locator('.board__counter, .board__item-title, .board__figure, .board__cell, .board__person, .standard-button, .standard-filter-chip').evaluateAll((elements) => elements
    .filter((el) => el.getBoundingClientRect().width > 0 && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== 'auto')
    .map((el) => el.textContent.trim().slice(0, 40)));
  if (cut.length) throw new Error(`${label}: text is cut off: ${[...new Set(cut)].slice(0, 5).join('; ')}`);
  const tiny = await page.locator('.board *').evaluateAll((elements) => elements.filter((el) => el.childNodes.length && [...el.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim())
    && el.getBoundingClientRect().width > 0 && parseFloat(getComputedStyle(el).fontSize) < 13).map((el) => el.textContent.trim().slice(0, 30)));
  if (tiny.length) throw new Error(`${label}: text under 13 px: ${tiny.slice(0, 5).join('; ')}`);
  const indic = await page.evaluate(() => /[٠-٩۰-۹]/.test(document.querySelector('.board')?.textContent ?? ''));
  if (indic) throw new Error(`${label}: Arabic-Indic digits on screen`);
  return { controls: controls.length, overflow, checked: contrast.checked };
}

/** MB-BW-1: the counters and the section's count add up to the items the list shows. */
async function checkCountsAgree(page, label, attention) {
  const counters = await page.locator('.board__counter-number').allTextContents();
  const sum = counters.reduce((total, value) => total + Number(value), 0);
  const items = await attention.count();
  const meta = Number((await page.locator('section[aria-label] .board__section-head .board__meta').first().textContent().catch(() => '0')).replace(/\D/g, '') || 0);
  if (sum !== items || (items && meta !== items)) throw new Error(`${label}: counters add to ${sum}, the count says ${meta}, the list shows ${items}`);
  return items;
}

/**
 * Opens a board view by its tab, wherever the tab is: in the tab row, or under «المزيد» when the phone has no room
 * for it (P6.1). The tab is pressed either way, so the check still goes through the person's own path.
 */
async function openTab(page, lang, name) {
  const views = WORDS[lang].views;
  const row = page.locator(`.standard-tabs__list[aria-label="${views}"]`).getByRole('tab', { name: new RegExp(name) });
  if (await row.count() && await row.first().isVisible()) {
    await row.first().click();
    return;
  }
  const more = page.locator('.standard-tabs__more');
  if (!await more.count()) throw new Error(`the tab «${name}» is neither in the tab row nor under «المزيد»`);
  await more.click();
  const sheet = page.getByRole('dialog');
  await sheet.waitFor({ state: 'visible' });
  await sheet.getByRole('tab', { name: new RegExp(name) }).click();
  await sheet.waitFor({ state: 'detached' });
}

/** The chosen view's tab; the standard tabs always keep the chosen one in the tab row (P6.1). */
async function tabSelected(page, lang, name) {
  const row = page.locator(`.standard-tabs__list[aria-label="${WORDS[lang].views}"]`).getByRole('tab', { name: new RegExp(name) });
  return await row.count() > 0 && await row.first().isVisible() && await row.first().getAttribute('aria-selected') === 'true';
}

async function open(page, origin, width, height, query) {
  await page.setViewportSize({ width, height });
  await page.goto(`${origin}${previewPath}${query}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
}

async function checkReady(page, origin, width, height, lang) {
  const w = WORDS[lang];
  const phone = isPhone(width);
  const label = `managerboard-${width}-${lang}-manager`;
  await open(page, origin, width, height, `?role=manager${lang === 'en' ? '&lang=en' : ''}`);
  await page.locator('.board__counter').first().waitFor({ state: 'visible' });
  await page.locator('.board__items .board__item').first().waitFor({ state: 'visible' });
  if (await page.locator('h1').count() !== 1) throw new Error(`${label}: expected one h1`);
  if (await page.locator('select, input[type="date"], input[type="datetime-local"]').count()) throw new Error(`${label}: a browser dropdown or date box is on the screen`);
  if (await page.locator('.board').first().getAttribute('dir') !== (lang === 'ar' ? 'rtl' : 'ltr')) throw new Error(`${label}: wrong direction`);
  // L3.1: counters first (right after the title), at most four, red only for late.
  const counters = page.locator('.board__counter');
  if (await counters.count() > 4) throw new Error(`${label}: more than four counters`);
  const order = await page.evaluate(() => ['.standard-page-top h1', '.board__counters', '.board__items', '.standard-tabs']
    .map((s) => document.querySelector(s)?.getBoundingClientRect().top ?? -1));
  if (order.some((top) => top < 0) || order.some((top, i) => i > 0 && top < order[i - 1])) throw new Error(`${label}: L3 order is wrong: ${order.join(', ')}`);
  const red = await counters.evaluateAll((els) => els.map((el) => ({ late: el.classList.contains('board__counter--late'), color: getComputedStyle(el.querySelector('.board__counter-number')).color, text: el.textContent })));
  if (red.some((c) => !c.late && c.color === 'rgb(142, 47, 34)')) throw new Error(`${label}: a counter that is not late is red`);
  if (!red.some((c) => c.late)) throw new Error(`${label}: the late counters are not red`);
  // L3.2: late first, with a red edge and lateness in words.
  const attention = page.locator('section[aria-label="' + (lang === 'ar' ? 'ما يحتاجك الآن' : 'What needs you now') + '"] .board__items > .board__item');
  const firstClass = await attention.first().getAttribute('class');
  if (!firstClass.includes('board__item--late')) throw new Error(`${label}: the first item is not late`);
  if (!/(متأخرة|late)/.test(await attention.first().textContent())) throw new Error(`${label}: the first late item does not say how late`);
  const flags = await attention.evaluateAll((els) => els.map((el) => el.classList.contains('board__item--late')));
  if (flags.indexOf(false) !== -1 && flags.slice(flags.indexOf(false)).includes(true)) throw new Error(`${label}: a late item comes after one that is not late`);
  // MB-UI-1: a late alarm's chip is in the late colours, whatever its urgency.
  const lateTones = await attention.evaluateAll((els) => els.filter((el) => el.classList.contains('board__item--late')).map((el) => el.querySelector('.standard-status-chip')?.getAttribute('data-tone')));
  if (lateTones.some((tone) => tone !== 'danger')) throw new Error(`${label}: a late item's chip is not in the late colours: ${lateTones.join(', ')}`);
  // L3.4: every item with an owner shows it (connection faults have none).
  const owners = await attention.evaluateAll((els, word) => els.filter((el) => !el.querySelector('.lucide-unplug')).map((el) => el.textContent.includes(word)), w.owner);
  if (owners.includes(false)) throw new Error(`${label}: an item does not show who owns it`);

  // UI-SI-07: system alerts say in plain words what went wrong and what to do; no alert code reaches the screen.
  const attentionText = await page.locator('section[aria-label="' + (lang === 'ar' ? 'ما يحتاجك الآن' : 'What needs you now') + '"]').textContent();
  if (!attentionText.includes(w.tick) || !attentionText.includes(w.general)) throw new Error(`${label}: a system alert is not in plain words`);
  const codes = (await page.locator('.board').first().textContent()).match(/\b[a-z]+(?:_[a-z]+)+\b/g);
  if (codes) throw new Error(`${label}: a code shows on the board: ${[...new Set(codes)].slice(0, 3).join(', ')}`);
  // BW-FS-4: a kind's own next step with the record to open, and a connection fault in words, without the server's text.
  if (!attentionText.includes(w.reply)) throw new Error(`${label}: the handover alert has no next step of its own`);
  if (!attentionText.includes(w.channel) || !attentionText.includes(w.reconnect)) throw new Error(`${label}: the connection fault is not in plain words`);
  if (attentionText.includes('session stopped')) throw new Error(`${label}: the connection's raw error shows to someone who does not manage connections`);

  const basics = await checkBasics(page, label, width, 1);

  // Counter filters the list to its kind.
  await page.getByRole('button', { name: new RegExp(w.overdue) }).first().click();
  if (await page.getByRole('button', { name: new RegExp(w.overdue) }).first().getAttribute('aria-pressed') !== 'true') throw new Error(`${label}: the counter is not pressed`);
  if (await attention.count() !== 1) throw new Error(`${label}: the overdue counter shows ${await attention.count()} items, expected 1`);
  await page.getByRole('button', { name: new RegExp(w.overdue) }).first().click();

  if (phone) {
    // L3.2: person chips filter the one list.
    if (!await page.locator('.board__people').count()) throw new Error(`${label}: no person chips`);
    if (await page.locator('.board__grid').count()) throw new Error(`${label}: a phone shows the grid table`);
    await page.locator('.board__people').getByRole('button', { name: w.person, exact: true }).click();
    await page.waitForTimeout(300);
    const people = await attention.evaluateAll((els, who) => els.filter((el) => !el.querySelector('.lucide-unplug')).map((el) => el.textContent.includes(who)), w.person);
    if (!people.length || people.includes(false)) throw new Error(`${label}: the person chip did not filter the list`);
    await page.locator('.board__people').getByRole('button', { name: w.person, exact: true }).click();
    await checkCountsAgree(page, `${label}-everyone`, attention);
    await page.locator('.board__people').getByRole('button', { name: w.other, exact: true }).click();
    await page.waitForTimeout(300);
    await checkCountsAgree(page, `${label}-${w.other}`, attention);
    if (!/(للجميع|for everyone)/.test(await page.locator('.board__counters').textContent())) throw new Error(`${label}: faults are not said to be for everyone`);
    await page.locator('.board__people').getByRole('button', { name: w.everyone, exact: true }).click();
    await page.locator('.board__figure').first().waitFor({ state: 'visible' });
    // MB-BW-3: the figures come first and «حسب الموظف» last, with only the people late on service until «كل الموظفين».
    const pipelineTop = (await page.getByRole('heading', { name: w.pipeline }).boundingBox()).y;
    const peopleTop = (await page.getByRole('heading', { name: w.byPerson }).boundingBox()).y;
    if (pipelineTop > peopleTop) throw new Error(`${label}: the people come before the pipeline`);
    const shown = await page.locator('.board__metrics').count();
    const allButton = page.getByRole('button', { name: new RegExp(`^${w.all} \\(17\\)$`) });
    if (!shown || shown >= 17 || !await allButton.count()) throw new Error(`${label}: the phone does not trim the people to those late (${shown})`);
    await allButton.click();
    if (await page.locator('.board__metrics').count() !== 17) throw new Error(`${label}: «${w.all}» did not show everyone`);
    // A metric opens its list as a sheet with owners.
    await page.locator('.board__metrics .board__cell').first().click();
    const sheet = page.getByRole('dialog');
    await sheet.waitFor({ state: 'visible' });
    await sheet.locator('.board__item').first().waitFor({ state: 'visible' });
    if (!(await sheet.locator('.board__item').first().textContent()).includes(w.owner)) throw new Error(`${label}: a listed client has no owner`);
    await checkBasics(page, `${label}-sheet`, width, 1);
    await page.keyboard.press('Escape');
    await sheet.waitFor({ state: 'detached' });
  } else {
    await checkCountsAgree(page, `${label}-everyone`, attention);
    // L3.3: the person × stage grid, after the figures; a cell lists its items beside the grid, not in a pop-up.
    const pipelineTop = (await page.getByRole('heading', { name: w.pipeline }).boundingBox()).y;
    const gridTop = (await page.locator('.board__grid').boundingBox()).y;
    if (pipelineTop > gridTop) throw new Error(`${label}: the grid comes before the pipeline`);
    await page.locator('.board__grid').scrollIntoViewIfNeeded();
    const cell = page.locator('.board__grid tbody .board__cell').first();
    await cell.click();
    if (await cell.getAttribute('aria-pressed') !== 'true') throw new Error(`${label}: the chosen cell is not marked`);
    const panel = page.locator('aside.board__panel');
    await panel.locator('.board__item').first().waitFor({ state: 'visible' });
    if (await page.getByRole('dialog').count()) throw new Error(`${label}: the cell opened a pop-up instead of the panel`);
    const gridBox = await page.locator('.board__grid-scroll').boundingBox();
    const panelBox = await panel.boundingBox();
    const beside = lang === 'ar' ? panelBox.x + panelBox.width <= gridBox.x + 1 : panelBox.x >= gridBox.x + gridBox.width - 1;
    if (!beside) throw new Error(`${label}: the panel is not beside the grid`);
    if (!(await panel.locator('.board__item').first().textContent()).includes(w.owner)) throw new Error(`${label}: a listed client has no owner`);
    await checkBasics(page, `${label}-panel`, width, 1);
    if (!await page.getByRole('button', { name: w.settings }).count()) throw new Error(`${label}: the manager has no rules and targets`);
  }

  // F5: open an item, back returns to the board with the view kept.
  await openTab(page, lang, w.alarms);
  await page.waitForFunction(() => new URLSearchParams(window.location.search).get('view') === 'alarms');
  await page.locator('section[aria-label="' + w.alarms + '"] .board__item').first().waitFor({ state: 'visible' });
  // The exception dialog: reasons as buttons, the standard date picker, the save's reason when it cannot save yet.
  await page.locator('section[aria-label="' + w.alarms + '"]').getByRole('button', { name: w.exception, exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor({ state: 'visible' });
  if (!await dialog.getByRole('radio').count() || !await dialog.locator('.standard-date-picker').count()) throw new Error(`${label}: the exception dialog lost its reason or date`);
  if (!(await dialog.textContent()).includes(w.choose)) throw new Error(`${label}: the disabled save has no reason`);
  // The main-button counts below read visibility, so they too wait until the dialog has finished opening.
  await settle(page, `${label}-dialog`);
  // P1.2: the pop-up has its own one main button; the page behind keeps at most its one.
  const inside = await dialog.locator('button[data-tone="main"]:visible').count();
  const total = await page.locator('button[data-tone="main"]:visible').count();
  if (inside !== 1 || total - inside > 1) throw new Error(`${label}: the dialog has ${inside} main buttons and the page behind ${total - inside}`);
  await checkBasics(page, `${label}-dialog`, width, total);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  // MB-UI-6: the ruling pop-up names the alarm and client and shows the dispute above the note.
  await page.locator('section[aria-label="' + (lang === 'ar' ? 'ما يحتاجك الآن' : 'What needs you now') + '"] .board__item').filter({ hasText: /نموذج 6/ }).first().getByRole('button', { name: w.rule, exact: true }).click();
  const ruling = page.getByRole('dialog');
  await ruling.waitFor({ state: 'visible' });
  const rulingText = await ruling.textContent();
  if (!rulingText.includes('عميل نموذج 6') || !rulingText.includes('البنك طلب أسبوعاً إضافياً')) throw new Error(`${label}: the ruling pop-up does not show the alarm and the dispute`);
  await page.keyboard.press('Escape');
  await ruling.waitFor({ state: 'detached' });
  // The overdue task's alarm opens the task page.
  await page.locator('section[aria-label="' + w.alarms + '"] .board__item').filter({ hasText: /نموذج 3|sample 3|نموذج 3/ }).first().getByRole('button', { name: w.open, exact: true }).click();
  await page.locator('#destination-title').waitFor({ state: 'visible' });
  await page.getByRole('button', { name: w.back, exact: true }).click();
  await page.locator('.board__counter').first().waitFor({ state: 'visible' });
  if (!await tabSelected(page, lang, w.alarms)) throw new Error(`${label}: back lost the alarms view`);
  console.log(`ok ${label}: L3 order, ${await counters.count()} counters (red only late), late first with owners, counter filter, ${phone ? 'person chips with matching counts, figures before the people, late people then «all», and the sheet' : 'matching counts, figures before the grid, grid cell lists beside it'}, exception and ruling pop-ups, back keeps the view, one-main-button, tap-size (${basics.controls}), no-sideways-scroll (${basics.overflow.page}/${basics.overflow.viewport}), contrast (${basics.checked} text nodes)`);
}

/**
 * UI-SI-06: in the app's room (?frame=app, 972 px at 1366) the person × stage grid has the whole width while nothing
 * is chosen, so it does not scroll; a chosen cell opens its list beside it.
 */
/** BW-FS-4: an alert's «افتح العميل» opens the client its detail names. */
async function checkAlertLink(page, origin, lang) {
  const w = WORDS[lang];
  const label = `managerboard-alert-link-${lang}`;
  await open(page, origin, 1366, 900, `?role=manager${lang === 'en' ? '&lang=en' : ''}`);
  const item = page.locator('.board__item').filter({ hasText: w.reply });
  await item.first().waitFor({ state: 'visible' });
  await item.first().getByRole('button', { name: w.openClient, exact: true }).click();
  await page.waitForFunction(() => window.location.pathname.endsWith('/model/clients/00000000-0000-4000-8000-000000000911'));
  console.log(`ok ${label}: the handover alert's «${w.openClient}» opens the client it names`);
}

async function checkGridRoom(page, origin, lang) {
  const w = WORDS[lang];
  const label = `managerboard-grid-app-1366-${lang}`;
  await open(page, origin, 1366, 900, `?role=manager&frame=app${lang === 'en' ? '&lang=en' : ''}`);
  await page.locator('.board__grid').waitFor({ state: 'visible' });
  await settle(page, label);
  if (await page.locator('aside.board__panel').count()) throw new Error(`${label}: an empty side panel takes room before anything is chosen`);
  const room = await page.evaluate(() => {
    const grid = document.querySelector('.board__grid-scroll');
    const main = document.querySelector('.board-preview__main');
    const style = getComputedStyle(main);
    return { scroll: grid.scrollWidth, width: grid.clientWidth, content: main.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) };
  });
  if (room.content > 980) throw new Error(`${label}: the preview did not give the board the app's room (${room.content} px)`);
  if (room.width < room.content - 2) throw new Error(`${label}: the grid gets ${room.width} of ${room.content} px`);
  if (room.scroll > room.width + 1) throw new Error(`${label}: the grid scrolls sideways (${room.scroll}/${room.width})`);
  await page.locator('.board__grid tbody .board__cell').first().click();
  const panel = page.locator('aside.board__panel');
  await panel.locator('.board__item').first().waitFor({ state: 'visible' });
  await settle(page, `${label}-panel`);
  if (!(await panel.locator('.board__item').first().textContent()).includes(w.owner)) throw new Error(`${label}: a listed client has no owner`);
  await checkBasics(page, `${label}-panel`, 1366, 1);
  console.log(`ok ${label}: the grid has the whole ${room.content} px (${room.scroll}/${room.width}, no sideways scroll) with no empty panel, and a cell opens its list beside it`);
}

/**
 * A board with 349 items (?many=1): ten of each group first, every item in the counts, 20 more at a press with the focus on
 * the first new one, the same after a refresh and after opening an item and coming back, and a counter reaches its whole kind.
 */
async function checkLongLists(page, origin, width, height, lang) {
  const label = `managerboard-${width}-${lang}-long-lists`;
  await open(page, origin, width, height, `?role=manager&many=1${lang === 'en' ? '&lang=en' : ''}`);
  const group = page.locator('[data-board-group="overdue"]'), rows = group.locator('.board__item'), more = group.getByRole('button', { name: lang === 'ar' ? /عرض المزيد/ : /Show more/ });
  await rows.first().waitFor({ state: 'visible' });
  const says = async (count, wanted) => { if (count !== wanted) throw new Error(`${label}: ${count}, expected ${wanted}`); };
  const names = () => rows.locator('.board__item-title').allTextContents();
  const counters = (await page.locator('.board__counter-number').allTextContents()).map(Number), total = counters.reduce((a, b) => a + b, 0);
  const heads = (await page.locator('[data-board-group] > .board__panel-kicker bdi').allTextContents()).map(Number);
  await says(heads.reduce((a, b) => a + b, 0), total); await says(heads.join(), counters.join()); await says(await rows.count(), 10);
  if (total < 340) throw new Error(`${label}: the long board has only ${total} items`);
  const tall = await page.evaluate(() => document.documentElement.scrollHeight);
  const first = await names();
  await checkBasics(page, label, width, 1);
  if (!(await more.textContent()).includes(String(counters[1] - 10))) throw new Error(`${label}: the button does not say how many are left`);
  // The address keeps how far it is open, so the rows follow a moment after the press.
  await more.click(); await rows.nth(29).waitFor({ state: 'visible' }); await says(await rows.count(), 30);
  const focused = await rows.nth(10).evaluate((el) => el === document.activeElement);
  if (!focused) throw new Error(`${label}: the focus is not on the first new item`);
  const opened = await names(); await says(opened.slice(0, 10).join('|'), first.join('|'));
  await page.getByRole('button', { name: WORDS[lang].refresh, exact: true }).first().click(); await page.waitForTimeout(400);
  await says((await names()).join('|'), opened.join('|'));
  await rows.nth(20).getByRole('button').first().click(); await page.waitForFunction(() => window.location.pathname.includes('/model/followups/'));
  await page.goBack(); await rows.first().waitFor({ state: 'visible' }); await says((await names()).join('|'), opened.join('|'));
  await page.locator('.board__counter').nth(1).click(); await page.waitForFunction(() => document.querySelectorAll('[data-board-group]').length === 1);
  for (let open = 50; await more.count(); open += 20) { await more.click(); await rows.nth(Math.min(open, counters[1]) - 1).waitFor({ state: 'visible' }); }
  await says(await rows.count(), counters[1]);
  console.log(`ok ${label}: ${total} items, 10 of each group first (${tall} px), 20 more at a press with the focus, kept after refresh and coming back, all ${counters[1]} of one kind reached`);
}

/** A tablet beside the side menu: about 430 px are left with the menu open, 630 px folded. The four figures keep their words whole. */
async function checkCounters(page, origin, lang) {
  for (const room of [430, 634, 820]) {
    const label = `managerboard-counters-${room}-${lang}`;
    await open(page, origin, 820, 1180, `?role=manager${lang === 'en' ? '&lang=en' : ''}`);
    await page.locator('.board__counter').first().waitFor({ state: 'visible' });
    await page.locator('.board__counters-room').evaluate((box, wide) => { box.style.width = `${wide}px`; box.style.maxWidth = '100%'; }, room);
    await settle(page, label);
    const out = await page.locator('.board__counter').evaluateAll((all) => all.filter((e) => { const box = e.getBoundingClientRect(); return [...e.children].some((c) => { const r = c.getBoundingClientRect(); return r.left < box.left || r.right > box.right + 0.5 || c.scrollWidth > c.clientWidth + 1; }); }).map((e) => e.textContent));
    if (out.length) throw new Error(`${label}: words past their box: ${out.join(' | ')}`);
  }
  console.log(`ok managerboard-counters-${lang}: the four figures keep their words beside the side menu, open or folded`);
}

// Sales design move 1c (P13.S1, S2): the Deals tab is the board's own view, so it draws no second title, and its stages
// are the views of its one filter row, straight under the board's tabs, with their counts; nothing sits alone between.
async function checkDealsList(page, origin, width, height, lang) {
  const en = lang === 'en';
  const label = `managerboard-${width}-deals-list-${lang}`;
  await open(page, origin, width, height, `?role=manager&view=deals${en ? '&lang=en' : ''}`);
  await page.locator('[data-row-open]').first().waitFor({ state: 'visible' });
  const problems = [];
  const titles = await page.locator('h1').count();
  if (titles !== 1) problems.push(`${titles} page titles (h1), not the board's one`);
  const controls = page.locator('.standard-list-controls').first();
  const allOpen = controls.locator('.standard-list-controls__view', { hasText: en ? 'All open' : 'كل المفتوحة' }).first();
  if (!await allOpen.count()) problems.push('the stages are not the filter row\'s views');
  else if (!/\d/.test(await allOpen.textContent())) problems.push('the «all open» view shows no count');
  const gap = await page.evaluate(() => {
    const tabs = document.querySelector('.standard-tabs__list');
    const row = document.querySelector('.standard-list-controls');
    return tabs && row ? Math.round(row.getBoundingClientRect().top - tabs.getBoundingClientRect().bottom) : null;
  });
  if (gap === null || gap > 24) problems.push(`the filter row starts ${gap} px under the board's tabs, not within 24`);
  if (problems.length) throw new Error(`${label}: ${problems.join('; ')}`);
  // UI-DL-1: a stage picked from «المزيد» with the keyboard keeps the focus, on that stage in the row.
  const more = controls.locator('.standard-list-controls__view--more');
  if (await more.count()) {
    await more.focus();
    await page.keyboard.press('Enter');
    const sheet = page.getByRole('dialog');
    await sheet.waitFor({ state: 'visible' });
    const picked = sheet.locator('.standard-list-controls__view').first();
    const key = await picked.getAttribute('data-view-key');
    await picked.focus();
    await page.keyboard.press('Enter');
    await sheet.waitFor({ state: 'detached' });
    await page.waitForTimeout(300);
    const focused = await page.evaluate(() => document.activeElement?.getAttribute('data-view-key') ?? document.activeElement?.tagName);
    if (focused !== key) problems.push(`after picking «${key}» from «المزيد» the focus is on ${focused}, not that stage`);
    const group = await controls.locator('.standard-list-controls__views').first().getAttribute('aria-label');
    if (group !== (en ? 'Deal stages' : 'مراحل الصفقات')) problems.push(`the stages are announced as «${group}»`);
    if (problems.length) throw new Error(`${label}: ${problems.join('; ')}`);
    await open(page, origin, width, height, `?role=manager&view=deals${en ? '&lang=en' : ''}`);
    await page.locator('[data-row-open]').first().waitFor({ state: 'visible' });
  }
  const before = await page.locator('[data-row-open]').count();
  await controls.locator('.standard-list-controls__view', { hasText: en ? 'Completed' : 'مكتمل' }).first().click().catch(async () => {
    await controls.locator('.standard-list-controls__view--more').click();
    await page.getByRole('button', { name: new RegExp(en ? 'Completed' : 'مكتمل') }).last().click();
  });
  await page.waitForFunction((n) => document.querySelectorAll('[data-row-open]').length !== n, before).catch(() => problems.push('choosing «completed» did not change the list'));
  if (problems.length) throw new Error(`${label}: ${problems.join('; ')}`);
  console.log(`ok ${label}: one title, the stages are the filter row's views with counts, a stage from «المزيد» keeps the focus, ${gap} px under the board's tabs`);
}

async function checkDeals(page, origin, width, height) {
  const w = WORDS.ar;
  const label = `managerboard-${width}-deals`;
  await open(page, origin, width, height, '?role=manager&view=deals&deal=d1');
  await page.locator('.board__counter').first().waitFor({ state: 'visible' });
  if (!await tabSelected(page, 'ar', w.deals)) throw new Error(`${label}: ?view=deals did not open the deals`);
  if (new URL(page.url()).searchParams.get('deal') !== 'd1') throw new Error(`${label}: the deal link was dropped`);
  // MB-BW-2: the board's person choice is not offered on the Deals tab, which has its own.
  if (await page.getByText(w.everyone).count()) throw new Error(`${label}: the person control shows on the Deals tab`);
  await openTab(page, 'ar', w.performance);
  await page.waitForFunction(() => { const p = new URLSearchParams(window.location.search); return p.get('view') === 'performance' && !p.has('deal'); });
  console.log(`ok ${label}: ?view=deals&deal= opens the deals view without the board's person control, and another view drops the deal`);
}

async function checkAgent(page, origin, width, height) {
  const label = `managerboard-${width}-agent`;
  await open(page, origin, width, height, '?role=agent');
  await page.locator('.board__counter').first().waitFor({ state: 'visible' });
  await page.locator('.board__figure').first().waitFor({ state: 'visible' });
  if (await page.locator('.board__people, .board__grid').count()) throw new Error(`${label}: a salesperson sees the person filter or the team grid`);
  if (await page.getByRole('button', { name: WORDS.ar.settings }).count()) throw new Error(`${label}: a salesperson sees rules and targets`);
  // MB-UI-2: no rulings counter without the ruling permission, no faults counter for one's own view.
  if (await page.locator('.board__counter').count() !== 2) throw new Error(`${label}: a salesperson sees ${await page.locator('.board__counter').count()} counters, expected 2`);
  const basics = await checkBasics(page, label, width, 1);
  console.log(`ok ${label}: own view only (no people, grid or settings), one-main-button, tap-size (${basics.controls}), contrast (${basics.checked} text nodes)`);
}

const STATUSES = { loading: 1, empty: 1, failed: 1, 'no-access': 0 };
async function checkStatus(page, origin, width, height, status) {
  const w = WORDS.ar;
  const label = `managerboard-${width}-${status}`;
  await open(page, origin, width, height, `?role=manager&status=${status}`);
  if (status === 'loading') {
    await page.locator('.standard-loading[data-shown]').first().waitFor({ state: 'visible' });
  } else if (status === 'empty') {
    await page.getByText(w.nothing, { exact: true }).waitFor({ state: 'visible' });
    await page.locator('.board__figure').first().waitFor({ state: 'visible' });
  } else if (status === 'failed') {
    await page.locator('.standard-failure-banner').first().waitFor({ state: 'visible' });
    if (!await page.getByRole('button', { name: w.retry, exact: true }).first().isVisible()) throw new Error(`${label}: failed state has no retry`);
  } else {
    await page.locator('.standard-state--no-access').waitFor({ state: 'visible' });
    if (!(await page.locator('.standard-state--no-access').textContent()).includes(w.grant)) throw new Error(`${label}: no-access does not say who gives access`);
  }
  if (await page.locator('h1').count() !== 1) throw new Error(`${label}: expected one h1`);
  const basics = await checkBasics(page, label, width, STATUSES[status]);
  console.log(`ok ${label}: ${status} state, one-main-button (${STATUSES[status]}), tap-size (${basics.controls}), no-sideways-scroll (${basics.overflow.page}/${basics.overflow.viewport}), contrast (${basics.checked} text nodes)`);
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED managerboard rendered check: no installed Chromium or Edge browser found';
    if (process.env.CI) throw new Error(message);
    console.log(message);
    return;
  }
  let server = null;
  let browser = null;
  try {
    server = await startServer();
    browser = await chromium.launch({ executablePath, headless: true });
    // Reduced motion, the optional CPU throttle (DESIGN_CPU_THROTTLE), and checkBasics waits until nothing moves.
    const { page } = await openSteadyPage(browser);
    if (process.env.MANAGERBOARD_FALLBACK_FONT === '1') {
      // Added as soon as <head> exists, before the board first measures its tabs.
      await page.addInitScript((css) => {
        const add = () => { if (!document.head) return false; const style = document.createElement('style'); style.textContent = css; document.head.append(style); return true; };
        if (!add()) new MutationObserver((_, observer) => { if (add()) observer.disconnect(); }).observe(document, { childList: true, subtree: true });
      }, FALLBACK_FONT_CSS);
    }
    const outside = [];
    page.on('request', (request) => {
      const target = new URL(request.url());
      if (!['http:', 'https:'].includes(target.protocol)) return;
      if (target.origin !== server.origin || target.pathname.startsWith('/api/') || target.pathname.startsWith('/rest/')) outside.push(request.url());
    });
    const errors = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    for (const [width, height] of SIZES) {
      for (const lang of ['ar', 'en']) await checkReady(page, server.origin, width, height, lang);
      for (const lang of ['ar', 'en']) await checkLongLists(page, server.origin, width, height, lang);
      await checkAgent(page, server.origin, width, height);
      await checkDeals(page, server.origin, width, height);
      for (const lang of ['ar', 'en']) await checkDealsList(page, server.origin, width, height, lang);
      for (const status of Object.keys(STATUSES)) await checkStatus(page, server.origin, width, height, status);
    }
    for (const lang of ['ar', 'en']) await checkGridRoom(page, server.origin, lang);
    for (const lang of ['ar', 'en']) await checkCounters(page, server.origin, lang);
    for (const lang of ['ar', 'en']) await checkAlertLink(page, server.origin, lang);
    if (outside.length) throw new Error(`requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
    console.log('ok managerboard preview: no request to another origin, /api or /rest');
    if (errors.length) throw new Error(`page errors: ${errors.slice(0, 3).join(' | ')}`);
    console.log('Manager board rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (server) server.child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(`FAIL managerboard rendered check: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
