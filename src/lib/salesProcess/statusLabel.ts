/** A client status in words: stored in Arabic, read in the person's language. */
const STATUS_EN: Record<string, string> = {
  'غير متجاوب': 'Unresponsive', 'تعذّر التواصل بعد الزيارة': 'Unreachable after the visit', 'لا يوجد رد': 'No answer', 'غير مهتم': 'Not interested',
  'رقم خاطئ': 'Invalid number', 'مكرر': 'Duplicate', 'يريد إيجار': 'Wants rent', 'تم الإفراغ': 'Transferred', 'تم إلغاء الموعد': 'Appointment cancelled', 'يتم البحث': 'Searching',
};
export const statusLabel = (status: string, lang: 'ar' | 'en') => (lang === 'ar' ? status : STATUS_EN[status] ?? status);
