import { Scale } from 'lucide-react';
import type { CustomPageDef } from '@/lib/customPages';

/**
 * Legal's rows in the sidebar's page list (src/lib/customPages.ts spreads them) and its
 * header title (src/components/layout/Header.tsx). Ids start `legal` and each has a
 * PAGE_GRANTS entry in src/lib/legal/pageGrants.ts. One visible row; the sections are its tabs.
 */
export type LegalPageId =
  | 'legal_workspace'
  | 'legal_today'
  | 'legal_requests'
  | 'legal_agreements'
  | 'legal_review'
  | 'legal_obligations'
  | 'legal_matters'
  | 'legal_terms'
  | 'legal_settings';

const section = (id: LegalPageId, path: string, ar: string, en: string): CustomPageDef => ({
  id, route: `/legal/${path}`, label_ar: `${ar} — الشؤون القانونية`, label_en: `${en} (Legal)`, icon: Scale, default_access: 'admin', hidden_from_sidebar: true,
});

export const LEGAL_CUSTOM_PAGES: CustomPageDef[] = [
  {
    id: 'legal_workspace',
    route: '/legal',
    label_ar: 'الشؤون القانونية',
    label_en: 'Legal',
    icon: Scale,
    default_access: 'admin',
  },
  section('legal_today', 'today', 'اليوم', 'Today'),
  section('legal_requests', 'requests', 'الطلبات', 'Requests'),
  section('legal_agreements', 'agreements', 'الاتفاقيات', 'Agreements'),
  section('legal_review', 'review', 'قائمة المراجعة', 'Review queue'),
  section('legal_obligations', 'obligations', 'الالتزامات', 'Obligations'),
  section('legal_matters', 'matters', 'القضايا المقيّدة', 'Restricted matters'),
  section('legal_terms', 'terms', 'الشروط القياسية', 'Standard terms'),
  section('legal_settings', 'settings', 'الإعدادات', 'Settings'),
];

/** The title the header shows on every Legal page. */
export const LEGAL_HEADER = { route: '/legal', ar: 'الشؤون القانونية', en: 'Legal' } as const;
