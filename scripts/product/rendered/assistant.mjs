#!/usr/bin/env node
/*
 * Rendered check for the WhatsApp assistant's settings (Settings → WhatsApp → «مساعد واتساب», Sales V1 S4) on
 * sample data. Starts its own Vite on a free port bound to 127.0.0.1, opens design-standard-assistant-preview.html at
 * 360×844, 390×844 and 1366×900 in Arabic and English, and checks: one main button (the save), tap sizes (44 on a
 * phone, 40 on a computer), no sideways scroll, contrast, no cut-off text, no browser dropdown or date box, no
 * Arabic-Indic digits, no request to another origin, /api or /rest; the six steps in order with the explanation and
 * the read-only AI step; the try panel beside the cards on a computer and under them on a phone; the try panel naming
 * the rule that fires (opt-out, a word added on screen and not saved, matched as a whole word, broker, hand-over, greeting once a day,
 * refused topic, the AI); the built-in opt-out words cannot be removed; the save sends the edited rules, and says why
 * it is disabled; a role with view only or without the rules permission; a failed save keeps the draft; the
 * emergency stop at the top (what it did, late follow-ups on restart, a failed stop); no projects; a kept draft. The
 * preview sits in the app's frame classes (appFrame.ts) and the real settings tab shell, and the save bar and the try
 * panel must stay on screen while the page scrolls. Exits 1 on failure.
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const PREVIEW = '/design-standard-assistant-preview.html';
const SOURCE = '/src/dev/screens/assistant/assistantPreview.tsx';
const isPhone = (width) => width < 768;
/** From here «جرّبه» stands beside the cards and the emergency stop sits above its phone (AssistantScreen, assistant.css). */
const BESIDE_WIDTH = 1100;
// The try panel says the assistant would not answer only while its replies are off: the code switches in
// config/whatsapp-agent.json (AI_FACTS.activated, WhatsAppAiPage.tsx), the emergency stop (?stopped=1) or mode off.
const agent = JSON.parse(readFileSync(new URL('../../../config/whatsapp-agent.json', import.meta.url), 'utf8'));
const repliesOn = agent.enabled === true && agent.sendingEnabled === true;
const OFF_TEXT = 'المساعد متوقف الآن فلن يرد';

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
  ].find((candidate) => candidate && existsSync(candidate)) || null;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') { server.close(); reject(new Error('Could not allocate a port')); return; }
      server.close((error) => (error ? reject(error) : resolve(address.port)));
    });
  });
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
  throw new Error('Vite did not serve the assistant preview within 30 seconds');
}

async function open(page, origin, width, query = '') {
  await page.setViewportSize({ width, height: isPhone(width) ? 844 : 900 });
  await page.goto(`${origin}${PREVIEW}${query}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
}

const dialog = (page) => page.locator('[role="dialog"]:visible');
const visibleMain = (page) => page.locator('button[data-tone="main"]:visible');

/** One main button (inside the open sheet when there is one), tap sizes, no sideways scroll, contrast, cut-off text, browser boxes. */
async function checkBasics(page, label, width, expectedMain) {
  await settle(page, label);
  const sheetOpen = await dialog(page).count();
  const mainCount = sheetOpen ? await dialog(page).locator('button[data-tone="main"]:visible').count() : await visibleMain(page).count();
  if (mainCount !== expectedMain) throw new Error(`${label}: one-main-button found ${mainCount}, expected ${expectedMain}`);
  const phone = isPhone(width);
  const controls = await page.locator('button, a[href], label.standard-file-input').evaluateAll((elements) => elements.flatMap((element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    if (style.display === 'none' || style.visibility === 'hidden' || rect.width === 0 || rect.height === 0) return [];
    // The settings tab shell around the screen (its back link, its tabs) is another screen's, checked by its own check.
    if (!element.closest('.wa-assistant')) return [];

    return [{ label: element.getAttribute('aria-label') || element.textContent?.trim().slice(0, 40) || element.tagName, width: rect.width, height: rect.height }];
  }));
  const small = controls.filter((c) => c.width < (phone ? 44 : 0) || c.height < (phone ? 44 : 40));
  if (small.length) throw new Error(`${label}: tap-size ${small.slice(0, 6).map((c) => `${c.label} ${Math.round(c.width)}x${Math.round(c.height)}`).join(', ')}`);
  const overflow = await page.evaluate(() => ({ page: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), viewport: window.innerWidth }));
  if (overflow.page > overflow.viewport) throw new Error(`${label}: no-sideways-scroll ${overflow.page} > ${overflow.viewport}`);
  const contrast = await page.evaluate(() => {
    const parse = (value) => {
      const n = value.match(/[\d.]+/g)?.map(Number) || [];
      return { r: n[0] || 0, g: n[1] || 0, b: n[2] || 0, a: n.length > 3 ? n[3] : 1 };
    };
    const over = (f, b) => ({ r: f.r * f.a + b.r * (1 - f.a), g: f.g * f.a + b.g * (1 - f.a), b: f.b * f.a + b.b * (1 - f.a), a: 1 });
    const lum = ({ r, g, b }) => {
      const c = (v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b);
    };
    const visible = (element) => {
      for (let e = element; e; e = e.parentElement) {
        const s = getComputedStyle(e);
        if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return false;
      }
      return true;
    };
    const backgroundFor = (element) => {
      const layers = [];
      for (let e = element; e; e = e.parentElement) layers.push(parse(getComputedStyle(e).backgroundColor));
      let background = { r: 255, g: 255, b: 255, a: 1 };
      for (const layer of layers.reverse()) if (layer.a > 0) background = over(layer, background);
      return background;
    };
    const failures = [];
    let checked = 0;
    // With a sheet open only the sheet is read: the page behind it is dimmed on purpose.
    const scope = document.querySelector('[role="dialog"]') ?? document.querySelector('.wa-assistant') ?? document.body;
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.nodeValue?.trim();
      const element = node.parentElement;
      if (!text || !element || !visible(element) || element.closest('script, style, noscript, [data-legacy], .standard-post__drawn [aria-hidden="true"]')) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const style = getComputedStyle(element);
      let opacity = 1;
      for (let e = element; e; e = e.parentElement) opacity *= Number(getComputedStyle(e).opacity);
      const background = backgroundFor(element);
      const fg = parse(style.color);
      fg.a *= opacity;
      const a = lum(over(fg, background));
      const b = lum(background);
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
  // C6: each chip and button is measured against its own box.
  const cut = await page.locator('.standard-button, .standard-status-chip, .standard-filter-chip, .standard-choice-buttons__choice')
    .evaluateAll((elements) => elements.filter((element) => {
      if (element.closest('[data-legacy]')) return false;
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && element.scrollWidth > element.clientWidth + 1;
    }).map((element) => element.textContent.trim().slice(0, 40)));
  if (cut.length) throw new Error(`${label}: cut-off text ${[...new Set(cut)].slice(0, 5).join(' | ')}`);
  const boxes = await page.locator('select, input[type="date"], input[type="datetime-local"], input[type="time"]')
    .evaluateAll((elements) => elements.filter((element) => !element.closest('[data-legacy]')).length);
  if (boxes) throw new Error(`${label}: a browser dropdown or date box is on the screen`);
  const digits = await page.evaluate(() => {
    const clone = document.body.cloneNode(true);
    clone.querySelectorAll('[data-legacy]').forEach((element) => element.remove());
    return /[٠-٩۰-۹]/.test(clone.textContent ?? '');
  });
  if (digits) throw new Error(`${label}: Arabic-Indic digits on screen`);
  return `one-main-button (${expectedMain}), tap-size (${controls.length}), no-sideways-scroll (${overflow.page}/${overflow.viewport}), contrast (${contrast.checked})`;
}


const main_ = (page) => page.locator('button[data-tone="main"]:visible');
async function tryText(page, text, wroteToday = false) {
  // v2 (9 Dec): the try panel is a chat. «محادثة جديدة» starts over; a greeting sent first means it already wrote today.
  const panel = page.locator('#wa-try');
  const box = page.getByRole('textbox', { name: /رسالة كعميل|Message as a customer/ });
  const fresh = panel.getByRole('button', { name: /محادثة جديدة|New chat/ });
  if (await fresh.isEnabled()) await fresh.click();
  if (wroteToday) { await box.fill('السلام عليكم'); await panel.getByRole('button', { name: /^(إرسال|Send)$/ }).click(); }
  await box.fill(text);
  return page.locator('.wa-try__result[data-rule]').getAttribute('data-rule');
}
/** v2: the top of the screen is the head row (status chips, help, emergency stop) and the notes line under it. */
// v3 (10 Dec 2026): no top row of tags; the status is the fourth key-figure box and the notes sit above the figures.
// 21 Dec 2026: what the emergency stop did, and who wrote meanwhile, are said in its warning strip (.wa-stop).
const topText = async (page) => (await page.locator('.wa-assistant__notes, .wa-stop, .wa-assistant .standard-key-figure').allTextContents()).join(' ');
/** The emergency stop's own button, in its warning strip (Saad, 21 Dec 2026: «أوقف الآن» with a stop sign). */
const STOP_NAME = /^(أوقف الآن|Stop now)$/;
/** v2: opens the folded word lists in the rules card. */
const openRuleWords = (rules) => rules.getByRole('button', { name: 'الكلمات والجمل الثابتة (اختياري)' }).click();
const saves = (page) => page.evaluate(() => window.__assistantPreviewSaves);

/** UI-S4-1: inside the app's frame the save bar stays on screen while the page scrolls, and the try panel stays beside the cards. */
async function checkSticky(page, width, label) {
  const height = isPhone(width) ? 844 : 900;
  const total = await page.evaluate(() => document.documentElement.scrollHeight);
  // Two screens are enough to scroll half way and still have the bar and the panel to stick (v3 made the page shorter).
  if (total < height * 2) throw new Error(`${label}: the page is too short to prove sticking (${total})`);
  // On a computer the bar floats only while there is something to save (Saad, 21 Dec 2026): first nothing, then a change.
  let undo = null;
  if (width >= BESIDE_WIDTH) {
    if (await page.locator('.wa-save').evaluate((e) => getComputedStyle(e).position) !== 'static') throw new Error(`${label}: with nothing to save the save bar still floats over the page`);
    const mode = page.locator('#wa-when [role="radiogroup"]').first();
    const was = mode.locator('[role="radio"][aria-checked="true"]');
    const label0 = (await was.textContent()).trim();
    await mode.locator('[role="radio"][aria-checked="false"]').first().click();
    undo = () => mode.getByRole('radio', { name: label0 }).click();
  }
  await page.evaluate(() => window.scrollTo(0, Math.floor(document.documentElement.scrollHeight / 2)));
  await page.waitForTimeout(100);
  const bar = await page.locator('.wa-save').boundingBox();
  if (!bar || bar.y + bar.height > height + 1 || bar.y < height / 2) throw new Error(`${label}: the save bar does not stay at the bottom of the screen (${JSON.stringify(bar)})`);
  if (!isPhone(width)) {
    const aside = await page.locator('.wa-assistant__aside').boundingBox();
    if (!aside || aside.y < -1 || aside.y > 120) throw new Error(`${label}: the try panel does not stay on screen beside the cards (${JSON.stringify(aside)})`);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  if (undo) await undo();
}

/** The part of the Try-it phone a person sees, and how much of it the save bar covers; where the emergency stop is. */
const barAndStop = (page) => page.evaluate(() => {
  const box = (e) => e && e.getBoundingClientRect();
  const cut = (a, b) => ({ top: Math.max(a.top, b.top), bottom: Math.min(a.bottom, b.bottom), left: Math.max(a.left, b.left), right: Math.min(a.right, b.right) });
  const bar = box(document.querySelector('.wa-save'));
  const phone = box(document.querySelector('.wa-try__chat'));
  const seen = cut(phone, { top: 0, bottom: window.innerHeight, left: 0, right: window.innerWidth });
  const covered = Math.min(seen.right, bar.right) > Math.max(seen.left, bar.left) ? Math.max(0, Math.min(seen.bottom, bar.bottom) - Math.max(seen.top, bar.top)) : 0;
  const stopButton = [...document.querySelectorAll('button')].find((b) => /^(Stop now|أوقف الآن)$/.test(b.textContent.trim()));
  const stop = box(stopButton);
  // The warning strip (Saad, 21 Dec 2026): the danger pair of B1.6, a warning icon, the title «إيقاف طارئ», a stop sign.
  const strip = stopButton?.closest('.wa-stop');
  const stripBox = box(strip);
  const figures = box(document.querySelector('.wa-assistant .standard-key-figure'));
  const styles = strip && getComputedStyle(strip);
  return {
    covered: Math.round(covered),
    stopOnScreen: Boolean(stop) && stop.top >= 0 && stop.bottom <= window.innerHeight,
    stopAbovePhone: Boolean(stop) && stop.bottom <= phone.top && Boolean(stopButton.closest('.wa-assistant__aside')),
    stripFirst: Boolean(strip) && !strip.closest('.wa-assistant__aside') && Boolean(figures) && stripBox.bottom <= figures.top,
    stripLooksLikeWarning: Boolean(strip) && styles.backgroundColor === 'rgb(246, 222, 216)' && styles.color === 'rgb(142, 47, 34)'
      && Boolean(strip.querySelector(':scope > svg')) && /^(Emergency stop|إيقاف طارئ)$/.test(strip.querySelector('h2')?.textContent.trim() ?? '')
      && Boolean(stopButton.querySelector('svg')) && stopButton.dataset.tone !== 'danger' && stopButton.dataset.tone !== 'main',
    stripTall: stripBox ? Math.round(stripBox.height) : 0,
  };
});

/**
 * Saad, 21 Dec 2026: the save bar covered the bottom of «جرّبه»'s phone on first open and while scrolling, and the
 * emergency stop belongs above that phone. At each size, on first open, scrolled, after a change and after a change
 * scrolled, the bar covers none of the phone; the stop is on the first screen, above the phone where «جرّبه» stands
 * beside the cards and in the bottom bar where it is under them.
 */
async function checkBarAndStop(page, origin, [width, height], lang) {
  const label = `assistant-bar-${width}x${height}-${lang}`;
  await page.setViewportSize({ width, height });
  await page.goto(`${origin}${PREVIEW}${lang === 'en' ? '?lang=en' : ''}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await page.locator('#wa-when').waitFor({ state: 'visible' });
  await settle(page, label);
  const faults = [];
  const beside = width >= BESIDE_WIDTH;
  const look = async (when) => {
    const m = await barAndStop(page);
    if (m.covered > 0) faults.push(`${when}: the save bar covers ${m.covered} px of the Try-it phone`);
    return m;
  };
  const first = await look('on first open');
  if (!first.stopOnScreen) faults.push('the emergency stop is not on the first screen');
  if (beside && !first.stopAbovePhone) faults.push('the emergency stop is not above the Try-it phone');
  if (!beside && !first.stripFirst) faults.push('the emergency stop is not first on the page, above the figures');
  if (!first.stripLooksLikeWarning) faults.push('the emergency stop is not a warning strip (danger colours, warning icon, its title, a stop-sign button that is not solid)');
  const scroll = async (when) => { await page.evaluate(() => window.scrollTo(0, Math.floor(document.documentElement.scrollHeight / 3))); await page.waitForTimeout(150); await look(when); await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForTimeout(150); };
  await scroll('scrolled');
  await page.locator('#wa-when [role="radiogroup"]').first().locator('[role="radio"][aria-checked="false"]').first().click();
  await look('after a change');
  await scroll('after a change, scrolled');
  if (faults.length) throw new Error(`${label}: ${faults.join('; ')}`);
  console.log(`ok ${label}: the save bar covers none of the Try-it phone (open, scrolled, changed); the emergency stop is a warning strip (${first.stripTall} px) on the first screen, ${beside ? 'above the phone' : 'first on the page'}`);
}

async function checkScreen(page, origin, width, lang) {
  const label = `assistant-${width}-${lang}`;
  await open(page, origin, width, lang === 'en' ? '?lang=en' : '');
  // The simpler v2 screen (9 Dec, commit 542d462c): compact setting cards in the order a manager decides them;
  // the old explanation card (#wa-how) is gone, its help lives in each card's help button.
  await page.locator('#wa-when').waitFor({ state: 'visible' });
  if (!await page.locator('[data-frame="app"] .main-content main .wa-assistant').count()) throw new Error(`${label}: the screen is not inside the app frame`);
  console.log(`ok ${label}: ${await checkBasics(page, label, width, 1)}`);
  const ids = await page.locator('.wa-assistant__cards .wa-assistant-card[id]').evaluateAll((cards) => cards.map((c) => c.id));
  const order = ['wa-when', 'wa-handover', 'wa-followups', 'wa-rules', 'wa-talks', 'wa-asks', 'wa-knows'];
  if (ids.slice(0, order.length).join() !== order.join()) throw new Error(`${label}: the cards are out of order: ${ids.join(', ')}`);
  if (await page.locator('.wa-assistant h1').count()) throw new Error(`${label}: the screen repeats the tab's title as its own h1`);
  if (await page.locator('#wa-how').count()) throw new Error(`${label}: the old explanation card is back`);
  // The fixed AI step (model, 40 messages) lives in the help button of the page's action bar: shown there, never editable.
  await page.locator('.wa-save').getByRole('button', { name: lang === 'ar' ? 'شرح كيف يعمل المساعد' : 'About How the assistant works' }).click();
  const help = page.getByRole('dialog');
  await help.waitFor({ state: 'visible' });
  const helpText = await help.textContent();
  if (!/Claude Opus 5\.5/.test(helpText) || !(lang === 'ar' ? /آخر 40 رسالة/ : /last 40 messages/).test(helpText)) throw new Error(`${label}: the help does not show the model and 40 messages`);
  if (await help.locator('input, textarea, select').count()) throw new Error(`${label}: the AI step can be edited`);
  await page.keyboard.press('Escape');
  await help.waitFor({ state: 'hidden' });
  if (await page.getByText(/اكتب كلمة أو عبارة أولاً|Type a word or phrase first/).count()) throw new Error(`${label}: the empty-word reason shows before anyone pressed «إضافة»`);
  // Closing the help puts focus back on its button in the action bar, which on a computer with nothing to save sits at
  // the end of the page (21 Dec 2026) and scrolls there; the layout is measured from the top.
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(100);
  const aside = await page.locator('.wa-assistant__aside').boundingBox();
  const cards = await page.locator('.wa-assistant__cards').boundingBox();
  // v3 (P13.S9.2, P13.S1.3): no row of its own sits above the figures; nothing is above the figures but the notes. The
  // emergency stop is above «جرّبه» where it stands beside the cards (Saad, 21 Dec 2026), else in the bottom action bar.
  const stopBox = await page.locator(width >= BESIDE_WIDTH ? '.wa-assistant__aside .wa-stop' : '.wa-stop').getByRole('button', { name: STOP_NAME }).boundingBox();
  if (!stopBox || stopBox.y + stopBox.height > (isPhone(width) ? 844 : 900) + 1) throw new Error(`${label}: the emergency stop is not on screen ${width >= BESIDE_WIDTH ? 'above «جرّبه»' : 'first on the page'}`);
  if (await page.locator('header.wa-assistant__head').count()) throw new Error(`${label}: the old row of tags above the figures is back`);
  if (isPhone(width)) { if (aside.y < cards.y + cards.height - 1) throw new Error(`${label}: the try panel is not under the cards on a phone`); }
  else if (aside.y > cards.y + 200 || (lang === 'ar' ? aside.x > cards.x : aside.x < cards.x)) throw new Error(`${label}: the try panel is not beside the cards on a computer`);
  const reason = await page.locator('.wa-save').textContent();
  if (!(lang === 'ar' ? /لم يتغير شيء بعد/ : /Nothing has changed yet/).test(reason)) throw new Error(`${label}: the disabled save does not say why`);
  if (isPhone(width)) {
    const box = await page.locator('.wa-save button[data-tone="main"]').boundingBox();
    const bar = await page.locator('.wa-save').boundingBox();
    if (box.height < 48 || box.height > 52) throw new Error(`${label}: the phone save button is ${box.height}px, not 48-52`);
    if (box.width < bar.width - 2 * 16 - 2) throw new Error(`${label}: the phone save button is not full width (${box.width} of ${bar.width})`);
  }
  await checkSticky(page, width, label);
  console.log(`ok ${label}: the save bar and the try panel stay on screen inside the app frame`);
}

async function checkTry(page, origin, width) {
  const label = `assistant-try-${width}`;
  await open(page, origin, width);
  const cases = [['stop', 'opt_out'], ['وقف؟', 'opt_out'], ['عندي وقف', 'model'], ['START', 'opt_back'], ['اشتراك', 'opt_back'], ['لا ترسلون لي شي', 'opt_out'], ['انا وسيط عقاري', 'broker'], ['معك مكتب تسويق', 'broker'], ['ابي اكلم موظف', 'handover'],
    ['السلام عليكم', 'greeting'], ['كم السعر؟', 'model'], ['هل البنك بيوافق على تمويلي؟', 'handover'], ['تفسير العقد قانونيا', 'refused']];
  for (const [text, rule] of cases) { const got = await tryText(page, text); if (got !== rule) throw new Error(`${label}: «${text}» fired ${got}, expected ${rule}`); }
  const chip = await page.locator('.wa-try__result .standard-status-chip').textContent();
  if (!/^موضوع يعتذر عنه/.test(chip.trim()) || /الخطوة/.test(chip)) throw new Error(`${label}: the rule chip does not name its rule plainly («${chip}»)`);
  if (await tryText(page, 'السلام عليكم', true) !== 'greeting_again') throw new Error(`${label}: a greeting later the same day is answered again`);
  await tryText(page, 'السلام عليكم');
  const rules = page.locator('#wa-rules');
  // UI-S4-5, BW-1: «إضافة» on an empty box says why; a short word is refused with the reason.
  // v2: the word lists sit folded under «الكلمات والجمل الثابتة (اختياري)»; the extra stop words are the first list.
  await openRuleWords(rules);
  const box = rules.locator('.wa-words').filter({ hasText: 'كلمات إيقاف إضافية' }).getByRole('textbox', { name: 'أضف كلمة' });
  const add = box.locator('xpath=ancestor::form[1]').getByRole('button', { name: 'إضافة' });
  await add.click();
  if (!await rules.getByText('اكتب كلمة أو عبارة أولاً.').count()) throw new Error(`${label}: «إضافة» on an empty box does not say why`);
  await box.fill('قف');
  await add.click();
  if (!await rules.getByText(/قصيرة: الكلمة المضافة تحتاج ثلاثة أحرف/).count()) throw new Error(`${label}: a two-letter opt-out word is accepted`);
  // «وقف» alone is built in (Saad, 13 Dec): listed with the locked whole-message words, and adding it leaves one locked chip.
  const whole = rules.locator('.wa-words').filter({ hasText: 'إيقاف إذا كانت الرسالة كلها' });
  const builtIn = whole.locator('.wa-word').filter({ hasText: /^وقف/ });
  await whole.getByRole('textbox', { name: 'أضف كلمة' }).fill('وقف');
  await whole.getByRole('button', { name: 'إضافة' }).click();
  if (await builtIn.count() !== 1 || await builtIn.getByRole('button').count() || !(await builtIn.textContent()).includes('مدمجة')) throw new Error(`${label}: «وقف» is not shown once as a built-in word`);
  // A word added on screen applies to the try at once, before any save, as a whole word only.
  await box.fill('وقف');
  await add.click();
  if (await tryText(page, 'وقف لو سمحت') !== 'opt_out') throw new Error(`${label}: an added opt-out word does not fire before saving`);
  if (!(await page.locator('.wa-try__result').textContent()).includes('طابقت كلمتك «وقف»')) throw new Error(`${label}: the try panel does not say which added word matched`);
  if (await tryText(page, 'عندكم موقف سيارات؟') === 'opt_out') throw new Error(`${label}: an added word matches inside another word`);
  if (await rules.getByRole('button', { name: /إزالة (stop|لا ترسل)/ }).count()) throw new Error(`${label}: a built-in opt-out word can be removed`);
  const said = await page.locator('.wa-try__result').textContent();
  if (repliesOn && said.includes(OFF_TEXT)) throw new Error(`${label}: replies are switched on, but the try panel says the assistant would not answer now`);
  if (!repliesOn && !said.includes(OFF_TEXT)) throw new Error(`${label}: the try panel does not say the assistant would not answer now`);
  console.log(`ok ${label}: ${await checkBasics(page, label, width, 1)}`);
  await main_(page).click();
  await page.waitForFunction(() => window.__assistantPreviewSaves.length > 0);
  const [saved] = await saves(page);
  if (!saved.changes.rules || !saved.rules.opt_out_phrases.includes('وقف')) throw new Error(`${label}: the save did not send the added word`);
  console.log(`ok ${label}: rules fire as typed, by whole words, and the added word is saved`);
  // Stopped (the emergency stop): whatever the code switches say, the try panel says it would not answer, and still names the rule.
  await open(page, origin, width, '?stopped=1');
  if (await tryText(page, 'انا وسيط عقاري') !== 'broker') throw new Error(`${label}: with the assistant stopped, the try panel does not name the rule`);
  if (!(await page.locator('.wa-try__result').textContent()).includes(OFF_TEXT)) throw new Error(`${label}: with the assistant stopped, the try panel does not say it would not answer now`);
  console.log(`ok ${label}: the try panel follows the reply switches (${repliesOn ? 'on' : 'off'} in code) and the emergency stop`);
}

// Owner review, 12 Dec 2026: test numbers are picked and added one by one (no free-text box), and the try panel writes
// the company's real name, and an empty welcome is shown filled with that default (owner, «Real name, editable»).
async function checkTestNumbers(page, origin, width) {
  const label = `assistant-phones-${width}`;
  await open(page, origin, width);
  const when = page.locator('#wa-when');
  if (await when.locator('textarea').count()) throw new Error(`${label}: the test numbers are still a free-text box`);
  if (!await when.locator('.wa-phones .wa-word').filter({ hasText: '+966 50 000 0001' }).count()) throw new Error(`${label}: the saved test number is not a chip`);
  const box = when.getByRole('textbox', { name: 'رقم جديد' });
  const add = box.locator('xpath=ancestor::form[1]').getByRole('button', { name: 'إضافة' });
  await box.fill('050123');
  await add.click();
  if (!await when.getByText('الرقم غير مكتمل').count()) throw new Error(`${label}: an incomplete number is accepted`);
  await box.fill('0501234567');
  await add.click();
  await when.locator('.wa-phones .wa-word').filter({ hasText: '+966 50 123 4567' }).waitFor({ state: 'visible' });
  await box.fill('0501234567');
  await add.click();
  if (!await when.getByText('هذا الرقم موجود في القائمة').count()) throw new Error(`${label}: a repeated number is accepted`);
  await when.getByRole('button', { name: 'إزالة +966501234567' }).click();
  if (await when.locator('.wa-phones .wa-word').filter({ hasText: '+966 50 123 4567' }).count()) throw new Error(`${label}: a number cannot be removed`);
  console.log(`ok ${label}: ${await checkBasics(page, label, width, 1)}`);
  await tryText(page, 'كم السعر؟');
  await page.locator('#wa-try').getByRole('button', { name: /^(إرسال|Send)$/ }).click();
  const chat = await page.locator('.wa-try__chat').textContent();
  if (!chat.includes('شركة تجريبية')) throw new Error(`${label}: the try panel does not use the company's real name`);
  const talks = page.locator('#wa-talks');
  await talks.getByRole('button', { name: 'الرسائل الثابتة' }).click();
  const welcome = await talks.getByRole('textbox', { name: 'الترحيب بالعربية' }).inputValue();
  if (!welcome.includes('شركة تجريبية')) throw new Error(`${label}: the empty welcome is not shown filled with the company's default («${welcome}»)`);
  if (!(await page.locator('.wa-save').textContent()).includes('لم يتغير شيء بعد')) throw new Error(`${label}: showing the default welcome counts as a change`);
  console.log(`ok ${label}: numbers are added and removed one by one, checked first; the welcome shows the company's real default, unsaved`);
}

async function checkDraft(page, origin, width) {
  const label = `assistant-draft-${width}`;
  await open(page, origin, width, '?keepdraft=1');
  await page.locator('#wa-talks').getByRole('textbox', { name: 'الاسم بالعربية' }).fill('نور');
  await page.waitForTimeout(150);
  await page.reload({ waitUntil: 'networkidle' });
  if (await page.locator('#wa-talks').getByRole('textbox', { name: 'الاسم بالعربية' }).inputValue() !== 'نور') throw new Error(`${label}: an unsaved change is lost on reload`);
  console.log(`ok ${label}: an unsaved change is kept as a draft`);
}

async function checkAccess(page, origin, width) {
  await open(page, origin, width, '?access=view');
  const label = `assistant-view-${width}`;
  if (await page.locator('.wa-save button[data-tone="main"]').count()) throw new Error(`${label}: a role that only sees can save`);
  if (await page.locator('#wa-when [role="radio"]:not([disabled])').count()) throw new Error(`${label}: a role that only sees can change the mode`);
  if (!(await topText(page)).includes('للاطلاع فقط')) throw new Error(`${label}: no view-only line at the top`);
  if ((await topText(page)).includes('الحفظ لا يرسل شيئاً')) throw new Error(`${label}: a view-only role is told about saving`);
  console.log(`ok ${label}: ${await checkBasics(page, label, width, 0)}`);
  await open(page, origin, width, '?access=manage');
  const rules = page.locator('#wa-rules');
  await openRuleWords(rules);
  if (!(await rules.textContent()).includes('يحتاج صلاحية خاصة به')) throw new Error('assistant-manage: the rules do not say they need their own permission');
  if (await rules.getByRole('button', { name: 'إضافة' }).first().isEnabled()) throw new Error('assistant-manage: rules can be edited without assistant.rules');
  if (await page.getByRole('button', { name: 'أوقف الآن' }).isEnabled()) throw new Error('assistant-manage: the emergency stop works without assistant.stop');
  console.log(`ok assistant-manage-${width}: the rules and the stop wait for their own permissions`);
}

async function checkFailure(page, origin, width) {
  const label = `assistant-fail-${width}`;
  await open(page, origin, width, '?save=fail');
  await page.locator('#wa-talks').getByRole('textbox', { name: 'الاسم بالعربية' }).fill('نور');
  await main_(page).click();
  const alert = page.locator('.wa-save [role="alert"]').filter({ hasText: 'لم يُحفظ' });
  await alert.waitFor({ state: 'visible' });
  const box = await alert.boundingBox();
  if (!box || box.y < 0 || box.y > (isPhone(width) ? 844 : 900)) throw new Error(`${label}: the failure is not on screen`);
  if ((await page.locator('.wa-save button[data-tone="main"]').count()) !== 1 || !await page.locator('.wa-save button[data-tone="main"]').filter({ hasText: 'إعادة المحاولة' }).count()) throw new Error(`${label}: the failure does not leave exactly one action, «إعادة المحاولة»`);
  await page.waitForTimeout(300);
  if (await page.locator('.wa-save button[data-result="saved"]').count() || await page.locator('.wa-save [role="status"]').filter({ hasText: 'تم الحفظ' }).count()) throw new Error(`${label}: a failed save shows «تم الحفظ»`);
  if (await page.locator('#wa-talks').getByRole('textbox', { name: 'الاسم بالعربية' }).inputValue() !== 'نور') throw new Error(`${label}: the draft was lost`);
  console.log(`ok ${label}: the failure shows in the save bar with one retry, never «تم الحفظ», and keeps the draft`);
  await open(page, origin, width, '?feed=1&rowfail=1');
  const pause = page.getByRole('button', { name: 'إيقاف في هذه المحادثة' });
  await pause.click();
  const rowAlert = page.locator('#wa-review .wa-q__row').filter({ has: pause }).locator('[role="alert"]');
  await rowAlert.waitFor({ state: 'visible' });
  if (!(await rowAlert.textContent()).includes('لم يتم')) throw new Error(`${label}: a failed pause in a chat is not said beside it`);
  console.log(`ok assistant-rowfail-${width}: a failed review-list action is said beside its row`);
}

async function checkStop(page, origin, width) {
  await open(page, origin, width);
  // The stop asks first and says what is lost (P3.2: the prepared replies are cancelled); its confirm is the one red
  // button (P1.3), and Cancel changes nothing.
  await page.getByRole('button', { name: 'أوقف الآن' }).click();
  let ask = page.getByRole('dialog');
  await ask.waitFor({ state: 'visible' });
  if (!(await ask.textContent()).includes('نلغي الردود التي جهّزها')) throw new Error('assistant-stop: the question does not say what is lost');
  if (await ask.locator('button[data-tone="danger"]').count() !== 1) throw new Error('assistant-stop: the question has no single red confirm');
  await ask.getByRole('button', { name: 'إلغاء' }).click();
  await ask.waitFor({ state: 'hidden' });
  if (!await page.getByRole('button', { name: 'أوقف الآن' }).count()) throw new Error('assistant-stop: Cancel stopped the assistant');
  await page.getByRole('button', { name: 'أوقف الآن' }).click();
  ask = page.getByRole('dialog');
  await ask.getByRole('button', { name: 'أوقف المساعد' }).click();
  await page.getByRole('button', { name: 'إعادة تشغيل المساعد' }).waitFor({ state: 'visible' });
  const top = await topText(page);
  if (!top.includes('الإيقاف الطارئ مفعّل') || !top.includes('أوقفنا المساعد. ألغينا ردّين مجهزين')) throw new Error('assistant-stop: the top does not say what the stop did');
  console.log(`ok assistant-stop-${width}: ${await checkBasics(page, `assistant-stop-${width}`, width, 1)}`);
  await open(page, origin, width, '?stopped=1&late=2');
  // Both ways to start again sit in one «إعادة التشغيل» menu in the warning strip, where the stop was.
  await page.locator('.wa-stop').getByRole('button', { name: 'إعادة التشغيل' }).click();
  if (!await page.getByRole('menuitem', { name: 'تشغيل وإرسال متابعتين متأخرتين' }).count() || !await page.getByRole('menuitem', { name: 'تشغيل دون المتأخرة' }).count()) throw new Error('assistant-restart: late follow-ups are not asked about');
  await page.keyboard.press('Escape');
  if (!(await topText(page)).includes('كتب عميل واحد أثناء الإيقاف')) throw new Error('assistant-restart: who wrote meanwhile is not said');
  console.log(`ok assistant-restart-${width}: ${await checkBasics(page, `assistant-restart-${width}`, width, 1)}`);
  await open(page, origin, width, '?stopfail=1');
  await page.getByRole('button', { name: 'أوقف الآن' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'أوقف المساعد' }).click();
  await page.getByRole('dialog').locator('[role="alert"]').filter({ hasText: 'لم يتم' }).waitFor({ state: 'visible' });
  await page.keyboard.press('Escape');
  console.log(`ok assistant-stopfail-${width}: a failed stop says so inside the question, which stays open to try again`);
  await open(page, origin, width, '?projects=none&feed=1');
  await page.locator('#wa-knows .standard-empty-line').waitFor({ state: 'visible' });
  console.log(`ok assistant-empty-${width}: ${await checkBasics(page, `assistant-empty-${width}`, width, 1)}`);
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED assistant rendered checks: no installed Chromium or Edge browser found';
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
    const { context, page } = await openSteadyPage(browser);
    // Each open starts without a draft, except the draft check's own reload.
    await context.addInitScript(() => { if (!location.search.includes('keepdraft')) { try { localStorage.clear(); } catch { /* none */ } } });
    const outside = [];
    page.on('request', (request) => {
      const target = new URL(request.url());
      if (!['http:', 'https:'].includes(target.protocol)) return;
      if (target.origin !== server.origin || target.pathname.startsWith('/api/') || target.pathname.startsWith('/rest/')) outside.push(request.url());
    });
    {
      const failed = [];
      for (const size of [[390, 844], [820, 1180], [1366, 768], [1568, 772]]) for (const lang of ['ar', 'en']) await checkBarAndStop(page, server.origin, size, lang).catch((error) => failed.push(error.message));
      if (failed.length) throw new Error(failed.join('\n'));
    }
    // ASSISTANT_ONLY=bar: only the check above (a quick before/after proof).
    if (process.env.ASSISTANT_ONLY === 'bar') { console.log('Assistant bar checks passed (ASSISTANT_ONLY=bar).'); return; }
    for (const width of [360, 390, 1366]) {
      for (const lang of ['ar', 'en']) await checkScreen(page, server.origin, width, lang);
      await checkTry(page, server.origin, width);
      await checkAccess(page, server.origin, width);
      await checkFailure(page, server.origin, width);
      await checkStop(page, server.origin, width);
      await checkDraft(page, server.origin, width);
      await checkTestNumbers(page, server.origin, width);
    }
    if (outside.length) throw new Error(`requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
    console.log('ok assistant preview: no request to another origin, /api or /rest');
    console.log('Assistant rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(`FAIL assistant rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
