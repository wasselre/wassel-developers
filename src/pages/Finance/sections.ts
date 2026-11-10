/**
 * Finance's sections (its tabs). Every entry names its page in PAGE_GRANTS
 * (src/lib/finance/pageGrants.ts); scripts/product/check-access.mjs reads this list.
 */
export interface FinanceSection {
  id: string;
  /** The PAGE_GRANTS page that opens this section. */
  page: string;
  label_ar: string;
  label_en: string;
}

export const FINANCE_SECTIONS: FinanceSection[] = [
  { id: 'today', page: 'finance_today', label_ar: 'اليوم', label_en: 'Today' },
  { id: 'costs', page: 'finance_costs', label_ar: 'تكاليف المشاريع', label_en: 'Project costs' },
  { id: 'bills', page: 'finance_bills', label_ar: 'الفواتير', label_en: 'Bills' },
  { id: 'payments', page: 'finance_payments', label_ar: 'المدفوعات', label_en: 'Payments' },
  { id: 'exports', page: 'finance_exports', label_ar: 'التصدير والمطابقة', label_en: 'Exports & reconcile' },
  { id: 'payees', page: 'finance_payees', label_ar: 'المستفيدون', label_en: 'Payees' },
  { id: 'controls', page: 'finance_controls', label_ar: 'الضوابط', label_en: 'Controls' },
];
