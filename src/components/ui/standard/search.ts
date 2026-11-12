import { normalizeForSearch } from '@/lib/recordSearch';

/**
 * Picker search also ignores Arabic diacritics (harakat, shadda, superscript alef) and folds ٱ to ا. This stays here,
 * not in the shared normalizeForSearch, which must keep matching the server's wassell_search_norm.
 */
const ARABIC_DIACRITICS = /[\u064B-\u065F\u0670]/g;

export function normalizeArabicSearch(value: string) {
  const stripped = value.normalize('NFKC').replace(ARABIC_DIACRITICS, '').replace(/ٱ/g, 'ا');
  return normalizeForSearch(stripped).replace(/\s+/g, ' ').trim();
}

export function nationalDigits(value: string) {
  let digits = normalizeForSearch(value).replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('966')) return digits.slice(3);
  if (digits.startsWith('0')) return digits.slice(1);
  return digits;
}

export function searchMatches(query: string, ...values: Array<string | undefined>) {
  const haystack = normalizeArabicSearch(values.filter(Boolean).join(' '));
  const words = normalizeArabicSearch(query).split(' ').filter(Boolean);
  if (words.every((word) => haystack.includes(word))) return true;
  const queryDigits = nationalDigits(query);
  if (queryDigits.length < 2) return false;
  return values.some((value) => value && nationalDigits(value).includes(queryDigits));
}
