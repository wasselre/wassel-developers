import { normalizePhone } from '@/lib/phone';
import type { StandardLanguage } from './language';

export { Num } from './Num';

export function latinDigits(value: string) {
  return value.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (digit) => String(digit.charCodeAt(0) & 15));
}

function assertAmount(value: number) {
  if (!Number.isFinite(value)) throw new RangeError('Expected a finite amount.');
}

export function number(value: number, maximumFractionDigits = 2) {
  if (!Number.isFinite(value)) throw new RangeError('Expected a finite number.');
  return new Intl.NumberFormat('en-US', { maximumFractionDigits }).format(value);
}

const EXACT = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** The riyal beside a value, in a label or in a column header: «ر.س» / "SAR" (B6.2; owner decision, 13 December 2026). */
export function riyalUnit(language: StandardLanguage = 'ar') {
  return language === 'ar' ? 'ر.س' : 'SAR';
}

/** An amount already written, then its unit. The space never breaks, so the two stay on one line. */
export function withRiyal(amount: string, language: StandardLanguage = 'ar') {
  return `${amount}\u00a0${riyalUnit(language)}`;
}

/** An exact amount of riyals, «36,000.00 ر.س» / "36,000.00 SAR": the amount first, always two decimals (B6.2). */
export function money(value: number, language: StandardLanguage = 'ar') {
  assertAmount(value);
  return withRiyal(EXACT.format(value), language);
}

/** An exact amount whose label or column header already names the unit, «المتأخر (ر.س)»: "36,000.00" (P13.S3.3, B6.2). */
export function amountOnly(value: number) {
  assertAmount(value);
  return EXACT.format(value);
}

/** A rounded amount, such as an average or a price per m²: the same order, without decimals that would claim to be exact. */
export function moneyRounded(value: number, language: StandardLanguage = 'ar') {
  assertAmount(value);
  return withRiyal(number(value), language);
}

const SHORT_UNITS = [
  { divisor: 1, ar: 'ر.س', en: 'SAR' },
  { divisor: 1000, ar: 'ألف', en: 'k' },
  { divisor: 1_000_000, ar: 'مليون', en: 'm' },
  { divisor: 1_000_000_000, ar: 'مليار', en: 'bn' },
] as const;

/** "1.34 مليون": rounds first, then picks the unit, so 999,999 reads "1 مليون", never "1,000 ألف" (R1-07). */
export function moneyShort(value: number, language: StandardLanguage = 'ar') {
  assertAmount(value);
  const absolute = Math.abs(value);
  let index = absolute >= 1_000_000_000 ? 3 : absolute >= 1_000_000 ? 2 : absolute >= 1_000 ? 1 : 0;
  let rounded = Number((value / SHORT_UNITS[index]!.divisor).toFixed(2));
  while (index < SHORT_UNITS.length - 1 && Math.abs(rounded) >= 1000) {
    index += 1;
    rounded = Number((value / SHORT_UNITS[index]!.divisor).toFixed(2));
  }
  const unit = SHORT_UNITS[index]!;
  const formatted = number(rounded, 2);
  if (index === 0) return withRiyal(formatted, language);
  return language === 'ar' ? `${formatted} ${unit.ar}` : `${formatted}${unit.en}`;
}

/** B6.7: a Saudi mobile reads "050 000 1234"; any other number is shown in E.164 from normalizePhone. */
export function phone(value: string) {
  const latin = latinDigits(value).trim();
  const e164 = normalizePhone(latin);
  if (!e164) return latin;
  if (/^\+9665\d{8}$/.test(e164)) {
    const national = `0${e164.slice(4)}`;
    return `${national.slice(0, 3)} ${national.slice(3, 6)} ${national.slice(6)}`;
  }
  return e164;
}
