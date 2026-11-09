/**
 * Procurement's sections (its tabs). Every entry names its page in PAGE_GRANTS
 * (src/lib/procurement/pageGrants.ts); scripts/product/check-access.mjs reads this list.
 */
export interface ProcurementSection {
  id: string;
  /** The PAGE_GRANTS page that opens this section. */
  page: string;
  label_ar: string;
  label_en: string;
}

export const PROCUREMENT_SECTIONS: ProcurementSection[] = [];
