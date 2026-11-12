import type { StandardLanguage } from './language';

const ONES = ['', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة', 'عشرة', 'أحد عشر', 'اثنا عشر', 'ثلاثة عشر', 'أربعة عشر', 'خمسة عشر', 'ستة عشر', 'سبعة عشر', 'ثمانية عشر', 'تسعة عشر'] as const;
const TENS = ['', 'عشرة', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون'] as const;
const HUNDREDS = ['', 'مائة', 'مائتان', 'ثلاثمائة', 'أربعمائة', 'خمسمائة', 'ستمائة', 'سبعمائة', 'ثمانمائة', 'تسعمائة'] as const;
const ENGLISH_ONES = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'] as const;
const ENGLISH_TENS = ['', 'ten', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'] as const;

function assertWholeAmount(value: number) {
  if (!Number.isSafeInteger(value) || value < 0 || value > 999_999_999_999) {
    throw new RangeError('Expected a non-negative whole amount no greater than 999,999,999,999.');
  }
}

/** The words for 1–999. Before a counted noun, a round two hundred drops its final ن ("مائتا ألف"). */
function arabicUnderThousand(value: number, beforeNoun = false): string {
  const hundreds = Math.floor(value / 100);
  const remainder = value % 100;
  const parts: string[] = [];
  if (hundreds) parts.push(hundreds === 2 && !remainder && beforeNoun ? 'مائتا' : HUNDREDS[hundreds]!);
  if (remainder < 20) {
    if (remainder) parts.push(ONES[remainder]!);
  } else {
    const ones = remainder % 10;
    const tens = Math.floor(remainder / 10);
    if (ones) parts.push(ONES[ones]!);
    parts.push(TENS[tens]!);
  }
  return parts.join(' و');
}

interface ArabicScale {
  one: string;
  /** The dual standing on its own ("ألفان") and before ريال ("ألفا"). */
  two: string;
  twoBeforeNoun: string;
  /** After 3–10: "آلاف"; after 11 and above, and after round hundreds: "ألف". */
  plural: string;
  singular: string;
}

const BILLION: ArabicScale = { one: 'مليار', two: 'ملياران', twoBeforeNoun: 'مليارا', plural: 'مليارات', singular: 'مليار' };
const MILLION: ArabicScale = { one: 'مليون', two: 'مليونان', twoBeforeNoun: 'مليونا', plural: 'ملايين', singular: 'مليون' };
const THOUSAND: ArabicScale = { one: 'ألف', two: 'ألفان', twoBeforeNoun: 'ألفا', plural: 'آلاف', singular: 'ألف' };

/** The counted noun follows the last two digits of the group: 3–10 take the plural, everything else the singular. */
function arabicScale(value: number, scale: ArabicScale, last: boolean) {
  if (value === 1) return scale.one;
  if (value === 2) return last ? scale.twoBeforeNoun : scale.two;
  const lastTwo = value % 100;
  return `${arabicUnderThousand(value, true)} ${lastTwo >= 3 && lastTwo <= 10 ? scale.plural : scale.singular}`;
}

/** ريال agrees with the final group: ريال واحد، ريالان، 3–10 ريالات، 11–99 ريالاً، round hundreds ريال. */
function arabicRiyals(value: number) {
  if (value === 1) return 'ريال واحد';
  if (value === 2) return 'ريالان';
  const lastTwo = value % 100;
  if (lastTwo >= 3 && lastTwo <= 10) return `${arabicUnderThousand(value)} ريالات`;
  if (lastTwo >= 11) return `${arabicUnderThousand(value)} ريالاً`;
  if (lastTwo === 0) return `${arabicUnderThousand(value, true)} ريال`;
  return `${arabicUnderThousand(value)} ريال`;
}

export function numberToArabicWords(value: number) {
  assertWholeAmount(value);
  if (value === 0) return 'صفر ريال';
  const billions = Math.floor(value / 1_000_000_000);
  const millions = Math.floor(value / 1_000_000) % 1000;
  const thousands = Math.floor(value / 1000) % 1000;
  const remainder = value % 1000;
  const groups: Array<[number, ArabicScale]> = ([[billions, BILLION], [millions, MILLION], [thousands, THOUSAND]] as Array<[number, ArabicScale]>)
    .filter(([count]) => count > 0);
  const parts = groups.map(([count, scale], index) => arabicScale(count, scale, !remainder && index === groups.length - 1));
  if (remainder) return [...parts, arabicRiyals(remainder)].join(' و');
  return `${parts.join(' و')} ريال`;
}

function englishUnderThousand(value: number): string {
  const parts: string[] = [];
  const hundreds = Math.floor(value / 100);
  const remainder = value % 100;
  if (hundreds) parts.push(`${ENGLISH_ONES[hundreds]} hundred`);
  if (remainder < 20) {
    if (remainder) parts.push(ENGLISH_ONES[remainder]!);
  } else {
    const tens = ENGLISH_TENS[Math.floor(remainder / 10)]!;
    const ones = ENGLISH_ONES[remainder % 10]!;
    parts.push(ones ? `${tens}-${ones}` : tens);
  }
  return parts.join(' ');
}

function numberToEnglishWords(value: number) {
  if (value === 0) return 'zero';
  const parts: string[] = [];
  const billions = Math.floor(value / 1_000_000_000);
  const millions = Math.floor(value / 1_000_000) % 1000;
  const thousands = Math.floor(value / 1000) % 1000;
  const remainder = value % 1000;
  if (billions) parts.push(`${englishUnderThousand(billions)} billion`);
  if (millions) parts.push(`${englishUnderThousand(millions)} million`);
  if (thousands) parts.push(`${englishUnderThousand(thousands)} thousand`);
  if (remainder) parts.push(englishUnderThousand(remainder));
  return parts.join(' ');
}

export function amountInWords(value: number, language: StandardLanguage = 'ar') {
  assertWholeAmount(value);
  if (language === 'ar') return numberToArabicWords(value);
  return `${numberToEnglishWords(value)} Saudi ${value === 1 ? 'riyal' : 'riyals'}`;
}
