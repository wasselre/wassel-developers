/**
 * Procurement's routes (docs/procurement.md). src/App.tsx renders them inside the signed-in layout, so this
 * file is the Procurement session's only way into the app's routes (docs/shared-groundwork.md).
 * Each route opens through <RequirePageAccess pageId="procurement_..."> with a page from
 * src/lib/procurement/pageGrants.ts; scripts/product/check-access.mjs reads both files. The
 * workspace loads with lazy() so it stays out of the first download; each section inside opens
 * by its own page.
 */
import { lazy } from 'react';
import { Route } from 'react-router-dom';
import RequirePageAccess from '@/components/guards/RequirePageAccess';

const ProcurementWorkspace = lazy(() => import('./ProcurementWorkspace'));

export const procurementRoutes = <>
  <Route path="/procurement" element={<RequirePageAccess pageId="procurement"><ProcurementWorkspace /></RequirePageAccess>} />
  <Route path="/procurement/:section" element={<RequirePageAccess pageId="procurement"><ProcurementWorkspace /></RequirePageAccess>} />
</>;
