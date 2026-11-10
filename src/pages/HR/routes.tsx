/**
 * HR's routes (docs/hr.md). src/App.tsx renders them inside the signed-in layout, so this
 * file is the HR session's only way into the app's routes (docs/shared-groundwork.md).
 * Each route opens through <RequirePageAccess pageId="hr_..."> with a page from
 * src/lib/hr/pageGrants.ts; scripts/product/check-access.mjs reads both files. The workspace's
 * screens load with lazy() so they stay out of the first download; each section opens by its
 * own key inside.
 */
import { lazy } from 'react';
import { Route } from 'react-router-dom';
import RequirePageAccess from '@/components/guards/RequirePageAccess';

const HRWorkspace = lazy(() => import('./HRWorkspace'));

export const hrRoutes = <>
  <Route path="/hr" element={<RequirePageAccess pageId="hr_workspace"><HRWorkspace /></RequirePageAccess>} />
  <Route path="/hr/:section" element={<RequirePageAccess pageId="hr_workspace"><HRWorkspace /></RequirePageAccess>} />
</>;
