import { Landmark } from 'lucide-react';
import type { CustomPageDef } from '@/lib/customPages';

/**
 * Finance's rows in the sidebar's page list (src/lib/customPages.ts spreads them) and its
 * header title (src/components/layout/Header.tsx). Ids start `finance` and each has a
 * PAGE_GRANTS entry in src/lib/finance/pageGrants.ts. The sections are reached inside the
 * workspace, so only the workspace shows in the sidebar.
 */
export type FinancePageId =
  | 'finance'
  | 'finance_today'
  | 'finance_costs'
  | 'finance_bills'
  | 'finance_payments'
  | 'finance_exports'
  | 'finance_payees'
  | 'finance_controls';

export const FINANCE_CUSTOM_PAGES: CustomPageDef[] = [
  {
    id: 'finance',
    route: '/finance',
    label_ar: 'المالية',
    label_en: 'Finance',
    icon: Landmark,
    default_access: 'admin',
  },
  {
    id: 'finance_today',
    route: '/finance/today',
    label_ar: 'اليوم — المالية',
    label_en: 'Today (Finance)',
    icon: Landmark,
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
  {
    id: 'finance_costs',
    route: '/finance/costs',
    label_ar: 'تكاليف المشاريع — المالية',
    label_en: 'Project costs (Finance)',
    icon: Landmark,
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
  {
    id: 'finance_bills',
    route: '/finance/bills',
    label_ar: 'الفواتير — المالية',
    label_en: 'Bills (Finance)',
    icon: Landmark,
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
  {
    id: 'finance_payments',
    route: '/finance/payments',
    label_ar: 'المدفوعات — المالية',
    label_en: 'Payments (Finance)',
    icon: Landmark,
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
  {
    id: 'finance_exports',
    route: '/finance/exports',
    label_ar: 'التصدير والمطابقة — المالية',
    label_en: 'Exports & reconcile (Finance)',
    icon: Landmark,
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
  {
    id: 'finance_payees',
    route: '/finance/payees',
    label_ar: 'المستفيدون — المالية',
    label_en: 'Payees (Finance)',
    icon: Landmark,
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
  {
    id: 'finance_controls',
    route: '/finance/controls',
    label_ar: 'الضوابط — المالية',
    label_en: 'Controls (Finance)',
    icon: Landmark,
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
];

/** The title the header shows on every Finance page. */
export const FINANCE_HEADER = { route: '/finance', ar: 'المالية', en: 'Finance' } as const;
