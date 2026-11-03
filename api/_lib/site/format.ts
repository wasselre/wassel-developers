/**
 * Numbers, prices and areas as the public site prints them. Digits are Western in both
 * languages, as on Saudi property listings, so a decimal point never reads as an
 * Arabic zero. Prices are whole riyals; areas keep up to two decimals.
 */
import type { SiteLang } from '../../../src/lib/site/settings.js';
import { t } from './i18n.js';
import type { Bilingual, Label, NumRange, Place } from './types.js';

const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

export const num = (value: number): string => decimal.format(value);

export function price(lang: SiteLang, value: number): string {
  return `${whole.format(value)} ${t(lang, 'currency')}`;
}

export function area(lang: SiteLang, value: number): string {
  return `${decimal.format(value)} ${t(lang, 'sqm')}`;
}

/**
 * A range in words in Arabic ("من 2 إلى 4"): a dash between two numbers reads either way
 * in right-to-left text, words do not.
 */
export function range(lang: SiteLang, r: NumRange | undefined, show: (n: number) => string): string {
  if (!r) return '';
  if (r.min === r.max) return show(r.min);
  return lang === 'ar' ? `من ${show(r.min)} إلى ${show(r.max)}` : `${show(r.min)} – ${show(r.max)}`;
}

export function areaRange(lang: SiteLang, r: NumRange | undefined): string {
  if (!r) return '';
  if (r.min === r.max) return area(lang, r.min);
  return lang === 'ar' ? `من ${decimal.format(r.min)} إلى ${area(lang, r.max)}` : `${decimal.format(r.min)} – ${area(lang, r.max)}`;
}

/** "9 of 16" with a word, for the same reason. */
export function ofTotal(lang: SiteLang, n: number, total: number): string {
  return lang === 'ar' ? `${num(n)} من ${num(total)}` : `${num(n)} of ${num(total)}`;
}

export function percent(lang: SiteLang, value: number): string {
  return lang === 'ar' ? `${decimal.format(value)}٪` : `${decimal.format(value)}%`;
}

export const pick = (lang: SiteLang, b: Bilingual | undefined): string => (b ? (lang === 'en' ? b.en || b.ar : b.ar || b.en) : '');
export const labelOf = (lang: SiteLang, l: Label | undefined): string => (l ? (lang === 'en' ? l.en || l.value : l.ar || l.value) : '');

export function placeText(lang: SiteLang, place: Place | undefined): string {
  if (!place) return '';
  return [pick(lang, place.district), pick(lang, place.city)].filter(Boolean).join(lang === 'ar' ? '، ' : ', ');
}

/** A YYYY-MM-DD date as month and year. */
export function monthYear(lang: SiteLang, iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'Asia/Riyadh' }).format(d);
}

/** True when the text has Arabic letters: a free text with no English version stays off English pages. */
export const hasArabic = (text: string): boolean => /[؀-ۿ]/.test(text);

/** A YYYY-MM-DD (or YYYY-MM) date as the site prints it: day, month and year in the page's language. */
export function dayDate(lang: SiteLang, iso: string): string {
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(iso);
  if (!m) return '';
  const d = new Date(`${m[1]}-${m[2]}-${m[3] ?? '01'}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return '';
  const opts: Intl.DateTimeFormatOptions = m[3] ? { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Riyadh' } : { month: 'long', year: 'numeric', timeZone: 'Asia/Riyadh' };
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-GB', opts).format(d);
}

/** Monthly payment of a loan: principal, annual rate in percent, years. */
export function monthlyPayment(principal: number, ratePercent: number, years: number): number {
  const n = Math.max(1, Math.round(years * 12));
  const r = ratePercent / 100 / 12;
  if (!(principal > 0)) return 0;
  return r === 0 ? principal / n : (principal * r) / (1 - (1 + r) ** -n);
}
