import type { CustomPageDef } from '@/lib/customPages';

/**
 * Finance's rows in the sidebar's page list (src/lib/customPages.ts spreads them) and its
 * header title (src/components/layout/Header.tsx). Ids start `finance` and each has a
 * PAGE_GRANTS entry in src/lib/finance/pageGrants.ts.
 */
export type FinancePageId = never;

export const FINANCE_CUSTOM_PAGES: CustomPageDef[] = [];

/** The title the header shows on every Finance page. */
export const FINANCE_HEADER = { route: '/finance', ar: 'المالية', en: 'Finance' } as const;
