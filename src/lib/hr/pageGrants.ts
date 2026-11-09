import type { PageGrant } from '@/lib/access/pages';

/**
 * HR's pages in PAGE_GRANTS (src/lib/access/pages.ts spreads this object). One entry per
 * line in the pages.ts format, with page ids starting `hr`: check-access parses it.
 * Every key named here must be in the permission catalogue (HR's migrations).
 */
export const HR_PAGE_GRANTS: Record<string, PageGrant> = {
};
