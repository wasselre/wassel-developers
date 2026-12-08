#!/usr/bin/env node
/*
 * Rendered check for National Address verification (docs/national-address.md) on sample data only. Starts its own
 * Vite on a free port bound to 127.0.0.1, opens national-address-preview.html at 390 and 1366 wide in Arabic and
 * English, and checks the buyer's section on a deal and the check in a building's Ejar details: the check is never the
 * main button, tap sizes, no sideways scroll, contrast and text size, no cut-off text, no browser dropdown or date box,
 * Latin digits, one h1; and the flows: a wrong number is named on its box, Arabic-Indic digits become Latin, a verified
 * address shows «موثّق من سبل», not found and a refused check say so plainly, a retry is offered only where it can
 * help, the confirmed address stays on screen while another is checked, focus moves to the answer, the first box or
 * back to «تحقق من عنوان آخر» (never to the page), the read's loading, failed and no-access states, a person who may
 * only see the address gets no check, nothing shows without the permission or the service, and in Ejar the check
 * waits for the last check to be read, the street from Saudi Post fills the street box (focus moves there, with a
 * reminder to save) and the button explains when numbers are missing.
 * No request may leave for another origin, /api or /rest. Exits 1 on failure.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { freePort, openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const PREVIEW = '/national-address-preview.html';
const SOURCE = '/src/dev/nationalAddressPreview.tsx';
const WIDTHS = (process.env.NATIONAL_ADDRESS_WIDTHS || '390,1366').split(',').map(Number);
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
  throw new Error('Vite did not serve the National Address preview within 30 seconds');
}

async function open(page, origin, width, lang, query = '') {
  await page.setViewportSize({ width, height: isPhone(width) ? 844 : 900 });
  const q = new URLSearchParams(query);
  if (lang === 'en') q.set('lang', 'en');
  await page.goto(`${origin}${PREVIEW}${q.size ? `?${q}` : ''}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
}

async function checkBasics(page, label, width, mains = 0) {
  await settle(page, label);
  const main = await page.locator('button[data-tone="main"]:visible').count();
  if (main !== mains) throw new Error(`${label}: found ${main} main buttons, expected ${mains} (the check is always secondary)`);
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
  const cut = await page.locator('.standard-button, .standard-status-chip, h1, h2')
    .evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().width > 0 && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.trim().slice(0, 40)));
  if (cut.length) throw new Error(`${label}: cut-off text ${cut.slice(0, 5).join(' | ')}`);
  if (await page.locator('select, input[type="date"], input[type="datetime-local"], input[type="time"]').count()) throw new Error(`${label}: a browser dropdown or date box`);
  if (/[٠-٩۰-۹]/.test(await page.locator('body').textContent())) throw new Error(`${label}: Arabic-Indic digits on screen`);
  return `tap-size (${controls.length}), no-sideways-scroll (${overflow.page}/${overflow.viewport}), contrast (${contrast.checked})`;
}

const W = {
  ar: {
    section: 'العنوان الوطني للمشتري', none: 'لا عنوان وطني موثّق لهذا المشتري بعد', building: 'رقم المبنى (4 أرقام)', postal: 'الرمز البريدي (5 أرقام)',
    additional: 'الرقم الإضافي (4 أرقام)', check: 'تحقق لدى سبل', postalWrong: 'الرمز البريدي 5 أرقام', chip: 'موثّق من سبل', found: 'وجد سبل هذا العنوان',
    street: 'شارع الأمير محمد بن عبدالعزيز', another: 'تحقق من عنوان آخر', stays: 'العنوان الموثّق أعلاه يبقى', cancel: 'إلغاء', notFound: 'لا يجد سبل عنواناً',
    busy: 'سبل مشغول', limit: 'انتهت طلبات التحقق المتاحة لدى سبل', stopped: 'التحقق لدى سبل متوقف الآن', company: 'المتاحة لشركتك هذا الشهر',
    hourly: 'بلغت حد التحقق لهذه الساعة', by: 'سارة (تجربة)', failed: 'لم يُقرأ العنوان الوطني', noAccess: 'هذا المشتري خارج ما تراه', otherNoun: 'المبنى',
    ejarCheck: 'تحقق من الأرقام لدى سبل', useStreet: 'استخدم اسم الشارع', streetBox: 'الشارع', missing: 'اكتب الأرقام الثلاثة كاملة أولاً', changed: 'الأرقام تغيّرت',
    retry: 'إعادة المحاولة', reading: 'جارٍ قراءة آخر تحقق لدى سبل', saveReminder: 'احفظ بيانات إيجار لتبقى',
    off: 'التحقق لدى سبل غير مفعّل هنا بعد', confirmedReason: 'هذه الأرقام موثّقة من سبل',
  },
  en: {
    section: "Buyer's National Address", none: 'This buyer has no confirmed National Address yet', building: 'Building number (4 digits)', postal: 'Postal code (5 digits)',
    additional: 'Additional number (4 digits)', check: 'Check with Saudi Post', postalWrong: 'The postal code is 5 digits', chip: 'Confirmed by Saudi Post',
    found: 'Saudi Post found this address', street: 'شارع الأمير محمد بن عبدالعزيز', another: 'Check another address', stays: 'The confirmed address above stays',
    cancel: 'Cancel', notFound: 'Saudi Post has no address with these numbers', busy: 'Saudi Post is busy', limit: 'checks available for this period are used up',
    stopped: 'checking with Saudi Post is stopped for now', company: "company's Saudi Post checks for this month", hourly: "reached this hour's limit",
    by: 'Sarah (QA)', failed: 'could not be read', noAccess: 'This buyer is outside what you see', otherNoun: 'building',
    ejarCheck: 'Check the numbers with Saudi Post', useStreet: 'Use the street name', streetBox: 'Street', missing: 'Type all three numbers first', changed: 'The numbers changed',
    retry: 'Try again', reading: 'Reading the last check with Saudi Post', saveReminder: 'Save the Ejar details to keep',
    off: 'Checking with Saudi Post is not switched on here yet', confirmedReason: 'These numbers are already confirmed by Saudi Post',
  },
};

const fill = async (page, w, numbers) => {
  await page.getByLabel(w.building).fill(numbers[0]);
  await page.getByLabel(w.postal).fill(numbers[1]);
  await page.getByLabel(w.additional).fill(numbers[2]);
};

/** Where focus is: the focused element's tag, its label or text, and whether it sits inside the given selector. */
const focused = (page, inside) => page.evaluate((selector) => {
  const el = document.activeElement;
  if (!el || el === document.body) return { body: true, inside: false, label: '' };
  const id = el.getAttribute('id');
  const label = (id && document.querySelector(`label[for="${id}"]`)?.textContent) || el.getAttribute('aria-label') || el.textContent || '';
  return { body: false, inside: Boolean(selector && el.closest(selector)), tag: el.tagName, label: label.trim().slice(0, 80) };
}, inside);

/** A refusal offers «إعادة المحاولة» only where trying again now can help (W4, P5.3). */
/** The «verified» status chip, never the greyed reason that also names Saudi Post's confirmation. */
const chip = (page, w) => page.locator('.standard-status-chip').filter({ hasText: w.chip });

/** A button greyed with its reason (rule 3): still in view, not usable. */
const greyed = async (button) => (await button.isDisabled().catch(() => false)) || (await button.getAttribute('aria-disabled')) === 'true';

/** The three number boxes' top edges: one row from tablet width, one column on a phone (OWNER-UI-RULES 16). */
async function numbersLayout(page, w, width, label) {
  const tops = [];
  for (const name of [w.building, w.postal, w.additional]) tops.push(Math.round((await page.getByLabel(name).boundingBox()).y));
  const oneRow = Math.max(...tops) - Math.min(...tops) <= 2;
  if (!isPhone(width) && !oneRow) throw new Error(`${label}: the three numbers are not on one row at ${width} (${tops.join(', ')})`);
  if (isPhone(width) && oneRow) throw new Error(`${label}: the three numbers share one row on a phone`);
  return isPhone(width) ? 'numbers in one column' : 'numbers on one row';
}

async function retryOffered(page) {
  return page.locator('[role="alert"], .brokers-failure, .standard-failure').getByRole('button', { name: W.ar.retry }).or(
    page.locator('[role="alert"], .brokers-failure, .standard-failure').getByRole('button', { name: W.en.retry })).count();
}

async function oneH1(page, label) {
  await page.locator('h1').first().waitFor();
  if (await page.locator('h1').count() !== 1) throw new Error(`${label}: expected one h1`);
}

async function deal(page, origin, width, lang) {
  const w = W[lang];
  const label = `national-address-deal-${width}-${lang}`;
  const done = [];
  await open(page, origin, width, lang);
  await oneH1(page, label);
  await page.getByRole('heading', { name: w.section }).waitFor();
  await page.getByText(w.none).waitFor();
  if (await page.locator('#deal-national-address').getAttribute('aria-labelledby') !== 'deal-national-address-title') throw new Error(`${label}: section heading not linked`);
  done.push(`empty: ${await checkBasics(page, label, width)}, ${await numbersLayout(page, w, width, label)}`);
  // A wrong number is named on its own box (P7.4) and nothing is sent.
  await fill(page, w, ['8228', '123', '2121']);
  await page.getByRole('button', { name: w.check }).click();
  await page.getByText(w.postalWrong).first().waitFor();
  if (await chip(page, w).count()) throw new Error(`${label}: a wrong number was verified`);
  done.push('wrong number named');
  // Arabic-Indic digits typed on a phone become Latin (B6.1); a verified address shows with its chip.
  await page.getByLabel(w.postal).fill('١٢٦٤٣');
  if (await page.getByLabel(w.postal).inputValue() !== '12643') throw new Error(`${label}: digits were not made Latin`);
  await page.getByRole('button', { name: w.check }).click();
  await chip(page, w).waitFor();
  await page.getByText(w.found).waitFor();
  await page.getByText(w.street).first().waitFor();
  let at = await focused(page, '#deal-national-address');
  if (at.body || !at.inside) throw new Error(`${label}: focus left the section after a verified check (${JSON.stringify(at)})`);
  done.push(`verified: ${await checkBasics(page, `${label}-verified`, width)}`);
  // Checking another address keeps the confirmed one on screen until Saudi Post finds the new one; focus goes to the
  // first box, and cancel closes the form and returns focus to «تحقق من عنوان آخر».
  await page.getByRole('button', { name: w.another }).click();
  await page.getByText(w.stays).waitFor();
  if (!await chip(page, w).isVisible() || !await page.getByText(w.street).first().isVisible()) throw new Error(`${label}: the confirmed address was hidden while checking another`);
  at = await focused(page);
  if (!at.label.includes(w.building)) throw new Error(`${label}: focus did not move to the building number (${JSON.stringify(at)})`);
  await page.getByRole('button', { name: w.cancel, exact: true }).click();
  await page.getByRole('button', { name: w.another }).waitFor();
  if (await page.getByLabel(w.building).count()) throw new Error(`${label}: cancel left the form open`);
  at = await focused(page);
  if (!at.label.includes(w.another)) throw new Error(`${label}: focus did not return to «${w.another}» (${JSON.stringify(at)})`);
  done.push('another address keeps the confirmed one + cancel, with focus');
  // Not found and refusals say so in plain words (W4).
  await open(page, origin, width, lang, 'answer=not_found');
  await fill(page, w, ['8228', '12643', '2121']);
  await page.getByRole('button', { name: w.check }).click();
  await page.getByText(w.notFound).waitFor();
  if (await chip(page, w).count()) throw new Error(`${label}: not found shows a chip`);
  done.push(`not found: ${await checkBasics(page, `${label}-not-found`, width)}`);
  for (const [answer, words, retry] of [['busy', w.busy, true], ['offline', null, true], ['limit', w.limit, false], ['stopped', w.stopped, false],
    ['company', w.company, false], ['hourly', w.hourly, false]]) {
    await open(page, origin, width, lang, `answer=${answer}`);
    await fill(page, w, ['8228', '12643', '2121']);
    await page.getByRole('button', { name: w.check }).click();
    if (words) await page.getByText(words).waitFor();
    else await page.locator('.brokers-failure').waitFor();
    if (Boolean(await retryOffered(page)) !== retry) throw new Error(`${label}: ${answer} ${retry ? 'offers no' : 'offers a'} retry`);
  }
  done.push(`refused, retry only for busy and offline: ${await checkBasics(page, `${label}-refused`, width)}`);
  // Already confirmed: who checked it and when.
  await open(page, origin, width, lang, 'saved=1');
  await chip(page, w).waitFor();
  await page.getByText(w.by).waitFor();
  done.push(`saved: ${await checkBasics(page, `${label}-saved`, width)}`);
  // The read's own states.
  await open(page, origin, width, lang, 'state=failed');
  await page.getByText(w.failed).waitFor();
  done.push(`failed: ${await checkBasics(page, `${label}-failed`, width)}`);
  await open(page, origin, width, lang, 'state=no-access');
  await page.getByText(w.noAccess).waitFor();
  if ((await page.locator('#deal-national-address').textContent()).includes(w.otherNoun)) throw new Error(`${label}: no-access names a building on a deal`);
  await open(page, origin, width, lang, 'state=loading');
  await page.locator('#deal-national-address [class*="standard-loading"]').first().waitFor({ timeout: 5000 });
  done.push('loading, no-access');
  // Seeing the address is its own permission: the address shows, with no check (Sales national_address.view only).
  await open(page, origin, width, lang, 'access=view&saved=1');
  await chip(page, w).waitFor();
  if (await page.getByRole('button', { name: w.another }).count() || await page.getByLabel(w.building).count()) throw new Error(`${label}: view only offers a check`);
  done.push(`view only: ${await checkBasics(page, `${label}-view`, width)}`);
  await open(page, origin, width, lang, 'access=view');
  await page.getByText(w.none).waitFor();
  if (await page.getByLabel(w.building).count()) throw new Error(`${label}: view only offers the numbers form`);
  // Served but not switched on (no key on this deployment): the form stays in view, greyed with the reason (rule 3).
  await open(page, origin, width, lang, 'ready=0');
  await page.getByText(w.off).first().waitFor();
  if (!await greyed(page.getByRole('button', { name: w.check }))) throw new Error(`${label}: the check is usable while not switched on`);
  if (!await page.getByLabel(w.building).isDisabled()) throw new Error(`${label}: the numbers take typing while not switched on`);
  await open(page, origin, width, lang, 'ready=0&saved=1');
  await chip(page, w).waitFor();
  if (!await greyed(page.getByRole('button', { name: w.another }))) throw new Error(`${label}: another address can be checked while not switched on`);
  done.push(`not switched on: ${await checkBasics(page, `${label}-off`, width)}`);
  // Without the permission or the service, nothing shows (rules 1 and 10).
  for (const q of ['access=none', 'service=off']) {
    await open(page, origin, width, lang, q);
    await oneH1(page, `${label}-${q}`);
    if (await page.locator('#deal-national-address').count()) throw new Error(`${label}: the section shows with ${q}`);
  }
  done.push('hidden without permission or service');
  return done.join('; ');
}

async function ejar(page, origin, width, lang) {
  const w = W[lang];
  const label = `national-address-ejar-${width}-${lang}`;
  const done = [];
  await open(page, origin, width, lang, 'screen=ejar');
  await oneH1(page, label);
  const check = page.getByRole('button', { name: w.ejarCheck });
  await check.waitFor();
  done.push(`ready: ${await checkBasics(page, label, width, 1)}`);
  // A verified address, and Saudi Post's street fills the street box (saved with the screen's main button).
  await check.click();
  await chip(page, w).waitFor();
  await page.getByText(w.found).waitFor();
  let at = await focused(page, '[data-national-address-check]');
  if (at.body || !at.inside) throw new Error(`${label}: focus left the check after a verified answer (${JSON.stringify(at)})`);
  await page.getByRole('button', { name: new RegExp(w.useStreet) }).click();
  if (await page.getByLabel(w.streetBox, { exact: true }).inputValue() !== w.street) throw new Error(`${label}: the street box was not filled`);
  if (await page.getByRole('button', { name: new RegExp(w.useStreet) }).count()) throw new Error(`${label}: the street offer stayed after use`);
  at = await focused(page);
  if (at.label !== w.streetBox) throw new Error(`${label}: focus did not move to the street box (${JSON.stringify(at)})`);
  await page.getByText(w.saveReminder).waitFor();
  // The check stays in view once confirmed, greyed with the reason (rule 3).
  if (!await greyed(page.getByRole('button', { name: w.ejarCheck }))) throw new Error(`${label}: the check is usable on confirmed numbers`);
  await page.getByText(w.confirmedReason).first().waitFor();
  done.push(`verified + street: ${await checkBasics(page, `${label}-verified`, width, 1)}`);
  // Changing a number sets the confirmation aside; a missing number explains the disabled button (W7).
  await page.getByLabel(w.postal).fill('');
  await page.getByText(w.missing).first().waitFor();
  if (!await page.getByRole('button', { name: w.ejarCheck }).isDisabled().catch(() => false)
    && await page.getByRole('button', { name: w.ejarCheck }).getAttribute('aria-disabled') !== 'true') throw new Error(`${label}: the check is not disabled with numbers missing`);
  done.push('missing numbers explained');
  await open(page, origin, width, lang, 'screen=ejar&answer=not_found');
  await page.getByRole('button', { name: w.ejarCheck }).click();
  await page.getByText(w.notFound).waitFor();
  done.push(`not found: ${await checkBasics(page, `${label}-not-found`, width, 1)}`);
  for (const [answer, words, retry] of [['busy', w.busy, true], ['limit', w.limit, false], ['hourly', w.hourly, false]]) {
    await open(page, origin, width, lang, `screen=ejar&answer=${answer}`);
    await page.getByRole('button', { name: w.ejarCheck }).click();
    await page.getByText(words).waitFor();
    if (Boolean(await retryOffered(page)) !== retry) throw new Error(`${label}: ${answer} ${retry ? 'offers no' : 'offers a'} retry`);
  }
  done.push('refused, retry only when busy');
  // While the last check is read, the check waits and says why (no call spent on numbers already confirmed).
  await open(page, origin, width, lang, 'screen=ejar&state=loading&saved=1');
  await page.getByText(w.reading).first().waitFor();
  const waiting = page.getByRole('button', { name: w.ejarCheck });
  if (!await waiting.isDisabled().catch(() => false) && await waiting.getAttribute('aria-disabled') !== 'true') throw new Error(`${label}: the check is clickable while the last check is read`);
  done.push('waits for the last check');
  await open(page, origin, width, lang, 'screen=ejar&saved=1');
  await chip(page, w).waitFor();
  await page.getByLabel(w.building).fill('8229');
  await page.getByText(w.changed).waitFor();
  if (await chip(page, w).count()) throw new Error(`${label}: the chip stayed after the numbers changed`);
  done.push('saved, then numbers changed');
  // Arabic-Indic digits in the Ejar number boxes become Latin as typed (B6.1), as on the deal.
  await page.getByLabel(w.building).fill('٨٢٣٠');
  if (await page.getByLabel(w.building).inputValue() !== '8230') throw new Error(`${label}: Ejar digits were not made Latin`);
  done.push('digits made Latin');
  await open(page, origin, width, lang, 'screen=ejar&ready=0');
  await page.getByText(w.off).first().waitFor();
  if (!await greyed(page.getByRole('button', { name: w.ejarCheck }))) throw new Error(`${label}: the check is usable while not switched on`);
  done.push(`not switched on: ${await checkBasics(page, `${label}-off`, width, 1)}`);
  await open(page, origin, width, lang, 'screen=ejar&access=none');
  await oneH1(page, `${label}-none`);
  if (await page.locator('[data-national-address-check]').count()) throw new Error(`${label}: the check shows without the permission`);
  done.push('hidden without permission');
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
        console.log(`ok national-address-deal-${width}-${lang}: ${await deal(page, server.origin, width, lang)}`);
        console.log(`ok national-address-ejar-${width}-${lang}: ${await ejar(page, server.origin, width, lang)}`);
      } finally { await context.close(); }
    }
  }
  if (outside.length) throw new Error(`requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
  console.log('ok national-address preview: no request to another origin, /api or /rest');
  console.log('National Address rendered checks passed.');
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  if (child) child.kill('SIGTERM');
}
