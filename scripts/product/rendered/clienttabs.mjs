#!/usr/bin/env node
/*
 * Rendered check for the client page's other tabs (profile with preferences and options, activity, linked with portal
 * registrations) on the design standard, on sample data only. Starts its own Vite on a free 127.0.0.1 port, opens
 * design-standard-clienttabs-preview.html at 390×844 and 1366×900 in Arabic and English, and checks: one main button
 * per state, tap sizes (44 on a phone, 40 on a computer), no sideways scroll, contrast, no cut-off text, no browser
 * dropdown, and the key flows (options: filters in the sheet with removable chips, Arabic digits in a price, a status
 * change said in place, eliminate with a reason, remove asks first; a refused save in plain words; portal registration
 * edit and the refused / offline reads worded apart; activity channels, the assistant history, a timeline row opens its
 * record and back returns). Exits 1 on failure.
 * CLIENTTABS_PHONE_WIDTH tries a narrower phone (e.g. 360); DESIGN_CPU_THROTTLE=6 slows the CPU as a slow CI machine.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { freePort, openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const PREVIEW = '/design-standard-clienttabs-preview.html';
const SOURCE = '/src/dev/screens/clienttabs/preview.tsx';
const PHONE_WIDTH = Number(process.env.CLIENTTABS_PHONE_WIDTH || 390);
const isPhone = (width) => width < 768;
const OPTION = {
  main: '00000000-0000-4000-8000-000000000501',
  presented: '00000000-0000-4000-8000-000000000502',
  unit: '00000000-0000-4000-8000-000000000503',
  eliminated: '00000000-0000-4000-8000-000000000504',
};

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
  throw new Error('Vite did not serve the client tabs preview within 30 seconds');
}

async function open(page, origin, width, query) {
  await page.setViewportSize({ width, height: isPhone(width) ? 844 : 900 });
  // The record files panel (another screen's part, src/pages/Records) reads the library through Supabase, which the
  // preview has none of; ?recordfiles=0 is that panel's own switch, so its failure toast does not cover the tabs.
  await page.goto(`${origin}${PREVIEW}${query}&recordfiles=0`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await page.locator('[data-client-tab]').first().waitFor({ state: 'visible' });
}

/** One main button, tap sizes, no sideways scroll, contrast and no cut-off text inside this screen's parts. */
async function checkBasics(page, label, width, expectedMain) {
  await settle(page, label);
  // P1.2: a sheet or pop-up may have its own one main button; while one is open, that is the state counted.
  const dialogOpen = await page.locator('[role="dialog"]:visible').count() > 0;
  const mainCount = await page.locator(dialogOpen ? '[role="dialog"] button[data-tone="main"]:visible' : 'button[data-tone="main"]:visible').count();
  if (mainCount !== expectedMain) throw new Error(`${label}: one-main-button found ${mainCount}, expected ${expectedMain}`);
  const phone = isPhone(width);
  // This job's parts: the tabs' own content and any open sheet. Parts from other screens (the records panels, the
  // client page's top) are measured by their own checks.
  const scope = '[data-client-tab], [role="dialog"]';
  const controls = await page.locator(scope).evaluateAll((roots) => roots.flatMap((rootElement) => [...rootElement.querySelectorAll('button, a[href]')]).flatMap((element) => {
    // Panels from other screens embedded in a tab (RelatedRecordsPanel, ClientAgentReview, UnitsInventory …).
    if (element.closest('[data-foreign-part]')) return [];
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    if (style.display === 'none' || style.visibility === 'hidden' || rect.width === 0 || rect.height === 0) return [];
    return [{ label: element.getAttribute('aria-label') || element.textContent?.trim().slice(0, 40) || element.tagName, width: rect.width, height: rect.height }];
  }));
  const small = controls.filter((c) => c.width < (phone ? 44 : 0) || c.height < (phone ? 44 : 40));
  if (small.length) throw new Error(`${label}: tap-size ${small.slice(0, 6).map((c) => `${c.label} ${Math.round(c.width)}x${Math.round(c.height)}`).join(', ')}`);
  const overflow = await page.evaluate(() => ({ page: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), viewport: window.innerWidth }));
  if (overflow.page > overflow.viewport) throw new Error(`${label}: no-sideways-scroll ${overflow.page} > ${overflow.viewport}`);
  const browserBoxes = await page.locator('[data-client-tab] select, [role="dialog"] select, [data-client-tab] input[type="date"]')
    .evaluateAll((elements) => elements.filter((element) => !element.closest('[data-foreign-part]')).length);
  if (browserBoxes) throw new Error(`${label}: a browser dropdown or date box`);
  const clipped = await page.evaluate((selector) => [...document.querySelectorAll(selector)].flatMap((rootElement) => [...rootElement.querySelectorAll('*')]).flatMap((element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    if (!element.textContent?.trim() || rect.width === 0) return [];
    const clips = style.overflowX === 'hidden' || style.overflow === 'hidden' || style.textOverflow === 'ellipsis';
    // A two-line clamp is deliberate; screen-reader-only text is clipped on purpose; foreign parts have their own checks.
    if (!clips || element.matches('.client-tab__clamp, .standard-visually-hidden') || element.closest('[data-foreign-part]')) return [];
    return element.scrollWidth > element.clientWidth + 1 ? [element.textContent.trim().slice(0, 40)] : [];
  }), scope);
  if (clipped.length) throw new Error(`${label}: cut-off text ${clipped.slice(0, 4).join(' | ')}`);
  const contrast = await page.evaluate((selector) => {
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
    for (const rootElement of document.querySelectorAll(selector)) {
      const walker = document.createTreeWalker(rootElement, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.nodeValue?.trim();
        const element = node.parentElement;
        if (!text || !element || !visible(element) || element.closest('script, style, [data-foreign-part]')) continue;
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
        const ratio = (Math.max(lum(over(fg, background)), lum(background)) + 0.05) / (Math.min(lum(over(fg, background)), lum(background)) + 0.05);
        const size = parseFloat(style.fontSize);
        const weight = Number(style.fontWeight) || 400;
        const required = size >= 24 || (size >= 18.66 && weight >= 700) ? 3 : 4.5;
        checked += 1;
        if (size < 13) failures.push({ text: text.slice(0, 30), size });
        if (ratio + 0.001 < required) failures.push({ text: text.slice(0, 30), ratio: ratio.toFixed(2), required });
      }
    }
    return { checked, failures };
  }, scope);
  if (contrast.failures.length) throw new Error(`${label}: contrast or size ${JSON.stringify(contrast.failures.slice(0, 5))}`);
  return `one-main-button (${expectedMain}), tap-size (${controls.length}), no-sideways-scroll, contrast (${contrast.checked} text nodes), no cut-off text`;
}

const T = {
  ar: {
    editClient: 'تعديل بيانات العميل', editPrefs: 'تعديل التفضيلات', savePrefs: 'حفظ التفضيلات', changeFirst: 'غيّر تفضيلاً أولاً',
    showEliminated: 'عرض المستبعدة', more: 'الحالة والترتيب والتصفية', status: 'الحالة', presented: 'تم العرض', interested: 'مهتم', clearAll: 'مسح الكل',
    showResults: 'عرض النتائج', priceFrom: 'السعر من (ريال)', optionStatus: 'حالة الخيار', statusSaid: 'غيّرنا حالة', eliminate: 'استبعاد', eliminateOption: 'استبعاد الخيار',
    reason: 'سبب الاستبعاد', eliminated: 'استبعدنا', remove: 'حذف من القائمة', cannotUndo: 'لا يمكن التراجع', removed: 'حذفنا', refusedSave: 'رفض النظام', connection: 'الاتصال',
    source: 'نوع المصدر', sort: 'ترتيب الخيارات', quality: 'الجودة', units: 'الوحدات',
    editRegistration: 'تعديل التسجيل', portalRef: 'رقم العميل في البوابة', saveRegistration: 'حفظ التسجيل', savedRegistration: 'حفظنا تسجيل', refusedRead: 'رفض الخادم',
    offline: 'تعذّر الاتصال بالخادم', calls: 'المكالمات', assistant: 'سجل المساعد', aiText: 'لدينا خطة بدفعة أولى 5%', back: 'رجوع إلى العميل', history: 'سجل هذا التسجيل',
  },
  en: {
    editClient: 'Edit client details', editPrefs: 'Edit preferences', savePrefs: 'Save preferences', changeFirst: 'Change a preference first',
    showEliminated: 'Show eliminated', more: 'Status, sort and filters', status: 'Status', presented: 'Presented', interested: 'Interested', clearAll: 'Clear all',
    showResults: 'Show results', priceFrom: 'Price from (SAR)', optionStatus: 'Option status', statusSaid: 'We set', eliminate: 'Eliminate', eliminateOption: 'Eliminate option',
    reason: 'Elimination reason', eliminated: 'We eliminated', remove: 'Remove from list', cannotUndo: 'cannot be undone', removed: 'We removed', refusedSave: 'refused', connection: 'connection',
    source: 'Source type', sort: 'Sort options', quality: 'Quality', units: 'Units',
    editRegistration: 'Edit registration', portalRef: "Client's number in the portal", saveRegistration: 'Save registration', savedRegistration: 'We saved the', refusedRead: 'The server refused',
    offline: 'Could not reach the server', calls: 'Calls', assistant: 'Assistant history', aiText: 'لدينا خطة بدفعة أولى 5%', back: 'Back to the client', history: 'History',
  },
};

const card = (page, id) => page.locator(`[data-option="${id}"]`);
const optionData = (page, id) => page.evaluate((optionId) => window.clientTabsPreview.option(optionId)?.data ?? null, id);
/** UI-2 / BW-CT-1: a card's result is drawn in that card, or where the card was once it has left the list. */
const cardResult = (page, id) => page.locator(`[data-option="${id}"] .client-tab__result, [data-option-gone="${id}"] .client-tab__result`);

async function pickStatus(page, scope, t, name) {
  await scope.locator('[data-picker-trigger]').first().click();
  await page.getByRole('option', { name: new RegExp(`^${name}`) }).first().click();
}

async function checkProfile(page, origin, width, lang) {
  const t = T[lang];
  const label = `clienttabs-${width}-${lang}-profile`;
  await open(page, origin, width, `?tab=profile${lang === 'en' ? '&lang=en' : ''}`);
  const basics = await checkBasics(page, label, width, 1);
  if (!(await page.locator('button[data-tone="main"]:visible').textContent()).includes(t.editClient)) throw new Error(`${label}: the main button is not «${t.editClient}»`);
  await page.getByRole('button', { name: t.editPrefs, exact: true }).click();
  await page.getByRole('button', { name: t.savePrefs }).waitFor({ state: 'visible' });
  await checkBasics(page, `${label}-preferences`, width, 1);
  if (!(await page.locator('button[data-tone="main"]:visible').textContent()).includes(t.savePrefs)) throw new Error(`${label}: with the editor open the one main button is not «${t.savePrefs}»`);
  if (!(await page.locator('[data-client-tab="profile"]').textContent()).includes(t.changeFirst)) throw new Error(`${label}: the disabled save has no reason (W7)`);
  return basics;
}

async function checkOptions(page, origin, width, lang) {
  const t = T[lang];
  const label = `clienttabs-${width}-${lang}-options`;
  const q = lang === 'en' ? '&lang=en' : '';
  await open(page, origin, width, `?tab=options${q}`);
  await card(page, OPTION.main).waitFor({ state: 'visible' });
  const basics = await checkBasics(page, label, width, 1);
  if (await card(page, OPTION.eliminated).count()) throw new Error(`${label}: an eliminated option shows before asking`);
  await page.locator('[data-client-tab="options"]').getByRole('button', { name: new RegExp(t.showEliminated) }).click();
  await card(page, OPTION.eliminated).waitFor({ state: 'visible' });
  await page.locator('[data-client-tab="options"]').getByRole('button', { name: new RegExp(t.showEliminated) }).first().click();

  // UI-1: four options fit one page, so there is no pager.
  if (await page.locator('[data-client-tab="options"] .client-tab__pager, [data-client-tab="options"] select').count()) throw new Error(`${label}: a pager or browser dropdown shows for one page`);
  // UI-5: the way into the filters is fully on screen, never cut off in the chip row.
  const moreButton = page.getByRole('button', { name: t.more });
  const box = await moreButton.boundingBox();
  if (!box || box.x < 0 || box.x + box.width > width) throw new Error(`${label}: «${t.more}» is cut off (${JSON.stringify(box)})`);
  // Status in «المزيد من التصفية» becomes a removable chip; «مسح الكل» clears it.
  await moreButton.click();
  const sheet = page.getByRole('dialog', { name: t.more });
  await sheet.waitFor({ state: 'visible' });
  await checkBasics(page, `${label}-filters`, width, 1);
  // UI-3: every choice group in the sheet has a visible label.
  for (const groupLabel of [t.source, t.sort, t.quality]) {
    if (!await sheet.locator('.client-tab__field-label', { hasText: groupLabel }).first().isVisible()) throw new Error(`${label}: the «${groupLabel}» group has no visible label`);
  }
  await pickStatus(page, sheet, t, t.presented);
  // Lesson 5: Arabic-Indic digits and «٬» in a typed price are read as a number.
  await sheet.getByLabel(t.priceFrom).fill('١٬٥٠٠٬٠٠٠');
  await sheet.getByRole('button', { name: new RegExp(t.showResults) }).click();
  await sheet.waitFor({ state: 'detached' });
  if (await card(page, OPTION.presented).count() !== 1 || await card(page, OPTION.main).count()) throw new Error(`${label}: status and price filters did not narrow to the presented option`);
  await page.getByRole('button', { name: t.clearAll, exact: true }).click();
  await card(page, OPTION.main).waitFor({ state: 'visible' });

  // A status change applies at once and is said in place, with the name (W3, DECISION C-D2).
  await pickStatus(page, card(page, OPTION.presented), t, t.interested);
  await cardResult(page, OPTION.presented).waitFor({ state: 'visible' });
  if (!(await cardResult(page, OPTION.presented).textContent()).includes(t.statusSaid)) throw new Error(`${label}: the status change was not said in its card`);
  // The result is where the person is working: on screen, next to the card (not at the top of the options).
  const onScreen = await cardResult(page, OPTION.presented).evaluate((el) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight; });
  if (!onScreen) throw new Error(`${label}: the card's result is off screen`);
  if ((await optionData(page, OPTION.presented)).status !== 'interested') throw new Error(`${label}: the status was not saved`);

  // Eliminate asks for a reason in a sheet with its own one main button.
  await card(page, OPTION.unit).getByRole('button', { name: t.eliminate, exact: true }).click();
  const reasonSheet = page.getByRole('dialog');
  await reasonSheet.getByLabel(t.reason).fill('خارج الميزانية');
  await checkBasics(page, `${label}-eliminate`, width, 1);
  await reasonSheet.getByRole('button', { name: t.eliminateOption }).click();
  await reasonSheet.waitFor({ state: 'detached' });
  const unit = await optionData(page, OPTION.unit);
  if (unit.status !== 'eliminated' || unit.elimination_notes !== 'خارج الميزانية') throw new Error(`${label}: eliminate did not save the reason`);
  // The eliminated card is hidden now; its result stands where it was.
  if (!(await page.locator(`[data-option-gone="${OPTION.unit}"]`).textContent()).includes(t.eliminated)) throw new Error(`${label}: the elimination was not said where the card was`);

  // Removing cannot be undone: it asks first and says so (P3.2, DECISION C-D3).
  await card(page, OPTION.presented).getByRole('button', { name: t.remove }).click();
  const confirm = page.getByRole('dialog');
  await confirm.waitFor({ state: 'visible' });
  if (!(await confirm.textContent()).includes(t.cannotUndo)) throw new Error(`${label}: removing does not say it cannot be undone`);
  if (!await optionData(page, OPTION.presented)) throw new Error(`${label}: removed before confirming`);
  await confirm.getByRole('button', { name: t.remove }).last().click();
  await confirm.waitFor({ state: 'detached' });
  if (await optionData(page, OPTION.presented)) throw new Error(`${label}: the option was not removed`);
  if (!(await cardResult(page, OPTION.presented).textContent()).includes(t.removed)) throw new Error(`${label}: the removal was not said where the card was`);

  // BW-CT-2: the units pop-up stays a legacy modal, so its own legacy dialogs (compare, units PDF) open above it.
  await card(page, OPTION.main).getByRole('button', { name: t.units, exact: true }).click();
  await page.locator('[data-units-popup]').waitFor({ state: 'visible' });
  const nestedOnTop = await page.evaluate(() => {
    const nested = document.createElement('div');
    nested.className = 'modal-overlay';
    nested.setAttribute('data-probe', '');
    nested.innerHTML = '<div style="width:200px;height:200px;background:#fff">probe</div>';
    document.body.appendChild(nested);
    const hit = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
    const onTop = !!hit?.closest('[data-probe]');
    nested.remove();
    return onTop;
  });
  if (!nestedOnTop) throw new Error(`${label}: a nested legacy dialog would open under the units pop-up`);
  await page.keyboard.press('Escape');
  await page.locator('[data-units-popup]').waitFor({ state: 'detached' });

  // Lesson 3: a refused save is said as a refusal, never as a connection failure.
  await open(page, origin, width, `?tab=options&save=fail${q}`);
  await pickStatus(page, card(page, OPTION.presented), t, t.interested);
  // UI-2: the refusal is a FailureBanner with «إعادة المحاولة» in the card that was acted on.
  const banner = card(page, OPTION.presented).locator('.standard-failure-banner');
  await banner.waitFor({ state: 'visible' });
  if (!await banner.getByRole('button', { name: lang === 'ar' ? 'إعادة المحاولة' : 'Try again' }).isVisible()) throw new Error(`${label}: the card's failure has no retry`);
  const failed = await banner.textContent();
  if (!failed.includes(t.refusedSave) && !failed.includes(lang === 'ar' ? 'لم يُحفظ' : 'not saved')) throw new Error(`${label}: the refusal is not in plain words: ${failed}`);
  if (failed.toLowerCase().includes(t.connection)) throw new Error(`${label}: a refusal is called a connection failure`);

  // View only: no status picker, no edit actions on the cards.
  await open(page, origin, width, `?tab=options&access=view${q}`);
  await card(page, OPTION.main).waitFor({ state: 'visible' });
  if (await card(page, OPTION.main).locator('[data-picker-trigger]').count()) throw new Error(`${label}: a view-only person can change the status`);
  await checkBasics(page, `${label}-view-only`, width, 1);
  return basics;
}

async function checkPortals(page, origin, width, lang) {
  const t = T[lang];
  const label = `clienttabs-${width}-${lang}-portals`;
  const q = lang === 'en' ? '&lang=en' : '';
  await open(page, origin, width, `?tab=portals${q}`);
  const portals = page.locator('[data-client-tab="portals"]');
  await portals.waitFor({ state: 'visible' });
  const basics = await checkBasics(page, label, width, 0);
  await portals.getByRole('button', { name: t.history }).click();
  await portals.getByRole('list', { name: t.history }).waitFor({ state: 'visible' });
  await portals.getByRole('button', { name: t.editRegistration }).click();
  const sheet = page.getByRole('dialog');
  if (!await sheet.locator('.client-tab__field-label', { hasText: lang === 'ar' ? 'حالتنا' : 'Our status' }).isVisible()) throw new Error(`${label}: the status group has no visible label`);
  await sheet.getByLabel(t.portalRef).fill('20001');
  await checkBasics(page, `${label}-edit`, width, 1);
  await sheet.getByRole('button', { name: t.saveRegistration }).click();
  await sheet.waitFor({ state: 'detached' });
  await portals.locator('.client-tab__result--done').waitFor({ state: 'visible' });
  const sent = await page.evaluate(() => window.clientTabsPreview.asked.portal.at(-1));
  if (sent?.action !== 'registration_update' || sent.portal_ref !== '20001') throw new Error(`${label}: the edit did not send the new portal ref`);

  await open(page, origin, width, `?tab=portals&portals=refused${q}`);
  await page.locator('.standard-failure-banner').waitFor({ state: 'visible' });
  const refused = await page.locator('.standard-failure-banner').textContent();
  if (!refused.includes(t.refusedRead) || refused.includes(t.offline)) throw new Error(`${label}: a refused read is not worded as a refusal: ${refused}`);
  await open(page, origin, width, `?tab=portals&portals=offline${q}`);
  await page.locator('.standard-failure-banner').waitFor({ state: 'visible' });
  if (!(await page.locator('.standard-failure-banner').textContent()).includes(t.offline)) throw new Error(`${label}: a network failure does not say so`);
  return basics;
}

async function checkActivity(page, origin, width, lang) {
  const t = T[lang];
  const label = `clienttabs-${width}-${lang}-activity`;
  await open(page, origin, width, `?tab=activity${lang === 'en' ? '&lang=en' : ''}`);
  const tab = page.locator('[data-client-tab="activity"]');
  const basics = await checkBasics(page, label, width, 0);
  await tab.getByRole('radio', { name: t.assistant }).click();
  await tab.getByText(t.aiText).waitFor({ state: 'visible' });
  await checkBasics(page, `${label}-assistant`, width, 0);
  await tab.getByRole('radio', { name: lang === 'ar' ? 'آخر الأنشطة' : 'Recent activity' }).click();
  // UI-7: the lead-source disclosure shows a chevron.
  if (!await tab.locator('details summary .client-tab__chevron').first().isVisible()) throw new Error(`${label}: the lead source has no chevron`);
  // UI-4: no stored date is shown as a summary.
  if (/\d{4}-\d{2}-\d{2}T/.test(await tab.textContent())) throw new Error(`${label}: a raw date is shown`);
  const row = page.locator('[data-client-tab="timeline"] .client-tab__row').first();
  const rowKey = await row.getAttribute('data-timeline-row');
  await row.click();
  await page.locator('[data-destination]').waitFor();
  await page.goBack();
  await page.locator('[data-client-tab="timeline"]').waitFor({ state: 'visible' });
  // BW-CT-5 / C2: back returns focus to the row that was opened.
  await page.waitForFunction((key) => document.activeElement?.getAttribute('data-timeline-row') === key, rowKey, { timeout: 5000 })
    .catch(() => { throw new Error(`${label}: back did not return focus to the opened row`); });
  return basics;
}


const R = {
  ar: { approveAll: 'قبول المعروض', approve: 'قبول', focus: 'وضع التركيز', yes: 'نعم', refused: 'رفض الخادم', offline: 'تعذّر الاتصال بالخادم', needs: 'تحتاج صلاحية' },
  en: { approveAll: 'Approve shown', approve: 'Approve', focus: 'Focus mode', yes: 'Yes', refused: 'The server refused', offline: 'Could not reach the server', needs: 'You need' },
};
const REVIEW = { linked: '00000000-0000-4000-8000-000000001101', suggested: '00000000-0000-4000-8000-000000001102' };

/** The Files «AI review» page: one main (approve all), a row approve, focus mode's Yes attaches and approves, refusals. */
async function checkAiReview(page, origin, width, lang) {
  const r = R[lang];
  const label = `clienttabs-${width}-${lang}-ai-review`;
  const q = lang === 'en' ? '&lang=en' : '';
  const go = async (query) => {
    await page.setViewportSize({ width, height: isPhone(width) ? 844 : 900 });
    await page.goto(`${origin}${PREVIEW}?screen=ai-review${query}${q}`, { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts.ready);
  };
  await go('');
  await page.locator(`[data-review-file="${REVIEW.linked}"]`).waitFor({ state: 'visible' });
  const scoped = async (name) => {
    await settle(page, name);
    const inDialog = await page.locator('[role="dialog"]:visible').count() > 0;
    const main = await page.locator(inDialog ? '[role="dialog"] button[data-tone="main"]:visible' : 'button[data-tone="main"]:visible').count();
    if (main !== 1) throw new Error(`${name}: one-main-button found ${main}`);
    const small = await page.locator('[data-files-screen] button, [data-files-screen] a[href], [role="dialog"] button').evaluateAll((elements, phone) => elements
      .filter((e) => !e.closest('[data-foreign-part]'))
      .map((e) => ({ t: e.getAttribute('aria-label') || e.textContent.trim().slice(0, 30), r: e.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0 && (r.height < (phone ? 44 : 40) || (phone && r.width < 44)))
      .map(({ t, r }) => `${t} ${Math.round(r.width)}x${Math.round(r.height)}`), isPhone(width));
    if (small.length) throw new Error(`${name}: tap-size ${small.slice(0, 4).join(', ')}`);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (overflow > 0) throw new Error(`${name}: sideways scroll ${overflow}px`);
    const tiny = await page.locator('[data-files-screen] *').evaluateAll((elements) => elements.filter((e) => e.childNodes.length && [...e.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim()) && parseFloat(getComputedStyle(e).fontSize) < 13).length);
    if (tiny) throw new Error(`${name}: ${tiny} text elements under 13 px`);
  };
  await scoped(label);
  if (!(await page.locator('button[data-tone="main"]:visible').textContent()).includes(r.approveAll)) throw new Error(`${label}: the main button is not «${r.approveAll}»`);
  await page.locator(`[data-review-file="${REVIEW.linked}"]`).getByRole('button', { name: r.approve, exact: true }).click();
  await page.locator(`[data-review-file="${REVIEW.linked}"]`).waitFor({ state: 'detached' });
  if (!(await page.evaluate(() => window.clientTabsPreview.review.approved)).includes(REVIEW.linked)) throw new Error(`${label}: approve did not reach the server`);
  await page.getByRole('button', { name: r.focus }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator(`[data-focus-file="${REVIEW.suggested}"]`).waitFor({ state: 'visible' });
  await scoped(`${label}-focus`);
  await page.getByRole('button', { name: new RegExp(`^${r.yes}`) }).click();
  await page.waitForFunction((fileId) => window.clientTabsPreview.review.approved.includes(fileId), REVIEW.suggested);
  if (!(await page.evaluate(() => window.clientTabsPreview.review.attached)).includes(REVIEW.suggested)) throw new Error(`${label}: «${r.yes}» did not attach the suggested project`);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });

  // BW-CT-3: the file preview opens above focus mode (focus mode steps aside) and focus mode comes back after.
  await go('');
  await page.getByRole('button', { name: r.focus }).click();
  await page.getByRole('dialog').locator('[data-focus-file]').waitFor({ state: 'visible' });
  await page.getByRole('dialog').locator('.files-std__thumb').click();
  await page.locator('[data-focus-file]').waitFor({ state: 'detached' });
  const previewOnTop = await page.evaluate(() => {
    const hit = document.elementFromPoint(window.innerWidth / 2, 30);
    return !hit?.closest('.standard-overlay, .standard-overlay__surface') && !!hit?.closest('.fixed');
  });
  if (!previewOnTop) throw new Error(`${label}: the file preview is not on top of focus mode`);
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').locator('[data-focus-file]').waitFor({ state: 'visible' });
  await page.keyboard.press('Escape');

  // BW-CT-4: a refused approve is said on the file's own card, in plain words.
  await go('&save=fail');
  const linkedCard = page.locator(`[data-review-file="${REVIEW.linked}"]`);
  await linkedCard.getByRole('button', { name: r.approve, exact: true }).click();
  await linkedCard.locator('.standard-failure-banner').waitFor({ state: 'visible' });
  if (!(await linkedCard.locator('.standard-failure-banner').textContent()).includes(r.refused)) throw new Error(`${label}: a refused approve is not said in plain words on its card`);

  await go('&review=refused');
  await page.locator('.standard-failure-banner').waitFor({ state: 'visible' });
  const refused = await page.locator('.standard-failure-banner').textContent();
  if (!refused.includes(r.refused) || refused.includes(r.offline)) throw new Error(`${label}: a refused read is not worded as a refusal: ${refused}`);
  await go('&review=offline');
  await page.locator('.standard-failure-banner').waitFor({ state: 'visible' });
  if (!(await page.locator('.standard-failure-banner').textContent()).includes(r.offline)) throw new Error(`${label}: a network failure does not say so`);

  // Without files.ai_review the decisions stay visible, disabled, with the reason under them (W7, AI-21).
  await go('&access=view');
  await page.locator(`[data-review-file="${REVIEW.linked}"]`).waitFor({ state: 'visible' });
  if (!await page.locator(`[data-review-file="${REVIEW.linked}"]`).getByRole('button', { name: r.approve, exact: true }).isDisabled()) throw new Error(`${label}: approve is live without files.ai_review`);
  if (!(await page.locator('[data-files-screen]').textContent()).includes(r.needs)) throw new Error(`${label}: the missing permission is not said`);
  return 'one main, tap sizes, no sideways scroll, no text under 13 px';
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED client tabs rendered checks: no installed Chromium or Edge browser found';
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
    const outside = [];
    for (const width of [PHONE_WIDTH, 1366]) {
      for (const lang of ['ar', 'en']) {
        const { context, page } = await openSteadyPage(browser, { viewport: { width, height: isPhone(width) ? 844 : 900 } });
        page.on('request', (request) => {
          const target = new URL(request.url());
          if (!['http:', 'https:'].includes(target.protocol)) return;
          if (target.origin !== server.origin || target.pathname.startsWith('/api/') || target.pathname.startsWith('/rest/')) outside.push(request.url());
        });
        try {
          console.log(`ok clienttabs-${width}-${lang}-profile: ${await checkProfile(page, server.origin, width, lang)}; one main with the preference editor open, disabled save says why`);
          console.log(`ok clienttabs-${width}-${lang}-options: ${await checkOptions(page, server.origin, width, lang)}; filters as chips, Arabic digits, status said in place, eliminate with reason, remove asks first, refusal worded, view only`);
          console.log(`ok clienttabs-${width}-${lang}-portals: ${await checkPortals(page, server.origin, width, lang)}; history, edit sends the ref, refused and offline worded apart`);
          console.log(`ok clienttabs-${width}-${lang}-activity: ${await checkActivity(page, server.origin, width, lang)}; channels, assistant history, row opens its record and back returns`);
          console.log(`ok clienttabs-${width}-${lang}-ai-review: ${await checkAiReview(page, server.origin, width, lang)}; approve, focus mode attaches and approves, refused and offline worded apart, files.ai_review reason`);
        } finally {
          await context.close();
        }
      }
    }
    if (outside.length) throw new Error(`requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
    console.log('ok clienttabs preview: no request to another origin, /api or /rest');
    console.log('Client tabs rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(`FAIL client tabs rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
