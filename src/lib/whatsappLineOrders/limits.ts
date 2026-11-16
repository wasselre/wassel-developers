/**
 * One set of names for the Wassel-line limits, the same words in the client's app and in Wassel HQ
 * (control/app/src/hqI18n.ts `cap.*` repeats them word for word).
 */
export const LIMIT_TEXT = {
  new_contact_daily_cap: { ar: 'محادثات جديدة يبدؤها المساعد في اليوم', en: 'New chats the assistant starts a day' },
  gentle_period_days: { ar: 'فترة التمهّل بعد التشغيل (أيام)', en: 'Gentle period after going live (days)' },
  gentle_new_contact_daily_cap: { ar: 'محادثات جديدة يبدؤها المساعد يومياً في فترة التمهّل', en: 'New chats the assistant starts a day in the gentle period' },
  project_sends_per_hour: { ar: 'المشاريع المرسلة في الساعة', en: 'Projects sent an hour' },
  included_proxy_gb: { ar: 'البيانات المشمولة شهرياً (جيجابايت)', en: 'Data included a month (GB)' },
  grace_days: { ar: 'أيام يستمر فيها الإرسال الآلي بعد تأخر سداد المحفظة', en: 'Days automated sending continues while the wallet is owed' },
} as const;

/** When a Wassel person calls (the HQ default support hours). */
export const WORKING_HOURS = {
  ar: 'خلال ساعات العمل (الأحد إلى الخميس، من 8 صباحاً إلى 6 مساءً بتوقيت الرياض)',
  en: 'during working hours (Sunday to Thursday, 8 am to 6 pm Riyadh time)',
} as const;
