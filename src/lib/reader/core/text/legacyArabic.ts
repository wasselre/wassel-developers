/**
 * Arabic typed in a legacy AutoCAD SHX font (SOSA, JADID, XARAB, ARAB): the
 * drafter typed Arabic on an Arabic keyboard, and the file stores the Latin
 * characters of the keys, which the font drew as Arabic glyphs. "Hglav,U" is
 * "المشروع", "k___,L" is "نوم" (the underscores and backslashes are kashida),
 * "ul\\hVM s;kdm j[hVdm" is "عمارة سكنية تجارية". Shifted keys draw the same
 * letter as their key, and a number stays a number.
 */
const KEYS: Readonly<Record<string, string>> = {
  q: 'ض', w: 'ص', e: 'ث', r: 'ق', t: 'ف', y: 'غ', u: 'ع', i: 'ه', o: 'خ', p: 'ح', '[': 'ج', ']': 'د',
  a: 'ش', s: 'س', d: 'ي', f: 'ب', g: 'ل', h: 'ا', j: 'ت', k: 'ن', l: 'م', ';': 'ك', "'": 'ط',
  z: 'ئ', x: 'ء', c: 'ؤ', v: 'ر', b: 'لا', n: 'ى', m: 'ة', ',': 'و', '.': 'ز', '/': 'ظ', '`': 'ذ',
  '{': 'ج', '}': 'د', '<': 'و', '>': 'ز', ':': 'ك', '"': 'ط', '?': 'ظ', '~': 'ذ', '²': 'خ',
};
/** Kashida and the odd joiner the fonts use to stretch a word. */
const STRETCH = /[\\_]/g;
/** A token that is a figure, a dimension or a code keeps its characters. */
const FIGURE = /^[\d.,:/%\-+×Ø°]+$|^\d/;
/** Fonts that draw Arabic this way; a TrueType Arabic font holds real Arabic. */
export const LEGACY_ARABIC_FONT = /(?:sosa|jadid|xarab|xarb|\barab|naskh|kufi|hamra|simpar|arabic)[^.\\/]*\.shx$/i;

/** Reads a string typed in such a font as the Arabic it drew. */
export function keyboardArabic(text: string): string {
  return text
    .split(/(\s+)/)
    .map((token) => {
      if (!token.trim() || FIGURE.test(token)) return token;
      let out = '';
      for (const ch of token.replace(STRETCH, '')) out += KEYS[ch.toLowerCase()] ?? KEYS[ch] ?? ch;
      return out;
    })
    .join('');
}
