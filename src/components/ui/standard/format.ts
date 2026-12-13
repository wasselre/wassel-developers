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

/**
 * The riyal beside a value, in a label or in a column header (B6.2; owner decision, 13 December 2026). This is the one
 * place for it. The text is letters, "SAR" / «ر.س», and the app's font draws the official riyal symbol in their place
 * (scripts/fonts/make_riyal_font.py). So a copied price, a screen reader and any text that leaves the app have letters.
 */
export function riyalUnit(language: StandardLanguage = 'ar') {
  return language === 'ar' ? 'ر.س' : 'SAR';
}

/**
 * An amount already written, with its unit. The symbol stands left of the number in both languages, as the Saudi Central
 * Bank requires: "SAR 36,000.00" and «36,000.00 ر.س» (read from the right). The space never breaks, and the number keeps
 * its minus on its own left inside Arabic.
 */
export function withRiyal(amount: string, language: StandardLanguage = 'ar') {
  return language === 'ar' ? `\u2066${amount}\u2069\u00a0${riyalUnit('ar')}` : `${riyalUnit('en')}\u00a0${amount}`;
}

/** A short amount with a word, «1.34 مليون ر.س» / "SAR 1.34m": the symbol stands left of the whole. */
export function shortWithRiyal(amount: string, language: StandardLanguage = 'ar') {
  return language === 'ar' ? `${amount}\u00a0${riyalUnit('ar')}` : withRiyal(amount, 'en');
}

/**
 * A text that was written with its unit last, "850,000 – 1,200,000 SAR", with the unit on the left of the amount. For
 * ranges and other amounts whose words are also used outside the app; Arabic needs no change.
 */
export function riyalFirst(text: string) {
  return text.replace(/(\d[\d,.]*\s?[KMkm]?(?:\s?[–—-]\s?\d[\d,.]*\s?[KMkm]?)?\+?)\s+SAR(?![A-Za-z])/g, 'SAR\u00a0$1');
}

/** The unit inside an amount box, on its left in both languages: props for TextField. */
export function riyalAffix(language: StandardLanguage = 'ar'): { prefix?: string; suffix?: string } {
  return language === 'ar' ? { suffix: riyalUnit('ar') } : { prefix: riyalUnit('en') };
}

/** An exact amount of riyals, "SAR 36,000.00" / «36,000.00 ر.س»: always two decimals (B6.2). */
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
