/**
 * Excel and CSV price lists: code reads every row; the AI only maps the columns, from the first
 * and last rows and the distinct values of short columns (owner's test, 16 Nov: 1,323 of 1,323
 * units right). Two lessons from that test are built in: a totals row is never a unit, and
 * every distinct status word in the column is mapped, not only those in the sample rows.
 */
import { latinDigits } from './rules';
import type { ReaderRow, RowStatus, RowValues } from './rows';

export type Grid = string[][];
export interface SheetMapping {
  sheet: string;
  header_row: number;
  columns: Record<'unit_code' | 'building' | 'floor' | 'unit_model' | 'unit_kind' | 'bedrooms' | 'bathrooms' | 'area' | 'price_before_tax' | 'price_with_tax' | 'status', number | null>;
  area_unit: 'm2' | 'sqft';
  carry_down: number[];
  status_values: { printed: string; meaning: 'available' | 'reserved' | 'sold' | 'unknown' }[];
  notes: string;
}

const SQFT = 10.7639;
/** A code or label that names a total, not a unit. */
// `\b` never matches after an Arabic letter in JavaScript, so the word ends at a space or the cell's end (business review J2-3).
const TOTAL_WORDS = /^(?:الإجمالي|الاجمالي|المجموع|إجمالي|اجمالي|total|totals|sum|grand total)(?=\s|$|[:：])/i;

export async function loadSheets(file: File): Promise<Record<string, Grid>> {
  const XLSX = await import('xlsx');
  const bytes = new Uint8Array(await file.arrayBuffer());
  let wb;
  if (/\.csv$/i.test(file.name)) {
    const text = new TextDecoder('utf-8').decode(bytes).replace(/^﻿/, '');
    const first = text.split('\n')[0] ?? '';
    const semicolons = first.match(/;/g)?.length ?? 0;
    const commas = first.match(/,/g)?.length ?? 0;
    wb = XLSX.read(text, { type: 'string', FS: semicolons > commas ? ';' : ',', raw: true });
  } else {
    wb = XLSX.read(bytes, { type: 'array', raw: true });
  }
  return Object.fromEntries(wb.SheetNames.map((name) => [name, (XLSX.utils.sheet_to_json(wb.Sheets[name]!, { header: 1, raw: false, defval: '' }) as unknown[][]).map((r) => r.map((c) => String(c ?? '')))]));
}

/** What the AI sees: each sheet's first 12 and last 4 rows, and every distinct value of short columns. */
export function sheetPreview(fileName: string, sheets: Record<string, Grid>): string {
  const parts = [`File: ${fileName}`];
  for (const [name, rows] of Object.entries(sheets)) {
    const pick = rows.length <= 18 ? rows.map((r, i) => [i, r] as const) : [...rows.slice(0, 12).map((r, i) => [i, r] as const), ...rows.slice(-4).map((r, i) => [rows.length - 4 + i, r] as const)];
    parts.push(`Sheet "${name}" (${rows.length} rows)\n${pick.map(([i, r]) => `${i}: ${r.map((c, j) => `[${j}] ${c}`).join(' | ')}`).join('\n')}`);
    const width = Math.max(0, ...rows.map((r) => r.length));
    const short: string[] = [];
    for (let c = 0; c < width; c++) {
      const values = [...new Set(rows.slice(1).map((r) => (r[c] ?? '').trim()).filter(Boolean))];
      if (values.length > 0 && values.length <= 12 && values.every((v) => v.length <= 24)) short.push(`[${c}] ${values.join(' | ')}`);
    }
    if (short.length) parts.push(`Distinct values of short columns in "${name}":\n${short.join('\n')}`);
  }
  return parts.join('\n\n');
}

export function cellNumber(v: string | undefined): number | null {
  const s = latinDigits(String(v ?? '')).replace(/[^\d.\-]/g, '');
  if (!s || s === '.' || s === '-') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Every unit row of the mapped sheet, read by code. */
export function sheetRows(fileName: string, sheets: Record<string, Grid>, m: SheetMapping): ReaderRow[] {
  const sheetName = sheets[m.sheet] ? m.sheet : Object.keys(sheets)[0]!;
  const rows = sheets[sheetName] ?? [];
  const status = new Map(m.status_values.map((s) => [s.printed.trim(), s.meaning]));
  const last: Record<number, string> = {};
  const out: ReaderRow[] = [];
  rows.slice(m.header_row + 1).forEach((row, i) => {
    const rowNumber = m.header_row + 2 + i;
    const cell = (c: number | null): string => {
      if (c === null) return '';
      let v = (row[c] ?? '').trim();
      if (!v && m.carry_down.includes(c)) v = last[c] ?? '';
      else if (v) last[c] = v;
      return v;
    };
    const code = latinDigits(cell(m.columns.unit_code)).trim();
    const area = cellNumber(cell(m.columns.area));
    const beforeTax = cellNumber(cell(m.columns.price_before_tax));
    const withTax = cellNumber(cell(m.columns.price_with_tax));
    const bedrooms = cellNumber(cell(m.columns.bedrooms));
    // A row with no code, or one that names a total, or that has no area, rooms or price, is not a unit.
    // A totals row, or a row with no area, rooms or price, is not a unit. A unit row with no code is kept,
    // and the project's numbering rule gives it one (business review r1, BW-8).
    const firstText = row.map((c) => String(c ?? '').trim()).find((c) => c && !/^[\d.,\s]+$/.test(c)) ?? '';
    if (TOTAL_WORDS.test(code) || TOTAL_WORDS.test(firstText) || (area === null && beforeTax === null && withTax === null && bedrooms === null)) return;
    const printedStatus = cell(m.columns.status);
    const meaning = printedStatus ? status.get(printedStatus) ?? 'unknown' : null;
    const values: RowValues = {
      code: code || null,
      building: cell(m.columns.building) || null,
      floor: cell(m.columns.floor) || null,
      model: cell(m.columns.unit_model) || null,
      kind: cell(m.columns.unit_kind) || null,
      bedrooms,
      bathrooms: cellNumber(cell(m.columns.bathrooms)),
      area: area === null ? null : m.area_unit === 'sqft' ? Math.round((area / SQFT) * 100) / 100 : area,
      priceBeforeTax: beforeTax,
      priceWithTax: withTax,
      status: (meaning === 'unknown' ? null : meaning) as RowStatus,
    };
    const printed = row.filter(Boolean).join(' | ');
    const source = { fileName, page: rowNumber, sheet: sheetName, box: null, approximate: false, printed, route: 'sheet' as const };
    out.push({
      key: `sheet:${fileName}:${sheetName}:${rowNumber}`,
      values,
      calculated: m.area_unit === 'sqft' && area !== null ? ['area'] : [],
      sources: { row: source },
      notes: m.area_unit === 'sqft' && area !== null ? ['area_converted_from_sqft'] : [],
      flags: meaning === 'unknown' ? ['status_word_unknown'] : [],
      unitId: null,
      ambiguousMatch: false,
      changes: {},
      include: true,
      edits: {},
    });
  });
  return out;
}

type MappedColumn = keyof SheetMapping['columns'];
/** Header words for each column, Arabic and English, as price lists print them. */
const HEADER_WORDS: Record<MappedColumn, RegExp> = {
  unit_code: /رقم\s*(?:الوحد|الشق|الفيل|الدور\s*السكني|المحل)|رمز\s*الوحد|كود|الرقم|^رقم$|^الشقة$|^الوحدة$|unit\s*(no|number|code|#)|apt\.?\s*(no|#)?|apartment\s*(no|number)|villa\s*(no|number)|^unit$|^code$|^no\.?$/i,
  building: /مبنى|المبنى|عمار|العماره|العمارة|برج|بلوك|building|block|tower|bldg/i,
  floor: /دور|الدور|طابق|الطابق|floor|level|storey/i,
  unit_model: /نموذج|النموذج|موديل|طراز|model|type\s*code|^type$/i,
  unit_kind: /نوع\s*الوحد|النوع|فئة|category|kind|unit\s*type|property\s*type/i,
  bedrooms: /غرف|نوم|bed|br\b|rooms/i,
  bathrooms: /دورات|حمام|bath|wc|toilet/i,
  area: /مساح|area|size|sq\s*m|sqm|m2|م2|sq\s*ft|sqft/i,
  price_before_tax: /قبل\s*الضريب|بدون\s*ضريب|السعر$|^السعر|price(?!.*(vat|tax))|الإجمالي|الاجمالي|total\s*price/i,
  price_with_tax: /شامل|مع\s*الضريب|بالضريب|incl|with\s*(vat|tax)|including/i,
  status: /حال|الحالة|status|availability|متاح/i,
};
const STATUS_GUESS: [RegExp, SheetMapping['status_values'][number]['meaning']][] = [
  [/متاح|متوفر|available|free|open/i, 'available'],
  [/محجوز|حجز|reserved|hold|booked|on\s*hold/i, 'reserved'],
  [/مباع|بيع|sold/i, 'sold'],
];

/**
 * A first guess at the column mapping from the header row's words, for importing a spreadsheet without
 * the AI: the person checks every column before anything is read.
 */
export function guessMapping(sheets: Record<string, Grid>): SheetMapping {
  const names = Object.keys(sheets);
  let best = { sheet: names[0] ?? '', header: 0, hits: -1 };
  for (const name of names) {
    (sheets[name] ?? []).slice(0, 15).forEach((row, i) => {
      const hits = row.filter((c) => Object.values(HEADER_WORDS).some((re) => re.test(String(c ?? '').trim()))).length;
      if (hits > best.hits) best = { sheet: name, header: i, hits };
    });
  }
  return mappingFor(sheets, best.sheet, best.header);
}

/** The guessed mapping for one sheet and header row. */
export function mappingFor(sheets: Record<string, Grid>, sheet: string, headerRow: number): SheetMapping {
  const header = (sheets[sheet]?.[headerRow] ?? []).map((c) => String(c ?? '').trim());
  const columns = Object.fromEntries((Object.keys(HEADER_WORDS) as MappedColumn[]).map((k) => [k, null])) as SheetMapping['columns'];
  const taken = new Set<number>();
  // Price with tax first, so a "price including tax" column is not taken as the price before tax.
  const order: MappedColumn[] = ['price_with_tax', 'unit_code', 'building', 'floor', 'unit_model', 'unit_kind', 'bedrooms', 'bathrooms', 'area', 'price_before_tax', 'status'];
  for (const key of order) {
    const at = header.findIndex((h, j) => h && !taken.has(j) && HEADER_WORDS[key].test(h));
    if (at >= 0) { columns[key] = at; taken.add(at); }
  }
  const areaHeader = columns.area === null ? '' : header[columns.area] ?? '';
  return {
    sheet,
    header_row: headerRow,
    columns,
    area_unit: /ft|قدم/i.test(areaHeader) ? 'sqft' : 'm2',
    carry_down: [columns.building, columns.floor].filter((c): c is number => c !== null),
    status_values: statusValues(sheets, sheet, headerRow, columns.status),
    notes: '',
  };
}

/** The distinct printed statuses of a column with a guessed meaning each. */
export function statusValues(sheets: Record<string, Grid>, sheet: string, headerRow: number, column: number | null): SheetMapping['status_values'] {
  if (column === null) return [];
  const printed = [...new Set((sheets[sheet] ?? []).slice(headerRow + 1).map((r) => String(r[column] ?? '').trim()).filter(Boolean))].slice(0, 20);
  return printed.map((p) => ({ printed: p, meaning: STATUS_GUESS.find(([re]) => re.test(p))?.[1] ?? 'unknown' }));
}
