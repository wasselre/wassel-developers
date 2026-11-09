import type { CustomPageDef } from '@/lib/customPages';

/**
 * Procurement's rows in the sidebar's page list (src/lib/customPages.ts spreads them) and its
 * header title (src/components/layout/Header.tsx). Ids start `procurement` and each has a
 * PAGE_GRANTS entry in src/lib/procurement/pageGrants.ts.
 */
export type ProcurementPageId = never;

export const PROCUREMENT_CUSTOM_PAGES: CustomPageDef[] = [];

/** The title the header shows on every Procurement page. */
export const PROCUREMENT_HEADER = { route: '/procurement', ar: 'المشتريات', en: 'Procurement' } as const;
