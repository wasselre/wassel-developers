import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type SetStateAction } from 'react';
import { useAppStore } from '@/stores/appStore';
import { scopeFor, useAccessStore } from '@/lib/access/useAccess';

// A -> B -> A is a new report lifetime, including while the page is unmounted.
function signature() {
  const state = useAppStore.getState(), access = useAccessStore.getState(), me = access.me;
  const user = state.users.find((row) => row.id === state.currentUserId), profile = state.profiles.find((row) => row.id === user?.profile_id);
  return JSON.stringify([state.currentUserId, state.authUid, state.previewProfileId, user?.is_active, user?.profile_id, profile?.is_admin,
    access.status, me?.user_id, me?.is_owner, me?.model_grants, me?.workspaces.map((w) => [w.id, w.kind, w.member, w.permissions])]);
}
let last = signature(), epoch = 0;
const listeners = new Set<() => void>();
const privateValues = new Map<string, unknown>();
let revision = 0, privateLifetime = 0;
function changed() {
  const next = signature();
  if (next === last) return;
  last = next; epoch++; privateLifetime++; privateValues.clear(); revision++; listeners.forEach((listener) => listener());
}
useAppStore.subscribe(changed); useAccessStore.subscribe(changed);
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const procAuthoritySnapshot = () => JSON.stringify([epoch, last]);
export const useProcAuthority = () => useSyncExternalStore(subscribe, procAuthoritySnapshot, procAuthoritySnapshot);
export const procReadDenied = (error: unknown) => /permission_required|sign_in_required|access_denied|forbidden|42501|WS403|\b403\b/i.test(String(error));

interface ReadState<T> { key: string; data: T | null; loading: boolean; error: unknown; blocked: boolean; attempt: number }
/** Pure reads retire old-context and out-of-order answers; retries never write business data. */
export function useProcRead<T>(key: string, authority: string, read: () => Promise<T>) {
  const [state, setState] = useState<ReadState<T>>({ key, data: null, loading: true, error: null, blocked: false, attempt: 0 });
  const mounted = useRef(false), ticket = useRef(0), latest = useRef(key); latest.current = key;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; ticket.current++; }; }, []);
  const reload = useCallback(async () => {
    const request = ++ticket.current;
    const current = () => mounted.current && request === ticket.current && latest.current === key && procAuthoritySnapshot() === authority;
    if (!current()) return;
    setState((old) => ({ key, data: old.key === key ? old.data : null, loading: true, error: null, blocked: false, attempt: old.attempt }));
    try {
      const data = await read();
      if (current()) setState((old) => ({ key, data, loading: false, error: null, blocked: false, attempt: old.attempt }));
    } catch (error) {
      if (current()) setState((old) => ({ key, data: procReadDenied(error) ? null : old.key === key ? old.data : null, loading: false,
        error, blocked: procReadDenied(error), attempt: old.attempt + 1 }));
      throw error;
    }
  }, [key, authority, read]);
  useEffect(() => { void reload().catch(() => undefined); return () => { ticket.current++; }; }, [reload]);
  const visible = state.key === key ? state : { key, data: null, loading: true, error: null, blocked: false, attempt: 0 };
  const accept = (data: T) => {
    if (!mounted.current || procAuthoritySnapshot() !== authority || latest.current !== key) return;
    ticket.current++; setState((old) => ({ key, data, loading: false, error: null, blocked: false, attempt: old.attempt }));
  };
  const retire = (error: unknown) => {
    if (!mounted.current || procAuthoritySnapshot() !== authority || latest.current !== key) return;
    ticket.current++; setState((old) => ({ key, data: null, loading: false, error, blocked: true, attempt: old.attempt + 1 }));
  };
  return { ...visible, reload, accept, retire };
}

/** The original server permission; a profile's administrator label never creates a Procurement grant. */
export function procSettingsMayWrite() {
  const state = useAppStore.getState(), me = useAccessStore.getState().me;
  return !!state.authUid && !!me && me.user_id === state.currentUserId && scopeFor(me, 'procurement', 'procurement.settings') !== 'none';
}
/** Same-tab settings drafts and unresolved intents survive leaving their page, never entering device storage. */
export function useProcPrivate<T>(key: string, initial: () => T) {
  const scope = useProcAuthority(), lifetime = privateLifetime;
  useSyncExternalStore(subscribe, () => revision, () => revision);
  if (!privateValues.has(key)) privateValues.set(key, initial());
  const value = privateValues.get(key) as T;
  const set = (next: SetStateAction<T>) => {
    if (procAuthoritySnapshot() !== scope || privateLifetime !== lifetime) return;
    const previous = privateValues.get(key) as T;
    privateValues.set(key, typeof next === 'function' ? (next as (old: T) => T)(previous) : next);
    revision++; listeners.forEach((listener) => listener());
  };
  return [value, set] as const;
}

export function procPrivateValue<T>(key: string): T | undefined { return privateValues.get(key) as T | undefined; }

export const procPrivateLifetime = () => privateLifetime;
/** A confirmed read/write refusal retires old private inputs without automatically retrying the denied reader. */
export function procRetirePrivate() {
  privateLifetime++; privateValues.clear(); revision++; listeners.forEach((listener) => listener());
}
