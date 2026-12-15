#!/usr/bin/env node
/**
 * The Arabic part of the Engineering Agent's test set: an invented project, «أبراج المثال» (fictional), printed by Chrome
 * so the PDFs carry a real Arabic text layer, as an office's export would. Nothing private or copied.
 *   node scripts/reader-eval/make-arabic.mjs [--out <folder>]   (Chrome or Edge must be installed; DESIGN_BROWSER_EXE to choose)
 * Files, 24 units (building أ, floors 1 to 6, 4 flats a floor):
 *   ar-01-price-list.pdf   a price list table in Arabic, Arabic-Indic digits (١٠١), status words متاح / محجوز / مباع
 *   ar-02-floor-plans.pdf  one plate per floor: each flat's number in Latin digits, its model, area «م²» and rooms in Arabic
 * truth-ar.json: the units and which files show what.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const outArg = process.argv.indexOf('--out');
const OUT = outArg > 0 ? process.argv[outArg + 1] : join(fileURLToPath(new URL('.', import.meta.url)), 'set');
mkdirSync(OUT, { recursive: true });
const exe = [process.env.DESIGN_BROWSER_EXE, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => p && existsSync(p));
if (!exe) throw new Error('Chrome or Edge is needed to print the Arabic PDFs');

const MODELS = { 'نموذج أ': { bedrooms: 3, bathrooms: 3, area: 145.5 }, 'نموذج ب': { bedrooms: 2, bathrooms: 2, area: 112.75 } };
const STATUS = ['available', 'available', 'reserved', 'sold'];
const WORD = { available: 'متاح', reserved: 'محجوز', sold: 'مباع' };
const indic = (s) => String(s).replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[d]);
const units = [];
for (let floor = 1; floor <= 6; floor++) for (let n = 1; n <= 4; n++) {
  const model = n % 2 ? 'نموذج أ' : 'نموذج ب', m = MODELS[model];
  units.push({ code: `${floor}0${n}`, building: 'أ', floor: String(floor), model, kind: null, bedrooms: m.bedrooms, bathrooms: m.bathrooms, area: m.area,
    priceBeforeTax: Math.round(m.area * (5200 + floor * 80) / 1000) * 1000, status: STATUS[(floor + n) % 4], files: ['ar-01-price-list.pdf', 'ar-02-floor-plans.pdf'] });
}

const page = (body) => `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><style>
  @page { size: A3 landscape; margin: 14mm } body { font-family: 'Segoe UI', Tahoma, Arial, sans-serif; } h1 { font-size: 22px }
  table { border-collapse: collapse; width: 100% } td, th { border: 1px solid #444; padding: 4px 8px; font-size: 13px; text-align: center }
  .plate { position: relative; height: 560px; border: 3px solid #000; margin-top: 20px; page-break-after: always }
  .flat { position: absolute; top: 8px; width: 23%; height: 260px; border: 2px solid #000; padding: 8px; box-sizing: border-box; font-size: 12px }
  .flat b { font-size: 20px; display: block } .corridor { position: absolute; top: 290px; left: 0; right: 0; border-top: 1px solid #000; border-bottom: 1px solid #000; height: 40px; text-align: center; line-height: 40px }
</style></head><body>${body}</body></html>`;

const browser = await chromium.launch({ executablePath: exe, headless: true });
const print = async (html, name) => { const p = await browser.newPage(); await p.setContent(html); await p.pdf({ path: join(OUT, name), format: 'A3', landscape: true, printBackground: true }); await p.close(); };

await print(page(`<h1>أبراج المثال (مشروع وهمي للاختبار) — قائمة الأسعار</h1><p>الأسعار بالريال السعودي قبل ضريبة التصرفات العقارية</p>
<table><tr><th>رقم الوحدة</th><th>المبنى</th><th>الدور</th><th>النموذج</th><th>غرف النوم</th><th>دورات المياه</th><th>المساحة م²</th><th>السعر</th><th>الحالة</th></tr>
${units.map((u) => `<tr><td>${indic(u.code)}</td><td>${u.building}</td><td>${indic(u.floor)}</td><td>${u.model}</td><td>${indic(u.bedrooms)}</td><td>${indic(u.bathrooms)}</td><td>${indic(u.area.toFixed(2))}</td><td>${indic(u.priceBeforeTax.toLocaleString('en'))}</td><td>${WORD[u.status]}</td></tr>`).join('')}
</table>`), 'ar-01-price-list.pdf');

await print(page([1, 2, 3, 4, 5, 6].map((floor) => `<h1>المبنى أ — مخطط الدور ${floor}</h1><div class="plate">${units.filter((u) => u.floor === String(floor)).map((u, i) => `
  <div class="flat" style="right:${1 + i * 25}%"><b>${u.code}</b>${u.model}<br>المساحة ${u.area.toFixed(2)} م²<br><br>صالة<br>مطبخ<br>${Array.from({ length: u.bedrooms }, (_, k) => (k ? 'غرفة نوم' : 'غرفة نوم رئيسية')).join('<br>')}<br>${Array.from({ length: u.bathrooms }, () => 'دورة مياه').join('<br>')}</div>`).join('')}
  <div class="corridor">ممر</div></div>`).join('')), 'ar-02-floor-plans.pdf');
await browser.close();

writeFileSync(join(OUT, 'truth-ar.json'), `${JSON.stringify({ project: 'أبراج المثال (fictional)', made: 'scripts/reader-eval/make-arabic.mjs',
  fields: ['code', 'building', 'floor', 'model', 'kind', 'bedrooms', 'bathrooms', 'area', 'priceBeforeTax', 'status'],
  printed: { 'ar-01-price-list.pdf': ['code', 'building', 'floor', 'model', 'bedrooms', 'bathrooms', 'area', 'priceBeforeTax', 'status'],
    'ar-02-floor-plans.pdf': ['code', 'floor', 'model', 'bedrooms', 'bathrooms', 'area'] }, units }, null, 1)}\n`);
console.log(`${units.length} units in ${OUT}`);
