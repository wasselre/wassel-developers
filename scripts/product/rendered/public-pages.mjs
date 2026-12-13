#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { PUBLIC_PDF_BASE64 } from '../../../src/dev/screens/public-pages/fixturePdfBase64.mjs';
/** Actual public components with typed local APIs only. No real tokens, tracking, messages, ratings or provider writes. */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { freePort } from '../check-design-rendered.mjs';
const root = fileURLToPath(new URL('../../..', import.meta.url)), dir = process.env.PUBLIC_PAGES_EVIDENCE_DIR;
const evidence = { kind: 'SIMULATED actual public components, typed local APIs; no actual customer/provider outcomes', runs: [] };
const assert = (ok, message) => { if (!ok) throw new Error(message); };
async function main() {
  const executablePath = [process.env.DESIGN_BROWSER_EXE, chromium.executablePath(), '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium'].find((path) => path && existsSync(path)); assert(executablePath, 'No private headless browser.');
  const port = await freePort(), origin = `http://127.0.0.1:${port}`, ref = 'fakeabcdefghijklmno1';
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--config', 'src/dev/screens/public-pages/vite.config.mjs', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: root, stdio: 'ignore', env: { ...process.env, APP_PROJECT_REF: ref, VITE_APP_PROJECT_REF: ref, SUPABASE_URL: `https://${ref}.supabase.co`, VITE_SUPABASE_URL: `https://${ref}.supabase.co`, VITE_SUPABASE_ANON_KEY: 'synthetic-public-fixture-key', APP_ORIGIN: origin, APP_ENVIRONMENT: 'development' } });
  let browser;
  try {
    let ready = false; for (let n = 0; n < 120; n++) { assert(server.exitCode === null, 'Customer fixture server stopped.'); try { if ((await fetch(origin + '/design-standard-public-pages-preview.html')).ok) { ready = true; break; } } catch {} await new Promise((resolve) => setTimeout(resolve, 250)); } assert(ready, 'Customer fixture server unavailable.');
    const servedPdf = Buffer.from(await (await fetch(origin + '/fixture/readable-customer.pdf')).arrayBuffer());
    assert(createHash('sha256').update(servedPdf).digest('hex') === createHash('sha256').update(Buffer.from(PUBLIC_PDF_BASE64, 'base64')).digest('hex'), 'Served synthetic PDF bytes changed.');
    browser = await chromium.launch({ executablePath, headless: true });
    for (const width of (process.argv.includes('--desktop-en') ? [1366] : [390, 1366])) for (const lang of (process.argv.includes('--desktop-en') ? ['en'] : ['ar', 'en'])) {
      const page = await browser.newPage({ viewport: { width, height: width < 768 ? 844 : 900 } }), errors = [], external = [], run = { width, lang, states: [] }; evidence.runs.push(run);
      await page.addInitScript(() => {
        window.publicClipboardAttempts = 0; window.publicClipboardWrites = [];
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => {
          window.publicClipboardAttempts++;
          if (new URLSearchParams(location.search).get('clipboard-refuse') === '1' && window.publicClipboardAttempts === 1) throw new Error('SIMULATED clipboard refusal');
          window.publicClipboardWrites.push(text);
        } } });
      });
      page.on('pageerror', (error) => errors.push(error.message));
      await page.route('**/*', (route) => { const url = new URL(route.request().url()); if (url.origin !== origin || url.pathname.startsWith('/api/')) { external.push(url.origin + url.pathname); return route.abort(); } return route.continue(); });
      const t = (en, ar) => lang === 'ar' ? ar : en;
      const open = async (path, query = '') => { await page.goto(`${origin}${path}?lang=${lang}&${query}`, { waitUntil: 'networkidle' }); await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(250); };
      const calls = (name) => page.evaluate((action) => window.publicControlCalls.filter((entry) => entry.action === action), name);
      const layout = async (name) => {
        const metric = await page.evaluate(() => { const visible = (node) => { const r = node.getBoundingClientRect(); return r.width > 1 && r.height > 1 && !node.closest('[hidden],[inert],[aria-hidden=true]'); }; const scope = document.querySelector('main'), interactive = [...document.querySelectorAll('[role=dialog]')].filter(visible).at(-1) ?? document.querySelector('.customer-standard') ?? scope; return {
          overflow: document.documentElement.scrollWidth - innerWidth, headings: document.querySelectorAll('h1').length,
          native: interactive.querySelectorAll('select,input[type=date],input[type=time],input[type=datetime-local]').length,
          tiny: [...interactive.querySelectorAll('button,a[href]')].filter(visible).filter((node) => node.getBoundingClientRect().height < (innerWidth < 768 ? 43.5 : 39.5)).map((node) => node.textContent || node.getAttribute('aria-label')),
          unnamed: [...interactive.querySelectorAll('input,textarea')].filter(visible).filter((node) => !node.labels?.length && !node.getAttribute('aria-label')).length,
          primary: [...interactive.querySelectorAll('.standard-button--main')].filter(visible).length,
          raw: /SIMULATED private refusal|42501/.test(document.body.innerText), eastern: /[٠-٩]/.test(document.body.innerText),
          brand: getComputedStyle(document.querySelector('.customer-standard')).getPropertyValue('--color-copper').trim(),
          fonts: [...interactive.querySelectorAll('h1,h2,p,label,button,input')].filter(visible).filter((node) => !getComputedStyle(node).fontFamily.includes('Tajawal')).map((node) => node.tagName),
          loadedFont: [...document.fonts].some((font) => /Tajawal/.test(font.family) && font.status === 'loaded'),
        }; }); run.states.push({ name, ...metric }); if (dir) { mkdirSync(dir, { recursive: true }); await page.screenshot({ path: join(dir, `${width}-${lang}-${name}.png`), fullPage: true, animations: 'disabled' }); }
        assert(metric.overflow <= 1 && metric.headings === 1 && !metric.native && !metric.tiny.length && !metric.unnamed && metric.primary <= 1 && !metric.raw && !metric.eastern && metric.brand === '#245978' && !metric.fonts.length && metric.loadedFont, `${name}/${width}/${lang}: ${JSON.stringify(metric)}`);
      };
      try {
        const retry = () => page.getByRole('button', { name: t('Try again', 'إعادة المحاولة'), exact: true });
        if (!process.argv.some((flag) => ['--broker-only', '--reservation-only', '--tracked-only', '--pdf-only'].includes(flag))) {
        await open('/fixture/share/missing'); await page.getByRole('heading').waitFor(); await layout('share-missing');
        await open('/fixture/share/valid', 'service=off'); await page.getByRole('alert').waitFor(); assert((await calls('share.read')).length === 0, 'Service-off sharing called a disabled API.'); await layout('share-unavailable');
        await open('/fixture/share/valid', 'fail=share.read'); await page.getByRole('alert').waitFor(); await layout('share-read-refused'); await retry().click(); await page.getByRole('heading', { name: 'TEST shared artwork', exact: true }).waitFor(); assert((await calls('share.read')).length === 2, 'Share read retry duplicated or skipped a read.'); await layout('share-read-recovered');
        await open('/fixture/share/protected', 'fail=share.unlock,share.download'); const password = () => page.locator('input[type=password]'); await password().waitFor(); await password().fill('demo'); await page.getByRole('button', { name: t('Unlock', 'فتح'), exact: true }).click(); await page.getByRole('alert').waitFor(); assert(await password().inputValue() === 'demo', 'Refused unlock lost its in-memory entry.'); await layout('share-unlock-refused');
        await page.getByRole('button', { name: t('Unlock', 'فتح'), exact: true }).click(); await page.getByRole('heading', { name: 'TEST shared artwork', exact: true }).waitFor(); await layout('share-unlocked');
        await page.getByRole('button', { name: t('Download', 'تنزيل'), exact: true }).click(); await page.getByRole('alert').waitFor(); await layout('share-download-refused'); await retry().click(); await page.waitForFunction(() => location.hash === '#simulated-download-receipt'); const downloads = await calls('share.download'); assert(downloads.length === 2 && downloads.every((entry) => entry.values[1] === 'demo'), 'Unlocked download lost its accepted password.'); assert(!await page.evaluate(() => JSON.stringify(localStorage).includes('demo')), 'Guest password was persisted.');
        await open('/fixture/rate/valid', 'fail=rating.read,rating.submit'); await page.getByRole('alert').waitFor(); await layout('rating-read-refused'); await retry().click(); await page.getByRole('radio', { name: '2 / 5', exact: true }).click(); await page.getByRole('button', { name: t('Submit rating', 'إرسال التقييم'), exact: true }).click(); await page.getByRole('alert').waitFor(); await layout('rating-submit-refused'); await page.getByRole('radio', { name: '4 / 5', exact: true }).click(); await retry().click(); await page.getByText(t('Thank you! Your rating has been received.', 'شكرًا لك! تم استلام تقييمك.'), { exact: true }).waitFor(); const ratings = await calls('rating.submit'); assert(ratings.length === 2 && ratings[1].values[1] === 4, 'Rating retry did not use the latest selected score.'); await layout('rating-acknowledged');
        await open('/fixture/rate/valid', 'hold=rating.submit'); await page.getByRole('radio', { name: '3 / 5', exact: true }).click(); await page.getByRole('button', { name: t('Submit rating', 'إرسال التقييم'), exact: true }).click(); await page.evaluate(() => window.publicControlNavigate('/fixture/rate/missing')); await page.getByText(t('This link is invalid or has expired.', 'هذا الرابط غير صالح أو منتهي الصلاحية.'), { exact: true }).waitFor(); await page.evaluate(() => window.publicControlRelease('rating.submit')); await page.waitForTimeout(300); assert(await page.getByText(t('This link is invalid or has expired.', 'هذا الرابط غير صالح أو منتهي الصلاحية.'), { exact: true }).isVisible(), 'Old token acknowledgement replaced the next link.'); await layout('rating-old-token-ignored');
        await open('/fixture/privacy'); await layout('privacy-both-languages');
        }
        if (!process.argv.some((flag) => ['--reservation-only', '--tracked-only', '--pdf-only'].includes(flag))) {
        const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
        const projectQuery = `p=${uuid(1)}`;
        const chooseProjectTab = async (name) => { const selected = page.getByRole('tab', { name: new RegExp('^' + name) }); if (!await selected.count()) { await page.getByRole('button', { name: /^More:|^المزيد:/ }).last().click(); await page.getByRole('dialog').getByRole('tab', { name: new RegExp('^' + name) }).click(); await page.getByRole('dialog').waitFor({ state: 'hidden' }); } else await selected.click(); };
        await open('/fixture/brokers/demo', 'fail=broker.overview'); await page.getByRole('alert').waitFor(); await layout('broker-overview-refused'); await retry().click(); await page.getByRole('heading', { name: t('TEST broker portal', 'مكتبة تجريبية'), exact: true }).waitFor(); await layout('broker-projects');
        await open('/fixture/brokers/demo', projectQuery); await page.getByRole('heading', { name: 'TEST project 1', exact: true }).waitFor(); await layout('broker-project');
        await chooseProjectTab(t('Units', 'الوحدات')); await page.locator('button[data-picker-trigger]').filter({ hasText: new RegExp('^' + t('Type', 'النوع')) }).waitFor(); await layout('broker-unit-filters');
        await page.locator('button[data-picker-trigger]').filter({ hasText: new RegExp('^' + t('Type', 'النوع')) }).click(); await page.getByRole('dialog').waitFor(); await layout('broker-type-search'); await page.keyboard.press('Escape'); await page.getByRole('dialog').waitFor({ state: 'hidden' });
        await open('/fixture/brokers/demo', `${projectQuery}&fail=broker.register`); await page.getByRole('button', { name: t('Register a client', 'تسجيل عميل'), exact: true }).click(); await page.getByRole('dialog').waitFor();
        const registrationName = () => page.getByRole('textbox', { name: t('Client name', 'اسم العميل'), exact: true });
        await registrationName().fill('TEST registration first'); await page.getByRole('textbox', { name: t('Client mobile', 'جوال العميل'), exact: true }).fill('0000000000'); await page.getByRole('button', { name: t('Send the request', 'إرسال الطلب'), exact: true }).click(); await page.getByRole('alert').waitFor(); await layout('broker-registration-refused');
        await registrationName().fill('TEST registration latest'); await retry().click(); await page.getByRole('heading', { name: t('Request received', 'وصل طلبك'), exact: true }).waitFor(); assert((await calls('broker.register')).length === 2 && (await calls('broker.register'))[1].values[1].clientName === 'TEST registration latest', 'Registration Retry lost latest name.'); await layout('broker-registration-received'); await page.keyboard.press('Escape'); await page.getByRole('dialog').waitFor({ state: 'hidden' });
        await open('/fixture/brokers/demo', `${projectQuery}&fail=broker.send`); await page.getByRole('button', { name: t('Send the project to your client', 'أرسل معلومات المشروع لعميلك'), exact: true }).click(); await page.getByRole('dialog').waitFor();
        await page.getByRole('textbox', { name: t('Client mobile', 'جوال العميل'), exact: true }).fill('0000000000'); await page.getByRole('textbox', { name: t('Your name', 'اسمك'), exact: true }).fill('TEST broker first'); await page.getByRole('button', { name: t('Send', 'إرسال'), exact: true }).click(); await page.getByRole('alert').waitFor(); await layout('broker-send-refused');
        await page.getByRole('textbox', { name: t('Your name', 'اسمك'), exact: true }).fill('TEST broker latest'); await retry().click(); await page.getByRole('heading', { name: t('Sent', 'تم الإرسال'), exact: true }).waitFor(); assert((await calls('broker.send')).length === 2 && (await calls('broker.send'))[1].values[1].brokerName === 'TEST broker latest', 'Send Retry lost latest broker name.'); await layout('broker-send-received'); await page.keyboard.press('Escape'); await page.getByRole('dialog').waitFor({ state: 'hidden' });
        await open('/fixture/brokers/demo', `${projectQuery}&clipboard-refuse=1`); await page.getByRole('button', { name: t('Send the project to your client', 'أرسل معلومات المشروع لعميلك'), exact: true }).click(); await page.getByRole('dialog').waitFor();
        await page.getByRole('button', { name: t('Copy project message', 'نسخ رسالة المشروع'), exact: true }).click(); await page.getByRole('alert').waitFor(); await page.waitForTimeout(2300); assert(await page.getByRole('alert').isVisible(), 'Clipboard failure disappeared without recovery or dismissal.'); await layout('broker-copy-persistent-refusal');
        await retry().click(); await page.getByRole('alert').waitFor({ state: 'hidden' }); assert(await page.evaluate(() => window.publicClipboardAttempts === 2 && window.publicClipboardWrites.length === 1), 'Clipboard Retry did not await a single local acknowledgement.'); await layout('broker-copy-recovered'); await page.keyboard.press('Escape'); await page.getByRole('dialog').waitFor({ state: 'hidden' });
        await open('/fixture/brokers/demo', 'view=library&fail=broker.sign'); await page.getByRole('alert').waitFor(); await layout('broker-library-sign-refused'); await page.getByRole('alert').getByRole('button', { name: t('Close', 'إغلاق'), exact: true }).click(); await page.getByRole('button', { name: t('Reload files', 'إعادة تحميل الملفات'), exact: true }).click(); await page.getByRole('img', { name: 'TEST photos customer artwork', exact: true }).first().waitFor(); await layout('broker-library');
        await page.getByRole('img', { name: 'TEST photos customer artwork', exact: true }).first().click(); await page.getByRole('dialog').waitFor();
        assert(await page.getByRole('dialog').evaluate((node) => getComputedStyle(node).getPropertyValue('--color-copper').trim()) === '#245978', 'Portalled media controls lost company branding.'); await layout('broker-media-view'); await page.keyboard.press('Escape'); await page.getByRole('dialog').waitFor({ state: 'hidden' });
        await open('/fixture/brokers/demo', 'hold=broker.overview'); await page.evaluate(() => window.publicControlNavigate('/fixture/brokers/next')); await page.evaluate(() => window.publicControlRelease('broker.overview')); await page.getByRole('heading', { name: t('TEST broker portal', 'مكتبة تجريبية'), exact: true }).waitFor(); assert((await calls('broker.overview')).some((entry) => entry.values[0] === 'next'), 'Token turnover never read the next link.'); await layout('broker-new-token');

        }
        if (!process.argv.some((flag) => ['--broker-only', '--reservation-only', '--pdf-only'].includes(flag))) {
          await open('/fixture/tracked/missing/photos'); await page.getByRole('heading', { name: t('This link is not available', 'هذا الرابط غير متاح'), exact: true }).waitFor(); await layout('tracked-missing');
          await open('/fixture/tracked/demo/photos', 'fail=tracked.page'); await page.getByRole('alert').waitFor(); await layout('tracked-read-refused'); await retry().click(); await page.getByRole('heading', { name: 'TEST tracked project', exact: true }).waitFor(); await layout('tracked-photos');
          await page.getByRole('button', { name: t('Photos 1', 'الصور 1'), exact: true }).click(); await page.getByRole('dialog').waitFor(); await layout('tracked-photo-dialog');
          await page.getByRole('button', { name: t('Next', 'التالي'), exact: true }).click(); assert((await calls('tracked.event:photo_open')).length === 2, 'Photo navigation lost original per-photo tracking signals.'); await page.keyboard.press('Escape'); await page.getByRole('dialog').waitFor({ state: 'hidden' });
          await open('/fixture/tracked/demo/units', 'fail=tracked.unit'); await page.getByRole('heading', { name: 'TEST tracked project', exact: true }).waitFor(); await layout('tracked-unit-filters');
          await page.locator('button').filter({ hasText: /^Type 1 ·/ }).first().click(); await page.getByRole('alert').waitFor(); await layout('tracked-unit-refused'); await retry().click(); await page.getByRole('alert').waitFor({ state: 'hidden' });
          assert((await calls('tracked.unit')).length === 2 && (await calls('tracked.event:unit_open')).length === 1, 'Unit read Retry duplicated the original open signal or skipped the read.'); await layout('tracked-unit-recovered');
        }
        if (!process.argv.some((flag) => ['--broker-only', '--tracked-only', '--pdf-only'].includes(flag))) {
          const reservationRetry = () => page.getByRole('button', { name: 'إعادة المحاولة', exact: true });
          await open('/fixture/reservation/expired'); await page.getByRole('heading', { name: 'انتهت مدة هذا الحجز', exact: true }).waitFor(); assert((await calls('reservation.view')).length === 0, 'Expired link read the private reservation.'); await layout('reservation-expired');
          await open('/fixture/reservation/demo', 'step=verify&fail=reservation.send_code'); await page.getByRole('button', { name: 'أرسل رمز التحقق', exact: true }).click(); await page.getByRole('alert').waitFor(); await layout('reservation-code-send-refused'); await reservationRetry().click();
          const code = page.getByRole('textbox', { name: 'رمز التحقق', exact: true }); await code.waitFor(); await code.fill('000000'); await page.getByRole('button', { name: 'تحقق وافتح النموذج', exact: true }).click(); await page.getByRole('alert').waitFor(); await layout('reservation-code-wrong');
          await code.fill('123456'); await reservationRetry().click(); await page.getByRole('textbox', { name: 'الاسم الكامل', exact: true }).waitFor(); assert((await calls('reservation.verify')).length === 2 && (await calls('reservation.verify'))[1].values[1].code === '123456', 'Code Retry lost the latest six digits.'); await layout('reservation-code-verified');
          await open('/fixture/reservation/demo', 'step=sign&hold=reservation.view'); await page.getByText('رابط آمن', { exact: true }).waitFor(); assert(await page.getByRole('button', { name: 'أرسل رمز التحقق', exact: true }).count() === 0, 'An unknown existing session offered to send another code.'); await layout('reservation-private-view-pending'); await page.evaluate(() => window.publicControlRelease('reservation.view')); await page.getByRole('textbox', { name: 'الاسم الكامل', exact: true }).waitFor();
          await open('/fixture/reservation/demo', 'step=sign&after=reservation.sign&fail=reservation.view');
          await page.getByRole('textbox', { name: 'الاسم الكامل', exact: true }).fill('TEST latest signer'); await page.getByRole('checkbox').check();
          const canvas = page.getByRole('img', { name: 'مساحة التوقيع', exact: true }); await canvas.evaluate((node) => node.scrollIntoView({ block: 'center' })); const rect = await canvas.boundingBox(); assert(rect && rect.width > 200 && rect.height >= 180, 'Signature canvas is not usable.');
          await page.mouse.move(rect.x + 24, rect.y + 80); await page.mouse.down(); for (let n = 1; n <= 8; n++) await page.mouse.move(rect.x + 24 + n * 12, rect.y + 80 + (n % 2 ? 12 : -12)); await page.mouse.up();
          await page.getByRole('button', { name: 'توقيع النموذج', exact: true }).click(); await page.getByRole('alert').waitFor(); assert((await calls('reservation.sign')).length === 1, 'Signature command missing or duplicated.'); await layout('reservation-sign-ack-read-refused');
          await reservationRetry().click(); await page.getByRole('heading', { name: 'إيصال دفع رسوم الحجز', exact: true }).waitFor(); assert((await calls('reservation.sign')).length === 1, 'Read Retry replayed an acknowledged signature.'); await layout('reservation-sign-read-recovered');
          await open('/fixture/reservation/demo', 'step=receipt&after=reservation.upload&fail=reservation.view');
          await page.locator('input[type=file]').setInputFiles({ name: 'TEST-receipt.png', mimeType: 'image/png', buffer: Buffer.from([137,80,78,71,13,10,26,10]) }); await page.getByRole('alert').waitFor(); assert((await calls('reservation.upload')).length === 1, 'Receipt was not acknowledged exactly once.'); await layout('reservation-receipt-ack-read-refused');
          await reservationRetry().click(); await page.getByRole('heading', { name: /^شكراً لك/ }).waitFor(); assert((await calls('reservation.upload')).length === 1, 'Read Retry repeated the acknowledged receipt upload.'); await layout('reservation-receipt-recovered');
          await open('/fixture/reservation/demo', 'step=confirmed&fail=reservation.copy'); await page.getByRole('button', { name: 'تحميل نموذج الحجز الموقع', exact: true }).click(); await page.getByRole('alert').waitFor(); await layout('reservation-signed-copy-refused'); await reservationRetry().click(); await page.getByRole('alert').waitFor({ state: 'hidden' }); assert((await calls('reservation.copy')).length === 2, 'Signed-copy Retry duplicated or skipped its request.'); await layout('reservation-signed-copy-recovered');
        }
        if (!process.argv.some((flag) => ['--broker-only', '--reservation-only', '--tracked-only'].includes(flag))) {
          const ink = async (canvas) => { await canvas.waitFor({ state: 'visible' }); await page.waitForFunction(() => [...document.querySelectorAll('canvas')].some((node) => node.width > 200 && node.height > 280));
            for (let n = 0; n < 80; n++) { const marks = await canvas.evaluate((node) => { if (!node.width || !node.height) return 0; const image = node.getContext('2d').getImageData(0, Math.floor(node.height * .15), node.width, Math.floor(node.height * .65)); let dark = 0; for (let i = 0; i < image.data.length; i += 4) if (image.data[i] < 90 && image.data[i+1] < 90 && image.data[i+2] < 90 && image.data[i+3] > 0) dark++; return dark; }); const dimensions = await canvas.evaluate((node) => ({ width: node.width, height: node.height, sampledPixels: Math.ceil(node.width * Math.floor(node.height * .65)) })); const minimum = Math.max(10, Math.ceil(dimensions.sampledPixels * .00025)); if (marks >= minimum) { (run.pdfPaints ??= []).push({ ...dimensions, darkBodySamples: marks, required: minimum }); return; } if (n === 79) console.error('PDF body diagnostics', { ...dimensions, darkBodyPixels: marks, required: minimum }); await page.waitForTimeout(100); } throw new Error('PDF body text did not paint.'); };
          let pdfReads = 0, releaseRetryPdf, retryPdfStarted;
          const retryStarted = new Promise((resolve) => { retryPdfStarted = resolve; }), retryHeld = new Promise((resolve) => { releaseRetryPdf = resolve; });
          await page.route('**/fixture/readable-customer.pdf', async (route) => { pdfReads++; if (pdfReads === 1) return route.fulfill({ status: 503, contentType: 'text/plain', body: 'SIMULATED private refusal 42501' }); if (pdfReads === 2) { retryPdfStarted(); await retryHeld; } return route.continue(); });
          await open('/fixture/share/pdf'); await page.getByRole('alert').waitFor();
          assert(!/42501|503|pdf.worker|readable-customer.pdf/.test(await page.locator('body').innerText()), 'PDF read failure exposed technical details.'); await layout('share-pdf-read-refused');
          await retry().click(); await retryStarted;
          try { assert(await page.getByRole('alert').isVisible() && await retry().getAttribute('aria-busy') === 'true', 'PDF failure disappeared before its Retry completed.'); await layout('share-pdf-retry-pending'); } finally { releaseRetryPdf(); }
          await ink(page.locator('canvas').first());
          assert(pdfReads === 2 && (await calls('share.read')).length === 1, 'PDF retry duplicated metadata read or PDF download.'); await layout('share-pdf-read-recovered');
          await page.unroute('**/fixture/readable-customer.pdf');
          let releasePdf, heldPdfStarted;
          const started = new Promise((resolve) => { heldPdfStarted = resolve; });
          const held = new Promise((resolve) => { releasePdf = resolve; });
          await page.route('**/fixture/readable-customer.pdf?held=1', async (route) => { heldPdfStarted(); await held; try { await route.fulfill({ status: 200, contentType: 'application/pdf', body: servedPdf }); } catch { /* Old request correctly cancelled on URL replacement. */ } });
          await page.goto(`${origin}/fixture/pdf-probe?lang=${lang}`, { waitUntil: 'domcontentloaded' }); await started;
          await page.evaluate(() => window.publicControlPdfUrl('/fixture/readable-customer.pdf?current=1')); await ink(page.locator('canvas').first()); releasePdf(); await page.waitForTimeout(300);
          assert((await calls('pdf.page')).every((entry) => entry.values[0].includes('current=1')) && !await page.getByRole('alert').count(), 'An old PDF completion replaced or notified the current URL.');
          await page.unroute('**/fixture/readable-customer.pdf?held=1');
          await open('/fixture/share/pdf'); await page.getByRole('heading', { name: 'TEST readable customer PDF', exact: true }).waitFor(); const first = page.locator('canvas').first(); await ink(first); await layout('share-readable-pdf');
          assert(await page.getByRole('button', { name: t('Download', 'تنزيل'), exact: true }).evaluate((node) => { const content = node.querySelector('.standard-button__content').getBoundingClientRect(), button = node.getBoundingClientRect(); return content.left >= button.left && content.right <= button.right; }), 'Public Download label or icon is clipped.');
          await page.getByRole('button', { name: t('Zoom in', 'تكبير'), exact: true }).click(); await page.getByRole('button', { name: t('Zoom in', 'تكبير'), exact: true }).click(); await ink(first); await layout('share-readable-pdf-zoom');
          const second = page.locator('canvas').nth(1); await second.scrollIntoViewIfNeeded(); await ink(second); await layout('share-readable-pdf-page-two');
          await open('/fixture/brokers/demo', 'p=00000000-0000-4000-8000-000000000001&tab=documents'); await page.getByRole('button', { name: t('View', 'عرض'), exact: true }).click(); await page.getByRole('dialog').waitFor(); await ink(page.getByRole('dialog').locator('canvas').first());
          const bounds = await page.getByRole('dialog').locator('.customer-public-document').boundingBox(); assert(bounds && bounds.width > 200 && bounds.height >= 360, 'Public PDF wrapper collapsed.'); await layout('broker-readable-document'); await page.keyboard.press('Escape'); await page.getByRole('dialog').waitFor({ state: 'hidden' });
          const opposite = lang === 'ar' ? 'en' : 'ar'; await open('/fixture/brokers/demo', `p=00000000-0000-4000-8000-000000000001&tab=units&stored-lang=${opposite}`);
          await page.locator('button[data-picker-trigger]').filter({ hasText: new RegExp('^' + t('Type', 'النوع')) }).click(); await page.getByRole('combobox', { name: t('Search Type', 'ابحث في النوع'), exact: true }).waitFor(); assert(await page.evaluate(() => window.publicControlStoredLanguage()) === opposite, 'Broker URL locale overwrote the saved app preference.'); await layout('broker-url-locale-company-picker'); await page.keyboard.press('Escape'); await page.getByRole('dialog').waitFor({ state: 'hidden' });
          await page.evaluate(() => window.publicControlNavigate('/fixture/scope-probe')); await page.getByRole('heading', { name: 'TEST scope cleanup', exact: true }).waitFor();
          assert(await page.locator('[data-scope-language]').innerText() === opposite && await page.evaluate(() => document.documentElement.style.getPropertyValue('--color-copper')) === '', 'Leaving the public page leaked company theme or locale into shared controls.'); run.scopeCleanup = { savedLanguage: opposite, restored: true };
        }
        assert(!errors.length && !external.length, JSON.stringify({ errors, external })); run.errors = errors; run.external = external;
      } catch (error) { if (dir) { mkdirSync(dir, { recursive: true }); await page.screenshot({ path: join(dir, `${width}-${lang}-FAILED.png`), fullPage: true }); writeFileSync(join(dir, `${width}-${lang}-FAILED.txt`), await page.locator('body').innerText()); } throw error; }
      finally { await page.close(); }
    }
    console.log(`Public pages PASS: ${evidence.runs.length} layouts, ${evidence.runs.reduce((sum, run) => sum + run.states.length, 0)} states.`);
  } finally { if (dir) writeFileSync(join(dir, 'evidence.json'), JSON.stringify(evidence, null, 2)); await browser?.close(); server.kill('SIGTERM'); }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
