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

export function money(value: number, language: StandardLanguage = 'ar') {
  assertAmount(value);
  const formatted = number(value);
  return language === 'ar' ? `${formatted} ريال` : `SAR ${formatted}`;
}

const SHORT_UNITS = [
  { divisor: 1, ar: 'ريال', en: 'SAR' },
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
  return language === 'ar' ? `${formatted} ${unit.ar}` : index === 0 ? `SAR ${formatted}` : `${formatted}${unit.en}`;
}

export function saudiPhoneE164(value: string) {
  let digits = latinDigits(value).replace(/\D/g, '');
  if (digits.startsWith('00966')) digits = digits.slice(5);
  else if (digits.startsWith('966')) digits = digits.slice(3);
  if (/^5\d{8}$/.test(digits)) digits = `0${digits}`;
  return /^05\d{8}$/.test(digits) ? `+966${digits.slice(1)}` : '';
}

export function phone(value: string) {
  const e164 = saudiPhoneE164(value);
  if (!e164) return latinDigits(value).trim();
  const national = `0${e164.slice(4)}`;
  return `${national.slice(0, 3)} ${national.slice(3, 6)} ${national.slice(6)}`;
}
