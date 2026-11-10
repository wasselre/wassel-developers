/**
 * Procurement's sections (its tabs). Every entry names its page in PAGE_GRANTS
 * (src/lib/procurement/pageGrants.ts); scripts/product/check-access.mjs reads this list.
 */
import { CalendarCheck, ClipboardList, Layers, PackageCheck, Settings2, ShieldCheck, Store, type LucideIcon } from 'lucide-react';

export interface ProcurementSection {
  id: string;
  /** The PAGE_GRANTS page that opens this section. */
  page: string;
  label_ar: string;
  label_en: string;
  icon: LucideIcon;
}

export const PROCUREMENT_SECTIONS: ProcurementSection[] = [
  { id: 'today', page: 'procurement_today', label_ar: 'اليوم', label_en: 'Today', icon: CalendarCheck },
  { id: 'requests', page: 'procurement_requests', label_ar: 'الطلبات', label_en: 'Requests', icon: ClipboardList },
  { id: 'packages', page: 'procurement_packages', label_ar: 'الحزم والعروض', label_en: 'Packages & quotes', icon: Layers },
  { id: 'orders', page: 'procurement_orders', label_ar: 'الأوامر والاستلام', label_en: 'Orders & deliveries', icon: PackageCheck },
  { id: 'suppliers', page: 'procurement_suppliers', label_ar: 'الموردون', label_en: 'Suppliers', icon: Store },
  { id: 'approvals', page: 'procurement_approvals', label_ar: 'الاعتمادات', label_en: 'Approvals', icon: ShieldCheck },
  { id: 'settings', page: 'procurement_settings', label_ar: 'الإعدادات', label_en: 'Settings', icon: Settings2 },
];
