import { useState, type SetStateAction } from 'react';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';

// Tab-private drafts are retired on every actor/access transition, including away-and-back transitions.
const drafts = new Map<string, { version: string; value: unknown }>();
const authority = () => { const actor = useAppStore.getState(); return JSON.stringify([actor.authUid, actor.currentUserId, useAccessStore.getState().me]); };
let owner = authority();
function sync() { const next = authority(); if (next !== owner) { drafts.clear(); owner = next; } return owner; }
useAppStore.subscribe(sync);
useAccessStore.subscribe(sync);

/** Reopening recovers a draft only against the same fresh source and authority; never invokes a save. */
export function usePeopleDraft<T>(workspace: string, key: string, initial: T, source: unknown, permission = '') {
  useAppStore(state => `${state.authUid}:${state.currentUserId}`);
  useAccessStore(state => state.me);
  const principal = sync(), version = JSON.stringify(source), id = `${workspace}:${key}`;
  if (drafts.has(id) && drafts.get(id)!.version !== version) drafts.delete(id);
  const allowed = () => {
    const actor = useAppStore.getState(), me = useAccessStore.getState().me, area = me?.workspaces.find(item => item.id === workspace);
    return !!actor.authUid && me?.user_id === actor.currentUserId && !!(me.is_owner || (permission ? area?.permissions[permission] : area?.can_configure));
  };
  const scope = JSON.stringify([principal, id, version, allowed()]);
  const fresh = () => ({ scope, value: allowed() && drafts.get(id)?.version === version ? drafts.get(id)!.value as T : initial });
  const [state, setState] = useState(fresh);
  if (state.scope !== scope) setState(fresh());
  const set = (next: SetStateAction<T>) => {
    if (sync() !== principal || !allowed()) return;
    const value = typeof next === 'function' ? (next as (old: T) => T)(state.value) : next;
    drafts.set(id, { version, value }); setState({ scope, value });
  };
  const clear = () => { if (sync() === principal) { drafts.delete(id); setState({ scope, value: initial }); } };
  return [state.scope === scope ? state.value : fresh().value, set, clear] as const;
}
