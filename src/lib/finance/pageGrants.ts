import type { PageGrant } from '@/lib/access/pages';

/**
 * Finance's pages in PAGE_GRANTS (src/lib/access/pages.ts spreads this object). One entry per
 * line in the pages.ts format, with page ids starting `finance`: check-access parses it.
 * Every key named here must be in the permission catalogue (Finance's migrations).
 */
export const FINANCE_PAGE_GRANTS: Record<string, PageGrant> = {
};
