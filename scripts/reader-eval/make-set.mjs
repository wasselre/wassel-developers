#!/usr/bin/env node
/**
 * The Engineering Agent's test set (Rayyan, 15 Dec 2026): an invented project, written here, so nothing private or
 * copyrighted is ever in the repository (it is public). Every file is drawn from one list of units, which is also the
 * hand-checkable ground truth (truth.json), so a score always compares against what the files really print.
 *
 *   node scripts/reader-eval/make-set.mjs [--out <folder>]     writes the files and truth.json (default: scripts/reader-eval/set)
 *
 * The project, "Example Heights" (fictional; no real developer, place or price):
 *   Buildings A (4 floors) and B (8 floors), 4 flats a floor, 48 flats:
 *     01-price-list.xlsx        the developer's price sheet: Arabic headers, two title rows, a totals row, one row per flat
 *     02-floor-plans.pdf        vector floor plates, one page a floor: walls, the flat's number (101; the building is in the title),
 *                               its type and area, room names
 *     03-plans-scanned.pdf      Building B floors 5 to 8 as a slightly turned scan: no text at all, only a picture
 *     04-brochure.pdf           marketing text and the flat types (bedrooms, bathrooms, area by type), no flat numbers
 *     05-building-a-l1.dxf      Building A's first floor as an AutoCAD exchange file (lines, text); a DWG needs a converter
 *   Tower T, the large and complex part: 40 floors of 8 flats, 2-floor duplexes on 39-40, 6 shops on the ground floor:
 *     06-tower-price-list.xlsx  326 rows, English headers, areas in square feet, sold rows marked in a status column
 *     07-tower-plans.pdf        41 vector plates with whole codes (T-0101): the ground floor, 38 typical floors, two duplex floors
 * Fixed seed: the same files every time.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { jsPDF } from 'jspdf';
import ExcelJS from 'exceljs';
import { createCanvas } from '@napi-rs/canvas';

const here = fileURLToPath(new URL('.', import.meta.url));
const outArg = process.argv.indexOf('--out');
const OUT = outArg > 0 ? process.argv[outArg + 1] : join(here, 'set');
mkdirSync(OUT, { recursive: true });

// ---------------------------------------------------------------- the units (ground truth)
let seed = 7;
const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = (list) => list[Math.floor(random() * list.length)];

/** Flat types: bedrooms, bathrooms, area in m2. A flat's area is its type's, give or take a little (corner flats). */
const TYPES = {
  A1: { bedrooms: 2, bathrooms: 2, area: 98.5, kind: 'Apartment' },
  A2: { bedrooms: 3, bathrooms: 3, area: 132.25, kind: 'Apartment' },
  B1: { bedrooms: 1, bathrooms: 1, area: 64.0, kind: 'Apartment' },
  B2: { bedrooms: 4, bathrooms: 4, area: 168.75, kind: 'Apartment' },
  T1: { bedrooms: 1, bathrooms: 2, area: 72.4, kind: 'Apartment' },
  T2: { bedrooms: 2, bathrooms: 3, area: 118.9, kind: 'Apartment' },
  T3: { bedrooms: 3, bathrooms: 4, area: 156.3, kind: 'Apartment' },
  PH: { bedrooms: 5, bathrooms: 6, area: 402.6, kind: 'Duplex' },
  S: { bedrooms: 0, bathrooms: 1, area: 85.0, kind: 'Shop' },
};
const STATUS = ['available', 'available', 'available', 'reserved', 'sold'];
const units = [];
const unit = (u) => { units.push({ ...u, files: [] }); return u; };

for (const [building, floors] of [['A', 4], ['B', 8]]) {
  for (let floor = 1; floor <= floors; floor++) {
    for (let n = 1; n <= 4; n++) {
      const model = building === 'A' ? (n % 2 ? 'A1' : 'A2') : (n === 4 ? 'B2' : n === 1 ? 'B1' : 'A1');
      const t = TYPES[model];
      const area = Math.round((t.area + (n === 1 || n === 4 ? 2.5 : 0)) * 100) / 100;
      unit({ code: `${building}-${floor}0${n}`, building, floor: String(floor), model, kind: t.kind, bedrooms: t.bedrooms, bathrooms: t.bathrooms,
        area, priceBeforeTax: Math.round(area * (4200 + floor * 60) / 1000) * 1000, status: pick(STATUS) });
    }
  }
}
for (let s = 1; s <= 6; s++) unit({ code: `T-G0${s}`, building: 'T', floor: '0', model: 'S', kind: 'Shop', bedrooms: 0, bathrooms: 1, area: 85 + s * 5, priceBeforeTax: (85 + s * 5) * 9000, status: pick(STATUS) });
for (let floor = 1; floor <= 38; floor++) {
  for (let n = 1; n <= 8; n++) {
    const model = n <= 2 ? 'T3' : n <= 5 ? 'T2' : 'T1';
    const t = TYPES[model];
    unit({ code: `T-${String(floor).padStart(2, '0')}${String(n).padStart(2, '0')}`, building: 'T', floor: String(floor), model, kind: t.kind,
      bedrooms: t.bedrooms, bathrooms: t.bathrooms, area: t.area, priceBeforeTax: Math.round(t.area * (5100 + floor * 45) / 1000) * 1000, status: pick(STATUS) });
  }
}
for (let n = 1; n <= 8; n++) {
  const t = TYPES.PH;
  unit({ code: `T-39${String(n).padStart(2, '0')}`, building: 'T', floor: '39', model: 'PH', kind: t.kind, bedrooms: t.bedrooms, bathrooms: t.bathrooms,
    area: t.area, priceBeforeTax: Math.round(t.area * 9800 / 1000) * 1000, status: pick(STATUS) });
}
const of = (building) => units.filter((u) => u.building === building);
const onFloor = (building, floor) => units.filter((u) => u.building === building && u.floor === String(floor));

// ---------------------------------------------------------------- drawing a floor plate on any pen
const PAGE = { w: 1190, h: 842 }; // A3 landscape in points
/** Draws one floor: an outline, a corridor, and each flat as a box with walls, rooms, its code, type and area. */
function drawPlate(pen, title, flats, { perRow = 4, areaUnit = 'm2', note = '', plainNumbers = false } = {}) {
  pen.text(title, 60, 60, 22);
  pen.text('SCALE 1:100', 60, 790, 10);
  if (note) pen.text(note, 60, 810, 10);
  pen.text('EXAMPLE HEIGHTS - FICTIONAL TEST PROJECT', 760, 810, 9);
  const rows = Math.ceil(flats.length / perRow);
  const left = 60, top = 110, width = 1070, height = 620;
  pen.rect(left, top, width, height, 2);
  const corridorY = top + height / 2 - 20;
  pen.line(left, corridorY, left + width, corridorY, 1);
  pen.line(left, corridorY + 40, left + width, corridorY + 40, 1);
  pen.text('CORRIDOR', left + width / 2 - 30, corridorY + 25, 9);
  flats.forEach((u, i) => {
    const row = Math.floor(i / perRow), col = i % perRow;
    const cw = width / perRow, ch = (height - 40) / Math.max(rows, 2);
    const x = left + col * cw, y = row === 0 ? top : corridorY + 40 + (row - 1) * ch;
    pen.rect(x + 4, y + 4, cw - 8, ch - 8, 1.5);
    // Inner walls: a bedroom strip and a wet core.
    pen.line(x + cw * 0.55, y + 4, x + cw * 0.55, y + ch - 4, 0.8);
    pen.line(x + 4, y + ch * 0.55, x + cw * 0.55, y + ch * 0.55, 0.8);
    // Plans print either the whole code (T-0101) or only the flat's number (101) with the building in the title.
    pen.text(plainNumbers ? u.code.split('-')[1] : u.code, x + 14, y + 30, 16);
    pen.text(`TYPE ${u.model}`, x + 14, y + 48, 9);
    const area = areaUnit === 'sqft' ? `${(u.area * 10.7639).toFixed(0)} SQ.FT` : `${u.area.toFixed(2)} m²`;
    pen.text(`AREA ${area}`, x + 14, y + 62, 9);
    const rooms = u.kind === 'Shop' ? ['SHOP', 'WC'] : ['LIVING', 'KITCHEN', ...Array.from({ length: u.bedrooms }, (_, k) => (k ? 'BEDROOM' : 'MASTER BEDROOM')), ...Array.from({ length: u.bathrooms }, () => 'BATH')];
    rooms.forEach((room, k) => pen.text(room, x + (k % 2 ? cw * 0.6 : 14), y + 90 + Math.floor(k / 2) * 13, 7));
  });
}

/** A pen on a jsPDF page (vector lines and real text). */
const pdfPen = (doc) => ({
  text: (s, x, y, size) => { doc.setFontSize(size); doc.text(s, x, y); },
  line: (x0, y0, x1, y1, w) => { doc.setLineWidth(w); doc.line(x0, y0, x1, y1); },
  rect: (x, y, w, h, lw) => { doc.setLineWidth(lw); doc.rect(x, y, w, h); },
});
/** A pen on a canvas (pixels only), for the scan. */
const canvasPen = (ctx, k) => ({
  text: (s, x, y, size) => { ctx.font = `${size * k}px sans-serif`; ctx.fillText(s, x * k, y * k); },
  line: (x0, y0, x1, y1, w) => { ctx.lineWidth = w * k; ctx.beginPath(); ctx.moveTo(x0 * k, y0 * k); ctx.lineTo(x1 * k, y1 * k); ctx.stroke(); },
  rect: (x, y, w, h, lw) => { ctx.lineWidth = lw * k; ctx.strokeRect(x * k, y * k, w * k, h * k); },
});
const newPdf = () => new jsPDF({ orientation: 'landscape', unit: 'pt', format: [PAGE.h, PAGE.w], compress: true });
const savePdf = (doc, name) => writeFileSync(join(OUT, name), Buffer.from(doc.output('arraybuffer')));
const mark = (list, file) => { for (const u of list) if (!u.files.includes(file)) u.files.push(file); };

// ---------------------------------------------------------------- 01 price sheet, A and B (Arabic headers)
const ARABIC_STATUS = { available: 'متاح', reserved: 'محجوز', sold: 'مباع' };
{
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('قائمة الأسعار');
  ws.addRow(['مشروع مثال هايتس (مشروع وهمي للاختبار)']);
  ws.addRow(['الأسعار بالريال السعودي قبل ضريبة القيمة المضافة']);
  ws.addRow(['رقم الوحدة', 'المبنى', 'الدور', 'النموذج', 'غرف النوم', 'دورات المياه', 'المساحة م2', 'السعر قبل الضريبة', 'الحالة']);
  const list = [...of('A'), ...of('B')];
  for (const u of list) ws.addRow([u.code, u.building, Number(u.floor), u.model, u.bedrooms, u.bathrooms, u.area, u.priceBeforeTax, ARABIC_STATUS[u.status]]);
  ws.addRow(['الإجمالي', '', '', '', '', '', list.reduce((s, u) => s + u.area, 0), list.reduce((s, u) => s + u.priceBeforeTax, 0), '']);
  writeFileSync(join(OUT, '01-price-list.xlsx'), Buffer.from(await wb.xlsx.writeBuffer()));
  mark(list, '01-price-list.xlsx');
}

// ---------------------------------------------------------------- 02 vector plans, A and B
{
  const doc = newPdf();
  let first = true;
  for (const [building, floors] of [['A', 4], ['B', 8]]) {
    for (let floor = 1; floor <= floors; floor++) {
      if (!first) doc.addPage([PAGE.h, PAGE.w], 'landscape');
      first = false;
      drawPlate(pdfPen(doc), `BUILDING ${building} - FLOOR ${floor} PLAN`, onFloor(building, floor), { plainNumbers: true });
      mark(onFloor(building, floor), '02-floor-plans.pdf');
    }
  }
  savePdf(doc, '02-floor-plans.pdf');
}

// ---------------------------------------------------------------- 03 scanned plans, B floors 5 to 8 (picture only)
{
  const doc = newPdf();
  const k = 2; // 144 dpi
  for (let floor = 5; floor <= 8; floor++) {
    if (floor > 5) doc.addPage([PAGE.h, PAGE.w], 'landscape');
    const canvas = createCanvas(PAGE.w * k, PAGE.h * k);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#f4f1e8'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.translate(canvas.width / 2, canvas.height / 2); ctx.rotate(0.012 * (floor % 2 ? 1 : -1)); ctx.translate(-canvas.width / 2, -canvas.height / 2);
    ctx.fillStyle = '#222'; ctx.strokeStyle = '#333';
    drawPlate(canvasPen(ctx, k), `BUILDING B - FLOOR ${floor} PLAN`, onFloor('B', floor), { plainNumbers: true });
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < img.data.length; i += 4) { const n = (random() - 0.5) * 28; img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n; }
    ctx.putImageData(img, 0, 0);
    doc.addImage(canvas.toBuffer('image/jpeg', 70), 'JPEG', 0, 0, PAGE.w, PAGE.h);
    mark(onFloor('B', floor), '03-plans-scanned.pdf');
  }
  savePdf(doc, '03-plans-scanned.pdf');
}

// ---------------------------------------------------------------- 04 brochure (types, no flat numbers)
{
  const doc = newPdf();
  const pen = pdfPen(doc);
  pen.text('EXAMPLE HEIGHTS', 60, 120, 40);
  pen.text('A fictional residential project, invented for testing. No real place, company or price.', 60, 170, 14);
  pen.text('Two mid-rise buildings, A and B, and the 40-floor Tower T with shops on its ground floor.', 60, 195, 14);
  doc.addPage([PAGE.h, PAGE.w], 'landscape');
  pen.text('APARTMENT TYPES', 60, 80, 26);
  const head = ['TYPE', 'BEDROOMS', 'BATHROOMS', 'AREA (m²)', 'WHERE'];
  head.forEach((h, i) => pen.text(h, 60 + i * 200, 140, 12));
  const where = { A1: 'Buildings A and B', A2: 'Building A', B1: 'Building B', B2: 'Building B', T1: 'Tower T', T2: 'Tower T', T3: 'Tower T', PH: 'Tower T, floors 39-40' };
  Object.entries(TYPES).filter(([k]) => k !== 'S').forEach(([k, t], r) => {
    [k, String(t.bedrooms), String(t.bathrooms), t.area.toFixed(2), where[k]].forEach((v, i) => pen.text(v, 60 + i * 200, 170 + r * 28, 12));
  });
  savePdf(doc, '04-brochure.pdf');
}

// ---------------------------------------------------------------- 05 DXF, Building A floor 1 (AutoCAD exchange format, R12)
{
  const out = ['0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '6', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES'];
  const line = (x0, y0, x1, y1, layer) => out.push('0', 'LINE', '8', layer, '10', String(x0), '20', String(y0), '30', '0', '11', String(x1), '21', String(y1), '31', '0');
  const text = (s, x, y, h, layer) => out.push('0', 'TEXT', '8', layer, '10', String(x), '20', String(y), '30', '0', '40', String(h), '1', s);
  const flats = onFloor('A', 1);
  flats.forEach((u, i) => {
    const x = i * 12, y = 0, w = 11.6, h = 9; // metres
    line(x, y, x + w, y, 'A-WALL'); line(x + w, y, x + w, y + h, 'A-WALL'); line(x + w, y + h, x, y + h, 'A-WALL'); line(x, y + h, x, y, 'A-WALL');
    text(u.code, x + 0.5, y + 8, 0.5, 'A-ANNO-UNIT');
    text(`TYPE ${u.model}`, x + 0.5, y + 7.2, 0.25, 'A-ANNO-UNIT');
    text(`AREA ${u.area.toFixed(2)} m2`, x + 0.5, y + 6.7, 0.25, 'A-AREA');
  });
  text('BUILDING A - FLOOR 1 PLAN', 0, 11, 0.8, 'A-ANNO-TTLB');
  out.push('0', 'ENDSEC', '0', 'EOF');
  writeFileSync(join(OUT, '05-building-a-l1.dxf'), out.join('\r\n'));
  mark(flats, '05-building-a-l1.dxf');
}

// ---------------------------------------------------------------- 06 tower price sheet (English, square feet)
{
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Tower T');
  ws.addRow(['Unit No', 'Floor', 'Unit Type', 'Bedrooms', 'Bathrooms', 'Area (sq ft)', 'Price (SAR, excl. VAT)', 'Status']);
  const list = of('T');
  for (const u of list) ws.addRow([u.code, u.floor === '0' ? 'G' : u.floor === '39' ? '39-40' : Number(u.floor), u.model, u.bedrooms, u.bathrooms, Math.round(u.area * 10.7639), u.priceBeforeTax, u.status === 'available' ? 'Available' : u.status === 'reserved' ? 'On hold' : 'Sold']);
  writeFileSync(join(OUT, '06-tower-price-list.xlsx'), Buffer.from(await wb.xlsx.writeBuffer()));
  mark(list, '06-tower-price-list.xlsx');
}

// ---------------------------------------------------------------- 07 tower plans (41 plates)
{
  const doc = newPdf();
  drawPlate(pdfPen(doc), 'TOWER T - GROUND FLOOR PLAN (RETAIL)', onFloor('T', 0), { perRow: 3 });
  mark(onFloor('T', 0), '07-tower-plans.pdf');
  for (let floor = 1; floor <= 38; floor++) {
    doc.addPage([PAGE.h, PAGE.w], 'landscape');
    drawPlate(pdfPen(doc), `TOWER T - LEVEL ${floor} PLAN`, onFloor('T', floor));
    mark(onFloor('T', floor), '07-tower-plans.pdf');
  }
  for (const level of [39, 40]) {
    doc.addPage([PAGE.h, PAGE.w], 'landscape');
    drawPlate(pdfPen(doc), `TOWER T - LEVEL ${level} PLAN (DUPLEX ${level === 39 ? 'LOWER' : 'UPPER'} FLOOR)`, onFloor('T', 39), { note: 'Duplex units continue on the other level.' });
  }
  mark(onFloor('T', 39), '07-tower-plans.pdf');
  savePdf(doc, '07-tower-plans.pdf');
}

// ---------------------------------------------------------------- truth.json: the units, and which files show each
const FIELDS = ['code', 'building', 'floor', 'model', 'kind', 'bedrooms', 'bathrooms', 'area', 'priceBeforeTax', 'status'];
writeFileSync(join(OUT, 'truth.json'), `${JSON.stringify({
  project: 'Example Heights (fictional)',
  made: 'scripts/reader-eval/make-set.mjs',
  fields: FIELDS,
  /** What each file prints, so a value missing from every file a unit is in is not counted against the reader. */
  printed: {
    '01-price-list.xlsx': ['code', 'building', 'floor', 'model', 'bedrooms', 'bathrooms', 'area', 'priceBeforeTax', 'status'],
    '02-floor-plans.pdf': ['code', 'building', 'floor', 'model', 'bedrooms', 'bathrooms', 'area'],
    '03-plans-scanned.pdf': ['code', 'building', 'floor', 'model', 'bedrooms', 'bathrooms', 'area'],
    '04-brochure.pdf': [],
    '05-building-a-l1.dxf': ['code', 'building', 'floor', 'model', 'area'],
    '06-tower-price-list.xlsx': ['code', 'floor', 'model', 'bedrooms', 'bathrooms', 'area', 'priceBeforeTax', 'status'],
    '07-tower-plans.pdf': ['code', 'building', 'floor', 'model', 'bedrooms', 'bathrooms', 'area'],
  },
  units: units.map((u) => Object.fromEntries([...FIELDS.map((f) => [f, u[f]]), ['files', u.files]])),
}, null, 1)}\n`);
console.log(`${units.length} units in ${OUT}`);
