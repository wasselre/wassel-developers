import type { CustomPageDef } from '@/lib/customPages';

/**
 * HR's rows in the sidebar's page list (src/lib/customPages.ts spreads them) and its
 * header title (src/components/layout/Header.tsx). Ids start `hr` and each has a
 * PAGE_GRANTS entry in src/lib/hr/pageGrants.ts.
 */
export type HrPageId = never;

export const HR_CUSTOM_PAGES: CustomPageDef[] = [];

/** The title the header shows on every HR page. */
export const HR_HEADER = { route: '/hr', ar: 'الموارد البشرية', en: 'HR' } as const;
