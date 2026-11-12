import { useEffect } from 'react';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';

export interface GuardState {
  /** The page may be shown when the person is allowed: there is an answer to judge by. */
  mayShow: boolean;
  /** A denial may be decided: the person's workspace access has loaded. */
  mayDeny: boolean;
  /**
   * The access read failed or did not answer in time (RV-FA-1): the guard cannot know, so it offers a retry instead
   * of denying (BW-FA-1).
   */
  checkFailed: boolean;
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
 * home with "no access" on a direct link or a reload. An access error is not
 * a denial: the guard says the check failed and offers to read access again
 * (BW-FA-1). The read itself gives up after ACCESS_READ_TIMEOUT_MS
 * (src/lib/access/client.ts), so a stalled request ends in that error rather
 * than an endless wait (RV-FA-1).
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
  if (!initialized && !criticalDataReady) return { mayShow: false, mayDeny: false, checkFailed: false };
  if (!currentUserId) return { mayShow: true, mayDeny: true, checkFailed: false };
  const settled = accessStatus === 'ready' || accessStatus === 'error';
  return { mayShow: settled || hasAccess, mayDeny: accessStatus === 'ready', checkFailed: accessStatus === 'error' };
}

/**
 * True once the person's access has settled (loaded or failed), or nobody is signed in. Kept for guards outside this
 * folder (RequireMarketingWorkspace) that decide on it; they still treat a failed read as settled.
 */
export function useGuardReady(): boolean {
  const { mayDeny, checkFailed } = useGuardState();
  return mayDeny || checkFailed;
}
