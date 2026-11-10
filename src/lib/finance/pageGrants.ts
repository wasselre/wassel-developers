import type { PageGrant } from '@/lib/access/pages';

/**
 * Finance's pages in PAGE_GRANTS (src/lib/access/pages.ts spreads this object). One entry per
 * line in the pages.ts format, with page ids starting `finance`: check-access parses it.
 * Every key named here is in the permission catalogue (migrations *_finance_*.sql). The
 * workspace opens for whoever holds one of its sections' keys; its default role holds none.
 */
export const FINANCE_PAGE_GRANTS: Record<string, PageGrant> = {
  finance: { kind: 'finance', key: 'finance.today.view', or: [['finance', 'finance.costs.view'], ['finance', 'finance.reservations.decide'], ['finance', 'finance.budgets.manage'], ['finance', 'finance.budgets.approve'], ['finance', 'finance.bills.view'], ['finance', 'finance.payments.request'], ['finance', 'finance.payments.approve'], ['finance', 'finance.payments.record'], ['finance', 'finance.exports.run'], ['finance', 'finance.postings.record'], ['finance', 'finance.payees.view'], ['finance', 'finance.payees.bank'], ['finance', 'finance.settings'], ['finance', 'finance.limits.manage'], ['finance', 'finance.cost_codes.manage'], ['finance', 'finance.history.view']] },
  finance_today: { kind: 'finance', key: 'finance.today.view' },
  finance_costs: { kind: 'finance', key: 'finance.costs.view', or: [['finance', 'finance.reservations.decide'], ['finance', 'finance.budgets.manage'], ['finance', 'finance.budgets.approve']] },
  finance_bills: { kind: 'finance', key: 'finance.bills.view' },
  finance_payments: { kind: 'finance', key: 'finance.payments.request', or: [['finance', 'finance.payments.approve'], ['finance', 'finance.payments.record']] },
  finance_exports: { kind: 'finance', key: 'finance.exports.run', or: [['finance', 'finance.postings.record']] },
  finance_payees: { kind: 'finance', key: 'finance.payees.view', or: [['finance', 'finance.payees.bank']] },
  finance_controls: { kind: 'finance', key: 'finance.settings', or: [['finance', 'finance.limits.manage'], ['finance', 'finance.cost_codes.manage'], ['finance', 'finance.history.view']] },
};
