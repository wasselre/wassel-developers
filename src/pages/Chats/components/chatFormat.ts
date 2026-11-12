/**
 * Times and sizes in the WhatsApp inbox, on the design standard: Riyadh calendar days (C4), Latin digits (B6.1),
 * dates as «الاثنين 16 نوفمبر · 4:30 م» (B6.3), the current year left out (B6.4) and relative words for the last
 * two days (B6.8). Saved values are never changed here; these only draw them.
 */
import { addDays, formatDate, formatFull, formatTime, toDateValue, toTimeValue } from '@/components/ui/standard/dates';
import type { StandardLanguage } from '@/components/ui/standard/language';

function valid(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** The Riyadh calendar day of a moment, as YYYY-MM-DD. */
export function riyadhDay(iso: string | Date): string {
  return toDateValue(typeof iso === 'string' ? new Date(iso) : iso);
}

/** «4:30 م» in Riyadh time. */
export function clockTime(iso: string | null | undefined, language: StandardLanguage): string {
  const date = valid(iso);
  return date ? formatTime(toTimeValue(date), language) : '';
}

/** A Riyadh day as a thread separator: «اليوم», «أمس», else «الاثنين 16 نوفمبر» (with the year when not this one). */
export function dayLabel(day: string, language: StandardLanguage, now = new Date()): string {
  const today = toDateValue(now);
  if (day === today) return language === 'ar' ? 'اليوم' : 'Today';
  if (day === addDays(today, -1)) return language === 'ar' ? 'أمس' : 'Yesterday';
  return formatDate(day, now, language);
}

/** A conversation row's time: the clock today, «أمس» yesterday, else the day and month. */
export function listTime(iso: string | null | undefined, language: StandardLanguage, now = new Date()): string {
  const date = valid(iso);
  if (!date) return '';
  const day = toDateValue(date);
  const today = toDateValue(now);
  if (day === today) return clockTime(iso, language);
  if (day === addDays(today, -1)) return language === 'ar' ? 'أمس' : 'Yesterday';
  // «16 نوفمبر» without the weekday: the row is narrow.
  return formatDate(day, now, language).replace(/^\S+\s/, '');
}

/** «اليوم 4:30 م», «أمس 9:12 م», else «الاثنين 16 نوفمبر · 4:30 م» (B6.8). */
export function whenText(iso: string | null | undefined, language: StandardLanguage, now = new Date()): string {
  const date = valid(iso);
  if (!date) return '';
  const day = toDateValue(date);
  const today = toDateValue(now);
  if (day === today) return `${language === 'ar' ? 'اليوم' : 'Today'} ${clockTime(iso, language)}`;
  if (day === addDays(today, -1)) return `${language === 'ar' ? 'أمس' : 'Yesterday'} ${clockTime(iso, language)}`;
  return formatFull(date, now, language);
}

/** A file size in Latin digits: «5.2 MB». */
export function fileSize(bytes: number | null | undefined, language: StandardLanguage): string {
  if (bytes == null) return '';
  const ar = language === 'ar';
  if (bytes < 1024) return `${bytes} ${ar ? 'ب' : 'B'}`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} ${ar ? 'ك.ب' : 'KB'}`;
  return `${(bytes / 1024 / 1024).toFixed(1)} ${ar ? 'م.ب' : 'MB'}`;
}
