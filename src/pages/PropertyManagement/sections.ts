/**
 * The Property management workspace's sections, each opened by its page in PAGE_GRANTS
 * (src/lib/access/pages.ts). Kept apart from the screens so checks can read it cheaply.
 */
import { Building2, CalendarCheck, ClipboardList, FileSignature, FileUp, Files, Landmark, ScrollText, Settings2, Users, Wallet, Wrench, type LucideIcon } from 'lucide-react';

export interface PmSection { key: string; page: string; icon: LucideIcon; ar: string; en: string }
export const PM_SECTIONS: readonly PmSection[] = [
  { key: 'today', page: 'pm_today', icon: CalendarCheck, ar: 'اليوم', en: 'Today' },
  { key: 'properties', page: 'pm_properties', icon: Building2, ar: 'الأملاك', en: 'Properties' },
  { key: 'people', page: 'pm_people', icon: Users, ar: 'الأشخاص', en: 'People' },
  { key: 'agreements', page: 'pm_agreements', icon: FileSignature, ar: 'اتفاقيات الإدارة', en: 'Agreements' },
  { key: 'leasing', page: 'pm_leasing', icon: ClipboardList, ar: 'التأجير والعقود', en: 'Leasing' },
  { key: 'rent', page: 'pm_rent', icon: Wallet, ar: 'التحصيل', en: 'Rent' },
  // Property management's own ledger, named apart from the Finance workspace (UI-6).
  { key: 'finance', page: 'pm_finance', icon: Landmark, ar: 'مالية الأملاك', en: 'Property finance' },
  { key: 'maintenance', page: 'pm_maintenance', icon: Wrench, ar: 'الصيانة', en: 'Maintenance' },
  { key: 'ejar', page: 'pm_ejar', icon: ScrollText, ar: 'إيجار', en: 'Ejar' },
  { key: 'papers', page: 'pm_papers', icon: Files, ar: 'الأوراق', en: 'Papers' },
  { key: 'imports', page: 'pm_imports', icon: FileUp, ar: 'الاستيراد', en: 'Import' },
  { key: 'settings', page: 'pm_settings', icon: Settings2, ar: 'الإعدادات', en: 'Settings' },
];
