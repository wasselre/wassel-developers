#!/usr/bin/env node
/*
 * Rendered check for the answer window (OpenReplyWindow): somebody who was only given a customer's reply opens the
 * conversation, reads it and answers. On its sample-data preview, at 390×844, 820×1180 and 1366×900, Arabic and English:
 * whose client it is and where a file is asked for, the customer's picture, older messages, sending once, the 30 minutes,
 * the typed text kept when sending fails or the reply is gone, no status, tag, file or undo control, tap sizes, no sideways
 * scroll, no cut-off button. OPEN_REPLY_SHOTS=<folder> saves pictures. Exits 1 on failure.
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { freePort, openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const previewPath = '/design-standard-openreply-preview.html';
const shots = process.env.OPEN_REPLY_SHOTS;
const SIZES = [[390, 844, ''], [820, 1180, '&menu=open'], [1366, 900, '&menu=open']];
const WORDS = {
  ar: { title: 'الرد على العميل', owner: 'هذا العميل لدى نورة السالم.', rest: 'لإرسال ملف أو مشروع، اطلب ذلك من نورة السالم.', box: 'ردّك', send: 'إرسال الرد', older: 'تحميل الرسائل الأقدم', first: 'رسالة قديمة 1', until: 'يمكنك إكمال ردّك حتى', given: 'لم يعد هذا الرد لك: أُغلق، أو انتقل إلى زميل.', over: 'انتهت الدقائق الثلاثون', copy: 'نسخ النص', failed: 'لم يُرسل ردّك، وما زال نصه هنا.', official: 'مرّت 24 ساعة', stopped: 'أوقف العميل الرسائل التلقائية', right: 'لا تملك صلاحية', text: 'الدفعة الأولى 10%، وهل يناسبك موعد يوم السبت؟', close: 'إغلاق', open: 'فتح المحادثة' },
  en: { title: 'Answer the customer', owner: 'This client is with Nora Alsalem.', rest: 'To send a file or a project, ask Nora Alsalem.', box: 'Your answer', send: 'Send the answer', older: 'Load older messages', first: 'Older message 1', until: 'You can finish your answer until', given: 'This answer is no longer yours: it was closed, or given to a colleague.', over: 'The 30 minutes after your answer are over', copy: 'Copy the text', failed: 'Your answer was not sent. Its text is still here.', official: 'more than 24 hours old', stopped: 'The customer stopped automatic messages', right: 'You do not have permission', text: 'The first payment is 10%. Does Saturday suit you for a visit?', close: 'Close', open: 'Open conversation' },
};

async function startServer() {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: root, stdio: 'ignore', env: { ...process.env, FORCE_COLOR: '0' } });
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Vite exited with code ${child.exitCode}`);
    const ready = await fetch(origin + previewPath, { signal: AbortSignal.timeout(1500) }).then((r) => r.text()).then((t) => t.includes('openReplyPreview'), () => false);
    if (ready) return { child, origin };
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  child.kill('SIGTERM');
  throw new Error('Vite did not serve the answer window preview within 30 seconds');
}

const must = (ok, label, what) => { if (!ok) throw new Error(`${label}: ${what}`); };
const count = { checks: 0 };

async function basics(page, label, width) {
  const found = await page.evaluate((least) => {
    const dialog = document.querySelector('[role="dialog"]');
    const visible = [...dialog.querySelectorAll('button, textarea')].filter((e) => e.getBoundingClientRect().width > 0 && !e.classList.contains('standard-overlay__backdrop'));
    const small = visible.filter((e) => { const r = e.getBoundingClientRect(); return r.height < least - 0.5; }).map((e) => `${e.getAttribute('aria-label') || e.textContent.trim()} ${Math.round(e.getBoundingClientRect().height)}`);
    const cut = [...dialog.querySelectorAll('h2, p, button')].filter((e) => getComputedStyle(e).overflow !== 'visible' && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.trim().slice(0, 40));
    const box = dialog.getBoundingClientRect();
    const tiny = [...dialog.querySelectorAll('*')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim()) && parseFloat(getComputedStyle(e).fontSize) < 13 && e.getBoundingClientRect().width > 2).map((e) => e.textContent.trim().slice(0, 30));
    return { small, cut, tiny, wide: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), inside: box.top >= 0 && box.bottom <= innerHeight + 1 && box.left >= 0 && box.right <= innerWidth + 1, mains: dialog.querySelectorAll('button[data-tone="main"]').length };
  }, width < 768 ? 44 : 40);
  must(!found.small.length, label, `too small: ${found.small.join(', ')}`);
  must(!found.cut.length, label, `cut off: ${found.cut.join(', ')}`);
  must(!found.tiny.length, label, `text under 13 px: ${found.tiny.join(', ')}`);
  must(found.wide <= width, label, `sideways scroll ${found.wide} > ${width}`);
  must(found.inside, label, 'the window is past the edge of the screen');
  must(found.mains === 1, label, `${found.mains} main buttons`);
}

async function scene(page, origin, [width, height, menu], lang, state) {
  const label = `openreply-${width}-${lang}-${state}`;
  const w = WORDS[lang];
  await page.setViewportSize({ width, height });
  await page.goto(`${origin}${previewPath}?state=${state}&lang=${lang}${menu}`, { waitUntil: 'networkidle' });
  await page.evaluate(() => { localStorage.clear(); });
  await page.reload({ waitUntil: 'networkidle' });
  const dialog = page.getByRole('dialog');
  await dialog.getByText(w.owner).waitFor();
  await page.evaluate(() => document.fonts.ready);
  await settle(page, state);
  const box = dialog.getByLabel(w.box, { exact: true });
  const send = dialog.getByRole('button', { name: w.send });
  const thread = dialog.locator('.open-reply__thread');
  const shot = async (name) => { if (shots) await page.screenshot({ path: `${shots}/${width}-${lang}-${name}.png` }); };
  const log = () => page.evaluate(() => window.__sent);

  must((await dialog.textContent()).includes(w.rest), label, 'where to ask for a file or a project');
  // Nothing that acts on the conversation but the answer.
  const names = await dialog.getByRole('button').evaluateAll((all) => all.map((b) => (b.getAttribute('aria-label') || b.textContent).trim()));
  const extra = names.filter((n) => ![w.send, w.close, w.older].some((x) => n.startsWith(x)) && !/^(الإغلاق|إغلاق|Close)/.test(n));
  must(!extra.filter((n) => /Undo|تراجع|Status|الحالة|Tag|وسم|Template|قالب|Attach|إرفاق|project|مشروع|call|اتصال/i.test(n)).length, label, `controls that do not belong here: ${extra.join(', ')}`);
  // The number in the title never breaks over two lines.
  must(await dialog.locator('h2').first().evaluate((h) => { const i = h.textContent.indexOf('\u2066'); const n = [...h.childNodes].find((x) => x.nodeType === 3); const r = document.createRange(); r.setStart(n, i); r.setEnd(n, h.textContent.length); return new Set([...r.getClientRects()].filter((x) => x.width > 1).map((x) => Math.round(x.top))).size === 1; }), label, 'the phone number breaks in the title');
  await basics(page, label, width);

  if (state === 'open') {
    await dialog.locator('img').first().waitFor();
    await page.waitForFunction(() => { const e = document.querySelector('.open-reply__thread'); return e.scrollHeight > e.clientHeight + 10 && e.scrollHeight - e.scrollTop - e.clientHeight < 45; }, null, { timeout: 5000 }).catch(() => { throw new Error(`${label}: the newest message is not in view`); });
    must(await send.isDisabled(), label, 'Send works without text');
    await shot('1-open');
    await dialog.getByRole('button', { name: w.older }).click();
    await dialog.getByText(w.first, { exact: true }).waitFor();
    must(await dialog.locator('.chats-bubble').count() === 16, label, 'older messages are missing or twice');
    await box.fill(w.text);
    await send.dblclick();
    await dialog.getByText(w.until).waitFor();
    must((await log()).length === 1, label, 'a double press sent twice');
    must(await box.inputValue() === '', label, 'the sent text stays in the box');
    must((await thread.textContent()).includes(w.text), label, 'the answer is not in the conversation');
    await settle(page, 'sent');
    await basics(page, label, width);
    await shot('2-answered');
  }
  if (state === 'answered') { await dialog.getByText(w.until).waitFor(); }
  if (state === 'given' || state === 'over') {
    await box.fill(w.text);
    if (state === 'over') await page.waitForTimeout(1300);
    await send.click();
    await dialog.getByText(state === 'given' ? w.given : w.over).waitFor();
    must(await dialog.getByLabel(w.box, { exact: true }).inputValue() === w.text, label, 'the typed text is gone');
    must(await dialog.locator('.chats-bubble').count() === 0, label, 'the messages stay after the access ended');
    must(await send.isDisabled(), label, 'Send still works');
    await dialog.getByRole('button', { name: w.copy }).waitFor();
    await settle(page, 'ended');
    await basics(page, label, width);
    await shot(state === 'given' ? '3-given-to-a-colleague' : '4-thirty-minutes-over');
  }
  if (state === 'failed') {
    await box.fill(w.text);
    await send.click();
    await dialog.getByText(w.failed).waitFor();
    must(await box.inputValue() === w.text, label, 'the typed text is gone');
    await settle(page, 'failed');
    await shot('5-not-sent');
    await send.click();
    await dialog.getByText(w.until).waitFor();
    const sent = await log();
    must(sent.length === 2 && sent[0].reference === sent[1].reference, label, 'the retry has another key, so it could arrive twice');
  }
  if (state === 'official') { await dialog.getByText(w.official).waitFor(); await box.fill(w.text); must(await send.isDisabled(), label, 'Send works after 24 hours'); await shot('6-official-after-24-hours'); }
  if (state === 'stopped') { await dialog.getByText(w.stopped).waitFor(); await shot('7-customer-stopped'); }
  if (state === 'readonly') { await box.fill(w.text); must((await dialog.textContent()).includes(w.right), label, 'why Send is off'); }
  if (state === 'open') {
    // Closing keeps what was typed, and opening again shows it.
    await box.fill(w.text);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    await page.getByRole('button', { name: w.open }).click();
    await page.getByRole('dialog').getByText(w.owner).waitFor();
    must(await page.getByRole('dialog').getByLabel(w.box, { exact: true }).inputValue() === w.text, label, 'closing lost the typed text');
  }
  count.checks += 1;
  console.log(`ok ${label}`);
}

const executablePath = process.env.DESIGN_BROWSER_EXE || process.env.REVIEW_BROWSER_EXE || undefined;
if (shots) mkdirSync(shots, { recursive: true });
const server = process.env.OPEN_REPLY_ORIGIN ? { origin: process.env.OPEN_REPLY_ORIGIN, child: null } : await startServer();
const browser = await chromium.launch({ headless: true, executablePath });
let failed = false;
try {
  const { page } = await openSteadyPage(browser);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // The first page of a fresh Vite waits while it bundles the app's packages; every page after it keeps the usual limit.
  await page.goto(`${server.origin}${previewPath}`, { waitUntil: 'networkidle', timeout: 120000 });
  for (const size of SIZES) for (const lang of ['ar', 'en']) for (const state of ['open', 'answered', 'given', 'over', 'failed', 'official', 'stopped', 'readonly']) await scene(page, server.origin, size, lang, state);
  must(!errors.length, 'openreply', `page errors: ${errors.slice(0, 3).join('; ')}`);
  console.log(`\n${count.checks} answer window scenes passed.`);
} catch (error) {
  failed = true;
  console.error(`FAIL ${error.message}`);
} finally {
  await browser.close();
  server.child?.kill('SIGTERM');
}
process.exit(failed ? 1 : 0);
