/**
 * Procurement's routes (docs/procurement.md). src/App.tsx renders them inside the signed-in layout, so this
 * file is the Procurement session's only way into the app's routes (docs/shared-groundwork.md).
 * Each route opens through <RequirePageAccess pageId="procurement_..."> with a page from
 * src/lib/procurement/pageGrants.ts; scripts/product/check-access.mjs reads both files. Load the
 * workspace's screens with lazy() so they stay out of the first download.
 */
export const procurementRoutes = <></>;
