#!/usr/bin/env node
/*
 * Rendered check for «تغيير المسؤول» (ChangeOwnerWindow), opened from the client page's tools with sample answers, at 390×844,
 * 820×1180 with the side menu open and 1366×900, Arabic and English: only a person who may change the owner finds it; the
 * button waits for a choice; late tasks, the old employee's own number and each open deal's sale are on it; the choice is
 * sent; a client that changed, an employee who is gone and a lost answer say so; a second press after a lost answer has the
 * same key. The window scrolls to its end with every button in reach. CHANGE_OWNER_SHOTS=<folder> saves pictures. Exits 1 on failure.
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { freePort, openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const previewPath = '/design-standard-clientpage-preview.html';
const shots = process.env.CHANGE_OWNER_SHOTS;
const SIZES = [[390, 844, ''], [820, 1180, '&menu=open'], [1366, 900, '&menu=open']];
const WORDS = {
  ar: { tools: 'الأدوات', title: 'تغيير المسؤول', move: 'نقل العميل', nora: /^نورة/, rep: 'مستشار تجريبي', noraName: 'نورة · موظفة تجريبية', employee: 'المسؤول الجديد', late: '1 متأخرة', line: 'يراسل رقم', sale: 'تُحتسب البيعة لـ', cancelled: 'حجز ملغي واحد', duty: 'ما سينتقل', changed: 'تغيّر هذا العميل', unavailable: 'لم يعد هذا الموظف متاحاً', failed: 'لم نتأكد من النقل', done: 'نُقل', away: 'في إجازة حتى', deals: 'الحجوزات المفتوحة' },
  en: { tools: 'Tools', title: 'Change owner', move: 'Move the client', nora: /^Nora/, rep: 'Sample rep', noraName: 'Nora (sample)', employee: 'New employee', late: '1 late', line: 'also writes to', sale: 'The sale counts for', cancelled: '1 cancelled deal', duty: 'What will move', changed: 'this client changed', unavailable: 'no longer available', failed: 'couldn’t confirm the move', done: 'moved to', away: 'On leave until', deals: 'Open deals' },
};

async function startServer() {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: root, stdio: 'ignore', env: { ...process.env, FORCE_COLOR: '0' } });
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Vite exited with code ${child.exitCode}`);
    const ready = await fetch(origin + previewPath, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false);
    if (ready) return { child, origin };
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  child.kill('SIGTERM');
  throw new Error('Vite did not serve the client page preview within 60 seconds');
}

const must = (ok, label, what) => { if (!ok) throw new Error(`${label}: ${what}`); };
let scenes = 0;

async function basics(page, label, width, mains) {
  const found = await page.evaluate((least) => {
    const dialog = document.querySelector('[role="dialog"]'), shown = (e) => e.getBoundingClientRect().width > 0;
    const small = [...dialog.querySelectorAll('button, textarea')].filter(shown).filter((e) => e.getBoundingClientRect().height < least - 0.5).map((e) => `${e.getAttribute('aria-label') || e.textContent.trim()} ${Math.round(e.getBoundingClientRect().height)}`);
    const cut = [...dialog.querySelectorAll('h2, h3, h4, p, button, dd, li')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline').map((e) => e.textContent.trim().slice(0, 40));
    const tiny = [...dialog.querySelectorAll('*')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim()) && parseFloat(getComputedStyle(e).fontSize) < 14 && e.getBoundingClientRect().width > 2).map((e) => e.textContent.trim().slice(0, 30));
    const box = dialog.getBoundingClientRect();
    return { small, cut, tiny, wide: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), inside: box.top >= 0 && box.bottom <= innerHeight + 1 && box.left >= 0 && box.right <= innerWidth + 1, mains: dialog.querySelectorAll('button[data-tone="main"]').length, codes: (dialog.textContent.match(/\b[a-z]+_[a-z_]+\b/) ?? [])[0] };
  }, width < 768 ? 44 : 40);
  must(!found.small.length, label, `too small: ${found.small.join(', ')}`);
  must(!found.cut.length, label, `cut off: ${found.cut.join(', ')}`);
  must(!found.tiny.length, label, `text under 14 px: ${found.tiny.join(', ')}`);
  must(found.wide <= width, label, `sideways scroll ${found.wide} > ${width}`);
  must(found.inside, label, 'the window is past the edge of the screen');
  must(found.mains === mains, label, `${found.mains} main buttons`);
  must(!found.codes, label, `a code on screen: ${found.codes}`);
}

async function scene(page, origin, [width, height, menu], lang, which) {
  const label = `changeowner-${width}-${lang}-${which}`, w = WORDS[lang];
  const query = { many: '&people=many', changed: '&move=changed', unavailable: '&move=unavailable', failed: '&move=failed', plain: '&client=new', modal: '&host=modal' }[which] ?? '';
  await page.setViewportSize({ width, height });
  await page.goto(`${origin}${previewPath}?access=${which === 'denied' ? 'edit' : 'manager'}&lang=${lang}${which === 'modal' ? '' : menu}${query}`, { waitUntil: 'networkidle', timeout: 60000 });
  const dialog = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: w.title, exact: true }) }), button = (name) => dialog.getByRole('button', { name, exact: true });
  const shot = async (name) => { if (!shots) return; await page.evaluate(() => document.fonts.ready); await page.screenshot({ path: `${shots}/${name}-${width}-${lang}.png` }); };
  // As a person does: from the top of the window to its end, with the wheel. The end and every button must be reachable.
  const walk = async (name) => {
    const at = () => dialog.evaluate((e) => { const s = [e, ...e.querySelectorAll('*')].find((x) => x.scrollHeight > x.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(x).overflowY) && x.tagName !== 'TEXTAREA'); return s ? [Math.round(s.scrollTop), Math.round(s.scrollHeight - s.clientHeight)] : [0, 0]; });
    const box = await dialog.boundingBox(); await page.mouse.move(box.x + box.width / 2, box.y + 110);
    for (let i = 0; i < 20 && (await at())[0] > 0; i += 1) { await page.mouse.wheel(0, -400); await page.waitForTimeout(60); }
    await shot(name);
    const [, long] = await at();
    for (let i = 0; i < 30 && (await at())[0] < long - 1; i += 1) { await page.mouse.wheel(0, 300); await page.waitForTimeout(60); }
    must((await at())[0] >= long - 1, label, 'the window does not scroll to its end');
    const hidden = await page.evaluate(() => { const dialog = document.querySelector('[role="dialog"]'); const last = [...dialog.querySelectorAll('.standard-overlay__actions button')].filter((e) => e.getBoundingClientRect().width > 0); return last.filter((e) => { const r = e.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !(r.bottom <= innerHeight && r.top >= 0 && (e === hit || e.contains(hit))); }).map((e) => e.textContent.trim()); });
    const lost = await dialog.evaluate((e) => [...e.querySelectorAll('*')].filter((x) => x.tagName !== 'TEXTAREA' && getComputedStyle(x).overflowY === 'hidden' && x.scrollHeight > x.clientHeight + 1 && x.clientHeight > 40).map((x) => `${x.className} ${x.scrollHeight}/${x.clientHeight}`));
    must(!lost.length, label, `content is cut and cannot be reached: ${lost.join(', ')}`);
    must(!hidden.length, label, `a button cannot be reached: ${hidden.join(', ')}`);
    if (long > 1) await shot(`${name}-end`);
  };
  await page.getByRole('button', { name: w.tools, exact: true }).click();
  const tool = page.getByRole('button', { name: w.title, exact: true });
  if (which === 'denied') { await settle(page, 'tools'); must(await tool.count() === 0, label, 'somebody without the permission finds the tool'); scenes += 1; console.log(`ok ${label}`); return; }
  await tool.waitFor(); await settle(page, 'tools'); if (which === 'full') await shot('0-tools');
  await tool.click(); await dialog.waitFor();
  const main = button(w.move);
  must(await main.isDisabled(), label, 'the button works before a choice');
  if (which === 'many') {
    await dialog.getByRole('button', { name: new RegExp(w.employee) }).click(); await settle(page, 'picker'); await shot('6-many-employees');
    await page.getByRole('option', { name: w.nora }).first().click();
  } else {
    await dialog.getByText(w.away).waitFor(); await settle(page, 'first');
    if (which === 'full' || which === 'plain') { await basics(page, label, width, 1); await walk(which === 'full' ? '1-choose-employee' : 'x-plain-choose'); }
    await dialog.getByRole('radio', { name: w.nora }).first().click();
  }
  await dialog.getByText(w.duty).waitFor(); await page.waitForFunction((name) => ![...document.querySelectorAll('[role="dialog"] button')].find((e) => e.textContent.trim() === name)?.disabled, w.move);
  await settle(page, 'summary');
  const sent = () => page.evaluate(() => window.clientPagePreview.moves);
  if (which === 'plain') { must(await dialog.getByText(w.deals).count() === 0, label, 'deals on a client without one'); await basics(page, label, width, 1); await walk('5-no-deals'); }
  if (which === 'full' || which === 'many' || which === 'modal') {
    await dialog.getByText(w.late).waitFor(); await dialog.getByText(w.line).waitFor(); await dialog.getByText(w.cancelled).waitFor();
    await basics(page, label, width, 1); await walk(which === 'full' ? '2-what-moves' : which === 'modal' ? '8-over-a-follow-up' : '6-chosen');
    const first = dialog.getByRole('radiogroup', { name: w.sale }).first();
    must(await first.getByRole('radio', { name: w.nora }).getAttribute('aria-checked') === 'true', label, 'the new employee is not filled in');
    await first.getByRole('radio', { name: w.rep }).click(); await settle(page, 'credit'); await basics(page, label, width, 1); if (which === 'full') await shot('3-sale-for-the-first-employee');
  }
  const refused = ['changed', 'unavailable', 'failed'].includes(which);
  if (refused) await dialog.getByText(w.cancelled).scrollIntoViewIfNeeded(); // pressed at the window's end, as a person does
  await main.click();
  if (which === 'changed' || which === 'unavailable' || which === 'failed') {
    await dialog.getByText(w[which]).waitFor(); await settle(page, which);
    const seen = await dialog.getByText(w[which]).evaluate((e) => { const r = e.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return e === hit || e.contains(hit); });
    must(seen, label, 'the reason is out of sight after the press');
    await shot(`4-right-after-the-press-${which}`); await basics(page, label, width, which === 'failed' ? 1 : 1); await walk({ changed: '4-refused-changed', unavailable: '4-refused-unavailable', failed: '4-not-confirmed' }[which]);
    if (which === 'unavailable') { must(await main.isDisabled(), label, 'the employee who is gone is still chosen'); await dialog.getByRole('radio', { name: w.nora }).first().click(); }
    await page.waitForFunction((name) => ![...document.querySelectorAll('[role="dialog"] button')].find((e) => e.textContent.trim() === name)?.disabled, w.move); await main.click();
  }
  await dialog.waitFor({ state: 'detached', timeout: 8000 });
  await page.getByRole('status').filter({ hasText: w.done }).first().waitFor(); await page.getByText(w.noraName).first().waitFor(); await settle(page, 'saved');
  if (which === 'full' || which === 'modal') await shot(which === 'full' ? '7-after-saving' : '8-over-a-follow-up-saved');
  const moves = await sent();
  must(moves.length === (['changed', 'unavailable', 'failed'].includes(which) ? 2 : 1), label, `${moves.length} moves sent`);
  if (which === 'failed') must(moves[0].p_reference === moves[1].p_reference, label, 'a second press has another key');
  if (which === 'full') { const deals = moves[0].p_moves[0].deals; must(deals.length === 2 && deals[0].sale_for !== moves[0].p_moves[0].to && deals[1].sale_for === moves[0].p_moves[0].to, label, `the sale sent: ${JSON.stringify(deals)}`); }
  scenes += 1;
  console.log(`ok ${label}`);
}

if (shots) mkdirSync(shots, { recursive: true });
const server = process.env.CHANGE_OWNER_ORIGIN ? { origin: process.env.CHANGE_OWNER_ORIGIN, child: null } : await startServer();
const browser = await chromium.launch({ headless: true, executablePath: process.env.DESIGN_BROWSER_EXE || process.env.REVIEW_BROWSER_EXE || undefined });
let failed = false;
try {
  const { page } = await openSteadyPage(browser);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${server.origin}${previewPath}`, { waitUntil: 'networkidle', timeout: 120000 }); // a fresh Vite bundles the app first
  const only = process.env.ONLY?.split(',');
  for (const size of SIZES) for (const lang of ['ar', 'en']) for (const which of ['full', 'plain', 'many', 'changed', 'unavailable', 'failed', 'modal', 'denied']) {
    if (only && !only.includes(which) && !only.includes(`${size[0]}-${lang}-${which}`)) continue;
    await scene(page, server.origin, size, lang, which).catch(async (e) => { if (shots) await page.screenshot({ path: `${shots}/FAIL-${size[0]}-${lang}-${which}.png` }); throw e; });
  }
  must(!errors.length, 'changeowner', `page errors: ${errors.slice(0, 3).join('; ')}`);
  console.log(`\n${scenes} Change owner scenes passed.`);
} catch (error) {
  failed = true;
  console.error(`FAIL ${error.message}`);
} finally {
  await browser.close();
  server.child?.kill('SIGTERM');
}
process.exit(failed ? 1 : 0);
