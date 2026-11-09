import type { PageGrant } from '@/lib/access/pages';

/**
 * Legal's pages in PAGE_GRANTS (src/lib/access/pages.ts spreads this object). One entry per
 * line in the pages.ts format, with page ids starting `legal`: check-access parses it.
 * Every key named here must be in the permission catalogue (Legal's migrations).
 */
export const LEGAL_PAGE_GRANTS: Record<string, PageGrant> = {
};
