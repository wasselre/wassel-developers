import type { CustomPageDef } from '@/lib/customPages';

/**
 * Legal's rows in the sidebar's page list (src/lib/customPages.ts spreads them) and its
 * header title (src/components/layout/Header.tsx). Ids start `legal` and each has a
 * PAGE_GRANTS entry in src/lib/legal/pageGrants.ts.
 */
export type LegalPageId = never;

export const LEGAL_CUSTOM_PAGES: CustomPageDef[] = [];

/** The title the header shows on every Legal page. */
export const LEGAL_HEADER = { route: '/legal', ar: 'الشؤون القانونية', en: 'Legal' } as const;
