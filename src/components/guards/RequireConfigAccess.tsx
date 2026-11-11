import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '@/stores/appStore';
import { useCanAccessPage } from '@/hooks/usePermission';
import { useAccessStore } from '@/lib/access/useAccess';
import { getCurrentAal, isAuthAvailable } from '@/lib/auth';
import { requiresMfaChallenge } from '@/lib/authAssurance';
import { moduleClosed } from '@/lib/modules/state';
import { moduleForPage } from '@/lib/modules/manifest';
import NotInPlanPage from '@/pages/NotInPlan/NotInPlanPage';

/**
 * Gate for the routes where the app's configuration is edited. `pageId` names
 * its entry in PAGE_GRANTS, so a role setting opens the route, never code alone.
 *
 * Three outcomes:
 *   1. No permission → redirect to `/` with an access-denied toast.
 *   2. Permission, but the account opted into MFA and the session is aal1 →
 *      redirect to `/auth/mfa-setup` carrying the original path in
 *      `location.state.from`, so MfaSetup can return them after verification.
 *      Skipped when auth isn't configured (local dev / offline mode).
 *   3. Permission with no enrolled factor, or with aal2 → render the children.
 *
 * Renders null while the AAL is resolving and while a reload still shows the
 * device's saved config copy: these routes render, or deny, only on the
 * server's answer. Not "denied" while the person's permissions are on their way.
 */
export default function RequireConfigAccess({ pageId, children }: { pageId: string; children: ReactNode }) {
  const { t } = useTranslation();
  const location = useLocation();
  const storeReady = useAppStore((s) => s.initialized);
  const configFromDevice = useAppStore((s) => s.configFromDevice);
  const initialized = storeReady && !configFromDevice;
  const addToast = useAppStore((s) => s.addToast);
  const allowed = useCanAccessPage(pageId);
  const closed = moduleClosed(pageId);
  const accessStatus = useAccessStore((s) => s.status);
  const accessPending = !closed && !allowed && (accessStatus === 'idle' || accessStatus === 'loading');
  const toastedRef = useRef(false);

  // null while the AAL is still resolving.
  const [aal, setAal] = useState<'challenge' | 'ready' | null>(null);

  useEffect(() => {
    if (!initialized || !allowed) {
      setAal(null);
      return;
    }
    // No Supabase Auth means there's no AAL to enforce — local dev fallback.
    if (!isAuthAvailable()) {
      setAal('ready');
      return;
    }
    let cancelled = false;
    void (async () => {
      const result = await getCurrentAal();
      if (cancelled) return;
      // Enrollment is optional. Keep challenging accounts that already enabled
      // MFA, and fail closed if the assurance-level lookup fails.
      setAal(requiresMfaChallenge(result) ? 'challenge' : 'ready');
    })();
    return () => {
      cancelled = true;
    };
  }, [initialized, allowed]);

  useEffect(() => {
    if (closed || !initialized || accessPending || allowed || toastedRef.current) return;
    toastedRef.current = true;
    addToast(t('access.access_denied'), 'error');
  }, [closed, initialized, accessPending, allowed, addToast, t]);

  if (closed) return <NotInPlanPage moduleKey={moduleForPage(pageId)} />;
  if (!initialized || accessPending) return null;
  if (!allowed) return <Navigate to="/" replace />;
  // Wait for the AAL probe to finish before deciding.
  if (aal === null) return null;
  if (aal === 'challenge') {
    // Don't bounce in a loop if we're already on the MFA setup page.
    if (location.pathname === '/auth/mfa-setup') return <>{children}</>;
    return <Navigate to="/auth/mfa-setup" state={{ from: location.pathname }} replace />;
  }
  return <>{children}</>;
}
