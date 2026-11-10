import { Users } from 'lucide-react';
import type { CustomPageDef } from '@/lib/customPages';

/**
 * HR's rows in the sidebar's page list (src/lib/customPages.ts spreads them) and its
 * header title (src/components/layout/Header.tsx). Ids start `hr` and each has a
 * PAGE_GRANTS entry in src/lib/hr/pageGrants.ts. One visible row; its sections open by their
 * own keys inside the workspace (src/pages/HR/sections.ts).
 */
export type HrPageId = 'hr_workspace';

export const HR_CUSTOM_PAGES: CustomPageDef[] = [
  { id: 'hr_workspace', route: '/hr', label_ar: 'الموارد البشرية', label_en: 'HR', icon: Users, default_access: 'admin' },
];

/** The title the header shows on every HR page. */
export const HR_HEADER = { route: '/hr', ar: 'الموارد البشرية', en: 'HR' } as const;
