import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '@/stores/appStore';
import { useIsAdmin } from '@/hooks/usePermission';
import { scopeFor, useAccessStore } from '@/lib/access/useAccess';
import type { WorkspaceKind } from '@/lib/access/types';
import { getCurrentAal, isAuthAvailable } from '@/lib/auth';
import { requiresMfaChallenge } from '@/lib/authAssurance';

/**
 * Gate for admin-only routes.
 *
 * Three failure paths:
 *   1. Non-admin → redirect to `/` with an access-denied toast.
 *   2. Admin who opted into MFA but session is aal1 → redirect to
 *      `/auth/mfa-setup` carrying the original
 *      path in `location.state.from` so MfaSetup can return them after
 *      verification. MFA gating is skipped when auth isn't configured
 *      (local dev / offline mode).
 *   3. Admin with no enrolled factor, or with aal2 → render the children.
 *
 * Renders null while we're still resolving the AAL so we don't briefly
 * flash one path and then redirect.
 *
 * Admin routes are where config is edited, so they also wait (null) while a
 * reload is still showing the device's saved config copy: they render — or
 * deny — only on the server's profiles and models.
 *
 * `orPermission` also opens the route to holders of a workspace permission, who
 * pass through the same checks.
 */
export default function RequireAdmin({ children, orPermission }: { children: ReactNode; orPermission?: { kind: WorkspaceKind; key: string } }) {
  const { t } = useTranslation();
  const location = useLocation();
  const storeReady = useAppStore((s) => s.initialized);
  const configFromDevice = useAppStore((s) => s.configFromDevice);
  const initialized = storeReady && !configFromDevice;
  const addToast = useAppStore((s) => s.addToast);
  const admin = useIsAdmin();
  const access = useAccessStore((s) => s.me);
  const accessStatus = useAccessStore((s) => s.status);
  const loadAccess = useAccessStore((s) => s.load);
  useEffect(() => { if (orPermission) void loadAccess(); }, [orPermission, loadAccess]);
  // Not "denied" while the person's permissions are still on their way.
  const accessPending = !!orPermission && !admin && (accessStatus === 'idle' || accessStatus === 'loading');
  const isAdmin = admin || (!!orPermission && scopeFor(access, orPermission.kind, orPermission.key) !== 'none');
  const toastedRef = useRef(false);

  // null while the AAL is still resolving.
  const [aal, setAal] = useState<'challenge' | 'ready' | null>(null);

  useEffect(() => {
    if (!initialized || !isAdmin) {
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
  }, [initialized, isAdmin]);

  useEffect(() => {
    if (!initialized || accessPending) return;
    if (isAdmin) return;
    if (toastedRef.current) return;
    toastedRef.current = true;
    addToast(t('access.access_denied'), 'error');
  }, [initialized, accessPending, isAdmin, addToast, t]);

  if (!initialized || accessPending) return null;
  if (!isAdmin) return <Navigate to="/" replace />;
  // Admin: wait for AAL probe to finish before deciding.
  if (aal === null) return null;
  if (aal === 'challenge') {
    // Don't bounce in a loop if we're already on the MFA setup page.
    if (location.pathname === '/auth/mfa-setup') return <>{children}</>;
    return <Navigate to="/auth/mfa-setup" state={{ from: location.pathname }} replace />;
  }
  return <>{children}</>;
}
