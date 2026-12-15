#!/usr/bin/env node
/*
 * Rendered check for «تقاعد» with its reason and the day of return (RetireWindow, docs/client-retire.md) on sample data, at
 * 390×844, 820×1180 with the side menu open and 1366×900, Arabic and English: the same window from the client's page, the full
 * form and the delete warning; no reason holds the button; only days after today can be chosen; a refused save keeps what was
 * typed; the retired client's card, the activity with the history, and the follow-up of a client who returned. Tap sizes, text
 * sizes, no sideways scroll, nothing cut, every window reachable to its end. CLIENT_RETIRE_SHOTS=<folder> saves pictures.
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { freePort, openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const CLIENT = '/design-standard-clientpage-preview.html', RECORDS = '/design-standard-records-preview.html', TASK = '/design-standard-followups-preview.html', LIST = '/client-pagination-preview.html';
const shots = process.env.CLIENT_RETIRE_SHOTS;
const SIZES = [[390, 844, ''], [820, 1180, '&menu=open'], [1366, 900, '&menu=open']];
const WORDS = {
  ar: { tools: 'الأدوات', retire: 'تقاعد', action: 'تقاعد العميل', reason: /^السبب/, first: 'اكتب السبب أولاً.', day: /تاريخ الرجوع/, today: /^اليوم/, tomorrow: /^غد/, other: 'تاريخ آخر', none: 'لا تصل للعميل أي رسالة', note: 'يشتري بعد انتهاء العام الدراسي', unretire: 'إعادة تنشيط', activity: 'النشاط', back: 'عاد العميل نشطًا', agreed: 'في التاريخ المتفق عليه', gone: 'تقاعد العميل', refused: 'تعذّر|لم يُحفظ|The preview refused', returned: 'عاد هذا العميل في التاريخ المتفق عليه', undo: 'تراجع', table: 'جدول', show: /إظهار المتقاعدين/, all: 'كل العملاء', mark: 'متقاعد', returns: (y) => `يعود في 1 يونيو ${y}`, leasing: 'حُوّل لفريق التأجير', repeat: 'أُضيف إلى الطلب المفتوح لدى فريق التأجير', leasingNote: 'قرب محطة المترو' },
  en: { tools: 'Tools', retire: 'Retire', action: 'Retire the client', reason: /^Reason/, first: 'Write the reason first.', day: /Return to them on/, today: /^Today/, tomorrow: /^Tomorrow/, other: 'Another date', none: 'The client gets no message', note: 'Buying after the school year', unretire: 'Un-retire', activity: 'Activity', back: 'Client active again', agreed: 'On the agreed day', gone: 'Client retired', refused: 'refused|not saved|Not saved', returned: 'This client returned on the agreed day', undo: 'Undo', table: 'Table', show: /Show retired/, all: 'All Clients', mark: 'Retired', returns: (y) => `Returns 1 June ${y}`, leasing: 'Sent to the leasing team', repeat: 'Added to the request already open with the leasing team', leasingNote: 'near the metro' },
};

async function startServer() {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: root, stdio: 'ignore', env: { ...process.env, FORCE_COLOR: '0' } });
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Vite exited with code ${child.exitCode}`);
    if (await fetch(origin + CLIENT, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false)) return { child, origin };
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  child.kill('SIGTERM');
  throw new Error('Vite did not serve the preview within 60 seconds');
}

const must = (ok, label, what) => { if (!ok) throw new Error(`${label}: ${what}`); };
let scenes = 0;

async function basics(page, label, width, scope) {
  const found = await page.evaluate(([least, selector]) => {
    const box = document.querySelector(selector), shown = (e) => e.getBoundingClientRect().width > 0;
    const small = [...box.querySelectorAll('button, textarea')].filter(shown).filter((e) => e.getBoundingClientRect().height < least - 0.5).map((e) => `${e.getAttribute('aria-label') || e.textContent.trim()} ${Math.round(e.getBoundingClientRect().height)}`);
    const cut = [...box.querySelectorAll('h1, h2, h3, p, button, dd, dt')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline' && !e.classList.contains('standard-visually-hidden')).map((e) => e.textContent.trim().slice(0, 40));
    const tiny = [...box.querySelectorAll('*')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim()) && parseFloat(getComputedStyle(e).fontSize) < 14 && e.getBoundingClientRect().width > 2).map((e) => e.textContent.trim().slice(0, 30));
    const r = box.getBoundingClientRect();
    return { small, cut, tiny, wide: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), inside: r.left >= 0 && r.right <= innerWidth + 1 };
  }, [width < 768 ? 44 : 40, scope]);
  must(!found.small.length, label, `too small: ${found.small.join(', ')}`);
  must(!found.cut.length, label, `cut off: ${found.cut.join(', ')}`);
  must(!found.tiny.length, label, `text under 14 px: ${found.tiny.join(', ')}`);
  must(found.wide <= width, label, `sideways scroll ${found.wide} > ${width}`);
  must(found.inside, label, 'past the edge of the screen');
}

async function run(page, origin, [width, height, menu], lang) {
  const w = WORDS[lang], label = (what) => `clientretire-${width}-${lang}-${what}`, done = (what) => { scenes += 1; console.log(`ok ${label(what)}`); };
  await page.setViewportSize({ width, height });
  const go = (path, query) => page.goto(`${origin}${path}?lang=${lang}${menu}&${query}`, { waitUntil: 'networkidle', timeout: 90000 });
  const shot = async (name) => { if (!shots) return; await page.evaluate(() => document.fonts.ready); await page.screenshot({ path: `${shots}/${name}-${width}-${lang}.png` }); };
  const dialog = page.getByRole('dialog'), reason = dialog.getByLabel(w.reason), main = dialog.getByRole('button', { name: w.action, exact: true });
  const off = async () => await main.isDisabled() || await main.getAttribute('aria-disabled') === 'true';
  // To the end of the window, with the wheel, as a person does: its button must be reachable.
  const walk = async (name) => {
    await settle(page, name); await shot(name);
    const at = () => dialog.evaluate((e) => { const s = [e, ...e.querySelectorAll('*')].find((x) => x.scrollHeight > x.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(x).overflowY) && x.tagName !== 'TEXTAREA'); return s ? s.scrollHeight - s.clientHeight - s.scrollTop : 0; });
    const box = await dialog.boundingBox(), long = (await at()) > 1; await page.mouse.move(box.x + box.width / 2, box.y + 30);
    for (let i = 0; i < 20 && (await at()) > 1; i += 1) { await page.mouse.wheel(0, 300); await page.waitForTimeout(50); }
    must((await at()) <= 1, label(name), 'the window does not scroll to its end');
    const r = await main.boundingBox(); must(r && r.y >= 0 && r.y + r.height <= height + 1, label(name), 'the button cannot be reached');
    if (long) await shot(`${name}-end`);
  };
  const openFromPage = async () => { await page.getByRole('button', { name: w.tools }).click(); await dialog.getByRole('button', { name: w.retire, exact: true }).click(); await reason.waitFor(); };
  const retired = () => page.evaluate(() => { const c = [...document.querySelectorAll('[data-client-retired]')][0]; return c?.textContent ?? ''; });

  // 1. From the client's page: empty, the day's choices, filled, saved, and what the page says then.
  await go(CLIENT, 'client=late'); await page.locator('.client-page__next').waitFor(); await openFromPage();
  must(await off(), label('window'), 'the button works without a reason'); must((await dialog.textContent()).includes(w.first), label('window'), 'it does not say the reason is missing');
  must(((await dialog.locator('[data-client-retire]').innerText()).match(/\*/g) ?? []).length === 1, label('window'), 'one asterisk marks the required box');
  must((await dialog.textContent()).includes(w.none), label('window'), 'it does not say the client gets no message');
  await basics(page, label('window'), width, '[role="dialog"]'); await walk('1-window');
  await reason.fill('   '); must(await off(), label('window'), 'spaces count as a reason');
  await reason.fill(w.note); must(!await off(), label('window'), 'a reason alone is not enough'); done('window');
  await dialog.getByRole('button', { name: w.day }).first().click(); await settle(page, 'day'); await shot('2-day');
  const today = dialog.getByRole('button', { name: w.today }).first();
  must(!await today.count() || await today.isDisabled() || await today.getAttribute('aria-disabled') === 'true', label('day'), 'today can be chosen');
  await dialog.getByRole('button', { name: w.tomorrow }).first().click(); await reason.waitFor(); must((await reason.inputValue()) === w.note, label('day'), 'the reason is lost after choosing the day'); done('day');
  await basics(page, label('filled'), width, '[role="dialog"]'); await walk('3-filled');
  await main.click(); await dialog.waitFor({ state: 'detached' });
  const saved = await page.evaluate(() => window.clientPagePreview.client('00000000-0000-4000-8000-000000000201').data);
  const tomorrow = new Date(Date.now() + 27 * 3600_000).toISOString().slice(0, 10);
  must(saved.is_retired === true && saved.retired_note === w.note && saved.retired_return_on === tomorrow, label('filled'), `saved ${saved.retired_note} ${saved.retired_return_on}`);
  must((await retired()).includes(w.note), label('filled'), 'the page does not say why'); done('filled');

  // 2. The retired client's card, then their activity with the history.
  await go(CLIENT, 'client=retired&why=1&history=1'); await page.locator('[data-client-retired]').waitFor(); await settle(page, 'card');
  must((await retired()).includes(w.note), label('card'), 'the reason is missing'); await basics(page, label('card'), width, '.client-page__next'); await shot('4-retired-client'); done('card');
  await page.getByRole('tab', { name: w.activity, exact: true }).or(page.getByRole('button', { name: w.activity, exact: true })).first().click();
  await page.locator('[data-client-moment]').first().waitFor(); const moments = await page.locator('[data-client-moment]').allTextContents();
  must(moments.length === 2 && moments[0].includes(w.back) && moments[0].includes(w.agreed) && moments[1].includes(w.gone) && moments[1].includes(w.note), label('history'), moments.join(' | '));
  await page.locator('[data-client-moment]').last().scrollIntoViewIfNeeded(); await settle(page, 'history'); await basics(page, label('history'), width, '[data-client-tab="activity"]'); await shot('5-activity'); done('history');
  // «حُوّل لفريق التأجير»: the newest first, the repeat says where it went, the long note wraps on the screen.
  await go(CLIENT, 'leasing=1'); await page.getByRole('tab', { name: w.activity, exact: true }).or(page.getByRole('button', { name: w.activity, exact: true })).first().click();
  await page.locator('[data-client-moment^="leasing-"]').first().waitFor(); const sends = await page.locator('[data-client-moment^="leasing-"]').allTextContents();
  must(sends.length === 2 && sends[0].includes(w.leasing) && sends[0].includes(w.repeat) && sends[1].includes(w.leasing) && sends[1].includes(w.leasingNote), label('leasing'), sends.join(' | '));
  await page.locator('[data-client-moment^="leasing-"]').last().scrollIntoViewIfNeeded(); await settle(page, 'leasing'); await basics(page, label('leasing'), width, '[data-client-tab="activity"]'); await shot('5b-leasing'); done('leasing');
  // Brought back by hand, and "Undo" puts the same retirement back.
  await go(CLIENT, 'client=retired&why=1'); await page.locator('[data-client-retired]').waitFor(); await page.locator('.client-page__next').getByRole('button', { name: w.unretire }).click();
  await page.locator('[data-client-retired]').waitFor({ state: 'detached' }); await page.getByRole('button', { name: w.undo, exact: true }).click(); await page.locator('[data-client-retired]').waitFor();
  must((await retired()).includes(w.note), label('undo'), 'undo lost the reason'); done('undo');

  // 3. A refused save: the window stays, says so and keeps what was typed.
  await go(CLIENT, 'client=late&save=fail'); await page.locator('.client-page__next').waitFor(); await openFromPage(); await reason.fill(w.note); await main.click();
  await dialog.locator('.standard-failure-banner').waitFor(); must((await reason.inputValue()) === w.note, label('refused'), 'what was typed is lost'); await basics(page, label('refused'), width, '[role="dialog"]'); await walk('6-refused'); done('refused');

  // 4. The delete warning and the full form: the same window.
  await go(RECORDS, 'list=clients'); await page.locator('[data-model="clients"]').waitFor(); const table = page.getByRole('radio', { name: w.table, exact: true }); if (await table.getAttribute('aria-checked') !== 'true') await table.click();
  const held = page.locator('[data-linked-delete]').first();
  await held.click(); await reason.waitFor(); must(await off(), label('delete'), 'the button works without a reason'); must(await dialog.locator('[data-linked-held]').isVisible(), label('delete'), 'it does not say why the client is not deleted');
  await reason.fill(w.note); await basics(page, label('delete'), width, '[role="dialog"]'); await walk('7-delete-warning');
  const id = await dialog.locator('[data-client-retire]').getAttribute('data-client-retire'); await main.click(); await dialog.waitFor({ state: 'detached' });
  must(await page.evaluate((x) => window.recordsPreview.client(x).data.retired_note, id) === w.note, label('delete'), 'the reason was not saved'); done('delete');
  await go(RECORDS, 'list=clients&start=linked'); await page.locator('[data-retire-instead]').click(); await reason.waitFor(); must(await off(), label('form'), 'the button works without a reason');
  await reason.fill(w.note); await walk('8-full-form'); await main.click(); await dialog.waitFor({ state: 'detached' }); await page.locator('[data-retire-instead]').waitFor({ state: 'detached' }); done('form');

  // 5. The day came: the follow-up says why they had been retired.
  await go(TASK, 'task=returned'); const line = page.locator('.fu-notice').filter({ hasText: w.returned }); await line.waitFor(); must(await line.evaluate((e) => e.childNodes.length) === 1, label('returned'), 'the line breaks into columns'); await line.scrollIntoViewIfNeeded(); await settle(page, 'returned'); await shot('9-follow-up'); done('returned');

  // 6. The clients list: the day beside "Retired", and nothing for a retired client without one.
  await page.goto(`${origin}${LIST}?retired=1&lang=${lang}${menu}#/model/clients`, { waitUntil: 'networkidle', timeout: 90000 });
  await page.getByRole('button', { name: w.show }).click(); await page.getByRole('button', { name: w.all, exact: true }).first().click(); await settle(page, 'list');
  const rows = await page.locator('[role="button"]').filter({ hasText: w.mark }).allTextContents(), year = new Date().getFullYear() + 1;
  must(rows.length === 4 && rows[0].includes(w.returns(year)) && !/يعود|Returns/.test(rows[1]) && /يعود|Returns/.test(rows[2]) && !/يعود|Returns/.test(rows[3]), label('list'), rows.join(' | '));
  must(await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth)) <= width, label('list'), 'sideways scroll'); must(!/Synthetic/.test(rows.join('')), label('list'), 'the reason is in the list');
  await page.locator('[role="button"]').filter({ hasText: w.mark }).first().scrollIntoViewIfNeeded(); await shot('10-clients-list'); if (width < 768) { await page.mouse.move(width / 2, 500); await page.mouse.wheel(0, 500); await page.waitForTimeout(200); await shot('10-clients-list-end'); } done('list');
}

if (shots) mkdirSync(shots, { recursive: true });
const server = process.env.CLIENT_RETIRE_ORIGIN ? { origin: process.env.CLIENT_RETIRE_ORIGIN, child: null } : await startServer();
const browser = await chromium.launch({ headless: true, executablePath: process.env.DESIGN_BROWSER_EXE || process.env.REVIEW_BROWSER_EXE || undefined });
let failed = false;
try {
  const { page } = await openSteadyPage(browser);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  for (const path of [CLIENT, RECORDS, TASK]) await page.goto(`${server.origin}${path}`, { waitUntil: 'networkidle', timeout: 120000 }); // a fresh Vite bundles the app first
  const only = process.env.ONLY?.split(',');
  for (const size of SIZES) for (const lang of ['ar', 'en']) if (!only || only.includes(`${size[0]}-${lang}`)) await run(page, server.origin, size, lang);
  must(!errors.length, 'clientretire', `page errors: ${errors.slice(0, 3).join('; ')}`);
  console.log(`\n${scenes} retire scenes passed.`);
} catch (error) {
  failed = true;
  console.error(`FAIL ${error.message}`);
} finally {
  await browser.close();
  server.child?.kill('SIGTERM');
}
process.exit(failed ? 1 : 0);
