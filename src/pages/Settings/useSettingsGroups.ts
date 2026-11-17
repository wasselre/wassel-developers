import { useEffect } from 'react';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import { useCanAccessPage } from '@/hooks/usePermission';
import { canAccessPage } from '@/lib/permissions';
import { serviceOn } from '@/lib/services';
import { visibleGroups, type SettingsItem } from './settingsHome';

/**
 * The Settings home's groups this person may open: each row by its page in PAGE_GRANTS, and only while the /api path
 * it depends on is served. The side menu reads it too, so «الإعدادات» is not offered to someone with nothing there.
 */
export function useSettingsGroups() {
  const { currentUserId, users, profiles, previewProfileId } = useAppStore();
  // Re-render once workspace access arrives: it decides which rows show.
  useAccessStore((s) => s.me);
  const loadAccess = useAccessStore((s) => s.load);
  useEffect(() => { void loadAccess(); }, [loadAccess]);
  useCanAccessPage('settings_plan');
  const canSetup = useCanAccessPage('setup');
  const canOpen = (item: SettingsItem) => (!item.service || serviceOn(item.service))
    && (item.page === 'setup' ? canSetup : canAccessPage(currentUserId, users, profiles, item.page, previewProfileId));
  return { groups: visibleGroups(canOpen), canSetup };
}
