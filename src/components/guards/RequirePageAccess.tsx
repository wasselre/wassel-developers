import { useEffect, useRef, type ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '@/stores/appStore';
import { useCanAccessPage } from '@/hooks/usePermission';
import { moduleClosed } from '@/lib/modules/state';
import { moduleForPage } from '@/lib/modules/manifest';
import NotInPlanPage from '@/pages/NotInPlan/NotInPlanPage';
import { useGuardReady } from './useGuardReady';

/**
 * Gate for custom (non-model) pages whose access is controlled per-profile
 * via `profile.page_access` (see `src/lib/customPages.ts`).
 *
 * Mirrors `RequireConfigAccess`'s shape MINUS the AAL/MFA step: these are
 * operational surfaces meant to be grantable to non-admin sales staff, who
 * may legitimately be at aal1 — forcing MFA setup here would lock them out.
 * The config routes (builder, workflows, settings) keep `RequireConfigAccess`
 * and challenge people who opted into MFA. Server-side RLS is unaffected; this is a
 * navigation/UX gate only.
 *
 * Not allowed → access-denied toast + redirect home. Renders null until the
 * access data is ready (`useGuardReady`) so we don't flash one path then redirect.
 */
export default function RequirePageAccess({
  pageId,
  children,
}: {
  pageId: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const initialized = useGuardReady();
  // A denial waits for the server's profiles and access when a reload is
  // still showing the device's saved config copy; an allowed page renders at once.
  const configFromDevice = useAppStore((s) => s.configFromDevice);
  const addToast = useAppStore((s) => s.addToast);
  const allowed = useCanAccessPage(pageId);
  const closed = moduleClosed(pageId);
  const toastedRef = useRef(false);

  useEffect(() => {
    if (closed || !initialized || configFromDevice) return;
    if (allowed) return;
    if (toastedRef.current) return;
    toastedRef.current = true;
    addToast(t('access.access_denied'), 'error');
  }, [closed, initialized, configFromDevice, allowed, addToast, t]);

  if (closed) return <NotInPlanPage moduleKey={moduleForPage(pageId)} />;
  if (!initialized) return null;
  if (!allowed) return configFromDevice ? null : <Navigate to="/" replace />;
  return <>{children}</>;
}
