#!/usr/bin/env node
/**
 * Rendered check of the unit strip (docs/shared-unit.md), on design-standard-unitparts-preview.html. Starts its own Vite
 * on a free port bound to 127.0.0.1 (or uses DESIGN_PREVIEW_URL) and checks, at the phone size and 1366×900, in Arabic
 * and English:
 *   - each state says its parts in words: for sale, for rent, owner, management, condition, marketing (W5: no codes);
 *   - every chip is one whole line of 28 px inside the page (P11.1), and nothing scrolls the page sideways (A4);
 *   - the failed read shows the banner in place with its retry, and the retry draws the strip (S3);
 *   - a person who may not see the parts gets no strip, not an error (the page keeps its own access); one refused the
 *     Inventory view gets the Sales view of a window both open;
 *   - «غيّر عرض الوحدة» opens the dialog, whose save waits with its reason until the choice changes (W7), sends the
 *     choice with the version read, and closes after the saved state (S5);
 *   - the buyer's management question asks for confirmation, sends the answer once and gives way to the pending
 *     agreement;
 *   - no page error, and no request leaves the preview.
 * The phone size is DESIGN_PHONE_SIZE (default 390x844). Exits 1 on failure.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { openSteadyPage, settle } from '../check-design-rendered.mjs';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const previewPath = '/design-standard-unitparts-preview.html';
const previewSource = '/src/dev/screens/unitparts/preview.tsx';
const PHONE = (() => {
  const setting = process.env.DESIGN_PHONE_SIZE?.trim() || '390x844';
  const match = /^(\d{3})x(\d{3,4})$/.exec(setting);
  if (!match || Number(match[1]) > 767) throw new Error(`DESIGN_PHONE_SIZE must be a phone size such as 360x740, not ${JSON.stringify(setting)}`);
  return [Number(match[1]), Number(match[2])];
})();
const SIZES = [PHONE, [1366, 900]];
const LANGS = ['ar', 'en'];

function browserExecutable() {
  const configured = process.env.DESIGN_BROWSER_EXE || process.env.REVIEW_BROWSER_EXE;
  if (configured) return configured;
  const candidates = [
    chromium.executablePath(),
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge',
    '/usr/bin/google-chrome',
  ];
  return candidates.find((candidate) => candidate && existsSync(candidate)) || null;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close();
        reject(new Error('Could not allocate a preview port'));
        return;
      }
      const { port } = address;
      server.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

async function servesPreview(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
    return response.ok && (await response.text()).includes(previewSource);
  } catch {
    return false;
  }
}

async function startServer() {
  const configured = process.env.DESIGN_PREVIEW_URL?.trim();
  if (configured) {
    const origin = new URL(configured).origin;
    if (!await servesPreview(`${origin}${previewPath}`)) throw new Error('DESIGN_PREVIEW_URL does not serve the unit strip preview');
    return { child: null, origin };
  }
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    { cwd: root, stdio: 'ignore', env: { ...process.env, FORCE_COLOR: '0' } });
  let spawnError = null;
  child.once('error', (error) => { spawnError = error; });
  try {
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      if (spawnError) throw spawnError;
      if (child.exitCode !== null) throw new Error(`Vite exited with code ${child.exitCode}`);
      if (await servesPreview(`${origin}${previewPath}`)) return { child, origin };
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error('Vite did not serve the unit strip preview within 30 seconds');
  } catch (error) {
    child.kill('SIGTERM');
    throw error;
  }
}

const outside = [];
let origin = '';

async function openPage(browser, width, height, query) {
  const { context, page } = await openSteadyPage(browser, { viewport: { width, height } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    const target = new URL(request.url());
    if (!['http:', 'https:'].includes(target.protocol)) return;
    if (target.origin !== origin || target.pathname.startsWith('/api/') || target.pathname.startsWith('/rest/')) outside.push(request.url());
  });
  await page.goto(`${origin}${previewPath}${query}`, { waitUntil: 'networkidle' });
  await page.locator('[data-ready="true"]').waitFor({ state: 'attached', timeout: 60000 });
  await page.evaluate(() => document.fonts.ready);
  await settle(page, query);
  return { page, context, errors };
}

async function close({ context, errors }, label) {
  await context.close();
  if (errors.length) throw new Error(`${label}: page errors ${errors.slice(0, 3).join(' | ')}`);
}


const WORDS = {
  ar: {
    tenanted: ['متاحة مع المستأجر', 'مؤجرة حتى مارس 2027', 'شركة الأفق للتطوير العقاري', 'جاهز', 'في حملتين جاريتين'],
    reserved: ['محجوزة', 'غير معروضة، دُفع عربون حجزها'],
    transferred: ['أُفرغت للمشتري', 'غير معروضة', 'عبدالله بن سعد القحطاني', 'هل يرغب المشتري أن ندير وحدته؟'],
    paused: ['الوحدة موقوفة: تسرّب مياه في الحمام الرئيسي', 'تنتظر فك الإيقاف', 'تحت الصيانة'],
    pmonly: ['ينتهي عقدها في يناير 2027', 'نورة العتيبي وشريكان', 'نديرها'],
    salesonly: ['عليها طلب حجز'],
    failed: 'تعذّرت قراءة حال الوحدة الآن', transferredWhy: 'أصبحت الوحدة ملكاً للمشتري', retry: 'إعادة المحاولة', change: 'غيّر عرض الوحدة', saleOnly: 'للبيع فقط',
    save: 'احفظ طريقة العرض', yes: 'نعم، جهّز اتفاقية الإدارة', confirm: 'جهّز اتفاقية الإدارة', pending: 'اتفاقية إدارة بانتظار الاعتماد',
  },
  en: {
    tenanted: ['Available with its tenant', 'Leased until March 2027', 'Horizon Real Estate Development', 'Ready', 'In 2 live campaigns'],
    reserved: ['Reserved', 'Not offered: a reservation is paid'],
    transferred: ['Transferred to the buyer', 'Not offered', 'Abdullah Al-Qahtani', 'Does the buyer want us to manage the unit?'],
    paused: ['Blocked: Water leak in the main bathroom', 'Waits for the block to lift', 'Under repair'],
    pmonly: ['Lease ends January 2027', 'Noura Al-Otaibi and 2 others', 'We manage it'],
    salesonly: ['Reservation requested'],
    failed: 'load the unit’s status', transferredWhy: 'The buyer owns this unit now', retry: 'Try again', change: 'Change how it is offered', saleOnly: 'Sale only',
    save: 'Save how it is offered', yes: 'Yes, draft the agreement', confirm: 'Draft the agreement', pending: 'Management agreement awaiting approval',
  },
};

function readChips(chips) {
  return chips.map((chip) => {
    const own = chip.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(chip);
    const lines = new Set([...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top + rect.height / 2))).size;
    const label = chip.firstElementChild;
    return { text: chip.textContent.trim(), height: own.height, lines, cut: !!label && label.scrollWidth > label.clientWidth + 1, left: own.left, right: own.right, viewport: window.innerWidth };
  });
}

async function checkStrip(browser, width, height, lang) {
  const words = WORDS[lang], label = `unit strip ${width}x${height} ${lang}`;
  const opened = await openPage(browser, width, height, lang === 'en' ? '?lang=en' : '');
  const { page } = opened;
  const scenario = (name) => page.locator(`[data-scenario="${name}"]`);
  await scenario('tenanted').locator('.unit-parts__line').waitFor({ timeout: 15000 });
  await scenario('failed').getByText(words.failed).waitFor({ timeout: 15000 });

  for (const name of ['tenanted', 'reserved', 'transferred', 'paused', 'pmonly', 'salesonly']) {
    const text = (await scenario(name).innerText()).replace(/\s+/g, ' ');
    for (const expected of words[name]) if (!text.includes(expected)) throw new Error(`${label}: ${name} does not say «${expected}»: ${text}`);
    if (/[a-z]+_[a-z_]+/.test(text)) throw new Error(`${label}: ${name} shows a code (W5): ${text}`);
  }
  const chips = await page.locator('.unit-parts .standard-status-chip').evaluateAll(readChips);
  for (const chip of chips) {
    if (chip.lines !== 1 || chip.height < 27.5 || chip.height > 28.5 || chip.cut) throw new Error(`${label}: chip «${chip.text}» is not one whole line of 28 px (P11.1): ${JSON.stringify(chip)}`);
    if (chip.left < -0.5 || chip.right > chip.viewport + 0.5) throw new Error(`${label}: chip «${chip.text}» leaves the page: ${JSON.stringify(chip)}`);
  }
  if (await scenario('noaccess').locator('.unit-parts').count()) throw new Error(`${label}: the strip shows for a person who may not see it`);
  if (await scenario('pmonly').getByRole('button', { name: words.change }).count()) throw new Error(`${label}: «${words.change}» shows without its permission`);
  // After the transfer the button stays, greyed, with its reason (owner UI rule 3, W7).
  const after = scenario('transferred').getByRole('button', { name: words.change });
  if (!await after.count()) throw new Error(`${label}: «${words.change}» disappears after the transfer instead of staying greyed with its reason`);
  if (await after.isEnabled() && await after.getAttribute('aria-disabled') !== 'true') throw new Error(`${label}: «${words.change}» can be pressed after the transfer`);
  if (!(await scenario('transferred').innerText()).includes(words.transferredWhy)) throw new Error(`${label}: the greyed button does not say why (W7)`);
  if (width < 768) {
    const fit = await scenario('tenanted').evaluate((root) => {
      const button = root.querySelector('.unit-parts__action .standard-button'); const line = root.querySelector('.unit-parts__line');
      return { button: button.getBoundingClientRect().width, line: line.getBoundingClientRect().width };
    });
    if (fit.button < fit.line - 1) throw new Error(`${label}: on a phone the button takes its own whole line (P13.S9): ${JSON.stringify(fit)}`);
  }
  const overflow = await page.evaluate(() => ({ page: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), viewport: window.innerWidth }));
  if (overflow.page > overflow.viewport) throw new Error(`${label}: no-sideways-scroll scrollWidth ${overflow.page} exceeds ${overflow.viewport}`);
  console.log(`ok ${label}: six states in words (one through the Sales view when Inventory is refused), ${chips.length} chips each one whole line of 28 px, no strip without access, no sideways scroll`);

  await scenario('failed').getByRole('button', { name: words.retry }).click();
  await scenario('failed').locator('.unit-parts__line').waitFor({ timeout: 10000 });
  console.log(`ok ${label}: the failed read's retry draws the strip (S3)`);

  await scenario('tenanted').getByRole('button', { name: words.change }).click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor({ timeout: 10000 });
  const save = dialog.getByRole('button', { name: words.save });
  if (await save.isEnabled() && await save.getAttribute('aria-disabled') !== 'true') throw new Error(`${label}: the save can be pressed before the choice changes (W7)`);
  await dialog.getByRole('radio', { name: words.saleOnly }).click();
  await save.click();
  await dialog.waitFor({ state: 'detached', timeout: 15000 });
  const sent = await page.evaluate(() => window.unitPartsSent.filter((entry) => entry.kind === 'offers'));
  const last = sent.at(-1);
  if (!last || last.choice.for_sale !== true || last.choice.for_rent !== false || last.choice.sale_with_tenant !== true || last.choice.version !== 2) {
    throw new Error(`${label}: the offers save sent ${JSON.stringify(sent)}`);
  }
  console.log(`ok ${label}: the offers dialog waits for a change, sends sale only with its tenant at version 2 and closes after saving`);

  await scenario('transferred').getByRole('button', { name: words.yes }).click();
  await page.getByRole('dialog').getByRole('button', { name: words.confirm, exact: true }).click();
  await scenario('transferred').getByText(words.pending).waitFor({ timeout: 10000 });
  const answers = await page.evaluate(() => window.unitPartsSent.filter((entry) => entry.kind === 'management'));
  if (answers.length !== 1 || answers[0].answer !== 'yes') throw new Error(`${label}: the management answer sent ${JSON.stringify(answers)}`);
  if (await scenario('transferred').getByRole('button', { name: words.yes }).count()) throw new Error(`${label}: the question stays after its answer`);
  console.log(`ok ${label}: the buyer's management answer is confirmed, sent once, and gives way to the pending agreement`);

  // «تحويل لفريق التأجير»: a chat with no client asks for the name; a refusal is said in words and the retry goes.
  const L = lang === 'ar'
    ? { title: 'تحويل لفريق التأجير', send: 'أرسل الطلب لفريق التأجير', name: 'اسم الشخص', note: 'ما الذي يبحث عنه؟ (اختياري)', refused: 'لا توجد لدى الشركة مساحة عمل إدارة الأملاك' }
    : { title: 'Send to the leasing team', send: 'Send to the leasing team', name: 'Person’s name', note: 'What are they looking for? (optional)', refused: 'The company has no Property Management workspace' };
  await scenario('leasing').locator('[data-open="chat"]').click();
  const chatDialog = page.getByRole('dialog', { name: L.title });
  await chatDialog.waitFor({ timeout: 10000 });
  const nameField = chatDialog.getByLabel(L.name);
  for (let i = 0; i < 20 && !(await nameField.evaluate((el) => el === document.activeElement)); i += 1) await page.waitForTimeout(50);
  if (!(await nameField.evaluate((el) => el === document.activeElement))) throw new Error(`${label}: focus does not start in the name the person has to write`);
  for (let i = 0; i < 50 && !(await nameField.inputValue()).trim(); i += 1) await page.waitForTimeout(100);
  if (!(await nameField.inputValue()).trim()) throw new Error(`${label}: the chat's name is not filled in`);
  const sendChat = chatDialog.getByRole('button', { name: L.send });
  await nameField.fill('');
  if (await sendChat.isEnabled() && await sendChat.getAttribute('aria-disabled') !== 'true') throw new Error(`${label}: the leasing send goes with no name`);
  await nameField.fill(lang === 'ar' ? 'عبدالله القحطاني' : 'Abdullah Alqahtani');
  await chatDialog.getByLabel(L.note).fill(lang === 'ar' ? 'شقة غرفتين للإيجار' : 'A two-bedroom flat to rent');
  await sendChat.click();
  await chatDialog.waitFor({ state: 'detached', timeout: 15000 });
  await scenario('leasing').locator('[data-open="client"]').click();
  const clientDialog = page.getByRole('dialog', { name: L.title });
  await clientDialog.waitFor({ timeout: 10000 });
  if (await clientDialog.getByLabel(L.name).count()) throw new Error(`${label}: a client's send asks for a name it already has`);
  await clientDialog.getByRole('button', { name: L.send }).click();
  await clientDialog.getByText(L.refused).first().waitFor({ timeout: 10000 });
  await clientDialog.getByRole('button', { name: L.send }).click();
  await clientDialog.waitFor({ state: 'detached', timeout: 15000 });
  const routed = await page.evaluate(() => window.unitPartsSent.filter((entry) => entry.kind === 'leasing'));
  if (routed.length !== 2 || routed[0].from !== 'chat' || !routed[0].name || !routed[0].note || routed[1].from !== 'client' || routed[1].name !== null) {
    throw new Error(`${label}: the leasing sends were ${JSON.stringify(routed)}`);
  }
  console.log(`ok ${label}: «تحويل لفريق التأجير» asks a chat for the name, says a refusal in words, and sends each once`);
  await close(opened, label);
}

async function main() {
  const executablePath = browserExecutable();
  if (!executablePath) {
    const message = 'SKIPPED unit strip rendered checks: no installed Chromium or Edge browser found';
    if (process.env.CI) throw new Error(message);
    console.log(message);
    return;
  }
  let child = null;
  let browser = null;
  try {
    const server = await startServer();
    child = server.child;
    origin = server.origin;
    browser = await chromium.launch({ executablePath, headless: true });
    for (const [width, height] of SIZES) {
      for (const lang of LANGS) await checkStrip(browser, width, height, lang);
    }
    if (outside.length) throw new Error(`unit strip preview: requests left the preview: ${[...new Set(outside)].slice(0, 5).join(', ')}`);
    console.log('ok unit strip preview: no request to another origin, /api or /rest');
    console.log('Unit strip rendered checks passed.');
  } finally {
    if (browser) await browser.close();
    if (child) child.kill('SIGTERM');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(`FAIL unit strip rendered checks: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}
