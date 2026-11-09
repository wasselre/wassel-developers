/**
 * Finance's routes (docs/finance.md). src/App.tsx renders them inside the signed-in layout, so this
 * file is the Finance session's only way into the app's routes (docs/shared-groundwork.md).
 * Each route opens through <RequirePageAccess pageId="finance_..."> with a page from
 * src/lib/finance/pageGrants.ts; scripts/product/check-access.mjs reads both files. Load the
 * workspace's screens with lazy() so they stay out of the first download.
 */
export const financeRoutes = <></>;
