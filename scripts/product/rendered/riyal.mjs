#!/usr/bin/env node
/**
 * Money on every sample page (design standard B6.2; owner decision, 13 December 2026): the official riyal symbol stands left
 * of the number, in Arabic and English, and no page mixes it with "SAR", «ر.س» or «ريال».
 *
 * The text on the page is letters; the app's font draws the symbol (src/components/ui/standard/format.ts). So this reads the
 * text, the font and its features, and fails when a visible amount or unit:
 *   - stays in letters (no mark from the shared helper, and no label that draws the unit);
 *   - is in another font than the app's, which has no symbol;
 *   - writes the old word «ريال», or the unit after the number in English;
 *   - parts from its number over two lines (1366, 820 and 390 px).
 * It also proves the two promises made to the owner: without the font a price shows as letters, and a copied price has letters.
 *
 * Sample pages only, on a fake project; no request leaves the page.
 *   node scripts/product/rendered/riyal.mjs [--origin http://127.0.0.1:5173] [--only finance,property]
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { startMarketingPreview } from '../marketing-ui-preview.mjs';
import { withAppFonts } from '../app-fonts.mjs';

/** Every sample page that shows money, or may: by address. A page opened in a view of its own is named once per view;
 *  « » selector» opens what stands behind that row first. */
const PAGES = [
  'ad-leads-preview.html', 'ai-usage-preview.html', 'brokers-campaigns-preview.html', 'brokers-collections-preview.html', 'campaign-preview.html',
  'client-profile-preview.html', 'client-surfaces-preview.html', 'dashboards-preview.html', 'design-standard-brokers-preview.html',
  'design-standard-chats-preview.html', 'design-standard-clientboard-preview.html', 'design-standard-clientpage-preview.html',
  'design-standard-clienttabs-preview.html', 'design-standard-controls-preview.html', 'design-standard-dashboards-preview.html',
  'design-standard-finance-preview.html', 'design-standard-finance-preview.html?bill=b1', 'design-standard-financing-preview.html',
  'design-standard-followups-preview.html', 'design-standard-header-preview.html', 'design-standard-hr-preview.html',
  'design-standard-inventory-nested-preview.html', 'design-standard-inventory-preview.html', 'design-standard-legal-preview.html',
  'design-standard-managerboard-preview.html', 'design-standard-mywork-preview.html', 'design-standard-people-plan-preview.html?view=plan&tab=subscriptions',
  'design-standard-people-plan-preview.html?view=plan&tab=usage', 'design-standard-people-plan-preview.html?view=plan&tab=statements',
  'design-standard-people-plan-preview.html?view=plan&tab=settings', 'design-standard-people-plan-preview.html?view=ai',
  'design-standard-pm-lease-preview.html', 'design-standard-preview.html', 'design-standard-procurement-preview.html',
  'design-standard-procurement-preview.html?screen=orders', 'design-standard-property-preview.html', 'design-standard-property-preview.html?first=buildings',
  'design-standard-records-preview.html', 'design-standard-salesreports-preview.html',
  'design-standard-salesreports-preview.html?screen=reports', 'design-standard-screens-preview.html', 'design-standard-settings-preview.html',
  'design-standard-shared-preview.html', 'design-standard-task-preview.html', 'file-ai-settings-preview.html', 'finance-preview.html', 'hr-preview.html',
  'legal-preview.html', 'marketing-preview.html', 'marketing-workspace-preview.html', 'plan-usage-preview.html', 'pm-dashboard-preview.html',
  'procurement-preview.html', 'property-management-preview.html?section=today&rent=1', 'property-management-preview.html?section=rent&rent=1',
  'property-management-preview.html?section=rent&rent=1&pm-rent-x-lease=l2', 'property-management-preview.html?section=finance&rent=1',
  ...['leasing', 'properties', 'maintenance', 'agreements'].map((section) => `property-management-preview.html?section=${section}&rent=1`),
  'reservation-tool-preview.html', 'sales-preview.html', 'settings-preview.html', 'whatsapp-line-order-preview.html', 'whatsapp-lines-preview.html',
  'whatsapp-official-preview.html', 'marketing-ui-preview.html#/m', 'marketing-ui-preview.html#/m/spend', 'marketing-ui-preview.html#/m/rules',
  'marketing-ui-preview.html#/m/projects', 'marketing-ui-preview.html#/m/results',
  'design-standard-brokers-preview.html?screen=commissions', 'design-standard-brokers-preview.html?screen=deals',
  ...['d4', 'd7', 'd8', 'd10'].map((deal) => `design-standard-brokers-preview.html?screen=deals&deal=${deal}`),
  'design-standard-inventory-nested-preview.html?case=commercial', 'design-standard-inventory-nested-preview.html?case=commercial&money=1',
  'design-standard-inventory-nested-preview.html?case=units', 'design-standard-inventory-nested-preview.html?case=units » .standard-data-list__row-open:visible, .standard-data-list__card-open:visible',
  // What a customer or an outside broker opens from a link.
  'fixture/reservation/demo?step=sign', 'fixture/reservation/demo?step=receipt', 'fixture/reservation/demo?step=confirmed',
  'fixture/brokers/demo?', 'fixture/brokers/demo?p=00000000-0000-4000-8000-000000000001', 'fixture/tracked/demo?', 'fixture/tracked/demo/units?',
  'design-standard-followups-preview.html?screen=finder', 'design-standard-chats-preview.html?screen=picker',
  // Settings → Online payments → Card payments (docs/payments-disputes.md).
  'design-standard-payment-disputes-preview.html',
];
/** Where an amount could part from its symbol, or money is dense: also on a tablet and a phone. */
const NARROW = ['fixture/', 'property-management-preview.html', 'design-standard-pm-lease', 'design-standard-property', 'design-standard-chats', 'pm-dashboard', 'design-standard-finance', 'design-standard-procurement', 'design-standard-salesreports', 'design-standard-brokers', 'design-standard-inventory-preview', 'design-standard-inventory-nested-preview.html?case=units »'];

const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const only = arg('only')?.split(',');

const BRAND = readFileSync(new URL('../../../src/brand.css', import.meta.url), 'utf8');

/** Runs in the page. */
function readMoney() {
  const word = /(^|[^A-Z])SAR(?![A-Z])|ر\.س/, found = { letters: [], font: [], old: [], order: [], parted: [] };
  let drawn = 0;
  const seen = (element) => { const box = element.getBoundingClientRect(); return box.width > 1 && box.height > 1; };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode, text = node.data, parent = node.parentElement;
    if (!parent || !seen(parent) || parent.closest('style, script, input, textarea, option, .currency-letters')) continue;
    const where = `${parent.tagName.toLowerCase()}.${String(parent.className?.baseVal ?? parent.className).trim().split(/\s+/).slice(0, 2).join('.')} «${text.trim().replace(/\s+/g, ' ').slice(0, 70)}»`;
    if (/\d[\d,.]*⁩?[\s ]*ريال(?!\s*(سعودي|قطري|عماني))|\(ريال\)/.test(text)) found.old.push(where);
    if (/\d[\d,.]*[\s ]SAR(?![A-Z])/.test(text)) found.order.push(where);
    for (const amount of text.matchAll(/SAR -?\d[\d,.]*|\d[\d,.]*⁩? ر\.س/g)) {
      const range = document.createRange(); range.setStart(node, amount.index); range.setEnd(node, amount.index + amount[0].length);
      const lines = new Set([...range.getClientRects()].filter((box) => box.width > 0).map((box) => Math.round(box.top / 8)));
      if (lines.size > 1) found.parted.push(where);
    }
    if (!word.test(text)) continue;
    const style = getComputedStyle(parent), rest = text.replace(/SAR /g, '').replace(/ر\.س؜/g, '');
    if (!/^["']?Wassel Tajawal/.test(style.fontFamily)) { found.font.push(where); continue; }
    const alone = /ss02/.test(style.fontFeatureSettings), bracket = /ss01/.test(style.fontFeatureSettings) && !/(^|[^(A-Z])SAR(?![A-Z])|[^(]ر\.س/.test(rest);
    if (word.test(rest) && !alone && !bracket) found.letters.push(where); else drawn += 1;
  }
  return { drawn, ...Object.fromEntries(Object.entries(found).map(([name, list]) => [name, [...new Set(list)]])) };
}

const SAYS = { letters: 'still in letters', font: 'not in the app’s font', old: 'the old word ريال', order: 'the unit after the number', parted: 'the symbol and its number on two lines' };

async function main() {
  // Each server has a cache folder of its own, so neither spoils the other's pages, nor another check's.
  const caches = [], cache = (name) => { const folder = mkdtempSync(join(tmpdir(), `wassel-riyal-${name}-`)); caches.push(folder); return folder; };
  const given = arg('origin'), { origin, child } = given ? { origin: given } : await startMarketingPreview(undefined, { cacheDir: cache('one') });
  // A few sample pages refuse any database, so they stay blank on the first server; those open on this one.
  const { origin: bareOrigin, child: bareChild } = given ? { origin: given } : await startMarketingPreview(undefined, { database: false, cacheDir: cache('two') });
  const { origin: linkOrigin, child: linkChild } = given ? { origin: given } : await startMarketingPreview(undefined, { cacheDir: cache('links'), config: 'src/dev/screens/public-pages/vite.config.mjs' });
  const executablePath = [process.env.DESIGN_BROWSER_EXE, chromium.executablePath(), '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium'].find((path) => path && existsSync(path));
  const browser = await chromium.launch({ executablePath });
  const faults = []; let amounts = 0, pages = 0;
  const open = async (path, lang, width, { fonts = true, permissions = [], on = path.startsWith('fixture/') ? linkOrigin : origin } = {}) => {
    const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce', timezoneId: 'Asia/Riyadh', permissions });
    if (fonts) await withAppFonts(context);
    // The older sample pages take the language the app remembers, not the one in the address.
    await context.addInitScript((language) => { const read = Storage.prototype.getItem; Storage.prototype.getItem = function (key) { return String(key).endsWith(':wassell_language') ? JSON.stringify(language) : read.call(this, key); }; }, lang);
    const page = await context.newPage();
    if (!fonts) await page.route('**/WasselTajawal*', (route) => route.abort());
    const [where, behind] = path.split(' » '), [address, hash] = where.split('#');
    await page.goto(`${on}/${address}${address.includes('?') ? '&' : '?'}lang=${lang}${hash ? `#${hash}` : ''}`, { timeout: 120000 });
    await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => undefined);
    const drew = await page.waitForFunction(() => document.body.innerText.trim().length >= 20, null, { timeout: on === origin ? 15000 : 60000 }).then(() => true, () => false);
    if (!drew) {
      await context.close();
      if (on !== origin || given) throw new Error('the page is blank');
      return open(path, lang, width, { fonts, permissions, on: bareOrigin });
    }
    // As in the app: its own stylesheet, and the language on the page itself. In English, text that names no font of its own is in Arial.
    await page.addStyleTag({ content: BRAND });
    await page.evaluate((language) => { document.documentElement.lang = language; return document.fonts.ready; }, lang);
    if (behind) { await page.locator(behind).first().click(); await page.locator('.unit-card').first().waitFor({ timeout: 15000 }); }
    await page.waitForTimeout(500);
    return { page, context };
  };
  try {
    const jobs = PAGES.filter((path) => !only || only.some((part) => path.includes(part)))
      .flatMap((path) => ['en', 'ar'].flatMap((lang) => (NARROW.some((part) => path.startsWith(part)) ? [1366, 820, 390] : [1366]).map((width) => ({ path, lang, width }))));
    const work = async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        const label = `${job.path} ${job.lang} ${job.width}`;
        try {
          const { page, context } = await open(job.path, job.lang, job.width);
          const read = await page.evaluate(readMoney);
          await context.close();
          pages += 1; amounts += read.drawn;
          for (const [kind, says] of Object.entries(SAYS)) for (const where of read[kind]) faults.push(`${label}: ${says}: ${where}`);
        } catch (error) { faults.push(`${label}: did not open: ${error.message.split('\n')[0]}`); }
      }
    };
    await Promise.all([work(), work(), work()]);

    // The two promises: no font, still letters; copied, letters.
    for (const lang of ['en', 'ar']) {
      const bare = await open('design-standard-finance-preview.html', lang, 820, { fonts: false });
      const loaded = await bare.page.evaluate(() => [...document.fonts].some((face) => /Wassel Tajawal/.test(face.family) && face.status === 'loaded'));
      const words = await bare.page.locator('body').innerText();
      if (loaded) faults.push(`no font ${lang}: the app's font loaded, so nothing was proven`);
      if (!/SAR \d|ر\.س/.test(words) || /⃁/.test(words)) faults.push(`no font ${lang}: a price is not letters without the font`);
      await bare.context.close();
      const copy = await open('design-standard-finance-preview.html', lang, 1366);
      const copied = await copy.page.evaluate(() => { const selection = getSelection(); selection.selectAllChildren(document.body); return selection.toString(); });
      if (!(lang === 'en' ? /SAR\s\d[\d,]*\.\d\d/ : /\d[\d,]*\.\d\d⁩?\sر\.س/).test(copied)) faults.push(`copy ${lang}: a copied price has no letters`);
      await copy.context.close();
    }
  } finally {
    await browser.close();
    child?.kill('SIGTERM');
    bareChild?.kill('SIGTERM');
    linkChild?.kill('SIGTERM');
    // Only the folders this run made; a file still held by a closing server is left to the system.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    for (const folder of caches) try { rmSync(folder, { recursive: true, force: true }); } catch { /* left to the system */ }
  }
  if (!only && amounts < 300) faults.push(`only ${amounts} amounts and units were found, so the pages did not draw as expected`);
  if (faults.length) throw new Error(`${faults.length} place(s) break B6.2:\n  ${faults.sort().join('\n  ')}`);
  console.log(`ok riyal: ${amounts} amounts and units on ${pages} sample pages draw the symbol, left of the number and on one line; without the font and when copied they are letters.`);
}

main().then(() => process.exit(0)).catch((error) => { console.error(`FAIL riyal: ${error.message}`); process.exit(1); });
