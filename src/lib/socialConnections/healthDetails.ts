/**
 * Health details the server writes in English and the connections page shows in the reader's language.
 * Keep the English text identical on both sides: the page matches on it.
 */
export const HEALTH_DETAIL_AD_ACCOUNTS_UNREADABLE = 'Ad accounts could not be read. Reconnect to list them again.';

const ARABIC: Record<string, string> = {
  [HEALTH_DETAIL_AD_ACCOUNTS_UNREADABLE]: 'تعذر قراءة حسابات الإعلانات من Meta. أعد ربط Meta لعرضها من جديد.',
};

export function healthDetailText(detail: string, arabic: boolean): string {
  if (!arabic) return detail;
  if (ARABIC[detail]) return ARABIC[detail]!;
  if (detail.startsWith('Missing scopes:')) return 'لم تُمنح كل الصلاحيات المطلوبة في Meta. أعد الربط واسمح بها كلها.';
  return detail;
}
