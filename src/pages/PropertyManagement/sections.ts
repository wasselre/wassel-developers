/**
 * The Property management workspace's eight places (owner decision 2026-12-06; docs/property-management.md «Places»),
 * each opened by its page in PAGE_GRANTS (src/lib/access/pages.ts). Agreements, Ejar, Papers and Import left the bar:
 * their keys still decide what they held, now on the records and places that own it (places.tsx). A new place, tab or
 * section needs the owner's yes. Kept apart from the screens so checks can read it cheaply.
 */
import { Building2, CalendarCheck, ClipboardList, Landmark, Settings2, Users, Wallet, Wrench, type LucideIcon } from 'lucide-react';

export interface PmSection { key: string; page: string; icon: LucideIcon; ar: string; en: string }
export const PM_SECTIONS: readonly PmSection[] = [
  { key: 'today', page: 'pm_today', icon: CalendarCheck, ar: 'اليوم', en: 'Today' },
  { key: 'properties', page: 'pm_properties', icon: Building2, ar: 'الأملاك', en: 'Properties' },
  { key: 'people', page: 'pm_people', icon: Users, ar: 'الأشخاص', en: 'People' },
  { key: 'leasing', page: 'pm_leasing', icon: ClipboardList, ar: 'التأجير والعقود', en: 'Leasing' },
  { key: 'rent', page: 'pm_rent', icon: Wallet, ar: 'التحصيل', en: 'Collections' },
  // Property management's own ledger, named apart from the Finance workspace (UI-6).
  { key: 'finance', page: 'pm_finance', icon: Landmark, ar: 'مالية الأملاك', en: 'Property finance' },
  { key: 'maintenance', page: 'pm_maintenance', icon: Wrench, ar: 'الصيانة', en: 'Maintenance' },
  // Shows to anyone holding one of its cards' keys (useSettingsPlace in places.tsx); `page` is its own grant.
  { key: 'settings', page: 'pm_settings', icon: Settings2, ar: 'الإعدادات', en: 'Settings' },
];
