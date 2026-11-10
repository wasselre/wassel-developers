/**
 * The accounting export file and the import of the accounting system's numbers (docs/finance.md).
 * The layout is a company setting (columns, file type, date format, delimiter); the rows come from
 * app_fin_export_prepare. The file is built here, in the browser, and saved through the normal upload:
 * no /api path and no outbound request.
 */
import type { ExportLayout, ExportRow } from './api';

const DATE_KEYS = new Set(['bill_date', 'due_date', 'approved_on']);

/** A stored day (YYYY-MM-DD) in the layout's date format. */
export function formatDay(day: string | null | undefined, format: ExportLayout['date_format']): string {
  if (!day) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(day);
  if (!m) return day;
  const [, y, mo, d] = m;
  switch (format) {
    case 'DD/MM/YYYY': return `${d}/${mo}/${y}`;
    case 'MM/DD/YYYY': return `${mo}/${d}/${y}`;
    case 'DD-MM-YYYY': return `${d}-${mo}-${y}`;
    default: return `${y}-${mo}-${d}`;
  }
}

/** The table the file holds: the header row, then one row per bill, in the layout's columns. */
export function exportTable(rows: ExportRow[], layout: ExportLayout): string[][] {
  const head = layout.columns.map((c) => c.header);
  const body = rows.map((r) => layout.columns.map((c) => {
    const v = r[c.key];
    if (v === null || v === undefined) return '';
    return DATE_KEYS.has(c.key) ? formatDay(String(v), layout.date_format) : String(v);
  }));
  return [head, ...body];
}

function csvCell(v: string, delimiter: string): string {
  // A cell that starts like a formula is quoted with a leading apostrophe, so a spreadsheet never runs it.
  const safe = /^[=+\-@\t\r]/.test(v) && !/^-?\d+(\.\d+)?$/.test(v) ? `'${v}` : v;
  return safe.includes(delimiter) || /["\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** CSV text with a byte-order mark, so Arabic names open correctly in spreadsheet programs. */
export function exportCsv(rows: ExportRow[], layout: ExportLayout): string {
  const delimiter = layout.delimiter || ',';
  return '﻿' + exportTable(rows, layout).map((r) => r.map((c) => csvCell(c, delimiter)).join(delimiter)).join('\r\n') + '\r\n';
}

/** The file to upload, named after the batch's day. */
export async function exportFile(rows: ExportRow[], layout: ExportLayout, day: string): Promise<File> {
  const base = `accounting-export-${day}-v${layout.version}`;
  if (layout.file_type === 'xlsx') {
    const XLSX = await import('xlsx');
    const sheet = XLSX.utils.aoa_to_sheet(exportTable(rows, layout));
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, 'Bills');
    const data = XLSX.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
    return new File([data], `${base}.xlsx`, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }
  return new File([exportCsv(rows, layout)], `${base}.csv`, { type: 'text/csv;charset=utf-8' });
}

/** A day typed in an import file (any of the layout's formats, or a spreadsheet's serial day) as YYYY-MM-DD. */
export function parseDay(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number' && Number.isFinite(v)) {
    const ms = Math.round((v - 25569) * 86400000);
    return new Date(ms).toISOString().slice(0, 10);
  }
  const t = String(v).trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t);
  if (m) return `${m[1]}-${m[2]!.padStart(2, '0')}-${m[3]!.padStart(2, '0')}`;
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t);
  if (m) return `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
  return null;
}

const REF_HEADERS = ['reference', 'wassel reference', 'wassel ref', 'ref', 'مرجع', 'المرجع'];
const NUMBER_HEADERS = ['accounting_number', 'accounting number', 'bill number in accounting', 'document number', 'doc no', 'number', 'رقم', 'رقم المستند'];
const DATE_HEADERS = ['posting_date', 'posting date', 'date', 'التاريخ', 'تاريخ الترحيل'];

/**
 * The rows of an import file (CSV or spreadsheet, first sheet) that name a Wassel reference, the
 * accounting system's number and its posting date. Headers are matched loosely in either language.
 */
export async function readPostingsFile(file: File): Promise<Array<{ reference: string; accounting_number: string; posting_date: string }>> {
  const XLSX = await import('xlsx');
  const book = XLSX.read(await file.arrayBuffer(), { type: 'array', raw: false, cellDates: false });
  const sheet = book.Sheets[book.SheetNames[0] ?? ''];
  if (!sheet) return [];
  const table = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, blankrows: false });
  const [head, ...body] = table;
  if (!head) return [];
  const names = head.map((h) => String(h ?? '').trim().toLowerCase());
  const find = (candidates: string[]) => names.findIndex((n) => candidates.includes(n));
  const iRef = find(REF_HEADERS); const iNum = find(NUMBER_HEADERS); const iDate = find(DATE_HEADERS);
  if (iRef < 0 || iNum < 0 || iDate < 0) throw new Error('import_columns_missing: reference, accounting number and posting date');
  return body.map((r) => ({
    reference: String(r[iRef] ?? '').trim(),
    accounting_number: String(r[iNum] ?? '').trim(),
    posting_date: parseDay(r[iDate]) ?? String(r[iDate] ?? '').trim(),
  })).filter((r) => r.reference !== '' || r.accounting_number !== '');
}
