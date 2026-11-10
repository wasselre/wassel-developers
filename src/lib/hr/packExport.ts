/**
 * The pay-input pack's export: a CSV built in the browser from the frozen rows and uploaded as a
 * named HR file (no new /api path). The columns are the pack's own; pay itself is worked out
 * outside the app. Excel opens it in Arabic thanks to the byte-order mark.
 */
import type { Pack, Row } from './api';

interface Column { key: string; ar: string; en: string; value?: (r: Row) => unknown }

const hours = (m: unknown) => (Number(m ?? 0) / 60).toFixed(2);
const change = (r: Row) => (r.removed ? 'removed' : r.previous ? 'changed' : 'new');

export const PACK_COLUMNS: Column[] = [
  { key: 'employee_number', ar: 'رقم الموظف', en: 'Employee number' },
  { key: 'name_ar', ar: 'الاسم بالعربية', en: 'Name (Arabic)' },
  { key: 'name_en', ar: 'الاسم بالإنجليزية', en: 'Name (English)' },
  { key: 'employer', ar: 'جهة العمل', en: 'Employer' },
  { key: 'from', ar: 'من', en: 'From' },
  { key: 'to', ar: 'إلى', en: 'To' },
  { key: 'joined_on', ar: 'تاريخ الانضمام', en: 'Joined on' },
  { key: 'left_on', ar: 'آخر يوم', en: 'Last day' },
  { key: 'final', ar: 'آخر شهر', en: 'Final month', value: (r) => (r.final ? 'yes' : '') },
  { key: 'basic_salary', ar: 'الراتب الأساسي', en: 'Basic salary (SAR)' },
  { key: 'allowances_total', ar: 'مجموع البدلات', en: 'Allowances (SAR)' },
  { key: 'annual_leave_days', ar: 'أيام الإجازة السنوية', en: 'Annual leave days' },
  { key: 'paid_leave_days', ar: 'أيام إجازة بأجر كامل', en: 'Other full-pay leave days' },
  { key: 'three_quarter_pay_days', ar: 'أيام بثلاثة أرباع الأجر', en: 'Three-quarter pay days' },
  { key: 'unpaid_days', ar: 'أيام بدون أجر', en: 'Unpaid days' },
  { key: 'conditional_days', ar: 'أيام تنتظر قرار الموارد البشرية', en: 'Days HR still decides' },
  { key: 'worked_hours', ar: 'ساعات العمل المعتمدة', en: 'Approved work hours', value: (r) => hours(r.worked_minutes) },
  { key: 'overtime_hours', ar: 'ساعات العمل الإضافي المعتمدة', en: 'Approved overtime hours', value: (r) => hours(r.overtime_minutes) },
  { key: 'waiting', ar: 'بنود بانتظار القرار', en: 'Items still waiting',
    value: (r) => { const w = (r.waiting ?? {}) as Record<string, number>; return Number(w.leave ?? 0) + Number(w.time ?? 0) + Number(w.corrections ?? 0); } },
];

/** A cell as CSV: quoted when it holds a comma, quote or line break; formulas never start a cell. */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** The export of one frozen pack, in the reader's language for the headings. */
export function packCsv(pack: Pack, isAr: boolean): string {
  const cols = pack.kind === 'adjustment'
    ? [{ key: 'change', ar: 'التغيير', en: 'Change', value: change }, ...PACK_COLUMNS] as Column[]
    : PACK_COLUMNS;
  const head = cols.map((c) => csvCell(isAr ? c.ar : c.en)).join(',');
  const lines = (pack.rows ?? []).map((r) => cols.map((c) => csvCell(c.value ? c.value(r) : r[c.key])).join(','));
  return `﻿${[head, ...lines].join('\r\n')}\r\n`;
}

export function packFileName(pack: Pack): string {
  return `pay-inputs-${pack.period}-r${pack.revision}${pack.kind === 'adjustment' ? '-adjustment' : ''}.csv`;
}
