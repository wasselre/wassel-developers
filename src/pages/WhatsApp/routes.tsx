/**
 * The WhatsApp workspace's routes (docs/whatsapp/workspace.md). src/App.tsx renders them inside the signed-in layout.
 * Each route opens through <RequirePageAccess pageId="whatsapp_workspace">; each section checks its own page inside.
 * The old Settings → WhatsApp addresses open the matching section (FromSettings).
 */
import { lazy } from 'react';
import { Route } from 'react-router-dom';
import RequirePageAccess from '@/components/guards/RequirePageAccess';
import FromSettings from './FromSettings';

const WhatsAppWorkspace = lazy(() => import('./WhatsAppWorkspace'));

export const whatsappRoutes = <>
  <Route path="/whatsapp-workspace" element={<RequirePageAccess pageId="whatsapp_workspace"><WhatsAppWorkspace /></RequirePageAccess>} />
  <Route path="/whatsapp-workspace/:section" element={<RequirePageAccess pageId="whatsapp_workspace"><WhatsAppWorkspace /></RequirePageAccess>} />
  <Route path="/whatsapp-workspace/inbox/:recordId" element={<RequirePageAccess pageId="whatsapp_workspace"><WhatsAppWorkspace /></RequirePageAccess>} />
  <Route path="/settings/whatsapp" element={<RequirePageAccess pageId="whatsapp_workspace"><FromSettings /></RequirePageAccess>} />
</>;
