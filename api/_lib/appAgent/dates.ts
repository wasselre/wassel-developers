const MONTHS: Record<'ar' | 'en', string[]> = {
    ar: ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'],
    en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
};

/**
 * A date as customers read it: month and year («نوفمبر 2026», "November 2026"), never 2026-11-01
 * (replay of real chats, 9 Dec 2026, C015 #6). Tools show handover dates this way, so the model quotes them so.
 */
export function monthYear(value: string | null | undefined, lang: string = 'ar'): string | null {
    const m = (value ?? '').match(/^(\d{4})-(\d{2})(?:-\d{2})?/);
    if (!m) return value ?? null;
    const month = Number(m[2]);
    return month >= 1 && month <= 12 ? `${MONTHS[lang === 'en' ? 'en' : 'ar'][month - 1]} ${m[1]}` : value ?? null;
}

/** An ISO date (2026-11-01) written in a customer reply. */
export const ISO_DATE = /\b\d{4}-\d{1,2}-\d{1,2}\b|\b\d{1,2}\/\d{1,2}\/\d{4}\b/;
