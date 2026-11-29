// Arabic-first translations, plural rules, and Riyadh time formatting shared by control app pages.
import { createContext, createElement, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type Language = 'ar' | 'en';

const en = {
  operations: 'Operations',
  fleetTitle: 'Fleet',
  switchLanguage: 'العربية',
  sampleBanner: 'Sample data — the control project is not connected',
  company: 'Company',
  state: 'State',
  openAlerts: 'Open alerts',
  lastRelease: 'Last release',
  lastBackup: 'Last backup',
  monthCost: "This month's cost (USD)",
  running: 'Running',
  needsAttention: 'Needs attention',
  down: 'Down',
  suspended: 'Suspended',
  offboarding: 'Offboarding',
  noOpenAlerts: 'None',
  worstPrefix: 'worst',
  alertUrgent: 'urgent',
  alertToday: 'needs action today',
  alertWeekly: 'needs action this week',
  alertUnknown: 'not reported',
  releaseSucceeded: 'Succeeded',
  releaseFailed: 'Failed',
  releaseRunning: 'In progress',
  releasePaused: 'Paused',
  releaseStopped: 'Cancelled',
  releaseUnknown: 'Result unavailable',
  backupOk: 'OK',
  backupFailed: 'Failed',
  backupPending: 'Result pending',
  loading: 'Loading the fleet…',
  noCompanies: 'No companies yet',
  noCompaniesHint: 'Registered companies and their operating state will appear here.',
  loadError: 'We could not read the fleet data: the control project connection failed. Nothing changed.',
  retry: 'Try again',
  refresh: 'Refresh the fleet',
  lastUpdated: 'Last updated',
  noAccess: 'You do not have access to the fleet view',
  noAccessHint: 'Ask a fleet administrator to grant you this permission.',
  requiredPermission: 'Required permission',
  fleetViewPermission: 'See the fleet',
  justNow: 'Just now',
  yesterday: 'Yesterday',
  signInTitle: 'Sign in',
  hqTagline: 'Head office',
  signInFooter: 'Need access? Ask whoever manages HQ users to add you.',
  signInHint: 'Sign in with your email and password.',
  codeHint: 'We will email you a one-time sign-in code. After signing in, set a password under “My password”.',
  password: 'Password',
  signIn: 'Sign in',
  signingIn: 'Signing in…',
  passwordError: 'The email or password is not right. Try again, or send yourself a sign-in code.',
  useCodeInstead: 'Send me a sign-in code instead',
  tooManyTries: 'Too many sign-in tries. Wait a few minutes, then try again.',
  usePasswordInstead: 'Sign in with a password instead',
  email: 'Email address',
  sendCode: 'Send sign-in code',
  sendingCode: 'Sending the code…',
  codeSent: 'A sign-in code was sent. Enter it below.',
  codeLabel: 'Sign-in code',
  codeFormat: 'Type the 6 to 10 digits from the email.',
  verifyCode: 'Sign in to the control app',
  verifying: 'Signing in…',
  resendCode: 'Send a new code',
  signInError: 'Could not sign in. Check the details and try again.',
  signOut: 'Sign out',
  checkingSignIn: 'Checking sign-in…',
  authUnavailable: 'The control connection is unavailable. Check its configuration and try again.',
} as const;

export type MessageKey = keyof typeof en;

const ar: Record<MessageKey, string> = {
  operations: 'العمليات',
  fleetTitle: 'أسطول الشركات',
  switchLanguage: 'English',
  sampleBanner: 'بيانات تجريبية — مشروع التحكم غير متصل',
  company: 'الشركة',
  state: 'الحالة',
  openAlerts: 'التنبيهات المفتوحة',
  lastRelease: 'آخر إصدار',
  lastBackup: 'آخر نسخة احتياطية',
  monthCost: 'تكلفة هذا الشهر (USD)',
  running: 'تعمل',
  needsAttention: 'تحتاج إلى انتباه',
  down: 'لا تعمل',
  suspended: 'معلّقة',
  offboarding: 'قيد الإنهاء',
  noOpenAlerts: 'لا توجد',
  worstPrefix: 'أهمها',
  alertUrgent: 'عاجل',
  alertToday: 'خلال اليوم',
  alertWeekly: 'خلال الأسبوع',
  alertUnknown: 'غير محدد',
  releaseSucceeded: 'نجح',
  releaseFailed: 'فشل',
  releaseRunning: 'جارٍ التنفيذ',
  releasePaused: 'موقوف مؤقتاً',
  releaseStopped: 'أُلغي',
  releaseUnknown: 'النتيجة غير متاحة',
  backupOk: 'ناجحة',
  backupFailed: 'فاشلة',
  backupPending: 'النتيجة معلقة',
  loading: 'جارٍ تحميل أسطول الشركات…',
  noCompanies: 'لا توجد شركات بعد',
  noCompaniesHint: 'ستظهر هنا الشركات المسجلة وحالتها التشغيلية.',
  loadError: 'لم نتمكن من قراءة بيانات الأسطول: الاتصال بمشروع التحكم لم ينجح. لم يتغيّر شيء.',
  retry: 'إعادة المحاولة',
  refresh: 'تحديث أسطول الشركات',
  lastUpdated: 'آخر تحديث',
  noAccess: 'ليس لديك صلاحية لعرض أسطول الشركات',
  noAccessHint: 'اطلب من مسؤول الأسطول منحك هذه الصلاحية.',
  requiredPermission: 'الصلاحية المطلوبة',
  fleetViewPermission: 'صلاحية عرض أسطول الشركات',
  justNow: 'الآن',
  yesterday: 'أمس',
  signInTitle: 'تسجيل الدخول',
  hqTagline: 'المقر الرئيسي',
  signInFooter: 'تحتاج إلى دخول؟ اطلب من مسؤول مستخدمي المقر إضافتك.',
  signInHint: 'ادخل ببريدك الإلكتروني وكلمة المرور.',
  codeHint: 'سنرسل إلى بريدك رمز دخول لمرة واحدة. بعد الدخول، اختر كلمة مرور من «كلمة مروري».',
  password: 'كلمة المرور',
  signIn: 'تسجيل الدخول',
  signingIn: 'جارٍ تسجيل الدخول…',
  passwordError: 'البريد أو كلمة المرور غير صحيحة. حاول مرة أخرى، أو أرسل لنفسك رمز دخول.',
  useCodeInstead: 'أرسل لي رمز دخول بدلاً من ذلك',
  tooManyTries: 'محاولات دخول كثيرة. انتظر بضع دقائق ثم حاول مرة أخرى.',
  usePasswordInstead: 'الدخول بكلمة المرور بدلاً من ذلك',
  email: 'البريد الإلكتروني',
  sendCode: 'إرسال رمز الدخول',
  sendingCode: 'جارٍ إرسال الرمز…',
  codeSent: 'أُرسل رمز الدخول. أدخله أدناه.',
  codeLabel: 'رمز الدخول',
  codeFormat: 'اكتب الأرقام الستة إلى العشرة التي وصلت في البريد.',
  verifyCode: 'تسجيل الدخول إلى تطبيق التحكم',
  verifying: 'جارٍ تسجيل الدخول…',
  resendCode: 'إرسال رمز جديد',
  signInError: 'تعذّر تسجيل الدخول. تحقق من البيانات وحاول مرة أخرى.',
  signOut: 'تسجيل الخروج',
  checkingSignIn: 'جارٍ التحقق من تسجيل الدخول…',
  authUnavailable: 'اتصال التحكم غير متاح. تحقق من إعداداته وحاول مرة أخرى.',
};

const messages: Record<Language, Record<MessageKey, string>> = { ar, en };

type LanguageContextValue = {
  language: Language;
  setLanguage: (language: Language) => void;
  t: (key: MessageKey) => string;
};

const LanguageContext = createContext<LanguageContextValue | null>(null);

export function ControlI18nProvider({ children, initialLanguage = 'ar' }: { children: ReactNode; initialLanguage?: Language }) {
  const [language, setLanguage] = useState<Language>(initialLanguage);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.lang = language;
    document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr';
  }, [language]);

  const value = useMemo<LanguageContextValue>(() => ({
    language,
    setLanguage,
    t: (key) => messages[language][key],
  }), [language]);

  return createElement(LanguageContext.Provider, { value }, children);
}

export function useControlI18n(): LanguageContextValue {
  const value = useContext(LanguageContext);
  if (!value) throw new Error('ControlI18nProvider is required');
  return value;
}

export function formatNumber(value: number, language: Language): string {
  return new Intl.NumberFormat(localeFor(language), { maximumFractionDigits: 0, numberingSystem: 'latn' }).format(value);
}

export function formatUsd(value: number, language: Language): string {
  return new Intl.NumberFormat(localeFor(language), {
    style: 'currency',
    currency: 'USD',
    currencyDisplay: 'code',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    numberingSystem: 'latn',
  }).format(value);
}

export type SummaryKind = 'companies' | 'attention' | 'urgentAlerts';
type PluralCategory = ReturnType<Intl.PluralRules['select']>;
type PluralForms = Record<PluralCategory, string>;

const arabicSummary: Record<SummaryKind, PluralForms> = {
  companies: { zero: 'شركات', one: 'شركة', two: 'شركتان', few: 'شركات', many: 'شركة', other: 'شركة' },
  attention: { zero: 'تحتاج إلى انتباه', one: 'تحتاج إلى انتباه', two: 'تحتاجان إلى انتباه', few: 'تحتاج إلى انتباه', many: 'تحتاج إلى انتباه', other: 'تحتاج إلى انتباه' },
  urgentAlerts: { zero: 'تنبيهات عاجلة مفتوحة', one: 'تنبيه عاجل مفتوح', two: 'تنبيهان عاجلان مفتوحان', few: 'تنبيهات عاجلة مفتوحة', many: 'تنبيهًا عاجلاً مفتوحًا', other: 'تنبيه عاجل مفتوح' },
};

const englishSummary: Record<SummaryKind, PluralForms> = {
  companies: englishForms('company', 'companies'),
  attention: englishForms('needs attention', 'need attention'),
  urgentAlerts: englishForms('open urgent alert', 'open urgent alerts'),
};

export function formatSummaryLabel(kind: SummaryKind, count: number, language: Language): string {
  const category = new Intl.PluralRules(localeFor(language)).select(count);
  return (language === 'ar' ? arabicSummary : englishSummary)[kind][category];
}

export function formatFleetDate(value: string, language: Language, now = new Date()): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const elapsed = now.getTime() - date.getTime();
  if (elapsed >= 0) {
    const days = riyadhDayNumber(now) - riyadhDayNumber(date);
    if (days === 0) {
      if (elapsed < 60_000) return messages[language].justNow;
      const relative = new Intl.RelativeTimeFormat(localeFor(language), { numeric: 'always' });
      if (elapsed < 3_600_000) return relative.format(-Math.floor(elapsed / 60_000), 'minute');
      return relative.format(-Math.floor(elapsed / 3_600_000), 'hour');
    }
    if (days === 1) return `${messages[language].yesterday} ${formatTime(date, language)}`;
  }
  return formatFullDate(date, language, now);
}

function formatFullDate(date: Date, language: Language, now: Date): string {
  const parts = dateParts(date, language, true);
  const currentYear = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Riyadh', year: 'numeric' }).format(now);
  const year = part(parts, 'year');
  const yearText = year === currentYear ? '' : ` ${year}`;
  return `${part(parts, 'weekday')} ${part(parts, 'day')} ${part(parts, 'month')}${yearText} · ${part(parts, 'hour')}:${part(parts, 'minute')} ${part(parts, 'dayPeriod')}`;
}

export function formatFleetTime(value: string | Date, language: Language): string {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : formatTime(date, language);
}

function formatTime(date: Date, language: Language): string {
  const parts = dateParts(date, language, false);
  return `${part(parts, 'hour')}:${part(parts, 'minute')} ${part(parts, 'dayPeriod')}`;
}

function dateParts(date: Date, language: Language, fullDate: boolean): Intl.DateTimeFormatPart[] {
  return new Intl.DateTimeFormat(localeFor(language), {
    timeZone: 'Asia/Riyadh',
    calendar: 'gregory',
    numberingSystem: 'latn',
    ...(fullDate ? { weekday: 'long' as const, day: 'numeric' as const, month: 'long' as const, year: 'numeric' as const } : {}),
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).formatToParts(date);
}

function part(parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes): string {
  return parts.find((item) => item.type === type)?.value ?? '';
}

function riyadhDayNumber(date: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  return Date.UTC(Number(part(parts, 'year')), Number(part(parts, 'month')) - 1, Number(part(parts, 'day'))) / 86_400_000;
}

function localeFor(language: Language): string {
  return language === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-US-u-ca-gregory-nu-latn';
}

function englishForms(one: string, other: string): PluralForms {
  return { zero: other, one, two: other, few: other, many: other, other };
}
