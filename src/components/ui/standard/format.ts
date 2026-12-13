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
 * (scripts/fonts/make_riyal_font.py), only where the app itself wrote an amount or a unit:
 * - beside an amount, by the invisible signs withRiyal leaves (a no-break space after SAR, the Arabic letter mark after ر.س);
 * - alone in a label, a column header or an amount box, by the class `riyal-unit` or a shared label piece (tokens.css).
 * A currency's name, company text and anything a person typed stay letters, and so does every text that leaves the app.
 */
export function riyalUnit(language: StandardLanguage = 'ar') {
  return language === 'ar' ? 'ر.س' : 'SAR';
}

const AR_UNIT = 'ر.س\u061c';

/**
 * An amount already written, with its unit. The symbol stands left of the number in both languages, as the Saudi Central
 * Bank requires: "SAR 36,000.00" and «36,000.00 ر.س» (read from the right). The space never breaks. The Arabic piece keeps
 * its own direction, and the number its minus, wherever it stands.
 */
export function withRiyal(amount: string, language: StandardLanguage = 'ar') {
  return language === 'ar' ? `\u2067\u2066${amount}\u2069\u00a0${AR_UNIT}\u2069` : `SAR\u00a0${amount}`;
}

/** The same words as plain letters, for a text that leaves the screen, such as what an AI reads: no invisible signs. */
export function plainRiyal(text: string) {
  return text.replace(/[\u2066-\u2069\u061c]/g, '').replace(/\u00a0/g, ' ');
}

/** A short amount with a word, «1.34 مليون ر.س» / "SAR 1.34m": the symbol stands left of the whole. */
export function shortWithRiyal(amount: string, language: StandardLanguage = 'ar') {
  return language === 'ar' ? `\u2067${amount}\u00a0${AR_UNIT}\u2069` : withRiyal(amount, 'en');
}

/**
 * A text the app composed with the unit last, "850,000 – 1,200,000 SAR" / «850,000 – 1,200,000 ر.س», as a screen shows it.
 * For ranges and other amounts whose words are also used outside the app. Never for text a person typed.
 */
export function riyalFirst(text: string) {
  return text
    .replace(/(\d[\d,.]*\s?[KMkm]?(?:\s?[–—-]\s?\d[\d,.]*\s?[KMkm]?)?\+?)\s+SAR(?![A-Za-z])/g, 'SAR\u00a0$1')
    .replace(/([\d\u0660-\u0669][^\s]*)\s+ر\.س(?![\u0600-\u06ff])/g, `$1\u00a0${AR_UNIT}`);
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
  return withRiyal(number(value, 0), language);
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
