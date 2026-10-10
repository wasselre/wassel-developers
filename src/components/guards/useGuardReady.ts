import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';

/**
 * True once a route guard has everything its access decision reads.
 *
 * Page access needs the signed-in user, profiles and workspace access — not
 * the record rows. Waiting for `initialized` (every record landed) held each
 * guarded page, its JS chunk and its own requests back by several seconds.
 * `criticalDataReady` carries users and profiles; workspace access is its own
 * request, and permissions follow it, so a guard that decided before it
 * arrived could bounce a workspace member home. An access error counts as
 * settled (the decision falls back to the profile), as before.
 */
export function useGuardReady(): boolean {
  const initialized = useAppStore((s) => s.initialized);
  const criticalDataReady = useAppStore((s) => s.criticalDataReady);
  const currentUserId = useAppStore((s) => s.currentUserId);
  const accessStatus = useAccessStore((s) => s.status);
  if (initialized) return true;
  if (!criticalDataReady) return false;
  if (!currentUserId) return true;
  return accessStatus === 'ready' || accessStatus === 'error';
}
