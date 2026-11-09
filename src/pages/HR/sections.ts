/**
 * HR's sections (its tabs). Every entry names its page in PAGE_GRANTS
 * (src/lib/hr/pageGrants.ts); scripts/product/check-access.mjs reads this list.
 */
export interface HrSection {
  id: string;
  /** The PAGE_GRANTS page that opens this section. */
  page: string;
  label_ar: string;
  label_en: string;
}

export const HR_SECTIONS: HrSection[] = [];
