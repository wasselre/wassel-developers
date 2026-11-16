/** Text cleanup shared by every parser. */

/** Arabic-Indic (U+0660) and Persian (U+06F0) digits to ASCII, with the Arabic decimal and thousands marks;
 *  built from code points, so no digit literal sits in the source (design check, latin-digits). */
const ARABIC_DIGITS: Record<string, string> = Object.fromEntries([
  ...Array.from({ length: 10 }, (_, d) => [String.fromCharCode(0x0660 + d), String(d)]),
  ...Array.from({ length: 10 }, (_, d) => [String.fromCharCode(0x06f0 + d), String(d)]),
  [String.fromCharCode(0x066b), '.'],
  [String.fromCharCode(0x066c), ','],
]);

/** Presentation forms to normal letters, Arabic digits to ASCII, no bidi marks. */
export function normalizeText(value: string): string {
  return value
    .normalize('NFKC')
    .replace(/[‎‏‪-‮⁦-⁩؜ـ]/g, '')
    .replace(/[٠-٩۰-۹٫٬]/g, (c) => ARABIC_DIGITS[c] ?? c)
    // A lam-alef ligature some page-layout tools export with its letters swapped: "األرضي" for "الأرضي",
    // "األول" for "الأول". An alef never follows a word's opening alef, so the swap is safe (release review RV-5).
    .replace(/(^|[^\u0600-\u06ff])ا([اأإآ])ل/g, '$1ال$2')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

/** A money amount as printed. Offices use , or . between thousands: "758,336",
 *  "767.920". Three digits after a separator always mean thousands here. */
export function parseAmount(value: string): number | null {
  const trimmed = value.replace(/[.,]$/, '');
  if (/^\d{1,3}([.,]\d{3})+$/.test(trimmed)) return Number(trimmed.replace(/[.,]/g, ''));
  return parseNumber(trimmed);
}

/** A number as printed, "758,336" or "118.49". Null when it is not one. */
export function parseNumber(value: string): number | null {
  const cleaned = value.replace(/,/g, '');
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

/** An area as printed: "135.15", "٢٣٨,٨" (a decimal comma, once the digits are
 *  Western) or "1,250". One or two digits after a comma are decimals, because
 *  no unit is sold by the thousandth of a square metre; three are thousands. */
export function parseArea(value: string): number | null {
  const trimmed = normalizeText(value).replace(/\s+/g, '').replace(/[.,]$/, '');
  if (/^\d+,\d{1,2}$/.test(trimmed)) return Number(trimmed.replace(',', '.'));
  return parseAmount(trimmed);
}

const reversed = (value: string): string => [...value].reverse().join('');

/** A mirrored block in AutoCAD prints its labels backwards: BEDROOM as MOORDEB.
 *  Returns the word as read, or read the other way when that is the known one. */
export function readLabel(value: string, known: ReadonlySet<string>): string | null {
  const clean = normalizeText(value).toUpperCase().replace(/[.:،,]+$/g, '');
  if (known.has(clean)) return clean;
  const back = reversed(clean).replace(/^[.:،,]+/g, '');
  if (known.has(back)) return back;
  // "BATH1", "BEDROOM2" and "M.BATH" (master bath) name the same rooms.
  const bare = clean.replace(/\d+$/, '').replace(/^[A-Z]\./, '');
  return bare !== clean && known.has(bare) ? bare : null;
}

/** Arabic words whose letters come out backwards from a CAD plot: AutoCAD
 *  writes the glyphs in the order they are drawn, right to left, so "المساحة"
 *  arrives as "ةحاسملا" while the digits beside it stay in order. */
const MIRRORED_WORDS = ['المساحة', 'المساحه', 'الشقة', 'الوحدة', 'الدور', 'اجمالي', 'الاجمالية', 'النموذج', 'الفيلا', 'رقم'].map(reversed);
const ARABIC_RUN = /[؀-ۿ][؀-ۿ ]*[؀-ۿ]|[؀-ۿ]/g;

/**
 * Puts mirrored Arabic the right way round. Each run of Arabic letters is
 * reversed as a whole, which also restores the order of its words; a run is
 * touched only when the text shows a known word backwards, so correct text
 * stays as it is. Digits and Latin letters are left alone.
 */
export function unmirrorArabic(value: string): string {
  if (!MIRRORED_WORDS.some((word) => value.includes(word))) return value;
  return value.replace(ARABIC_RUN, (run) => reversed(run));
}

/**
 * Arabic as some page-layout tools export it: a lam-alef ligature comes out
 * with its letters swapped ("األرض" for "الأرض", "اإلجمالية" for "الإجمالية").
 * Also folds the hamza forms of alef, so one pattern matches every spelling.
 */
export function foldArabic(value: string): string {
  return unmirrorArabic(normalizeText(value))
    .replace(/ا([أإآ])ل/g, 'ال$1')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه');
}
