import { daysText } from '@/lib/commerce/format';

export { daysText };

const LOCALE = (isAr: boolean) => isAr ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB';

export function westernDigits(value: string): string {
  const arabic = String.fromCodePoint(...Array.from({ length: 10 }, (_, index) => 1632 + index));
  const persian = String.fromCodePoint(...Array.from({ length: 10 }, (_, index) => 1776 + index));
  return Array.from(value, (character) => {
    const arabicIndex = arabic.indexOf(character);
    if (arabicIndex >= 0) return String(arabicIndex);
    const persianIndex = persian.indexOf(character);
    return persianIndex >= 0 ? String(persianIndex) : character;
  }).join('');
}

export function money(value: unknown, isAr: boolean): string {
  const n = Number(value);
  if (value === null || value === undefined || value === '' || !Number.isFinite(n)) return '—';
  if (n > 0 && n < 0.005) return isAr ? 'أقل من 0.01 ريال' : 'under 0.01 SAR';
  const text = n.toLocaleString(isAr ? 'ar-SA-u-nu-latn' : 'en-US', {
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  });
  const number = westernDigits(text).replace(/[\u200e\u200f\u061c]/g, '');
  return `\u2066${number}\u2069 ${isAr ? 'ريال' : 'SAR'}`;
}

export function count(value: unknown, isAr: boolean): string {
  return westernDigits(Number(value ?? 0).toLocaleString(isAr ? 'ar-SA-u-nu-latn' : 'en-US', { maximumFractionDigits: 2 }));
}

function riyadhYear(date: Date): number {
  return Number(new Intl.DateTimeFormat('en', { timeZone: 'Asia/Riyadh', year: 'numeric' }).format(date));
}

export function monthText(month: string, isAr: boolean, now = new Date()): string {
  const date = new Date(`${month.slice(0, 7)}-15T12:00:00+03:00`);
  if (Number.isNaN(date.getTime())) return westernDigits(month);
  return westernDigits(date.toLocaleDateString(LOCALE(isAr), {
    month: 'long',
    ...(riyadhYear(date) !== riyadhYear(now) ? { year: 'numeric' as const } : {}),
    timeZone: 'Asia/Riyadh',
  }));
}

function calendarText(date: Date, isAr: boolean, now: Date): string {
  const text = westernDigits(date.toLocaleDateString(LOCALE(isAr), {
    weekday: 'long', day: 'numeric', month: 'long',
    ...(riyadhYear(date) !== riyadhYear(now) ? { year: 'numeric' as const } : {}),
    timeZone: 'Asia/Riyadh',
  })).replace(/^([^,،]+)[,،]\s+/, '$1 ');
  return isAr ? `يوم ${text.replace(/^في\s+/u, '')}` : text;
}

export function dayText(value: unknown, isAr: boolean): string {
  if (!value) return '—';
  const date = new Date(`${String(value).slice(0, 10)}T12:00:00+03:00`);
  if (Number.isNaN(date.getTime())) return westernDigits(String(value));
  return calendarText(date, isAr, new Date());
}

function timeText(date: Date, isAr: boolean): string {
  return westernDigits(date.toLocaleTimeString(LOCALE(isAr), {
    hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Riyadh',
  }));
}

function riyadhDayNumber(date: Date): number {
  return Math.floor((date.getTime() + 3 * 60 * 60 * 1000) / 86_400_000);
}

export function instantText(value: string | null | undefined, isAr: boolean, now = new Date()): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return westernDigits(value);
  const dayDistance = riyadhDayNumber(now) - riyadhDayNumber(date);
  if (date.getTime() <= now.getTime() && dayDistance === 0) {
    const minutes = Math.max(0, Math.floor((now.getTime() - date.getTime()) / 60_000));
    if (minutes < 1) return isAr ? 'الآن' : 'Just now';
    const unit = minutes < 60 ? 'minute' : 'hour';
    const amount = minutes < 60 ? minutes : Math.floor(minutes / 60);
    return westernDigits(new Intl.RelativeTimeFormat(LOCALE(isAr), { numeric: 'always' }).format(-amount, unit));
  }
  if (date.getTime() <= now.getTime() && dayDistance === 1) {
    return `${isAr ? 'أمس' : 'Yesterday'} ${timeText(date, isAr)}`;
  }
  return `${calendarText(date, isAr, now)} · ${timeText(date, isAr)}`;
}

export function lastTwelveMonths(now = new Date()): string[] {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit' }).formatToParts(now);
  const year = Number(parts.find((part) => part.type === 'year')?.value);
  const month = Number(parts.find((part) => part.type === 'month')?.value);
  if (!year || !month) return [];
  return Array.from({ length: 12 }, (_, index) => new Date(Date.UTC(year, month - 1 - index, 1)).toISOString().slice(0, 10));
}

export function statementMonth(value: string | undefined): string | null {
  return value && /^\d{4}-(?:0[1-9]|1[0-2])$/.test(value) ? `${value}-01` : null;
}

export interface TopupQuote { netCents: number; vatCents: number; totalCents: number }

export function topupQuote(netCents: number): TopupQuote {
  const vatCents = Math.round(netCents * 15 / 100);
  return { netCents, vatCents, totalCents: netCents + vatCents };
}

function amountCents(value: string): number | null {
  const trimmed = westernDigits(value).replace(/,/g, '').trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(trimmed)) return null;
  const [riyals = '', halalas = ''] = trimmed.split('.');
  const cents = Number(riyals) * 100 + Number(halalas.padEnd(2, '0'));
  return Number.isSafeInteger(cents) ? cents : null;
}

export function topupCents(value: string, minSar = 50, maxSar = 20_000): number | null {
  const cents = amountCents(value);
  const minimum = Number.isFinite(minSar) ? Math.ceil(Math.max(0, minSar) * 100) : 5_000;
  const maximum = Number.isFinite(maxSar) ? Math.floor(maxSar * 100) : 2_000_000;
  return cents !== null && cents >= minimum && cents <= maximum ? cents : null;
}

export function formatAmountInput(value: string): string {
  const clean = westernDigits(value).replace(/,/g, '');
  if (!/^\d*(?:\.\d{0,2})?$/.test(clean)) return clean;
  const [whole = '', fraction] = clean.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fraction === undefined ? grouped : `${grouped}.${fraction}`;
}

export function centsMoney(cents: number, isAr: boolean): string {
  return money(cents / 100, isAr);
}

const EN_SMALL = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const EN_TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const AR_SMALL = ['صفر', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة', 'عشرة', 'أحد عشر', 'اثنا عشر', 'ثلاثة عشر', 'أربعة عشر', 'خمسة عشر', 'ستة عشر', 'سبعة عشر', 'ثمانية عشر', 'تسعة عشر'];
const AR_TENS = ['', '', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون'];
const AR_HUNDREDS = ['', 'مئة', 'مئتان', 'ثلاثمئة', 'أربعمئة', 'خمسمئة', 'ستمئة', 'سبعمئة', 'ثمانمئة', 'تسعمئة'];

function englishBelowThousand(value: number): string {
  const parts: string[] = [];
  if (value >= 100) parts.push(`${EN_SMALL[Math.floor(value / 100)]} hundred`);
  const rest = value % 100;
  if (rest < 20 && rest > 0) parts.push(EN_SMALL[rest] ?? '');
  else if (rest >= 20) parts.push(`${EN_TENS[Math.floor(rest / 10)]}${rest % 10 ? `-${EN_SMALL[rest % 10]}` : ''}`);
  return parts.join(' ');
}

function englishNumber(value: number): string {
  if (value < 1000) return englishBelowThousand(value);
  if (value < 1_000_000) return `${englishBelowThousand(Math.floor(value / 1000))} thousand${value % 1000 ? ` ${englishBelowThousand(value % 1000)}` : ''}`;
  return `${englishBelowThousand(Math.floor(value / 1_000_000))} million${value % 1_000_000 ? ` ${englishNumber(value % 1_000_000)}` : ''}`;
}

function arabicBelowThousand(value: number): string {
  const parts: string[] = [];
  if (value >= 100) parts.push(AR_HUNDREDS[Math.floor(value / 100)] ?? '');
  const rest = value % 100;
  if (rest < 20 && rest > 0) parts.push(AR_SMALL[rest] ?? '');
  else if (rest >= 20) parts.push(`${rest % 10 ? `${AR_SMALL[rest % 10]} و` : ''}${AR_TENS[Math.floor(rest / 10)]}`);
  return parts.join(' و');
}

function arabicNumber(value: number): string {
  if (value < 1000) return arabicBelowThousand(value);
  if (value < 1_000_000) {
    const thousands = Math.floor(value / 1000);
    const group = thousands === 1 ? 'ألف' : thousands === 2 ? 'ألفان' : `${arabicBelowThousand(thousands)} ${thousands <= 10 ? 'آلاف' : 'ألف'}`;
    return `${group}${value % 1000 ? ` و${arabicBelowThousand(value % 1000)}` : ''}`;
  }
  const millions = Math.floor(value / 1_000_000);
  return `${arabicBelowThousand(millions)} مليون${value % 1_000_000 ? ` و${arabicNumber(value % 1_000_000)}` : ''}`;
}

export function amountWords(value: string, isAr: boolean): string | null {
  const cents = amountCents(value);
  if (cents === null || cents > 999_999_999_99) return null;
  const riyals = Math.floor(cents / 100);
  const halalas = cents % 100;
  const whole = riyals === 0 ? (isAr ? AR_SMALL[0] : EN_SMALL[0]) : isAr ? arabicNumber(riyals) : englishNumber(riyals);
  const fraction = halalas ? `${isAr ? ' و' : ' and '}${isAr ? arabicNumber(halalas) : englishNumber(halalas)} ${isAr ? 'هللة' : 'halalas'}` : '';
  return `${whole} ${isAr ? 'ريال' : 'riyals'}${fraction}`;
}

export function storageText(value: unknown, isAr: boolean): string {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  const units = isAr ? ['بايت', 'كيلوبايت', 'ميغابايت', 'غيغابايت', 'تيرابايت'] : ['B', 'KB', 'MB', 'GB', 'TB'];
  let amount = bytes;
  let unit = 0;
  while (amount >= 1000 && unit < units.length - 1) { amount /= 1000; unit += 1; }
  return westernDigits(`${amount.toLocaleString(isAr ? 'ar-SA-u-nu-latn' : 'en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ${units[unit]}`);
}

export function unitText(unit: string, isAr: boolean): string | null {
  const names: Record<string, [string, string]> = {
    message: ['message', 'رسالة'], minute: ['minute', 'دقيقة'], post: ['post', 'منشور'],
    sar: ['SAR', 'ريال'], month: ['month', 'شهر'],
  };
  const name = names[unit.trim().toLowerCase()];
  return name ? t(name[0], name[1]) : null;
  function t(en: string, ar: string): string { return isAr ? ar : en; }
}

export function bucketText(bucket: string, isAr: boolean): string {
  const names: Record<string, [string, string]> = {
    'wassel-files': ['Company files', 'ملفات الشركة'],
    'company-files': ['Company files', 'ملفات الشركة'],
    'company-public': ['Public company files', 'ملفات الشركة العامة'],
    'marketing-assets': ['Marketing files', 'ملفات التسويق'],
    'call-recordings': ['Call recordings', 'تسجيلات المكالمات'],
    'market-raw': ['Market files', 'ملفات السوق'],
    'portal-registrations': ['Registration files', 'ملفات التسجيل'],
    'project-files': ['Project files', 'ملفات المشاريع'],
    'customer-documents': ['Customer documents', 'مستندات العملاء'],
  };
  const name = names[bucket];
  return name ? (isAr ? name[1] : name[0]) : (isAr ? 'ملفات أخرى' : 'Other files');
}

export function labelOf(isAr: boolean, row: { label_ar?: string | null; label_en?: string | null }, fallback: string): string {
  return westernDigits((isAr ? row.label_ar || row.label_en : row.label_en || row.label_ar) || fallback);
}

export function planError(error: unknown, isAr: boolean): string {
  const message = error instanceof Error ? error.message : String(error ?? '');
  if (/permission required|permission denied|42501/i.test(message)) {
    return isAr ? 'لا تملك صلاحية فتح هذه البيانات. اطلب من مشرف منحك الوصول.' : 'You do not have permission to open this. Ask an admin to grant you access.';
  }
  return isAr ? 'تعذّر تحميل البيانات: لا يوجد اتصال. لم تتغير بياناتك. أعد المحاولة.' : 'The information could not be loaded: there is no connection. Your data is unchanged. Retry.';
}

export function actionError(error: unknown, isAr: boolean): string {
  const message = error instanceof Error ? error.message : String(error ?? '');
  if (/permission required|permission denied|42501/i.test(message)) {
    return isAr ? 'لم يُنفّذ الإجراء: لا تملك الصلاحية المطلوبة. لم يتغير شيء. اطلب من مشرف منحك الوصول.' : 'This could not be done: you do not have the required permission. Nothing changed. Ask an admin to grant you access.';
  }
  return isAr ? 'لم يُنفّذ الإجراء: تحقّق من الاتصال. لم يتغير شيء. أعد المحاولة.' : 'The action was not completed. Nothing changed. Check the connection and retry.';
}
