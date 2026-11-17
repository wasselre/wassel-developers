import { number } from '@/components/ui/standard/format';

/**
 * A number for display in Marketing, in Latin digits (B6.1) through the standard formatter. Anything that is not a
 * finite number (null, undefined, '', NaN, a stray string) reads «—» instead of throwing, so one bad value from the
 * server never blanks a page.
 */
export function displayNumber(value: unknown, maximumFractionDigits = 2): string {
  if (value === null || value === undefined || value === '') return '—';
  const x = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(x) ? number(x, maximumFractionDigits) : '—';
}
