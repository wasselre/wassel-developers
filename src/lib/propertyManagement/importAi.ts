/**
 * "Read files with AI" for the portfolio import (owner brief, 6 Dec 2026): any CSV or Excel file, with
 * messy Arabic or English headers and extra columns, becomes the import's own rows. The AI only says which
 * file column holds which import field (through /api/projects-reader, `map_import`); this code guesses the
 * same from the header words when the AI is off, reads every row, and puts each value in the shape the
 * import expects. The rows then go to app_pm_import_preview unchanged: nothing is written here.
 */
import { latinDigits } from '@/lib/reader/rules';
import type { Grid } from '@/lib/reader/sheet';
import { IMPORT_COLUMNS } from './csv';
import type { Row } from './api';

export type ImportField = (typeof IMPORT_COLUMNS)[number];
export type Confidence = 'high' | 'medium' | 'low';
export type Cycle = 'monthly' | 'quarterly' | 'semiannual' | 'annual';
export type IdType = 'national_id' | 'iqama' | 'passport' | 'commercial_registration' | 'other';
export type DateOrder = 'dmy' | 'mdy' | 'ymd';

/** What the AI answers (api/_lib/projectReader/prompts.ts, ImportMapSchema). A column of -1 means "not in the file". */
export interface ImportAiAnswer {
  sheet: string;
  header_row: number;
  columns: { field: string; column: number; confidence: Confidence }[];
  payment_cycle_values: { printed: string; meaning: Cycle | 'unknown' }[];
  id_type_values: { printed: string; meaning: IdType | 'unknown' }[];
  date_order: DateOrder;
  notes: string;
}

/** Where a column choice came from: the AI, the header words, or the person. */
export type MatchSource = 'ai' | 'header' | 'person';
export interface FieldMatch { column: number | null; confidence: Confidence | null; source: MatchSource | null }
export interface ImportMapping {
  sheet: string;
  header_row: number;
  fields: Record<ImportField, FieldMatch>;
  cycles: Record<string, Cycle | ''>;
  idTypes: Record<string, IdType | ''>;
  date_order: DateOrder;
  notes: string;
}

/** The import fields in the order the screen groups them. */
export const FIELD_GROUPS: { key: 'unit' | 'owner' | 'tenant' | 'lease'; ar: string; en: string; fields: ImportField[] }[] = [
  { key: 'unit', ar: 'المبنى والوحدة', en: 'Building and unit', fields: ['key', 'building', 'building_number', 'unit_ref', 'unit_label', 'floor', 'area', 'bedrooms'] },
  { key: 'owner', ar: 'المالك', en: 'Owner', fields: ['owner_name', 'owner_phone', 'owner_id_type', 'owner_id_number', 'owner_share', 'owner_since'] },
  { key: 'tenant', ar: 'المستأجر', en: 'Tenant', fields: ['tenant_name', 'tenant_phone', 'tenant_id_type', 'tenant_id_number'] },
  { key: 'lease', ar: 'العقد', en: 'Lease', fields: ['lease_number', 'lease_start', 'lease_end', 'annual_rent', 'payment_cycle', 'deposit', 'ejar_number'] },
];

export const FIELD_WORDS: Record<ImportField, [string, string]> = {
  key: ['مفتاح الصف (اختياري)', 'Row key (optional)'], building: ['المبنى', 'Building'], building_number: ['رقم المبنى', 'Building number'],
  unit_ref: ['رمز الوحدة في المخزون', 'Inventory unit code'], unit_label: ['اسم الوحدة أو رقمها', 'Unit name or number'], floor: ['الدور', 'Floor'],
  area: ['المساحة م²', 'Area m²'], bedrooms: ['غرف النوم', 'Bedrooms'], owner_name: ['اسم المالك', 'Owner name'], owner_phone: ['جوال المالك', 'Owner phone'],
  owner_id_type: ['نوع هوية المالك', 'Owner ID type'], owner_id_number: ['رقم هوية المالك', 'Owner ID number'], owner_share: ['حصة المالك %', 'Owner share %'],
  owner_since: ['مالك منذ', 'Owner since'], tenant_name: ['اسم المستأجر', 'Tenant name'], tenant_phone: ['جوال المستأجر', 'Tenant phone'],
  tenant_id_type: ['نوع هوية المستأجر', 'Tenant ID type'], tenant_id_number: ['رقم هوية المستأجر', 'Tenant ID number'], lease_number: ['رقم العقد', 'Lease number'],
  lease_start: ['بداية العقد', 'Lease start'], lease_end: ['نهاية العقد', 'Lease end'], annual_rent: ['الإيجار السنوي', 'Annual rent'],
  payment_cycle: ['دورة السداد', 'Payment cycle'], deposit: ['مبلغ التأمين', 'Deposit'], ejar_number: ['رقم عقد إيجار', 'Ejar contract number'],
};

/** A header or cell reduced to its letters: Arabic spelling variants folded, case, spaces and punctuation gone. */
export function headerKey(text: string): string {
  return latinDigits(String(text ?? ''))
    .toLowerCase()
    .replace(/[ً-ْٰـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

/** Header words per field. Order matters: owner and tenant words win over plain "name" or "phone". */
const SYNONYMS: [ImportField, string[]][] = [
  ['owner_id_type', ['owner id type', 'owner identity type', 'landlord id type', 'نوع هوية المالك', 'نوع هويه المالك']],
  ['owner_id_number', ['owner id', 'owner id number', 'owner national id', 'owner iqama', 'landlord id', 'landlord id number', 'رقم هوية المالك', 'هوية المالك', 'سجل المالك']],
  ['owner_phone', ['owner phone', 'owner mobile', 'owner contact', 'landlord mobile', 'landlord phone', 'landlord contact', 'جوال المالك', 'هاتف المالك', 'رقم المالك', 'موبايل المالك']],
  ['owner_share', ['owner share', 'share', 'ownership', 'ownership %', 'نسبة الملكية', 'حصة المالك', 'الحصة', 'نسبه التملك']],
  ['owner_since', ['owner since', 'owned since', 'ownership date', 'تاريخ التملك', 'تاريخ الملكية', 'مالك منذ']],
  ['owner_name', ['owner', 'owner name', 'landlord', 'landlord name', 'lessor', 'المالك', 'اسم المالك', 'المؤجر']],
  ['tenant_id_type', ['tenant id type', 'نوع هوية المستأجر']],
  ['tenant_id_number', ['tenant id', 'tenant id number', 'tenant national id', 'tenant iqama', 'رقم هوية المستأجر', 'هوية المستأجر', 'رقم الاقامة']],
  ['tenant_phone', ['tenant phone', 'tenant mobile', 'tenant contact', 'lessee mobile', 'lessee phone', 'جوال المستأجر', 'هاتف المستأجر', 'رقم المستأجر', 'موبايل المستأجر']],
  ['tenant_name', ['tenant', 'tenant name', 'lessee', 'المستأجر', 'اسم المستأجر']],
  ['ejar_number', ['ejar', 'ejar number', 'ejar contract', 'ejar no', 'رقم ايجار', 'رقم عقد ايجار', 'عقد ايجار', 'منصه ايجار']],
  ['lease_number', ['lease number', 'lease no', 'contract number', 'contract no', 'رقم العقد']],
  ['lease_start', ['lease start', 'start date', 'contract start', 'contract start date', 'start', 'commencement', 'from', 'بداية العقد', 'تاريخ البداية', 'بدايه العقد', 'من تاريخ', 'تاريخ بداية العقد']],
  ['lease_end', ['lease end', 'end date', 'contract end', 'contract end date', 'end', 'expiry', 'expiry date', 'نهاية العقد', 'تاريخ النهاية', 'نهايه العقد', 'الى تاريخ', 'تاريخ نهاية العقد', 'تاريخ الانتهاء']],
  ['annual_rent', ['annual rent', 'yearly rent', 'rent', 'rent amount', 'rent sar', 'الايجار السنوي', 'قيمة الايجار', 'الايجار', 'مبلغ الايجار', 'قيمه العقد']],
  ['payment_cycle', ['payment cycle', 'payment frequency', 'payments', 'frequency', 'pay plan', 'payment plan', 'installments', 'الاقساط', 'دورة السداد', 'دوره الدفع', 'طريقة السداد', 'الدفعات', 'عدد الدفعات']],
  ['deposit', ['deposit', 'security deposit', 'insurance', 'التامين', 'مبلغ التامين', 'تامين']],
  ['building_number', ['building number', 'building no', 'bldg no', 'رقم المبنى', 'رقم العماره']],
  ['building', ['building', 'building name', 'property', 'tower', 'bldg', 'المبنى', 'اسم المبنى', 'العماره', 'العقار', 'البرج']],
  ['unit_ref', ['unit code', 'inventory code', 'unit ref', 'رمز الوحدة', 'كود الوحدة']],
  ['unit_label', ['unit', 'unit number', 'unit no', 'unit name', 'apartment', 'flat', 'apt', 'الوحدة', 'رقم الوحدة', 'الشقة', 'رقم الشقة', 'اسم الوحدة']],
  ['floor', ['floor', 'level', 'الدور', 'الطابق']],
  ['area', ['area', 'area m2', 'size', 'sqm', 'المساحة', 'المساحه م2', 'مساحة الوحدة']],
  ['bedrooms', ['bedrooms', 'beds', 'rooms', 'br', 'غرف النوم', 'عدد الغرف', 'الغرف']],
  ['key', ['import key', 'row key', 'مفتاح الاستيراد']],
];
const SYNONYM_KEYS: [ImportField, string[]][] = SYNONYMS.map(([field, words]) => [field, words.map(headerKey)]);

/** The field a header names: an exact header word is high confidence, a header that contains one is medium. */
export function fieldForHeader(header: string, taken: ReadonlySet<ImportField> = new Set()): { field: ImportField; confidence: Confidence } | null {
  const key = headerKey(header);
  if (!key) return null;
  for (const [field, words] of SYNONYM_KEYS) if (!taken.has(field) && words.includes(key)) return { field, confidence: 'high' };
  // Longer words first, so "owner phone" in "Owner phone (mobile)" wins over "owner".
  let best: { field: ImportField; length: number } | null = null;
  for (const [field, words] of SYNONYM_KEYS) {
    if (taken.has(field)) continue;
    for (const word of words) if (word.length >= 4 && key.includes(word) && (!best || word.length > best.length)) best = { field, length: word.length };
  }
  return best ? { field: best.field, confidence: 'medium' } : null;
}

const emptyFields = (): Record<ImportField, FieldMatch> =>
  Object.fromEntries(IMPORT_COLUMNS.map((field) => [field, { column: null, confidence: null, source: null }])) as Record<ImportField, FieldMatch>;

/** Guesses one sheet's mapping from its header words alone: the header row is the one of the first ten naming most fields. */
export function guessFromHeaders(sheets: Record<string, Grid>, sheetName?: string, headerRow?: number): ImportMapping {
  const sheet = sheetName && sheets[sheetName] ? sheetName : Object.keys(sheets)[0] ?? '';
  const rows = sheets[sheet] ?? [];
  const scoreRow = (index: number) => {
    const taken = new Set<ImportField>(), found: [number, ImportField, Confidence][] = [];
    (rows[index] ?? []).forEach((cell, column) => {
      const hit = fieldForHeader(cell, taken);
      if (hit) { taken.add(hit.field); found.push([column, hit.field, hit.confidence]); }
    });
    return found;
  };
  let header = headerRow ?? 0, best = scoreRow(header);
  if (headerRow === undefined) {
    for (let i = 1; i < Math.min(10, rows.length); i += 1) {
      const found = scoreRow(i);
      if (found.length > best.length) { header = i; best = found; }
    }
  }
  const fields = emptyFields();
  for (const [column, field, confidence] of best) fields[field] = { column, confidence, source: 'header' };
  const mapping: ImportMapping = { sheet, header_row: header, fields, cycles: {}, idTypes: {}, date_order: 'dmy', notes: '' };
  return withValueWords(sheets, { ...mapping, date_order: dateOrderOf(sheets, mapping) ?? 'dmy' });
}

/** The AI's answer on top of the header guess: a field the AI placed takes its column; one it left out keeps the guess. */
export function fromAiAnswer(sheets: Record<string, Grid>, answer: ImportAiAnswer): ImportMapping {
  const sheet = sheets[answer.sheet] ? answer.sheet : Object.keys(sheets)[0] ?? '';
  const rows = sheets[sheet] ?? [];
  const header = Number.isInteger(answer.header_row) && answer.header_row >= 0 && answer.header_row < rows.length ? answer.header_row : undefined;
  const base = guessFromHeaders(sheets, sheet, header);
  const width = Math.max(0, ...rows.slice(0, 40).map((r) => r.length));
  const fields = { ...base.fields };
  for (const item of answer.columns ?? []) {
    if (!(IMPORT_COLUMNS as readonly string[]).includes(item.field)) continue;
    const field = item.field as ImportField;
    if (item.column === -1) { if (fields[field].source !== 'header' || fields[field].confidence !== 'high') fields[field] = { column: null, confidence: null, source: null }; continue; }
    if (!Number.isInteger(item.column) || item.column < 0 || item.column >= width) continue;
    fields[field] = { column: item.column, confidence: item.confidence ?? 'medium', source: 'ai' };
  }
  const said: DateOrder = answer.date_order === 'mdy' || answer.date_order === 'ymd' ? answer.date_order : 'dmy';
  // The values outrank the AI: 3/15/27 can only be month first, 15/3/27 only day first.
  const mapping: ImportMapping = { ...base, fields, date_order: dateOrderOf(sheets, { ...base, fields }) ?? said, notes: String(answer.notes ?? '').slice(0, 600) };
  const cycles: Record<string, Cycle | ''> = {};
  for (const v of answer.payment_cycle_values ?? []) if (v.printed) cycles[v.printed.trim()] = v.meaning === 'unknown' ? '' : v.meaning;
  const idTypes: Record<string, IdType | ''> = {};
  for (const v of answer.id_type_values ?? []) if (v.printed) idTypes[v.printed.trim()] = v.meaning === 'unknown' ? '' : v.meaning;
  return withValueWords(sheets, { ...mapping, cycles, idTypes });
}

const CYCLE_WORDS: [Cycle, string[]][] = [
  ['monthly', ['monthly', 'month', '12', 'شهري', 'شهريا', 'شهر', '12 دفعه']],
  ['quarterly', ['quarterly', 'quarter', '4', 'ربع سنوي', 'ربعي', 'كل 3 اشهر', 'كل ثلاثه اشهر', '4 دفعات']],
  ['semiannual', ['semiannual', 'semi annual', 'half yearly', 'biannual', '2', 'نصف سنوي', 'كل 6 اشهر', 'كل سته اشهر', 'دفعتين', '2 دفعات']],
  ['annual', ['annual', 'annually', 'yearly', 'year', '1', 'سنوي', 'سنويا', 'دفعه واحده', 'دفعة واحدة', 'سنه']],
];
const ID_WORDS: [IdType, string[]][] = [
  ['national_id', ['national id', 'national', 'nid', 'citizen', 'هويه وطنيه', 'هوية وطنية', 'وطنيه', 'سعودي', 'بطاقه الاحوال']],
  ['iqama', ['iqama', 'resident', 'residence', 'اقامه', 'إقامة', 'مقيم']],
  ['passport', ['passport', 'جواز', 'جواز سفر']],
  ['commercial_registration', ['cr', 'commercial registration', 'company', 'سجل تجاري', 'سجل', 'منشاه', 'شركه']],
  ['other', ['other', 'اخرى', 'أخرى']],
];
const lookup = <T extends string>(table: [T, string[]][], printed: string): T | '' => {
  const key = headerKey(printed);
  for (const [meaning, words] of table) if (words.some((w) => headerKey(w) === key)) return meaning;
  return '';
};
export const cycleOf = (printed: string): Cycle | '' => lookup(CYCLE_WORDS, printed);
export const idTypeOf = (printed: string): IdType | '' => lookup(ID_WORDS, printed);

/** Every distinct word of the payment-cycle and ID-type columns gets a meaning: the AI's, else a known word, else none. */
export function withValueWords(sheets: Record<string, Grid>, mapping: ImportMapping): ImportMapping {
  const body = dataRows(sheets, mapping);
  const distinct = (column: number | null) => column === null ? [] : [...new Set(body.map((r) => String(r[column] ?? '').trim()).filter(Boolean))].slice(0, 40);
  const cycles: Record<string, Cycle | ''> = {};
  for (const word of distinct(mapping.fields.payment_cycle.column)) cycles[word] = mapping.cycles[word] ?? cycleOf(word);
  const idTypes: Record<string, IdType | ''> = {};
  for (const word of [...distinct(mapping.fields.owner_id_type.column), ...distinct(mapping.fields.tenant_id_type.column)]) idTypes[word] = mapping.idTypes[word] ?? idTypeOf(word);
  return { ...mapping, cycles, idTypes };
}

/** A total, not a unit (as the reader's price lists: sheet.ts). */
const TOTAL_WORDS = /^(?:الإجمالي|الاجمالي|المجموع|إجمالي|اجمالي|total|totals|sum|grand total)(?=\s|$|[:：])/i;

/** The rows under the header that hold anything, without totals rows. */
export function dataRows(sheets: Record<string, Grid>, mapping: Pick<ImportMapping, 'sheet' | 'header_row'>): string[][] {
  return (sheets[mapping.sheet] ?? []).slice(mapping.header_row + 1)
    .filter((r) => r.some((c) => String(c ?? '').trim() !== ''))
    .filter((r) => !r.some((c) => TOTAL_WORDS.test(String(c ?? '').trim())));
}

/** The first different non-empty values of a column, to show beside its choice. */
export function columnSamples(sheets: Record<string, Grid>, mapping: Pick<ImportMapping, 'sheet' | 'header_row'>, column: number | null, count = 3): string[] {
  if (column === null) return [];
  return [...new Set(dataRows(sheets, mapping).map((r) => String(r[column] ?? '').trim()).filter(Boolean))].slice(0, count);
}

/** A number as the import reads it: Arabic digits, currency words, spaces and thousands separators gone. */
export function plainNumber(text: string): string {
  let s = latinDigits(String(text ?? '')).replace(/٬/g, ',').replace(/٫/g, '.').replace(/[^\d.,\-]/g, '');
  if (!s) return '';
  const comma = s.lastIndexOf(','), dot = s.lastIndexOf('.');
  if (comma >= 0 && dot >= 0) s = comma > dot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (comma >= 0) s = /^-?\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, '') : s.replace(/,/g, '.');
  else if ((s.match(/\./g) ?? []).length > 1) s = s.replace(/\./g, '');
  return /^-?\d+(\.\d+)?$/.test(s) ? s.replace(/^(-?)0+(?=\d)/, '$1') : '';
}

const pad = (n: number) => String(n).padStart(2, '0');
const validDay = (y: number, m: number, d: number) => {
  const at = new Date(Date.UTC(y, m - 1, d));
  return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d;
};

/** A date as YYYY-MM-DD, from 15/01/2026, 2026/1/15, 1-15-26, an Excel day number, or as it was when it cannot be read. */
export function plainDate(text: string, order: DateOrder = 'dmy'): string {
  const s = latinDigits(String(text ?? '')).trim();
  if (!s) return '';
  if (/^\d{4,5}(\.\d+)?$/.test(s)) {
    const serial = Math.floor(Number(s));
    if (serial > 20000 && serial < 80000) return new Date(Date.UTC(1899, 11, 30) + serial * 86400000).toISOString().slice(0, 10);
  }
  const parts = s.split(/[^\d]+/).filter(Boolean).map(Number);
  if (parts.length < 3) return s;
  let [a, b, c] = parts as [number, number, number];
  let y: number, m: number, d: number;
  if (String(parts[0]).length === 4 || order === 'ymd') [y, m, d] = [a, b, c];
  else {
    if (order === 'mdy') [a, b] = [b, a];
    // Day first unless that cannot be: 1/15/2026 has no month 15.
    if (b > 12 && a <= 12) [a, b] = [b, a];
    [d, m, y] = [a, b, c];
  }
  if (y < 100) y += 2000;
  return validDay(y, m, d) ? `${y}-${pad(m)}-${pad(d)}` : s;
}

/** A phone as digits (a leading + dropped); the database settles the country code. */
export const plainPhone = (text: string): string => latinDigits(String(text ?? '')).replace(/[^\d]/g, '');

const NUMBER_FIELDS = new Set<ImportField>(['area', 'bedrooms', 'owner_share', 'annual_rent', 'deposit']);
const DATE_FIELDS = new Set<ImportField>(['owner_since', 'lease_start', 'lease_end']);

/** One value in the shape the import reads it (what the screen shows after the arrow). */
export function shapeValue(field: ImportField, raw: string, mapping: Pick<ImportMapping, 'cycles' | 'idTypes' | 'date_order'>): string {
  if (NUMBER_FIELDS.has(field)) return plainNumber(raw.replace(/%/g, '')) || raw;
  if (DATE_FIELDS.has(field)) return plainDate(raw, mapping.date_order);
  if (field === 'owner_phone' || field === 'tenant_phone') return plainPhone(raw) || raw;
  if (field === 'payment_cycle') return mapping.cycles[raw] || cycleOf(raw) || raw;
  if (field === 'owner_id_type' || field === 'tenant_id_type') return mapping.idTypes[raw] || idTypeOf(raw) || raw;
  if (field === 'owner_id_number' || field === 'tenant_id_number' || field === 'ejar_number') return latinDigits(raw).replace(/\s+/g, '');
  return latinDigits(raw).replace(/\s+/g, ' ');
}

/** One file row as an import row: only the mapped fields, each value in the import's own shape. Empty values are left out. */
export function importRow(cells: string[], mapping: ImportMapping): Row {
  const out: Row = {};
  for (const field of IMPORT_COLUMNS) {
    const column = mapping.fields[field].column;
    if (column === null) continue;
    const raw = String(cells[column] ?? '').trim();
    const value = raw ? shapeValue(field, raw, mapping) : '';
    if (value) out[field] = value;
  }
  return out;
}

/** Every row of the mapped sheet, ready for app_pm_import_preview. A row that gives no import field is left out. */
export function importRows(sheets: Record<string, Grid>, mapping: ImportMapping): Row[] {
  return dataRows(sheets, mapping).map((cells) => importRow(cells, mapping)).filter((row) => Object.keys(row).length > 0);
}

/** The person's change of one field's column. A new date column may show which way its dates are written. */
export function setFieldColumn(sheets: Record<string, Grid>, mapping: ImportMapping, field: ImportField, column: number | null): ImportMapping {
  const fields = { ...mapping.fields, [field]: { column, confidence: null, source: column === null ? null : 'person' as const } };
  const next = { ...mapping, fields };
  return withValueWords(sheets, DATE_FIELDS.has(field) ? { ...next, date_order: dateOrderOf(sheets, next) ?? mapping.date_order } : next);
}

/** A unit needs its name or inventory code; without either, every row is refused. */
export const mappingReady = (mapping: ImportMapping): boolean => mapping.fields.unit_label.column !== null || mapping.fields.unit_ref.column !== null;

/** Two fields read from one column: shown so the person can check it, not refused. */
export function sharedColumns(mapping: ImportMapping): number[] {
  const seen = new Map<number, number>();
  for (const f of Object.values(mapping.fields)) if (f.column !== null) seen.set(f.column, (seen.get(f.column) ?? 0) + 1);
  return [...seen].filter(([, n]) => n > 1).map(([c]) => c);
}

/** Which way a sheet's dates are written, when its values say so: a first part over 12 is a day, a second part over 12 is a day too. */
export function dateOrderOf(sheets: Record<string, Grid>, mapping: Pick<ImportMapping, 'sheet' | 'header_row' | 'fields'>): DateOrder | null {
  let dayFirst = 0, monthFirst = 0;
  for (const field of DATE_FIELDS) {
    const column = mapping.fields[field].column;
    if (column === null) continue;
    for (const cells of dataRows(sheets, mapping)) {
      const parts = latinDigits(String(cells[column] ?? '')).trim().split(/[^\d]+/).filter(Boolean);
      if (parts.length < 3 || parts[0]!.length === 4) continue;
      if (Number(parts[0]) > 12) dayFirst += 1;
      if (Number(parts[1]) > 12) monthFirst += 1;
    }
  }
  return dayFirst && !monthFirst ? 'dmy' : monthFirst && !dayFirst ? 'mdy' : null;
}

/** What the mapping leaves out that the database will need, said before the preview. */
export type MappingWarning = 'lease_dates' | 'lease_rent' | 'owner_phone';
export function mappingWarnings(mapping: ImportMapping): MappingWarning[] {
  const has = (f: ImportField) => mapping.fields[f].column !== null, out: MappingWarning[] = [];
  const lease = has('tenant_name') || has('annual_rent') || has('lease_start');
  if (lease && (!has('lease_start') || !has('lease_end'))) out.push('lease_dates');
  if (lease && !has('annual_rent')) out.push('lease_rent');
  if (has('owner_name') && !has('owner_phone')) out.push('owner_phone');
  return out;
}

/** The rows of the file the preview will refuse, by their row number in the file, with the preview's own reason codes (pmImportMessage). */
export function rowProblems(sheets: Record<string, Grid>, mapping: ImportMapping): { line: number; codes: string[] }[] {
  const grid = sheets[mapping.sheet] ?? [], seen = new Set<string>(), out: { line: number; codes: string[] }[] = [];
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  grid.forEach((cells, index) => {
    if (index <= mapping.header_row || !cells.some((c) => String(c ?? '').trim()) || cells.some((c) => TOTAL_WORDS.test(String(c ?? '').trim()))) return;
    const row = importRow(cells, mapping), codes: string[] = [];
    if (!Object.keys(row).length) return;
    const unit = String(row.unit_ref ?? ''), label = String(row.unit_label ?? '');
    if (!unit && !label) codes.push('unit_missing');
    const key = String(row.key ?? '') || ('unit:' + (unit + '|' + label + '|' + String(row.building ?? '')).toLowerCase());
    if (seen.has(key)) codes.push('duplicate_row');
    seen.add(key);
    if (row.owner_phone && !row.owner_name) codes.push('owner_name_missing');
    if (row.owner_phone && !/^\d{8,16}$/.test(String(row.owner_phone))) codes.push('owner_phone_invalid');
    const lease = !!(row.tenant_name || row.lease_start || row.annual_rent);
    if (lease) {
      if (!row.tenant_name) codes.push('tenant_name_missing');
      if (row.tenant_phone && !/^\d{8,16}$/.test(String(row.tenant_phone))) codes.push('tenant_phone_invalid');
      const start = String(row.lease_start ?? ''), end = String(row.lease_end ?? '');
      if (!iso.test(start) || !iso.test(end) || end <= start) codes.push('lease_dates_invalid');
      if (!(Number(row.annual_rent) > 0)) codes.push('annual_rent_invalid');
      if (row.payment_cycle && !['monthly', 'quarterly', 'semiannual', 'annual'].includes(String(row.payment_cycle))) codes.push('payment_cycle_invalid');
    }
    if (codes.length) out.push({ line: index + 1, codes });
  });
  return out;
}

/** A file that is not a table at all: no header and row under it with two filled cells. */
export function hasTable(sheets: Record<string, Grid>): 'ok' | 'no_rows' | 'no_table' {
  const filled = Object.values(sheets).map((grid) => grid.filter((r) => r.filter((c) => String(c ?? '').trim()).length >= 2).length);
  if (filled.every((n) => n === 0)) return 'no_table';
  return filled.some((n) => n >= 2) ? 'ok' : 'no_rows';
}

/** Excel files start with their format's signature; a renamed text file does not. */
export function excelSignatureOk(name: string, bytes: Uint8Array): boolean {
  if (/\.xlsx$/i.test(name)) return bytes[0] === 0x50 && bytes[1] === 0x4b;
  return true;
}
