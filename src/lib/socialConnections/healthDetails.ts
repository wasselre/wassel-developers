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

const MISSING = 'Missing scopes:';
/** What each Meta permission lets Wassel do, in plain words; several permissions can share one. */
const ALLOWS: ReadonlyArray<readonly [scopes: readonly string[], arabic: string, english: string]> = [
  [['ads_management', 'pages_manage_ads'], 'إدارة إعلاناتك', 'manage your ads'],
  [['ads_read'], 'قراءة نتائج إعلاناتك', 'read your ads\' results'],
  [['business_management'], 'رؤية حسابات شركتك', 'see your company\'s accounts'],
  [['pages_show_list', 'pages_read_engagement'], 'قراءة صفحاتك على فيسبوك', 'read your Facebook Pages'],
  [['pages_manage_posts'], 'النشر على صفحاتك على فيسبوك', 'post to your Facebook Pages'],
  [['instagram_basic'], 'قراءة حسابك على إنستغرام', 'read your Instagram account'],
  [['instagram_content_publish'], 'النشر على إنستغرام', 'post to Instagram'],
  [['read_insights', 'instagram_manage_insights'], 'قراءة نتائج منشوراتك', 'read your posts\' results'],
];

/** The server stores «Missing scopes: a, b»; people read what is missing in plain words, never a permission's raw name. */
function missingScopesText(detail: string, arabic: boolean): string {
  const missing = detail.slice(MISSING.length).split(',').map(scope => scope.trim()).filter(Boolean);
  const allowed = ALLOWS.filter(([scopes]) => scopes.some(scope => missing.includes(scope)));
  // A name not listed here, or more than three things, reads as one general sentence.
  const known = allowed.length > 0 && allowed.length <= 3 && missing.every(scope => ALLOWS.some(([scopes]) => scopes.includes(scope)));
  if (arabic) return `${known ? `لم تُمنح وصل بعد في ميتا إذن ${allowed.map(([, words]) => words).join('، و')}.` : 'لم تُمنح وصل بعد كل الأذونات التي تحتاجها في ميتا.'} أعد الربط واسمح بذلك. إن بقيت هذه الرسالة فتواصل مع الدعم.`;
  const list = allowed.map(([, , words]) => words);
  const words = list.length > 1 ? `${list.slice(0, -1).join(', ')} or ${list[list.length - 1]}` : list[0];
  return `${known ? `Wassel isn't allowed to ${words} in Meta yet.` : 'Wassel isn\'t allowed everything it needs in Meta yet.'} Reconnect and allow it. If this message stays, contact support.`;
}

export function healthDetailText(detail: string, arabic: boolean): string {
  if (detail.startsWith(MISSING)) return missingScopesText(detail, arabic);
  return arabic ? ARABIC[detail] ?? detail : detail;
}
