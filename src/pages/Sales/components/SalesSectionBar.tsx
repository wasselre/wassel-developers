/**
 * The Sales workspace's section bar with the Tools menu at its end, identical in every section (owner, 2026-10-19):
 * moving between My Work and WhatsApp on a phone no longer moves the tabs or puts the Tools button over them.
 * It is the shared workspace bar (src/components/layout/WorkspaceFrame.tsx), so Sales follows P6 like every other
 * workspace: underline tabs that wrap on a computer, three plus «المزيد» on a phone.
 *
 * `field` (the simple view's sections, docs/sales/field-rep-view.md) is kept for callers; the shared bar draws the
 * simple view's few tabs the same way as the full view's.
 */
import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { WorkspaceFrame, WorkspaceSectionBar, type SectionTitle, type WorkspaceTab } from '@/components/layout/WorkspaceFrame';
import SalesToolsMenu from './SalesToolsMenu';
import '../salesNav.css';

export interface SalesSection { key: string; page: string; icon: LucideIcon; ar: string; en: string }

export const SALES_BASE = '/sales-workspace';

export function salesTabs(sections: readonly SalesSection[], isAr: boolean): WorkspaceTab[] {
  return sections.map((s) => ({ key: s.key, label: isAr ? s.ar : s.en, href: `${SALES_BASE}/${s.key}`, icon: s.icon }));
}

const label = (isAr: boolean) => (isAr ? 'أقسام المبيعات' : 'Sales navigation');

export default function SalesSectionBar({ sections, active, isAr }: {
  sections: readonly SalesSection[];
  active: string | undefined;
  isAr: boolean;
  field?: boolean;
}) {
  return <WorkspaceSectionBar label={label(isAr)} tabs={salesTabs(sections, isAr)} active={active} tools={<SalesToolsMenu />} />;
}

/** The bar, the open section's title when the section draws none, then the section. */
export function SalesFrame({ sections, active, isAr, title, children }: {
  sections: readonly SalesSection[];
  active: string | undefined;
  isAr: boolean;
  title?: SectionTitle;
  children: ReactNode;
}) {
  return (
    <WorkspaceFrame label={label(isAr)} tabs={salesTabs(sections, isAr)} active={active} tools={<SalesToolsMenu />} title={title}>
      {children}
    </WorkspaceFrame>
  );
}
