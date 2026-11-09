/**
 * Legal's routes (docs/legal.md). src/App.tsx renders them inside the signed-in layout, so this
 * file is the Legal session's only way into the app's routes (docs/shared-groundwork.md).
 * Each route opens through <RequirePageAccess pageId="legal_..."> with a page from
 * src/lib/legal/pageGrants.ts; scripts/product/check-access.mjs reads both files. Load the
 * workspace's screens with lazy() so they stay out of the first download.
 */
export const legalRoutes = <></>;
