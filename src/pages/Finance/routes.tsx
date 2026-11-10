/**
 * Finance's routes (docs/finance.md). src/App.tsx renders them inside the signed-in layout, so this
 * file is the Finance session's only way into the app's routes (docs/shared-groundwork.md).
 * Each route opens through <RequirePageAccess pageId="finance..."> with a page from
 * src/lib/finance/pageGrants.ts; scripts/product/check-access.mjs reads both files. The workspace
 * loads with lazy() so it stays out of the first download; each section checks its own page inside.
 */
import { lazy } from 'react';
import { Route } from 'react-router-dom';
import RequirePageAccess from '@/components/guards/RequirePageAccess';

const FinanceWorkspace = lazy(() => import('./FinanceWorkspace'));

export const financeRoutes = <>
  <Route path="/finance" element={<RequirePageAccess pageId="finance"><FinanceWorkspace /></RequirePageAccess>} />
  <Route path="/finance/:section" element={<RequirePageAccess pageId="finance"><FinanceWorkspace /></RequirePageAccess>} />
</>;
