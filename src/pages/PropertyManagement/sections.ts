/**
 * The Property management workspace's places: the eight approved on 2026-12-06 (docs/property-management.md «Places»)
 * and the Dashboard before Today (owner, 8 Dec 2026: "create a new page before today's page, called Dashboard"),
 * each opened by its page in PAGE_GRANTS (src/lib/access/pages.ts). Agreements, Ejar, Papers and Import left the bar:
 * their keys still decide what they held, now on the records and places that own it (places.tsx). A new place, tab or
 * section needs the owner's yes. Kept apart from the screens so checks can read it cheaply.
 */
import { BarChart3, Building2, CalendarCheck, ClipboardList, Landmark, Settings2, Users, Wallet, Wrench, type LucideIcon } from 'lucide-react';

export interface PmSection { key: string; page: string; icon: LucideIcon; ar: string; en: string }
export const PM_SECTIONS: readonly PmSection[] = [
  // Read-only figures and charts (docs/pm-dashboard.md); Today stays the place to act and the workspace's landing page.
  { key: 'dashboard', page: 'pm_dashboard', icon: BarChart3, ar: 'لوحة المؤشرات', en: 'Dashboard' },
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
