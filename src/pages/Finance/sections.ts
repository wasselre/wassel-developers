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

export const FINANCE_SECTIONS: FinanceSection[] = [];
