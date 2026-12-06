/** Words and fixed lists of the contract request (طلب التعاقد) shared by its form, record and contract. */
export type W = [string, string];

export const UNIT_STATE: Record<string, W> = { leased: ['مؤجرة', 'Leased'], vacant_ready: ['شاغرة جاهزة', 'Vacant and ready'], needs_preparation: ['تحتاج تجهيز', 'Needs preparation'] };
export const ID_TYPE: Record<string, W> = { national_id: ['هوية وطنية', 'National ID'], iqama: ['إقامة', 'Iqama'], passport: ['جواز سفر', 'Passport'], commercial_registration: ['سجل تجاري', 'Commercial registration'], other: ['أخرى', 'Other'] };
export const OWNER_KIND: Record<string, W> = { person: ['شخص', 'Person'], organisation: ['جهة', 'Organisation'] };

/** Unit types offered first; another type is added from inside the list and saved as typed. */
export const UNIT_TYPES: W[] = [
  ['شقة', 'Apartment'], ['فيلا', 'Villa'], ['دور', 'Floor'], ['دوبلكس', 'Duplex'], ['تاون هاوس', 'Townhouse'], ['استوديو', 'Studio'],
  ['مكتب', 'Office'], ['محل', 'Shop'], ['معرض', 'Showroom'], ['مستودع', 'Warehouse'], ['أرض', 'Land'], ['غرفة', 'Room'],
];

/** Shared facilities offered first (common_areas keep {key,label_ar,label_en}); the company's own and new ones join them. */
export const FACILITIES: Array<{ key: string; label_ar: string; label_en: string }> = [
  { key: 'gym', label_ar: 'نادي رياضي', label_en: 'Gym' }, { key: 'pool', label_ar: 'مسبح', label_en: 'Pool' },
  { key: 'corridors', label_ar: 'الممرات', label_en: 'Corridors' }, { key: 'parking', label_ar: 'المواقف', label_en: 'Parking' },
  { key: 'elevators', label_ar: 'المصاعد', label_en: 'Elevators' }, { key: 'lobby', label_ar: 'الردهة', label_en: 'Lobby' },
  { key: 'garden', label_ar: 'الحديقة', label_en: 'Garden' }, { key: 'roof', label_ar: 'السطح', label_en: 'Roof' },
  { key: 'playground', label_ar: 'ملعب أطفال', label_en: 'Playground' }, { key: 'prayer_room', label_ar: 'مصلى', label_en: 'Prayer room' },
  { key: 'guard_room', label_ar: 'غرفة الحراسة', label_en: 'Guard room' }, { key: 'storage', label_ar: 'المستودع', label_en: 'Storage' },
];

/** How long the agreement runs (owner decision 6 Dec 2026: lengths, not day shortcuts, for the end). */
export type Duration = '6m' | '12m' | '24m' | 'custom' | 'open';
export const DURATIONS: Array<{ value: Duration; months?: number; label: W }> = [
  { value: '6m', months: 6, label: ['6 أشهر', '6 months'] }, { value: '12m', months: 12, label: ['سنة', '1 year'] },
  { value: '24m', months: 24, label: ['سنتان', '2 years'] }, { value: 'custom', label: ['تاريخ آخر', 'Other end date'] },
  { value: 'open', label: ['بلا تاريخ انتهاء', 'No end date'] },
];

/** The last day of an agreement that starts on `start` (YYYY-MM-DD) and runs `months`: a year from 6 Dec ends on 5 Dec. */
export function endAfter(start: string, months: number): string {
  const [y, m, d] = start.split('-').map(Number);
  if (!y || !m || !d) return '';
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  target.setUTCDate(target.getUTCDate() - 1);
  return target.toISOString().slice(0, 10);
}

/** The length a saved pair of dates matches, so an edit shows «1 year» rather than a bare date. */
export function durationOf(start: string, end: string): Duration {
  if (!end) return start ? 'open' : '12m';
  for (const option of DURATIONS) if (option.months && start && endAfter(start, option.months) === end) return option.value;
  return 'custom';
}

/** One name box: Arabic letters go to the Arabic name, anything else to the English one. */
export const hasArabic = (value: string) => /[؀-ۿ]/.test(value);
