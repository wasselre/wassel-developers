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
const TOTAL_WORDS = /^(?:الإجمالي|الاجمالي|المجموع|إجمالي|اجمالي|total|totals|sum|grand total)\b/i;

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
    if (TOTAL_WORDS.test(code) || (area === null && beforeTax === null && withTax === null && bedrooms === null)) return;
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
