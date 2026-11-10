/**
 * Legal's routes (docs/legal.md). src/App.tsx renders them inside the signed-in layout, so this
 * file is the Legal session's only way into the app's routes (docs/shared-groundwork.md).
 * Each route opens through <RequirePageAccess pageId="legal_..."> with a page from
 * src/lib/legal/pageGrants.ts; scripts/product/check-access.mjs reads both files. The
 * workspace's screens load with lazy() so they stay out of the first download; each section
 * inside opens by its own page grant (src/pages/Legal/sections.ts).
 */
import { lazy } from 'react';
import { Route } from 'react-router-dom';
import RequirePageAccess from '@/components/guards/RequirePageAccess';

const LegalWorkspace = lazy(() => import('./LegalWorkspace'));

export const legalRoutes = <>
  <Route path="/legal" element={<RequirePageAccess pageId="legal_workspace"><LegalWorkspace /></RequirePageAccess>} />
  <Route path="/legal/:section" element={<RequirePageAccess pageId="legal_workspace"><LegalWorkspace /></RequirePageAccess>} />
</>;
