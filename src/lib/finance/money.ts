import { withRiyal } from '@/components/ui/standard/format';
/**
 * Finance amounts on screen (docs/finance.md). The database works out every stored amount
 * (app_private.fin_amount); the browser only shows them, always with two decimals, and previews a
 * form's VAT with the same rule before the database answers: VAT is the amount before VAT times the
 * rate, rounded to the halala. Nothing else in the app computes VAT.
 */

/** A string or number as halalas (integer), or null when it is not an amount. */
export function toHalalas(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const text = String(v).trim().replace(/[٠-٩۰-۹]/g, (d) => String((d.charCodeAt(0) & 0x0f) % 10)).replace(/٫/g, '.').replace(/,/g, '');
  if (!/^-?\d+(\.\d{1,2})?$/.test(text)) return null;
  const [whole, frac = ''] = text.replace('-', '').split('.');
  const h = Number(whole) * 100 + Number((frac + '00').slice(0, 2));
  return text.startsWith('-') ? -h : h;
}

/** Halalas back to the database's string form ("1234.50"). */
export function fromHalalas(h: number): string {
  const sign = h < 0 ? '-' : '';
  const a = Math.abs(h);
  return `${sign}${Math.floor(a / 100)}.${String(a % 100).padStart(2, '0')}`;
}

/** The preview of a form's VAT and total, the database's rule; null while the inputs are not amounts. */
export function vatPreview(beforeVat: unknown, rate: unknown): { before_vat: string; vat: string; total: string } | null {
  const b = toHalalas(beforeVat);
  const r = Number(String(rate ?? '').trim().replace(',', '.'));
  if (b === null || b < 0 || !Number.isFinite(r) || r < 0 || r > 100) return null;
  // Round half away from zero, as the database's round() does for numeric.
  const vat = Math.round((b * r) / 100 + Number.EPSILON * Math.sign(b * r));
  return { before_vat: fromHalalas(b), vat: fromHalalas(vat), total: fromHalalas(b + vat) };
}

/** A line's amount (quantity times unit price), for a form's preview. */
export function lineAmount(qty: unknown, unitPrice: unknown): string | null {
  const q = Number(String(qty ?? '').trim().replace(',', '.'));
  const p = toHalalas(unitPrice);
  if (!Number.isFinite(q) || q <= 0 || p === null) return null;
  return fromHalalas(Math.round(q * p));
}

/** "SAR 1,250,000.00" / «1,250,000.00 ر.س»: always two decimals, Latin digits. */
export function money(v: unknown, isAr: boolean): string {
  const h = toHalalas(v);
  if (h === null) return '—';
  const text = (h / 100).toLocaleString(isAr ? 'ar-SA-u-nu-latn' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return withRiyal(text, isAr ? 'ar' : 'en');
}

/** A rate as "15.00%". */
export function rateText(v: unknown): string {
  const h = toHalalas(v);
  return h === null ? '—' : `${fromHalalas(h)}%`;
}

/** A quantity as typed, without trailing zeros. */
export function qtyText(v: unknown): string {
  const n = Number(v);
  return Number.isFinite(n) ? String(Math.round(n * 1000) / 1000) : '—';
}
