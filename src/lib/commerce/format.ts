/**
 * Display only. Amounts arrive from SQL as they are; nothing here adds them up
 * (docs/sales/brokers-and-collections.md: totals have one SQL implementation).
 */
const LOCALE = (isAr: boolean) => (isAr ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB');

/** "1,250,000 ر.س", with the halalas only when there are some. */
export function sar(v: unknown, isAr: boolean): string {
  const n = Number(v);
  if (v === null || v === undefined || v === '' || !Number.isFinite(n)) return '—';
  const text = n.toLocaleString(isAr ? 'ar-SA-u-nu-latn' : 'en-US', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });
  return `${text} ${isAr ? 'ر.س' : 'SAR'}`;
}

export function percent(v: unknown, isAr: boolean): string {
  const n = Number(v);
  if (v === null || v === undefined || v === '' || !Number.isFinite(n)) return '—';
  return `${n.toLocaleString(isAr ? 'ar-SA-u-nu-latn' : 'en-US', { maximumFractionDigits: 3 })}%`;
}

/** A stored calendar day (YYYY-MM-DD), read as noon in Riyadh so it never slips a day. */
export function dayText(v: unknown, isAr: boolean): string {
  if (!v) return '—';
  const when = new Date(`${String(v).slice(0, 10)}T12:00:00+03:00`);
  return Number.isNaN(when.getTime()) ? String(v) : when.toLocaleDateString(LOCALE(isAr), { dateStyle: 'medium', timeZone: 'Asia/Riyadh' });
}

/** "N instalments" in Arabic with the right plural form, or in English. */
export function instalmentsText(n: number, isAr: boolean): string {
  if (!isAr) return `${n} instalment${n === 1 ? '' : 's'}`;
  if (n === 1) return 'دفعة واحدة';
  if (n === 2) return 'دفعتان';
  if (n >= 3 && n <= 10) return `${n} دفعات`;
  return `${n} دفعة`;
}

/** "N days" in Arabic with the right plural form, or in English. */
export function daysText(n: number, isAr: boolean): string {
  if (!isAr) return `${n} day${n === 1 ? '' : 's'}`;
  if (n === 1) return 'يوم واحد';
  if (n === 2) return 'يومان';
  if (n >= 3 && n <= 10) return `${n} أيام`;
  return `${n} يوماً`;
}
