/**
 * HR's sections (its tabs). Every entry names its page in PAGE_GRANTS
 * (src/lib/hr/pageGrants.ts); scripts/product/check-access.mjs reads this list.
 */
import { BadgeCheck, Briefcase, CalendarCheck, CalendarClock, KeyRound, Settings2, UserRound, Users, Wallet, type LucideIcon } from 'lucide-react';

export interface HrSection {
  id: string;
  /** The PAGE_GRANTS page that opens this section. */
  page: string;
  label_ar: string;
  label_en: string;
  icon: LucideIcon;
}

export const HR_SECTIONS: HrSection[] = [
  { id: 'today', page: 'hr_today', label_ar: 'اليوم', label_en: 'Today', icon: CalendarCheck },
  { id: 'people', page: 'hr_people', label_ar: 'الموظفون', label_en: 'People', icon: Users },
  { id: 'jobs', page: 'hr_jobs', label_ar: 'الوظائف والانضمام', label_en: 'Jobs & joining', icon: Briefcase },
  { id: 'my', page: 'hr_my', label_ar: 'شؤوني', label_en: 'My HR', icon: UserRound },
  { id: 'availability', page: 'hr_availability', label_ar: 'التوفر', label_en: 'Availability', icon: CalendarClock },
  { id: 'time-leave', page: 'hr_time_leave', label_ar: 'الوقت والإجازات', label_en: 'Time & leave', icon: BadgeCheck },
  { id: 'pay', page: 'hr_pay', label_ar: 'مدخلات الرواتب', label_en: 'Pay inputs', icon: Wallet },
  { id: 'access', page: 'hr_access_requests', label_ar: 'طلبات الدخول', label_en: 'Access requests', icon: KeyRound },
  { id: 'settings', page: 'hr_settings', label_ar: 'الإعدادات', label_en: 'Settings', icon: Settings2 },
];
