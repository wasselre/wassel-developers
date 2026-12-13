#!/usr/bin/env node
/*
 * Rendered check for «تصحيح النتيجة» (CorrectOutcomeWindow), opened from the client page's preview with sample answers, at
 * 390×844, 820×1180 with the side menu open and 1366×900, Arabic and English: a person corrects on the same day, asks the
 * manager on a later one, the manager approves or rejects, a passed time and a sold unit's appointment hold the button until
 * chosen, an old outcome's stage, an outcome about a deal, a save that failed is sent again with the same key; tap sizes, text
 * sizes, no sideways scroll, nothing cut. CORRECT_OUTCOME_SHOTS=<folder> saves pictures. Exits 1 on failure.
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { freePort, openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const previewPath = '/design-standard-clientpage-preview.html';
const shots = process.env.CORRECT_OUTCOME_SHOTS;
const SIZES = [[390, 844, ''], [820, 1180, '&menu=open'], [1366, 900, '&menu=open']];
const WORDS = {
  ar: { title: 'تصحيح النتيجة', noAnswer: 'لا يوجد رد', later: 'إعادة تواصل لاحقًا', visited: 'زار المشروع', save: 'تصحيح النتيجة', send: 'إرسال إلى المدير', approve: 'اعتماد التصحيح', reject: 'رفض الطلب', why: 'سبب الرفض *', withdraw: 'سحب الطلب', counting: 'التقرير يبقى يحسب النتيجة الأولى.', needTime: 'اختر وقتاً جديداً للمتابعة التي ستعود', newTime: 'الوقت الجديد', needAppointment: 'اختر هل يعود الموعد', leave: 'يبقى كما هو', deal: 'تُصحَّح هذه النتيجة من صفحة الصفقة.', newer: 'سُجّلت نتيجة أحدث لهذا العميل', failed: 'لم يصلنا تأكيد', waiting: 'تصحيح بانتظار المدير', review: 'مراجعة الطلب', first: 'اختر النتيجة الصحيحة', stage: 'يعود العميل إلى مرحلة' },
  en: { title: 'Correct outcome', noAnswer: 'No Answer', later: 'Recontact Later', visited: 'Visited', save: 'Correct the outcome', send: 'Send to the manager', approve: 'Approve the correction', reject: 'Reject the request', why: 'Why it is rejected *', withdraw: 'Withdraw the request', counting: 'The report still counts the first outcome.', needTime: 'Choose a new time for the follow-up that comes back', newTime: 'New time', needAppointment: 'Choose whether the appointment goes back', leave: 'Leave it as it is', deal: 'This outcome is corrected on the deal.', newer: 'This client has a newer outcome', failed: 'We got no confirmation', waiting: 'Correction waiting for the manager', review: 'Review the request', first: 'Choose the right outcome', stage: 'The client goes back to' },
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
  const label = `correctoutcome-${width}-${lang}-${which}`, w = WORDS[lang];
  await page.setViewportSize({ width, height });
  await page.goto(`${origin}${previewPath}?client=financing&tab=activity&correct=${which}&lang=${lang}${menu}${which === 'review' ? '&closed=1' : ''}`, { waitUntil: 'networkidle', timeout: 60000 });
  const dialog = page.getByRole('dialog'), button = (name) => dialog.getByRole('button', { name, exact: true }), option = (name) => dialog.getByRole('radio', { name, exact: true });
  const shot = async (name) => { if (!shots) return; await page.evaluate(() => document.fonts.ready); await page.screenshot({ path: `${shots}/${name}-${width}-${lang}.png` }); };
  const calls = (name) => page.evaluate((n) => window.clientPagePreview.corrections.filter((x) => x.name === n).map((x) => x.args), name);
  if (which === 'review') {
    await page.getByText(w.waiting).first().waitFor(); await settle(page, 'line'); await shot('1-client-page');
    await page.getByRole('button', { name: w.review }).click();
  }
  await dialog.getByRole('heading', { name: w.title, exact: true }).waitFor();
  await settle(page, which);
  if (which === 'deal') { await dialog.getByText(w.deal).waitFor(); await basics(page, label, width, 0); await shot('8-about-a-deal'); }
  else if (which === 'mine') { must((await calls('preview')).length === 0, label, 'the preview was asked for a waiting request'); await basics(page, label, width, 0); await button(w.withdraw).click(); await dialog.waitFor({ state: 'detached' }); must((await calls('decide'))[0][1] === 'withdraw', label, 'withdraw'); }
  else if (which === 'review') {
    await dialog.getByText(w.counting).waitFor(); await dialog.getByText(w.visited, { exact: true }).waitFor(); await settle(page, 'review'); await basics(page, label, width, 1); await shot('4-manager');
    await button(w.reject).click(); must(await button(w.reject).isDisabled(), label, 'reject without a reason'); await dialog.getByLabel(w.why).fill('Synthetic'); await button(w.reject).click();
    await dialog.waitFor({ state: 'detached', timeout: 8000 }); must((await calls('decide'))[0][1] === 'reject', label, 'reject'); await page.getByText(w.waiting).waitFor({ state: 'detached' });
  } else {
    const main = button(which === 'request' ? w.send : w.save);
    must(await main.isDisabled(), label, 'the button works before a choice'); await dialog.getByText(w.first, { exact: true }).first().waitFor();
    if (which === 'today') { await basics(page, label, width, 1); await shot('0-first'); }
    await option(w.noAnswer).click(); await dialog.locator('[data-correct-outcome-changes]').waitFor();
    await dialog.getByText(which === 'later' ? w.newer : w.visited, { exact: which !== 'later' }).first().waitFor(); await dialog.getByText(w.counting).waitFor();
    if (which === 'time') {
      must(await main.isDisabled(), label, 'a passed time does not hold the button'); await dialog.getByText(w.needTime).waitFor(); await dialog.getByText(w.newTime).first().scrollIntoViewIfNeeded(); await settle(page, 'time'); await basics(page, label, width, 1); await shot('5-time-passed');
      const times = async () => (await calls('preview')).at(-1)[3].times; must(!(await times()), label, 'a time nobody chose');
      must(await dialog.getByText(w.newTime).count() > 0, label, 'no box for the new time');
    } else if (which === 'appointment') {
      must(await main.isDisabled(), label, 'the appointment does not hold the button'); await dialog.getByText(w.needAppointment).waitFor(); await settle(page, 'appointment'); await basics(page, label, width, 1); await shot('6-appointment');
      await option(w.leave).click(); await page.waitForFunction(() => window.clientPagePreview.corrections.at(-1).args[3]?.appointments); await settle(page, 'chosen'); await main.click(); await dialog.waitFor({ state: 'detached', timeout: 8000 });
      must((await calls('correct'))[0][3].appointments['appointment-1'] === 'leave', label, 'the choice was not sent');
    } else {
      await settle(page, 'answer'); await basics(page, label, width, 1); await shot({ today: '2-what-will-change', request: '3-to-the-manager', old: '7-old-outcome', later: '9-newer-outcome' }[which] ?? `x-${which}`);
      await main.click();
      if (which === 'failed') { await dialog.getByText(w.failed).waitFor(); await settle(page, 'failed'); await shot('10-not-confirmed'); await main.click(); }
      await dialog.waitFor({ state: 'detached', timeout: 8000 });
      const sent = await calls('correct'); must(sent.every((x) => x[4] === sent[0][4]), label, 'a second press has another key');
      if (which === 'old') must(sent[0][3].stage === 'زيارة', label, 'the stage was not sent');
      if (which === 'request') { await page.getByText(w.waiting).first().waitFor(); }
    }
  }
  scenes += 1;
  console.log(`ok ${label}`);
}

if (shots) mkdirSync(shots, { recursive: true });
const server = process.env.CORRECT_OUTCOME_ORIGIN ? { origin: process.env.CORRECT_OUTCOME_ORIGIN, child: null } : await startServer();
const browser = await chromium.launch({ headless: true, executablePath: process.env.DESIGN_BROWSER_EXE || process.env.REVIEW_BROWSER_EXE || undefined });
let failed = false;
try {
  const { page } = await openSteadyPage(browser);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${server.origin}${previewPath}`, { waitUntil: 'networkidle', timeout: 120000 }); // a fresh Vite bundles the app first
  const only = process.env.ONLY?.split(',');
  for (const size of SIZES) for (const lang of ['ar', 'en']) for (const which of ['today', 'request', 'review', 'mine', 'time', 'appointment', 'old', 'deal', 'later', 'failed']) {
    if (!only || only.includes(which) || only.includes(`${size[0]}-${lang}-${which}`)) await scene(page, server.origin, size, lang, which);
  }
  must(!errors.length, 'correctoutcome', `page errors: ${errors.slice(0, 3).join('; ')}`);
  console.log(`\n${scenes} Correct outcome scenes passed.`);
} catch (error) {
  failed = true;
  console.error(`FAIL ${error.message}`);
} finally {
  await browser.close();
  server.child?.kill('SIGTERM');
}
process.exit(failed ? 1 : 0);
