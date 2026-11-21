import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useAppStore } from '@/stores/appStore';
import { useAccessStore } from '@/lib/access/useAccess';
import { notSales } from '@/lib/home/client';

// A -> B -> A is a new report lifetime, including while the page is unmounted.
function signature() {
  const state = useAppStore.getState(), access = useAccessStore.getState(), me = access.me;
  const user = state.users.find((row) => row.id === state.currentUserId), profile = state.profiles.find((row) => row.id === user?.profile_id);
  return JSON.stringify([state.currentUserId, state.authUid, state.previewProfileId, user?.is_active, user?.profile_id, profile?.is_admin,
    access.status, me?.user_id, me?.is_owner, me?.model_grants, me?.workspaces.map((w) => [w.id, w.kind, w.member, w.permissions])]);
}
let last = signature(), epoch = 0;
const listeners = new Set<() => void>();
function changed() {
  const next = signature();
  if (next === last) return;
  last = next; epoch++; listeners.forEach((listener) => listener());
}
useAppStore.subscribe(changed); useAccessStore.subscribe(changed);
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const homeAuthoritySnapshot = () => JSON.stringify([epoch, last]);
export const useHomeAuthority = () => useSyncExternalStore(subscribe, homeAuthoritySnapshot, homeAuthoritySnapshot);
export const homeReadDenied = (error: unknown) => notSales(error) || /permission_required|access_denied|forbidden|42501|\b403\b/i.test(String(error));

interface ReadState<T> { key: string; data: T | null; loading: boolean; error: unknown; blocked: boolean; attempt: number }
/** Pure reads retire old-context and out-of-order answers; retries never write business data. */
export function useHomeLoad<T>(key: string, authority: string, read: () => Promise<T>) {
  const [state, setState] = useState<ReadState<T>>({ key, data: null, loading: true, error: null, blocked: false, attempt: 0 });
  const mounted = useRef(false), ticket = useRef(0), latest = useRef(key); latest.current = key;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; ticket.current++; }; }, []);
  const reload = useCallback(async () => {
    const request = ++ticket.current;
    const current = () => mounted.current && request === ticket.current && latest.current === key && homeAuthoritySnapshot() === authority;
    if (!current()) return;
    setState((old) => ({ key, data: old.key === key ? old.data : null, loading: true, error: null, blocked: false, attempt: old.attempt }));
    try {
      const data = await read();
      if (current()) setState((old) => ({ key, data, loading: false, error: null, blocked: false, attempt: old.attempt }));
    } catch (error) {
      if (current()) setState((old) => ({ key, data: homeReadDenied(error) ? null : old.key === key ? old.data : null, loading: false,
        error, blocked: homeReadDenied(error), attempt: old.attempt + 1 }));
      throw error;
    }
  }, [key, authority, read]);
  useEffect(() => { void reload().catch(() => undefined); return () => { ticket.current++; }; }, [reload]);
  const visible = state.key === key ? state : { key, data: null, loading: true, error: null, blocked: false, attempt: 0 };
  return { ...visible, reload };
}
