/**
 * Health details the server writes in English and the connections page shows in the reader's language.
 * Keep the English text identical on both sides: the page matches on it.
 */
export const HEALTH_DETAIL_AD_ACCOUNTS_UNREADABLE = 'Ad accounts could not be read. Reconnect to list them again.';

/** B13: Google or X refused the stored refresh token (invalid_grant), so the login must be made again. */
export const HEALTH_DETAIL_CONSENT_EXPIRED = 'Consent was revoked or has expired. Reconnect to keep using this account.';
/** B13: the platform renewed the token but Wassel could not save it twice; the old refresh token may be spent. */
export const HEALTH_DETAIL_RENEWAL_NOT_SAVED = 'The renewed access could not be saved. Reconnect to keep using this account.';
/** B13: written by app_google_ads_login_customers_replace (20261112301600) for a customer the login stopped listing. */
export const HEALTH_DETAIL_GOOGLE_NOT_LISTED = 'This Google login no longer opens this account. Reconnect with a login that can.';
export const HEALTH_DETAIL_GOOGLE_READD = 'Comes back at the next Google sign-in.';
export const HEALTH_DETAIL_GOOGLE_READD_NOT_LISTED = 'This Google login does not open this account. Sign in with a Google login that can.';

const ARABIC: Record<string, string> = {
  [HEALTH_DETAIL_AD_ACCOUNTS_UNREADABLE]: 'تعذر قراءة حسابات الإعلانات من Meta. أعد ربط Meta لعرضها من جديد.',
  [HEALTH_DETAIL_CONSENT_EXPIRED]: 'سُحبت الموافقة على الوصول أو انتهت صلاحيتها. أعد ربط الحساب لمتابعة استخدامه.',
  [HEALTH_DETAIL_RENEWAL_NOT_SAVED]: 'تعذر حفظ الوصول المجدَّد. أعد ربط الحساب لمتابعة استخدامه.',
  [HEALTH_DETAIL_GOOGLE_NOT_LISTED]: 'لم يعد تسجيل الدخول هذا في Google يفتح هذا الحساب. أعد الربط بتسجيل دخول يملك الوصول إليه.',
  [HEALTH_DETAIL_GOOGLE_READD]: 'يعود عند تسجيل الدخول التالي إلى Google.',
  [HEALTH_DETAIL_GOOGLE_READD_NOT_LISTED]: 'تسجيل الدخول هذا إلى Google لا يفتح هذا الحساب. سجّل الدخول بحساب Google يفتحه.',
};

export function healthDetailText(detail: string, arabic: boolean): string {
  if (!arabic) return detail;
  if (ARABIC[detail]) return ARABIC[detail]!;
  if (detail.startsWith('Missing scopes:')) return 'لم تُمنح كل الصلاحيات المطلوبة في Meta. أعد الربط واسمح بها كلها.';
  return detail;
}
