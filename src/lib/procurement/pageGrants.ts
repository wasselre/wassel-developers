import type { PageGrant } from '@/lib/access/pages';

/**
 * Procurement's pages in PAGE_GRANTS (src/lib/access/pages.ts spreads this object). One entry per
 * line in the pages.ts format, with page ids starting `procurement`: check-access parses it.
 * Every key named here is in the permission catalogue (*_procurement_foundations.sql); each page
 * opens for the keys its database functions accept, so a page never opens onto a refusal.
 */
export const PROCUREMENT_PAGE_GRANTS: Record<string, PageGrant> = {
  procurement: { kind: 'procurement', key: 'procurement.today.view', or: [['procurement', 'procurement.requests.view'], ['procurement', 'procurement.requests.approve'], ['procurement', 'procurement.packages.manage'], ['procurement', 'procurement.awards.approve'], ['procurement', 'procurement.orders.view'], ['procurement', 'procurement.receiving.inspect'], ['procurement', 'procurement.suppliers.view'], ['procurement', 'procurement.suppliers.manage'], ['procurement', 'procurement.settings']] },
  procurement_today: { kind: 'procurement', key: 'procurement.today.view' },
  procurement_requests: { kind: 'procurement', key: 'procurement.requests.view', or: [['procurement', 'procurement.packages.manage'], ['procurement', 'procurement.requests.approve']] },
  procurement_packages: { kind: 'procurement', key: 'procurement.packages.manage', or: [['procurement', 'procurement.awards.approve']] },
  procurement_orders: { kind: 'procurement', key: 'procurement.orders.view', or: [['procurement', 'procurement.receiving.inspect'], ['procurement', 'procurement.awards.approve']] },
  procurement_suppliers: { kind: 'procurement', key: 'procurement.suppliers.view', or: [['procurement', 'procurement.suppliers.manage']] },
  procurement_approvals: { kind: 'procurement', key: 'procurement.awards.approve', or: [['procurement', 'procurement.requests.approve']] },
  procurement_settings: { kind: 'procurement', key: 'procurement.settings' },
};
