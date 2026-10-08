import { useLocation, useNavigationType } from 'react-router-dom';
import { useAppStore } from '@/stores/appStore';
import { canAccessPage } from '@/lib/permissions';
import { modelHomePath, previousPageFor, readReturnAddress } from './returnOrigin';

/** The model's workspace home when this user can open it, else /model/<name>. */
export function useModelHomePath(modelName: string | undefined): string {
  const currentUserId = useAppStore((s) => s.currentUserId);
  const users = useAppStore((s) => s.users);
  const profiles = useAppStore((s) => s.profiles);
  const previewProfileId = useAppStore((s) => s.previewProfileId);
  return modelHomePath(modelName, (pageId) => canAccessPage(currentUserId, users, profiles, pageId, previewProfileId));
}

/** Where this page's Back button goes: the opening link's return address, else
 *  the previous page in this tab, else the model's workspace home. */
export function useReturnTarget(modelName: string | undefined): string {
  const location = useLocation();
  const replace = useNavigationType() === 'REPLACE';
  const home = useModelHomePath(modelName);
  return readReturnAddress(location.search, location.state)
    ?? previousPageFor(location.pathname, location.search, replace)
    ?? home;
}
