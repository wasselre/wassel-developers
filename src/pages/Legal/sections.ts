/**
 * Legal's sections (its tabs). Every entry names its page in PAGE_GRANTS
 * (src/lib/legal/pageGrants.ts); scripts/product/check-access.mjs reads this list.
 */
import { BookOpenCheck, CalendarCheck, ClipboardList, FileSignature, Inbox, Lock, ScrollText, Settings2, type LucideIcon } from 'lucide-react';

export interface LegalSection {
  id: string;
  /** The PAGE_GRANTS page that opens this section. */
  page: string;
  label_ar: string;
  label_en: string;
  icon: LucideIcon;
}

export const LEGAL_SECTIONS: LegalSection[] = [
  { id: 'today', page: 'legal_today', label_ar: 'اليوم', label_en: 'Today', icon: CalendarCheck },
  { id: 'requests', page: 'legal_requests', label_ar: 'الطلبات', label_en: 'Requests', icon: Inbox },
  { id: 'agreements', page: 'legal_agreements', label_ar: 'الاتفاقيات', label_en: 'Agreements', icon: FileSignature },
  { id: 'review', page: 'legal_review', label_ar: 'قائمة المراجعة', label_en: 'Review queue', icon: ClipboardList },
  { id: 'obligations', page: 'legal_obligations', label_ar: 'الالتزامات', label_en: 'Obligations', icon: BookOpenCheck },
  { id: 'matters', page: 'legal_matters', label_ar: 'القضايا المقيّدة', label_en: 'Restricted matters', icon: Lock },
  { id: 'terms', page: 'legal_terms', label_ar: 'الشروط القياسية', label_en: 'Standard terms', icon: ScrollText },
  { id: 'settings', page: 'legal_settings', label_ar: 'الإعدادات', label_en: 'Settings', icon: Settings2 },
];
