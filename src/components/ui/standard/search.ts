import { normalizeForSearch } from '@/lib/recordSearch';

export function normalizeArabicSearch(value: string) {
  return normalizeForSearch(value.normalize('NFKC')).replace(/\s+/g, ' ').trim();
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
