/** Display only (design standard B6.2, B6.7). Latin digits in both languages. */

/** "050 000 1234" for a Saudi mobile; other numbers keep their country code: "+971 50 000 1234". */
import { withRiyal } from '@/components/ui/standard/format';
export function phoneText(e164: string | null | undefined): string {
  const digits = String(e164 ?? '').replace(/\D/g, '');
  if (!digits) return '—';
  if (/^9665\d{8}$/.test(digits)) {
    const local = `0${digits.slice(3)}`;
    return `${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6)}`;
  }
  if (/^1\d{10}$/.test(digits)) return `+1 ${digits.slice(1, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`;
  const rest = digits.length > 9 ? digits.slice(-9) : digits;
  const code = digits.slice(0, digits.length - rest.length);
  const grouped = rest.length === 9 ? `${rest.slice(0, 2)} ${rest.slice(2, 5)} ${rest.slice(5)}` : rest;
  return code ? `+${code} ${grouped}` : grouped;
}

/** «0.05 ر.س» / "0.05 SAR", never a bare number, two decimals at least (B6.2). */
export function riyalText(value: number | null | undefined, ar: boolean, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const text = new Intl.NumberFormat('en-US', { minimumFractionDigits: Math.min(2, digits), maximumFractionDigits: digits }).format(value);
  return withRiyal(text, ar ? 'ar' : 'en');
}
