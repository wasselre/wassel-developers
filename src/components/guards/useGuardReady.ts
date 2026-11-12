import { useEffect } from 'react';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';

export interface GuardState {
  /** The page may be shown when the person is allowed: there is an answer to judge by. */
  mayShow: boolean;
  /** A denial may be decided: everything the decision reads has settled. */
  mayDeny: boolean;
}

/**
 * When a route guard may show its page, and when it may deny it.
 *
 * Page access needs the signed-in user, profiles and workspace access — not
 * the record rows. Waiting for `initialized` (every record landed) held each
 * guarded page, its JS chunk and its own requests back by several seconds.
 * `criticalDataReady` carries users and profiles; workspace access is its own
 * request (`app_access_me`), and permissions follow it. `initialized` can come
 * first — a reload paints records from the device before that request ends —
 * so for a signed-in person a denial waits until the access store has settled
 * (RV-SI-1, BW-SI1-1): a guard that decided earlier bounced a workspace member
 * home with "no access" on a direct link or a reload. An access error counts
 * as settled (the decision falls back to the profile), as before.
 *
 * An allowed page shows as soon as there is an access answer to judge by: the
 * server's, or the copy saved on this device while the server's is re-read
 * (the store is then 'loading' with `me` still set). It is not taken away and
 * mounted again while that re-read runs. With nobody signed in there is no
 * access to wait for.
 */
export function useGuardState(): GuardState {
  const initialized = useAppStore((s) => s.initialized);
  const criticalDataReady = useAppStore((s) => s.criticalDataReady);
  const currentUserId = useAppStore((s) => s.currentUserId);
  const accessStatus = useAccessStore((s) => s.status);
  const hasAccess = useAccessStore((s) => s.me !== null);
  const loadAccess = useAccessStore((s) => s.load);
  // Nothing else may have asked yet; 'idle' would otherwise wait for ever.
  useEffect(() => {
    if (currentUserId && accessStatus === 'idle') void loadAccess();
  }, [currentUserId, accessStatus, loadAccess]);
  if (!initialized && !criticalDataReady) return { mayShow: false, mayDeny: false };
  if (!currentUserId) return { mayShow: true, mayDeny: true };
  const settled = accessStatus === 'ready' || accessStatus === 'error';
  return { mayShow: settled || hasAccess, mayDeny: settled };
}

/** True once a guard may deny (see useGuardState). */
export function useGuardReady(): boolean {
  return useGuardState().mayDeny;
}
