import { ShoppingCart } from 'lucide-react';
import type { CustomPageDef } from '@/lib/customPages';

/**
 * Procurement's rows in the sidebar's page list (src/lib/customPages.ts spreads them) and its
 * header title (src/components/layout/Header.tsx). Ids start `procurement` and each has a
 * PAGE_GRANTS entry in src/lib/procurement/pageGrants.ts. One row shows in the sidebar; the
 * sections are its tabs (src/pages/Procurement/sections.ts) and keep their own page ids.
 */
export type ProcurementPageId =
  | 'procurement'
  | 'procurement_today'
  | 'procurement_requests'
  | 'procurement_packages'
  | 'procurement_orders'
  | 'procurement_suppliers'
  | 'procurement_approvals'
  | 'procurement_settings';

export const PROCUREMENT_CUSTOM_PAGES: CustomPageDef[] = [
  {
    id: 'procurement',
    route: '/procurement',
    label_ar: 'المشتريات',
    label_en: 'Procurement',
    icon: ShoppingCart,
    default_access: 'admin',
  },
  {
    id: 'procurement_today',
    route: '/procurement/today',
    label_ar: 'اليوم — المشتريات',
    label_en: 'Today (Procurement)',
    icon: ShoppingCart,
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
  {
    id: 'procurement_requests',
    route: '/procurement/requests',
    label_ar: 'الطلبات — المشتريات',
    label_en: 'Requests (Procurement)',
    icon: ShoppingCart,
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
  {
    id: 'procurement_packages',
    route: '/procurement/packages',
    label_ar: 'الحزم والعروض — المشتريات',
    label_en: 'Packages & quotes (Procurement)',
    icon: ShoppingCart,
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
  {
    id: 'procurement_orders',
    route: '/procurement/orders',
    label_ar: 'الأوامر والاستلام — المشتريات',
    label_en: 'Orders & deliveries (Procurement)',
    icon: ShoppingCart,
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
  {
    id: 'procurement_suppliers',
    route: '/procurement/suppliers',
    label_ar: 'الموردون — المشتريات',
    label_en: 'Suppliers (Procurement)',
    icon: ShoppingCart,
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
  {
    id: 'procurement_approvals',
    route: '/procurement/approvals',
    label_ar: 'الاعتمادات — المشتريات',
    label_en: 'Approvals (Procurement)',
    icon: ShoppingCart,
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
  {
    id: 'procurement_settings',
    route: '/procurement/settings',
    label_ar: 'الإعدادات — المشتريات',
    label_en: 'Settings (Procurement)',
    icon: ShoppingCart,
    default_access: 'admin',
    hidden_from_sidebar: true,
  },
];

/** The title the header shows on every Procurement page. */
export const PROCUREMENT_HEADER = { route: '/procurement', ar: 'المشتريات', en: 'Procurement' } as const;
