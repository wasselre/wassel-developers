import type { PageGrant } from '@/lib/access/pages';

/**
 * Legal's pages in PAGE_GRANTS (src/lib/access/pages.ts spreads this object). One entry per
 * line in the pages.ts format, with page ids starting `legal`: check-access parses it.
 * Every key named here is in the permission catalogue (20261110140000_legal_foundations.sql);
 * the database checks the same keys in every Legal function (docs/legal.md#access).
 */
export const LEGAL_PAGE_GRANTS: Record<string, PageGrant> = {
  legal_workspace: { kind: 'legal', key: 'legal.today.view', or: [['legal', 'legal.requests.view'], ['legal', 'legal.requests.create'], ['legal', 'legal.agreements.view'], ['legal', 'legal.review'], ['legal', 'legal.triage'], ['legal', 'legal.clear'], ['legal', 'legal.obligations.view'], ['legal', 'legal.obligations.manage'], ['legal', 'legal.matters.view'], ['legal', 'legal.matters.manage'], ['legal', 'legal.standard_terms.view'], ['legal', 'legal.standard_terms.approve'], ['legal', 'legal.settings']] },
  legal_today: { kind: 'legal', key: 'legal.today.view' },
  legal_requests: { kind: 'legal', key: 'legal.requests.view', or: [['legal', 'legal.requests.create']] },
  legal_agreements: { kind: 'legal', key: 'legal.agreements.view' },
  legal_review: { kind: 'legal', key: 'legal.review', or: [['legal', 'legal.triage'], ['legal', 'legal.clear']] },
  legal_obligations: { kind: 'legal', key: 'legal.obligations.view', or: [['legal', 'legal.obligations.manage']] },
  legal_matters: { kind: 'legal', key: 'legal.matters.view', or: [['legal', 'legal.matters.manage']] },
  legal_terms: { kind: 'legal', key: 'legal.standard_terms.view', or: [['legal', 'legal.standard_terms.approve']] },
  legal_settings: { kind: 'legal', key: 'legal.settings' },
};
