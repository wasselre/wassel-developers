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

function shortNumber(value: number) {
  return number(Number(value.toFixed(2)), 2);
}

export function moneyShort(value: number, language: StandardLanguage = 'ar') {
  assertAmount(value);
  const absolute = Math.abs(value);
  const divisor = absolute >= 1_000_000_000 ? 1_000_000_000 : absolute >= 1_000_000 ? 1_000_000 : absolute >= 1_000 ? 1000 : 1;
  const arabicUnit = divisor === 1_000_000_000 ? 'مليار' : divisor === 1_000_000 ? 'مليون' : divisor === 1000 ? 'ألف' : 'ريال';
  const englishUnit = divisor === 1_000_000_000 ? 'bn' : divisor === 1_000_000 ? 'm' : divisor === 1000 ? 'k' : 'SAR';
  const formatted = shortNumber(value / divisor);
  return language === 'ar' ? `${formatted} ${arabicUnit}` : divisor === 1 ? `SAR ${formatted}` : `${formatted}${englishUnit}`;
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
