export function normalizeArabicSearch(value: string) {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim();
}

export function searchMatches(query: string, ...values: Array<string | undefined>) {
  const words = normalizeArabicSearch(query).split(' ').filter(Boolean);
  if (!words.length) return true;
  const haystack = normalizeArabicSearch(values.filter(Boolean).join(' '));
  return words.every((word) => haystack.includes(word));
}
