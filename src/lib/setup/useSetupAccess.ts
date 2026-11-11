import { useEffect } from 'react';
import { useAccessStore } from '@/lib/access/useAccess';
import { workspacePageGrant } from '@/lib/access/pages';

export function useSetupAccess() {
  const me = useAccessStore((s) => s.me);
  const load = useAccessStore((s) => s.load);
  useEffect(() => { void load(); }, [load]);
  const has = (key: 'setup.view' | 'setup.skip') => Boolean(me?.is_owner)
    || Boolean(me?.workspaces.some((workspace) => workspace.permissions[key]));
  return { ready: Boolean(me), canView: workspacePageGrant(me, 'setup'), canSkip: has('setup.skip') };
}
