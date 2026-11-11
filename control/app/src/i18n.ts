// Arabic-first translations and locale formatting shared by every control app page.
import { createContext, createElement, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type Language = 'ar' | 'en';

const en = {
  operations: 'Operations',
  fleetTitle: 'Fleet',
  companies: 'companies',
  needAttention: 'need attention',
  urgentAlerts: 'open urgent alerts',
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
  noOpenAlerts: 'No open alerts',
  urgent: 'Urgent',
  today: 'Today',
  weekly: 'Weekly',
  releaseSucceeded: 'Succeeded',
  releaseFailed: 'Failed',
  releaseRunning: 'In progress',
  releasePaused: 'Paused',
  releaseStopped: 'Stopped',
  releaseUnknown: 'Result unavailable',
  backupOk: 'OK',
  backupFailed: 'Failed',
  backupPending: 'Result pending',
  loading: 'Loading the fleet…',
  noCompanies: 'No companies yet',
  noCompaniesHint: 'Registered companies and their operating state will appear here.',
  loadError: 'Could not load the fleet. Try again.',
  retry: 'Try again',
  refresh: 'Refresh the fleet',
  noAccess: 'You do not have access to the fleet view',
  noAccessHint: 'Ask a fleet administrator to grant you access.',
  signInTitle: 'Operator sign-in',
  signInHint: 'Use your operator email to receive a one-time sign-in code.',
  email: 'Email address',
  sendCode: 'Send sign-in code',
  sendingCode: 'Sending the code…',
  codeSent: 'A sign-in code was sent. Enter it below.',
  codeLabel: 'Sign-in code',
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
  companies: 'شركات',
  needAttention: 'تحتاج إلى انتباه',
  urgentAlerts: 'تنبيهات عاجلة مفتوحة',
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
  down: 'متوقفة',
  suspended: 'موقوفة',
  offboarding: 'جارٍ إنهاء الاشتراك',
  noOpenAlerts: 'لا توجد تنبيهات مفتوحة',
  urgent: 'عاجل',
  today: 'اليوم',
  weekly: 'هذا الأسبوع',
  releaseSucceeded: 'نجح',
  releaseFailed: 'فشل',
  releaseRunning: 'جارٍ التنفيذ',
  releasePaused: 'متوقف مؤقتاً',
  releaseStopped: 'متوقف',
  releaseUnknown: 'النتيجة غير متاحة',
  backupOk: 'ناجحة',
  backupFailed: 'فاشلة',
  backupPending: 'النتيجة معلقة',
  loading: 'جارٍ تحميل أسطول الشركات…',
  noCompanies: 'لا توجد شركات بعد',
  noCompaniesHint: 'ستظهر هنا الشركات المسجلة وحالتها التشغيلية.',
  loadError: 'تعذّر تحميل أسطول الشركات. حاول مرة أخرى.',
  retry: 'إعادة المحاولة',
  refresh: 'تحديث أسطول الشركات',
  noAccess: 'ليس لديك صلاحية لعرض أسطول الشركات',
  noAccessHint: 'اطلب من مسؤول الأسطول منحك الوصول.',
  signInTitle: 'تسجيل دخول المشغّل',
  signInHint: 'استخدم بريد المشغّل لاستلام رمز دخول يستخدم لمرة واحدة.',
  email: 'البريد الإلكتروني',
  sendCode: 'إرسال رمز الدخول',
  sendingCode: 'جارٍ إرسال الرمز…',
  codeSent: 'أُرسل رمز الدخول. أدخله أدناه.',
  codeLabel: 'رمز الدخول',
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

export function formatFleetDate(value: string, language: Language, now = new Date()): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const formatter = new Intl.DateTimeFormat(localeFor(language), {
    timeZone: 'Asia/Riyadh',
    calendar: 'gregory',
    numberingSystem: 'latn',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
  const parts = formatter.formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? '';
  const currentYear = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Riyadh', year: 'numeric' }).format(now);
  const year = part('year');
  const yearText = year === currentYear ? '' : ` ${year}`;
  return `${part('weekday')} ${part('day')} ${part('month')}${yearText} · ${part('hour')}:${part('minute')} ${part('dayPeriod')}`;
}

function localeFor(language: Language): string {
  return language === 'ar' ? 'ar-SA-u-ca-gregory-nu-latn' : 'en-US-u-ca-gregory-nu-latn';
}
