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

function arabicUnderThousand(value: number): string {
  const hundreds = Math.floor(value / 100);
  const remainder = value % 100;
  const parts: string[] = [];
  if (hundreds) parts.push(HUNDREDS[hundreds]!);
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

function arabicScale(value: number, forms: { one: string; two: string; few: string; many: string }) {
  if (value === 1) return forms.one;
  if (value === 2) return forms.two;
  const words = arabicUnderThousand(value);
  return `${words} ${value >= 3 && value <= 10 ? forms.few : forms.many}`;
}

export function numberToArabicWords(value: number) {
  assertWholeAmount(value);
  if (value === 0) return 'صفر ريال';
  const parts: string[] = [];
  const billions = Math.floor(value / 1_000_000_000);
  const millions = Math.floor(value / 1_000_000) % 1000;
  const thousands = Math.floor(value / 1000) % 1000;
  const remainder = value % 1000;
  if (billions) parts.push(arabicScale(billions, { one: 'مليار', two: 'ملياران', few: 'مليارات', many: 'مليار' }));
  if (millions) parts.push(arabicScale(millions, { one: 'مليون', two: 'مليونان', few: 'ملايين', many: 'مليون' }));
  if (thousands) parts.push(arabicScale(thousands, { one: 'ألف', two: 'ألفان', few: 'آلاف', many: 'ألف' }));
  if (remainder) parts.push(arabicUnderThousand(remainder));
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
  return language === 'ar' ? numberToArabicWords(value) : `${numberToEnglishWords(value)} Saudi riyals`;
}
