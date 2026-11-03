// Numbers and Meta's codes on the official-line screens, in the screen's language. Arabic
// counts use Arabic digits, as the conversation's times do.

/** A whole number, such as a count of customers. */
export function count(n: number, ar: boolean): string {
  return n.toLocaleString(ar ? 'ar-SA' : 'en-GB', { maximumFractionDigits: 0 });
}

const NAME_STATUS: Record<string, [string, string]> = {
  APPROVED: ['Approved', 'معتمد'],
  AVAILABLE_WITHOUT_REVIEW: ['Usable while in review', 'يعمل أثناء المراجعة'],
  PENDING_REVIEW: ['In review', 'قيد المراجعة'],
  DECLINED: ['Declined', 'مرفوض'],
  EXPIRED: ['Expired', 'منتهٍ'],
  NONE: ['Not submitted', 'لم يُرسل'],
};

const QUALITY: Record<string, [string, string]> = {
  GREEN: ['Good', 'جيدة'],
  YELLOW: ['Medium: customers are blocking or reporting', 'متوسطة: عملاء يحظرون أو يبلّغون'],
  RED: ['Low: Meta may lower the limit', 'منخفضة: قد تخفض ميتا الحد'],
  UNKNOWN: ['Not rated yet', 'لم تُقيّم بعد'],
};

/** Meta's review of the line's display name. */
export function nameStatusLabel(code: string | null, ar: boolean): string {
  if (!code) return '—';
  const words = NAME_STATUS[code];
  return words ? (ar ? words[1] : words[0]) : code;
}

/** Meta's quality rating of the line, from how customers react to its messages. */
export function qualityLabel(code: string | null, ar: boolean): string {
  if (!code) return '—';
  const words = QUALITY[code];
  return words ? (ar ? words[1] : words[0]) : code;
}

/** How many customers the line may start conversations with in 24 hours (`TIER_1K` and so on). */
export function messagingLimitLabel(code: string | null, ar: boolean): string {
  if (!code) return '—';
  if (code === 'TIER_UNLIMITED') return ar ? 'بلا حد' : 'Unlimited';
  const match = code.match(/^TIER_(\d+)(K?)$/);
  if (!match) return code;
  const customers = Number(match[1]) * (match[2] ? 1000 : 1);
  return ar ? `${count(customers, true)} عميل في اليوم` : `${count(customers, false)} customers a day`;
}

const REJECTED: Record<string, [string, string]> = {
  ABUSIVE_CONTENT: ['Meta found the wording abusive.', 'رأت ميتا أن الصياغة مسيئة.'],
  INCORRECT_CATEGORY: ['The type does not fit the content: try the other type.', 'النوع لا يناسب المحتوى: جرّب النوع الآخر.'],
  INVALID_FORMAT: ['The format breaks Meta\'s rules: check the values, symbols and length.', 'التنسيق يخالف قواعد ميتا: راجع القيم والرموز والطول.'],
  PROMOTIONAL: ['Promotional wording in a service template: choose Marketing.', 'صياغة ترويجية في قالب خدمي: اختر نوع التسويق.'],
  SCAM: ['Meta suspected fraud in the content.', 'اشتبهت ميتا في احتيال بالمحتوى.'],
  TAG_CONTENT_MISMATCH: ['The content does not match the chosen type.', 'المحتوى لا يطابق النوع المختار.'],
};

/** Why Meta rejected a template, in words, keeping Meta's code for support. */
export function rejectionLabel(code: string, ar: boolean): string {
  const words = REJECTED[code];
  return words ? `${ar ? words[1] : words[0]} (${code})` : code;
}
