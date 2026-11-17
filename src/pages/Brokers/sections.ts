/**
 * The Brokers workspace's sections (its tabs). Every entry names its page in PAGE_GRANTS (src/lib/access/pages.ts,
 * brokers_*); scripts/product/check-access.mjs reads the tab list in BrokersWorkspace.tsx the same way.
 */
import { ClipboardCheck, Globe, Percent, Settings2, UserCheck, Users, type LucideIcon } from 'lucide-react';
import type { BrokersView } from '@/pages/Sales/Brokers/BrokersPage';

export interface BrokersSection {
  id: string;
  /** The PAGE_GRANTS page that opens this section. */
  page: string;
  label_ar: string;
  label_en: string;
  icon: LucideIcon;
  /** The part of the broker screen it shows; commissions are their own page. */
  view?: BrokersView;
}

export const BROKERS_SECTIONS: BrokersSection[] = [
  { id: 'directory', page: 'brokers_directory', label_ar: 'الدليل', label_en: 'Directory', icon: Users, view: 'directory' },
  { id: 'registrations', page: 'brokers_registrations', label_ar: 'التسجيلات', label_en: 'Registrations', icon: UserCheck, view: 'registrations' },
  { id: 'requests', page: 'brokers_requests', label_ar: 'الطلبات', label_en: 'Requests', icon: ClipboardCheck, view: 'requests' },
  { id: 'portal', page: 'brokers_portal', label_ar: 'البوابة والتفويض', label_en: 'Portal & mandates', icon: Globe, view: 'portal' },
  { id: 'commissions', page: 'brokers_commissions', label_ar: 'العمولات', label_en: 'Commissions', icon: Percent },
  { id: 'rules', page: 'brokers_rules', label_ar: 'القواعد', label_en: 'Rules', icon: Settings2, view: 'rules' },
];

/** Where the old Sales sections and the broker page's own tab links (?brokers-section=…) now open. */
export function brokersPathFor(salesSection: string, search: string): string {
  if (salesSection === 'commissions') return `/brokers-workspace/commissions${search}`;
  const params = new URLSearchParams(search);
  const part = params.get('brokers-section');
  params.delete('brokers-section');
  const rest = params.toString();
  const known = BROKERS_SECTIONS.find((s) => s.view && s.view === part);
  return `/brokers-workspace/${known ? known.id : 'directory'}${rest ? `?${rest}` : ''}`;
}
