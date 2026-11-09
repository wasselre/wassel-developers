import type { PageGrant } from '@/lib/access/pages';

/**
 * Procurement's pages in PAGE_GRANTS (src/lib/access/pages.ts spreads this object). One entry per
 * line in the pages.ts format, with page ids starting `procurement`: check-access parses it.
 * Every key named here must be in the permission catalogue (Procurement's migrations).
 */
export const PROCUREMENT_PAGE_GRANTS: Record<string, PageGrant> = {
};
